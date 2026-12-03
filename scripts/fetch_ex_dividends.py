# -*- coding: utf-8 -*-
"""
💎 台股戰情室 — 全市場除權息公共資料管線 (TWSE TWT48U 預告 + TWT49U 結果 + TPEX 上櫃 + 殖利率補算)
產出檔案：market_ex_dividends.json (第 7 大公共靜態 JSON)
"""

import urllib.request
import ssl
import json
import gzip
import datetime
import os
import re

TW_TZ = datetime.timezone(datetime.timedelta(hours=8))


def clean_num(val):
    if val is None:
        return 0.0
    s = str(val).replace(',', '').strip()
    try:
        return float(s)
    except Exception:
        return 0.0


def roc_to_ad(roc_date_str):
    """
    轉換民國日期為西元 YYYY-MM-DD
    支援格式：115年11月13日 或 1151113
    """
    if not roc_date_str:
        return ""
    s = str(roc_date_str).strip()

    # 匹配 115年11月13日
    m1 = re.search(r'(\d+)年(\d+)月(\d+)日', s)
    if m1:
        roc_year = int(m1.group(1))
        month = int(m1.group(2))
        day = int(m1.group(3))
        ad_year = roc_year + 1911
        return f"{ad_year:04d}-{month:02d}-{day:02d}"

    # 匹配 1151113 (7碼) 或 991113 (6碼)
    digits = re.sub(r'\D', '', s)
    if len(digits) == 7:
        roc_year = int(digits[:3])
        month = int(digits[3:5])
        day = int(digits[5:7])
        return f"{roc_year + 1911:04d}-{month:02d}-{day:02d}"
    elif len(digits) == 6:
        roc_year = int(digits[:2])
        month = int(digits[2:4])
        day = int(digits[4:6])
        return f"{roc_year + 1911:04d}-{month:02d}-{day:02d}"

    return s


def load_snapshot_prices(project_root):
    """從本機 market_snapshot.json.gz 載入收盤價字典，供 ETF 補算單次殖利率參考"""
    price_map = {}
    snap_path = os.path.join(project_root, "market_snapshot.json.gz")
    if not os.path.exists(snap_path):
        return price_map
    try:
        with gzip.open(snap_path, "rt", encoding="utf-8") as f:
            snap = json.load(f)
        data_dict = snap.get("stocks", snap) if isinstance(snap, dict) else {}
        if isinstance(data_dict, dict):
            for k, v in data_dict.items():
                if isinstance(v, dict):
                    p = clean_num(v.get("p") or v.get("close") or v.get("price") or 0)
                    if p > 0:
                        price_map[str(k).strip()] = p
        print(f"[OK] Snapshot price map loaded: {len(price_map)} stocks")
    except Exception as e:
        print(f"[WARN] Snapshot price load skipped: {e}")
    return price_map


def calc_yield_str(code, cash_div, yield_map, ref_price=0.0, price_map=None):
    div_yield = yield_map.get(code, "")
    if div_yield:
        val = clean_num(div_yield)
        if val > 0:
            return f"{val:.2f}%"
    if cash_div > 0:
        p = ref_price if ref_price > 0 else (price_map.get(code, 0.0) if price_map else 0.0)
        if p > 0:
            return f"單次 {(cash_div / p * 100):.2f}%"
    return ""


def fetch_data(project_root):
    ctx = ssl._create_unverified_context()
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    }

    now_tw = datetime.datetime.now(TW_TZ)
    today_date = now_tw.date()
    price_map = load_snapshot_prices(project_root)

    # 1. 抓取全市場殖利率表 (TWSE BWIBBU_ALL)
    yield_map = {}
    try:
        url_yield = "https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL"
        req = urllib.request.Request(url_yield, headers=headers)
        with urllib.request.urlopen(req, context=ctx, timeout=12) as resp:
            data = json.loads(resp.read().decode('utf-8'))
            if isinstance(data, list):
                for item in data:
                    c = item.get("Code", "").strip()
                    y = item.get("DividendYield", "").strip()
                    if c and y:
                        yield_map[c] = y
        print(f"[OK] Yield map fetched: {len(yield_map)} items")
    except Exception as e:
        print(f"[WARN] Yield fetch failed: {e}")

    # 以 (code, exDate) 合併去重，確保同檔個股取最完整（有實際現金股利與殖利率）的紀錄
    merged_map = {}

    def upsert_item(item):
        key = (item["code"], item["exDate"])
        existing = merged_map.get(key)
        if not existing:
            merged_map[key] = item
            return
        # 若新資料補上了原本為 0 的配息金額，或補上了殖利率，予以更新
        if item["cashDividend"] > 0 and existing["cashDividend"] <= 0:
            existing["cashDividend"] = item["cashDividend"]
        if item["dividendYield"] and not existing["dividendYield"]:
            existing["dividendYield"] = item["dividendYield"]
        if item["name"] and not existing["name"]:
            existing["name"] = item["name"]

    # 2. 抓取證交所 (TWSE) 上市除權息預告表 (TWT48U：未來與當日)
    twse48_count = 0
    try:
        url_twse = "https://www.twse.com.tw/rwd/zh/exRight/TWT48U?response=json"
        req = urllib.request.Request(url_twse, headers=headers)
        with urllib.request.urlopen(req, context=ctx, timeout=12) as resp:
            twse_json = json.loads(resp.read().decode('utf-8'))
            rows = twse_json.get("data", [])
            for r in rows:
                if len(r) < 8:
                    continue
                # r[0]: 日期 (115年11月06日), r[1]: 代號, r[2]: 名稱, r[3]: 類別, r[7]: 現金股利
                ad_date = roc_to_ad(r[0])
                code = str(r[1]).strip()
                name = str(r[2]).strip()
                ex_type = str(r[3]).strip()
                cash_div = clean_num(r[7])

                try:
                    d_obj = datetime.datetime.strptime(ad_date, "%Y-%m-%d").date()
                    days_left = (d_obj - today_date).days
                except Exception:
                    continue

                if -10 <= days_left <= 14:
                    div_yield_str = calc_yield_str(code, cash_div, yield_map, 0.0, price_map)
                    upsert_item({
                        "code": code,
                        "name": name,
                        "market": "上市",
                        "exDate": ad_date,
                        "daysLeft": days_left,
                        "exType": ex_type,
                        "cashDividend": cash_div,
                        "dividendYield": div_yield_str
                    })
                    twse48_count += 1
        print(f"[OK] TWSE TWT48U fetched: {twse48_count} items")
    except Exception as e:
        print(f"[WARN] TWSE TWT48U fetch failed: {e}")

    # 3. 抓取證交所 (TWSE) 上市除權息計算結果表 (TWT49U：近 14 日已除息含確定配息金額與除息前收盤價)
    twse49_count = 0
    try:
        start_d = (today_date - datetime.timedelta(days=14)).strftime("%Y%m%d")
        end_d = today_date.strftime("%Y%m%d")
        url_twse49 = f"https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate={start_d}&endDate={end_d}&response=json"
        req = urllib.request.Request(url_twse49, headers=headers)
        with urllib.request.urlopen(req, context=ctx, timeout=12) as resp:
            twse49_json = json.loads(resp.read().decode('utf-8'))
            rows = twse49_json.get("data", [])
            for r in rows:
                if len(r) < 7:
                    continue
                # r[0]: 資料日期, r[1]: 股票代號, r[2]: 股票名稱, r[3]: 除權息前收盤價, r[5]: 權值+息值, r[6]: 權/息
                ad_date = roc_to_ad(r[0])
                code = str(r[1]).strip()
                name = str(r[2]).strip()
                pre_close = clean_num(r[3])
                div_val = clean_num(r[5])
                ex_type = str(r[6]).strip()
                # 若純除權(不含息)，不將權值誤記為現金股利
                cash_div = div_val if ("息" in ex_type or "權" not in ex_type) else 0.0

                try:
                    d_obj = datetime.datetime.strptime(ad_date, "%Y-%m-%d").date()
                    days_left = (d_obj - today_date).days
                except Exception:
                    continue

                if -10 <= days_left <= 14:
                    div_yield_str = calc_yield_str(code, cash_div, yield_map, pre_close, price_map)
                    upsert_item({
                        "code": code,
                        "name": name,
                        "market": "上市",
                        "exDate": ad_date,
                        "daysLeft": days_left,
                        "exType": ex_type,
                        "cashDividend": cash_div,
                        "dividendYield": div_yield_str
                    })
                    twse49_count += 1
        print(f"[OK] TWSE TWT49U fetched: {twse49_count} items")
    except Exception as e:
        print(f"[WARN] TWSE TWT49U fetch failed: {e}")

    # 4. 抓取櫃買中心 (TPEX) 上櫃除權息預告表
    tpex_count = 0
    try:
        url_tpex = "https://www.tpex.org.tw/www/zh-tw/bulletin/prePost"
        req = urllib.request.Request(url_tpex, headers=headers)
        with urllib.request.urlopen(req, context=ctx, timeout=12) as resp:
            tpex_json = json.loads(resp.read().decode('utf-8'))
            tables = tpex_json.get("tables", [])
            if tables and len(tables) > 0:
                rows = tables[0].get("data", [])
                for r in rows:
                    if len(r) < 8:
                        continue
                    ad_date = roc_to_ad(r[0])
                    code = str(r[1]).strip()
                    name = str(r[2]).strip()
                    ex_type = str(r[3]).strip()
                    cash_div = clean_num(r[7])

                    try:
                        d_obj = datetime.datetime.strptime(ad_date, "%Y-%m-%d").date()
                        days_left = (d_obj - today_date).days
                    except Exception:
                        continue

                    if -10 <= days_left <= 14:
                        div_yield_str = calc_yield_str(code, cash_div, yield_map, 0.0, price_map)
                        upsert_item({
                            "code": code,
                            "name": name,
                            "market": "上櫃",
                            "exDate": ad_date,
                            "daysLeft": days_left,
                            "exType": ex_type,
                            "cashDividend": cash_div,
                            "dividendYield": div_yield_str
                        })
                        tpex_count += 1
        print(f"[OK] TPEX fetched: {tpex_count} items")
    except Exception as e:
        print(f"[WARN] TPEX fetch failed: {e}")

    # 若同一 code 在窗口內有多筆(極罕見)，以最接近今日者優先保留於前端 map，JSON 則完整依除息日期排序
    items = list(merged_map.values())
    items.sort(key=lambda x: (x.get("exDate", "9999-99-99"), x.get("code", "")))

    now_str = now_tw.strftime("%Y-%m-%d %H:%M:%S")
    result = {
        "updatedAt": now_str,
        "count": len(items),
        "items": items
    }

    return result


def main():
    import sys
    if sys.stdout.encoding and sys.stdout.encoding.lower() != 'utf-8':
        try:
            sys.stdout.reconfigure(encoding='utf-8')
        except Exception:
            pass
    print("=== Start fetch_ex_dividends (TW UTC+8 + TWT48U + TWT49U + TPEX) ===")
    script_dir = os.path.dirname(os.path.abspath(__file__))
    project_root = os.path.abspath(os.path.join(script_dir, ".."))
    data = fetch_data(project_root)

    out_path = os.path.join(project_root, "market_ex_dividends.json")

    # 🛡️ 空資料防呆：若因外部網路中斷導致抓取為 0 筆且舊檔存在，拒絕覆蓋清空舊檔
    if data["count"] == 0 and os.path.exists(out_path):
        print("[WARN] Fetched 0 ex-dividend items; keeping existing market_ex_dividends.json intact.")
        return

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    print(f"[SUCCESS] Ex-dividends saved to {out_path}, count: {data['count']}, updatedAt: {data['updatedAt']}")


if __name__ == "__main__":
    main()
