# Phase 1 開發規格書：Onboarding、降維陪讀閉環與 Web App 基礎

> **所屬總綱**：[00_MASTER_SPEC.md](./00_MASTER_SPEC.md)
> **階段目標**：從零建置可部署的 Web App 骨架、首次使用興趣與背景 Onboarding、預設雲端模型路由設定，以及單篇論文從匯入到「三段式降維翻譯＋隨選類比追問」的完整陪讀閉環。
> **核心驗證指標**：使用者匯入一篇完全陌生領域的硬核論文後，能否在 **15 秒內**掌握核心意象，並透過「以熟悉領域作類比」順利讀懂關鍵章節與公式。

---

## 1. 功能範圍與邊界（Scope）

### 1.1 本階段必須完成（In Scope）
1. **Web App 基礎與帳號系統**：支援 **Email＋密碼**、**Email 6 位數驗證碼（OTP）** 及 **Google 帳號（OAuth 2.0）** 登入（JWT Auth），支援單人本地啟動與多人線上部署隔離（`user_id`）。
2. **首次使用 Onboarding 精靈（使用者指定需求）**：
   * 詢問**目前想探索的興趣領域**（多選標籤 + 自訂關鍵字）。
   * 詢問**最熟悉的背景領域**（作為「降維翻譯」的類比母語，例如：軟體工程、金融交易、生物實驗、產品設計）。
   * 詢問**閱讀偏好**（直覺故事優先 / 公式推導優先、預設語言繁中/英文術語保留程度）。
3. **全平台 AI 模型管理與「雲端 vs 本地」建議面板**：
   * 全功能預設採用**雲端 API**，並支援**全平台雲端 API 接入**（內建 Gemini、OpenAI、Anthropic、OpenRouter、DeepSeek、Groq、xAI、Together、Qwen 等預設平台，亦可自由新增任意 OpenAI/Anthropic/Gemini 相容端點與 BYOK 金鑰）。
   * 設定頁提供按用途拆分的模型矩陣，並明確標示推薦建議（例如：`macro_overview`、`micro_rigor`、`analogy_chat` 建議維持雲端；預告大量匯入或 Embedding 可選配 Ollama 本地端）。
4. **多管道文件、電子書與任意連結匯入**：
   * 支援上傳 **PDF (`.pdf`)**、**Markdown (`.md`/`.markdown`)**、**純文字 (`.txt`)**、**Word (`.docx`)** 與 **電子書 (`.epub`)**，以及 **arXiv ID / URL**、**YouTube / Bilibili 影片（無字幕自動 AI 轉錄備援）**、**一般網頁文章／部落格／PDF 直連**；若遇登入牆、付費牆、反爬蟲驗證或加密檔案，系統主動提醒原因。
   * PDF 使用版面感知解析引擎（PyMuPDF / Docling）保留雙欄閱讀順序、段落 `block_id`、章節階層、頁碼、Bounding Box 與 LaTeX 公式。
5. **三段式「降維翻譯」沉浸式閱讀艙**：
   * **宏觀意象層（Macro）**：10～15 秒內產出白話故事、核心痛點對比、解決招式一句話與概念圖（Mermaid / SVG）。
   * **個人記憶錨點層（Anchor - Phase 1 基礎版）**：比對使用者過往已匯入/讀過的論文摘要與筆記，標出關聯提示（Phase 3 會再升級為段落級圖譜自動掛載）。
   * **第 3 層「精讀與微觀層」（依媒體類型分流原貌閱讀）**：
  * **PDF 論文**：採用 `PDF.js` 原貌雙層渲染（Canvas + 透明 TextLayer + 持久螢光畫線層），支援縮放、頁碼跳轉、直接在原版 PDF 上反白追問／畫線、按頁碼拆解公式與盲點，以及**語言翻譯雙模式切換（雙語對照面板 ↔ 原位覆蓋翻譯）**。
  * **網頁文章**：採用後端安全清洗之「圖文閱讀快照」（保留圖片、表格、程式碼區塊與標題層級），直接於同源 DOM 反白追問、永久 `<mark>` 高亮與分節拆解。
  * **YouTube / Bilibili 影片**：嵌入式播放器搭配時間戳逐字稿雙向聯動，點擊時間戳跳轉影片秒數，反白逐字稿可召喚類比解釋並自動綁定時間錨點；若無 CC 字幕則自動啟用雲端多模態／音軌轉錄備援（`yt-dlp` + `ffmpeg` + Gemini / Whisper API）。
6. **隨選降維追問（Contextual Analogy Chat）**：
   * 在閱讀視窗中框選任何一段話或陌生術語，一鍵呼叫「用我熟悉的領域翻譯這段」，支援多輪追問與將精彩問答一鍵釘選為該段落筆記。
7. **基礎文獻庫管理與知識可攜匯出**：
   * 列表/卡片檢視、切換生命週期（`待探索星塵` / `精讀恆星` / `已轉化產出`）、關鍵字檢索、一鍵匯出為標準 **Markdown + YAML Frontmatter** 壓縮包。
8. **隱性行為埋點（為 Phase 2 鋪路）**：
   * 靜默記錄閱讀打開、章節停留心跳、切換焦距層級、畫線與追問紀錄至 `interaction_events`。

### 1.2 本階段明確不做（Out of Scope，留待後續階段）
* 每日主動跨領域論文推播與自動抓新論文排程（Phase 2）。
* 去領域化全庫推薦排序與品味滑桿（Phase 2；但 Phase 1 可在入庫背景測試骨架抽取或先預留欄位）。
* 2D/3D 知識星圖畫布與雙論文碰撞工作台（Phase 3）。
* MCP Server 對外協定與外部 AI 助手串接（Phase 4）。

---

## 2. 頁面與互動流程設計（UI/UX Flow）

### 2.1 首次登入與 Onboarding 流程
1. 使用者註冊並首次登入後，檢查 `user_profiles.onboarding_completed`。若為 `false`，導向全螢幕、低壓迫感的 **3 步 Onboarding 引導頁**：
   * **Step 1：你的探索雷達（興趣領域）**
     * 提供跨學科預設分類（電腦科學與 AI、生物與神經科學、物理與複雜系統、經濟與賽局、設計與人機互動、材料與能源等）＋自由輸入標籤。
   * **Step 2：你的母語座標（最熟悉的領域）**
     * 引導語：「告訴我你最熟悉哪一行的運作邏輯，未來讀到陌生論文時，我會用這個領域的概念幫你做類比翻譯。」
     * 支援輸入具體背景與程度（例：`分散式系統後端開發 5 年`、`高中物理與基礎統計`）。
   * **Step 3：AI 引擎與閱讀風格確認**
     * 預設選中「**雲端 API（推薦開箱體驗）**」，並簡潔呈現各用途預設模型及「何時該考慮本地模型」的說明卡片（可先跳過直接開始，之後在設定頁微調或填入 BYOK）。

### 2.2 主工作台與沉浸式閱讀艙（Reader Cabin）
* **文獻庫首頁 (`/library`)**：
  * 頂部極簡「匯入入口」（拖曳 PDF / 貼上 arXiv URL）＋ 生命週期狀態篩選（全部 / 星塵 / 恆星 / 已產出）。
  * 論文卡片維持視覺呼吸感，只顯示：標題、領域標籤、一句話核心意象（若已生成）、消化狀態徽章。
* **閱讀艙 (`/papers/:id`)**：採清爽雙欄／可收合三欄佈局：
  * **左側（佔比 ~60%）**：**三段式焦距切換條**置於頂部：
    * `[ 1. 宏觀意象 ]`：呈現白話痛點故事、核心招式對比卡、概念架構圖（入庫 10 秒內可用）。
    * `[ 2. 個人錨點 ]`：顯示「這篇與你之前讀過的《X》《Y》有何繼承/改良/對立關係」（若庫中尚無足夠文獻，友善提示目前是第一批種子）。
    * `[ 3. 精讀與微觀 ]`：乾淨重排後的論文正文 + KaTeX 公式；每個章節標題旁有「🔍 幫我拆解這節公式與盲點」按鈕；右上角提供「查看原版 PDF 頁面」抽屜切換。
  * **右側（佔比 ~40%，可收合）**：**隨選降維追問艙 & 筆記本**
    * 當使用者在左側反白選取文字時，浮現輕量氣泡：`[ 用我的背景類比解釋 ]`、`[ 畫線收藏 ]`、`[ 提問 ]`。
    * 點擊後右側自動帶入該段引文與使用者設定的 `familiar_domains`，以串流方式回答，並可一鍵「收錄至這篇的個人筆記」。

---

## 3. 資料模型與 API 規格（Backend Specs）

### 3.1 本階段須落地的資料庫 Tables（透過 Alembic 建立）
參照 `00_MASTER_SPEC.md` 第 4 節，建立以下表：
* `users`
* `user_profiles`（含 `interest_domains`, `familiar_domains`, `reading_preferences`, `model_preferences`, `onboarding_completed`）
* `papers`（含 `lifecycle_stage`, `parse_status`, `pdf_storage_key`, `primary_discipline`）
* `paper_blocks`（儲存結構化段落、`bbox`、`latex_raw`）
* `paper_artifacts`（快取 `macro_overview`, `micro_section`, `memory_anchors`, `user_highlight`, `qa_note`）
* `interaction_events`（事件型態：`open_paper`, `dwell_heartbeat`, `switch_layer`, `highlight_text`, `ask_analogy`, `change_lifecycle`）
* `model_usage_logs`（記錄 `task_type`, `provider`, `model`, `tokens`, `latency_ms`）

### 3.2 核心 REST & SSE API 端點

| 方法與路徑 | 用途說明 | 備註 |
| :--- | :--- | :--- |
| `POST /api/v1/auth/register` / `login` | 註冊與登入，核發 JWT | 支援單人快速體驗與多人隔離 |
| `GET / PUT /api/v1/profile/onboarding` | 讀取/提交興趣領域、熟悉背景與偏好 | 完成後設定 `onboarding_completed = true` |
| `GET / PUT /api/v1/settings/models` | 取得目前各用途模型配置與「雲端/本地推薦矩陣」 | 回傳 `ModelAdvisoryService` 推薦原因 |
| `POST /api/v1/settings/models/test` | 測試雲端 API Key 或本機 Ollama URL 連通性 | 確保切換模型前驗證成功 |
| `POST /api/v1/papers/import` | 匯入論文（Multipart PDF 或 JSON `{arxiv_url}`） | 回傳 `paper_id` 並觸發背景解析 |
| `GET /api/v1/papers` | 列出個人文獻庫（支援 `lifecycle_stage`, `q` 篩選） | 強制過濾 `user_id` |
| `GET /api/v1/papers/{id}` | 取得論文詳情、狀態與 `paper_blocks` | 包含已快取的 `macro_overview` |
| `PATCH /api/v1/papers/{id}/lifecycle` | 更新消化狀態（`stardust` / `star` / `transformed`） | 同步寫入 `interaction_events` |
| `POST /api/v1/papers/{id}/macro` (SSE) | 串流生成／讀取「宏觀意象層」並快取 | 僅讀摘要與首尾章節以確保 < 10s 完成 |
| `POST /api/v1/papers/{id}/anchors` | 取得「個人記憶錨點層」比對結果 | 比對同使用者其他論文摘要與筆記 |
| `POST /api/v1/papers/{id}/micro/{section_key}` (SSE) | 按需串流生成特定章節的公式拆解與實驗盲點 | 生成後寫入 `paper_artifacts` 快取 |
| `POST /api/v1/papers/{id}/ask` (SSE) | 隨選框選降維追問（帶入 `selected_text`, `block_id`, `question`） | 自動注入 `user_profiles.familiar_domains` |
| `POST /api/v1/papers/{id}/notes` | 儲存畫線重點或釘選問答筆記 | 支援綁定 `block_id` |
| `POST /api/v1/events` | 批次接收前端閱讀停留心跳與互動事件 | 供 Phase 2 計算品味畫像 |
| `GET /api/v1/export/markdown` | 打包下載個人文獻筆記與摘要 `.zip`（Markdown Vault） | 保障知識主權 |

---

## 4. 關鍵技術實作細節

### 4.1 漸進式入庫管線（Ingestion Pipeline）
1. **檔案接收與去重**：計算 PDF SHA-256 或檢查 `external_id`（如 `arxiv:2401.xxxxx`），避免同一使用者重複匯入。
2. **版面解析（`pdf_parser`）**：
   * 呼叫 Docling（或設定 fallback 至 PyMuPDF 區塊抽取）將 PDF 解析為 `List[ParsedBlock]`。
   * 解析完成後將 `parse_status` 改為 `ready`。
3. **15 秒快速宏觀層（`macro_overview`）**：
   * 抽取出 Title、Abstract、Introduction 前 1500 字、Conclusion 與圖表說明，送入 `ModelRouter.complete(TaskType.MACRO_OVERVIEW)`，輸出結構化 JSON：
     * `one_line_hook`（一句話看懂這篇在幹嘛）
     * `pain_point_story`（白話痛點故事）
     * `core_trick`（核心解題招式，並附帶針對使用者 `familiar_domains` 的初步類比）
     * `mermaid_diagram`（核心流程直覺圖，前端安全渲染並附語法錯誤 fallback）
     * `worth_deep_reading_for`（適合什麼情境的人深讀）

### 4.2 雲端與本地模型路由（Phase 1 實作範圍）
* `ModelRouter` 實作統一介面，支援：
  * **Cloud Providers**：Gemini API（預設）、OpenAI-compatible（支援 OpenAI / DeepSeek / OpenRouter）、Anthropic。
  * **Local Provider**：Ollama REST API（`http://localhost:11434` 或使用者自訂 Endpoint）。
* **推薦引擎 UI 提示邏輯（Phase 1 版）**：
  * 當使用者開啟模型設定頁時，系統顯示明確建議：「**目前預設全雲端 API，能提供最佳的跨領域類比與公式拆解品質**；若未來您會匯入未公開機密文稿，或進入 Phase 2 每天自動索引數百篇論文，屆時可考慮將『初步摘要』或『Embedding』切換為本地 Ollama 模型。」

---

## 5. Phase 1 驗收標準（Acceptance Criteria）

- [ ] 新帳號註冊後，系統能引導完成 Onboarding 並正確保存 `interest_domains` 與 `familiar_domains`。
- [ ] 上傳一篇雙欄含數學公式的英文 PDF（10～20 頁），能在背景完成段落與 LaTeX 解析，且閱讀艙可正常顯示公式。
- [ ] 點開新匯入論文後，能在 15 秒內看到串流產出的「宏觀意象層」，且類比說明確實結合了 Onboarding 填寫的熟悉領域。
- [ ] 切換至「微觀嚴謹層」點擊特定章節，可串流拆解公式符號並提示實驗潛在盲點，二次開啟時直接讀取快取不再重複消耗 Token。
- [ ] 框選正文任一段落並追問，能獲得結合背景領域的白話類比回答，並可一鍵存為筆記。
- [ ] 匯出 Markdown Vault 壓縮檔，解壓後每篇論文皆含清晰 YAML Frontmatter、三層摘要與個人筆記。
- [ ] `interaction_events` 資料表能正確記錄開啟、停留、切層、畫線與生命週期變更事件（**Phase 2 接續必須檢查項**）。
