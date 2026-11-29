# Phase 4 開發規格書：MCP 開放協定與多代理協作中樞

> **所屬總綱**：[00_MASTER_SPEC.md](./00_MASTER_SPEC.md)
> **前置依賴**：Phase 1～3 所有核心 Python Services（`reading_service`、`isomorphism_service`、`nebula_service`、`collision_service`、`insight_service`）皆已完成解耦與多租戶 `user_id` 隔離。
> **階段目標**：透過標準 **MCP（Model Context Protocol）** 對外開放使用者的個人學術星雲與內建「學術大腦」，支援**網站部署遠端連線**與**本機開發助手串接**，實現「外部執行 Agent × 內建學術大腦」跨視窗多腦聯合會診。
> **核心驗證指標**：使用者在本機寫程式或規劃專案時，外部 AI 助手能不經人工複製貼上，直接透過 MCP 檢索個人已讀論文與星圖關聯、向內建學術大腦發起會診，並將討論結晶寫回星雲。

---

## 1. Web App 部署情境下的 MCP 雙模連線架構

因為本系統定位為**可部署為網站分享的 Web App**，外部本機 AI 助手（如 Antigravity、Cursor、Claude Desktop、Windsurf 等）未必跟資料庫跑在同一台機器上，因此採用**雙模相容架構**：

### 模式 A：Remote MCP Server（主要推薦，支援網站部署）
* 直接由 FastAPI 後端掛載標準 **Streamable HTTP MCP Endpoint**（`/mcp`）。
* 外部客戶端只需在設定檔填入網址與 Personal Access Token（PAT）：
  * URL：`https://your-nebula-domain.com/mcp`
  * Header：`Authorization: Bearer neb_live_xxxxxxxxxxxx`
* 優點：零本機安裝、支援多裝置與團隊帳號各自連入自己的知識星雲。

### 模式 B：輕量本機 Stdio Bridge（相容模式）
* 在 `packages/mcp-bridge` 提供極輕量 Python / Node 轉接 CLI（可透過 `uvx` 或 `npx` 執行），供僅支援 `stdio` 的舊版客戶端使用，將 `stdio` 請求加上使用者 Token 轉發至遠端 Web App 的 `/mcp` 或 REST API。

---

## 2. MCP 能力介面設計（Resources, Tools, Prompts）

所有 MCP 請求皆經由 Token 解析出唯一 `user_id` 與授權範圍（Scopes），並直接調用 Phase 1～3 既有的 Service 層。

### 2.1 MCP Resources（標準化唯讀知識資產）

| Resource URI | 說明 | 權限需求 |
| :--- | :--- | :--- |
| `nebula://library/index` | 個人文獻庫索引（含標題、領域、生命週期 `stardust/star/transformed` 與一句話意象） | `read:library` |
| `nebula://paper/{paper_id}/multiscale` | 取得該論文完整多尺度內容（宏觀意象層、微觀拆解快取與個人筆記） | `read:library` |
| `nebula://paper/{paper_id}/skeleton` | 取得去領域化「問題骨架」JSON | `read:library` |
| `nebula://nebula/neighbors/{paper_id}` | 取得某篇論文在星圖上的一度關聯鄰居與關係類型（繼承/改良/對立/同構） | `read:library` |
| `nebula://taste/profile` | 取得使用者的興趣範圍、熟悉背景與解題美學品味摘要 | `read:library` |

### 2.2 MCP Tools（主動檢索與多腦聯合會診）

1. **`search_papers_by_problem_structure`**
   * **用途**：讓外部 Agent 直接輸入目前手頭上遇到的「工程／研究矛盾描述」，尋找個人庫（及可選跨領域探索池）中解題骨架同構的論文。
   * **參數**：`problem_description (str)`, `cross_domain_only (bool = false)`, `lifecycle_filter (list[str])`, `top_k (int = 5)`
   * **回傳**：論文列表 + 結構同構原因 + 關鍵機制摘要。
2. **`get_paper_details_and_notes`**
   * **用途**：精準拉取某篇論文的特定章節原文、微觀公式解析與使用者過往畫線／問答筆記。
   * **參數**：`paper_id (UUID)`, `include_blocks (bool)`, `section_filter (str | null)`
3. **`consult_academic_brain`（核心多腦會診工具）**
   * **用途**：外部「執行夥伴 Agent」把目前專案架構難題、程式碼設計瓶頸或企畫衝突傳進來，呼叫內建「學術大腦」結合使用者已讀文獻進行聯合會診。
   * **參數**：
     * `project_context (str)`：外部專案背景與當前實作限制
     * `question (str)`：想請教的架構／理論問題
     * `referenced_paper_ids (list[UUID] | null)`：指定參考論文（若未指定，系統自動用雙向量檢索最相關的 3～5 篇個人已讀論文）
   * **內部執行邏輯（`BrainOrchestrator`）**：
     1. 撈取相關論文的 `paper_skeletons`、使用者個人畫線筆記（`paper_artifacts`）與星圖關聯邊（`graph_edges`）。
     2. 透過 `ModelRouter.complete(TaskType.ACADEMIC_BRAIN_MCP)` 進行「理論對照實務」推理：指出哪些論文機制可遷移、實務落地會有什麼邊界風險、並嚴格標註論點來自哪幾篇文獻與哪段筆記。
   * **回傳**：結構化理論建議、遷移方案對比表、風險警示與引用來源 ID。
4. **`save_insight_card`（雙向回寫沉澱）**
   * **用途**：外部 Agent 與使用者討論出定案後，將「理論 × 實作」的結論直接存為一張 `insight_card`，掛載回知識星圖並與來源論文建立關聯邊。
   * **參數**：`title`, `content_md`, `source_paper_ids`, `external_project_name`
5. **`sync_external_workspace_context`（外部工作區上下文感知擴充）**
   * **用途**：允許外部 Agent 主動回報使用者目前正在開發/研究的專案主題與技術棧（經使用者授權後寫入 `workspace_contexts`）。
   * **延伸效果**：Phase 2 的每日跨界推薦與 Phase 1 的降維類比，會主動參考這個「當前進行中任務」，讓論文推薦貼合手邊工作！

### 2.3 MCP Prompts（預設會診範本）
* `architecture_review_with_nebula`：引導外部 Agent 先搜尋結構同構論文，再呼叫 `consult_academic_brain` 做架構審查。
* `literature_to_implementation_plan`：引導外部 Agent 讀取指定論文的微觀層與機制骨架，轉譯為具體程式碼實作計畫。

---

## 3. 安全認證、權限與稽核設計

因為是公開可部署的 Web App，MCP 介面必須具備完善的多租戶安全控制：

1. **Scoped Personal Access Tokens (`mcp_tokens`)**：
   * 資料庫只存 Token Hash（如 SHA-256），建立時僅顯示一次明文（格式：`neb_live_...`）。
   * 支援細粒度 Scope 勾選：
     * `read:library`（只允許檢索文獻與筆記）
     * `consult:brain`（允許呼叫學術大腦推演，會消耗使用者的模型額度）
     * `write:insights`（允許寫入靈感卡與更新外部專案上下文）
   * 支援隨時一鍵撤銷（Revoke）與設定過期時間。
2. **速率限制與額度保護**：針對 `consult_academic_brain` 實施 Per-User Rate Limit 與單次 Token 上限保護，防止外部 Agent 進入無窮迴圈狂呼 LLM。
3. **透明稽核紀錄（`mcp_audit_logs`）**：每次外部 Agent 呼叫 MCP 皆記錄 `token_id`、`tool_name`、`query_summary`、`referenced_paper_ids`、`tokens_used`、`created_at`。

---

## 4. 資料庫遷移與前端整合中心

### 4.1 Alembic 新增資料表
1. **`mcp_tokens`**：`id`, `user_id`, `name`（例：`My Laptop Cursor`）, `token_hash`, `token_prefix`, `scopes (JSONB)`, `last_used_at`, `expires_at`, `revoked_at`, `created_at`。
2. **`mcp_audit_logs`**：`id`, `user_id`, `token_id`, `client_name`, `method_or_tool`, `request_summary`, `status`, `tokens_used`, `latency_ms`, `created_at`。
3. **`workspace_contexts`**：`id`, `user_id`, `project_name`, `active_topics (JSONB)`, `current_challenges_md`, `updated_at`（供「外部工作區上下文感知」使用）。

### 4.2 前端「外部代理協作中心」(`/integrations/mcp`)
* **一鍵連線設定精靈**：
  * 建立 Token 後，直接產生各主流工具（Antigravity / Claude Desktop / Cursor / Windsurf）可一鍵複製的 JSON 設定片段（自動帶入目前部署網域與 Token）。
* **多腦會診時間軸（Consultation Feed）**：
  * 以時間軸呈現外部 Agent 什麼時候來查過哪篇論文、問過什麼架構問題、又沉澱了哪幾張靈感卡回星圖，讓「跨視窗協作」對使用者完全透明可控。
* **模型策略提示**：顯示 `academic_brain_mcp` 建議使用雲端強模型，並可選擇若外部 Agent 已經是頂規模型，可切換為「輕量純檢索模式（減少二次潤飾 Token 消耗）」。

---

## 5. Phase 4 驗收標準（Acceptance Criteria）與全案上線檢查

- [ ] 使用者可在 Web UI 產生具指定 Scope 的 `mcp_token`，並取得可複製的連線設定。
- [ ] 使用外部支援 Remote MCP（或本機 Stdio Bridge）的 AI 助手成功連線後，能列出當前帳號的 `nebula://library/index`，且**絕對無法讀取到其他註冊帳號的論文**（多租戶隔離測試）。
- [ ] 在外部開發環境模擬「遇見系統瓶頸」提問時，外部 Agent 能自動呼叫 `search_papers_by_problem_structure` 與 `consult_academic_brain`，取得結合已讀論文與筆記的具體理論建議。
- [ ] 外部 Agent 呼叫 `save_insight_card` 後，回到 Web App `/nebula` 星圖即可看到新長出的結晶節點與來源論文連線。
- [ ] 若外部 Agent 呼叫 `sync_external_workspace_context` 更新正在開發的專案主題，Phase 2 的推薦與 Phase 1 的類比回應能感知並貼合該任務脈絡。
- [ ] Web App 具備完整 `docker-compose.yml`（Web + API + Postgres/pgvector + Redis）與雲端部署環境變數清單，可一鍵部署為公開網站供他人註冊體驗。
