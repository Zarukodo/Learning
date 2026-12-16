# 共用探索池全域可信探索機制設計書（Shared Pool Global Credible Discovery Spec）

> **文件目的**：定義 LearningLibrary 共用探索池（`public_catalog_papers`）從「雙學術 API（OpenAlex + arXiv）」升級為「**多層次全球高可信來源採集 ＋ 可信度分級守門機制**」的完整系統設計、資料表結構、API 規格、前端設定介面與驗收準則。

---

## 1. 背景與核心目標

### 1.1 現況痛點
舊版採集管線（`collector_service.py`）僅串接 OpenAlex（`type:article`）與 arXiv（預印本），導致以下限制：
1. **文體單一**：只涵蓋學術論文，無法採集頂尖實驗室研究網誌（Google Research、DeepMind、OpenAI）、工程團隊部落格（Cloudflare、Stripe、Martin Fowler）、權威科普雜誌（Quanta Magazine、MIT Technology Review、Nature News、Aeon）或百科綜述（Wikipedia）。
2. **學科盲區**：生物醫學實證檢索（Europe PMC）、開放存取期刊跨語系目錄（DOAJ）、跨出版社早期 DOI 索引（Crossref）與引用關聯圖譜（Semantic Scholar）未能補齊。
3. **缺少來源控管與可信度分級**：使用者無法依個人需求開關來源類別、設定最低可信度等級、訂閱自訂 RSS，或結合全網搜尋引擎從 `.edu` / `.gov` 與權威媒體探索非論文長文。

### 1.2 設計目標
- **全網可信覆蓋而不淪為內容農場**：建立 **Tier 1 ～ Tier 4 可信度分級模型**與**可信度守門員（Credibility Gatekeeper）**，嚴格過濾垃圾內容、社群水文、反爬蟲殘頁與內網 SSRF 風險。
- **零外部設定即可開箱即用**：Tier 1 學術索引、Tier 2 預印本與百科、Tier 3 精選全球 14 組權威 RSS 皆無需額外 API Key 即可運作；Tier 4 全網搜尋亦支援自架 SearXNG 與 Brave / Tavily / Serper 隨插即用。
- **文章全文無縫入庫**：非 PDF 的權威部落格、科普長文與維基百科條目收入個人書庫時，重用既有的 `link_extractor.extract_html_content()` 擷取乾淨閱讀快照與結構化段落，失效時優雅退回摘要與骨架。

### 1.3 系統資料流架構

```mermaid
flowchart TD
    Planner["雙軌關鍵字規劃器 (_plan_collector_queries)<br/>2 Core Seeds + 6 Horizon Topics"] --> Orchestrator["並發採集調度層 (Semaphore = 6)"]

    Orchestrator --> T1["Tier 1: 學術索引 API<br/>OpenAlex · Crossref · Europe PMC · Semantic Scholar · DOAJ"]
    Orchestrator --> T2["Tier 2: 預印本與百科<br/>arXiv · Wikipedia API"]
    Orchestrator --> T3["Tier 3: 精選全球 RSS / Atom<br/>14 組內建權威訂閱源 + 用戶自訂 RSS"]
    Orchestrator --> T4["Tier 4: 可信網域搜尋層<br/>SearXNG / Brave / Tavily / Serper + HTML 正文抽取"]

    T1 --> Gate["可信度守門員 (Credibility Gatekeeper)<br/>長度檢查 · 反爬蟲/付費牆偵測 · 網域黑白名單 · SSRF 防護 · Tier 分級評分"]
    T2 --> Gate
    T3 --> Gate
    T4 --> Gate

    Gate --> Dedup["跨來源輪流穿插與去重 (_interleave_lists & _upsert_catalog_items)<br/>external_id · doi · canonical source_url · normalized title"]
    Dedup --> DB[("public_catalog_papers<br/>source_category · credibility_tier · credibility_score · source_domain")]

    DB --> Funnel["雙向量推薦漏斗 (discovery_service.py)<br/>來源類別/最低 Tier 過濾 + 領域/結構雙向量 + 可信度微幅加權"]
    Funnel --> Cards["每日探索推薦卡 (UI)<br/>T1~T4 可信度徽章 + 來源連結 + 一鍵全文/HTML 快照入庫"]
```

---

## 2. 四層來源分類與可信度分級模型

### 2.1 分級定義與評分規則

| 等級（Tier） | 類別識別（`source_category`） | 代表來源 | 基礎可信度分數（`credibility_score`） | 說明 |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1** | `academic_api` | OpenAlex、Crossref、Europe PMC、Semantic Scholar、DOAJ | `0.90 ～ 1.00` | 同行評審學術期刊索引與開放 DOI 資料庫，依引用數 `min(0.09, log1p(citations)*0.015)` 與 DOI 存在加分。 |
| **Tier 2** | `preprint_encyclopedia` | arXiv、bioRxiv、Wikipedia | `0.82 ～ 0.85` | 公開預印本庫與經過引用審校之百科綜述，或落於 `.edu` / `.gov` / `.ac.*` 網域之搜尋/訂閱文章。 |
| **Tier 3** | `curated_rss` | 精選全球科普雜誌、頂尖 AI 研究與工程部落格、自訂 RSS | `0.72 ～ 0.80` | 內建精選權威來源預設 `0.78`（若網域為 `.edu` / `.gov` / `nber.org` / `biorxiv.org` 升為 Tier 2）；自訂 RSS 預設 `0.72`。 |
| **Tier 4** | `web_search` | 透過搜尋引擎擷取並驗證正文之一般公開網頁 | `0.62 ～ 0.75` | 符合 `.edu`/`.gov` 或內建可信網域清單者升級為 Tier 2（`0.80`）或 Tier 3（`0.75`）；其餘公開網頁通過正文與作者檢查最高可至 `0.70`。 |

### 2.2 守門員強制過濾規則（`credibility.py`）
所有候選條目在寫入 `public_catalog_papers` 前，必須通過 `evaluate_and_filter_candidate(item, cfg)`：
1. **標題與內容下限**：
   - `title` 長度必須 `>= 8` 字元。
   - 學術與預印本類（`academic_api`、`preprint_encyclopedia`）摘要長度必須 `>= 40` 字元。
   - 訂閱與網頁類（`curated_rss`、`web_search`）摘要/正文片段必須 `>= 60` 字元。
2. **反爬蟲與付費牆殘頁攔截**：若標題或摘要命中 `just a moment...`、`cf-browser-verification`、`verify you are human`、`enable javascript and cookies`、`subscribe to continue reading`、`access denied`、`403 forbidden` 等標記，立即丟棄。
3. **內容農場與社群雜訊黑名單（`DEFAULT_BLOCKED_DOMAINS`）**：預設封鎖 `pinterest.com`、`tiktok.com`、`facebook.com`、`instagram.com`、`x.com`、`twitter.com`、`quora.com`、`reddit.com`、`brainly.com`、`chegg.com`、`coursehero.com`、`scribd.com`、`slideshare.net`、`wattpad.com`、`buzzfeed.com`，並允許使用者透過 `blocked_domains` 擴充。
4. **可信域名白名單與高信譽 TLD**：包含 `.edu`、`.gov`、`.ac.uk`、`.ac.jp`、`.edu.tw`、`.edu.cn`、`.edu.au`、`.edu.sg`、`.gov.uk`、`.gov.tw` 與國際知名學術出版社、機構及技術部落格（如 `nature.com`、`science.org`、`ieee.org`、`acm.org`、`quantamagazine.org`、`technologyreview.com`、`research.google`、`deepmind.google`、`openai.com`、`anthropic.com`、`martinfowler.com` 等），支援設定 `web_search.trusted_domains_only` 與 `extra_trusted_domains`。
5. **最低等級門檻**：若條目最終判定之 `credibility_tier > min_credibility_tier`（預設為 `4`），則予以排除。
6. **SSRF 安全防護（`is_safe_public_url`）**：僅允許 `http` / `https` 協定；除使用者明確設定的本地 SearXNG 服務（`allow_local=True`）外，禁止擷取 `localhost`、`*.local`、Loopback、Private、Link-local 或保留 IP 網段。

---

## 3. 各層連接器規格（`app/services/collector/connectors.py`）

為避免破壞既有測試與不同 API 回傳混淆，所有連接器在解析回應時均先檢查專屬 JSON/XML 結構特徵；格式不符或遇到 403/429 限流時皆安全回傳 `[]` 並記錄日誌，不阻斷整體採集管線。

### Tier 1：`academic_api`
- **OpenAlex（`fetch_openalex_works`）**：維持現有 `https://api.openalex.org/works` 查詢、倒排索引摘要重建與引用數排序。
- **Crossref（`fetch_crossref_works`）**：呼叫 `https://api.crossref.org/works`（檢查 `message.items`），自動剝除 JATS XML 標籤（如 `<jats:p>`）並抽出乾淨摘要、DOI 與出版年份。
- **Europe PMC（`fetch_europe_pmc_works`）**：呼叫 `https://www.ebi.ac.uk/europepmc/webservices/rest/search`（檢查 `resultList.result`），補齊生醫與認知科學文獻；若為 OA 且含 `pmcid` 則組合免費 PDF 下載連結。
- **Semantic Scholar（`fetch_semantic_scholar_works`）**：呼叫 `https://api.semanticscholar.org/graph/v1/paper/search`（檢查 `data` 陣列），支援選填 `SEMANTIC_SCHOLAR_API_KEY`（透過 `x-api-key` 標頭提升配額）。
- **DOAJ（`fetch_doaj_articles`）**：呼叫 `https://doaj.org/api/search/articles/{query}`（檢查 `results[].bibjson`），收錄全球多元開放存取期刊。

### Tier 2：`preprint_encyclopedia`
- **arXiv（`fetch_arxiv_recent`）**：保留既有 Atom XML 採集最新預印本邏輯。
- **Wikipedia（`fetch_wikipedia_articles`）**：呼叫 `https://en.wikipedia.org/w/api.php`（`generator=search`、`prop=extracts|info`、`exintro=1`、`explaintext=1`），過濾消歧義頁（`may refer to:`）與過短條目，為跨界概念提供高品質綜述錨點。

### Tier 3：`curated_rss`
- **標準 RSS 2.0 / Atom 解析（`parse_rss_or_atom_xml` / `fetch_rss_feed_entries`）**：
  - 採用 Python 標準庫 `xml.etree.ElementTree` 與 `BeautifulSoup` 解析正文摘要，無需額外相依套件。
  - 內建 **14 組全球精選權威來源**（`BUILTIN_RSS_FEEDS`）：Quanta Magazine、MIT Technology Review、Aeon Essays、Nature News、ScienceDaily、IEEE Spectrum、Google Research Blog、Google DeepMind Blog、OpenAI News、Cloudflare Blog、Martin Fowler、Stripe Blog、bioRxiv、NBER Working Papers。
  - 支援使用者自訂任意合法的 RSS/Atom URL，並依據當次 Core + Horizon 關鍵字重合度挑選最相關文章進入混排。

### Tier 4：`web_search`
- **可插拔搜尋引擎（`fetch_credible_web_search`）**：
  - 支援 `searxng`（自架免 API Key 搜尋）、`brave`、`tavily`、`serper` 四種引擎。
  - 命中網址先經 `is_safe_public_url` 與網域可信度檢查；若搜尋摘要少於 160 字元，對前 2 筆高優先結果進行限時 HTML 抓取（10 秒超時）並呼叫 `link_extractor.extract_html_content()` 取得完整標題、作者與段落摘要。

---

## 4. 資料庫模型與設定儲存設計

### 4.1 `public_catalog_papers` 擴充欄位（Migration `0006_shared_pool_credible_sources`）
在 [discovery.py](file:///D:/Learning/apps/api/app/models/discovery.py) 的 `PublicCatalogPaper` 新增 4 個欄位（並在 `database.py` SQLite 自動補欄清單同步註冊）：

| 欄位名稱 | 型別 | 預設值 | 索引 | 用途 |
| :--- | :--- | :--- | :--- | :--- |
| `source_category` | `String(32)` | `"academic_api"` | 是 | `academic_api` / `preprint_encyclopedia` / `curated_rss` / `web_search` |
| `credibility_tier` | `Integer` | `1` | 是 | `1`（最高）～ `4` |
| `credibility_score` | `Float` | `0.9` | 否 | `0.0 ～ 1.0` 可信度評分 |
| `source_domain` | `String(160)` | `""` | 是 | 標準化來源網域名稱（如 `quantamagazine.org`） |

### 4.2 跨來源去重策略（`_upsert_catalog_items`）
寫入前依序以四重鍵值去重：
1. `external_id`
2. `doi`（若有）
3. 正規化 `source_url`（去除 `utm_*`、`ref` 與尾端斜線，於批次與資料庫查重）
4. 正規化標題（`normalize_title_key(title)`，於單次採集批次內去重）

### 4.3 來源設定檔（`data/discovery_sources.json`）
由 `app/services/collector/source_config.py` 管理，路徑錨定於 `storage_backend.base_path.parent / "discovery_sources.json"`，欄位包含：
- `enabled_categories`：`academic_api`、`preprint_encyclopedia`、`curated_rss`、`web_search`
- `enabled_connectors`：`openalex`、`crossref`、`europe_pmc`、`semantic_scholar`、`doaj`、`arxiv`、`wikipedia`
- `min_credibility_tier`：`1..4`（預設 `4`）
- `time_range_days`：`0..36500`（預設 `730`，`0` 代表不限發表年份）；會同步向下傳遞至 OpenAlex（`from_publication_date`）、Crossref（`from-pub-date`）、Europe PMC（`PUB_YEAR`）、Semantic Scholar（`year`）、DOAJ、arXiv、RSS 日期比對以及 SearXNG/Brave/Tavily/Serper 搜尋時效參數
- `fetch_limit_per_pool`：`1..25`（預設 `6`），每次搜尋擴充時「核心」與「跨界」雙軌各別納入的最大篇數（雙軌合計每次最多 `2..50` 篇）
- `max_catalog_entries`：`100..18000`（預設 `18000`），對齊 3D 大廳右側書櫃總容量（`180 bays × 5 shelves × 20 books = 18,000` 本）；超出時自動修剪最久未使用且低引用的舊條目，同時保護已收藏與近 14 天推薦項目
- `custom_search_domains`：最多 20 個自訂搜尋領域與探索主題字串（支援任意語言）
- `custom_domain_mode`：`append`（與個人興趣領域併用，預設）或 `override`（僅依自訂領域定向採集）
- `semantic_scholar_api_key`（選填，寫入持久化、對外回傳遮罩布林值 `has_semantic_scholar_api_key`）
- `disabled_builtin_rss_ids`：停用的內建 RSS ID 清單
- `custom_rss_feeds`：自訂 RSS 清單（`id`、`name`、`url`、`discipline`、`enabled`）
- `web_search`：`provider`（`none` / `searxng` / `brave` / `tavily` / `serper`）、`searxng_base_url`、`api_key`（對外回傳 `has_api_key`）、`trusted_domains_only`、`extra_trusted_domains`、`blocked_domains`

---

## 5. REST API 契約設計

1. **`GET /api/v1/discovery/sources`**
   - 回傳目前生效之來源設定（API Key 遮罩為 `has_semantic_scholar_api_key` / `web_search.has_api_key`、`time_range_days`、`custom_search_domains`、`custom_domain_mode`）、內建 RSS 清單與目前共用探索池的即時統計（`stats.total`、`by_category`、`by_source_type`、`by_tier`）。
2. **`PUT /api/v1/discovery/sources`**
   - 驗證並更新類別開關、連接器開關、最低可信度等級、時間範圍天數、自訂探索領域與搭配模式、RSS 訂閱清單、網域黑白名單與搜尋引擎設定（留空之 API Key 保留既有儲存值）。
3. **`POST /api/v1/discovery/sources/test`**
   - 針對指定連接器（`connector_id`）、任意 RSS 網址（`rss_url`）或搜尋引擎（`web_search`）執行即時探測，回傳 `{ ok, connector, count, sample_titles, latency_ms, message }`。
4. **`GET /api/v1/discovery/catalog`（強化篩選）**
   - 新增可選 Query 參數：`source_category` 與 `max_tier`（`1..4`），並在 `CatalogPaperSummary` 回傳 `source_category`、`credibility_tier`、`credibility_score`、`source_domain`。

---

## 6. 推薦排序與入庫全文擷取升級

- **推薦漏斗微調（`discovery_service.py`）**：
  - `_fetch_catalog_candidates_indexed` 會依目前設定過濾啟用中之 `source_category` 與 `credibility_tier <= min_credibility_tier`（若符合條件過少 `< 3` 篇則優雅放寬）。
  - `_score_candidate_against_seeds` 加入溫和的可信度微調加權 `(credibility_score - 0.7) * 0.12`，在不破壞結構同構主排序下優先呈現高可信來源。
- **非 PDF 網頁文章完整入庫（`save_catalog_paper_to_library`）**：
  - 當條目無 `pdf_url` 且屬於網頁／RSS／百科／DOAJ 等來源且具合法公開 `source_url` 時，自動嘗試抓取 HTML 並透過 `link_extractor.extract_html_content()` 產生完整的 `PaperBlock` 段落與 `reader_snapshot_html` 存入個人書庫，同時沿用預計算之 `PaperSkeleton` 與相容雙向量（零額外 LLM 抽取浪費）；若目標站點阻擋或超時，則優雅退回中立的摘要備援頁。

---

## 7. 前端介面與驗收準則

### 7.1 前端升級要點
- **探索來源設定視窗（`DiscoverySourcesModal.tsx`）**：於 `DiscoveryPage.tsx` 頂部操作列新增「探索來源設定」按鈕與即時生效狀態標籤（時間範圍、每次擴充規模與探索池上限、自訂領域），視窗內提供**搜尋時間跨度設定（含 30 天～10 年與不限年份）**、**自訂搜索領域與併用/定向模式**、**每次擴充篇數（1～25 篇/軌）與探索池上限（最高 18,000 篇對應右側 3D 書櫃滿載；前端 `buildSpineAtlas` 限制畫布 ≤ `4096 × 4096` 確保 WebGL 安全渲染）**、四層開關、可信度門檻選單、各連接器獨立測試按鈕、14 組內建 RSS 開關與自訂 RSS 管理、全網搜尋引擎與網域黑白名單管理。
- **每個細項皆配備浮動解釋浮窗（`HelpPopover.tsx`）**：採用 `createPortal` 計算視窗邊界自動避讓定位（支援 hover 與點擊切換），為每個開關、等級指標（T1～T4）、時間範圍、領域模式、連接器、內建 RSS 膠囊與搜尋參數提供直白詳細說明，並免受滾動容器裁切。
- **推薦卡片來源可信度標示**：於跨界與核心推薦卡顯示可信度分級徽章（`T1 同行評審` / `T2 預印本・百科` / `T3 權威媒體` / `T4 可信網頁`，含浮窗解釋評分與來源網域）與可點擊之原始來源網域／出處連結。
- **完整雙語支援**：同步更新 `zh-TW.json` 與 `en.json`，介面文字不出現任何開發期內部階段字樣。

### 7.2 驗收測試清單
1. `alembic upgrade head` 可順利升至 `0006_shared_pool_credible_sources`。
2. Credibility Gatekeeper 單元測試：Tier 1~4 分級評分、黑名單攔截、付費牆/反爬蟲特徵攔截、SSRF 私網 IP 防護、最低 Tier 門檻過濾。
3. 全部連接器測試（mock HTTP）：Crossref（含 JATS 標籤清除）、Europe PMC（含 OA PDF 組合）、Semantic Scholar、DOAJ、Wikipedia（含消歧義頁排除）、RSS 2.0 & Atom 解析、4 種 Web Search 引擎與 HTML 正文抽取。
4. 跨來源去重與 `collect_dual_pools_for_platform` 混合採集統計測試。
5. `GET/PUT /api/v1/discovery/sources`（密鑰遮罩與保留）、`POST /api/v1/discovery/sources/test`、`GET /api/v1/discovery/catalog` 分類/Tier 過濾，以及網頁條目入庫建立 `reader_snapshot_html` 測試。
6. 既有多階段測試（`test_phase1` ~ `test_phase4`、`test_portable_mode`）全數維持通過，且前端 `tsc -b && vite build` 零錯誤建置成功。
