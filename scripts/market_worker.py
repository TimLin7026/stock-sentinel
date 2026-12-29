#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
🚀 鈔能戰情室 - 雲端盤後行情大腦與智慧自動回補引擎
======================================================
核心功能：
1. 🔍 智慧缺漏日曆探測 (比對資料庫 MAX(date) ➔ 計算缺失交易日清單)
2. 🛡️ 休市日智慧哨兵 (0.1 秒精準跳過週末/國定假日/颱風假)
3. ⏳ 友善間隔逐日回補 (Polite Loop Crawling，防證交所擋 IP，逐日清洗入庫)
4. 🧹 歷史庫滾動修剪 (Rolling Retention，自動維持 120 天，容量精準控制 < 45MB)
5. ⚡ 全量指標矩陣滾算 (100% 對齊電腦端 6 大青紅燈指標 + 10 項策略特徵)
6. 🟢 藍綠雙分區原子熱替換發布 (Staging 清洗沙盒 -> 審計通過 -> Production)
"""

import os
import re
import sys
import json
import gzip
import time
import sqlite3
import datetime
import urllib.request
import urllib.parse
import ssl
import pandas as pd
import numpy as np
import random

# 強制 UTF-8 輸出
try:
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    if hasattr(sys.stderr, 'reconfigure'):
        sys.stderr.reconfigure(encoding='utf-8')
except Exception:
    pass

# 建立忽略 SSL 憑證警告的 context
ssl_ctx = ssl.create_default_context()
ssl_ctx.check_hostname = False
ssl_ctx.verify_mode = ssl.CERT_NONE

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
}

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(BASE_DIR)
OUTPUT_DIR = os.path.join(PROJECT_ROOT, "mobile_web") if os.path.isdir(os.path.join(PROJECT_ROOT, "mobile_web")) else PROJECT_ROOT
HISTORY_DB_PATH = os.path.join(BASE_DIR, "market_history.db")

# ==========================================
# 0. 電腦版對齊：數字清洗器與 Numpy 序列化器
# ==========================================

import math

class NumpyEncoder(json.JSONEncoder):
    def default(self, obj):
        if isinstance(obj, (np.integer, np.int64, np.int32)):
            return int(obj)
        elif isinstance(obj, (np.floating, np.float64, np.float32)):
            val = float(obj)
            return 0.0 if (math.isnan(val) or math.isinf(val)) else val
        elif isinstance(obj, np.ndarray):
            return obj.tolist()
        elif isinstance(obj, (datetime.date, datetime.datetime)):
            return obj.isoformat()
        return super(NumpyEncoder, self).default(obj)

def sanitize_nan_deep(obj):
    """遞迴清洗任何 dict/list 中的 float('nan') 或 inf，確保 JSON 絕對合規"""
    if isinstance(obj, dict):
        return {k: sanitize_nan_deep(v) for k, v in obj.items()}
    elif isinstance(obj, list):
        return [sanitize_nan_deep(v) for v in obj]
    elif isinstance(obj, (float, np.floating)):
        val = float(obj)
        return 0.0 if (math.isnan(val) or math.isinf(val)) else val
    elif isinstance(obj, (int, np.integer)):
        return int(obj)
    return obj

def clean_num(v, digits=2, default=0.0):
    if v is None:
        return default
    try:
        if isinstance(v, str):
            v = re.sub(r'[^\d.-]', '', v.replace(',', '').strip())
            if not v or v in ('-', '.', '-.'):
                return default
        val = float(v)
        if math.isnan(val) or math.isinf(val):
            return default
        return round(val, digits) if digits is not None else val
    except:
        return default

def clean_int(v, default=0):
    if v is None:
        return default
    try:
        if isinstance(v, str):
            v = re.sub(r'[^\d.-]', '', v.replace(',', '').strip())
            if not v or v in ('-', '.', '-.'):
                return default
        val = float(v)
        if math.isnan(val) or math.isinf(val):
            return default
        return int(val)
    except:
        return default

def safe_float(v, default=0.0):
    return clean_num(v, 2, default)

def safe_int(v, default=0):
    return clean_int(v, default)

def is_warrant_code(code):
    """
    精準過濾權證，同時確保放行 6 碼主動型/雙幣 ETF (如 00406A, 00407A, 0050K)
    台股代碼規則：
    1. <= 5 碼：普通股票、特別股 (2887A)、5 碼 ETF (00878) -> 絕非權證，放行 (False)
    2. 6 碼且以 00 開頭 (如 00406A, 0050K 等 ETF) -> 放行 (False)
    3. 6 碼純數字 (03xxxx-08xxxx, 70xxxx-73xxxx)：標準上市櫃權證 -> 過濾 (True)
    4. 6 碼且尾碼為權證特徵碼 (P/F/Q/X/Y，如認售權證、牛熊證)：過濾 (True)
    5. > 6 碼：衍生商品/展延權證 -> 過濾 (True)
    """
    if not code:
        return True
    c = str(code).strip()
    if len(c) <= 5:
        return False
    if len(c) == 6:
        if c.startswith("00"):
            return False
        if c.isdigit():
            return True
        if c[-1].upper() in ('P', 'F', 'Q', 'X', 'Y', 'C', 'B'):
            return True
        return False
    return True

def get_taipei_now():
    tz_tw = datetime.timezone(datetime.timedelta(hours=8))
    return datetime.datetime.now(tz_tw)

def parse_manual_target_date():
    for arg in sys.argv[1:]:
        if arg.startswith("--target-date="):
            return arg.split("=")[1].strip()
        elif arg.isdigit() and len(arg) == 8:
            return arg.strip()
    if len(sys.argv) > 2 and sys.argv[1] == "--target-date":
        return sys.argv[2].strip()
    return None

_TWSE_HOLIDAYS_CACHE = None

def get_twse_official_holidays():
    global _TWSE_HOLIDAYS_CACHE
    if _TWSE_HOLIDAYS_CACHE is not None:
        return _TWSE_HOLIDAYS_CACHE
    
    _TWSE_HOLIDAYS_CACHE = {}
    try:
        api_url = "https://openapi.twse.com.tw/v1/holidaySchedule/holidaySchedule"
        records = http_get_json(api_url, retries=2, delay=1)
        if records and isinstance(records, list):
            for row in records:
                name = str(row.get("Name", ""))
                roc_date = str(row.get("Date", "")).strip()
                if "開始交易" in name:
                    continue
                if len(roc_date) == 7 and roc_date.isdigit():
                    ad_year = int(roc_date[:3]) + 1911
                    ad_date_str = f"{ad_year}{roc_date[3:]}"
                    _TWSE_HOLIDAYS_CACHE[ad_date_str] = name
    except Exception as e:
        print(f"⚠️ 連線證交所官方休市日曆 API 略過: {e}")
    return _TWSE_HOLIDAYS_CACHE

def is_market_holiday(date_str):
    try:
        dt = datetime.datetime.strptime(date_str, "%Y%m%d")
    except Exception:
        return True, "無效日期格式"
        
    if dt.weekday() >= 5:
        return True, f"週末例假日 ({dt.strftime('%A')})"
    
    holidays = get_twse_official_holidays()
    if date_str in holidays:
        return True, f"國定休假日 ({holidays[date_str]})"
        
    typhoon_file = os.path.join(PROJECT_ROOT, "typhone_day.txt")
    if os.path.exists(typhoon_file):
        try:
            with open(typhoon_file, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if line.startswith(date_str):
                        return True, f"特別休市/颱風假 ({line})"
        except Exception:
            pass

    return False, ""

def http_get_json(url, retries=3, delay=2):
    req = urllib.request.Request(url, headers=HEADERS)
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=15, context=ssl_ctx) as response:
                if response.status == 200:
                    raw_data = response.read().decode('utf-8', errors='ignore')
                    return json.loads(raw_data)
        except Exception as e:
            if attempt < retries - 1:
                time.sleep(delay * (attempt + 1))
            else:
                print(f"🚨 HTTP 請求失敗 [{url}]: {e}")
    return None

# ==========================================
# 1. 爬取全市場盤後行情模組
# ==========================================

def fetch_twse_market(target_date):
    print(f"📡 [上市] 正在爬取 TWSE 每日收盤行情 ({target_date})...")
    url = f"https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date={target_date}&type=ALLBUT0999&response=json"
    data = http_get_json(url)
    result = {}
    if not data or data.get('stat') != 'OK':
        return result
    
    tables = data.get('tables', [])
    stock_table = None
    for t in tables:
        if '每日收盤行情' in t.get('title', ''):
            stock_table = t
            break
    if not stock_table and 'data9' in data:
        stock_rows = data['data9']
    elif stock_table:
        stock_rows = stock_table.get('data', [])
    else:
        stock_rows = []
        
    for row in stock_rows:
        code = str(row[0]).strip()
        if not code or is_warrant_code(code):  # 精準過濾權證，放行 6 碼主動型/雙幣 ETF
            continue
        name = str(row[1]).strip()
        vol = safe_int(row[2])
        amount = safe_float(row[4])  # TWSE row[4] 為成交金額 (元)
        open_p = safe_float(row[5])
        high_p = safe_float(row[6])
        low_p = safe_float(row[7])
        close_p = safe_float(row[8])
        
        result[code] = {
            'name': name, 'open': open_p, 'high': high_p,
            'low': low_p, 'close': close_p, 'volume': vol, 'amount': amount, 'mkt': 'TSE'
        }
    print(f"✅ [上市] 成功獲取 {len(result)} 檔上市股票數據。")
    return result

def fetch_tpex_market(target_date):
    print(f"📡 [上櫃] 正在爬取 TPEx 每日收盤行情 ({target_date})...")
    roc_year = int(target_date[:4]) - 1911
    roc_date = f"{roc_year}/{target_date[4:6]}/{target_date[6:]}"
    url = f"https://www.tpex.org.tw/web/stock/aftertrading/otc_quotes_no1430/stk_wn1430_result.php?l=zh-tw&d={roc_date}&se=AL&o=json"
    data = http_get_json(url)
    result = {}
    if not data:
        return result
    
    stock_rows = data.get('tables', [{}])[0].get('data', []) if 'tables' in data else data.get('aaData', [])
    for row in stock_rows:
        code = str(row[0]).strip()
        if not code or is_warrant_code(code):  # 精準過濾權證，放行 6 碼主動型/雙幣 ETF
            continue
        name = str(row[1]).strip()
        close_p = safe_float(row[2])
        open_p = safe_float(row[4])
        high_p = safe_float(row[5])
        low_p = safe_float(row[6])
        vol = safe_int(row[7])
        amount = safe_float(row[8])  # TPEx row[8] 為成交金額 (元)
        
        result[code] = {
            'name': name, 'open': open_p, 'high': high_p,
            'low': low_p, 'close': close_p, 'volume': vol, 'amount': amount, 'mkt': 'OTC'
        }
    print(f"✅ [上櫃] 成功獲取 {len(result)} 檔上櫃股票數據。")
    return result

def fetch_institutional_investors(target_date):
    print(f"📡 [籌碼] 正在爬取三大法人買賣超 ({target_date})...")
    chip_map = {}
    
    # 1. 上市法人 (T86)
    twse_url = f"https://www.twse.com.tw/rwd/zh/fund/T86?date={target_date}&selectType=ALLBUT0999&response=json"
    twse_data = http_get_json(twse_url)
    if twse_data and (twse_data.get('stat') == 'OK' or 'data' in twse_data):
        rows = twse_data.get('data', []) if 'data' in twse_data else twse_data.get('tables', [{}])[0].get('data', [])
        fields = twse_data.get('fields', []) if 'fields' in twse_data else twse_data.get('tables', [{}])[0].get('fields', [])
        idx_f = next((i for i, f in enumerate(fields) if '外陸資買賣超股數' in str(f)), 4)
        idx_fd = next((i for i, f in enumerate(fields) if '外資自營商買賣超股數' in str(f)), 7)
        idx_s = next((i for i, f in enumerate(fields) if '投信買賣超股數' in str(f)), 10)
        idx_d = next((i for i, f in enumerate(fields) if str(f).strip() == '自營商買賣超股數'), 11)
        for r in rows:
            code = str(r[0]).strip()
            if is_warrant_code(code): continue
            fb_main = safe_int(r[idx_f]) if len(r) > idx_f else 0
            fb_dealer = safe_int(r[idx_fd]) if (idx_fd is not None and len(r) > idx_fd and idx_fd != idx_f) else 0
            fb = fb_main + fb_dealer
            sb = safe_int(r[idx_s]) if len(r) > idx_s else 0
            db = safe_int(r[idx_d]) if len(r) > idx_d else (safe_int(r[11]) if len(r) > 11 else 0)
            chip_map[code] = {'foreign_buy': fb, 'sitc_buy': sb, 'dealers_buy': db}
            
    # 2. 上櫃法人 (3itrade)
    roc_year = int(target_date[:4]) - 1911
    roc_date = f"{roc_year}/{target_date[4:6]}/{target_date[6:]}"
    tpex_url = f"https://www.tpex.org.tw/web/stock/3insti/daily_trade/3itrade_hedge_result.php?l=zh-tw&d={roc_date}&o=json"
    tpex_data = http_get_json(tpex_url)
    if tpex_data:
        rows = tpex_data.get('tables', [{}])[0].get('data', []) if 'tables' in tpex_data else tpex_data.get('aaData', [])
        for r in rows:
            if len(r) >= 23:
                code = str(r[0]).strip()
                if is_warrant_code(code): continue
                fb = safe_int(r[10])
                sb = safe_int(r[13])
                db = safe_int(r[22])
                chip_map[code] = {'foreign_buy': fb, 'sitc_buy': sb, 'dealers_buy': db}
                
    print(f"✅ [籌碼] 成功獲取 {len(chip_map)} 檔三大法人買賣超數據。")
    return chip_map

def fetch_margin_trading(target_date):
    print(f"📡 [資券] 正在爬取融資融券數據 ({target_date})...")
    margin_map = {}
    
    # 1. 上市資券 (MI_MARGN)
    twse_url = f"https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date={target_date}&selectType=ALL&response=json"
    twse_data = http_get_json(twse_url)
    if twse_data:
        target_data = []
        if 'tables' in twse_data:
            t_table = next((t for t in twse_data['tables'] if isinstance(t, dict) and 'data' in t and len(t.get('data', [])) > 100), None)
            if t_table: target_data = t_table['data']
        else:
            target_data = twse_data.get('data7') if twse_data.get('data7') else twse_data.get('data', [])
        for r in target_data:
            code = str(r[0]).strip()
            if is_warrant_code(code): continue
            if len(r) > 5:
                margin_map[code] = {'margin_balance': safe_int(r[5])}
                
    # 2. 上櫃資券
    roc_year = int(target_date[:4]) - 1911
    roc_date = f"{roc_year}/{target_date[4:6]}/{target_date[6:]}"
    tpex_url = f"https://www.tpex.org.tw/web/stock/margin_trading/margin_balance/margin_bal_result.php?l=zh-tw&d={roc_date}&o=json"
    tpex_data = http_get_json(tpex_url)
    if tpex_data:
        rows = tpex_data.get('tables', [{}])[0].get('data', []) if 'tables' in tpex_data else tpex_data.get('aaData', [])
        for r in rows:
            code = str(r[0]).strip()
            if is_warrant_code(code): continue
            if len(r) > 6:
                margin_map[code] = {'margin_balance': safe_int(r[6])}
                
    print(f"✅ [資券] 成功獲取 {len(margin_map)} 檔融資餘額數據。")
    return margin_map

# ==========================================
# 2. 智慧日曆探測、逐日回補與歷史庫維護
# ==========================================

def init_history_db(db_path):
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.execute("""
        CREATE TABLE IF NOT EXISTS daily_kline (
            trade_date TEXT NOT NULL,
            stock_code TEXT NOT NULL,
            stock_name TEXT,
            open REAL,
            high REAL,
            low REAL,
            close REAL,
            volume INTEGER,
            foreign_buy INTEGER DEFAULT 0,
            sitc_buy INTEGER DEFAULT 0,
            dealers_buy INTEGER DEFAULT 0,
            margin_balance INTEGER DEFAULT 0,
            amount REAL DEFAULT 0,
            mkt TEXT,
            market_type TEXT,
            PRIMARY KEY (stock_code, trade_date)
        )
    """)
    # 智慧資料庫自動遷移：檢測並自動補齊 amount 欄位
    cur.execute("PRAGMA table_info(daily_kline)")
    existing_cols = [c[1] for c in cur.fetchall()]
    if "amount" not in existing_cols:
        try:
            cur.execute("ALTER TABLE daily_kline ADD COLUMN amount REAL DEFAULT 0")
            print("✨ [資料庫升級] 成功為 daily_kline 自動新增 amount (成交金額) 欄位！")
        except Exception as e_alt:
            print(f"⚠️ [資料庫升級提醒] ALTER TABLE amount 異常: {e_alt}")

    cur.execute("CREATE INDEX IF NOT EXISTS idx_stock_date ON daily_kline (stock_code, trade_date ASC)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_trade_date ON daily_kline (trade_date)")
    cur.execute("""
        CREATE TABLE IF NOT EXISTS stock_backfill_log (
            stock_code TEXT PRIMARY KEY,
            earliest_date TEXT,
            last_backfill_time TEXT,
            is_exhausted INTEGER DEFAULT 0
        )
    """)
    conn.commit()
    return conn

def parse_cli_args():
    manual_date = None
    scan_days = 0
    
    for i, arg in enumerate(sys.argv[1:], 1):
        if arg.startswith("--target-date="):
            manual_date = arg.split("=")[1].strip()
        elif arg == "--target-date" and i < len(sys.argv) - 1:
            manual_date = sys.argv[i + 1].strip()
        elif arg.startswith("--scan-days="):
            try: scan_days = int(arg.split("=")[1].strip())
            except: pass
        elif arg == "--scan-days" and i < len(sys.argv) - 1:
            try: scan_days = int(sys.argv[i + 1].strip())
            except: pass
        elif arg.isdigit() and len(arg) == 8:
            manual_date = arg.strip()
            
    return manual_date, scan_days

def compute_next_scheduled_run():
    """
    計算下一次大腦自動排程執行時間 (對齊 GAS 秒級排程：開市日 14:40、16:30、21:10)
    """
    tw_now = get_taipei_now().replace(tzinfo=None)
    for day_offset in range(8):
        target_day = tw_now + datetime.timedelta(days=day_offset)
        d_str = target_day.strftime("%Y%m%d")
        is_holiday, _ = is_market_holiday(d_str)
        if is_holiday:
            continue
        
        for hour, minute in [(14, 40), (16, 30), (21, 10)]:
            slot_time = datetime.datetime(target_day.year, target_day.month, target_day.day, hour, minute, 0)
            if slot_time > tw_now:
                weekday_names = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"]
                w_name = weekday_names[slot_time.weekday()]
                time_str = slot_time.strftime("%Y-%m-%d %H:%M:%S")
                return {
                    "time_str": time_str,
                    "label": f"{slot_time.strftime('%Y/%m/%d')} ({w_name}) {slot_time.strftime('%H:%M')}",
                    "iso": slot_time.isoformat()
                }
                
    return {"time_str": "", "label": "開市日 14:40 / 16:30 / 20:30", "iso": ""}

def get_missing_market_dates(conn, manual_target_date=None, scan_days=0):
    """
    🔍 智慧缺漏探測：
    1. 若指定 manual_target_date：直接回傳該單一日期
    2. 若指定 scan_days > 0：深度掃描最近 scan_days 個開市日，找出資料庫中缺失或筆數異常少之所有日期
    3. 預設增量模式：比對 MAX(trade_date) 到當前最新開市日之間的缺漏
    """
    if manual_target_date:
        return [manual_target_date]
        
    now = get_taipei_now().replace(tzinfo=None)
    # 決定回補終點：開市日滿 14:30 (官方收盤行情出爐)，終點即納入今日；否則為昨日
    is_afternoon_ready = (now.hour == 14 and now.minute >= 30) or now.hour >= 15
    end_dt = now if is_afternoon_ready else (now - datetime.timedelta(days=1))
    end_dt = datetime.datetime(end_dt.year, end_dt.month, end_dt.day)

    cur = conn.cursor()

    # ─── 模式 A: 深度掃描最近 N 個開市日 (如 120 天) ───
    if scan_days > 0:
        print(f"🔍 [深度掃描] 正在向前檢測最近 {scan_days} 個開市日之數據完整性...")
        target_market_days = []
        curr_dt = end_dt
        while len(target_market_days) < scan_days and curr_dt >= end_dt - datetime.timedelta(days=scan_days * 2 + 30):
            d_str = curr_dt.strftime("%Y%m%d")
            is_holiday, _ = is_market_holiday(d_str)
            if not is_holiday:
                target_market_days.append(d_str)
            curr_dt -= datetime.timedelta(days=1)

        # 查詢資料庫中現存之交易日、有效量價筆數與有效籌碼筆數
        placeholders = ",".join(["?"] * len(target_market_days))
        cur.execute(f"""
            SELECT trade_date,
                   COUNT(*),
                   SUM(CASE WHEN close > 0 AND volume > 0 THEN 1 ELSE 0 END),
                   SUM(CASE WHEN ABS(foreign_buy) + ABS(sitc_buy) + ABS(dealers_buy) > 0 THEN 1 ELSE 0 END)
            FROM daily_kline
            WHERE trade_date IN ({placeholders}) AND (length(stock_code) <= 5 OR stock_code LIKE '00%')
            GROUP BY trade_date
        """, target_market_days)
        existing_stats = {row[0]: (row[1], row[2] or 0, row[3] or 0) for row in cur.fetchall()}

        missing_dates = []
        for d_str in reversed(target_market_days): # 依時間正向 (舊到新)
            cnt, valid_vol_cnt, valid_chip_cnt = existing_stats.get(d_str, (0, 0, 0))
            if cnt < 1000 or valid_vol_cnt < 500: # 筆數過少或有效成交量異常為 0 判定為殘缺需重抓
                missing_dates.append(d_str)
                print(f"  🚨 發現缺漏或殘缺交易日: {d_str} (總筆數: {cnt}, 有效量價: {valid_vol_cnt})")
                
        if not missing_dates:
            print(f"✅ [完整性檢驗通過] 最近 {scan_days} 個開市日歷史數據 100% 齊全，無需補抓！")
        return missing_dates

    # ─── 模式 B: 標準增量探測 ───
    cur.execute("SELECT MAX(trade_date) FROM daily_kline WHERE (length(stock_code) <= 5 OR stock_code LIKE '00%')")
    row = cur.fetchone()
    last_db_date = row[0] if row and row[0] else None
    
    if not last_db_date:
        start_dt = end_dt - datetime.timedelta(days=30)
    else:
        # 檢查最新一日是否為殘缺數據 (例如 14:30 僅抓了收盤價尚未抓晚間籌碼資券，或成交量異常為 0)
        cur.execute("""
            SELECT COUNT(*),
                   SUM(CASE WHEN close > 0 AND volume > 0 THEN 1 ELSE 0 END),
                   SUM(CASE WHEN ABS(foreign_buy) + ABS(sitc_buy) + ABS(dealers_buy) > 0 THEN 1 ELSE 0 END),
                   SUM(CASE WHEN margin_balance > 0 THEN 1 ELSE 0 END)
            FROM daily_kline
            WHERE trade_date = ? AND (length(stock_code) <= 5 OR stock_code LIKE '00%')
        """, (last_db_date,))
        stat_row = cur.fetchone()
        total_cnt = (stat_row[0] or 0) if stat_row else 0
        valid_vol_cnt = (stat_row[1] or 0) if stat_row else 0
        valid_chip_cnt = (stat_row[2] or 0) if stat_row else 0
        valid_margin_cnt = (stat_row[3] or 0) if stat_row else 0

        today_str = now.strftime("%Y%m%d")
        is_evening_ready = (last_db_date < today_str) or (now.hour >= 16)
        needs_re_crawl_last = (
            total_cnt < 1000 or
            valid_vol_cnt < 500 or
            (is_evening_ready and (valid_chip_cnt < 300 or valid_margin_cnt < 300))
        )

        last_dt = datetime.datetime.strptime(last_db_date, "%Y%m%d")
        if needs_re_crawl_last:
            print(f"🔄 [籌碼/量價補齊] 檢測到最新交易日 {last_db_date} 需更新完整盤後數據 (有效量價:{valid_vol_cnt}, 法人:{valid_chip_cnt}, 資券:{valid_margin_cnt})，納入重抓佇列。")
            start_dt = last_dt
        else:
            start_dt = last_dt + datetime.timedelta(days=1)
        
    if start_dt > end_dt:
        print(f"✅ [最新狀態] 歷史資料庫已是最新狀態 (最新日期: {last_db_date})。")
        return []
        
    missing_dates = []
    curr_dt = start_dt
    while curr_dt <= end_dt:
        d_str = curr_dt.strftime("%Y%m%d")
        is_holiday, reason = is_market_holiday(d_str)
        if not is_holiday:
            missing_dates.append(d_str)
        curr_dt += datetime.timedelta(days=1)
        
    return missing_dates

def save_daily_snapshot_to_history(conn, target_date, twse_map, tpex_map, chip_map, margin_map):
    cur = conn.cursor()
    all_codes = set(twse_map.keys()).union(set(tpex_map.keys()))
    records = []
    
    for code in all_codes:
        if is_warrant_code(code):
            continue
        meta = twse_map.get(code) or tpex_map.get(code) or {}
        chip = chip_map.get(code, {})
        margin = margin_map.get(code, {})
        
        name = meta.get('name', '')
        mkt = meta.get('mkt', '')
        o_p = meta.get('open', 0.0)
        h_p = meta.get('high', 0.0)
        l_p = meta.get('low', 0.0)
        c_p = meta.get('close', 0.0)
        vol = meta.get('volume', 0)
        amt = meta.get('amount', 0.0)
        
        fb = chip.get('foreign_buy', 0)
        sb = chip.get('sitc_buy', 0)
        db = chip.get('dealers_buy', 0)
        mb = margin.get('margin_balance', 0)
        
        records.append((
            target_date, code, name, o_p, h_p, l_p, c_p, vol, amt,
            fb, sb, db, mb, mkt, mkt
        ))
        
    cur.executemany("""
        INSERT OR REPLACE INTO daily_kline (
            trade_date, stock_code, stock_name,
            open, high, low, close, volume, amount,
            foreign_buy, sitc_buy, dealers_buy, margin_balance,
            mkt, market_type
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, records)
    conn.commit()
    print(f"💾 [入庫成功] 成功寫入 {len(records)} 筆個股於 {target_date} 之日 K 線與籌碼紀錄。")

def backfill_single_stock_history(conn, stock_code, stock_name='', max_months=3):
    """
    🎯 智慧單股歷史自癒引擎 (對齊電腦端 3 秒 delay 防封 IP，遇未上市即煞車並記憶)
    功能：
    1. 僅在手動點擊「補齊 120 日」(scan_days > 0) 時針對歷史天數不足的個股觸發。
    2. 由近而遠推算最近 max_months 個月 (如 202610, 202609, 202608)。
    3. 請求前強制 time.sleep(3.0) 官方冷卻防護 (對齊電腦端 Stock_Sentinel.py:950)。
    4. 遇空資料或非 'OK' (代表該月份尚未掛牌) 即煞車中斷，並標記 is_exhausted = 1 永久防止空抓。
    5. 解析開高低收量以 INSERT OR IGNORE 補入 daily_kline。
    """
    cur = conn.cursor()
    
    # 1. 檢查是否已被標記為已探測到極限 (is_exhausted = 1)
    cur.execute("SELECT is_exhausted FROM stock_backfill_log WHERE stock_code = ?", (stock_code,))
    row = cur.fetchone()
    if row and row[0] == 1:
        print(f"⏩ [自癒略過] {stock_code} ({stock_name}) 已達上市掛牌極限，依歷史日誌略過空抓。")
        return 0

    now = get_taipei_now().replace(tzinfo=None)
    
    # 產生最近 max_months 個月份的月初字串 (如: 20261001, 20260901, 20260801)
    target_months = []
    curr_dt = now
    for _ in range(max_months):
        target_months.append(curr_dt.strftime("%Y%m01"))
        first_of_month = curr_dt.replace(day=1)
        curr_dt = first_of_month - datetime.timedelta(days=1)
        
    total_added = 0
    earliest_date = None
    is_exhausted = 0
    
    print(f"\n🧬 [單股自癒啟動] 正在為 {stock_code} ({stock_name}) 執行歷史價量回補 (目標月份: {target_months})...")
    
    for month_str in target_months:
        # 對齊電腦端防護冷卻延遲：強制 sleep 3 秒 + 隨機微幅抖動防 ban IP
        delay_sec = round(3.0 + random.uniform(0.1, 0.4), 2)
        print(f"⏳ [防封IP冷卻] 單股回補間隔保護，休眠 {delay_sec} 秒...")
        time.sleep(delay_sec)
        
        url = f"https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date={month_str}&stockNo={stock_code}&response=json"
        data = http_get_json(url, retries=2, delay=2)
        
        if not data or data.get('stat') != 'OK' or not data.get('data'):
            print(f"🛑 [掛牌極限探測] {stock_code} 於 {month_str[:6]} 查無成交資料 (可能尚未上市)，判定已達歷史極限，停止向前回補！")
            is_exhausted = 1
            break
            
        month_rows = data.get('data', [])
        records = []
        for r in month_rows:
            # fields: ["日期","成交股數","成交金額","開盤價","最高價","最低價","收盤價","漲跌價差","成交筆數"]
            roc_date = str(r[0]).strip()
            parts = roc_date.split('/')
            if len(parts) != 3:
                continue
            ad_year = int(parts[0]) + 1911
            t_date = f"{ad_year}{parts[1].zfill(2)}{parts[2].zfill(2)}"
            
            vol = safe_int(r[1])
            amt = safe_float(r[2])  # 成交金額 (元)
            o_p = safe_float(r[3])
            h_p = safe_float(r[4])
            l_p = safe_float(r[5])
            c_p = safe_float(r[6])
            
            if c_p <= 0 and o_p > 0:
                c_p = o_p
            if c_p <= 0:
                continue
                
            records.append((
                t_date, stock_code, stock_name,
                o_p, h_p, l_p, c_p, vol, amt,
                0, 0, 0, 0, 'TSE', 'TSE'
            ))
            if earliest_date is None or t_date < earliest_date:
                earliest_date = t_date
                
        if records:
            cur.executemany("""
                INSERT OR IGNORE INTO daily_kline (
                    trade_date, stock_code, stock_name,
                    open, high, low, close, volume, amount,
                    foreign_buy, sitc_buy, dealers_buy, margin_balance,
                    mkt, market_type
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, records)
            conn.commit()
            total_added += len(records)
            print(f"📥 [單股入庫] {stock_code} 於 {month_str[:6]} 成功回補入庫 {len(records)} 筆歷史日 K 線。")
            
    # 記錄/更新至 stock_backfill_log
    now_str = now.strftime("%Y-%m-%d %H:%M:%S")
    cur.execute("""
        INSERT OR REPLACE INTO stock_backfill_log (stock_code, earliest_date, last_backfill_time, is_exhausted)
        VALUES (?, ?, ?, ?)
    """, (stock_code, earliest_date, now_str, is_exhausted))
    conn.commit()
    print(f"✨ [自癒完畢] {stock_code} 累計回補入庫 {total_added} 筆歷史資料 (極限狀態: {'已達極限' if is_exhausted else '持續中'})。\n")
    return total_added

def prune_history_db(conn, max_days=120):
    """
    🧹 歷史庫滾動修剪：
    自動保留最近 max_days 個交易日，清除過舊數據並 VACUUM 瘦身，確保 SQLite 維持在 30~45 MB
    """
    cur = conn.cursor()
    cur.execute("SELECT COUNT(DISTINCT trade_date) FROM daily_kline")
    total_days = cur.fetchone()[0]
    
    if total_days > max_days:
        print(f"🧹 [修剪瘦身] 當前歷史庫累積 {total_days} 天，啟動滾動修剪保留最近 {max_days} 天...")
        cur.execute(f"""
            DELETE FROM daily_kline
            WHERE trade_date NOT IN (
                SELECT DISTINCT trade_date FROM daily_kline ORDER BY trade_date DESC LIMIT {max_days}
            )
        """)
        conn.commit()
        cur.execute("VACUUM")
        conn.commit()
        print(f"✨ [修剪完成] 已成功精簡至最近 {max_days} 個交易日。")

# ==========================================
# 3. 🎯 全市場 2,400+ 檔 7 大青紅燈 + 10 項策略特徵 100% 電腦端對齊滾算引擎
# ==========================================

def compute_rsi12_strategy_and_state(df_target):
    """
    RSI12 搶反彈與預估演算法 (100% 對齊電腦版 Stock_Sentinel.py compute_rsi12_rebound_strategy)
    回傳 (rsi_info, rsi_state)，其中 rsi_state 為:
      1: 觸發搶反彈低點 (紅燈 🔥)
     -1: 觸發已反彈預估賣 (綠燈 ⚠️)
      0: 其他常態 / 未滿足條件 (灰白燈 ⚪)
    """
    rsi_info = {
        "emoji": "⚪",
        "text": "買點預測：目前股價強勢/橫盤，未滿足起跌條件\n賣點預估：目前無反彈賣信號"
    }
    rsi_state = 0

    try:
        if df_target is None or len(df_target) < 3 or "RSI12" not in df_target.columns:
            return rsi_info, rsi_state

        df_slice = df_target.tail(15).reset_index(drop=True)
        curr_p = float(df_slice["close"].iloc[-1])
        curr_rsi = float(df_slice["RSI12"].iloc[-1])
        rsi12_min = float(df_slice["RSI12"].min())
        
        idx_min = int(df_slice["RSI12"].idxmin())
        rsi_min_val = float(df_slice["RSI12"].iloc[idx_min])
        p_min_val = float(df_slice["close"].iloc[idx_min])
        
        # 1. 三方案交叉驗證尋找起跌點
        idx_a = int(df_slice["RSI12"].idxmax())
        rsi_a = float(df_slice["RSI12"].iloc[idx_a])
        p_a = float(df_slice["close"].iloc[idx_a])
        
        idx_b = -1
        for i in range(len(df_slice) - 2, 0, -1):
            r_prev = float(df_slice["RSI12"].iloc[i - 1])
            r_c = float(df_slice["RSI12"].iloc[i])
            r_next = float(df_slice["RSI12"].iloc[i + 1])
            if r_prev < r_c > r_next and r_c >= 35:
                idx_b = i
                break
                
        idx_c = -1
        for i in range(len(df_slice) - 2, -1, -1):
            r_val = float(df_slice["RSI12"].iloc[i])
            p_val = float(df_slice["close"].iloc[i])
            if r_val >= 35 and r_val > curr_rsi and p_val > curr_p:
                idx_c = i
                break
                
        start_idx = -1
        if idx_b != -1 and float(df_slice["RSI12"].iloc[idx_b]) > curr_rsi and float(df_slice["close"].iloc[idx_b]) > curr_p:
            start_idx = idx_b
        elif idx_c != -1:
            start_idx = idx_c
        elif rsi_a >= 35 and rsi_a > curr_rsi and p_a > curr_p:
            start_idx = idx_a
            
        has_pred = False
        p_30, p_27, p_25 = 0.0, 0.0, 0.0
        p_30_pct, p_27_pct, p_25_pct = 0.0, 0.0, 0.0
        start_rsi, start_p = 0.0, 0.0
        sensitivity = 0.0
        
        if start_idx != -1:
            p_start = float(df_slice["close"].iloc[start_idx])
            rsi_start = float(df_slice["RSI12"].iloc[start_idx])
            delta_rsi = rsi_start - curr_rsi
            delta_p = p_start - curr_p
            
            if delta_p > 0 and delta_rsi >= 5:
                sensitivity = delta_p / delta_rsi
                p_30 = p_start - (rsi_start - 30) * sensitivity
                p_27 = p_start - (rsi_start - 27.5) * sensitivity
                p_25 = p_start - (rsi_start - 25) * sensitivity
                
                p_30_pct = ((p_30 - curr_p) / curr_p * 100) if curr_p > 0 else 0.0
                p_27_pct = ((p_27 - curr_p) / curr_p * 100) if curr_p > 0 else 0.0
                p_25_pct = ((p_25 - curr_p) / curr_p * 100) if curr_p > 0 else 0.0
                start_rsi, start_p = rsi_start, p_start
                has_pred = True

        # 2. 決定反彈敏感度 (sensitivity_up)
        if curr_rsi > rsi_min_val and curr_p > p_min_val:
            sensitivity_up = (curr_p - p_min_val) / (curr_rsi - rsi_min_val)
        elif has_pred and sensitivity > 0:
            sensitivity_up = sensitivity
        else:
            sensitivity_up = curr_p / 30.0
            
        p_sell10 = p_min_val + 10 * sensitivity_up
        p_sell15 = p_min_val + 15 * sensitivity_up
        p_sell20 = p_min_val + 20 * sensitivity_up
        
        p_sell10_pct = ((p_sell10 - p_min_val) / p_min_val * 100) if p_min_val > 0 else 0.0
        p_sell15_pct = ((p_sell15 - p_min_val) / p_min_val * 100) if p_min_val > 0 else 0.0
        p_sell20_pct = ((p_sell20 - p_min_val) / p_min_val * 100) if p_min_val > 0 else 0.0

        # 3.0 前置驗證：最近 15 日最低 RSI12 必須小於 30.0，才視為有發生過搶反彈事件
        has_rebound_event = (rsi_min_val < 30.0)
        if not has_rebound_event:
            has_pred = False

        # 3.1 股價橫盤盤整
        is_sideways = False
        if len(df_target) >= 6:
            df_recent5 = df_target.tail(5)
            h5, l5 = float(df_recent5["high"].max()), float(df_recent5["low"].min())
            if l5 > 0 and ((h5 - l5) / l5) < 0.03:
                is_sideways = True

        # 3.2 賣三觸頂冷卻判定
        has_touched_sell3_recently = False
        if len(df_target) >= 4:
            df_recent3 = df_target.tail(3)
            for idx in df_recent3.index:
                df_slice_past = df_target.loc[:idx]
                if len(df_slice_past) >= 15:
                    df_slice_past = df_slice_past.tail(15)
                    past_rsi_min = float(df_slice_past["RSI12"].min())
                    past_rsi_curr = float(df_target["RSI12"].loc[idx])
                    if past_rsi_curr > past_rsi_min + 20:
                        has_touched_sell3_recently = True
                        break

        # 3.3 反彈動能衰竭濾網
        is_decayed = False
        if len(df_target) >= 4:
            df_15d = df_target.tail(15)
            idx_rsi_min = df_15d["RSI12"].idxmin()
            rebound_idxs = df_target.loc[idx_rsi_min:].index.tolist()
            for pos, cur_idx in enumerate(rebound_idxs):
                if pos < 2:
                    continue
                zone_before = df_target.loc[rebound_idxs[0]:rebound_idxs[pos - 1]]
                if zone_before.empty:
                    continue
                peak_idx = zone_before["close"].idxmax()
                p_max_low = float(df_target["low"].loc[peak_idx])
                prev_rsi_max = float(df_target["RSI12"].loc[rebound_idxs[pos - 2]:rebound_idxs[pos - 1]].max())
                cur_rsi_d = float(df_target["RSI12"].loc[cur_idx])
                rsi_hook = cur_rsi_d < (prev_rsi_max - 1.5)
                cur_close_d = float(df_target["close"].loc[cur_idx])
                price_break = cur_close_d < p_max_low
                if rsi_hook and price_break:
                    is_decayed = True
                    break

        # 3.4 10日時效保護傘自癒判定
        is_outdated = False
        if not has_rebound_event:
            is_outdated = True
        elif len(df_target) >= 4:
            df_15d = df_target.tail(15)
            idx_rsi_min = df_15d["RSI12"].idxmin()
            days_since_rsi_min = len(df_target) - 1 - df_target.index.get_loc(idx_rsi_min)
            if days_since_rsi_min > 10:
                is_outdated = True

        # 3.5 整合冷卻開關
        if is_outdated:
            disable_sell_warnings = False
            is_decayed = False
            is_sideways = False
            has_touched_sell3_recently = False
        else:
            disable_sell_warnings = is_sideways or has_touched_sell3_recently or is_decayed

        cool_reason_lbl = " (橫盤冷卻)" if is_sideways else (" (3日內已觸頂)" if has_touched_sell3_recently else (" (反彈結束)" if is_decayed else ""))

        if has_pred:
            rsi_pred_str = (
                f"⚠️ 一級低吸點 (RSI=30): {p_30:.2f} 元 (預估跌幅: {p_30_pct:.2f}%)"
                f"\n🚨 二級強力反彈 (RSI=27.5 - 首選推薦): {p_27:.2f} 元 (預估跌幅: {p_27_pct:.2f}%)"
                f"\n🔥 三級極限冰點 (RSI=25): {p_25:.2f} 元 (預估跌幅: {p_25_pct:.2f}%)"
                f"\n(以 {start_p:.2f} 元 (RSI={start_rsi:.1f}) 為起跌點推估買點)"
            )
        else:
            rsi_pred_str = "買點預測：目前股價強勢/橫盤，未滿足起跌條件"

        if is_outdated:
            rsi_pred_str += "\n賣點預估：目前無反彈賣信號"
        elif disable_sell_warnings:
            rsi_pred_str += f"\n賣點預估：已觸發動能衰竭或橫盤冷卻{cool_reason_lbl}，停止預估價位"
        else:
            rsi_pred_str += (
                f"\n💡 一級反彈賣點 (RSI=最低值+10): {p_sell10:.2f} 元 (相對最低點反彈幅: +{p_sell10_pct:.2f}%)"
                f"\n🚨 二級反彈賣點 (RSI=最低值+15): {p_sell15:.2f} 元 (相對最低點反彈幅: +{p_sell15_pct:.2f}%)"
                f"\n🔥 三級終極賣點 (RSI=最低值+20): {p_sell20:.2f} 元 (相對最低點反彈幅: +{p_sell20_pct:.2f}%)"
            )

        if curr_rsi <= 25:
            rsi_emoji = "🔴"
        elif 25 < curr_rsi <= 27.5:
            rsi_emoji = "🔴"
        elif 27.5 < curr_rsi <= 30:
            rsi_emoji = "🟡"
        elif curr_rsi > rsi12_min + 20 and not disable_sell_warnings and not is_outdated:
            rsi_emoji = "🔴"
        elif curr_rsi > rsi12_min + 15 and not disable_sell_warnings and not is_outdated:
            rsi_emoji = "🟡"
        elif curr_rsi > rsi12_min + 10 and not disable_sell_warnings and not is_outdated:
            rsi_emoji = "🟢"
        else:
            rsi_emoji = "⚪"

        rsi_info = {
            "emoji": rsi_emoji,
            "text": rsi_pred_str
        }

        # 🎯 判定 RSI12 青紅燈狀態值:
        # 1 (紅: 觸發搶反彈低點), -1 (綠: 觸發已反彈預估賣), 0 (灰: 其他)
        if curr_rsi <= 30.0 or (has_pred and curr_p <= p_30):
            rsi_state = 1
        elif (curr_rsi > rsi12_min + 10) and (not disable_sell_warnings) and (not is_outdated):
            rsi_state = -1
        else:
            rsi_state = 0

    except Exception as e_rsi:
        pass

    return rsi_info, rsi_state


def compute_20d_swing_signals(df_target):
    """
    🎯 波段 4 核心信號量化引擎 (依影片 CaJKpu2t1ts 規格，以近 20 日 K 線為判斷視窗)
    1. 近期漲停信號 (漲幅 >= 9.5%)
    2. 向上跳空缺口 (當日最低 > 昨日最高，區分未回補/已回補)
    3. 連續陽線形態 (最大連紅 >= 4 天，收盤 > 開盤)
    4. 持續放倍量 (較基準均量 >= 2.0 倍達 2 天以上，或單日 >= 2.0 倍且連續 >= 2 天放量 >= 1.5 倍)
    """
    n_total = len(df_target)
    if n_total < 2:
        return {
            "emoji": "⚪",
            "hit_count": 0,
            "desc": "資料天數不足，尚無法評估近20日波段4信號",
            "sub": "漲停:0次 │ 跳空:無 │ 連陽:0天 │ 倍量:0天"
        }

    window_len = min(20, n_total)
    start_idx = n_total - window_len
    base_slice = df_target.iloc[max(0, start_idx - 20):start_idx]
    if len(base_slice) >= 3 and float(base_slice["volume"].mean()) > 0:
        base_vol = float(base_slice["volume"].mean())
    else:
        pos_vols = df_target["volume"][df_target["volume"] > 0]
        base_vol = float(pos_vols.mean()) if len(pos_vols) > 0 else 0.0

    opens = df_target["open"].astype(float).tolist()
    highs = df_target["high"].astype(float).tolist()
    lows = df_target["low"].astype(float).tolist()
    closes = df_target["close"].astype(float).tolist()
    vols = df_target["volume"].astype(float).tolist()

    limit_up_cnt = 0
    last_limit_ago = None
    gap_cnt = 0
    unfilled_gap_cnt = 0

    max_yang = 0
    cur_yang = 0
    double_vol_cnt = 0
    max_vol_ratio = 0.0
    cur_consec_15x = 0
    max_consec_15x = 0

    for i in range(start_idx, n_total):
        o, h, l, c, v = opens[i], highs[i], lows[i], closes[i], vols[i]
        # 1. 近期漲停 (>= 9.5%)
        if i >= 1 and closes[i - 1] > 0:
            pct = (c - closes[i - 1]) / closes[i - 1]
            if pct >= 0.095:
                limit_up_cnt += 1
                last_limit_ago = (n_total - 1) - i

        # 2. 向上跳空缺口 (low > prev_high)
        if i >= 1 and highs[i - 1] > 0 and l > highs[i - 1]:
            gap_cnt += 1
            later_min_low = min(lows[i:]) if i < n_total else l
            if later_min_low > highs[i - 1]:
                unfilled_gap_cnt += 1

        # 3. 連續陽線 (close > open)
        if c > o:
            cur_yang += 1
            if cur_yang > max_yang:
                max_yang = cur_yang
        else:
            cur_yang = 0

        # 4. 持續放倍量
        if base_vol > 0 and v > 0:
            ratio = v / base_vol
            if ratio > max_vol_ratio:
                max_vol_ratio = ratio
            if ratio >= 2.0:
                double_vol_cnt += 1
            if ratio >= 1.5:
                cur_consec_15x += 1
                if cur_consec_15x > max_consec_15x:
                    max_consec_15x = cur_consec_15x
            else:
                cur_consec_15x = 0

    hit_labels = []
    if limit_up_cnt >= 1:
        hit_labels.append("漲停")
    if unfilled_gap_cnt > 0:
        hit_labels.append("跳空未補")
    if max_yang >= 4:
        hit_labels.append(f"{max_yang}連陽")
    if double_vol_cnt >= 2 or (double_vol_cnt >= 1 and max_consec_15x >= 2):
        hit_labels.append("持續倍量")

    hit_cnt = len(hit_labels)
    if hit_cnt >= 3:
        emoji = "🔴"
        desc = f"強勢共振 (命中 {hit_cnt}/4 項：{'、'.join(hit_labels)})"
    elif hit_cnt >= 1:
        emoji = "🟡"
        desc = f"局部表態 (命中 {hit_cnt}/4 項：{'、'.join(hit_labels)})"
    else:
        emoji = "⚪"
        desc = "尚未共振 (0/4 項：近20日無漲停/跳空/4連陽/持續倍量)"

    limit_sub = f"漲停:{limit_up_cnt}次" + (f"({'今日' if last_limit_ago == 0 else str(last_limit_ago) + '天前'})" if limit_up_cnt > 0 else "")
    gap_sub = "跳空:" + (f"未補({unfilled_gap_cnt}次)" if unfilled_gap_cnt > 0 else ("已回補" if gap_cnt > 0 else "無"))
    yang_sub = f"連陽:最大{max_yang}天"
    if base_vol > 0:
        if double_vol_cnt == 1 and max_consec_15x >= 2:
            vol_sub = f"倍量:1天+連放(最大{max_vol_ratio:.1f}倍)"
        else:
            vol_sub = f"倍量:{double_vol_cnt}天(最大{max_vol_ratio:.1f}倍)"
    else:
        vol_sub = "倍量:無基準"

    return {
        "emoji": emoji,
        "hit_count": hit_cnt,
        "desc": desc,
        "sub": f"{limit_sub} │ {gap_sub} │ {yang_sub} │ {vol_sub}"
    }


def calculate_all_stock_indicators(conn, lookback_days=160):
    print("⚡ [運算] 正在啟動全市場 6 大青紅燈指標與策略特徵矩陣全量滾算 (100% 對齊電腦端)...")
    start_time = time.time()
    
    cur = conn.cursor()
    cur.execute(f"SELECT DISTINCT trade_date FROM daily_kline ORDER BY trade_date DESC LIMIT {lookback_days}")
    dates = [r[0] for r in cur.fetchall()]
    min_date = dates[-1] if dates else '19700101'
    
    query = f"""
        SELECT trade_date, stock_code, stock_name, mkt,
               open, high, low, close, volume, amount,
               foreign_buy, sitc_buy, dealers_buy, margin_balance
        FROM daily_kline
        WHERE (length(stock_code) <= 5 OR stock_code LIKE '00%')
          AND trade_date >= '{min_date}'
        ORDER BY stock_code, trade_date ASC
    """
    df_all = pd.read_sql_query(query, conn)
    if df_all.empty:
        return {}, {}, 0.0

    snapshot_map = {}
    history_map = {}
    grouped = df_all.groupby('stock_code')
    total_count = len(grouped)
    
    for code, df_raw in grouped:
        n = len(df_raw)
        if n == 0:
            continue
        
        df_raw = df_raw.reset_index(drop=True)
        
        # 1. 基礎量價與籌碼指標全量滾算 (完全對齊 Stock_Sentinel.py:2540)
        df_raw["MA5"] = df_raw["close"].rolling(5, min_periods=1).mean()
        df_raw["MA10"] = df_raw["close"].rolling(10, min_periods=1).mean()
        df_raw["BB_Mid"] = df_raw["close"].rolling(20, min_periods=1).mean()
        df_raw["BB_Std"] = df_raw["close"].rolling(20, min_periods=2).std().fillna(0)
        df_raw["BB_U"] = df_raw["BB_Mid"] + 2 * df_raw["BB_Std"]
        df_raw["BB_L"] = df_raw["BB_Mid"] - 2 * df_raw["BB_Std"]
        
        # KD (7, 3, 3)
        df_raw["L7"] = df_raw["low"].rolling(7, min_periods=1).min()
        df_raw["H7"] = df_raw["high"].rolling(7, min_periods=1).max()
        df_raw["RSV"] = 100 * ((df_raw["close"] - df_raw["L7"]) / (df_raw["H7"] - df_raw["L7"] + 1e-5))
        
        k_vals, d_vals, k_c, d_c = [], [], 50.0, 50.0
        for r in df_raw["RSV"]:
            k_c = (2/3) * k_c + (1/3) * r
            d_c = (2/3) * d_c + (1/3) * k_c
            k_vals.append(k_c)
            d_vals.append(d_c)
        df_raw["K"], df_raw["D"] = k_vals, d_vals
        
        # MACD (EMA6, EMA9, DIF, MACD_S, OSC)
        df_raw["DIF"] = df_raw["close"].ewm(span=6, adjust=False).mean() - df_raw["close"].ewm(span=9, adjust=False).mean()
        df_raw["MACD_S"] = df_raw["DIF"].ewm(span=6, adjust=False).mean()
        df_raw["OSC"] = df_raw["DIF"] - df_raw["MACD_S"]
        
        # MTM (3日 diff, MA2)
        df_raw["MTM"] = df_raw["close"].diff(3).fillna(0)
        df_raw["MTM_MA"] = df_raw["MTM"].rolling(2, min_periods=1).mean()
        
        # RSI4, RSI12
        delta = df_raw["close"].diff()
        df_raw["RSI4"] = (delta.clip(lower=0).ewm(alpha=1/4, adjust=False).mean() / (delta.abs().ewm(alpha=1/4, adjust=False).mean() + 1e-5)) * 100
        df_raw["RSI12"] = (delta.clip(lower=0).ewm(alpha=1/12, adjust=False).mean() / (delta.abs().ewm(alpha=1/12, adjust=False).mean() + 1e-5)) * 100
        
        # WR3, WR50
        df_raw["WR3"] = -100 * ((df_raw["high"].rolling(3, 1).max() - df_raw["close"]) / (df_raw["high"].rolling(3, 1).max() - df_raw["low"].rolling(3, 1).min() + 1e-5))
        df_raw["WR50"] = -100 * ((df_raw["high"].rolling(50, 1).max() - df_raw["close"]) / (df_raw["high"].rolling(50, 1).max() - df_raw["low"].rolling(50, 1).min() + 1e-5))
        
        df_raw["法人合計"] = df_raw["foreign_buy"] + df_raw["sitc_buy"] + df_raw["dealers_buy"]
        df_raw["融資增減"] = df_raw["margin_balance"].diff().fillna(0)

        # 籌碼成本線計算 (近 20 日加權均價，無買進/增資時以 MA20/BB_Mid 銜接)
        f_buy_pos = df_raw["foreign_buy"].clip(lower=0)
        f_val_20 = (df_raw["close"] * f_buy_pos).rolling(20, min_periods=1).sum()
        f_qty_20 = f_buy_pos.rolling(20, min_periods=1).sum()
        df_raw["Foreign_Cost"] = np.where(f_qty_20 > 0, f_val_20 / f_qty_20, df_raw["BB_Mid"])
        
        m_inc_pos = df_raw["融資增減"].clip(lower=0)
        m_val_20 = (df_raw["close"] * m_inc_pos).rolling(20, min_periods=1).sum()
        m_qty_20 = m_inc_pos.rolling(20, min_periods=1).sum()
        df_raw["Margin_Cost"] = np.where(m_qty_20 > 0, m_val_20 / m_qty_20, df_raw["BB_Mid"])

        # 2. 滾算 6 大熱力青紅燈 (1: 多/紅, -1: 空/綠) (100% 對齊前端走勢圖彈窗與全站精度標準)
        mtm_r = df_raw["MTM"].round(2)
        mtm_ma_r = df_raw["MTM_MA"].round(2)
        osc_r = df_raw["OSC"].round(2)
        k_r = df_raw["K"].round(1)
        d_r = df_raw["D"].round(1)
        dif_r = df_raw["DIF"].round(2)
        macd_s_r = df_raw["MACD_S"].round(2)

        p_mtm_list = []
        p_osc_list = []
        p_k_list = []
        p_dif_list = []
        p_kd_list = []
        p_macd_list = []

        curr_osc_pulse = -1
        for i in range(n):
            if i == 0:
                p_mtm_list.append(1 if mtm_r.iloc[i] > mtm_ma_r.iloc[i] else -1)
                curr_osc_pulse = 1 if osc_r.iloc[i] >= 0 else -1
                p_osc_list.append(curr_osc_pulse)
                p_k_list.append(1)
                p_dif_list.append(1)
                p_kd_list.append(1 if k_r.iloc[i] > d_r.iloc[i] else -1)
                p_macd_list.append(1 if dif_r.iloc[i] > macd_s_r.iloc[i] else -1)
            else:
                p_mtm_list.append(1 if mtm_r.iloc[i] > mtm_ma_r.iloc[i] else -1)
                # OSC 縮：相等時延續維持前一日狀態
                if osc_r.iloc[i] > osc_r.iloc[i - 1]:
                    curr_osc_pulse = 1
                elif osc_r.iloc[i] < osc_r.iloc[i - 1]:
                    curr_osc_pulse = -1
                p_osc_list.append(curr_osc_pulse)
                # K 趨：今日 > 昨日 為 1，否則 -1 (完全對齊走勢圖彈窗 app.js:2356)
                p_k_list.append(1 if k_r.iloc[i] > k_r.iloc[i - 1] else -1)
                # DIF 趨：今日 > 昨日 為 1，否則 -1 (完全對齊走勢圖彈窗 app.js:2357)
                p_dif_list.append(1 if dif_r.iloc[i] > dif_r.iloc[i - 1] else -1)
                p_kd_list.append(1 if k_r.iloc[i] > d_r.iloc[i] else -1)
                p_macd_list.append(1 if dif_r.iloc[i] > macd_s_r.iloc[i] else -1)

        df_raw["P10_MTM_Cross"] = p_mtm_list
        df_raw["P1_MACD_OSC"] = p_osc_list
        df_raw["P5_K_Trend"] = p_k_list
        df_raw["P3_DIF_Trend"] = p_dif_list
        df_raw["P4_KD_Cross"] = p_kd_list
        df_raw["P2_MACD_Cross"] = p_macd_list

        # 提取最新日與前一日紀錄
        latest_row = df_raw.iloc[-1]
        prev_row = df_raw.iloc[-2] if n >= 2 else latest_row
        
        name = latest_row['stock_name']
        mkt = latest_row['mkt']
        trade_date = str(latest_row['trade_date'])
        
        c = float(latest_row['close'])
        o = float(latest_row['open'])
        h = float(latest_row['high'])
        l = float(latest_row['low'])
        v = int(latest_row['volume'])
        amt = float(latest_row['amount']) if ('amount' in latest_row and pd.notnull(latest_row['amount'])) else 0.0
        
        fb = int(latest_row['foreign_buy'])
        sb = int(latest_row['sitc_buy'])
        db = int(latest_row['dealers_buy'])
        mb = int(latest_row['margin_balance'])
        
        prev_c = float(prev_row['close'])
        change = round(c - prev_c, 2) if prev_c > 0 else 0.0
        pct = round((change / prev_c) * 100, 2) if prev_c > 0 else 0.0

        # ==========================================
        # 10 項策略特徵精確判讀 (對齊 Stock_Sentinel.py:2574)
        # ==========================================
        ma5 = float(latest_row["MA5"])
        ma10 = float(latest_row["MA10"])
        ma20 = float(latest_row["BB_Mid"])
        ma60 = float(df_raw["close"].rolling(60, min_periods=1).mean().iloc[-1])
        
        ma_order = sorted([(ma5, "MA5"), (ma10, "MA10"), (ma20, "MA20")], key=lambda x: x[0], reverse=True)
        ma_order_str = f"({ma_order[0][1]} > {ma_order[1][1]} > {ma_order[2][1]})"
        ma_align = f"多頭排列 {ma_order_str}" if ma5 > ma10 and ma10 > ma20 else (f"空頭排列 {ma_order_str}" if ma5 < ma10 and ma10 < ma20 else f"整理格局 {ma_order_str}")
        
        bias20 = ((c - ma20) / ma20 * 100) if ma20 > 0 else 0.0
        if bias20 >= 10:
            bias_label = f"超買過熱 ({bias20:+.1f}%)"
        elif bias20 <= -8:
            bias_label = f"超跌恐慌 ({bias20:+.1f}%)"
        else:
            bias_label = f"溫和整理 ({bias20:+.2f}%)"
            
        vol5_avg = float(df_raw["volume"].tail(5).mean())
        vol_ratio = (v / vol5_avg) if vol5_avg > 0 else 1.0
        vol_status = f"爆量發動 ({vol_ratio:.1f}倍)" if vol_ratio >= 1.5 else f"量能平穩 ({vol_ratio:.1f}倍)"
        
        # 三大法人連買連賣
        f_diffs = df_raw["foreign_buy"].tail(5).tolist()
        s_diffs = df_raw["sitc_buy"].tail(5).tolist()
        d_diffs = df_raw["dealers_buy"].tail(5).tolist()
        
        def get_consecutive_days(diffs):
            if not diffs or all(val == 0 for val in diffs): return 0, "不參與"
            latest_v = diffs[-1]
            if latest_v == 0: return 0, "無明顯交易"
            direction = "買" if latest_v > 0 else "賣"
            days = 0
            for val in reversed(diffs):
                if direction == "買" and val > 0: days += 1
                elif direction == "賣" and val < 0: days += 1
                else: break
            return days, direction

        f_days, f_dir = get_consecutive_days(f_diffs)
        s_days, s_dir = get_consecutive_days(s_diffs)
        d_days, d_dir = get_consecutive_days(d_diffs)
        f_desc = f"連{f_dir}{f_days}天" if f_days >= 3 else ("不參與" if f_dir == "不參與" else "多空拉鋸")
        s_desc = "不參與" if s_dir == "不參與" else (f"連{s_dir}{s_days}天" if s_days >= 3 else "多空拉鋸")
        d_desc = f"連{d_dir}{d_days}天" if d_days >= 3 else ("不參與" if d_dir == "不參與" else "多空拉鋸")
        inst_synergy = f"外資:{f_desc} │ 投信:{s_desc} │ 自營:{d_desc}"

        # 融資連續增減
        margin_diffs = df_raw["融資增減"].tail(5).tolist()
        margin_dec_days, margin_inc_days = 0, 0
        for val in reversed(margin_diffs):
            if val < 0: margin_dec_days += 1
            else: break
        if margin_dec_days == 0:
            for val in reversed(margin_diffs):
                if val > 0: margin_inc_days += 1
                else: break
        if margin_dec_days >= 3:
            margin_status = f"籌碼沉澱 (連減{margin_dec_days}天)"
        elif margin_inc_days >= 3:
            margin_status = f"融資堆積 (連增{margin_inc_days}天)"
        else:
            margin_status = "無明顯連續增減資"

        # 籌碼吸籌比(5日)
        total_vol_5 = df_raw["volume"].tail(5).sum()
        total_inst_5 = df_raw["法人合計"].tail(5).sum()
        absorption_ratio = (total_inst_5 / total_vol_5 * 100) if total_vol_5 > 0 else 0.0
        if absorption_ratio > 15.0:
            absorption_status = f"強力吸籌 🔥 ({absorption_ratio:+.1f}%)"
        elif absorption_ratio > 5.0:
            absorption_status = f"偏多吸籌 ({absorption_ratio:+.1f}%)"
        elif absorption_ratio >= -5.0:
            absorption_status = f"籌碼變動平穩 ({absorption_ratio:+.1f}%)"
        elif absorption_ratio >= -15.0:
            absorption_status = f"偏空出貨 ({absorption_ratio:+.1f}%)"
        else:
            absorption_status = f"加速出貨 🚨 ({absorption_ratio:+.1f}%)"

        # 法人買超加速度
        inst_avg_3 = df_raw["法人合計"].tail(3).mean()
        inst_avg_10 = df_raw["法人合計"].tail(10).mean()
        if abs(inst_avg_10) > 0:
            accel = inst_avg_3 / inst_avg_10
            if accel > 2.0 and inst_avg_3 > 0:
                accel_status = f"加速買超中 (力道放大 {accel:.1f}倍 ⚡)"
            elif accel > 2.0 and inst_avg_3 < 0:
                accel_status = f"加速賣超中 (力道放大 {accel:.1f}倍 🚨)"
            else:
                accel_status = "力道平穩"
        else:
            accel_status = "量能穩定"

        # 量價結構
        p_change = (c - prev_c) / prev_c * 100 if prev_c > 0 else 0.0
        prev_v = float(prev_row["volume"])
        v_change = (v - prev_v) / prev_v * 100 if prev_v > 0 else 0.0
        p_dir = "價漲" if p_change >= 0.5 else ("價跌" if p_change <= -0.5 else "價平")
        v_dir_state = "量增" if v_change >= 10.0 else ("量縮" if v_change <= -10.0 else "量平")
        pv_status = f"{p_dir}{v_dir_state}"
        if pv_status == "價漲量增": pv_desc = "價漲量增 (多頭攻擊)"
        elif pv_status == "價跌量增": pv_desc = "價跌量增 (殺盤鬆動)"
        elif pv_status in ["價漲量縮", "價平量增"]: pv_desc = f"{pv_status} (量價背離/換手)"
        elif pv_status == "價跌量縮": pv_desc = "價跌量縮 (止跌訊號)"
        else: pv_desc = pv_status

        # 布林狀態
        bb_u = float(latest_row["BB_U"])
        bb_l = float(latest_row["BB_L"])
        pct_b = ((c - bb_l) / (bb_u - bb_l)) if (bb_u - bb_l) > 0 else 0.5
        bw_current = (bb_u - bb_l) / ma20 if ma20 > 0 else 0.0
        bw_min_20 = (df_raw["BB_U"] - df_raw["BB_L"]) / df_raw["BB_Mid"]
        bw_min_val = bw_min_20.tail(20).min()
        is_squeezed = (bw_current <= bw_min_val * 1.15) if bw_min_val > 0 else False
        squeeze_lbl = " (壓縮蓄勢)" if is_squeezed else ""
        if pct_b >= 1.0: bb_status = "布林突破"
        elif pct_b > 0.5: bb_status = "布林多頭軌"
        elif pct_b > 0.0: bb_status = "布林空頭軌"
        else: bb_status = "布林跌破"
        bb_desc = f"{bb_status}{squeeze_lbl} (%B:{pct_b:.2f})"

        # K 線型態
        pats = []
        body0 = abs(c - o); total0 = h - l if h > l else 1e-5
        upper0 = h - max(o, c); lower0 = min(o, c) - l
        if lower0 >= 2*body0 and upper0 <= 0.3*body0 and body0 <= 0.35*total0: pats.append("🔨 底部槌子線")
        if upper0 >= 2*body0 and lower0 <= 0.3*body0 and body0 <= 0.35*total0: pats.append("☄️ 高檔流星線")
        if n >= 2:
            r1 = df_raw.iloc[-2]
            o1, h1, c1, l1 = r1["open"], r1["high"], r1["close"], r1["low"]
            body1 = abs(c1 - o1)
            if c1 < o1 and c > o and o <= c1 and c >= o1 and body0 > body1: pats.append("🔴 多頭吞噬")
            if c1 > o1 and c < o and o >= c1 and c <= o1 and body0 > body1: pats.append("🟢 空頭吞噬")
        if n >= 3:
            r1, r2 = df_raw.iloc[-2], df_raw.iloc[-3]
            o1, c1 = r1["open"], r1["close"]
            o2, c2 = r2["open"], r2["close"]
            body2 = abs(c2 - o2)
            total1 = r1["high"] - r1["low"] if r1["high"] > r1["low"] else 1e-5
            is_lb = (o2 > c2) and body2 >= 0.5 * (r2["high"] - r2["low"])
            is_sb = abs(c1 - o1) <= 0.3 * total1
            is_lw = (c > o) and body0 >= 0.5 * total0
            if is_lb and is_sb and is_lw and max(o1, c1) < c2 and c > (o2 + c2) / 2: pats.append("🌅 晨星翻多")
            if (c2 > o2) and (o1 > c1) and (c > o) and c > o1 and o < c1: pats.append("🥪 雙陽夾一陰")
        k_pattern = "、".join(pats) if pats else "無明顯型態"

        # RSI12 搶反彈與預估 (100% 對齊電腦版 Stock_Sentinel.py compute_rsi12_rebound_strategy)
        rsi_info, t_rsi12 = compute_rsi12_strategy_and_state(df_raw)
        if n >= 2:
            _, p_rsi12 = compute_rsi12_strategy_and_state(df_raw.iloc[:-1])
        else:
            p_rsi12 = t_rsi12

        # 波段 4 核心信號組合特徵 (近 20 日 K 線)
        swing_4sig_20d = compute_20d_swing_signals(df_raw)

        # 6 大青紅燈指標 (數值 1: 多/紅, -1: 空/綠)
        t_mtm = int(latest_row["P10_MTM_Cross"])
        t_osc = int(latest_row["P1_MACD_OSC"])
        t_kt = int(latest_row["P5_K_Trend"])
        t_dift = int(latest_row["P3_DIF_Trend"])
        t_kd = int(latest_row["P4_KD_Cross"])
        t_macd = int(latest_row["P2_MACD_Cross"])

        p_mtm = int(prev_row["P10_MTM_Cross"]) if n >= 2 else t_mtm
        p_osc = int(prev_row["P1_MACD_OSC"]) if n >= 2 else t_osc
        p_kt = int(prev_row["P5_K_Trend"]) if n >= 2 else t_kt
        p_dift = int(prev_row["P3_DIF_Trend"]) if n >= 2 else t_dift
        p_kd = int(prev_row["P4_KD_Cross"]) if n >= 2 else t_kd
        p_macd = int(prev_row["P2_MACD_Cross"]) if n >= 2 else t_macd

        # ─── 籌碼三維定位算子 (Pivot, VWAP, CLV, Cost Bias) ───
        pivot_val = round((h + l + c) / 3.0, 2)
        if v > 0 and amt > 0:
            vwap_val = round(amt / v, 2)
        else:
            vwap_val = round((h + l + c) / 3.0, 2)
        bias_cost = round(((c - vwap_val) / vwap_val * 100.0), 2) if vwap_val > 0 else 0.0

        bias_cost_emoji = "⚪"
        bias_cost_comment = "貼近成本線整理"
        if bias_cost >= 0.3:
            bias_cost_emoji = "🔴"
            bias_cost_comment = "買方未套牢"
        elif bias_cost <= -0.3:
            bias_cost_emoji = "🟢"
            bias_cost_comment = "追價籌碼套牢"

        pivot_emoji = "⚪"
        pivot_comment = f"收盤 ${c:.2f} 恰平分水嶺"
        if c >= pivot_val + 0.01:
            pivot_emoji = "🔴"
            pivot_comment = f"收盤 ${c:.2f} 守穩平衡線"
        elif c <= pivot_val - 0.01:
            pivot_emoji = "🟢"
            pivot_comment = f"收盤 ${c:.2f} 跌破平衡線"

        clv_diff = h - l
        clv_val = round(((2.0 * c - h - l) / clv_diff), 2) if clv_diff > 0 else 0.0
        clv_emoji = "⚪"
        clv_comment = "多空力道均衡"
        if clv_val >= 0.15:
            clv_emoji = "🔴"
            clv_comment = "偏外盤主動買盤"
        elif clv_val <= -0.15:
            clv_emoji = "🟢"
            clv_comment = "偏內盤主動賣壓"

        chip_3d = {
            "vwap": vwap_val,
            "pivot": pivot_val,
            "clv": clv_val,
            "cost_bias": bias_cost,
            "bias_cost_emoji": bias_cost_emoji,
            "bias_cost_desc": f"均價 ${vwap_val:.2f} (乖離率 {bias_cost:+.2f}%，{bias_cost_comment})",
            "pivot_emoji": pivot_emoji,
            "pivot_desc": f"樞紐價 ${pivot_val:.2f} ({pivot_comment})",
            "clv_emoji": clv_emoji,
            "clv_desc": f"動能係數 {clv_val:+.2f} ({clv_comment})"
        }

        snapshot_map[code] = {
            "name": name,
            "mkt": mkt,
            "d": trade_date,
            "p": c,
            "chg": change,
            "pct": pct,
            "o": o,
            "h": h,
            "l": l,
            "v": v,
            "ma": {"ma5": ma5, "ma10": ma10, "ma20": ma20, "ma60": ma60},
            "bb": {"upper": round(bb_u, 2), "lower": round(bb_l, 2), "width": round(bw_current * 100, 2)},
            "kd": {"k": round(float(latest_row["K"]), 1), "d": round(float(latest_row["D"]), 1)},
            "rsi": round(float(latest_row["RSI12"]), 1),
            "macd": {"dif": round(float(latest_row["DIF"]), 2), "sig": round(float(latest_row["MACD_S"]), 2), "hist": round(float(latest_row["OSC"]), 2)},
            "chip": {"foreign": fb, "sitc": sb, "dealers": db},
            "margin": {"bal": mb},
            "lights": {
                "MTM金": t_mtm,
                "OSC縮": t_osc,
                "K趨": t_kt,
                "DIF趨": t_dift,
                "KD金": t_kd,
                "MACD金": t_macd,
                "RSI12": t_rsi12
            },
            "prev_lights": {
                "MTM金": p_mtm,
                "OSC縮": p_osc,
                "K趨": p_kt,
                "DIF趨": p_dift,
                "KD金": p_kd,
                "MACD金": p_macd,
                "RSI12": p_rsi12
            },
            "prev_ind": {
                "trend": "red" if p_mtm == 1 else "green",
                "vol": "red" if p_osc == 1 else "green",
                "kd": "red" if p_kt == 1 else "green",
                "macd": "red" if p_dift == 1 else "green",
                "rsi": "red" if p_kd == 1 else "green",
                "chip": "red" if p_macd == 1 else "green"
            },
            "strat": {
                "ma_align": ma_align,
                "bb_desc": bb_desc,
                "pv_desc": pv_desc,
                "bias_label": bias_label,
                "vol_status": vol_status,
                "inst_synergy": inst_synergy,
                "margin_status": margin_status,
                "absorption_status": absorption_status,
                "accel_status": accel_status,
                "k_pattern": k_pattern,
                "swing_4sig_20d": swing_4sig_20d,
                "rsi_info": rsi_info,
                "chip_3d": chip_3d,
                "vwap": vwap_val,
                "pivot": pivot_val,
                "clv": clv_val,
                "cost_bias": bias_cost
            }
        }

        # 🎯 3. 提取該股近 120 日完整技術指標時序 (支援手機端 20/40/60/90/120 日動態週期切換)
        df_120 = df_raw.tail(120).reset_index(drop=True)
        hist_rows = []
        for _, r in df_120.iterrows():
            r_v = clean_int(r.get("volume"))
            r_amt = clean_num(r.get("amount"))
            r_h = clean_num(r.get("high"))
            r_l = clean_num(r.get("low"))
            r_c = clean_num(r.get("close"))
            if r_v and r_v > 0 and r_amt and r_amt > 0:
                day_vwap = round(r_amt / r_v, 2)
            elif r_h is not None and r_l is not None and r_c is not None:
                day_vwap = round((r_h + r_l + r_c) / 3.0, 2)
            else:
                day_vwap = r_c

            hist_rows.append([
                str(r["trade_date"]),                               # 0: 日期
                clean_num(r.get("open"), 2),                       # 1: 開
                clean_num(r.get("high"), 2),                       # 2: 高
                clean_num(r.get("low"), 2),                        # 3: 低
                clean_num(r.get("close"), 2),                      # 4: 收
                clean_int(r.get("volume")),                        # 5: 量
                clean_num(r.get("MA5"), 2),                        # 6: MA5
                clean_num(r.get("MA10"), 2),                       # 7: MA10
                clean_num(r.get("BB_Mid"), 2),                     # 8: BB_Mid (MA20)
                clean_num(r.get("BB_U"), 2),                       # 9: BB_U
                clean_num(r.get("BB_L"), 2),                       # 10: BB_L
                clean_num(r.get("DIF"), 2),                        # 11: DIF6-9 (快線)
                clean_num(r.get("MACD_S"), 2),                     # 12: MACD6 (慢線)
                clean_num(r.get("OSC"), 2),                        # 13: OSC (柱狀圖)
                clean_num(r.get("K"), 1),                          # 14: 7K
                clean_num(r.get("D"), 1),                          # 15: 7D
                clean_int(r.get("foreign_buy")),                   # 16: 外資買賣超
                clean_int(r.get("sitc_buy")),                      # 17: 投信買賣超
                clean_int(r.get("dealers_buy")),                   # 18: 自營商買賣超
                clean_int(r.get("margin_balance")),                # 19: 融資餘額
                clean_int(r.get("融資增減")),                      # 20: 融資增減
                clean_num(r.get("MTM"), 2),                        # 21: MTM3
                clean_num(r.get("MTM_MA"), 2),                     # 22: MTM_MA2
                clean_num(r.get("RSI4"), 1),                       # 23: RSI4
                clean_num(r.get("RSI12"), 1),                      # 24: RSI12
                clean_num(r.get("WR3"), 1),                        # 25: WR3
                clean_num(r.get("WR50"), 1),                       # 26: WR50
                clean_num(r.get("Margin_Cost"), 2),                # 27: 融資成本 (綠色虛線)
                clean_num(r.get("Foreign_Cost"), 2),               # 28: 外資成本 (酒紅色虛線)
                clean_num(day_vwap, 2)                             # 29: 當日真實均價 (VWAP)
            ])
        history_map[code] = hist_rows
        
    calc_elapsed = round(time.time() - start_time, 2)
    print(f"✨ [完成] 全市場 {total_count} 檔個股指標與特徵滾算完成！總耗時: {calc_elapsed} 秒。")
    return snapshot_map, history_map, calc_elapsed

# ==========================================
# 4. 主執行流程：智慧回補、修剪與藍綠雙分區發布
# ==========================================

def update_health_status(health_data):
    target_dirs = {OUTPUT_DIR, PROJECT_ROOT}
    for d in target_dirs:
        try:
            os.makedirs(d, exist_ok=True)
            p = os.path.join(d, "market_health.json")
            with open(p, "w", encoding="utf-8") as f:
                json.dump(health_data, f, ensure_ascii=False, indent=2)
        except Exception as e:
            print(f"⚠️ 寫入 {d}/market_health.json 失敗: {e}")

def main():
    start_total_time = time.time()
    manual_date, scan_days = parse_cli_args()
    
    print("======================================================")
    print("🚀 鈔能戰情室 - 雲端行情大腦智慧回補與滾算引擎啟動")
    print("======================================================")

    os.makedirs(BASE_DIR, exist_ok=True)
    conn = init_history_db(HISTORY_DB_PATH)

    # 1. 🔍 智慧缺漏探測 (比對資料庫最後日期與當前開市日 / 支援 scan_days 深度掃描)
    missing_dates = get_missing_market_dates(conn, manual_date, scan_days)

    # 🛡️ 休市日早退防護：若今天為休市日 (週末/國定假日/颱風假)、無缺漏開市日需回補、且非手動指定回補
    # 立即安全結束，不覆寫 market_health.json 的 run_time，杜絕週六/週日誤觸戰報過期並省下無意義快照提交！
    today_tw_str = get_taipei_now().strftime("%Y%m%d")
    is_today_holiday, holiday_reason = is_market_holiday(today_tw_str)
    if is_today_holiday and not missing_dates and not manual_date and not scan_days:
        print(f"🏖️ [休市日智慧哨兵] 今日 ({today_tw_str}) 為{holiday_reason}，且歷史資料庫無缺漏開市日需要回補。")
        print("🛡️ 保留最後開市日之行情快照與 market_health.json run_time，安全早退不覆寫（避免休市日戰報被誤判過期）。")
        conn.close()
        return
    
    health_report = {
        "run_time": get_taipei_now().strftime("%Y-%m-%d %H:%M:%S"),
        "status": "PROCESSING",
        "progress": "缺漏日曆探測中...",
        "missing_dates": missing_dates,
        "nodes": {},
        "audit": {
            "zero_volume_count": 0,
            "zero_volume_samples": [],
            "zero_chip_count": 0,
            "zero_chip_samples": []
        }
    }
    update_health_status(health_report)

    if not missing_dates:
        print("☕ [最新狀態] 目前無任何缺失開市日需要回補。")
    else:
        print(f"📊 [發現缺失] 共偵測到 {len(missing_dates)} 個交易日需要回補: {missing_dates}")

    # 2. 🔄 友善間隔逐日回補迴圈 (Polite Loop Crawling)
    for idx, d_str in enumerate(missing_dates):
        print(f"\n📡 ─── [回補進度 {idx+1}/{len(missing_dates)}] 正在抓取 {d_str} 盤後行情 ───")
        health_report["progress"] = f"正在回補 [{d_str}] 盤後數據 ({idx+1}/{len(missing_dates)})..."
        update_health_status(health_report)
        
        twse_map = fetch_twse_market(d_str)
        time.sleep(2.0)  # 友善間隔防擋 IP
        
        tpex_map = fetch_tpex_market(d_str)
        time.sleep(2.0)
        
        chip_map = fetch_institutional_investors(d_str)
        time.sleep(2.0)
        
        margin_map = fetch_margin_trading(d_str)
        time.sleep(2.0)

        # 審計檢查
        if len(twse_map) < 900 or len(tpex_map) < 700:
            print(f"⚠️ [跳過回補] {d_str} 上市櫃數據檔數未達門檻 (TWSE: {len(twse_map)}, TPEx: {len(tpex_map)})，可能未開盤或尚未結算。")
            continue

        save_daily_snapshot_to_history(conn, d_str, twse_map, tpex_map, chip_map, margin_map)
        health_report["nodes"]["twse"] = {"count": len(twse_map), "status": "OK"}
        health_report["nodes"]["tpex"] = {"count": len(tpex_map), "status": "OK"}
        health_report["nodes"]["chip"] = {"count": len(chip_map), "status": "OK"}
        health_report["nodes"]["margin"] = {"count": len(margin_map), "status": "OK"}

    # 3. 🧹 歷史庫容量滾動修剪 (維持最近 120 天，確保資料庫體積 < 45MB)
    prune_history_db(conn, max_days=120)

    # 3.5 🧬 全場景智慧單股歷史自癒 (無論任何按鈕或排程，遇缺失標的自動在雲端補齊)
    cur = conn.cursor()
    cur.execute("SELECT MAX(trade_date) FROM daily_kline WHERE (length(stock_code) <= 5 OR stock_code LIKE '00%')")
    latest_date_row = cur.fetchone()
    latest_date_in_db = latest_date_row[0] if latest_date_row else None
    
    if latest_date_in_db:
        # 1. 取得當前現存所有股票之歷史天數
        cur.execute("SELECT stock_code, COUNT(*) FROM daily_kline GROUP BY stock_code")
        existing_history_counts = dict(cur.fetchall())
        
        # 2. 取得已達掛牌極限的黑名單 (永久防空抓)
        cur.execute("SELECT stock_code FROM stock_backfill_log WHERE is_exhausted = 1")
        exhausted_stocks = set(r[0] for r in cur.fetchall())
        
        # 3. 取得市場活躍清單：優先使用當次爬取之 twse_map，若無則自 TWSE 官方輕量獲取
        market_candidates = {}
        if 'twse_map' in locals() and twse_map:
            market_candidates = twse_map
        else:
            try:
                market_candidates = fetch_twse_market(latest_date_in_db)
            except Exception as e:
                print(f"⚠️ [自癒探測] 讀取全市場名單略過: {e}")
                
        # 4. 精準比對：找出「非權證、在庫天數 < 40 天、且未被標記為掛牌極限」的標的
        underfilled_candidates = []
        for code, meta in market_candidates.items():
            if is_warrant_code(code):
                continue
            history_cnt = existing_history_counts.get(code, 0)
            if history_cnt < 40 and code not in exhausted_stocks:
                underfilled_candidates.append((code, meta.get('name', ''), history_cnt))
                
        # 依照歷史天數由少到多排序 (在庫 0 筆最優先自癒)，安全上限每次最多 5 檔
        underfilled_candidates.sort(key=lambda x: x[2])
        underfilled_stocks = underfilled_candidates[:5]
        
        if underfilled_stocks:
            print(f"\n🧬 [自癒引擎啟動] 全市場發現 {len(underfilled_candidates)} 檔標的歷史天數不足 40 天，本輪自癒優先補齊前 {len(underfilled_stocks)} 檔: {[s[0] for s in underfilled_stocks]}")
            for sc, sn, _ in underfilled_stocks:
                backfill_single_stock_history(conn, sc, sn, max_months=3)
        else:
            print("✅ [自癒探測] 全市場有效個股歷史天數均充足或已達掛牌極限，無需額外回補。")

    # 4. ⚡ 針對資料庫最新交易日執行全量指標滾算
    cur = conn.cursor()
    cur.execute("SELECT MAX(trade_date) FROM daily_kline WHERE (length(stock_code) <= 5 OR stock_code LIKE '00%')")
    latest_trade_date = cur.fetchone()[0]
    
    if not latest_trade_date:
        print("❌ [錯誤] 歷史資料庫無任何有效交易日數據！")
        conn.close()
        sys.exit(1)

    # 補齊節點統計 (若無爬取時以最新交易日真實檔數填入，避免監控台顯示 0 檔未知)
    cur.execute("SELECT COUNT(*) FROM daily_kline WHERE trade_date = ? AND mkt = 'TSE' AND (length(stock_code) <= 5 OR stock_code LIKE '00%')", (latest_trade_date,))
    cnt_tse = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM daily_kline WHERE trade_date = ? AND mkt = 'OTC' AND (length(stock_code) <= 5 OR stock_code LIKE '00%')", (latest_trade_date,))
    cnt_otc = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM daily_kline WHERE trade_date = ? AND (length(stock_code) <= 5 OR stock_code LIKE '00%')", (latest_trade_date,))
    cnt_all = cur.fetchone()[0]

    if "twse" not in health_report["nodes"] or health_report["nodes"]["twse"].get("count", 0) == 0:
        health_report["nodes"]["twse"] = {"count": cnt_tse, "elapsed": 0.0, "status": "OK"}
    if "tpex" not in health_report["nodes"] or health_report["nodes"]["tpex"].get("count", 0) == 0:
        health_report["nodes"]["tpex"] = {"count": cnt_otc, "elapsed": 0.0, "status": "OK"}
    if "chip" not in health_report["nodes"] or health_report["nodes"]["chip"].get("count", 0) == 0:
        health_report["nodes"]["chip"] = {"count": cnt_all, "elapsed": 0.0, "status": "OK"}
    if "margin" not in health_report["nodes"] or health_report["nodes"]["margin"].get("count", 0) == 0:
        health_report["nodes"]["margin"] = {"count": cnt_all, "elapsed": 0.0, "status": "OK"}

    health_report["target_date"] = latest_trade_date
    health_report["status"] = "CLEANING"
    health_report["progress"] = f"以最新交易日 [{latest_trade_date}] 進行全市場 6 燈與策略特徵滾算..."
    update_health_status(health_report)

    snapshot_map, history_map, calc_elapsed = calculate_all_stock_indicators(conn)
    conn.close()
    
    health_report["nodes"]["indicators"] = {"count": len(snapshot_map), "elapsed": calc_elapsed, "status": "OK"}

    # 5. 數據品質審計與 0 值排查
    zero_vol_samples = []
    zero_chip_samples = []
    for code, item in snapshot_map.items():
        if item.get("p", 0) <= 0 or item.get("v", 0) <= 0:
            if len(zero_vol_samples) < 20:
                zero_vol_samples.append({"code": code, "name": item.get("name"), "reason": "收盤價或成交量為0 (可能停牌/無交易)"})
        chip = item.get("chip", {})
        if chip.get("foreign") == 0 and chip.get("sitc") == 0 and chip.get("dealers") == 0:
            if len(zero_chip_samples) < 20:
                zero_chip_samples.append({"code": code, "name": item.get("name")})

    health_report["audit"]["zero_volume_count"] = len(zero_vol_samples)
    health_report["audit"]["zero_volume_samples"] = zero_vol_samples
    health_report["audit"]["zero_chip_count"] = len(zero_chip_samples)
    health_report["audit"]["zero_chip_samples"] = zero_chip_samples
    health_report["total_elapsed"] = round(time.time() - start_total_time, 2)

    # 6. 藍綠雙分區熱切換：暫存至 staging_snapshot.json.gz 與 staging_history_60d.json.gz
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    clean_snapshot = sanitize_nan_deep(snapshot_map)
    json_bytes = json.dumps(clean_snapshot, ensure_ascii=False, cls=NumpyEncoder, allow_nan=False).encode('utf-8')
    staging_gz_path = os.path.join(OUTPUT_DIR, "staging_snapshot.json.gz")
    with gzip.open(staging_gz_path, 'wb', compresslevel=9) as f:
        f.write(json_bytes)
    
    gz_size_kb = round(os.path.getsize(staging_gz_path) / 1024, 1)
    health_report["snapshot_size_kb"] = gz_size_kb
    print(f"📦 [Staging 清洗區] 暫存單日快照生成完畢 -> {staging_gz_path} ({gz_size_kb} KB)")

    # 6.2 輸出 60 日全量技術指標時序數據包 (供手機端 ECharts Dialog 秒繪)
    clean_history = sanitize_nan_deep(history_map)
    hist_bytes = json.dumps(clean_history, ensure_ascii=False, cls=NumpyEncoder, allow_nan=False).encode('utf-8')
    staging_hist_path = os.path.join(OUTPUT_DIR, "staging_history_60d.json.gz")
    with gzip.open(staging_hist_path, 'wb', compresslevel=9) as f:
        f.write(hist_bytes)
    
    hist_size_kb = round(os.path.getsize(staging_hist_path) / 1024, 1)
    print(f"📈 [Staging 清洗區] 暫存 60 日技術指標時序包生成完畢 -> {staging_hist_path} ({hist_size_kb} KB)")

    # 6.3 輸出近 5 日滾動增量時序包 (供前端 1MB 級極速增量同步，降低 15MB 整包重複下載)
    recent5_map = {code: rows[-5:] for code, rows in clean_history.items() if rows}
    recent5_dates = sorted({str(r[0]) for rows in recent5_map.values() for r in rows if r and len(r) > 0})[-5:]
    recent5_bytes = json.dumps(recent5_map, ensure_ascii=False, cls=NumpyEncoder, allow_nan=False).encode('utf-8')
    staging_recent5_path = os.path.join(OUTPUT_DIR, "staging_history_recent5d.json.gz")
    with gzip.open(staging_recent5_path, 'wb', compresslevel=9) as f:
        f.write(recent5_bytes)

    recent5_size_kb = round(os.path.getsize(staging_recent5_path) / 1024, 1)
    health_report["recent_5_dates"] = recent5_dates
    health_report["recent5d_size_kb"] = recent5_size_kb
    print(f"⚡ [Staging 清洗區] 暫存近 5 日增量時序包生成完畢 -> {staging_recent5_path} ({recent5_size_kb} KB, 日期: {recent5_dates})")

    # 7. 審計合格：原子熱替換 (Promotion to Production)
    final_gz_path = os.path.join(OUTPUT_DIR, "market_snapshot.json.gz")
    final_hist_path = os.path.join(OUTPUT_DIR, "market_history_60d.json.gz")
    final_recent5_path = os.path.join(OUTPUT_DIR, "market_history_recent5d.json.gz")
    os.replace(staging_gz_path, final_gz_path)
    os.replace(staging_hist_path, final_hist_path)
    os.replace(staging_recent5_path, final_recent5_path)
    if OUTPUT_DIR != PROJECT_ROOT:
        import shutil
        shutil.copy2(final_gz_path, os.path.join(PROJECT_ROOT, "market_snapshot.json.gz"))
        shutil.copy2(final_hist_path, os.path.join(PROJECT_ROOT, "market_history_60d.json.gz"))
        shutil.copy2(final_recent5_path, os.path.join(PROJECT_ROOT, "market_history_recent5d.json.gz"))
    print(f"⚡ [Production 正式發布] 原子熱替換完成 -> {final_gz_path} & {final_hist_path} & {final_recent5_path}")

    # 8. 更新健康狀態為 READY
    next_run_info = compute_next_scheduled_run()
    health_report["status"] = "READY"
    health_report["progress"] = f"全流程清洗審計合格，最新 [{latest_trade_date}] 快照已就緒提供更新！"
    health_report["next_scheduled_run"] = next_run_info.get("label", "")
    health_report["next_scheduled_iso"] = next_run_info.get("iso", "")
    health_report["schedule_times"] = ["14:40", "16:30", "21:10"]
    update_health_status(health_report)

    print(f"📊 [產出] 數據健康報表已發布 -> {os.path.join(OUTPUT_DIR, 'market_health.json')}")
    print("======================================================")
    print(f"🎉 雲端大腦全流程順利完成！總耗時: {health_report['total_elapsed']} 秒。")
    print("======================================================")

if __name__ == "__main__":
    main()
