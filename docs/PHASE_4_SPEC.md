# Phase 4 開發規格書：本機桌面端 MCP 開放協定與外部代理協作

> **所屬總綱**：[00_MASTER_SPEC.md](./00_MASTER_SPEC.md)
> **前置依賴**：Phase 1～3 所有核心 Python Services（`reading_service`、`embedding_service`、`discovery_service`、`nebula_service`、`anchor_service`、`collision_service`、`insight_service`、`taste_service`）皆已完成解耦與 `user_id` 資料隔離，並以本機 SQLite（`data/academic_nebula.db`）＋單機桌面瀏覽器視窗（`LearningLibrary.exe`／`launcher.py`）運作。
> **階段目標**：透過標準 **MCP（Model Context Protocol）** 對同一台電腦上的外部開發與研究用 AI 助手（如 Antigravity、Cursor、Claude Desktop、Windsurf、Claude Code 等）開放個人書庫索引、知識星圖與內建「文獻助手」，實現**即使未開啟桌面視窗也能直接讀寫書庫與筆記**，同時保留未來擴展為公開 Web 部署的相容性。
> **核心驗證指標**：使用者在本機寫程式、看論文或規劃專案時，外部 AI 助手能不經人工複製貼上，透過本機 `stdio`（或 APP 開啟時的 `127.0.0.1` HTTP）MCP 直接檢索個人已讀論文、段落交聯與關聯圖，依需求選擇「零額外費用純檢索」或「內建文獻大腦諮詢」，並將討論結晶以想法卡片寫回知識星圖。

---

## 1. 本機桌面端瀏覽器 APP 的 MCP 雙模連線架構

在目前**單機桌面端瀏覽器 APP** 架構下（參見 `launcher.py` 與 `scripts/build_portable.ps1`），系統預設僅綁定本機 `127.0.0.1`、動態選取可用埠（`8000..8019`，記錄於 `data/running.json`），且**關閉桌面視窗即自動結束 FastAPI 伺服器**。
若像傳統網站版一樣把 Remote HTTP 當作唯一入口，會遇到「沒開書庫視窗就連不到 MCP」與「動態埠號導致設定檔失效」兩大痛點。因此本階段採**「本機 Stdio 為主、Localhost HTTP 為輔」**的雙模架構（完全不需要額外安裝 Node.js、`uvx` 或 `npx`）：

### 模式 A：內建本機 Stdio MCP Server（桌面端首選推薦，免開視窗即可直連）
* 由外部 AI 助手直接透過 `stdio` 啟動本軟體內建的 MCP 執行入口，與桌面視窗共用同一份 `data/academic_nebula.db` 與 `data/storage/`：
  * **可攜式打包版**：`D:\...\LearningLibrary-win64\LearningLibrary.exe --mcp`
  * **開發環境版**：`D:\Learning\apps\api\.venv\Scripts\python.exe -m app.mcp_server`
* 認證身分透過 `--token` 或環境變數 `NEBULA_MCP_TOKEN`（`neb_local_...`）解析出對應 `user_id`，維持既有帳號多租戶／多使用者隔離。
* 所有執行期日誌（Logging）強制導向 `stderr` 或 `data/mcp.log`，確保 `stdout` 純淨無雜訊、符合 MCP JSON-RPC 規範。
* **優點**：
  * **零外部執行環境依賴**：打包後的單一 `LearningLibrary.exe` 即內含完整 MCP Server。
  * **隨開隨用、不必固定埠號**：寫程式時就算沒打開 LearningLibrary 桌面視窗，外部 IDE／Agent 依然能立即讀寫你的書庫與想法卡片。

### 模式 B：本機 Localhost Streamable HTTP MCP（`127.0.0.1` 相容與未來網站化預留）
* 由 FastAPI 後端直接掛載標準 **Streamable HTTP MCP Endpoint**（`/mcp`），預設嚴格僅接受本機連線（`127.0.0.1`），並透過 `Authorization: Bearer neb_local_xxxxxxxxxxxx` 驗證：
  * URL：`http://127.0.0.1:8000/mcp`（或 `data/running.json` 記錄之目前運行埠號；可選擇透過環境變數 `NEBULA_PORT` 固定埠號）
* **適用情境**：
  * 使用者正好開啟桌面 APP 閱讀／操作，且外部工具偏好 HTTP MCP 連線（如只吃 URL 的本地代理工具）。
  * 未來若系統決定改為雲端公開 Web 網站部署，即可直接沿用同一套 `/mcp` HTTP 端點，無需推翻重寫。

---

## 2. MCP 能力介面設計（Resources, Tools, Prompts）

所有 MCP 請求皆經由 Token 解析出唯一 `user_id` 與授權範圍（Scopes），並直接復用 Phase 1～3 既有的純 Python Service 層（不與 FastAPI Router 耦合）。

### 2.1 MCP Resources（標準化唯讀知識資產）

| Resource URI | 說明 | 權限需求 |
| :--- | :--- | :--- |
| `nebula://library/index` | 個人文獻庫索引（含標題、領域、進度 `stardust/star/transformed`、一句話摘要與建立時間） | `read:library` |
| `nebula://paper/{paper_id}/multiscale` | 取得該論文完整分層內容（白話總覽 `macro_overview`、章節解析快取 `micro_section` 與個人畫線／問答筆記） | `read:library` |
| `nebula://paper/{paper_id}/skeleton` | 取得抽離專有名詞的問題結構 JSON（`paper_skeletons`） | `read:library` |
| `nebula://nebula/neighbors/{paper_id}` | 取得某篇論文在知識星圖上的鄰居、段落交聯摘錄與語意關係類型（繼承／改良／對立／思路相通／靈感來源） | `read:library` |
| `nebula://insights/list` | 取得使用者的想法卡片清單（雙論文概念碰撞結晶、研究問題樹與閱讀洞見） | `read:library` |
| `nebula://taste/profile` | 取得使用者的興趣範圍、熟悉背景領域與閱讀偏好五維摘要 | `read:library` |

### 2.2 MCP Tools（主動檢索與協作討論）

1. **`search_papers_by_problem_structure`**
   * **用途**：讓外部 Agent 直接輸入目前手頭上遇到的「工程／研究問題描述」，使用現有雙向量空間（`domain_embedding` / `structure_embedding` 與餘弦相似度，無需 Postgres/pgvector）搜尋個人庫（及可選探索池）中解題邏輯相通的論文。
   * **參數**：`problem_description (str)`, `cross_domain_only (bool = false)`, `lifecycle_filter (list[str] | null)`, `top_k (int = 5)`
   * **回傳**：論文列表 + 結構／領域匹配分數 + 核心矛盾與關鍵機制摘要。
2. **`get_paper_details_and_notes`**
   * **用途**：精準拉取某篇論文的特定章節原文（`paper_blocks`）、細節解析快取、歷史段落交聯（`graph_edges`）與使用者過往畫線／問答筆記（`paper_artifacts`）。
   * **參數**：`paper_id (UUID)`, `include_blocks (bool = true)`, `section_filter (str | null)`
3. **`consult_academic_brain`（核心文獻諮詢工具，支援本機省 Token 雙模式）**
   * **用途**：外部開發助手把目前專案架構難題、程式碼設計瓶頸或企畫衝突傳進來，結合使用者已讀文獻提供依據與建議。
   * **參數**：
     * `project_context (str)`：外部專案背景與當前實作限制
     * `question (str)`：想請教的架構／理論問題
     * `referenced_paper_ids (list[UUID] | null)`：指定參考論文（若未指定，自動以問題骨架與雙向量檢索最相關的 3～5 篇個人已讀論文）
     * `mode ("retrieval_only" | "deep_consult" = "retrieval_only")`：
       * **`retrieval_only`（桌面端預設推薦，零額外 LLM API 費用）**：直接打包相關論文的問題骨架、關鍵原文段落、個人畫線筆記、段落交聯與關聯邊回傳給外部已付費／頂規主 Agent 自行推理，避免同一題重複扣兩次雲端模型費用。
       * **`deep_consult`（內建文獻大腦深度推理）**：透過 `ModelRouter.complete(TaskType.ACADEMIC_BRAIN_MCP)`（支援 BYOK 雲端模型或本機 Ollama）產出「理論對照實務」結構化建議、方案對比表與風險警示，並嚴格標註論點來自哪幾篇文獻與哪段筆記。
4. **`save_insight_card`（雙向回寫存檔）**
   * **用途**：外部 Agent 與使用者討論出定案後，直接呼叫 `insight_service.create_insight_card` 將結論存為一張 `insight_card`，掛載回 `/nebula` 知識星圖並與來源論文建立 `collided_from` 關聯邊（匯出 Markdown 時同步收錄於 `insights/`）。
   * **參數**：`title`, `content_md`, `source_paper_ids`, `external_project_name (str | null)`
5. **`sync_external_workspace_context`（外部工作區主題同步）**
   * **用途**：允許外部 Agent 主動回報使用者目前正在開發／研究的專案主題、技術棧與卡關點（寫入 `workspace_contexts`）。
   * **延伸效果**：Phase 2 的每日跨領域推薦與 Phase 1 的白話類比，會主動參考這個「當前進行中任務」，讓推薦貼合目前開發需求；介面端也可一鍵停用或清除同步上下文。

### 2.3 MCP Prompts（預設討論範本）
* `architecture_review_with_nebula`：引導外部 Agent 先搜尋相似解法論文，再呼叫 `consult_academic_brain` 做架構審查。
* `literature_to_implementation_plan`：引導外部 Agent 讀取指定論文的細節層與機制骨架，轉譯為具體程式碼實作計畫。

---

## 3. 本機桌面端安全認證、並發存取與稽核設計

雖然主要作為單機桌面端瀏覽器 APP 使用，為防止本機其他程式／誤操作越權、避免寫爆使用者自己的 BYOK API 額度，並支援同一台電腦上的多帳號隔離，仍保留完整本地安全防線：

1. **Scoped Local Access Tokens (`mcp_tokens`)**：
   * 資料庫只存 Token Hash（SHA-256），建立時僅顯示一次明文（格式：`neb_local_...`）。
   * 支援細粒度 Scope 勾選：
     * `read:library`（只允許檢索文獻、筆記、星圖鄰居與想法卡）
     * `consult:brain`（允許呼叫 `deep_consult` 內建模型推演，會消耗使用者自備的 API 額度或本機算力）
     * `write:insights`（允許寫入想法卡片與更新當前工作區上下文）
   * 支援隨時一鍵撤銷（Revoke）與設定過期時間（或設為本機長期有效）。
2. **純本機網路邊界（Localhost-Only Guard）**：
   * HTTP 模式 `/mcp` 預設僅綁定並接受 `127.0.0.1`／`::1` 來源連線，不對區域網路開放；所有查詢同樣強制帶入 `WHERE user_id = token_user_id`。
3. **SQLite 雙程序並發安全規範（WAL 模式＋忙碌逾時）**：
   * 因桌面視窗的 FastAPI 與外部 Agent 啟動的 `--mcp stdio` 子行程可能**同時讀寫同一份 `data/academic_nebula.db`**，本階段必須在資料庫初始化與 `--mcp` 連線時統一啟用 `PRAGMA journal_mode=WAL;` 與足夠的 `busy_timeout`（例如 `>= 5000ms`），確保雙邊同時讀寫不出現 `database is locked` 錯誤。
4. **速率限制與額度保護**：
   * 針對 `consult_academic_brain`（尤其 `deep_consult` 模式）實施 Per-Token Rate Limit 與單次 Token 上限保護，防止外部 Agent 陷入無窮迴圈耗盡使用者的 API Key 額度或卡死本機 Ollama。
5. **透明稽核紀錄（`mcp_audit_logs`）**：
   * 每次外部 Agent 呼叫 MCP 皆寫入 `token_id`、`client_name`（或連線模式 `stdio` / `http`）、`method_or_tool`、`request_summary`、`referenced_paper_ids`、`tokens_used`、`latency_ms`、`created_at`。

---

## 4. 資料庫遷移、桌面打包整合與前端協作中心

### 4.1 資料庫遷移（SQLite + Alembic 雙軌相容）
延續既有 `alembic/versions/0003_phase3_nebula_collision.py` 與 `database.py` 的 SQLite／PostgreSQL 跨庫設計（JSON 欄位統一採用專案既有的 `JSONType`）：

1. **Alembic 遷移檔**：`0004_phase4_mcp_integration.py`（`down_revision = "0003_phase3_nebula_collision"`），並同步確保 `init_db()` 可於可攜式首次啟動時自動建表。
2. **`mcp_tokens`**：`id`, `user_id`, `name`（例：`My Laptop Antigravity`）, `token_hash`, `token_prefix`, `scopes (JSONType)`, `last_used_at`, `expires_at`, `revoked_at`, `created_at`。
3. **`mcp_audit_logs`**：`id`, `user_id`, `token_id`, `transport`（`stdio` | `http`）, `client_name`, `method_or_tool`, `request_summary`, `status`, `tokens_used`, `latency_ms`, `created_at`。
4. **`workspace_contexts`**：`id`, `user_id`, `project_name`, `active_topics (JSONType)`, `current_challenges_md`, `is_active (Boolean)`, `updated_at`（供「外部工作區上下文感知」使用）。

### 4.2 桌面啟動器與可攜式打包整合（`launcher.py` / `LearningLibrary.spec`）
1. **`apps/api/launcher.py` 擴充 `--mcp` 旗標**：
   * 當以 `LearningLibrary.exe --mcp` 啟動時，跳過 Web 伺服器開埠、`running.json` 寫入、瀏覽器視窗啟動與 `browser_profile` 鎖檢查，直接初始化環境變數／資料庫並進入 `stdio` MCP Server 主迴圈（使用前需至少於桌面 APP 登入建立過帳號與 Token）。
2. **`apps/api/LearningLibrary.spec`**：
   * 將官方 `mcp` Python SDK 及相關依賴加入 `hiddenimports`，確保 `scripts/build_portable.ps1` 產出的獨立版 `LearningLibrary.exe` 無需使用者電腦安裝 Python 即可支援 `--mcp`。

### 4.3 前端「外部代理協作中心」(`/integrations/mcp`)
* **一鍵本機連線設定精靈（自動偵測運行環境）**：
  * 建立 Token 後，前端自動偵測目前屬於「可攜式執行檔版（自動帶出 `LearningLibrary.exe --mcp`）」或「開發原始碼版（自動帶出 `.venv\Scripts\python.exe -m app.mcp_server`）」，同時提供「本機 HTTP 模式（`http://127.0.0.1:<port>/mcp`）」分頁，生成 Antigravity / Claude Desktop / Cursor / Windsurf 可直接複製貼上的 JSON 設定檔（含絕對路徑與 Token）。
* **本機連線與並發健康檢查**：
  * 顯示目前資料庫是否為 WAL 模式、活躍 Token 數量、`stdio`／`http` 最近一次呼叫時間，讓使用者不需開終端機就能確認環境就緒。
* **協作紀錄時間軸（Consultation Feed）與工作區上下文管理**：
  * 以時間軸呈現外部 Agent 何時來查過哪篇論文、執行了純檢索或深度諮詢、又寫回哪幾張想法卡，並能檢視或一鍵清除外部寫入的 `workspace_contexts`。
* **模型策略與首次開啟引導**：
  * 提供 `retrieval_only`（省 Token 推薦）與 `deep_consult`（可選模型）說明與預設建議；首次進入頁面依循全系統「APP 啟動首次使用自動展開教學」設計，附白話圖解引導完成第一個外部工具串接。

---

## 5. Phase 4 驗收標準（桌面端瀏覽器 APP 版）

- [ ] 使用者可在桌面端 UI（`/integrations/mcp`）產生具指定 Scope 的 `mcp_token`，並一鍵複製可直接使用的本機設定 JSON（`LearningLibrary.exe --mcp`、開發版 `.venv` 或 `http://127.0.0.1:<port>/mcp`）。
- [ ] **免開視窗 Stdio 實測**：在桌面瀏覽器 APP 視窗完全關閉的狀態下，外部 AI 客戶端透過 `stdio` 啟動 MCP Server 連線成功，能列出當前帳號的 `nebula://library/index` 與 `nebula://insights/list`，且**絕對無法讀取到同一資料庫中其他帳號的論文**（多帳號 `user_id` 隔離測試）。
- [ ] **SQLite 並發實測**：桌面瀏覽器 APP 開啟進行閱讀與星圖操作期間，外部 AI 助手同時透過 `stdio` 或 `/mcp` 進行檢索與寫入，全程無 `database is locked` 錯誤。
- [ ] **雙模式諮詢實測**：外部 Agent 呼叫 `search_papers_by_problem_structure` 與 `consult_academic_brain` 時，`retrieval_only` 模式能零額外 LLM 呼叫回傳結構化文獻依據；切換至 `deep_consult` 模式時能透過 `ModelRouter` 產出帶引用來源的理論對照建議並寫入稽核與用量紀錄。
- [ ] **雙向回寫與上下文感知實測**：外部 Agent 呼叫 `save_insight_card` 後，開啟桌面 APP `/nebula` 即可看到新增的菱形想法卡與 `collided_from` 連線；呼叫 `sync_external_workspace_context` 後，Phase 2 推薦與 Phase 1 類比能貼合當前外部開發主題。
- [ ] **可攜式打包相容性**：執行 `scripts/build_portable.ps1` 打包出的獨立版 `LearningLibrary.exe` 可無依賴執行 `--mcp` `stdio` 模式，並保留 FastAPI `/mcp` HTTP 端點作為未來網站化部署相容介面。
