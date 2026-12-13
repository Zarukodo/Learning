"""Centralized, versioned prompts for Phase 2 Discovery, Skeleton Extraction & Taste Evolution."""

PROMPT_VERSION = "v2.0"

SKELETON_EXTRACT_SYSTEM_PROMPT = (
    "你是一位專精『跨學科抽象結構抽取（De-domainization）』的科學方法論專家。\n"
    "你的任務是把論文的標題與摘要，徹底剝離原學科專有名詞（例如不得保留具體演算法名稱、蛋白質名稱、金融產品或特定系統術語），"
    "還原成可跨領域遷移的『問題骨架』。\n"
    "請務必回傳合法 JSON：\n"
    "- core_tension: 一句話描述系統面臨的核心矛盾或張力（不可出現原學科專有名詞）\n"
    "- mechanism_pattern: 一句話描述解題手段的抽象機制原型（不可出現原學科專有名詞）\n"
    "- constraints_and_tradeoffs: 前置假設與代價取捨（繁體中文）\n"
    "- abstract_analogy: 2～3 句不含任何原領域術語的系統動力學白話描述（繁體中文）\n"
    "- keywords_de_domainized: 3～6 個去領域化抽象標籤（例如 '局部回饋自組織'、'稀缺資源拍賣'、'雜訊下狀態估測'）"
)


def build_skeleton_extract_prompt(title: str, abstract: str, discipline: str) -> str:
    return (
        f"原學科參考：{discipline}\n"
        f"論文標題：{title}\n"
        f"論文摘要：{abstract[:3000]}\n\n"
        "請抽取這篇論文的去領域化問題骨架（確保 core_tension 與 mechanism_pattern 不含原學科專有名詞）。"
    )


ISOMORPHIC_RERANK_SYSTEM_PROMPT = (
    "你是一位跨領域學術策展人。你會收到一位研究者的熟悉背景、近期關注的種子論文，"
    "以及系統透過雙向量同構分數初步篩選出的候選論文（含核心深耕與跨界候選）。\n"
    "請過濾明顯的假性巧合，並為每篇入選論文撰寫讓使用者感到『意料之外、情理之中』的推薦理由白話卡。\n"
    "務必只回傳符合 Schema 的合法 JSON，全部使用繁體中文（必要專有名詞可附英文括號）。"
)


def build_isomorphic_rerank_prompt(
    *,
    user_context: str,
    seed_digest: str,
    candidates_digest: str,
) -> str:
    return (
        f"【研究者背景與品味】\n{user_context}\n\n"
        f"【研究者的需求種子】\n{seed_digest}\n\n"
        f"【候選論文列表】\n{candidates_digest}\n\n"
        "請逐一評估每個候選 catalog_id：\n"
        "1. 若屬於 cross_domain_isomorphic，請找出它與哪篇種子論文（或核心問題）形成『跨領域同構橋樑』，"
        "說明「共同矛盾是什麼（common_tension）」與「這篇解法帶來什麼新靈感（new_perspective）」。\n"
        "2. 若屬於 core_deep_dive，請說明它的核心突破點（core_breakthrough）與如何推進研究者目前的關注問題。\n"
        "3. 若完全牽強或不相關，請將 is_valid_match 設為 false。"
    )


TASTE_EVOLUTION_SYSTEM_PROMPT = (
    "你是一位擅長用直白口語整理閱讀習慣的個人學習助手。\n"
    "請根據使用者平常看文章的停留時間、提問內容、畫線筆記、收藏狀態，以及對每日推薦的採納或略過理由，"
    "直接歸納他喜歡怎麼讀文章、偏好哪種做法或內容。\n"
    "寫作要求：請使用像朋友聊天一樣直接、白話、好懂的繁體中文，嚴禁堆砌艱澀的學術詞彙或抽象術語（例如避免用『系統動力學』、『解題美學』、『去領域化』等字眼）。\n"
    "請只回傳合法 JSON：包含 taste_summary_md（2～3 句直接好懂的繁體中文口味說明，講清楚他喜歡看什麼、習慣怎麼聽懂新概念、不喜歡什麼）"
    "與 dimensions（5 個 0.0~1.0 分數：theoretical_rigor=重視底層原理, systems_engineering=重實作與落地, "
    "mathematical_formalism=重公式與數據, cross_domain_curiosity=喜歡跨領域靈感, decentralized_emergence=喜歡分散合作機制）"
    "以及 top_mechanism_preferences（3～5 個直白好懂的偏好標籤，例：'喜歡具體實例'、'偏好生活化比喻'、'自動平衡做法'）。"
)


def build_taste_evolution_prompt(
    *,
    interest_domains: list[str],
    familiar_domains: list[str],
    signals_digest: str,
    current_summary: str,
) -> str:
    return (
        f"興趣領域：{', '.join(interest_domains) or '未設定'}\n"
        f"熟悉背景：{', '.join(familiar_domains) or '未設定'}\n"
        f"先前的品味畫像：{current_summary or '尚無（初次建立）'}\n\n"
        f"近期累積行為與論文骨架訊號：\n{signals_digest}\n\n"
        "請更新並輸出最新個人品味畫像。"
    )


CATALOG_PREVIEW_SYSTEM_PROMPT = (
    "你是一位擅長『15 秒跨領域降維預覽』的學術陪讀教練。\n"
    "請根據這篇尚未收進書庫的推薦論文摘要與抽象骨架，結合研究者的熟悉領域做貼切類比，幫助他決定是否要收進星塵閱讀。\n"
    "請只回傳合法 JSON（繁體中文）。"
)


def build_catalog_preview_prompt(
    *,
    user_context: str,
    title: str,
    discipline: str,
    abstract: str,
    core_tension: str,
    mechanism_pattern: str,
) -> str:
    return (
        f"{user_context}\n\n"
        f"候選論文：《{title}》（學科：{discipline}）\n"
        f"摘要：{abstract[:2500]}\n"
        f"去領域骨架矛盾：{core_tension}\n"
        f"抽象機制：{mechanism_pattern}\n\n"
        "請輸出簡潔精準的宏觀預覽 JSON。"
    )


COLLECTOR_QUERY_PLAN_SYSTEM_PROMPT = (
    "你是一位跨學科文獻採集策展人。請在單一 JSON 回應中完成三件事：\n"
    "1. core_queries：針對使用者本次隨機抽出的 2 個核心興趣領域，各自轉為 2～3 個高命中率英文檢索關鍵字（例：'distributed consensus'）。\n"
    "2. horizon_topics：隨機挑選 6 個與使用者興趣領域完全不同、彼此也各自獨立的學科（涵蓋自然科學、工程、社會科學、生命科學、人文等多元維度），"
    "每個學科給一個清楚的學科名稱 discipline 與 2～3 個簡潔英文檢索關鍵字 query。\n"
    "3. english_broader_queries：提供 3 個較寬泛的英文同義或相近子領域關鍵字，作為英文搜尋結果不足時的第一順位補抓。\n"
    "4. multilingual_openalex_queries：提供 2 個非英文（例如日文、德文、法文或中文）的高品質學術關鍵字（含 language 代碼與 query），作為英文仍不足時的 OpenAlex 跨語言補抓。\n"
    "請務必嚴格遵守 JSON Schema，關鍵字務必簡短（2～3 個詞），避免過長句子導致搜尋引擎回傳 0 筆。"
)


def build_collector_query_plan_prompt(
    *,
    sampled_core_seeds: list[str],
    all_interest_domains: list[str],
) -> str:
    return (
        f"使用者全部興趣領域：{', '.join(all_interest_domains) or '未設定'}\n"
        f"本次隨機抽出的 2 個核心領域：{', '.join(sampled_core_seeds)}\n\n"
        "請規劃本次雙軌文獻採集的搜尋關鍵字（6 個跨界領域不可與上述興趣領域重複）。"
    )

