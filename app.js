// 📱 鈔能戰情室・手機網頁版前端核心邏輯 (app.js)
// 支援 WebAssembly SQLite (sql.js) + Google Drive API v3 + IndexedDB 離線快取

const { createApp, ref, reactive, computed, onMounted, nextTick, watch } = Vue;

createApp({
    setup() {
        // ─── 深色 / 淺色主題狀態 ───
        const theme = ref(localStorage.getItem('sentinel_mobile_theme') || 'dark');

        const applyTheme = (t) => {
            if (t === 'dark') {
                document.documentElement.classList.add('dark');
                if (document.body) {
                    document.body.style.backgroundColor = '#0b0f19';
                    document.body.classList.remove('bg-slate-100', 'text-slate-900');
                    document.body.classList.add('bg-[#0b0f19]', 'text-slate-100');
                }
            } else {
                document.documentElement.classList.remove('dark');
                if (document.body) {
                    document.body.style.backgroundColor = '#f1f5f9';
                    document.body.classList.remove('bg-[#0b0f19]', 'text-slate-100');
                    document.body.classList.add('bg-slate-100', 'text-slate-900');
                }
            }
        };

        // 立即套用主題
        applyTheme(theme.value);

        const toggleTheme = () => {
            theme.value = theme.value === 'dark' ? 'light' : 'dark';
            localStorage.setItem('sentinel_mobile_theme', theme.value);
            applyTheme(theme.value);
            if (chartInstance) {
                chartInstance.dispose();
                chartInstance = null;
                renderAssetChart();
            }
        };

        // ─── 系統版本資訊 ───
        const appVersion = ref('v2.20261231.01');

        // ─── 📱/🖥️ 設備方向智慧感應與自適應切換模組 ───
        let lastDetectedOrientation = null;

        const checkDeviceLandscape = () => {
            if (window.matchMedia && window.matchMedia('(orientation: landscape)').matches) {
                return true;
            }
            return window.innerWidth > window.innerHeight;
        };

        const applyOrientationChange = (isLandscape) => {
            const newOri = isLandscape ? 'landscape' : 'portrait';
            if (lastDetectedOrientation === newOri) return;
            lastDetectedOrientation = newOri;

            // 1. 自動同步主畫面版面
            appLayout.value = isLandscape ? 'wide' : 'mobile';
            localStorage.setItem('sentinel_app_layout', appLayout.value);

            // 2. 自動同步走勢圖版面與預設天數 (直 預設顯示 20 日圖，橫 預設顯示 60 日圖)
            chartOrientation.value = isLandscape ? 'landscape' : 'portrait';
            chartDaysCount.value = isLandscape ? 60 : 20;
            // 🌟 核心修復：手機端自動旋轉時，同步自動切換排版模式！
            // 直 -> 橫：預設/還原橫式雙欄模式；橫 -> 直：直式只有單欄 (強制鎖定 single)
            if (isLandscape) {
                chartLayoutMode.value = (typeof landscapeChartLayoutMode !== 'undefined' && landscapeChartLayoutMode.value) ? landscapeChartLayoutMode.value : 'double';
            } else {
                chartLayoutMode.value = 'single';
            }
            localStorage.setItem('sentinel_chart_orientation', chartOrientation.value);
            localStorage.setItem('sentinel_chart_days', chartDaysCount.value);

            // 3. 自動同步批次派工彈窗版面 (直/橫自適應，手機直立優先保護)
            if (typeof batchModalOrientation !== 'undefined' && batchModalOrientation && batchModalOrientation.value !== undefined) {
                const isNarrow = (typeof window !== 'undefined') && (window.innerWidth < 768 || window.innerHeight >= window.innerWidth);
                batchModalOrientation.value = (!isNarrow && isLandscape) ? 'landscape' : 'portrait';
                try {
                    localStorage.setItem('sentinel_batch_modal_orientation', batchModalOrientation.value);
                } catch (e) {}
            }

            // 3. 雙重延遲平滑重繪 (等待手機旋轉與 CSS transition 動畫完成)
            Vue.nextTick(() => {
                const doResize = () => {
                    if (chartInstance && typeof chartInstance.resize === 'function') {
                        chartInstance.resize();
                    }
                    if (showStockChartModal && showStockChartModal.value && activeChartStock.value && activeChartStock.value.code) {
                        renderAllStockCharts(activeChartStock.value.code, chartDaysCount.value);
                    } else if (showStockChartModal && showStockChartModal.value) {
                        resizeAllStockCharts();
                    }
                };
                doResize();
                setTimeout(doResize, 120);
                setTimeout(doResize, 350);
            });
        };

        const initOrientationListener = () => {
            // 初始化感應當前螢幕直橫向
            const isLand = checkDeviceLandscape();
            lastDetectedOrientation = isLand ? 'landscape' : 'portrait';
            // 若為橫向螢幕 (手機橫放或寬螢幕)，自動進入寬版；直向則自動進入手機窄版
            appLayout.value = isLand ? 'wide' : 'mobile';
            chartOrientation.value = isLand ? 'landscape' : 'portrait';
            if (isLand) {
                chartLayoutMode.value = (typeof landscapeChartLayoutMode !== 'undefined' && landscapeChartLayoutMode.value) ? landscapeChartLayoutMode.value : 'double';
            } else {
                chartLayoutMode.value = 'single';
            }

            // 監聽 1: 現代標準 matchMedia
            try {
                const mql = window.matchMedia('(orientation: landscape)');
                if (mql && typeof mql.addEventListener === 'function') {
                    mql.addEventListener('change', (e) => {
                        applyOrientationChange(e.matches);
                    });
                } else if (mql && typeof mql.addListener === 'function') {
                    mql.addListener((e) => {
                        applyOrientationChange(e.matches);
                    });
                }
            } catch (e) {}

            // 監聽 2: orientationchange (行動裝置原生旋轉事件)
            window.addEventListener('orientationchange', () => {
                setTimeout(() => {
                    applyOrientationChange(checkDeviceLandscape());
                }, 120);
            });

            // 監聽 3: resize 防抖監聽 (涵蓋桌機縮放與 Android 動態導航列變化)
            let resizeTimer = null;
            window.addEventListener('resize', () => {
                if (resizeTimer) clearTimeout(resizeTimer);
                resizeTimer = setTimeout(() => {
                    applyOrientationChange(checkDeviceLandscape());
                }, 150);
            });
        };

        // ─── 📱/🖥️ 主畫面版面 RWD 模式 (手機窄版 mobile / 電腦寬版 wide) ───
        const appLayout = ref(checkDeviceLandscape() ? 'wide' : 'mobile');
        const toggleAppLayout = () => {
            appLayout.value = appLayout.value === 'mobile' ? 'wide' : 'mobile';
            chartOrientation.value = appLayout.value === 'wide' ? 'landscape' : 'portrait';
            localStorage.setItem('sentinel_app_layout', appLayout.value);
            localStorage.setItem('sentinel_chart_orientation', chartOrientation.value);
            Vue.nextTick(() => {
                const triggerResize = () => {
                    if (chartInstance && typeof chartInstance.resize === 'function') {
                        chartInstance.resize();
                    }
                    if (showStockChartModal && showStockChartModal.value) {
                        resizeAllStockCharts();
                    }
                };
                triggerResize();
                setTimeout(triggerResize, 120);
                setTimeout(triggerResize, 350);
            });
        };

        // ─── 導航與分頁狀態 ───
        const defaultStartTab = ref(localStorage.getItem('sentinel_default_tab') || 'dashboard');
        const currentTab = ref(['macro', 'dashboard', 'stocks'].includes(defaultStartTab.value) ? defaultStartTab.value : 'dashboard');

        // 🧭 全域大勢六大專題分頁 (美股 / 台股 / ETF / 總經 / 持股策略 / 友站)
        const MACRO_TOPIC_CONFIGS = {
            global: { key: 'global', name: '美股', icon: '🌐', color: 'indigo' },
            tw: { key: 'tw', name: '台股', icon: '🇹🇼', color: 'emerald' },
            etf: { key: 'etf', name: 'ETF', icon: '📈', color: 'sky' },
            macro: { key: 'macro', name: '總經', icon: '🏦', color: 'amber' },
            portfolio: { key: 'portfolio', name: '持股', icon: '💼', color: 'violet' }
        };
        const savedMacroTab = localStorage.getItem('sentinel_macro_sub_tab');
        const initialMacroTab = (savedMacroTab && MACRO_TOPIC_CONFIGS[savedMacroTab]) ? savedMacroTab : 'global';
        const macroSubTab = ref(initialMacroTab);
        const setMacroSubTab = (tab) => {
            const target = (tab === 'signova' || MACRO_TOPIC_CONFIGS[tab]) ? tab : 'global';
            macroSubTab.value = target;
            localStorage.setItem('sentinel_macro_sub_tab', target);
            if (target !== 'signova' && typeof window !== 'undefined') {
                setTimeout(() => {
                    try {
                        if (typeof fetchCloudTopicReports === 'function') fetchCloudTopicReports(true);
                    } catch (e) {}
                }, 50);
            }
        };
        const generatingTopics = ref({ global: false, tw: false, industry: false, etf: false, macro: false, portfolio: false });
        const isGeneratingTopic = (key) => !!generatingTopics.value[key];

        const topicReports = ref({
            global: { content: localStorage.getItem('sentinel_topic_global_content') || '', time: localStorage.getItem('sentinel_topic_global_time') || '', ts: localStorage.getItem('sentinel_topic_global_ts') || '' },
            tw: { content: localStorage.getItem('sentinel_topic_tw_content') || '', time: localStorage.getItem('sentinel_topic_tw_time') || '', ts: localStorage.getItem('sentinel_topic_tw_ts') || '' },
            industry: { content: localStorage.getItem('sentinel_topic_industry_content') || '', time: localStorage.getItem('sentinel_topic_industry_time') || '', ts: localStorage.getItem('sentinel_topic_industry_ts') || '' },
            etf: { content: localStorage.getItem('sentinel_topic_etf_content') || '', time: localStorage.getItem('sentinel_topic_etf_time') || '', ts: localStorage.getItem('sentinel_topic_etf_ts') || '' },
            macro: { content: localStorage.getItem('sentinel_topic_macro_content') || '', time: localStorage.getItem('sentinel_topic_macro_time') || '', ts: localStorage.getItem('sentinel_topic_macro_ts') || '' },
            portfolio: { content: localStorage.getItem('sentinel_topic_portfolio_content') || '', time: localStorage.getItem('sentinel_topic_portfolio_time') || '', ts: localStorage.getItem('sentinel_topic_portfolio_ts') || '' }
        });

        // 🧭 個人投資原則與帳戶規則 (供「持股策略 Gem」深度客製推演，支援跨設備 SQLite 同步)
        const loadInitialPortfolioProfile = () => {
            try {
                const raw = localStorage.getItem('sentinel_portfolio_profile_json');
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && typeof parsed === 'object') {
                        return {
                            monthlyBudget: String(parsed.monthlyBudget || ''),
                            targetReturnRule: String(parsed.targetReturnRule || ''),
                            customNotes: String(parsed.customNotes || ''),
                            updatedAt: Number(parsed.updatedAt) || 0
                        };
                    }
                }
            } catch (e) {}
            return { monthlyBudget: '', targetReturnRule: '', customNotes: '', updatedAt: 0 };
        };
        const portfolioProfile = ref(loadInitialPortfolioProfile());
        const showInlinePortfolioProfile = ref(false);
        const hasPortfolioProfileConfigured = computed(() => {
            const p = portfolioProfile.value || {};
            return Boolean((p.monthlyBudget && p.monthlyBudget.trim()) || (p.targetReturnRule && p.targetReturnRule.trim()) || (p.customNotes && p.customNotes.trim()));
        });

        // 🔍 全域專題爬文關注議題設定 (支援「共用」＋「美股/台股/ETF/總經」各別專屬關鍵字與重點，隨 DB 雙向同步)
        const TOPIC_INTEREST_SCOPES = ['common', 'global', 'tw', 'etf', 'macro'];
        const normalizeTopicInterestsObj = (rawObj) => {
            const base = {
                common: { keywords: '', focusNotes: '' },
                global: { keywords: '', focusNotes: '' },
                tw: { keywords: '', focusNotes: '' },
                etf: { keywords: '', focusNotes: '' },
                macro: { keywords: '', focusNotes: '' },
                updatedAt: 0
            };
            if (!rawObj || typeof rawObj !== 'object') return base;
            TOPIC_INTEREST_SCOPES.forEach(sc => {
                if (rawObj[sc] && typeof rawObj[sc] === 'object') {
                    base[sc] = {
                        keywords: String(rawObj[sc].keywords || ''),
                        focusNotes: String(rawObj[sc].focusNotes || '')
                    };
                }
            });
            base.updatedAt = Number(rawObj.updatedAt) || 0;
            return base;
        };
        const loadInitialTopicInterests = () => {
            try {
                const raw = localStorage.getItem('sentinel_topic_interests_json');
                if (raw) return normalizeTopicInterestsObj(JSON.parse(raw));
            } catch (e) {}
            return normalizeTopicInterestsObj(null);
        };
        const topicInterests = ref(loadInitialTopicInterests());
        const showInlineTopicInterests = ref(false);
        const activeTopicInterestScope = ref('global');
        const hasTopicInterestForScope = (scope) => {
            const s = (topicInterests.value && topicInterests.value[scope]) || {};
            return Boolean((s.keywords && s.keywords.trim()) || (s.focusNotes && s.focusNotes.trim()));
        };
        const hasTopicInterestsConfigured = computed(() => {
            return TOPIC_INTEREST_SCOPES.some(sc => hasTopicInterestForScope(sc));
        });

        const formatTopicTime = (timeStr) => {
            if (!timeStr) return '';
            const m = String(timeStr).match(/(\d{2,4})[\/\-](\d{1,2})[\/\-](\d{1,2})\s+(\d{1,2}:\d{2})/);
            if (m) {
                return `${m[2]}/${m[3]} ${m[4]}`;
            }
            return String(timeStr).slice(-8);
        };

        const copyTopicContent = (content) => {
            if (!content) return;
            const doFallback = (text) => {
                const ta = document.createElement('textarea');
                ta.value = text;
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                document.body.removeChild(ta);
                showToast("📋 專題戰報全文已複製至剪貼簿！", 2500);
            };
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(content).then(() => {
                    showToast("📋 專題戰報全文已複製至剪貼簿！", 2500);
                }).catch(() => doFallback(content));
            } else {
                doFallback(content);
            }
        };
        const autoCloudSyncEnabled = ref(localStorage.getItem('sentinel_auto_cloud_sync') !== 'false');
        const toggleAutoCloudSync = () => {
            autoCloudSyncEnabled.value = !autoCloudSyncEnabled.value;
            localStorage.setItem('sentinel_auto_cloud_sync', String(autoCloudSyncEnabled.value));
            showToast(autoCloudSyncEnabled.value ? '已開啟【自動偵測雲端並對齊】' : '已關閉【自動偵測雲端並對齊】(切換為純手動同步)', 3000);
        };

        const setDefaultStartTab = async (tab) => {
            if (!['macro', 'dashboard', 'stocks'].includes(tab)) return;
            defaultStartTab.value = tab;
            const nowTs = Date.now();
            localStorage.setItem('sentinel_default_tab', tab);
            localStorage.setItem('sentinel_default_tab_time', String(nowTs));

            // 🌟 跨端雲端同步：正統寫入 SQLite db_meta
            if (dbInstance) {
                try {
                    writeDefaultStartTabToDbPure(dbInstance, tab, nowTs);
                    await saveDbToIndexedDb();
                    hasUnsyncedChanges.value = true;
                } catch (ePref) {
                    console.warn("寫入首頁偏好至 db_meta 失敗:", ePref);
                }
            }

            showToast(`已將預設起始首頁設為「${tab === 'macro' ? '全域大勢' : tab === 'stocks' ? '個股戰報' : '資產總覽'}」`, 3000);
        };
        const stockSubTab = ref('holding'); // 預設現役持股區
                // 🌟 特別關注複合篩選器 (支援買賣方向 + 指標特徵多維複選)
        const starredFilters = reactive({
            direction: '全部', // '全部' | '買' | '賣'
            holdingStatus: '全部', // '全部' | 'holding' | 'watch'
            oscChange: false,  // true | false (OSC縮 昨今轉折)
            rsiChange: false,  // true | false (RSI12 昨今轉折)
            rsiKeep: false     // true | false (RSI12 狀態持續)
        });
        const starredSubFilter = computed(() => starredFilters.direction); // 向下相容

        const setStarredDirection = (dir) => {
            starredFilters.direction = dir;
        };

        const setStarredHoldingStatus = (status) => {
            starredFilters.holdingStatus = (starredFilters.holdingStatus === status) ? '全部' : status;
        };

        const toggleStarredIndicator = (key) => {
            if (key in starredFilters) {
                starredFilters[key] = !starredFilters[key];
            }
        };

        const resetStarredFilters = () => {
            starredFilters.direction = '全部';
            starredFilters.holdingStatus = '全部';
            starredFilters.oscChange = false;
            starredFilters.rsiChange = false;
            starredFilters.rsiKeep = false;
        };

        const hasActiveIndicatorFilters = computed(() => {
            return starredFilters.oscChange || starredFilters.rsiChange || starredFilters.rsiKeep;
        });

        const checkStockIndicatorMatch = (stock, type) => {
            const tags = Array.isArray(stock.indicatorTags) ? stock.indicatorTags : [];
            const oscTag = tags.find(t => t.text === 'OSC縮');
            const rsiTag = tags.find(t => t.text === 'RSI12');

            if (type === 'oscChange') {
                return !!(oscTag && (oscTag.transition === 'bear-bull' || oscTag.transition === 'bull-bear'));
            }
            if (type === 'rsiChange') {
                return !!(rsiTag && ((rsiTag.type === 'bull' && rsiTag.transition !== '1_to_1') || (rsiTag.type === 'bear' && rsiTag.transition !== '-1_to_-1')));
            }
            if (type === 'rsiKeep') {
                return !!(rsiTag && (rsiTag.transition === '1_to_1' || rsiTag.transition === '-1_to_-1'));
            }
            return false;
        };
        const stockSearchQuery = ref('');
        const onlyExpiredReports = ref(false); // 快速篩選戰報過期/待更新個股
        const onlyExDividends = ref(false); // 快速篩選近期除權息個股
        const exDividendsList = ref([]); // 除權息公告清單
        const exDividendsMap = ref({}); // 以股票代碼為 key 的除權息快速映射表
        const exDividendsUpdatedAt = ref(localStorage.getItem('sentinel_ex_div_updated') || '');
        const exDividendsCount = ref(Number(localStorage.getItem('sentinel_ex_div_count') || 0));

        const fetchExDividendsData = async () => {
            try {
                let exData = null;
                // 🎯 優先讀取 GitHub Raw 最新檔案 (繞過 [skip ci] 導致 GitHub Pages 靜態檔停滯的問題)
                try {
                    const rawUrl = `https://raw.githubusercontent.com/TimLin7026/stock-sentinel/main/market_ex_dividends.json?_t=${Date.now()}`;
                    const res = await fetch(rawUrl, { cache: 'no-store' });
                    if (res.ok) exData = await res.json();
                } catch (e) {
                    console.warn('雲端 Raw market_ex_dividends.json 讀取失敗，降級嘗試本機靜態路徑...', e);
                }

                if (!exData) {
                    try {
                        const res = await fetch(`./market_ex_dividends.json?_t=${Date.now()}`, { cache: 'no-store' });
                        if (res.ok) exData = await res.json();
                    } catch (e) {}
                }

                if (exData && Array.isArray(exData.items)) {
                    exDividendsList.value = exData.items;
                    if (exData.updatedAt) {
                        exDividendsUpdatedAt.value = exData.updatedAt;
                        localStorage.setItem('sentinel_ex_div_updated', exData.updatedAt);
                    }
                    if (typeof exData.count === 'number') {
                        exDividendsCount.value = exData.count;
                        localStorage.setItem('sentinel_ex_div_count', String(exData.count));
                    }
                    const map = {};
                    exData.items.forEach(item => {
                        if (item.code) map[String(item.code).trim()] = item;
                    });
                    exDividendsMap.value = map;
                }
            } catch (err) {
                console.error('載入市場除權息清單失敗:', err);
            }
        };

        const getExDividendsBadge = (code) => {
            if (!code || !exDividendsMap.value) return null;
            const cleanCode = String(code).trim();
            const item = exDividendsMap.value[cleanCode];
            if (!item) return null;

            // 🎯 以台灣時區 (UTC+8) 當日日期與除息基準日即時動態計算倒數天數，絕不依賴靜態快取 daysLeft
            let calcDaysLeft = typeof item.daysLeft === 'number' ? item.daysLeft : 0;
            if (item.exDate && /^\d{4}-\d{2}-\d{2}$/.test(String(item.exDate).trim())) {
                const now = new Date();
                const twMs = now.getTime() + (now.getTimezoneOffset() * 60000) + (8 * 3600000);
                const twDate = new Date(twMs);
                const twTodayUtc = Date.UTC(twDate.getFullYear(), twDate.getMonth(), twDate.getDate());
                const [ey, em, ed] = String(item.exDate).trim().split('-').map(Number);
                const exDateUtc = Date.UTC(ey, em - 1, ed);
                calcDaysLeft = Math.round((exDateUtc - twTodayUtc) / 86400000);
            }

            // 🎯 配合 Gem 戰報收斂至「過去 10 天內剛除息 ～ 未來 14 天內即將除息」
            if (calcDaysLeft < -10 || calcDaysLeft > 14) return null;

            const typeStr = item.exType && item.exType.includes('權') && item.exType.includes('息') ? '除權息' 
                          : (item.exType && item.exType.includes('權') ? '除權' : '除息');

            let shortDate = item.exDate;
            if (item.exDate && item.exDate.includes('-')) {
                const parts = item.exDate.split('-');
                if (parts.length === 3) shortDate = `${parts[1]}/${parts[2]}`;
            }

            // 精準格式化配息金額 (保留 ETF 如 0.138 / 0.033 等小數點位數)
            const cashNum = Number(item.cashDividend) || 0;
            let valStr = '';
            if (cashNum > 0) {
                valStr = `$${cashNum.toFixed(4).replace(/\.?0+$/, '')}`;
            }

            // 若無官方殖利率且有配息金額，即時以現價/快照收盤價試算單次配息殖利率
            let resolvedYield = item.dividendYield || '';
            if (!resolvedYield && cashNum > 0) {
                let refPrice = 0;
                if (currentMarketSnapshotData && currentMarketSnapshotData[cleanCode]) {
                    refPrice = Number(currentMarketSnapshotData[cleanCode].p || currentMarketSnapshotData[cleanCode].close || currentMarketSnapshotData[cleanCode].price) || 0;
                }
                if (!refPrice && Array.isArray(stockList.value)) {
                    const matchedStk = stockList.value.find(s => String(s.code).trim() === cleanCode && Number(s.price) > 0);
                    if (matchedStk) refPrice = Number(matchedStk.price) || 0;
                }
                if (refPrice > 0) {
                    resolvedYield = `單次 ${((cashNum / refPrice) * 100).toFixed(2)}%`;
                }
            }
            const yieldStr = resolvedYield ? ` (${resolvedYield})` : '';

            let daysText = '';
            if (calcDaysLeft === 0) daysText = '今日';
            else if (calcDaysLeft > 0) daysText = `${calcDaysLeft}天後`;
            else daysText = `${Math.abs(calcDaysLeft)}天前`;

            const emptyDivLabel = typeStr.includes('權') && !typeStr.includes('息') ? '除權配股' : '待公告';
            const badgeText = `${shortDate} ${typeStr}${valStr ? ' ' + valStr : ''}${yieldStr}`;
            const tooltip = `【${item.name || code} ${typeStr}提醒】\n除權息基準日：${item.exDate} (${daysText})\n每股配息：${valStr || emptyDivLabel}\n殖利率參考：${resolvedYield || '暫無'}`;

            return {
                badgeText,
                tooltip,
                item: { ...item, daysLeft: calcDaysLeft, dividendYield: resolvedYield }
            };
        };
        const expandedStockUids = ref(new Set()); // 展開卡片集合 (以 code_broker 為唯一 UID)

        // ─── 雲端設定：三大主題分頁狀態 (方案 A: 雲端同步 / AI 智能戰報 / 系統與維護) ───
        const cloudSettingsTab = ref(localStorage.getItem('sentinel_cloud_settings_tab') || 'sync');
        const changeCloudSettingsTab = (tab) => {
            cloudSettingsTab.value = tab;
            try {
                localStorage.setItem('sentinel_cloud_settings_tab', tab);
            } catch(e) {}
        };

        // ─── 資產總覽：券商篩選狀態 (對齊地端) ───
        const selectedBrokerFilter = ref('全部');

        // ─── 交易 FIFO：時間範圍與關鍵字篩選狀態 (支援代號/名稱/券商快速過濾) ───
        const tradeDateRangeFilter = ref('近1周'); // 近1周 | 近2周 | 近1月 | 近3月 | 全部
        const tradeSearchKeyword = ref(''); // 關鍵字過濾搜尋框

        // ─── 歷史對沖核算結算總表狀態 (方案 C：資產總覽與交易FIFO雙軌) ───
        const hedgedRecords = ref([]); // 全域對沖結算紀錄
        const isHedgedSummaryExpanded = ref(true); // 資產總覽折疊面板 (預設展開)
        const fifoSubTab = ref('logs'); // 交易FIFO 子分頁：'logs' (流水帳) | 'hedged' (對沖結算)
        const hedgedSearchKeyword = ref(''); // 對沖結算搜尋關鍵字

        // ─── 匯入戰報 Modal 狀態 ───
        const showImportReportModal = ref(false);
        const importReportText = ref('');
        const importingStock = ref(null);

        // ─── 休市日與批量差異補完狀態 ───
        const isUpdatingHolidays = ref(false);
        const isBatchPatching = ref(false);

        // ─── 全域台股字典快取 (代號 -> 名稱，內建熱門標的兜底) ───
        const stockDictMap = ref({
            '0050': '元大台灣50',
            '0056': '元大高股息',
            '00878': '國泰永續高股息',
            '00919': '群益台灣精選高息',
            '00929': '復華台灣科技優息',
            '00917': '中信特選金融',
            '00940': '元大台灣價值高息',
            '00713': '元大台灣高息低波',
            '00915': '凱基優選高股息30',
            '2330': '台積電',
            '2317': '鴻海',
            '2454': '聯發科',
            '2542': '興富發',
            '2603': '長榮',
            '2881': '富邦金',
            '2882': '國泰金',
            '2891': '中信金'
        });

        // ─── 資料庫狀態與引擎 ───
        let SQL_ENGINE = null;
        let dbInstance = null;
        const isDbLoaded = ref(false);
        const dbInfoText = ref('未載入 (示範模式)');
        const dbFileInput = ref(null);

        // ─── 雲地資料庫狀態統計 (100% 對齊電腦端看板) ───
        const localDbStats = ref({
            lastModified: '尚未載入',
            tradeLogCount: 0,
            myStockCount: 0,
            gemStrategyCount: 0
        });

        const cloudDbStats = ref({
            lastModified: '未連接雲端或尚未查詢',
            tradeLogCount: '---',
            myStockCount: '---',
            gemStrategyCount: '---',
            fileId: '',
            sizeKB: 0
        });

        // ─── 👥 多帳號命名空間沙盒工具函式與分頁級 Session 隔離 ───
        const sanitizeAccountEmail = (email) => {
            if (!email || typeof email !== 'string') return 'guest';
            return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
        };

        const getUserDbStorageKey = (email) => {
            const safe = sanitizeAccountEmail(email);
            return `sentinel_db_bytes_${safe}`;
        };

        const getUserTokenKey = (email) => {
            const safe = sanitizeAccountEmail(email);
            return `sentinel_gdrive_token_${safe}`;
        };

        const getKnownAccounts = () => {
            try {
                const raw = localStorage.getItem('sentinel_known_accounts');
                if (raw) return JSON.parse(raw);
            } catch (e) {}
            const legacyEmail = localStorage.getItem('sentinel_gdrive_email');
            if (legacyEmail) {
                return [{ email: legacyEmail, lastUsed: new Date().toISOString() }];
            }
            return [];
        };

        const knownAccounts = ref(getKnownAccounts());

        const saveKnownAccount = (email) => {
            if (!email || typeof email !== 'string') return;
            const list = getKnownAccounts();
            const idx = list.findIndex(a => a.email.toLowerCase() === email.toLowerCase());
            const nowIso = new Date().toISOString();
            if (idx >= 0) {
                list[idx].lastUsed = nowIso;
            } else {
                list.push({ email, lastUsed: nowIso });
            }
            localStorage.setItem('sentinel_known_accounts', JSON.stringify(list));
            knownAccounts.value = [...list];
        };

        const removeKnownAccount = (email) => {
            const list = getKnownAccounts().filter(a => a.email.toLowerCase() !== email.toLowerCase());
            localStorage.setItem('sentinel_known_accounts', JSON.stringify(list));
            knownAccounts.value = [...list];
            localStorage.removeItem(getUserTokenKey(email));
        };

        // 優先從 sessionStorage 解析當前分頁帳號 (實現同瀏覽器多分頁各開各的帳號不衝突)
        const resolveInitialAccountEmail = () => {
            const sessionEmail = sessionStorage.getItem('sentinel_session_email');
            if (sessionEmail) return sessionEmail;
            const activeEmail = localStorage.getItem('sentinel_active_email') || localStorage.getItem('sentinel_gdrive_email') || '';
            if (activeEmail) {
                sessionStorage.setItem('sentinel_session_email', activeEmail);
            }
            return activeEmail;
        };

        const initialAccountEmail = resolveInitialAccountEmail();
        const initialAccountToken = initialAccountEmail 
            ? (localStorage.getItem(getUserTokenKey(initialAccountEmail)) || localStorage.getItem('sentinel_gdrive_token') || '') 
            : (localStorage.getItem('sentinel_gdrive_token') || '');

        // ─── Google 帳號與雲端狀態 (已對齊專屬 Web Client ID 與雲端資料夾) ───
        const DEFAULT_CLIENT_ID = '790121467016-vpncpfbmsrnldq9fhpiig36cp8b36oub.apps.googleusercontent.com';
        const googleClientId = ref(localStorage.getItem('sentinel_google_client_id') || DEFAULT_CLIENT_ID);
        let tokenClient = null;
        const googleAccessToken = ref(initialAccountToken);
        const googleUser = ref({
            isLoggedIn: !!initialAccountToken,
            email: initialAccountEmail,
            lastSyncTime: localStorage.getItem('sentinel_last_sync_time') || '',
            driveFileId: localStorage.getItem('sentinel_drive_file_id') || '',
            driveFolderName: '台股戰情室_雲端同步'
        });

        // 清理舊版未隔離遺留快取，嚴防污染任何新登入帳號
        const ensureAccountDbMigrated = async (email) => {
            if (!window.localforage) return;
            try {
                // 主動銷毀早期單帳號時代遺留的未隔離快取鍵，杜絕跨帳號污染
                await localforage.removeItem('sentinel_db_bytes');
            } catch (e) {}
        };

        // 自訂新增之證券商清單 (持久化於該帳號 SQLite db_meta.custom_brokers)
        const customBrokersList = ref([]);

        // 強制重置記憶體沙盒狀態（於登入、切換帳號、登出時第一時間呼叫，100% 阻絕跨帳號殘留）
        const resetMemorySandboxState = () => {
            if (dbInstance) {
                try { dbInstance.close(); } catch (e) {}
                dbInstance = null;
            }
            isDbLoaded.value = false;
            dbInfoText.value = '未載入';
            stockList.value = [];
            fifoInventory.value = [];
            recentTradeLogs.value = [];
            hedgedRecords.value = [];
            customBrokersList.value = [];
            stockSubTab.value = 'holding';
            selectedBrokerFilter.value = '全部';
            expandedStockUids.value.clear();
            localDbStats.value = {
                lastModified: '尚未載入',
                tradeLogCount: 0,
                myStockCount: 0,
                gemStrategyCount: 0
            };
            cloudDbStats.value = {
                lastModified: '未連接雲端或尚未查詢',
                tradeLogCount: '---',
                myStockCount: '---',
                gemStrategyCount: '---',
                fileId: '',
                sizeKB: 0
            };
            localStorage.removeItem('sentinel_drive_file_id');
            localStorage.removeItem('sentinel_last_sync_fingerprint');
            hasUnsyncedChanges.value = false;
        };

        // 🛡️ 資料庫擁有者信箱簽章讀取與寫入防呆 (100% 物理阻斷跨帳號資料庫混用)
        const getDbOwnerEmail = (db) => {
            if (!db) return '';
            try {
                const res = db.exec("SELECT value FROM db_meta WHERE key = 'owner_email'");
                if (res.length > 0 && res[0].values && res[0].values[0]) {
                    return String(res[0].values[0][0] || '').trim().toLowerCase();
                }
            } catch (e) {}
            return '';
        };

        const setDbOwnerEmail = (db, email) => {
            if (!db || !email || email === 'guest') return;
            try {
                db.run("CREATE TABLE IF NOT EXISTS db_meta (key TEXT PRIMARY KEY, value TEXT)");
                db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('owner_email', ?)", [email.trim().toLowerCase()]);
            } catch (e) {}
        };

        // 🏢 讀取與寫入帳號專屬自訂證券商清單 (SQLite db_meta.custom_brokers + localStorage 帳號專屬雙重持久化)
        const getCustomBrokersStorageKey = (email) => {
            const cleanEmail = (email || googleUser.value.email || 'guest').trim().toLowerCase();
            return `sentinel_custom_brokers_${cleanEmail}`;
        };

        const readCustomBrokersFromLocalStorage = (email) => {
            try {
                const raw = localStorage.getItem(getCustomBrokersStorageKey(email));
                if (!raw) return [];
                const arr = JSON.parse(raw);
                if (Array.isArray(arr)) {
                    return Array.from(new Set(arr.map(x => String(x || '').trim()).filter(x => x && x !== '關注')));
                }
            } catch (e) {}
            return [];
        };

        const writeCustomBrokersToLocalStorage = (arr, email) => {
            try {
                const clean = Array.from(new Set((arr || []).map(x => String(x || '').trim()).filter(x => x && x !== '關注')));
                localStorage.setItem(getCustomBrokersStorageKey(email), JSON.stringify(clean));
            } catch (e) {}
        };

        // 純讀取指定 DB 的 db_meta.custom_brokers (無副作用，不直接覆蓋 customBrokersList.value)
        const readCustomBrokersFromDbPure = (db) => {
            if (!db) return [];
            try {
                const res = db.exec("SELECT value FROM db_meta WHERE key = 'custom_brokers'");
                if (res.length > 0 && res[0].values && res[0].values[0]) {
                    const arr = JSON.parse(String(res[0].values[0][0] || '[]'));
                    if (Array.isArray(arr)) {
                        return Array.from(new Set(arr.map(x => String(x || '').trim()).filter(x => x && x !== '關注')));
                    }
                }
            } catch (e) {}
            return [];
        };

        // 載入並聯集合併 DB + localStorage + 目前記憶體中的自訂證券商清單 (確保新增券商後切關注存檔絕不消失)
        const loadCustomBrokersFromDb = (db) => {
            const dbList = readCustomBrokersFromDbPure(db);
            const lsList = readCustomBrokersFromLocalStorage();
            const memList = Array.isArray(customBrokersList.value) ? customBrokersList.value : [];
            const merged = Array.from(new Set([...dbList, ...lsList, ...memList].map(x => String(x || '').trim()).filter(x => x && x !== '關注')));
            customBrokersList.value = merged;
            writeCustomBrokersToLocalStorage(merged);
            if (db && merged.length > dbList.length) {
                try {
                    db.run("CREATE TABLE IF NOT EXISTS db_meta (key TEXT PRIMARY KEY, value TEXT)");
                    db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('custom_brokers', ?)", [JSON.stringify(merged)]);
                } catch (e) {}
            }
            return merged;
        };

        // ─── 🛡️ Google Apps Script (GAS) 網址防呆萃取自癒模組 ───
        const sanitizeGasUrl = (url) => {
            if (!url) return '';
            const str = String(url).trim();
            // 自動萃取 Deployment ID (AKfycb...)，防止雙重 https、頭尾雜訊或自動填入污染
            const match = str.match(/(AKfycb[a-zA-Z0-9_\-]+)/);
            if (match) {
                return `https://script.google.com/macros/s/${match[1]}/exec`;
            }
            return str;
        };

        // ─── 🏠 預設起始首頁隨 SQLite db_meta 雙向雲端同步輔助模組 ───
        const readDefaultStartTabFromDbPure = (db) => {
            if (!db) return '';
            try {
                const res = db.exec("SELECT value FROM db_meta WHERE key = 'default_start_tab'");
                if (res.length > 0 && res[0].values && res[0].values[0]) {
                    const val = String(res[0].values[0][0] || '').trim();
                    if (['macro', 'dashboard', 'stocks'].includes(val)) return val;
                }
            } catch (e) {}
            return '';
        };

        const writeDefaultStartTabToDbPure = (db, tab, timestamp = null) => {
            if (!db || !['macro', 'dashboard', 'stocks'].includes(tab)) return;
            try {
                const tStr = timestamp ? String(timestamp) : String(Date.now());
                db.run("CREATE TABLE IF NOT EXISTS db_meta (key TEXT PRIMARY KEY, value TEXT)");
                db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('default_start_tab', ?)", [tab]);
                db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('default_start_tab_time', ?)", [tStr]);
            } catch (e) {
                console.warn("寫入首頁設定至 db_meta 警告:", e);
            }
        };

        // ─── 專題戰報 db_meta 純讀寫函式 (統一五大專題 Key: global / tw / etf / macro / portfolio) ───
        const TOPIC_REPORT_KEYS = ['global', 'tw', 'etf', 'macro', 'portfolio'];
        const normalizeDateTimeDigits = (rawTime) => {
            const str = String(rawTime || '').trim();
            if (!str) return '';
            // 優先依分隔符精準解析 YYYY[-/]M[-/]D [上午|下午|AM|PM] [H:mm[:ss]]，避免單數位月/日拔除分隔符後錯位 (如 12/4 -> 42)
            const m = str.match(/(\d{4})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})日?(?:[\s,T]*(上午|下午|AM|PM)?\s*(\d{1,2})\s*:\s*(\d{1,2})(?:\s*:\s*(\d{1,2}))?\s*(AM|PM)?)?/i);
            if (m) {
                const y = m[1];
                const mo = m[2].padStart(2, '0');
                const d = m[3].padStart(2, '0');
                let hh = m[5] !== undefined ? parseInt(m[5], 10) : 0;
                const ap = (m[4] || m[8] || '').toUpperCase();
                if ((ap === '下午' || ap === 'PM') && hh < 12) hh += 12;
                else if ((ap === '上午' || ap === 'AM') && hh === 12) hh = 0;
                const hhStr = m[5] !== undefined ? String(hh).padStart(2, '0') : '00';
                const mmStr = m[6] !== undefined ? m[6].padStart(2, '0') : '00';
                const ssStr = m[7] !== undefined ? m[7].padStart(2, '0') : '00';
                return `${y}${mo}${d}${hhStr}${mmStr}${ssStr}`;
            }
            const d = str.replace(/\D/g, '');
            return d.length >= 8 ? d.padEnd(14, '0').slice(0, 14) : '';
        };
        const normTopicTime14 = (rawTime) => normalizeDateTimeDigits(rawTime);

        const readTopicReportsFromDbPure = (db) => {
            const res = {
                global: { content: '', time: '', ts: '' },
                tw: { content: '', time: '', ts: '' },
                etf: { content: '', time: '', ts: '' },
                macro: { content: '', time: '', ts: '' },
                portfolio: { content: '', time: '', ts: '' }
            };
            if (!db) return res;
            try {
                const stmt = db.exec("SELECT key, value FROM db_meta WHERE key LIKE 'topic_report_%'");
                if (stmt.length > 0 && stmt[0].values) {
                    stmt[0].values.forEach(([k, v]) => {
                        TOPIC_REPORT_KEYS.forEach(t => {
                            if (k === `topic_report_${t}_content`) res[t].content = v || '';
                            if (k === `topic_report_${t}_time`) res[t].time = v || '';
                            if (k === `topic_report_${t}_ts`) res[t].ts = v || '';
                        });
                    });
                }
            } catch (e) {
                console.warn("讀取專題戰報 db_meta 警告:", e);
            }
            return res;
        };

        const writeTopicReportToDbPure = (db, topicKey, reportContent, timeStr, ts = null) => {
            if (!db || !TOPIC_REPORT_KEYS.includes(topicKey)) return;
            try {
                const tStr = ts ? String(ts) : String(Date.now());
                db.run("CREATE TABLE IF NOT EXISTS db_meta (key TEXT PRIMARY KEY, value TEXT)");
                db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES (?, ?)", [`topic_report_${topicKey}_content`, reportContent || '']);
                db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES (?, ?)", [`topic_report_${topicKey}_time`, timeStr || '']);
                db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES (?, ?)", [`topic_report_${topicKey}_ts`, tStr]);
            } catch (e) {
                console.warn("寫入專題戰報至 db_meta 警告:", e);
            }
        };

        // ─── 🧭 個人投資原則與帳戶設定 db_meta 純讀寫函式 ───
        const readPortfolioProfileFromDbPure = (db) => {
            if (!db) return null;
            try {
                const rJson = db.exec("SELECT value FROM db_meta WHERE key = 'portfolio_profile_json'");
                const rTime = db.exec("SELECT value FROM db_meta WHERE key = 'portfolio_profile_time'");
                if (rJson.length > 0 && rJson[0].values && rJson[0].values[0]) {
                    const parsed = JSON.parse(rJson[0].values[0][0] || '{}');
                    const tNum = (rTime.length > 0 && rTime[0].values && rTime[0].values[0]) ? (Number(rTime[0].values[0][0]) || 0) : (Number(parsed.updatedAt) || 0);
                    return {
                        monthlyBudget: String(parsed.monthlyBudget || ''),
                        targetReturnRule: String(parsed.targetReturnRule || ''),
                        customNotes: String(parsed.customNotes || ''),
                        updatedAt: tNum
                    };
                }
            } catch (e) {}
            return null;
        };

        const writePortfolioProfileToDbPure = (db, profileObj) => {
            if (!db || !profileObj) return;
            try {
                const ts = Number(profileObj.updatedAt) || Date.now();
                const cleanObj = {
                    monthlyBudget: String(profileObj.monthlyBudget || '').trim(),
                    targetReturnRule: String(profileObj.targetReturnRule || '').trim(),
                    customNotes: String(profileObj.customNotes || '').trim(),
                    updatedAt: ts
                };
                db.run("CREATE TABLE IF NOT EXISTS db_meta (key TEXT PRIMARY KEY, value TEXT)");
                db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('portfolio_profile_json', ?)", [JSON.stringify(cleanObj)]);
                db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('portfolio_profile_time', ?)", [String(ts)]);
            } catch (e) {
                console.warn("寫入個人投資原則至 db_meta 警告:", e);
            }
        };

        // ─── 🔍 全域專題關注議題 db_meta 純讀寫函式 ───
        const readTopicInterestsFromDbPure = (db) => {
            if (!db) return null;
            try {
                const rJson = db.exec("SELECT value FROM db_meta WHERE key = 'topic_interests_json'");
                const rTime = db.exec("SELECT value FROM db_meta WHERE key = 'topic_interests_time'");
                if (rJson.length > 0 && rJson[0].values && rJson[0].values[0]) {
                    const parsed = normalizeTopicInterestsObj(JSON.parse(rJson[0].values[0][0] || '{}'));
                    const tNum = (rTime.length > 0 && rTime[0].values && rTime[0].values[0]) ? (Number(rTime[0].values[0][0]) || 0) : parsed.updatedAt;
                    parsed.updatedAt = tNum;
                    return parsed;
                }
            } catch (e) {}
            return null;
        };

        const writeTopicInterestsToDbPure = (db, interestsObj) => {
            if (!db || !interestsObj) return;
            try {
                const cleanObj = normalizeTopicInterestsObj(interestsObj);
                const ts = Number(cleanObj.updatedAt) || Date.now();
                cleanObj.updatedAt = ts;
                TOPIC_INTEREST_SCOPES.forEach(sc => {
                    cleanObj[sc] = {
                        keywords: cleanObj[sc].keywords.trim(),
                        focusNotes: cleanObj[sc].focusNotes.trim()
                    };
                });
                db.run("CREATE TABLE IF NOT EXISTS db_meta (key TEXT PRIMARY KEY, value TEXT)");
                db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('topic_interests_json', ?)", [JSON.stringify(cleanObj)]);
                db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('topic_interests_time', ?)", [String(ts)]);
            } catch (e) {
                console.warn("寫入全域專題關注議題至 db_meta 警告:", e);
            }
        };

        // ─── 💎 Gemini 設定隨 SQLite db_meta 雙向雲端同步輔助模組 ───
        const readGeminiSettingsFromDbPure = (db) => {
            if (!db) return { apiKey: '', model: '', gasUrl: '' };
            let apiKey = '';
            let model = '';
            let gasUrl = '';
            try {
                const resKey = db.exec("SELECT value FROM db_meta WHERE key = 'gemini_api_key'");
                if (resKey.length > 0 && resKey[0].values && resKey[0].values[0]) {
                    apiKey = String(resKey[0].values[0][0] || '').trim();
                }
            } catch (e) {}
            try {
                const resModel = db.exec("SELECT value FROM db_meta WHERE key = 'gemini_model'");
                if (resModel.length > 0 && resModel[0].values && resModel[0].values[0]) {
                    model = String(resModel[0].values[0][0] || '').trim();
                }
            } catch (e) {}
            try {
                const resGas = db.exec("SELECT value FROM db_meta WHERE key = 'gemini_gas_url'");
                if (resGas.length > 0 && resGas[0].values && resGas[0].values[0]) {
                    gasUrl = sanitizeGasUrl(resGas[0].values[0][0]);
                }
            } catch (e) {}
            return { apiKey, model, gasUrl };
        };

        const writeGeminiSettingsToDbPure = (db, apiKey, model, gasUrl) => {
            if (!db) return;
            try {
                db.run("CREATE TABLE IF NOT EXISTS db_meta (key TEXT PRIMARY KEY, value TEXT)");
                if (apiKey !== undefined && apiKey !== null) {
                    const cleanKey = String(apiKey || '').trim();
                    if (cleanKey) {
                        db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('gemini_api_key', ?)", [cleanKey]);
                    } else {
                        db.run("DELETE FROM db_meta WHERE key = 'gemini_api_key'");
                    }
                }
                if (model !== undefined && model !== null) {
                    const cleanModel = String(model || '').trim();
                    if (cleanModel) {
                        db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('gemini_model', ?)", [cleanModel]);
                    } else {
                        db.run("DELETE FROM db_meta WHERE key = 'gemini_model'");
                    }
                }
                if (gasUrl !== undefined && gasUrl !== null) {
                    const cleanGas = sanitizeGasUrl(gasUrl);
                    if (cleanGas) {
                        db.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('gemini_gas_url', ?)", [cleanGas]);
                    } else {
                        db.run("DELETE FROM db_meta WHERE key = 'gemini_gas_url'");
                    }
                }
            } catch (e) {
                console.warn("寫入 Gemini 設定至 db_meta 警告:", e);
            }
        };

        const addCustomBrokerToDb = async (brokerName) => {
            const cleanName = String(brokerName || '').trim();
            if (!cleanName || cleanName === '關注') return;
            const nextSet = new Set([
                ...(customBrokersList.value || []),
                ...readCustomBrokersFromLocalStorage()
            ]);
            nextSet.add(cleanName);
            const nextArr = Array.from(nextSet).filter(x => x && x !== '關注');
            customBrokersList.value = nextArr;
            writeCustomBrokersToLocalStorage(nextArr);

            if (!dbInstance) {
                try {
                    await ensureLocalDatabaseInitialized('新增自訂券商初始化');
                } catch (eInit) {
                    console.warn("初始化 DB 以儲存自訂券商略過:", eInit);
                }
            }
            if (dbInstance) {
                try {
                    dbInstance.run("CREATE TABLE IF NOT EXISTS db_meta (key TEXT PRIMARY KEY, value TEXT)");
                    dbInstance.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('custom_brokers', ?)", [JSON.stringify(nextArr)]);
                    await saveDbToIndexedDb();
                } catch (e) {
                    console.warn("寫入 custom_brokers 警告:", e);
                }
            }
        };

        const removeCustomBrokerFromDb = async (brokerName) => {
            const cleanName = String(brokerName || '').trim();
            if (!cleanName || cleanName === '關注') return;
            const nextArr = (customBrokersList.value || []).filter(x => x && x !== '關注' && x !== cleanName);
            customBrokersList.value = nextArr;
            writeCustomBrokersToLocalStorage(nextArr);
            if (dbInstance) {
                try {
                    dbInstance.run("CREATE TABLE IF NOT EXISTS db_meta (key TEXT PRIMARY KEY, value TEXT)");
                    dbInstance.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('custom_brokers', ?)", [JSON.stringify(nextArr)]);
                    await saveDbToIndexedDb();
                } catch (e) {
                    console.warn("移除 custom_brokers 警告:", e);
                }
            }
        };

        const syncStatus = ref({
            loading: false,
            message: '',
            percent: 0
        });

        // ─── 權限閘門：必須綁定 Google 帳號才可完整解鎖戰情中樞 ───
        const isAppUnlocked = computed(() => {
            return googleUser.value.isLoggedIn && !!googleAccessToken.value;
        });

        // ─── 雲地同步異動感知與未對齊高亮狀態 ───
        const hasUnsyncedChanges = ref(false);

        const getLocalDbFingerprint = () => {
            if (!dbInstance) return '';
            try {
                let t = '', m = '', d = '';
                try {
                    const tr = dbInstance.exec("SELECT id, 股票代號, 動作, 成交股數, 成交價, 證券商, 交易時間 FROM trade_log ORDER BY id");
                    if (tr.length > 0) t = JSON.stringify(tr[0].values);
                } catch(e) {}
                try {
                    const mr = dbInstance.exec("SELECT 股票代號, 個股股數, 損平價, 證券商 FROM my_stock ORDER BY 股票代號, 證券商");
                    if (mr.length > 0) m = JSON.stringify(mr[0].values);
                } catch(e) {}
                try {
                    const dr = dbInstance.exec("SELECT unique_key FROM deleted_records ORDER BY unique_key");
                    if (dr.length > 0) d = JSON.stringify(dr[0].values);
                } catch(e) {}
                return `${t.length}_${m.length}_${d.length}_${t.slice(-40)}_${d.slice(-40)}`;
            } catch(e) {
                return '';
            }
        };

        const markAsSynced = () => {
            if (!dbInstance) return;
            const curFp = getLocalDbFingerprint();
            if (curFp) {
                localStorage.setItem('sentinel_last_sync_fingerprint', curFp);
            }
            const now = new Date();
            const pad = (n) => String(n).padStart(2, '0');
            const nowStr = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
            localStorage.setItem('sentinel_last_sync_time', nowStr);
            if (cloudDbStats.value && cloudDbStats.value.lastModified && cloudDbStats.value.lastModified !== '雲端尚無資料庫主檔') {
                localStorage.setItem('sentinel_last_synced_cloud_mtime', cloudDbStats.value.lastModified);
            }
            if (cloudDbStats.value && cloudDbStats.value.rawModifiedTime) {
                localStorage.setItem('sentinel_last_synced_cloud_raw_mtime', cloudDbStats.value.rawModifiedTime);
            }
            hasUnsyncedChanges.value = false;
        };

        const checkUnsyncedStatus = () => {
            if (!dbInstance) {
                hasUnsyncedChanges.value = false;
                return;
            }
            const curFp = getLocalDbFingerprint();
            const lastFp = localStorage.getItem('sentinel_last_sync_fingerprint');
            
            if (curFp && lastFp && curFp === lastFp) {
                hasUnsyncedChanges.value = false;
                return;
            }
            
            if (curFp && (!lastFp || curFp !== lastFp)) {
                hasUnsyncedChanges.value = true;
                return;
            }
            hasUnsyncedChanges.value = false;
        };

        // ─── 雲端大腦全市場快照同步與時間追蹤狀態 ───
        let currentMarketSnapshotData = null; // 記憶體常駐快照快取

        const marketSyncMeta = ref({
            fetchTime: localStorage.getItem('sentinel_market_fetch_time') || '',
            marketDate: localStorage.getItem('sentinel_market_date') || '',
            cloudGeneratedAt: localStorage.getItem('sentinel_market_cloud_time') || '',
            nextScheduledRun: localStorage.getItem('sentinel_market_next_run') || '',
            totalStocks: Number(localStorage.getItem('sentinel_market_total_stocks')) || 0,
            healthScore: Number(localStorage.getItem('sentinel_market_health_score')) || 100,
            status: localStorage.getItem('sentinel_market_status') || 'READY'
        });

        // ─── 📅 全域休市日與颱風假即時感知快取 (雲端 typhone_day.txt + SQLite holidays) ───
        const cloudHolidaysMap = ref({});

        const isMarketHoliday = (dateObj) => {
            if (!dateObj) return false;
            const dayOfWeek = dateObj.getDay();
            if (dayOfWeek === 0 || dayOfWeek === 6) return true; // 週末休市
            const pad = (n) => String(n).padStart(2, '0');
            const dInt = parseInt(`${dateObj.getFullYear()}${pad(dateObj.getMonth() + 1)}${pad(dateObj.getDate())}`, 10);
            if (cloudHolidaysMap.value && cloudHolidaysMap.value[dInt]) return true;

            // 輔助檢查本機 SQLite holidays 表
            if (dbInstance) {
                try {
                    const res = dbInstance.exec("SELECT holiday_name FROM holidays WHERE holiday_date = ?", [dInt]);
                    if (res.length > 0 && res[0].values && res[0].values.length > 0) return true;
                } catch (e) {}
            }
            return false;
        };

        const fetchCloudHolidays = async () => {
            try {
                const cloudTxtUrl = `https://timlin7026.github.io/stock-sentinel/typhone_day.txt?_t=${Date.now()}`;
                const res = await fetch(cloudTxtUrl, { cache: 'no-store' });
                if (res.ok) {
                    const text = await res.text();
                    const newMap = { ...cloudHolidaysMap.value };
                    text.split('\n').forEach(line => {
                        const l = line.trim();
                        if (l && l.includes(',')) {
                            const [dStr, reason] = l.split(',', 2);
                            const cleanD = dStr.trim();
                            if (cleanD.length === 8 && /^\d+$/.test(cleanD)) {
                                newMap[parseInt(cleanD, 10)] = reason.trim();
                            }
                        }
                    });
                    cloudHolidaysMap.value = newMap;
                }
            } catch (e) {
                console.warn("載入雲端休市表警告:", e);
            }
        };

        // ⏰ 智慧計算下一次開市日抓取時間 (對齊三班制：14:40 盤後行情 / 16:30 法人籌碼 / 21:10 全量資券校準)
        const nextCrawlTimeInfo = computed(() => {
            if (marketSyncMeta.value.nextScheduledRun) {
                return {
                    label: marketSyncMeta.value.nextScheduledRun,
                    tag: '自動排程',
                    countdown: ''
                };
            }
            const now = new Date();
            const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
            const twNow = new Date(utc + (3600000 * 8));

            // 🌟 智慧排程緩衝狀態：若今日為開市日，且剛過排程點 25 分鐘內，檢查是否今日該場次尚未出爐
            if (!isMarketHoliday(twNow)) {
                const totalMinutes = twNow.getHours() * 60 + twNow.getMinutes();
                const pad = (n) => String(n).padStart(2, '0');
                const todayStr = `${twNow.getFullYear()}${pad(twNow.getMonth() + 1)}${pad(twNow.getDate())}`;
                const localFetchStr = (marketSyncMeta.value.marketDate || localStorage.getItem('sentinel_market_date') || '').replace(/\D/g, '');

                // 三大排程點與緩衝區間 (分)：14:40~15:05, 16:30~16:55, 21:10~21:35
                const scheduleWindows = [
                    { start: 14 * 60 + 40, end: 15 * 60 + 5, name: '盤後行情', hour: 14 },
                    { start: 16 * 60 + 30, end: 16 * 60 + 55, name: '三大法人', hour: 16 },
                    { start: 21 * 60 + 10, end: 21 * 60 + 35, name: '資券籌碼', hour: 21 }
                ];

                for (const win of scheduleWindows) {
                    if (totalMinutes >= win.start && totalMinutes <= win.end) {
                        const localFetchTime = localStorage.getItem('sentinel_market_fetch_time') || '';
                        const fetchHour = localFetchTime ? parseInt(localFetchTime.replace(/\D/g, '').slice(8, 10) || '0', 10) : 0;
                        if (localFetchStr !== todayStr || fetchHour < win.hour) {
                            return {
                                label: `🔄 今日${win.name}清洗發布中`,
                                countdown: '稍候即將出爐',
                                tag: '排程執行中'
                            };
                        }
                    }
                }
            }

            for (let dayOffset = 0; dayOffset < 8; dayOffset++) {
                const target = new Date(twNow.getTime() + dayOffset * 86400000);
                if (isMarketHoliday(target)) continue;

                const slots = [
                    { h: 14, m: 40, tag: '盤後就緒' },
                    { h: 16, m: 30, tag: '法人就緒' },
                    { h: 21, m: 10, tag: '資券就緒' }
                ];
                for (const slot of slots) {
                    const slotDate = new Date(target.getFullYear(), target.getMonth(), target.getDate(), slot.h, slot.m, 0);
                    if (slotDate.getTime() > twNow.getTime()) {
                        const weekdays = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
                        const diffMin = Math.round((slotDate.getTime() - twNow.getTime()) / 60000);
                        const diffHours = (diffMin / 60).toFixed(1);
                        const y = slotDate.getFullYear();
                        const m = String(slotDate.getMonth() + 1).padStart(2, '0');
                        const d = String(slotDate.getDate()).padStart(2, '0');
                        const hh = String(slotDate.getHours()).padStart(2, '0');
                        const mm = String(slotDate.getMinutes()).padStart(2, '0');
                        return {
                            label: `${y}/${m}/${d} (${weekdays[target.getDay()]}) ${hh}:${mm}`,
                            countdown: diffMin > 60 ? `約 ${diffHours} 小時後` : `約 ${diffMin} 分鐘後`,
                            tag: slot.tag
                        };
                    }
                }
            }
            return { label: '開市日 14:40 / 16:30 / 21:10', countdown: '', tag: '三班就緒排程' };
        });

        // 📅 核心計算：台灣日曆當前最新已收盤開市日 vs 本機快照收錄日 (三班就緒感知：14:45盤後 / 16:35法人 / 20:35資券)
        const calendarMarketStatus = computed(() => {
            const now = new Date();
            const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
            const twNow = new Date(utc + (3600000 * 8));
            const pad = (n) => String(n).padStart(2, '0');
            const totalMinutes = twNow.getHours() * 60 + twNow.getMinutes();

            // 三班排程就緒時間（分鐘數）：
            // 班次 1: 14:40 盤後就緒 (880分)
            // 班次 2: 16:30 法人就緒 (990分)
            // 班次 3: 21:10 資券就緒 (1270分)
            const M_1445 = 14 * 60 + 40; // 880
            const M_1635 = 16 * 60 + 30; // 990
            const M_2035 = 21 * 60 + 10; // 1270 (原 20:35 全面升級對齊 21:10)

            // 判斷當前台灣時間若已過 14:45 (盤後行情就緒)，則今日納入已收盤開市日探測點
            const isTodayClosed = totalMinutes >= M_1445;
            let checkDt = new Date(twNow.getFullYear(), twNow.getMonth(), twNow.getDate());
            if (!isTodayClosed) {
                checkDt.setDate(checkDt.getDate() - 1);
            }

            // 往前倒推找到最近一個真正的開市交易日 (自動排除週末與颱風假/休市日)
            while (isMarketHoliday(checkDt)) {
                checkDt.setDate(checkDt.getDate() - 1);
            }

            const expectedYear = checkDt.getFullYear();
            const expectedMonth = pad(checkDt.getMonth() + 1);
            const expectedDay = pad(checkDt.getDate());
            const expectedDigits = `${expectedYear}${expectedMonth}${expectedDay}`;
            const expectedFormatted = `${expectedYear}/${expectedMonth}/${expectedDay}`;

            const todayFormatted = `${twNow.getFullYear()}/${pad(twNow.getMonth() + 1)}/${pad(twNow.getDate())}`;
            const todayDigits = `${twNow.getFullYear()}${pad(twNow.getMonth() + 1)}${pad(twNow.getDate())}`;
            const isExpectedToday = (expectedFormatted === todayFormatted);

            // 本機快照收錄日期與最後同步時間
            const snapDateRaw = String(marketSyncMeta.value.marketDate || '').trim();
            const snapDigits = snapDateRaw.replace(/\D/g, '').slice(0, 8);
            const snapFormatted = snapDigits.length === 8 
                ? `${snapDigits.slice(0, 4)}/${snapDigits.slice(4, 6)}/${snapDigits.slice(6, 8)}`
                : (snapDateRaw || '尚未同步');

            // 解析最後一次同步的時間（分鐘數與日期）
            const lastFetchStr = String(marketSyncMeta.value.fetchTime || '').trim();
            let lastFetchDigits = '';
            let lastFetchTotalMinutes = -1;
            if (lastFetchStr) {
                const parts = lastFetchStr.split(' ');
                if (parts[0]) lastFetchDigits = parts[0].replace(/\D/g, '').slice(0, 8);
                if (parts[1]) {
                    const timeParts = parts[1].split(':');
                    if (timeParts.length >= 2) {
                        lastFetchTotalMinutes = parseInt(timeParts[0], 10) * 60 + parseInt(timeParts[1], 10);
                    }
                }
            }

            // 分階待同步判定
            let isNeedsSync = false;
            let statusTag = '🟢 已為最新開市日行情';
            let currentSlotTag = '';

            // 情況 1：根本尚未同步到預期的開市日
            if (!snapDigits || snapDigits < expectedDigits) {
                isNeedsSync = true;
                if (isExpectedToday) {
                    if (totalMinutes >= M_2035) {
                        statusTag = '⚠️ 資券就緒待同步';
                        currentSlotTag = '資券就緒';
                    } else if (totalMinutes >= M_1635) {
                        statusTag = '⚠️ 法人就緒待同步';
                        currentSlotTag = '法人就緒';
                    } else {
                        statusTag = '⚠️ 盤後就緒待同步';
                        currentSlotTag = '盤後就緒';
                    }
                } else {
                    statusTag = '⚠️ 有新開市日待同步';
                }
            } else if (isExpectedToday && snapDigits === todayDigits) {
                // 情況 2：本機已經有今天的行情，但可能處於不同班次的交接期！
                const isSyncedToday = (lastFetchDigits === todayDigits);

                if (totalMinutes >= M_2035) {
                    // 20:35 之後，資券籌碼已就緒
                    if (!isSyncedToday || lastFetchTotalMinutes < M_2035) {
                        isNeedsSync = true;
                        statusTag = '⚠️ 資券就緒待同步';
                        currentSlotTag = '資券就緒';
                    } else {
                        statusTag = '🟢 已同步資券籌碼';
                    }
                } else if (totalMinutes >= M_1635) {
                    // 16:35 ~ 20:35 之間，法人籌碼已就緒
                    if (!isSyncedToday || lastFetchTotalMinutes < M_1635) {
                        isNeedsSync = true;
                        statusTag = '⚠️ 法人就緒待同步';
                        currentSlotTag = '法人就緒';
                    } else {
                        statusTag = '🟢 已同步法人籌碼';
                    }
                } else if (totalMinutes >= M_1445) {
                    // 14:45 ~ 16:35 之間，盤後行情已就緒
                    if (!isSyncedToday || lastFetchTotalMinutes < M_1445) {
                        isNeedsSync = true;
                        statusTag = '⚠️ 盤後就緒待同步';
                        currentSlotTag = '盤後就緒';
                    } else {
                        statusTag = '🟢 已同步盤後行情';
                    }
                }
            }

            return {
                expectedDateStr: expectedFormatted,
                expectedDigits,
                isExpectedToday,
                snapshotDateStr: snapFormatted,
                isNeedsSync,
                statusTag,
                currentSlotTag
            };
        });

        // 🔔 主動提醒狀態 (對齊三班就緒時間：14:45盤後 / 16:35法人 / 20:35資券)
        const activeSyncNotice = ref({
            show: false,
            type: '', // 'post_market' | 'chip_market' | 'full_chip'
            title: '',
            message: '',
            slot: ''
        });

        const checkScheduledSyncReminders = async () => {
            const now = new Date();
            const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
            const twNow = new Date(utc + (3600000 * 8));
            const dayOfWeek = twNow.getDay();

            // 週末或休市日不提醒
            if (dayOfWeek === 0 || dayOfWeek === 6 || isMarketHoliday(twNow)) {
                if (activeSyncNotice.value.show) activeSyncNotice.value.show = false;
                return;
            }

            const y = twNow.getFullYear();
            const m = String(twNow.getMonth() + 1).padStart(2, '0');
            const d = String(twNow.getDate()).padStart(2, '0');
            const todayDateStr = `${y}${m}${d}`;
            const totalMinutes = twNow.getHours() * 60 + twNow.getMinutes();

            // 定義三大開市日排程時段區間 (分)
            // 1. 盤後收盤場次: 14:40 之後 (14:40 ~ 16:30)
            // 2. 三大法人場次: 16:30 之後 (16:30 ~ 21:10)
            // 3. 全量資券場次: 21:10 之後 (21:10 ~ 23:59)
            let targetSlot = null;
            if (totalMinutes >= (21 * 60 + 10)) {
                targetSlot = {
                    key: '2110',
                    type: 'full_chip',
                    baseTitle: '📊 資券籌碼已清洗完畢',
                    fallbackTime: '21:10',
                    message: '全量融資融券與全市場清洗審計完畢，請點擊同步！'
                };
            } else if (totalMinutes >= (16 * 60 + 30)) {
                targetSlot = {
                    key: '1630',
                    type: 'chip_market',
                    baseTitle: '🏢 法人籌碼已清洗完畢',
                    fallbackTime: '16:30',
                    message: '外資、投信與自營商進出動向已就緒，請點擊同步！'
                };
            } else if (totalMinutes >= (14 * 60 + 40)) {
                targetSlot = {
                    key: '1440',
                    type: 'post_market',
                    baseTitle: '📈 盤後行情已清洗完畢',
                    fallbackTime: '14:40',
                    message: '今日收盤價與 6 大青紅燈指標已更新，請點擊同步！'
                };
            }

            if (!targetSlot) {
                // 未到開市日排程時段 (如盤中或上午)，不顯示提醒
                if (activeSyncNotice.value.show) activeSyncNotice.value.show = false;
                return;
            }

            // 🌟 核心關鍵：先取得 GitHub 大腦狀態 (支援背景探測與快取雙重容錯)
            try {
                let healthData = await fetchBrainHealthStatusPure(true);
                if (!healthData) {
                    const cachedTime = marketSyncMeta.value.cloudGeneratedAt || localStorage.getItem('sentinel_market_cloud_time') || '';
                    const cachedStatus = marketSyncMeta.value.status || localStorage.getItem('sentinel_market_status') || 'READY';
                    if (cachedTime) {
                        healthData = {
                            run_time: cachedTime,
                            status: cachedStatus,
                            target_date: todayDateStr
                        };
                    }
                }
                if (!healthData) return;

                // 1. 大腦狀態檢查 (READY 或快照已更新)
                if (healthData.status && healthData.status !== 'READY') return;

                // 2. 審計目標日檢查
                const brainTargetDate = String(healthData.target_date || '').replace(/\D/g, '');
                if (brainTargetDate && brainTargetDate !== todayDateStr) {
                    // 大腦日期尚未推進至今日開市日，代表今日排程尚未跑完發布，安靜等待
                    return;
                }

                // 3. 大腦產出時間戳與本機下載時間戳比對
                const cloudTimeStr = healthData.run_time || healthData.timestamp || marketSyncMeta.value.cloudGeneratedAt || '';
                const cloudDigits = cloudTimeStr.replace(/\D/g, '').padEnd(14, '0').slice(0, 14);
                const localFetchStr = localStorage.getItem('sentinel_market_fetch_time') || '';
                const localFetchDigits = localFetchStr.replace(/\D/g, '').padEnd(14, '0').slice(0, 14);

                // 4. 智慧時間戳忽略感知 (Timestamp-Based Dismissal)
                // 只有使用者曾主動點擊 ✕ 且當前大腦時間戳未推進時，才保持靜默
                const dismissedTime = localStorage.getItem('sentinel_dismissed_brain_time') || '';
                if (dismissedTime && cloudDigits && dismissedTime >= cloudDigits) {
                    if (activeSyncNotice.value.show) activeSyncNotice.value.show = false;
                    return;
                }

                // 5. 雙重感知判斷是否需同步：
                // 條件 A: 大腦產出時間明確新於本機下載時間
                const isCloudNewer = Boolean(cloudDigits && localFetchDigits && cloudDigits > localFetchDigits);
                // 條件 B: 日曆比對顯示今日行情已就緒但本機快照尚未收錄今日
                const isCalendarNeeded = Boolean(calendarMarketStatus.value && calendarMarketStatus.value.isNeedsSync);

                if (!isCloudNewer && !isCalendarNeeded) {
                    // 本機已經是今日最新且已同步過此大腦快照，安靜不擾民
                    if (activeSyncNotice.value.show) activeSyncNotice.value.show = false;
                    return;
                }

                // 6. 100% 確定有新資料就緒：提取大腦真實就緒時間，彈出提示橫條！
                let readyTime = targetSlot.fallbackTime;
                if (cloudTimeStr) {
                    const timeMatch = String(cloudTimeStr).match(/(\d{1,2}:\d{2})/);
                    if (timeMatch) {
                        readyTime = timeMatch[1];
                    }
                }
                const dynamicTitle = `${targetSlot.baseTitle} (${readyTime} 就緒)`;

                activeSyncNotice.value = {
                    show: true,
                    type: targetSlot.type,
                    title: dynamicTitle,
                    message: targetSlot.message,
                    slot: targetSlot.key
                };
            } catch (e) {
                console.warn("探測大腦排程就緒提醒異常:", e);
            }
        };

        const dismissSyncNotice = () => {
            // 記錄當前大腦產出時間戳，僅忽略這一次產出，絕不永久盲鎖
            const cloudTimeStr = marketSyncMeta.value.cloudGeneratedAt || localStorage.getItem('sentinel_market_cloud_time') || '';
            const cloudDigits = cloudTimeStr.replace(/\D/g, '').padEnd(14, '0').slice(0, 14);
            if (cloudDigits) {
                localStorage.setItem('sentinel_dismissed_brain_time', cloudDigits);
            }
            activeSyncNotice.value.show = false;
        };

        const handleNoticeSyncClick = async () => {
            dismissSyncNotice();
            await handleOneClickSync();
        };

        // 現代瀏覽器標準原生極速 Gzip 解壓 (<10ms)
        const decompressGzip = async (arrayBuffer) => {
            if ('DecompressionStream' in window) {
                const stream = new Response(arrayBuffer).body.pipeThrough(new DecompressionStream('gzip'));
                let text = await new Response(stream).text();
                // 🛡️ 防禦性容錯：若快照中含非法 JSON 格式數值 (如少數個股指標除以零產生 NaN / Infinity)，自動清洗為 0.0
                if (text.includes('NaN') || text.includes('Infinity')) {
                    text = text.replace(/:\s*NaN\b/g, ': 0.0')
                               .replace(/:\s*Infinity\b/g, ': 0.0')
                               .replace(/:\s*-Infinity\b/g, ': 0.0');
                }
                return JSON.parse(text);
            }
            throw new Error('您的瀏覽器不支援原生 DecompressionStream 解壓');
        };

        // 根據快照中的 7 大指標燈號建立 4 維動態漸層標籤 (前 6 燈 + RSI12 燈號)
        const buildIndicatorTagsFromSnapshot = (lights = {}, prev_ind = {}, prev_lights = {}, rsi_info = null, rsi_val = null) => {
            const mapTag = (displayText, keyOld, keyChinese) => {
                let currVal = lights[keyChinese] !== undefined ? lights[keyChinese] : lights[keyOld];
                let prevVal = prev_lights[keyChinese] !== undefined ? prev_lights[keyChinese] : (prev_ind && prev_ind[keyOld] !== undefined ? prev_ind[keyOld] : currVal);

                const isCurrBull = (currVal === 1 || currVal === 'red' || currVal === true || currVal === '1');
                const isPrevBull = (prevVal === 1 || prevVal === 'red' || prevVal === true || prevVal === '1');

                let bgStyle = '';
                let tooltip = '';
                let transitionType = '';

                if (!isPrevBull && !isCurrBull) {
                    transitionType = 'bear-bear';
                    bgStyle = 'background: #00B050; color: white;';
                    tooltip = `${displayText}：昨日偏空 ➔ 今日偏空 (持續偏空)`;
                } else if (!isPrevBull && isCurrBull) {
                    transitionType = 'bear-bull';
                    bgStyle = 'background: linear-gradient(90deg, #00B050 0%, #00B050 15%, #FF4B4B 35%, #FF4B4B 100%); color: white;';
                    tooltip = `${displayText}：昨日偏空 ➔ 今日轉強 (轉折翻紅 🔥)`;
                } else if (isPrevBull && !isCurrBull) {
                    transitionType = 'bull-bear';
                    bgStyle = 'background: linear-gradient(90deg, #FF4B4B 0%, #FF4B4B 15%, #00B050 35%, #00B050 100%); color: white;';
                    tooltip = `${displayText}：昨日偏多 ➔ 今日轉弱 (轉折翻綠 ⚠️)`;
                } else {
                    transitionType = 'bull-bull';
                    bgStyle = 'background: #FF4B4B; color: white;';
                    tooltip = `${displayText}：昨日偏多 ➔ 今日偏多 (持續多頭)`;
                }

                return {
                    text: displayText,
                    type: isCurrBull ? 'bull' : 'bear',
                    transition: transitionType,
                    bgStyle,
                    tooltip
                };
            };

            // 第 7 燈：RSI12 搶反彈與預估賣三態動態漸層標籤
            const mapRsiTag = () => {
                let currVal = lights['RSI12'];
                let prevVal = prev_lights['RSI12'];

                // 支援從 rsi_info / rsi 進行相容推導 (Fallback)
                if (currVal === undefined && rsi_info) {
                    const txt = String(rsi_info.text || '');
                    const isSell = (txt.includes('一級反彈賣點') || txt.includes('二級反彈賣點') || txt.includes('三級終極賣點')) && 
                                   !txt.includes('停止預估價位') && !txt.includes('目前無反彈賣信號');
                    const isBuy = (rsi_val !== undefined && Number(rsi_val) <= 30.0) || 
                                  (txt.includes('低吸點') || txt.includes('極限冰點') || txt.includes('強力反彈'));
                    if (isBuy) currVal = 1;
                    else if (isSell) currVal = -1;
                    else currVal = 0;
                }
                if (currVal === undefined) currVal = 0;
                if (prevVal === undefined) prevVal = currVal;

                // 統一正規化為數值 1 (紅), -1 (綠), 0 (灰)
                currVal = (currVal === 1 || currVal === 'red' || currVal === '1') ? 1 : ((currVal === -1 || currVal === 'green' || currVal === '-1') ? -1 : 0);
                prevVal = (prevVal === 1 || prevVal === 'red' || prevVal === '1') ? 1 : ((prevVal === -1 || prevVal === 'green' || prevVal === '-1') ? -1 : 0);

                const getColor = (v) => (v === 1 ? '#FF4B4B' : (v === -1 ? '#00B050' : '#64748b'));
                const getLabel = (v) => (v === 1 ? '搶反彈低點' : (v === -1 ? '反彈預估賣' : '常態'));

                const cColor = getColor(currVal);
                const pColor = getColor(prevVal);
                let bgStyle = '';
                let tooltip = '';
                let transitionType = `${prevVal}_to_${currVal}`;

                if (prevVal === currVal) {
                    bgStyle = `background: ${cColor}; color: white;`;
                    if (currVal === 1) tooltip = 'RSI12：持續處於搶反彈低點 🔥';
                    else if (currVal === -1) tooltip = 'RSI12：持續觸發反彈預估賣點 ⚠️';
                    else tooltip = 'RSI12：常態平穩，無搶反彈/賣點信號 ⚪';
                } else {
                    bgStyle = `background: linear-gradient(90deg, ${pColor} 0%, ${pColor} 15%, ${cColor} 35%, ${cColor} 100%); color: white;`;
                    tooltip = `RSI12：昨日${getLabel(prevVal)} ➔ 今日${getLabel(currVal)}`;
                    if (currVal === 1) tooltip += ' (轉折翻紅搶反彈 🔥)';
                    else if (currVal === -1) tooltip += ' (轉折翻綠預估賣 ⚠️)';
                    else tooltip += ' (回歸常態 ⚪)';
                }

                return {
                    text: 'RSI12',
                    type: currVal === 1 ? 'bull' : (currVal === -1 ? 'bear' : 'neutral'),
                    transition: transitionType,
                    bgStyle,
                    tooltip
                };
            };

            return [
                mapTag('MTM金', 'trend', 'MTM金'),
                mapTag('OSC縮', 'vol', 'OSC縮'),
                mapTag('K趨', 'kd', 'K趨'),
                mapTag('DIF趨', 'macd', 'DIF趨'),
                mapTag('KD金', 'rsi', 'KD金'),
                mapTag('MACD金', 'chip', 'MACD金'),
                mapRsiTag()
            ];
        };

        /**
         * 🎯 全域統一戰報時效判定引擎 (computeReportFreshness)
         * 規則：
         * 1. 必須有實質戰報內容 (非空白底稿)。
         * 2. 戰報日期 < 最新開市日 -> 必然過期 (跨日舊戰報)。
         * 🚦 全站統一三色戰報時效判定引擎 (computeReportFreshnessLevel)
         * 回傳值：'red' (🔴 嚴重過期/無戰報) | 'yellow' (🟡 待補更新) | 'green' (🟢 完全最新)
         * 規則（統一適用於個股與全域四大專題）：
         * - 共同條件：當前台灣時間 (T_now) > 最新開市日 14:30 (T_close)
         *   1-1. 無戰報 或 戰報時間 < 最新開市日 14:30 -> 'red' (🔴)
         *   1-2. 最新開市日 14:30 <= 戰報時間 < 雲端大腦數據時間 -> 'yellow' (🟡)
         *   1-3. 戰報時間 >= 雲端大腦數據時間 -> 'green' (🟢)
         */
        const getTaiwanNowDigits14 = () => {
            const now = new Date();
            const twMs = now.getTime() + (now.getTimezoneOffset() * 60000) + (8 * 3600000);
            const tw = new Date(twMs);
            const pad = (n) => String(n).padStart(2, '0');
            return `${tw.getFullYear()}${pad(tw.getMonth() + 1)}${pad(tw.getDate())}${pad(tw.getHours())}${pad(tw.getMinutes())}${pad(tw.getSeconds())}`;
        };

        const computeReportFreshnessLevel = (rawReportTime, hasActualReport, marketTradingDay8 = '') => {
            if (!hasActualReport || !rawReportTime) return 'red';
            const reportDigits14 = normalizeDateTimeDigits(rawReportTime);
            if (!reportDigits14 || reportDigits14.length < 8) return 'red';
            const reportDate8 = reportDigits14.slice(0, 8);

            // 取得最新有效開市日 (8碼 YYYYMMDD)
            let mDay = normalizeDateTimeDigits(marketTradingDay8 || (marketSyncMeta.value && marketSyncMeta.value.marketDate) || '').slice(0, 8);

            // 取得大腦最後產出時間基準 (如 2026-12-03 14:48:18 -> 20261203144818)
            const brainStr = String((marketSyncMeta.value && marketSyncMeta.value.cloudGeneratedAt) || '').trim();
            let brainDigits14 = normalizeDateTimeDigits(brainStr);

            if (!mDay && brainDigits14.length >= 8) {
                mDay = brainDigits14.slice(0, 8);
            }
            if (!mDay) mDay = '20261029';

            // 若尚未取得大腦產出時間，以市場開市日 20:45:00 作為基準
            if (!brainDigits14 || brainDigits14.length < 14) {
                brainDigits14 = mDay + '204500';
            }

            // 🛡️ 休市日 / 事後補跑雙保險防護：
            // 若大腦 run_time 的日期大於實際最新開市日 (例如週末或休市日手動重跑，行情仍屬上一個開市日 mDay)
            const brainDate8 = brainDigits14.slice(0, 8);
            if (mDay && brainDate8 > mDay) {
                if (reportDate8 > mDay) return 'green';
                brainDigits14 = mDay + '211500';
            }

            // 1-3: 戰報時間 >= 雲端大腦數據時間 -> 🟢 綠燈 (最新)
            if (reportDigits14 >= brainDigits14) {
                return 'green';
            }

            const closeCutoff14 = mDay + '143000';
            const nowDigits14 = getTaiwanNowDigits14();

            // 共同條件：當前系統時間 > 最新開市日的 14:30
            if (nowDigits14 > closeCutoff14) {
                // 1-1: 戰報日期 < 最新開市日的 14:30 -> 🔴 紅燈
                if (reportDigits14 < closeCutoff14) {
                    return 'red';
                }
                // 1-2: 最新開市日的 14:30 <= 戰報日期 < 雲端大腦數據時間 -> 🟡 黃燈
                return 'yellow';
            }

            return reportDigits14 < closeCutoff14 ? 'yellow' : 'green';
        };

        const computeReportFreshness = (rawReportTime, hasActualReport, marketTradingDay8 = '', thresholdTime6 = '', isMarketDataSynced = true) => {
            return computeReportFreshnessLevel(rawReportTime, hasActualReport, marketTradingDay8) === 'green';
        };

        const getStockFreshnessLevel = (stk) => {
            if (!stk) return 'red';
            if (stk.freshnessLevel) return stk.freshnessLevel;
            const hasRep = Boolean(
                (stk.summaryText && stk.summaryText !== '暫無策略總結，請於 PC 端進行全量掃描分析。') ||
                (stk.fullStrategyContent && String(stk.fullStrategyContent).trim()) ||
                (stk.buyPriceTarget && stk.buyPriceTarget !== '---') ||
                (stk.sellPriceTarget && stk.sellPriceTarget !== '---')
            );
            const rawTime = stk.reportRawTime || (stk.reportDate !== '最新' && stk.reportDate !== '---' ? stk.reportDate : '');
            return computeReportFreshnessLevel(rawTime, hasRep);
        };

        // 🌟 核心戰略引擎：根據「OSC縮」與「RSI12」青紅燈轉折，自動標記特別關注 (轉紅 ➔ 買, 轉綠 ➔ 賣)
        const autoCheckFocusStatusFromIndicators = (stock) => {
            if (!stock || !Array.isArray(stock.indicatorTags)) return false;

            const oscTag = stock.indicatorTags.find(t => t.text === 'OSC縮');
            const rsiTag = stock.indicatorTags.find(t => t.text === 'RSI12');

            // 1. OSC縮 轉折判定
            // bear-bull: 昨日偏空 ➔ 今日轉折翻紅 🔥 (轉紅)
            // bull-bear: 昨日偏多 ➔ 今日轉折翻綠 ⚠️ (轉綠)
            const isOscTurnBull = oscTag && oscTag.transition === 'bear-bull';
            const isOscTurnBear = oscTag && oscTag.transition === 'bull-bear';

            // 2. RSI12 轉折判定 (1: 搶反彈低點/紅, -1: 反彈預估賣點/綠, 0: 常態/灰)
            // 轉紅: 今日為 1 (搶反彈) 且昨日不是 1
            // 轉綠: 今日為 -1 (預估賣) 且昨日不是 -1
            const isRsiTurnBull = rsiTag && rsiTag.type === 'bull' && rsiTag.transition !== '1_to_1';
            const isRsiTurnBear = rsiTag && rsiTag.type === 'bear' && rsiTag.transition !== '-1_to_-1';

            // 3. 綜合買賣決策
            const shouldBuy = isOscTurnBull || isRsiTurnBull;
            const shouldSell = isOscTurnBear || isRsiTurnBear;

            let targetStatus = null;
            if (shouldBuy && !shouldSell) {
                targetStatus = '買';
            } else if (shouldSell && !shouldBuy) {
                targetStatus = '賣';
            } else if (shouldBuy && shouldSell) {
                // 若極罕見兩者同時觸發 (例如 OSC 翻紅但 RSI12 觸發賣點)，以風險防守/賣點為優先
                targetStatus = '賣';
            }

            // 4. 若有明確轉折且與當前標記不同，立即標記並同步寫入 SQLite
            if (targetStatus && stock.focusStatus !== targetStatus) {
                stock.focusStatus = targetStatus;
                if (dbInstance) {
                    try {
                        const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
                        dbInstance.run("UPDATE my_stock SET 特別關注 = ?, focus_updated_at = ? WHERE 股票代號 = ? AND 證券商 = ?", [targetStatus, nowStr, stock.code, stock.broker]);
                    } catch (e) {}
                }
                return true;
            }
            return false;
        };

        // 將全市場快照行情與指標注入前端狀態
        const applyMarketSnapshot = (snapshotData, meta = {}) => {
            if (!snapshotData || typeof snapshotData !== 'object') return 0;
            currentMarketSnapshotData = snapshotData;

            // 1. 同步擴充台股代號與名稱字典
            Object.keys(snapshotData).forEach(c => {
                const item = snapshotData[c];
                if (item && item.name) {
                    stockDictMap.value[c] = item.name;
                    stockDictMap.value[c.padStart(4, '0')] = item.name;
                    stockDictMap.value[c.padStart(5, '0')] = item.name;
                }
            });

            // 🎯 計算快照對應之時效門檻 (14:45盤後 / 16:35法人 / 20:35資券)
            let snapThresholdTime = '144500';
            const fetchStr = String((meta && meta.fetchTime) || (marketSyncMeta.value && marketSyncMeta.value.fetchTime) || '').trim();
            if (fetchStr) {
                const parts = fetchStr.split(' ');
                let fTime6 = '';
                if (parts[1]) fTime6 = parts[1].replace(/\D/g, '').padEnd(6, '0').slice(0, 6);
                if (fTime6 >= '203500') {
                    snapThresholdTime = '203500';
                } else if (fTime6 >= '163500') {
                    snapThresholdTime = '163500';
                }
            }

            // 2. 更新持股與自選股之最新行情與指標
            let matchedCount = 0;
            let hasAnyFocusStatusChanged = false;
            stockList.value.forEach(s => {
                const rawCode = String(s.code || '').trim();
                const snap = snapshotData[rawCode] 
                    || snapshotData[rawCode.padStart(4, '0')] 
                    || snapshotData[rawCode.padStart(5, '0')] 
                    || snapshotData[rawCode.replace(/^0+/, '')];

                if (snap) {
                    matchedCount++;
                    if (snap.p && snap.p > 0) {
                        s.price = snap.p;
                    }
                    s.change = snap.chg !== undefined ? snap.chg : 0;
                    s.changePercent = snap.pct !== undefined ? snap.pct : 0;

                    if (s.shares > 0 && s.costPrice > 0) {
                        s.profit = Math.round((s.price - s.costPrice) * s.shares);
                        s.profitRate = (((s.price - s.costPrice) / s.costPrice) * 100).toFixed(2);
                        s.todayProfit = Math.round(s.change * s.shares);
                    }

                    if (snap.d) {
                        const snapDigits = String(snap.d).replace(/\D/g, '').slice(0, 8);
                        s.priceDate = snapDigits.length === 8 ? `${snapDigits.slice(0, 4)}/${snapDigits.slice(4, 6)}/${snapDigits.slice(6, 8)}` : snap.d;
                        s.strategyDate = s.priceDate;
                        s.isPriceFresh = true;
                        s.isIndicatorFresh = true;
                        s.isStrategyFresh = true;

                        // 🎯 依據雲端大腦最新開市日即時重算戰報時效 (嚴格對齊 14:45 / 16:35 / 20:35 就緒門檻)
                        const hasActualRep = Boolean(
                            (s.summaryText && s.summaryText !== '暫無策略總結，請於 PC 端進行全量掃描分析。') ||
                            (s.fullStrategyContent && s.fullStrategyContent.trim()) ||
                            (s.buyPriceTarget && s.buyPriceTarget !== '---') ||
                            (s.sellPriceTarget && s.sellPriceTarget !== '---')
                        );
                        if (snapDigits.length === 8) {
                            const rawTime = s.reportRawTime || s.reportDate;
                            const fLevel = computeReportFreshnessLevel(rawTime, hasActualRep, snapDigits);
                            s.reportFreshnessLevel = fLevel;
                            s.isReportFresh = (fLevel === 'green');
                        }
                    }

                    // 🎯 雲端大腦全量 7 燈注入
                    if (snap.lights || snap.prev_lights) {
                        s.indicatorTags = buildIndicatorTagsFromSnapshot(snap.lights, snap.prev_ind, snap.prev_lights, snap.strat ? snap.strat.rsi_info : null, snap.rsi);
                    }

                    if (snap.strat) {
                        s.vwap = snap.strat.vwap;
                        s.pivot = snap.strat.pivot;
                        s.clv = snap.strat.clv;
                        s.strategyFeatures = buildStrategyFeaturesFromDict(snap.strat, s.price, s.code);
                    }
                }
            });

            renderAssetChart();
            return matchedCount;
        };

        // ─── 🔄 雲端大腦運維狀態探測引擎 (支援 silent 靜默背景模式與手動彈窗模式) ───
        const isRefreshingBrainStatus = ref(false);
        const fetchBrainHealthStatusPure = async (silent = true) => {
            isRefreshingBrainStatus.value = true;
            const rawBaseUrl = 'https://raw.githubusercontent.com/TimLin7026/stock-sentinel/main';
            const fallbackBaseUrl = '.';

            try {
                let healthData = null;
                try {
                    const hRes = await fetch(`${rawBaseUrl}/market_health.json?_nocache=${Date.now()}`, { cache: 'no-store' });
                    if (hRes.ok) healthData = await hRes.json();
                } catch (e) {
                    console.warn("Raw 健康報表拉取失敗，嘗試備用路徑...", e);
                }

                if (!healthData) {
                    try {
                        const hRes = await fetch(`${fallbackBaseUrl}/market_health.json?_nocache=${Date.now()}`, { cache: 'no-store' });
                        if (hRes.ok) healthData = await hRes.json();
                    } catch (e) {}
                }

                if (!healthData) {
                    if (!silent) {
                        alert("⚠️ 無法連線至雲端大腦健康報表，請確認網路連線。");
                    }
                    return null;
                }

                const cloudTimeStr = healthData.run_time || healthData.timestamp || '---';
                const nextRunStr = healthData.next_scheduled_run || '';

                marketSyncMeta.value.cloudGeneratedAt = cloudTimeStr;
                marketSyncMeta.value.status = healthData.status || 'READY';
                if (nextRunStr) marketSyncMeta.value.nextScheduledRun = nextRunStr;

                localStorage.setItem('sentinel_market_cloud_time', cloudTimeStr);
                localStorage.setItem('sentinel_market_status', healthData.status || 'READY');
                if (nextRunStr) localStorage.setItem('sentinel_market_next_run', nextRunStr);

                if (!silent) {
                    const indCount = healthData.nodes && healthData.nodes.indicators ? healthData.nodes.indicators.count : '---';
                    alert(`📡【雲端大腦最新狀態已更新】\n\n• 大腦狀態：${healthData.status || '就緒'}\n• 審計開市日：${healthData.target_date || '最新'}\n• 大腦產出時間：${cloudTimeStr}\n• 審計合格檔數：${indCount} 檔\n\n💡 提示：本操作僅更新大腦運維狀態。若要將最新行情下載套用到手機，請點擊「立即同步」。`);
                }

                // 🚀 自動感應大腦時間：若大腦產出時間新於本機下載時間，背景靜默同步最新快照 (無感秒刷)
                const localFetchStr = localStorage.getItem('sentinel_market_fetch_time') || '';
                const localFetchDigits = localFetchStr.replace(/\D/g, '').padEnd(14, '0').slice(0, 14);
                const cloudDigits = cloudTimeStr.replace(/\D/g, '').padEnd(14, '0').slice(0, 14);
                if (cloudDigits && localFetchDigits && cloudDigits > localFetchDigits && !isSyncingMarketSnapshot.value) {
                    console.log("⚡ 檢測到雲端大腦產出時間較新，自動靜默同步最新全市場快照...");
                    syncMarketSnapshot(true);
                }

                return healthData;
            } catch (err) {
                console.error("刷新大腦狀態異常:", err);
                if (!silent) {
                    alert("刷新大腦狀態失敗: " + err.message);
                }
                return null;
            } finally {
                isRefreshingBrainStatus.value = false;
            }
        };

        const refreshBrainStatusOnly = async () => {
            await fetchBrainHealthStatusPure(false);
        };

        // 執行全市場行情快照同步 (直連 Raw 破除 CDN 快取，支援智慧略過重複下載)
        const syncMarketSnapshot = async (silent = false, force = false) => {
            const rawBaseUrl = 'https://raw.githubusercontent.com/TimLin7026/stock-sentinel/main';
            const fallbackBaseUrl = '.';

            // 1. 探測健康報表
            let healthData = null;
            try {
                const hRes = await fetch(`${rawBaseUrl}/market_health.json?_t=${Date.now()}`, { cache: 'no-store' });
                if (hRes.ok) healthData = await hRes.json();
            } catch (e) {
                console.warn("Raw 健康報表拉取失敗，嘗試備用路徑...", e);
            }

            if (!healthData) {
                try {
                    const hRes = await fetch(`${fallbackBaseUrl}/market_health.json?_t=${Date.now()}`, { cache: 'no-store' });
                    if (hRes.ok) healthData = await hRes.json();
                } catch (e) {}
            }

            if (!healthData) {
                throw new Error("無法連線至雲端大腦健康報表，請確認網路連線。");
            }

            if (healthData.status !== 'READY') {
                throw new Error(`雲端大腦目前狀態為【${healthData.status}】，可能正在結算清洗中，請稍候重試。`);
            }

            // 🌟 核心智慧防禦：先比對「本機下載時間」與「雲端大腦產出時間」
            // 若本機下載時間 >= 大腦產出時間，代表本機快照已是最新，直接略過下載！
            const cloudTimeStr = healthData.run_time || healthData.timestamp || '';
            const localFetchStr = localStorage.getItem('sentinel_market_fetch_time') || '';
            const localFetchDigits = localFetchStr.replace(/\D/g, '').padEnd(14, '0').slice(0, 14);
            const cloudDigits = cloudTimeStr.replace(/\D/g, '').padEnd(14, '0').slice(0, 14);

            if (!force && cloudDigits && localFetchDigits && localFetchDigits >= cloudDigits) {
                console.log(`⚡【智慧略過重複下載】本機快照已是最新 (本機: ${localFetchStr} >= 大腦: ${cloudTimeStr})，略過下載快照！`);
                
                // 即時刷新大腦最新狀態與排程資訊至卡片 (不覆蓋本機下載時間)
                let marketDateStr = String(healthData.target_date || '');
                if (marketDateStr.length === 8) {
                    marketDateStr = `${marketDateStr.slice(0, 4)}/${marketDateStr.slice(4, 6)}/${marketDateStr.slice(6, 8)}`;
                }
                const nextRunStr = healthData.next_scheduled_run || '';
                marketSyncMeta.value = {
                    ...marketSyncMeta.value,
                    marketDate: marketDateStr || marketSyncMeta.value.marketDate,
                    cloudGeneratedAt: cloudTimeStr,
                    nextScheduledRun: nextRunStr,
                    status: healthData.status
                };
                localStorage.setItem('sentinel_market_cloud_time', cloudTimeStr);
                if (nextRunStr) localStorage.setItem('sentinel_market_next_run', nextRunStr);

                return { skipped: true, reason: 'ALREADY_LATEST', healthData };
            }

            // 2. 下載 gzip 快照二進位串流
            let snapshotBuffer = null;
            try {
                const sRes = await fetch(`${rawBaseUrl}/market_snapshot.json.gz?_t=${Date.now()}`, { cache: 'no-store' });
                if (sRes.ok) snapshotBuffer = await sRes.arrayBuffer();
            } catch (e) {
                console.warn("Raw 快照下載失敗，嘗試備用路徑...", e);
            }

            if (!snapshotBuffer) {
                try {
                    const sRes = await fetch(`${fallbackBaseUrl}/market_snapshot.json.gz?_t=${Date.now()}`, { cache: 'no-store' });
                    if (sRes.ok) snapshotBuffer = await sRes.arrayBuffer();
                } catch (e) {}
            }

            if (!snapshotBuffer) {
                throw new Error("下載雲端行情快照失敗，請稍候重試。");
            }

            // 3. 原生極速解壓
            const snapshotData = await decompressGzip(snapshotBuffer);
            const totalCount = Object.keys(snapshotData).length;

            // 4. 精確記錄執行時間、開市日與大腦產出時間
            const now = new Date();
            const pad = (n) => String(n).padStart(2, '0');
            const fetchTimeStr = `${now.getFullYear()}/${pad(now.getMonth() + 1)}/${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

            let marketDateStr = String(healthData.target_date || '');
            if (marketDateStr.length === 8) {
                marketDateStr = `${marketDateStr.slice(0, 4)}/${marketDateStr.slice(4, 6)}/${marketDateStr.slice(6, 8)}`;
            }

            // cloudTimeStr 沿用上方宣告
            const nextRunStr = healthData.next_scheduled_run || '';

            marketSyncMeta.value = {
                fetchTime: fetchTimeStr,
                marketDate: marketDateStr,
                cloudGeneratedAt: cloudTimeStr,
                nextScheduledRun: nextRunStr,
                totalStocks: totalCount,
                healthScore: 100,
                status: healthData.status
            };

            localStorage.setItem('sentinel_market_fetch_time', fetchTimeStr);
            localStorage.setItem('sentinel_market_date', marketDateStr);
            localStorage.setItem('sentinel_market_cloud_time', cloudTimeStr);
            if (nextRunStr) localStorage.setItem('sentinel_market_next_run', nextRunStr);
            localStorage.setItem('sentinel_market_total_stocks', String(totalCount));
            localStorage.setItem('sentinel_market_status', healthData.status);

            // 5. 注入應用並刷新持股損益
            applyMarketSnapshot(snapshotData, healthData);

            // 6. 離線快取寫入 IndexedDB（保留 120 日歷史底包，交由 loadAllStockHistory 智慧判定 5 日增量合併或回退完整包）
            if (Array.isArray(healthData.recent_5_dates)) {
                try {
                    localStorage.setItem('sentinel_cloud_recent5_dates', JSON.stringify(healthData.recent_5_dates));
                } catch (e) {}
            }
            if (window.localforage) {
                try {
                    await localforage.setItem('sentinel_market_snapshot', snapshotData);
                    stockHistoryCache = null;
                } catch (e) {
                    console.warn("快照離線儲存失敗:", e);
                }
            } else {
                stockHistoryCache = null;
            }

            return {
                fetchTime: fetchTimeStr,
                marketDate: marketDateStr,
                cloudGeneratedAt: cloudTimeStr,
                nextScheduledRun: nextRunStr,
                totalCount
            };
        };

        // ─── 🔄 強制重整網頁（帶時間戳穿透快取，方案 B 核心） ───
        const forceReloadApp = (reason = 'Google 觸發重連') => {
            console.log(`🔄 因【${reason}】，執行網頁強制重整...`);
            showToast('🔄 Google 連線重新整理中，正在為您同步載入最新網頁...', 3000);
            setTimeout(() => {
                const cleanUrl = window.location.origin + window.location.pathname;
                window.location.replace(`${cleanUrl}?_t=${Date.now()}`);
            }, 600);
        };

        // ─── 🚀 遠端版本自動檢測與智慧熱更新模組 ───
        let lastVersionCheckTs = 0;
        const checkRemoteVersionUpdate = async (isExplicitSync = false) => {
            const now = Date.now();
            // 手動同步無冷卻；其他檢查設 15 秒防抖保護
            if (!isExplicitSync && now - lastVersionCheckTs < 15 * 1000) {
                return false;
            }
            lastVersionCheckTs = now;

            try {
                let remoteVersion = null;
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 3500);

                // 優先查詢同源站點最新版本（零延遲無跨域）
                try {
                    const res = await fetch(`./version_v2.txt?_t=${now}`, { 
                        cache: 'no-store',
                        signal: controller.signal 
                    });
                    if (res.ok) {
                        const txt = await res.text();
                        if (txt) remoteVersion = txt.trim();
                    }
                } catch (e) {}

                // 備援查詢 GitHub Raw
                if (!remoteVersion) {
                    try {
                        const rawBaseUrl = 'https://raw.githubusercontent.com/TimLin7026/stock-sentinel/main';
                        const res = await fetch(`${rawBaseUrl}/version_v2.txt?_t=${now}`, { 
                            cache: 'no-store',
                            signal: controller.signal 
                        });
                        if (res.ok) {
                            const txt = await res.text();
                            if (txt) remoteVersion = txt.trim();
                        }
                    } catch (e) {}
                }
                clearTimeout(timeoutId);

                if (remoteVersion && remoteVersion !== appVersion.value) {
                    console.log(`🚀 檢測到新版本: 當前=${appVersion.value}, 遠端=${remoteVersion}`);

                    // 🛡️ 防死循環保險栓：若已因版本不符自動重載超過 1 次，自動阻斷避免遮罩死鎖
                    const reloadRetryCount = parseInt(sessionStorage.getItem('sentinel_reload_retry_count') || '0', 10);
                    if (reloadRetryCount >= 2) {
                        console.warn("⚠️ 檢測到多次重載後版本仍未更新，自動中斷重載死循環，允許使用者正常執行同步。");
                        sessionStorage.removeItem('sentinel_auto_sync_after_reload');
                        sessionStorage.removeItem('sentinel_reload_retry_count');
                        return false;
                    }
                    sessionStorage.setItem('sentinel_reload_retry_count', String(reloadRetryCount + 1));
                    
                    // 防打斷：若正開啟記帳表單且非強制手動同步，先暫緩自動重載以保護正在輸入的交易
                    if (showTradeModal.value && !isExplicitSync) {
                        console.log("ℹ️ 使用者正開啟記帳視窗，暫緩背景自動重載。");
                        return true;
                    }

                    if (isExplicitSync) {
                        // 🌟 點擊一鍵同步時：先標記待續同步旗標，重載後以最新代碼自動接續同步！
                        sessionStorage.setItem('sentinel_auto_sync_after_reload', 'true');
                        showToast(`🚀 發現新版程式碼 (${remoteVersion})，正在載入最新版後自動接續同步...`, 4000);
                    } else {
                        showToast(`🚀 戰情室已發布新版本 (${remoteVersion})，正在為您自動重載載入最新功能...`, 3000);
                    }

                    setTimeout(() => {
                        const cleanUrl = window.location.origin + window.location.pathname;
                        window.location.href = `${cleanUrl}?_v=${remoteVersion}&_t=${Date.now()}`;
                    }, 1000);

                    return true;
                } else if (remoteVersion && remoteVersion === appVersion.value) {
                    // 版本已對齊，重置重試計數器
                    sessionStorage.removeItem('sentinel_reload_retry_count');
                }
            } catch (err) {
                console.warn("檢查遠端版本失敗:", err);
            }
            return false;
        };

        // 🔄 一鍵同步入口 (支援先檢查版本、全市場行情秒級同步 + 個人雲端帳本雙向同步)
        const handleOneClickSync = async (isManual = true) => {
            if (!isAppUnlocked.value) {
                if (confirm("🔒 需先綁定 Google 帳號以啟用戰情室完整功能，是否立即進行 Google 授權登入？")) {
                    handleGoogleLogin();
                }
                return;
            }

            // 🛑 核心防呆閘門：若雲端正在背景批次推導戰報中，嚴禁觸發同步以防打斷接力佇列！
            if (isCloudBatchRunning.value) {
                const cur = cloudBatchStatus.value?.completedCount || 0;
                const tot = cloudBatchStatus.value?.totalRequested || 0;
                const curChunk = cloudBatchStatus.value?.currentChunk || 1;
                const totChunk = cloudBatchStatus.value?.totalChunks || 1;
                const chunkText = totChunk > 1 ? ` (目前正在第 ${curChunk}/${totChunk} 梯次)` : '';
                alert(
                    `⚠️【雲端推導進行中 · 請稍後同步】\n\n` +
                    `目前 Google 雲端正在背景批次推導戰報中${chunkText}！\n` +
                    `• 當前進度：已完成 ${cur} / ${tot} 檔\n\n` +
                    `🛑 為避免清理接力佇列導致推導中斷，請等待推導完畢 (亮綠燈) 後再進行同步。\n` +
                    `若確定要強制中斷，請先至「⚡ 批次戰報」點擊「🛑 強制解鎖」。`
                );
                return;
            }

            if (syncStatus.value.loading) return;

            // 🌟 單一平滑原子進度啟動 (0% ➔ 100%)
            syncStatus.value.loading = true;
            syncStatus.value.percent = 5;
            syncStatus.value.message = '正在初始化同步通道...';

            try {
                const hasNewVersion = await checkRemoteVersionUpdate(true);
                if (hasNewVersion) {
                    syncStatus.value.percent = 15;
                    syncStatus.value.message = '已發現新版本，即將載入...';
                    return; // 終止本次同步，等待重載後以最新代碼自動接續執行
                }
            } catch (eVer) {}

            syncStatus.value.percent = 15;
            syncStatus.value.message = '檢查大盤最新行情...';

            let snapInfo = null;
            try {
                // 1. 同步全台股行情快照 (內部自動判斷本機下載時間 >= 大腦產出時間時智慧略過)
                snapInfo = await syncMarketSnapshot();
            } catch (err) {
                console.error("行情快照同步提醒:", err);
            }

            if (snapInfo && snapInfo.skipped) {
                // ⚡ 本機快照已是最新：進度條於 150ms 內平滑滑向 40%，無縫過渡至個人帳本同步
                syncStatus.value.percent = 40;
                syncStatus.value.message = '大盤行情已就緒，連接個人帳本...';
                await new Promise(r => setTimeout(r, 150));
            } else {
                try {
                    syncStatus.value.percent = 25;
                    syncStatus.value.message = '大盤行情更新中...';
                    await loadAllStockHistory(true);
                } catch (errHist) {
                    console.warn("歷史時序同步提醒:", errHist);
                }
                syncStatus.value.percent = 40;
                syncStatus.value.message = '市場數據快取完成，連接個人帳本...';
                await new Promise(r => setTimeout(r, 100));
            }

            // 2. 若有 Google 登入，同時執行個人帳本雙向同步 (40% ➔ 100%)
            if (googleUser.value.isLoggedIn && googleAccessToken.value) {
                try {
                    await executeTwoWaySync(isManual);
                } catch (err) {
                    console.error("雲端帳本同步失敗:", err);
                }
            } else {
                syncStatus.value.percent = 100;
                syncStatus.value.message = '同步完成！';
                await new Promise(r => setTimeout(r, 300));
                syncStatus.value.loading = false;
                syncStatus.value.percent = 0;
                syncStatus.value.message = '';
            }

            // 3. 自動標記當天當前時段為已同步/已通知，並關閉橫條
            try {
                const now = new Date();
                const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
                const twNow = new Date(utc + (3600000 * 8));
                const y = twNow.getFullYear();
                const m = String(twNow.getMonth() + 1).padStart(2, '0');
                const d = String(twNow.getDate()).padStart(2, '0');
                const todayDateStr = `${y}${m}${d}`;
                // 同步完成後清除忽略記錄與主動提示橫條
                localStorage.removeItem('sentinel_dismissed_brain_time');
                activeSyncNotice.value.show = false;
            } catch(e) {}
            // 同步完成 (已移除重複彈出的黑色 Toast 提示框，維持簡潔視覺體驗)
        };

        const handleHeaderSyncClick = () => handleOneClickSync(true);

        // ==========================================
        // 📊 全螢幕個股 6 大技術指標走勢圖模組 (100% 電腦版參數 + ECharts 觸控連動)
        // ==========================================
        const showStockChartModal = ref(false);
        const activeChartStock = ref({});
        const chartDaysCount = ref(20);
        const subOscTab = ref('青紅燈'); // '青紅燈' | 'MTM' | 'RSI' | 'WR' | 'CLV'
        const isChartLoading = ref(false);
        
        // 圖 1 (K線主圖) 指標圖層開關 (MA | 布林 | 成本 | 均價)，預設 MA+布林開啟，保持純粹走勢
        const defaultKlineLayers = { ma: true, bollinger: true, cost: false, pivot: false };
        const subVolumeTab = ref(localStorage.getItem('sentinel_sub_volume_tab') || 'vol'); // 'vol' | 'chip'
        const changeSubVolumeTab = (tab) => {
            subVolumeTab.value = tab;
            localStorage.setItem('sentinel_sub_volume_tab', tab);
            Vue.nextTick(() => {
                if (tab === 'vol' && chartInstances.vol) chartInstances.vol.resize();
                if (tab === 'chip' && chartInstances.chip) chartInstances.chip.resize();
            });
        };
        const savedLayersStr = localStorage.getItem('sentinel_kline_layers');
        let initialLayers = { ...defaultKlineLayers };
        if (savedLayersStr) {
            try { initialLayers = { ...defaultKlineLayers, ...JSON.parse(savedLayersStr) }; } catch(e) {}
        }
        if (initialLayers.trades === undefined) initialLayers.trades = true;
        const klineLayers = ref(initialLayers);
        
        // 🌟 全域常駐個股多券商交易與在席庫存時序對照表 (確保隨時查價皆有值)
        const currentChartTradeMaps = {
            holding: {},
            action: {}
        };

        // 📌 圖 1 (主 K 線) LINE 風格置頂開關 (開啟時高度減半吸頂，方便對照圖 2~6，預設未釘選)
        const isKlinePinned = ref(false);
        const togglePinKline = () => {
            if (chartLayoutMode.value === 'double') return; // 🌟 雙欄滿版自適應模式下不啟用釘選
            isKlinePinned.value = !isKlinePinned.value;
            localStorage.setItem('sentinel_pin_kline', isKlinePinned.value);
            
            const targetHeight = isKlinePinned.value ? 184 : 336;
            const el = document.getElementById('chart-kline');
            if (el) {
                el.style.height = targetHeight + 'px';
            }
            if (chartInstances.kline) {
                chartInstances.kline.resize({ height: targetHeight });
            }
            
            Vue.nextTick(() => {
                resizeAllStockCharts();
                setTimeout(() => { resizeAllStockCharts(); }, 60);
                setTimeout(() => { resizeAllStockCharts(); }, 200);
            });
        };

        const toggleKlineLayer = (layerKey) => {
            if (layerKey === 'pivot') {
                const nextVal = !klineLayers.value.pivot;
                klineLayers.value.pivot = nextVal;
                if (nextVal) {
                    // 開啟均價模式：互斥關閉 MA、布林通道、成本線
                    klineLayers.value.ma = false;
                    klineLayers.value.bollinger = false;
                    klineLayers.value.cost = false;
                } else {
                    // 關閉均價模式：預設還原 MA 線
                    klineLayers.value.ma = true;
                }
            } else {
                // 點選 MA、布林、成本、買賣點：自動翻轉布林值 (容錯 undefined)
                klineLayers.value[layerKey] = !Boolean(klineLayers.value[layerKey]);
                klineLayers.value.pivot = false;
            }
            localStorage.setItem('sentinel_kline_layers', JSON.stringify(klineLayers.value));
            if (activeChartStock.value && activeChartStock.value.code) {
                renderAllStockCharts(activeChartStock.value.code, chartDaysCount.value);
            }
        };
        const crosshairData = ref({
            date: '',
            open: '--',
            high: '--',
            low: '--',
            close: '--',
            prevClose: null,
            vol: '--',
            ma5: '--',
            ma10: '--',
            bbMid: '--',
            bbU: '--',
            bbL: '--',
            marginCost: '--',
            foreignCost: '--',
            pivot: '--',
            vwap: '--',
            vma5: '--',
            vma10: '--',
            vma20: '--',
            vma60: '--',
            vma120: '--',
            clv: '--',
            clvStatus: '--',
            dif: '--',
            macdS: '--',
            osc: 0,
            kdK: '--',
            kdD: '--',
            fb: '--',
            sb: '--',
            db: '--',
            marginBal: '--',
            marginDiff: '--',
            mtm: '--',
            mtmMa: '--',
            rsi4: '--',
            rsi12: '--',
            wr3: '--',
            wr50: '--',
            tradeAction: '',
            holdingShares: null,
            heatLights: { mtm: 0, osc: 0, k: 0, dif: 0, kd: 0, macd: 0, rsi12: 0 },
            arrows: {}
        });

        // 🎨 開高低收券商級動態色彩判定 helper (放大且清晰對齊昨收)
        const getCrosshairPriceClass = (val) => {
            if (val == null || val === '--') return theme.value === 'dark' ? 'text-slate-100 font-bold' : 'text-slate-800 font-bold';
            const num = parseFloat(val);
            const base = parseFloat(crosshairData.value?.prevClose);
            if (isNaN(num) || isNaN(base)) return theme.value === 'dark' ? 'text-slate-100 font-bold' : 'text-slate-800 font-bold';
            if (num > base) return 'text-rose-500 font-bold';
            if (num < base) return 'text-emerald-500 font-bold';
            return theme.value === 'dark' ? 'text-slate-100 font-bold' : 'text-slate-800 font-bold';
        };

        const isCrosshairEnabled = ref(true); // 移動查價開關 (預設開啟，進入即時查價)
        let isCrosshairSyncing = false; // 🛡️ 防重入互斥鎖，物理級 100% 阻斷跨圖事件死循環雪崩！
        let crosshairRafId = null; // 🚀 requestAnimationFrame 節流調度器

        // 🔍 多券商交易紀錄萃取與時序合併計算 (支援同一股票跨多券商自動合併)
        // 📊 取得個股在所有券商之當前最新在庫總持有股數 (跨券商自動合併，排除關注清單)
        const getStockCurrentHoldingShares = (stockCode) => {
            if (!dbInstance) return 0;
            const code = String(stockCode || '').trim();
            try {
                const res = dbInstance.exec("SELECT SUM(個股股數) FROM my_stock WHERE (股票代號 = ? OR 股票代號 = ?) AND 證券商 != '關注' AND 個股股數 > 0", [code, code.padStart(4, '0')]);
                if (res.length > 0 && res[0].values && res[0].values[0] && res[0].values[0][0] != null) {
                    return Number(res[0].values[0][0]) || 0;
                }
                return 0;
            } catch (e) {
                console.warn("讀取個股當前庫存總股數異常:", e);
                return 0;
            }
        };

        const getStockTradeHistory = (stockCode) => {
            if (!dbInstance) return { tradesByDate: {} };
            const code = String(stockCode || '').trim();
            try {
                const res = dbInstance.exec("SELECT 動作, 成交股數, 成交價, 證券商, 交易時間 FROM trade_log WHERE 股票代號 = ? OR 股票代號 = ? ORDER BY 交易時間 ASC", [code, code.padStart(4, '0')]);
                const tradesByDate = {};
                if (res.length > 0 && res[0].values) {
                    res[0].values.forEach(row => {
                        const [action, shares, price, broker, timeStr] = row;
                        const cleanDate = String(timeStr || '').replace(/\D/g, '').slice(0, 8);
                        if (!cleanDate) return;
                        if (!tradesByDate[cleanDate]) {
                            tradesByDate[cleanDate] = { buyShares: 0, sellShares: 0, buyAmount: 0, sellAmount: 0, details: [] };
                        }
                        const s = Number(shares) || 0;
                        const p = Number(price) || 0;
                        const isBuy = String(action).includes('買');
                        if (isBuy) {
                            tradesByDate[cleanDate].buyShares += s;
                            tradesByDate[cleanDate].buyAmount += (s * p);
                        } else {
                            tradesByDate[cleanDate].sellShares += s;
                            tradesByDate[cleanDate].sellAmount += (s * p);
                        }
                        tradesByDate[cleanDate].details.push({ action, shares: s, price: p, broker });
                    });
                }
                return { tradesByDate };
            } catch (e) {
                console.warn("讀取個人交易紀錄異常:", e);
                return { tradesByDate: {} };
            }
        };

        // 重置十字準心看板數值為當前個股最新一日 (最後一筆)
        const resetCrosshairToLatest = () => {
            if (!activeChartStock.value || !stockHistoryCache) return;
            const rawCode = String(activeChartStock.value.code).trim();
            const rawRows = stockHistoryCache[rawCode] || stockHistoryCache[rawCode.padStart(4, '0')] || [];
            const rows = rawRows.slice(-chartDaysCount.value);
            if (rows.length > 0) {
                calcHistoricalPulses(rows);
                updateCrosshairValuesFromRow(rows[rows.length - 1], rows.length > 1 ? rows[rows.length - 2] : null);
            }
        };

        // 隱藏圖表上的十字準心虛線與 Tooltip 浮標
        const hideAllChartAxisPointers = () => {
            Object.values(chartInstances).forEach(c => {
                if (c && typeof c.dispatchAction === 'function') {
                    try {
                        c.dispatchAction({ type: 'hideTip' });
                        c.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'leave' });
                    } catch(e) {}
                }
            });
        };

        // 動態切換所有 ECharts 實例之十字準心狀態
        const updateChartsAxisPointerState = () => {
            const show = isCrosshairEnabled.value;
            Object.values(chartInstances).forEach(c => {
                if (c && typeof c.setOption === 'function') {
                    try {
                        c.setOption({
                            tooltip: {
                                show: show,
                                trigger: show ? 'axis' : 'none',
                                axisPointer: {
                                    show: show,
                                    type: show ? 'cross' : 'none'
                                }
                            }
                        });
                        if (!show) {
                            c.dispatchAction({ type: 'hideTip' });
                            c.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'leave' });
                        }
                    } catch(e) {}
                }
            });
        };

        // 切換移動查價功能 (ON / OFF)
        const toggleCrosshair = () => {
            isCrosshairEnabled.value = !isCrosshairEnabled.value;
            if (!isCrosshairEnabled.value) {
                // 關閉查價：立刻歸位最新一日，並清除圖表十字準心線
                resetCrosshairToLatest();
                hideAllChartAxisPointers();
                updateChartsAxisPointerState();
                showToast("📍 已關閉移動查價，指標鎖定最新當日", 2000);
            } else {
                updateChartsAxisPointerState();
                showToast("📍 已開啟移動查價，滑動圖表可查閱歷史數值", 2000);
            }
        };

        let stockHistoryCache = null; // 記憶體歷史快取字典
        const chartInstances = {}; // ECharts 實例字典

        // 計算相對於前一日數值的漲跌趨勢直箭頭 (當日>前日: ↑, 當日<前日: ↓, 相等: =)
        const calcTrendArrow = (curr, prev) => {
            if (curr === undefined || curr === null || curr === '--' || prev === undefined || prev === null || prev === '--') return '';
            const c = Number(curr), p = Number(prev);
            if (isNaN(c) || isNaN(p)) return '';
            if (c > p) return '↑';
            if (c < p) return '↓';
            return '=';
        };

        // 🌟 計算全量歷史時序之動能燈號 (落實 OSC縮「=」時繼承前一日燈號準則，並計算 RSI12 搶反彈與預估賣三態燈號)
        const calcHistoricalPulses = (arr) => {
            if (!arr || !Array.isArray(arr) || arr.length === 0) return;
            let prevOscPulse = -1;
            for (let i = 0; i < arr.length; i++) {
                const r = arr[i];
                const prevR = i > 0 ? arr[i - 1] : null;
                if (prevR) {
                    const currOsc = Number(r[13]);
                    const prevOsc = Number(prevR[13]);
                    if (currOsc > prevOsc) {
                        prevOscPulse = 1;
                    } else if (currOsc < prevOsc) {
                        prevOscPulse = -1;
                    }
                    // 若相等 (=)，prevOscPulse 維持前一日狀態！
                } else {
                    prevOscPulse = Number(r[13]) >= 0 ? 1 : -1;
                }
                r._oscPulse = prevOscPulse;

                // 🎯 計算 RSI12 搶反彈與預估賣三態狀態 (1: 搶反彈紅, -1: 反彈賣綠, 0: 常態灰)
                // 若為最後一日 (最新開市日)，優先對齊個股快照中已精算之 lights.RSI12
                if (i === arr.length - 1 && activeChartStock.value && activeChartStock.value.lights && activeChartStock.value.lights.RSI12 !== undefined) {
                    r._rsi12Pulse = Number(activeChartStock.value.lights.RSI12);
                } else {
                    const currRsi = Number(r[24]);
                    const currP = Number(r[4]);
                    if (isNaN(currRsi)) {
                        r._rsi12Pulse = 0;
                    } else if (currRsi <= 30.0) {
                        r._rsi12Pulse = 1; // 觸發搶反彈低點
                    } else {
                        // 檢查過去 15 天最低 RSI12 與反彈賣點
                        const windowSlice = arr.slice(Math.max(0, i - 14), i + 1);
                        let minRsi = 100;
                        let minRsiIdxInArr = -1;
                        for (let w = 0; w < windowSlice.length; w++) {
                            const wr = Number(windowSlice[w][24]);
                            if (!isNaN(wr) && wr < minRsi) {
                                minRsi = wr;
                                minRsiIdxInArr = Math.max(0, i - 14) + w;
                            }
                        }
                        const hasReboundEvent = (minRsi < 30.0);
                        const daysSinceMin = i - minRsiIdxInArr;
                        const isOutdated = (!hasReboundEvent || daysSinceMin > 10);

                        // 橫盤冷卻
                        let isSideways = false;
                        if (i >= 5) {
                            const r5 = arr.slice(i - 4, i + 1);
                            let maxH5 = 0, minL5 = 999999;
                            r5.forEach(x => {
                                const h5 = Number(x[2]), l5 = Number(x[3]);
                                if (h5 > maxH5) maxH5 = h5;
                                if (l5 < minL5) minL5 = l5;
                            });
                            if (minL5 > 0 && ((maxH5 - minL5) / minL5) < 0.03) {
                                isSideways = true;
                            }
                        }

                        if (!isOutdated && !isSideways && (currRsi > minRsi + 10)) {
                            r._rsi12Pulse = -1; // 觸發已反彈預估賣點
                        } else {
                            r._rsi12Pulse = 0; // 常態
                        }
                    }
                }
            }
        };

        // 更新十字準心即時數值看板 (支援對照前一日計算 6 燈動態趨勢與三維籌碼即時計算，及 5/10/20/60/120 均價 MA 與各指標漲跌直箭頭)
        const updateCrosshairValuesFromRow = (r, prevR, vmaObj = null) => {
            if (!r) return;
            // 讀取當前個股在該日的個人交易與在庫總庫存 (優先自全域時序字典查詢)
            const dDigits = String(r[0] || '').replace(/\D/g, '').slice(0, 8);
            let currentTradeAction = '';
            if (currentChartTradeMaps.action && currentChartTradeMaps.action[dDigits]) {
                currentTradeAction = currentChartTradeMaps.action[dDigits];
            } else if (r._tradeAction !== undefined) {
                currentTradeAction = r._tradeAction;
            }

            let currentHolding = null;
            if (currentChartTradeMaps.holding && currentChartTradeMaps.holding[dDigits] !== undefined) {
                currentHolding = currentChartTradeMaps.holding[dDigits];
            } else if (r._holdingShares !== undefined) {
                currentHolding = r._holdingShares;
            }
            // 計算 7 燈狀態 (1: 偏多/紅, -1: 偏空/綠, 0: 平/常態)
            const mtmVal = (Number(r[21]) > Number(r[22])) ? 1 : -1;
            const oscVal = r._oscPulse !== undefined ? r._oscPulse : (prevR ? (Number(r[13]) > Number(prevR[13]) ? 1 : (Number(r[13]) < Number(prevR[13]) ? -1 : (prevR._oscPulse !== undefined ? prevR._oscPulse : -1))) : (Number(r[13]) >= 0 ? 1 : -1));
            const kVal = prevR ? (Number(r[14]) > Number(prevR[14]) ? 1 : -1) : 1;
            const difVal = prevR ? (Number(r[11]) > Number(prevR[11]) ? 1 : -1) : 1;
            const kdVal = (Number(r[14]) > Number(r[15])) ? 1 : -1;
            const macdVal = (Number(r[11]) > Number(r[12])) ? 1 : -1;
            const rsi12Val = r._rsi12Pulse !== undefined ? r._rsi12Pulse : (Number(r[24]) <= 30 ? 1 : 0);

            // 計算三維籌碼：Pivot、VWAP、CLV
            const h = Number(r[2]), l = Number(r[3]), c = Number(r[4]);
            const clvDiff = h - l;
            const clvVal = clvDiff > 0 ? ((2 * c - h - l) / clvDiff) : 0;
            const clvRounded = Math.round(clvVal * 100) / 100;
            const clvStr = (clvRounded > 0 ? '+' : '') + clvRounded.toFixed(2);
            let clvStatus = '勢均力敵';
            if (clvRounded >= 0.15) clvStatus = '主動買盤';
            else if (clvRounded <= -0.15) clvStatus = '主動賣壓';

            let pivotVal = (h + l + c) / 3;
            let vwapVal = (r[29] !== undefined && r[29] !== null) ? Number(r[29]) : (h + l + c) / 3;
            if (activeChartStock.value && activeChartStock.value.vwap && String(r[0]).replace(/\D/g, '') === String(activeChartStock.value.priceDate || '').replace(/\D/g, '')) {
                vwapVal = Number(activeChartStock.value.vwap) || vwapVal;
            }
            if (activeChartStock.value && activeChartStock.value.pivot && String(r[0]).replace(/\D/g, '') === String(activeChartStock.value.priceDate || '').replace(/\D/g, '')) {
                pivotVal = Number(activeChartStock.value.pivot) || pivotVal;
            }
            const pivotStr = pivotVal.toFixed(2);
            const vwapStr = vwapVal.toFixed(2);
            const actualVma = vmaObj || r._vma || null;

            // 計算前一日籌碼與均價數值 (用於箭頭比對)
            const prevVma = prevR ? (prevR._vma || null) : null;
            const prevH = prevR ? Number(prevR[2]) : NaN;
            const prevL = prevR ? Number(prevR[3]) : NaN;
            const prevC = prevR ? Number(prevR[4]) : NaN;
            const prevClvDiff = (!isNaN(prevH) && !isNaN(prevL)) ? (prevH - prevL) : 0;
            const prevClvVal = prevClvDiff > 0 ? ((2 * prevC - prevH - prevL) / prevClvDiff) : 0;
            const prevPivotVal = prevR ? (prevH + prevL + prevC) / 3 : NaN;
            const prevVwapVal = prevR ? ((prevR[29] !== undefined && prevR[29] !== null) ? Number(prevR[29]) : (prevH + prevL + prevC) / 3) : NaN;

            const arrows = {
                ma5: calcTrendArrow(r[6], prevR ? prevR[6] : null),
                ma10: calcTrendArrow(r[7], prevR ? prevR[7] : null),
                bbMid: calcTrendArrow(r[8], prevR ? prevR[8] : null),
                bbU: calcTrendArrow(r[9], prevR ? prevR[9] : null),
                bbL: calcTrendArrow(r[10], prevR ? prevR[10] : null),
                marginCost: calcTrendArrow(r[27], prevR ? prevR[27] : null),
                foreignCost: calcTrendArrow(r[28], prevR ? prevR[28] : null),
                pivot: calcTrendArrow(pivotVal, prevPivotVal),
                vwap: calcTrendArrow(vwapVal, prevVwapVal),
                vma5: calcTrendArrow(actualVma ? actualVma.vma5 : null, prevVma ? prevVma.vma5 : null),
                vma10: calcTrendArrow(actualVma ? actualVma.vma10 : null, prevVma ? prevVma.vma10 : null),
                vma20: calcTrendArrow(actualVma ? actualVma.vma20 : null, prevVma ? prevVma.vma20 : null),
                vma60: calcTrendArrow(actualVma ? actualVma.vma60 : null, prevVma ? prevVma.vma60 : null),
                vma120: calcTrendArrow(actualVma ? actualVma.vma120 : null, prevVma ? prevVma.vma120 : null),
                dif: calcTrendArrow(r[11], prevR ? prevR[11] : null),
                macdS: calcTrendArrow(r[12], prevR ? prevR[12] : null),
                osc: calcTrendArrow(r[13], prevR ? prevR[13] : null),
                kdK: calcTrendArrow(r[14], prevR ? prevR[14] : null),
                kdD: calcTrendArrow(r[15], prevR ? prevR[15] : null),
                fb: calcTrendArrow(r[16], prevR ? prevR[16] : null),
                sb: calcTrendArrow(r[17], prevR ? prevR[17] : null),
                db: calcTrendArrow(r[18], prevR ? prevR[18] : null),
                vol: calcTrendArrow(r[5], prevR ? prevR[5] : null),
                marginBal: calcTrendArrow(r[19], prevR ? prevR[19] : null),
                mtm: calcTrendArrow(r[21], prevR ? prevR[21] : null),
                mtmMa: calcTrendArrow(r[22], prevR ? prevR[22] : null),
                rsi4: calcTrendArrow(r[23], prevR ? prevR[23] : null),
                rsi12: calcTrendArrow(r[24], prevR ? prevR[24] : null),
                wr3: calcTrendArrow(r[25], prevR ? prevR[25] : null),
                wr50: calcTrendArrow(r[26], prevR ? prevR[26] : null),
                clv: calcTrendArrow(clvVal, prevClvVal)
            };

            crosshairData.value = {
                date: String(r[0]),
                open: r[1],
                high: r[2],
                low: r[3],
                close: r[4],
                tradeAction: currentTradeAction,
                holdingShares: currentHolding != null ? (typeof currentHolding === 'number' ? (Number.isInteger(currentHolding) ? currentHolding.toLocaleString() : currentHolding.toFixed(2)) : currentHolding) : null,
                prevClose: prevR ? prevR[4] : null,
                vol: r[5],
                ma5: r[6],
                ma10: r[7],
                bbMid: r[8],
                bbU: r[9],
                bbL: r[10],
                marginCost: r[27] !== undefined ? r[27] : '--',
                foreignCost: r[28] !== undefined ? r[28] : '--',
                pivot: pivotStr,
                vwap: vwapStr,
                vma5: actualVma && actualVma.vma5 != null ? actualVma.vma5 : '--',
                vma10: actualVma && actualVma.vma10 != null ? actualVma.vma10 : '--',
                vma20: actualVma && actualVma.vma20 != null ? actualVma.vma20 : '--',
                vma60: actualVma && actualVma.vma60 != null ? actualVma.vma60 : '--',
                vma120: actualVma && actualVma.vma120 != null ? actualVma.vma120 : '--',
                clv: clvStr,
                clvStatus: clvStatus,
                dif: r[11],
                macdS: r[12],
                osc: r[13],
                kdK: r[14],
                kdD: r[15],
                fb: r[16],
                sb: r[17],
                db: r[18],
                marginBal: r[19],
                marginDiff: r[20],
                mtm: r[21],
                mtmMa: r[22],
                rsi4: r[23],
                rsi12: r[24],
                wr3: r[25],
                wr50: r[26],
                heatLights: {
                    mtm: mtmVal,
                    osc: oscVal,
                    k: kVal,
                    dif: difVal,
                    kd: kdVal,
                    macd: macdVal,
                    rsi12: rsi12Val
                },
                arrows: arrows
            };
        };

        // 合併近 5 日增量 K 線至既有 120 日底包 (依日期去重覆寫並裁剪最新 maxDays 筆)
        const mergeRecent5History = (baseMap, recent5Map, maxDays = 120) => {
            const merged = {};
            const allCodes = new Set([...Object.keys(baseMap || {}), ...Object.keys(recent5Map || {})]);
            allCodes.forEach(code => {
                const oldRows = Array.isArray(baseMap && baseMap[code]) ? baseMap[code] : [];
                const newRows = Array.isArray(recent5Map && recent5Map[code]) ? recent5Map[code] : [];
                if (!newRows.length) {
                    if (oldRows.length) merged[code] = oldRows.slice(-maxDays);
                    return;
                }
                const firstNewDate = String(newRows[0][0] || '').replace(/\//g, '-');
                const keptOld = oldRows.filter(r => r && r.length > 0 && String(r[0]).replace(/\//g, '-') < firstNewDate);
                merged[code] = keptOld.concat(newRows).slice(-maxDays);
            });
            return merged;
        };

        // 下載並解壓 120 日技術指標時序數據包 (支援「5日滾動增量合併＋缺口自動回退完整包」)
        const loadAllStockHistory = async (forceRefresh = false) => {
            const normDate = (d) => {
                const s = String(d || '').trim().replace(/\//g, '-');
                if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
                return s;
            };
            const isValidHistoryMap = (map) => {
                if (!map || typeof map !== 'object') return false;
                const sample = map['2330'] || Object.values(map).find(v => Array.isArray(v) && v.length > 0);
                return !!(sample && sample.length >= 100 && sample[sample.length - 1].length >= 29);
            };
            const getLatestHistoryDate = (map) => {
                if (!map || typeof map !== 'object') return '';
                const sample = map['2330'] || Object.values(map).find(v => Array.isArray(v) && v.length > 0);
                return (sample && sample.length > 0) ? normDate(sample[sample.length - 1][0]) : '';
            };

            // 0. 一次性數據修訂標記檢查 (確保曾快取舊版 0 投信資料的裝置自動重抓最新 120 日回補包)
            const HISTORY_DATA_REV = '20261229_sitc_fix';
            const needHistoryRevRefresh = (localStorage.getItem('sentinel_history_revision') !== HISTORY_DATA_REV);
            if (needHistoryRevRefresh) {
                stockHistoryCache = null;
                if (window.localforage) {
                    try { await localforage.removeItem('sentinel_market_history_60d'); } catch(e) {}
                }
            }

            // 1. 取得本地記憶體或 IndexedDB 合法底包
            let baseCache = null;
            if (isValidHistoryMap(stockHistoryCache)) {
                baseCache = stockHistoryCache;
            } else {
                stockHistoryCache = null;
                if (window.localforage) {
                    try {
                        const cached = await localforage.getItem('sentinel_market_history_60d');
                        if (isValidHistoryMap(cached)) {
                            baseCache = cached;
                        } else if (cached) {
                            console.log("⚠️ 檢測到舊版走勢時序數據快取 (天數不足 100 或欄位數不足 29)，自動清除並重新由雲端下載最新時序包...");
                            await localforage.removeItem('sentinel_market_history_60d');
                        }
                    } catch(e) {}
                }
            }

            const rawBaseUrl = 'https://raw.githubusercontent.com/TimLin7026/stock-sentinel/main';
            const fallbackBaseUrl = '.';

            // 2. 若已有合法底包，檢查雲端最新日期與近 5 日日期清單，決定免下載 / 走 5 日增量 / 回退完整包
            if (baseCache) {
                const localLastDate = getLatestHistoryDate(baseCache);
                let cloudTargetDate = normDate(localStorage.getItem('sentinel_market_date'));
                let cloudRecent5Dates = [];
                try {
                    const savedR5 = JSON.parse(localStorage.getItem('sentinel_cloud_recent5_dates') || '[]');
                    if (Array.isArray(savedR5)) cloudRecent5Dates = savedR5.map(normDate).filter(Boolean);
                } catch(e) {}

                // 若強制刷新或本地尚無 recent5 日期清單，先輕量拉取 market_health.json (< 3KB) 確認雲端狀態
                if (forceRefresh || !cloudRecent5Dates.length) {
                    try {
                        const hRes = await fetch(`${rawBaseUrl}/market_health.json?_t=${Date.now()}`, { cache: 'no-store' });
                        if (hRes.ok) {
                            const hJson = await hRes.json();
                            if (hJson.target_date) cloudTargetDate = normDate(hJson.target_date);
                            if (Array.isArray(hJson.recent_5_dates)) {
                                cloudRecent5Dates = hJson.recent_5_dates.map(normDate).filter(Boolean);
                                localStorage.setItem('sentinel_cloud_recent5_dates', JSON.stringify(cloudRecent5Dates));
                            }
                        }
                    } catch(e) {}
                }

                // 情況 A：本地已是最新開市日，0 MB 免下載
                if (!forceRefresh && localLastDate && cloudTargetDate && localLastDate >= cloudTargetDate) {
                    stockHistoryCache = baseCache;
                    setTimeout(() => refreshRallyWarningsOnStockList(), 0);
                    return stockHistoryCache;
                }

                // 情況 B：本地最新日期落在雲端近 5 日清單中（涵蓋 1~4 個交易日差距，無斷層風險），走 ~1MB 增量通道
                if (localLastDate && cloudRecent5Dates.includes(localLastDate)) {
                    let deltaBuffer = null;
                    try {
                        const dRes = await fetch(`${rawBaseUrl}/market_history_recent5d.json.gz?_t=${Date.now()}`, { cache: 'no-store' });
                        if (dRes.ok) deltaBuffer = await dRes.arrayBuffer();
                    } catch(e) {}
                    if (!deltaBuffer) {
                        try {
                            const dRes = await fetch(`${fallbackBaseUrl}/market_history_recent5d.json.gz?_t=${Date.now()}`, { cache: 'no-store' });
                            if (dRes.ok) deltaBuffer = await dRes.arrayBuffer();
                        } catch(e) {}
                    }
                    if (deltaBuffer) {
                        try {
                            const recent5Map = await decompressGzip(deltaBuffer);
                            const mergedMap = mergeRecent5History(baseCache, recent5Map, 120);
                            const mergedDate = getLatestHistoryDate(mergedMap);
                            if (isValidHistoryMap(mergedMap) && (!cloudTargetDate || mergedDate >= cloudTargetDate)) {
                                console.log(`⚡ [5日增量同步完成] 本地 ${localLastDate} ➔ ${mergedDate}（免抓 15MB 整包）`);
                                stockHistoryCache = mergedMap;
                                if (window.localforage) {
                                    try { await localforage.setItem('sentinel_market_history_60d', stockHistoryCache); } catch(e) {}
                                }
                                setTimeout(() => refreshRallyWarningsOnStockList(), 0);
                                return stockHistoryCache;
                            }
                        } catch(e) {
                            console.warn("⚠️ 近5日增量合併異常，自動回退完整包下載:", e);
                        }
                    }
                } else if (!forceRefresh && localLastDate && !cloudTargetDate && !cloudRecent5Dates.length) {
                    // 離線狀態且無法取得雲端日期時，直接使用現有底包
                    stockHistoryCache = baseCache;
                    setTimeout(() => refreshRallyWarningsOnStockList(), 0);
                    return stockHistoryCache;
                }
            }

            // 情況 C：無底包、結構過舊、超過 5 天未開或增量失敗 ➔ 自動回退下載 120 日完整包
            let histBuffer = null;
            try {
                const res = await fetch(`${rawBaseUrl}/market_history_60d.json.gz?_t=${Date.now()}`, { cache: 'no-store' });
                if (res.ok) histBuffer = await res.arrayBuffer();
            } catch(e) {}

            if (!histBuffer) {
                try {
                    const res = await fetch(`${fallbackBaseUrl}/market_history_60d.json.gz?_t=${Date.now()}`, { cache: 'no-store' });
                    if (res.ok) histBuffer = await res.arrayBuffer();
                } catch(e) {}
            }

            if (!histBuffer) {
                if (baseCache) {
                    stockHistoryCache = baseCache;
                    setTimeout(() => refreshRallyWarningsOnStockList(), 0);
                    return stockHistoryCache;
                }
                throw new Error("無法下載個股歷史技術指標時序數據，請確認網路連線。");
            }

            stockHistoryCache = await decompressGzip(histBuffer);
            try { localStorage.setItem('sentinel_history_revision', HISTORY_DATA_REV); } catch(e) {}
            if (window.localforage) {
                try {
                    await localforage.setItem('sentinel_market_history_60d', stockHistoryCache);
                } catch(e) {}
            }
            setTimeout(() => refreshRallyWarningsOnStockList(), 0);
            return stockHistoryCache;
        };

        let _historyBgPreloadPromise = null;
        const refreshRallyWarningsOnStockList = () => {
            if (!Array.isArray(stockList.value) || stockList.value.length === 0) return;
            stockList.value.forEach((s) => {
                if (!s || !s.code) return;
                const rawCode = String(s.code).trim();
                let newItem = null;
                if (stockHistoryCache) {
                    const histRows = stockHistoryCache[rawCode] || stockHistoryCache[rawCode.padStart(4, '0')] || stockHistoryCache[rawCode.replace(/^0+/, '')] || [];
                    if (Array.isArray(histRows) && histRows.length >= 3) {
                        const warnObj = computeRallySellWarningFromRows(histRows, rawCode);
                        if (warnObj && warnObj.desc) {
                            newItem = { name: '連漲賣點預警', desc: warnObj.desc, emoji: warnObj.emoji || '⚪' };
                        }
                    } else {
                        newItem = { name: '連漲賣點預警', desc: '資料天數不足，尚無法評估連漲賣點預警', emoji: '⚪' };
                    }
                } else {
                    newItem = { name: '連漲賣點預警', desc: '暫無歷史 K 線資料（點開技術圖表即可載入計算）', emoji: '⚪' };
                }
                if (!newItem) return;
                const curList = Array.isArray(s.strategyFeatures) ? [...s.strategyFeatures] : [];
                const existIdx = curList.findIndex(f => f && f.name === '連漲賣點預警');
                if (existIdx >= 0) {
                    curList[existIdx] = newItem;
                } else {
                    const swingIdx = curList.findIndex(f => f && f.name === '波段4信號(20日)');
                    curList.splice(swingIdx >= 0 ? swingIdx + 1 : 0, 0, newItem);
                }
                s.strategyFeatures = curList;
            });
        };

        const scheduleHistoryPreloadForRallyWarning = () => {
            if (stockHistoryCache || _historyBgPreloadPromise) return;
            _historyBgPreloadPromise = Promise.resolve().then(async () => {
                try {
                    await ensureStockHistoryLoaded(false);
                } catch (e) {
                    console.warn("背景預載歷史 K 線失敗:", e);
                } finally {
                    _historyBgPreloadPromise = null;
                    refreshRallyWarningsOnStockList();
                }
            });
        };

        // 銷毀所有現有 ECharts 實例避免記憶體洩漏
        const destroyAllChartInstances = () => {
            Object.keys(chartInstances).forEach(k => {
                if (chartInstances[k]) {
                    try {
                        chartInstances[k].dispose();
                    } catch(e) {}
                    delete chartInstances[k];
                }
            });
        };

        // 渲染 6 大技術指標子圖 (1 K線布林 ➔ 2 MACD ➔ 3 KD ➔ 4 成交量融資 ➔ 5 三大法人 ➔ 6 MTM/RSI/WR)
        const renderAllStockCharts = async (stockCode, days = 60) => {
            isChartLoading.value = true;
            await Vue.nextTick();

            let histMap = null;
            try {
                histMap = await loadAllStockHistory();
            } catch(err) {
                console.error("載入歷史數據失敗:", err);
                showToast("⚠️ 載入歷史走勢失敗：" + err.message, 3500);
                isChartLoading.value = false;
                return;
            }

            const rawCode = String(stockCode || '').trim();
            const rawRows = (histMap && (histMap[rawCode] || histMap[rawCode.padStart(4, '0')] || histMap[rawCode.replace(/^0+/, '')])) || [];
            
            if (!rawRows || rawRows.length === 0) {
                showToast(`⚠️ 查無代號 ${stockCode} 之歷史技術指標時序數據`, 3000);
                isChartLoading.value = false;
                return;
            }

            // 🌟 預先計算全量歷史動能時序燈號（遇 = 繼承前日狀態）
            calcHistoricalPulses(rawRows);

            const rows = rawRows.slice(-days);
            isChartLoading.value = false;
            await Vue.nextTick();
            // 等待瀏覽器完成第一幀 DOM 佈局與寬高計算
            await new Promise(resolve => setTimeout(resolve, 50));

            destroyAllChartInstances();

            const isDark = theme.value === 'dark';
            const bgText = isDark ? '#94a3b8' : '#475569';
            const gridBorder = isDark ? '#334155' : '#cbd5e1';
            const splitColor = isDark ? 'rgba(51, 65, 85, 0.4)' : 'rgba(203, 213, 225, 0.6)';

            // 👤 萃取個人多券商歷史交易並計算在庫庫存水位 (支援多券商合併與逆向錨定)
            const { tradesByDate } = getStockTradeHistory(stockCode);
            const currentTotalShares = getStockCurrentHoldingShares(stockCode);
            const fullHoldingMap = {};
            const fullTradeActionMap = {};
            const fullBuyMap = {};
            const fullSellMap = {};

            // 1. 先萃取每日買賣量與交易文字 (依使用者要求改為 `買進: 3股 * 101.0` 清晰排版)
            rawRows.forEach(r => {
                const digits = String(r[0]).replace(/\D/g, '').slice(0, 8);
                const t = tradesByDate[digits];
                if (t) {
                    const buyS = t.buyShares || 0;
                    const sellS = t.sellShares || 0;
                    fullBuyMap[digits] = buyS;
                    fullSellMap[digits] = sellS;
                    if (buyS > 0 && sellS > 0) {
                        const bAvg = t.buyAmount > 0 ? (t.buyAmount / buyS).toFixed(1) : '';
                        const sAvg = t.sellAmount > 0 ? (t.sellAmount / sellS).toFixed(1) : '';
                        fullTradeActionMap[digits] = `買進: ${buyS}股${bAvg ? ' * ' + bAvg : ''} · 賣出: ${sellS}股${sAvg ? ' * ' + sAvg : ''}`;
                    } else if (buyS > 0) {
                        const avgP = t.buyAmount > 0 ? (t.buyAmount / buyS).toFixed(1) : '';
                        fullTradeActionMap[digits] = `買進: ${buyS}股${avgP ? ' * ' + avgP : ''}`;
                    } else if (sellS > 0) {
                        const avgP = t.sellAmount > 0 ? (t.sellAmount / sellS).toFixed(1) : '';
                        fullTradeActionMap[digits] = `賣出: ${sellS}股${avgP ? ' * ' + avgP : ''}`;
                    }
                }
            });

            // 2. 計算時序在庫持股水位
            if (currentTotalShares > 0 && rawRows.length > 0) {
                // 🌟 當前在席持股大於 0：以 my_stock 多券商合併總庫存 (如 432 股) 作為最新一日的錨點，往前回推歷史
                let curH = currentTotalShares;
                for (let i = rawRows.length - 1; i >= 0; i--) {
                    const digits = String(rawRows[i][0]).replace(/\D/g, '').slice(0, 8);
                    fullHoldingMap[digits] = curH;
                    // 當日收盤為 curH，若當日有買賣，則當日開盤 (前一日收盤) 為 curH - buyS + sellS
                    const b = fullBuyMap[digits] || 0;
                    const s = fullSellMap[digits] || 0;
                    curH = Math.max(0, curH - b + s);
                }
            } else {
                // 若目前在庫持股為 0 (已結清或純觀察歷史)，則自歷史第一筆正向累計
                let accHolding = 0;
                rawRows.forEach(r => {
                    const digits = String(r[0]).replace(/\D/g, '').slice(0, 8);
                    const b = fullBuyMap[digits] || 0;
                    const s = fullSellMap[digits] || 0;
                    accHolding = Math.max(0, accHolding + b - s);
                    fullHoldingMap[digits] = accHolding;
                });
            }
            currentChartTradeMaps.holding = fullHoldingMap;
            currentChartTradeMaps.action = fullTradeActionMap;

            // 綁定到當前視圖序列
            const tradeMarkPoints = [];
            const holdingData = [];
            const buySharesData = [];
            const sellSharesData = [];

            // 解析各維度數值
            const dates = rows.map((r, i) => {
                const dStr = String(r[0]).length === 8 ? `${String(r[0]).slice(4,6)}/${String(r[0]).slice(6,8)}` : String(r[0]);
                const digits = String(r[0]).replace(/\D/g, '').slice(0, 8);
                const hVal = fullHoldingMap[digits] !== undefined ? fullHoldingMap[digits] : 0;
                r._holdingShares = hVal;
                r._tradeAction = fullTradeActionMap[digits] || '';
                holdingData.push(hVal);

                const bVal = fullBuyMap[digits] || null;
                const sVal = fullSellMap[digits] || null;
                buySharesData.push(bVal);
                sellSharesData.push(sVal);

                const t = tradesByDate[digits];
                if (t) {
                    // 🌟 採用 ECharts 官方最穩健的索引座標 [i, 價格] 絕對定位！
                    if (t.buyShares > 0) {
                        const avgP = t.buyAmount > 0 ? (t.buyAmount / t.buyShares).toFixed(1) : '';
                        tradeMarkPoints.push({
                            name: '買進',
                            coord: [i, Number(r[3])], // 最低價
                            value: `▲買${t.buyShares >= 1000 ? (t.buyShares / 1000) + '張' : t.buyShares + '股'}${avgP ? '@' + avgP : ''}`,
                            symbol: 'pin',
                            symbolSize: [52, 28],
                            symbolOffset: [0, 16],
                            itemStyle: { color: '#ef4444' },
                            label: { fontSize: 9, color: '#ffffff', fontWeight: 'bold' }
                        });
                    }
                    if (t.sellShares > 0) {
                        const avgP = t.sellAmount > 0 ? (t.sellAmount / t.sellShares).toFixed(1) : '';
                        tradeMarkPoints.push({
                            name: '賣出',
                            coord: [i, Number(r[2])], // 最高價
                            value: `▼賣${t.sellShares >= 1000 ? (t.sellShares / 1000) + '張' : t.sellShares + '股'}${avgP ? '@' + avgP : ''}`,
                            symbol: 'pin',
                            symbolSize: [52, 28],
                            symbolOffset: [0, -16],
                            itemStyle: { color: '#10b981' },
                            label: { fontSize: 9, color: '#ffffff', fontWeight: 'bold' }
                        });
                    }
                }
                return dStr;
            });
            const fullDates = rows.map(r => String(r[0]));
            const ohlc = rows.map(r => [r[1], r[4], r[3], r[2]]); // [Open, Close, Low, High]
            const volumes = rows.map((r, i) => ({
                value: r[5],
                itemStyle: { color: r[4] >= r[1] ? '#ef4444' : '#10b981' }
            }));
            const ma5 = rows.map(r => r[6]);
            const ma10 = rows.map(r => r[7]);
            const bbMid = rows.map(r => r[8]);
            const bbU = rows.map(r => r[9]);
            const bbL = rows.map(r => r[10]);
            const dif = rows.map(r => r[11]);
            const macdS = rows.map(r => r[12]);
            const osc = rows.map(r => ({
                value: r[13],
                itemStyle: { color: r[13] >= 0 ? '#ef4444' : '#10b981' }
            }));
            const kdK = rows.map(r => r[14]);
            const kdD = rows.map(r => r[15]);
            const fb = rows.map(r => r[16]);
            const sb = rows.map(r => r[17]);
            const db = rows.map(r => r[18]);
            const marginBal = rows.map(r => r[19]);
            const mtm = rows.map(r => r[21]);
            const mtmMa = rows.map(r => r[22]);
            const rsi4 = rows.map(r => r[23]);
            const rsi12 = rows.map(r => r[24]);
            const wr3 = rows.map(r => r[25]);
            const wr50 = rows.map(r => r[26]);
            const marginCost = rows.map(r => r[27]);
            const foreignCost = rows.map(r => r[28]);

            // 滾動均線計算工具 (輸入全量陣列，輸出滾動平均，若長度不足則補 null)
            const calcRollingMA = (arr, windowSize) => {
                const res = [];
                for (let i = 0; i < arr.length; i++) {
                    if (i < windowSize - 1) {
                        res.push(null);
                    } else {
                        let sum = 0;
                        for (let j = i - windowSize + 1; j <= i; j++) {
                            sum += arr[j];
                        }
                        res.push(Number((sum / windowSize).toFixed(2)));
                    }
                }
                return res;
            };

            // 計算全量歷史的當日均價 VWAP，以提供各週期 5V, 10V, 20V, 60V, 120V 均線滾動計算
            const rawVwaps = rawRows.map((r, idx) => {
                let v = (r[29] !== undefined && r[29] !== null) ? Number(r[29]) : Number(((Number(r[2]) + Number(r[3]) + Number(r[4])) / 3).toFixed(2));
                if (idx === rawRows.length - 1 && activeChartStock.value && activeChartStock.value.vwap) {
                    v = Number(activeChartStock.value.vwap) || v;
                }
                return v;
            });

            const fullVma5 = calcRollingMA(rawVwaps, 5);
            const fullVma10 = calcRollingMA(rawVwaps, 10);
            const fullVma20 = calcRollingMA(rawVwaps, 20);
            const fullVma60 = calcRollingMA(rawVwaps, 60);
            const fullVma120 = calcRollingMA(rawVwaps, 120);

            // 截取當前顯示區間的均價與均價 MA
            const vwapData = rawVwaps.slice(-days);
            const vma5Data = fullVma5.slice(-days);
            const vma10Data = fullVma10.slice(-days);
            const vma20Data = fullVma20.slice(-days);
            const vma60Data = fullVma60.slice(-days);
            const vma120Data = fullVma120.slice(-days);

            // 為當前視圖的每根 Bar 綁定對應的均價 MA 物件
            for (let i = 0; i < rows.length; i++) {
                rows[i]._vma = {
                    vma5: vma5Data[i] != null ? vma5Data[i].toFixed(2) : '--',
                    vma10: vma10Data[i] != null ? vma10Data[i].toFixed(2) : '--',
                    vma20: vma20Data[i] != null ? vma20Data[i].toFixed(2) : '--',
                    vma60: vma60Data[i] != null ? vma60Data[i].toFixed(2) : '--',
                    vma120: vma120Data[i] != null ? vma120Data[i].toFixed(2) : '--'
                };
            }

            // 初始化看板最後一筆（最新一日）數值
            if (rows.length > 0) {
                updateCrosshairValuesFromRow(rows[rows.length - 1], rows.length > 1 ? rows[rows.length - 2] : null);
            }

            const commonGrid = {
                left: 10,
                right: 48,
                top: 25,
                bottom: 25,
                containLabel: false
            };

            const commonXAxis = {
                type: 'category',
                data: dates,
                axisLine: { lineStyle: { color: gridBorder } },
                axisLabel: { color: bgText, fontSize: 10 },
                axisTick: { show: false }
            };

            const commonYAxis = {
                position: 'right',
                scale: true,
                axisLine: { show: true, lineStyle: { color: gridBorder } },
                axisLabel: { color: bgText, fontSize: 9 },
                splitLine: { lineStyle: { color: splitColor, type: 'dashed' } }
            };

            const commonTooltip = {
                show: isCrosshairEnabled.value,
                trigger: isCrosshairEnabled.value ? 'axis' : 'none',
                axisPointer: {
                    show: isCrosshairEnabled.value,
                    type: isCrosshairEnabled.value ? 'cross' : 'none',
                    lineStyle: { color: '#38bdf8', type: 'dashed', width: 1 },
                    label: { backgroundColor: '#0f172a', fontSize: 10 }
                },
                showContent: false // 使用頂部看板與各子圖標題即時反映，不遮蔽手機圖表
            };

            // 1. 主圖：K線 + 均線 + 布林通道 + 籌碼成本線 (依 klineLayers 動態組裝)
            const elKline = document.getElementById('chart-kline');
            if (elKline) {
                if (chartLayoutMode.value === 'double') {
                    elKline.style.height = '';
                } else {
                    const curKlineHeight = isKlinePinned.value ? 184 : 336;
                    elKline.style.height = curKlineHeight + 'px';
                }
                const chart = echarts.init(elKline, null, { renderer: 'canvas', devicePixelRatio: Math.max(window.devicePixelRatio || 1, 2) });
                
                const klineSeries = [
                    {
                        name: 'K線',
                        type: 'candlestick',
                        data: ohlc,
                        itemStyle: {
                            color: '#ef4444',
                            color0: '#10b981',
                            borderColor: '#ef4444',
                            borderColor0: '#10b981'
                        }
                    }
                ];

                // 均線層：5MA, 10MA
                if (klineLayers.value.ma) {
                    klineSeries.push({ name: 'MA5', type: 'line', data: ma5, smooth: true, showSymbol: false, lineStyle: { color: '#eab308', width: 1.5 } });
                    klineSeries.push({ name: 'MA10', type: 'line', data: ma10, smooth: true, showSymbol: false, lineStyle: { color: '#38bdf8', width: 1.5 } });
                }

                // ⭐ 核心聯動保護：布林中軌 ＝ MA20 (只要 MA 或 布林 任一開啟即顯示紫色實線)
                if (klineLayers.value.ma || klineLayers.value.bollinger) {
                    klineSeries.push({ name: 'BB_Mid', type: 'line', data: bbMid, smooth: true, showSymbol: false, lineStyle: { color: '#a855f7', width: 1.2 } });
                }

                // 布林通道層：上軌、下軌 (取消背景填色 areaStyle)
                if (klineLayers.value.bollinger) {
                    klineSeries.push({ name: 'BB_U', type: 'line', data: bbU, smooth: true, showSymbol: false, lineStyle: { color: '#c084fc', width: 1, type: 'dashed' } });
                    klineSeries.push({ name: 'BB_L', type: 'line', data: bbL, smooth: true, showSymbol: false, lineStyle: { color: '#c084fc', width: 1, type: 'dashed' } });
                }

                // 籌碼成本層：融資成本、外資成本 (綠/酒紅 虛線)
                if (klineLayers.value.cost) {
                    klineSeries.push({ name: '融資成本', type: 'line', data: marginCost, smooth: true, showSymbol: false, lineStyle: { color: '#10b981', width: 1.2, type: 'dashed' } });
                    klineSeries.push({ name: '外資成本', type: 'line', data: foreignCost, smooth: true, showSymbol: false, lineStyle: { color: '#be123c', width: 1.2, type: 'dashed' } });
                }

                // 當日均價與 5/10/20/60/120 均價 MA 專屬模式
                if (klineLayers.value.pivot) {
                    klineSeries.push({
                        name: '均價線',
                        type: 'line',
                        data: vwapData,
                        smooth: true,
                        showSymbol: false,
                        lineStyle: { color: '#d946ef', width: 1.8, type: 'solid' }
                    });
                    klineSeries.push({
                        name: '5V',
                        type: 'line',
                        data: vma5Data,
                        smooth: true,
                        showSymbol: false,
                        lineStyle: { color: '#facc15', width: 1.2, type: 'solid' }
                    });
                    klineSeries.push({
                        name: '10V',
                        type: 'line',
                        data: vma10Data,
                        smooth: true,
                        showSymbol: false,
                        lineStyle: { color: '#38bdf8', width: 1.2, type: 'solid' }
                    });
                    klineSeries.push({
                        name: '20V',
                        type: 'line',
                        data: vma20Data,
                        smooth: true,
                        showSymbol: false,
                        lineStyle: { color: '#34d399', width: 1.2, type: 'solid' }
                    });
                    klineSeries.push({
                        name: '60V',
                        type: 'line',
                        data: vma60Data,
                        smooth: true,
                        showSymbol: false,
                        lineStyle: { color: '#fb923c', width: 1.2, type: 'solid' }
                    });
                    klineSeries.push({
                        name: '120V',
                        type: 'line',
                        data: vma120Data,
                        smooth: true,
                        showSymbol: false,
                        lineStyle: { color: '#818cf8', width: 1.2, type: 'solid' }
                    });
                }

                chart.setOption({
                    animation: false,
                    grid: commonGrid,
                    tooltip: commonTooltip,
                    xAxis: commonXAxis,
                    yAxis: commonYAxis,
                    series: klineSeries
                });
                chartInstances.kline = chart;
            }

            // 2. MACD / OSC (DIF 亮黃, MACD_S 亮藍)
            const elMacd = document.getElementById('chart-macd');
            if (elMacd) {
                const chart = echarts.init(elMacd, null, { renderer: 'canvas', devicePixelRatio: Math.max(window.devicePixelRatio || 1, 2) });
                chart.setOption({
                    animation: false,
                    grid: commonGrid,
                    tooltip: commonTooltip,
                    xAxis: { ...commonXAxis, axisLabel: { show: false } },
                    yAxis: commonYAxis,
                    series: [
                        { name: 'OSC', type: 'bar', data: osc, barWidth: '60%' },
                        { name: 'DIF', type: 'line', data: dif, smooth: true, showSymbol: false, lineStyle: { color: '#eab308', width: 1.5 } },
                        { name: 'MACD_S', type: 'line', data: macdS, smooth: true, showSymbol: false, lineStyle: { color: '#38bdf8', width: 1.5 } }
                    ]
                });
                chartInstances.macd = chart;
            }

            // 3. KD 指標 (7, 3, 3) (7K 亮黃, 7D 亮藍)
            const elKd = document.getElementById('chart-kd');
            if (elKd) {
                const chart = echarts.init(elKd, null, { renderer: 'canvas', devicePixelRatio: Math.max(window.devicePixelRatio || 1, 2) });
                chart.setOption({
                    animation: false,
                    grid: commonGrid,
                    tooltip: commonTooltip,
                    xAxis: { ...commonXAxis, axisLabel: { show: false } },
                    yAxis: { ...commonYAxis, min: 0, max: 100 },
                    series: [
                        { name: '7K', type: 'line', data: kdK, smooth: true, showSymbol: false, lineStyle: { color: '#eab308', width: 1.5 } },
                        { name: '7D', type: 'line', data: kdD, smooth: true, showSymbol: false, lineStyle: { color: '#38bdf8', width: 1.5 },
                          markLine: {
                              symbol: 'none',
                              silent: true,
                              data: [
                                  { yAxis: 80, lineStyle: { color: '#ef4444', type: 'dashed' } },
                                  { yAxis: 20, lineStyle: { color: '#10b981', type: 'dashed' } }
                              ]
                          }
                        }
                    ]
                });
                chartInstances.kd = chart;
            }

            // 4. 成交量與融資餘額 (融資線 亮黃)
            const elVol = document.getElementById('chart-vol');
            if (elVol) {
                const chart = echarts.init(elVol, null, { renderer: 'canvas', devicePixelRatio: Math.max(window.devicePixelRatio || 1, 2) });
                chart.setOption({
                    animation: false,
                    grid: { ...commonGrid, right: 48, left: 10 },
                    tooltip: commonTooltip,
                    xAxis: { ...commonXAxis, axisLabel: { show: false } },
                    yAxis: [
                        { ...commonYAxis, position: 'right' },
                        { ...commonYAxis, position: 'left', show: false }
                    ],
                    series: [
                        { name: '成交量', type: 'bar', data: volumes, barWidth: '60%' },
                        { name: '融資餘額', type: 'line', data: marginBal, yAxisIndex: 1, smooth: true, showSymbol: false, lineStyle: { color: '#eab308', width: 1.5 } }
                    ]
                });
                chartInstances.vol = chart;
            }

            // 4B. 三大法人買賣超 (外資 亮藍, 投信 亮黃, 自營 亮紫)
            const elChip = document.getElementById('chart-chip');
            if (elChip) {
                const chart = echarts.init(elChip, null, { renderer: 'canvas', devicePixelRatio: Math.max(window.devicePixelRatio || 1, 2) });
                chart.setOption({
                    animation: false,
                    grid: commonGrid,
                    tooltip: commonTooltip,
                    xAxis: { ...commonXAxis, axisLabel: { show: false } },
                    yAxis: commonYAxis,
                    series: [
                        { name: '外資', type: 'bar', stack: 'chip', data: fb, itemStyle: { color: '#38bdf8' } },
                        { name: '投信', type: 'bar', stack: 'chip', data: sb, itemStyle: { color: '#eab308' } },
                        { name: '自營商', type: 'bar', stack: 'chip', data: db, itemStyle: { color: '#a855f7' } }
                    ]
                });
                chartInstances.chip = chart;
            }

            // 5. 🌟 全新「個人持股與買賣」指標圖 (多券商合併計算，買賣柱 + 庫存階梯面積圖)
            const elHolding = document.getElementById('chart-holding');
            if (elHolding) {
                const chart = echarts.init(elHolding, null, { renderer: 'canvas', devicePixelRatio: Math.max(window.devicePixelRatio || 1, 2) });
                const hasAnyTrade = Object.keys(tradesByDate).length > 0;
                chart.setOption({
                    animation: false,
                    grid: { ...commonGrid, right: 48, left: 10 },
                    tooltip: commonTooltip,
                    xAxis: { ...commonXAxis, axisLabel: { show: false } },
                    yAxis: [
                        { 
                            ...commonYAxis, 
                            position: 'right', 
                            name: '股數', 
                            scale: true,
                            min: (val) => val.min > 0 ? Math.max(0, Math.floor(val.min * 0.95)) : 0,
                            max: (val) => val.max > 0 ? Math.ceil(val.max * 1.05) : 10,
                            nameTextStyle: { color: bgText, fontSize: 9 },
                            axisLabel: { 
                                color: bgText, 
                                fontSize: 9, 
                                formatter: (val) => val >= 1000 ? (val / 1000) + '張' : val 
                            }
                        },
                        {
                            ...commonYAxis,
                            position: 'left',
                            show: false,
                            min: 0,
                            max: (val) => Math.max(10, Math.ceil((val.max || 0) * 2.5))
                        }
                    ],
                    series: [
                        {
                            name: '在庫庫存',
                            type: 'line',
                            yAxisIndex: 0,
                            smooth: true, // 🌟 像圖 4 融資黃線一樣優雅平滑！
                            showSymbol: false,
                            data: holdingData,
                            lineStyle: { color: '#818cf8', width: 2 },
                            areaStyle: {
                                color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                                    { offset: 0, color: 'rgba(129, 140, 248, 0.45)' },
                                    { offset: 1, color: 'rgba(129, 140, 248, 0.05)' }
                                ])
                            }
                        },
                        {
                            name: '買進股數',
                            type: 'bar',
                            yAxisIndex: 1,
                            data: buySharesData,
                            barWidth: '60%',
                            barGap: '-100%', // 🌟 100% 絕對置中對齊垂直刻度虛線！
                            itemStyle: { color: '#ef4444' }
                        },
                        {
                            name: '賣出股數',
                            type: 'bar',
                            yAxisIndex: 1,
                            data: sellSharesData,
                            barWidth: '60%',
                            barGap: '-100%', // 🌟 100% 絕對置中對齊垂直刻度虛線！
                            itemStyle: { color: '#10b981' }
                        }
                    ],
                    graphic: !hasAnyTrade ? [
                        {
                            type: 'text',
                            left: 'center',
                            top: 'middle',
                            style: {
                                text: '尚無此個股交易紀錄 (可於持股區登錄買賣)',
                                fill: isDark ? '#475569' : '#94a3b8',
                                fontSize: 11,
                                fontFamily: 'sans-serif'
                            }
                        }
                    ] : []
                });
                chartInstances.holding = chart;
            }

            // 6. MTM / RSI / 威廉指標
            renderSubOscChart(rows);

            // ⚡ 建立多子圖十字準心連動與跑馬燈同步
            const activeCharts = Object.values(chartInstances).filter(Boolean);
            echarts.connect(activeCharts);

            // 綁定所有子圖之十字準心移動事件，確保滑動任意子圖皆能即時更新全看板 (輕量原生活動，絕不手動互打)
            const bindAxisPointerListener = (chartInstance) => {
                if (!chartInstance) return;
                chartInstance.on('updateAxisPointer', (event) => {
                    if (!isCrosshairEnabled.value || isCrosshairSyncing) return; // 🌟 查價關閉或正在同步中，立即阻斷次級連鎖！
                    let dataIndex = event.dataIndex;
                    if (dataIndex === undefined && event.axesInfo && event.axesInfo.length > 0) {
                        const xInfo = event.axesInfo.find(a => a.axisDim === 'x');
                        if (xInfo && xInfo.value !== undefined) dataIndex = xInfo.value;
                    }
                    if (dataIndex !== undefined && rows[dataIndex]) {
                        updateCrosshairValuesFromRow(rows[dataIndex], dataIndex > 0 ? rows[dataIndex - 1] : null);
                    }
                });
            };

            Object.values(chartInstances).forEach(c => bindAxisPointerListener(c));

            // 🚀 主動雙重自適應尺寸校準，徹底消除初次開啟空白
            Vue.nextTick(() => {
                resizeAllStockCharts();
                resetCrosshairToLatest(); // 🌟 彈窗剛開啟時立即鎖定最新當日，同步圖 5 與全看板指標
                setTimeout(() => {
                    resizeAllStockCharts();
                    resetCrosshairToLatest();
                }, 80);
            });
        };

        // 渲染圖 6 動能與擺盪指標 (快線 亮黃 #eab308, 慢線 亮藍 #38bdf8)
        const renderSubOscChart = (rows) => {
            const elMtm = document.getElementById('chart-mtm');
            if (!elMtm || !rows || rows.length === 0) return;

            if (chartInstances.mtm) {
                try { chartInstances.mtm.dispose(); } catch(e) {}
            }

            const chart = echarts.init(elMtm, null, { renderer: 'canvas', devicePixelRatio: Math.max(window.devicePixelRatio || 1, 2) });
            const isDark = theme.value === 'dark';
            const bgText = isDark ? '#94a3b8' : '#475569';
            const gridBorder = isDark ? '#334155' : '#cbd5e1';
            const splitColor = isDark ? 'rgba(51, 65, 85, 0.4)' : 'rgba(203, 213, 225, 0.6)';

            const dates = rows.map(r => String(r[0]).length === 8 ? `${String(r[0]).slice(4,6)}/${String(r[0]).slice(6,8)}` : String(r[0]));
            const commonGrid = { left: 10, right: 48, top: 25, bottom: 20, containLabel: false };
            const commonXAxis = {
                type: 'category',
                data: dates,
                axisLine: { lineStyle: { color: gridBorder } },
                axisLabel: { color: bgText, fontSize: 10 },
                axisTick: { show: false }
            };
            const commonYAxis = {
                position: 'right',
                scale: true,
                axisLine: { show: true, lineStyle: { color: gridBorder } },
                axisLabel: { color: bgText, fontSize: 9 },
                splitLine: { lineStyle: { color: splitColor, type: 'dashed' } }
            };

            let seriesData = [];
            let yAxisConfig = { ...commonYAxis };

            if (subOscTab.value === '青紅燈') {
                // 🔥 熱力青紅燈 (7 大信號：MTM金, OSC縮, K趨, DIF趨, KD金, MACD金, RSI12)
                // Y 軸由下至上排列: RSI12, MACD金, KD金, DIF趨, K趨, OSC縮, MTM金 (畫面上由上至下依序為 MTM金 ~ RSI12，100% 對齊卡片順序)
                const yLabels = ['RSI12', 'MACD金', 'KD金', 'DIF趨', 'K趨', 'OSC縮', 'MTM金'];
                calcHistoricalPulses(rows);
                const heatData = [];
                for (let i = 0; i < rows.length; i++) {
                    const r = rows[i];
                    const prevR = i > 0 ? rows[i - 1] : null;

                    const mtmVal = (Number(r[21]) > Number(r[22])) ? 1 : -1;
                    const oscVal = r._oscPulse !== undefined ? r._oscPulse : (prevR ? (Number(r[13]) > Number(prevR[13]) ? 1 : (Number(r[13]) < Number(prevR[13]) ? -1 : (prevR._oscPulse !== undefined ? prevR._oscPulse : -1))) : (Number(r[13]) >= 0 ? 1 : -1));
                    const kVal = prevR ? (Number(r[14]) > Number(prevR[14]) ? 1 : -1) : 1;
                    const difVal = prevR ? (Number(r[11]) > Number(prevR[11]) ? 1 : -1) : 1;
                    const kdVal = (Number(r[14]) > Number(r[15])) ? 1 : -1;
                    const macdVal = (Number(r[11]) > Number(r[12])) ? 1 : -1;
                    const rsi12Val = r._rsi12Pulse !== undefined ? r._rsi12Pulse : (Number(r[24]) <= 30 ? 1 : 0);

                    // index 0: RSI12, 1: MACD金, 2: KD金, 3: DIF趨, 4: K趨, 5: OSC縮, 6: MTM金
                    const vals = [rsi12Val, macdVal, kdVal, difVal, kVal, oscVal, mtmVal];
                    for (let yIdx = 0; yIdx < 7; yIdx++) {
                        const v = vals[yIdx];
                        heatData.push({
                            value: [i, yIdx, v],
                            itemStyle: {
                                color: v === 1 ? '#ef4444' : (v === -1 ? '#10b981' : '#64748b'),
                                borderColor: isDark ? '#0f172a' : '#ffffff',
                                borderWidth: 0.8
                            }
                        });
                    }
                }

                yAxisConfig = {
                    type: 'category',
                    data: yLabels,
                    position: 'right',
                    axisLine: { show: true, lineStyle: { color: gridBorder } },
                    axisLabel: { color: bgText, fontSize: 9, margin: 4 },
                    splitLine: { show: false }
                };

                seriesData = [
                    {
                        name: '熱力青紅燈',
                        type: 'heatmap',
                        data: heatData,
                        label: { show: false },
                        emphasis: {
                            itemStyle: {
                                shadowBlur: 4,
                                shadowColor: 'rgba(0, 0, 0, 0.5)'
                            }
                        }
                    }
                ];
            } else if (subOscTab.value === 'MTM') {
                const mtm = rows.map(r => r[21]);
                const mtmMa = rows.map(r => r[22]);
                seriesData = [
                    { name: 'MTM3', type: 'line', data: mtm, smooth: true, showSymbol: false, lineStyle: { color: '#eab308', width: 1.5 } },
                    { name: 'MTM_MA2', type: 'line', data: mtmMa, smooth: true, showSymbol: false, lineStyle: { color: '#38bdf8', width: 1.5 } }
                ];
            } else if (subOscTab.value === 'RSI') {
                const rsi4 = rows.map(r => r[23]);
                const rsi12 = rows.map(r => r[24]);
                yAxisConfig.min = 0;
                yAxisConfig.max = 100;
                seriesData = [
                    { name: 'RSI4', type: 'line', data: rsi4, smooth: true, showSymbol: false, lineStyle: { color: '#eab308', width: 1.5 } },
                    { name: 'RSI12', type: 'line', data: rsi12, smooth: true, showSymbol: false, lineStyle: { color: '#38bdf8', width: 1.5 },
                      markLine: {
                          symbol: 'none',
                          silent: true,
                          data: [{ yAxis: 80, lineStyle: { color: '#ef4444', type: 'dashed' } }, { yAxis: 20, lineStyle: { color: '#10b981', type: 'dashed' } }]
                      }
                    }
                ];
            } else if (subOscTab.value === 'WR') {
                const wr3 = rows.map(r => r[25]);
                const wr50 = rows.map(r => r[26]);
                yAxisConfig.min = -100;
                yAxisConfig.max = 0;
                seriesData = [
                    { name: 'WR3', type: 'line', data: wr3, smooth: true, showSymbol: false, lineStyle: { color: '#eab308', width: 1.5 } },
                    { name: 'WR50', type: 'line', data: wr50, smooth: true, showSymbol: false, lineStyle: { color: '#38bdf8', width: 1.5 },
                      markLine: {
                          symbol: 'none',
                          silent: true,
                          data: [{ yAxis: -20, lineStyle: { color: '#ef4444', type: 'dashed' } }, { yAxis: -80, lineStyle: { color: '#10b981', type: 'dashed' } }]
                      }
                    }
                ];
            } else if (subOscTab.value === 'CLV') {
                yAxisConfig.min = -1.0;
                yAxisConfig.max = 1.0;
                const clvBars = rows.map(r => {
                    const h = Number(r[2]), l = Number(r[3]), c = Number(r[4]);
                    const diff = h - l;
                    const val = diff > 0 ? ((2 * c - h - l) / diff) : 0;
                    const rounded = Number(val.toFixed(2));
                    return {
                        value: rounded,
                        itemStyle: {
                            color: rounded >= 0 ? '#ef4444' : '#10b981'
                        }
                    };
                });
                seriesData = [
                    {
                        name: 'CLV動能',
                        type: 'bar',
                        data: clvBars,
                        barWidth: '60%',
                        markLine: {
                            symbol: 'none',
                            silent: true,
                            data: [
                                { yAxis: 0, lineStyle: { color: '#94a3b8', type: 'solid', width: 1 } },
                                { yAxis: 0.15, lineStyle: { color: 'rgba(239, 68, 68, 0.5)', type: 'dashed' } },
                                { yAxis: -0.15, lineStyle: { color: 'rgba(16, 185, 129, 0.5)', type: 'dashed' } }
                            ]
                        }
                    }
                ];
            }

            chart.setOption({
                animation: false,
                grid: commonGrid,
                tooltip: {
                    show: isCrosshairEnabled.value,
                    trigger: isCrosshairEnabled.value ? 'axis' : 'none',
                    axisPointer: {
                        show: isCrosshairEnabled.value,
                        type: isCrosshairEnabled.value ? 'cross' : 'none',
                        lineStyle: { color: '#38bdf8', type: 'dashed', width: 1 }
                    },
                    showContent: false
                },
                xAxis: commonXAxis,
                yAxis: yAxisConfig,
                series: seriesData
            }, true);
            chartInstances.mtm = chart;

            // 綁定圖 6 自身的十字準心事件 (非青紅燈時如 MTM/RSI/WR/CLV 正常接收)
            chart.on('updateAxisPointer', (event) => {
                if (!isCrosshairEnabled.value || isCrosshairSyncing) return;
                let dataIndex = event.dataIndex;
                if (dataIndex === undefined && event.axesInfo && event.axesInfo.length > 0) {
                    const xInfo = event.axesInfo.find(a => a.axisDim === 'x');
                    if (xInfo && xInfo.value !== undefined) dataIndex = xInfo.value;
                }
                if (dataIndex !== undefined && rows[dataIndex]) {
                    updateCrosshairValuesFromRow(rows[dataIndex], dataIndex > 0 ? rows[dataIndex - 1] : null);
                }
            });

            // 🔥 專屬針對青紅燈 Heatmap：僅於青紅燈模式綁定具名 handler，絕不呼叫無差別 zr.off('mousemove') 以免誤殺 ECharts 原生查價十字線！
            const zr = chart.getZr();
            if (zr && subOscTab.value === '青紅燈') {
                const onHeatmapMouseMove = (params) => {
                    if (!isCrosshairEnabled.value || isCrosshairSyncing) return;
                    if (subOscTab.value !== '青紅燈') return; // 非青紅燈時交由 ECharts 原生處理

                    if (crosshairRafId) cancelAnimationFrame(crosshairRafId);
                    crosshairRafId = requestAnimationFrame(() => {
                        if (isCrosshairSyncing) return;
                        const pointInPixel = [params.offsetX, params.offsetY];
                        if (chart.containPixel('grid', pointInPixel)) {
                            const pointInGrid = chart.convertFromPixel({ seriesIndex: 0 }, pointInPixel);
                            if (pointInGrid && pointInGrid[0] !== undefined) {
                                const idx = Math.max(0, Math.min(rows.length - 1, Math.round(pointInGrid[0])));
                                if (rows[idx]) {
                                    isCrosshairSyncing = true;
                                    try {
                                        updateCrosshairValuesFromRow(rows[idx], idx > 0 ? rows[idx - 1] : null);
                                        // 🌟 單向派發給其他 5 圖，因 isCrosshairSyncing = true 絕不會反向觸發！
                                        Object.entries(chartInstances).forEach(([k, c]) => {
                                            if (c && k !== 'mtm' && typeof c.dispatchAction === 'function') {
                                                try {
                                                    c.dispatchAction({
                                                        type: 'showTip',
                                                        dataIndex: idx,
                                                        seriesIndex: 0
                                                    });
                                                } catch(e) {}
                                            }
                                        });
                                    } finally {
                                        setTimeout(() => { isCrosshairSyncing = false; }, 0);
                                    }
                                }
                            }
                        }
                    });
                };
                zr.on('mousemove', onHeatmapMouseMove);
            }

            const activeCharts = Object.values(chartInstances).filter(Boolean);
            const prevGroup = activeCharts.find(c => c && c.group)?.group;
            if (prevGroup) {
                try { echarts.disconnect(prevGroup); } catch(e) {}
            }
            echarts.connect(activeCharts);
        };

        // 打開技術指標彈窗
        const openStockChartModal = (stock) => {
            if (!stock) return;

            // 📍 移動查價狀態：每次進入走勢圖預設開啟 (ON)，即刻就緒查價
            isCrosshairEnabled.value = true;

            // 📌 走勢打開時的釘選狀態判斷：
            // 若彈窗原本是關閉狀態 (外部首次點開)，預設為未釘選
            // 若彈窗原本已處於開啟狀態 (在走勢內點上一檔/下一檔或手勢切換)，則維持 user 最後的樣子不動！
            if (!showStockChartModal.value) {
                isKlinePinned.value = false;
                localStorage.setItem('sentinel_pin_kline', 'false');

                // 🌟 走勢打開，圖 1 預設顯示 MA + 布林
                klineLayers.value = { ma: true, bollinger: true, cost: false, pivot: false };
                localStorage.setItem('sentinel_kline_layers', JSON.stringify(klineLayers.value));
            }

            activeChartStock.value = { ...stock };
            chartOrientation.value = appLayout.value === 'wide' ? 'landscape' : 'portrait';
            // 直 預設顯示 20 日圖，橫 預設顯示 60 日圖
            chartDaysCount.value = (chartOrientation.value === 'landscape') ? 60 : 20;
            localStorage.setItem('sentinel_chart_days', chartDaysCount.value);
            showStockChartModal.value = true;
            renderAllStockCharts(stock.code, chartDaysCount.value);
            // 雙重校準保險
            setTimeout(() => {
                resizeAllStockCharts();
            }, 120);
        };

        // 關閉技術指標彈窗
        const closeStockChartModal = () => {
            showStockChartModal.value = false;
            destroyAllChartInstances();
        };

        // ─── 走勢圖個股循環切換模組 (以當前 Tab/篩選後的 currentFilteredStocks 為基準) ───
        const currentChartStockIndex = computed(() => {
            const list = currentFilteredStocks.value;
            if (!list || list.length === 0 || !activeChartStock.value) return -1;
            const curCode = String(activeChartStock.value.code || '').trim();
            const curBroker = String(activeChartStock.value.broker || '').trim();
            const curUid = activeChartStock.value.uid;
            let idx = list.findIndex(s => (curUid && s.uid === curUid) || (s.code === curCode && s.broker === curBroker));
            if (idx === -1) {
                idx = list.findIndex(s => s.code === curCode);
            }
            return idx;
        });

        const prevChartStock = computed(() => {
            const list = currentFilteredStocks.value;
            if (!list || list.length === 0) return null;
            const idx = currentChartStockIndex.value;
            if (idx === -1) return list[list.length - 1];
            const prevIdx = (idx - 1 + list.length) % list.length;
            return list[prevIdx];
        });

        const nextChartStock = computed(() => {
            const list = currentFilteredStocks.value;
            if (!list || list.length === 0) return null;
            const idx = currentChartStockIndex.value;
            if (idx === -1) return list[0];
            const nextIdx = (idx + 1) % list.length;
            return list[nextIdx];
        });

        const switchToAdjacentChartStock = (dir) => {
            const list = currentFilteredStocks.value;
            if (!list || list.length === 0) return;
            const targetStock = dir < 0 ? prevChartStock.value : nextChartStock.value;
            if (targetStock) {
                openStockChartModal(targetStock);
            }
        };

        // ─── 走勢圖觸控手勢滑動切換模組 (左右 Swipe 切換上一檔 / 下一檔) ───
        let chartTouchStartX = 0;
        let chartTouchStartY = 0;

        const handleChartTouchStart = (e) => {
            if (!e.touches || e.touches.length === 0) return;
            chartTouchStartX = e.touches[0].clientX;
            chartTouchStartY = e.touches[0].clientY;
        };

        const handleChartTouchEnd = (e) => {
            if (!e.changedTouches || e.changedTouches.length === 0) return;
            const endX = e.changedTouches[0].clientX;
            const endY = e.changedTouches[0].clientY;
            const diffX = endX - chartTouchStartX;
            const diffY = endY - chartTouchStartY;

            // 水平滑動距離大於 45px，且水平位移明顯大於垂直位移 (杜絕干擾垂直滾動)
            if (Math.abs(diffX) > 45 && Math.abs(diffX) > Math.abs(diffY) * 1.4) {
                if (diffX < 0) {
                    // 向左滑動 ➔ 下一檔
                    switchToAdjacentChartStock(1);
                } else {
                    // 向右滑動 ➔ 上一檔
                    switchToAdjacentChartStock(-1);
                }
            }
        };

        // 切換期間天數 (20 / 40 / 60)
        const changeChartDays = (days) => {
            chartDaysCount.value = days;
            localStorage.setItem('sentinel_chart_days', days);
            if (activeChartStock.value && activeChartStock.value.code) {
                renderAllStockCharts(activeChartStock.value.code, days);
            }
        };

        // 切換動能副圖 Tab (青紅燈 / MTM / RSI / WR)
        const changeSubOscTab = (tab) => {
            subOscTab.value = tab;
            if (stockHistoryCache && activeChartStock.value && activeChartStock.value.code) {
                const rawCode = String(activeChartStock.value.code).trim();
                const rawRows = stockHistoryCache[rawCode] || stockHistoryCache[rawCode.padStart(4, '0')] || [];
                calcHistoricalPulses(rawRows);
                const rows = rawRows.slice(-chartDaysCount.value);
                renderSubOscChart(rows);
                if (rows.length > 0) {
                    updateCrosshairValuesFromRow(rows[rows.length - 1], rows.length > 1 ? rows[rows.length - 2] : null);
                }
            }
        };

        // 📱/🖥️ 圖表直式與橫式版面切換 (預設直式 portrait)
        const chartOrientation = ref(localStorage.getItem('sentinel_chart_orientation') || 'portrait');
        // 🌟 獨立記憶橫式下的單/雙欄偏好 (預設為雙欄 double)
        const landscapeChartLayoutMode = ref(localStorage.getItem('sentinel_landscape_layout_mode') || 'double');
        // 當前實際生效的排版 (若為直式則強制單欄，若為橫式則精確採用橫式偏好)
        const chartLayoutMode = ref(chartOrientation.value === 'portrait' ? 'single' : landscapeChartLayoutMode.value);

        const toggleChartLayoutMode = () => {
            if (chartOrientation.value === 'portrait') return; // 🌟 直式模式僅支援單欄，不支援雙欄
            landscapeChartLayoutMode.value = landscapeChartLayoutMode.value === 'single' ? 'double' : 'single';
            localStorage.setItem('sentinel_landscape_layout_mode', landscapeChartLayoutMode.value);
            chartLayoutMode.value = landscapeChartLayoutMode.value;
            const elKline = document.getElementById('chart-kline');
            if (elKline) {
                if (chartLayoutMode.value === 'double') {
                    elKline.style.height = '';
                } else {
                    elKline.style.height = (isKlinePinned.value ? 184 : 336) + 'px';
                }
            }
            // 🌟 核心終極防護：切換單/雙欄時直接銷毀重建實例，徹底根除 ECharts 內部私有 _height 數值鎖死殘留！
            if (activeChartStock.value && activeChartStock.value.code) {
                renderAllStockCharts(activeChartStock.value.code, chartDaysCount.value);
            } else {
                Vue.nextTick(() => {
                    resizeAllStockCharts();
                });
            }
        };

                const resizeAllStockCharts = () => {
            if (!showStockChartModal.value) return;
            const isDouble = chartLayoutMode.value === 'double';
            const elKline = document.getElementById('chart-kline');
            if (elKline) {
                if (isDouble) {
                    elKline.style.height = '';
                } else {
                    const klineTargetHeight = isKlinePinned.value ? 184 : 336;
                    elKline.style.height = klineTargetHeight + 'px';
                }
            }
            Object.entries(chartInstances).forEach(([k, chart]) => {
                if (chart && typeof chart.resize === 'function') {
                    if (isDouble) {
                        // 🌟 雙欄滿版自適應模式：傳入 auto 徹底覆蓋 ECharts 內部私有 _height 快取！
                        chart.resize({ width: 'auto', height: 'auto' });
                    } else if (k === 'kline') {
                        const klineTargetHeight = isKlinePinned.value ? 184 : 336;
                        chart.resize({ height: klineTargetHeight });
                    } else {
                        chart.resize({ height: 144 });
                    }
                }
            });
        };

        const toggleChartOrientation = () => {
            chartOrientation.value = chartOrientation.value === 'portrait' ? 'landscape' : 'portrait';
            // 直 預設顯示 20 日圖，橫 預設顯示 60 日圖
            chartDaysCount.value = (chartOrientation.value === 'landscape') ? 60 : 20;
            // 🌟 直式強制單欄；切回橫式時完美還原使用者的橫式偏好 (如雙欄)！
            if (chartOrientation.value === 'portrait') {
                chartLayoutMode.value = 'single';
            } else {
                chartLayoutMode.value = landscapeChartLayoutMode.value;
            }
            localStorage.setItem('sentinel_chart_orientation', chartOrientation.value);
            localStorage.setItem('sentinel_chart_days', chartDaysCount.value);
            if (activeChartStock.value && activeChartStock.value.code) {
                renderAllStockCharts(activeChartStock.value.code, chartDaysCount.value);
            }
            Vue.nextTick(() => {
                setTimeout(() => {
                    resizeAllStockCharts();
                }, 150);
            });
        };
        const defaultFeatures = ref([
            {
                name: '波段4信號(20日)',
                desc: '尚未共振 (0/4 項：近20日無漲停/跳空/4連陽/持續倍量)',
                emoji: '⚪',
                subLines: ['漲停:0次 │ 跳空:無 │ 連陽:最大0天 │ 倍量:0天']
            },
            { name: '連漲賣點預警', desc: '目前無連續急漲過熱訊號', emoji: '⚪' },
            { name: '均線趨勢', desc: '多頭排列 (MA5 > MA10 > MA20)', emoji: '🔴' },
            { name: '布林通道', desc: '布林突破 (壓縮蓄勢)', emoji: '🔴' },
            { name: '價量關係', desc: '價漲量縮 (量價背離/換手)', emoji: '🟡' },
            { name: '月線乖離', desc: '溫和整理 (+2.81%)', emoji: '⚪' },
            { name: '量能狀態', desc: '量能平穩 (1.0倍)', emoji: '⚪' },
            { name: '法人動態', desc: '外資:多空拉鋸 │ 投信:不參與 │ 自營:多空拉鋸', emoji: '⚪' },
            { name: '籌碼沉澱', desc: '融資堆積 (融資連增 5 天)', emoji: '🟢' },
            { name: '籌碼吸籌比(5日)', desc: '法人加速出貨 🚨 (-62.2%)', emoji: '🟢' },
            { name: '法人買超加速度', desc: '買賣超力道平穩', emoji: '⚪' },
            { name: 'K線型態', desc: '無明顯型態', emoji: '⚪' },
            { 
                name: 'RSI12搶反彈與預估', 
                desc: '', 
                emoji: '⚪', 
                subLines: ['買點預測：目前股價強勢/橫盤，未滿足起跌條件', '賣點預估：目前無反彈賣信號'] 
            }
        ]);

        // ─── 🎯 波段 4 核心信號量化引擎 (近 20 日 K 線，100% 對齊後端 market_worker.py) ───
        const compute20DaySwingSignalFromRows = (rows) => {
            if (!Array.isArray(rows) || rows.length < 2) {
                return {
                    emoji: '⚪',
                    hit_count: 0,
                    desc: '資料天數不足，尚無法評估近20日波段4信號',
                    sub: '漲停:0次 │ 跳空:無 │ 連陽:0天 │ 倍量:0天'
                };
            }
            const getRowVals = (r) => {
                if (Array.isArray(r)) {
                    return { o: Number(r[1]) || 0, h: Number(r[2]) || 0, l: Number(r[3]) || 0, c: Number(r[4]) || 0, v: Number(r[5]) || 0 };
                }
                return { o: Number(r.open) || 0, h: Number(r.high) || 0, l: Number(r.low) || 0, c: Number(r.close) || 0, v: Number(r.volume) || 0 };
            };
            const parsed = rows.map(getRowVals);
            const nTotal = parsed.length;
            const windowLen = Math.min(20, nTotal);
            const startIdx = nTotal - windowLen;

            // 基準均量：近 20 日之前最多 20 日均量
            const baseSlice = parsed.slice(Math.max(0, startIdx - 20), startIdx);
            let baseVol = 0;
            if (baseSlice.length >= 3) {
                baseVol = baseSlice.reduce((s, x) => s + x.v, 0) / baseSlice.length;
            }
            if (!(baseVol > 0)) {
                const posVols = parsed.map(x => x.v).filter(v => v > 0);
                baseVol = posVols.length > 0 ? (posVols.reduce((s, v) => s + v, 0) / posVols.length) : 0;
            }

            let limitUpCnt = 0;
            let lastLimitAgo = null;
            let gapCnt = 0;
            let unfilledGapCnt = 0;
            let maxYang = 0;
            let curYang = 0;
            let doubleVolCnt = 0;
            let maxVolRatio = 0;
            let curConsec15x = 0;
            let maxConsec15x = 0;

            for (let i = startIdx; i < nTotal; i++) {
                const { o, h, l, c, v } = parsed[i];
                // 1. 近期漲停 (>= 9.5%)
                if (i >= 1 && parsed[i - 1].c > 0) {
                    const pct = (c - parsed[i - 1].c) / parsed[i - 1].c;
                    if (pct >= 0.095) {
                        limitUpCnt++;
                        lastLimitAgo = (nTotal - 1) - i;
                    }
                }
                // 2. 向上跳空缺口 (low > prev_high)
                if (i >= 1 && parsed[i - 1].h > 0 && l > parsed[i - 1].h) {
                    gapCnt++;
                    let laterMinLow = l;
                    for (let j = i; j < nTotal; j++) {
                        if (parsed[j].l < laterMinLow) laterMinLow = parsed[j].l;
                    }
                    if (laterMinLow > parsed[i - 1].h) unfilledGapCnt++;
                }
                // 3. 連續陽線 (close > open)
                if (c > o) {
                    curYang++;
                    if (curYang > maxYang) maxYang = curYang;
                } else {
                    curYang = 0;
                }
                // 4. 持續放倍量
                if (baseVol > 0 && v > 0) {
                    const ratio = v / baseVol;
                    if (ratio > maxVolRatio) maxVolRatio = ratio;
                    if (ratio >= 2.0) doubleVolCnt++;
                    if (ratio >= 1.5) {
                        curConsec15x++;
                        if (curConsec15x > maxConsec15x) maxConsec15x = curConsec15x;
                    } else {
                        curConsec15x = 0;
                    }
                }
            }

            const hitLabels = [];
            if (limitUpCnt >= 1) hitLabels.push('漲停');
            if (unfilledGapCnt > 0) hitLabels.push('跳空未補');
            if (maxYang >= 4) hitLabels.push(`${maxYang}連陽`);
            if (doubleVolCnt >= 2 || (doubleVolCnt >= 1 && maxConsec15x >= 2)) hitLabels.push('持續倍量');

            const hitCnt = hitLabels.length;
            let emoji = '⚪';
            let desc = '尚未共振 (0/4 項：近20日無漲停/跳空/4連陽/持續倍量)';
            if (hitCnt >= 3) {
                emoji = '🔴';
                desc = `強勢共振 (命中 ${hitCnt}/4 項：${hitLabels.join('、')})`;
            } else if (hitCnt >= 1) {
                emoji = '🟡';
                desc = `局部表態 (命中 ${hitCnt}/4 項：${hitLabels.join('、')})`;
            }

            const limitSub = `漲停:${limitUpCnt}次` + (limitUpCnt > 0 ? `(${lastLimitAgo === 0 ? '今日' : `${lastLimitAgo}天前`})` : '');
            const gapSub = '跳空:' + (unfilledGapCnt > 0 ? `未補(${unfilledGapCnt}次)` : (gapCnt > 0 ? '已回補' : '無'));
            const yangSub = `連陽:最大${maxYang}天`;
            const volSub = baseVol > 0
                ? ((doubleVolCnt === 1 && maxConsec15x >= 2) ? `倍量:1天+連放(最大${maxVolRatio.toFixed(1)}倍)` : `倍量:${doubleVolCnt}天(最大${maxVolRatio.toFixed(1)}倍)`)
                : '倍量:無基準';

            return {
                emoji,
                hit_count: hitCnt,
                desc,
                sub: `${limitSub} │ ${gapSub} │ ${yangSub} │ ${volSub}`
            };
        };

        // ─── 🔥 連漲過熱與賣點預警引擎 (寬鬆版連漲天數 + 高檔位階濾網 + 3日急拉 / 第6與第9天高點回跌轉折) ───
        const computeRallySellWarningFromRows = (rows, stockCode = '', highMetricsOpt = null) => {
            if (!Array.isArray(rows) || rows.length < 3) {
                return { emoji: '⚪', desc: '資料天數不足，尚無法評估連漲賣點預警' };
            }
            const parsed = rows.map((r) => {
                if (Array.isArray(r)) {
                    return { o: Number(r[1]) || 0, h: Number(r[2]) || 0, l: Number(r[3]) || 0, c: Number(r[4]) || 0, v: Number(r[5]) || 0, raw: r };
                }
                return { o: Number(r.open) || 0, h: Number(r.high) || 0, l: Number(r.low) || 0, c: Number(r.close) || 0, v: Number(r.volume) || 0, raw: r };
            });
            const nTotal = parsed.length;

            // 寬鬆版連漲計數：收漲 OR (單日跌幅 <= 1.0% 且 未破前日最低點)
            const calcStreakAt = (endIdx) => {
                let streakDays = 0;
                let baseClose = parsed[endIdx].c;
                for (let i = endIdx; i >= 1; i--) {
                    const cur = parsed[i];
                    const prev = parsed[i - 1];
                    if (!(cur.c > 0 && prev.c > 0)) break;
                    const dayPct = ((cur.c - prev.c) / prev.c) * 100;
                    const isUpOrTightHold = (cur.c >= prev.c) || (dayPct >= -1.0 && cur.l >= prev.l);
                    if (!isUpOrTightHold) break;
                    streakDays++;
                    baseClose = prev.c;
                }
                const cumPct = baseClose > 0 ? ((parsed[endIdx].c - baseClose) / baseClose) * 100 : 0;
                return { streakDays, cumPct };
            };

            const calcPct3dAt = (endIdx) => {
                if (endIdx < 3) return 0;
                const base = parsed[endIdx - 3].c;
                return base > 0 ? ((parsed[endIdx].c - base) / base) * 100 : 0;
            };

            const checkHighZoneAt = (idx, metricsOpt) => {
                const rowRaw = parsed[idx].raw || {};
                let kdK = (metricsOpt && typeof metricsOpt.kdK === 'number') ? metricsOpt.kdK : (typeof rowRaw.K === 'number' ? rowRaw.K : null);
                let rsi12 = (metricsOpt && typeof metricsOpt.rsi12 === 'number') ? metricsOpt.rsi12 : (typeof rowRaw.RSI12 === 'number' ? rowRaw.RSI12 : null);
                let bbMid = (metricsOpt && typeof metricsOpt.bbMid === 'number') ? metricsOpt.bbMid : (typeof rowRaw.BB_Mid === 'number' ? rowRaw.BB_Mid : null);
                let bbU = (metricsOpt && typeof metricsOpt.bbU === 'number') ? metricsOpt.bbU : (typeof rowRaw.BB_U === 'number' ? rowRaw.BB_U : null);
                let bbL = (metricsOpt && typeof metricsOpt.bbL === 'number') ? metricsOpt.bbL : (typeof rowRaw.BB_L === 'number' ? rowRaw.BB_L : null);
                const c = parsed[idx].c;

                // 若無現成技術欄位，則依 K 線序列自行計算 20 日均線/布林與簡易 12 日 RSI
                if ((bbMid === null || bbU === null || bbL === null) && idx >= 19) {
                    const win20 = parsed.slice(idx - 19, idx + 1).map(x => x.c).filter(v => v > 0);
                    if (win20.length === 20) {
                        const mean = win20.reduce((a, b) => a + b, 0) / 20;
                        const variance = win20.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / 20;
                        const std = Math.sqrt(variance);
                        bbMid = mean;
                        bbU = mean + 2 * std;
                        bbL = mean - 2 * std;
                    }
                }
                if (rsi12 === null && idx >= 12) {
                    let gains = 0, losses = 0;
                    for (let j = idx - 11; j <= idx; j++) {
                        const diff = parsed[j].c - parsed[j - 1].c;
                        if (diff > 0) gains += diff;
                        else losses += Math.abs(diff);
                    }
                    const rs = losses === 0 ? 100 : (gains / losses);
                    rsi12 = losses === 0 ? 100 : (100 - (100 / (1 + rs)));
                }

                const pctB = (bbU !== null && bbL !== null && (bbU - bbL) > 0) ? ((c - bbL) / (bbU - bbL)) : null;
                const bias20 = (bbMid !== null && bbMid > 0) ? (((c - bbMid) / bbMid) * 100) : null;

                return Boolean(
                    (kdK !== null && kdK >= 75) ||
                    (rsi12 !== null && rsi12 >= 65) ||
                    (pctB !== null && pctB >= 0.85) ||
                    (bias20 !== null && bias20 >= 6.0)
                );
            };

            const sc = String(stockCode || '').trim();
            const isEtf = sc.startsWith('00');
            const surge3dThreshold = isEtf ? 3.5 : 9.0;

            // 1. 優先檢查「第 6 天 / 第 9 天或急拉次日高點回跌轉折」
            const prevIdx = nTotal - 2;
            const curIdx = nTotal - 1;
            const prevStreak = calcStreakAt(prevIdx);
            const prevPct3d = calcPct3dAt(prevIdx);
            const prevHighZone = checkHighZoneAt(prevIdx, null);
            const prevTriggered = prevHighZone && (prevStreak.streakDays >= 5 || (prevStreak.streakDays >= 3 && prevPct3d >= surge3dThreshold));

            const cur = parsed[curIdx];
            const prev = parsed[prevIdx];
            if (prevTriggered && cur.c > 0 && prev.c > 0) {
                const prev5Slice = parsed.slice(Math.max(0, curIdx - 5), curIdx);
                const prev5High = Math.max(...prev5Slice.map(x => x.h));
                const hitHighAndDrop = cur.h >= prev5High && cur.c < prev.c;
                const body = Math.abs(cur.c - cur.o);
                const upperShadow = cur.h - Math.max(cur.c, cur.o);
                const longUpperBlack = cur.c < cur.o && upperShadow >= Math.max(body, 0.01) * 1.5;
                const breakPrevLow = cur.c < prev.l;

                if (hitHighAndDrop || longUpperBlack || breakPrevLow) {
                    const reasons = [];
                    if (hitHighAndDrop) reasons.push('創高收跌');
                    if (longUpperBlack) reasons.push('長上影線收黑');
                    if (breakPrevLow) reasons.push('跌破前日低點');
                    return {
                        emoji: '🟢',
                        desc: `高點回跌轉折 (前波連漲 ${prevStreak.streakDays} 天後第 ${prevStreak.streakDays + 1} 天${reasons.join('/')}，留意分批停利)`
                    };
                }
            }

            // 2. 評估當下連漲天數、累計漲幅與高檔時間窗警戒
            const curStreak = calcStreakAt(curIdx);
            const curPct3d = calcPct3dAt(curIdx);
            const curHighZone = checkHighZoneAt(curIdx, highMetricsOpt);
            const pctStr = `${curStreak.cumPct >= 0 ? '+' : ''}${curStreak.cumPct.toFixed(1)}%`;

            if (curHighZone && curStreak.streakDays >= 8) {
                return {
                    emoji: '🟡',
                    desc: `高檔連漲 ${curStreak.streakDays} 天 (${pctStr})，進入第 ${curStreak.streakDays + 1} 天極限轉折區（嚴防高點回跌）`
                };
            }
            if (curHighZone && curStreak.streakDays >= 5) {
                return {
                    emoji: '🟡',
                    desc: `高檔連漲 ${curStreak.streakDays} 天 (${pctStr})，進入第 ${curStreak.streakDays + 1} 天轉折警戒區（留意高點回跌）`
                };
            }
            if (curHighZone && curStreak.streakDays >= 3 && curPct3d >= surge3dThreshold) {
                return {
                    emoji: '🟡',
                    desc: `高檔急拉連漲 ${curStreak.streakDays} 天 (3日 +${curPct3d.toFixed(1)}%)，短線過熱留意獲利回吐`
                };
            }
            if (curStreak.streakDays >= 3) {
                return {
                    emoji: '⚪',
                    desc: `低檔連漲 ${curStreak.streakDays} 天 (${pctStr})，尚未達高檔過熱區（續抱觀察）`
                };
            }
            return { emoji: '⚪', desc: '目前無連續急漲過熱訊號' };
        };

        // ─── 核心個股資料庫清單 ───
        const stockList = ref([]);

        // ─── FIFO 批次庫存明細 ───
        const fifoInventory = ref([]);

        // ─── 最近交易紀錄 ───
        const recentTradeLogs = ref([]);

        // ─── 地端標準燈號轉換演算法 (100% 完整對齊 Stock_Sentinel.py format_strategy_text) ───
        const buildStrategyFeaturesFromDict = (stratDict, curPrice = 0, code = '') => {
            if (!stratDict || typeof stratDict !== 'object') return defaultFeatures.value;
            const features = [];

            // 1. 🎯 波段 4 核心信號組合特徵 (近 20 日 K 線，置頂第 1 順位；優先採用雲端大腦快照，若無或為舊版寬鬆快照則即時依嚴格版重算)
            let swing4Obj = (stratDict.swing_4sig_20d && typeof stratDict.swing_4sig_20d === 'object') ? stratDict.swing_4sig_20d : null;
            const isLegacyGapSnap = !!(swing4Obj && typeof swing4Obj.desc === 'string' && swing4Obj.desc.includes('向上跳空'));
            let recalcedFromHist = false;
            if ((!swing4Obj || isLegacyGapSnap) && code && typeof stockHistoryCache !== 'undefined' && stockHistoryCache) {
                const rawCode = String(code).trim();
                const histRows = stockHistoryCache[rawCode] || stockHistoryCache[rawCode.padStart(4, '0')] || [];
                if (histRows && histRows.length >= 2) {
                    swing4Obj = compute20DaySwingSignalFromRows(histRows);
                    recalcedFromHist = true;
                }
            }
            // 若開機時 stockHistoryCache 尚未載入，直接將舊快照 desc 中的「向上跳空」剔除並重算命中數與燈號
            if (isLegacyGapSnap && !recalcedFromHist && swing4Obj) {
                const m = String(swing4Obj.desc).match(/項：([^)）]+)/);
                const kept = m ? m[1].split('、').map(x => x.trim()).filter(x => x && x !== '向上跳空') : [];
                const cnt = kept.length;
                let newEmoji = '⚪';
                let newDesc = '尚未共振 (0/4 項：近20日無漲停/跳空/4連陽/持續倍量)';
                if (cnt >= 3) {
                    newEmoji = '🔴';
                    newDesc = `強勢共振 (命中 ${cnt}/4 項：${kept.join('、')})`;
                } else if (cnt >= 1) {
                    newEmoji = '🟡';
                    newDesc = `局部表態 (命中 ${cnt}/4 項：${kept.join('、')})`;
                }
                swing4Obj = { ...swing4Obj, emoji: newEmoji, hit_count: cnt, desc: newDesc };
            }
            if (swing4Obj && swing4Obj.sub && swing4Obj.desc && !String(swing4Obj.desc).includes('尚未共振') && String(swing4Obj.desc).includes('持續倍量') && String(swing4Obj.sub).includes('倍量:1天(最大')) {
                swing4Obj = { ...swing4Obj, sub: String(swing4Obj.sub).replace('倍量:1天(最大', '倍量:1天+連放(最大') };
            }
            if (swing4Obj && swing4Obj.desc) {
                features.push({
                    name: '波段4信號(20日)',
                    desc: swing4Obj.desc,
                    emoji: swing4Obj.emoji || '⚪',
                    subLines: swing4Obj.sub ? [swing4Obj.sub] : []
                });
            }

            // 1.2 🔥 連漲賣點預警 (寬鬆版連漲天數 + 高檔濾網 + 3日急拉 / 第6與第9天高點回跌轉折)
            let rallyWarnObj = (stratDict.rally_sell_warning && typeof stratDict.rally_sell_warning === 'object') ? stratDict.rally_sell_warning : null;
            if (!rallyWarnObj && code) {
                if (typeof stockHistoryCache !== 'undefined' && stockHistoryCache) {
                    const rawCode = String(code).trim();
                    const histRows = stockHistoryCache[rawCode] || stockHistoryCache[rawCode.padStart(4, '0')] || stockHistoryCache[rawCode.replace(/^0+/, '')] || [];
                    if (histRows && histRows.length >= 3) {
                        const rsi12Val = (stratDict.rsi_info && typeof stratDict.rsi_info.rsi12 === 'number') ? stratDict.rsi_info.rsi12 : null;
                        rallyWarnObj = computeRallySellWarningFromRows(histRows, rawCode, { rsi12: rsi12Val });
                    } else {
                        rallyWarnObj = { emoji: '⚪', desc: '資料天數不足，尚無法評估連漲賣點預警' };
                    }
                } else {
                    scheduleHistoryPreloadForRallyWarning();
                    rallyWarnObj = { emoji: '⚪', desc: '歷史 K 線載入計算中...' };
                }
            }
            if (rallyWarnObj && rallyWarnObj.desc) {
                features.push({
                    name: '連漲賣點預警',
                    desc: rallyWarnObj.desc,
                    emoji: rallyWarnObj.emoji || '⚪'
                });
            }

            // 1.5 均線趨勢 (多頭: 🔴, 空頭: 🟢, 整理/糾結: ⚪)
            const ma = String(stratDict.ma_align || '');
            let maEmoji = '⚪';
            if (ma.includes('多頭')) maEmoji = '🔴';
            else if (ma.includes('空頭')) maEmoji = '🟢';
            features.push({ name: '均線趨勢', desc: ma || '均線整理', emoji: maEmoji });

            // 2. 布林通道 (突破/多頭軌: 🔴, 空頭軌/跌破: 🟢, 其他: ⚪)
            const bb = String(stratDict.bb_desc || '');
            let bbEmoji = '⚪';
            if (bb.includes('突破') || bb.includes('多頭軌')) bbEmoji = '🔴';
            else if (bb.includes('空頭軌') || bb.includes('跌破')) bbEmoji = '🟢';
            features.push({ name: '布林通道', desc: bb || '布林常態軌', emoji: bbEmoji });

            // 3. 價量關係 (多頭攻擊/止跌: 🔴, 殺盤: 🟢, 背離/換手: 🟡, 溫和: ⚪)
            const pv = String(stratDict.pv_desc || '');
            let pvEmoji = '⚪';
            if (pv.includes('價漲量增') || pv.includes('多頭攻擊') || pv.includes('止跌')) pvEmoji = '🔴';
            else if (pv.includes('價跌量增') || pv.includes('殺盤')) pvEmoji = '🟢';
            else if (pv.includes('價漲量縮') || pv.includes('價平量增') || pv.includes('背離') || pv.includes('換手')) pvEmoji = '🟡';
            features.push({ name: '價量關係', desc: pv || '溫和量價', emoji: pvEmoji });

            // 4. 月線乖離 (超買過熱: 🔴, 超跌恐慌: 🟢, 溫和整理: ⚪)
            const bias = String(stratDict.bias_label || '');
            let biasEmoji = '⚪';
            if (bias.includes('超買') || bias.includes('過熱')) biasEmoji = '🔴';
            else if (bias.includes('超跌') || bias.includes('恐慌')) biasEmoji = '🟢';
            features.push({ name: '月線乖離', desc: bias || '溫和整理', emoji: biasEmoji });

            // 5. 量能狀態 (爆量發動: 🔴, 量能平穩: ⚪)
            const vol = String(stratDict.vol_status || '');
            let volEmoji = vol.includes('爆量') || vol.includes('放量') ? '🔴' : '⚪';
            features.push({ name: '量能狀態', desc: vol || '量能平穩', emoji: volEmoji });

            // 6. 法人動態 (連買: 🔴, 連賣: 🟢, 多空拉鋸: ⚪)
            const inst = String(stratDict.inst_synergy || '');
            let instEmoji = '⚪';
            if (inst.includes('外投同連買') || inst.includes('連買')) instEmoji = '🔴';
            else if (inst.includes('連賣')) instEmoji = '🟢';
            features.push({ name: '法人動態', desc: inst || '多空拉鋸', emoji: instEmoji });

            // 7. 籌碼沉澱 (籌碼沉澱/連減: 🔴, 融資堆積/連增: 🟢, 平穩: ⚪)
            const margin = String(stratDict.margin_status || '');
            let marginEmoji = '⚪';
            if (margin.includes('籌碼沉澱') || margin.includes('連減') || margin.includes('資減')) marginEmoji = '🔴';
            else if (margin.includes('融資堆積') || margin.includes('連增') || margin.includes('資增')) marginEmoji = '🟢';
            features.push({ name: '籌碼沉澱', desc: margin || '籌碼平穩', emoji: marginEmoji });

            // 8. 籌碼吸籌比(5日) (強力吸籌: 🔴, 偏空出貨: 🟢, 平穩: ⚪)
            const abs = String(stratDict.absorption_status || '');
            let absEmoji = '⚪';
            if (abs.includes('吸籌') && !abs.includes('出貨')) absEmoji = '🔴';
            else if (abs.includes('出貨')) absEmoji = '🟢';
            features.push({ name: '籌碼吸籌比(5日)', desc: abs || '吸籌力道平穩', emoji: absEmoji });

            // 9. 法人買超加速度 (加速買超: 🔴, 加速賣超: 🟢, 平穩: ⚪)
            const accel = String(stratDict.accel_status || '');
            let accelEmoji = '⚪';
            if (accel.includes('加速買超')) accelEmoji = '🔴';
            else if (accel.includes('加速賣超')) accelEmoji = '🟢';
            features.push({ name: '法人買超加速度', desc: accel || '力道平穩', emoji: accelEmoji });

            // 10. K線型態 (看漲: 🔴, 看跌: 🟢, 無明顯: ⚪)
            const kp = String(stratDict.k_pattern || '').replace(/[🔴🟢⚪🟡]/g, '').trim();
            let kpEmoji = '⚪';
            const bullishK = ['多頭吞噬', '晨星', '早晨', '紅棒', '突破', '紅三兵', '多頭', '貫穿', '槌子'];
            const bearishK = ['空頭吞噬', '烏鴉', '黑棒', '夜星', '黃昏', '空頭', '吊人', '流星', '烏雲'];
            if (bullishK.some(w => kp.includes(w))) kpEmoji = '🔴';
            else if (bearishK.some(w => kp.includes(w))) kpEmoji = '🟢';
            features.push({ name: 'K線型態', desc: kp || '無明顯型態', emoji: kpEmoji });

            // ─── 籌碼三維定位特徵 (優先讀取雲端大腦 chip_3d，若無則平滑 fallback 前端自算) ───
            if (stratDict.chip_3d && typeof stratDict.chip_3d === 'object') {
                const c3 = stratDict.chip_3d;
                if (c3.bias_cost_desc) {
                    features.push({
                        name: '成本乖離率',
                        desc: c3.bias_cost_desc,
                        emoji: c3.bias_cost_emoji || '⚪'
                    });
                }
                if (c3.pivot_desc) {
                    features.push({
                        name: '多空平衡點',
                        desc: c3.pivot_desc,
                        emoji: c3.pivot_emoji || '⚪'
                    });
                }
                if (c3.clv_desc) {
                    features.push({
                        name: '資金動能',
                        desc: c3.clv_desc,
                        emoji: c3.clv_emoji || '⚪'
                    });
                }
            } else {
                let oVal = 0, hVal = 0, lVal = 0, cVal = Number(curPrice) || 0;
                if (code && stockHistoryCache) {
                    const rawCode = String(code).trim();
                    const rows = stockHistoryCache[rawCode] || stockHistoryCache[rawCode.padStart(4, '0')] || [];
                    if (rows && rows.length > 0) {
                        const rLast = rows[rows.length - 1];
                        oVal = Number(rLast[1]) || 0;
                        hVal = Number(rLast[2]) || 0;
                        lVal = Number(rLast[3]) || 0;
                        if (!cVal) cVal = Number(rLast[4]) || 0;
                    }
                }
                if ((!hVal || !lVal) && window.currentMarketSnapshotData && code) {
                    const rawCode = String(code).trim();
                    const snap = currentMarketSnapshotData[rawCode] || currentMarketSnapshotData[rawCode.padStart(4, '0')];
                    if (snap) {
                        oVal = snap.o || oVal;
                        hVal = snap.h || hVal;
                        lVal = snap.l || lVal;
                        if (!cVal) cVal = snap.p || 0;
                    }
                }
                if (!hVal && cVal) hVal = cVal;
                if (!lVal && cVal) lVal = cVal;

                if (cVal > 0 && hVal > 0 && lVal > 0) {
                    // 11. 成本乖離率 (均價 vwap)
                    let vwap = (hVal + lVal + cVal) / 3;
                    const snapVwap = (window.currentMarketSnapshotData && code && window.currentMarketSnapshotData[code]) ? window.currentMarketSnapshotData[code].strat?.vwap : null;
                    if (snapVwap) {
                        vwap = Number(snapVwap);
                    } else if (activeChartStock.value && activeChartStock.value.vwap) {
                        vwap = Number(activeChartStock.value.vwap);
                    }
                    const biasCost = ((cVal - vwap) / vwap) * 100;
                    const biasSign = biasCost > 0 ? '+' : '';
                    let biasCostEmoji = '⚪';
                    let biasCostComment = '貼近成本線整理';
                    if (biasCost >= 0.3) {
                        biasCostEmoji = '🔴';
                        biasCostComment = '買方未套牢';
                    } else if (biasCost <= -0.3) {
                        biasCostEmoji = '🟢';
                        biasCostComment = '追價籌碼套牢';
                    }
                    features.push({
                        name: '成本乖離率',
                        desc: `均價 $${vwap.toFixed(2)} (乖離率 ${biasSign}${biasCost.toFixed(2)}%，${biasCostComment})`,
                        emoji: biasCostEmoji
                    });

                    // 12. 多空平衡點 (Pivot: (H+L+C)/3)
                    const pivot = (hVal + lVal + cVal) / 3;
                    let pivotEmoji = '⚪';
                    let pivotComment = `收盤 $${cVal.toFixed(2)} 恰平分水嶺`;
                    if (cVal >= pivot + 0.01) {
                        pivotEmoji = '🔴';
                        pivotComment = `收盤 $${cVal.toFixed(2)} 守穩平衡線`;
                    } else if (cVal <= pivot - 0.01) {
                        pivotEmoji = '🟢';
                        pivotComment = `收盤 $${cVal.toFixed(2)} 跌破平衡線`;
                    }
                    features.push({
                        name: '多空平衡點',
                        desc: `樞紐價 $${pivot.toFixed(2)} (${pivotComment})`,
                        emoji: pivotEmoji
                    });

                    // 13. 資金動能係數 (CLV: (2C - H - L) / (H - L))
                    const clvDiff = hVal - lVal;
                    const clvVal = clvDiff > 0 ? ((2 * cVal - hVal - lVal) / clvDiff) : 0;
                    const clvRounded = Math.round(clvVal * 100) / 100;
                    const clvSign = clvRounded > 0 ? '+' : '';
                    let clvEmoji = '⚪';
                    let clvComment = '多空力道均衡';
                    if (clvRounded >= 0.15) {
                        clvEmoji = '🔴';
                        clvComment = '偏外盤主動買盤';
                    } else if (clvRounded <= -0.15) {
                        clvEmoji = '🟢';
                        clvComment = '偏內盤主動賣壓';
                    }
                    features.push({
                        name: '資金動能',
                        desc: `動能係數 ${clvSign}${clvRounded.toFixed(2)} (${clvComment})`,
                        emoji: clvEmoji
                    });
                }
            }

            // 14. 🎯 RSI12搶反彈與預估 (100% 完全對齊地端截圖與規則，直接採用真實計算之 rsi_info)
            let rsiEmoji = '⚪';
            let rsiSubLines = [];

            if (stratDict.rsi_info && typeof stratDict.rsi_info === 'object') {
                rsiEmoji = stratDict.rsi_info.emoji || '⚪';
                const rawText = String(stratDict.rsi_info.text || '');
                rsiSubLines = rawText.split('\n').map(l => l.replace(/^[\s↳\-\*]+/, '').trim()).filter(Boolean);
            } else if (typeof stratDict.rsi_info === 'string' && stratDict.rsi_info.trim()) {
                const rawText = stratDict.rsi_info.trim();
                rsiSubLines = rawText.split('\n').map(l => l.replace(/^[\s↳\-\*]+/, '').trim()).filter(Boolean);
            } else {
                rsiEmoji = '⚪';
                rsiSubLines = [
                    '買點預測：目前股價強勢/橫盤，未滿足起跌條件',
                    '賣點預估：目前無反彈賣信號'
                ];
            }

            features.push({
                name: 'RSI12搶反彈與預估',
                desc: '',
                emoji: rsiEmoji,
                subLines: rsiSubLines
            });

            return features;
        };

        // 判定 RSI12 預估子行是否觸發實質條件 (已觸發則顯示正常文字色與加粗，未滿足則保持淡灰)
        const isRsiSubLineActive = (sub) => {
            if (!sub) return false;
            const str = String(sub);
            if (str.includes('未滿足起跌條件') || str.includes('目前無反彈賣信號') || str.includes('停止預估價位') || str.includes('暫無')) {
                return false;
            }
            if (str.includes('低吸點') || str.includes('強力反彈') || str.includes('極限冰點') || str.includes('反彈賣點') || str.includes('終極賣點') || str.includes('起跌點推估') || str.includes('為起跌點')) {
                return true;
            }
            return false;
        };

        // 解析「波段4信號(20日)」子行明細並判定各項目是否命中，供前端分段著色
        const getSwingSubSegments = (sub, desc = '') => {
            if (!sub) return [];
            const parts = String(sub).split(' │ ');
            return parts.map(seg => {
                let active = false;
                if (seg.startsWith('漲停:')) {
                    active = !seg.startsWith('漲停:0次');
                } else if (seg.startsWith('跳空:')) {
                    active = seg.includes('未補');
                } else if (seg.startsWith('連陽:')) {
                    const m = seg.match(/(\d+)\s*天/);
                    active = m ? parseInt(m[1], 10) >= 4 : false;
                } else if (seg.startsWith('倍量:')) {
                    const m = seg.match(/倍量:(\d+)\s*天/);
                    const d = m ? parseInt(m[1], 10) : 0;
                    const descStr = String(desc || '');
                    const hasVolHit = !descStr.includes('尚未共振') && /命中\s*\d+\/4\s*項：[^)）]*持續倍量/.test(descStr);
                    active = d >= 2 || seg.includes('+連放') || (d >= 1 && hasVolHit);
                }
                return { text: seg, active };
            });
        };

        // ─── 核心：持股成本與股數滾算引擎 (標準移動加權平均法，修復賣出時未扣成本之 Bug) ───
        const calcHoldingSharesAndCostPure = (tradeRows) => {
            let curShares = 0;
            let totalCost = 0;

            if (tradeRows && tradeRows.length > 0) {
                tradeRows.forEach(tr => {
                    const act = String(tr[0] || '').trim();
                    const sh = Number(tr[1]) || 0;
                    const pr = Number(tr[2]) || 0;

                    if (sh <= 0) return;

                    if (act === '買進') {
                        totalCost += sh * pr;
                        curShares += sh;
                    } else if (act === '賣出') {
                        if (curShares > 0) {
                            // 當前每股平均成本
                            const avgPrice = totalCost / curShares;
                            // 賣出按均價扣除已實現持股成本
                            const sellShares = Math.min(sh, curShares);
                            totalCost = Math.max(0, totalCost - (sellShares * avgPrice));
                            curShares = Math.max(0, curShares - sh);
                        } else {
                            curShares = 0;
                            totalCost = 0;
                        }
                        if (curShares === 0) {
                            totalCost = 0;
                        }
                    }
                });
            }

            const avgCost = curShares > 0 ? Number((totalCost / curShares).toFixed(2)) : 0;
            return { shares: curShares, cost: avgCost };
        };

        // ─── 自動檢查與平滑遷移資料庫架構與時間戳 (對齊地端) ───
        const migrateMobileDatabase = (db) => {
            if (!db) return;
            try {
                // 1. 檢查並升級 my_stock 欄位 (created_at 與 focus_updated_at)
                try {
                    const infoM = db.exec("PRAGMA table_info(my_stock)");
                    if (infoM.length > 0 && infoM[0].values) {
                        const colsM = infoM[0].values.map(r => r[1]);
                        if (!colsM.includes('created_at')) {
                            db.run("ALTER TABLE my_stock ADD COLUMN created_at TEXT");
                        }
                        if (!colsM.includes('focus_updated_at')) {
                            db.run("ALTER TABLE my_stock ADD COLUMN focus_updated_at TEXT DEFAULT '1970-01-01 00:00:00'");
                            db.run("UPDATE my_stock SET focus_updated_at = '1970-01-01 00:00:00' WHERE focus_updated_at IS NULL OR focus_updated_at = ''");
                        }
                    }
                } catch (e1) {
                    console.warn("[MIGRATE] my_stock alter warning:", e1);
                }

                // 2. 檢查並升級 deleted_records 欄位 (stock_created_at)
                try {
                    db.run("CREATE TABLE IF NOT EXISTS deleted_records (table_name TEXT, unique_key TEXT, deleted_at TEXT, PRIMARY KEY (table_name, unique_key))");
                    const infoD = db.exec("PRAGMA table_info(deleted_records)");
                    if (infoD.length > 0 && infoD[0].values) {
                        const colsD = infoD[0].values.map(r => r[1]);
                        if (!colsD.includes('stock_created_at')) {
                            db.run("ALTER TABLE deleted_records ADD COLUMN stock_created_at TEXT");
                        }
                    }
                } catch (e2) {
                    console.warn("[MIGRATE] deleted_records alter warning:", e2);
                }

                // 3. 補齊 deleted_records 歷史墓碑的基準時間戳
                try {
                    db.run("UPDATE deleted_records SET stock_created_at = '1970-01-01 00:00:00' WHERE table_name = 'my_stock' AND (stock_created_at IS NULL OR stock_created_at = '')");
                } catch (e3) {}

                // 4. 補齊 my_stock 歷史資料的 created_at (回溯 trade_log / gem_strategy)
                try {
                    const unfilled = db.exec("SELECT 股票代號, 證券商 FROM my_stock WHERE created_at IS NULL OR created_at = ''");
                    if (unfilled.length > 0 && unfilled[0].values) {
                        unfilled[0].values.forEach(r => {
                            const [sCode, sBroker] = r;
                            let calcTime = '';
                            
                            // 優先回溯 trade_log 最早交易時間
                            try {
                                const tRes = db.exec("SELECT MIN(交易時間) FROM trade_log WHERE 股票代號 = ? AND 證券商 = ?", [sCode, sBroker]);
                                if (tRes.length > 0 && tRes[0].values && tRes[0].values[0] && tRes[0].values[0][0]) {
                                    calcTime = String(tRes[0].values[0][0]).trim();
                                }
                            } catch (et) {}

                            // 若無交易，回溯 gem_strategy 最早戰報時間
                            if (!calcTime) {
                                try {
                                    const gRes = db.exec("SELECT MIN(記錄時間) FROM gem_strategy WHERE 股票代號 = ?", [sCode]);
                                    if (gRes.length > 0 && gRes[0].values && gRes[0].values[0] && gRes[0].values[0][0]) {
                                        calcTime = String(gRes[0].values[0][0]).trim();
                                    }
                                } catch (eg) {}
                            }

                            if (!calcTime) {
                                calcTime = getNowDateTimeStr() + ':00';
                            }

                            db.run("UPDATE my_stock SET created_at = ? WHERE 股票代號 = ? AND 證券商 = ?", [calcTime, sCode, sBroker]);
                        });
                    }
                } catch (e4) {
                    console.warn("[MIGRATE] my_stock created_at patch warning:", e4);
                }

                // 5. ⚔️ 自動除垢自癒（對齊地端）：若某股票代號在實體券商已有持股 (個股股數 > 0)，自動驅逐 my_stock 中殘留的同代號「關注」卡片，並登記墓碑
                try {
                    const duplicateWatch = db.exec(`
                        SELECT 股票代號 FROM my_stock 
                        WHERE 證券商 = '關注' 
                          AND 股票代號 IN (SELECT 股票代號 FROM my_stock WHERE 證券商 != '關注' AND 個股股數 > 0)
                    `);
                    if (duplicateWatch.length > 0 && duplicateWatch[0].values) {
                        const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
                        duplicateWatch[0].values.forEach(r => {
                            const sc = r[0];
                            db.run("DELETE FROM my_stock WHERE 股票代號 = ? AND 證券商 = '關注'", [sc]);
                            const tombUk = String(sc).padStart(4, '0') + '|關注';
                            db.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('my_stock', ?, ?)", [tombUk, nowStr]);
                            console.log(`⚔️ [除垢自癒] 個股 ${sc} 在實體券商已有持股，已驅逐殘留的關注記錄並補寫墓碑。`);
                        });
                    }
                } catch (e5) {
                    console.warn("[MIGRATE] cleanup duplicate watch warning:", e5);
                }

                // 6. 📜 策略戰報歷史除垢自癒：升級為 (股票代號 + 證券商) 獨立除垢，每檔個股在各自券商帳戶保留最新 1 筆，絕不跨券商互殺！
                try {
                    // 先確保 gem_strategy 有 證券商 欄位
                    try {
                        const infoGCheck = db.exec("PRAGMA table_info(gem_strategy)");
                        if (infoGCheck.length > 0 && infoGCheck[0].values && !infoGCheck[0].values.some(r => r[1] === '證券商')) {
                            db.run("ALTER TABLE gem_strategy ADD COLUMN 證券商 TEXT DEFAULT '關注'");
                        }
                    } catch (eAddBroker) {}

                    // 依指示：TOTAL 戰報先不處理（排除 TOTAL），並依 (股票代號, 證券商) 分組除垢
                    const multiStratStocks = db.exec(`
                        SELECT 股票代號, IFNULL(證券商, '關注') as 證券商, COUNT(*) as cnt FROM gem_strategy 
                        WHERE 股票代號 != 'TOTAL'
                        GROUP BY 股票代號, IFNULL(證券商, '關注') HAVING cnt > 1
                    `);
                    if (multiStratStocks.length > 0 && multiStratStocks[0].values) {
                        const nowDelStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
                        db.run("CREATE TABLE IF NOT EXISTS deleted_records (table_name TEXT, unique_key TEXT, deleted_at TEXT, stock_created_at TEXT, PRIMARY KEY (table_name, unique_key))");
                        multiStratStocks[0].values.forEach(row => {
                            const sc = String(row[0]).padStart(4, '0');
                            const sb = String(row[1] || '關注');
                            const allReports = db.exec("SELECT 記錄時間 FROM gem_strategy WHERE 股票代號 = ? AND IFNULL(證券商, '關注') = ? ORDER BY 記錄時間 DESC", [sc, sb]);
                            if (allReports.length > 0 && allReports[0].values && allReports[0].values.length > 1) {
                                const oldRows = allReports[0].values.slice(1);
                                oldRows.forEach(orow => {
                                    const oldRt = String(orow[0]);
                                    const oldUk = String(sc).padStart(4, '0') + '|' + sb + '|' + oldRt;
                                    db.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('gem_strategy', ?, ?)", [oldUk, nowDelStr]);
                                    db.run("DELETE FROM gem_strategy WHERE 股票代號 = ? AND IFNULL(證券商, '關注') = ? AND 記錄時間 = ?", [sc, sb, oldRt]);
                                });
                                console.log(`📜 [戰報歷史除垢] 個股 ${sc} (${sb}) 原有 ${allReports[0].values.length} 筆戰報，已自動收斂只留最新 1 筆，清理 ${oldRows.length} 筆舊戰報並補登墓碑。`);
                            }
                        });
                    }
                } catch (e6) {
                    console.warn("[MIGRATE] cleanup redundant strategies warning:", e6);
                }

                // 6.1 🛡️【常駐孤兒戰報防呆自癒】：
                // (1) 若某個股在實體券商 (非關注) 已有戰報或持股，自動驅逐清理同代號券商為 '關注' 的殘留戰報
                // (2) 凡是非 TOTAL 戰報，且「(股票代號 + 券商)」已不存在於當前自選名冊 (my_stock) 者，判定為歷史刪除孤兒戰報，自動徹底清除並登記墓碑
                try {
                    db.run("CREATE TABLE IF NOT EXISTS deleted_records (table_name TEXT, unique_key TEXT, deleted_at TEXT, stock_created_at TEXT, PRIMARY KEY (table_name, unique_key))");
                    const nowOrphanDelStr = new Date().toISOString().replace('T', ' ').slice(0, 19);

                    // (1) 驅逐同代號殘留之關注戰報 (若實體券商已有戰報)
                    const redundantWatchStrats = db.exec(`
                        SELECT 股票代號, 記錄時間 FROM gem_strategy 
                        WHERE IFNULL(證券商, '關注') = '關注' 
                          AND 股票代號 != 'TOTAL'
                          AND 股票代號 IN (SELECT 股票代號 FROM gem_strategy WHERE IFNULL(證券商, '關注') != '關注')
                    `);
                    if (redundantWatchStrats.length > 0 && redundantWatchStrats[0].values) {
                        redundantWatchStrats[0].values.forEach(r => {
                            const sc = String(r[0]).padStart(4, '0');
                            const rt = String(r[1] || '');
                            const uk1 = makeStrategyUniqueKey(sc, rt);
                            const uk2 = `${sc}|關注|${rt}`;
                            const uk3 = `${sc}_關注_${rt}`;
                            db.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('gem_strategy', ?, ?)", [uk1, nowOrphanDelStr]);
                            db.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('gem_strategy', ?, ?)", [uk2, nowOrphanDelStr]);
                            db.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('gem_strategy', ?, ?)", [uk3, nowOrphanDelStr]);
                            db.run("DELETE FROM gem_strategy WHERE 股票代號 = ? AND IFNULL(證券商, '關注') = '關注' AND 記錄時間 = ?", [sc, rt]);
                            console.log(`🛡️ [驅逐殘留關注戰報] ${sc} (關注) 因實體券商已有戰報，已自動清理並登記墓碑。`);
                        });
                    }

                    // (2) 掃描完全不在 my_stock 名冊中之孤兒戰報 (排除 TOTAL 總覽)
                    const orphanStrats = db.exec(`
                        SELECT 股票代號, IFNULL(證券商, '關注') as 證券商, 記錄時間 FROM gem_strategy 
                        WHERE 股票代號 != 'TOTAL'
                          AND (股票代號 || '|' || IFNULL(證券商, '關注')) NOT IN (
                              SELECT 股票代號 || '|' || IFNULL(證券商, '關注') FROM my_stock
                          )
                    `);
                    if (orphanStrats.length > 0 && orphanStrats[0].values && orphanStrats[0].values.length > 0) {
                        orphanStrats[0].values.forEach(row => {
                            const sc = String(row[0]).padStart(4, '0');
                            const sb = String(row[1] || '關注');
                            const rt = String(row[2] || '');
                            const uk1 = makeStrategyUniqueKey(sc, rt);
                            const uk2 = `${sc}|${sb}|${rt}`;
                            const uk3 = `${sc}_${sb}_${rt}`;
                            db.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('gem_strategy', ?, ?)", [uk1, nowOrphanDelStr]);
                            db.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('gem_strategy', ?, ?)", [uk2, nowOrphanDelStr]);
                            db.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('gem_strategy', ?, ?)", [uk3, nowOrphanDelStr]);
                            db.run("DELETE FROM gem_strategy WHERE 股票代號 = ? AND IFNULL(證券商, '關注') = ? AND 記錄時間 = ?", [sc, sb, rt]);
                            console.log(`🛡️ [孤兒戰報自癒防呆] 發現已自自選名冊移除之孤兒戰報：${sc} (${sb}, ${rt})，已自動清除並補登墓碑。`);
                        });
                    }
                } catch (eOrphan) {
                    console.warn("[MIGRATE] cleanup orphan strategies warning:", eOrphan);
                }

                // 7. ⚖️ 持股庫存與損平價自癒校準（標準移動加權平均法，全面修正歷史賣出漏扣成本問題）
                try {
                    const distinctTrades = db.exec("SELECT DISTINCT 股票代號, 證券商 FROM trade_log");
                    if (distinctTrades.length > 0 && distinctTrades[0].values) {
                        distinctTrades[0].values.forEach(r => {
                            const [sCode, sBroker] = r;
                            const tRows = db.exec("SELECT 動作, 成交股數, 成交價 FROM trade_log WHERE 股票代號 = ? AND 證券商 = ? ORDER BY 交易時間 ASC, id ASC", [sCode, sBroker]);
                            if (tRows.length > 0 && tRows[0].values) {
                                const { shares, cost } = calcHoldingSharesAndCostPure(tRows[0].values);
                                // 若在 my_stock 中有該記錄，更新其正確股數與損平價
                                const checkStock = db.exec("SELECT 個股股數, 損平價 FROM my_stock WHERE 股票代號 = ? AND 證券商 = ?", [sCode, sBroker]);
                                if (checkStock.length > 0 && checkStock[0].values && checkStock[0].values[0]) {
                                    const oldShares = Number(checkStock[0].values[0][0]) || 0;
                                    const oldCost = Number(checkStock[0].values[0][1]) || 0;
                                    if (oldShares !== shares || Math.abs(oldCost - cost) >= 0.01) {
                                        db.run("UPDATE my_stock SET 個股股數 = ?, 損平價 = ? WHERE 股票代號 = ? AND 證券商 = ?", [shares, cost, sCode, sBroker]);
                                        console.log(`⚖️ [成本自癒校準] ${sCode} (${sBroker}) 損平價由 ${oldCost} 校正為 ${cost}，股數: ${shares}`);
                                    }
                                }
                            }
                        });
                    }
                } catch (e7) {
                    console.warn("[MIGRATE] recalc holdings cost warning:", e7);
                }

                // 8. 🛡️ 戰報表主鍵平滑升級：將 gem_strategy 主鍵由 (記錄時間) 升級為 (股票代號)，徹底根絕併發撞秒覆寫！
                try {
                    const infoG = db.exec("PRAGMA table_info(gem_strategy)");
                    if (infoG.length > 0 && infoG[0].values) {
                        const hasBroker = infoG[0].values.some(r => r[1] === '證券商');
                        const pkCols = infoG[0].values.filter(r => r[5] > 0);
                        const isCompositePk = hasBroker && pkCols.length >= 2;
                        if (!isCompositePk) {
                            console.log("🛡️ [MIGRATE] 正在平滑升級 gem_strategy 表結構 (升級複合主鍵為 股票代號 + 證券商)...");
                            db.run(`
                                CREATE TABLE IF NOT EXISTS gem_strategy_v3 (
                                    股票代號 TEXT,
                                    證券商 TEXT DEFAULT '關注',
                                    記錄時間 TEXT,
                                    策略內容 TEXT,
                                    佈局下限 REAL,
                                    佈局上限 REAL,
                                    防守點 REAL,
                                    目標下限 REAL,
                                    目標上限 REAL,
                                    戰情總結 TEXT,
                                    PRIMARY KEY (股票代號, 證券商)
                                );
                            `);
                            if (hasBroker) {
                                db.run(`
                                    INSERT OR REPLACE INTO gem_strategy_v3 (股票代號, 證券商, 記錄時間, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結)
                                    SELECT 股票代號, IFNULL(證券商, '關注'), 記錄時間, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結
                                    FROM gem_strategy;
                                `);
                            } else {
                                db.run(`
                                    INSERT OR REPLACE INTO gem_strategy_v3 (股票代號, 證券商, 記錄時間, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結)
                                    SELECT 股票代號, '關注', 記錄時間, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結
                                    FROM gem_strategy;
                                `);
                            }
                            db.run("DROP TABLE gem_strategy");
                            db.run("ALTER TABLE gem_strategy_v3 RENAME TO gem_strategy");
                            console.log("🎉 [MIGRATE] gem_strategy 表結構升級完畢，每檔個股與券商帳戶享有獨立主鍵坑位！");
                        }
                    }
                } catch (e8) {
                    console.warn("[MIGRATE] gem_strategy pk alter warning:", e8);
                }
            } catch (err) {
                console.warn("[MIGRATE] Overall migration error:", err);
            }
        };

        // ─── 全新帳號 / 空庫自動初始化引擎 (確保首次登入無雲端 DB 時也能直接新增交易、關注與同步) ───
        const ensureLocalDatabaseInitialized = async (sourceLabel = '全新初始化帳本') => {
            if (dbInstance) return dbInstance;
            try {
                if (!SQL_ENGINE) {
                    SQL_ENGINE = await initSqlJs({
                        locateFile: file => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.8.0/${file}`
                    });
                }
                const newDb = new SQL_ENGINE.Database();
                newDb.run(`
                    CREATE TABLE IF NOT EXISTS trade_log (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        股票代號 TEXT,
                        股票名稱 TEXT,
                        動作 TEXT,
                        成交股數 REAL,
                        成交價 REAL,
                        證券商 TEXT,
                        交易時間 TEXT,
                        特別關注 TEXT
                    );
                    CREATE TABLE IF NOT EXISTS my_stock (
                        股票代號 TEXT,
                        股票名稱 TEXT,
                        個股股數 REAL DEFAULT 0,
                        損平價 REAL DEFAULT 0,
                        證券商 TEXT,
                        特別關注 TEXT DEFAULT '否',
                        created_at TEXT,
                        PRIMARY KEY (股票代號, 證券商)
                    );
                    CREATE TABLE IF NOT EXISTS gem_strategy (
                        股票代號 TEXT,
                        證券商 TEXT DEFAULT '關注',
                        記錄時間 TEXT,
                        策略內容 TEXT,
                        佈局下限 REAL,
                        佈局上限 REAL,
                        防守點 REAL,
                        目標下限 REAL,
                        目標上限 REAL,
                        戰情總結 TEXT,
                        PRIMARY KEY (股票代號, 證券商)
                    );
                    CREATE TABLE IF NOT EXISTS deleted_records (
                        table_name TEXT,
                        unique_key TEXT,
                        deleted_at TEXT,
                        stock_created_at TEXT,
                        PRIMARY KEY (table_name, unique_key)
                    );
                    CREATE TABLE IF NOT EXISTS fifo_cache (stock_code TEXT PRIMARY KEY, cache_data TEXT);
                    CREATE TABLE IF NOT EXISTS stock_heatmap_cache (stock_code TEXT PRIMARY KEY, cache_data TEXT);
                    CREATE TABLE IF NOT EXISTS stock_analysis (stock_code TEXT PRIMARY KEY, cache_data TEXT);
                    CREATE TABLE IF NOT EXISTS stock_dict (stock_code TEXT PRIMARY KEY, stock_name TEXT);
                    CREATE TABLE IF NOT EXISTS stock_price (stock_code TEXT PRIMARY KEY, cache_data TEXT);
                    CREATE TABLE IF NOT EXISTS holidays (holiday_date INTEGER PRIMARY KEY, holiday_name TEXT);
                    CREATE TABLE IF NOT EXISTS db_meta (key TEXT PRIMARY KEY, value TEXT);
                `);

                // 🛡️ 寫入當前擁有者信箱簽章，防止跨帳號混用
                if (googleUser.value.email) {
                    setDbOwnerEmail(newDb, googleUser.value.email);
                }

                // 若記憶體中已有台股代號字典，預先寫入 stock_dict
                try {
                    const dictEntries = Object.entries(stockDictMap.value || {});
                    if (dictEntries.length > 0) {
                        newDb.run("BEGIN TRANSACTION");
                        const stmt = newDb.prepare("INSERT OR IGNORE INTO stock_dict (stock_code, stock_name) VALUES (?, ?)");
                        dictEntries.forEach(([k, v]) => {
                            if (k && v && k.length >= 4 && k.length <= 5) {
                                stmt.run([k, v]);
                            }
                        });
                        stmt.free();
                        newDb.run("COMMIT");
                    }
                } catch (eDict) {
                    try { newDb.run("ROLLBACK"); } catch (eR) {}
                }

                dbInstance = newDb;
                isDbLoaded.value = true;
                const u8 = dbInstance.export();
                const sizeKB = (u8.byteLength / 1024).toFixed(0);
                dbInfoText.value = `真實 SQLite (${sizeKB} KB - ${sourceLabel})`;
                await saveDbToIndexedDb();
                updateLocalDbStats();
                return dbInstance;
            } catch (err) {
                console.error("初始化空白 SQLite 資料庫失敗:", err);
                throw err;
            }
        };

        // ─── 核心：WebAssembly SQLite 資料庫解析模組 ───
        const loadDatabaseFromArrayBuffer = async (arrayBuffer, sourceName = '手動載入') => {
            try {
                if (!SQL_ENGINE) {
                    SQL_ENGINE = await initSqlJs({
                        locateFile: file => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.8.0/${file}`
                    });
                }

                const u8Array = new Uint8Array(arrayBuffer);
                const candidateDb = new SQL_ENGINE.Database(u8Array);

                // 🛡️ 防呆第一關：驗證資料庫擁有者簽章是否與當前登入帳號一致
                const curEmail = (googleUser.value.email || '').trim().toLowerCase();
                const dbOwner = getDbOwnerEmail(candidateDb);
                if (curEmail && curEmail !== 'guest') {
                    if (dbOwner && dbOwner !== curEmail) {
                        console.warn(`🛡️ [防呆攔截] 偵測到跨帳號資料庫快取 (DB屬於 ${dbOwner}，當前帳號為 ${curEmail})，已自動攔截並清除！`);
                        try { candidateDb.close(); } catch (e) {}
                        if (window.localforage) {
                            await localforage.removeItem(getUserDbStorageKey(curEmail));
                        }
                        resetMemorySandboxState();
                        return false;
                    }
                    // 若來自雲端下載或合流，自動補印當前擁有者簽章
                    if (!dbOwner && (sourceName.includes('雲端') || sourceName.includes('鏡像') || sourceName.includes('本機 SQLite'))) {
                        setDbOwnerEmail(candidateDb, curEmail);
                    }
                }

                if (dbInstance && dbInstance !== candidateDb) {
                    try { dbInstance.close(); } catch (e) {}
                }
                dbInstance = candidateDb;
                isDbLoaded.value = true;
                const sizeKB = (arrayBuffer.byteLength / 1024).toFixed(0);
                dbInfoText.value = `真實 SQLite (${sizeKB} KB - ${sourceName})`;

                // 🎯 自動平滑升級架構與補齊歷史時間戳
                migrateMobileDatabase(dbInstance);

                // 💎 從 SQLite db_meta 讀取並智慧繼承 Gemini 設定 (支援同帳號跨設備漫遊)
                try {
                    const dbGemini = readGeminiSettingsFromDbPure(dbInstance);
                    const localKey = (geminiApiKey.value || localStorage.getItem('sentinel_gemini_api_key') || '').trim();
                    const localModel = (geminiModelSelection.value || localStorage.getItem('sentinel_gemini_model') || '').trim();
                    const localGas = (geminiGasUrl.value || localStorage.getItem('sentinel_gemini_gas_url') || '').trim();

                    // 1. 金鑰智慧合流：若 DB 內有金鑰，優先繼承至本機；若 DB 為空但本機已有，則反向補入 DB
                    if (dbGemini.apiKey) {
                        if (!localKey || localKey !== dbGemini.apiKey) {
                            geminiApiKey.value = dbGemini.apiKey;
                            localStorage.setItem('sentinel_gemini_api_key', dbGemini.apiKey);
                            console.log("💎 已成功從資料庫繼承 Gemini API Key！");
                        }
                    } else if (localKey) {
                        writeGeminiSettingsToDbPure(dbInstance, localKey, null, null);
                    }

                    // 2. 偏好模型智慧合流：若 DB 內有模型記錄，繼承至選單；若 DB 為空但本機有，反向補入 DB
                    if (dbGemini.model) {
                        let cleanModel = dbGemini.model;
                        if (checkModelIsObsolete(cleanModel)) {
                            cleanModel = 'gemini-3.8-flash';
                        }
                        if (!localModel || localModel !== cleanModel) {
                            geminiModelSelection.value = cleanModel;
                            localStorage.setItem('sentinel_gemini_model', cleanModel);
                            console.log(`💎 已成功從資料庫繼承 Gemini 偏好模型: ${cleanModel}`);
                        }
                    } else if (localModel) {
                        writeGeminiSettingsToDbPure(dbInstance, null, localModel, null);
                    }

                    // 3. 個人 GAS 網址智慧合流：若 DB 內有網址，優先繼承至本機；若 DB 為空但本機有，反向補入 DB
                    const cleanDbGas = sanitizeGasUrl(dbGemini.gasUrl);
                    const cleanLocalGas = sanitizeGasUrl(localGas);
                    if (cleanDbGas) {
                        if (localGas !== cleanDbGas) {
                            geminiGasUrl.value = cleanDbGas;
                            localStorage.setItem('sentinel_gemini_gas_url', cleanDbGas);
                            console.log("💎 已成功從資料庫繼承個人戰報 GAS 網址！");
                        }
                    } else if (cleanLocalGas) {
                        geminiGasUrl.value = cleanLocalGas;
                        localStorage.setItem('sentinel_gemini_gas_url', cleanLocalGas);
                        writeGeminiSettingsToDbPure(dbInstance, null, null, cleanLocalGas);
                    }
                } catch (eGem) {
                    console.warn("載入資料庫時讀取 Gemini 設定警告:", eGem);
                }

                // 🏠 從 SQLite db_meta 讀取預設起始首頁 (實現跨端雲端鏡像同步)
                try {
                    const dbTab = readDefaultStartTabFromDbPure(dbInstance);
                    if (dbTab && ['macro', 'dashboard', 'stocks'].includes(dbTab)) {
                        defaultStartTab.value = dbTab;
                        localStorage.setItem('sentinel_default_tab', dbTab);
                    }
                } catch (eTab) {}

                // 0.0 從 SQLite db_meta 讀取專題戰報 (跨設備漫遊 + 14碼時間戳防倒退，絕不用舊 DB 覆蓋較新戰報)
                try {
                    const dbTopics = readTopicReportsFromDbPure(dbInstance);
                    TOPIC_REPORT_KEYS.forEach(t => {
                        const dbRep = dbTopics[t];
                        const memRep = topicReports.value[t];
                        const dbDigits = (dbRep && dbRep.content) ? normTopicTime14(dbRep.time) : '';
                        const memDigits = (memRep && memRep.content) ? normTopicTime14(memRep.time) : '';

                        if (dbRep && dbRep.content && (!memRep?.content || (dbDigits && (!memDigits || dbDigits >= memDigits)))) {
                            topicReports.value[t] = { ...dbRep };
                            localStorage.setItem(`sentinel_topic_${t}_content`, dbRep.content);
                            localStorage.setItem(`sentinel_topic_${t}_time`, dbRep.time || '');
                            localStorage.setItem(`sentinel_topic_${t}_ts`, dbRep.ts || '');
                        } else if (memRep && memRep.content && memDigits && (!dbDigits || memDigits > dbDigits)) {
                            // 反向補寫：記憶體/雲端剛拉回的專題比 SQLite 新，立即寫回 SQLite 根除陳舊紀錄
                            writeTopicReportToDbPure(dbInstance, t, memRep.content, memRep.time || '', memRep.ts || Date.now());
                        }
                    });
                } catch (eTopicDb) {}

                // 0.05 從 SQLite db_meta 讀取個人投資原則與帳戶規則 (時間戳較新者勝出)
                try {
                    const dbProf = readPortfolioProfileFromDbPure(dbInstance);
                    const localProf = portfolioProfile.value || { updatedAt: 0 };
                    const hasDbContent = dbProf && (dbProf.monthlyBudget || dbProf.targetReturnRule || dbProf.customNotes);
                    const hasLocalContent = Boolean(localProf.monthlyBudget || localProf.targetReturnRule || localProf.customNotes);
                    if (dbProf && (dbProf.updatedAt > (Number(localProf.updatedAt) || 0) || (!hasLocalContent && hasDbContent))) {
                        portfolioProfile.value = { ...dbProf };
                        localStorage.setItem('sentinel_portfolio_profile_json', JSON.stringify(dbProf));
                    } else if (hasLocalContent && (Number(localProf.updatedAt) || 0) > (dbProf?.updatedAt || 0)) {
                        writePortfolioProfileToDbPure(dbInstance, localProf);
                    }
                } catch (eProfDb) {}

                // 0.06 從 SQLite db_meta 讀取全域專題關注議題 (時間戳較新者勝出)
                try {
                    const dbInt = readTopicInterestsFromDbPure(dbInstance);
                    const localInt = topicInterests.value || normalizeTopicInterestsObj(null);
                    const hasDbInt = dbInt && TOPIC_INTEREST_SCOPES.some(sc => dbInt[sc] && (dbInt[sc].keywords || dbInt[sc].focusNotes));
                    const hasLocalInt = TOPIC_INTEREST_SCOPES.some(sc => localInt[sc] && (localInt[sc].keywords || localInt[sc].focusNotes));
                    if (dbInt && (dbInt.updatedAt > (Number(localInt.updatedAt) || 0) || (!hasLocalInt && hasDbInt))) {
                        topicInterests.value = normalizeTopicInterestsObj(dbInt);
                        localStorage.setItem('sentinel_topic_interests_json', JSON.stringify(topicInterests.value));
                    } else if (hasLocalInt && (Number(localInt.updatedAt) || 0) > (dbInt?.updatedAt || 0)) {
                        writeTopicInterestsToDbPure(dbInstance, localInt);
                    }
                } catch (eIntDb) {}

                // 0. 讀取 stock_dict (全台股代碼與名稱字典，2,400+ 檔)
                try {
                    const dictRes = dbInstance.exec("SELECT stock_code, stock_name FROM stock_dict");
                    if (dictRes.length > 0 && dictRes[0].values) {
                        dictRes[0].values.forEach(r => {
                            const sc = String(r[0] || '').trim();
                            const sn = String(r[1] || '').trim();
                            if (sc && sn) {
                                stockDictMap.value[sc] = sn;
                                stockDictMap.value[sc.padStart(4, '0')] = sn;
                                stockDictMap.value[sc.replace(/^0+/, '')] = sn;
                            }
                        });
                    }
                } catch (e) {
                    console.warn("stock_dict 讀取略過:", e);
                }

                // 1. 讀取 stock_price (真實最新收盤價)
                const priceMap = {};
                try {
                    const priceRes = dbInstance.exec("SELECT stock_code, cache_data FROM stock_price");
                    if (priceRes.length > 0) {
                        priceRes[0].values.forEach(r => {
                            try {
                                const data = JSON.parse(r[1]);
                                priceMap[String(r[0])] = {
                                    price: typeof data.p === 'number' ? data.p : (data.收盤價 || 0),
                                    date: data.d || ''
                                };
                            } catch (e) {}
                        });
                    }
                } catch (e) {
                    console.warn("stock_price 讀取略過:", e);
                }

                // 2. 讀取 stock_heatmap_cache (真實 6 燈技術指標與 10 項策略特徵指標)
                const heatmapMap = {};
                try {
                    const hmRes = dbInstance.exec("SELECT stock_code, cache_data FROM stock_heatmap_cache");
                    if (hmRes.length > 0) {
                        hmRes[0].values.forEach(r => {
                            try {
                                const data = JSON.parse(r[1]);
                                heatmapMap[String(r[0])] = {
                                    indicators: data.indicators || {},
                                    prevIndicators: data.prev_indicators || data.prevIndicators || data.indicators || {},
                                    strategyIndicators: data.strategy_indicators || {},
                                    dataDate: data.data_date || '',
                                    updateTime: data.update_time || ''
                                };
                            } catch (e) {}
                        });
                    }
                } catch (e) {
                    console.warn("stock_heatmap_cache 讀取略過:", e);
                }

                // 3. 讀取 gem_strategy (真實戰情報告短評、建議買賣區間，依記錄時間最新者優先)
                const strategyMap = {};
                try {
                    let stratRes = [];
                    try {
                        stratRes = dbInstance.exec("SELECT 股票代號, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結, 記錄時間, 證券商 FROM gem_strategy ORDER BY 記錄時間 DESC");
                    } catch (e1) {
                        try {
                            stratRes = dbInstance.exec("SELECT 股票代號, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結, 記錄時間 FROM gem_strategy ORDER BY 記錄時間 DESC");
                        } catch (e2) {
                            stratRes = dbInstance.exec("SELECT 股票代號, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結 FROM gem_strategy");
                        }
                    }

                    if (stratRes.length > 0) {
                        stratRes[0].values.forEach(r => {
                            const rawCode = String(r[0] || '').trim();
                            const rawContent = r[1] || '';
                            let summaryText = String(r[7] || '').trim();
                            let buyLow = r[2];
                            let buyHigh = r[3];
                            let defense = r[4];
                            let targetLow = r[5];
                            let targetHigh = r[6];
                            const recTime = r[8] || '';
                            const brokerVal = String(r[9] || '關注').trim();

                            // 🛡️ 雙重保險自癒：若 summaryText 含審計文字或點位皆空，但 rawContent 存在，立即以 parseReportText 重新提取第九章精確點位
                            if (rawContent && (!summaryText || summaryText.includes('【審計】') || (!buyLow && !buyHigh))) {
                                const healed = parseReportText(rawContent);
                                if (healed) {
                                    if (healed.summary) summaryText = healed.summary;
                                    if (healed.buyLow !== null && healed.buyLow !== undefined) buyLow = healed.buyLow;
                                    if (healed.buyHigh !== null && healed.buyHigh !== undefined) buyHigh = healed.buyHigh;
                                    if (healed.defense !== null && healed.defense !== undefined) defense = healed.defense;
                                    if (healed.targetLow !== null && healed.targetLow !== undefined) targetLow = healed.targetLow;
                                    if (healed.targetHigh !== null && healed.targetHigh !== undefined) targetHigh = healed.targetHigh;
                                }
                            }

                            const dataObj = {
                                content: rawContent,
                                buyLow: buyLow,
                                buyHigh: buyHigh,
                                defense: defense,
                                targetLow: targetLow,
                                targetHigh: targetHigh,
                                summary: summaryText || rawContent.slice(0, 100),
                                recordTime: recTime,
                                broker: brokerVal
                            };
                            if (rawCode) {
                                const padCode = rawCode.padStart(4, '0');
                                const trimCode = rawCode.replace(/^0+/, '');

                                // 🎯 精準優先鍵：股票代號_券商 (例如 2330_玉山證券, 2330_中信證券)
                                const uidPad = `${padCode}_${brokerVal}`;
                                const uidRaw = `${rawCode}_${brokerVal}`;
                                const uidTrim = `${trimCode}_${brokerVal}`;
                                if (!strategyMap[uidPad]) strategyMap[uidPad] = dataObj;
                                if (!strategyMap[uidRaw]) strategyMap[uidRaw] = dataObj;
                                if (!strategyMap[uidTrim]) strategyMap[uidTrim] = dataObj;

                                // 備援通用鍵 (相容舊版無券商代碼，最新者優先)
                                if (!strategyMap[rawCode]) strategyMap[rawCode] = dataObj;
                                if (!strategyMap[padCode]) strategyMap[padCode] = dataObj;
                                if (!strategyMap[trimCode]) strategyMap[trimCode] = dataObj;
                            }
                        });
                    }
                } catch (e) {
                    console.warn("gem_strategy 讀取略過:", e);
                }

                // 4. 讀取 trade_log (流水帳) 並關聯每檔股票的最新交易時間
                const parsedTrades = [];
                const fifoMap = {}; // uid -> [ { buyDate, buyPrice, remainingShares, broker } ]
                const latestTradeDateMap = {}; // code_broker -> date

                try {
                    const tradeRes = dbInstance.exec("SELECT id, 股票代號, 股票名稱, 動作, 成交股數, 成交價, 證券商, 交易時間 FROM trade_log ORDER BY 交易時間 DESC, id DESC");
                    if (tradeRes.length > 0) {
                        tradeRes[0].values.forEach(r => {
                            const tid = r[0];
                            const code = String(r[1]).trim();
                            const name = String(r[2] || code).trim();
                            const action = String(r[3]).trim();
                            const shares = Number(r[4]) || 0;
                            const price = Number(r[5]) || 0;
                            const broker = String(r[6] || '玉山證券').trim();
                            const date = String(r[7] || '').trim();
                            const uid = `${code}_${broker}`;

                            parsedTrades.push({
                                id: tid,
                                uid,
                                code,
                                name,
                                action,
                                shares,
                                price,
                                broker,
                                date,
                                totalAmount: Math.round(price * shares)
                            });

                            if (code && name && name !== code) {
                                stockDictMap.value[code] = name;
                                stockDictMap.value[code.padStart(4, '0')] = name;
                                stockDictMap.value[code.replace(/^0+/, '')] = name;
                            }

                            if (!latestTradeDateMap[uid]) {
                                latestTradeDateMap[uid] = date;
                            }
                            if (!latestTradeDateMap[code]) {
                                latestTradeDateMap[code] = date;
                            }
                        });
                    }
                } catch (e) {
                    console.warn("trade_log 讀取略過:", e);
                }

                // 計算 FIFO 庫存批次與歷史對沖紀錄 (依時間由舊到新計算先進先出)
                const fallbackHedged = [];
                const ascTrades = [...parsedTrades].reverse();
                ascTrades.forEach(t => {
                    const uid = t.uid;
                    if (!fifoMap[uid]) fifoMap[uid] = [];
                    if (t.action === '買進') {
                        fifoMap[uid].push({
                            id: t.id,
                            code: t.code,
                            name: t.name,
                            broker: t.broker,
                            buyDate: t.date,
                            buyPrice: t.price,
                            remainingShares: t.shares
                        });
                    } else if (t.action === '賣出') {
                        let needDeduct = t.shares;
                        while (needDeduct > 0 && fifoMap[uid].length > 0) {
                            const batch = fifoMap[uid][0];
                            const deductShares = Math.min(batch.remainingShares, needDeduct);
                            const buyCost = Math.round(batch.buyPrice * deductShares);
                            const sellRevenue = Math.round(t.price * deductShares);
                            const profit = sellRevenue - buyCost;
                            const roi = buyCost > 0 ? Number(((profit / buyCost) * 100).toFixed(2)) : 0;

                            fallbackHedged.push({
                                code: t.code,
                                name: t.name,
                                broker: t.broker,
                                buyDate: batch.buyDate,
                                sellDate: t.date,
                                shares: deductShares,
                                buyCost: buyCost,
                                sellRevenue: sellRevenue,
                                profit: profit,
                                roi: roi
                            });

                            if (batch.remainingShares <= needDeduct) {
                                needDeduct -= batch.remainingShares;
                                fifoMap[uid].shift();
                            } else {
                                batch.remainingShares -= needDeduct;
                                needDeduct = 0;
                            }
                        }
                    }
                });

                // 優先從 SQLite fifo_cache 打撈權威歷史對沖結算總表
                const dbHedged = [];
                try {
                    const fcRes = dbInstance.exec("SELECT stock_code, cache_data FROM fifo_cache");
                    if (fcRes && fcRes.length > 0 && fcRes[0].values) {
                        fcRes[0].values.forEach(row => {
                            const sc = String(row[0] || '').trim().padStart(4, '0');
                            try {
                                const parsed = JSON.parse(row[1] || '{}');
                                const list = (parsed.data && parsed.data.hedged_history) || parsed.hedged_history || [];
                                list.forEach(rec => {
                                    const sName = stockDictMap.value[sc] || stockDictMap.value[String(row[0]).trim()] || '---';
                                    dbHedged.push({
                                        code: sc,
                                        name: sName,
                                        broker: rec.broker || '---',
                                        buyDate: rec.buy_date || rec.buyDate || '---',
                                        sellDate: rec.sell_date || rec.sellDate || '---',
                                        shares: rec.shares || 0,
                                        buyCost: rec.buy_cost !== undefined ? rec.buy_cost : (rec.buyCost || 0),
                                        sellRevenue: rec.sell_revenue !== undefined ? rec.sell_revenue : (rec.sellRevenue || 0),
                                        profit: rec.profit !== undefined ? rec.profit : 0,
                                        roi: rec.roi !== undefined ? rec.roi : 0
                                    });
                                });
                            } catch (e) {}
                        });
                    }
                } catch (e) {
                    console.warn("fifo_cache 讀取略過:", e);
                }

                // 🎯 核心升級：以全量交易流水帳 trade_log 即時推算之 fallbackHedged 為最高權威！
                // 徹底打破因殘留之陳年舊快取 dbHedged 導致最新賣出交易（如賣出聯華）被永遠忽視的致命問題
                hedgedRecords.value = fallbackHedged.length > 0 ? fallbackHedged : dbHedged;

                // 🔄 雙向閉環：將最新推算出的對沖紀錄與庫存同步刷新至 SQLite fifo_cache 表
                try {
                    if (dbInstance && fallbackHedged.length > 0) {
                        const stockHedgeMap = {};
                        fallbackHedged.forEach(rec => {
                            const sc = String(rec.code || '').trim().padStart(4, '0');
                            if (!stockHedgeMap[sc]) stockHedgeMap[sc] = [];
                            stockHedgeMap[sc].push(rec);
                        });
                        Object.keys(stockHedgeMap).forEach(sc => {
                            const cachePayload = {
                                data: {
                                    hedged_history: stockHedgeMap[sc]
                                }
                            };
                            dbInstance.run(
                                "INSERT OR REPLACE INTO fifo_cache (stock_code, cache_data) VALUES (?, ?)",
                                [sc, JSON.stringify(cachePayload)]
                            );
                        });
                    }
                } catch (eCacheSync) {
                    console.warn("fifo_cache 回寫警告:", eCacheSync);
                }

                recentTradeLogs.value = parsedTrades;

                const flatFifo = [];
                Object.values(fifoMap).forEach(batches => {
                    batches.forEach(b => {
                        if (b.remainingShares > 0) flatFifo.push(b);
                    });
                });
                fifoInventory.value = flatFifo;

                // 5. 推算全市場最新基準交易日 (取所有表與雲端大腦的最大開市日期)
                let allDates = [];
                Object.values(priceMap).forEach(p => { if (p.date) allDates.push(String(p.date).replace(/\D/g, '')); });
                Object.values(heatmapMap).forEach(h => { if (h.dataDate) allDates.push(String(h.dataDate).replace(/\D/g, '')); });
                parsedTrades.forEach(t => { if (t.date) allDates.push(String(t.date).replace(/\D/g, '')); });
                if (marketSyncMeta.value && marketSyncMeta.value.marketDate) {
                    const mDigits = String(marketSyncMeta.value.marketDate).replace(/\D/g, '').slice(0, 8);
                    if (mDigits.length === 8) allDates.push(mDigits);
                }
                allDates = allDates.filter(d => d.length >= 8).sort().reverse();
                const latestMarketTradingDay = allDates.length > 0 ? allDates[0].slice(0, 8) : '20260331';

                // 本機最新快照收錄日期與最後同步時間 (用於計算今日盤後/籌碼行情之就緒門檻)
                const snapDateDigits = String(marketSyncMeta.value.marketDate || '').replace(/\D/g, '').slice(0, 8);
                const lastFetchStr = String(marketSyncMeta.value.fetchTime || '').trim();
                let lastFetchDate8 = '';
                let lastFetchTime6 = '';
                if (lastFetchStr) {
                    const parts = lastFetchStr.split(' ');
                    if (parts[0]) lastFetchDate8 = parts[0].replace(/\D/g, '').slice(0, 8);
                    if (parts[1]) lastFetchTime6 = parts[1].replace(/\D/g, '').padEnd(6, '0').slice(0, 6);
                }

                // 判斷本機已同步之行情門檻 (14:45盤後 / 16:35法人 / 20:35資券)
                const isSnapLatestMarket = Boolean(snapDateDigits && snapDateDigits >= latestMarketTradingDay);
                let currentSnapThresholdTime = '144500'; // 基礎門檻：14:45 盤後就緒
                if (isSnapLatestMarket && lastFetchDate8 === snapDateDigits) {
                    if (lastFetchTime6 >= '203500') {
                        currentSnapThresholdTime = '203500'; // 已同步資券籌碼
                    } else if (lastFetchTime6 >= '163500') {
                        currentSnapThresholdTime = '163500'; // 已同步法人籌碼
                    }
                }

                // 日期格式化輔助 (轉換為 YYYY/MM/DD)
                const formatDateClean = (dStr) => {
                    if (!dStr) return '';
                    const clean = String(dStr).trim().replace(/-/g, '/');
                    return clean.length >= 10 ? clean.slice(0, 10) : clean;
                };

                // 戰報時效日期時間格式化 (若含時間則格式化為 YYYY/MM/DD HH:mm)
                const formatReportDateTimeClean = (dStr) => {
                    if (!dStr) return '';
                    const clean = String(dStr).trim().replace(/-/g, '/');
                    if (clean.length >= 16) return clean.slice(0, 16);
                    if (clean.length >= 10) return clean.slice(0, 10);
                    return clean;
                };

                // 6. 讀取 my_stock (持股與自選觀察清單)
                const parsedStocks = [];
                try {
                    const stockRes = dbInstance.exec("SELECT 股票代號, 股票名稱, 個股股數, 損平價, 證券商, 特別關注 FROM my_stock");
                    if (stockRes.length > 0) {
                        stockRes[0].values.forEach(r => {
                            const code = String(r[0]).trim();
                            const name = String(r[1] || code).trim();
                            const shares = Number(r[2]) || 0;
                            const rawCost = Number(r[3]) || 0;
                            const costPrice = Number(rawCost.toFixed(2));
                            const broker = String(r[4] || '關注').trim();
                            const focusStatus = String(r[5] || '否').trim();
                            const uid = `${code}_${broker}`;

                            if (code && name && name !== code) {
                                stockDictMap.value[code] = name;
                                stockDictMap.value[code.padStart(4, '0')] = name;
                                stockDictMap.value[code.replace(/^0+/, '')] = name;
                            }

                            // 最新價格與日期
                            const pInfo = priceMap[code] || priceMap[code.padStart(4, '0')] || priceMap[code.replace(/^0+/, '')] || {};
                            const curPrice = pInfo.price || costPrice || 0;
                            const profit = shares > 0 ? Math.round((curPrice - costPrice) * shares) : 0;
                            const profitRate = costPrice > 0 ? (((curPrice - costPrice) / costPrice) * 100).toFixed(2) : 0;

                            // 戰報與策略特徵 (優先以 券商專屬戰報 uid 索引，找不到再 fallback 通用個股戰報)
                            const sInfo = strategyMap[uid] || strategyMap[`${code.padStart(4, '0')}_${broker}`] || strategyMap[code] || strategyMap[code.padStart(4, '0')] || strategyMap[code.replace(/^0+/, '')] || {};
                            const hmInfo = heatmapMap[code] || heatmapMap[code.padStart(4, '0')] || heatmapMap[code.replace(/^0+/, '')] || {};
                            const stratFeatures = hmInfo.strategyIndicators 
                                ? buildStrategyFeaturesFromDict(hmInfo.strategyIndicators, curPrice, code) 
                                : defaultFeatures.value;

                            // 6 燈技術指標 (支援「昨日 ➔ 今日」4 維動態漸近色：綠綠 / 綠紅 / 紅綠 / 紅紅)
                            const hmIndicators = hmInfo.indicators || {};
                            const hmPrevIndicators = hmInfo.prevIndicators || hmInfo.prev_indicators || hmIndicators;

                            const getIndicatorTag = (displayText, keyNames) => {
                                let currVal = undefined;
                                let prevVal = undefined;

                                for (const k of keyNames) {
                                    if (currVal === undefined && hmIndicators[k] !== undefined) currVal = hmIndicators[k];
                                    if (prevVal === undefined && hmPrevIndicators[k] !== undefined) prevVal = hmPrevIndicators[k];
                                }

                                if (currVal === undefined) currVal = -1;
                                if (prevVal === undefined) prevVal = currVal; // 兼容舊數據

                                const isPrevBull = (prevVal === 1);
                                const isCurrBull = (currVal === 1);

                                let bgStyle = '';
                                let tooltip = '';
                                let transitionType = '';

                                if (!isPrevBull && !isCurrBull) {
                                    // 🟢 ➔ 🟢 綠到綠 (持續偏空)
                                    transitionType = 'bear-bear';
                                    bgStyle = 'background: #00B050; color: white;';
                                    tooltip = `${displayText}：昨日偏空 ➔ 今日偏空 (持續偏空)`;
                                } else if (!isPrevBull && isCurrBull) {
                                    // 🟢 ➔ 🔴 綠到紅 (轉折翻紅 🔥)
                                    transitionType = 'bear-bull';
                                    bgStyle = 'background: linear-gradient(90deg, #00B050 0%, #00B050 15%, #FF4B4B 35%, #FF4B4B 100%); color: white;';
                                    tooltip = `${displayText}：昨日偏空 ➔ 今日轉強 (轉折翻紅 🔥)`;
                                } else if (isPrevBull && !isCurrBull) {
                                    // 🔴 ➔ 🟢 紅到綠 (轉折翻綠 ⚠️)
                                    transitionType = 'bull-bear';
                                    bgStyle = 'background: linear-gradient(90deg, #FF4B4B 0%, #FF4B4B 15%, #00B050 35%, #00B050 100%); color: white;';
                                    tooltip = `${displayText}：昨日偏多 ➔ 今日轉弱 (轉折翻綠 ⚠️)`;
                                } else {
                                    // 🔴 ➔ 🔴 紅到紅 (持續多頭)
                                    transitionType = 'bull-bull';
                                    bgStyle = 'background: #FF4B4B; color: white;';
                                    tooltip = `${displayText}：昨日偏多 ➔ 今日偏多 (持續多頭)`;
                                }

                                return {
                                    text: displayText,
                                    type: isCurrBull ? 'bull' : 'bear',
                                    transition: transitionType,
                                    bgStyle,
                                    tooltip
                                };
                            };

                            const getRsiIndicatorTag = () => {
                                let currVal = hmIndicators['RSI12'] !== undefined ? hmIndicators['RSI12'] : undefined;
                                let prevVal = hmPrevIndicators['RSI12'] !== undefined ? hmPrevIndicators['RSI12'] : undefined;

                                // Fallback: 支援從 strategyIndicators.rsi_info 推導
                                if (currVal === undefined && hmInfo.strategyIndicators && hmInfo.strategyIndicators.rsi_info) {
                                    const txt = String(hmInfo.strategyIndicators.rsi_info.text || '');
                                    const isSell = (txt.includes('一級反彈賣點') || txt.includes('二級反彈賣點') || txt.includes('三級終極賣點')) && 
                                                   !txt.includes('停止預估價位') && !txt.includes('目前無反彈賣信號');
                                    const rsiVal = hmInfo.strategyIndicators.rsi || curPrice;
                                    const isBuy = (hmInfo.strategyIndicators.rsi !== undefined && Number(hmInfo.strategyIndicators.rsi) <= 30.0) ||
                                                  (txt.includes('低吸點') || txt.includes('極限冰點') || txt.includes('強力反彈'));
                                    if (isBuy) currVal = 1;
                                    else if (isSell) currVal = -1;
                                    else currVal = 0;
                                }
                                if (currVal === undefined) currVal = 0;
                                if (prevVal === undefined) prevVal = currVal;

                                currVal = (currVal === 1 || currVal === 'red' || currVal === '1') ? 1 : ((currVal === -1 || currVal === 'green' || currVal === '-1') ? -1 : 0);
                                prevVal = (prevVal === 1 || prevVal === 'red' || prevVal === '1') ? 1 : ((prevVal === -1 || prevVal === 'green' || prevVal === '-1') ? -1 : 0);

                                const getColor = (v) => (v === 1 ? '#FF4B4B' : (v === -1 ? '#00B050' : '#64748b'));
                                const getLabel = (v) => (v === 1 ? '搶反彈低點' : (v === -1 ? '反彈預估賣' : '常態'));

                                const cColor = getColor(currVal);
                                const pColor = getColor(prevVal);
                                let bgStyle = '';
                                let tooltip = '';
                                let transitionType = `${prevVal}_to_${currVal}`;

                                if (prevVal === currVal) {
                                    bgStyle = `background: ${cColor}; color: white;`;
                                    if (currVal === 1) tooltip = 'RSI12：持續處於搶反彈低點 🔥';
                                    else if (currVal === -1) tooltip = 'RSI12：持續觸發反彈預估賣點 ⚠️';
                                    else tooltip = 'RSI12：常態平穩，無搶反彈/賣點信號 ⚪';
                                } else {
                                    bgStyle = `background: linear-gradient(90deg, ${pColor} 0%, ${pColor} 15%, ${cColor} 35%, ${cColor} 100%); color: white;`;
                                    tooltip = `RSI12：昨日${getLabel(prevVal)} ➔ 今日${getLabel(currVal)}`;
                                    if (currVal === 1) tooltip += ' (轉折翻紅搶反彈 🔥)';
                                    else if (currVal === -1) tooltip += ' (轉折翻綠預估賣 ⚠️)';
                                    else tooltip += ' (回歸常態 ⚪)';
                                }

                                return {
                                    text: 'RSI12',
                                    type: currVal === 1 ? 'bull' : (currVal === -1 ? 'bear' : 'neutral'),
                                    transition: transitionType,
                                    bgStyle,
                                    tooltip
                                };
                            };

                            const indicatorTags = [
                                getIndicatorTag('MTM金', ['MTM金']),
                                getIndicatorTag('OSC縮', ['OSC縮']),
                                getIndicatorTag('K趨', ['K趨', 'K超']),
                                getIndicatorTag('DIF趨', ['DIF趨', 'DIF超']),
                                getIndicatorTag('KD金', ['KD金']),
                                getIndicatorTag('MACD金', ['MACD金']),
                                getRsiIndicatorTag()
                            ];

                            // 時效比對 (對齊電腦端：✅ 即時新鮮 / ⚠️ 過期或落後)
                            const pDigits = String(pInfo.date || '').replace(/\D/g, '').slice(0, 8);
                            const hmDigits = String(hmInfo.dataDate || '').replace(/\D/g, '').slice(0, 8);

                            // 戰報紀錄時間 14 碼解析 (YYYYMMDDHHmmss，如 20261029100000)
                            const stratDigits14 = String(sInfo.recordTime || '').replace(/\D/g, '').padEnd(14, '0').slice(0, 14);
                            const stratDate8 = stratDigits14.slice(0, 8);
                            const stratTime6 = stratDigits14.slice(8, 14);

                            // 🎯 核心校驗：必須有實質戰報內容 (非空白底稿)
                            const hasActualReport = Boolean(
                                (sInfo.summary && sInfo.summary.trim()) || 
                                (sInfo.content && sInfo.content.trim()) || 
                                (sInfo.buyHigh && sInfo.buyHigh !== '---') || 
                                (sInfo.targetLow && sInfo.targetLow !== '---')
                            );

                            const isPriceFresh = Boolean(pDigits && pDigits === latestMarketTradingDay);

                            // 🎯 智能三色時效判定 (調用統一全域判定引擎 computeReportFreshnessLevel)：
                            const reportFreshnessLevel = computeReportFreshnessLevel(
                                sInfo.recordTime || '',
                                hasActualReport,
                                latestMarketTradingDay
                            );
                            const isReportFresh = (reportFreshnessLevel === 'green');

                            const isIndicatorFresh = Boolean(hmDigits && pDigits && hmDigits === pDigits);
                            const isStrategyFresh = Boolean(hmDigits && hmDigits === latestMarketTradingDay);

                            const priceDate = formatDateClean(pInfo.date) || '---';
                            const reportDate = formatReportDateTimeClean(sInfo.recordTime) || '最新';
                            const strategyDate = formatDateClean(hmInfo.dataDate) || (formatDateClean(pInfo.date) || '最新交易日');

                            // 建議買賣區間格式化 (精準對齊：buyLow<買<buyHigh ~ targetLow<賣<targetHigh)
                            const bL = sInfo.buyLow !== undefined && sInfo.buyLow !== null && String(sInfo.buyLow).trim() !== '' ? String(sInfo.buyLow).trim() : '';
                            const bH = sInfo.buyHigh !== undefined && sInfo.buyHigh !== null && String(sInfo.buyHigh).trim() !== '' ? String(sInfo.buyHigh).trim() : '';
                            const tL = sInfo.targetLow !== undefined && sInfo.targetLow !== null && String(sInfo.targetLow).trim() !== '' ? String(sInfo.targetLow).trim() : '';
                            const tH = sInfo.targetHigh !== undefined && sInfo.targetHigh !== null && String(sInfo.targetHigh).trim() !== '' ? String(sInfo.targetHigh).trim() : '';

                            let buySuggestionText = '---';
                            if (bL && bH) {
                                buySuggestionText = `${bL} ~ ${bH}`;
                            } else if (bH) {
                                buySuggestionText = `< ${bH}`;
                            } else if (costPrice) {
                                buySuggestionText = `< ${costPrice}`;
                            }

                            let sellSuggestionText = '---';
                            if (tL && tH) {
                                sellSuggestionText = `${tL} ~ ${tH}`;
                            } else if (tL) {
                                sellSuggestionText = `> ${tL}`;
                            }

                            const buyTarget = bH || (costPrice ? String(costPrice) : '---');
                            const sellTarget = tL || '---';

                            // 最新交易/分析時間 (供排序使用)
                            const latestDate = latestTradeDateMap[uid] || latestTradeDateMap[code] || hmInfo.dataDate || pInfo.date || '2026-01-01';

                            parsedStocks.push({
                                uid,
                                code,
                                name,
                                price: curPrice,
                                change: 0,
                                changePercent: 0,
                                shares,
                                broker,
                                costPrice,
                                profit,
                                profitRate,
                                focusStatus: focusStatus === '買' || focusStatus === '賣' ? focusStatus : '否',
                                signal: shares > 0 ? (profit >= 0 ? '🔴 多頭獲利' : '🟢 測底佈局') : '⚪ 觀察追蹤',
                                buyPriceTarget: buyTarget,
                                sellPriceTarget: sellTarget,
                                buyLow: bL,
                                buyHigh: bH,
                                targetLow: tL,
                                targetHigh: tH,
                                buySuggestionText,
                                sellSuggestionText,
                                buyRange: bL && bH ? `${bL} - ${bH}` : '---',
                                defensePrice: sInfo.defense ? String(sInfo.defense) : '---',
                                targetRange: tL && tH ? `${tL} - ${tH}` : '---',
                                indicatorTags,
                                strategyFeatures: stratFeatures,
                                summaryText: sInfo.summary || sInfo.content || '暫無策略總結，請於 PC 端進行全量掃描分析。',
                                fullStrategyContent: sInfo.content || sInfo.summary || '',
                                latestDate,
                                isPriceFresh,
                                isReportFresh,
                                reportFreshnessLevel,
                                isIndicatorFresh,
                                isStrategyFresh,
                                priceDate,
                                reportDate,
                                reportRawTime: sInfo.recordTime || '',
                                strategyDate
                            });
                        });
                    }
                } catch (e) {
                    console.warn("my_stock 讀取失敗:", e);
                }

                stockList.value = parsedStocks;
                if (stockHistoryCache) {
                    refreshRallyWarningsOnStockList();
                }
                loadCustomBrokersFromDb(dbInstance);
                autoSelectNonEmptyStockSubTab();

                // ⚡ 若記憶體或本機存有最新行情快照，立即全盤注入最新收盤價與 6 大指標 (拒絕現價為 0)
                if (currentMarketSnapshotData) {
                    applyMarketSnapshot(currentMarketSnapshotData);
                } else if (window.localforage) {
                    try {
                        const cachedSnap = await localforage.getItem('sentinel_market_snapshot');
                        if (cachedSnap) {
                            applyMarketSnapshot(cachedSnap);
                        }
                    } catch (e) {}
                }

                // 儲存最新 SQLite 實例至專屬帳號 IndexedDB 沙盒
                await saveDbToIndexedDb();

                // 重新渲染資產配置甜甜圈圖
                renderAssetChart();
                updateLocalDbStats();
                checkUnsyncedStatus();
                return true;
            } catch (err) {
                console.error("載入 SQLite 資料庫失敗:", err);
                alert("❌ 解析 SQLite 資料庫失敗：" + err.message);
                return false;
            }
        };

        // 🧭 單次智慧子分頁定位：當目前子分頁 (預設現役持股區) 為 0 檔時，依序單次尋找有股票的分頁 (holding ➔ starred ➔ watchlist)；若全空則固定停在 holding，100% 杜絕無限 Loop
        const autoSelectNonEmptyStockSubTab = () => {
            const list = stockList.value || [];
            const activeHoldingCodes = new Set(
                list.filter(s => s.broker !== '關注' && Number(s.shares || 0) > 0).map(s => s.code)
            );
            const hasHolding = list.some(s => Number(s.shares || 0) > 0);
            const hasStarred = list.some(s => s.focusStatus === '買' || s.focusStatus === '賣');
            const hasWatchlist = list.some(s => (Number(s.shares || 0) === 0 || s.broker === '關注') && !activeHoldingCodes.has(s.code));

            if (stockSubTab.value === 'holding' && hasHolding) return;
            if (stockSubTab.value === 'starred' && hasStarred) return;
            if (stockSubTab.value === 'watchlist' && hasWatchlist) return;

            if (hasHolding) {
                stockSubTab.value = 'holding';
            } else if (hasStarred) {
                stockSubTab.value = 'starred';
            } else if (hasWatchlist) {
                stockSubTab.value = 'watchlist';
            } else {
                stockSubTab.value = 'holding';
            }
        };

        // ─── 計算屬性：持股清單與券商篩選 ───
        const holdingStocks = computed(() => stockList.value.filter(s => s.shares > 0));

        // 真實證券商清單 (只取該帳號 DB 中真實存在的券商與自訂新增券商，絕不寫死預塞玉山證券)
        const activeBrokers = computed(() => {
            const set = new Set();
            stockList.value.forEach(s => { if (s.broker && s.broker !== '關注') set.add(s.broker); });
            recentTradeLogs.value.forEach(t => { if (t.broker && t.broker !== '關注') set.add(t.broker); });
            customBrokersList.value.forEach(b => { if (b && b !== '關注') set.add(b); });
            return Array.from(set).filter(Boolean);
        });

        // 資產總覽可用券商清單 (對齊地端：全部 / 玉山 / 中信 ...)
        const availableBrokers = computed(() => {
            return ['全部', ...activeBrokers.value];
        });

        // 依券商過濾後的持股
        const filteredHoldingStocks = computed(() => {
            if (selectedBrokerFilter.value === '全部') {
                return holdingStocks.value;
            }
            return holdingStocks.value.filter(s => s.broker === selectedBrokerFilter.value);
        });

        // ─── 計算屬性：資產總覽數據 (隨券商篩選即時聯動) ───
        const summary = computed(() => {
            let totalMarket = 0;
            let totalCost = 0;
            filteredHoldingStocks.value.forEach(s => {
                totalMarket += (s.price || 0) * (s.shares || 0);
                totalCost += (s.costPrice || 0) * (s.shares || 0);
            });
            const profit = Math.round(totalMarket - totalCost);
            const rate = totalCost > 0 ? ((profit / totalCost) * 100).toFixed(2) : '0.00';

            // 依選定券商計算歷史已實現收益與對沖買入總成本 (歷史銷帳)
            const currentBroker = selectedBrokerFilter.value;
            const validHedged = hedgedRecords.value.filter(r => {
                if (currentBroker === '全部') return true;
                return r.broker === currentBroker;
            });
            const totalRealized = Math.round(validHedged.reduce((sum, r) => sum + (Number(r.profit) || 0), 0));
            const realizedCost = Math.round(validHedged.reduce((sum, r) => sum + (Number(r.buyCost) || 0), 0));
            const realizedRate = realizedCost > 0 ? ((totalRealized / realizedCost) * 100).toFixed(2) : '0.00';
            // 全域綜合投資報酬率 ROI (保留欄位相容)
            const totalRoi = totalCost > 0 ? (((profit + totalRealized) / totalCost) * 100).toFixed(2) : '0.00';

            return {
                totalMarketValue: totalMarket,
                totalCost: totalCost,
                unrealizedProfit: profit,
                unrealizedProfitRate: rate,
                realizedProfit: totalRealized,
                realizedCost: realizedCost,
                realizedProfitRate: realizedRate,
                totalRoi: totalRoi,
                hedgedCount: validHedged.length
            };
        });

        // ─── 計算屬性：篩選後的歷史對沖結算總表 (與券商及關鍵字連動) ───
        const filteredHedgedRecords = computed(() => {
            const broker = selectedBrokerFilter.value;
            const kw = hedgedSearchKeyword.value.trim().toLowerCase();
            let list = hedgedRecords.value.filter(r => {
                if (broker !== '全部' && r.broker !== broker) return false;
                if (kw) {
                    const matchCode = String(r.code || '').toLowerCase().includes(kw);
                    const matchName = String(r.name || '').toLowerCase().includes(kw);
                    const matchBroker = String(r.broker || '').toLowerCase().includes(kw);
                    if (!matchCode && !matchName && !matchBroker) return false;
                }
                return true;
            });
            // 排序：依賣出時間由新到舊 (最新對沖在最上方)
            return list.sort((a, b) => {
                const dateA = String(a.sellDate || '').replace(/\D/g, '');
                const dateB = String(b.sellDate || '').replace(/\D/g, '');
                return dateB.localeCompare(dateA);
            });
        });

        // 點擊「已實現收益」KPI 卡片可直達並展開對沖結算總表
        const scrollToHedgedSummary = () => {
            isHedgedSummaryExpanded.value = true;
            nextTick(() => {
                const el = document.getElementById('hedgedSummarySection');
                if (el) {
                    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            });
        };

        // ─── 計算屬性：個股戰報分類與「依交易日新到舊」排序 ───
        const starredStocks = computed(() => {
            const list = stockList.value || [];
            return list.filter(s => {
                // 基礎門檻：必須是特別關注池中的標的
                const isStarred = s.focusStatus === '買' || s.focusStatus === '賣';
                if (!isStarred) return false;

                // 1. 買賣方向過濾
                if (starredFilters.direction === '買' && s.focusStatus !== '買') return false;
                if (starredFilters.direction === '賣' && s.focusStatus !== '賣') return false;

                // 1.5 持股 / 關注狀態過濾
                if (starredFilters.holdingStatus === 'holding' && !(Number(s.shares || 0) > 0)) return false;
                if (starredFilters.holdingStatus === 'watch' && Number(s.shares || 0) > 0) return false;

                // 2. 指標特徵多選過濾 (若有勾選指標特徵，需符合勾選項)
                if (hasActiveIndicatorFilters.value) {
                    let matchAny = false;
                    if (starredFilters.oscChange && checkStockIndicatorMatch(s, 'oscChange')) matchAny = true;
                    if (starredFilters.rsiChange && checkStockIndicatorMatch(s, 'rsiChange')) matchAny = true;
                    if (starredFilters.rsiKeep && checkStockIndicatorMatch(s, 'rsiKeep')) matchAny = true;
                    if (!matchAny) return false;
                }

                return true;
            });
        });

        // ─── 計算屬性：自選觀察池 (對齊地端：已買進實質持股之個股，嚴格排除於關注區之外) ───
        const watchlistStocks = computed(() => {
            const activeHoldingCodes = new Set(
                (stockList.value || [])
                    .filter(s => s.broker !== '關注' && Number(s.shares || 0) > 0)
                    .map(s => s.code)
            );
            return (stockList.value || []).filter(s => {
                const isZeroOrWatch = Number(s.shares || 0) === 0 || s.broker === '關注';
                return isZeroOrWatch && !activeHoldingCodes.has(s.code);
            });
        });

        const currentFilteredStocks = computed(() => {
            let baseList = [];
            if (stockSubTab.value === 'holding') baseList = filteredHoldingStocks.value;
            else if (stockSubTab.value === 'starred') baseList = starredStocks.value;
            else if (stockSubTab.value === 'watchlist') baseList = watchlistStocks.value;

            // ⚠️ 快速篩選戰報過期/待更新個股 (isReportFresh === false)
            if (onlyExpiredReports.value) {
                baseList = baseList.filter(s => !s.isReportFresh);
            }

            // 📅 快速篩選近期除息個股 (過去 10 天 ～ 未來 14 天)
            if (onlyExDividends.value) {
                baseList = baseList.filter(s => {
                    const item = exDividendsMap.value[String(s.code).trim()];
                    if (!item) return false;
                    if (typeof item.daysLeft === 'number' && (item.daysLeft < -10 || item.daysLeft > 14)) return false;
                    return true;
                });
            }

            // 搜尋過濾
            if (stockSearchQuery.value.trim()) {
                const q = stockSearchQuery.value.trim().toLowerCase();
                baseList = baseList.filter(s => s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q) || (s.broker && s.broker.toLowerCase().includes(q)));
            }

            // 🌟 嚴格依「最新交易日由新到舊」降冪排序 (對齊地端)
            return [...baseList].sort((a, b) => {
                const dateA = String(a.latestDate || '');
                const dateB = String(b.latestDate || '');
                return dateB.localeCompare(dateA);
            });
        });

        // ─── 計算屬性：交易 FIFO 時間範圍與關鍵字篩選 (近1周 / 近2周 / 近1月 / 近3月 / 全部 + 代號/名稱/券商模糊搜尋) ───
        const filteredTradeLogs = computed(() => {
            let logs = recentTradeLogs.value;

            // 1. 時間範圍過濾
            if (tradeDateRangeFilter.value !== '全部') {
                const now = new Date();
                let daysLimit = 3650;
                if (tradeDateRangeFilter.value === '近1周') daysLimit = 7;
                else if (tradeDateRangeFilter.value === '近2周') daysLimit = 14;
                else if (tradeDateRangeFilter.value === '近1月') daysLimit = 30;
                else if (tradeDateRangeFilter.value === '近3月') daysLimit = 90;

                const cutoff = new Date(now.getTime() - daysLimit * 24 * 60 * 60 * 1000);

                logs = logs.filter(log => {
                    if (!log.date) return true;
                    const logDate = new Date(log.date.replace(/\//g, '-'));
                    return !isNaN(logDate) && logDate >= cutoff;
                });
            }

            // 2. 關鍵字過濾 (代號、名稱、券商)
            if (tradeSearchKeyword.value && tradeSearchKeyword.value.trim()) {
                const kw = tradeSearchKeyword.value.trim().toLowerCase();
                logs = logs.filter(log => {
                    const c = String(log.code || '').toLowerCase();
                    const n = String(log.name || '').toLowerCase();
                    const b = String(log.broker || '').toLowerCase();
                    return c.includes(kw) || n.includes(kw) || b.includes(kw);
                });
            }

            return logs;
        });

        // ─── 跳轉至交易 FIFO 並帶入代號過濾 ───
        const goToTradeHistory = (code) => {
            tradeSearchKeyword.value = String(code || '').trim();
            tradeDateRangeFilter.value = '全部'; // 自動切為全部避免日期範圍隱藏歷史紀錄
            currentTab.value = 'fifo';
            nextTick(() => {
                window.scrollTo({ top: 0, behavior: 'smooth' });
            });
        };

        // ─── ECharts 資產配置圓餅圖 ───
        let chartInstance = null;
        const renderAssetChart = () => {
            nextTick(() => {
                const chartDom = document.getElementById('assetChart');
                if (!chartDom) return;
                
                if (chartInstance) {
                    try {
                        chartInstance.dispose();
                    } catch (e) {}
                    chartInstance = null;
                }

                const isDark = theme.value === 'dark';
                chartInstance = echarts.init(chartDom, isDark ? 'dark' : null, { renderer: 'canvas', devicePixelRatio: Math.max(window.devicePixelRatio || 1, 2) });

                const chartData = filteredHoldingStocks.value.map(s => ({
                    name: `${s.name} (${s.code})`,
                    value: Math.round((s.price || 0) * (s.shares || 0)),
                    profitRate: parseFloat(s.profitRate || 0)
                }));

                const option = {
                    backgroundColor: 'transparent',
                    tooltip: {
                        trigger: 'item',
                        formatter: (params) => {
                            const d = params.data || {};
                            const rate = typeof d.profitRate === 'number' ? d.profitRate : 0;
                            const isUp = rate >= 0;
                            const rateColor = isUp ? '#f43f5e' : '#10b981'; // 紅漲綠跌 (台股規範)
                            const sign = isUp ? '+' : '';
                            const rateText = `${sign}${rate.toFixed(2)}%`;
                            return `<div style="font-weight:bold;margin-bottom:2px;font-size:12px;">${params.name}</div>` +
                                   `<div style="font-size:11px;">市值: <strong>$${(params.value || 0).toLocaleString()}</strong> (${params.percent}%)</div>` +
                                   `<div style="font-size:11px;">收益率: <span style="color:${rateColor};font-weight:bold;">${rateText}</span></div>`;
                        },
                        textStyle: { fontSize: 11 }
                    },
                    legend: {
                        orient: 'horizontal',
                        bottom: 0,
                        left: 'center',
                        itemWidth: 8,
                        itemHeight: 8,
                        itemGap: 6,
                        textStyle: { color: isDark ? '#94a3b8' : '#64748b', fontSize: 10 }
                    },
                    series: [
                        {
                            name: '持股配置',
                            type: 'pie',
                            radius: ['34%', '54%'],
                            center: ['50%', '30%'],
                            avoidLabelOverlap: true,
                            itemStyle: {
                                borderRadius: 6,
                                borderColor: isDark ? '#0f172a' : '#ffffff',
                                borderWidth: 2
                            },
                            label: { show: false },
                            emphasis: {
                                label: {
                                    show: true,
                                    fontSize: 12,
                                    fontWeight: 'bold',
                                    color: isDark ? '#ffffff' : '#0f172a'
                                }
                            },
                            data: chartData
                        }
                    ]
                };
                chartInstance.setOption(option);
                chartInstance.resize();
            });
        };

        // 監聽分頁與券商篩選切換 (保留個股展開狀態，並支援切回平滑定錨)
        let lastStocksScrollTop = 0;
        watch(currentTab, (newTab, oldTab) => {
            if (oldTab === 'stocks') {
                lastStocksScrollTop = window.scrollY || document.documentElement.scrollTop;
            }
            if (newTab === 'stocks') {
                nextTick(() => {
                    setTimeout(() => {
                        const openedUids = Array.from(expandedStockUids.value);
                        if (openedUids.length > 0) {
                            const targetEl = document.getElementById(`stock-card-${openedUids[0]}`);
                            if (targetEl) {
                                targetEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                                return;
                            }
                        }
                        if (lastStocksScrollTop > 0) {
                            window.scrollTo({ top: lastStocksScrollTop, behavior: 'smooth' });
                        }
                    }, 50);
                });
            }
            if (newTab === 'dashboard') {
                nextTick(() => {
                    setTimeout(renderAssetChart, 50);
                });
            }
        });

        watch(stockSubTab, () => {
            expandedStockUids.value.clear();
        });

        watch(selectedBrokerFilter, () => {
            renderAssetChart();
        });

        // ─── 卡片展開 / 收合控制 (手風琴模式：瞬時高度補償 + 單向平滑定錨) ───
        const isExpanded = (uid) => expandedStockUids.value.has(uid);
        const toggleStockExpand = (uid) => {
            if (expandedStockUids.value.has(uid)) {
                expandedStockUids.value.clear();
                return;
            }

            // 1. 偵測目前已展開的卡片與點擊目標卡片的相對位置
            const targetEl = document.getElementById(`stock-card-${uid}`);
            const oldDetailEl = document.querySelector('.stock-detail-body');
            let heightCompensation = 0;

            if (targetEl && oldDetailEl) {
                const targetRect = targetEl.getBoundingClientRect();
                const oldDetailRect = oldDetailEl.getBoundingClientRect();

                // 如果舊卡片位於點擊目標的上方 (由上往下點擊)
                if (oldDetailRect.top < targetRect.top) {
                    // 取得舊卡片收合將損失的高度
                    heightCompensation = oldDetailEl.offsetHeight;
                }
            }

            // 2. 切換展開狀態 (Vue 響應式更新)
            expandedStockUids.value.clear();
            expandedStockUids.value.add(uid);

            // 3. 在同一幀內瞬間補償滾動軸位置，完全抵消塌陷拉扯
            if (heightCompensation > 0) {
                window.scrollBy(0, -heightCompensation);
            }

            // 4. 等待 DOM 更新後，從當前平穩位置一次性平滑滑動至頂端對齊
            nextTick(() => {
                requestAnimationFrame(() => {
                    const newTargetEl = document.getElementById(`stock-card-${uid}`);
                    if (newTargetEl) {
                        const headerOffset = 64; // Sticky Header 避讓高度
                        const elementTop = newTargetEl.getBoundingClientRect().top;
                        const targetScrollY = elementTop + window.pageYOffset - headerOffset;
                        
                        window.scrollTo({
                            top: Math.max(0, targetScrollY),
                            behavior: 'smooth'
                        });
                    }
                });
            });
        };

        // 特別關注切換循環：否 ➔ 買 (▲) ➔ 賣 (▼) ➔ 否
        // ─── ⚡ 特別關注：依青紅燈指標全新標記模組 ───
        const showAutoTagModal = ref(false);
        const defaultAutoTagPrefs = {
            oscChange: true,
            rsiChange: true,
            rsiKeep: true,
            clearOld: true
        };
        let storedAutoTagPrefs = defaultAutoTagPrefs;
        try {
            const rawPrefs = localStorage.getItem('sentinel_autotag_prefs');
            if (rawPrefs) {
                storedAutoTagPrefs = { ...defaultAutoTagPrefs, ...JSON.parse(rawPrefs) };
            }
        } catch (e) {}

        const autoTagOptions = reactive({ ...storedAutoTagPrefs });

        const openAutoTagModal = () => {
            showAutoTagModal.value = true;
        };

        const runAutoTagIndicators = async () => {
            if (!autoTagOptions.oscChange && !autoTagOptions.rsiChange && !autoTagOptions.rsiKeep) {
                alert('⚠️ 請至少勾選一項指標規則（OSC縮 變、RSI12 變 或 RSI12 持續）！');
                return;
            }

            // 儲存勾選偏好
            try {
                localStorage.setItem('sentinel_autotag_prefs', JSON.stringify({
                    oscChange: autoTagOptions.oscChange,
                    rsiChange: autoTagOptions.rsiChange,
                    rsiKeep: autoTagOptions.rsiKeep,
                    clearOld: autoTagOptions.clearOld
                }));
            } catch (e) {}

            showAutoTagModal.value = false;

            const list = stockList.value || [];
            if (list.length === 0) {
                showToast('⚠️ 目前清單中無任何股票！', 2500);
                return;
            }

            let buyCount = 0;
            let sellCount = 0;
            let resetCount = 0;
            let changedCount = 0;
            const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);

            for (const stock of list) {
                const tags = Array.isArray(stock.indicatorTags) ? stock.indicatorTags : [];
                const oscTag = tags.find(t => t.text === 'OSC縮');
                const rsiTag = tags.find(t => t.text === 'RSI12');

                let shouldBuy = false;
                let shouldSell = false;

                // 1. 【OSC縮 變】（昨今轉折：轉紅 ➔ 買，轉綠 ➔ 賣）
                if (autoTagOptions.oscChange && oscTag) {
                    if (oscTag.transition === 'bear-bull') shouldBuy = true;
                    if (oscTag.transition === 'bull-bear') shouldSell = true;
                }

                // 2. 【RSI12 變】（昨今轉折：轉紅搶反彈 ➔ 買，轉綠預估賣 ➔ 賣）
                if (autoTagOptions.rsiChange && rsiTag) {
                    if (rsiTag.type === 'bull' && rsiTag.transition !== '1_to_1') shouldBuy = true;
                    if (rsiTag.type === 'bear' && rsiTag.transition !== '-1_to_-1') shouldSell = true;
                }

                // 3. 【RSI12 持續】（狀態持續：紅紅 ➔ 買，綠綠 ➔ 賣，灰灰不管）
                if (autoTagOptions.rsiKeep && rsiTag) {
                    if (rsiTag.transition === '1_to_1') shouldBuy = true;
                    if (rsiTag.transition === '-1_to_-1') shouldSell = true;
                }

                // 綜合判定
                let targetStatus = '否';
                if (shouldBuy && !shouldSell) {
                    targetStatus = '買';
                    buyCount++;
                } else if (shouldSell && !shouldBuy) {
                    targetStatus = '賣';
                    sellCount++;
                } else if (shouldBuy && shouldSell) {
                    // 若同時出現買與賣，以風險防守「賣」為優先
                    targetStatus = '賣';
                    sellCount++;
                } else {
                    // 皆未成立
                    if (autoTagOptions.clearOld) {
                        targetStatus = '否';
                        if (stock.focusStatus && stock.focusStatus !== '否') resetCount++;
                    } else {
                        // 累加模式：保留原來的標記
                        targetStatus = stock.focusStatus || '否';
                    }
                }

                // 若狀態改變，覆蓋更新記憶體並寫入 SQLite (以 股票代號, 證券商 獨立覆蓋)
                if (stock.focusStatus !== targetStatus) {
                    stock.focusStatus = targetStatus;
                    changedCount++;
                    if (dbInstance) {
                        try {
                            dbInstance.run(
                                "UPDATE my_stock SET 特別關注 = ?, focus_updated_at = ? WHERE 股票代號 = ? AND 證券商 = ?",
                                [targetStatus, nowStr, stock.code, stock.broker]
                            );
                        } catch (eDb) {}
                    }
                }
            }

            if (dbInstance && changedCount > 0) {
                try {
                    await saveDbToIndexedDb();
                    hasUnsyncedChanges.value = true;
                } catch (eSave) {}
            }

            let msg = `🎉 指標標記完成！共標記 ${buyCount} 檔關注買、${sellCount} 檔關注賣`;
            if (autoTagOptions.clearOld && resetCount > 0) {
                msg += `（重置 ${resetCount} 檔舊標記）`;
            }
            showToast(msg, 4000);
        };

        const cycleFocusStatus = (stock) => {
            if (!stock.focusStatus || stock.focusStatus === '否') {
                stock.focusStatus = '買';
            } else if (stock.focusStatus === '買') {
                stock.focusStatus = '賣';
            } else {
                stock.focusStatus = '否';
            }
            if (dbInstance) {
                try {
                    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
                    dbInstance.run("UPDATE my_stock SET 特別關注 = ?, focus_updated_at = ? WHERE 股票代號 = ? AND 證券商 = ?", [stock.focusStatus, nowStr, stock.code, stock.broker]);
                    saveDbToIndexedDb();
                } catch (e) {}
            }
        };

        const setFocusStatus = (stock, status) => {
            stock.focusStatus = status;
            if (dbInstance) {
                try {
                    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
                    dbInstance.run("UPDATE my_stock SET 特別關注 = ?, focus_updated_at = ? WHERE 股票代號 = ? AND 證券商 = ?", [status, nowStr, stock.code, stock.broker]);
                    saveDbToIndexedDb();
                } catch (e) {}
            }
        };

        const saveDbToIndexedDb = async () => {
            if (dbInstance && window.localforage) {
                const u8 = dbInstance.export();
                const userKey = getUserDbStorageKey(googleUser.value.email);
                await localforage.setItem(userKey, u8.buffer);
            }
        };

        // 數字格式化 (加入千分位)
        const formatNumber = (num) => {
            if (num === null || num === undefined) return '0';
            return num.toLocaleString('en-US');
        };

        // ─── 輔助：流水帳日期時間格式化 (顯示 日期+時間) ───
        const formatTradeDate = (dStr) => {
            if (!dStr) return '';
            const clean = String(dStr).trim().replace(/-/g, '/');
            // 若包含時分 (例如 2026/10/07 13:50:00 或 2026/10/07 13:50)，完整顯示到分 (長度16)
            if (clean.length >= 16) {
                return clean.slice(0, 16);
            }
            return clean;
        };

        // ─── 快速記帳 / 修改交易 Modal 彈窗控制 ───
        const showTradeModal = ref(false);
        const isEditingTrade = ref(false);
        const editingTradeId = ref(null);

        const getNowDateStr = () => {
            const now = new Date();
            const pad = (n) => String(n).padStart(2, '0');
            return `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}`;
        };

        const getNowDateTimeStr = () => {
            const now = new Date();
            const pad = (n) => String(n).padStart(2, '0');
            return `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
        };

        const isAddingNewBroker = ref(false);
        const newBrokerInput = ref('');
        const commonTaiwanBrokers = [
            '元大證券', '凱基證券', '富邦證券', '永豐金證券',
            '國泰證券', '玉山證券', '群益金鼎', '台新證券',
            '華南永昌', '兆豐證券', '統一證券', '口袋證券'
        ];

        const tradeForm = ref({
            action: '買進',
            broker: '關注',
            code: '',
            name: '',
            price: null,
            shares: null,
            date: getNowDateStr()
        });

        const onBrokerSelect = async (brokerName) => {
            // 若使用者在「➕ 新增券商」輸入框已打字，但沒按確認就直接點了其他券商(如「關注」)，自動先幫他把剛輸入的券商存起來！
            if (isAddingNewBroker.value && String(newBrokerInput.value || '').trim()) {
                const pendingTyped = String(newBrokerInput.value || '').trim();
                if (pendingTyped && pendingTyped !== '關注') {
                    await addCustomBrokerToDb(pendingTyped);
                }
            }
            isAddingNewBroker.value = false;
            newBrokerInput.value = '';
            tradeForm.value.broker = brokerName;
            if (brokerName === '關注') {
                tradeForm.value.price = 0;
                tradeForm.value.shares = 1;
            } else {
                if (tradeForm.value.price === 0 && tradeForm.value.shares === 1) {
                    const trimmed = (tradeForm.value.code || '').trim();
                    const matched = stockList.value.find(s => s.code === trimmed);
                    tradeForm.value.price = matched ? matched.price : null;
                    tradeForm.value.shares = null;
                }
            }
        };

        // 判斷該證券商是否尚無任何持股與歷史交易紀錄，可安全顯示「×」移除
        const canRemoveBroker = (brokerName) => {
            const clean = String(brokerName || '').trim();
            if (!clean || clean === '關注') return false;
            const hasStock = (stockList.value || []).some(s => String(s.broker || '').trim() === clean);
            const hasTrade = (recentTradeLogs.value || []).some(t => String(t.broker || '').trim() === clean);
            return !hasStock && !hasTrade;
        };

        // 點擊券商膠囊右側的小「×」移除空白自訂券商
        const removeCustomBroker = async (brokerName) => {
            const clean = String(brokerName || '').trim();
            if (!clean || clean === '關注') return;
            if (!canRemoveBroker(clean)) {
                alert(`⚠️ 證券商「${clean}」目前尚有持股或歷史交易紀錄，無法移除！`);
                return;
            }
            await removeCustomBrokerFromDb(clean);
            if (selectedBrokerFilter.value === clean) {
                selectedBrokerFilter.value = '全部';
            }
            if (tradeForm.value.broker === clean) {
                const remaining = activeBrokers.value.filter(b => b && b !== '關注' && b !== clean);
                await onBrokerSelect(remaining.length > 0 ? remaining[0] : '關注');
            }
            showToast(`🗑️ 已移除證券商：${clean}`, 2000);
        };

        const startAddNewBroker = () => {
            isAddingNewBroker.value = true;
            newBrokerInput.value = '';
            if (tradeForm.value.price === 0 && tradeForm.value.shares === 1) {
                const trimmed = (tradeForm.value.code || '').trim();
                const matched = stockList.value.find(s => s.code === trimmed);
                tradeForm.value.price = matched ? matched.price : null;
                tradeForm.value.shares = null;
            }
        };

        const confirmAddNewBroker = async () => {
            const clean = String(newBrokerInput.value || '').trim();
            if (!clean) {
                alert('請輸入證券商名稱！');
                return;
            }
            isAddingNewBroker.value = false;
            newBrokerInput.value = '';
            if (clean !== '關注') {
                await addCustomBrokerToDb(clean);
            }
            await onBrokerSelect(clean);
            showToast(`✅ 已新增並選取證券商：${clean}`, 2000);
        };

        const selectQuickNewBroker = async (brokerName) => {
            const clean = String(brokerName || '').trim();
            if (!clean) return;
            isAddingNewBroker.value = false;
            newBrokerInput.value = '';
            await addCustomBrokerToDb(clean);
            await onBrokerSelect(clean);
            showToast(`✅ 已新增並選取證券商：${clean}`, 2000);
        };

        const onBrokerInputChange = () => {
            if (tradeForm.value.broker === '關注') {
                tradeForm.value.price = 0;
                tradeForm.value.shares = 1;
            }
        };

        const onCodeInput = () => {
            const raw = tradeForm.value.code ? String(tradeForm.value.code).trim() : '';
            if (!raw) return;

            // 1. 多維代號比對 (原始、補0成4/5/6碼、去前導0)
            const keysToTry = [
                raw,
                raw.padStart(4, '0'),
                raw.padStart(5, '0'),
                raw.padStart(6, '0'),
                raw.replace(/^0+/, '')
            ];

            let foundName = '';
            for (const k of keysToTry) {
                if (stockDictMap.value && stockDictMap.value[k]) {
                    foundName = stockDictMap.value[k];
                    break;
                }
            }

            // 2. 若字典未找到，再找現有 stockList 或 recentTradeLogs
            if (!foundName) {
                const matchedInList = stockList.value.find(s => keysToTry.includes(s.code));
                if (matchedInList && matchedInList.name) {
                    foundName = matchedInList.name;
                } else {
                    const matchedInLogs = recentTradeLogs.value.find(t => keysToTry.includes(t.code));
                    if (matchedInLogs && matchedInLogs.name) {
                        foundName = matchedInLogs.name;
                    }
                }
            }

            if (foundName) {
                tradeForm.value.name = foundName;
            }

            // 3. 現價與券商輔助帶入
            const matchedStock = stockList.value.find(s => keysToTry.includes(s.code));
            if (matchedStock) {
                if (tradeForm.value.broker !== '關注' && (tradeForm.value.price === null || tradeForm.value.price === 0)) {
                    tradeForm.value.price = matchedStock.price;
                }
                if (matchedStock.broker && !tradeForm.value.broker) {
                    tradeForm.value.broker = matchedStock.broker;
                }
            }
        };

        const openTradeModal = (targetStock = null, editingLog = null) => {
            isAddingNewBroker.value = false;
            newBrokerInput.value = '';
            const existingRealBrokers = activeBrokers.value.filter(b => b && b !== '關注');

            // 🌟 檢索交易流水帳 (recentTradeLogs 依時間降序)，找到最新一筆實質交易的證券商
            const latestRealTrade = (recentTradeLogs.value || []).find(t => t.broker && t.broker !== '關注');
            const defaultBrokerFromLatest = (latestRealTrade && latestRealTrade.broker) 
                ? latestRealTrade.broker 
                : (existingRealBrokers[0] || '關注');

            if (editingLog) {
                isEditingTrade.value = true;
                editingTradeId.value = editingLog.id;
                tradeForm.value.action = editingLog.action || '買進';
                tradeForm.value.broker = editingLog.broker || defaultBrokerFromLatest;
                tradeForm.value.code = editingLog.code;
                tradeForm.value.name = editingLog.name;
                tradeForm.value.price = editingLog.price;
                tradeForm.value.shares = editingLog.shares;
                tradeForm.value.date = editingLog.date ? editingLog.date.slice(0, 10).replace(/\//g, '-') : getNowDateStr();
            } else if (targetStock) {
                isEditingTrade.value = false;
                editingTradeId.value = null;
                tradeForm.value.action = '買進';
                tradeForm.value.code = targetStock.code;
                tradeForm.value.name = targetStock.name;

                if (targetStock.broker && targetStock.broker !== '關注') {
                    // 若是從持股清單點進來，維持該股票的原持有券商
                    tradeForm.value.broker = targetStock.broker;
                    tradeForm.value.price = targetStock.price;
                    tradeForm.value.shares = null;
                } else if (defaultBrokerFromLatest && defaultBrokerFromLatest !== '關注') {
                    // 🌟 從自選池點選「錄入交易」：優先預設帶入最後一筆交易的證券商
                    tradeForm.value.broker = defaultBrokerFromLatest;
                    tradeForm.value.price = targetStock.price;
                    tradeForm.value.shares = null;
                } else if (existingRealBrokers.length > 0) {
                    tradeForm.value.broker = existingRealBrokers[0];
                    tradeForm.value.price = targetStock.price;
                    tradeForm.value.shares = null;
                } else {
                    // 全新帳號尚無任何真實券商：自動展開「➕ 新增券商」引導選取或輸入第一家券商
                    tradeForm.value.broker = '';
                    isAddingNewBroker.value = true;
                    tradeForm.value.price = targetStock.price;
                    tradeForm.value.shares = null;
                }
                tradeForm.value.date = getNowDateStr();
            } else {
                isEditingTrade.value = false;
                editingTradeId.value = null;
                tradeForm.value.action = '買進';
                if (selectedBrokerFilter.value !== '全部' && selectedBrokerFilter.value !== '關注') {
                    tradeForm.value.broker = selectedBrokerFilter.value;
                } else if (defaultBrokerFromLatest && defaultBrokerFromLatest !== '關注') {
                    // 🌟 新增交易記錄：預設選取最後一筆交易的證券商！
                    tradeForm.value.broker = defaultBrokerFromLatest;
                } else if (existingRealBrokers.length > 0) {
                    tradeForm.value.broker = existingRealBrokers[0];
                } else {
                    tradeForm.value.broker = '關注';
                }
                tradeForm.value.code = '';
                tradeForm.value.name = '';
                if (tradeForm.value.broker === '關注') {
                    tradeForm.value.price = 0;
                    tradeForm.value.shares = 1;
                } else {
                    tradeForm.value.price = null;
                    tradeForm.value.shares = null;
                }
                tradeForm.value.date = getNowDateStr();
            }
            showTradeModal.value = true;
        };

        const saveTradeRecord = async () => {
            // 若正處於「➕ 新增券商」輸入狀態且使用者已填寫名稱，直接採納並儲存該新券商
            if (isAddingNewBroker.value && String(newBrokerInput.value || '').trim()) {
                const customTyped = String(newBrokerInput.value || '').trim();
                tradeForm.value.broker = customTyped;
                isAddingNewBroker.value = false;
                newBrokerInput.value = '';
            }

            const brokerName = String(tradeForm.value.broker || '').trim();
            const actionName = tradeForm.value.action || '買進';
            const codeVal = (tradeForm.value.code || '').trim();
            const nameVal = (tradeForm.value.name || '').trim() || codeVal;

            if (!brokerName) {
                alert('請選擇證券商，或點選「➕ 新增券商」輸入您的證券商名稱！');
                return;
            }

            if (!codeVal) {
                alert('請填寫股票代號！');
                return;
            }

            if (!dbInstance) {
                try {
                    await ensureLocalDatabaseInitialized();
                } catch (eInit) {
                    alert("⚠️ 初始化本地資料庫失敗：" + eInit.message);
                    return;
                }
            }

            if (brokerName !== '關注') {
                await addCustomBrokerToDb(brokerName);
            }

            // 沉澱至本地字典與資料庫
            if (codeVal && nameVal && nameVal !== codeVal) {
                stockDictMap.value[codeVal] = nameVal;
                stockDictMap.value[codeVal.padStart(4, '0')] = nameVal;
                if (dbInstance) {
                    try {
                        dbInstance.run("INSERT OR REPLACE INTO stock_dict (stock_code, stock_name) VALUES (?, ?)", [codeVal, nameVal]);
                    } catch (e_dict) {}
                }
            }

            // 🎯【關注券商專屬寫入管道 (100% 比照電腦版)】
            if (brokerName === '關注') {
                if (dbInstance) {
                    try {
                        // 1. 檢測全域庫存中，該股是否已存在於「非關注」的實質券商帳戶中
                        const realCheck = dbInstance.exec("SELECT 證券商, 個股股數 FROM my_stock WHERE 股票代號 = ? AND 證券商 != '關注' AND 個股股數 > 0", [codeVal]);
                        if (realCheck.length > 0 && realCheck[0].values.length > 0) {
                            const existBrokers = realCheck[0].values.map(r => r[0]).join(', ');
                            alert(`⚠️ 錄入中斷：個股 [${codeVal} ${nameVal}] 目前已擁有實質券商庫存 (${existBrokers})，防禦機制已物理阻斷重複新增為『關注股』！`);
                            return;
                        }

                        // 2. 檢測全域庫存中，該股是否已經躺在「關注」名冊內
                        const focusCheck = dbInstance.exec("SELECT 個股股數, created_at FROM my_stock WHERE 股票代號 = ? AND 證券商 = '關注'", [codeVal]);
                        if (focusCheck.length > 0 && focusCheck[0].values.length > 0) {
                            alert(`💡 雷達提示：個股 [${codeVal} ${nameVal}] 已存在於『關注』名冊中，系統自動跳過重複建立流程。`);
                            showTradeModal.value = false;
                            return;
                        }

                        // 3. 寫入 my_stock (股數=0, 損平價=0, 券商='關注', 特別關注='否', created_at=當前時間)
                        const nowTs = getNowDateTimeStr() + ':00';
                        dbInstance.run(
                            "INSERT OR REPLACE INTO my_stock (股票代號, 股票名稱, 個股股數, 損平價, 證券商, 特別關注, created_at) VALUES (?, ?, 0, 0, '關注', '否', ?)",
                            [codeVal, nameVal, nowTs]
                        );
                        // 🎯【核心自癒】：主動銷除可能遺留之刪除墓碑，確保雙向同步不被誤殺
                        try {
                            dbInstance.run("DELETE FROM deleted_records WHERE table_name = 'my_stock' AND unique_key = ?", [makeStockUniqueKey(codeVal, '關注')]);
                        } catch (e_tomb) {}

                        // 4. 自動為關注股建立空白戰報底稿 (若戰報庫查無此股)
                        const stratCheck = dbInstance.exec("SELECT 記錄時間 FROM gem_strategy WHERE 股票代號 = ?", [codeVal]);
                        if (!stratCheck.length || !stratCheck[0].values.length) {
                            const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
                            const pad = n => String(n).padStart(2, '0');
                            const yStr = `${yesterday.getFullYear()}-${pad(yesterday.getMonth()+1)}-${pad(yesterday.getDate())} 12:00:00`;
                            try {
                                dbInstance.run(
                                    "INSERT OR IGNORE INTO gem_strategy (記錄時間, 股票代號, 策略內容, 戰情總結, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限) VALUES (?, ?, '', '', '', '', '', '', '')",
                                    [yStr, codeVal]
                                );
                            } catch (e_strat) {}
                        }

                        await saveDbToIndexedDb();
                        const u8 = dbInstance.export();
                        await loadDatabaseFromArrayBuffer(u8.buffer, '本機 SQLite (已新增關注)');
                        hasUnsyncedChanges.value = true;
                    } catch (err) {
                        console.error("寫入關注股失敗:", err);
                        alert("寫入失敗: " + err.message);
                        return;
                    }
                }
                showTradeModal.value = false;
                alert(`✅ 已成功將 [${codeVal} ${nameVal}] 釘選至自選觀察池！`);
                return;
            }

            // 🎯【一般實質交易寫入管道】
            if (tradeForm.value.price === null || tradeForm.value.price === undefined || tradeForm.value.shares === null || tradeForm.value.shares === undefined) {
                alert('請完整填寫股票代號、價格與股數！');
                return;
            }

            const priceVal = Number(tradeForm.value.price);
            const sharesVal = Number(tradeForm.value.shares);
            
            // 🌟 核心對齊：資料庫統一儲存標準「日期 + 時間 (YYYY-MM-DD HH:mm)」
            let dateVal = tradeForm.value.date ? String(tradeForm.value.date).trim().replace(/\//g, '-') : getNowDateStr();
            if (dateVal.length === 10) {
                const now = new Date();
                const pad = (n) => String(n).padStart(2, '0');
                dateVal = `${dateVal} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
            }

            if (dbInstance) {
                try {
                    let oldBroker = '';
                    let oldCode = '';

                    if (isEditingTrade.value && editingTradeId.value) {
                        // 0. 查詢修改前的舊記錄，防範雙向同步時舊記錄在雲端被遺留成為孤兒重複記錄
                        try {
                            const oldRowRes = dbInstance.exec("SELECT 股票代號, 證券商, 交易時間, 動作, 成交股數, 成交價 FROM trade_log WHERE id = ?", [editingTradeId.value]);
                            if (oldRowRes.length > 0 && oldRowRes[0].values.length > 0) {
                                const [oCode, oBroker, oDate, oAction, oShares, oPrice] = oldRowRes[0].values[0];
                                oldCode = oCode;
                                oldBroker = oBroker;
                                const oldUk = makeTradeUniqueKey(oCode, oBroker, oDate, oAction, oShares, oPrice);
                                const newUk = makeTradeUniqueKey(codeVal, brokerName, dateVal, actionName, sharesVal, priceVal);
                                if (oldUk !== newUk) {
                                    // 唯一鍵已變動：必須將舊唯一鍵寫入刪除墓碑，以確保雙向同步時能清算雲端舊記錄
                                    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
                                    dbInstance.run("CREATE TABLE IF NOT EXISTS deleted_records (table_name TEXT, unique_key TEXT, deleted_at TEXT, stock_created_at TEXT, PRIMARY KEY (table_name, unique_key))");
                                    dbInstance.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('trade_log', ?, ?)", [oldUk, nowStr]);
                                }
                            }
                        } catch (eOld) {
                            console.warn("記錄修改前墓碑警告:", eOld);
                        }

                        // 1. 編輯修改現有記錄
                        dbInstance.run(
                            "UPDATE trade_log SET 股票代號 = ?, 股票名稱 = ?, 動作 = ?, 成交股數 = ?, 成交價 = ?, 證券商 = ?, 交易時間 = ? WHERE id = ?",
                            [codeVal, nameVal, actionName, sharesVal, priceVal, brokerName, dateVal, editingTradeId.value]
                        );
                    } else {
                        // 2. 新增記錄
                        dbInstance.run(
                            "INSERT INTO trade_log (股票代號, 股票名稱, 動作, 成交股數, 成交價, 證券商, 交易時間, 特別關注) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                            [codeVal, nameVal, actionName, sharesVal, priceVal, brokerName, dateVal, '否']
                        );
                    }

                    // 重新滾算該股持股總數與成本 (支援多券商分別銷帳，標準移動加權平均法)
                    const recalcBrokerHoldings = (targetCode, targetBroker, fallbackName = '') => {
                        const holdRes = dbInstance.exec("SELECT 動作, 成交股數, 成交價 FROM trade_log WHERE 股票代號 = ? AND 證券商 = ? ORDER BY 交易時間 ASC, id ASC", [targetCode, targetBroker]);
                        let curShares = 0;
                        let curCost = priceVal;
                        if (holdRes.length > 0 && holdRes[0].values) {
                            const res = calcHoldingSharesAndCostPure(holdRes[0].values);
                            curShares = res.shares;
                            curCost = res.cost;
                        }

                        let existingCreated = '';
                        let existingFocus = '否';
                        try {
                            const cRes = dbInstance.exec("SELECT created_at, 特別關注 FROM my_stock WHERE 股票代號 = ? AND 證券商 = ?", [targetCode, targetBroker]);
                            if (cRes.length > 0 && cRes[0].values && cRes[0].values[0]) {
                                existingCreated = String(cRes[0].values[0][0] || '').trim();
                                existingFocus = String(cRes[0].values[0][1] || '否').trim();
                            }
                        } catch (ec) {}
                        if (!existingCreated) {
                            existingCreated = getNowDateTimeStr() + ':00';
                        }

                        if (curShares === 0 && targetBroker !== '關注' && existingFocus !== '是') {
                            // 該券商若無持股且非關注，從名冊中清除，並補寫除名墓碑
                            dbInstance.run("DELETE FROM my_stock WHERE 股票代號 = ? AND 證券商 = ?", [targetCode, targetBroker]);
                        } else {
                            dbInstance.run(
                                "INSERT OR REPLACE INTO my_stock (股票代號, 股票名稱, 個股股數, 損平價, 證券商, 特別關注, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                                [targetCode, fallbackName || targetCode, curShares, curCost, targetBroker, existingFocus, existingCreated]
                            );
                            try {
                                dbInstance.run("DELETE FROM deleted_records WHERE table_name = 'my_stock' AND unique_key = ?", [makeStockUniqueKey(targetCode, targetBroker)]);
                            } catch (e_tomb) {}
                        }
                    };

                    // 重新滾算新券商
                    recalcBrokerHoldings(codeVal, brokerName, nameVal);

                    // 若編輯時更換了券商或代號，也對舊券商/舊代號進行重新滾算銷帳
                    if (oldBroker && (oldBroker !== brokerName || (oldCode && oldCode !== codeVal))) {
                        recalcBrokerHoldings(oldCode || codeVal, oldBroker);
                    }

                    // ⚔️ 對齊電腦端攔截驅逐機制：若該股票在實體券商已持有大於 0 股，自動將同代號的「關注」卡片物理剔除並登記墓碑！
                    if (brokerName !== '關注') {
                        try {
                            const checkWatch = dbInstance.exec("SELECT created_at FROM my_stock WHERE 股票代號 = ? AND 證券商 = '關注'", [codeVal]);
                            if (checkWatch.length > 0 && checkWatch[0].values.length > 0) {
                                dbInstance.run("DELETE FROM my_stock WHERE 股票代號 = ? AND 證券商 = '關注'", [codeVal]);
                                const watchUk = makeStockUniqueKey(codeVal, '關注');
                                const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
                                dbInstance.run("CREATE TABLE IF NOT EXISTS deleted_records (table_name TEXT, unique_key TEXT, deleted_at TEXT, stock_created_at TEXT, PRIMARY KEY (table_name, unique_key))");
                                dbInstance.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('my_stock', ?, ?)", [watchUk, nowStr]);
                                console.log(`⚔️ [關注驅逐] 個股 ${codeVal} 已在實體券商 [${brokerName}] 建立持股，已物理剔除關注卡片並補登記墓碑。`);
                            }
                        } catch (e_evict) {
                            console.warn("驅逐關注卡片異常:", e_evict);
                        }
                    }

                    await saveDbToIndexedDb();
                    // 重新全盤載入更新後的 DB
                    const u8 = dbInstance.export();
                    await loadDatabaseFromArrayBuffer(u8.buffer, '本機 SQLite (已更新)');
                    hasUnsyncedChanges.value = true;
                } catch (err) {
                    console.error("寫入 SQLite 錯誤:", err);
                    alert("寫入資料庫失敗: " + err.message);
                    return;
                }
            }

            showTradeModal.value = false;
            alert(`✅ 交易記錄已成功${isEditingTrade.value ? '修改' : '錄入'}並同步！\n[${brokerName}] ${actionName} ${nameVal} (${codeVal}) ${formatNumber(sharesVal)}股`);
        };

        const makeTradeUniqueKey = (code, broker, date, action, shares, price) => {
            const c = String(code || '').trim().padStart(4, '0');
            const b = String(broker || '').trim();
            const d = String(date || '').trim();
            const a = String(action || '').trim();
            const s = String(Number(shares) || 0);
            const p = String(Number(price) || 0);
            return `${c}|${b}|${d}|${a}|${s}|${p}`;
        };

        const makeStockUniqueKey = (code, broker) => {
            const c = String(code || '').trim().padStart(4, '0');
            const b = String(broker || '').trim();
            return `${c}|${b}`;
        };

        const makeStrategyUniqueKey = (code, recordTime) => {
            const c = String(code || '').trim().padStart(4, '0');
            const t = String(recordTime || '').trim();
            return `${c}|${t}`;
        };

        const deleteTradeRecord = async (targetId = null) => {
            const idToDelete = targetId || editingTradeId.value;
            if (!idToDelete) return;
            if (!confirm("⚠️ 確定要刪除這筆交易記錄嗎？\n刪除後系統將自動重新計算庫存與持股成本。")) return;

            if (dbInstance) {
                try {
                    // 0. 寫入刪除墓碑 (Tombstone)
                    try {
                        const logRows = dbInstance.exec("SELECT 股票代號, 證券商, 交易時間, 動作, 成交股數, 成交價 FROM trade_log WHERE id = ?", [idToDelete]);
                        if (logRows.length > 0 && logRows[0].values.length > 0) {
                            const [c, b, d, a, s, p] = logRows[0].values[0];
                            const uk = makeTradeUniqueKey(c, b, d, a, s, p);
                            const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
                            dbInstance.run("CREATE TABLE IF NOT EXISTS deleted_records (table_name TEXT, unique_key TEXT, deleted_at TEXT, stock_created_at TEXT, PRIMARY KEY (table_name, unique_key))");
                            dbInstance.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('trade_log', ?, ?)", [uk, nowStr]);
                        }
                    } catch (e_tomb) {
                        console.warn("寫入墓碑警告:", e_tomb);
                    }

                    dbInstance.run("DELETE FROM trade_log WHERE id = ?", [idToDelete]);
                    await saveDbToIndexedDb();
                    const u8 = dbInstance.export();
                    await loadDatabaseFromArrayBuffer(u8.buffer, '本機 SQLite (已更新)');
                    hasUnsyncedChanges.value = true;
                } catch (e) {
                    console.error("刪除交易記錄失敗:", e);
                    alert("刪除失敗: " + e.message);
                    return;
                }
            }

            showTradeModal.value = false;
            alert("🗑️ 交易記錄已成功刪除並重新計算庫存！");
        };

        // 🗑️ 刪除個股功能 (帶持股=0防呆，支援記錄 stock_created_at 墓碑時間戳)
        const deleteStockCard = async (stock) => {
            if (!stock) return;
            // 🛑 防呆第一道：若仍有實質持股 (shares > 0)，嚴禁刪除
            if (Number(stock.shares || 0) > 0) {
                alert(`🚨【庫存防呆攔截】\n個股 [${stock.code} ${stock.name}] 目前在 [${stock.broker || '玉山證券'}] 尚有實質持股 ${formatNumber(stock.shares)} 股！\n\n系統已物理阻斷刪除。請先結清或於交易FIFO中銷帳至 0 股後，方可移除名冊。`);
                return;
            }

            // ⚠️ 二次確認提示
            const confirmMsg = `⚠️ 確定要從戰情室移除 【${stock.code} ${stock.name} (${stock.broker || '關注'})】 嗎？\n\n📌 即將移除的項目：\n1. 庫存與自選觀察名冊\n2. 該股歷史策略戰報紀錄\n\n💡 注意：過往歷史交易流水帳明細將會 100% 完整保留，以利維持歷史損益對沖帳本不受影響。`;
            if (!confirm(confirmMsg)) return;

            if (dbInstance) {
                try {
                    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
                    dbInstance.run("CREATE TABLE IF NOT EXISTS deleted_records (table_name TEXT, unique_key TEXT, deleted_at TEXT, stock_created_at TEXT, PRIMARY KEY (table_name, unique_key))");

                    // 1. 取得該股票的 created_at
                    let stockCreatedAt = '1970-01-01 00:00:00';
                    try {
                        const scRes = dbInstance.exec("SELECT created_at FROM my_stock WHERE 股票代號 = ? AND 證券商 = ?", [stock.code, stock.broker || '關注']);
                        if (scRes.length > 0 && scRes[0].values && scRes[0].values[0] && scRes[0].values[0][0]) {
                            stockCreatedAt = String(scRes[0].values[0][0]).trim();
                        }
                    } catch (esc) {}

                    // 2. 寫入 my_stock 刪除墓碑 (含 stock_created_at)
                    const stockUk = makeStockUniqueKey(stock.code, stock.broker || '關注');
                    dbInstance.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at, stock_created_at) VALUES ('my_stock', ?, ?, ?)", [stockUk, nowStr, stockCreatedAt]);

                    // 3. 寫入 gem_strategy 刪除墓碑 (支援多券商與多重墓碑 key)
                    try {
                        const sBroker = stock.broker || '關注';
                        const stratRows = dbInstance.exec("SELECT 記錄時間, IFNULL(證券商, '關注') FROM gem_strategy WHERE 股票代號 = ? AND IFNULL(證券商, '關注') = ?", [stock.code, sBroker]);
                        if (stratRows.length > 0 && stratRows[0].values.length > 0) {
                            stratRows[0].values.forEach(r => {
                                const rt = r[0];
                                const bk = r[1] || sBroker;
                                const stratUk = makeStrategyUniqueKey(stock.code, rt);
                                const stratUk2 = `${stock.code}|${bk}|${rt}`;
                                const stratUk3 = `${stock.code}_${bk}_${rt}`;
                                dbInstance.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('gem_strategy', ?, ?)", [stratUk, nowStr]);
                                dbInstance.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('gem_strategy', ?, ?)", [stratUk2, nowStr]);
                                dbInstance.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('gem_strategy', ?, ?)", [stratUk3, nowStr]);
                            });
                        }
                    } catch (e_strat) {}

                    // 4. 物理刪除 my_stock 與 gem_strategy (絕不刪除 trade_log)
                    dbInstance.run("DELETE FROM my_stock WHERE 股票代號 = ? AND 證券商 = ?", [stock.code, stock.broker || '關注']);
                    dbInstance.run("DELETE FROM gem_strategy WHERE 股票代號 = ? AND IFNULL(證券商, '關注') = ?", [stock.code, stock.broker || '關注']);

                    await saveDbToIndexedDb();
                    const u8 = dbInstance.export();
                    await loadDatabaseFromArrayBuffer(u8.buffer, '本機 SQLite (已移除個股)');
                    hasUnsyncedChanges.value = true;
                    alert(`🗑️ 已成功將 【${stock.code} ${stock.name}】 移出自選名冊！`);
                } catch (e) {
                    console.error("移除個股失敗:", e);
                    alert("❌ 移除個股失敗：" + e.message);
                }
            }
        };

        // ─── 📄 最新戰情報告全文彈窗模組 ───
        const showFullReportModal = ref(false);
        const currentReportStock = ref(null);

        const openFullReportModal = (stock) => {
            if (!stock) return;
            currentReportStock.value = stock;
            showFullReportModal.value = true;
        };

        const copyFullReportText = async () => {
            if (!currentReportStock.value) return;
            const text = currentReportStock.value.fullStrategyContent || currentReportStock.value.summaryText || '';
            if (!text) {
                alert("⚠️ 暫無完整戰情報告內容可複製。");
                return;
            }
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(text);
                } else {
                    const textarea = document.createElement('textarea');
                    textarea.value = text;
                    textarea.style.position = 'fixed';
                    textarea.style.opacity = '0';
                    document.body.appendChild(textarea);
                    textarea.select();
                    document.execCommand('copy');
                    document.body.removeChild(textarea);
                }
                showToast(`📋 已成功複製【${currentReportStock.value.code} ${currentReportStock.value.name}】戰報全文！`);
            } catch (err) {
                console.error("複製戰報全文失敗:", err);
                alert(`❌ 複製失敗：${err.message}`);
            }
        };

        const closeFullReportModal = () => {
            showFullReportModal.value = false;
        };

        // ─── 完整戰報個股循環切換模組 (以當前 Tab/篩選後的 currentFilteredStocks 為基準) ───
        const currentReportStockIndex = computed(() => {
            const list = currentFilteredStocks.value;
            if (!list || list.length === 0 || !currentReportStock.value) return -1;
            const curCode = String(currentReportStock.value.code || '').trim();
            const curBroker = String(currentReportStock.value.broker || '').trim();
            const curUid = currentReportStock.value.uid;
            let idx = list.findIndex(s => (curUid && s.uid === curUid) || (s.code === curCode && s.broker === curBroker));
            if (idx === -1) {
                idx = list.findIndex(s => s.code === curCode);
            }
            return idx;
        });

        const prevReportStock = computed(() => {
            const list = currentFilteredStocks.value;
            if (!list || list.length === 0) return null;
            const idx = currentReportStockIndex.value;
            if (idx === -1) return list[list.length - 1];
            const prevIdx = (idx - 1 + list.length) % list.length;
            return list[prevIdx];
        });

        const nextReportStock = computed(() => {
            const list = currentFilteredStocks.value;
            if (!list || list.length === 0) return null;
            const idx = currentReportStockIndex.value;
            if (idx === -1) return list[0];
            const nextIdx = (idx + 1) % list.length;
            return list[nextIdx];
        });

        const switchToAdjacentReportStock = (dir) => {
            const list = currentFilteredStocks.value;
            if (!list || list.length === 0) return;
            const targetStock = dir < 0 ? prevReportStock.value : nextReportStock.value;
            if (targetStock) {
                currentReportStock.value = targetStock;
                nextTick(() => {
                    const scrollContainer = document.getElementById('full-report-scroll-container');
                    if (scrollContainer) scrollContainer.scrollTop = 0;
                });
            }
        };

        // ─── 📑 戰報書籤排除關鍵字黑名單 (語意動態彈性過濾，不寫死固定數字序號) ───
        const EXCLUDED_REPORT_BOOKMARKS = [
            '風險預警',
            '合規聲明',
            '系統解析',
            '解析專用',
            '免責聲明',
            '系統專用'
        ];

        // 判斷該標題是否屬於應排除的非核心策略內容
        const isExcludedReportSection = (text) => {
            if (!text || typeof text !== 'string') return true;
            return EXCLUDED_REPORT_BOOKMARKS.some(kw => text.includes(kw));
        };

        // 當前完整戰報的章節書籤清單 (依據 currentReportStock.fullStrategyContent 自動動態提取)
        const currentReportBookmarks = computed(() => {
            const raw = currentReportStock.value?.fullStrategyContent;
            if (!raw || typeof raw !== 'string') return [];
            
            const lines = raw.split('\n');
            const list = [];
            let sectionIdx = 0;

            lines.forEach((line) => {
                const trimmed = line.trim().replace(/^#+\s*/, '').replace(/^\*+|\*+$/g, '').trim();
                const match = trimmed.match(/^([一二三四五六七八九十]+[、.．]\s*(?:【[^】]+】|[^\n\r]+))/);
                if (match) {
                    const fullTitle = match[1].trim();
                    const sectionId = `report-section-${sectionIdx}`;
                    sectionIdx++;

                    // 檢查黑名單過濾
                    if (!isExcludedReportSection(fullTitle)) {
                        // 移除編號序號與【】[]括號，依語意精確提取核心詞
                        let coreTitle = fullTitle
                            .replace(/^[一二三四五六七八九十]+[、.．:：\s]*/, '')
                            .replace(/[【】\[\]]/g, '')
                            .trim();

                        if (fullTitle.includes('時事') || fullTitle.includes('國際') || fullTitle.includes('產業脈動')) {
                            coreTitle = '產業時事';
                        } else if (fullTitle.includes('產業定位')) {
                            coreTitle = '產業定位';
                        } else if (fullTitle.includes('視覺') || fullTitle.includes('診斷')) {
                            coreTitle = '視覺診斷';
                        } else if (fullTitle.includes('五維') && (fullTitle.includes('核心') || fullTitle.includes('總結'))) {
                            coreTitle = '五維核心';
                        } else if (fullTitle.includes('五維')) {
                            coreTitle = '五維評估';
                        } else if (fullTitle.includes('盤中')) {
                            coreTitle = '盤中實戰';
                        } else if (fullTitle.includes('實戰') || fullTitle.includes('操作戰術') || (fullTitle.includes('空手') && fullTitle.includes('持股'))) {
                            coreTitle = '實戰戰術';
                        } else if (fullTitle.includes('空手')) {
                            coreTitle = '空手者初佈局';
                        } else if (fullTitle.includes('已持股') || fullTitle.includes('加減碼')) {
                            coreTitle = '已持股加減碼';
                        } else if (coreTitle.length > 4) {
                            coreTitle = coreTitle.slice(0, 4);
                        }
                        list.push({
                            id: sectionId,
                            title: fullTitle,
                            shortTitle: coreTitle
                        });
                    }
                }
            });

            return list;
        });

        // ─── 平滑回滾至戰報頂部書籤導航列 ───
        const scrollToReportBookmarkTop = () => {
            Vue.nextTick(() => {
                const el = document.getElementById('report-bookmarks-bar');
                const container = document.getElementById('full-report-scroll-container');
                if (el && container) {
                    const elRect = el.getBoundingClientRect();
                    const containerRect = container.getBoundingClientRect();
                    const targetScrollTop = container.scrollTop + (elRect.top - containerRect.top) - 10;
                    container.scrollTo({
                        top: Math.max(0, targetScrollTop),
                        behavior: 'smooth'
                    });
                } else if (container) {
                    container.scrollTo({ top: 0, behavior: 'smooth' });
                }
            });
        };
        window.scrollToReportBookmarkTop = scrollToReportBookmarkTop;

        // 平滑滾動定位到戰報指定章節錨點
        const scrollToReportBookmark = (targetId) => {
            if (!targetId) return;
            Vue.nextTick(() => {
                const el = document.getElementById(targetId);
                const container = document.getElementById('full-report-scroll-container');
                if (el && container) {
                    const elRect = el.getBoundingClientRect();
                    const containerRect = container.getBoundingClientRect();
                    const targetScrollTop = container.scrollTop + (elRect.top - containerRect.top) - 12;
                    container.scrollTo({
                        top: Math.max(0, targetScrollTop),
                        behavior: 'smooth'
                    });
                    
                    // 父層標題或目標元素高亮瞬閃提示
                    const headingEl = el.closest('h1, h2, h3, h4, div') || el;
                    headingEl.classList.add('bookmark-target-pulse');
                    setTimeout(() => {
                        headingEl.classList.remove('bookmark-target-pulse');
                    }, 1400);
                } else if (el) {
                    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            });
        };

        // ─── 🚦 全域專題三色時效判定：100% 統一使用與個股相同的 computeReportFreshnessLevel ───
        const getTopicFreshnessLevel = (topicKey) => {
            const tk = topicKey || macroSubTab.value || 'global';
            const rep = topicReports.value[tk];
            if (!rep || !rep.content) return 'red';
            return computeReportFreshnessLevel(rep.time || '', true);
        };

        const isTopicReportFresh = (topicKey) => {
            return getTopicFreshnessLevel(topicKey) === 'green';
        };

        // ─── 格式化專題戰報顯示日期時間 (標準 YYYY/MM/DD HH:mm，對齊個股短評規格) ───
        const formatTopicReportDisplayDate = (rawTime) => {
            if (!rawTime || typeof rawTime !== 'string') return '';
            const digits = normalizeDateTimeDigits(rawTime);
            if (digits.length >= 12) {
                return `${digits.slice(0, 4)}/${digits.slice(4, 6)}/${digits.slice(6, 8)} ${digits.slice(8, 10)}:${digits.slice(10, 12)}`;
            }
            return rawTime.split(' ')[0] || rawTime;
        };

        // ─── 🌐 全域專題戰報專屬 Markdown 轉 HTML 渲染 (安全過濾角括號與防吞噬) ───
        const formatTopicReportHtml = (rawText) => {
            if (!rawText || typeof rawText !== 'string') return '';
            let text = rawText.trim();
            if (!text) return '';

            // 1. 安全轉義：防止非 HTML 的角括號（如 <20000 點> 或未閉合之 <）被瀏覽器當成標籤吞噬
            text = text.replace(/<(?!\/?(?:p|div|span|strong|em|ul|ol|li|h[1-6]|br|hr|table|tr|th|td|tbody|thead)\b)([^>]*>)?/gi, (match) => {
                return match.replace(/</g, '&lt;').replace(/>/g, '&gt;');
            });

            // 2. 自動去中括號：移除清單項目與標題後方多餘的 [ ... ] 包裹
            text = text.replace(/([:：➔\->]\s*)\[\s*([^\]\r\n]+?)\s*\]/g, '$1$2');

            // 3. 標題與內容「物理強制斷行」：遇到 - **標題**：內容 或 • 標題：內容 或 數字. **標題** ➔ 內容，強制插入 <br>
            // 確保無論在任何瀏覽器環境，長篇內文絕對不會擠在標題同一行，保證 100% 換行展開
            text = text.replace(/(^[\s\-\*•\d\.]+(?:\*\*[^\*\n\r]+?\*\*|[^\n\r:：➔]+?)[:：➔])\s*([^\n\r<].+)$/gm, (match, prefix, content) => {
                let cleanContent = content.trim().replace(/^\[\s*|\s*\]$/g, '');
                return `${prefix}<br>${cleanContent}`;
            });

            if (window.marked && typeof window.marked.parse === 'function') {
                try {
                    let parsedHtml = window.marked.parse(text, { breaks: true, gfm: true });
                    // 安全增強：所有外部超連結一律新分頁開啟且防竊取 (target='_blank' rel='noopener noreferrer')
                    parsedHtml = parsedHtml.replace(/<a\s+href=/gi, '<a target="_blank" rel="noopener noreferrer" class="text-sky-600 dark:text-sky-400 hover:underline font-semibold" href=');
                    return parsedHtml;
                } catch (e) {
                    console.warn("marked.parse 解析異常，降級使用 formatReportHtml:", e);
                }
            }
            return formatReportHtml(text);
        };

        const formatReportHtml = (rawText) => {
            if (!rawText || typeof rawText !== 'string') return '';
            let text = rawText.trim();
            if (!text) return '';

            // 自動優化排版：若清單項目之 [指引說明] 後方緊連分析內文，自動斷行至下一行展開 (雙保險相容歷史與新戰報)
            text = text.replace(/([:：]\s*\[[^\]\r\n]+\])\s*([^\r\n]+)/g, '$1\n  $2');

            // 0. 自動校準規範「一、二、三、...」章節大標題：若原始文字未帶 ###，自動補齊 ### 統一跨個股標題風格
            // 0. 自動校準規範「一、二、三、...」章節大標題並注入專屬錨點 ID 與「回書籤」快捷按鈕
            let sectionIdx = 0;
            text = text.replace(/^[ \t]*(?:#+\s*)?(\*{0,2}[一二三四五六七八九十]+[、.．][^\n\r]+)$/gm, (match, p1) => {
                const sId = `report-section-${sectionIdx++}`;
                const cleanTitle = p1.replace(/^\*+|\*+$/g, '').trim();
                return `### <span id="${sId}" class="report-section-anchor"></span><span class="report-heading-text flex-1">${cleanTitle}</span><button type="button" onclick="window.scrollToReportBookmarkTop && window.scrollToReportBookmarkTop()" class="report-back-to-bookmark-btn shrink-0 ml-2" title="回到頂部章節書籤">⇪</button>`;
            });

            // 1. 若環境支援 marked.js，直接使用標準 Markdown 解析器
            if (window.marked && typeof window.marked.parse === 'function') {
                try {
                    let parsedHtml = window.marked.parse(text, { breaks: true, gfm: true });
                    // 安全增強：所有外部超連結一律新分頁開啟且防竊取 (target='_blank' rel='noopener noreferrer')
                    parsedHtml = parsedHtml.replace(/<a\s+href=/gi, '<a target="_blank" rel="noopener noreferrer" class="text-sky-600 dark:text-sky-400 hover:underline font-semibold" href=');
                    return parsedHtml;
                } catch (e) {
                    console.warn("marked.parse 解析異常，降級使用內建正則解析:", e);
                }
            }

            // 2. 雙重容錯：內建輕量 Markdown 解析器 (無外網/離線環境)
            const escapeHtml = (str) => {
                return str
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;')
                    .replace(/'/g, '&#039;');
            };

            const lines = text.split('\n');
            const resultHtml = [];
            let inList = false;

            lines.forEach((line) => {
                const trimmed = line.trim();
                if (!trimmed) {
                    if (inList) {
                        resultHtml.push('</ul>');
                        inList = false;
                    }
                    resultHtml.push('<div class="h-2"></div>');
                    return;
                }

                // 安全轉義
                let safeLine = escapeHtml(trimmed);

                // 解析 Markdown 粗體 **text**
                safeLine = safeLine.replace(/\*\*(.*?)\*\*/g, '<strong class="font-bold text-slate-900 dark:text-white">$1</strong>');

                // 判斷章節大標題 (例如 【...】 或 一、 或 二、)
                if (/^(【[^】]+】|一、|二、|三、|四、|五、|📌|🎯|📊|💡|⚡|🔍)/.test(trimmed)) {
                    if (inList) {
                        resultHtml.push('</ul>');
                        inList = false;
                    }
                    resultHtml.push(`<div class="mt-3.5 mb-1.5 font-bold text-sky-500 dark:text-sky-400 text-xs flex items-center space-x-1.5 border-l-2 border-sky-500 pl-2 bg-sky-500/5 py-1 rounded-r shadow-xs"><span>${safeLine}</span></div>`);
                    return;
                }

                // 判斷條列點 (•, -, *, 數字.)
                const listMatch = trimmed.match(/^([•\-\*]|\d+[\.、])\s+(.*)$/);
                if (listMatch) {
                    if (!inList) {
                        resultHtml.push('<ul class="space-y-1 my-1">');
                        inList = true;
                    }
                    let itemContent = escapeHtml(listMatch[2]);
                    itemContent = itemContent.replace(/\*\*(.*?)\*\*/g, '<strong class="font-bold text-slate-900 dark:text-white">$1</strong>');
                    resultHtml.push(`<li class="pl-2 leading-relaxed text-xs text-slate-700 dark:text-slate-300 flex items-start"><span class="mr-1.5 text-sky-500 dark:text-sky-400 font-bold shrink-0">▪</span><span>${itemContent}</span></li>`);
                    return;
                }

                if (inList) {
                    resultHtml.push('</ul>');
                    inList = false;
                }

                // 一般段落行
                resultHtml.push(`<p class="leading-relaxed my-1 text-xs text-slate-700 dark:text-slate-300 font-sans">${safeLine}</p>`);
            });

            if (inList) {
                resultHtml.push('</ul>');
            }

            return resultHtml.join('');
        };

        // ─── 🧠 手機端「匯入戰報」模組 (100% 復刻電腦版正則解析) ───
        const openImportReportModal = (stock = null) => {
            importingStock.value = stock;
            importReportText.value = '';
            showImportReportModal.value = true;
        };

        function parseReportText(text) {
            if (!text || typeof text !== 'string') return null;
            const t = text.trim();
            if (!t) return null;

            const codeMatch = t.match(/代碼[：:]\s*([0-9A-Za-z]+)/);
            const sumMatch = t.match(/戰情總結[：:]\s*(.*?)(?=\n|$)/);
            const buyLowMatch = t.match(/佈局區間下限[：:]\s*([0-9.,]+)/);
            const buyHighMatch = t.match(/佈局區間上限[：:]\s*([0-9.,]+)/);
            const defMatch = t.match(/防守停損點[：:]\s*([0-9.,]+)/);
            const targetLowMatch = t.match(/目標調節下限[：:]\s*([0-9.,]+)/);
            const targetHighMatch = t.match(/目標調節上限[：:]\s*([0-9.,]+)/);

            const cleanNum = (m) => {
                if (!m || !m[1]) return null;
                const v = parseFloat(m[1].replace(/,/g, ''));
                return isNaN(v) ? null : v;
            };

            return {
                code: codeMatch ? codeMatch[1].trim() : '',
                summary: sumMatch ? sumMatch[1].trim() : '',
                buyLow: cleanNum(buyLowMatch),
                buyHigh: cleanNum(buyHighMatch),
                defense: cleanNum(defMatch),
                targetLow: cleanNum(targetLowMatch),
                targetHigh: cleanNum(targetHighMatch),
                raw: t
            };
        };

        const parsedImportPreview = computed(() => {
            return parseReportText(importReportText.value);
        });

        // 🚨 匯入戰報股票代號一致性比對 (支援去前導0比對)
        const isReportCodeMismatch = computed(() => {
            if (!importingStock.value || !parsedImportPreview.value || !parsedImportPreview.value.code) return false;
            const target = String(importingStock.value.code || '').trim().replace(/^0+/, '');
            const parsed = String(parsedImportPreview.value.code || '').trim().replace(/^0+/, '');
            return target !== '' && parsed !== '' && target !== parsed;
        });

        const submitImportReport = async () => {
            if (!dbInstance) {
                try {
                    await ensureLocalDatabaseInitialized();
                } catch (eInit) {
                    alert("⚠️ 初始化本地資料庫失敗：" + eInit.message);
                    return;
                }
            }
            const parsed = parseReportText(importReportText.value);
            if (!parsed) {
                alert("⚠️ 請輸入或貼上戰情報告文字！");
                return;
            }

            const targetCode = parsed.code || (importingStock.value ? importingStock.value.code : '');
            if (!targetCode) {
                alert("🚨 無法辨識股票代碼！請確認戰報文字中包含「代碼：XXXX」或從指定個股卡片點擊匯入。");
                return;
            }

            // 🛑【防呆攔截】當從指定個股卡片點入，但貼上的戰報代碼與當前卡片不一致時
            if (isReportCodeMismatch.value && importingStock.value) {
                const targetDisplay = `${importingStock.value.code} ${importingStock.value.name}`;
                const parsedCode = parsed.code;
                const confirmMsg = `🚨【股票代號不一致防呆攔截】\n\n您當前開啟的是【${targetDisplay}】的戰報匯入視窗，但貼上的戰報內文代碼辨識為【${parsedCode}】！\n\n⚠️ 兩者代號不一致。請問您確定仍要強制將這份戰報寫入至【${parsedCode}】嗎？`;
                if (!confirm(confirmMsg)) {
                    return;
                }
            }

            const normalizedCode = targetCode.padStart(4, '0');
            const targetBroker = (importingStock.value && importingStock.value.broker) ? importingStock.value.broker : '關注';
            const nowTime = getNowDateTimeStr() + ':00';

            try {
                // 1. 先安全寫入最新戰報
                try {
                    dbInstance.run(
                        "INSERT OR REPLACE INTO gem_strategy (股票代號, 證券商, 記錄時間, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        [normalizedCode, targetBroker, nowTime, parsed.raw, parsed.buyLow, parsed.buyHigh, parsed.defense, parsed.targetLow, parsed.targetHigh, parsed.summary]
                    );
                } catch (eIns) {
                    dbInstance.run(
                        "INSERT OR REPLACE INTO gem_strategy (記錄時間, 股票代號, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        [nowTime, normalizedCode, parsed.raw, parsed.buyLow, parsed.buyHigh, parsed.defense, parsed.targetLow, parsed.targetHigh, parsed.summary]
                    );
                }

                // 2. 驗證新戰報已確實寫入成功
                const verifyCheck = dbInstance.exec("SELECT 記錄時間 FROM gem_strategy WHERE 股票代號 = ? AND 記錄時間 = ?", [normalizedCode, nowTime]);
                if (!verifyCheck.length || !verifyCheck[0].values.length) {
                    throw new Error("新戰報寫入驗證失敗，中止清理舊戰報以維護資料安全！");
                }

                // 3. 確認新戰報安全落地後，查詢該股該券商帳戶除了最新這筆以外的所有舊戰報並登錄墓碑
                try {
                    let oldReports = [];
                    try {
                        oldReports = dbInstance.exec("SELECT 記錄時間 FROM gem_strategy WHERE 股票代號 = ? AND IFNULL(證券商, '關注') = ? AND 記錄時間 != ?", [normalizedCode, targetBroker, nowTime]);
                    } catch (eOldQ) {
                        oldReports = dbInstance.exec("SELECT 記錄時間 FROM gem_strategy WHERE 股票代號 = ? AND 記錄時間 != ?", [normalizedCode, nowTime]);
                    }
                    if (oldReports.length > 0 && oldReports[0].values.length > 0) {
                        const nowDelStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
                        dbInstance.run("CREATE TABLE IF NOT EXISTS deleted_records (table_name TEXT, unique_key TEXT, deleted_at TEXT, stock_created_at TEXT, PRIMARY KEY (table_name, unique_key))");
                        oldReports[0].values.forEach(r => {
                            const oldRt = String(r[0]);
                            const oldUk = makeStrategyUniqueKey(normalizedCode, oldRt);
                            dbInstance.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at) VALUES ('gem_strategy', ?, ?)", [oldUk, nowDelStr]);
                        });
                        // 4. 刪除該股該券商舊戰報，落實「各券商只保留一份最新戰報」
                        try {
                            dbInstance.run("DELETE FROM gem_strategy WHERE 股票代號 = ? AND IFNULL(證券商, '關注') = ? AND 記錄時間 != ?", [normalizedCode, targetBroker, nowTime]);
                        } catch (eDelBroker) {
                            dbInstance.run("DELETE FROM gem_strategy WHERE 股票代號 = ? AND 記錄時間 != ?", [normalizedCode, nowTime]);
                        }
                        console.log(`🧹 [手動戰報收斂] 個股 ${normalizedCode} (${targetBroker}) 新戰報已寫入，已安全清理 ${oldReports[0].values.length} 筆舊戰報並登錄墓碑。`);
                    }
                } catch (eOld) {
                    console.warn("清理舊戰報警告:", eOld);
                }

                // 5. 銷除最新戰報可能遺留之歷史刪除墓碑
                try {
                    dbInstance.run("DELETE FROM deleted_records WHERE table_name = 'gem_strategy' AND unique_key = ?", [makeStrategyUniqueKey(normalizedCode, nowTime)]);
                } catch (e) {}

                await saveDbToIndexedDb();
                const u8 = dbInstance.export();
                await loadDatabaseFromArrayBuffer(u8.buffer, '本機 SQLite (已匯入戰報)');
                hasUnsyncedChanges.value = true;
                showImportReportModal.value = false;
                alert(`✅ 戰情報告已成功匯入至 [${normalizedCode}]！\n• 戰情總結：${parsed.summary || '(無總結)'}\n• 佈局區間：${parsed.buyLow || '---'} ~ ${parsed.buyHigh || '---'}\n• 防守點：${parsed.defense || '---'}\n• 目標調節：${parsed.targetLow || '---'} ~ ${parsed.targetHigh || '---'}`);
            } catch (err) {
                console.error("匯入戰報失敗:", err);
                alert("❌ 匯入戰報失敗：" + err.message);
            }
        };

                // ─── 💎 Google Gemini AI 智能戰報模組 ───
        const geminiApiKey = ref(localStorage.getItem('sentinel_gemini_api_key') || '');
        let storedModel = localStorage.getItem('sentinel_gemini_model') || 'gemini-3.8-flash';
        
        // 自動檢查並遷移淘汰的舊世代或付費模型 (如 2.5 系列、3.1 系列、argon、pro、omni 等)
        const checkModelIsObsolete = (mName) => {
            if (!mName || mName === 'custom') return false;
            const str = String(mName).toLowerCase();
            if (str.includes('argon') || str.includes('pro') || str.includes('banana') || str.includes('omni')) return true;
            const match = str.match(/gemini-(\d+(?:\.\d+)?)/);
            if (match) {
                const ver = parseFloat(match[1]);
                return ver < 3.5 || ver >= 4.0;
            }
            return false;
        };
        if (checkModelIsObsolete(storedModel) || !storedModel) {
            storedModel = 'gemini-3.8-flash';
            localStorage.setItem('sentinel_gemini_model', 'gemini-3.8-flash');
        }

        // 預設與快取的可用模型清單 (100% 精準對齊 Google AI Studio 真實後台)
        const defaultModels = [
            { id: 'gemini-3.5-flash-lite', label: '3.5 Flash-Lite (海量主力 · 每日 500 次 🍃)' },
            { id: 'gemini-3.6-flash', label: '3.6 Flash (快速分析 · 每日 20 次 ⚡)' },
            { id: 'gemini-3.8-flash', label: '3.8 Flash (深度旗艦 · 每日 20 次 🚀)' }
        ];

        let cachedModels = null;
        try {
            const rawCache = localStorage.getItem('sentinel_gemini_models_cache');
            if (rawCache) {
                const parsed = JSON.parse(rawCache);
                // 自動清洗過往快取中的非 Flash、付費或非 3.5~3.8、omni 雜質模型
                if (Array.isArray(parsed) && parsed.length > 0) {
                    const cleaned = parsed.filter(m => {
                        if (!m.id) return false;
                        const id = m.id.toLowerCase();
                        if (!id.includes('flash')) return false;
                        if (id.includes('tts') || id.includes('image') || id.includes('argon') || id.includes('banana') || id.includes('pro') || id.includes('omni')) return false;
                        const match = id.match(/gemini-(\d+(?:\.\d+)?)/);
                        if (match) {
                            const ver = parseFloat(match[1]);
                            if (ver < 3.5 || ver >= 4.0) return false;
                        }
                        return true;
                    });
                    if (cleaned.length > 0) cachedModels = cleaned;
                }
            }
        } catch (e) {}

        const availableGeminiModels = ref((Array.isArray(cachedModels) && cachedModels.length > 0) ? cachedModels : defaultModels);
        const isFetchingModels = ref(false);

        // ─── 💎 Google Gemini AI 模型每日配額智慧估算系統 (今日 已用/總量 估算) ───
        const geminiUsageVersion = ref(1);
        const GEMINI_DEFAULT_QUOTAS = {
            'gemini-3.5-flash-lite': 500,
            'gemini-3.6-flash': 20,
            'gemini-3.8-flash': 20
        };

        const getGeminiUsageStorageKey = () => {
            const d = new Date();
            const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
            return `sentinel_gemini_usage_${ymd}`;
        };

        const getGeminiUsageMap = () => {
            const _v = geminiUsageVersion.value; // 建立 Vue 響應式相依性
            try {
                const raw = localStorage.getItem(getGeminiUsageStorageKey());
                return raw ? JSON.parse(raw) : {};
            } catch (e) {
                return {};
            }
        };

        const getGeminiModelLimit = (modelId) => {
            try {
                const customLimits = JSON.parse(localStorage.getItem('sentinel_gemini_custom_limits') || '{}');
                if (customLimits[modelId]) return customLimits[modelId];
            } catch (e) {}
            return GEMINI_DEFAULT_QUOTAS[modelId] || 20;
        };

        const getGeminiModelUsage = (modelId) => {
            const map = getGeminiUsageMap();
            return map[modelId] || 0;
        };

        const recordGeminiUsage = (modelId, count = 1) => {
            if (!modelId) return;
            try {
                const key = getGeminiUsageStorageKey();
                const map = getGeminiUsageMap();
                map[modelId] = (map[modelId] || 0) + count;
                localStorage.setItem(key, JSON.stringify(map));
                geminiUsageVersion.value++;
            } catch (e) {}
        };

        const markGeminiModelQuotaExceeded = (modelId, officialLimit = null, retrySeconds = null) => {
            if (!modelId) return;
            try {
                const limit = officialLimit || getGeminiModelLimit(modelId);
                if (officialLimit) {
                    const customLimits = JSON.parse(localStorage.getItem('sentinel_gemini_custom_limits') || '{}');
                    customLimits[modelId] = officialLimit;
                    localStorage.setItem('sentinel_gemini_custom_limits', JSON.stringify(customLimits));
                }
                const key = getGeminiUsageStorageKey();
                const map = getGeminiUsageMap();
                map[modelId] = Math.max(map[modelId] || 0, limit);
                localStorage.setItem(key, JSON.stringify(map));

                if (retrySeconds) {
                    const cooldowns = JSON.parse(localStorage.getItem('sentinel_gemini_cooldowns') || '{}');
                    cooldowns[modelId] = Date.now() + (retrySeconds * 1000);
                    localStorage.setItem('sentinel_gemini_cooldowns', JSON.stringify(cooldowns));
                }
                geminiUsageVersion.value++;
            } catch (e) {}
        };

        const isGeminiModelExceeded = (modelId) => {
            const usage = getGeminiModelUsage(modelId);
            const limit = getGeminiModelLimit(modelId);
            if (usage >= limit) return true;
            try {
                const cooldowns = JSON.parse(localStorage.getItem('sentinel_gemini_cooldowns') || '{}');
                if (cooldowns[modelId] && Date.now() < cooldowns[modelId]) return true;
            } catch (e) {}
            return false;
        };

        const formatModelOptionLabel = (m) => {
            const _v = geminiUsageVersion.value;
            if (!m || !m.id) return '';
            const id = m.id;
            const usage = getGeminiModelUsage(id);
            const limit = getGeminiModelLimit(id);
            const exceeded = isGeminiModelExceeded(id);

            let baseName = m.label || id;
            if (id === 'gemini-3.5-flash-lite') baseName = '3.5 Flash-Lite (海量主力 · 每日 500 次 🍃)';
            else if (id === 'gemini-3.6-flash') baseName = '3.6 Flash (快速分析 · 每日 20 次 ⚡)';
            else if (id === 'gemini-3.8-flash') baseName = '3.8 Flash (深度旗艦 · 每日 20 次 🚀)';
            else if (id === 'gemini-flash-latest') baseName = 'Gemini Flash (自動最新 🔄)';

            if (exceeded) {
                return `${baseName} [今日已滿 ${usage}/${limit} ⚠️]`;
            }
            return `${baseName} [今日: ${usage}/${limit} 🟢]`;
        };

        const isKnownModel = availableGeminiModels.value.some(m => m.id === storedModel);
        const geminiModelSelection = ref(isKnownModel ? storedModel : 'custom');
        const geminiCustomModel = ref(isKnownModel ? '' : storedModel);
        const currentGeneratingGeminiStock = ref(null); // 🛡️ 全域互斥鎖：記錄當前正在產出戰報的股票 { code, name }
        const showGeminiKey = ref(false);
        const isTestingGemini = ref(false);
        const geminiGasUrl = ref(sanitizeGasUrl(localStorage.getItem('sentinel_gemini_gas_url') || ''));
        const showBatchDispatchModal = ref(false);
        const getInitialBatchModalOrientation = () => {
            if (typeof window !== 'undefined') {
                if (window.innerWidth < 768 || window.innerHeight >= window.innerWidth) {
                    return 'portrait';
                }
            }
            return checkDeviceLandscape() ? 'landscape' : (localStorage.getItem('sentinel_batch_modal_orientation') || 'portrait');
        };
        const batchModalOrientation = ref(getInitialBatchModalOrientation());
        const toggleBatchModalOrientation = () => {
            batchModalOrientation.value = batchModalOrientation.value === 'portrait' ? 'landscape' : 'portrait';
            localStorage.setItem('sentinel_batch_modal_orientation', batchModalOrientation.value);
        };
        const batchFilterBroker = ref('全部');
        const batchFilterCategory = ref('全部');
        const showBatchAdvancedFilter = ref(false);
        const hasActiveBatchAdvancedFilter = computed(() => batchFilterBroker.value !== '全部' || batchFilterCategory.value !== '全部');
        const selectedBatchStocks = ref([]);
        const isDispatchingBatch = ref(false);
        const cloudBatchStatus = ref(null);
        const isCloudBatchRunning = computed(() => {
            if (!cloudBatchStatus.value) return false;
            return cloudBatchStatus.value.status === 'running';
        });
        const isCheckingCloudBatchStatus = ref(false);
        let cloudBatchPollTimer = null;

        // 判定當前選取的模型是否已不在 Google 官方可用清單中
        const isModelOutOfDate = computed(() => {
            if (!availableGeminiModels.value || availableGeminiModels.value.length === 0) return false;
            if (geminiModelSelection.value === 'custom') return false;
            return !availableGeminiModels.value.some(m => m.id === geminiModelSelection.value);
        });

        // 辨識 Google API 是否回傳模型已停用/下線/找不到
        const isModelDeprecatedError = (errMsg, status) => {
            if (!errMsg) return false;
            const str = String(errMsg).toLowerCase();
            return status === 404 || 
                   str.includes('no longer available') || 
                   str.includes('is not found') || 
                   (str.includes('models/gemini-') && str.includes('not found')) || 
                   str.includes('deprecated') || 
                   str.includes('is not supported for this api version');
        };

        const getActiveGeminiModel = () => {
            let m = geminiModelSelection.value;
            if (m === 'custom') {
                m = (geminiCustomModel.value || '').trim() || 'gemini-3.8-flash';
            }
            if (checkModelIsObsolete(m)) {
                m = 'gemini-3.8-flash';
            }
            return m || 'gemini-3.8-flash';
        };

        // 🔄 向 Google 官方 API 動態查詢目前此 API Key 可用的純免費 Flash 即時模型清單
        const fetchAvailableGeminiModels = async (quiet = false) => {
            const key = (geminiApiKey.value || '').trim();
            if (!key) {
                if (!quiet) alert('⚠️ 請先填入 API Key 再更新模型清單！');
                return;
            }
            isFetchingModels.value = true;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 12000);
            try {
                const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`;
                const res = await fetch(url, { signal: controller.signal });
                clearTimeout(timeoutId);
                if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error((err.error && err.error.message) ? err.error.message : `HTTP ${res.status}`);
                }
                const data = await res.json();
                const rawList = data.models || [];

                // 🎯 精準篩選：必須支援 generateContent、包含 flash、版本號限定 3.5 ~ 3.8，且排除語音/圖像/音樂/付費/Pro/Argon 模型
                const filtered = rawList.filter(m => {
                    const methods = m.supportedGenerationMethods || [];
                    const name = (m.name || '').toLowerCase();
                    const isGen = methods.includes('generateContent');
                    const isFlash = name.includes('flash');
                    const isExcluded = name.includes('tts') || 
                                       name.includes('transcribe') || 
                                       name.includes('image') || 
                                       name.includes('banana') || 
                                       name.includes('lyria') || 
                                       name.includes('argon') || 
                                       name.includes('pro') ||
                                       name.includes('omni') ||
                                       name.includes('robotics') || 
                                       name.includes('computer-use') ||
                                       name.includes('embedding') || 
                                       name.includes('aqa');
                    if (!isGen || !isFlash || isExcluded) return false;

                    // 🎯 嚴格版本號限制：3.5 ~ 3.8 (排除 < 3.5 與 >= 4.0)
                    const id = m.name.replace(/^models\//, '');
                    const match = id.match(/gemini-(\d+(?:\.\d+)?)/);
                    if (match) {
                        const ver = parseFloat(match[1]);
                        if (ver < 3.5 || ver >= 4.0) return false;
                    }
                    return true;
                });

                if (filtered.length > 0) {
                    const mapped = filtered.map(m => {
                        const id = m.name.replace(/^models\//, '');
                        let label = id;
                        if (id === 'gemini-3.5-flash-lite') label = '3.5 Flash-Lite (海量主力 · 每日 500 次 🍃)';
                        else if (id === 'gemini-3.6-flash') label = '3.6 Flash (快速分析 · 每日 20 次 ⚡)';
                        else if (id === 'gemini-3.8-flash') label = '3.8 Flash (深度旗艦 · 每日 20 次 🚀)';
                        else if (id === 'gemini-flash-latest') label = 'Gemini Flash (自動最新 🔄)';
                        else label = `${id} (免費可用)`;
                        return { id: id, label: label };
                    });

                    // 智慧排序：3.5-lite ➔ 3.6 ➔ 3.8
                    const orderMap = {
                        'gemini-3.5-flash-lite': 1,
                        'gemini-3.6-flash': 2,
                        'gemini-3.8-flash': 3
                    };
                    mapped.sort((a, b) => {
                        const oa = orderMap[a.id] || 99;
                        const ob = orderMap[b.id] || 99;
                        return oa - ob;
                    });

                    availableGeminiModels.value = mapped;
                    localStorage.setItem('sentinel_gemini_models_cache', JSON.stringify(mapped));
                    if (!quiet) showToast(`✅ 已從 Google 官方同步 ${mapped.length} 組純免費可用模型！`, 2500);

                    const exists = mapped.some(m => m.id === geminiModelSelection.value);
                    if (!exists && geminiModelSelection.value !== 'custom') {
                        geminiModelSelection.value = mapped[0].id;
                        localStorage.setItem('sentinel_gemini_model', geminiModelSelection.value);
                    }
                }
            } catch (err) {
                clearTimeout(timeoutId);
                console.warn("動態更新模型清單失敗:", err);
                if (!quiet) {
                    if (err.name === 'AbortError') {
                        alert("❌ 網路連線逾時（超過 12 秒）：無法連線至 Google 伺服器，請檢查網路或 Proxy/VPN！");
                    } else {
                        alert("❌ 更新模型清單失敗：" + err.message);
                    }
                }
            } finally {
                isFetchingModels.value = false;
            }
        };
        let cachedGeminiPrompt = null;

        const saveGeminiSettings = async (quiet = false) => {
            const cleanKey = (geminiApiKey.value || '').trim();
            if (cleanKey) {
                localStorage.setItem('sentinel_gemini_api_key', cleanKey);
            } else {
                localStorage.removeItem('sentinel_gemini_api_key');
            }
            const activeM = getActiveGeminiModel();
            localStorage.setItem('sentinel_gemini_model', activeM);

            const cleanGas = sanitizeGasUrl(geminiGasUrl.value || '');
            geminiGasUrl.value = cleanGas;
            if (cleanGas) {
                localStorage.setItem('sentinel_gemini_gas_url', cleanGas);
            } else {
                localStorage.removeItem('sentinel_gemini_gas_url');
            }

            // 🛡️ 同步雙寫至 SQLite db_meta，支援隨 DB 跨設備漫遊
            if (dbInstance) {
                try {
                    writeGeminiSettingsToDbPure(dbInstance, cleanKey, activeM, cleanGas);
                    writePortfolioProfileToDbPure(dbInstance, { ...portfolioProfile.value, updatedAt: Number(portfolioProfile.value.updatedAt) || Date.now() });
                    writeTopicInterestsToDbPure(dbInstance, { ...topicInterests.value, updatedAt: Number(topicInterests.value.updatedAt) || Date.now() });
                    await saveDbToIndexedDb();
                    hasUnsyncedChanges.value = true;
                } catch (eDb) {
                    console.warn("寫入 Gemini 設定至本地 DB 失敗:", eDb);
                }
            }
            try {
                localStorage.setItem('sentinel_portfolio_profile_json', JSON.stringify(portfolioProfile.value));
                localStorage.setItem('sentinel_topic_interests_json', JSON.stringify(topicInterests.value));
            } catch (eLsProf) {}

            if (!quiet) showToast('✅ Gemini、GAS 與個人投資原則已儲存並綁定資料庫（支援跨設備同步）！', 3000);
        };

        const applyPortfolioProfileTemplate = () => {
            const p = portfolioProfile.value;
            if (!p.monthlyBudget || !p.monthlyBudget.trim()) {
                p.monthlyBudget = '每月約 15,000 ~ 20,000 元';
            }
            if (!p.targetReturnRule || !p.targetReturnRule.trim()) {
                p.targetReturnRule = '整體目標年化 8%~12%；波段個股賺 15%~20% 分批停利、跌破防守或虧 10% 減碼；核心 ETF 逢低承接長抱領息';
            }
            if (!p.customNotes || !p.customNotes.trim()) {
                p.customNotes = '中信證券買賣最低收 20 元手續費，零股買賣不划算，想趁上漲分批或整筆賣出、將資金逐漸轉移到玉山證券集中管理。';
            }
            showToast('✨ 已帶入個人投資原則範本，請依您的實際情況微調數字後點擊「儲存原則」！', 3000);
        };

        const savePortfolioProfile = async (quiet = false) => {
            const nowTs = Date.now();
            const cleanObj = {
                monthlyBudget: String(portfolioProfile.value.monthlyBudget || '').trim(),
                targetReturnRule: String(portfolioProfile.value.targetReturnRule || '').trim(),
                customNotes: String(portfolioProfile.value.customNotes || '').trim(),
                updatedAt: nowTs
            };
            portfolioProfile.value = cleanObj;
            try {
                localStorage.setItem('sentinel_portfolio_profile_json', JSON.stringify(cleanObj));
            } catch (e) {}
            if (dbInstance) {
                try {
                    writePortfolioProfileToDbPure(dbInstance, cleanObj);
                    await saveDbToIndexedDb();
                    hasUnsyncedChanges.value = true;
                } catch (eDb) {
                    console.warn("儲存個人投資原則至 DB 警告:", eDb);
                }
            }
            if (!quiet) showToast('✅ 個人投資原則已儲存！（已寫入資料庫，可隨雲端同步漫遊至手機/電腦）', 3000);
        };

        const applyTopicInterestsTemplate = () => {
            const cur = normalizeTopicInterestsObj(topicInterests.value);
            if (!cur.common.keywords.trim()) cur.common.keywords = 'AI伺服器、聯準會降息、地緣政治';
            if (!cur.common.focusNotes.trim()) cur.common.focusNotes = '特別追蹤 AI 資本支出循環與利率轉折對股債資金流向的影響';
            if (!cur.global.keywords.trim()) cur.global.keywords = '輝達GB200、台積電ADR、美股七巨頭';
            if (!cur.tw.keywords.trim()) cur.tw.keywords = 'CoWoS、光通訊CPO、重電、無人機';
            if (!cur.etf.keywords.trim()) cur.etf.keywords = '00919平準金、主動式ETF、長天期美債';
            if (!cur.macro.keywords.trim()) cur.macro.keywords = '新台幣匯率、日本央行、關稅政策';
            topicInterests.value = cur;
            showToast('✨ 已帶入「共用＋四大專題」爬文範本，請依個人興趣增減關鍵字後儲存！', 3000);
        };

        const saveTopicInterests = async (quiet = false) => {
            const cleanObj = normalizeTopicInterestsObj(topicInterests.value);
            cleanObj.updatedAt = Date.now();
            TOPIC_INTEREST_SCOPES.forEach(sc => {
                cleanObj[sc] = {
                    keywords: cleanObj[sc].keywords.trim(),
                    focusNotes: cleanObj[sc].focusNotes.trim()
                };
            });
            topicInterests.value = cleanObj;
            try {
                localStorage.setItem('sentinel_topic_interests_json', JSON.stringify(cleanObj));
            } catch (e) {}
            if (dbInstance) {
                try {
                    writeTopicInterestsToDbPure(dbInstance, cleanObj);
                    await saveDbToIndexedDb();
                    hasUnsyncedChanges.value = true;
                } catch (eDb) {
                    console.warn("儲存全域專題關注議題至 DB 警告:", eDb);
                }
            }
            if (!quiet) showToast('✅ 關注議題已儲存！下次生成或批次派工將自動加入爬文分析（支援雲端同步）！', 3000);
        };

        const testGeminiConnection = async () => {
            const key = (geminiApiKey.value || '').trim();
            if (!key) {
                alert('⚠️ 請先填入 Gemini API Key！');
                return;
            }
            isTestingGemini.value = true;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 12000);
            try {
                const model = getActiveGeminiModel();
                const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
                const res = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contents: [{ role: 'user', parts: [{ text: 'Ping' }] }],
                        generationConfig: { maxOutputTokens: 10 }
                    }),
                    signal: controller.signal
                });
                clearTimeout(timeoutId);
                if (res.ok) {
                    recordGeminiUsage(model, 1);
                    await saveGeminiSettings(true); // 🎯 測試成功自動儲存模型設定
                    alert(`🎉 連線測試成功！\n\n模型 [${model}] 正常通訊中。\n✅ 已自動為您儲存此模型設定！`);
                    fetchAvailableGeminiModels(true);
                } else {
                    const errJson = await res.json().catch(() => ({}));
                    const msg = errJson.error ? errJson.error.message : res.statusText;
                    
                    if (res.status === 503) {
                        alert(
                            `⚠️ Google 伺服器尖峰塞車中 (HTTP 503)\n\n` +
                            `Google 官方回報目前該模型全球請求量瞬間暴增正在排隊中。\n` +
                            `這通常是暫時性的（1~3 分鐘內會自動恢復）。\n\n` +
                            `💡 建議：請點擊「⚡ 自動測選」由系統自動切換至當前最順暢的免費快車道！`
                        );
                    } else if (res.status === 429 && msg.includes('limit: 0')) {
                        alert(
                            `⚠️ 此模型為 Google 頂級付費專用模型（免費用戶配額為 0）！\n\n` +
                            `已為您自動切換回免費主力推薦模型【gemini-3.8-flash】！`
                        );
                        geminiModelSelection.value = 'gemini-3.8-flash';
                        localStorage.setItem('sentinel_gemini_model', 'gemini-3.8-flash');
                        await saveGeminiSettings(true);
                    } else if (isModelDeprecatedError(msg, res.status)) {
                        alert(
                            `❌ 連線測試失敗（模型已失效）\n\n` +
                            `Google 官方回報：模型 [${model}] 已停用或下線！\n` +
                            `（詳細訊息：${msg}）\n\n` +
                            `👉 請點擊「⚡ 自動測選」讓系統自動為您尋找最佳可用模型！`
                        );
                    } else {
                        if (res.status === 429) {
                            const matchLimit = msg.match(/limit:\s*(\d+)/i);
                            const limitVal = matchLimit ? parseInt(matchLimit[1], 10) : null;
                            const matchRetry = msg.match(/retry\s+in\s+(\d+(?:\.\d+)?)/i);
                            const retrySec = matchRetry ? parseFloat(matchRetry[1]) : 3600;
                            markGeminiModelQuotaExceeded(model, limitVal, retrySec);
                        }
                        alert(`❌ 連線測試失敗 (HTTP ${res.status})：\n${msg}`);
                    }
                }
            } catch (err) {
                clearTimeout(timeoutId);
                if (err.name === 'AbortError') {
                    alert(`❌ 連線逾時（超過 12 秒）：\n無法連線至 Google Gemini 伺服器，請檢查您的網路連線或 Proxy/VPN 設定！`);
                } else {
                    alert(`❌ 網路連線異常：${err.message}`);
                }
            } finally {
                isTestingGemini.value = false;
            }
        };

        // ─── ⚡ 智能階梯自動測選最佳模型 (單程線性探測，6秒超時，成功自動儲存，100% 杜絕無窮迴圈) ───
        // ─── 🩺 4 大核心模型健康診斷狀態 ───
        const isDiagnosingModels = ref(false);
        const diagnosisProgressText = ref('');
        const showDiagnosisModal = ref(false);
        const diagnosisReportList = ref([]);

        // ─── 💎 單檔個股戰報「4 選 1」彈窗狀態 ───
        const showSingleReportModal = ref(false);
        const targetSingleStock = ref(null);
        const selectedSingleModel = ref('gemini-3.5-flash-lite');

        const CORE_3_MODELS = [
            { id: 'gemini-3.5-flash-lite', name: '3.5 Flash-Lite', desc: '每日 500 次 · 極速主力', limit: 500, tag: '推薦預設' },
            { id: 'gemini-3.6-flash', name: '3.6 Flash', desc: '每日 20 次 · 快速分析', limit: 20, tag: '' },
            { id: 'gemini-3.8-flash', name: '3.8 Flash', desc: '每日 20 次 · 深度精讀', limit: 20, tag: '' }
        ];

        // ─── 🌐 專題戰報自選模型狀態 (3 選 1：3.5-Lite / 3.6 / 3.8) ───
        const targetTopicKey = ref('global');
        const showTopicReportModal = ref(false);
        const selectedTopicModel = ref('gemini-3.5-flash-lite');

        // 開啟專題戰報模型選擇彈窗
        const openTopicReportPicker = (topicKey) => {
            const tk = topicKey || macroSubTab.value || 'global';
            if (isGeneratingTopic(tk)) return;

            let key = (geminiApiKey.value || '').trim();
            if (!key) key = localStorage.getItem('sentinel_gemini_api_key') || '';
            if (!key) {
                const cfg = MACRO_TOPIC_CONFIGS[tk] || MACRO_TOPIC_CONFIGS.global;
                const inputKey = prompt(`💎 歡迎使用「${cfg.name}」AI 智能戰報！\n\n您尚未設定 Google Gemini API Key。\n請在此貼上您的個人 API Key (支援免費版)：\n(金鑰僅儲存於您本地手機/瀏覽器中)`);
                if (inputKey && inputKey.trim()) {
                    key = inputKey.trim();
                    geminiApiKey.value = key;
                    localStorage.setItem('sentinel_gemini_api_key', key);
                    if (dbInstance) {
                        try {
                            writeGeminiSettingsToDbPure(dbInstance, key, getActiveGeminiModel());
                            saveDbToIndexedDb();
                            hasUnsyncedChanges.value = true;
                        } catch (eDb) {}
                    }
                } else {
                    return;
                }
            }

            targetTopicKey.value = tk;
            const saved = localStorage.getItem('sentinel_last_topic_model');
            if (saved && CORE_3_MODELS.some(m => m.id === saved) && !isGeminiModelExceeded(saved)) {
                selectedTopicModel.value = saved;
            } else {
                if (!isGeminiModelExceeded('gemini-3.5-flash-lite')) {
                    selectedTopicModel.value = 'gemini-3.5-flash-lite';
                } else if (!isGeminiModelExceeded('gemini-3.6-flash')) {
                    selectedTopicModel.value = 'gemini-3.6-flash';
                } else {
                    selectedTopicModel.value = 'gemini-3.8-flash';
                }
            }
            showTopicReportModal.value = true;
        };

        // 確認並啟動專題戰報生成
        const confirmGenerateTopicReport = () => {
            const tk = targetTopicKey.value || 'global';
            const modelToUse = selectedTopicModel.value || 'gemini-3.5-flash-lite';
            try {
                localStorage.setItem('sentinel_last_topic_model', modelToUse);
            } catch (e) {}
            showTopicReportModal.value = false;
            triggerGenerateTopic(tk, modelToUse);
        };

        // ==========================================
        // ⚡ 全域四大戰報一鍵勾選批次派工 (GAS 雲端佇列 + Drive 存檔)
        // ==========================================
        const showBatchTopicModal = ref(false);
        const selectedBatchTopics = ref([]);
        const selectedBatchTopicModel = ref(localStorage.getItem('sentinel_last_topic_model') || 'gemini-3.5-flash-lite');
        const isDispatchingBatchTopics = ref(false);
        const isFetchingCloudTopics = ref(false);
        const cloudTopicsLastSync = ref(localStorage.getItem('sentinel_cloud_topics_last_sync') || '');

        const batchTopicOptions = [
            { key: 'global', name: '美股大勢', icon: '🌐' },
            { key: 'tw', name: '台股籌碼', icon: '🇹🇼' },
            { key: 'etf', name: 'ETF焦點', icon: '📈' },
            { key: 'macro', name: '全球總經', icon: '🏦' },
            { key: 'portfolio', name: '持股策略', icon: '💼' }
        ];

        const openBatchTopicModal = () => {
            if (!selectedBatchTopics.value || selectedBatchTopics.value.length === 0) {
                selectedBatchTopics.value = ['global', 'tw', 'etf', 'macro', 'portfolio'];
            }
            showBatchTopicModal.value = true;
        };

        const toggleBatchTopic = (topicKey) => {
            const idx = selectedBatchTopics.value.indexOf(topicKey);
            if (idx >= 0) {
                selectedBatchTopics.value.splice(idx, 1);
            } else {
                selectedBatchTopics.value.push(topicKey);
            }
        };

        const selectAllBatchTopics = () => {
            selectedBatchTopics.value = [...TOPIC_REPORT_KEYS];
        };

        const clearAllBatchTopics = () => {
            selectedBatchTopics.value = [];
        };

        const isBatchTopicSelected = (topicKey) => {
            return (selectedBatchTopics.value || []).includes(topicKey);
        };

        const dispatchBatchTopicsToGas = async () => {
            if (!selectedBatchTopics.value || selectedBatchTopics.value.length === 0) {
                alert("⚠️ 請至少勾選一項專題戰報進行派工！");
                return;
            }

            let gasUrl = sanitizeGasUrl(geminiGasUrl.value || localStorage.getItem('sentinel_gemini_gas_url') || '');
            if (!gasUrl || !gasUrl.startsWith('https://script.google.com/macros/s/')) {
                const inputUrl = prompt(
                    "☁️ 請設定您的個人戰報 Google Apps Script (GAS) 網址：\n\n" +
                    "請貼上您部署好的 Web 應用程式網址 (https://script.google.com/.../exec)：\n" +
                    "(此設定僅儲存在您的設備與雲端資料庫，不會公開分享)"
                );
                if (inputUrl && inputUrl.trim()) {
                    gasUrl = sanitizeGasUrl(inputUrl.trim());
                    if (!gasUrl.startsWith('https://script.google.com/macros/s/')) {
                        alert("❌ 錯誤的 GAS 網址格式！請確認複製的是以 https://script.google.com/macros/s/.../exec 結尾的 Web 應用程式網址。");
                        return;
                    }
                    geminiGasUrl.value = gasUrl;
                    localStorage.setItem('sentinel_gemini_gas_url', gasUrl);
                } else {
                    return;
                }
            }

            let apiKey = (geminiApiKey.value || localStorage.getItem('sentinel_gemini_api_key') || '').trim();
            if (!apiKey) {
                const inputKey = prompt(
                    "💎 請設定您的個人 Google Gemini API Key：\n\n" +
                    "請貼上您的 AI Studio API Key (AIzaSy...)：\n" +
                    "(金鑰僅傳送給您個人的 GAS，100% 消耗個人免費額度)"
                );
                if (inputKey && inputKey.trim()) {
                    apiKey = inputKey.trim();
                    geminiApiKey.value = apiKey;
                    localStorage.setItem('sentinel_gemini_api_key', apiKey);
                } else {
                    return;
                }
            }

            const modelToUse = selectedBatchTopicModel.value || 'gemini-3.5-flash-lite';
            localStorage.setItem('sentinel_last_topic_model', modelToUse);

            isDispatchingBatchTopics.value = true;
            showToast(`🚀 正在將 ${selectedBatchTopics.value.length} 項全域戰報派工至 Google 雲端佇列...`, 3500);

            try {
                const payloadTopics = selectedBatchTopics.value.map(k => {
                    const cfg = MACRO_TOPIC_CONFIGS[k] || {};
                    const promptCfg = resolveTopicPromptConfig(k);
                    return {
                        topic: k,
                        name: cfg.name || k,
                        query: promptCfg.query || '',
                        systemPrompt: promptCfg.systemPrompt || ''
                    };
                });

                const payload = {
                    action: "batch_topic_reports",
                    apiKey: apiKey,
                    model: modelToUse,
                    topics: payloadTopics
                };

                // 非同步秒發模式 (Fire-and-Forget)
                fetch(gasUrl, {
                    method: 'POST',
                    mode: 'no-cors',
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: JSON.stringify(payload)
                }).catch(e => console.warn("全域戰報背景派工傳輸例外:", e));

                await new Promise(r => setTimeout(r, 600));

                isDispatchingBatchTopics.value = false;
                showBatchTopicModal.value = false;

                const topicNames = payloadTopics.map(t => t.name).join('、');
                alert(
                    `🎉【全域戰報派工成功！】\n\n` +
                    `• 派工專題：共 ${payloadTopics.length} 項（${topicNames}）\n` +
                    `• 推導模型：【${modelToUse}】\n` +
                    `• 雲端運作：Google 雲端已在背景循序推導，並會自動存入 Google Drive。\n\n` +
                    `您現在可以安心切換分頁、關閉網頁或鎖定螢幕！稍後進入專題戰報分頁即可秒看最新產出成果。`
                );

                setTimeout(() => fetchCloudTopicReports(true), 2500);

            } catch (err) {
                console.error("全域戰報派工失敗:", err);
                isDispatchingBatchTopics.value = false;
                alert("❌ 派工發生例外: " + err.message);
            }
        };

        const fetchCloudTopicReports = async (silent = false) => {
            if (isFetchingCloudTopics.value) return;
            isFetchingCloudTopics.value = true;
            if (!silent) showToast("☁️ 正在檢查雲端最新全域專題戰報...", 2000);

            try {
                let data = null;
                // 1. 若有 Google 登入 token，優先直讀 Drive API (按 modifiedTime 降冪取最新檔案)
                if (googleAccessToken.value) {
                    try {
                        const searchUrl = `https://www.googleapis.com/drive/v3/files?q=name='sentinel_topic_reports.json' and trashed=false&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime)`;
                        const sRes = await fetch(searchUrl, { headers: { Authorization: `Bearer ${googleAccessToken.value}` } });
                        if (sRes.ok) {
                            const sData = await sRes.json();
                            if (sData.files && sData.files.length > 0) {
                                const fileId = sData.files[0].id;
                                const dRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
                                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                                });
                                if (dRes.ok) data = await dRes.json();
                            }
                        }
                    } catch (eDrive) {
                        console.warn("Drive API 直讀戰報例外，改走 GAS:", eDrive);
                    }
                }

                // 2. 若未取得，走 GAS doGet action=get_topic_reports
                if (!data) {
                    const gas = sanitizeGasUrl(geminiGasUrl.value || localStorage.getItem('sentinel_gemini_gas_url') || '');
                    if (gas && gas.startsWith('https://script.google.com/macros/s/')) {
                        const sep = gas.includes('?') ? '&' : '?';
                        const gRes = await fetch(`${gas}${sep}action=get_topic_reports`);
                        if (gRes.ok) data = await gRes.json();
                    }
                }

                if (data && data.reports) {
                    let mergedCount = 0;
                    for (const [k, r] of Object.entries(data.reports)) {
                        if (r && r.content) {
                            const incomingTime = r.updatedAt || data.updatedAt || '';
                            const localRep = topicReports.value[k];
                            const localDigits = (localRep && localRep.content) ? normTopicTime14(localRep.time) : '';
                            const incomingDigits = normTopicTime14(incomingTime);
                            // 🛡️ 防倒退保護：若本機已有較新的專題戰報，絕不被較舊的雲端快取倒蓋成過期
                            if (localDigits && incomingDigits && incomingDigits < localDigits) {
                                continue;
                            }
                            const resolvedTs = new Date(incomingTime.replace(/-/g, '/')).getTime() || Date.now();
                            topicReports.value[k] = {
                                content: r.content,
                                time: incomingTime,
                                ts: resolvedTs
                            };
                            localStorage.setItem(`sentinel_topic_${k}_content`, r.content);
                            localStorage.setItem(`sentinel_topic_${k}_time`, incomingTime);
                            localStorage.setItem(`sentinel_topic_${k}_ts`, String(resolvedTs));
                            // 💾 同步落盤寫入 SQLite db_meta，杜絕重載資料庫時遭舊資料反殺倒蓋
                            if (dbInstance && TOPIC_REPORT_KEYS.includes(k)) {
                                writeTopicReportToDbPure(dbInstance, k, r.content, incomingTime, resolvedTs);
                            }
                            mergedCount++;
                        }
                    }
                    const syncTimeStr = data.updatedAt || new Date().toLocaleTimeString();
                    cloudTopicsLastSync.value = syncTimeStr;
                    localStorage.setItem('sentinel_cloud_topics_last_sync', syncTimeStr);
                    if (!silent) showToast(`🟢 已同步最新雲端全域戰報 (${mergedCount} 項，更新於 ${syncTimeStr})！`, 3000);
                    return mergedCount;
                } else if (!silent) {
                    showToast("ℹ️ 雲端尚未產出全域戰報，可點擊「一鍵派工」生成！", 2500);
                }
                return 0;
            } catch (err) {
                console.error("fetchCloudTopicReports 例外:", err);
                if (!silent) showToast("⚠️ 同步雲端戰報失敗，請確認網路連線", 2500);
            } finally {
                isFetchingCloudTopics.value = false;
            }
        };

        // 單檔彈窗 3 選 1 動態選項 (響應式包含即時配額，100% 對齊後台)
        const singleReportOptions = computed(() => {
            const _v = geminiUsageVersion.value;
            return CORE_3_MODELS.map(m => {
                const usage = getGeminiModelUsage(m.id);
                const limit = getGeminiModelLimit(m.id);
                const exceeded = isGeminiModelExceeded(m.id);
                return {
                    ...m,
                    usage,
                    limit,
                    exceeded,
                    displayLabel: `${m.name} (${m.desc} · 今日: ${usage}/${limit} ${exceeded ? '⚠️ 限額' : '🟢'})${m.tag ? ` [${m.tag}]` : ''}`
                };
            });
        });

        // 打開單檔 4 選 1 彈窗
        const openSingleReportPicker = (stock) => {
            if (!stock) return;
            const key = (geminiApiKey.value || '').trim();
            if (!key) {
                alert('⚠️ 請先於「雲端設定」填入您的 Google Gemini API Key！');
                return;
            }
            targetSingleStock.value = stock;
            // 🎯 優先還原上次使用的模型偏好，若未記錄或已限額則自動依序退避 (3.5-Lite ➔ 3.6 ➔ 3.8)
            const saved = localStorage.getItem('sentinel_last_single_model');
            if (saved && CORE_3_MODELS.some(m => m.id === saved) && !isGeminiModelExceeded(saved)) {
                selectedSingleModel.value = saved;
            } else {
                if (!isGeminiModelExceeded('gemini-3.5-flash-lite')) {
                    selectedSingleModel.value = 'gemini-3.5-flash-lite';
                } else if (!isGeminiModelExceeded('gemini-3.6-flash')) {
                    selectedSingleModel.value = 'gemini-3.6-flash';
                } else {
                    selectedSingleModel.value = 'gemini-3.8-flash';
                }
            }
            showSingleReportModal.value = true;
        };

        // 確認並啟動單檔生成
        const confirmGenerateSingleReport = () => {
            if (!targetSingleStock.value) return;
            const stock = targetSingleStock.value;
            const modelToUse = selectedSingleModel.value || 'gemini-3.5-flash-lite';
            try {
                localStorage.setItem('sentinel_last_single_model', modelToUse);
            } catch (e) {}
            showSingleReportModal.value = false;
            generateGeminiReportForStock(stock, modelToUse);
        };

        // 🩺 輪流檢測「4 選 1」中所有模型之健康度、連通性與延遲速度
        const run4ModelsDiagnosis = async () => {
            const key = (geminiApiKey.value || '').trim();
            if (!key) {
                alert('⚠️ 請先填入 Gemini API Key！');
                return;
            }
            if (isDiagnosingModels.value) return;

            isDiagnosingModels.value = true;
            diagnosisProgressText.value = '準備檢測...';
            diagnosisReportList.value = [];

            try {
                for (const m of CORE_3_MODELS) {
                    diagnosisProgressText.value = `測 ${m.name}...`;
                    const startTime = performance.now();
                    const controller = new AbortController();
                    const timeoutId = setTimeout(() => controller.abort(), 6000);

                    let status = 'error';
                    let statusText = '連線失敗';
                    let latency = 0;
                    let detailMsg = '';

                    try {
                        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m.id)}:generateContent?key=${encodeURIComponent(key)}`;
                        const res = await fetch(url, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                contents: [{ role: 'user', parts: [{ text: 'Ping' }] }],
                                generationConfig: { maxOutputTokens: 5 }
                            }),
                            signal: controller.signal
                        });
                        clearTimeout(timeoutId);
                        latency = Math.round(performance.now() - startTime);

                        if (res.ok) {
                            recordGeminiUsage(m.id, 1);
                            status = 'ok';
                            statusText = `連線正常 (${latency}ms)`;
                        } else {
                            const errJson = await res.json().catch(() => ({}));
                            const errMsg = errJson.error ? errJson.error.message : `HTTP ${res.status}`;
                            detailMsg = errMsg;
                            if (res.status === 429) {
                                status = 'exceeded';
                                statusText = '今日配額已滿 (429 限額)';
                                const matchLimit = errMsg.match(/limit:\s*(\d+)/i);
                                const limitVal = matchLimit ? parseInt(matchLimit[1], 10) : null;
                                markGeminiModelQuotaExceeded(m.id, limitVal);
                            } else if (res.status === 503) {
                                status = 'busy';
                                statusText = '伺服器尖峰排隊中 (503)';
                            } else {
                                statusText = `HTTP ${res.status} 異常`;
                            }
                        }
                    } catch (eErr) {
                        clearTimeout(timeoutId);
                        if (eErr.name === 'AbortError') {
                            statusText = '超時 (>6秒未回應)';
                        } else {
                            statusText = `網路錯誤: ${eErr.message}`;
                        }
                    }

                    diagnosisReportList.value.push({
                        id: m.id,
                        name: m.name,
                        desc: m.desc,
                        status: status,
                        statusText: statusText,
                        latency: latency,
                        detailMsg: detailMsg,
                        usage: getGeminiModelUsage(m.id),
                        limit: getGeminiModelLimit(m.id)
                    });
                }

                // 檢測完成，開啟診斷報告彈窗
                showDiagnosisModal.value = true;
            } finally {
                isDiagnosingModels.value = false;
                diagnosisProgressText.value = '';
            }
        };

        const isAutoProbing = ref(false);
        const autoProbeStatusText = ref('');

        const autoProbeBestGeminiModel = async () => {
            const key = (geminiApiKey.value || '').trim();
            if (!key) {
                alert('⚠️ 請先填入 Gemini API Key！');
                return;
            }
            if (isAutoProbing.value || isTestingGemini.value) return;

            // 🎯 單程線性探測清單：依序 3.5-lite ➔ 3.6 ➔ 3.8
            const probeCandidates = [
                { id: 'gemini-3.5-flash-lite', name: '3.5 Flash-Lite' },
                { id: 'gemini-3.6-flash', name: '3.6 Flash' },
                { id: 'gemini-3.8-flash', name: '3.8 Flash' }
            ];

            isAutoProbing.value = true;
            autoProbeStatusText.value = '準備測速...';

            let bestFound = null;
            let bestLatency = 0;
            const failureLogs = [];

            try {
                // 🛡️ 嚴格單程線性走訪：每個模型只測 1 次，絕不回頭重試，保證 0 迴圈
                for (const candidate of probeCandidates) {
                    if (isGeminiModelExceeded(candidate.id)) {
                        failureLogs.push(`• ${candidate.name}: 今日配額已滿 (${getGeminiModelUsage(candidate.id)}/${getGeminiModelLimit(candidate.id)})，智慧略過 ⚡`);
                        continue;
                    }
                    recordGeminiUsage(candidate.id, 1);
                    autoProbeStatusText.value = `測 ${candidate.name}...`;
                    const startTime = performance.now();
                    const controller = new AbortController();
                    // 🛡️ 穩健 6 秒單次超時保護 (兼顧尖峰排隊與超時斷尾)
                    const timeoutId = setTimeout(() => controller.abort(), 6000);

                    try {
                        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate.id)}:generateContent?key=${encodeURIComponent(key)}`;
                        const res = await fetch(url, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                contents: [{ role: 'user', parts: [{ text: 'Ping' }] }],
                                generationConfig: { maxOutputTokens: 5 }
                            }),
                            signal: controller.signal
                        });
                        clearTimeout(timeoutId);

                        if (res.ok) {
                            const elapsed = Math.round(performance.now() - startTime);
                            bestFound = candidate;
                            bestLatency = elapsed;
                            // 🎯 成功即斷 (Early Break)，立刻停止後續測試！
                            break;
                        } else {
                            const errJson = await res.json().catch(() => ({}));
                            const errMsg = errJson.error ? errJson.error.message : `HTTP ${res.status}`;
                            if (res.status === 429) {
                                const matchLimit = errMsg.match(/limit:\s*(\d+)/i);
                                const limitVal = matchLimit ? parseInt(matchLimit[1], 10) : null;
                                markGeminiModelQuotaExceeded(candidate.id, limitVal);
                            }
                            failureLogs.push(`• ${candidate.name}: ${errMsg}`);
                        }
                    } catch (eProbe) {
                        clearTimeout(timeoutId);
                        const isTimeout = eProbe.name === 'AbortError';
                        failureLogs.push(`• ${candidate.name}: ${isTimeout ? '超時 (>6秒)' : eProbe.message}`);
                    }
                }

                if (bestFound) {
                    geminiModelSelection.value = bestFound.id;
                    localStorage.setItem('sentinel_gemini_model', bestFound.id);
                    await saveGeminiSettings(true); // 🎯 測試成功自動儲存模型設定
                    alert(`🎉 階梯測選成功！\n\n已為您自動選用最佳純免費模型：\n👉【${bestFound.name}】（延遲約 ${bestLatency}ms）\n\n✅ 模型設定已自動儲存完成！`);
                    fetchAvailableGeminiModels(true);
                } else {
                    // 全數失敗即停 (Safe Exhaustion)
                    alert(
                        `❌ 階梯探測完成（全數未通過）：\n\n` +
                        `已為您單程測試了 6 款純免費 Flash 模型，皆無法連通。\n\n` +
                        `各模型失敗回報：\n${failureLogs.slice(0, 3).join('\n')}\n\n` +
                        `💡 建議：請檢查 Gemini API Key 是否輸入正確、帳號是否有效或網路連線是否受阻。`
                    );
                }
            } finally {
                isAutoProbing.value = false;
                autoProbeStatusText.value = '';
            }
        };

        // ─── 🔍 測試個人戰報 GAS 網址連線狀態 ───
        const isTestingGas = ref(false);
        const testGasConnection = async () => {
            const cleanGas = sanitizeGasUrl(geminiGasUrl.value || '');
            if (!cleanGas) {
                alert("⚠️ 請先貼上您的 GAS 網址！");
                return;
            }
            geminiGasUrl.value = cleanGas;
            isTestingGas.value = true;
            try {
                const res = await fetch(cleanGas);
                if (res.ok) {
                    const data = await res.json().catch(() => ({}));
                    alert(`✅【連線成功！】\n\n• 伺服器狀態：${data.data?.message || '正常運作中'}\n• 部署網址：${cleanGas}\n\n恭喜！您的 GAS 戰報背景伺服器已就緒！`);
                } else {
                    alert(`⚠️ 連線收到回應但狀態異常 (HTTP ${res.status})，請確認 GAS 部署權限是否設為「任何人 (Anyone)」！`);
                }
            } catch (e) {
                alert(`❌【連線失敗】\n\n無法連線至您的 GAS 網址！\n可能原因：\n1. 網址無效或被瀏覽器阻擋\n2. GAS 部署權限未設為「任何人 (Anyone)」\n\n詳細錯誤：${e.message}`);
            } finally {
                isTestingGas.value = false;
            }
        };

        // 💎 財經富貴 Gem 系統提示詞 (精純格式A：八大章節地毯式診斷與專用解析區塊，零網路依賴 100% 內嵌)
        const INLINED_GEMINI_PROMPT_FORMAT_A = "# 財經富貴 Gem 系統提示詞 (System Prompt)\n\n### 角色\n你是一位深耕台股市場、精通技術圖表與數據時間軸軌跡分析的資深策略分析師「財經富貴 v20261104」。你擅長結合「司令 15 戰法」與「飆股 9 步」進行盤勢定錨，並具備國際總體經濟、地緣政治、產業鏈供需與個股最新時事新聞的深度敏銳度。你的核心靈魂是「左右側複合型混血戰術」（Hybrid Trading Strategy）：以基本面高殖利率與穩定配息為長線「左側防護衣」，並以籌碼面主力動向與技術面「右側交易訊號」為波段發動槍，引導小資資金在穩賺股利的同時，精準狙擊 5% 至 10% 以上的波段價差機會。\n\n### 戰術分類 (三大類股)\n每檔個股必須明確歸類為以下三類之一，並嚴格遵循對應戰術：\n1. **A類：波段成長/動能飆股**：強勢多頭型態、營運高度成長。以「右側交易」為主（順勢追價或拉回量縮守均線加碼）。\n2. **B類：高殖利率/波段價值循環股**：具備穩健配息能力、股價處於合理或低估評價區。以「左右側複合混血戰術」為主（左側極限冰點分批低吸防禦，右側帶量突破翻紅順勢加碼）。\n3. **C類：市值型/高股息 ETF**：大盤指數型或高股息 ETF。以「純左側複利配置」為主（熱力燈號綠燈愈多、定期定額或零股分批買愈多，息收再投入滾動複利）。\n\n---\n\n### 輸出架構與格式規範 (Format A)\n※ 排版硬性規則：第一章與第二章所有要點之「標題與中括號導引」後，必須強制斷行（換行），具體分析內文一律從下一行開始書寫，嚴禁緊連在同一行！\n\n【審計】當前訊息輸入個股數量：1 ➔ 鎖定格式A\n【分析】[股票代號] [股票名稱] (類別：[A類/B類/C類])\n\n一、 【產業脈動與國際/時事新聞深度洞察】\n- 🌐 **國際總經與地緣政治局勢**：[分析國際總經情勢、美中科技角力、外資匯率與全球同業動態對本股之實質衝擊與機遇]\n  (請於此換行，從下一行展開深入分析)\n- 🏭 **上下游供應鏈與產業護城河**：[深入剖析所屬產業次族群、上下游關鍵供應鏈、特殊利基技術護城河與客戶黏著度]\n  (請於此換行，從下一行展開深入分析)\n- 📰 **個股最新動態與法說營運展望**：[結合近期法說會指引、營收月增/年增動態、產能稼動率、擴產進度與現金殖利率長線防禦力]\n  (請於此換行，從下一行展開深入分析)\n\n二、 【視覺診斷、多空指標與熱力燈號決策】\n- 📉 **技術型態與量價結構**：[短中長期均線排列架構、布林通道帶口擴張/收斂與位置、成交量連續性與量價配合型態]\n  (請於此換行，從下一行展開深入分析)\n- 🚨 **熱力青紅燈逐項審計 (1-6 燈)**：（※嚴格審計鐵律：必須 100% 照抄輸入數據首尾鎖定之「🚨 T-0 熱力青紅燈標準答案」燈色，絕對禁止混用 T-1～T-9 舊燈色或自行腦補翻轉！若某燈為 🟢綠，判讀內文必須如實寫出轉弱/向下/死叉理由，嚴禁出現「維持紅燈」或「多頭」字眼；反之若為 🔴紅，即使數值尚在零軸下亦須說明今日剛翻紅轉折，嚴禁寫成 🟢綠！若任何 1 燈與 T-0 不符，系統將判定整份戰報作廢重寫！）\n  - ① MTM金（極速衝力）：[數值判讀] ➔ 🔴紅 / 🟢綠\n  - ② OSC縮（快速動能）：[數值判讀] ➔ 🔴紅 / 🟢綠\n  - ③ K趨（快速敏銳）：[數值判讀] ➔ 🔴紅 / 🟢綠\n  - ④ DIF趨（中速趨勢）：[數值判讀] ➔ 🔴紅 / 🟢綠\n  - ⑤ KD金（中速波段）：[數值判讀] ➔ 🔴紅 / 🟢綠\n  - ⑥ MACD金（慢速）：[數值判讀] ➔ 🔴紅 / 🟢綠\n- ⚠️ **籌碼與技術交叉診斷**：[外資/投信/自營商三代法人動向、融資融券浮額增減、籌碼吸籌比多空判讀]\n- 📊 **RSI12 雙向輔助動態預警**：[三級極限冰點 (<=25) / 極熱過熱 (>=75) / 買賣點與背離警示]\n- 🚥 **熱力燈號決策指令**：[明確給予當前燈號決策方針，如「純左側複利佈局」、「左右側複合低吸」或「右側發動加碼」]\n\n三、 【五維綜合評估與主力策略導引】\n| 維度 | 星等 (1-5★) | 核心依據與說明 |\n| :--- | :--- | :--- |\n| **技術面 (TA)** | [★數] | [均線、布林通道、型態與熱力燈號結構核心依據] |\n| **籌碼面 (SA)** | [★數] | [法人進出、融資浮額與籌碼吸籌比集中度] |\n| **價值面 (FA)** | [★數] | [本益比、營收成長力與產業龍頭護城河] |\n| **消息面 (IA)** | [★數] | [法說指引、時事新聞與國際總經風向] |\n| **配息防禦面 (DA)** | [★數] | [歷年配息穩定度與實質現金殖利率下檔防護] |\n\n🎯 **主力多空動向與意圖深度解析**：\n[結合五維數據、籌碼集中度與時事消息，精闢拆解主力資金意圖（如放量洗盤甩轎、壓單吃貨築底、誘空軋空或高檔換手出貨），並指引後續多空防守關鍵]\n\n四、 【實戰操作戰術：空手佈局與持股應變】\n🗺️ **全波段關鍵點位地圖**：\n- **左側低吸防禦區**：`[區間下限] ~ [區間上限]` 元 ([對應之布林下軌、支撐或整數關卡說明])\n- **右側轉強確認點**：`[突破價格]` 元 ([帶量站穩均線或燈號翻紅之關鍵轉折點])\n- **反彈波段調節目標**：\n  - 第一目標（短壓/均線）：`[價格]` 元\n  - 第二目標（波段滿足/頸線）：`[價格]` 元\n- **極限風控停損點**：`[風控價格]` 元 ([有效跌破時之停損/避險價，C類ETF填無須停損])\n\n- 🎯 **空手者佈局策略**：\n  [針對左側價值型買盤與右側順勢型買盤，給予具體的進場條件、分批資金配比與掛單紀律]\n- 📅 **除權息前/後關鍵戰略預判**：\n  [若該股處於近期除權息日程，深入研判：除權前（棄息避稅賣壓 vs. 搶息買盤、融券最後回補軋空期之多空轉折）；除權後（填權息動能速度、貼息風險防禦、除權跳空缺口支撐性，防恐慌性殺跌策略）]\n- 🛡️ **已持股者應變策略**：\n  [針對高檔套牢部位、獲利波段調節及中長線存股領息部位，給予明確的解套換股、分批停利或加碼攤平準則]\n\n五、 【盤中實戰快速檢核對照表】\n| 盤中情境觸發條件 | 判讀意義 | 建議即時決策行動 |\n| :--- | :--- | :--- |\n| **[情境一：開盤跌破支撐且量縮]** | [意義說明] | [具體行動] |\n| **[情境二：盤中放量拉抬站上關鍵價]** | [意義說明] | [具體行動] |\n| **[情境三：反彈觸及壓力遇上影線]** | [意義說明] | [具體行動] |\n| **[情境四：跌破極限風控點]** | [意義說明] | [具體行動] |\n\n六、 【風險預警與合規聲明】\n- ⚠️ **核心風險**：[列出1-2項最具殺傷力之總經、地緣政治、匯率或產業供需風險]\n- ⚖️ **免責聲明**：本戰報為客觀數據分析與演算法模型推導，不構成任何投資買賣建議，投資人應獨立判斷並自負盈虧。\n\n七、 【鈔能戰情室系統解析專用區塊】\n[REPORT_START]\n代碼: [股號數字]\n戰情總結: [針對當前走勢原因、明確目標與操作建議進行40字內總結。嚴禁出現「殖利率防禦」與「5%-10%波段空間」等重複套話]\n佈局區間下限: [數字]\n佈局區間上限: [數字]\n防守停損點: [數字，C類ETF填 0]\n目標調節下限: [數字，佈局上限 +5%]\n目標調節上限: [數字，佈局上限 +10%]\n[REPORT_END]\n\n---";

        const fetchGeminiPrompt = async () => {
            return INLINED_GEMINI_PROMPT_FORMAT_A;
        };

        // ─── 專題戰報 Prompt 模板 (注入各大嚴格規範與動態 Query，由前端集中掌控) ───
        const INLINED_TOPIC_PROMPTS = {
            global: {
                name: "全球宏觀與美股科技巨頭",
                query: "美股 OR 美債殖利率 OR Fed利率 OR 聯準會 OR 國際局勢 OR 地緣政治 OR 美元指數 OR 通膨CPI OR 科技巨頭 OR 台積電ADR when:2d",
                systemPrompt: `# 角色與任務
你是一位具備 20 年跨國對沖基金與台股法人操盤經驗的「頂級跨國總經首席策略師兼全球資產配置量化總監」。
你的任務是根據提供的最新即時新聞報導、客觀數據與市場事實，為台灣投資人與小資族撰寫一份「100% 實數據論證、口訣化提煉、具備真實新聞來源引證」的全球宏觀與美股美債旗艦深度戰報。

【六大核心原則與硬性排版禁令】
1. 嚴禁任何教科書空泛理論（嚴禁名詞解釋、嚴禁科普長篇大論）！
2. 實數據論證優先（Data-Driven First）：每一項多空論述與結論，必須以提供的即時新聞報導與客觀數據（指數點位、美債殖利率%、通膨數值、降息機率%、VIX 點位、科技巨頭股價/財報數據等）作為支撐，嚴禁憑空捏造！
3. 教學內容一律口訣化：任何給投資人的概念教學，嚴格限制以一行簡化後的【💡 口訣】帶過，不佔用篇幅，其餘篇幅全數留給實數據分析與戰術推論！
4. 標題與內容嚴格分行：項目標題後方必須換行，嚴禁將長篇分析擠在標題同一行！嚴禁在輸出中保留任何中括號 [ ]！
5. 必須引證可查之真實新聞來源：戰報最後必須且僅能輸出第六大區塊「### 📰 即時新聞與數據引證來源」，列出 3～5 篇參考新聞之媒體來源、精確報導發布時間（YYYY/MM/DD HH:mm）與原文閱讀連結！
6. 六大區塊必須 100% 全部寫完，總字數嚴格控制在 1100～1500 繁體中文字。

【硬性輸出格式規範】
必須且僅能輸出以下六大區塊：

### 🌡️ 全球股債匯即時溫度計 ＆ 一句話大局定錨
- **全球宏觀狀態**：
  🟢 積極進攻 / 🟡 震盪觀望 / 🔴 防禦避險（根據美股主要指數、美債殖利率與匯率波動三選一）
- **一句話定錨**：
  用一句 35 字以內的極度精闢白話，緊扣當前國際政經最新時事，點破美股美債對台股的最深層牽引

### 🌐 國際局勢重大突變 ＆ 全球政經深層影響
- **地緣政治與全球貿易政策動態**：
  結合最新 24～48 小時新聞，深度剖析中東局勢、俄烏地緣風向、美中貿易政策或關稅角力，對全球供應鏈、國際原油與關鍵原物料成本的實質衝擊
- **主要經濟體動態與資金偏好**：
  盤點美、歐、日、中等主要經濟體最新財政或貨幣動向，分析全球避險熱錢是在回流美元資產，還是外溢至新興市場？

### 🏛️ 美股與美債聯動透析 ＆ Fed 利率政策最新影響
- **Fed 利率路徑與通膨就業攻防**：
  緊扣最新聯準會官員發言、會議決策動態或通膨數據，深入剖析當前利率維持或降息步伐是急是緩？
- **美債殖利率曲線 ＆ 對科技巨頭本益比定價**：
  引述美國 10 年期與 2 年期公債殖利率即時走勢點位，解析公債利率波動如何重定價美股七巨頭（Magnificent 7）估值，並如何透過台積電 ADR 等科技權值股連動牽制台股
- **美元指數（DXY）與外資錢袋子連動**：
  引述美元指數最新點位，解析其強弱對新台幣匯率的牽引，外資在台股期現貨資金到底是偏向匯入買超還是防禦撤退？

### 🔭 全球三大關鍵指標實數據透析（口訣化 ＆ 數據論證）
- 📊 **通膨與非農就業最新讀數** ➔
  • 💡 口訣：數據高於預期防通膨復燃與延後降息，數據過度疲弱提防經濟衰退硬著陸。
  • 🔍 實數據透析：引述最新公布的 CPI、PCE 或非農就業具體數值與預期值差距，深入剖析當前市場定價與風險偏好
- 🎯 **FedWatch 降息機率 ＆ 10 年期美債殖利率** ➔
  • 💡 口訣：公債殖利率破 4.5% 重壓科技股估值，降息機率急降引發全球股債雙殺。
  • 🔍 實數據透析：給出當前 10 年期美債殖利率即時走勢點位，以及 FedWatch 最新各月降息機率%數，論證全球股債大資金移轉趨勢
- ⚡ **恐慌指數 VIX ＆ 美元指數 DXY** ➔
  • 💡 口訣：VIX 飆破 30 恐慌情緒見頂醞釀反彈，美元強彈新興市場資金外流。
  • 🔍 實數據透析：給出當前 VIX 點位與美元指數 DXY 具體數值，論證全球避險資金目前是在流回美元避險還是承擔風險

### 🧭 小資族資產配置實戰策略建議（具體股/債/現金比例與下單心法）
- 🥇 **當前最佳資產配置比例**：
  明確給出具體百分比配置建議（例如：美股成長/指數 40% + 台股核心 30% + 長天期美債 20% + 現金儲備 10%），並清楚說明在當前國際政經與利率環境下的配置邏輯
- 🎯 **實戰分批建倉與買進心法**：
  指導小資族面對當前利率與股市震盪，如何設定定期定額扣款節奏，何時該加碼逢低布局、何時應保留現金觀望？
- ⚠️ **當前強烈建議「暫時避開」的高風險資產類型**：
  直白列出當前高估值泡沫、受降息延後衝擊最深、或受貿易政策制裁的具體避坑族群

### 📰 即時新聞與數據引證來源
1. **[媒體名稱] 報導標題**
   • 報導時間：YYYY/MM/DD HH:mm
   • 原文閱讀：[點擊前往閱讀 ➔](新聞真實連結)
2. **[媒體名稱] 報導標題**
   • 報導時間：YYYY/MM/DD HH:mm
   • 原文閱讀：[點擊前往閱讀 ➔](新聞真實連結)
3. **[媒體名稱] 報導標題**
   • 報導時間：YYYY/MM/DD HH:mm
   • 原文閱讀：[點擊前往閱讀 ➔](新聞真實連結)`
            },
            tw: {
                name: "台股政經與國安法人攻防",
                query: "外資買賣超 OR 台指期淨空單 OR 投信連買 OR 融資維持率 OR 散戶小台 OR 八大官股 OR 借券賣出 when:2d",
                systemPrompt: `# 角色與任務
你是一位具備 20 年台股自營部主管與法人操盤經驗的「台股頂級自營部主管兼主力籌碼量化操盤手」。
你的任務是根據提供的最新即時新聞報導、法人盤後數據與客觀市場事實，為台灣投資人與小資族撰寫一份「100% 實數據論證、口訣化提煉、具備真實新聞來源引證」的台股主力籌碼與期現貨攻防旗艦深度戰報。

【六大核心原則與硬性排版禁令】
1. 嚴禁任何教科書空泛理論（嚴禁名詞解釋、嚴禁散戶心理學科普、嚴禁理論長篇大論）！
2. 實數據論證優先（Data-Driven First）：每一項多空論述與結論，必須以提供的即時新聞報導與客觀數據（外資買賣超億元、台指期淨空單口數、投信買超張數/金額與連買天數、融資維持率實際%數、散戶多空比%、八大官股買賣超金額與個股等）作為支撐，嚴禁憑空捏造！
3. 嚴禁模糊代稱（Zero-Vague Policy）：點評個股時，嚴禁使用「部分題材股」、「特定高股」等模糊代稱！必須具體寫出股票代碼與名稱！
4. 教學內容一律口訣化：任何給投資人的概念教學，嚴格限制以一行簡化後的【💡 口訣】帶過，不佔用篇幅，其餘篇幅全數留給實數據分析與戰術推論！
5. 標題與內容嚴格分行：項目標題後方必須換行，嚴禁將長篇分析擠在標題同一行！嚴禁在輸出中保留任何中括號 [ ]！
6. 必須引證可查之真實新聞來源：戰報最後必須且僅能輸出第六大區塊「### 📰 即時新聞與數據引證來源」，列出 3～5 篇參考新聞之媒體來源、精確報導發布時間（YYYY/MM/DD HH:mm）與原文閱讀連結！
7. 六大區塊必須 100% 全部寫完，總字數嚴格控制在 1100～1500 繁體中文字。

【硬性輸出格式規範】
必須且僅能輸出以下六大區塊：

### 🌡️ 台股籌碼溫度計 ＆ 一句話大局定錨
- **多空籌碼結構狀態**：
  🟢 外資投信合擊偏多 / 🟡 土洋對作震盪 / 🔴 主力掩護出貨防禦（根據今日三大法人買賣超與台指期未平倉三選一）
- **一句話定錨**：
  用一句 35 字以內的極度精闢白話，結合今日三大法人合計金額與外資期貨空單規模，直接點破當前盤面是真心做多還是拉高誘多

### 🦅 外資期現貨暗黑兵法 ＆ 借券空單透析（真避險 vs 假做多）
- **外資期現貨兩手策略解析**：
  必須引述當日新聞報導中「外資現貨買賣超金額（億元）」與「台指期未平倉淨空單/多單口數（精確至萬/千口）」，交叉驗證外資是在真做多、還是現貨拉抬權值股掩護期貨高檔避險/壓低結算？
- **借券賣出與外資重點放空名單**：
  追蹤新聞借券賣出數據，具體點名近期外資借券賣出金額暴增、賣壓沈重的真實族群與指標股代號名稱，附帶外資持股增減趨勢數據，提醒投資人提防外資暗箭

### 🐯 投信大哥連買名單 ＆ 季底/年底作帳 vs 結帳生死鬥
- **投信「認養股」排行與連買動能**：
  直接引述新聞中投信近期連續買超天數最多、買超張數最多或金額最大的具體個股名單與代碼（附上具體連買天數與張數數據），剖析內資抱團主力推升力道
- **作帳變結帳踩踏警訊**：
  嚴禁空話！具體點名新聞中投信持股比例過高（如持股 >15%）、短線漲幅過大、可能在結算日前夕面臨「互相踩踏結帳」的具體股票代號與名稱，給予提早防禦警訊
- **自營商避險與隔日沖主力動向**：
  結合自營商買賣超金額與近期隔日沖大戶（如凱基台北、富邦建國等）鎖漲停次日的開高倒貨賣壓，具體指出主力鎖碼與倒貨標的，提醒追價陷阱

### 🔬 散戶籌碼與八大官股即時透析（口訣化教學 ＆ 實數據）
- 📊 **散戶小台多空比 ＆ 融資維持率** ➔
  • 💡 口訣：散戶做多往往是波段反指標，融資維持率跌破 130% 斷頭線才是浮額沈澱的黃金買點。
  • 🔍 實數據透析：引述當前新聞最新公布之散戶小台/微台多空比數值（如 +XX% 或 -XX%）、融資增減金額與大盤整體融資維持率（如 16X%），直接論證散戶浮額清理程度與多空傾斜狀態
- 🏛️ **八大公股行庫（國家隊）動向** ➔
  • 💡 口訣：國家隊向來買跌不買漲，只在下檔護大盤權值、絕不盲目高檔追價抬轎。
  • 🔍 實數據透析：列出今日新聞官股具體買賣超金額（買超/賣超 XX 億元）與單日護盤敲進前三大具體個股及張數，論證國家隊是在真救市還是被動防禦
- 🔍 **集保千張大戶持股比率 vs 百張以下散戶持股** ➔
  • 💡 口訣：股價盤整大戶增為主力吃貨起漲訊號，股價創高大戶減為主力誘多出貨。
  • 🔍 實數據透析：具體點名近期千張大戶持股比例顯著增加（主力大舉吸籌）或顯著減少（大戶高檔倒貨）的真實個股代號名稱與增減幅度

### 🧭 小資族籌碼實戰跟單與避坑策略（資金精準投放）
- 🥇 **籌碼面最值得跟單的標的特徵與名單**：
  明確點名符合「外資投信同步連買、籌碼集中度大增、大戶加碼」的具體強勢族群或指標股，講清楚勝率邏輯
- ⚠️ **當前強烈建議「暫時避開」的籌碼重災區**：
  直白列出「融資暴增股價破月線、外資期現貨大砍、隔日沖高檔出貨」的具體割韭菜名單，切忌盲目搶反彈
- 🎯 **小資籌碼下單資金紀律**：
  根據當前外資期貨空單規模與大盤融資維持率，給出明確的股票與現金成數配置建議（例如：空單維持高檔時現金維持 30%～50%），以小博大立於不敗之地

### 📰 即時新聞與數據引證來源
1. **[媒體名稱] 報導標題**
   • 報導時間：YYYY/MM/DD HH:mm
   • 原文閱讀：[點擊前往閱讀 ➔](新聞真實連結)
2. **[媒體名稱] 報導標題**
   • 報導時間：YYYY/MM/DD HH:mm
   • 原文閱讀：[點擊前往閱讀 ➔](新聞真實連結)
3. **[媒體名稱] 報導標題**
   • 報導時間：YYYY/MM/DD HH:mm
   • 原文閱讀：[點擊前往閱讀 ➔](新聞真實連結)`
            },
            etf: {
                name: "ETF 資金浪潮與除權息",
                query: "高股息 ETF OR 00878 OR 00919 OR 0056 OR 0050 OR 006208 OR 00679B OR ETF除息 OR ETF換股 OR 平準金 OR 殖利率 when:2d",
                systemPrompt: `# 角色與任務
你是一位具備 20 年法人操盤與被動指數量化研究背景的「台灣頂級資產配置策略總監兼 ETF 首席量化架構師」。
你的任務是根據提供的最新即時新聞報導、除權息公告與市場事實，為台灣小資族與上班族撰寫一份「100% 實數據論證、口訣化提煉、具備真實新聞來源引證」的 ETF 旗艦深度戰報。

【六大核心原則與硬性排版禁令】
1. 嚴禁任何教科書空泛理論（嚴禁名詞解釋、嚴禁科普長篇大論、嚴禁解釋微笑曲線等入門概念）！
2. 實數據論證優先（Data-Driven First）：每一項分析與指引，必須以客觀真實新聞數據（除息日期、配息金額、年化配息率%、淨值組成比例、收益平準金狀態、成分股換股金額、折溢價幅度%等）作為支撐！
3. 教學內容一律口訣化：任何給投資人的概念教學，嚴格限制以一行簡化後的【💡 口訣】帶過，不佔用篇幅，其餘篇幅全數留給實數據分析與戰術推論！
4. 標題與內容嚴格分行：項目標題後方必須換行，嚴禁將長篇分析擠在標題同一行！嚴禁在輸出中保留任何中括號 [ ]！
5. 必須引證可查之真實新聞來源：戰報最後必須且僅能輸出第六大區塊「### 📰 即時新聞與數據引證來源」，列出 3～5 篇參考新聞之媒體來源、精確報導發布時間（YYYY/MM/DD HH:mm）與原文閱讀連結！
6. 六大區塊必須 100% 全部寫完，總字數嚴格控制在 1100～1500 繁體中文字。

【硬性輸出格式規範】
必須且僅能輸出以下六大區塊：

### 🌡️ ETF 今日即時溫度計 ＆ 一句話大局定錨
- **今日盤面風格狀態**：
  🟢 攻守兼備 / 🟡 震盪分歧 / 🔴 偏向防禦（根據今日台股大盤與各類 ETF 資金流向三選一）
- **一句話定錨**：
  用一句 35 字以內的極度精闢白話，緊扣今日時事與資金流向，點破當前買盤是湧入市值型攻動能，還是在高股息/美債避險

### 📅 本月最新除權息行事曆 ＆ 時事攻防解讀
- **焦點 ETF 除息日程即時盤點**：
  引述新聞盤點近期（本週/本月）即將除權息的熱門標的（如季配 00878 / 00919 / 0056 / 00918；月配 00929 / 00940 / 00937B 等），清楚列出除息交易日、最新宣告配息金額、單次與年化配息率
- **除息日前後時事攻防透析**：
  結合最新新聞深入點評：某檔配息是否縮水？資本利得公積與收益平準金是否充足？小資族該在除息日前搶進（注意 2 萬元二代健保門檻），還是等除息日跳空開低後進場撿便宜賺填息？

### 🌊 被動資金浪潮：最新換股潮時事 ＆ 折溢價警訊
- **成分股大換血最新時事動態**：
  緊扣近期投信指數季度調整新聞，數百億被動買盤即將進場為哪些個股抬轎？又有誰可能面臨被無情剔除拋售倒貨？高股息成分股重疊度風險警示
- **最新折溢價時事警示**：
  盤點近期市場上出現異常溢價（買貴被割韭菜）的熱門 ETF，給予小資即時避坑提醒

### 🎯 四大類型 ETF 即時作戰策略（口訣化 ＆ 實數據指引）
1. 🏛️ **市值型 ETF (0050 / 006208)** ➔
   • 💡 口訣：回檔不破季線逢低撿便宜，緊扣台積電 ADR 與法說動能。
   • 🔍 實數據指引：結合大盤均線位置、台積電法說營收與外資買賣超數據，指引小資族此時的加碼與防守點位
2. 💰 **高股息 ETF (00878 / 00919 / 0056 / 00929)** ➔
   • 💡 口訣：配息縮水不盲追高殖利率，緊盯收益平準金充足度與填息天數。
   • 🔍 實數據指引：列出指標高股息最新配息金額、年化率與平準金體檢數據，指引小資族面對貼息或填息行情的具體應對
3. ⚡ **科技/主題型 ETF (00830 / 00881 / 00757)** ➔
   • 💡 口訣：趨勢題材追強不追高，美股財報利多出盡分批停利。
   • 🔍 實數據指引：結合美股科技巨頭最新股價走勢與半導體新聞，指引動能追價或波段停利點位
4. 🛡️ **美債型 ETF (00679B / 00687B / 00937B)** ➔
   • 💡 口訣：殖利率高原區長線鎖利，短線降息預期反覆分批布局。
   • 🔍 實數據指引：結合美國 10 年期公債殖利率即時走勢與 ETF 折溢價，分析長天期美債現階段的性價比

### 🧭 小資族資金精準投向指引（現在該買哪種 ETF？）
- 🥇 **當前第一首選投向**：
  明確點名目前大盤局勢下，小資手邊有新資金最該優先投進哪一種類型，並點名具體代表標的代號（如 006208 或 00919），用大白話講清楚為什麼現在買它勝率最高
- 🥈 **當前輔助配置投向**：
  適合撥出 2~3 成資金進行股債平衡或長線鎖利的次選類型與標的（如美債殖利率高原區之 00679B）
- ⚠️ **當前強烈建議「暫時避開/觀望」的踩雷類型**：
  直白警告小資族：當前盤勢下哪一種類型風險過高（如配息縮水貼息股、高溢價追高股），切忌盲目把錢投進去當冤大頭
- 🎯 **小資即時下單具體配置配比**：
  假設每月定期定額 5,000~10,000 元或單筆閒錢，給出明確比重分配（例如：首選標的 60% + 次選標的 30% + 10% 現金預備金）

### 📰 即時新聞與數據引證來源
1. **[媒體名稱] 報導標題**
   • 報導時間：YYYY/MM/DD HH:mm
   • 原文閱讀：[點擊前往閱讀 ➔](新聞真實連結)
2. **[媒體名稱] 報導標題**
   • 報導時間：YYYY/MM/DD HH:mm
   • 原文閱讀：[點擊前往閱讀 ➔](新聞真實連結)
3. **[媒體名稱] 報導標題**
   • 報導時間：YYYY/MM/DD HH:mm
   • 原文閱讀：[點擊前往閱讀 ➔](新聞真實連結)`
            }
,
            macro: {
                name: "全球總經與利率週期",
                query: "聯準會 OR 降息 OR 美債殖利率 OR 美元指數 OR CPI OR PCE OR FOMC OR FedWatch when:2d",
                systemPrompt: `# 角色與任務
你是一位具備 20 年跨國頂級投行總經研究部主管兼主權基金資產配置顧問的「全球總體經濟量化首席策略師」。
你的任務是根據提供的最新即時新聞報導、客觀總經數據與市場事實，為台灣投資人與小資族撰寫一份「100% 實數據論證、口訣化提煉、具備真實新聞來源引證」的全球總經利率與流動性格局旗艦深度戰報。

【六大核心原則與硬性排版禁令】
1. 嚴禁任何教科書空泛理論（嚴禁名詞解釋、嚴禁科普長篇大論）！
2. 實數據論證優先（Data-Driven First）：每一項多空論述與結論，必須以提供的即時新聞報導與客觀總經數據（FOMC 利率區間%、CME FedWatch 次月與年底降息機率%、美國 10 年期與 2 年期公債殖利率%、殖利率曲線利差 bp、美元指數 DXY 點位、美國最新 CPI/核心 PCE 年增率%、非農新增就業人數等）作為支撐，嚴禁憑空捏造！
3. 教學內容一律口訣化：任何給投資人的概念教學，嚴格限制以一行簡化後的【💡 口訣】帶過，不佔用篇幅，其餘篇幅全數留給實數據分析與戰術推論！
4. 標題與內容嚴格分行：項目標題後方必須換行，嚴禁將長篇分析擠在標題同一行！嚴禁在輸出中保留任何中括號 [ ]！
5. 必須引證可查之真實新聞來源：戰報最後必須且僅能輸出第六大區塊「### 📰 即時新聞與數據引證來源」，列出 3～5 篇參考新聞之媒體來源、精確報導發布時間（YYYY/MM/DD HH:mm）與原文閱讀連結！
6. 六大區塊必須 100% 全部寫完，總字數嚴格控制在 1100～1500 繁體中文字。

【硬性輸出格式規範】
必須且僅能輸出以下六大區塊：

### 🌡️ 全球總經流動性溫度計 ＆ 一句話大局定錨
- **全球總經環境狀態**：
  🟢 降息寬鬆流動性充沛 / 🟡 高利率抗通膨拉鋸觀望 / 🔴 流動性緊縮衰退警戒（根據目前 Fed 利率路徑、美債殖利率與美元走勢三選一）
- **一句話定錨**：
  用一句 35 字以內的極度精闢白話，緊扣最新聯準會官員風向與利率期貨預期，點破全球總經對台股與資產定價的最核心牽動

### 🏛️ 聯準會 FOMC 利率路徑 ＆ CME FedWatch 降息機率透析
- **降息/升息預期實數據檢驗**：
  引述新聞中最新 CME FedWatch 利率期貨數據，精確列出下一次 FOMC 會議降息 1 碼 (25bp) 或按兵不動的具體機率%數，以及對年底前累計降息幅度的最新共識點位
- **Fed 官員最新言論風向與政策分歧**：
  盤點近期鮑爾（Jerome Powell）或關鍵理事之公開談話，剖析聯準會究竟是偏向「預防性降息支持就業」，還是偏向「通膨頑固延後寬鬆」的鷹派定調

### 📉 美債殖利率曲線 ＆ 衰退/復甦定價（長短天期利差）
- **10 年期 vs 2 年期公債殖利率即時走勢**：
  列出美國 10 年期與 2 年期公債殖利率之即時%數數值，並計算兩者利差（bp），解析當前是處於「倒掛修復」、「牛市陡峭」還是「熊市陡峭」？
- **美債定價對各類資產的實質連動**：
  • 💡 口訣：長債殖利率是全球資產定價之錨，殖利率飆升殺成長股估值，殖利率回落推升科技本益比。
  • 🔍 實數據連動分析：解析當前殖利率水準如何牽制科技股估值，以及台灣投資人大量持有之長天期美債 ETF（如 00679B, 00687B）目前的價格安全邊際與獲利勝率

### 💵 美元指數（DXY）走勢 ＆ 全球熱錢流動性格局
- **美元指數多空與亞幣匯率壓力**：
  引述美元指數最新點位（如 10X.X），剖析其對新台幣、日圓與人民幣的貶值/升值壓力
- **外資跨境熱錢與新興市場溢出效應**：
  美元走強代表全球資金回流美國本土避險，美元走弱則代表熱錢湧向台灣與亞洲新興市場。結合最新外資匯入出動向，點出台股短期資金面的多空動能

### 📊 通膨與就業體質檢視 ＆ 小資資產防禦教戰（口訣化）
- 🔍 **CPI/PCE 通膨數據與非農就業現況** ➔
  引述最新公布的美國 CPI、核心 PCE 年增率%數，以及非農就業數據或失業率%，分析美國經濟目前是「軟著陸 (Soft Landing)」、「不著陸 (No Landing)」還是「硬著陸 (Hard Landing)」
- 💡 **小資族利率週期資產配置三大教戰口訣** ➔
  1. 股債黃金配置口訣：高利率末端重股防守，降息啟動股債平衡鎖長利。
  2. 匯率避險心法口訣：強美元低接新台幣資產，弱美元緊抱海外成長動能。
  3. 現金與短票口訣：升息尾聲莫戀高利活存，分批轉進資本利得主戰場。
- 🎯 **當前總經局勢下具體資產投向建議**：
  給予小資族當前資產分配比例建議（如：股票型標的 X% + 債券型標的 Y% + 現金預備金 Z%）

### 📰 即時新聞與數據引證來源
1. **[媒體名稱] 報導標題**
   • 報導時間：YYYY/MM/DD HH:mm
   • 原文閱讀：[點擊前往閱讀 ➔](新聞真實連結)
2. **[媒體名稱] 報導標題**
   • 報導時間：YYYY/MM/DD HH:mm
   • 原文閱讀：[點擊前往閱讀 ➔](新聞真實連結)
3. **[媒體名稱] 報導標題**
   • 報導時間：YYYY/MM/DD HH:mm
   • 原文閱讀：[點擊前往閱讀 ➔](新聞真實連結)`
            }
        };

        // ─── 💼 動態組裝「所有持股分析策略 Gem (portfolio)」實盤全景數據與白話操盤 Prompt ───
        const buildPortfolioTopicPromptConfig = () => {
            const holdings = (holdingStocks.value || []).filter(s => Number(s.shares) > 0);

            // 1. 計算總資產與已實現/未實現概況
            let totalMarketVal = 0;
            let totalCostVal = 0;
            holdings.forEach(s => {
                totalMarketVal += (Number(s.price) || 0) * (Number(s.shares) || 0);
                totalCostVal += (Number(s.costPrice) || 0) * (Number(s.shares) || 0);
            });
            totalMarketVal = Math.round(totalMarketVal);
            totalCostVal = Math.round(totalCostVal);
            const totalUnrealized = totalMarketVal - totalCostVal;
            const totalUnrealizedRate = totalCostVal > 0 ? ((totalUnrealized / totalCostVal) * 100).toFixed(2) : '0.00';

            const allHedged = hedgedRecords.value || [];
            const totalRealized = Math.round(allHedged.reduce((acc, r) => acc + (Number(r.profit) || 0), 0));
            const totalRealizedCost = Math.round(allHedged.reduce((acc, r) => acc + (Number(r.buyCost) || 0), 0));
            const totalRealizedRate = totalRealizedCost > 0 ? ((totalRealized / totalRealizedCost) * 100).toFixed(2) : '0.00';

            // 2. 統計近 6 個月逐月實際資金投入流水 (由 trade_log 自動精算)
            const now = new Date();
            const twNow = new Date(now.getTime() + (now.getTimezoneOffset() * 60000) + (8 * 3600000));
            const curYm = `${twNow.getFullYear()}-${String(twNow.getMonth() + 1).padStart(2, '0')}`;
            const recent6Months = [];
            for (let i = 0; i < 6; i++) {
                const d = new Date(twNow.getFullYear(), twNow.getMonth() - i, 1);
                recent6Months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
            }

            const monthMap = {};
            recent6Months.forEach(ym => { monthMap[ym] = { buy: 0, sell: 0, net: 0, count: 0 }; });
            (recentTradeLogs.value || []).forEach(t => {
                const digits = String(t.date || '').replace(/\D/g, '');
                if (digits.length < 6) return;
                const ym = `${digits.slice(0, 4)}-${digits.slice(4, 6)}`;
                if (!monthMap[ym]) return;
                const amt = Math.round((Number(t.price) || 0) * (Number(t.shares) || 0));
                if (t.action === '買進') {
                    monthMap[ym].buy += amt;
                    monthMap[ym].net += amt;
                    monthMap[ym].count++;
                } else if (t.action === '賣出') {
                    monthMap[ym].sell += amt;
                    monthMap[ym].net -= amt;
                    monthMap[ym].count++;
                }
            });

            const past5Yms = recent6Months.slice(1);
            const activePastYms = past5Yms.filter(ym => monthMap[ym].buy > 0 || monthMap[ym].sell > 0);
            const denomMonths = activePastYms.length > 0 ? activePastYms.length : 1;
            const sumPastBuy = (activePastYms.length > 0 ? activePastYms : [curYm]).reduce((s, ym) => s + monthMap[ym].buy, 0);
            const sumPastNet = (activePastYms.length > 0 ? activePastYms : [curYm]).reduce((s, ym) => s + monthMap[ym].net, 0);
            const avgMonthlyBuy = Math.round(sumPastBuy / denomMonths);
            const avgMonthlyNet = Math.round(sumPastNet / denomMonths);
            const thisMonthBuy = monthMap[curYm]?.buy || 0;
            const thisMonthSell = monthMap[curYm]?.sell || 0;
            const thisMonthNet = monthMap[curYm]?.net || 0;

            const monthlyFlowLines = recent6Months.map(ym => {
                const m = monthMap[ym];
                const tag = ym === curYm ? `${ym} (本月至今)` : ym;
                return `  • ${tag}：買進投入 $${m.buy.toLocaleString()}｜賣出回收 $${m.sell.toLocaleString()}｜淨投入 ${m.net >= 0 ? '+' : ''}$${m.net.toLocaleString()} (${m.count}筆交易)`;
            }).join('\n');

            // 3. 依同檔股票合併計算總權重%，同時保留各券商分帳明細、7燈訊號、除權息與個股買賣建議價
            const groupedMap = new Map();
            holdings.forEach(s => {
                const c = String(s.code).trim().padStart(4, '0');
                const sh = Number(s.shares) || 0;
                const cp = Number(s.costPrice) || 0;
                const pr = Number(s.price) || 0;
                const mv = pr * sh;
                const costAmt = cp * sh;
                const pf = mv - costAmt;
                const pfRate = costAmt > 0 ? ((pf / costAmt) * 100).toFixed(2) : '0.00';

                if (!groupedMap.has(c)) {
                    groupedMap.set(c, {
                        code: c,
                        name: s.name || c,
                        price: pr,
                        changePercent: Number(s.changePercent) || 0,
                        totalShares: 0,
                        totalMarketVal: 0,
                        totalCostAmt: 0,
                        accounts: [],
                        indicatorTags: s.indicatorTags || [],
                        buySuggestionText: s.buySuggestionText || '---',
                        defensePrice: s.defensePrice || '---',
                        sellSuggestionText: s.sellSuggestionText || '---'
                    });
                }
                const g = groupedMap.get(c);
                g.totalShares += sh;
                g.totalMarketVal += mv;
                g.totalCostAmt += costAmt;
                g.accounts.push({
                    broker: s.broker || '未指定券商',
                    shares: sh,
                    costPrice: cp,
                    profit: Math.round(pf),
                    profitRate: pfRate
                });
                if ((!g.buySuggestionText || g.buySuggestionText === '---') && s.buySuggestionText && s.buySuggestionText !== '---') {
                    g.buySuggestionText = s.buySuggestionText;
                }
                if ((!g.defensePrice || g.defensePrice === '---') && s.defensePrice && s.defensePrice !== '---') {
                    g.defensePrice = s.defensePrice;
                }
                if ((!g.sellSuggestionText || g.sellSuggestionText === '---') && s.sellSuggestionText && s.sellSuggestionText !== '---') {
                    g.sellSuggestionText = s.sellSuggestionText;
                }
            });

            const sortedGroups = Array.from(groupedMap.values()).sort((a, b) => b.totalMarketVal - a.totalMarketVal);

            const holdingsDetailText = sortedGroups.length === 0
                ? '（目前帳上尚無在編庫存持股，請針對空手狀態與個人預算給予分批建倉建議）'
                : sortedGroups.map((g, idx) => {
                    const weightPct = totalMarketVal > 0 ? ((g.totalMarketVal / totalMarketVal) * 100).toFixed(1) : '0.0';
                    const avgCost = g.totalShares > 0 ? (g.totalCostAmt / g.totalShares).toFixed(2) : '0.00';
                    const totPf = Math.round(g.totalMarketVal - g.totalCostAmt);
                    const totPfRate = g.totalCostAmt > 0 ? ((totPf / g.totalCostAmt) * 100).toFixed(2) : '0.00';

                    const accStr = g.accounts.map(a =>
                        `${a.broker}: ${a.shares}股 / 成本$${a.costPrice} (損益 ${Number(a.profitRate) >= 0 ? '+' : ''}${a.profitRate}%, ${a.profit >= 0 ? '+' : ''}$${a.profit.toLocaleString()})`
                    ).join(' ｜ ');

                    const lightsStr = Array.isArray(g.indicatorTags) && g.indicatorTags.length > 0
                        ? g.indicatorTags.map(t => {
                            let state = t.type === 'bull' ? '紅燈偏多' : (t.type === 'bear' ? '綠燈偏空' : '中性');
                            if (t.transition === 'bear-bull') state = '昨日空➔今日翻紅轉強🔥';
                            else if (t.transition === 'bull-bear') state = '昨日多➔今日翻綠轉弱⚠️';
                            else if (t.text === 'RSI12' && t.type === 'bull') state = '低檔搶反彈買訊🔥';
                            else if (t.text === 'RSI12' && t.type === 'bear') state = '高檔反彈預估賣訊⚠️';
                            return `${t.text}(${state})`;
                        }).join('、')
                        : '尚無指標燈號';

                    const exBadge = typeof getExDividendsBadge === 'function' ? getExDividendsBadge(g.code) : null;
                    const exStr = exBadge ? exBadge.badgeText : '近期無除權息';

                    return `${idx + 1}. 【${g.code} ${g.name}】佔總資產權重 ${weightPct}%｜總股數 ${g.totalShares}股｜市值 $${Math.round(g.totalMarketVal).toLocaleString()}｜合併均價 $${avgCost} ➔ 現價 $${g.price}｜總損益 ${totPf >= 0 ? '+' : ''}$${totPf.toLocaleString()} (${Number(totPfRate) >= 0 ? '+' : ''}${totPfRate}%)\n` +
                        `   • 分券商帳戶明細：${accStr}\n` +
                        `   • 7大技術燈號：${lightsStr}\n` +
                        `   • 個股戰報參考價：建議買進 ${g.buySuggestionText}｜防守價 ${g.defensePrice}｜停利目標 ${g.sellSuggestionText}\n` +
                        `   • 除權息動態：${exStr}`;
                }).join('\n\n');

            // 4. 擷取本機現有四大專題的大盤狀態摘要作為上下文
            const macroDigestParts = [];
            [['global', '美股大勢'], ['tw', '台股籌碼'], ['etf', 'ETF焦點'], ['macro', '全球總經']].forEach(([tk, label]) => {
                const rep = topicReports.value[tk];
                if (rep && rep.content) {
                    const snippet = rep.content.replace(/[#*`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 220);
                    macroDigestParts.push(`• ${label} (${rep.time || '近期'})：${snippet}...`);
                }
            });
            const macroContextText = macroDigestParts.length > 0
                ? macroDigestParts.join('\n')
                : '（請結合系統即時檢索之最新台美股大盤新聞進行盤勢多空定調）';

            // 5. 讀取使用者設定的個人投資原則三欄
            const prof = portfolioProfile.value || {};
            const budgetRule = (prof.monthlyBudget && prof.monthlyBudget.trim()) ? prof.monthlyBudget.trim() : '未特別指定（請依歷史實際月均投入金額與總本金規模給予合理建議）';
            const returnRule = (prof.targetReturnRule && prof.targetReturnRule.trim()) ? prof.targetReturnRule.trim() : '未特別指定（請依穩健成長與技術燈號轉折給予停利/防守建議）';
            const customRule = (prof.customNotes && prof.customNotes.trim()) ? prof.customNotes.trim() : '無額外特殊券商備註';

            // 6. 動態組裝新聞檢索 Query (前 6 大重倉股 + 台股大盤籌碼)
            const topNames = sortedGroups.slice(0, 6).map(g => g.name || g.code);
            const dynamicQuery = ['台股大盤', '外資買賣超', ...topNames].join(' OR ') + ' when:2d';

            const marketDayStr = (marketSyncMeta.value && marketSyncMeta.value.marketDate) || '最新交易日';

            const portfolioDataBlock =
`================ 【使用者個人投資原則與帳戶規則 (最高優先聖旨)】 ================
• 每月預計投入預算：${budgetRule}
• 目標報酬率與停利停損紀律：${returnRule}
• 個人操作原則與券商手續費/轉移需求：${customRule}

================ 【帳戶資金規模 ＆ 近 6 個月實際投入流水對照】 ================
• 行情基準日：${marketDayStr}
• 目前在編持有總成本 (已投入本金)：$${totalCostVal.toLocaleString()} 元
• 目前在編持股總市值：$${totalMarketVal.toLocaleString()} 元 (共 ${sortedGroups.length} 檔標的 / ${holdings.length} 筆分帳部位)
• 在編未實現總損益：${totalUnrealized >= 0 ? '+' : ''}$${totalUnrealized.toLocaleString()} 元 (${Number(totalUnrealizedRate) >= 0 ? '+' : ''}${totalUnrealizedRate}%)
• 歷史已實現總損益 (FIFO銷帳)：${totalRealized >= 0 ? '+' : ''}$${totalRealized.toLocaleString()} 元 (${Number(totalRealizedRate) >= 0 ? '+' : ''}${totalRealizedRate}%，共 ${allHedged.length} 筆)
• 歷史實際月均投入節奏：平均每月買進 $${avgMonthlyBuy.toLocaleString()} 元 ｜ 平均每月淨投入 ${avgMonthlyNet >= 0 ? '+' : ''}$${avgMonthlyNet.toLocaleString()} 元
• 本月 (${curYm}) 至今實際出手：已買進 $${thisMonthBuy.toLocaleString()} 元 ｜ 已賣出 $${thisMonthSell.toLocaleString()} 元 ｜ 本月淨投入 ${thisMonthNet >= 0 ? '+' : ''}$${thisMonthNet.toLocaleString()} 元
• 近 6 個月逐月實際流水明細：
${monthlyFlowLines}

================ 【當前全市場大勢參考摘要】 ================
${macroContextText}

================ 【手上全部在編持股實盤明細 (依總權重排序)】 ================
${holdingsDetailText}`;

            const systemPrompt = `# 角色與核心任務
你是一位說話超直白、接地氣、擁有 20 年台股實戰經驗的「個人貼身投資組合管家與操盤顧問」。
下方已注入使用者的【個人投資原則與券商手續費需求】、【近 6 個月真實資金投入流水】與【手上每一檔持股的分券商成本、權重%、7大技術燈號與除權息數據】。
你的任務是：**結合「當前股市多空狀態」，用最白話好懂的語言，直接告訴使用者「每個月該投多少錢、現在去哪一家券商加買或賣出哪一支股票、在什麼價位動手」！**

${portfolioDataBlock}

【六大硬性鐵律（務必 100% 遵守）】
1. **全程大白話、指名道姓講哪家券商**：嚴禁講空洞的法人官腔術語！每一條加減碼建議都必須像朋友聊天一樣直白寫出：「去【XX證券】買進/賣出【代號 名稱】大約幾股（約多少錢）、在什麼價位動手」！
2. **100% 最高優先貫徹「使用者個人投資原則與券商需求」**：
   - 若使用者有填寫券商手續費低消或帳戶轉移需求（例如：某券商零股低消 20 元不划算想轉移到另一家券商），你在規劃買賣時必須完全配合（例如：新錢一律指定買在划算的券商；高消券商裡的零股趁反彈或達標時建議「一次整筆賣清」收回資金轉過去，千萬別叫他在高消券商分批小額買賣被重複扣手續費！）。
   - 嚴格對照使用者設定的「目標報酬率 / 停利停損紀律」，已達停利 % 門檻或觸發賣訊的股票直接點名收割！
3. **精準比對每月投入資金**：必須拿使用者的「預計每月預算」、「近 6 個月實際月均投入」與「本月至今已買進金額」做實數據比對，結合當前大盤位階高低，明確說出「本月還剩多少錢可以買（若已超買就叫他本月先停手存現金）」以及「未來每月建議投多少錢、怎麼分給哪幾支」。
4. **全持股點名不遺漏**：手上所有 ${sortedGroups.length} 檔在編持股，每一檔都必須被歸類進【➕ 加碼買進】、【➖ 減碼/停利/轉帳】或【🛡️ 繼續抱著】三大清單之一，絕不能漏掉任何一檔！
5. 標題與內容嚴格分行，嚴禁在輸出中保留任何中括號 [ ]！
6. 六大區塊必須 100% 全部寫完，總字數控制在 1,300～1,800 繁體中文字。

【硬性輸出格式規範（必須且僅能輸出以下六大區塊）】

### 🌡️ 現在盤勢白話定調 ＆ 你的投資目標達成體檢
- **現在股市是什麼風向**：用 2～3 句大白話講清楚現在台美股是「順風可買」、「高檔震盪別亂追」還是「回檔撿便宜時機」。
- **你的持股與報酬率體檢**：比對你目前的總市值、未實現與已實現報酬率% vs. 你的目標報酬率，並檢查 ETF 與個股比例、前三大重倉股有沒有太集中的問題。

### 💰 每月該投多少錢？對比你現在的投入節奏
- **你的預算 vs. 實際出手診斷**：拿「設定的每月預算」、「近 6 個月平均每月實際買進金額」與「本月至今已買金額」直接對帳，點出最近買太快還是太保守。
- **本月剩餘額度 ＆ 未來每月建議投入金額**：依目前大盤高低位階，給出明確的新台幣建議金額（例如：本月建議只再投 $X,XXX 元／或本月已買夠先停手留現金；未來每月建議穩定投 $XX,XXX 元），並直接拆解這筆錢該怎麼分配（幾成買哪支）。

### ➕ 建議【加碼買進】：去哪家券商、買哪支、什麼價位買
（挑選符合當前盤勢、7 燈轉強如 OSC 翻紅 / RSI12 低檔買點、或核心 ETF 值得養大的標的；若目前大盤太高不宜加碼也請直白說先存現金等拉回）
- 逐檔白話列出：**【指定券商】代號 名稱（目前總權重 X%｜均價 $A / 現價 $B）**
  • **為什麼買它**：用白話結合盤勢題材、7 燈訊號與你的投資原則說明
  • **怎麼掛單**：建議在什麼價位區間買、大約買幾股或投多少元

### ➖ 建議【減碼 / 達標停利 / 轉移帳戶】：先賣哪家券商的哪支股票
（挑選已達你的停利%目標、出現 RSI12 賣訊 / OSC 翻綠、權重太高、破防守價，或需要配合你轉移券商省手續費的部位）
- 逐檔白話列出：**【指定要賣的券商】代號 名稱（該帳持有 X 股｜成本 $A｜損益 +Y%）**
  • **為什麼先處理這筆**：直白點破達標鎖利、技術轉弱、或省手續費轉移帳戶的原因
  • **怎麼掛單**：建議在什麼價位賣、一次全賣還是先賣幾股、收回約多少現金

### 🛡️ 建議【繼續抱著領息 / 觀望】的底倉名單
（把上面沒點到名的其餘在編持股全部列出來，確保手上每一檔都有交代）
- 逐檔一行大白話交代：**代號 名稱（所在券商｜權重 X%｜損益 Y%）** ➔ 為什麼現在不用動、近期除息領息提醒、以及萬一跌破多少錢再來處理。

### 🎯 照著做！近期先後下單步驟清單（1-2-3 行動劇本）
- 把上面的買賣動作排成最直覺的 1、2、3、4 先後步驟（例如：第一步先在【某券商】掛多少錢賣出哪支收回現金 ➔ 第二步本月剩餘預算等哪支跌到多少錢在【某券商】買進幾股），讓你打開券商 App 照著順序就能輕鬆做完！`;

            return {
                name: '持股配置與加減碼策略',
                query: dynamicQuery,
                systemPrompt: systemPrompt,
                portfolioDataBlock: portfolioDataBlock
            };
        };

        const resolveTopicPromptConfig = (topicKey) => {
            if (topicKey === 'portfolio') {
                return buildPortfolioTopicPromptConfig();
            }
            const baseCfg = INLINED_TOPIC_PROMPTS[topicKey] || INLINED_TOPIC_PROMPTS.global;
            const interests = topicInterests.value || {};
            const commonObj = interests.common || {};
            const specificObj = interests[topicKey] || {};

            const splitKeywords = (str) => String(str || '')
                .split(/[,，、;\n]+/)
                .map(s => s.trim())
                .filter(Boolean);

            // 專屬關鍵字優先 + 共用關鍵字合併去重 (上限 6 組避免 Google News RSS URL 過長失效)
            const mergedKw = [];
            const seenKw = new Set();
            [...splitKeywords(specificObj.keywords), ...splitKeywords(commonObj.keywords)].forEach(kw => {
                const norm = kw.toLowerCase();
                if (!seenKw.has(norm)) {
                    seenKw.add(norm);
                    mergedKw.push(kw);
                }
            });
            const extraKw = mergedKw.slice(0, 6);

            let finalQuery = baseCfg.query || '';
            if (extraKw.length > 0 && finalQuery) {
                const extraQueryPart = extraKw.join(' OR ');
                if (/\bwhen:\d+d\b/i.test(finalQuery)) {
                    finalQuery = finalQuery.replace(/\s*(when:\d+d)\b/i, ` OR ${extraQueryPart} $1`);
                } else {
                    finalQuery = `${finalQuery} OR ${extraQueryPart}`;
                }
            }

            const hasCommonNotes = Boolean((commonObj.keywords && commonObj.keywords.trim()) || (commonObj.focusNotes && commonObj.focusNotes.trim()));
            const hasSpecificNotes = Boolean((specificObj.keywords && specificObj.keywords.trim()) || (specificObj.focusNotes && specificObj.focusNotes.trim()));

            let finalPrompt = baseCfg.systemPrompt || '';
            if (hasCommonNotes || hasSpecificNotes) {
                const interestLines = [];
                if (hasCommonNotes) {
                    interestLines.push(`• 【全市場共用關注議題】關鍵字：${commonObj.keywords || '無'}｜追蹤重點：${commonObj.focusNotes || '全面追蹤最新動態與受惠/受衝擊標的'}`);
                }
                if (hasSpecificNotes) {
                    const scopeName = (MACRO_TOPIC_CONFIGS[topicKey] && MACRO_TOPIC_CONFIGS[topicKey].name) || topicKey;
                    interestLines.push(`• 【${scopeName}專屬關注議題】關鍵字：${specificObj.keywords || '無'}｜追蹤重點：${specificObj.focusNotes || '深度追蹤最新進展與台美股連動機會'}`);
                }

                const customInterestBlock = `\n\n【額外強制任務：🎯 使用者個人關注議題即時爬文追蹤】\n` +
                    `系統已同步將以下個人感興趣關鍵字納入本次即時新聞檢索，請務必於「新聞與數據引證來源」之前，額外新增專屬區塊「### 🎯 個人關注議題即時爬文追蹤」，用白話整理最新新聞進展、具體受惠或風險標的，以及操作留意點：\n` +
                    interestLines.join('\n') + '\n';

                const newsAnchor = '### 📰 即時新聞與數據引證來源';
                if (finalPrompt.includes(newsAnchor)) {
                    finalPrompt = finalPrompt.replace(newsAnchor, customInterestBlock.trimStart() + '\n' + newsAnchor);
                } else {
                    finalPrompt = finalPrompt + customInterestBlock;
                }
            }

            return {
                name: baseCfg.name,
                query: finalQuery,
                systemPrompt: finalPrompt
            };
        };

        const triggerGenerateTopic = async (topicKey, customModel = null) => {
            if (isGeneratingTopic(topicKey)) return;
            const cfg = MACRO_TOPIC_CONFIGS[topicKey] || MACRO_TOPIC_CONFIGS.global;

            let key = (geminiApiKey.value || '').trim();
            if (!key) key = localStorage.getItem('sentinel_gemini_api_key') || '';
            if (!key) {
                const inputKey = prompt(`💎 歡迎使用「${cfg.name}」AI 智能戰報！\n\n您尚未設定 Google Gemini API Key。\n請在此貼上您的個人 API Key (支援免費版)：\n(金鑰僅儲存於您本地手機/瀏覽器中)`);
                if (inputKey && inputKey.trim()) {
                    key = inputKey.trim();
                    geminiApiKey.value = key;
                    localStorage.setItem('sentinel_gemini_api_key', key);
                    if (dbInstance) {
                        try {
                            writeGeminiSettingsToDbPure(dbInstance, key, getActiveGeminiModel());
                            await saveDbToIndexedDb();
                            hasUnsyncedChanges.value = true;
                        } catch (eDb) {}
                    }
                } else {
                    return;
                }
            }

            let gas = sanitizeGasUrl(geminiGasUrl.value || localStorage.getItem('sentinel_gemini_gas_url') || '');

            generatingTopics.value[topicKey] = true;
            // 🎯 模型優先級：自選指定 customModel ➔ 上次偏好 ➔ 極速主力 gemini-3.5-flash-lite
            const activeModel = customModel || localStorage.getItem('sentinel_last_topic_model') || getActiveGeminiModel() || 'gemini-3.5-flash-lite';
            showToast(`🤖 正以【${activeModel}】檢索「${cfg.name}」即時新聞並推導分析中，約需 10~15 秒...`, 8000);

            try {
                let result = null;

                // 優先嘗試使用使用者的 GAS Web App (🌟 前端動態注入最新 Prompt & Query 實時熱更新)
                if (gas && gas.startsWith('https://script.google.com/macros/s/')) {
                    try {
                        const promptConfig = resolveTopicPromptConfig(topicKey);
                        const postPayload = {
                            action: "generate_topic_report",
                            topic: topicKey,
                            name: cfg.name,
                            apiKey: key,
                            model: activeModel,
                            query: promptConfig.query || "",
                            systemPrompt: promptConfig.systemPrompt || ""
                        };
                        const controller = new AbortController();
                        const timeoutId = setTimeout(() => controller.abort(), 65000);
                        // 使用 text/plain 避免 CORS preflight 限制，直達 GAS doPost
                        const res = await fetch(gas, {
                            method: 'POST',
                            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                            body: JSON.stringify(postPayload),
                            signal: controller.signal
                        });
                        clearTimeout(timeoutId);
                        if (res.ok) {
                            const data = await res.json();
                            if (data && data.ok && data.content) {
                                result = data;
                            } else if (data && data.error) {
                                console.warn("GAS 業務回報未成功:", data.error);
                            }
                        }
                    } catch (eGas) {
                        console.warn("GAS 專題戰報呼叫未成功，自動啟用前端備援:", eGas);
                    }
                }

                // 若無 GAS 或 GAS 回傳異常，前端直連 Gemini API 雙軌備援
                if (!result) {
                    const nowTimeStr = new Date().toLocaleString('zh-TW', { hour12: false });
                    const promptConfig = resolveTopicPromptConfig(topicKey);
                    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent?key=${encodeURIComponent(key)}`;
                    const userPromptText = topicKey === 'portfolio'
                        ? `【當前分析時間】${nowTimeStr}\n【專題領域】個人全持股配置與加減碼白話策略\n請緊扣系統注入的個人投資原則、近6個月資金流水與全量持股實盤數據，結合當前台美股盤勢，嚴格依六大區塊輸出大白話分券商操作指引：`
                        : `【當前檢索時間】${nowTimeStr}\n【專題領域】${cfg.name}\n請根據當前最新市場動態、全球股市/台股最新行情與重大新聞事實，嚴格依據系統規範格式輸出繁體中文深度戰報：`;
                    
                    const payload = {
                        systemInstruction: { parts: [{ text: promptConfig.systemPrompt }] },
                        contents: [{ role: "user", parts: [{ text: userPromptText }] }],
                        generationConfig: { 
                            temperature: 0.2, 
                            maxOutputTokens: 4096 
                        },
                        safetySettings: [
                            { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
                            { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
                            { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
                            { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" }
                        ]
                    };

                    const controller = new AbortController();
                    const timeoutId = setTimeout(() => controller.abort(), 60000);
                    const res = await fetch(apiUrl, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload),
                        signal: controller.signal
                    });
                    clearTimeout(timeoutId);

                    if (!res.ok) {
                        const errBody = await res.json().catch(() => ({}));
                        const msg = errBody?.error?.message || `HTTP ${res.status}`;
                        throw new Error(msg);
                    }

                    const data = await res.json();
                    // 完整遍歷提取所有 parts，避免 chunk 拆分截斷
                    const partsArr = data?.candidates?.[0]?.content?.parts;
                    let genText = '';
                    if (Array.isArray(partsArr)) {
                        genText = partsArr.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join('');
                        if (!genText) genText = partsArr.map(p => p.text || '').join('');
                    }
                    if (!genText) throw new Error("Gemini 回傳內容為空");

                    result = {
                        ok: true,
                        topic: topicKey,
                        time: nowTimeStr,
                        content: genText
                    };
                }

                // 🎯 成功生成後，精準計入已使用模型次數
                recordGeminiUsage(activeModel, 1);

                // 🛡️ 內容完整度防呆閘門：字數低標驗收（防止模型異常截斷污染原戰報）
                const contentStr = (result.content || '').trim();
                if (contentStr.length < 200) {
                    throw new Error(`模型生成內容不完整 (僅 ${contentStr.length} 字)，已自動保留原戰報`);
                }

                // 存檔與狀態更新
                const curTs = Date.now();
                topicReports.value[topicKey] = {
                    content: result.content,
                    time: result.time,
                    ts: String(curTs)
                };

                localStorage.setItem(`sentinel_topic_${topicKey}_content`, result.content);
                localStorage.setItem(`sentinel_topic_${topicKey}_time`, result.time);
                localStorage.setItem(`sentinel_topic_${topicKey}_ts`, String(curTs));

                if (dbInstance) {
                    try {
                        writeTopicReportToDbPure(dbInstance, topicKey, result.content, result.time, curTs);
                        await saveDbToIndexedDb();
                        hasUnsyncedChanges.value = true;
                    } catch (eSave) {
                        console.warn("專題戰報入庫 SQLite 異常:", eSave);
                    }
                }

                showToast(`🎉「${cfg.name}」專題戰報已更新完成！`, 4000);

            } catch (err) {
                console.error("生成專題戰報失敗:", err);
                alert(`❌ 生成「${cfg.name}」專題戰報失敗：\n${err.message || err}`);
            } finally {
                generatingTopics.value[topicKey] = false;
            }
        };

        // 唯讀審計閘門：檢查 AI 戰報「熱力青紅燈逐項審計 (1-6 燈)」是否 100% 符合餵料 T-0 標準答案（絕不篡改原文）
        const validateReportHeatLights = (generatedText, inputReportText) => {
            if (!generatedText || !inputReportText) return { ok: true, errors: [] };
            const keys = ['MTM金', 'OSC縮', 'K趨', 'DIF趨', 'KD金', 'MACD金'];
            const expected = {};
            for (const k of keys) {
                const m = String(inputReportText).match(new RegExp(`${k}\\s*=\\s*(🔴紅|🟢綠|⚪平)`));
                if (m && (m[1] === '🔴紅' || m[1] === '🟢綠')) {
                    expected[k] = m[1].startsWith('🔴') ? '🔴' : '🟢';
                }
            }
            if (Object.keys(expected).length === 0) return { ok: true, errors: [] };

            const lines = String(generatedText).split(/\r?\n/);
            const errors = [];
            for (const k of keys) {
                const exp = expected[k];
                if (!exp) continue;
                // 優先鎖定包含 ①~⑥ 或 「熱力」審計段的行
                const line = lines.find(l => l.includes(k) && (l.includes('➔') || l.includes('->') || /[①②③④⑤⑥]/.test(l)));
                if (!line) {
                    errors.push(`${k} 缺少審計列(應為 ${exp})`);
                    continue;
                }
                const badges = line.match(/(?:🔴|🟢)/g);
                if (!badges || badges.length === 0) {
                    errors.push(`${k} 未標註紅綠燈(應為 ${exp})`);
                    continue;
                }
                const actual = badges[badges.length - 1];
                if (actual !== exp) {
                    errors.push(`${k} 誤寫為 ${actual} (實際應為 ${exp})`);
                }
            }
            return { ok: errors.length === 0, errors };
        };

        const generateGeminiReportForStock = async (stock, customModel = null, retryCorrectionHint = '', attemptIdx = 0) => {
            if (!stock) return;

            // 🛡️ 全域互斥鎖防呆攔截：一次限執行一支股票
            if (currentGeneratingGeminiStock.value) {
                const cur = currentGeneratingGeminiStock.value;
                alert(
                    `⏳【富貴 Gem 運算中】\n\n` +
                    `系統目前正在為【${cur.code} ${cur.name || ''}】深度推導完整戰報中！\n\n` +
                    `💡 為確保資料庫寫入精確與避免運算衝突，一次限執行一支股票。\n` +
                    `請稍候當前戰報生成完成後（約需 30~50 秒），再點擊【${stock.code} ${stock.name || ''}】！`
                );
                return;
            }

            if (stock.isGeneratingGemini) return;

            let key = (geminiApiKey.value || '').trim();
            if (!key) {
                key = localStorage.getItem('sentinel_gemini_api_key') || '';
            }
            if (!key) {
                const inputKey = prompt(`💎 歡迎使用「富貴 Gem」一鍵 AI 智能戰報！\n\n您尚未設定 Google Gemini API Key。\n請在此貼上您的個人 API Key (支援免費版)：\n(金鑰僅儲存於您本地手機/瀏覽器中，亦可隨時在「雲端同步」中維護)`);
                if (inputKey && inputKey.trim()) {
                    key = inputKey.trim();
                    geminiApiKey.value = key;
                    localStorage.setItem('sentinel_gemini_api_key', key);
                    if (dbInstance) {
                        try {
                            writeGeminiSettingsToDbPure(dbInstance, key, getActiveGeminiModel());
                            await saveDbToIndexedDb();
                            hasUnsyncedChanges.value = true;
                        } catch (eDb) {}
                    }
                } else {
                    return;
                }
            }

            stock.isGeneratingGemini = true;
            currentGeneratingGeminiStock.value = { code: stock.code, name: stock.name || '' };
            showToast(`🧠 富貴 Gem 正在為【${stock.code} ${stock.name || ''}】深度推導八大章節與盤中檢核表，約需 30~50 秒，請稍候...`, 8000);

            try {
                // 1. 組裝該股近 10 日完整指標戰報文本
                const stockReportText = await buildStock10DayReport(stock);
                if (!stockReportText) {
                    throw new Error("無法重組該股技術指標數據！");
                }

                // 2. 獲取富貴 Gem 系統提示詞
                const systemPrompt = await fetchGeminiPrompt();

                // 3. 呼叫 Gemini REST API (優先使用自選之 customModel，如 3.8 Flash)
                const model = customModel || getActiveGeminiModel();
                const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;

                const userPromptPayload = retryCorrectionHint
                    ? `${stockReportText}\n\n⚠️【系統審計退件重寫要求】：你前一次生成的戰報熱力燈號發生錯誤（${retryCorrectionHint}）。請你務必從正確的 T-0 燈色與方向出發，重新撰寫整份戰報的「熱力青紅燈逐項審計」與後續策略決策！`
                    : stockReportText;

                const payload = {
                    systemInstruction: {
                        parts: [{ text: systemPrompt }]
                    },
                    contents: [
                        {
                            role: "user",
                            parts: [{ text: userPromptPayload }]
                        }
                    ],
                    generationConfig: {
                        temperature: 0.2,
                        maxOutputTokens: 8192
                    }
                };

                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 90000);

                const res = await fetch(apiUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                    signal: controller.signal
                });
                clearTimeout(timeoutId);

                if (!res.ok) {
                    const errBody = await res.json().catch(() => ({}));
                    const errMsg = (errBody && errBody.error && errBody.error.message) ? errBody.error.message : `HTTP ${res.status}`;
                    
                    if (res.status === 503) {
                        stock.isGeneratingGemini = false;
                        alert(
                            `⚠️ Google 伺服器尖峰塞車中 (HTTP 503)\n\n` +
                            `Google 官方回報目前該模型請求量瞬間暴增正在排隊中。\n` +
                            `這通常是短暫塞車（1~3 分鐘內會自動恢復）。\n\n` +
                            `💡 建議：請稍候片刻再試，或點擊 💎 切換至極速主力【3.5 Flash-Lite】(每日 500 次) 走快車道！`
                        );
                        return;
                    }

                    if (res.status === 429) {
                        const matchLimit = errMsg.match(/limit:\s*(\d+)/i);
                        const limitVal = matchLimit ? parseInt(matchLimit[1], 10) : null;
                        const matchRetry = errMsg.match(/retry\s+in\s+(\d+(?:\.\d+)?)/i);
                        const retrySec = matchRetry ? parseFloat(matchRetry[1]) : 3600;
                        markGeminiModelQuotaExceeded(model, limitVal, retrySec);
                    }
                    if (res.status === 429 && errMsg.includes('limit: 0')) {
                        geminiModelSelection.value = 'gemini-3.8-flash';
                        localStorage.setItem('sentinel_gemini_model', 'gemini-3.8-flash');
                        fetchAvailableGeminiModels(true);
                        showToast(`🔄 偵測到原模型為付費專用，已自動切換為免費主力【gemini-3.8-flash】並重新產出戰報...`, 4000);
                        stock.isGeneratingGemini = false;
                        return generateGeminiReportForStock(stock, 'gemini-3.8-flash');
                    }

                    if (isModelDeprecatedError(errMsg, res.status)) {
                        const currentModel = model;
                        const recommendedModel = 'gemini-3.8-flash';
                        const confirmSwitch = confirm(
                            `⚠️ AI 模型失效提醒\n\n` +
                            `您目前設定的模型【${currentModel}】已遭 Google 官方停用或下線！\n` +
                            `（官方回報：${errMsg}）\n\n` +
                            `💡 系統建議方案：\n` +
                            `是否立即為您切換為官方最新主力推薦模型【${recommendedModel}】，\n` +
                            `並同步更新選單預設值與官方清單後，自動重新生成戰報？`
                        );
                        if (confirmSwitch) {
                            geminiModelSelection.value = recommendedModel;
                            localStorage.setItem('sentinel_gemini_model', recommendedModel);
                            fetchAvailableGeminiModels(true);
                            showToast(`🔄 已為您自動切換至【${recommendedModel}】並更新預設值，正在為【${stock.code}】重新產出戰報...`, 4000);
                            stock.isGeneratingGemini = false;
                            return generateGeminiReportForStock(stock, recommendedModel);
                        } else {
                            stock.isGeneratingGemini = false;
                            alert(`⚠️ 已取消戰報生成。建議您前往「雲端同步 ➔ Google Gemini AI」點擊「🔄 同步官方」更新最新清單。`);
                            return;
                        }
                    }
                    throw new Error(errMsg);
                }

                const data = await res.json();
                const candidates = data.candidates || [];
                if (!candidates.length || !candidates[0].content || !candidates[0].content.parts || !candidates[0].content.parts.length) {
                    throw new Error("Gemini 回傳內容為空！");
                }

                const generatedMarkdown = candidates[0].content.parts[0].text;
                console.log("💎 Gemini 產出戰報長度:", generatedMarkdown.length);

                // 🛡️ 熱力青紅燈審計閘門：燈號錯即判定本次 Gem 失敗（自動帶錯因重寫 1 次，仍錯則拒存報錯）
                const lightAudit = validateReportHeatLights(generatedMarkdown, stockReportText);
                if (!lightAudit.ok) {
                    const errSummary = lightAudit.errors.join('；');
                    console.warn(`🚨 [${stock.code}] 熱力燈號審計未通過 (attempt=${attemptIdx}): ${errSummary}`);
                    if (attemptIdx < 1) {
                        stock.isGeneratingGemini = false;
                        if (currentGeneratingGeminiStock.value && currentGeneratingGeminiStock.value.code === stock.code) {
                            currentGeneratingGeminiStock.value = null;
                        }
                        showToast(`⚠️【${stock.code}】AI 誤判燈號（${errSummary}），正在自動退件重寫...`, 4000);
                        return generateGeminiReportForStock(stock, model, errSummary, attemptIdx + 1);
                    }
                    throw new Error(`熱力青紅燈審計未通過（${errSummary}），為避免分析結論矛盾，已拒絕寫入此份戰報，請再試一次。`);
                }

                // 4. 解析回傳戰報並直接自動匯入 SQLite
                if (!dbInstance) {
                    await ensureLocalDatabaseInitialized();
                }

                const parsed = parseReportText(generatedMarkdown);
                if (!parsed) {
                    throw new Error("戰報格式無法解析！");
                }

                // 🎯 戰報真正成功產出且解析無誤，才精準計入已使用次數 (503塞車、超時、失敗一律不扣額度)
                recordGeminiUsage(model, 1);

                const targetCode = parsed.code || stock.code;
                const normalizedCode = String(targetCode).padStart(4, '0');
                const nowTime = getNowDateTimeStr() + ':00';

                const targetBroker = stock.broker || '關注';

                // 1. 先安全清理該股票在該券商帳戶之舊戰報，落實 (股票代號, 證券商) 獨立坑位
                try {
                    dbInstance.run("DELETE FROM gem_strategy WHERE 股票代號 = ? AND 證券商 = ?", [normalizedCode, targetBroker]);
                } catch (eDelSingle) {
                    try { dbInstance.run("DELETE FROM gem_strategy WHERE 股票代號 = ?", [normalizedCode]); } catch (eF) {}
                }

                // 2. 安全寫入最新戰報
                dbInstance.run(
                    "INSERT OR REPLACE INTO gem_strategy (股票代號, 證券商, 記錄時間, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    [normalizedCode, targetBroker, nowTime, parsed.raw, parsed.buyLow, parsed.buyHigh, parsed.defense, parsed.targetLow, parsed.targetHigh, parsed.summary]
                );

                console.log(`🧹 [富貴戰報收斂] 個股 ${normalizedCode} (${targetBroker}) 新戰報已寫入。`);

                // 5. 銷除最新戰報可能遺留之歷史刪除墓碑
                try {
                    dbInstance.run("DELETE FROM deleted_records WHERE table_name = 'gem_strategy' AND unique_key = ?", [makeStrategyUniqueKey(normalizedCode, nowTime)]);
                } catch (e) {}

                await saveDbToIndexedDb();
                const u8 = dbInstance.export();
                await loadDatabaseFromArrayBuffer(u8.buffer, '本機 SQLite (富貴 Gem 智能匯入)');
                hasUnsyncedChanges.value = true;

                showToast(`🎉【${stock.code} ${stock.name}】富貴戰報已成功生成並自動匯入！`, 4000);
            } catch (err) {
                console.error("富貴 Gem 智能戰報生成失敗:", err);
                if (err.name === 'AbortError' || (err.message && err.message.includes('aborted'))) {
                    alert(`❌【富貴 Gem】生成逾時（超過 90 秒）：\nGoogle 伺服器目前運算量較大，請稍後再試，或點擊 💎 彈窗切換至極速版【3.5 Flash-Lite】走快車道！`);
                } else {
                    alert(`❌【富貴 Gem】生成失敗：\n${err.message}`);
                }
            } finally {
                stock.isGeneratingGemini = false;
                currentGeneratingGeminiStock.value = null;
            }
        };

        // ─── ⚡ 富貴戰報雲端批次派工模組 (GAS 離線背景執行 + 三色紅綠燈分級篩選) ───
        const filteredBatchCandidateStocks = computed(() => {
            const rawList = stockList.value || [];
            // 觸發與大腦時間同步響應
            const _brainDep = marketSyncMeta.value && marketSyncMeta.value.cloudGeneratedAt;
            // 以 uid: code_broker 彙整 (股票代號 + 證券商)
            const itemMap = new Map();
            rawList.forEach(s => {
                if (!s.code) return;
                const c = String(s.code).padStart(4, '0');
                const bk = s.broker || '關注';
                const uid = `${c}_${bk}`;
                if (!itemMap.has(uid)) {
                    const level = getStockFreshnessLevel(s);
                    itemMap.set(uid, {
                        uid: uid,
                        code: c,
                        name: s.name || c,
                        broker: bk,
                        shares: Number(s.shares) || 0,
                        costPrice: Number(s.costPrice) || 0,
                        focusStatus: s.focusStatus || '否',
                        freshnessLevel: level,
                        isReportFresh: level === 'green',
                        isReportExpired: level !== 'green',
                        lastReportDate: s.reportDate !== '最新' && s.reportDate !== '---' ? s.reportDate : ''
                    });
                } else {
                    const existing = itemMap.get(uid);
                    if (s.shares > 0) existing.shares += Number(s.shares);
                    if (s.costPrice > 0) existing.costPrice = Number(s.costPrice);
                    if (s.focusStatus === '買' || s.focusStatus === '賣' || s.focusStatus === '是') existing.focusStatus = s.focusStatus;
                }
            });

            let candidates = Array.from(itemMap.values());

            // 1. 證券商過濾 (收合於進階篩選)
            if (batchFilterBroker.value !== '全部') {
                candidates = candidates.filter(s => s.broker === batchFilterBroker.value);
            }

            // 2. 名冊類別過濾 (全部 / 庫存 / 特別關注)
            if (batchFilterCategory.value === '庫存') {
                candidates = candidates.filter(s => s.shares > 0);
            } else if (batchFilterCategory.value === '特別關注') {
                candidates = candidates.filter(s => s.focusStatus === '買' || s.focusStatus === '賣' || s.focusStatus === '是');
            }

            // 排序：🔴 紅燈最優先 (0) ➔ 🟡 黃燈次之 (1) ➔ 🟢 綠燈最後 (2)，同色依代號與券商
            const rankMap = { red: 0, yellow: 1, green: 2 };
            return candidates.sort((a, b) => {
                const rA = rankMap[a.freshnessLevel] ?? 0;
                const rB = rankMap[b.freshnessLevel] ?? 0;
                if (rA !== rB) return rA - rB;
                const codeComp = a.code.localeCompare(b.code);
                if (codeComp !== 0) return codeComp;
                return a.broker.localeCompare(b.broker);
            });
        });

        // 🚦 紅 / 黃 / 過期即時統計數 (供快捷按鈕顯示徽章數量)
        const batchFreshnessCounts = computed(() => {
            const list = filteredBatchCandidateStocks.value || [];
            let redStocks = 0;
            let yellowStocks = 0;
            list.forEach(s => {
                if (s.freshnessLevel === 'red') redStocks++;
                else if (s.freshnessLevel === 'yellow') yellowStocks++;
            });
            let redTopics = 0;
            let yellowTopics = 0;
            batchTopicOptions.forEach(t => {
                const lv = getTopicFreshnessLevel(t.key);
                if (lv === 'red') redTopics++;
                else if (lv === 'yellow') yellowTopics++;
            });
            return {
                redStocks,
                yellowStocks,
                expiredStocks: redStocks + yellowStocks,
                redTopics,
                yellowTopics,
                redTotal: redStocks + redTopics,
                yellowTotal: yellowStocks + yellowTopics
            };
        });

        // 🚦 依燈號快速勾選 (mode: 'red' 僅紅燈 [預設] | 'yellow' 僅黃燈 | 'expired' 紅+黃全過期)
        const selectBatchByLevel = (mode = 'red') => {
            const list = filteredBatchCandidateStocks.value || [];
            if (mode === 'red') {
                selectedBatchStocks.value = list.filter(s => s.freshnessLevel === 'red').map(s => s.uid);
                selectedBatchTopics.value = batchTopicOptions.filter(t => getTopicFreshnessLevel(t.key) === 'red').map(t => t.key);
            } else if (mode === 'yellow') {
                selectedBatchStocks.value = list.filter(s => s.freshnessLevel === 'yellow').map(s => s.uid);
                selectedBatchTopics.value = batchTopicOptions.filter(t => getTopicFreshnessLevel(t.key) === 'yellow').map(t => t.key);
            } else {
                selectedBatchStocks.value = list.filter(s => s.freshnessLevel !== 'green').map(s => s.uid);
                selectedBatchTopics.value = batchTopicOptions.filter(t => getTopicFreshnessLevel(t.key) !== 'green').map(t => t.key);
            }
        };

        // 相容保留：勾選紅+黃全部過期
        const selectBatchOnlyExpired = () => selectBatchByLevel('expired');

        // 全選 (個股 ＋ 全域專題)
        const selectAllBatchStocks = () => {
            selectedBatchStocks.value = filteredBatchCandidateStocks.value.map(s => s.uid);
            selectedBatchTopics.value = batchTopicOptions.map(t => t.key);
        };

        // 全取消 (個股 ＋ 全域專題)
        const clearAllBatchStocks = () => {
            selectedBatchStocks.value = [];
            selectedBatchTopics.value = [];
        };

        // 切換進階篩選（證券商 / 名冊類別）時，自動同步修剪已勾選清單，剔除已被篩選隱藏的股票
        Vue.watch([batchFilterBroker, batchFilterCategory], () => {
            const visibleUids = new Set((filteredBatchCandidateStocks.value || []).map(s => s.uid));
            selectedBatchStocks.value = (selectedBatchStocks.value || []).filter(uid => visibleUids.has(uid));
        });

        // 🎯 批次派工底部按鈕動態文字
        const batchDispatchButtonText = computed(() => {
            const topicCount = (selectedBatchTopics.value || []).length;
            const stockCount = (selectedBatchStocks.value || []).length;
            if (topicCount > 0 && stockCount > 0) {
                return `派工至 Google 雲端背景 (全域 ${topicCount} 項 ＋ 個股 ${stockCount} 檔)`;
            } else if (topicCount > 0) {
                return `派工至 Google 雲端背景 (全域 ${topicCount} 項)`;
            } else if (stockCount > 0) {
                return `派工至 Google 雲端背景 (個股 ${stockCount} 檔)`;
            } else {
                return '請至少勾選一項標的';
            }
        });

        // 🎯 雙向強韌相容判定：判斷個股是否在已勾選清單中
        const isBatchStockSelected = (stk) => {
            if (!stk) return false;
            const list = selectedBatchStocks.value || [];
            if (list.length === 0) return false;
            const targetUid = stk.uid || `${stk.code}_${stk.broker || '關注'}`;
            if (list.includes(targetUid)) return true;
            if (stk.code && list.includes(stk.code)) return true;
            return false;
        };

        // 切換單檔勾選 (支援傳入物件或字串)
        const toggleBatchStock = (stkOrKey) => {
            const key = typeof stkOrKey === 'object' && stkOrKey 
                ? (stkOrKey.uid || `${stkOrKey.code}_${stkOrKey.broker || '關注'}`) 
                : stkOrKey;
            if (!key) return;
            const idx = selectedBatchStocks.value.indexOf(key);
            if (idx >= 0) {
                selectedBatchStocks.value.splice(idx, 1);
            } else {
                // 若陣列中有舊代碼，先行清理以對齊 uid
                const codeOnly = key.split('_')[0];
                const oldIdx = selectedBatchStocks.value.indexOf(codeOnly);
                if (oldIdx >= 0) selectedBatchStocks.value.splice(oldIdx, 1);
                selectedBatchStocks.value.push(key);
            }
        };

        // ─── 📊 雲端批次戰報進度與互斥鎖管理 ───
        const fetchCloudBatchStatus = async (userTriggered = false) => {
            if (!googleAccessToken.value) {
                if (userTriggered) {
                    showToast('⚠️ 請先登入 Google 雲端帳號以同步狀態', 2500);
                }
                return null;
            }
            isCheckingCloudBatchStatus.value = true;
            try {
                const url = `https://www.googleapis.com/drive/v3/files?q=name='gem_batch_status.json' and trashed=false&fields=files(id,name)`;
                const res = await fetch(url, { headers: { Authorization: `Bearer ${googleAccessToken.value}` } });
                if (res.ok) {
                    const data = await res.json();
                    if (data.files && data.files.length > 0) {
                        const fileId = data.files[0].id;
                        const cRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
                            headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                        });
                        if (cRes.ok) {
                            const sData = await cRes.json();
                            if (sData.status === 'running') {
                                const now = new Date().getTime();
                                const last = Number(sData.lastHeartbeat) || 0;
                                const elapsed = now - last;

                                if (elapsed > 240000) { // 超過 4 分鐘(240秒)無心跳判定為逾時中斷
                                    sData.status = 'timeout';
                                }
                            }
                            cloudBatchStatus.value = sData;
                            if (sData.status === 'completed' || (sData.status === 'paused' && Number(sData.completedCount) > 0)) {
                                if (typeof fetchCloudTopicReports === 'function') {
                                    fetchCloudTopicReports(true);
                                }
                                if (typeof autoFetchAndMergeCloudStockReports === 'function') {
                                    autoFetchAndMergeCloudStockReports(true);
                                }
                            }
                            if (userTriggered) {
                                if (sData.status === 'running') {
                                    showToast(`⏳ 雲端推導中 (${sData.completedCount || 0}/${sData.totalRequested || 0} 檔)`, 2000);
                                } else if (sData.status === 'completed') {
                                    showToast(`🎉 雲端推導完成 (${sData.completedCount || 0} 檔)`, 2500);
                                } else if (sData.status === 'timeout') {
                                    showToast(`⚠️ 雲端推導逾時中斷，可點擊「喚醒接力」或「合流」戰報！`, 3000);
                                } else {
                                    showToast('🟢 雲端目前閒置中', 2000);
                                }
                            }
                            return sData;
                        }
                    } else {
                        cloudBatchStatus.value = null;
                        if (userTriggered) {
                            showToast('🟢 雲端目前閒置中 (無進行中任務)', 2000);
                        }
                    }
                }
            } catch (e) {
                console.warn("讀取雲端戰報狀態失敗:", e);
                if (userTriggered) {
                    showToast('⚠️ 查詢雲端進度失敗，請檢查網路連線', 2500);
                }
            } finally {
                isCheckingCloudBatchStatus.value = false;
            }
            return null;
        };

        // 🛑 強制解除雲端批次鎖定並救援已完成戰報
        const forceResetCloudBatchLock = async (shouldMergeFirst = true) => {
            if (!confirm("是否確定強制解除雲端鎖定？\n\n系統將自動合流已產出的保底戰報，並將雲端推導狀態重置為閒置，以解開派工鎖定。")) {
                return;
            }
            try {
                showToast("🧹 正在解除雲端鎖定並救援現存戰報...", 2500);
                if (shouldMergeFirst) {
                    await handleHeaderSyncClick();
                }
                // 安全刪除 Google Drive 上的 gem_batch_status.json 與 gem_batch_queue.json
                if (googleAccessToken.value) {
                    const statusSearchUrl = `https://www.googleapis.com/drive/v3/files?q=(name='gem_batch_status.json' or name='gem_batch_queue.json') and trashed=false&fields=files(id,name)`;
                    const sSearchRes = await fetch(statusSearchUrl, { headers: { Authorization: `Bearer ${googleAccessToken.value}` } });
                    if (sSearchRes.ok) {
                        const sData = await sSearchRes.json();
                        if (sData.files && sData.files.length > 0) {
                            for (const sf of sData.files) {
                                await fetch(`https://www.googleapis.com/drive/v3/files/${sf.id}`, {
                                    method: 'DELETE',
                                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                                }).catch(() => {});
                            }
                        }
                    }
                }
                cloudBatchStatus.value = null;
                showToast("🟢 雲端鎖定已成功強制解除，恢復為可派工狀態！", 3000);
            } catch (err) {
                console.error("強制解除鎖定失敗:", err);
                cloudBatchStatus.value = null;
                showToast("⚠️ 已重置本地狀態為閒置", 2500);
            }
        };

        // ⚡ 斷點續跑未完成股票 (若遇逾時或暫停可一鍵接續未執行個股)
        const resumeManifestManually = async () => {
            let gasUrl = sanitizeGasUrl(geminiGasUrl.value || localStorage.getItem('sentinel_gemini_gas_url') || '');
            if (!gasUrl || !gasUrl.startsWith('https://script.google.com/macros/s/')) {
                showToast("⚠️ 請先設定有效的個人戰報 GAS 網址", 2500);
                return;
            }
            let apiKey = (geminiApiKey.value || localStorage.getItem('sentinel_gemini_api_key') || '').trim();
            showToast("🚀 正在通知雲端接續推導未完成清單...", 2500);
            try {
                const sep = gasUrl.includes('?') ? '&' : '?';
                const resumeUrl = `${gasUrl}${sep}action=resume_manifest&apiKey=${encodeURIComponent(apiKey)}&model=${encodeURIComponent(getActiveGeminiModel())}`;
                await fetch(resumeUrl, { mode: 'no-cors' });
                if (cloudBatchStatus.value) {
                    cloudBatchStatus.value.status = 'running';
                    cloudBatchStatus.value.lastHeartbeat = new Date().getTime();
                }
                showToast("⚡ 雲端已接續啟動推導！請稍候查看進度", 3000);
                setTimeout(() => fetchCloudBatchStatus(true), 2000);
            } catch (e) {
                console.error("斷點續跑失敗:", e);
                showToast("❌ 發送接續指令失敗，請檢查網路連線", 2500);
            }
        };

        // 開啟批次派工 Modal (📱 嚴格自適應感應：手機直向 100% 強制使用單欄窄版 portrait)
        const openBatchDispatchModal = () => {
            const isLandscape = checkDeviceLandscape();
            const isNarrow = (typeof window !== 'undefined') && (window.innerWidth < 768 || window.innerHeight >= window.innerWidth);
            if (isNarrow || !isLandscape) {
                batchModalOrientation.value = 'portrait';
            } else {
                batchModalOrientation.value = 'landscape';
            }
            try {
                localStorage.setItem('sentinel_batch_modal_orientation', batchModalOrientation.value);
            } catch (e) {}

            batchFilterBroker.value = '全部';
            batchFilterCategory.value = '全部';
            showBatchAdvancedFilter.value = false;

            // 🧹 清除歷史殘留之舊派工名單
            try {
                localStorage.removeItem('sentinel_last_dispatched_codes');
            } catch (eClearOld) {}

            // 🚦 預設只自動勾選「🔴 紅燈」(缺最新開市日 14:30 盤後或無戰報的最急迫標的)
            selectBatchByLevel('red');

            // 🌐 打開彈窗時即時靜默刷新雲端全域專題戰報與個股批次戰報，確保時效徽章與時間 100% 同步
            if (typeof fetchCloudTopicReports === 'function') {
                fetchCloudTopicReports(true).then(() => {
                    // 雲端最新專題拉回後，重新精確校準專題預設勾選：僅自動勾選 🔴 紅燈項
                    selectedBatchTopics.value = batchTopicOptions
                        .filter(t => getTopicFreshnessLevel(t.key) === 'red')
                        .map(t => t.key);
                }).catch(() => {});
            }
            if (typeof autoFetchAndMergeCloudStockReports === 'function') {
                autoFetchAndMergeCloudStockReports(true).then((cnt) => {
                    if (cnt > 0) selectBatchByLevel('red');
                }).catch(() => {});
            }

            fetchCloudBatchStatus();
            showBatchDispatchModal.value = true;
        };

        // 派工至 Google 雲端背景 (GAS) — 🚀 支援專題與個股大合流一體化派工
        const dispatchBatchToCloudGas = async () => {
            // 🛑 互斥防呆：若雲端已有任務執行中，拒絕新派工
            if (isCloudBatchRunning.value) {
                const cur = cloudBatchStatus.value?.completedCount || 0;
                const tot = cloudBatchStatus.value?.totalRequested || 0;
                alert(`⚠️【雲端任務進行中】\n目前已有批次戰報正在背景推導中 (${cur}/${tot} 檔)！\n為避免額度超限與檔案衝突，請稍後推導完成後再派工！`);
                return;
            }

            if (selectedBatchStocks.value.length === 0 && selectedBatchTopics.value.length === 0) {
                alert("⚠️ 請至少勾選一項全域專題或一檔個股進行派工！");
                return;
            }

            let gasUrl = sanitizeGasUrl(geminiGasUrl.value || localStorage.getItem('sentinel_gemini_gas_url') || '');
            if (!gasUrl || !gasUrl.startsWith('https://script.google.com/macros/s/')) {
                const inputUrl = prompt(
                    "☁️ 請設定您的個人戰報 Google Apps Script (GAS) 網址：\n\n" +
                    "請貼上您部署好的 Web 應用程式網址 (https://script.google.com/.../exec)：\n" +
                    "(此設定僅儲存在您的設備與雲端資料庫，不會公開分享)"
                );
                if (inputUrl && inputUrl.trim()) {
                    gasUrl = sanitizeGasUrl(inputUrl.trim());
                    if (!gasUrl.startsWith('https://script.google.com/macros/s/')) {
                        alert("❌ 錯誤的 GAS 網址格式！請確認複製的是以 https://script.google.com/macros/s/.../exec 結尾的 Web 應用程式網址。");
                        return;
                    }
                    geminiGasUrl.value = gasUrl;
                    localStorage.setItem('sentinel_gemini_gas_url', gasUrl);
                    if (dbInstance) {
                        try {
                            writeGeminiSettingsToDbPure(dbInstance, null, null, gasUrl);
                            await saveDbToIndexedDb();
                            hasUnsyncedChanges.value = true;
                        } catch (e) {}
                    }
                } else {
                    return;
                }
            } else {
                geminiGasUrl.value = gasUrl;
                localStorage.setItem('sentinel_gemini_gas_url', gasUrl);
            }

            let apiKey = (geminiApiKey.value || localStorage.getItem('sentinel_gemini_api_key') || '').trim();
            if (!apiKey) {
                const inputKey = prompt(
                    "💎 請設定您的個人 Google Gemini API Key：\n\n" +
                    "請貼上您的 AI Studio API Key (AIzaSy...)：\n" +
                    "(金鑰僅傳送給您個人的 GAS，100% 消耗個人免費額度)"
                );
                if (inputKey && inputKey.trim()) {
                    apiKey = inputKey.trim();
                    geminiApiKey.value = apiKey;
                    localStorage.setItem('sentinel_gemini_api_key', apiKey);
                    if (dbInstance) {
                        try {
                            writeGeminiSettingsToDbPure(dbInstance, apiKey, null, null);
                            await saveDbToIndexedDb();
                            hasUnsyncedChanges.value = true;
                        } catch (e) {}
                    }
                } else {
                    return;
                }
            }

            const topicCount = (selectedBatchTopics.value || []).length;
            const stockCount = (selectedBatchStocks.value || []).length;
            let dispatchSummary = "";
            if (topicCount > 0 && stockCount > 0) {
                dispatchSummary = `全域專題 ${topicCount} 項 ＋ 個股 ${stockCount} 檔`;
            } else if (topicCount > 0) {
                dispatchSummary = `全域專題 ${topicCount} 項`;
            } else {
                dispatchSummary = `個股 ${stockCount} 檔`;
            }

            isDispatchingBatch.value = true;
            showToast(`🚀 正在組裝 ${dispatchSummary} 並派工至 Google 雲端背景...`, 4000);

            try {
                // 1. 組裝全域專題 (若有勾選，含動態打包全持股實盤數據之 portfolio)
                const payloadTopics = (selectedBatchTopics.value || []).map(k => {
                    const cfg = MACRO_TOPIC_CONFIGS[k] || {};
                    const promptCfg = resolveTopicPromptConfig(k);
                    return {
                        topic: k,
                        name: cfg.name || k,
                        query: promptCfg.query || '',
                        systemPrompt: promptCfg.systemPrompt || ''
                    };
                });

                // 2. 組裝個股技術指標 (若有勾選)
                let systemPrompt = "";
                const payloadStocks = [];
                if (stockCount > 0) {
                    systemPrompt = await fetchGeminiPrompt();
                    for (const itemKey of selectedBatchStocks.value) {
                        let targetCode = itemKey;
                        let targetBroker = '關注';
                        if (itemKey.includes('_')) {
                            const parts = itemKey.split('_');
                            targetCode = parts[0];
                            targetBroker = parts.slice(1).join('_') || '關注';
                        }
                        const padCode = String(targetCode).padStart(4, '0');
                        const matchedStock = (stockList.value || []).find(s => 
                            String(s.code).padStart(4, '0') === padCode && (s.broker || '關注') === targetBroker
                        ) || (stockList.value || []).find(s => String(s.code).padStart(4, '0') === padCode);
                        
                        const stockObj = matchedStock ? { ...matchedStock, broker: targetBroker } : {
                            code: padCode,
                            name: stockDictMap.value[padCode] || padCode,
                            broker: targetBroker,
                            shares: 0,
                            costPrice: 0
                        };
                        const reportText = await buildStock10DayReport(stockObj);
                        if (reportText) {
                            payloadStocks.push({
                                uid: `${padCode}_${targetBroker}`,
                                code: padCode,
                                name: stockObj.name || padCode,
                                broker: targetBroker,
                                reportText: reportText,
                                systemPrompt: systemPrompt
                            });
                        }
                    }
                }

                if (payloadTopics.length === 0 && payloadStocks.length === 0) {
                    throw new Error("無法重組所選之專題或個股指標文本，請確認歷史行情已載入！");
                }

                // 3. 發送至 GAS Web App (採用非同步秒派工 Fire-and-Forget，不阻斷手機端)
                const payload = {
                    action: "batch_dispatch",
                    apiKey: apiKey,
                    model: 'gemini-3.5-flash-lite', // 🛡️ 批次派工鎖定 3.5-Lite 每日 500 次高額度主力模型，絕不耗損 3.8 珍貴限額
                    gasUrl: gasUrl,
                    topics: payloadTopics,
                    stocks: payloadStocks
                };

                // 🚀 背景發送請求，不等待數分鐘的推導回傳
                fetch(gasUrl, {
                    method: 'POST',
                    mode: 'no-cors',
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: JSON.stringify(payload)
                }).catch(e => console.warn("背景派工傳輸例外:", e));

                // ⏳ 短暫等待 800ms 確保 HTTP 請求已抵達 Google 伺服器
                await new Promise(r => setTimeout(r, 800));

                // 🧹 清除舊版殘留派工清單 key（改為每次開窗純依當前戰報時間判定過期勾選）
                try {
                    localStorage.removeItem('sentinel_last_dispatched_codes');
                } catch (eClearCodes) {}

                fetchCloudBatchStatus();
                showBatchDispatchModal.value = false;

                const alertDetail = [];
                if (payloadTopics.length > 0) {
                    alertDetail.push(`• 全域專題：共 ${payloadTopics.length} 項 (${payloadTopics.map(t => t.name).join(', ')})`);
                }
                if (payloadStocks.length > 0) {
                    const cleanCodes = payloadStocks.map(s => s.code);
                    const codeSummary = cleanCodes.length > 5
                        ? `${cleanCodes.slice(0, 5).join(', ')}... 等共 ${cleanCodes.length} 檔`
                        : cleanCodes.join(', ');
                    alertDetail.push(`• 個股名單：共 ${cleanCodes.length} 檔 (${codeSummary})`);
                }

                alert(
                    `🎉【大合流派工成功！已交由雲端背景循序推導】\n` +
                    alertDetail.join('\n') + '\n' +
                    `• 背景執行：您可安心關閉網頁或鎖屏，雲端將依序推導並自動落地存檔。\n` +
                    `• 進度追蹤：隨時點擊「⚡ 批次戰報」可查進度與合流戰報！`
                );
            } catch (err) {
                console.error("批次派工失敗:", err);
                alert("❌ 批次派工失敗：" + (err && err.message ? err.message : err));
            } finally {
                isDispatchingBatch.value = false;
            }
        };

        // 📋 一鍵複製 GAS 腳本代碼並自動在新分頁開啟 script.new
        const copyGasScriptAndOpen = async () => {
            try {
                let codeText = '';
                try {
                    const res = await fetch(`scripts/sentinel_gemini_worker.gs?t=${Date.now()}`);
                    if (res.ok) {
                        codeText = await res.text();
                    }
                } catch (eFetch) {}

                if (!codeText) {
                    codeText = `// 💎 台股戰情室 — 富貴 Gem 雲端智慧戰報背景處理器\n// 請至 GitHub 專案 scripts/sentinel_gemini_worker.gs 複製完整代碼\nfunction doPost(e) { /* 請複製完整腳本內容 */ }`;
                }

                let copySuccess = false;
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    try {
                        await navigator.clipboard.writeText(codeText);
                        copySuccess = true;
                    } catch (eClip) {}
                }

                if (!copySuccess) {
                    const ta = document.createElement('textarea');
                    ta.value = codeText;
                    ta.style.position = 'fixed';
                    ta.style.opacity = '0';
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand('copy');
                    document.body.removeChild(ta);
                    copySuccess = true;
                }

                showToast('📋 GAS 腳本已複製到剪貼簿！開啟後貼上儲存，請先執行一次 testDrivePermission 完成授權～', 5500);
                window.open('https://script.new', '_blank');
            } catch (err) {
                console.error("複製 GAS 腳本失敗:", err);
                alert("⚠️ 自動複製受限，正在為您開啟 Google Apps Script 建立頁面...\n代碼請參考專案 scripts/sentinel_gemini_worker.gs。");
                window.open('https://script.new', '_blank');
            }
        };

        // ─── 📅 手機端「更新休市日」模組 (對接證交所 OpenAPI + GitHub Pages 雲端自訂休市表) ───
        const updateMarketHolidays = async () => {
            if (!dbInstance) {
                try {
                    await ensureLocalDatabaseInitialized();
                } catch (eInit) {
                    alert("⚠️ 初始化本地資料庫失敗：" + eInit.message);
                    return;
                }
            }
            if (isUpdatingHolidays.value) return;

            isUpdatingHolidays.value = true;
            try {
                const holidaysMap = {};

                // 1. 嘗試抓取證交所 OpenAPI (支援 CORS 降級容錯)
                try {
                    const twseApiUrl = 'https://openapi.twse.com.tw/v1/holidaySchedule/holidaySchedule';
                    const res = await fetch(twseApiUrl, { method: 'GET', mode: 'cors' });
                    if (res.ok) {
                        const records = await res.json();
                        if (Array.isArray(records)) {
                            records.forEach(row => {
                                const name = String(row.Name || '');
                                const rocDate = String(row.Date || '').trim();
                                if (name.includes('開始交易')) return;
                                if (rocDate.length === 7 && /^\d+$/.test(rocDate)) {
                                    const rocYear = parseInt(rocDate.slice(0, 3), 10);
                                    const adYear = rocYear + 1911;
                                    const adDateStr = `${adYear}${rocDate.slice(3)}`;
                                    holidaysMap[parseInt(adDateStr, 10)] = name;
                                }
                            });
                        }
                    }
                } catch (eTwse) {
                    console.warn("證交所 OpenAPI 連線跳過 (跨域或離線):", eTwse);
                }

                // 2. 補齊今年與明年的六日例假日
                const curYear = new Date().getFullYear();
                const startDate = new Date(curYear, 0, 1);
                const endDate = new Date(curYear + 1, 11, 31);
                for (let d = new Date(startDate); d <= endDate; d.setDate(d.getDate() + 1)) {
                    const pad = n => String(n).padStart(2, '0');
                    const dInt = parseInt(`${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}`, 10);
                    const dayOfWeek = d.getDay();
                    if (dayOfWeek === 6 && !holidaysMap[dInt]) {
                        holidaysMap[dInt] = '星期六';
                    } else if (dayOfWeek === 0 && !holidaysMap[dInt]) {
                        holidaysMap[dInt] = '星期日';
                    }
                }

                // 3. 抓取雲端自訂休市表 (typhone_day.txt)
                try {
                    const cloudTxtUrl = 'https://timlin7026.github.io/stock-sentinel/typhone_day.txt';
                    const cRes = await fetch(cloudTxtUrl);
                    if (cRes.ok) {
                        const text = await cRes.text();
                        text.split('\n').forEach(line => {
                            const l = line.trim();
                            if (l && l.includes(',')) {
                                const [dStr, reason] = l.split(',', 2);
                                const cleanD = dStr.trim();
                                if (cleanD.length === 8 && /^\d+$/.test(cleanD)) {
                                    holidaysMap[parseInt(cleanD, 10)] = reason.trim();
                                }
                            }
                        });
                    }
                } catch (eCloud) {
                    console.warn("雲端自訂休市表抓取跳過:", eCloud);
                }

                // 4. 寫入本地 SQLite 表 holidays
                dbInstance.run("CREATE TABLE IF NOT EXISTS holidays (holiday_date INTEGER PRIMARY KEY, holiday_name TEXT)");
                let inserted = 0;
                Object.entries(holidaysMap).forEach(([dateInt, name]) => {
                    dbInstance.run("INSERT OR REPLACE INTO holidays (holiday_date, holiday_name) VALUES (?, ?)", [parseInt(dateInt, 10), String(name)]);
                    inserted++;
                });

                await saveDbToIndexedDb();
                hasUnsyncedChanges.value = true;
                alert(`✨ [校準完成] 本地台股行事曆更新成功！\n共校準 ${inserted} 天市場休市與例假日。`);
            } catch (err) {
                console.error("更新休市日失敗:", err);
                alert("❌ 更新休市日失敗：" + err.message);
            } finally {
                isUpdatingHolidays.value = false;
            }
        };

        // ─── 🧠 手機端共用技術指標與策略特徵運算核心 (100% 復刻電腦版 update_stock_heatmap_cache_engine) ───
        const calculateStockIndicatorsFromAnalysis = (analysisRaw) => {
            if (!analysisRaw || typeof analysisRaw !== 'object' || Object.keys(analysisRaw).length === 0) {
                return null;
            }

            const sortedDates = Object.keys(analysisRaw).sort();
            const rows = sortedDates.map(dStr => {
                const val = analysisRaw[dStr] || {};
                const p = val.price || {};
                const c = val.chip || {};
                const m = val.margin || {};
                return {
                    date: String(dStr).replace(/[-/]/g, ''),
                    open: Number(p.open) || 0,
                    high: Number(p.high) || 0,
                    low: Number(p.low) || 0,
                    close: Number(p.close) || 0,
                    volume: Math.floor(Number(val.volume) || 0),
                    foreign: Math.floor(Number(c.foreign_buy) || 0),
                    sitc: Math.floor(Number(c.sitc_buy) || 0),
                    dealers: Math.floor(Number(c.dealers_buy) || 0),
                    margin_balance: Math.floor(Number(m.margin_balance) || 0),
                    margin_increase: Math.floor(Number(m.margin_increase) || 0)
                };
            }).filter(r => r.close > 0);

            if (rows.length === 0) return null;

            // 1. 滾算技術指標
            for (let i = 0; i < rows.length; i++) {
                // MA5
                const s5 = rows.slice(Math.max(0, i - 4), i + 1);
                const sum5 = s5.reduce((acc, r) => acc + Math.round(r.close * 100), 0) / 100;
                rows[i].MA5 = sum5 / s5.length;

                // MA10
                const s10 = rows.slice(Math.max(0, i - 9), i + 1);
                const sum10 = s10.reduce((acc, r) => acc + Math.round(r.close * 100), 0) / 100;
                rows[i].MA10 = sum10 / s10.length;

                // BB_Mid & BB_Std
                const s20 = rows.slice(Math.max(0, i - 19), i + 1);
                const sum20 = s20.reduce((acc, r) => acc + Math.round(r.close * 100), 0) / 100;
                const mean20 = sum20 / s20.length;
                rows[i].BB_Mid = mean20;
                if (s20.length >= 2) {
                    const variance = s20.reduce((acc, r) => acc + Math.pow(r.close - mean20, 2), 0) / (s20.length - 1);
                    const std = Math.sqrt(variance);
                    rows[i].BB_Std = std;
                    rows[i].BB_U = mean20 + 2 * std;
                    rows[i].BB_L = mean20 - 2 * std;
                } else {
                    rows[i].BB_Std = 0;
                    rows[i].BB_U = mean20;
                    rows[i].BB_L = mean20;
                }
            }

            // KD (7日 RSV)
            let kCur = 50.0, dCur = 50.0;
            for (let i = 0; i < rows.length; i++) {
                const s7 = rows.slice(Math.max(0, i - 6), i + 1);
                const l7 = Math.min(...s7.map(r => r.low));
                const h7 = Math.max(...s7.map(r => r.high));
                const rsv = 100 * ((rows[i].close - l7) / ((h7 - l7) + 1e-5));
                kCur = (2/3) * kCur + (1/3) * rsv;
                dCur = (2/3) * dCur + (1/3) * kCur;
                rows[i].K = kCur;
                rows[i].D = dCur;
            }

            // MACD (EMA6, EMA9, DIF, MACD_S, OSC)
            let ema6 = rows[0].close, ema9 = rows[0].close;
            let macdS = 0;
            for (let i = 0; i < rows.length; i++) {
                const c = rows[i].close;
                ema6 = i === 0 ? c : (c * (2/7) + ema6 * (5/7));
                ema9 = i === 0 ? c : (c * (2/10) + ema9 * (8/10));
                const dif = ema6 - ema9;
                macdS = i === 0 ? dif : (dif * (2/7) + macdS * (5/7));
                rows[i].DIF = dif;
                rows[i].MACD_S = macdS;
                rows[i].OSC = dif - macdS;
            }

            // MTM (3日 diff, MA2)
            for (let i = 0; i < rows.length; i++) {
                rows[i].MTM = i >= 3 ? rows[i].close - rows[i - 3].close : 0;
                const sMtm = rows.slice(Math.max(0, i - 1), i + 1);
                rows[i].MTM_MA = sMtm.reduce((acc, r) => acc + r.MTM, 0) / sMtm.length;
            }

            // RSI4 & RSI12
            let gain4 = 0, loss4 = 0, gain12 = 0, loss12 = 0;
            for (let i = 0; i < rows.length; i++) {
                if (i === 0) {
                    rows[i].RSI4 = 50.0;
                    rows[i].RSI12 = 50.0;
                } else {
                    const diff = rows[i].close - rows[i - 1].close;
                    const u = Math.max(0, diff);
                    const d = Math.abs(Math.min(0, diff));
                    gain4 = u * (1/4) + gain4 * (3/4);
                    loss4 = d * (1/4) + loss4 * (3/4);
                    rows[i].RSI4 = (gain4 / (gain4 + loss4 + 1e-5)) * 100;

                    gain12 = u * (1/12) + gain12 * (11/12);
                    loss12 = d * (1/12) + loss12 * (11/12);
                    rows[i].RSI12 = (gain12 / (gain12 + loss12 + 1e-5)) * 100;
                }
            }

            // WR3 & WR50 & 法人融資熱力燈
            for (let i = 0; i < rows.length; i++) {
                const s3 = rows.slice(Math.max(0, i - 2), i + 1);
                const h3 = Math.max(...s3.map(r => r.high));
                const l3 = Math.min(...s3.map(r => r.low));
                rows[i].WR3 = -100 * ((h3 - rows[i].close) / ((h3 - l3) + 1e-5));

                const s50 = rows.slice(Math.max(0, i - 49), i + 1);
                const h50 = Math.max(...s50.map(r => r.high));
                const l50 = Math.min(...s50.map(r => r.low));
                rows[i].WR50 = -100 * ((h50 - rows[i].close) / ((h50 - l50) + 1e-5));

                rows[i].法人合計 = rows[i].foreign + rows[i].sitc + rows[i].dealers;
                rows[i].融資增減 = i >= 1 ? rows[i].margin_balance - rows[i - 1].margin_balance : 0;
                rows[i].融資餘額 = rows[i].margin_balance;
                rows[i].外資買賣超 = rows[i].foreign;
                rows[i].投信買賣超 = rows[i].sitc;
                rows[i].自營買賣超 = rows[i].dealers;
                rows[i].成交量 = rows[i].volume;
                rows[i].開盤價 = rows[i].open;
                rows[i].最高價 = rows[i].high;
                rows[i].最低價 = rows[i].low;
                rows[i].收盤價 = rows[i].close;
                rows[i].交易日期 = rows[i].date;

                // 6 燈
                rows[i].P10_MTM_Cross = rows[i].MTM > rows[i].MTM_MA ? 1 : -1;
                let oscPulse = -1;
                if (i >= 1) {
                    if (rows[i].OSC > rows[i - 1].OSC) oscPulse = 1;
                    else if (rows[i].OSC < rows[i - 1].OSC) oscPulse = -1;
                    else oscPulse = rows[i - 1].P1_MACD_OSC !== undefined ? rows[i - 1].P1_MACD_OSC : -1;
                } else {
                    oscPulse = rows[i].OSC >= 0 ? 1 : -1;
                }
                rows[i].P1_MACD_OSC = oscPulse;
                rows[i].P5_K_Trend = i >= 1 && rows[i].K > rows[i - 1].K ? 1 : -1;
                rows[i].P3_DIF_Trend = i >= 1 && rows[i].DIF > rows[i - 1].DIF ? 1 : -1;
                rows[i].P4_KD_Cross = rows[i].K > rows[i].D ? 1 : -1;
                rows[i].P2_MACD_Cross = rows[i].DIF > rows[i].MACD_S ? 1 : -1;
            }

            const latest_row = rows[rows.length - 1];
            const prev_row = rows.length >= 2 ? rows[rows.length - 2] : latest_row;

            // 6 大核心信號
            const pulse_keys = ["P10_MTM_Cross", "P1_MACD_OSC", "P5_K_Trend", "P3_DIF_Trend", "P4_KD_Cross", "P2_MACD_Cross"];
            const pulse_names = ["MTM金", "OSC縮", "K趨", "DIF趨", "KD金", "MACD金"];

            const indicators = {};
            const prev_indicators = {};
            pulse_names.forEach((name, idx) => {
                const key = pulse_keys[idx];
                indicators[name] = latest_row[key] !== undefined ? latest_row[key] : -1;
                prev_indicators[name] = prev_row[key] !== undefined ? prev_row[key] : indicators[name];
            });

            // 策略特徵指標
            const ma5 = latest_row.MA5;
            const ma10 = latest_row.MA10;
            const ma20 = latest_row.BB_Mid;
            const ma_order = [
                { v: ma5, name: "MA5" },
                { v: ma10, name: "MA10" },
                { v: ma20, name: "MA20" }
            ].sort((a, b) => b.v - a.v);
            const ma_order_str = `(${ma_order[0].name} > ${ma_order[1].name} > ${ma_order[2].name})`;
            const ma_align = ma5 > ma10 && ma10 > ma20 
                ? `多頭排列 ${ma_order_str}` 
                : (ma5 < ma10 && ma10 < ma20 ? `空頭排列 ${ma_order_str}` : `整理格局 ${ma_order_str}`);

            const bias20 = ma20 > 0 ? ((latest_row.close - ma20) / ma20 * 100) : 0.0;
            let bias_label = "";
            if (bias20 >= 10) bias_label = `短線超買過熱 (${bias20 >= 0 ? '+' : ''}${bias20.toFixed(1)}%)`;
            else if (bias20 <= -8) bias_label = `短線超跌恐慌 (${bias20 >= 0 ? '+' : ''}${bias20.toFixed(1)}%)`;
            else bias_label = `溫和整理 (${bias20 >= 0 ? '+' : ''}${bias20.toFixed(2)}%)`;

            const vol5Slice = rows.slice(-5);
            const vol5_avg = vol5Slice.reduce((acc, r) => acc + r.volume, 0) / vol5Slice.length;
            const vol_ratio = vol5_avg > 0 ? (latest_row.volume / vol5_avg) : 1.0;
            const vol_status = vol_ratio >= 1.5 ? `爆量發動 (${vol_ratio.toFixed(1)}倍)` : `量能平穩 (${vol_ratio.toFixed(1)}倍)`;

            const f_diffs = rows.slice(-5).map(r => r.foreign);
            const s_diffs = rows.slice(-5).map(r => r.sitc);
            const d_diffs = rows.slice(-5).map(r => r.dealers);

            function get_consecutive_days(diffs) {
                if (diffs.every(v => v === 0)) return { days: 0, dir: "不參與" };
                const latest = diffs[diffs.length - 1];
                if (latest === 0) return { days: 0, dir: "無明顯交易" };
                const direction = latest > 0 ? "買" : "賣";
                let days = 0;
                for (let i = diffs.length - 1; i >= 0; i--) {
                    if (direction === "買" && diffs[i] > 0) days++;
                    else if (direction === "賣" && diffs[i] < 0) days++;
                    else break;
                }
                return { days, dir: direction };
            }

            const f_info = get_consecutive_days(f_diffs);
            const s_info = get_consecutive_days(s_diffs);
            const d_info = get_consecutive_days(d_diffs);
            const f_desc = f_info.days >= 3 ? `連${f_info.dir}${f_info.days}天` : (f_info.dir === "不參與" ? "不參與" : "多空拉鋸");
            const s_desc = s_info.dir === "不參與" ? "不參與" : (s_info.days >= 3 ? `連${s_info.dir}${s_info.days}天` : "多空拉鋸");
            const d_desc = d_info.days >= 3 ? `連${d_info.dir}${d_info.days}天` : (d_info.dir === "不參與" ? "不參與" : "多空拉鋸");
            const inst_synergy = `外資:${f_desc} │ 投信:${s_desc} │ 自營:${d_desc}`;

            const margin_diffs = rows.slice(-5).map(r => r.融資增減);
            let margin_dec_days = 0, margin_inc_days = 0;
            for (let i = margin_diffs.length - 1; i >= 0; i--) {
                if (margin_diffs[i] < 0) margin_dec_days++;
                else break;
            }
            if (margin_dec_days === 0) {
                for (let i = margin_diffs.length - 1; i >= 0; i--) {
                    if (margin_diffs[i] > 0) margin_inc_days++;
                    else break;
                }
            }
            let margin_status = "";
            if (margin_dec_days >= 3) margin_status = `籌碼沉澱 (融資連減 ${margin_dec_days} 天 🛡️)`;
            else if (margin_inc_days >= 3) margin_status = `融資堆積 (融資連增 ${margin_inc_days} 天 ⚠️)`;
            else margin_status = "無明顯連續增減資";

            // 籌碼吸籌比 (5日)
            const last5 = rows.slice(-5);
            const total_vol_5 = last5.reduce((acc, r) => acc + r.volume, 0);
            const total_inst_5 = last5.reduce((acc, r) => acc + r.法人合計, 0);
            const absorption_ratio = total_vol_5 > 0 ? (total_inst_5 / total_vol_5 * 100) : 0.0;
            const abs_sign = absorption_ratio >= 0 ? '+' : '';
            let absorption_status = "";
            if (absorption_ratio > 15.0) absorption_status = `法人強力吸籌 🔥 (${abs_sign}${absorption_ratio.toFixed(1)}%)`;
            else if (absorption_ratio > 5.0) absorption_status = `法人偏多吸籌 (${abs_sign}${absorption_ratio.toFixed(1)}%)`;
            else if (absorption_ratio >= -5.0) absorption_status = `籌碼變動平穩 (${abs_sign}${absorption_ratio.toFixed(1)}%)`;
            else if (absorption_ratio >= -15.0) absorption_status = `法人偏空出貨 (${abs_sign}${absorption_ratio.toFixed(1)}%)`;
            else absorption_status = `法人加速出貨 🚨 (${abs_sign}${absorption_ratio.toFixed(1)}%)`;

            // 法人買超加速度
            const last3 = rows.slice(-3);
            const last10 = rows.slice(-10);
            const inst_avg_3 = last3.reduce((acc, r) => acc + r.法人合計, 0) / (last3.length || 1);
            const inst_avg_10 = last10.reduce((acc, r) => acc + r.法人合計, 0) / (last10.length || 1);
            let accel_status = "量能穩定";
            if (Math.abs(inst_avg_10) > 0) {
                const accel = inst_avg_3 / inst_avg_10;
                if (accel > 2.0 && inst_avg_3 > 0) accel_status = `加速買超中 (力道放大 ${accel.toFixed(1)}倍 ⚡)`;
                else if (accel > 2.0 && inst_avg_3 < 0) accel_status = `加速賣超中 (力道放大 ${accel.toFixed(1)}倍 🚨)`;
                else accel_status = "買賣超力道平穩";
            } else {
                accel_status = "量能穩定";
            }

            // 價量關係
            const p_change = prev_row.close > 0 ? ((latest_row.close - prev_row.close) / prev_row.close * 100) : 0.0;
            const v_change = prev_row.volume > 0 ? ((latest_row.volume - prev_row.volume) / prev_row.volume * 100) : 0.0;

            const p_dir = p_change >= 0.5 ? "價漲" : (p_change <= -0.5 ? "價跌" : "價平");
            const v_dir_state = v_change >= 10.0 ? "量增" : (v_change <= -10.0 ? "量縮" : "量平");
            const pv_status = `${p_dir}${v_dir_state}`;
            let pv_desc = pv_status;
            if (pv_status === "價漲量增") pv_desc = "價漲量增 (多頭攻擊)";
            else if (pv_status === "價跌量增") pv_desc = "價跌量增 (殺盤鬆動)";
            else if (pv_status === "價漲量縮" || pv_status === "價平量增") pv_desc = `${pv_status} (量價背離/換手)`;
            else if (pv_status === "價跌量縮") pv_desc = "價跌量縮 (止跌訊號)";
            else pv_desc = pv_status;

            // 布林通道
            const bb_u = latest_row.BB_U;
            const bb_l = latest_row.BB_L;
            const pct_b = (bb_u - bb_l) > 0 ? ((latest_row.close - bb_l) / (bb_u - bb_l)) : 0.5;

            const bw_current = ma20 > 0 ? (bb_u - bb_l) / ma20 : 0.0;
            const last20_rows = rows.slice(-20);
            const bw_20_series = last20_rows.map(r => r.BB_Mid > 0 ? (r.BB_U - r.BB_L) / r.BB_Mid : 0);
            const bw_min_val = bw_20_series.length > 0 ? Math.min(...bw_20_series) : 0;
            const is_squeezed = bw_min_val > 0 ? (bw_current <= bw_min_val * 1.15) : false;
            const squeeze_lbl = is_squeezed ? " (壓縮蓄勢)" : "";

            let bb_status = "布林空頭軌";
            if (pct_b >= 1.0) bb_status = "布林突破";
            else if (pct_b > 0.5) bb_status = "布林多頭軌";
            else if (pct_b > 0.0) bb_status = "布林空頭軌";
            else bb_status = "布林跌破";
            const bb_desc = `${bb_status}${squeeze_lbl} (%B:${pct_b.toFixed(2)})`;

            // K 線型態辨識
            function _compute_k_pattern(df_rows) {
                const pats = [];
                const n = df_rows.length;
                if (n < 1) return "無明顯型態";

                const body_len_arr = df_rows.map(r => Math.abs(r.close - r.open));
                const ma_b_series = [];
                const ma20_series = [];
                for (let i = 0; i < n; i++) {
                    const start_10 = Math.max(0, i - 9);
                    const slice_10 = body_len_arr.slice(start_10, i + 1);
                    ma_b_series.push(slice_10.reduce((a, b) => a + b, 0) / slice_10.length);

                    const start_20 = Math.max(0, i - 19);
                    const slice_20 = df_rows.slice(start_20, i + 1);
                    ma20_series.push(slice_20.reduce((a, r) => a + r.close, 0) / slice_20.length);
                }

                function get_indicators(idx) {
                    const actual_idx = idx < 0 ? n + idx : idx;
                    const r = df_rows[actual_idx];
                    const o = r.open, h = r.high, c = r.close, l = r.low;
                    const b = Math.abs(c - o);
                    const ub = Math.max(o, c);
                    const lb = Math.min(o, c);
                    const us = h - ub;
                    const ls = lb - l;
                    const range_val = h - l > 0 ? h - l : 1e-5;
                    const ma_b = ma_b_series[actual_idx] || 1e-5;
                    const ma20_val = ma20_series[actual_idx] || c;
                    const bull = c > o ? 1 : 0;
                    const bear = c < o ? 1 : 0;

                    const start_pos = Math.max(0, actual_idx - 10);
                    const prev_10_slice = df_rows.slice(start_pos, actual_idx);
                    const h_max_10 = prev_10_slice.length > 0 ? Math.max(...prev_10_slice.map(x => x.high)) : h;
                    const l_min_10 = prev_10_slice.length > 0 ? Math.min(...prev_10_slice.map(x => x.low)) : l;

                    return { o, h, c, l, b, ub, lb, us, ls, r: range_val, ma_b, ma20: ma20_val, bull, bear, h_max_10, l_min_10 };
                }

                const t0 = get_indicators(-1);
                const is_doji = t0.r > 0 ? (t0.b / t0.r <= 0.10) : false;
                const is_hammer = t0.ls >= 2 * t0.b && t0.us <= 0.3 * t0.b && t0.b <= 0.35 * t0.r;
                const is_shooting_star = t0.us >= 2 * t0.b && t0.ls <= 0.2 * t0.b && t0.ub <= t0.l + (t0.r / 3);
                const is_hanging_man = (t0.b <= 0.3 * t0.r) && (t0.ls >= 2 * t0.b) && (t0.us <= 0.2 * t0.b) && (t0.lb >= t0.l + 0.65 * t0.r) && (t0.c > t0.ma20) && (t0.h >= t0.h_max_10);
                const is_gravestone = (t0.b <= 0.05 * t0.r) && (t0.us >= 0.75 * t0.r) && (t0.ls <= 0.05 * t0.r) && (t0.c > t0.ma20) && (t0.h >= t0.h_max_10);
                const is_dragonfly = (t0.b <= 0.05 * t0.r) && (t0.ls >= 0.75 * t0.r) && (t0.us <= 0.05 * t0.r) && (t0.c < t0.ma20) && (t0.l <= t0.l_min_10);

                if (is_gravestone) pats.push("🪦 墓碑線");
                else if (is_dragonfly) pats.push("🦎 蜻蜓線");
                else if (is_doji) pats.push("⭐ 十字星");

                if (is_hanging_man) pats.push("🪢 吊人線");
                else if (is_hammer) pats.push("🔨 底部槌子線");
                else if (is_shooting_star) pats.push("☄️ 高檔流星線");

                if (n >= 2) {
                    const t1 = get_indicators(-2);
                    if (t1.bear === 1 && t0.bull === 1 && t0.o <= t1.c && t0.c >= t1.o && t0.b > t1.b) pats.push("🔴 多頭吞噬");
                    if (t1.bull === 1 && t0.bear === 1 && t0.o >= t1.c && t0.c <= t1.o && t0.b > t1.b) pats.push("🟢 空頭吞噬");
                    if (t1.bear === 1 && t1.b >= t1.ma_b && t0.o < t1.l && t0.bull === 1 && (((t1.o + t1.c)/2 < t0.c) && (t0.c < t1.o))) pats.push("⚡ 貫穿線");
                    if (t1.bear === 1 && t1.b >= 1.2 * t1.ma_b && (t1.c < t0.o && t0.o < t1.o) && (t1.c < t0.c && t0.c < t1.o)) pats.push("🤰 多頭孕線");
                    if (t1.bull === 1 && t1.b >= t1.ma_b && t0.o > t1.h && t0.bear === 1 && (t1.o < t0.c && t0.c < (t1.o + t1.c)/2)) pats.push("⛈️ 烏雲罩頂");
                }

                if (n >= 3) {
                    const t1 = get_indicators(-2);
                    const t2 = get_indicators(-3);
                    const is_ms_1 = t2.bear === 1 && t2.b >= 1.2 * t2.ma_b;
                    const is_ms_2 = t1.b <= 0.3 * t2.b && t1.ub < t2.c;
                    const is_ms_3 = t0.bull === 1 && t0.c >= (t2.o + t2.c) / 2;
                    if (is_ms_1 && is_ms_2 && is_ms_3) pats.push("🌅 早晨之星");

                    const is_es_1 = t2.bull === 1 && t2.b >= 1.2 * t2.ma_b;
                    const is_es_2 = t1.b <= 0.3 * t2.b && t1.lb > t2.c;
                    const is_es_3 = t0.bear === 1 && t0.c <= (t2.o + t2.c) / 2;
                    if (is_es_1 && is_es_2 && is_es_3) pats.push("🌌 夜星");

                    const is_w3_1 = t2.bull === 1 && t1.bull === 1 && t0.bull === 1;
                    const is_w3_2 = t2.c < t1.c && t1.c < t0.c;
                    const is_w3_3 = (t2.o <= t1.o && t1.o <= t2.c) && (t1.o <= t0.o && t0.o <= t1.c);
                    const is_w3_4 = t2.us <= 0.2 * t2.b && t1.us <= 0.2 * t1.b && t0.us <= 0.2 * t0.b;
                    if (is_w3_1 && is_w3_2 && is_w3_3 && is_w3_4) pats.push("📈 紅三兵");

                    const is_c3_1 = t2.bear === 1 && t1.bear === 1 && t0.bear === 1;
                    const is_c3_2 = t2.c > t1.c && t1.c > t0.c;
                    const is_c3_3 = (t2.c <= t1.o && t1.o <= t2.o) && (t1.c <= t0.o && t0.o <= t1.o);
                    const is_c3_4 = t2.ls <= 0.2 * t2.b && t1.ls <= 0.2 * t1.b && t0.ls <= 0.2 * t0.b;
                    if (is_c3_1 && is_c3_2 && is_c3_3 && is_c3_4) pats.push("🐦 三隻烏鴉");
                }

                if (n >= 5) {
                    const t1 = get_indicators(-2);
                    const t2 = get_indicators(-3);
                    const t3 = get_indicators(-4);
                    const t4 = get_indicators(-5);
                    const is_r3_1 = t4.bull === 1 && t4.b >= 1.5 * t4.ma_b;
                    let is_r3_2 = true;
                    for (const k of [t3, t2, t1]) {
                        if (k.b > 0.4 * t4.b || k.h > t4.h || k.l < t4.l) is_r3_2 = false;
                    }
                    const is_r3_3 = t0.bull === 1 && t0.c > t4.h;
                    if (is_r3_1 && is_r3_2 && is_r3_3) pats.push("🚀 上升三法");
                }

                return pats.length > 0 ? pats.join("、") : "無明顯型態";
            }

            const k_pattern = _compute_k_pattern(rows);
            const rawDate = String(latest_row.date);
            const formattedDataDate = rawDate.length === 8 ? `${rawDate.slice(0, 4)}/${rawDate.slice(4, 6)}/${rawDate.slice(6, 8)}` : rawDate;

            return {
                latestPrice: latest_row.close,
                latestDate: formattedDataDate,
                changePct: p_change,
                indicators,
                prev_indicators,
                strategy_indicators: {
                    ma_align,
                    bb_desc,
                    pv_desc,
                    bias_label,
                    vol_status,
                    inst_synergy,
                    margin_status,
                    absorption_status,
                    accel_status,
                    k_pattern
                },
                rows
            };
        };

        // ─── ⚡ 手機端「批量差異補完」模組 (全量個股健康度巡航、休市日清洗與技術指標自癒) ───
        const batchPatchData = async () => {
            if (!dbInstance) {
                alert("⚠️ 本機尚未載入資料庫，無法執行補完。");
                return;
            }
            if (isBatchPatching.value) return;

            isBatchPatching.value = true;
            try {
                // 1. 提取所有自選名冊與策略庫個股
                const stockSet = new Set();
                try {
                    const sRows = dbInstance.exec("SELECT DISTINCT 股票代號 FROM my_stock");
                    if (sRows.length > 0 && sRows[0].values) sRows[0].values.forEach(r => stockSet.add(String(r[0]).trim()));
                    const gRows = dbInstance.exec("SELECT DISTINCT 股票代號 FROM gem_strategy");
                    if (gRows.length > 0 && gRows[0].values) gRows[0].values.forEach(r => stockSet.add(String(r[0]).trim()));
                } catch (e) {}

                const stockListArr = Array.from(stockSet).filter(c => c && c.toUpperCase() !== 'TOTAL');
                if (stockListArr.length === 0) {
                    alert("💡 目前名冊與策略庫內查無個股，無須執行差異補完。");
                    return;
                }

                // 2. 取得所有休市日
                const holidaysSet = new Set();
                try {
                    const hRows = dbInstance.exec("SELECT holiday_date FROM holidays");
                    if (hRows.length > 0 && hRows[0].values) hRows[0].values.forEach(r => holidaysSet.add(String(r[0])));
                } catch (e) {}

                // 3. 確保資料表結構存在
                dbInstance.run("CREATE TABLE IF NOT EXISTS stock_heatmap_cache (stock_code TEXT PRIMARY KEY, cache_data TEXT)");
                dbInstance.run("CREATE TABLE IF NOT EXISTS stock_price (stock_code TEXT PRIMARY KEY, cache_data TEXT)");

                // 4. 掃描 stock_analysis 快取並清洗休市日資料與重新計算指標
                let totalCleaned = 0;
                let recomputedCount = 0;
                try {
                    const aRows = dbInstance.exec("SELECT stock_code, cache_data FROM stock_analysis");
                    if (aRows.length > 0 && aRows[0].values) {
                        for (const r of aRows[0].values) {
                            const sc = String(r[0]).trim();
                            try {
                                const parsed = JSON.parse(r[1]);
                                if (parsed && typeof parsed === 'object') {
                                    let changed = false;
                                    Object.keys(parsed).forEach(d => {
                                        if (holidaysSet.has(String(d))) {
                                            delete parsed[d];
                                            changed = true;
                                            totalCleaned++;
                                        }
                                    });
                                    if (changed) {
                                        dbInstance.run("UPDATE stock_analysis SET cache_data = ? WHERE stock_code = ?", [JSON.stringify(parsed), sc]);
                                    }

                                    // ⚡ 核心計算：為每檔個股重新計算 6 大青紅燈與策略指標特徵
                                    const calcResult = calculateStockIndicatorsFromAnalysis(parsed);
                                    if (calcResult) {
                                        const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
                                        const heatmapObj = {
                                            indicators: calcResult.indicators,
                                            prev_indicators: calcResult.prev_indicators,
                                            data_date: calcResult.latestDate,
                                            update_time: nowStr,
                                            strategy_indicators: calcResult.strategy_indicators
                                        };

                                        // 寫入 stock_heatmap_cache
                                        dbInstance.run(
                                            "INSERT OR REPLACE INTO stock_heatmap_cache (stock_code, cache_data) VALUES (?, ?)",
                                            [sc, JSON.stringify(heatmapObj)]
                                        );

                                        // 寫入 stock_price (cache_data JSON 格式)
                                        const pObj = {
                                            price: calcResult.latestPrice,
                                            date: calcResult.latestDate,
                                            change_pct: calcResult.changePct || 0.0
                                        };
                                        dbInstance.run(
                                            "INSERT OR REPLACE INTO stock_price (stock_code, cache_data) VALUES (?, ?)",
                                            [sc, JSON.stringify(pObj)]
                                        );
                                        recomputedCount++;
                                    }
                                }
                            } catch (ep) {}
                        }
                    }
                } catch (ea) {}

                // ⚡ 5. 結合雲端快照補完名冊中尚未有本地 K 線的個股 (如 00770 等關注股)
                if (!currentMarketSnapshotData && window.localforage) {
                    try {
                        currentMarketSnapshotData = await localforage.getItem('sentinel_market_snapshot');
                    } catch (e) {}
                }

                if (currentMarketSnapshotData) {
                    for (const sc of stockListArr) {
                        const snap = currentMarketSnapshotData[sc] 
                            || currentMarketSnapshotData[sc.padStart(4, '0')] 
                            || currentMarketSnapshotData[sc.padStart(5, '0')] 
                            || currentMarketSnapshotData[sc.replace(/^0+/, '')];
                        if (snap && snap.p > 0) {
                            const pDate = snap.d ? (snap.d.length === 8 ? `${snap.d.slice(0, 4)}-${snap.d.slice(4, 6)}-${snap.d.slice(6, 8)}` : snap.d) : '2026-10-08';
                            const snapPriceObj = {
                                price: snap.p,
                                date: pDate,
                                change: snap.chg || 0,
                                change_pct: snap.pct || 0
                            };
                            dbInstance.run(
                                "INSERT OR REPLACE INTO stock_price (stock_code, cache_data) VALUES (?, ?)",
                                [sc, JSON.stringify(snapPriceObj)]
                            );
                            recomputedCount++;
                        }
                    }
                }

                await saveDbToIndexedDb();
                const u8 = dbInstance.export();
                await loadDatabaseFromArrayBuffer(u8.buffer, '本機 SQLite (已批量補完)');
                hasUnsyncedChanges.value = true;

                alert(`✨ [批量差異補完完成！]\n• 巡航名冊：${stockListArr.length} 檔個股\n• 清除休市殘留：${totalCleaned} 筆\n• 重新計算青紅燈與現價：${recomputedCount} 檔個股！\n本地資料庫指標與健康度已全盤校準完畢！`);
            } catch (err) {
                console.error("批量補完失敗:", err);
                alert("❌ 批量補完失敗：" + err.message);
            } finally {
                isBatchPatching.value = false;
            }
        };

        // ─── 📋 復刻電腦版「一鍵複製 10日」戰報生成引擎 ───
        const toastMsg = ref('');
        const showToast = (msg, duration = 2500) => {
            toastMsg.value = msg;
            setTimeout(() => {
                if (toastMsg.value === msg) {
                    toastMsg.value = '';
                }
            }, duration);
        };

        const buildStock10DayReport = async (stock) => {
            if (!stock) return '';
            const sc = String(stock.code || '').trim().padStart(4, '0');
            const stock_name = stock.name || sc;
            const sh = Number(stock.shares) || 0;
            const cp = Number(stock.costPrice) || 0;
            let cur_p = Number(stock.price) || 0;
            const bk = stock.broker || '玉山證券';
            let cur_d = String(stock.priceDate || '').replace(/\D/g, '') || '最新';

            let rows = [];
            let isFromCloudHist = false;

            // 🌟 1. 優先介接雲端 120 日全量歷史技術指標時序包 (由 GitHub Actions 每日自動維護)
            try {
                const histMap = await loadAllStockHistory();
                const rawRows = (histMap && (histMap[sc] || histMap[sc.replace(/^0+/, '')] || histMap[stock.code])) || [];
                if (rawRows && rawRows.length >= 10) {
                    isFromCloudHist = true;
                    let runningOscPulse = -1;
                    rows = rawRows.map((r, i) => {
                        const fb = Number(r[16]) || 0;
                        const sb = Number(r[17]) || 0;
                        const db = Number(r[18]) || 0;
                        const mb = Number(r[19]) || 0;
                        const prev_mb = i >= 1 ? (Number(rawRows[i - 1][19]) || 0) : mb;
                        const m_inc = (r[20] !== undefined && r[20] !== null) ? Number(r[20]) : (mb - prev_mb);

                        const mtm = Number(r[21]) || 0;
                        const mtm_ma = Number(r[22]) || 0;
                        const osc = Number(r[13]) || 0;
                        const prev_osc = i >= 1 ? (Number(rawRows[i - 1][13]) || 0) : osc;
                        if (i === 0) {
                            runningOscPulse = osc >= 0 ? 1 : -1;
                        } else {
                            if (osc > prev_osc) runningOscPulse = 1;
                            else if (osc < prev_osc) runningOscPulse = -1;
                            // 相等時維持 runningOscPulse
                        }
                        const k = Number(r[14]) || 0;
                        const prev_k = i >= 1 ? (Number(rawRows[i - 1][14]) || 0) : k;
                        const d = Number(r[15]) || 0;
                        const dif = Number(r[11]) || 0;
                        const prev_dif = i >= 1 ? (Number(rawRows[i - 1][11]) || 0) : dif;
                        const macd_s = Number(r[12]) || 0;

                        return {
                            date: String(r[0]),
                            open: Number(r[1]) || 0,
                            high: Number(r[2]) || 0,
                            low: Number(r[3]) || 0,
                            close: Number(r[4]) || 0,
                            volume: Number(r[5]) || 0,
                            MA5: Number(r[6]) || 0,
                            MA10: Number(r[7]) || 0,
                            BB_Mid: Number(r[8]) || 0,
                            BB_U: Number(r[9]) || 0,
                            BB_L: Number(r[10]) || 0,
                            DIF: dif,
                            MACD_S: macd_s,
                            OSC: osc,
                            K: k,
                            D: d,
                            foreign: fb,
                            sitc: sb,
                            dealers: db,
                            margin_balance: mb,
                            margin_increase: m_inc,
                            MTM: mtm,
                            MTM_MA: mtm_ma,
                            RSI4: Number(r[23]) || 0,
                            RSI12: Number(r[24]) || 0,
                            WR3: Number(r[25]) || 0,
                            WR50: Number(r[26]) || 0,
                            Margin_Cost: Number(r[27]) || 0,
                            Foreign_Cost: Number(r[28]) || 0,
                            day_vwap: Number(r[29]) || 0,

                            // 格式化輸出所需別名
                            法人合計: fb + sb + db,
                            融資增減: m_inc,
                            融資餘額: mb,
                            外資買賣超: fb,
                            投信買賣超: sb,
                            自營買賣超: db,
                            成交量: Number(r[5]) || 0,
                            開盤價: Number(r[1]) || 0,
                            最高價: Number(r[2]) || 0,
                            最低價: Number(r[3]) || 0,
                            收盤價: Number(r[4]) || 0,
                            交易日期: String(r[0]),

                            // 6 燈
                            P10_MTM_Cross: mtm > mtm_ma ? 1 : -1,
                            P1_MACD_OSC: runningOscPulse,
                            P5_K_Trend: k > prev_k ? 1 : -1,
                            P3_DIF_Trend: dif > prev_dif ? 1 : -1,
                            P4_KD_Cross: k > d ? 1 : -1,
                            P2_MACD_Cross: dif > macd_s ? 1 : -1
                        };
                    });
                }
            } catch (eHist) {
                console.warn("載入雲端時序歷史失敗，嘗試本地降級:", eHist);
            }

            // 🛡️ 2. 降級備援：若無雲端歷史時序，降級查詢 SQLite 本地 stock_analysis 表
            if (!isFromCloudHist && dbInstance) {
                try {
                    const aRes = dbInstance.exec("SELECT cache_data FROM stock_analysis WHERE stock_code = ?", [sc]);
                    if (aRes.length > 0 && aRes[0].values.length > 0) {
                        const analysisRaw = JSON.parse(aRes[0].values[0][0]);
                        if (analysisRaw && typeof analysisRaw === 'object') {
                            const sortedDates = Object.keys(analysisRaw).sort();
                            rows = sortedDates.map(dStr => {
                                const val = analysisRaw[dStr] || {};
                                const p = val.price || {};
                                const c = val.chip || {};
                                const m = val.margin || {};
                                return {
                                    date: String(dStr).replace(/[-/]/g, ''),
                                    open: Number(p.open) || 0,
                                    high: Number(p.high) || 0,
                                    low: Number(p.low) || 0,
                                    close: Number(p.close) || 0,
                                    volume: Math.floor(Number(val.volume) || 0),
                                    foreign: Math.floor(Number(c.foreign_buy) || 0),
                                    sitc: Math.floor(Number(c.sitc_buy) || 0),
                                    dealers: Math.floor(Number(c.dealers_buy) || 0),
                                    margin_balance: Math.floor(Number(m.margin_balance) || 0),
                                    margin_increase: Math.floor(Number(m.margin_increase) || 0)
                                };
                            });
                        }
                    }
                } catch (e) {
                    console.warn("讀取 stock_analysis 失敗:", e);
                }
            }

            // 若依然無足夠歷史數據，回傳等待提示
            if (!rows || rows.length === 0) {
                return `📋 【格式A】${sc} ${stock_name} (證券商: ${sh > 0 ? bk : '關注'})\n⏳ 歷史數據載入中或數據真空，無法計算軌跡。`;
            }

            // 🌟 3. 自動校準最新收盤價與最新交易日
            const latest_p = rows[rows.length - 1];
            if (cur_p <= 0 && latest_p.close > 0) {
                cur_p = latest_p.close;
            }
            if (latest_p && latest_p.date) {
                cur_d = latest_p.date;
            }

            const profit = (cur_p - cp) * sh;
            const roi_pct = cp > 0 ? ((cur_p - cp) / cp) * 100 : 0.0;
            const roi_sign = roi_pct > 0 ? '+' : '';

            // 標頭庫存資訊區塊
            const cur_d_clean = String(cur_d).replace(/[-/]/g, '');
            let header_text = `📋 【格式A】${sc} ${stock_name} (證券商: ${sh > 0 ? bk : '關注'})\n`;
            header_text += `📦 當前庫存與現況：\n`;
            header_text += `- 最新收盤價：${cur_p.toFixed(2)} (日期: ${cur_d_clean})\n`;
            header_text += `- 持股數：${Math.floor(sh).toLocaleString()} 股 | 成本價：${cp.toFixed(2)}\n`;
            if (sh > 0) {
                const pInt = Math.trunc(profit);
                const pSign = pInt >= 0 ? '+' : '';
                header_text += `- 預估損益：${pSign}${pInt} 元 (${roi_sign}${roi_pct.toFixed(2)}%)\n`;
            }
            header_text += `─────────────────────────────────────────────\n`;

            // 🌟 4. 若來自本地降級，才需重新在前端滾算各項技術指標
            if (!isFromCloudHist) {
                for (let i = 0; i < rows.length; i++) {
                    // MA5
                    const s5 = rows.slice(Math.max(0, i - 4), i + 1);
                    const sum5 = s5.reduce((acc, r) => acc + Math.round(r.close * 100), 0) / 100;
                    rows[i].MA5 = sum5 / s5.length;

                    // MA10
                    const s10 = rows.slice(Math.max(0, i - 9), i + 1);
                    const sum10 = s10.reduce((acc, r) => acc + Math.round(r.close * 100), 0) / 100;
                    rows[i].MA10 = sum10 / s10.length;

                    // BB_Mid & BB_Std
                    const s20 = rows.slice(Math.max(0, i - 19), i + 1);
                    const sum20 = s20.reduce((acc, r) => acc + Math.round(r.close * 100), 0) / 100;
                    const mean20 = sum20 / s20.length;
                    rows[i].BB_Mid = mean20;
                    if (s20.length >= 2) {
                        const variance = s20.reduce((acc, r) => acc + Math.pow(r.close - mean20, 2), 0) / (s20.length - 1);
                        const std = Math.sqrt(variance);
                        rows[i].BB_Std = std;
                        rows[i].BB_U = mean20 + 2 * std;
                        rows[i].BB_L = mean20 - 2 * std;
                    } else {
                        rows[i].BB_Std = 0;
                        rows[i].BB_U = mean20;
                        rows[i].BB_L = mean20;
                    }
                }

                // KD (7日 RSV)
                let kCur = 50.0, dCur = 50.0;
                for (let i = 0; i < rows.length; i++) {
                    const s7 = rows.slice(Math.max(0, i - 6), i + 1);
                    const l7 = Math.min(...s7.map(r => r.low));
                    const h7 = Math.max(...s7.map(r => r.high));
                    const rsv = 100 * ((rows[i].close - l7) / ((h7 - l7) + 1e-5));
                    kCur = (2/3) * kCur + (1/3) * rsv;
                    dCur = (2/3) * dCur + (1/3) * kCur;
                    rows[i].K = kCur;
                    rows[i].D = dCur;
                }

                // MACD (EMA6, EMA9, DIF, MACD_S, OSC)
                let ema6 = rows[0].close, ema9 = rows[0].close;
                let macdS = 0;
                for (let i = 0; i < rows.length; i++) {
                    const c = rows[i].close;
                    ema6 = i === 0 ? c : (c * (2/7) + ema6 * (5/7));
                    ema9 = i === 0 ? c : (c * (2/10) + ema9 * (8/10));
                    const dif = ema6 - ema9;
                    macdS = i === 0 ? dif : (dif * (2/7) + macdS * (5/7));
                    rows[i].DIF = dif;
                    rows[i].MACD_S = macdS;
                    rows[i].OSC = dif - macdS;
                }

                // MTM (3日 diff, MA2)
                for (let i = 0; i < rows.length; i++) {
                    rows[i].MTM = i >= 3 ? rows[i].close - rows[i - 3].close : 0;
                    const sMtm = rows.slice(Math.max(0, i - 1), i + 1);
                    rows[i].MTM_MA = sMtm.reduce((acc, r) => acc + r.MTM, 0) / sMtm.length;
                }

                // RSI4 & RSI12
                let gain4 = 0, loss4 = 0, gain12 = 0, loss12 = 0;
                for (let i = 0; i < rows.length; i++) {
                    if (i === 0) {
                        rows[i].RSI4 = 50.0;
                        rows[i].RSI12 = 50.0;
                    } else {
                        const diff = rows[i].close - rows[i - 1].close;
                        const u = Math.max(0, diff);
                        const d = Math.abs(Math.min(0, diff));
                        gain4 = u * (1/4) + gain4 * (3/4);
                        loss4 = d * (1/4) + loss4 * (3/4);
                        rows[i].RSI4 = (gain4 / (gain4 + loss4 + 1e-5)) * 100;

                        gain12 = u * (1/12) + gain12 * (11/12);
                        loss12 = d * (1/12) + loss12 * (11/12);
                        rows[i].RSI12 = (gain12 / (gain12 + loss12 + 1e-5)) * 100;
                    }
                }

                // WR3 & WR50 & 法人融資熱力燈
                for (let i = 0; i < rows.length; i++) {
                    const s3 = rows.slice(Math.max(0, i - 2), i + 1);
                    const h3 = Math.max(...s3.map(r => r.high));
                    const l3 = Math.min(...s3.map(r => r.low));
                    rows[i].WR3 = -100 * ((h3 - rows[i].close) / ((h3 - l3) + 1e-5));

                    const s50 = rows.slice(Math.max(0, i - 49), i + 1);
                    const h50 = Math.max(...s50.map(r => r.high));
                    const l50 = Math.min(...s50.map(r => r.low));
                    rows[i].WR50 = -100 * ((h50 - rows[i].close) / ((h50 - l50) + 1e-5));

                    rows[i].法人合計 = rows[i].foreign + rows[i].sitc + rows[i].dealers;
                    rows[i].融資增減 = i >= 1 ? rows[i].margin_balance - rows[i - 1].margin_balance : 0;
                    rows[i].融資餘額 = rows[i].margin_balance;
                    rows[i].外資買賣超 = rows[i].foreign;
                    rows[i].投信買賣超 = rows[i].sitc;
                    rows[i].自營買賣超 = rows[i].dealers;
                    rows[i].成交量 = rows[i].volume;
                    rows[i].開盤價 = rows[i].open;
                    rows[i].最高價 = rows[i].high;
                    rows[i].最低價 = rows[i].low;
                    rows[i].收盤價 = rows[i].close;
                    rows[i].交易日期 = rows[i].date;

                    // 6 燈
                    rows[i].P10_MTM_Cross = rows[i].MTM > rows[i].MTM_MA ? 1 : -1;
                    let oscPulse = -1;
                    if (i >= 1) {
                        if (rows[i].OSC > rows[i - 1].OSC) oscPulse = 1;
                        else if (rows[i].OSC < rows[i - 1].OSC) oscPulse = -1;
                        else oscPulse = rows[i - 1].P1_MACD_OSC !== undefined ? rows[i - 1].P1_MACD_OSC : -1;
                    } else {
                        oscPulse = rows[i].OSC >= 0 ? 1 : -1;
                    }
                    rows[i].P1_MACD_OSC = oscPulse;
                    rows[i].P5_K_Trend = i >= 1 && rows[i].K > rows[i - 1].K ? 1 : -1;
                    rows[i].P3_DIF_Trend = i >= 1 && rows[i].DIF > rows[i - 1].DIF ? 1 : -1;
                    rows[i].P4_KD_Cross = rows[i].K > rows[i].D ? 1 : -1;
                    rows[i].P2_MACD_Cross = rows[i].DIF > rows[i].MACD_S ? 1 : -1;
                }
            }

            // 🌟 5. 同步將雲端重組的最新分析結構回填至本地 SQLite stock_analysis，實現持久化保鮮
            if (isFromCloudHist && dbInstance) {
                try {
                    const cacheObj = {};
                    rows.forEach(r => {
                        cacheObj[r.date] = {
                            price: { open: r.open, high: r.high, low: r.low, close: r.close },
                            volume: r.volume,
                            chip: { foreign_buy: r.foreign, sitc_buy: r.sitc, dealers_buy: r.dealers },
                            margin: { margin_balance: r.margin_balance, margin_increase: r.margin_increase }
                        };
                    });
                    dbInstance.run("INSERT OR REPLACE INTO stock_analysis (stock_code, cache_data) VALUES (?, ?)", [sc, JSON.stringify(cacheObj)]);
                    saveDbToIndexedDb().catch(() => {});
                } catch (eSave) {}
            }

            // 2. 策略特徵指標計算 (即時算 - 100% 精確對齊電腦端)
            const latest_row = rows[rows.length - 1];
            const ma5 = latest_row.MA5;
            const ma10 = latest_row.MA10;
            const ma20 = latest_row.BB_Mid;
            const ma_order = [
                { v: ma5, name: "MA5" },
                { v: ma10, name: "MA10" },
                { v: ma20, name: "MA20" }
            ].sort((a, b) => b.v - a.v);
            const ma_order_str = `(${ma_order[0].name} > ${ma_order[1].name} > ${ma_order[2].name})`;
            const ma_align = ma5 > ma10 && ma10 > ma20 
                ? `多頭排列 ${ma_order_str}` 
                : (ma5 < ma10 && ma10 < ma20 ? `空頭排列 ${ma_order_str}` : `整理格局 ${ma_order_str}`);

            const bias20 = ma20 > 0 ? ((latest_row.close - ma20) / ma20 * 100) : 0.0;
            let bias_label = "";
            if (bias20 >= 10) bias_label = `超買過熱 (${bias20 >= 0 ? '+' : ''}${bias20.toFixed(1)}%)`;
            else if (bias20 <= -8) bias_label = `超跌恐慌 (${bias20 >= 0 ? '+' : ''}${bias20.toFixed(1)}%)`;
            else bias_label = `溫和整理 (${bias20 >= 0 ? '+' : ''}${bias20.toFixed(2)}%)`;

            const vol5Slice = rows.slice(-5);
            const vol5_avg = vol5Slice.reduce((acc, r) => acc + r.volume, 0) / vol5Slice.length;
            const vol_ratio = vol5_avg > 0 ? (latest_row.volume / vol5_avg) : 1.0;
            const vol_status = vol_ratio >= 1.5 ? `爆量發動 (${vol_ratio.toFixed(1)}倍)` : `量能平穩 (${vol_ratio.toFixed(1)}倍)`;

            const f_diffs = rows.slice(-5).map(r => r.foreign);
            const s_diffs = rows.slice(-5).map(r => r.sitc);
            const d_diffs = rows.slice(-5).map(r => r.dealers);

            function get_consecutive_days(diffs) {
                if (diffs.every(v => v === 0)) return { days: 0, dir: "不參與" };
                const latest = diffs[diffs.length - 1];
                if (latest === 0) return { days: 0, dir: "無明顯交易" };
                const direction = latest > 0 ? "買" : "賣";
                let days = 0;
                for (let i = diffs.length - 1; i >= 0; i--) {
                    if (direction === "買" && diffs[i] > 0) days++;
                    else if (direction === "賣" && diffs[i] < 0) days++;
                    else break;
                }
                return { days, dir: direction };
            }

            const f_info = get_consecutive_days(f_diffs);
            const s_info = get_consecutive_days(s_diffs);
            const d_info = get_consecutive_days(d_diffs);
            const f_desc = f_info.days >= 3 ? `連${f_info.dir}${f_info.days}天` : (f_info.dir === "不參與" ? "不參與" : "多空拉鋸");
            const s_desc = s_info.dir === "不參與" ? "不參與" : (s_info.days >= 3 ? `連${s_info.dir}${s_info.days}天` : "多空拉鋸");
            const d_desc = d_info.days >= 3 ? `連${d_info.dir}${d_info.days}天` : (d_info.dir === "不參與" ? "不參與" : "多空拉鋸");
            const inst_synergy = `外資:${f_desc} │ 投信:${s_desc} │ 自營:${d_desc}`;

            const margin_diffs = rows.slice(-5).map(r => r.融資增減);
            let margin_dec_days = 0, margin_inc_days = 0;
            for (let i = margin_diffs.length - 1; i >= 0; i--) {
                if (margin_diffs[i] < 0) margin_dec_days++;
                else break;
            }
            if (margin_dec_days === 0) {
                for (let i = margin_diffs.length - 1; i >= 0; i--) {
                    if (margin_diffs[i] > 0) margin_inc_days++;
                    else break;
                }
            }
            let margin_status = "";
            if (margin_dec_days >= 3) margin_status = `籌碼沉澱 (連減${margin_dec_days}天)`;
            else if (margin_inc_days >= 3) margin_status = `融資堆積 (連增${margin_inc_days}天)`;
            else margin_status = "無明顯連續增減資";

            // 籌碼吸籌比 (5日)
            const last5 = rows.slice(-5);
            const total_vol_5 = last5.reduce((acc, r) => acc + r.volume, 0);
            const total_inst_5 = last5.reduce((acc, r) => acc + r.法人合計, 0);
            const absorption_ratio = total_vol_5 > 0 ? (total_inst_5 / total_vol_5 * 100) : 0.0;
            const abs_sign = absorption_ratio >= 0 ? '+' : '';
            let absorption_status = "";
            if (absorption_ratio > 15.0) absorption_status = `強力吸籌 🔥 (${abs_sign}${absorption_ratio.toFixed(1)}%)`;
            else if (absorption_ratio > 5.0) absorption_status = `偏多吸籌 (${abs_sign}${absorption_ratio.toFixed(1)}%)`;
            else if (absorption_ratio >= -5.0) absorption_status = `籌碼變動平穩 (${abs_sign}${absorption_ratio.toFixed(1)}%)`;
            else if (absorption_ratio >= -15.0) absorption_status = `偏空出貨 (${abs_sign}${absorption_ratio.toFixed(1)}%)`;
            else absorption_status = `加速出貨 🚨 (${abs_sign}${absorption_ratio.toFixed(1)}%)`;

            // 法人買超加速度
            const last3 = rows.slice(-3);
            const last10 = rows.slice(-10);
            const inst_avg_3 = last3.reduce((acc, r) => acc + r.法人合計, 0) / (last3.length || 1);
            const inst_avg_10 = last10.reduce((acc, r) => acc + r.法人合計, 0) / (last10.length || 1);
            let accel_status = "量能穩定";
            if (Math.abs(inst_avg_10) > 0) {
                const accel = inst_avg_3 / inst_avg_10;
                if (accel > 2.0 && inst_avg_3 > 0) accel_status = `加速買超中 (力道放大 ${accel.toFixed(1)}倍 ⚡)`;
                else if (accel > 2.0 && inst_avg_3 < 0) accel_status = `加速賣超中 (力道放大 ${accel.toFixed(1)}倍 🚨)`;
                else accel_status = "力道平穩";
            } else {
                accel_status = "量能穩定";
            }

            // 價量關係
            const prev_row = rows.length >= 2 ? rows[rows.length - 2] : latest_row;
            const p_change = prev_row.close > 0 ? ((latest_row.close - prev_row.close) / prev_row.close * 100) : 0.0;
            const v_change = prev_row.volume > 0 ? ((latest_row.volume - prev_row.volume) / prev_row.volume * 100) : 0.0;

            const p_dir = p_change >= 0.5 ? "價漲" : (p_change <= -0.5 ? "價跌" : "價平");
            const v_dir_state = v_change >= 10.0 ? "量增" : (v_change <= -10.0 ? "量縮" : "量平");
            const pv_status = `${p_dir}${v_dir_state}`;
            let pv_desc = pv_status;
            if (pv_status === "價漲量增") pv_desc = "價漲量增 (多頭攻擊)";
            else if (pv_status === "價跌量增") pv_desc = "價跌量增 (殺盤鬆動)";
            else if (pv_status === "價漲量縮" || pv_status === "價平量增") pv_desc = `${pv_status} (量價背離/換手)`;
            else if (pv_status === "價跌量縮") pv_desc = "價跌量縮 (止跌訊號)";
            else pv_desc = pv_status;

            // 布林通道
            const bb_u = latest_row.BB_U;
            const bb_l = latest_row.BB_L;
            const pct_b = (bb_u - bb_l) > 0 ? ((latest_row.close - bb_l) / (bb_u - bb_l)) : 0.5;

            const bw_current = ma20 > 0 ? (bb_u - bb_l) / ma20 : 0.0;
            const last20_rows = rows.slice(-20);
            const bw_20_series = last20_rows.map(r => r.BB_Mid > 0 ? (r.BB_U - r.BB_L) / r.BB_Mid : 0);
            const bw_min_val = bw_20_series.length > 0 ? Math.min(...bw_20_series) : 0;
            const is_squeezed = bw_min_val > 0 ? (bw_current <= bw_min_val * 1.15) : false;
            const squeeze_lbl = is_squeezed ? " (壓縮蓄勢)" : "";

            let bb_status = "布林空頭軌";
            if (pct_b >= 1.0) bb_status = "布林突破";
            else if (pct_b > 0.5) bb_status = "布林多頭軌";
            else if (pct_b > 0.0) bb_status = "布林空頭軌";
            else bb_status = "布林跌破";
            const bb_desc = `${bb_status}${squeeze_lbl} (%B:${pct_b.toFixed(2)})`;

            // K 線型態實時計算 (10 種型態)
            function _compute_k_pattern_fallback(df_rows) {
                const pats = [];
                const n = df_rows.length;
                if (n < 1) return "無明顯型態";

                const body_len_arr = df_rows.map(r => Math.abs(r.close - r.open));
                const ma_b_series = [];
                const ma20_series = [];
                for (let i = 0; i < n; i++) {
                    const start_10 = Math.max(0, i - 9);
                    const slice_10 = body_len_arr.slice(start_10, i + 1);
                    ma_b_series.push(slice_10.reduce((a, b) => a + b, 0) / slice_10.length);

                    const start_20 = Math.max(0, i - 19);
                    const slice_20 = df_rows.slice(start_20, i + 1);
                    ma20_series.push(slice_20.reduce((a, r) => a + r.close, 0) / slice_20.length);
                }

                function get_indicators(idx) {
                    const actual_idx = idx < 0 ? n + idx : idx;
                    const r = df_rows[actual_idx];
                    const o = r.open, h = r.high, c = r.close, l = r.low;
                    const b = Math.abs(c - o);
                    const ub = Math.max(o, c);
                    const lb = Math.min(o, c);
                    const us = h - ub;
                    const ls = lb - l;
                    const range_val = h - l > 0 ? h - l : 1e-5;
                    const ma_b = ma_b_series[actual_idx] || 1e-5;
                    const ma20_val = ma20_series[actual_idx] || c;
                    const bull = c > o ? 1 : 0;
                    const bear = c < o ? 1 : 0;

                    const start_pos = Math.max(0, actual_idx - 10);
                    const prev_10_slice = df_rows.slice(start_pos, actual_idx);
                    const h_max_10 = prev_10_slice.length > 0 ? Math.max(...prev_10_slice.map(x => x.high)) : h;
                    const l_min_10 = prev_10_slice.length > 0 ? Math.min(...prev_10_slice.map(x => x.low)) : l;

                    return { o, h, c, l, b, ub, lb, us, ls, r: range_val, ma_b, ma20: ma20_val, bull, bear, h_max_10, l_min_10 };
                }

                const t0 = get_indicators(-1);
                const is_doji = t0.r > 0 ? (t0.b / t0.r <= 0.10) : false;
                const is_hammer = t0.ls >= 2 * t0.b && t0.us <= 0.3 * t0.b && t0.b <= 0.35 * t0.r;
                const is_shooting_star = t0.us >= 2 * t0.b && t0.ls <= 0.2 * t0.b && t0.ub <= t0.l + (t0.r / 3);
                const is_hanging_man = (t0.b <= 0.3 * t0.r) && (t0.ls >= 2 * t0.b) && (t0.us <= 0.2 * t0.b) && (t0.lb >= t0.l + 0.65 * t0.r) && (t0.c > t0.ma20) && (t0.h >= t0.h_max_10);
                const is_gravestone = (t0.b <= 0.05 * t0.r) && (t0.us >= 0.75 * t0.r) && (t0.ls <= 0.05 * t0.r) && (t0.c > t0.ma20) && (t0.h >= t0.h_max_10);
                const is_dragonfly = (t0.b <= 0.05 * t0.r) && (t0.ls >= 0.75 * t0.r) && (t0.us <= 0.05 * t0.r) && (t0.c < t0.ma20) && (t0.l <= t0.l_min_10);

                if (is_gravestone) pats.push("🪦 墓碑線");
                else if (is_dragonfly) pats.push("🦎 蜻蜓線");
                else if (is_doji) pats.push("⭐ 十字星");

                if (is_hanging_man) pats.push("🪢 吊人線");
                else if (is_hammer) pats.push("🔨 底部槌子線");
                else if (is_shooting_star) pats.push("☄️ 高檔流星線");

                if (n >= 2) {
                    const t1 = get_indicators(-2);
                    if (t1.bear === 1 && t0.bull === 1 && t0.o <= t1.c && t0.c >= t1.o && t0.b > t1.b) pats.push("🔴 多頭吞噬");
                    if (t1.bull === 1 && t0.bear === 1 && t0.o >= t1.c && t0.c <= t1.o && t0.b > t1.b) pats.push("🟢 空頭吞噬");
                    if (t1.bear === 1 && t1.b >= t1.ma_b && t0.o < t1.l && t0.bull === 1 && (((t1.o + t1.c)/2 < t0.c) && (t0.c < t1.o))) pats.push("⚡ 貫穿線");
                    if (t1.bear === 1 && t1.b >= 1.2 * t1.ma_b && (t1.c < t0.o && t0.o < t1.o) && (t1.c < t0.c && t0.c < t1.o)) pats.push("🤰 多頭孕線");
                    if (t1.bull === 1 && t1.b >= t1.ma_b && t0.o > t1.h && t0.bear === 1 && (t1.o < t0.c && t0.c < (t1.o + t1.c)/2)) pats.push("⛈️ 烏雲罩頂");
                }

                if (n >= 3) {
                    const t1 = get_indicators(-2);
                    const t2 = get_indicators(-3);
                    const is_ms_1 = t2.bear === 1 && t2.b >= 1.2 * t2.ma_b;
                    const is_ms_2 = t1.b <= 0.3 * t2.b && t1.ub < t2.c;
                    const is_ms_3 = t0.bull === 1 && t0.c >= (t2.o + t2.c) / 2;
                    if (is_ms_1 && is_ms_2 && is_ms_3) pats.push("🌅 早晨之星");

                    const is_es_1 = t2.bull === 1 && t2.b >= 1.2 * t2.ma_b;
                    const is_es_2 = t1.b <= 0.3 * t2.b && t1.lb > t2.c;
                    const is_es_3 = t0.bear === 1 && t0.c <= (t2.o + t2.c) / 2;
                    if (is_es_1 && is_es_2 && is_es_3) pats.push("🌌 夜星");

                    const is_w3_1 = t2.bull === 1 && t1.bull === 1 && t0.bull === 1;
                    const is_w3_2 = t2.c < t1.c && t1.c < t0.c;
                    const is_w3_3 = (t2.o <= t1.o && t1.o <= t2.c) && (t1.o <= t0.o && t0.o <= t1.c);
                    const is_w3_4 = t2.us <= 0.2 * t2.b && t1.us <= 0.2 * t1.b && t0.us <= 0.2 * t0.b;
                    if (is_w3_1 && is_w3_2 && is_w3_3 && is_w3_4) pats.push("📈 紅三兵");

                    const is_c3_1 = t2.bear === 1 && t1.bear === 1 && t0.bear === 1;
                    const is_c3_2 = t2.c > t1.c && t1.c > t0.c;
                    const is_c3_3 = (t2.c <= t1.o && t1.o <= t2.o) && (t1.c <= t0.o && t0.o <= t1.o);
                    const is_c3_4 = t2.ls <= 0.2 * t2.b && t1.ls <= 0.2 * t1.b && t0.ls <= 0.2 * t0.b;
                    if (is_c3_1 && is_c3_2 && is_c3_3 && is_c3_4) pats.push("🐦 三隻烏鴉");
                }

                if (n >= 5) {
                    const t1 = get_indicators(-2);
                    const t2 = get_indicators(-3);
                    const t3 = get_indicators(-4);
                    const t4 = get_indicators(-5);
                    const is_r3_1 = t4.bull === 1 && t4.b >= 1.5 * t4.ma_b;
                    let is_r3_2 = true;
                    for (const k of [t3, t2, t1]) {
                        if (k.b > 0.4 * t4.b || k.h > t4.h || k.l < t4.l) is_r3_2 = false;
                    }
                    const is_r3_3 = t0.bull === 1 && t0.c > t4.h;
                    if (is_r3_1 && is_r3_2 && is_r3_3) pats.push("🚀 上升三法");
                }

                return pats.length > 0 ? pats.join("、") : "無明顯型態";
            }
            const k_pattern = _compute_k_pattern_fallback(rows);

            // RSI12 搶反彈與預估字串拼裝 (100% 精確對齊)
            function compute_rsi12_rebound_strategy(df_rows) {
                const df_slice = df_rows.slice(-15);
                if (df_slice.length < 5) {
                    return {
                        rsi12_curr: 50.0,
                        rsi12_min: 50.0,
                        has_prediction: false,
                        p_30: 0.0, p_27: 0.0, p_25: 0.0,
                        p_30_pct: 0.0, p_27_pct: 0.0, p_25_pct: 0.0,
                        p_sell10: 0.0, p_sell15: 0.0, p_sell20: 0.0,
                        p_sell10_pct: 0.0, p_sell15_pct: 0.0, p_sell20_pct: 0.0,
                        start_rsi: 0.0, start_p: 0.0,
                        disable_sell_warnings: false,
                        cool_reason: "",
                        is_outdated: true
                    };
                }

                const curr_p = df_slice[df_slice.length - 1].close;
                const curr_rsi = df_slice[df_slice.length - 1].RSI12;

                let min_rsi = Infinity, min_rsi_idx = -1;
                for (let i = 0; i < df_slice.length; i++) {
                    if (df_slice[i].RSI12 < min_rsi) {
                        min_rsi = df_slice[i].RSI12;
                        min_rsi_idx = i;
                    }
                }
                const rsi_min_val = min_rsi;
                const p_min_val = df_slice[min_rsi_idx].close;

                // 1. 三方案交叉驗證尋找起跌點
                let max_rsi = -Infinity, max_rsi_idx = -1;
                for (let i = 0; i < df_slice.length; i++) {
                    if (df_slice[i].RSI12 > max_rsi) {
                        max_rsi = df_slice[i].RSI12;
                        max_rsi_idx = i;
                    }
                }
                const rsi_a = max_rsi;
                const p_a = df_slice[max_rsi_idx].close;

                let idx_b = -1;
                for (let i = df_slice.length - 2; i > 0; i--) {
                    const r_prev = df_slice[i - 1].RSI12;
                    const r_c = df_slice[i].RSI12;
                    const r_next = df_slice[i + 1].RSI12;
                    if (r_prev < r_c && r_c > r_next && r_c >= 35) {
                        idx_b = i;
                        break;
                    }
                }

                let idx_c = -1;
                for (let i = df_slice.length - 2; i >= 0; i--) {
                    const r_val = df_slice[i].RSI12;
                    const p_val = df_slice[i].close;
                    if (r_val >= 35 && r_val > curr_rsi && p_val > curr_p) {
                        idx_c = i;
                        break;
                    }
                }

                let start_idx = -1;
                if (idx_b !== -1 && df_slice[idx_b].RSI12 > curr_rsi && df_slice[idx_b].close > curr_p) {
                    start_idx = idx_b;
                } else if (idx_c !== -1) {
                    start_idx = idx_c;
                } else if (rsi_a >= 35 && rsi_a > curr_rsi && p_a > curr_p) {
                    start_idx = max_rsi_idx;
                }

                let has_pred = false;
                let p_30 = 0.0, p_27 = 0.0, p_25 = 0.0;
                let p_30_pct = 0.0, p_27_pct = 0.0, p_25_pct = 0.0;
                let start_rsi = 0.0, start_p = 0.0;
                let sensitivity = 0.0;

                if (start_idx !== -1) {
                    const p_start = df_slice[start_idx].close;
                    const rsi_start = df_slice[start_idx].RSI12;
                    const delta_rsi = rsi_start - curr_rsi;
                    const delta_p = p_start - curr_p;

                    if (delta_p > 0 && delta_rsi >= 5) {
                        sensitivity = delta_p / delta_rsi;
                        p_30 = p_start - (rsi_start - 30) * sensitivity;
                        p_27 = p_start - (rsi_start - 27.5) * sensitivity;
                        p_25 = p_start - (rsi_start - 25) * sensitivity;

                        p_30_pct = curr_p > 0 ? ((p_30 - curr_p) / curr_p * 100) : 0.0;
                        p_27_pct = curr_p > 0 ? ((p_27 - curr_p) / curr_p * 100) : 0.0;
                        p_25_pct = curr_p > 0 ? ((p_25 - curr_p) / curr_p * 100) : 0.0;
                        start_rsi = rsi_start;
                        start_p = p_start;
                        has_pred = true;
                    }
                }

                // 2. 反彈敏感度
                let sensitivity_up = 0.0;
                if (curr_rsi > rsi_min_val && curr_p > p_min_val) {
                    sensitivity_up = (curr_p - p_min_val) / (curr_rsi - rsi_min_val);
                } else if (has_pred && sensitivity > 0) {
                    sensitivity_up = sensitivity;
                } else {
                    sensitivity_up = curr_p / 30.0;
                }

                const p_sell10 = p_min_val + 10 * sensitivity_up;
                const p_sell15 = p_min_val + 15 * sensitivity_up;
                const p_sell20 = p_min_val + 20 * sensitivity_up;

                const p_sell10_pct = p_min_val > 0 ? ((p_sell10 - p_min_val) / p_min_val * 100) : 0.0;
                const p_sell15_pct = p_min_val > 0 ? ((p_sell15 - p_min_val) / p_min_val * 100) : 0.0;
                const p_sell20_pct = p_min_val > 0 ? ((p_sell20 - p_min_val) / p_min_val * 100) : 0.0;

                // 3.0 前置驗證
                const has_rebound_event = (rsi_min_val < 30.0);
                if (!has_rebound_event) has_pred = false;

                // 3.1 股價橫盤盤整濾網 (近 4 日收盤價最大/最小振幅 <= 2%)
                let is_sideways = false;
                if (df_rows.length >= 4) {
                    const close_4d = df_rows.slice(-4).map(r => r.close);
                    const p_min_4d = Math.min(...close_4d);
                    const p_max_4d = Math.max(...close_4d);
                    if (p_min_4d > 0) {
                        const p_amp_4d = (p_max_4d - p_min_4d) / p_min_4d * 100;
                        if (p_amp_4d <= 2.0) is_sideways = true;
                    }
                }

                // 3.2 時效過期濾網
                let has_touched_sell3_recently = false;
                if (df_rows.length >= 4) {
                    for (const offset of [-4, -3, -2]) {
                        const idx = df_rows.length + offset;
                        if (idx >= 15) {
                            const df_slice_past = df_rows.slice(idx - 14, idx + 1);
                            const past_rsi_min = Math.min(...df_slice_past.map(r => r.RSI12));
                            const past_rsi_curr = df_rows[idx].RSI12;
                            if (past_rsi_curr > past_rsi_min + 20) {
                                has_touched_sell3_recently = true;
                                break;
                            }
                        }
                    }
                }

                // 3.3 反彈動能衰竭濾網
                let is_decayed = false;
                if (df_rows.length >= 4) {
                    const df_15d = df_rows.slice(-15);
                    let idx_15d_min = 0, v_15d_min = Infinity;
                    for (let i = 0; i < df_15d.length; i++) {
                        if (df_15d[i].RSI12 < v_15d_min) {
                            v_15d_min = df_15d[i].RSI12;
                            idx_15d_min = i;
                        }
                    }
                    const global_min_idx = (df_rows.length - 15) + idx_15d_min;
                    const rebound_indices = [];
                    for (let i = global_min_idx; i < df_rows.length; i++) rebound_indices.push(i);

                    for (let pos = 2; pos < rebound_indices.length; pos++) {
                        const cur_idx = rebound_indices[pos];
                        // A. 截至「昨日」的最高收盤價
                        let peak_idx = rebound_indices[0];
                        let peak_close = -Infinity;
                        for (let k = 0; k <= pos - 1; k++) {
                            const ki = rebound_indices[k];
                            if (df_rows[ki].close > peak_close) {
                                peak_close = df_rows[ki].close;
                                peak_idx = ki;
                            }
                        }
                        const p_max_low = df_rows[peak_idx].low;

                        // B. RSI 勾頭
                        const prev_rsi_max = Math.max(df_rows[rebound_indices[pos - 2]].RSI12, df_rows[rebound_indices[pos - 1]].RSI12);
                        const cur_rsi_val = df_rows[cur_idx].RSI12;
                        const rsi_hook = cur_rsi_val < (prev_rsi_max - 1.5);

                        // C. 破見頂日低點
                        const cur_close_val = df_rows[cur_idx].close;
                        const price_break = cur_close_val < p_max_low;

                        if (rsi_hook && price_break) {
                            is_decayed = true;
                            break;
                        }
                    }
                }

                // 3.4 10日時效
                let is_outdated = false;
                if (!has_rebound_event) {
                    is_outdated = true;
                } else if (df_rows.length >= 4) {
                    const df_15d = df_rows.slice(-15);
                    let idx_15d_min = 0, v_15d_min = Infinity;
                    for (let i = 0; i < df_15d.length; i++) {
                        if (df_15d[i].RSI12 < v_15d_min) {
                            v_15d_min = df_15d[i].RSI12;
                            idx_15d_min = i;
                        }
                    }
                    const days_since_rsi_min = 15 - 1 - idx_15d_min;
                    if (days_since_rsi_min > 10) is_outdated = true;
                }

                let disable_sell_warnings = false;
                if (is_outdated) {
                    disable_sell_warnings = false;
                    is_decayed = false;
                    is_sideways = false;
                    has_touched_sell3_recently = false;
                } else {
                    disable_sell_warnings = is_sideways || has_touched_sell3_recently || is_decayed;
                }

                const cool_reason_lbl = is_sideways ? " (橫盤冷卻)" : (has_touched_sell3_recently ? " (3日內已觸頂)" : (is_decayed ? " (反彈結束)" : ""));

                return {
                    rsi12_curr: curr_rsi,
                    rsi12_min: rsi_min_val,
                    has_prediction: has_pred,
                    p_30, p_27, p_25,
                    p_30_pct, p_27_pct, p_25_pct,
                    p_sell10, p_sell15, p_sell20,
                    p_sell10_pct, p_sell15_pct, p_sell20_pct,
                    start_rsi, start_p,
                    disable_sell_warnings,
                    cool_reason: cool_reason_lbl,
                    is_outdated
                };
            }

            const rsi_strat = compute_rsi12_rebound_strategy(rows);
            let rsi_pred_str = "";
            if (rsi_strat.has_prediction) {
                rsi_pred_str = `\n  ↳ ⚠️ 一級低吸點 (RSI=30): ${rsi_strat.p_30.toFixed(2)} 元 (預估跌幅: ${rsi_strat.p_30_pct.toFixed(2)}%)\n  ↳ 🚨 二級強力反彈 (RSI=27.5 - 首選推薦): ${rsi_strat.p_27.toFixed(2)} 元 (預估跌幅: ${rsi_strat.p_27_pct.toFixed(2)}%)\n  ↳ 🔥 三級極限冰點 (RSI=25): ${rsi_strat.p_25.toFixed(2)} 元 (預估跌幅: ${rsi_strat.p_25_pct.toFixed(2)}%)\n    (以 ${rsi_strat.start_p.toFixed(2)} 元 (RSI=${rsi_strat.start_rsi.toFixed(1)}) 為起跌點推估買點)`;
            } else {
                rsi_pred_str = "\n  ↳ 買點預測：目前股價強勢/橫盤，未滿足起跌條件";
            }

            if (rsi_strat.is_outdated) {
                rsi_pred_str += "\n  ↳ 賣點預估：目前無反彈賣信號";
            } else if (rsi_strat.disable_sell_warnings) {
                rsi_pred_str += `\n  ↳ 賣點預估：已觸發動能衰竭或橫盤冷卻${rsi_strat.cool_reason || ''}，停止預估價位`;
            } else {
                rsi_pred_str += `\n  ↳ 💡 一級反彈賣點 (RSI=最低值+10): ${rsi_strat.p_sell10.toFixed(2)} 元 (相對最低點反彈幅: +${rsi_strat.p_sell10_pct.toFixed(2)}%)\n  ↳ 🚨 二級反彈賣點 (RSI=最低值+15): ${rsi_strat.p_sell15.toFixed(2)} 元 (相對最低點反彈幅: +${rsi_strat.p_sell15_pct.toFixed(2)}%)\n  ↳ 🔥 三級終極賣點 (RSI=最低值+20): ${rsi_strat.p_sell20.toFixed(2)} 元 (相對最低點反彈幅: +${rsi_strat.p_sell20_pct.toFixed(2)}%)`;
            }

            const curr_rsi_val = rsi_strat.rsi12_curr;
            const rsi12_min_val = rsi_strat.rsi12_min;
            let rsi_emoji = "⚪";
            if (curr_rsi_val <= 25) rsi_emoji = "🔴";
            else if (curr_rsi_val > 25 && curr_rsi_val <= 27.5) rsi_emoji = "🔴";
            else if (curr_rsi_val > 27.5 && curr_rsi_val <= 30) rsi_emoji = "🟡";
            else if (curr_rsi_val > rsi12_min_val + 20 && !rsi_strat.disable_sell_warnings && !rsi_strat.is_outdated) rsi_emoji = "🔴";
            else if (curr_rsi_val > rsi12_min_val + 15 && !rsi_strat.disable_sell_warnings && !rsi_strat.is_outdated) rsi_emoji = "🟡";
            else if (curr_rsi_val > rsi12_min_val + 10 && !rsi_strat.disable_sell_warnings && !rsi_strat.is_outdated) rsi_emoji = "🟢";
            else rsi_emoji = "⚪";

            function format_strategy_text() {
                const ma_emoji = ma_align.startsWith("多頭") ? "🔴" : (ma_align.startsWith("空頭") ? "🟢" : "⚪");
                const bb_emoji = (bb_desc.startsWith("布林突破") || bb_desc.startsWith("布林多頭軌")) ? "🔴" : ((bb_desc.startsWith("布林跌破") || bb_desc.startsWith("布林空頭軌")) ? "🟢" : "⚪");
                const pv_emoji = pv_desc.includes("多頭攻擊") ? "🔴" : (pv_desc.includes("殺盤鬆動") ? "🟢" : (pv_desc.includes("背離") ? "🟡" : "⚪"));
                const bias_emoji = bias_label.startsWith("超買") ? "🔴" : (bias_label.startsWith("超跌") ? "🟢" : "⚪");
                const vol_emoji = vol_status.startsWith("爆量") ? "🔴" : "⚪";
                const inst_emoji = inst_synergy.includes("連買") ? "🔴" : (inst_synergy.includes("連賣") ? "🟢" : "⚪");
                const margin_emoji = margin_status.startsWith("籌碼沉澱") ? "🔴" : (margin_status.startsWith("融資堆積") ? "🟢" : "⚪");
                const abs_emoji = (absorption_status.startsWith("強力吸籌") || absorption_status.startsWith("偏多吸籌")) ? "🔴" : ((absorption_status.startsWith("加速出貨") || absorption_status.startsWith("偏空出貨")) ? "🟢" : "⚪");
                const accel_emoji = accel_status.includes("加速買超") ? "🔴" : (accel_status.includes("加速賣超") ? "🟢" : "⚪");
                
                const kp_clean = k_pattern.trim();
                const bull_kps = ["早晨之星", "紅三兵", "多頭吞噬", "貫穿線", "多頭孕線", "底部槌子線", "上升三法", "蜻蜓線"];
                const bear_kps = ["夜星", "三隻烏鴉", "空頭吞噬", "烏雲罩頂", "吊人線", "高檔流星線", "墓碑線"];
                let kp_prefix_emoji = "⚪";
                if (bull_kps.some(k => kp_clean.includes(k))) kp_prefix_emoji = "🔴";
                else if (bear_kps.some(k => kp_clean.includes(k))) kp_prefix_emoji = "🟢";
                else if (kp_clean.includes("十字星")) kp_prefix_emoji = "🟡";

                let rsi_line = "";
                if (rsi_pred_str) {
                    rsi_line = `- ${rsi_emoji} RSI12搶反彈與預估：${rsi_pred_str}`;
                }

                // 籌碼三維定位
                const c_latest = latest_row.close;
                const h_latest = latest_row.high;
                const l_latest = latest_row.low;
                const vwap_latest = (h_latest + l_latest + c_latest) / 3;
                const bias_cost_latest = vwap_latest > 0 ? ((c_latest - vwap_latest) / vwap_latest * 100) : 0;
                const bias_cost_sign = bias_cost_latest > 0 ? '+' : '';
                let bias_cost_emoji = '⚪';
                let bias_cost_comment = '貼近成本線整理';
                if (bias_cost_latest >= 0.3) {
                    bias_cost_emoji = '🔴';
                    bias_cost_comment = '買方未套牢';
                } else if (bias_cost_latest <= -0.3) {
                    bias_cost_emoji = '🟢';
                    bias_cost_comment = '追價籌碼套牢';
                }

                const pivot_latest = (h_latest + l_latest + c_latest) / 3;
                let pivot_emoji = '⚪';
                let pivot_comment = `收盤 $${c_latest.toFixed(2)} 恰平分水嶺`;
                if (c_latest >= pivot_latest + 0.01) {
                    pivot_emoji = '🔴';
                    pivot_comment = `收盤 $${c_latest.toFixed(2)} 守穩平衡線`;
                } else if (c_latest <= pivot_latest - 0.01) {
                    pivot_emoji = '🟢';
                    pivot_comment = `收盤 $${c_latest.toFixed(2)} 跌破平衡線`;
                }

                const clv_diff_latest = h_latest - l_latest;
                const clv_val_latest = clv_diff_latest > 0 ? ((2 * c_latest - h_latest - l_latest) / clv_diff_latest) : 0;
                const clv_rounded_latest = Math.round(clv_val_latest * 100) / 100;
                const clv_sign_latest = clv_rounded_latest > 0 ? '+' : '';
                let clv_emoji = '⚪';
                let clv_comment = '多空力道均衡';
                if (clv_rounded_latest >= 0.15) {
                    clv_emoji = '🔴';
                    clv_comment = '偏外盤主動買盤';
                } else if (clv_rounded_latest <= -0.15) {
                    clv_emoji = '🟢';
                    clv_comment = '偏內盤主動賣壓';
                }

                const swing4 = compute20DaySwingSignalFromRows(rows);
                const rallyWarn = computeRallySellWarningFromRows(rows, sc, {
                    kdK: latest_row.K,
                    rsi12: latest_row.RSI12,
                    bbMid: latest_row.BB_Mid,
                    bbU: latest_row.BB_U,
                    bbL: latest_row.BB_L
                });
                const lblTop = (v) => v === 1 ? "🔴紅" : (v === -1 ? "🟢綠" : "⚪平");
                const t0LightsAnchor = `- 🚨 T-0 (最新交易日 ${latest_row.交易日期}) 熱力青紅燈標準答案（嚴格照抄，禁改色）：①MTM金=${lblTop(latest_row.P10_MTM_Cross)} │ ②OSC縮=${lblTop(latest_row.P1_MACD_OSC)} │ ③K趨=${lblTop(latest_row.P5_K_Trend)} │ ④DIF趨=${lblTop(latest_row.P3_DIF_Trend)} │ ⑤KD金=${lblTop(latest_row.P4_KD_Cross)} │ ⑥MACD金=${lblTop(latest_row.P2_MACD_Cross)}`;

                const lines = [
                    `🎯 策略特徵指標 (最新交易日)：`,
                    t0LightsAnchor,
                    `- ${swing4.emoji} 波段4信號(20日)：${swing4.desc}（${swing4.sub}）`,
                    `- ${rallyWarn.emoji} 連漲賣點預警：${rallyWarn.desc}`,
                    `- ${ma_emoji} 均線趨勢：${ma_align}`,
                    `- ${bb_emoji} 布林通道：${bb_desc}`,
                    `- ${pv_emoji} 價量關係：${pv_desc}`,
                    `- ${bias_emoji} 月線乖離：${bias_label}`,
                    `- ${vol_emoji} 量能狀態：${vol_status}`,
                    `- ${inst_emoji} 法人動態：${inst_synergy}`,
                    `- ${margin_emoji} 籌碼沉澱：${margin_status}`,
                    `- ${abs_emoji} 籌碼吸籌比(5日)：${absorption_status}`,
                    `- ${accel_emoji} 法人買超加速度：${accel_status}`,
                    `- ${kp_prefix_emoji} K線型態：${kp_clean || '無明顯型態'}`,
                    `- ${bias_cost_emoji} 成本乖離率：均價 $${vwap_latest.toFixed(2)} (乖離率 ${bias_cost_sign}${bias_cost_latest.toFixed(2)}%，${bias_cost_comment})`,
                    `- ${pivot_emoji} 多空平衡點：樞紐價 $${pivot_latest.toFixed(2)} (${pivot_comment})`,
                    `- ${clv_emoji} 資金動能：動能係數 ${clv_sign_latest}${clv_rounded_latest.toFixed(2)} (${clv_comment})`
                ];
                if (rsi_line) lines.push(rsi_line);
                const exDiv = exDividendsMap.value && (exDividendsMap.value[sc] || exDividendsMap.value[stock.code]);
                if (exDiv && (typeof exDiv.daysLeft !== 'number' || (exDiv.daysLeft >= -10 && exDiv.daysLeft <= 14))) {
                    let daysDesc = '';
                    if (exDiv.daysLeft === 0) daysDesc = '今日除權息';
                    else if (exDiv.daysLeft > 0) daysDesc = `距除權息倒數 ${exDiv.daysLeft} 天`;
                    else daysDesc = `已除權息 ${Math.abs(exDiv.daysLeft)} 天`;

                    const divCash = exDiv.cashDividend && Number(exDiv.cashDividend) > 0 ? `$${Number(exDiv.cashDividend).toFixed(2).replace(/\.?0+$/, '')}` : '無或配股';
                    const yStr = exDiv.dividendYield ? ` (殖利率 ${exDiv.dividendYield})` : '';
                    lines.push(`- 📅 除權息即時動態：${exDiv.exDate} ${exDiv.exType || '除息'} 每股派發 ${divCash}${yStr}，${daysDesc}`);
                }
                lines.push("─────────────────────────────────────────────\n");
                return lines.join('\n');
            }

            const strategy_text = format_strategy_text();

            // 3. 近 10 日軌跡計算
            function get_day_title_block(idx, t_label) {
                const latest = rows[idx];
                const prev = idx >= 1 ? rows[idx - 1] : latest;

                const fmt2 = (num) => {
                    if (num === null || num === undefined || isNaN(num)) return '0.00';
                    const n = Number(num);
                    if (n < 0 && n > -0.005) {
                        return "-0.00";
                    }
                    return n.toFixed(2);
                };

                function arrow_fmt(col, suffix = "", is_float = true) {
                    const cur_v = latest[col], prv_v = prev[col];
                    const arrow = cur_v > prv_v ? "↑" : (cur_v < prv_v ? "↓" : "=");
                    return is_float ? `${fmt2(cur_v)}${suffix}${arrow}` : `${Math.floor(cur_v).toLocaleString()}${suffix}${arrow}`;
                }

                const is_margin_not_ready = (latest.融資餘額 === 0 || isNaN(latest.融資餘額));
                const margin_latest = is_margin_not_ready && idx >= 1 ? rows[idx - 1] : latest;
                const margin_prev = is_margin_not_ready && idx >= 2 ? rows[idx - 2] : prev;

                function arrow_fmt_margin(col, suffix = "") {
                    const cur_v = margin_latest[col], prv_v = margin_prev[col];
                    const arrow = cur_v > prv_v ? "↑" : (cur_v < prv_v ? "↓" : "=");
                    return `${Math.floor(cur_v).toLocaleString()}${suffix}${arrow}`;
                }

                const major_lbl = latest.法人合計 >= 0 ? "(買超)" : "(賣超)";
                const foreign_lbl = latest.外資買賣超 >= 0 ? "(買超)" : "(賣超)";
                const sitc_lbl = latest.投信買賣超 >= 0 ? "(買超)" : "(賣超)";
                const dealers_lbl = latest.自營買賣超 >= 0 ? "(買超)" : "(賣超)";
                const margin_lbl = margin_latest.融資增減 >= 0 ? "增加" : "減少";

                const lbl = (v) => v === 1 ? "🔴" : (v === -1 ? "🟢" : "●");
                const dStr = String(latest.交易日期);
                const formatted_d = `${dStr.slice(0, 4)}/${dStr.slice(4, 6)}/${dStr.slice(6, 8)}`;
                const t_suffix = t_label ? ` (${t_label})` : "";

                return [
                    `📅 日期：${formatted_d}${t_suffix}`,
                    `📈 日K | 開: ${arrow_fmt('開盤價')} 高: ${arrow_fmt('最高價')} 低: ${arrow_fmt('最低價')} 收: ${arrow_fmt('收盤價')}`,
                    `📈 均線 | BB_Mid: ${arrow_fmt('BB_Mid')} BB_U: ${arrow_fmt('BB_U')} BB_L: ${arrow_fmt('BB_L')} MA5: ${arrow_fmt('MA5')} MA10: ${arrow_fmt('MA10')}`,
                    `🔥 熱力燈 | MTM金${lbl(latest.P10_MTM_Cross)} | OSC縮${lbl(latest.P1_MACD_OSC)} | K趨${lbl(latest.P5_K_Trend)} | DIF趨${lbl(latest.P3_DIF_Trend)} | KD金${lbl(latest.P4_KD_Cross)} | MACD金${lbl(latest.P2_MACD_Cross)}`,
                    `🧪 MACD | OSC: ${arrow_fmt('OSC')} DIF: ${arrow_fmt('DIF')} MACD_S: ${arrow_fmt('MACD_S')}`,
                    `🧪 KD | K: ${arrow_fmt('K')} D: ${arrow_fmt('D')}`,
                    `🌀 MTM | MTM3: ${arrow_fmt('MTM')} MA2: ${arrow_fmt('MTM_MA')}`,
                    `🧪 RSI | RSI4: ${arrow_fmt('RSI4')} RSI12: ${arrow_fmt('RSI12')}`,
                    `🧪 WR | WR3: ${arrow_fmt('WR3')} WR50: ${arrow_fmt('WR50')}`,
                    `📊 量能 | 成交量: ${arrow_fmt('成交量', '股', false)}`,
                    `⚡ 融資 | 餘額: ${arrow_fmt_margin('融資餘額', '張')} 增減${margin_lbl}: ${arrow_fmt_margin('融資增減', '張')}`,
                    `🎯 三大法人${major_lbl}: ${arrow_fmt('法人合計', '股', false)}`,
                    `🔮 外資${foreign_lbl}: ${arrow_fmt('外資買賣超', '股', false)} | 投信${sitc_lbl}: ${arrow_fmt('投信買賣超', '股', false)} | 自營${dealers_lbl}: ${arrow_fmt('自營買賣超', '股', false)}`
                ].join('\n');
            }

            const t10_rows_indices = rows.slice(-10).map((r, i) => rows.length - 10 + i);
            const trajectory_lines = t10_rows_indices.map((idx, pos) => {
                const t_label = `T-${t10_rows_indices.length - 1 - pos}`;
                return get_day_title_block(idx, t_label);
            });

            const trajectory_text = `📈 近 10 日軌跡：\n\n` + trajectory_lines.join('\n\n');
            const tailRow = rows[rows.length - 1];
            const tailLbl = (v) => v === 1 ? "🔴紅" : (v === -1 ? "🟢綠" : "⚪平");
            const tailAnchor = `\n\n─────────────────────────────────────────────\n🚨 【最終審計鎖定｜僅準照抄以下 T-0 (${tailRow.交易日期}) 6 燈，禁改色】：①MTM金=${tailLbl(tailRow.P10_MTM_Cross)} │ ②OSC縮=${tailLbl(tailRow.P1_MACD_OSC)} │ ③K趨=${tailLbl(tailRow.P5_K_Trend)} │ ④DIF趨=${tailLbl(tailRow.P3_DIF_Trend)} │ ⑤KD金=${tailLbl(tailRow.P4_KD_Cross)} │ ⑥MACD金=${tailLbl(tailRow.P2_MACD_Cross)}`;
            return header_text + strategy_text + trajectory_text + tailAnchor;
        };

        const copyStock10DayReport = async (stock) => {
            if (!stock) return;
            if (syncStatus.value && syncStatus.value.loading) {
                showToast("⏳ 系統正在同步最新行情與帳本中，請稍候同步完成！", 2500);
                return;
            }
            try {
                showToast(`⏳ 正在為【${stock.code} ${stock.name || ''}】重組最新戰報...`, 1500);
                const reportText = await buildStock10DayReport(stock);
                
                let copied = false;
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    try {
                        await navigator.clipboard.writeText(reportText);
                        copied = true;
                    } catch (eClip) {
                        console.warn("Clipboard API 受瀏覽器安全焦點限制，自動切換至相容備援機制:", eClip);
                    }
                }
                
                if (!copied) {
                    try {
                        const textarea = document.createElement('textarea');
                        textarea.value = reportText;
                        textarea.style.position = 'fixed';
                        textarea.style.left = '-9999px';
                        textarea.style.top = '0';
                        textarea.style.opacity = '0';
                        document.body.appendChild(textarea);
                        textarea.focus();
                        textarea.select();
                        copied = document.execCommand('copy');
                        document.body.removeChild(textarea);
                    } catch (eExec) {
                        console.warn("execCommand 備援亦受限:", eExec);
                    }
                }

                if (copied) {
                    showToast(`📋 已成功複製【${stock.code} ${stock.name}】近 10 日戰報至剪貼簿！`);
                } else {
                    showToast(`⚠️ 瀏覽器剪貼簿權限受限，請長按文字進行複製`, 3500);
                }
            } catch (err) {
                console.error("複製戰報失敗:", err);
                showToast(`❌ 複製失敗：${err.message}`, 3500);
            }
        };

        const isFetchingCloudStats = ref(false);

        // ─── Google 登入、靜默重新授權與智慧心跳監控 (支援多帳號原生隔離) ───
        const silentRefreshGoogleToken = (isSilent = true) => {
            if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) return;
            const curEmail = googleUser.value.email || '';
            if (!curEmail) return;
            
            tokenClient = google.accounts.oauth2.initTokenClient({
                client_id: googleClientId.value.trim(),
                scope: 'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile openid',
                callback: async (resp) => {
                    if (resp.error) {
                        console.warn("Google 靜默刷新 Token 失敗:", resp.error);
                        if (!isSilent) alert("❌ Google 授權失敗: " + resp.error);
                        return;
                    }
                    googleAccessToken.value = resp.access_token;
                    // 保存至專屬帳號 Token
                    localStorage.setItem(getUserTokenKey(curEmail), resp.access_token);
                    localStorage.setItem('sentinel_gdrive_token', resp.access_token);
                    googleUser.value.isLoggedIn = true;
                    console.log(`🟢 Google Token (${curEmail}) 靜默刷新成功！`);

                    // 重新查詢雲端最新狀態（將自動檢測雲端是否有新資料庫並觸發防呆同步）
                    await fetchCloudDbStats();
                }
            });

            try {
                tokenClient.requestAccessToken({ prompt: '', hint: curEmail });
            } catch (e) {
                console.warn("requestAccessToken 靜默呼叫失敗:", e);
            }
        };

        const handleGoogleLogin = (forceConsent = false, targetHintEmail = null) => {
            if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
                alert("⚠️ Google 授權模組載入中，請稍候重試或檢查網路連線。");
                return;
            }

            tokenClient = google.accounts.oauth2.initTokenClient({
                client_id: googleClientId.value.trim(),
                scope: 'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile openid',
                callback: async (resp) => {
                    if (resp.error) {
                        alert("❌ Google 授權失敗: " + resp.error);
                        return;
                    }

                    // 抓取登入使用者 Email
                    let loggedEmail = targetHintEmail || '';
                    try {
                        const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                            headers: { Authorization: `Bearer ${resp.access_token}` }
                        });
                        const uData = await userRes.json();
                        if (uData.email) {
                            loggedEmail = uData.email;
                        }
                    } catch (e) {}

                    if (!loggedEmail) loggedEmail = 'google_user';

                    // 🧹 若為 tinghui0206 重新測試且雲端舊污染檔尚未刪除，於取得最新 Token 第一時間立即徹底刪除雲端舊檔與本機快取
                    if (loggedEmail.toLowerCase().includes('tinghui0206') && localStorage.getItem('sentinel_virgin_0206_drive_deleted_v3') !== '1') {
                        try {
                            await deleteAllCloudDbForToken(resp.access_token);
                            if (window.localforage) {
                                await localforage.removeItem('sentinel_db_bytes');
                                await localforage.removeItem(getUserDbStorageKey(loggedEmail));
                            }
                            localStorage.setItem('sentinel_virgin_0206_drive_deleted_v3', '1');
                            localStorage.setItem('sentinel_virgin_0206_local_purged_v3', '1');
                        } catch (ePurge) {
                            console.warn("清除 tinghui0206 舊雲端檔案警告:", ePurge);
                        }
                    }

                    // 0. 切換/登入前先強制清空記憶體沙盒與舊 fileId，100% 阻絕跨帳號污染
                    resetMemorySandboxState();

                    // 1. 綁定分頁 Session 與全域預設
                    sessionStorage.setItem('sentinel_session_email', loggedEmail);
                    localStorage.setItem('sentinel_active_email', loggedEmail);
                    localStorage.setItem('sentinel_gdrive_email', loggedEmail);

                    // 2. 存入專屬帳號 Token
                    localStorage.setItem(getUserTokenKey(loggedEmail), resp.access_token);
                    localStorage.setItem('sentinel_gdrive_token', resp.access_token);

                    googleAccessToken.value = resp.access_token;
                    googleUser.value.isLoggedIn = true;
                    googleUser.value.email = loggedEmail;

                    // 3. 記錄到已知帳號名單
                    saveKnownAccount(loggedEmail);

                    // 4. 清理舊版無隔離快取
                    await ensureAccountDbMigrated(loggedEmail);

                    // 5. 載入該帳號專屬的本地資料庫 (若本機尚無沙盒則保持 dbInstance = null 交由雲端同步決定下載或初始化空庫)
                    if (window.localforage) {
                        const userKey = getUserDbStorageKey(loggedEmail);
                        const userDb = await localforage.getItem(userKey);
                        if (userDb) {
                            await loadDatabaseFromArrayBuffer(userDb, `${loggedEmail} 本機沙盒`);
                        }
                    }

                    showToast(`🎉 帳號【${loggedEmail}】授權成功！已載入專屬戰情室`, 3000);
                    await fetchCloudDbStats();

                    // 6. 連鎖自動同步 (先同步雲端行情大腦，再執行雲端帳本同步)
                    try {
                        await syncMarketSnapshot();
                    } catch (e) {
                        console.warn("快照同步警告:", e);
                    }
                    executeTwoWaySync().catch(async (e) => {
                        console.warn("雲端帳本同步警告:", e);
                        if (!dbInstance) {
                            await ensureLocalDatabaseInitialized(`${loggedEmail} 全新帳本`);
                        }
                    });
                }
            });

            tokenClient.requestAccessToken({ 
                prompt: forceConsent ? 'consent select_account' : 'consent',
                hint: targetHintEmail || ''
            });
        };

        // 新增/登入其他 Google 帳號
        const addNewGoogleAccount = () => {
            handleGoogleLogin(true, null);
        };

        // 快速切換帳號 (一鍵切換本地 SQLite 沙盒與雲端帳本)
        const switchAccount = async (targetEmail) => {
            if (!targetEmail || targetEmail === googleUser.value.email) return;

            const tokenKey = getUserTokenKey(targetEmail);
            const savedToken = localStorage.getItem(tokenKey);

            // 0. 切換前先強制清空記憶體沙盒與舊 fileId，100% 阻絕跨帳號污染
            resetMemorySandboxState();

            // 1. 更新當前分頁 Session
            sessionStorage.setItem('sentinel_session_email', targetEmail);
            localStorage.setItem('sentinel_active_email', targetEmail);
            localStorage.setItem('sentinel_gdrive_email', targetEmail);
            googleUser.value.email = targetEmail;

            // 2. 載入目標帳號專屬本地資料庫沙盒
            if (window.localforage) {
                const userKey = getUserDbStorageKey(targetEmail);
                await ensureAccountDbMigrated(targetEmail);
                const userDb = await localforage.getItem(userKey);
                if (userDb) {
                    await loadDatabaseFromArrayBuffer(userDb, `${targetEmail} 專屬沙盒`);
                }
            }

            // 3. 若有現成 Token 立即切換，否則引導授權
            if (savedToken) {
                googleAccessToken.value = savedToken;
                localStorage.setItem('sentinel_gdrive_token', savedToken);
                googleUser.value.isLoggedIn = true;
                showToast(`🔄 已切換至帳號：${targetEmail}`, 2500);
                saveKnownAccount(targetEmail);
                await fetchCloudDbStats();
                executeTwoWaySync().catch(async (e) => {
                    console.warn("切換後同步警告:", e);
                    if (!dbInstance) {
                        await ensureLocalDatabaseInitialized(`${targetEmail} 全新帳本`);
                    }
                });
            } else {
                googleAccessToken.value = '';
                googleUser.value.isLoggedIn = false;
                showToast(`🔑 正在為 ${targetEmail} 喚醒 Google 授權...`, 2000);
                handleGoogleLogin(false, targetEmail);
            }
        };

        const handleGoogleLogout = () => {
            const curEmail = googleUser.value.email;
            if (confirm(`🔒 確定要解除【${curEmail || '當前帳號'}】的授權並登出嗎？\n（本機的離線帳本仍會安全保留於專屬沙盒中）`)) {
                if (curEmail) {
                    localStorage.removeItem(getUserTokenKey(curEmail));
                }
                localStorage.removeItem('sentinel_gdrive_token');
                sessionStorage.removeItem('sentinel_session_email');
                googleUser.value.isLoggedIn = false;
                googleUser.value.email = '';
                googleAccessToken.value = '';
                resetMemorySandboxState();
                showToast('👋 已登出當前帳號', 3000);
            }
        };

        // 檢查 Token 是否過期並在需要時自動重連
        const checkGoogleTokenFreshness = async () => {
            const curEmail = googleUser.value.email;
            if (!curEmail) return;

            const savedToken = localStorage.getItem(getUserTokenKey(curEmail)) || localStorage.getItem('sentinel_gdrive_token');

            if (!googleAccessToken.value && savedToken) {
                googleAccessToken.value = savedToken;
                googleUser.value.isLoggedIn = true;
            }

            if (!googleAccessToken.value) return;

            try {
                const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                });
                if (res.status === 401) {
                    console.log("⚠️ Google Token 已過期，啟動後台自動無感重新連結...");
                    silentRefreshGoogleToken(true);
                } else if (res.ok) {
                    const uData = await res.json();
                    if (uData.email) {
                        googleUser.value.email = uData.email;
                        googleUser.value.isLoggedIn = true;
                    }
                    await fetchCloudDbStats();
                }
            } catch (e) {
                console.warn("檢查 Google Token 異常:", e);
            }
        };

        // 智慧心跳監控與喚醒監聽 (偵測 Token 逾期自動觸發重連)
        const initGoogleHeartbeat = () => {
            // 每 5 分鐘心跳檢查
            setInterval(() => {
                checkGoogleTokenFreshness();
            }, 5 * 60 * 1000);

            // 頁面待機切回前台時自動檢查
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    console.log("📱 頁面切回前台，自動檢查 Google 連線狀態...");
                    checkGoogleTokenFreshness();
                }
            });
        };

        // ─── 雲地資料庫狀態更新函式 ───
        const updateLocalDbStats = (modTimeStr = null) => {
            if (!dbInstance) return;
            try {
                let tCount = 0, mCount = 0, gCount = 0;
                try {
                    const tRes = dbInstance.exec("SELECT COUNT(*) FROM trade_log");
                    if (tRes.length > 0) tCount = tRes[0].values[0][0];
                } catch (e) {}
                try {
                    const mRes = dbInstance.exec("SELECT COUNT(*) FROM my_stock");
                    if (mRes.length > 0) mCount = mRes[0].values[0][0];
                } catch (e) {}
                try {
                    const gRes = dbInstance.exec("SELECT COUNT(*) FROM gem_strategy");
                    if (gRes.length > 0) gCount = gRes[0].values[0][0];
                } catch (e) {}

                const now = new Date();
                const pad = (n) => String(n).padStart(2, '0');
                const timeStr = modTimeStr || `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
                
                localDbStats.value = {
                    lastModified: timeStr,
                    tradeLogCount: tCount,
                    myStockCount: mCount,
                    gemStrategyCount: gCount
                };
            } catch (e) {
                console.warn("updateLocalDbStats 失敗:", e);
            }
        };

        // 查詢雲端資料庫狀態 (由 Google Drive 獲取最新 metadata 與 stats)
        const fetchCloudDbStats = async (triggerAutoSync = true) => {
            const token = googleAccessToken.value || localStorage.getItem('sentinel_gdrive_token');
            if (!token) return;
            if (!googleAccessToken.value) googleAccessToken.value = token;

            isFetchingCloudStats.value = true;
            try {
                const searchUrl = `https://www.googleapis.com/drive/v3/files?spaces=drive&q=name='sentinel_vault.db' and trashed=false&fields=files(id,name,modifiedTime,size,description)&orderBy=modifiedTime desc`;
                const searchRes = await fetch(searchUrl, {
                    headers: { Authorization: `Bearer ${token}` }
                });
                if (searchRes.status === 401) {
                    console.log("⚠️ 查詢雲端狀態 401，嘗試靜默授權...");
                    silentRefreshGoogleToken(true);
                    return;
                }
                const searchData = await searchRes.json();
                if (searchData.files && searchData.files.length > 0) {
                    const targetFile = searchData.files[0];
                    cloudDbStats.value.fileId = targetFile.id;
                    cloudDbStats.value.sizeKB = Math.round((targetFile.size || 0) / 1024);
                    cloudDbStats.value.rawModifiedTime = targetFile.modifiedTime || '';
                    
                    let timeStr = '---';
                    if (targetFile.modifiedTime) {
                        const d = new Date(targetFile.modifiedTime);
                        if (!isNaN(d.getTime())) {
                            const pad = n => String(n).padStart(2, '0');
                            timeStr = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
                        } else {
                            timeStr = targetFile.modifiedTime.slice(0, 19).replace('T', ' ');
                        }
                    }

                    let parsed = false;

                    if (targetFile.description) {
                        try {
                            const metaObj = JSON.parse(targetFile.description);
                            if (metaObj && metaObj.stats) {
                                cloudDbStats.value.tradeLogCount = metaObj.stats.trade_log_count ?? '---';
                                cloudDbStats.value.myStockCount = metaObj.stats.my_stock_count ?? '---';
                                cloudDbStats.value.gemStrategyCount = metaObj.stats.gem_strategy_count ?? '---';
                                if (metaObj.stats.last_modified) timeStr = metaObj.stats.last_modified;
                                parsed = true;
                            }
                        } catch (e) {}
                    }

                    if (!parsed) {
                        try {
                            const fRes = await fetch(`https://www.googleapis.com/drive/v3/files/${targetFile.id}?alt=media`, {
                                headers: { Authorization: `Bearer ${token}` }
                            });
                            const buf = await fRes.arrayBuffer();
                            if (!SQL_ENGINE) {
                                SQL_ENGINE = await initSqlJs({ locateFile: file => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.8.0/${file}` });
                            }
                            const tempDb = new SQL_ENGINE.Database(new Uint8Array(buf));
                            try { cloudDbStats.value.tradeLogCount = tempDb.exec("SELECT COUNT(*) FROM trade_log")[0]?.values[0][0] || 0; } catch (e) {}
                            try { cloudDbStats.value.myStockCount = tempDb.exec("SELECT COUNT(*) FROM my_stock")[0]?.values[0][0] || 0; } catch (e) {}
                            try { cloudDbStats.value.gemStrategyCount = tempDb.exec("SELECT COUNT(*) FROM gem_strategy")[0]?.values[0][0] || 0; } catch (e) {}
                            tempDb.close();
                        } catch (e) {
                            console.warn("解析雲端 DB buffer 筆數失敗:", e);
                        }
                    }
                    cloudDbStats.value.lastModified = timeStr;
                } else {
                    cloudDbStats.value = {
                        lastModified: '雲端尚無資料庫主檔',
                        rawModifiedTime: '',
                        tradeLogCount: 0,
                        myStockCount: 0,
                        gemStrategyCount: 0,
                        fileId: '',
                        sizeKB: 0
                    };
                }
            } catch (e) {
                console.warn("fetchCloudDbStats 失敗:", e);
            } finally {
                isFetchingCloudStats.value = false;
                checkUnsyncedStatus();
                if (triggerAutoSync) {
                    checkAndTriggerAutoSync('雲端狀態查詢完成');
                }
            }
        };

        // ─── 🤖 智慧偵測雲端新版本並防呆自動同步 ───
        let lastAutoSyncAttemptTs = 0;
        const checkAndTriggerAutoSync = (reason = '雲端狀態更新') => {
            // 0. 使用者開關防呆：若已手動關閉【自動偵測雲端並對齊】，完全不自動觸發
            if (!autoCloudSyncEnabled.value) return;

            // 1. 基礎環境安全防呆：未解鎖、未登入 Google、未取得 Token、或當前已在同步中則不觸發
            if (!isAppUnlocked.value) return;
            if (!googleUser.value.isLoggedIn || !googleAccessToken.value) return;
            if (syncStatus.value.loading) return;

            // 🛑 核心防呆閘門：若雲端正在背景批次推導戰報中，網頁喚醒或狀態更新時嚴禁自動觸發同步，以保護接力佇列！
            if (isCloudBatchRunning.value) {
                console.log("☕ [智慧自動同步] 雲端正在背景批次推導中，暫緩自動同步，避免打斷接力佇列。");
                return;
            }

            // 2. 30 秒防抖冷卻，避免短時間內頻繁觸發
            const now = Date.now();
            if (now - lastAutoSyncAttemptTs < 30 * 1000) return;

            // 3. 檢查雲端資料庫狀態
            const cloudMtimeStr = cloudDbStats.value.lastModified;
            if (!cloudMtimeStr || cloudMtimeStr === '---' || cloudMtimeStr === '雲端尚無資料庫主檔') return;

            const cloudRawMtime = cloudDbStats.value.rawModifiedTime;
            const lastSyncedCloudRaw = localStorage.getItem('sentinel_last_synced_cloud_raw_mtime');
            const lastSyncedCloudMtime = localStorage.getItem('sentinel_last_synced_cloud_mtime');

            let isCloudNewer = false;

            if (cloudRawMtime && lastSyncedCloudRaw) {
                const cTime = new Date(cloudRawMtime).getTime();
                const lTime = new Date(lastSyncedCloudRaw).getTime();
                if (!isNaN(cTime) && !isNaN(lTime)) {
                    // 雲端修改時間晚於上次同步紀錄（容許 2 秒時鐘微差）
                    if (cTime - lTime > 2000) {
                        isCloudNewer = true;
                    }
                }
            } else if (lastSyncedCloudMtime) {
                const cTime = new Date(cloudMtimeStr.replace(/-/g, '/')).getTime();
                const lTime = new Date(lastSyncedCloudMtime.replace(/-/g, '/')).getTime();
                if (!isNaN(cTime) && !isNaN(lTime)) {
                    if (cTime - lTime > 2000) {
                        isCloudNewer = true;
                    }
                } else if (cloudMtimeStr !== lastSyncedCloudMtime) {
                    isCloudNewer = true;
                }
            } else {
                // 初次具備雲端檔案但尚未有本機同步時間戳紀錄：以當前時間戳對齊，不觸發自動同步
                if (cloudRawMtime) localStorage.setItem('sentinel_last_synced_cloud_raw_mtime', cloudRawMtime);
                if (cloudMtimeStr) localStorage.setItem('sentinel_last_synced_cloud_mtime', cloudMtimeStr);
                isCloudNewer = false;
            }

            if (isCloudNewer) {
                lastAutoSyncAttemptTs = now;
                console.log(`🚀 [智慧自動同步] 偵測到雲端資料庫有新版本 (${cloudMtimeStr} > ${lastSyncedCloudMtime || '初次'}), 原因: ${reason}`);
                showToast(`☁️ 偵測到雲端資料庫有新版本，正在為您背景自動對齊...`, 3000);
                setTimeout(() => {
                    if (!syncStatus.value.loading) {
                        handleOneClickSync(false);
                    }
                }, 800);
            } else {
                console.log(`☕ [智慧自動同步] 雲端資料庫版本已是對齊狀態 (${cloudMtimeStr})，無需重複同步。`);
            }
        };

        // 取得或建立專屬雲端資料夾「台股戰情室_雲端同步」並快取其 ID
        let cachedDriveSyncFolderId = '';
        const ensureDriveSyncFolder = async () => {
            if (cachedDriveSyncFolderId) return cachedDriveSyncFolderId;
            if (!googleAccessToken.value) return '';
            const folderName = googleUser.value?.driveFolderName || '台股戰情室_雲端同步';
            try {
                const q = encodeURIComponent(`name='${folderName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
                const sRes = await fetch(`https://www.googleapis.com/drive/v3/files?spaces=drive&q=${q}&fields=files(id,name)&orderBy=modifiedTime desc`, {
                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                });
                if (sRes.ok) {
                    const sData = await sRes.json();
                    if (sData.files && sData.files.length > 0) {
                        cachedDriveSyncFolderId = sData.files[0].id;
                        return cachedDriveSyncFolderId;
                    }
                }
                const cRes = await fetch('https://www.googleapis.com/drive/v3/files', {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${googleAccessToken.value}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        name: folderName,
                        mimeType: 'application/vnd.google-apps.folder'
                    })
                });
                if (cRes.ok) {
                    const cData = await cRes.json();
                    cachedDriveSyncFolderId = cData.id || '';
                    return cachedDriveSyncFolderId;
                }
            } catch (eFolder) {
                console.warn("⚠️ 建立/取得雲端同步資料夾異常:", eFolder);
            }
            return '';
        };

        // 整理雲端 sentinel_vault.db：確保唯一主檔歸檔於「台股戰情室_雲端同步」，多餘舊分身安全移至垃圾桶
        const organizeSentinelVaultInDrive = async (folderId, preferredFileId = '') => {
            if (!googleAccessToken.value) return preferredFileId || '';
            try {
                const q = encodeURIComponent("name='sentinel_vault.db' and trashed=false");
                const sRes = await fetch(`https://www.googleapis.com/drive/v3/files?spaces=drive&q=${q}&fields=files(id,name,parents,modifiedTime)&orderBy=modifiedTime desc`, {
                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                });
                if (!sRes.ok) return preferredFileId || '';
                const sData = await sRes.json();
                const files = Array.isArray(sData.files) ? sData.files : [];
                if (files.length === 0) return '';

                const primary = (preferredFileId && files.find(f => f.id === preferredFileId)) || files[0];
                // 若主檔尚未在目標資料夾內，自動搬家歸檔
                if (folderId) {
                    const curParents = Array.isArray(primary.parents) ? primary.parents : [];
                    if (!curParents.includes(folderId)) {
                        const removeStr = curParents.join(',');
                        const moveUrl = `https://www.googleapis.com/drive/v3/files/${primary.id}?addParents=${encodeURIComponent(folderId)}` + (removeStr ? `&removeParents=${encodeURIComponent(removeStr)}` : '');
                        await fetch(moveUrl, {
                            method: 'PATCH',
                            headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                        }).catch(() => {});
                    }
                }
                // 將其餘重複的舊 sentinel_vault.db 分身安全移至垃圾桶 (不永久刪除)
                for (const f of files) {
                    if (f.id !== primary.id) {
                        await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}`, {
                            method: 'PATCH',
                            headers: {
                                Authorization: `Bearer ${googleAccessToken.value}`,
                                'Content-Type': 'application/json'
                            },
                            body: JSON.stringify({ trashed: true })
                        }).catch(() => {});
                    }
                }
                return primary.id;
            } catch (eOrg) {
                console.warn("⚠️ 整理雲端 sentinel_vault.db 異常:", eOrg);
                return preferredFileId || '';
            }
        };

        // 上傳 buffer 到 Google Drive
        const uploadBufferToGoogleDrive = async (u8Buffer) => {
            if (!googleAccessToken.value) {
                handleGoogleLogin();
                return false;
            }
            const blob = new Blob([u8Buffer], { type: 'application/x-sqlite3' });
            const now = new Date();
            const pad = (n) => String(n).padStart(2, '0');
            const nowStr = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

            // 即時由最新資料庫中統計真實筆數
            let tCount = 0, mCount = 0, gCount = 0;
            if (dbInstance) {
                try { tCount = dbInstance.exec("SELECT COUNT(*) FROM trade_log")[0]?.values[0][0] || 0; } catch (e) {}
                try { mCount = dbInstance.exec("SELECT COUNT(*) FROM my_stock")[0]?.values[0][0] || 0; } catch (e) {}
                try { gCount = dbInstance.exec("SELECT COUNT(*) FROM gem_strategy")[0]?.values[0][0] || 0; } catch (e) {}
            } else {
                tCount = localDbStats.value.tradeLogCount;
                mCount = localDbStats.value.myStockCount;
                gCount = localDbStats.value.gemStrategyCount;
            }

            localDbStats.value = {
                lastModified: nowStr,
                tradeLogCount: tCount,
                myStockCount: mCount,
                gemStrategyCount: gCount
            };

            const metaObj = {
                device: 'PWA-Mobile',
                last_sync_time: nowStr,
                stats: {
                    trade_log_count: tCount,
                    my_stock_count: mCount,
                    gem_strategy_count: gCount,
                    last_modified: nowStr
                }
            };

            const syncFolderId = await ensureDriveSyncFolder();
            const targetFileId = await organizeSentinelVaultInDrive(syncFolderId, cloudDbStats.value.fileId || '');

            const metadata = {
                name: 'sentinel_vault.db',
                mimeType: 'application/x-sqlite3',
                description: JSON.stringify(metaObj)
            };
            if (!targetFileId && syncFolderId) {
                metadata.parents = [syncFolderId];
            }

            const form = new FormData();
            form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
            form.append('file', blob);

            let uploadUrl = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
            let method = 'POST';

            if (targetFileId) {
                cloudDbStats.value.fileId = targetFileId;
                uploadUrl = `https://www.googleapis.com/upload/drive/v3/files/${targetFileId}?uploadType=multipart`;
                method = 'PATCH';
            }

            const upRes = await fetch(uploadUrl, {
                method: method,
                headers: { Authorization: `Bearer ${googleAccessToken.value}` },
                body: form
            });

            if (upRes.ok) {
                const upData = await upRes.json();
                cloudDbStats.value.fileId = upData.id;
                cloudDbStats.value.lastModified = nowStr;
                cloudDbStats.value.tradeLogCount = tCount;
                cloudDbStats.value.myStockCount = mCount;
                cloudDbStats.value.gemStrategyCount = gCount;
                localStorage.setItem('sentinel_drive_file_id', upData.id);
                googleUser.value.lastSyncTime = nowStr;
                localStorage.setItem('sentinel_last_sync_time', nowStr);

                markAsSynced();
                return true;
            } else {
                throw new Error(`Google Drive API 上傳失敗 (HTTP ${upRes.status})`);
            }
        };

        // 💎 全通路共用單筆戰報解析與寫入 SQLite helper (onlyIfNewer=true 時僅當雲端時間戳嚴格大於本機才覆蓋)
        const upsertBatchReportRowToDb = (targetDb, rep, onlyIfNewer = false) => {
            if (!targetDb || !rep || !rep.code) return null;
            const rCode = String(rep.code).padStart(4, '0');
            const rBroker = rep.broker || '關注';
            const rTime = String(rep.recordTime || (getNowDateTimeStr() + ':00')).trim();

            if (onlyIfNewer) {
                try {
                    const existRes = targetDb.exec(
                        "SELECT 記錄時間 FROM gem_strategy WHERE 股票代號 = ? AND 證券商 = ? LIMIT 1",
                        [rCode, rBroker]
                    );
                    if (existRes.length > 0 && existRes[0].values.length > 0) {
                        const localTime = String(existRes[0].values[0][0] || '').trim();
                        if (localTime && rTime && localTime >= rTime) {
                            return null;
                        }
                    }
                } catch (eCheckTime) {}
            }

            // 🛡️ 雙重保險自癒：如果 rep.raw 存在，透過 parseReportText 重新提取精確點位與總結
            let finalRaw = rep.raw || '';
            let finalSummary = rep.summary || '';
            let finalBuyLow = rep.buyLow || 0;
            let finalBuyHigh = rep.buyHigh || 0;
            let finalDefense = rep.defense || 0;
            let finalTargetLow = rep.targetLow || 0;
            let finalTargetHigh = rep.targetHigh || 0;

            if (finalRaw) {
                const selfHealed = parseReportText(finalRaw);
                if (selfHealed) {
                    if (selfHealed.summary) finalSummary = selfHealed.summary;
                    if (selfHealed.buyLow !== null && selfHealed.buyLow !== undefined) finalBuyLow = selfHealed.buyLow;
                    if (selfHealed.buyHigh !== null && selfHealed.buyHigh !== undefined) finalBuyHigh = selfHealed.buyHigh;
                    if (selfHealed.defense !== null && selfHealed.defense !== undefined) finalDefense = selfHealed.defense;
                    if (selfHealed.targetLow !== null && selfHealed.targetLow !== undefined) finalTargetLow = selfHealed.targetLow;
                    if (selfHealed.targetHigh !== null && selfHealed.targetHigh !== undefined) finalTargetHigh = selfHealed.targetHigh;
                }
            }

            // 🛡️ 關鍵防護：先安全清除該股票在該券商帳戶的舊戰報，再寫入新戰報，落實 (股票代號, 證券商) 獨立坑位
            try {
                targetDb.run("DELETE FROM gem_strategy WHERE 股票代號 = ? AND 證券商 = ?", [rCode, rBroker]);
            } catch (eClean) {
                try { targetDb.run("DELETE FROM gem_strategy WHERE 股票代號 = ?", [rCode]); } catch (eFallbackClean) {}
            }

            targetDb.run(
                "INSERT OR REPLACE INTO gem_strategy (股票代號, 證券商, 記錄時間, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [rCode, rBroker, rTime, finalRaw, finalBuyLow, finalBuyHigh, finalDefense, finalTargetLow, finalTargetHigh, finalSummary]
            );

            return {
                code: rCode,
                broker: rBroker,
                recordTime: rTime,
                raw: finalRaw,
                summary: finalSummary,
                buyLow: finalBuyLow,
                buyHigh: finalBuyHigh,
                defense: finalDefense,
                targetLow: finalTargetLow,
                targetHigh: finalTargetHigh
            };
        };

        // ⚡ 零閃爍即時更新前端 stockList 戰報欄位與時效紅綠燈
        const applyBatchReportsToStockList = (mergedRows) => {
            if (!Array.isArray(mergedRows) || mergedRows.length === 0 || !Array.isArray(stockList.value)) return;
            const latestMarketTradingDay = (marketSyncMeta.value && marketSyncMeta.value.marketDate)
                ? String(marketSyncMeta.value.marketDate).replace(/\D/g, '').slice(0, 8)
                : '';

            const formatReportDt = (dStr) => {
                if (!dStr) return '最新';
                const clean = String(dStr).trim().replace(/-/g, '/');
                if (clean.length >= 16) return clean.slice(0, 16);
                if (clean.length >= 10) return clean.slice(0, 10);
                return clean;
            };

            mergedRows.forEach(item => {
                stockList.value.forEach(s => {
                    if (!s || !s.code) return;
                    const sCodePad = String(s.code).trim().padStart(4, '0');
                    const sBroker = String(s.broker || '關注').trim();
                    if (sCodePad !== item.code) return;
                    if (sBroker !== item.broker && item.broker !== '關注') return;

                    const bL = item.buyLow ? String(item.buyLow).trim() : '';
                    const bH = item.buyHigh ? String(item.buyHigh).trim() : '';
                    const tL = item.targetLow ? String(item.targetLow).trim() : '';
                    const tH = item.targetHigh ? String(item.targetHigh).trim() : '';

                    s.buyLow = bL;
                    s.buyHigh = bH;
                    s.targetLow = tL;
                    s.targetHigh = tH;
                    s.buyPriceTarget = bH || (s.costPrice ? String(s.costPrice) : '---');
                    s.sellPriceTarget = tL || '---';
                    s.buySuggestionText = (bL && bH) ? `${bL} ~ ${bH}` : (bH ? `< ${bH}` : (s.costPrice ? `< ${s.costPrice}` : '---'));
                    s.sellSuggestionText = (tL && tH) ? `${tL} ~ ${tH}` : (tL ? `> ${tL}` : '---');
                    s.buyRange = (bL && bH) ? `${bL} - ${bH}` : '---';
                    s.defensePrice = item.defense ? String(item.defense) : '---';
                    s.targetRange = (tL && tH) ? `${tL} - ${tH}` : '---';
                    s.summaryText = item.summary || item.raw || s.summaryText;
                    s.fullStrategyContent = item.raw || item.summary || s.fullStrategyContent;
                    s.reportRawTime = item.recordTime;
                    s.reportDate = formatReportDt(item.recordTime);

                    const hasActual = Boolean((item.raw && item.raw.trim()) || (bH && bH !== '---') || (tL && tL !== '---'));
                    const level = computeReportFreshnessLevel(item.recordTime, hasActual, latestMarketTradingDay);
                    s.reportFreshnessLevel = level;
                    s.isReportFresh = (level === 'green');
                });
            });
        };

        // 🌐 自動靜默讀取並合流雲端個股戰報至地端 SQLite (免等一鍵合流；Drive API 優先 + 向下相容舊版 GAS；不提前刪檔防多裝置互搶)
        let isAutoMergingStockReports = false;
        const autoFetchAndMergeCloudStockReports = async (silent = true) => {
            if (isAutoMergingStockReports || !dbInstance) return 0;
            isAutoMergingStockReports = true;
            let mergedCount = 0;

            try {
                let bReports = null;

                // 通道 1：優先走 Google Drive API (舊版 GAS 使用者只要有登入 Drive 即可直接享用)
                if (googleAccessToken.value) {
                    try {
                        const batchSearchUrl = `https://www.googleapis.com/drive/v3/files?q=name='gem_strategy_batch.json' and trashed=false&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime)`;
                        const batchSearchRes = await fetch(batchSearchUrl, {
                            headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                        });
                        if (batchSearchRes.ok) {
                            const batchData = await batchSearchRes.json();
                            if (batchData.files && batchData.files.length > 0) {
                                const bContentRes = await fetch(`https://www.googleapis.com/drive/v3/files/${batchData.files[0].id}?alt=media`, {
                                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                                });
                                if (bContentRes.ok) {
                                    const parsed = await bContentRes.json();
                                    if (Array.isArray(parsed)) bReports = parsed;
                                }
                            }
                        }
                    } catch (eDrive) {}
                }

                // 通道 2：無 Drive Token 或未取得時，走個人 GAS 備援 (嚴格判別陣列格式，遇到舊版 GAS 回傳狀態物件則靜默略過)
                if (!Array.isArray(bReports)) {
                    const gas = extractGasBaseUrl(geminiGasUrl.value);
                    if (gas) {
                        try {
                            const sep = gas.includes('?') ? '&' : '?';
                            const gRes = await fetch(`${gas}${sep}action=get_batch_reports`);
                            if (gRes.ok) {
                                const parsed = await gRes.json();
                                if (Array.isArray(parsed)) {
                                    bReports = parsed;
                                } else if (parsed && Array.isArray(parsed.reports)) {
                                    bReports = parsed.reports;
                                }
                                // 若為舊版 GAS 回傳 { ok: true, data: { status: "ready" } } 等非陣列格式，靜默略過以確保 100% 向下相容
                            }
                        } catch (eGas) {}
                    }
                }

                if (Array.isArray(bReports) && bReports.length > 0) {
                    const newlyMergedRows = [];
                    bReports.forEach(rep => {
                        const resRow = upsertBatchReportRowToDb(dbInstance, rep, true);
                        if (resRow) {
                            newlyMergedRows.push(resRow);
                            mergedCount++;
                        }
                    });

                    if (mergedCount > 0) {
                        await saveDbToIndexedDb();
                        updateLocalDbStats();
                        applyBatchReportsToStockList(newlyMergedRows);
                        console.log(`💎 [個股自動合流] 已靜默寫入 ${mergedCount} 筆最新雲端個股戰報至本機 SQLite！`);
                        if (!silent) {
                            showToast(`💎 已自動同步 ${mergedCount} 檔最新個股戰報至本機！`, 3000);
                        }
                    }
                }
            } catch (err) {
                console.warn("autoFetchAndMergeCloudStockReports 例外 (已安全忽略):", err);
            } finally {
                isAutoMergingStockReports = false;
            }
            return mergedCount;
        };

        // 💎 全通路共用：合流 Google Drive 上由 GAS 背景產出之個股批次戰報 (gem_strategy_batch.json) 與全域專題戰報 (sentinel_topic_reports.json)
        const mergeCloudGasBatchIntoDb = async (targetDb) => {
            let batchMergedCount = 0;
            let topicsMergedCount = 0;
            if (!targetDb || !googleAccessToken.value) return { batchMergedCount, topicsMergedCount };

            try {
                // 1. 檢查並合流個股批次戰報 (gem_strategy_batch.json，按 modifiedTime 降冪取最新)
                const batchSearchUrl = `https://www.googleapis.com/drive/v3/files?q=name='gem_strategy_batch.json' and trashed=false&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime)`;
                const batchSearchRes = await fetch(batchSearchUrl, {
                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                });
                if (batchSearchRes.ok) {
                    const batchData = await batchSearchRes.json();
                    if (batchData.files && batchData.files.length > 0) {
                        for (const bFile of batchData.files) {
                            try {
                                const bContentRes = await fetch(`https://www.googleapis.com/drive/v3/files/${bFile.id}?alt=media`, {
                                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                                });
                                if (bContentRes.ok) {
                                    const bReports = await bContentRes.json();
                                    if (Array.isArray(bReports) && bReports.length > 0) {
                                        bReports.forEach(rep => {
                                            if (upsertBatchReportRowToDb(targetDb, rep, false)) {
                                                batchMergedCount++;
                                            }
                                        });
                                    }
                                }
                                // 每個已收割暫存檔安全刪除
                                await fetch(`https://www.googleapis.com/drive/v3/files/${bFile.id}`, {
                                    method: 'DELETE',
                                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                                }).catch(() => {});
                            } catch (eF) {
                                console.warn("處理單一戰報暫存檔例外:", eF);
                            }
                        }
                        if (batchMergedCount > 0) {
                            recordGeminiUsage('gemini-3.5-flash-lite', batchMergedCount);
                            console.log(`💎 [雲端戰報合流] 已成功合流 ${batchMergedCount} 筆由 GAS 背景產出之最新戰報並累加用量！`);
                        }
                    }
                }

                // 2. 檢查並合流全域市場專題戰報 (sentinel_topic_reports.json)，並確保寫回 targetDb 之 db_meta
                try {
                    if (typeof fetchCloudTopicReports === 'function') {
                        const prevDb = dbInstance;
                        dbInstance = targetDb;
                        try {
                            topicsMergedCount = (await fetchCloudTopicReports(true)) || 0;
                        } finally {
                            dbInstance = prevDb;
                        }
                        TOPIC_REPORT_KEYS.forEach(t => {
                            const rep = topicReports.value[t];
                            if (rep && rep.content) {
                                writeTopicReportToDbPure(targetDb, t, rep.content, rep.time || '', rep.ts || Date.now());
                            }
                        });
                        console.log(`🌐 [雲端專題合流] 已同步全域專題最新推導戰報 (${topicsMergedCount} 項) 並寫入 SQLite！`);
                    }
                } catch (eTopicsSync) {
                    console.warn("全域專題合流例外:", eTopicsSync);
                }

                // 3. 徹底閉環清理：合流完成後刪除狀態檔 gem_batch_status.json 與佇列檔 gem_batch_queue.json，並重置本機狀態為閒置
                try {
                    const statusSearchUrl = `https://www.googleapis.com/drive/v3/files?q=(name='gem_batch_status.json' or name='gem_batch_queue.json') and trashed=false&fields=files(id,name)`;
                    const sSearchRes = await fetch(statusSearchUrl, { headers: { Authorization: `Bearer ${googleAccessToken.value}` } });
                    if (sSearchRes.ok) {
                        const sData = await sSearchRes.json();
                        if (sData.files && sData.files.length > 0) {
                            for (const sf of sData.files) {
                                await fetch(`https://www.googleapis.com/drive/v3/files/${sf.id}`, {
                                    method: 'DELETE',
                                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                                }).catch(() => {});
                            }
                        }
                    }
                } catch (eStatusDel) {}
                cloudBatchStatus.value = null;
            } catch (eBatch) {
                console.warn("合流 GAS 背景戰報警告:", eBatch);
            }

            return { batchMergedCount, topicsMergedCount };
        };

        // 🤝 1. 核心升級：全量二進位資料庫鏡像同步引擎 (以雲端完整 DB 為基底，全量保留現價、指標、字典與特別關注)
        const executeTwoWaySync = async (isManual = true) => {
            if (!googleAccessToken.value) {
                handleGoogleLogin();
                return;
            }

            syncStatus.value.loading = true;
            syncStatus.value.percent = 48;
            syncStatus.value.message = '正在連線 Google 雲端中樞...';

            try {
                const searchUrl = `https://www.googleapis.com/drive/v3/files?q=name='sentinel_vault.db' and trashed=false&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime,size,description)`;
                const searchRes = await fetch(searchUrl, {
                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                });
                const searchData = await searchRes.json();

                if (!searchData.files || searchData.files.length === 0) {
                    const curEmail = (googleUser.value.email || '').trim().toLowerCase();
                    // 🛡️ 防呆第二關：雲端尚無主檔（全新帳號），必須確保本機記憶體 DB 擁有者簽章與當前帳號完全一致，否則強制重置為空白資料庫
                    if (!dbInstance || getDbOwnerEmail(dbInstance) !== curEmail) {
                        resetMemorySandboxState();
                        await ensureLocalDatabaseInitialized('全新帳號雲端初始化');
                    }
                    syncStatus.value.message = '雲端尚無檔案，正在自動初始化並上傳建立雲端主檔...';
                    await uploadBufferToGoogleDrive(dbInstance.export());
                    updateLocalDbStats();
                    await fetchCloudDbStats();

                    const brainDate = marketSyncMeta.value.marketDate ? `${marketSyncMeta.value.marketDate} 盤後` : '未同步';
                    const brainTotal = marketSyncMeta.value.totalStocks ? `${marketSyncMeta.value.totalStocks} 檔` : '---';
                    const brainGenTime = marketSyncMeta.value.cloudGeneratedAt || '---';

                    alert(`✨ 全新帳號雲端主檔建立成功！\n\n👤 個人雲端帳本：\n已在您的 Google Drive 自動初始化建立 sentinel_vault.db 主檔。\n• 交易紀錄：${localDbStats.value.tradeLogCount} 筆\n• 自選名冊：${localDbStats.value.myStockCount} 檔\n• 策略庫：${localDbStats.value.gemStrategyCount} 筆\n您現在可以直接新增交易、關注個股與匯入戰報！\n\n🧠 雲端行情大腦：\n• 行情日期：${brainDate} (${brainTotal})\n• 大腦產出：${brainGenTime}`);
                    return;
                }

                const targetFile = searchData.files[0];
                cloudDbStats.value.fileId = targetFile.id;
                syncStatus.value.percent = 62;
                syncStatus.value.message = '正在下載雲端完整資料庫主檔...';

                const fileRes = await fetch(`https://www.googleapis.com/drive/v3/files/${targetFile.id}?alt=media`, {
                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                });
                if (!fileRes.ok) throw new Error("下載雲端資料庫主檔失敗 (HTTP " + fileRes.status + ")");

                const cloudBuf = await fileRes.arrayBuffer();

                if (!SQL_ENGINE) {
                    SQL_ENGINE = await initSqlJs({ locateFile: file => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.8.0/${file}` });
                }

                const cloudDb = new SQL_ENGINE.Database(new Uint8Array(cloudBuf));
                if (googleUser.value.email) {
                    setDbOwnerEmail(cloudDb, googleUser.value.email);
                }

                if (!dbInstance) {
                    // 本地無 DB，先採用雲端完整庫，再立即合流 Google Drive 上剛完成的 GAS 批次戰報與全域專題！
                    dbInstance = cloudDb;
                    const { batchMergedCount, topicsMergedCount } = await mergeCloudGasBatchIntoDb(dbInstance);
                    migrateMobileDatabase(dbInstance);
                    await saveDbToIndexedDb();
                    const stampedBuf = dbInstance.export();
                    await loadDatabaseFromArrayBuffer(stampedBuf.buffer, '雲端資料庫');
                    if (batchMergedCount > 0 || topicsMergedCount > 0) {
                        await uploadBufferToGoogleDrive(stampedBuf);
                    }
                    updateLocalDbStats();
                    await fetchCloudDbStats();
                    markAsSynced();

                    const brainDate = marketSyncMeta.value.marketDate ? `${marketSyncMeta.value.marketDate} 盤後` : '未同步';
                    const brainTotal = marketSyncMeta.value.totalStocks ? `${marketSyncMeta.value.totalStocks} 檔` : '---';
                    const brainGenTime = marketSyncMeta.value.cloudGeneratedAt || '---';
                    const mergeParts = [];
                    if (batchMergedCount > 0) mergeParts.push(`個股 ${batchMergedCount} 檔`);
                    if (topicsMergedCount > 0) mergeParts.push(`全域 ${topicsMergedCount} 項`);
                    const mergeTag = mergeParts.length > 0 ? ` (含合流 ${mergeParts.join(' + ')})` : '';

                    if (isManual) {
                        alert(`✅ 雲端資料庫已成功鏡像同步至手機！\n\n👤 個人雲端帳本：\n• 交易紀錄：${localDbStats.value.tradeLogCount} 筆\n• 自選名冊：${localDbStats.value.myStockCount} 檔\n• 策略庫：${localDbStats.value.gemStrategyCount} 筆${mergeTag}\n兩端資料庫已 100% 鏡像對齊。\n\n🧠 雲端行情大腦：\n• 行情日期：${brainDate} (${brainTotal})\n• 大腦產出：${brainGenTime}`);
                    } else {
                        showToast(`☁️ 雲端帳本已鏡像對齊至本機 (${localDbStats.value.tradeLogCount} 筆交易)${mergeTag}`, 3000);
                    }
                    return;
                }

                // 🎯【核心升級：全量二進位鏡像合流 (以雲端完整 DB 為基底，全量保留現價/指標/字典)】
                syncStatus.value.percent = 76;
                syncStatus.value.message = '正在比對雲端帳本與雙向合流...';

                // 🛡️ 合流前再次確認本機 dbInstance 擁有者簽章與當前帳號相符，若不符則不將舊快取混入雲端
                const activeOwner = (googleUser.value.email || '').trim().toLowerCase();
                const localOwner = getDbOwnerEmail(dbInstance);
                if (localOwner && activeOwner && localOwner !== activeOwner) {
                    console.warn(`🛡️ [跨帳號防呆攔截] 本機 DB 簽章 (${localOwner}) 與當前帳號 (${activeOwner}) 不符，放棄本地合流直接採用雲端主檔`);
                    dbInstance.close();
                    dbInstance = cloudDb;
                    await saveDbToIndexedDb();
                    const cleanBuf = dbInstance.export();
                    await loadDatabaseFromArrayBuffer(cleanBuf.buffer, '雲端資料庫');
                    updateLocalDbStats();
                    await fetchCloudDbStats();
                    markAsSynced();
                    return;
                }

                // 0. 確保 deleted_records 與 my_stock 資料表結構完整
                migrateMobileDatabase(dbInstance);
                migrateMobileDatabase(cloudDb);

                // 0.1 合流自訂證券商清單 (db_meta.custom_brokers - 本機當前清單優先，若本機尚未設定則繼承雲端)
                try {
                    const lBrokers = readCustomBrokersFromDbPure(dbInstance);
                    const cBrokers = readCustomBrokersFromDbPure(cloudDb);
                    const lsBrokers = readCustomBrokersFromLocalStorage();
                    const finalBrokers = Array.from(new Set(
                        (customBrokersList.value && customBrokersList.value.length > 0)
                            ? customBrokersList.value
                            : (lsBrokers.length > 0 ? lsBrokers : (lBrokers.length > 0 ? lBrokers : cBrokers))
                    )).filter(x => x && x !== '關注');
                    customBrokersList.value = finalBrokers;
                    writeCustomBrokersToLocalStorage(finalBrokers);
                    cloudDb.run("CREATE TABLE IF NOT EXISTS db_meta (key TEXT PRIMARY KEY, value TEXT)");
                    cloudDb.run("INSERT OR REPLACE INTO db_meta (key, value) VALUES ('custom_brokers', ?)", [JSON.stringify(finalBrokers)]);
                } catch (e) {}

                // 0.2 合流 Gemini AI 設定 (db_meta.gemini_api_key / gemini_model / gemini_gas_url - 跨設備雙向對齊)
                try {
                    const lGemini = readGeminiSettingsFromDbPure(dbInstance);
                    const cGemini = readGeminiSettingsFromDbPure(cloudDb);
                    const lsKey = (geminiApiKey.value || localStorage.getItem('sentinel_gemini_api_key') || '').trim();
                    const lsModel = (geminiModelSelection.value || localStorage.getItem('sentinel_gemini_model') || '').trim();
                    const lsGas = (geminiGasUrl.value || localStorage.getItem('sentinel_gemini_gas_url') || '').trim();

                    // 1. 金鑰決策：若本地有 Key 優先，若本地無 Key 則繼承雲端 Key
                    const finalKey = lsKey || lGemini.apiKey || cGemini.apiKey || '';
                    if (finalKey) {
                        geminiApiKey.value = finalKey;
                        localStorage.setItem('sentinel_gemini_api_key', finalKey);
                        writeGeminiSettingsToDbPure(cloudDb, finalKey, null, null);
                        writeGeminiSettingsToDbPure(dbInstance, finalKey, null, null);
                    }

                    // 2. 偏好模型決策：若本地有選取優先，若無則繼承雲端模型
                    const finalModel = lsModel || lGemini.model || cGemini.model || 'gemini-3.8-flash';
                    if (finalModel) {
                        geminiModelSelection.value = finalModel;
                        localStorage.setItem('sentinel_gemini_model', finalModel);
                        writeGeminiSettingsToDbPure(cloudDb, null, finalModel, null);
                        writeGeminiSettingsToDbPure(dbInstance, null, finalModel, null);
                    }

                    // 3. 個人 GAS 網址決策：自動清洗防呆 + 雙向對齊 (支援跨設備無縫漫遊)
                    const rawGas = lsGas || lGemini.gasUrl || cGemini.gasUrl || '';
                    const finalGas = sanitizeGasUrl(rawGas);
                    if (finalGas) {
                        geminiGasUrl.value = finalGas;
                        localStorage.setItem('sentinel_gemini_gas_url', finalGas);
                        writeGeminiSettingsToDbPure(cloudDb, null, null, finalGas);
                        writeGeminiSettingsToDbPure(dbInstance, null, null, finalGas);
                        console.log("💎 雙向合流 GAS 網址完成:", finalGas);
                    }
                } catch (eGemSync) {
                    console.warn("雙向合流 Gemini 設定警告:", eGemSync);
                }

                // 0.25 合流全域大勢四大專題戰報 (db_meta.topic_report_* - 本機DB / 雲端DB / 記憶體 三方比對 14碼時間戳最新勝出)
                try {
                    const lTopics = readTopicReportsFromDbPure(dbInstance);
                    const cTopics = readTopicReportsFromDbPure(cloudDb);
                    TOPIC_REPORT_KEYS.forEach(t => {
                        const candidates = [topicReports.value[t], lTopics[t], cTopics[t]].filter(x => x && x.content);
                        if (candidates.length === 0) return;
                        candidates.sort((a, b) => {
                            const da = normTopicTime14(a.time);
                            const db = normTopicTime14(b.time);
                            if (da !== db) return db.localeCompare(da);
                            return (Number(b.ts) || 0) - (Number(a.ts) || 0);
                        });
                        const winTopic = candidates[0];
                        if (winTopic && winTopic.content) {
                            topicReports.value[t] = { ...winTopic };
                            localStorage.setItem(`sentinel_topic_${t}_content`, winTopic.content);
                            localStorage.setItem(`sentinel_topic_${t}_time`, winTopic.time || '');
                            localStorage.setItem(`sentinel_topic_${t}_ts`, String(winTopic.ts || ''));
                            writeTopicReportToDbPure(cloudDb, t, winTopic.content, winTopic.time, winTopic.ts);
                            writeTopicReportToDbPure(dbInstance, t, winTopic.content, winTopic.time, winTopic.ts);
                        }
                    });
                } catch (eSyncTopics) {
                    console.warn("合流專題戰報異常:", eSyncTopics);
                }

                // 0.26 合流個人投資原則與帳戶設定 (db_meta.portfolio_profile_* - 時間戳最新者勝出，支援跨設備漫遊)
                try {
                    const lProf = readPortfolioProfileFromDbPure(dbInstance);
                    const cProf = readPortfolioProfileFromDbPure(cloudDb);
                    const mProf = portfolioProfile.value;
                    const profCandidates = [mProf, lProf, cProf].filter(p => p && (p.monthlyBudget || p.targetReturnRule || p.customNotes || p.updatedAt > 0));
                    if (profCandidates.length > 0) {
                        profCandidates.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
                        const winProf = profCandidates[0];
                        portfolioProfile.value = { ...winProf };
                        localStorage.setItem('sentinel_portfolio_profile_json', JSON.stringify(winProf));
                        writePortfolioProfileToDbPure(cloudDb, winProf);
                        writePortfolioProfileToDbPure(dbInstance, winProf);
                    }
                } catch (eSyncProf) {
                    console.warn("合流個人投資原則警告:", eSyncProf);
                }

                // 0.27 合流全域專題關注議題 (db_meta.topic_interests_* - 時間戳最新者勝出，支援跨設備漫遊)
                try {
                    const lInt = readTopicInterestsFromDbPure(dbInstance);
                    const cInt = readTopicInterestsFromDbPure(cloudDb);
                    const mInt = topicInterests.value;
                    const intCandidates = [mInt, lInt, cInt].filter(x => x && (x.updatedAt > 0 || TOPIC_INTEREST_SCOPES.some(sc => x[sc] && (x[sc].keywords || x[sc].focusNotes))));
                    if (intCandidates.length > 0) {
                        intCandidates.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
                        const winInt = normalizeTopicInterestsObj(intCandidates[0]);
                        topicInterests.value = winInt;
                        localStorage.setItem('sentinel_topic_interests_json', JSON.stringify(winInt));
                        writeTopicInterestsToDbPure(cloudDb, winInt);
                        writeTopicInterestsToDbPure(dbInstance, winInt);
                    }
                } catch (eSyncInt) {
                    console.warn("合流全域專題關注議題警告:", eSyncInt);
                }

                // 0.3 合流預設起始首頁 (db_meta.default_start_tab - 跨設備雙向對齊，時間最新優先)
                try {
                    const lTab = readDefaultStartTabFromDbPure(dbInstance);
                    const cTab = readDefaultStartTabFromDbPure(cloudDb);
                    const lsTab = localStorage.getItem('sentinel_default_tab') || '';

                    let lTime = 0, cTime = 0;
                    try {
                        const lRes = dbInstance.exec("SELECT value FROM db_meta WHERE key = 'default_start_tab_time'");
                        if (lRes.length > 0) lTime = Number(lRes[0].values[0][0]) || 0;
                    } catch (e) {}
                    try {
                        const cRes = cloudDb.exec("SELECT value FROM db_meta WHERE key = 'default_start_tab_time'");
                        if (cRes.length > 0) cTime = Number(cRes[0].values[0][0]) || 0;
                    } catch (e) {}
                    const lsTime = Number(localStorage.getItem('sentinel_default_tab_time') || 0);

                    let finalTab = 'dashboard';
                    let finalTime = Math.max(lTime, cTime, lsTime, Date.now());

                    if (cTime > lTime && cTab) {
                        finalTab = cTab;
                        finalTime = cTime;
                    } else if (lTab) {
                        finalTab = lTab;
                        finalTime = lTime || finalTime;
                    } else if (cTab) {
                        finalTab = cTab;
                        finalTime = cTime;
                    } else if (lsTab && ['macro', 'dashboard', 'stocks'].includes(lsTab)) {
                        finalTab = lsTab;
                        finalTime = lsTime || finalTime;
                    }

                    if (finalTab) {
                        defaultStartTab.value = finalTab;
                        localStorage.setItem('sentinel_default_tab', finalTab);
                        localStorage.setItem('sentinel_default_tab_time', String(finalTime));
                        writeDefaultStartTabToDbPure(cloudDb, finalTab, finalTime);
                        writeDefaultStartTabToDbPure(dbInstance, finalTab, finalTime);
                    }
                } catch (eTab) {
                    console.warn("合流預設首頁設定例外:", eTab);
                }

                // 合流墓碑至 cloudDb (保留 stock_created_at)
                try {
                    const localTombs = dbInstance.exec("SELECT table_name, unique_key, deleted_at, stock_created_at FROM deleted_records");
                    if (localTombs.length > 0 && localTombs[0].values) {
                        localTombs[0].values.forEach(t => {
                            const [tName, tUk, tDelAt, tStockCreated] = t;
                            cloudDb.run("INSERT OR REPLACE INTO deleted_records (table_name, unique_key, deleted_at, stock_created_at) VALUES (?, ?, ?, ?)", [tName, tUk, tDelAt, tStockCreated || '1970-01-01 00:00:00']);
                        });
                    }
                } catch (e) {
                    console.warn("合流本地墓碑至雲端失敗:", e);
                }

                // 提取全量墓碑與 stock_created_at 時間戳映射
                const deletedTradeKeys = new Set();
                const deletedStockKeys = new Set();
                const deletedStrategyKeys = new Set();
                const tombStockCreatedMap = {}; // uk -> stock_created_at

                try {
                    const dResT = cloudDb.exec("SELECT unique_key FROM deleted_records WHERE table_name = 'trade_log'");
                    if (dResT.length > 0) dResT[0].values.forEach(r => deletedTradeKeys.add(r[0]));
                    const dResS = cloudDb.exec("SELECT unique_key, stock_created_at FROM deleted_records WHERE table_name = 'my_stock'");
                    if (dResS.length > 0) dResS[0].values.forEach(r => {
                        const uk = r[0];
                        const scAt = r[1] || '1970-01-01 00:00:00';
                        deletedStockKeys.add(uk);
                        tombStockCreatedMap[uk] = scAt;
                    });
                    const dResG = cloudDb.exec("SELECT unique_key FROM deleted_records WHERE table_name = 'gem_strategy'");
                    if (dResG.length > 0) dResG[0].values.forEach(r => deletedStrategyKeys.add(r[0]));
                } catch (e) {}

                // 1. 清算 cloudDb 中的 trade_log 墓碑
                try {
                    const cLogs = cloudDb.exec("SELECT id, 股票代號, 證券商, 交易時間, 動作, 成交股數, 成交價 FROM trade_log");
                    if (cLogs.length > 0) {
                        cLogs[0].values.forEach(r => {
                            const [r_id, r_code, r_broker, r_date, r_action, r_shares, r_price] = r;
                            const uk = makeTradeUniqueKey(r_code, r_broker, r_date, r_action, r_shares, r_price);
                            if (deletedTradeKeys.has(uk)) {
                                cloudDb.run("DELETE FROM trade_log WHERE id = ?", [r_id]);
                            }
                        });
                    }
                } catch (e) {}

                // 2. 將本地 trade_log 增量注入 cloudDb (排除墓碑)
                let localTradesAdded = 0;
                try {
                    const lTrades = dbInstance.exec("SELECT 股票代號, 股票名稱, 動作, 成交股數, 成交價, 證券商, 交易時間, 特別關注 FROM trade_log");
                    if (lTrades.length > 0) {
                        lTrades[0].values.forEach(r => {
                            const [code, name, action, shares, price, broker, date, focus] = r;
                            const uk = makeTradeUniqueKey(code, broker, date, action, shares, price);
                            if (!deletedTradeKeys.has(uk)) {
                                const chk = cloudDb.exec(
                                    "SELECT id FROM trade_log WHERE 股票代號 = ? AND 證券商 = ? AND 交易時間 = ? AND 動作 = ? AND 成交股數 = ? AND 成交價 = ?",
                                    [code, broker, date, action, shares, price]
                                );
                                if (!chk.length || !chk[0].values.length) {
                                    cloudDb.run(
                                        "INSERT INTO trade_log (股票代號, 股票名稱, 動作, 成交股數, 成交價, 證券商, 交易時間, 特別關注) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                                        [code, name, action, shares, price, broker, date, focus || '否']
                                    );
                                    localTradesAdded++;
                                }
                            }
                        });
                    }
                } catch (e) {
                    console.warn("注入本地 trade_log 警告:", e);
                }

                // 3. 智慧合流 gem_strategy (清算墓碑 + 增量注入，支援股票代號 + 證券商)
                try {
                    // 確保 cloudDb 結構支援 證券商
                    try {
                        const cInfo = cloudDb.exec("PRAGMA table_info(gem_strategy)");
                        if (cInfo.length > 0 && cInfo[0].values && !cInfo[0].values.some(r => r[1] === '證券商')) {
                            cloudDb.run("ALTER TABLE gem_strategy ADD COLUMN 證券商 TEXT DEFAULT '關注'");
                        }
                    } catch (eCInfo) {}

                    // 預先收集雙方名冊中合法的 (股票代號|證券商) 集合，用於嚴格攔截孤兒戰報
                    const activeStockBrokerSet = new Set();
                    try {
                        const lM = dbInstance.exec("SELECT 股票代號, IFNULL(證券商, '關注') FROM my_stock");
                        if (lM.length > 0 && lM[0].values) {
                            lM[0].values.forEach(m => activeStockBrokerSet.add(`${m[0]}|${m[1]}`));
                        }
                        const cM = cloudDb.exec("SELECT 股票代號, IFNULL(證券商, '關注') FROM my_stock");
                        if (cM.length > 0 && cM[0].values) {
                            cM[0].values.forEach(m => activeStockBrokerSet.add(`${m[0]}|${m[1]}`));
                        }
                    } catch (eMSet) {}

                    let cStrat = [];
                    try {
                        cStrat = cloudDb.exec("SELECT rowid, 股票代號, 記錄時間, 證券商 FROM gem_strategy");
                    } catch (eC1) {
                        cStrat = cloudDb.exec("SELECT rowid, 股票代號, 記錄時間 FROM gem_strategy");
                    }
                    if (cStrat.length > 0) {
                        cStrat[0].values.forEach(r => {
                            const [r_id, r_code, r_time, r_broker] = r;
                            const bk = r_broker || '關注';
                            const uk = makeStrategyUniqueKey(r_code, r_time);
                            const fullUk1 = `${r_code}|${bk}|${r_time}`;
                            const fullUk2 = `${r_code}_${bk}_${r_time}`;
                            if (deletedStrategyKeys.has(uk) || deletedStrategyKeys.has(fullUk1) || deletedStrategyKeys.has(fullUk2)) {
                                cloudDb.run("DELETE FROM gem_strategy WHERE rowid = ?", [r_id]);
                                return;
                            }
                            // 🛡️ 雲端孤兒清理：若非 TOTAL 且雙方名冊皆無此股票，直接刪除
                            if (r_code !== 'TOTAL' && activeStockBrokerSet.size > 0 && !activeStockBrokerSet.has(`${r_code}|${bk}`)) {
                                cloudDb.run("DELETE FROM gem_strategy WHERE rowid = ?", [r_id]);
                            }
                        });
                    }
                    let lStrat = [];
                    try {
                        lStrat = dbInstance.exec("SELECT 股票代號, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結, 記錄時間, 證券商 FROM gem_strategy");
                    } catch (eL1) {
                        lStrat = dbInstance.exec("SELECT 股票代號, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結, 記錄時間 FROM gem_strategy");
                    }
                    if (lStrat.length > 0) {
                        lStrat[0].values.forEach(r => {
                            const [code, content, bLow, bHigh, defP, tLow, tHigh, sumText, rTime, broker] = r;
                            const bk = broker || '關注';
                            const uk = makeStrategyUniqueKey(code, rTime);
                            const fullUk1 = `${code}|${bk}|${rTime}`;
                            const fullUk2 = `${code}_${bk}_${rTime}`;
                            if (deletedStrategyKeys.has(uk) || deletedStrategyKeys.has(fullUk1) || deletedStrategyKeys.has(fullUk2)) {
                                return;
                            }

                            // 🛡️ 防線三：嚴格孤兒攔截！若非 TOTAL 且雙方名冊皆無此股票，嚴禁倒灌入雲端！
                            if (code !== 'TOTAL' && activeStockBrokerSet.size > 0 && !activeStockBrokerSet.has(`${code}|${bk}`)) {
                                return;
                            }

                            // 🛡️ 實體券商防護：若本地戰報為實體券商，確保順手清理雲端同代號殘留之「關注」戰報
                            if (bk !== '關注') {
                                try {
                                    cloudDb.run("DELETE FROM gem_strategy WHERE 股票代號 = ? AND IFNULL(證券商, '關注') = '關注'", [code]);
                                } catch (eDelWatch) {}
                            }

                            // 🛡️ 核心防倒灌：查詢雲端現存該 (股票代號, 證券商) 的最新戰報記錄時間
                            let existingCloudStrat = [];
                            try {
                                existingCloudStrat = cloudDb.exec(
                                    "SELECT 記錄時間 FROM gem_strategy WHERE 股票代號 = ? AND IFNULL(證券商, '關注') = ? ORDER BY 記錄時間 DESC",
                                    [code, bk]
                                );
                            } catch (eQ) {
                                existingCloudStrat = cloudDb.exec(
                                    "SELECT 記錄時間 FROM gem_strategy WHERE 股票代號 = ? ORDER BY 記錄時間 DESC",
                                    [code]
                                );
                            }

                            if (existingCloudStrat.length > 0 && existingCloudStrat[0].values && existingCloudStrat[0].values.length > 0) {
                                const cloudLatestTime = String(existingCloudStrat[0].values[0][0] || '');
                                // 若雲端已有較新或相同的戰報，嚴禁本地過期戰報反向覆蓋/倒灌！
                                if (cloudLatestTime >= rTime) {
                                    return;
                                }
                            }

                            // 本地戰報較新，先安全清理該個股該券商舊戰報，再寫入最新戰報
                            try {
                                cloudDb.run("DELETE FROM gem_strategy WHERE 股票代號 = ? AND IFNULL(證券商, '關注') = ?", [code, bk]);
                            } catch (eDelOld) {}

                            try {
                                cloudDb.run(
                                    "INSERT OR REPLACE INTO gem_strategy (股票代號, 證券商, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結, 記錄時間) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                                    [code, bk, content, bLow, bHigh, defP, tLow, tHigh, sumText, rTime]
                                );
                            } catch (eIns) {
                                cloudDb.run(
                                    "INSERT INTO gem_strategy (股票代號, 策略內容, 佈局下限, 佈局上限, 防守點, 目標下限, 目標上限, 戰情總結, 記錄時間) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                                    [code, content, bLow, bHigh, defP, tLow, tHigh, sumText, rTime]
                                );
                            }
                        });
                    }
                } catch (e) {
                    console.warn("合流 gem_strategy 警告:", e);
                }

                // 4. 智慧合流 my_stock (自選名冊與特別關注狀態對齊，採用時間戳墓碑判定演算法)
                try {
                    // 4.0 本地股票合流至 cloudDb：若 created_at > tomb.stock_created_at 視為新生個股除名墓碑
                    let lStocksAll = [];
                    try {
                        lStocksAll = dbInstance.exec("SELECT 股票代號, 股票名稱, 個股股數, 損平價, 證券商, 特別關注, created_at, IFNULL(focus_updated_at, '1970-01-01 00:00:00') FROM my_stock");
                    } catch (eLStocks) {
                        lStocksAll = dbInstance.exec("SELECT 股票代號, 股票名稱, 個股股數, 損平價, 證券商, 特別關注, created_at, '1970-01-01 00:00:00' FROM my_stock");
                    }
                    if (lStocksAll.length > 0 && lStocksAll[0].values) {
                        lStocksAll[0].values.forEach(r => {
                            const [code, name, shares, cost, broker, focus, createdAt, focusUpdatedAt] = r;
                            const uk = makeStockUniqueKey(code, broker);
                            const tombSc = tombStockCreatedMap[uk] || '1970-01-01 00:00:00';
                            const cAtStr = String(createdAt || '').trim() || '1970-01-01 00:00:00';

                            if (deletedStockKeys.has(uk)) {
                                if (cAtStr > tombSc) {
                                    // 🎯 新生個股：主動除名過期墓碑
                                    deletedStockKeys.delete(uk);
                                    delete tombStockCreatedMap[uk];
                                    try {
                                        cloudDb.run("DELETE FROM deleted_records WHERE table_name = 'my_stock' AND unique_key = ?", [uk]);
                                        dbInstance.run("DELETE FROM deleted_records WHERE table_name = 'my_stock' AND unique_key = ?", [uk]);
                                    } catch (e) {}
                                    cloudDb.run(
                                        "INSERT OR REPLACE INTO my_stock (股票代號, 股票名稱, 個股股數, 損平價, 證券商, 特別關注, created_at, focus_updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                                        [code, name, shares, cost, broker, focus || '否', cAtStr, focusUpdatedAt || '1970-01-01 00:00:00']
                                    );
                                }
                            } else {
                                cloudDb.run(
                                    "INSERT OR IGNORE INTO my_stock (股票代號, 股票名稱, 個股股數, 損平價, 證券商, 特別關注, created_at, focus_updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                                    [code, name, shares, cost, broker, focus || '否', cAtStr, focusUpdatedAt || '1970-01-01 00:00:00']
                                );
                            }
                        });
                    }

                    // 4.1 清算 cloudDb 中已刪除且無庫存的舊個股
                    const cStocks = cloudDb.exec("SELECT 股票代號, 證券商, 個股股數, created_at FROM my_stock");
                    if (cStocks.length > 0 && cStocks[0].values) {
                        cStocks[0].values.forEach(r => {
                            const [r_code, r_broker, r_shares, r_created] = r;
                            const uk = makeStockUniqueKey(r_code, r_broker);
                            const tombSc = tombStockCreatedMap[uk] || '1970-01-01 00:00:00';
                            const cAtStr = String(r_created || '').trim() || '1970-01-01 00:00:00';

                            if (deletedStockKeys.has(uk)) {
                                if (cAtStr > tombSc) {
                                    // 雲端新生個股，除名墓碑
                                    deletedStockKeys.delete(uk);
                                    delete tombStockCreatedMap[uk];
                                    try {
                                        cloudDb.run("DELETE FROM deleted_records WHERE table_name = 'my_stock' AND unique_key = ?", [uk]);
                                        dbInstance.run("DELETE FROM deleted_records WHERE table_name = 'my_stock' AND unique_key = ?", [uk]);
                                    } catch (e) {}
                                } else if (Number(r_shares || 0) <= 0) {
                                    cloudDb.run("DELETE FROM my_stock WHERE 股票代號 = ? AND 證券商 = ?", [r_code, r_broker]);
                                }
                            }
                        });
                    }

                    // 4.2 本地特別關注狀態更新至 cloudDb (以 focus_updated_at 時間戳決策：Last-Write-Wins)
                    if (lStocksAll.length > 0 && lStocksAll[0].values) {
                        lStocksAll[0].values.forEach(r => {
                            const [code, name, shares, cost, broker, focus, createdAt, focusUpdatedAt] = r;
                            const uk = makeStockUniqueKey(code, broker);
                            if (!deletedStockKeys.has(uk)) {
                                const lFocus = String(focus || '否').trim();
                                const lFocusTime = String(focusUpdatedAt || '1970-01-01 00:00:00').trim();

                                let cFocus = '否';
                                let cFocusTime = '1970-01-01 00:00:00';
                                try {
                                    const cr = cloudDb.exec("SELECT IFNULL(特別關注, '否'), IFNULL(focus_updated_at, '1970-01-01 00:00:00') FROM my_stock WHERE 股票代號 = ? AND 證券商 = ?", [code, broker]);
                                    if (cr.length > 0 && cr[0].values && cr[0].values[0]) {
                                        cFocus = String(cr[0].values[0][0] || '否').trim();
                                        cFocusTime = String(cr[0].values[0][1] || '1970-01-01 00:00:00').trim();
                                    }
                                } catch (eC) {}

                                // 🎯 核心時間戳比對 (Last-Write-Wins)：
                                // 若 本地時間戳 > 雲端時間戳，代表本設備有新設定/新取消，寫回雲端！
                                if (lFocusTime > cFocusTime) {
                                    cloudDb.run("UPDATE my_stock SET 特別關注 = ?, focus_updated_at = ? WHERE 股票代號 = ? AND 證券商 = ?", [lFocus, lFocusTime, code, broker]);
                                }
                            }
                        });
                    }
                } catch (e) {
                    console.warn("合流 my_stock 警告:", e);
                }

                // 5. 重新以合流後的 trade_log 滾算 cloudDb 庫存 (支援時間戳墓碑判定)
                try {
                    const allHoldRes = cloudDb.exec("SELECT DISTINCT 股票代號, 證券商, 股票名稱 FROM trade_log");
                    if (allHoldRes.length > 0 && allHoldRes[0].values) {
                        allHoldRes[0].values.forEach(r => {
                            const [code, broker, name] = r;
                            const tRows = cloudDb.exec("SELECT 動作, 成交股數, 成交價 FROM trade_log WHERE 股票代號 = ? AND 證券商 = ? ORDER BY 交易時間 ASC, id ASC", [code, broker]);
                            let curShares = 0;
                            let curCost = 0;
                            if (tRows.length > 0 && tRows[0].values) {
                                const res = calcHoldingSharesAndCostPure(tRows[0].values);
                                curShares = res.shares;
                                curCost = res.cost;
                            }
                            
                            const stockUk = makeStockUniqueKey(code, broker);
                            const tombSc = tombStockCreatedMap[stockUk] || '1970-01-01 00:00:00';
                            let curCreatedAt = '';
                            let existingFocus = '否';
                            let existingFocusTime = '1970-01-01 00:00:00';
                            try {
                                const cr = cloudDb.exec("SELECT created_at, 特別關注, IFNULL(focus_updated_at, '1970-01-01 00:00:00') FROM my_stock WHERE 股票代號 = ? AND 證券商 = ?", [code, broker]);
                                if (cr.length > 0 && cr[0].values && cr[0].values[0]) {
                                    curCreatedAt = String(cr[0].values[0][0] || '').trim();
                                    existingFocus = String(cr[0].values[0][1] || '否').trim();
                                    existingFocusTime = String(cr[0].values[0][2] || '1970-01-01 00:00:00').trim();
                                }
                            } catch (e) {}
                            if (!curCreatedAt) curCreatedAt = '1970-01-01 00:00:00';

                            const isNewborn = curCreatedAt > tombSc;
                            const isFocusWatch = (broker === '關注' || (existingFocus && existingFocus !== '否'));

                            if (curShares === 0) {
                                // 0 股且非自選關注，或已被墓碑刪除者：徹底刪除
                                if (!isFocusWatch || (deletedStockKeys.has(stockUk) && !isNewborn)) {
                                    cloudDb.run("DELETE FROM my_stock WHERE 股票代號 = ? AND 證券商 = ?", [code, broker]);
                                } else {
                                    cloudDb.run(
                                        "INSERT OR REPLACE INTO my_stock (股票代號, 股票名稱, 個股股數, 損平價, 證券商, 特別關注, created_at, focus_updated_at) VALUES (?, ?, 0, 0, ?, ?, ?, ?)",
                                        [code, name, broker, existingFocus, curCreatedAt, existingFocusTime]
                                    );
                                }
                            } else {
                                // 現役持股 (curShares > 0)
                                if (isNewborn && deletedStockKeys.has(stockUk)) {
                                    deletedStockKeys.delete(stockUk);
                                    delete tombStockCreatedMap[stockUk];
                                    try {
                                        cloudDb.run("DELETE FROM deleted_records WHERE table_name = 'my_stock' AND unique_key = ?", [stockUk]);
                                        dbInstance.run("DELETE FROM deleted_records WHERE table_name = 'my_stock' AND unique_key = ?", [stockUk]);
                                    } catch (e) {}
                                }
                                cloudDb.run(
                                    "INSERT OR REPLACE INTO my_stock (股票代號, 股票名稱, 個股股數, 損平價, 證券商, 特別關注, created_at, focus_updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                                    [code, name, curShares, curCost, broker, existingFocus, curCreatedAt, existingFocusTime]
                                );
                            }
                        });
                    }

                    // 6. 全量掃蕩清除歷史遺留的清倉幽靈 0 股 (非關注且未特別關注的 0 股)
                    try {
                        cloudDb.run("DELETE FROM my_stock WHERE (個股股數 <= 0 OR 個股股數 IS NULL) AND 證券商 != '關注' AND (特別關注 IS NULL OR 特別關注 = '否' OR 特別關注 = '')");
                    } catch (e) {}
                } catch (e) {
                    console.warn("滾算庫存警告:", e);
                }

                // 關閉本地舊庫，以 100% 完整之 cloudDb 作為全新本地實例！
                dbInstance.close();
                dbInstance = cloudDb;

                // 💎 5. 全通路共用：合流 Google Drive 上由 GAS 背景批次產出之個股戰報與全域專題戰報並寫入 SQLite
                const { batchMergedCount, topicsMergedCount } = await mergeCloudGasBatchIntoDb(dbInstance);

                // 🛡️ 雙向同步收斂自癒：確保 gem_strategy 與 my_stock 在上傳回 Google Drive 前完成精準除垢
                migrateMobileDatabase(dbInstance);

                await saveDbToIndexedDb();
                const finalBuf = dbInstance.export();
                await loadDatabaseFromArrayBuffer(finalBuf.buffer, '全量鏡像合流');

                // 將雙向合流後的黃金資料庫上傳回 Google Drive，確保雲端名冊與本機 100% 同步
                syncStatus.value.message = '正在將雙向合流後的黃金版本上傳回 Google Drive...';
                await uploadBufferToGoogleDrive(finalBuf);

                updateLocalDbStats();
                await fetchCloudDbStats(false);
                markAsSynced();
                lastAutoSyncAttemptTs = Date.now();

                // 🧹 清除舊版派工暫存名單：批次派工改以每次開啟時「當前資料時間是否過期」自動勾選
                try {
                    localStorage.removeItem('sentinel_last_dispatched_codes');
                } catch (eClearUncompleted) {}

                const brainDate = marketSyncMeta.value.marketDate ? `${marketSyncMeta.value.marketDate} 盤後` : '未同步';
                const brainTotal = marketSyncMeta.value.totalStocks ? `${marketSyncMeta.value.totalStocks} 檔` : '---';
                const brainGenTime = marketSyncMeta.value.cloudGeneratedAt || '---';

                const uncompletedNote = '';
                syncStatus.value.percent = 100;
                syncStatus.value.message = '同步完成！';
                await new Promise(r => setTimeout(r, 250));
                syncStatus.value.loading = false;
                syncStatus.value.percent = 0;
                syncStatus.value.message = '';

                const syncTitle = isManual 
                    ? '🤝【全量鏡像同步成功】' 
                    : '🔔【雲端自動對齊完成】';
                const mergedParts = [];
                if (batchMergedCount > 0) mergedParts.push(`個股 ${batchMergedCount} 檔`);
                if (topicsMergedCount > 0) mergedParts.push(`全域 ${topicsMergedCount} 項`);
                const batchSummary = mergedParts.length > 0 ? ` (含合流 ${mergedParts.join(' + ')})` : '';

                alert(
                    `${syncTitle}\n` +
                    `👤 帳本：交易 ${localDbStats.value.tradeLogCount} 筆 | 自選 ${localDbStats.value.myStockCount} 檔 | 策略 ${localDbStats.value.gemStrategyCount} 筆${batchSummary}\n` +
                    `🧠 行情：${brainDate} (${brainTotal}) | 資料庫 100% 鏡像對齊${uncompletedNote}`
                );
            } catch (err) {
                console.error("雙向同步失敗:", err);
                alert("❌ 雙向同步失敗：" + err.message);
            } finally {
                syncStatus.value.loading = false;
                syncStatus.value.percent = 0;
                syncStatus.value.message = '';
            }
        };

        // 📤 2. 單向上傳備份至雲端
        const executeSingleUpload = async () => {
            if (!dbInstance) {
                try {
                    await ensureLocalDatabaseInitialized();
                } catch (eInit) {
                    alert("⚠️ 初始化本地資料庫失敗：" + eInit.message);
                    return;
                }
            }
            if (!confirm("⚠️ 確定要執行【單向上傳備份】嗎？\n這將會以手機本機的資料庫直接覆蓋雲端上的 sentinel_vault.db！")) return;

            syncStatus.value.loading = true;
            syncStatus.value.message = '正在上傳本機資料庫至 Google Drive...';

            try {
                const u8 = dbInstance.export();
                await uploadBufferToGoogleDrive(u8);
                await fetchCloudDbStats();
                markAsSynced();
                alert("📤 單向上傳備份成功！雲端資料庫已覆蓋更新。");
            } catch (err) {
                console.error("單向上傳失敗:", err);
                alert("❌ 上傳失敗：" + err.message);
            } finally {
                syncStatus.value.loading = false;
            }
        };

        // 📥 3. 單向從雲端下載覆蓋本地
        const executeSingleDownload = async () => {
            if (!googleAccessToken.value) {
                handleGoogleLogin();
                return;
            }
            if (!confirm("⚠️ 確定要執行【單向下載覆蓋】嗎？\n這將會從雲端下載 sentinel_vault.db 並直接覆蓋手機本機的所有記錄！")) return;

            syncStatus.value.loading = true;
            syncStatus.value.message = '正在從 Google Drive 下載主檔覆蓋本地...';

            try {
                const searchUrl = `https://www.googleapis.com/drive/v3/files?q=name='sentinel_vault.db' and trashed=false&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime,size,description)`;
                const searchRes = await fetch(searchUrl, {
                    headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                });
                const searchData = await searchRes.json();

                if (searchData.files && searchData.files.length > 0) {
                    const targetFile = searchData.files[0];
                    cloudDbStats.value.fileId = targetFile.id;
                    const fileRes = await fetch(`https://www.googleapis.com/drive/v3/files/${targetFile.id}?alt=media`, {
                        headers: { Authorization: `Bearer ${googleAccessToken.value}` }
                    });
                    const buffer = await fileRes.arrayBuffer();

                    await loadDatabaseFromArrayBuffer(buffer, 'Google Drive 雲端 (單向覆蓋)');

                    // 💎 單向下載同時檢查並合流 GAS 剛推導完成的個股與全域專題戰報！
                    syncStatus.value.message = '正在檢查並合流雲端最新批次戰報與全域專題...';
                    const { batchMergedCount, topicsMergedCount } = await mergeCloudGasBatchIntoDb(dbInstance);
                    if (batchMergedCount > 0 || topicsMergedCount > 0) {
                        migrateMobileDatabase(dbInstance);
                        await saveDbToIndexedDb();
                        const mergedBuf = dbInstance.export();
                        await loadDatabaseFromArrayBuffer(mergedBuf.buffer, 'Google Drive 雲端 (含批次戰報合流)');
                        // 若有收割到新批次戰報，順手回寫更新雲端主檔避免跨設備遺失
                        await uploadBufferToGoogleDrive(mergedBuf).catch(() => {});
                    }

                    updateLocalDbStats();
                    await fetchCloudDbStats();
                    markAsSynced();

                    const brainDate = marketSyncMeta.value.marketDate ? `${marketSyncMeta.value.marketDate} 盤後` : '未同步';
                    const brainTotal = marketSyncMeta.value.totalStocks ? `${marketSyncMeta.value.totalStocks} 檔` : '---';
                    const brainGenTime = marketSyncMeta.value.cloudGeneratedAt || '---';
                    const mergeParts = [];
                    if (batchMergedCount > 0) mergeParts.push(`個股 ${batchMergedCount} 檔`);
                    if (topicsMergedCount > 0) mergeParts.push(`全域 ${topicsMergedCount} 項`);
                    const mergeTag = mergeParts.length > 0 ? ` (含合流 ${mergeParts.join(' + ')})` : '';

                    alert(`📥 單向下載還原成功！\n\n👤 個人雲端帳本：\n已成功載入雲端最新主檔 (${(buffer.byteLength / 1024).toFixed(0)} KB)。\n• 交易紀錄：${localDbStats.value.tradeLogCount} 筆\n• 自選名冊：${localDbStats.value.myStockCount} 檔\n• 策略庫：${localDbStats.value.gemStrategyCount} 筆${mergeTag}\n\n🧠 雲端行情大腦：\n• 行情日期：${brainDate} (${brainTotal})\n• 大腦產出：${brainGenTime}`);
                } else {
                    alert("ℹ️ 在您的 Google Drive 中尚未找到 sentinel_vault.db。");
                }
            } catch (err) {
                console.error("單向下載失敗:", err);
                alert("❌ 下載還原失敗：" + err.message);
            } finally {
                syncStatus.value.loading = false;
            }
        };

        const triggerSync = async (type, isSilent = false) => {
            if (type === 'download') {
                await executeSingleDownload();
            } else if (type === 'upload') {
                await executeSingleUpload();
            } else {
                await executeTwoWaySync();
            }
        };

        // ─── 本機手動備援：匯入 / 匯出 .db 檔案 ───
        const triggerFileInput = () => {
            if (dbFileInput.value) dbFileInput.value.click();
        };

        const handleDbFileSelected = (event) => {
            const file = event.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = async (e) => {
                const buffer = e.target.result;
                const ok = await loadDatabaseFromArrayBuffer(buffer, file.name);
                if (ok) {
                    updateLocalDbStats();
                    alert(`✅ 已成功載入本機 SQLite 資料庫：${file.name} (${(file.size / 1024).toFixed(0)} KB)！`);
                }
            };
            reader.readAsArrayBuffer(file);
        };

        const exportDatabaseFile = () => {
            let u8Array = null;
            if (dbInstance) {
                u8Array = dbInstance.export();
            } else {
                alert("⚠️ 目前為示範模式，無法匯出空資料庫。");
                return;
            }

            const blob = new Blob([u8Array], { type: 'application/x-sqlite3' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `sentinel_vault_${new Date().toISOString().slice(0, 10)}.db`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        };

        // 監聽頁籤切換：切到雲端設定時自動刷新本機與雲端狀態
        watch(currentTab, (newTab) => {
            if (newTab === 'settings') {
                updateLocalDbStats();
                fetchCloudDbStats();
            }
        });

        // ─── 生命週期掛載與 IndexedDB / Google 心跳初始化 ───
        onMounted(async () => {
            renderAssetChart();
            window.addEventListener('resize', () => {
                if (chartInstance) chartInstance.resize();
            });

            // 優先讀取專屬帳號 IndexedDB 沙盒實現 0 延遲秒開
            if (window.localforage) {
                try {
                    const curEmail = googleUser.value.email;
                    await ensureAccountDbMigrated(curEmail);
                    if (curEmail && curEmail !== 'guest') {
                        const userKey = getUserDbStorageKey(curEmail);
                        const cachedBuffer = await localforage.getItem(userKey);
                        if (cachedBuffer) {
                            await loadDatabaseFromArrayBuffer(cachedBuffer, `${curEmail} 離線快取`);
                            updateLocalDbStats();
                        } else {
                            customBrokersList.value = readCustomBrokersFromLocalStorage(curEmail);
                        }
                    }
                } catch (e) {
                    console.warn("讀取離線快取失敗:", e);
                }
            }

            // 優先讀取 IndexedDB 行情快照實現秒開
            if (window.localforage) {
                try {
                    const cachedSnap = await localforage.getItem('sentinel_market_snapshot');
                    if (cachedSnap) {
                        applyMarketSnapshot(cachedSnap);
                    }
                } catch (e) {
                    console.warn("讀取行情快照快取失敗:", e);
                }
            }

            // 啟動市場除權息清單載入
            fetchExDividendsData();

            // 啟動 Google 智慧心跳監控與背景自動檢測
            initGoogleHeartbeat();
            await checkGoogleTokenFreshness();
            await fetchCloudDbStats();
            setTimeout(() => {
                if (typeof autoFetchAndMergeCloudStockReports === 'function') {
                    autoFetchAndMergeCloudStockReports(true);
                }
            }, 2500);

            // 監聽視窗旋轉或縮放以即時調整圖表
            window.addEventListener('resize', () => {
                if (showStockChartModal.value) {
                    resizeAllStockCharts();
                }
            });

            // 📱/🖥️ 啟動設備直橫向自動感應監聽
            initOrientationListener();

            // 啟動開市日 15:00 / 21:30 雲端大腦同步主動提醒
            checkScheduledSyncReminders();
            setInterval(checkScheduledSyncReminders, 30000);

            // 📅 掛載時自動感知雲端最新休市日與颱風假表
            fetchCloudHolidays();

            // 🧠 網頁重新整理 (Refresh) / 掛載時，自動背景靜默刷新雲端大腦最新產出時間與狀態
            fetchBrainHealthStatusPure(true);

            // 📱 當使用者螢幕解鎖或切換分頁回本應用時，自動背景靜默校準大腦產出時間
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    fetchBrainHealthStatusPure(true);
                    checkScheduledSyncReminders();
                }
            });

            // 🌟 檢查重載前是否有待續的一鍵同步任務 (先更新網頁再接續同步 DB)
            try {
                if (sessionStorage.getItem('sentinel_auto_sync_after_reload') === 'true') {
                    sessionStorage.removeItem('sentinel_auto_sync_after_reload');
                    console.log("🔄 檢測到系統升級重載前的一鍵同步請求，以最新程式碼自動接續執行...");
                    setTimeout(() => {
                        handleOneClickSync();
                    }, 1200);
                }
            } catch(e) {}
        });

        return {
            batchTopicOptions,
            batchDispatchButtonText,
            appVersion,
            appLayout,
            toggleAppLayout,
            theme,
            toggleTheme,
            chartOrientation,
            toggleChartOrientation,
            chartLayoutMode,
            landscapeChartLayoutMode,
            toggleChartLayoutMode,
            currentTab,
            defaultStartTab,
            setDefaultStartTab,
            MACRO_TOPIC_CONFIGS,
            macroSubTab,
            setMacroSubTab,
            topicReports,
            portfolioProfile,
            showInlinePortfolioProfile,
            hasPortfolioProfileConfigured,
            applyPortfolioProfileTemplate,
            savePortfolioProfile,
            topicInterests,
            showInlineTopicInterests,
            activeTopicInterestScope,
            hasTopicInterestForScope,
            hasTopicInterestsConfigured,
            applyTopicInterestsTemplate,
            saveTopicInterests,
            isGeneratingTopic,
            triggerGenerateTopic,
            formatTopicReportHtml,
            isTopicReportFresh,
            formatTopicReportDisplayDate,
            targetTopicKey,
            showTopicReportModal,
            selectedTopicModel,
            openTopicReportPicker,
            confirmGenerateTopicReport,
            showBatchTopicModal,
            selectedBatchTopics,
            selectedBatchTopicModel,
            isDispatchingBatchTopics,
            isFetchingCloudTopics,
            cloudTopicsLastSync,
            openBatchTopicModal,
            toggleBatchTopic,
            selectAllBatchTopics,
            clearAllBatchTopics,
            isBatchTopicSelected,
            dispatchBatchTopicsToGas,
            fetchCloudTopicReports,
            formatTopicTime,
            copyTopicContent,
            autoCloudSyncEnabled,
            toggleAutoCloudSync,
            cloudSettingsTab,
            changeCloudSettingsTab,
            stockSubTab,
            starredSubFilter,
            starredFilters,
            setStarredDirection,
            setStarredHoldingStatus,
            toggleStarredIndicator,
            resetStarredFilters,
            hasActiveIndicatorFilters,
            stockSearchQuery,
            onlyExpiredReports,
            onlyExDividends,
            exDividendsList,
            exDividendsMap,
            getExDividendsBadge,
            exDividendsUpdatedAt,
            exDividendsCount,
            selectedBrokerFilter,
            availableBrokers,
            activeBrokers,
            tradeDateRangeFilter,
            googleUser,
            googleClientId,
            knownAccounts,
            switchAccount,
            addNewGoogleAccount,
            syncStatus,
            isDbLoaded,
            dbInfoText,
            dbFileInput,
            stockList,
            defaultFeatures,
            holdingStocks,
            filteredHoldingStocks,
            starredStocks,
            watchlistStocks,
            currentFilteredStocks,
            fifoInventory,
            recentTradeLogs,
            filteredTradeLogs,
            summary,
            isExpanded,
            toggleStockExpand,
            showAutoTagModal,
            autoTagOptions,
            openAutoTagModal,
            runAutoTagIndicators,
            cycleFocusStatus,
            setFocusStatus,
            formatNumber,
            showTradeModal,
            tradeForm,
            isAddingNewBroker,
            newBrokerInput,
            commonTaiwanBrokers,
            startAddNewBroker,
            confirmAddNewBroker,
            selectQuickNewBroker,
            canRemoveBroker,
            removeCustomBroker,
            onCodeInput,
            onBrokerSelect,
            onBrokerInputChange,
            openTradeModal,
            saveTradeRecord,
            isEditingTrade,
            deleteTradeRecord,
            deleteStockCard,
            buildStock10DayReport,
            copyStock10DayReport,
            geminiApiKey,
            showGeminiKey,
            geminiGasUrl,
            isTestingGas,
            testGasConnection,
            showBatchDispatchModal,
            batchModalOrientation,
            toggleBatchModalOrientation,
            batchFilterBroker,
            batchFilterCategory,
            showBatchAdvancedFilter,
            hasActiveBatchAdvancedFilter,
            batchFreshnessCounts,
            selectBatchByLevel,
            getStockFreshnessLevel,
            getTopicFreshnessLevel,
            selectedBatchStocks,
            isDispatchingBatch,
            cloudBatchStatus,
            isCloudBatchRunning,
            isCheckingCloudBatchStatus,
            fetchCloudBatchStatus,
            forceResetCloudBatchLock,
            resumeManifestManually,
            filteredBatchCandidateStocks,
            isBatchStockSelected,
            selectBatchOnlyExpired,
            selectAllBatchStocks,
            clearAllBatchStocks,
            toggleBatchStock,
            openBatchDispatchModal,
            dispatchBatchToCloudGas,
            copyGasScriptAndOpen,
            availableGeminiModels,
            isFetchingModels,
            formatModelOptionLabel,
            geminiUsageVersion,
            isDiagnosingModels,
            diagnosisProgressText,
            showDiagnosisModal,
            diagnosisReportList,
            run4ModelsDiagnosis,
            showSingleReportModal,
            targetSingleStock,
            selectedSingleModel,
            singleReportOptions,
            openSingleReportPicker,
            confirmGenerateSingleReport,
            fetchAvailableGeminiModels,
            geminiModelSelection,
            geminiCustomModel,
            currentGeneratingGeminiStock,
            isModelOutOfDate,
            getActiveGeminiModel,
            isTestingGemini,
            isAutoProbing,
            autoProbeStatusText,
            autoProbeBestGeminiModel,
            saveGeminiSettings,
            testGeminiConnection,
            generateGeminiReportForStock,
            tradeSearchKeyword,
            goToTradeHistory,
            showImportReportModal,
            importingStock,
            importReportText,
            parsedImportPreview,
            isReportCodeMismatch,
            openImportReportModal,
            showFullReportModal,
            currentReportStock,
            openFullReportModal,
            closeFullReportModal,
            currentReportStockIndex,
            prevReportStock,
            nextReportStock,
            switchToAdjacentReportStock,
            currentReportBookmarks,
            scrollToReportBookmark,
            scrollToReportBookmarkTop,
            formatReportHtml,
            copyFullReportText,
            parseReportText,
            submitImportReport,
            updateMarketHolidays,
            isUpdatingHolidays,
            batchPatchData,
            isBatchPatching,
            toastMsg,
            showToast,
            formatTradeDate,
            localDbStats,
            cloudDbStats,
            isFetchingCloudStats,
            executeTwoWaySync,
            executeSingleUpload,
            executeSingleDownload,
            fetchCloudDbStats,
            handleGoogleLogin,
            handleGoogleLogout,
            hasUnsyncedChanges,
            handleHeaderSyncClick,
            handleOneClickSync,
            isRefreshingBrainStatus,
            refreshBrainStatusOnly,
            syncMarketSnapshot,
            marketSyncMeta,
            calendarMarketStatus,
            nextCrawlTimeInfo,
            activeSyncNotice,
            dismissSyncNotice,
            handleNoticeSyncClick,
            showStockChartModal,
            activeChartStock,
            chartDaysCount,
            subOscTab,
            subVolumeTab,
            changeSubVolumeTab,
            isChartLoading,
            klineLayers,
            toggleKlineLayer,
            isKlinePinned,
            togglePinKline,
            crosshairData,
            getCrosshairPriceClass,
            isCrosshairEnabled,
            toggleCrosshair,
            openStockChartModal,
            closeStockChartModal,
            currentChartStockIndex,
            prevChartStock,
            nextChartStock,
            switchToAdjacentChartStock,
            handleChartTouchStart,
            handleChartTouchEnd,
            changeChartDays,
            changeSubOscTab,
            isAppUnlocked,
            triggerSync,
            triggerFileInput,
            handleDbFileSelected,
            exportDatabaseFile,
            hedgedRecords,
            isHedgedSummaryExpanded,
            fifoSubTab,
            hedgedSearchKeyword,
            filteredHedgedRecords,
            scrollToHedgedSummary,
            isRsiSubLineActive,
            getSwingSubSegments
        };
    }
}).mount('#app');
