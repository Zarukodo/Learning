# 系統技術架構與資料儲存說明書（Technical Architecture & Storage Specification）

> **文件定位**：本文件完整說明 **LearningLibrary（發散思維的個人書庫）** 的系統技術架構、前後端模組職責、運行環境與路徑解析、資料庫儲存形式（共 21 張資料表）、非結構化檔案儲存結構，以及多租戶安全與資料遷移機制。

---

## 一、 系統總體架構與技術棧

LearningLibrary 採用 **「單頁式互動前端（包含 3D 圖書館空間）＋ 非同步 Python API 後端 ＋ 雙模 MCP Server」** 的解耦架構，支援在開發環境、Windows 單機桌面可攜版（PyInstaller + PyWebView）與 Docker／雲端 PostgreSQL 環境間無縫切換。

```mermaid
flowchart TB
    subgraph Client["前端展示層 (apps/web — React 18 + TS + Vite)"]
        UI["功能介面層<br/>Library · Organize(整理知識) · Reader · Discovery · Nebula · Settings"]
        Three["3D 圖書館大廳 (ThreeLibraryHall.tsx)<br/>Three.js + Postprocessing(SSAO/Bloom) + GLTFLoader + InstancedMesh"]
        Store["狀態管理<br/>Zustand (authStore · spatialStore · discoveryStore · nebulaStore · i18nStore)"]
        UI <--> Store
        Three <--> Store
    end

    subgraph External["外部 AI 代理生態 (MCP Clients)"]
        Agent["Antigravity / Claude Desktop / Cursor / Windsurf"]
    end

    subgraph Backend["後端應用層 (apps/api — FastAPI + Python 3.11+)"]
        Routers["HTTP / SSE 路由層 (app/routers/)<br/>auth · papers · discovery · taste · nebula · collision · boards · mcp_integrations"]
        Services["純 Python 領域服務層 (app/services/)<br/>pdf_parser · reading · collector · isomorphism · nebula · boards · mcp"]
        RouterAI["統一 AI 模型路由器 (app/core/model_router.py)<br/>TaskType 分流：Gemini / OpenAI / Anthropic / 本地 Ollama"]
        McpSrv["MCP Server (app/mcp_server.py & /mcp HTTP)<br/>Resources · Tools · Prompts · Scope Guard · Rate Limit"]
        Routers --> Services
        Services --> RouterAI
        McpSrv --> Services
    end

    subgraph Storage["資料與檔案持久化層"]
        DB[("關聯與向量資料庫<br/>單機：SQLite (WAL 模式)<br/>雲端：PostgreSQL 16 + pgvector")]
        FS["本地物件儲存 (LocalStorageBackend)<br/>./data/storage/{user_id}/<br/>papers/ · uploads/ · nebula/*.pkl"]
        Files["設定與系統檔<br/>.env · discovery_sources.json · mcp.log · app.log"]
    end

    Client <-->|"REST API + SSE 串流 (/api/v1/*)"| Routers
    Agent <-->|"MCP (Stdio JSON-RPC 或 127.0.0.1 /mcp HTTP)"| McpSrv
    Services <-->|"SQLAlchemy 2.0 Async + Alembic"| DB
    Services <--> FS
```

### 1.1 核心技術棧

| 層級 | 技術選型 | 用途說明 |
| :--- | :--- | :--- |
| **前端框架** | React 18 + TypeScript + Vite 6 + Tailwind CSS v4 | SPA 頁面路由（React Router v7）、響應式介面與客製化書房視覺系統 |
| **3D 空間與視覺化** | Three.js + `postprocessing` + `GLTFLoader` + `pdfjs-dist` + `katex` + `mermaid` | 3D 莊園圖書館大廳（180×2 書架實例化渲染、SSAO/Bloom、角色 GLB 載入）、PDF 原文渲染、公式與概念圖 |
| **前端狀態與多語系** | Zustand v5 + `/locales/*.json` | 管理登入憑證、3D 漫遊與書架同步（`spatialStore`）、繁中/英文切換 |
| **後端框架** | FastAPI + Pydantic v2 + Uvicorn | 非同步 REST API、SSE 即時串流輸出、SPA 靜態資源託管 |
| **ORM 與遷移** | SQLAlchemy 2.0（Async：`aiosqlite` / `asyncpg`）+ Alembic | 跨 SQLite 與 PostgreSQL 單一資料模型與版本化 Schema 遷移（`0001`～`0007`） |
| **科學計算與解析** | PyMuPDF / Docling、NumPy、scikit-learn、UMAP (`umap-learn`) | PDF 區塊結構抽取、雙向量餘弦相似度計算、知識星圖 2D 降維投影 |
| **MCP 協定** | 官方 `mcp` Python SDK（Low-level Server） | 支援本地 `stdio` 與 `/mcp` Streamable HTTP，重用純 Python Service 層 |

---

## 二、 Monorepo 目錄結構與職責劃分

```text
Learning/
├── apps/
│   ├── web/                          # React 前端應用
│   │   ├── public/
│   │   │   ├── locales/              # zh-TW.json, en.json 語系包
│   │   │   └── models/               # librarian.glb 等 3D 靜態模型
│   │   └── src/
│   │       ├── api/                  # apiFetch 與 SSE 串流封裝
│   │       ├── components/           # Layout, ThreeLibraryHall, SpatialTutorialOrb, ShelfTaxonomyWorkbench
│   │       ├── features/             # 業務頁面：auth, onboarding, library, reader, organize, discovery, nebula, collision, settings
│   │       ├── stores/               # Zustand 狀態模組
│   │       └── utils/                # bookInstancing, plaqueInstancing, proceduralMaterials, shelfTaxonomy
│   └── api/                          # Python FastAPI 後端與 MCP
│       ├── alembic/versions/         # 0001 ~ 0007 資料庫版本遷移腳本
│       ├── app/
│       │   ├── core/                 # config.py, database.py, security.py, storage.py, model_router.py, mail.py
│       │   ├── models/               # 6 個領域 ORM 定義（共 21 張資料表）
│       │   ├── routers/              # auth, profile, papers, events, discovery, taste, nebula, collision, boards, settings, mcp_integrations, mcp_http
│       │   ├── services/             # pdf_parser, reading, collector, isomorphism, taste, nebula, collision, boards, mcp
│       │   ├── workers/              # 背景排程 (scheduler.py)
│       │   ├── main.py               # FastAPI 進入點、路由註冊、SPA 靜態託管
│       │   └── mcp_server.py         # MCP Stdio / Server 核心實作
│       ├── launcher.py               # 桌面版單一執行檔啟動器（支援 --mcp 與 PyWebView 視窗）
│       ├── LearningLibrary.spec      # PyInstaller 打包設定
│       └── tests/                    # pytest 整合測試（phase1~4, knowledge_boards, shared_pool, portable）
├── data/                             # 專案根目錄預設掛載點（Docker / 根目錄執行用，詳見第三節）
├── docs/                             # 架構規格書、企畫書與本技術文件
├── scripts/                          # build_portable.ps1（打包可攜版）, migrate_dev_data.py（開發資料搬遷）
├── docker-compose.yml                # Postgres(pgvector) + Redis + API 容器編排
└── Dockerfile                        # 生產環境多階段建置映像
```

---

## 三、 三種運行模式與 `data/` 資料路徑解析機制

系統在 `app/core/config.py` 中使用相對於**「目前工作目錄（CWD）」**的預設路徑設定：

```python
DATABASE_URL: str = "sqlite+aiosqlite:///./data/academic_nebula.db"
STORAGE_DIR: str = "./data/storage"
```

因此，不同啟動方式會將資料庫與檔案寫入不同的實際目錄（**這也是為何直接開啟專案根目錄 `D:\Learning\data\` 會看到空白資料夾的原因**）：

| 運行模式 | 啟動指令／位置 | 實際工作目錄（CWD） | 實際資料庫與檔案位置 | 說明 |
| :--- | :--- | :--- | :--- | :--- |
| **1. 本機開發模式**（目前使用） | 於 `apps/api` 啟動 `uvicorn app.main:app` | `D:\Learning\apps\api` | **`D:\Learning\apps\api\data\`** | `./data/...` 相對於 `apps/api`，所有 `academic_nebula.db`、PDF 原檔與 `.pkl` 都存在這裡；根目錄 `D:\Learning\data\` 不會被寫入。 |
| **2. Windows 免安裝桌面版** | 雙擊 `LearningLibrary.exe` | `release\LearningLibrary-win64\` | **`...\LearningLibrary-win64\data\`** | `launcher.py` 會鎖定執行檔所在目錄並確保同級 `data/` 與 `.env`。 |
| **3. Docker 容器模式** | `docker run -v ./data:/app/data ...` | 容器內 `/app` | **宿主機執行指令當下的 `./data/`** | 若於專案根目錄 `D:\Learning` 執行 Docker，才會把資料寫入 `D:\Learning\data\`。 |

---

## 四、 資料庫儲存形式與完整 Schema 規格

### 4.1 雙資料庫引擎與並發安全機制（SQLite WAL vs PostgreSQL）

系統在 [database.py](file:///d:/Learning/apps/api/app/core/database.py) 透過 SQLAlchemy 方言變體（Variant Types）同時相容單機 **SQLite** 與雲端 **PostgreSQL 16 (`pgvector`)**：

1. **跨庫複合欄位型別**：
   * `JSONType = JSON().with_variant(JSONB(), "postgresql")`：SQLite 以標準 `JSON` 文字儲存；PostgreSQL 自動使用可建立 GIN 索引的二進位 `JSONB`。
   * `VectorType = Vector().with_variant(JSON(), "sqlite")`：SQLite 將向量（`domain_embedding`、`structure_embedding`）以浮點數 JSON 陣列儲存，檢索時由 Python/NumPy 計算餘弦相似度；PostgreSQL 則使用 `pgvector` 原生 `vector` 欄位。
2. **SQLite 雙程序並發鎖保護（Phase 4 規範）**：
   * 桌面版開啟瀏覽器視窗的 FastAPI 伺服器與外部 AI 工具啟動的 `--mcp stdio` 子行程可能同時讀寫同一份 `academic_nebula.db`。
   * 因此每次 SQLite 連線建立時（`connect` event listener）強制執行：
     * `PRAGMA journal_mode=WAL`（產生 `-wal` 與 `-shm` 預寫式日誌檔，支援讀寫不互斥）
     * `PRAGMA synchronous=NORMAL`
     * `PRAGMA busy_timeout=15000`（與 `timeout=30` 連線逾時，消除 `database is locked` 錯誤）
3. **Schema 初始化與遷移策略**：
   * 開發／正式環境透過 Alembic 管理遷移歷史（`0001_phase1_and_phase2_schema` → `0002_catalog_fetched_at_index` → `0003_phase3_nebula_collision` → `0004_phase4_mcp_integration` → `0005_password_recovery_key` → `0006_shared_pool_credible_sources` → `0007_knowledge_boards`）。
   * 單機啟動時 `init_db()` 也會執行 `Base.metadata.create_all` 並透過 `_ensure_sqlite_columns()` 安全補齊舊資料庫缺少的欄位。

### 4.2 資料庫實體關聯圖（ER Overview）

```mermaid
erDiagram
    users ||--|| user_profiles : "1:1 個人化與模型偏好"
    users ||--o{ papers : "1:N 個人藏書"
    users ||--o{ insight_cards : "1:N 想法卡片"
    users ||--o{ graph_edges : "1:N 星圖關聯邊"
    users ||--o{ knowledge_boards : "1:N 整理知識白板"
    users ||--o{ mcp_tokens : "1:N 外部存取憑證"

    papers ||--o{ paper_blocks : "1:N 解析段落區塊"
    papers ||--o{ paper_artifacts : "1:N 分層整理與筆記"
    papers ||--o| paper_skeletons : "1:1 去領域問題骨架"

    public_catalog_papers ||--o{ daily_recommendations : "1:N 每日推薦"
    knowledge_boards ||--o{ knowledge_board_items : "1:N 白板貼附材料"
    knowledge_boards ||--o{ board_return_inbox : "1:N 歸還待審收件匣"
    mcp_tokens ||--o{ mcp_audit_logs : "1:N MCP 呼叫稽核"
```

### 4.3 全系統 21 張資料表儲存明細

#### (1) 帳號與個人化領域（`app/models/user.py`）
| 資料表 | 核心欄位與儲存形式 | 說明 |
| :--- | :--- | :--- |
| **`users`** | `id` (UUID PK), `email` (Unique), `password_hash`, `display_name`, `google_sub`, `avatar_url`, `recovery_key_hash` | 帳號主體；支援內建帳密、Email OTP 與 Google OAuth。 |
| **`auth_otp_codes`** | `id`, `email`, `code_hash`, `attempts`, `used`, `expires_at` | 登入與密碼重設一次性驗證碼（雜湊儲存，不存明文）。 |
| **`user_profiles`** | `user_id` (PK/FK), `interest_domains` (JSON), `familiar_domains` (JSON), `reading_preferences` (JSON，含 3D 書架分類 `shelf_taxonomy`), `model_preferences` (JSON，含 BYOK 金鑰設定), `mcp_preferences` (JSON), `taste_weights` (JSON), `taste_summary_md` (Text) | 儲存 Onboarding 背景、五維品味權重、AI 任務路由與書架分類規則。 |

#### (2) 文獻、結構解析與筆記領域（`app/models/paper.py`）
| 資料表 | 核心欄位與儲存形式 | 說明 |
| :--- | :--- | :--- |
| **`papers`** | `id`, `user_id`, `source_type` (`upload_pdf` \| `arxiv` \| `youtube` \| `web_article`...), `file_hash`, `title`, `authors` (JSON), `abstract`, `lifecycle_stage` (`stardust` \| `star` \| `transformed`), `pdf_storage_key`, `reader_snapshot_html` (Text), `domain_embedding` / `structure_embedding` (VectorType + model/version 追蹤), `nebula_x/y`, `nebula_struct_x/y`, `nebula_hybrid_x/y` | 每篇入庫文獻的核心中繼資料、雙空間向量與三種星圖視角 2D 座標。 |
| **`paper_blocks`** | `id`, `paper_id`, `block_index`, `block_type` (`heading` \| `paragraph` \| `equation` \| `figure` \| `table`), `section_path`, `page_number`, `bbox` (JSON), `content_md`, `latex_raw` | 原文段落級結構化切塊，支撐閱讀室對位與原文可追溯引用（`block_id`）。 |
| **`paper_artifacts`** | `id`, `paper_id`, `user_id`, `layer_type` (`macro_overview` \| `micro_section` \| `memory_anchors` \| `user_highlight` \| `qa_note`), `target_block_id`, `section_key`, `content_json` (JSON), `content_md` | 快取白話總覽、章節深讀與使用者個人畫線／問答筆記。 |
| **`paper_skeletons`** | `paper_id` (PK/FK), `core_tension`, `mechanism_pattern`, `constraints_and_tradeoffs`, `abstract_analogy`, `keywords_de_domainized` (JSON) | 抽離專有名詞的問題骨架，是跨領域同構比對與類比推薦核心。 |

#### (3) 行為埋點與用量稽核（`app/models/event.py`）
| 資料表 | 核心欄位與儲存形式 | 說明 |
| :--- | :--- | :--- |
| **`interaction_events`** | `id`, `user_id`, `paper_id`, `event_type` (`open_paper` \| `dwell_heartbeat` \| `switch_layer` \| `highlight_text` \| `ask_analogy` \| `change_lifecycle`), `payload` (JSON), `created_at` | 記錄閱讀行為事件，供品味畫像引擎分析偏好權重。 |
| **`model_usage_logs`** | `id`, `user_id`, `task_type`, `provider`, `model`, `input_tokens`, `output_tokens`, `latency_ms`, `created_at` | 每次 `ModelRouter` 呼叫皆寫入 Token 與延遲紀錄。 |

#### (4) 共同探索池與雙軌推薦（`app/models/discovery.py`）
| 資料表 | 核心欄位與儲存形式 | 說明 |
| :--- | :--- | :--- |
| **`public_catalog_papers`** | `id`, `source_type`, `external_id` (Unique), `doi`, `source_category` (`academic_api` \| `preprint_encyclopedia` \| `curated_rss` \| `web_search`), `credibility_tier` (1～4), `credibility_score`, `source_domain`, 內嵌 `core_tension` / `mechanism_pattern` 與雙向量欄位 | 平台共用探索池，採四層可信度分級守門機制。 |
| **`daily_recommendations`** | `id`, `user_id`, `rec_date`, `catalog_paper_id`, `track_type` (`core_deep_dive` \| `cross_domain_isomorphic`), `matched_user_paper_id`, `isomorphic_score`, `plain_reason_json` (JSON), `feedback_status` (`pending` \| `accepted` \| `dismissed` \| `saved`) | 每日個人化雙軌推薦清單與使用者採納回饋。 |
| **`system_job_runs`** | `id`, `job_name`, `run_date`, `status`, `details` (JSON), `started_at`, `finished_at` | 確保排程任務冪等性（避免 `--reload` 重複執行）。 |

#### (5) 知識星圖與雙論文碰撞（`app/models/nebula.py`）
| 資料表 | 核心欄位與儲存形式 | 說明 |
| :--- | :--- | :--- |
| **`nebula_clusters`** | `id`, `user_id`, `view_mode` (`domain` \| `structure` \| `hybrid`), `cluster_index`, `label`, `center_x`, `center_y`, `paper_count` | 三種星圖投影視角下的分群標籤與中心點座標。 |
| **`insight_cards`** | `id`, `user_id`, `title`, `card_type` (`collision_synthesis` \| `research_question_tree` \| `reading_insight`), `content_json` (JSON), `content_md`, 三視角座標 | 雙論文碰撞討論或審核收件匣沉澱的菱形想法卡片。 |
| **`graph_edges`** | `id`, `user_id`, `source_node_type/id`, `target_node_type/id`, `relation_type` (`inherits` \| `improves` \| `contradicts` \| `isomorphic_to` \| `collided_from`), `anchor_block_id`, `weight`, `explanation_md`, `is_user_verified` | 連接論文與想法卡的有向／語意關聯邊（可精準掛載在段落 `anchor_block_id`）。 |

#### (6) 整理知識白板與歸還收件匣（`app/models/knowledge_board.py`）
| 資料表 | 核心欄位與儲存形式 | 說明 |
| :--- | :--- | :--- |
| **`knowledge_boards`** | `id`, `user_id`, `title`, `description`, `template_type`, `briefing_lens` (`academic` \| `editorial` \| `plain`), `handoff_note`, `links_json` (JSON), `is_active` | 「整理知識」玻璃白板任務集；`is_active` 控制外部 MCP Agent 的預設知識邊界。 |
| **`knowledge_board_items`** | `id`, `board_id`, `user_id`, `item_type` (`paper` \| `insight_card` \| `category`), `ref_id`, `ref_title_cache`, `stance` (`must_follow` \| `devils_advocate` \| `analogy_only` \| `notes_only`), `user_note`, `included_in_briefing`, `pos_x`, `pos_y` | 貼在玻璃白板上的局部資料切片、借閱角色標籤、便條註記與畫布位置。 |
| **`board_return_inbox`** | `id`, `board_id`, `user_id`, `entry_type` (`insight_draft` \| `paper_note` \| `supplement_suggestion` \| `open_question`), `title`, `content_md`, `source_paper_ids` (JSON), `suggested_paper_id`, `suggested_stance`, `source_agent`, `status` (`pending` \| `approved` \| `dismissed`) | 外部 Agent 回寫或管理員補書建議的待審暫存區，經人確認才正式寫入星圖或筆記。 |

#### (7) MCP 安全與協作稽核（`app/models/mcp.py`）
| 資料表 | 核心欄位與儲存形式 | 說明 |
| :--- | :--- | :--- |
| **`mcp_tokens`** | `id`, `user_id`, `name`, `token_hash` (SHA-256 Unique), `token_prefix`, `scopes` (JSON: `read:library`, `consult:brain`, `write:insights`), `last_used_at`, `expires_at`, `revoked_at` | 本機外部 Agent 存取權杖（只存雜湊值，建置時顯示一次明文 `neb_local_...`）。 |
| **`mcp_audit_logs`** | `id`, `user_id`, `token_id`, `transport` (`stdio` \| `http`), `client_name`, `method_or_tool`, `request_summary`, `referenced_paper_ids` (JSON), `status`, `tokens_used`, `latency_ms` | 記錄每次外部 Agent 存取資源或工具的完整稽核軌跡。 |
| **`workspace_contexts`** | `id`, `user_id`, `project_name`, `active_topics` (JSON), `current_challenges_md`, `is_active`, `updated_at` | 外部工作區回報的當前任務主題，供推薦與類比參考。 |

---

## 五、 非結構化檔案與快取儲存結構（`LocalStorageBackend`）

除結構化 SQLite/PostgreSQL 資料表外，大型二進位檔與模型快取統一透過 [storage.py](file:///d:/Learning/apps/api/app/core/storage.py) 依 `user_id` 隔離存放在 `STORAGE_DIR`（開發模式下為 `apps/api/data/storage/`）：

```text
data/
├── academic_nebula.db          # SQLite 主資料庫
├── academic_nebula.db-wal      # WAL 預寫式日誌（支援桌面 APP 與 --mcp 同時讀寫）
├── academic_nebula.db-shm      # WAL 共享記憶體索引檔
├── discovery_sources.json      # 使用者自訂的探索池來源設定（RSS、可信域名黑白名單等）
├── mcp.log                     # MCP Server 運行日誌（確保 stdout 保持純淨 JSON-RPC）
├── app.log                     # 可攜式執行檔無終端機視窗時的輸出日誌
└── storage/
    └── {user_id}/              # 嚴格依 user_id 隔離並進行路徑穿越檢查
        ├── papers/             # 匯入之 PDF 原檔（{paper_id}.pdf）
        ├── uploads/            # 臨時或原始匯入檔
        └── nebula/             # UMAP 降維模型快照（reducer_domain.pkl, reducer_structure.pkl, reducer_hybrid.pkl）
```

---

## 六、 安全底線、可攜性與資料搬遷

1. **強制多租戶隔離**：所有查詢（包含 REST API、MCP 檢索與知識白板編譯）均強制帶入 `user_id == current_user.id`（或由 `mcp_tokens` 解析出之 `principal.user_id`）。
2. **本機 MCP 防線**：`/mcp` HTTP 端點預設僅限 `127.0.0.1` / `::1` 本機連線；權限採細粒度 Scope 檢查與每分鐘速率限制。
3. **知識主權與一鍵搬遷**：
   * 系統提供 `/api/v1/export/markdown` 一鍵匯出包含所有摘要、筆記與想法卡的標準 Markdown Vault ZIP 壓縮檔。
   * 若需將開發版（`apps/api/data/`）資料安全搬移至免安裝正式版，專案提供 [migrate_dev_data.py](file:///d:/Learning/scripts/migrate_dev_data.py) 使用 SQLite 原生在線備份 API（`sqlite3.Connection.backup`）進行無損複製。
