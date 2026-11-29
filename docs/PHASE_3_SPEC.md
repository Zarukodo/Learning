# Phase 3 開發規格書：動態知識星圖、記憶錨點網絡與概念碰撞工作台

> **所屬總綱**：[00_MASTER_SPEC.md](./00_MASTER_SPEC.md)
> **前置依賴**：Phase 1 之 `paper_blocks` / `paper_artifacts` / 閱讀艙，與 Phase 2 之 `domain_embedding` / `structure_embedding` / `paper_skeletons`。
> **階段目標**：徹底捨棄傳統資料夾，打造能依概念與結構自然聚落的 2D 動態星圖；將閱讀艙的記憶錨點升級為段落級網狀關聯；並實作「雙論文碰撞畫布」與「靈感卡片沉澱」閉環。
> **核心驗證指標**：知識能從「單點閱讀」轉化為「可視化的網狀連結」，且使用者透過雙論文碰撞可產出結構嚴謹、有衝突分析與可驗證假說的新研究題目樹。

---

## 1. 功能範圍與接續點（Scope & Continuity）

### 1.1 接續 Phase 1 & 2 的直接復用項
* **向量與骨架**：直接復用 Phase 2 算好的 `domain_embedding`、`structure_embedding` 與 `paper_skeletons`，不需重新抽取即可產生星圖座標與進行雙論文碰撞。
* **閱讀艙升級**：Phase 1 閱讀艙左側的 `[ 2. 個人錨點 ]` 與正文旁註，由本階段的 `GraphAnchorService` 接管升級，改為精準定位到具體 `block_id` 旁的圖譜關係連結。
* **生命週期視覺化**：直接讀取 `papers.lifecycle_stage`（`stardust` / `star` / `transformed`）決定星圖節點的視覺權重與亮度。

### 1.2 本階段必須完成（In Scope）
1. **無資料夾空間知識星圖（2D WebGL/Canvas Nebula）**：
   * 依據論文向量透過 UMAP 降維計算二維座標，形成自然聚落與星系名稱標籤。
   * 支援 **「視角切換」**：切換星圖聚合依據（「依學科領域聚合」vs「依結構同構聚合」vs「混合比例」）。
   * 支援生命週期視覺編碼、連線過濾、節點搜尋定位，以及點擊節點預覽／直接進入閱讀艙。
2. **段落級「個人記憶錨點網絡」**：
   * 當使用者閱讀新論文時，背景自動掃描關鍵段落（`block_id`），對照個人歷史已讀庫（`star` / `transformed`），建立具語意關係（`inherits` 繼承 / `improves` 改良 / `contradicts` 對立 / `isomorphic_to` 同構）的 `graph_edges`，並顯示於閱讀艙段落旁註與星圖連線中。
3. **雙論文概念碰撞畫布（Concept Collision Canvas）**：
   * 使用者可在星圖或文獻庫選取兩篇看似無關的論文 A 與 B 拖入碰撞區（支援設定方向：`將 A 的方法嫁接到 B 的場域`，或雙向碰撞）。
   * Multi-step 碰撞推演引擎產出：嫁接方案、核心衝突點與副作用、彌補衝突的橋接設計、可延伸的新研究問題樹（Research Question Tree）。
4. **結構化洞見沉澱（Insight Cards）**：
   * 碰撞結果或閱讀艙精彩問答，可一鍵收斂成 `insight_cards` 節點並掛載回知識星圖（建立 `collided_from` 邊），同時納入 Phase 1 的 Markdown Vault 匯出範圍。

---

## 2. 核心技術設計

### 2.1 星圖座標計算與「穩定增量投影」（防星圖大地震）
直接每次全庫重跑 UMAP 會導致新匯入一篇論文時，原本記憶中「左上方那片星系」突然翻轉跑到右下角，破壞空間直覺。
* **解法：基準投影 + 局部增量更新（Incremental Transform）**
  1. 計算混合距離向量：$v_p = w \cdot \text{norm}(s_p) + (1 - w) \cdot \text{norm}(d_p)$（預設 $w=0.5$，支援前端切換純領域視角 $w=0$ 或純同構視角 $w=1$）。
  2. **冷啟動 / 少量文獻（< 15 篇）**：使用確定性種子（`random_state=42`）的 PCA / 輕量力導向佈局（Force-directed），確保少量節點分散美觀不重疊。
  3. **常態增量（>= 15 篇）**：訓練並序列化保存使用者的基礎 UMAP Reducer 模型；新論文入庫時使用 `reducer.transform([v_new])` 直接投影到既有座標系，保持舊星體位置穩定！僅當庫容量成長超過 **1.5 倍** 或使用者主動點擊「重新整理星雲宇宙」時，才全量重新擬合（Re-fit）並以 Procrustes 對齊原方向旋轉。
  4. **星系聚落命名**：使用 HDBSCAN 或 K-Means 分群後，將每群代表論文標題交由快模型產出 2～4 字星系名稱（如「去中心化容錯星系」）。

### 2.2 星圖視覺編碼與渲染效能規範
* **技術選型**：**PixiJS (WebGL 2D)** 或 **Sigma.js / 自訂 HTML5 Canvas**。目標在 **1,000 個節點 + 3,000 條邊** 下維持 60fps 縮放與拖曳。
* **視覺呼吸感設計**：
  * `stardust`（待探索星塵）：小尺寸、半透明微閃點。
  * `star`（精讀恆星）：中等發光實心星體，帶清晰標籤。
  * `transformed`（已轉化產出）：雙層星環高亮。
  * `insight_card`（靈感結晶）：菱形／多邊形結晶節點，明顯區別於論文圓點，並有虛線連回其來源論文。
  * **預設降噪**：畫布未聚焦時只顯示主要骨架連線與星系名稱；滑鼠 Hover 或點選某顆星時，高亮其一度鄰居節點與跨領域同構連線。

### 2.3 段落級記憶錨點比對流程（`GraphAnchorService`）
為避免每段文字都跑一次 LLM 造成過慢與高花費：
1. **候選段落過濾**：只針對 `paper_blocks` 中屬於正文核心（Introduction / Method / Discussion 且字數 > 60 字）的段落計算段落向量，與使用者已讀論文（`star` / `transformed`）的摘要、骨架及歷史畫線筆記做餘弦相似度初篩，取 Top-5 最強碰撞段落。
2. **關係定性驗證**：只將這 Top-5 配對送給 LLM 判斷是否真的存在實質關聯，並標註關係類型（`inherits` / `improves` / `contradicts` / `isomorphic_to`）與 1～2 句精準旁註。
3. **落庫與快取**：結果寫入 `graph_edges`（附 `anchor_block_id`）及 `paper_artifacts`。

### 2.4 雙論文碰撞工作台（Multi-Step Collision Pipeline）
不可用單一 Prompt 隨便腦補，必須拆為四步結構化推理（透過 SSE 分段推送至前端畫布，讓使用者看到推演過程）：
1. **Step 1 — 骨架與原理解構**：讀取 A、B 兩篇的 `paper_skeletons` 與關鍵機制細節。
2. **Step 2 — 強行嫁接設計（Grafting Hypothesis）**：假設以 A 的核心機制取代 B 的某個瓶頸環節，描述新系統的運作流程。
3. **Step 3 — 殘酷衝突與邊界檢測（Conflict Audit）**：**強制要求 AI 扮演審稿人挑毛病**——A 的前置假設在 B 的物理/計算約束下哪裡會崩潰？（例如計算複雜度爆炸、資料假設不成立），並提出可能的補償機制。
4. **Step 4 — 研究問題樹生成（Question Tree）**：收斂為 2～3 個具體可驗證的子題目、驗證實驗指標與一句話 MVP 試作方向。

---

## 3. 資料庫遷移與 API 規格

### 3.1 Alembic 新增/擴充資料表
1. **擴充 `papers`**：`nebula_x (FLOAT)`, `nebula_y (FLOAT)`, `nebula_struct_x (FLOAT)`, `nebula_struct_y (FLOAT)`, `nebula_cluster_id (INT)`。
2. **新增 `nebula_clusters`**：`id`, `user_id`, `view_mode` (`domain` | `structure` | `hybrid`), `label`, `center_x`, `center_y`。
3. **新增 `insight_cards`**：
   * `id (UUID)`, `user_id`
   * `title`, `card_type` (`collision_synthesis` | `research_question_tree` | `reading_insight`)
   * `content_json (JSONB)`（含問題樹結構、衝突點紀錄）, `content_md (TEXT)`
   * `nebula_x`, `nebula_y`, `created_at`, `updated_at`
4. **新增 `graph_edges`**：
   * `id`, `user_id`
   * `source_node_type` (`paper` | `insight_card`), `source_node_id`
   * `target_node_type` (`paper` | `insight_card`), `target_node_id`
   * `relation_type` (`inherits` | `improves` | `contradicts` | `isomorphic_to` | `collided_from`)
   * `anchor_block_id (nullable)`（對應原文段落）
   * `weight (FLOAT)`, `explanation_md (TEXT)`, `is_user_verified (BOOLEAN)`

### 3.2 新增 API 端點

| 方法與路徑 | 用途說明 |
| :--- | :--- |
| `GET /api/v1/nebula` | 取得當前使用者的完整星圖節點（論文 + 靈感卡）、聚落標籤與 `graph_edges` |
| `POST /api/v1/nebula/recompute` | 手動觸發重新擬合 UMAP 座標與聚落命名 |
| `POST /api/v1/papers/{id}/anchors/deep-scan` | 觸發段落級記憶錨點深度掃描，寫入 `graph_edges` |
| `POST /api/v1/collision/run` (SSE) | 執行雙論文碰撞推演（傳入 `paper_a_id`, `paper_b_id`, `direction`, `user_prompt`） |
| `POST /api/v1/insights` | 將碰撞結果或閱讀問答儲存為 `insight_cards`，並自動建立 `collided_from` 邊掛載回星圖 |
| `GET / PATCH / DELETE /api/v1/insights/{id}` | 檢視、編輯與管理靈感卡片 |
| `POST /api/v1/graph/edges` | 允許使用者在星圖上手動拉線建立或刪除兩篇論文的關聯 |

---

## 4. 前端介面規格

1. **知識星雲主視圖 (`/nebula`)**：
   * 畫布佔滿主視覺，左上角極簡搜尋與生命週期篩選器、右上角「聚集模式切換（領域星圖 ↔ 同構星圖）」。
   * 雙擊或拖曳兩顆星至左下角浮動的「**碰撞反應爐 Dock**」，即可直接跳轉或展開碰撞工作台。
2. **雙論文碰撞工作台 (`/collision`)**：
   * 左右對照顯示 A、B 兩篇論文的「問題骨架卡」，中間主區即時串流顯示四步驟推演結果（機制嫁接圖 → 衝突紅旗警告 → 研究問題樹）。
   * 底部提供「一鍵收斂為靈感節點掛回星圖」按鈕，收斂後並自動詢問是否將來源論文狀態標記為 `已轉化產出（transformed）`。
3. **模型推薦提醒（Phase 3 強化）**：
   * 明確將 `collision_synthesis`（雙論文碰撞推演）鎖定推薦為**雲端旗艦推理模型**，並在碰撞介面顯示目前使用的推理引擎，確保複雜嫁接推演品質。

---

## 5. Phase 3 驗收標準（Acceptance Criteria）

- [ ] 匯入至少 15 篇跨學科論文後，`/nebula` 能流暢繪製 2D 星圖，並能在「領域聚集」與「問題結構聚集」兩種座標視角間平滑過渡動畫切換。
- [ ] 新增 1 篇論文時，既有星圖節點座標維持穩定不發生劇烈位置翻轉。
- [ ] 閱讀艙內能針對具體段落旁展示來自歷史文獻的記憶錨點（清楚標明繼承／改良／對立／同構），點擊可直接跳轉對照舊論文。
- [ ] 在碰撞工作台選取兩篇不同領域論文進行碰撞，能完整輸出機制嫁接、衝突分析與研究問題樹，且非空泛套話。
- [ ] 將碰撞結論存為 `insight_card` 後，該結晶節點立刻出現在星圖上並帶有連回 A、B 兩篇論文的連線，且匯出 Markdown Vault 時會一併打包輸出。
- [ ] 星圖查詢、閱讀分析與碰撞推演皆已封裝為純 Service 函式（**Phase 4 MCP Server 直接呼叫之前置檢查**）。
