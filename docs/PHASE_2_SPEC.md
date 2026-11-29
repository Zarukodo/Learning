# Phase 2 開發規格書：隱性品味演化與跨領域「結構同構」推薦引擎

> **所屬總綱**：[00_MASTER_SPEC.md](./00_MASTER_SPEC.md)
> **前置依賴**：Phase 1 完成之 `user_profiles`、`papers`、`interaction_events` 與 `ModelRouter`（需已啟用 `pgvector` 向量擴充）。
> **階段目標**：打通外部跨學科論文自動採集、去領域化「問題骨架」抽取、雙向量同構媒合、隱性品味畫像演化，以及每日雙軌推播與「推薦理由白話卡」。
> **核心驗證指標**：系統能在不依賴表面關鍵字與引用鏈的情況下，穩定端出「不同學科但解題骨架高度同構」的論文，且推薦理由讓使用者感到「意料之外、情理之中」。

---

## 1. 功能範圍與接續點（Scope & Continuity）

### 1.1 接續 Phase 1 的直接復用項
* **冷啟動種子**：讀取 Phase 1 Onboarding 填寫的 `interest_domains` 作為「核心領域深耕軌」初始關鍵字，並讀取 `familiar_domains` 用於撰寫推薦理由卡的白話類比。
* **歷史行為回溯**：直接消費 Phase 1 埋點產生的 `interaction_events`（停留秒數、追問深度、切換微觀層頻率），初始化使用者的 `taste_weights` 與 `taste_summary_md`。
* **入庫整合**：使用者對推薦卡點擊「收入星塵（待讀）」後，直接建立 `papers` 紀錄並觸發 Phase 1 的 PDF 抓取與 15 秒宏觀翻譯閉環。

### 1.2 本階段必須完成（In Scope）
1. **跨學科文獻自動採集器（Collector）**：整合 **OpenAlex API**（覆蓋生醫、物理、經濟、社會科學、計算科學等全學科）與 **arXiv API**（最新預印本），建立每日候選論文池。
2. **問題骨架剝離管線（De-domainized Skeleton Extractor）**：將論文摘要轉化為不含領域專有名詞的抽象問題結構（`paper_skeletons`）。
3. **雙向量空間引擎（Dual-Embedding Engine）**：分別計算與儲存 `domain_embedding` 與 `structure_embedding`。
4. **跨領域結構同構檢索與重排序（Cross-Domain Matching）**：以高結構相似度 + 低領域相似度（跨學科懲罰/獎勵函數）篩選候選，生成「推薦理由白話卡」。
5. **每日雙軌推播艙 & 自由比例滑桿**：提供預設比例滑桿（例如 `70% 核心深耕 / 30% 跨界驚喜`，可隨時拉動調整明天與即時推薦組成）。
6. **隱性品味演化引擎**：根據閱讀停留、畫線、追問與推播卡的「採納／忽略／不感興趣」回饋，定期更新使用者的解題美學畫像，並反饋回 Phase 1 的閱讀艙風格。
7. **模型推薦顧問深化**：針對批次論文 Embedding 與骨架抽取的 Token 消耗，提供即時的「雲端 vs 本地模型」切換建議。

---

## 2. 核心演算法與資料流設計

### 2.1 雙軌道採集池（Candidate Pool Strategy）
為避免只抓使用者興趣關鍵字而重新陷入「學術同溫層」，每日排程（Worker）需維持兩個來源池：
1. **核心池（Core Pool）**：根據 `user_profiles.interest_domains` 與近期精讀論文關鍵字，向 arXiv / OpenAlex 抓取近 7～30 天的高相關論文。
2. **跨界探索池（Cross-Domain Horizon Pool）**：定期從 OpenAlex 的多個非使用者主領域學科（如複雜系統、生態學、經濟機制設計、神經科學、材料物理、運籌學）抓取高影響力或近期熱門論文，預先做「骨架抽取與向量化」放入共享候選池（多租戶可共用公開論文的骨架與向量，大幅節省成本！）。

### 2.2 去領域化骨架抽取（`paper_skeletons`）
對候選池與使用者個人庫內的論文，透過 `ModelRouter.complete(TaskType.SKELETON_EXTRACT)`（結構化 JSON Output）抽取四個去領域化欄位：
* `core_tension`：將專有名詞替換為抽象系統概念後的核心矛盾（例：「大量異質節點在缺乏全局協調者下，需達成動態資源分配與局部容錯」）。
* `mechanism_pattern`：解決手段的抽象原型（例：「基於局部環境訊號衰減的正負回饋自組織機制」）。
* `constraints_and_tradeoffs`：前置假設與取捨（例：「犧牲單步全域最優性，換取對局部節點失效的高韌性」）。
* `abstract_analogy`：一段不出現原學科術語的系統動力學白話描述。

### 2.3 雙向量計算與結構同構評分公式
1. **向量生成**：
   * `domain_embedding` = `Embed(title + abstract)`
   * `structure_embedding` = `Embed(core_tension + mechanism_pattern + abstract_analogy)`
2. **使用者需求錨點**：從使用者近期精讀（`star` / `transformed`）或標記感興趣的論文中，取得它們的 `structure_embedding` 作為查詢種子 $q_s$ 與 `domain_embedding` $q_d$。
3. **跨界同構分數計算（`IsomorphicScore`）**：
   $$\text{IsomorphicScore}(p, q) = \alpha \cdot \cos(s_p, s_q) - \beta \cdot \cos(d_p, d_q) + \gamma \cdot \text{TasteMatch}(p, U) + \delta \cdot \text{DisciplineBonus}(p, U)$$
   * 高結構相似度 $\cos(s_p, s_q)$ 確保「解題骨架相通」。
   * 懲罰過高的領域表面相似度 $\cos(d_p, d_q)$，並給予不同 `primary_discipline` 額外加分，強制跳出同溫層。
   * 取 Top-K 候選交由 LLM 進行最後驗證（過濾假性巧合）並撰寫**推薦理由白話卡**：
     * 「這篇跟你關注的哪個問題有關」
     * 「它的核心機制能帶來什麼新視角」

### 2.4 隱性品味演化引擎（`TasteService`）
* **事件加權模型**：
  * `dwell_heartbeat`（單篇累計有效停留 > 5 分鐘）：`+1.5`
  * `ask_analogy`（深層追問）：`+2.0`
  * `lifecycle -> star / transformed`：`+3.0 / +5.0`
  * `recommendation_accepted`：`+2.0`
  * `recommendation_dismissed`：`-1.5`
* **品味維度歸納**：將正面訊號論文的骨架標籤與特徵（如 `偏好理論推導 vs 系統實作`、`數學複雜度偏好`、`偏好去中心化/控制論/賽局機制`）彙整為可解釋的 `taste_weights (JSONB)`，每週或累積滿 10 筆新事件後，由 LLM 更新自然語言版本的 `taste_summary_md`（例如：「偏好具有物理直覺或分散式自組織機制的系統設計，較少深讀純統計調參論文」）。
* **反饋回 Phase 1**：Phase 1 的 `reading_service` 產出宏觀意象與降維追問時，自動讀取最新 `taste_summary_md` 作為語氣與類比校正依據。

---

## 3. 資料庫遷移與 API 規格

### 3.1 Alembic 新增/擴充資料表
1. **擴充 `user_profiles`**：
   * 新增 `taste_weights (JSONB)`、`taste_summary_md (TEXT)`、`taste_updated_at (TIMESTAMP)`、`cross_domain_ratio (FLOAT, default=0.3)`、`daily_rec_count (INT, default=5)`。
2. **擴充 `papers`（或建立共用公開論文池 `public_paper_pool` 供跨用戶複用）**：
   * **多租戶成本優化設計**：公開抓回來的 arXiv / OpenAlex 論文先存於平台級 `public_catalog_papers`（含 `domain_embedding`, `structure_embedding`, `paper_skeletons`），避免 100 位使用者各自重複抽取同一篇熱門論文的骨架與向量！使用者點擊收藏或匯入時，才複製/關聯進私有的 `papers` 表。
   * `papers` 表補上 `domain_embedding (vector)`, `structure_embedding (vector)`, `embedding_model_id`。
3. **新增 `daily_recommendations`**：
   * `id`, `user_id`, `rec_date`, `catalog_paper_id`, `track_type` (`core_deep_dive` | `cross_domain_isomorphic`), `matched_user_paper_id`（配對到使用者哪篇歷史論文）, `isomorphic_score`, `domain_sim`, `structure_sim`, `plain_reason_json`（白話卡內容）, `feedback_status` (`pending` | `accepted` | `dismissed` | `saved`), `created_at`。

### 3.2 新增 API 端點

| 方法與路徑 | 用途說明 |
| :--- | :--- |
| `GET /api/v1/discovery/daily` | 取得今日雙軌推薦清單（含推薦理由白話卡與配對來源論文） |
| `POST /api/v1/discovery/refresh` | 依目前滑桿比例手動重新抽取一組推薦 |
| `PATCH /api/v1/discovery/preferences` | 調整「核心深耕 vs 跨界探索」滑桿比例與每日數量 |
| `POST /api/v1/discovery/recommendations/{id}/feedback` | 提交回饋（`saved` 自動轉入個人文獻庫 `stardust` / `dismissed` 附上選填原因） |
| `GET /api/v1/taste/profile` | 取得目前系統歸納的「個人品味畫像」與演化歷史 |
| `PUT /api/v1/taste/profile/override` | 允許使用者手動修正或微調系統對自己品味的誤判（可控透明性） |

---

## 4. 前端介面與模型推薦顧問深化

### 4.1 每日探索艙（`/discovery`）
* **頂部雙軌比例滑桿**：直覺拖曳「核心深耕 ↔ 跨界驚喜」比例（例如 70% / 30%）。
* **兩類卡片區隔設計**：
  * **核心深耕卡**：顯示領域標籤、核心突破點。
  * **跨界驚喜卡（視覺微發光區分）**：明確展示「🌉 **跨領域橋樑**：來自《生態學》→ 呼應你讀過的《離線路由論文》」，內文直接以兩段白話回答「共同矛盾是什麼」與「這篇解法帶來什麼靈感」，下方三個按鈕：`[ 收進星塵閱讀 ]`、`[ 看宏觀預覽 ]`、`[ 暫不感興趣 ]`。
* **品味畫像側欄（`/taste`）**：用自然語言與雷達圖展示系統目前讀懂了你的哪些解題偏好，並開放手動編修。

### 4.2 雲端 vs 本地模型推薦顧問（Phase 2 升級規則）
當系統偵測到以下條件時，於設定頁與通知列顯示動態建議卡片：
* **Embedding 建議**：若使用者設定每日採集大量外部論文或擁有私人大庫（> 300 篇），系統主動建議：「`embedding_domain` / `embedding_structure` 可切換至本地 **Ollama (`bge-m3`)** 以省下雲端 Embedding 費用；若切回本地，系統將背景重新索引向量空間。」
* **Skeleton 抽取建議**：明確標示「**建議維持雲端 API**」，因為去領域結構抽取直接決定跨界推薦品質，不宜犧牲推理能力。

---

## 5. Phase 2 驗收標準（Acceptance Criteria）

- [ ] 系統每日排程能成功從 OpenAlex 與 arXiv 抓取論文，完成去重並存於共享目錄池。
- [ ] `paper_skeletons` 抽取出的 `core_tension` 與 `mechanism_pattern` 不包含原學科專有名詞，人工抽檢 10 篇能正確還原問題骨架。
- [ ] 雙向量檢索能對「CS / 系統」背景的使用者，穩定推薦至少來自 2 個不同非 CS 學科（如生物、物理、經濟）的高結構同構論文，並附上白話推薦卡。
- [ ] 調整「核心 / 跨界」滑桿並刷新後，推薦清單比例確實依設定改變。
- [ ] 在 Phase 1 閱讀艙停留、畫線或對推薦卡點擊採納/忽略後，`taste_weights` 與 `taste_summary_md` 能在排程或觸發更新後產生對應變化，且使用者可手動修正。
- [ ] 確認每篇已入庫論文皆已具備 `domain_embedding`、`structure_embedding` 與 `paper_skeletons`（**Phase 3 星圖座標計算的前置條件**）。
