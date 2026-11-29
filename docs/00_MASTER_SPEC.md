# 總理開發規格書（Master Architecture & Continuity Specification）

> **文件定位**：本文件為「跨領域個人學術星雲與多代理研究工作台」的最高架構準則（Single Source of Truth）。四個階段（Phase 1–4）皆依本文件定義的技術棧、資料模型、API 契約與目錄結構接續開發，確保任何階段實作時皆不需推翻前期架構。
> **產品需求來源**：[code_artifact.md](../code_artifact.md)

---

## 1. 系統願景與關鍵架構決策（Architecture Decision Records）

依據企畫書與使用者決策，確立以下五大架構原則：

| ADR 編號 | 決策主題 | 拍板方案 | 核心理由 |
| :--- | :--- | :--- | :--- |
| **ADR-01** | **產品型態與部署策略** | **Web App（SPA + API 後端）**，容器化支援單機與雲端多租戶部署 | 方便部署為網站分享給其他人使用；所有核心資料表自 Phase 1 即強制帶 `user_id` 隔離。 |
| **ADR-02** | **技術棧選型** | **前端**：React + TypeScript + Vite + Tailwind CSS<br>**後端**：Python 3.11+ + FastAPI | Python 在學術 PDF 解析（Docling/MinerU）、UMAP 降維、科學計算與 MCP SDK 上生態最完整；前後端透過 REST + SSE 解耦，利於獨立擴展與部署。 |
| **ADR-03** | **冷啟動與個人化起點** | **首次登入強制/引導式 Onboarding**，詢問興趣領域、熟悉背景與閱讀偏好 | 解決「降維類比需要基準語境」與「Phase 2 雙軌推薦冷啟動」兩大問題。 |
| **ADR-04** | **AI 模型路由策略** | **全部預設雲端 API**，並透過統一 `ModelRouter` 依用途提供「雲端 vs 本地模型」推薦矩陣 | 確保開箱即用最高推理品質與跨平台網頁部署體驗；同時保留 BYOK（自備金鑰）與進階切換本機（Ollama）的彈性。 |
| **ADR-05** | **知識主權與可攜性** | 結構化關聯存資料庫，原文/筆記/摘要/靈感卡隨時可一鍵匯出標準 **Markdown Vault + JSON** | 滿足網站分享的便利性，同時不將使用者的知識資產鎖死在單一平台中。 |

---

## 2. 推薦技術棧與專案目錄規範（Monorepo Layout）

### 2.1 技術棧清單

* **Frontend (`apps/web`)**
  * **框架**：React 18+ / TypeScript / Vite
  * **樣式與元件**：Tailwind CSS + shadcn/ui + Lucide Icons
  * **狀態與資料流**：TanStack Query（Server State）+ Zustand（UI / 畫布狀態）
  * **數學與圖表渲染**：KaTeX（公式渲染）、Mermaid / SVG（意象概念圖）、PixiJS 或 Sigma.js / Deck.gl（Phase 3 2D WebGL 星圖畫布）
* **Backend (`apps/api`)**
  * **框架**：FastAPI + Pydantic v2 + Uvicorn
  * **ORM 與遷移**：SQLAlchemy 2.0（Async）+ Alembic（**所有階段的資料庫變更必須透過 Alembic Migration 管理**）
  * **背景任務**：Phase 1 使用 FastAPI `BackgroundTasks` / `arq`（Redis）；Phase 2 起統一使用 `arq` 或 `Celery` 處理論文抓取與批次骨架抽取
  * **PDF 解析**：Docling（首選，支援雙欄、表格與公式結構化）或 MinerU；輸出保留 `block_id`、頁碼與座標的標準化結構
  * **科學計算與降維**：`numpy`, `scikit-learn`, `umap-learn`（Phase 3）
  * **MCP 協議**：官方 `mcp` Python SDK（Phase 4，支援 Streamable HTTP 與授權驗證）
* **資料庫與儲存 (`infra`)**
  * **主關聯資料庫**：PostgreSQL 16+（本地快速啟動可用 Docker Compose；開發測試可相容 SQLite，但生產部署以 PostgreSQL 為準）
  * **向量檢索**：PostgreSQL `pgvector` 擴充套件（**強烈建議**，可讓關聯查詢與雙向量篩選在同一個 Transaction / SQL 查詢內完成，大幅簡化部署與多租戶隔離）
  * **物件/檔案儲存**：抽象 `StorageBackend`（本地開發存 `./data/storage/{user_id}/...`；雲端部署無痛切換 S3 / Cloudflare R2）
  * **快取與佇列**：Redis（用於背景任務佇列與頻繁讀取的星圖/推薦快取）

### 2.2 Monorepo 標準目錄結構

後續各階段開發**必須嚴格遵守**以下目錄分工，避免檔案散亂或模組循環依賴：

```text
academic-nebula/
├── docs/                           # 企畫與各階段規格書（本目錄）
│   ├── 00_MASTER_SPEC.md
│   ├── PHASE_1_SPEC.md
│   ├── PHASE_2_SPEC.md
│   ├── PHASE_3_SPEC.md
│   └── PHASE_4_SPEC.md
├── apps/
│   ├── web/                        # React + Vite + TS 前端
│   │   ├── src/
│   │   │   ├── api/                # 統一 API Client 與 SSE Hooks（依 Phase 擴充）
│   │   │   ├── components/         # 共用 UI 與設計系統元件
│   │   │   ├── features/
│   │   │   │   ├── auth/           # Phase 1: 登入/註冊
│   │   │   │   ├── onboarding/     # Phase 1: 興趣與背景設定精靈
│   │   │   │   ├── library/        # Phase 1: 文獻庫與匯入
│   │   │   │   ├── reader/         # Phase 1+: 三段式降維閱讀艙
│   │   │   │   ├── settings/       # Phase 1+: 模型路由與雲端/本地建議面板
│   │   │   │   ├── discovery/      # Phase 2: 每日雙軌推播與品味畫像
│   │   │   │   ├── nebula/         # Phase 3: 動態知識星圖畫布
│   │   │   │   ├── collision/      # Phase 3: 雙論文碰撞畫布與靈感樹
│   │   │   │   └── mcp_hub/        # Phase 4: MCP 連線精靈與外部代理管理
│   │   │   └── stores/             # Zustand 全域狀態
│   └── api/                        # Python FastAPI 後端
│       ├── alembic/                # 資料庫版本遷移（跨 Phase 唯一 schema 歷史）
│       ├── app/
│       │   ├── core/               # config, security, database, storage, model_router
│       │   ├── models/             # SQLAlchemy ORM Models（依領域拆分）
│       │   ├── schemas/            # Pydantic Request/Response & LLM Structured Outputs
│       │   ├── services/
│       │   │   ├── pdf_parser/     # Phase 1: PDF -> ParsedBlocks
│       │   │   ├── reading/        # Phase 1+: 宏觀/錨點/微觀/隨選追問
│       │   │   ├── collector/      # Phase 2: OpenAlex / arXiv 論文抓取
│       │   │   ├── isomorphism/    # Phase 2: 去領域骨架抽取與雙向量推薦
│       │   │   ├── taste/          # Phase 2: 隱性行為收集與品味演化
│       │   │   ├── nebula/         # Phase 3: UMAP 座標與圖譜關聯
│       │   │   ├── collision/      # Phase 3: 雙論文碰撞推演
│       │   │   └── mcp/            # Phase 4: Remote MCP Server & Brain Orchestrator
│       │   ├── routers/            # FastAPI HTTP/SSE 路由
│       │   └── workers/            # 背景排程與非同步任務
├── packages/
│   └── mcp-bridge/                 # Phase 4: 選配本機 stdio-to-HTTP MCP 轉接 CLI
└── docker-compose.yml              # Postgres(pgvector) + Redis + API + Web 一鍵啟動
```

---

## 3. AI 模型路由與「雲端 vs 本地模型」推薦矩陣

### 3.1 預設原則與抽象層設計

所有對 AI 的呼叫禁止直接寫死特定 SDK，必須統一經由 `app/core/model_router.py` 的 `ModelRouter.complete(task_type, ...)` 與 `ModelRouter.embed(embed_type, ...)`：

* **預設開箱模式**：全數使用**雲端 API**（預設 Provider 可配置為 Gemini API / OpenAI-compatible / Anthropic-compatible，支援平台託管金鑰或使用者自帶 BYOK）。
* **可切換粒度**：依「任務類型（`TaskType`）」分開配置，使用者可在設定頁檢視系統依據其使用情境產生的**「雲端 vs 本地（Ollama / vLLM）推薦建議」**。

### 3.2 各用途模型選型與推薦引擎規則表

後端需內建一份結構化建議邏輯（`ModelAdvisoryService`），根據以下規則向使用者展示推薦理由與切換建議：

| 任務類型 (`TaskType`) | 所屬階段 | 預設雲端建議 | 何時推薦改用本地模型（如 Ollama） | 為何建議保留雲端 API |
| :--- | :--- | :--- | :--- | :--- |
| **`macro_overview`**<br>宏觀意象與白話總結 | Phase 1 | 雲端快速主力模型<br>（低延遲、高性價比） | 使用者大量匯入未公開草稿/機密專利且具本地 14B+ GPU 時 | 需在 10 秒內完成「精準比喻 + 結構抓重點」，雲端模型延遲與語言流暢度明顯較穩。 |
| **`micro_rigor`**<br>微觀公式拆解與批判審查 | Phase 1 | 雲端旗艦推理模型 | **不推薦本地**（除非 70B+ 級別） | 需嚴謹數學推導與實驗設計盲點批判，小模型極易產生自信幻覺。 |
| **`analogy_chat`**<br>隨選降維跨領域追問 | Phase 1 | 雲端主力對話模型 | 對隱私極度敏感且僅需基本名詞解釋時 | 必須同時理解「陌生領域術語」與「使用者熟悉領域」並進行高品質結構類比，極度依賴雲端大模型知識廣度。 |
| **`skeleton_extract`**<br>去領域問題骨架抽取 | Phase 2 | 雲端結構化輸出強模型 | **不推薦本地**（推薦品質核心所在） | 「去領域化抽象」是跨界推薦的靈魂，稍微抽取歪斜就會媒合失敗，建議永遠優先走雲端。 |
| **`embedding_domain` / `embedding_structure`** | Phase 2+ | 雲端 Embedding API | **強烈推薦評估切換本地**（如 `bge-m3` / `nomic-embed-text`）：當使用者每天抓取 > 200 篇候選論文或建立個人大庫時 | 若論文量少或無本地 GPU，雲端 Embedding 成本極低且免維運；量大或自架私有伺服器時切本地可接近零邊際成本。 |
| **`collision_synthesis`**<br>雙論文概念碰撞推演 | Phase 3 | 雲端旗艦推理模型 | **不推薦本地** | 需多步驟檢索衝突與創造性方法嫁接，屬高價值低頻動作，務必用最強雲端推理模型。 |
| **`academic_brain_mcp`**<br>MCP 多腦聯合會診 | Phase 4 | 雲端旗艦 / 主力模型 | 當外部開發 Agent 已是本機強模型且僅需純檢索時，可關閉內建潤飾只用檢索工具 | 作為外部 Agent 的「理論顧問」，需高品質綜合多篇文獻與筆記。 |

> **重要實作規範**：使用者若切換 Embedding 模型（例如從雲端換成本地 `bge-m3`），不同維度的向量不能混在同一個欄位比對。系統必須在資料庫記錄 `embedding_model_id` 與 `embedding_space_version`，或於切換時觸發背景重建索引流程。

---

## 4. 跨階段共用資料模型契約（Forward-Compatible Schema）

為確保 Phase 1 寫完後，Phase 2～4 只需 **新增欄位/新增表** 而不需要重構舊資料，以下為從 Phase 1 起就應確立的核心資料模型邊界：

### 4.1 概念實體關聯圖（ER Overview）

```mermaid
erDiagram
    USERS ||--|| USER_PROFILES : has
    USERS ||--o{ PAPERS : owns
    USERS ||--o{ INSIGHT_CARDS : creates
    USERS ||--o{ INTERACTION_EVENTS : generates
    USERS ||--o{ MCP_TOKENS : issues
    PAPERS ||--o{ PAPER_BLOCKS : contains
    PAPERS ||--o| PAPER_SKELETONS : abstracts_to
    PAPERS ||--o{ PAPER_ARTIFACTS : caches
    PAPERS ||--o{ GRAPH_EDGES : connects_from
    PAPERS ||--o{ GRAPH_EDGES : connects_to
    INSIGHT_CARDS ||--o{ GRAPH_EDGES : links_in_nebula
```

### 4.2 各階段資料表啟用與預留規劃

1. **`users` & `user_profiles`（Phase 1 建立，Phase 2 擴充）**
   * `users`: `id (UUID PK)`, `email`, `password_hash`, `display_name`, `created_at`
   * `user_profiles`:
     * `user_id (FK)`
     * `interest_domains (JSONB)`：Onboarding 詢問的主關注領域（如 `["Distributed Systems", "Cognitive Science"]`）
     * `familiar_domains (JSONB)`：Onboarding 詢問的**熟悉背景領域**（降維翻譯的比喻目標）
     * `reading_preferences (JSONB)`：偏好風格（例：直覺優先 vs 推導優先、每日推薦總數、雙軌預設比例 `cross_domain_ratio`）
     * `model_preferences (JSONB)`：各 `TaskType` 的模型選擇與 BYOK 加密設定
     * *(Phase 2 擴充欄位)* `taste_weights (JSONB)`、`taste_summary_md (TEXT)`、`taste_updated_at`
     * `onboarding_completed (BOOLEAN)`
2. **`papers`（Phase 1 建立，Phase 2/3 擴充）**
   * `id (UUID PK)`, `user_id (FK)`
   * `source_type` (`upload_pdf` | `arxiv` | `openalex` | `url`), `external_id`（如 arXiv ID / OpenAlex ID / DOI，用於跨來源去重）
   * `title`, `authors (JSONB)`, `abstract`, `published_year`, `venue`, `primary_discipline`
   * `lifecycle_stage`: **`stardust`**（待探索星塵）| **`star`**（精讀恆星）| **`transformed`**（已轉化產出）
   * `source_origin`: `user_imported`（使用者主動匯入）| `system_recommended`（Phase 2 推播池）
   * `pdf_storage_key`, `parse_status` (`pending` | `processing` | `ready` | `failed`)
   * *(Phase 2 擴充)* `domain_embedding (vector)`, `structure_embedding (vector)`, `embedding_model_id`
   * *(Phase 3 擴充)* `nebula_x (FLOAT)`, `nebula_y (FLOAT)`, `nebula_cluster_id (INT)`
3. **`paper_blocks`（Phase 1 建立）**
   * 儲存 PDF 解析後的段落級結構：`id`, `paper_id`, `block_index`, `block_type` (`heading` | `paragraph` | `equation` | `figure` | `table`), `section_path`, `page_number`, `bbox (JSONB)`, `content_md`, `latex_raw`
   * Phase 1 用於閱讀艙精準渲染與框選追問；Phase 3 用於將「記憶錨點」精準掛載在具體 `block_id` 旁。
4. **`paper_artifacts`（Phase 1 建立）**
   * 快取多尺度解析成果：`id`, `paper_id`, `layer_type` (`macro_overview` | `micro_section` | `memory_anchors` | `user_highlight` | `qa_note`), `target_block_id (nullable)`, `content_json (JSONB)`, `content_md (TEXT)`, `model_used`, `created_at`
5. **`paper_skeletons`（Phase 1 預留 Schema，Phase 2 正式大量寫入）**
   * `paper_id (PK/FK)`, `core_tension`, `mechanism_pattern`, `constraints_and_tradeoffs`, `abstract_analogy`, `keywords_de_domainized (JSONB)`
6. **`interaction_events`（Phase 1 開始埋點寫入，Phase 2 消費分析）**
   * **關鍵接續設計**：即使 Phase 1 還沒做品味推薦引擎，閱讀艙與文獻庫就必須開始把行為事件（`open_paper`, `dwell_heartbeat`, `switch_layer`, `highlight_text`, `ask_analogy`, `change_lifecycle`）寫入這張表！這樣一進入 Phase 2，系統立刻有歷史數據可以演算品味畫像。
7. **`daily_recommendations`（Phase 2 建立）**
   * 每日推播批次、軌道類型（`core_deep_dive` | `cross_domain_isomorphic`）、匹配分數、白話推薦卡內容、使用者回饋（`accepted` | `dismissed` | `saved`）。
8. **`graph_edges` & `insight_cards`（Phase 3 建立，Phase 4 開放 MCP 讀寫）**
   * `graph_edges`: `source_type/id`, `target_type/id`（支援 Paper↔Paper, Paper↔InsightCard）, `relation_type` (`inherits` | `improves` | `contradicts` | `isomorphic_to` | `collided_from`), `weight`, `explanation_md`, `anchor_block_id`
   * `insight_cards`: 碰撞結論、研究問題樹或外部 MCP 會診沉澱的卡片，可成為星圖節點。
9. **`mcp_tokens` & `mcp_audit_logs`（Phase 4 建立）**
   * 管理遠端 MCP 存取憑證、權限 Scope 與外部 Agent 呼叫紀錄。

---

## 5. 跨階段接續契約（Phase Handover Matrix）

為了避免各階段開發斷鏈，每個階段結束前**必須交付以下契約**給下一階段：

| 交接邊界 | 上一階段必須保證交付的契約 | 下一階段直接復用的方式 |
| :--- | :--- | :--- |
| **Phase 1 → Phase 2** | 1. `user_profiles` 已有 `interest_domains` 與 `familiar_domains`。<br>2. `papers` 已有 `parse_status`、`lifecycle_stage` 與基礎解析文本。<br>3. `interaction_events` 已穩定記錄閱讀停留、畫線、追問與狀態切換。<br>4. `ModelRouter` 已支援 `complete` 與 `embed` 介面。 | Phase 2 直接讀取 `interest_domains` 作為論文採集種子；直接消費 `interaction_events` 計算初期品味向量；直接擴充 `paper_skeletons` 與 `pgvector` 欄位。 |
| **Phase 2 → Phase 3** | 1. 每篇已就緒論文皆已生成 `domain_embedding` 與 `structure_embedding`。<br>2. `paper_skeletons` 與 `taste_weights` 已可查詢。<br>3. 推薦引擎已產出跨界理由對照關係。 | Phase 3 直接對雙向量的加權矩陣跑 UMAP 算出 `(nebula_x, nebula_y)`；直接復用 `paper_skeletons` 作為雙論文碰撞畫布的輸入特徵。 |
| **Phase 3 → Phase 4** | 1. 星圖座標、聚落標籤與 `graph_edges`（繼承/改良/對立/同構）已入庫。<br>2. `insight_cards` 已支援從星圖讀寫。<br>3. 閱讀艙、碰撞服務皆已封裝為獨立 Python Service（不與 FastAPI Router 耦合）。 | Phase 4 的 MCP Tools 直接呼叫 `reading_service`、`isomorphism_service`、`nebula_service` 與 `insight_service`，無需重寫任何業務邏輯。 |

---

## 6. 跨階段共通非功能性與品質規範

1. **業務邏輯與路由分離（Service Layer Pattern）**：所有核心邏輯必須放在 `app/services/`，Router 只負責請求驗證與 Auth 檢查。這確保 Phase 4 的 MCP Server 能直接重用同一套 Python Service。
2. **串流優先（Streaming First）**：凡是超過 2 秒的 LLM 生成（宏觀總結、微觀公式拆解、降維追問、雙論文碰撞），一律提供 **SSE（Server-Sent Events）** 串流輸出，維持 15 秒認知低摩擦原則。
3. **Prompt 版本化**：所有系統 Prompt 集中管理於 `app/prompts/`（或獨立模板檔），嚴格要求結構化輸出（JSON Schema / Pydantic `response_format`）的地方必須有重試與 Fallback 解析機制。
4. **多租戶安全底線**：每一個 API Query 與 Vector Search 條件都必須強制帶入 `WHERE user_id = current_user.id`，避免網站部署多人使用時發生資料越權外洩。
5. **可觀測性與成本記帳**：每次 `ModelRouter` 呼叫皆記錄 `task_type`、`provider`、`model`、`input_tokens`、`output_tokens`、`latency_ms`，支撐模型推薦引擎做精準的成本/效益建議。

---

## 7. 各階段獨立規格書索引

* Phase 1（Onboarding、降維陪讀閉環與 Web 基礎）：[PHASE_1_SPEC.md](./PHASE_1_SPEC.md)
* Phase 2（隱性品味演化與跨領域結構同構推薦引擎）：[PHASE_2_SPEC.md](./PHASE_2_SPEC.md)
* Phase 3（動態知識星圖、記憶錨點網絡與概念碰撞工作台）：[PHASE_3_SPEC.md](./PHASE_3_SPEC.md)
* Phase 4（MCP 開放協定與多代理協作中樞）：[PHASE_4_SPEC.md](./PHASE_4_SPEC.md)
