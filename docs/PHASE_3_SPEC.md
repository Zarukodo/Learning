# Phase 3 開發規格書：知識關聯圖、歷史閱讀關聯與雙論文結合討論區

> **所屬總綱**：[00_MASTER_SPEC.md](./00_MASTER_SPEC.md)
> **前置依賴**：Phase 1 之 `paper_blocks` / `paper_artifacts` / 閱讀室，與 Phase 2 之 `domain_embedding` / `structure_embedding` / `paper_skeletons`。
> **階段目標**：取代傳統資料夾，打造依主題與解法自然分群的 2D 知識關聯圖；將閱讀室的歷史關聯升級為段落級自動對照；並實作「雙論文結合討論區」與「想法卡片存檔」。
> **核心驗證指標**：知識能從「單篇閱讀」轉化為「可視化的網狀連結」，且透過雙論文結合討論可產出有衝突分析與可驗證方向的新研究題目。

---

## 1. 功能範圍與接續點（Scope & Continuity）

### 1.1 接續 Phase 1 & 2 的直接復用項
* **向量與結構**：直接復用 Phase 2 算好的 `domain_embedding`、`structure_embedding` 與 `paper_skeletons`，不需重新抽取即可產生關聯圖座標與進行雙論文討論。
* **閱讀室升級**：Phase 1 閱讀室左側的 `[ 2. 歷史關聯 ]` 與正文旁註，由本階段的 `GraphAnchorService` 接管升級，改為精準定位到具體 `block_id` 旁的關聯連結。
* **閱讀進度視覺化**：直接讀取 `papers.lifecycle_stage`（`stardust` / `star` / `transformed`）決定關聯圖節點的大小與樣式。

### 1.2 本階段必須完成（In Scope）
1. **知識關聯圖（2D WebGL/Canvas Map）**：
   * 依據論文向量透過 UMAP 計算二維座標，形成自然主題分群與群組標籤。
   * 支援 **「視角切換」**：切換分群依據（「依學科領域分群」vs「依相似解法分群」vs「混合比例」）。
   * 支援閱讀進度標示、連線過濾、節點搜尋定位，以及點擊節點預覽／直接進入閱讀室。
2. **段落級「歷史閱讀關聯」**：
   * 當使用者閱讀新論文時，背景自動掃描關鍵段落（`block_id`），對照個人歷史已讀庫（`star` / `transformed`），建立具語意關係（`inherits` 繼承 / `improves` 改良 / `contradicts` 對立 / `isomorphic_to` 思路相通）的 `graph_edges`，並顯示於閱讀室段落旁註與關聯圖連線中。
3. **雙論文結合討論區（Concept Synthesis Canvas）**：
   * 使用者可在關聯圖或文獻庫選取兩篇不同領域的論文 A 與 B 放入討論區（支援設定方向：`將 A 的方法套用到 B 的問題`，或雙向比較）。
   * 多步驟推演引擎產出：結合方案、核心衝突點與限制、解決衝突的調整設計、可延伸的新研究問題清單。
4. **想法卡片存檔（Insight Cards）**：
   * 討論結果或閱讀室問答，可一鍵存成 `insight_cards` 節點並掛載回知識關聯圖（建立 `collided_from` 邊），同時納入 Phase 1 的 Markdown Vault 匯出範圍。

---

## 2. 核心技術設計

### 2.1 關聯圖座標計算與「穩定增量更新」（避免座標亂跳）
直接每次全庫重跑 UMAP 會導致新匯入一篇論文時，原本記憶中「左上方那群文章」突然翻轉跑到右下角，破壞位置記憶。
* **解法：基準投影 + 局部增量更新（Incremental Transform）**
  1. 計算混合距離向量：$v_p = w \cdot \text{norm}(s_p) + (1 - w) \cdot \text{norm}(d_p)$（預設 $w=0.5$，支援前端切換純領域視角 $w=0$ 或純解法視角 $w=1$）。
  2. **少量文獻（< 15 篇）**：使用固定隨機種子（`random_state=42`）的 PCA / 輕量力導向佈局，確保少量節點分散清楚不重疊。
  3. **常態增量（>= 15 篇）**：訓練並保存使用者的基礎 UMAP Reducer 模型；新論文入庫時使用 `reducer.transform([v_new])` 直接投影到既有座標系，保持舊文章位置穩定！僅當庫容量成長超過 **1.5 倍** 或使用者主動點擊「重新整理關聯圖」時，才全量重新擬合並對齊原方向旋轉。
  4. **分群名稱產生**：使用 HDBSCAN 或 K-Means 分群後，將每群代表論文標題交由快模型產出 2～4 字分群名稱（如「分散式容錯」）。

### 2.2 關聯圖視覺與效能規範
* **技術選型**：**PixiJS (WebGL 2D)** 或 **Sigma.js / 自訂 HTML5 Canvas**。目標在 **1,000 個節點 + 3,000 條邊** 下維持 60fps 縮放與拖曳。
* **節點樣式設計**：
  * `stardust`（待探索）：小圓點、半透明。
  * `star`（正在研讀）：實心圓點，帶清晰標籤。
  * `transformed`（已學會）：外框雙層高亮。
  * `insight_card`（想法筆記卡）：菱形／多邊形節點，明顯區別於論文圓點，並有虛線連回其來源論文。
  * **預設降噪**：畫布未聚焦時只顯示主要連線與分群名稱；滑鼠 Hover 或點選某節點時，高亮其相鄰節點與跨領域連線。

### 2.3 段落級歷史閱讀關聯比對流程（`GraphAnchorService`）
為避免每段文字都跑一次 LLM 造成過慢與高花費：
1. **候選段落過濾**：只針對 `paper_blocks` 中屬於正文核心（Introduction / Method / Discussion 且字數 > 60 字）的段落計算段落向量，與使用者已讀論文（`star` / `transformed`）的摘要、核心結構及歷史畫線筆記做餘弦相似度初篩，取 Top-5 最強關聯段落。
2. **關係定性驗證**：只將這 Top-5 配對送給 LLM 判斷是否真的存在實質關聯，並標註關係類型（`inherits` / `improves` / `contradicts` / `isomorphic_to`）與 1～2 句精準旁註。
3. **落庫與快取**：結果寫入 `graph_edges`（附 `anchor_block_id`）及 `paper_artifacts`。

### 2.4 雙論文結合討論流程（Multi-Step Collision Pipeline）
拆為四步結構化推理（透過 SSE 分段推送至前端，讓使用者看到推演過程）：
1. **Step 1 — 核心結構整理**：讀取 A、B 兩篇的 `paper_skeletons` 與關鍵機制細節。
2. **Step 2 — 方法套用設計（Grafting Hypothesis）**：假設以 A 的核心機制取代 B 的某個瓶頸環節，描述新系統的運作流程。
3. **Step 3 — 衝突與限制檢查（Conflict Audit）**：**強制要求 AI 扮演審稿人挑毛病**——A 的前置假設在 B 的物理/計算約束下哪裡會出問題？（例如計算複雜度過高、資料假設不成立），並提出可能的調整機制。
4. **Step 4 — 延伸研究問題清單（Question Tree）**：收斂為 2～3 個具體可驗證的子題目、驗證實驗指標與一句話試作方向。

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

1. **知識關聯圖主視圖 (`/nebula`)**：
   * 畫布佔滿主視覺，左上角搜尋與狀態篩選器、右上角「分群模式切換（領域分群 ↔ 解法分群）」。
   * 雙擊或拖曳兩篇文章至左下角浮動的「**雙論文比較面板**」，即可直接開啟比較討論區。
2. **雙論文結合討論區 (`/collision`)**：
   * 左右對照顯示 A、B 兩篇論文的核心摘要卡，中間主區即時串流顯示四步驟推演結果（方法結合 → 衝突警告 → 研究問題清單）。
   * 底部提供「存成想法卡加入關聯圖」按鈕，儲存後並自動詢問是否將來源論文狀態標記為 `已學會（transformed）`。
3. **模型推薦提醒（Phase 3 強化）**：
   * 明確將 `collision_synthesis`（雙論文結合推演）鎖定推薦為**雲端旗艦推理模型**，並在介面顯示目前使用的推理引擎，確保複雜推演品質。

---

## 5. Phase 3 驗收標準（Acceptance Criteria）

- [ ] 匯入至少 15 篇跨學科論文後，`/nebula` 能流暢繪製 2D 關聯圖，並能在「領域分群」與「解法分群」兩種座標視角間平滑切換。
- [ ] 新增 1 篇論文時，既有節點座標維持穩定不發生劇烈位置翻轉。
- [ ] 閱讀室內能針對具體段落旁展示來自歷史文獻的關聯（清楚標明繼承／改良／對立／思路相通），點擊可直接跳轉對照舊論文。
- [ ] 在討論區選取兩篇不同領域論文進行結合討論，能完整輸出方法套用、衝突分析與延伸研究問題，且不空泛。
- [ ] 將結論存為 `insight_card` 後，該想法節點立刻出現在關聯圖上並帶有連回 A、B 兩篇論文的連線，且匯出 Markdown Vault 時會一併打包輸出。
- [ ] 關聯圖查詢、閱讀分析與雙論文推演皆已封裝為純 Service 函式（**Phase 4 MCP Server 直接呼叫之前置檢查**）。
