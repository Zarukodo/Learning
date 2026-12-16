import json
import time
from collections.abc import AsyncGenerator
from dataclasses import dataclass
from typing import Any

import httpx
from google import genai
from google.genai import types
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.discovery import PublicCatalogPaper
from app.models.event import ModelUsageLog
from app.models.paper import Paper
from app.models.user import UserProfile
from app.schemas.settings import ModelAdvisoryItem, ProviderProfileOut, TaskModelConfig


DEFAULT_PROVIDERS: dict[str, dict[str, Any]] = {
    "gemini": {
        "id": "gemini",
        "name": "Google Gemini",
        "protocol": "gemini",
        "deployment": "cloud",
        "base_url": "",
        "default_model": settings.DEFAULT_MACRO_MODEL,
        "extra_headers": {},
        "is_custom": False,
    },
    "openai": {
        "id": "openai",
        "name": "OpenAI",
        "protocol": "openai_compatible",
        "deployment": "cloud",
        "base_url": settings.OPENAI_BASE_URL,
        "default_model": "gpt-4o-mini",
        "extra_headers": {},
        "is_custom": False,
    },
    "anthropic": {
        "id": "anthropic",
        "name": "Anthropic Claude",
        "protocol": "anthropic",
        "deployment": "cloud",
        "base_url": "https://api.anthropic.com",
        "default_model": "claude-3-7-sonnet-latest",
        "extra_headers": {},
        "is_custom": False,
    },
    "openrouter": {
        "id": "openrouter",
        "name": "OpenRouter",
        "protocol": "openai_compatible",
        "deployment": "cloud",
        "base_url": "https://openrouter.ai/api/v1",
        "default_model": "google/gemini-2.5-flash",
        "extra_headers": {},
        "is_custom": False,
    },
    "deepseek": {
        "id": "deepseek",
        "name": "DeepSeek",
        "protocol": "openai_compatible",
        "deployment": "cloud",
        "base_url": "https://api.deepseek.com/v1",
        "default_model": "deepseek-chat",
        "extra_headers": {},
        "is_custom": False,
    },
    "groq": {
        "id": "groq",
        "name": "Groq",
        "protocol": "openai_compatible",
        "deployment": "cloud",
        "base_url": "https://api.groq.com/openai/v1",
        "default_model": "llama-3.3-70b-versatile",
        "extra_headers": {},
        "is_custom": False,
    },
    "xai": {
        "id": "xai",
        "name": "xAI Grok",
        "protocol": "openai_compatible",
        "deployment": "cloud",
        "base_url": "https://api.x.ai/v1",
        "default_model": "grok-3-mini",
        "extra_headers": {},
        "is_custom": False,
    },
    "together": {
        "id": "together",
        "name": "Together AI",
        "protocol": "openai_compatible",
        "deployment": "cloud",
        "base_url": "https://api.together.xyz/v1",
        "default_model": "meta-llama/Llama-3.3-70B-Instruct-Turbo",
        "extra_headers": {},
        "is_custom": False,
    },
    "qwen": {
        "id": "qwen",
        "name": "阿里通義千問 (DashScope)",
        "protocol": "openai_compatible",
        "deployment": "cloud",
        "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "default_model": "qwen-plus",
        "extra_headers": {},
        "is_custom": False,
    },
    "ollama": {
        "id": "ollama",
        "name": "本地 Ollama",
        "protocol": "ollama",
        "deployment": "local",
        "base_url": settings.OLLAMA_BASE_URL,
        "default_model": "qwen2.5:14b",
        "extra_headers": {},
        "is_custom": False,
    },
}


DEFAULT_TASK_CONFIGS: dict[str, dict] = {
    "macro_overview": {
        "provider": "gemini",
        "model": settings.DEFAULT_MACRO_MODEL,
        "deployment": "cloud",
    },
    "micro_rigor": {
        "provider": "gemini",
        "model": settings.DEFAULT_MICRO_MODEL,
        "deployment": "cloud",
    },
    "analogy_chat": {
        "provider": "gemini",
        "model": settings.DEFAULT_ANALOGY_MODEL,
        "deployment": "cloud",
    },
    "skeleton_extract": {
        "provider": "gemini",
        "model": settings.DEFAULT_SKELETON_MODEL,
        "deployment": "cloud",
    },
    "embedding_domain": {
        "provider": "gemini",
        "model": settings.DEFAULT_EMBEDDING_MODEL,
        "deployment": "cloud",
    },
    "embedding_structure": {
        "provider": "gemini",
        "model": settings.DEFAULT_EMBEDDING_MODEL,
        "deployment": "cloud",
    },
    "collision_synthesis": {
        "provider": "gemini",
        "model": settings.DEFAULT_MICRO_MODEL,
        "deployment": "cloud",
    },
    "academic_brain_mcp": {
        "provider": "gemini",
        "model": settings.DEFAULT_MICRO_MODEL,
        "deployment": "cloud",
    },
}


class ModelConfigError(Exception):
    """Raised when an AI provider lacks credentials or fails connection."""


@dataclass
class CompletionResult:
    text: str
    provider: str
    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    latency_ms: int = 0


@dataclass
class EmbedResult:
    vectors: list[list[float]]
    provider: str
    model: str
    model_key: str
    input_tokens: int = 0
    latency_ms: int = 0


def get_effective_model_prefs(profile: UserProfile | None) -> dict[str, Any]:
    raw = dict(profile.model_preferences) if profile and profile.model_preferences else {}
    task_configs = {k: dict(v) for k, v in DEFAULT_TASK_CONFIGS.items()}
    user_tasks = raw.get("task_configs", {})
    for k, v in user_tasks.items():
        if k in task_configs and isinstance(v, dict):
            task_configs[k] = {**task_configs[k], **v}

    providers = {k: dict(v) for k, v in DEFAULT_PROVIDERS.items()}
    legacy_keys = raw.get("api_keys", {})
    legacy_endpoints = raw.get("endpoints", {})

    if legacy_endpoints.get("openai_base_url"):
        providers["openai"]["base_url"] = legacy_endpoints["openai_base_url"]
    if legacy_endpoints.get("ollama_base_url"):
        providers["ollama"]["base_url"] = legacy_endpoints["ollama_base_url"]

    user_providers = raw.get("providers", {})
    if isinstance(user_providers, dict):
        for pid, pcfg in user_providers.items():
            if not isinstance(pcfg, dict):
                continue
            if pid in providers:
                merged = {**providers[pid], **pcfg}
                if not pcfg.get("is_custom"):
                    merged["name"] = providers[pid]["name"]
                if not pcfg.get("api_key") and providers[pid].get("api_key"):
                    merged["api_key"] = providers[pid]["api_key"]
                providers[pid] = merged
            else:
                providers[pid] = {
                    "id": pid,
                    "name": pcfg.get("name", pid),
                    "protocol": pcfg.get("protocol", "openai_compatible"),
                    "deployment": pcfg.get("deployment", "cloud"),
                    "base_url": pcfg.get("base_url", ""),
                    "default_model": pcfg.get("default_model", ""),
                    "api_key": pcfg.get("api_key", ""),
                    "extra_headers": pcfg.get("extra_headers", {}),
                    "is_custom": True,
                }

    # Apply legacy keys if provider entry lacks its own key
    for pid in ("gemini", "openai", "anthropic"):
        if not providers[pid].get("api_key") and legacy_keys.get(pid):
            providers[pid]["api_key"] = legacy_keys[pid]

    return {
        "task_configs": task_configs,
        "providers": providers,
        "api_keys": legacy_keys,
        "endpoints": {
            "openai_base_url": providers["openai"]["base_url"],
            "ollama_base_url": providers["ollama"]["base_url"],
        },
    }


def resolve_provider_profile(provider_id: str, prefs: dict[str, Any]) -> dict[str, Any]:
    providers = prefs.get("providers", {})
    if provider_id in providers:
        prof = dict(providers[provider_id])
    else:
        prof = {
            "id": provider_id,
            "name": provider_id,
            "protocol": "openai_compatible",
            "deployment": "cloud",
            "base_url": prefs.get("endpoints", {}).get("openai_base_url", settings.OPENAI_BASE_URL),
            "default_model": "",
            "api_key": "",
            "extra_headers": {},
        }

    # Server-level fallback env keys
    if not prof.get("api_key"):
        if provider_id == "gemini":
            prof["api_key"] = settings.GEMINI_API_KEY
        elif provider_id == "openai":
            prof["api_key"] = settings.OPENAI_API_KEY
        elif provider_id == "anthropic":
            prof["api_key"] = settings.ANTHROPIC_API_KEY
    return prof


def build_provider_list_out(prefs: dict[str, Any]) -> list[ProviderProfileOut]:
    items: list[ProviderProfileOut] = []
    for pid, raw in prefs["providers"].items():
        prof = resolve_provider_profile(pid, prefs)
        items.append(
            ProviderProfileOut(
                id=pid,
                name=prof.get("name", pid),
                protocol=prof.get("protocol", "openai_compatible"),
                deployment=prof.get("deployment", "cloud"),
                base_url=prof.get("base_url", ""),
                default_model=prof.get("default_model", ""),
                has_api_key=bool(prof.get("api_key")),
                extra_headers=prof.get("extra_headers", {}) or {},
                is_custom=bool(prof.get("is_custom", False)),
            )
        )
    return items


class ModelAdvisoryService:
    """Recommends Cloud vs Local model deployment per task workload."""

    CATALOG = [
        {
            "task_type": "macro_overview",
            "label": "解析",
            "phase": "閱讀理解",
            "recommended_deployment": "cloud",
            "recommendation_badge": "建議維持雲端 API",
            "rationale": "需要快速產出解析，雲端模型延遲低且比喻品質最穩定；建議僅在大量匯入機密未公開手稿時可考慮本機模型。",
            "local_candidate": "ollama/qwen2.5:14b",
        },
        {
            "task_type": "micro_rigor",
            "label": "深度拆解與批判審查",
            "phase": "閱讀理解",
            "recommended_deployment": "cloud",
            "recommendation_badge": "強烈建議雲端旗艦模型",
            "rationale": "涉及複雜數學符號推導與實驗設計盲點批判，本地模型容易產生幻覺。",
            "local_candidate": None,
        },
        {
            "task_type": "analogy_chat",
            "label": "框選畫線追問",
            "phase": "閱讀理解",
            "recommended_deployment": "cloud",
            "recommendation_badge": "建議維持雲端 API",
            "rationale": "必須同時跨足『陌生領域』與『你的熟悉背景領域』，高度依賴雲端大模型的淵博跨界知識。",
            "local_candidate": "ollama/qwen2.5:14b",
        },
        {
            "task_type": "skeleton_extract",
            "label": "底層邏輯推演",
            "phase": "跨界探索",
            "recommended_deployment": "cloud",
            "recommendation_badge": "強烈建議雲端結構化模型",
            "rationale": "決定跨領域推薦精準度的關鍵步驟，需要高度穩定的去領域化抽象能力。",
            "local_candidate": None,
        },
        {
            "task_type": "embedding_domain",
            "label": "文獻語意向量化(Embedding)",
            "phase": "語意索引",
            "recommended_deployment": "cloud",
            "recommendation_badge": "低量用雲端；高量推薦切本地",
            "rationale": "初期文獻數少時雲端成本極低且免維運；若個人書庫超過 200 篇或每日批次索引大量新論文，切換本地模型可降低成本。",
            "local_candidate": "ollama/bge-m3",
        },
        {
            "task_type": "embedding_structure",
            "label": "底層邏輯向量化(Embedding)",
            "phase": "語意索引",
            "recommended_deployment": "cloud",
            "recommendation_badge": "低量用雲端；高量推薦切本地",
            "rationale": "對底層邏輯做向量索引，高用量情境下切換至本地模型具備極高性價比。",
            "local_candidate": "ollama/bge-m3",
        },
        {
            "task_type": "collision_synthesis",
            "label": "雙文獻概念碰撞推演",
            "phase": "概念碰撞",
            "recommended_deployment": "cloud",
            "recommendation_badge": "強烈建議雲端旗艦模型",
            "rationale": "需要深度推理，請保留最強雲端推理模型。",
            "local_candidate": None,
        },
        {
            "task_type": "academic_brain_mcp",
            "label": "MCP協作",
            "phase": "外部協作",
            "recommended_deployment": "cloud",
            "recommendation_badge": "依情境選擇",
            "rationale": ("使用情境A(外部agent較弱)：\n建議雲端高階模型。將此工具作為外部 Agent 的一個模組，像是外掛的大腦專門整理多篇參考資料，再將整理且分析過的內容交給外部 Agent 運用。"
                          "\n使用情境B(外部agent較強)：\n可考慮低階模型。單純將此工具作為多筆資料來源的檢索與整理模組，外部 Agent 會負責後續的推理與分析。"),
            "local_candidate": None,
        },
    ]

    EN_OVERRIDES = {
        "macro_overview": {
            "phase": "Reading",
            "label": "15s Macro Overview",
            "recommendation_badge": "Cloud API Recommended",
            "rationale": "Fast 15-second overviews work best with low-latency Cloud models and strong metaphor quality; switch to local only for sensitive unpublished drafts.",
        },
        "micro_rigor": {
            "phase": "Reading",
            "label": "Deep Rigor & Critical Review",
            "recommendation_badge": "Flagship Cloud Model Recommended",
            "rationale": "Involves formal math derivations and experimental blind-spot analysis where small local models may hallucinate.",
        },
        "analogy_chat": {
            "phase": "Reading",
            "label": "Analogy Tutor Q&A",
            "recommendation_badge": "Cloud API Recommended",
            "rationale": "Must bridge both unfamiliar research jargon and your familiar domains simultaneously, relying on broad world knowledge.",
        },
        "skeleton_extract": {
            "phase": "Discovery",
            "label": "Problem Skeleton Extraction",
            "recommendation_badge": "Cloud Structured Model Recommended",
            "rationale": "Core step for cross-domain recommendation accuracy; requires reliable de-domainized structural abstraction.",
        },
        "embedding_domain": {
            "phase": "Indexing",
            "label": "Domain Semantic Embedding",
            "recommendation_badge": "Cloud for small libraries; Local at scale",
            "rationale": "Cloud is ultra-cheap for small libraries; once you exceed 200 papers or batch-index daily, switching to local Ollama saves cost.",
        },
        "embedding_structure": {
            "phase": "Indexing",
            "label": "Structural Logic Embedding",
            "recommendation_badge": "Cloud for small libraries; Local at scale",
            "rationale": "Indexes abstract problem skeletons; switching to local Ollama (bge-m3) gives high cost-efficiency at larger scale.",
        },
        "collision_synthesis": {
            "phase": "Synthesis",
            "label": "Dual-Paper Collision Synthesis",
            "recommendation_badge": "Flagship Cloud Model Recommended",
            "rationale": "Requires deep cross-paper reasoning; keep your strongest reasoning model here.",
        },
        "academic_brain_mcp": {
            "phase": "MCP",
            "label": "MCP Collaboration",
            "recommendation_badge": "Depends on Client Agent",
            "rationale": "Scenario A (weaker external agent): Use a strong Cloud model as an external reasoning brain.\nScenario B (strong external agent): A lighter model can act purely as retrieval/organization.",
        },
    }

    @classmethod
    async def build_advisories(
        cls,
        db: AsyncSession,
        user_id: str,
        prefs: dict[str, Any],
        lang: str = "zh-TW",
    ) -> tuple[list[ModelAdvisoryItem], dict[str, Any]]:
        paper_count_res = await db.execute(
            select(func.count(Paper.id)).where(Paper.user_id == user_id)
        )
        paper_count = int(paper_count_res.scalar() or 0)

        catalog_count_res = await db.execute(select(func.count(PublicCatalogPaper.id)))
        catalog_count = int(catalog_count_res.scalar() or 0)

        skeleton_tok_res = await db.execute(
            select(func.coalesce(func.sum(ModelUsageLog.input_tokens + ModelUsageLog.output_tokens), 0))
            .where(ModelUsageLog.user_id == user_id, ModelUsageLog.task_type == "skeleton_extract")
        )
        skeleton_tokens = int(skeleton_tok_res.scalar() or 0)

        embed_tok_res = await db.execute(
            select(func.coalesce(func.sum(ModelUsageLog.input_tokens + ModelUsageLog.output_tokens), 0))
            .where(
                ModelUsageLog.user_id == user_id,
                ModelUsageLog.task_type.in_(("embedding_domain", "embedding_structure")),
            )
        )
        embed_tokens = int(embed_tok_res.scalar() or 0)

        usage_res = await db.execute(
            select(
                func.count(ModelUsageLog.id),
                func.coalesce(func.sum(ModelUsageLog.input_tokens), 0),
                func.coalesce(func.sum(ModelUsageLog.output_tokens), 0),
            ).where(ModelUsageLog.user_id == user_id)
        )
        total_calls, total_in, total_out = usage_res.one()

        by_prov_res = await db.execute(
            select(
                ModelUsageLog.provider,
                func.count(ModelUsageLog.id),
                func.coalesce(func.sum(ModelUsageLog.input_tokens), 0),
                func.coalesce(func.sum(ModelUsageLog.output_tokens), 0),
            )
            .where(ModelUsageLog.user_id == user_id)
            .group_by(ModelUsageLog.provider)
            .order_by(
                (
                    func.coalesce(func.sum(ModelUsageLog.input_tokens), 0)
                    + func.coalesce(func.sum(ModelUsageLog.output_tokens), 0)
                ).desc()
            )
        )
        by_provider = []
        for prov_id, calls, p_in, p_out in by_prov_res.all():
            prof = resolve_provider_profile(prov_id, prefs)
            in_val = int(p_in or 0)
            out_val = int(p_out or 0)
            by_provider.append(
                {
                    "provider_id": prov_id,
                    "provider_name": prof.get("name", prov_id),
                    "deployment": prof.get("deployment", "cloud"),
                    "calls": int(calls or 0),
                    "input_tokens": in_val,
                    "output_tokens": out_val,
                    "total_tokens": in_val + out_val,
                }
            )

        use_en = (lang if isinstance(lang, str) else "").strip().lower().startswith("en")
        task_configs = prefs["task_configs"]
        advisories: list[ModelAdvisoryItem] = []
        for entry in cls.CATALOG:
            tt = entry["task_type"]
            cfg = TaskModelConfig(**task_configs.get(tt, DEFAULT_TASK_CONFIGS[tt]))
            en_entry = cls.EN_OVERRIDES.get(tt, {}) if use_en else {}
            label = en_entry.get("label", entry["label"])
            rec_dep = entry["recommended_deployment"]
            badge = en_entry.get("recommendation_badge", entry["recommendation_badge"])
            rationale = en_entry.get("rationale", entry["rationale"])

            if tt in ("embedding_domain", "embedding_structure") and (
                paper_count >= 200 or catalog_count >= 300 or embed_tokens >= 200_000
            ):
                rec_dep = "local"
                if use_en:
                    if paper_count >= 200:
                        badge = f"{paper_count} library papers: consider local Ollama (bge-m3)"
                    elif catalog_count >= 300:
                        badge = f"{catalog_count} pool papers: consider local Embedding"
                    else:
                        badge = "High Embedding usage: consider local Ollama (bge-m3)"
                    rationale = (
                        f"{rationale} (Library: {paper_count} / Pool: {catalog_count}; "
                        "switching models automatically triggers background reindexing for your library.)"
                    )
                else:
                    if paper_count >= 200:
                        badge = f"書庫已達 {paper_count} 篇：推薦切換本地 Ollama (bge-m3)"
                    elif catalog_count >= 300:
                        badge = f"探索池已累積 {catalog_count} 篇：建議評估本地 Embedding"
                    else:
                        badge = "Embedding 用量偏高：建議評估切換本地 Ollama (bge-m3)"
                    rationale = (
                        f"{entry['rationale']}（目前個人書庫 {paper_count} 篇 / 共用探索池 {catalog_count} 篇；"
                        "若切換至本地模型，系統會自動為你的私人書庫背景重建該空間向量索引。）"
                    )
            elif tt == "skeleton_extract":
                rec_dep = "cloud"
                badge = en_entry.get("recommendation_badge", "建議維持雲端 API（推薦品質核心）")

            advisories.append(
                ModelAdvisoryItem(
                    task_type=tt,
                    label=label,
                    phase=en_entry.get("phase", entry["phase"]),
                    current_config=cfg,
                    recommended_deployment=rec_dep,
                    recommendation_badge=badge,
                    rationale=rationale,
                    local_candidate=entry["local_candidate"],
                )
            )

        usage_summary = {
            "paper_count": paper_count,
            "catalog_paper_count": catalog_count,
            "skeleton_tokens": skeleton_tokens,
            "embedding_tokens": embed_tokens,
            "total_calls": int(total_calls or 0),
            "total_input_tokens": int(total_in or 0),
            "total_output_tokens": int(total_out or 0),
            "by_provider": by_provider,
        }
        return advisories, usage_summary


class ModelRouter:
    """Unified multi-platform AI Router supporting any OpenAI-compatible, Gemini, Anthropic, or Ollama endpoint."""

    async def _log_usage(
        self,
        db: AsyncSession | None,
        user_id: str | None,
        task_type: str,
        provider: str,
        model: str,
        input_tokens: int,
        output_tokens: int,
        latency_ms: int,
    ) -> None:
        if not db or not user_id:
            return
        log = ModelUsageLog(
            user_id=user_id,
            task_type=task_type,
            provider=provider,
            model=model,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            latency_ms=latency_ms,
        )
        db.add(log)
        await db.commit()

    def _get_task_cfg(self, prefs: dict[str, Any], task_type: str) -> dict[str, str]:
        return prefs.get("task_configs", {}).get(
            task_type, DEFAULT_TASK_CONFIGS.get(task_type, DEFAULT_TASK_CONFIGS["macro_overview"])
        )

    @staticmethod
    def _build_gemini_client(api_key: str, base_url: str = "") -> genai.Client:
        if base_url.strip():
            return genai.Client(
                api_key=api_key,
                http_options={"base_url": base_url.strip().rstrip("/")},
            )
        return genai.Client(api_key=api_key)

    async def complete(
        self,
        *,
        task_type: str,
        prompt: str,
        system_prompt: str = "",
        prefs: dict[str, Any],
        response_schema: dict | None = None,
        db: AsyncSession | None = None,
        user_id: str | None = None,
    ) -> CompletionResult:
        cfg = self._get_task_cfg(prefs, task_type)
        provider_id = cfg["provider"]
        model = cfg["model"]
        prof = resolve_provider_profile(provider_id, prefs)
        protocol = prof.get("protocol", "openai_compatible")
        api_key = prof.get("api_key", "")
        base_url = prof.get("base_url", "")
        extra_headers = dict(prof.get("extra_headers") or {})
        t0 = time.perf_counter()

        if protocol == "gemini":
            if not api_key:
                raise ModelConfigError(
                    f"尚未設定 {prof.get('name', provider_id)} 的 API Key，請前往「AI 模型顧問」填入金鑰或切換其他已設定的雲端平台。"
                )
            client = self._build_gemini_client(api_key, base_url)
            config_kwargs: dict[str, Any] = {}
            if system_prompt:
                config_kwargs["system_instruction"] = system_prompt
            if response_schema:
                config_kwargs["response_mime_type"] = "application/json"
                config_kwargs["response_json_schema"] = response_schema

            resp = await client.aio.models.generate_content(
                model=model,
                contents=prompt,
                config=types.GenerateContentConfig(**config_kwargs) if config_kwargs else None,
            )
            text = resp.text or ""
            usage = getattr(resp, "usage_metadata", None)
            in_tok = int(getattr(usage, "prompt_token_count", 0) or 0)
            out_tok = int(getattr(usage, "candidates_token_count", 0) or 0)

        elif protocol == "openai_compatible":
            if not api_key and not base_url.startswith(("http://localhost", "http://127.0.0.1")):
                raise ModelConfigError(
                    f"尚未設定 {prof.get('name', provider_id)} 的 API Key，請前往「AI 模型顧問」填入。"
                )
            ep = (base_url or settings.OPENAI_BASE_URL).rstrip("/")
            messages = []
            if system_prompt:
                messages.append({"role": "system", "content": system_prompt})
            if response_schema:
                schema_hint = f"\n\nPlease reply ONLY with valid JSON matching this schema:\n{json.dumps(response_schema, ensure_ascii=False)}"
                messages.append({"role": "user", "content": prompt + schema_hint})
            else:
                messages.append({"role": "user", "content": prompt})

            headers = {"Content-Type": "application/json", **extra_headers}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"

            body: dict[str, Any] = {"model": model, "messages": messages}
            if response_schema:
                body["response_format"] = {"type": "json_object"}
            async with httpx.AsyncClient(timeout=90.0) as http:
                r = await http.post(f"{ep}/chat/completions", headers=headers, json=body)
                if r.status_code == 400 and response_schema:
                    # Fallback for OpenAI-compatible providers that disallow response_format=json_object
                    body.pop("response_format", None)
                    r = await http.post(f"{ep}/chat/completions", headers=headers, json=body)
                r.raise_for_status()
                data = r.json()
            text = data["choices"][0]["message"]["content"]
            in_tok = int(data.get("usage", {}).get("prompt_tokens", 0) or 0)
            out_tok = int(data.get("usage", {}).get("completion_tokens", 0) or 0)

        elif protocol == "anthropic":
            if not api_key:
                raise ModelConfigError(f"尚未設定 {prof.get('name', provider_id)} 的 API Key。")
            ep = (base_url or "https://api.anthropic.com").rstrip("/")
            if not ep.endswith("/v1"):
                ep = f"{ep}/v1"
            user_content = prompt
            if response_schema:
                user_content += f"\n\nReturn ONLY raw valid JSON matching schema:\n{json.dumps(response_schema, ensure_ascii=False)}"
            body = {
                "model": model,
                "max_tokens": 4096,
                "messages": [{"role": "user", "content": user_content}],
            }
            if system_prompt:
                body["system"] = system_prompt
            headers = {
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                **extra_headers,
            }
            async with httpx.AsyncClient(timeout=90.0) as http:
                r = await http.post(f"{ep}/messages", headers=headers, json=body)
                r.raise_for_status()
                data = r.json()
            text = "".join(
                blk.get("text", "") for blk in data.get("content", []) if blk.get("type") == "text"
            )
            in_tok = int(data.get("usage", {}).get("input_tokens", 0) or 0)
            out_tok = int(data.get("usage", {}).get("output_tokens", 0) or 0)

        elif protocol == "ollama":
            ep = (base_url or settings.OLLAMA_BASE_URL).rstrip("/")
            messages = []
            if system_prompt:
                messages.append({"role": "system", "content": system_prompt})
            messages.append({"role": "user", "content": prompt})
            body = {"model": model, "messages": messages, "stream": False}
            if response_schema:
                body["format"] = "json"
            async with httpx.AsyncClient(timeout=120.0) as http:
                r = await http.post(f"{ep}/api/chat", headers=extra_headers, json=body)
                r.raise_for_status()
                data = r.json()
            text = data.get("message", {}).get("content", "")
            in_tok = int(data.get("prompt_eval_count", 0) or 0)
            out_tok = int(data.get("eval_count", 0) or 0)
        else:
            raise ModelConfigError(f"Unsupported protocol: {protocol}")

        latency_ms = int((time.perf_counter() - t0) * 1000)
        await self._log_usage(
            db, user_id, task_type, provider_id, model, in_tok, out_tok, latency_ms
        )
        return CompletionResult(
            text=text,
            provider=provider_id,
            model=model,
            input_tokens=in_tok,
            output_tokens=out_tok,
            latency_ms=latency_ms,
        )

    async def stream_complete(
        self,
        *,
        task_type: str,
        prompt: str,
        system_prompt: str = "",
        prefs: dict[str, Any],
        db: AsyncSession | None = None,
        user_id: str | None = None,
    ) -> AsyncGenerator[str, None]:
        cfg = self._get_task_cfg(prefs, task_type)
        provider_id = cfg["provider"]
        model = cfg["model"]
        prof = resolve_provider_profile(provider_id, prefs)
        protocol = prof.get("protocol", "openai_compatible")
        api_key = prof.get("api_key", "")
        base_url = prof.get("base_url", "")
        extra_headers = dict(prof.get("extra_headers") or {})
        t0 = time.perf_counter()
        collected: list[str] = []

        if protocol == "gemini":
            if not api_key:
                raise ModelConfigError(
                    f"尚未設定 {prof.get('name', provider_id)} 的 API Key，請前往「AI 模型顧問」填入。"
                )
            client = self._build_gemini_client(api_key, base_url)
            cfg_obj = (
                types.GenerateContentConfig(system_instruction=system_prompt)
                if system_prompt
                else None
            )
            stream = await client.aio.models.generate_content_stream(
                model=model,
                contents=prompt,
                config=cfg_obj,
            )
            async for chunk in stream:
                piece = chunk.text or ""
                if piece:
                    collected.append(piece)
                    yield piece

        elif protocol == "openai_compatible":
            if not api_key and not base_url.startswith(("http://localhost", "http://127.0.0.1")):
                raise ModelConfigError(f"尚未設定 {prof.get('name', provider_id)} 的 API Key。")
            ep = (base_url or settings.OPENAI_BASE_URL).rstrip("/")
            messages = []
            if system_prompt:
                messages.append({"role": "system", "content": system_prompt})
            messages.append({"role": "user", "content": prompt})
            headers = {"Content-Type": "application/json", **extra_headers}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            async with httpx.AsyncClient(timeout=120.0) as http:
                async with http.stream(
                    "POST",
                    f"{ep}/chat/completions",
                    headers=headers,
                    json={"model": model, "messages": messages, "stream": True},
                ) as resp:
                    resp.raise_for_status()
                    async for line in resp.aiter_lines():
                        if not line.startswith("data: "):
                            continue
                        payload = line[6:].strip()
                        if payload == "[DONE]":
                            break
                        try:
                            obj = json.loads(payload)
                            delta = obj["choices"][0]["delta"].get("content", "")
                            if delta:
                                collected.append(delta)
                                yield delta
                        except Exception:
                            continue

        elif protocol == "anthropic":
            if not api_key:
                raise ModelConfigError(f"尚未設定 {prof.get('name', provider_id)} 的 API Key。")
            ep = (base_url or "https://api.anthropic.com").rstrip("/")
            if not ep.endswith("/v1"):
                ep = f"{ep}/v1"
            body: dict[str, Any] = {
                "model": model,
                "max_tokens": 4096,
                "messages": [{"role": "user", "content": prompt}],
                "stream": True,
            }
            if system_prompt:
                body["system"] = system_prompt
            headers = {
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                **extra_headers,
            }
            async with httpx.AsyncClient(timeout=120.0) as http:
                async with http.stream(
                    "POST",
                    f"{ep}/messages",
                    headers=headers,
                    json=body,
                ) as resp:
                    resp.raise_for_status()
                    async for line in resp.aiter_lines():
                        if not line.startswith("data: "):
                            continue
                        try:
                            obj = json.loads(line[6:])
                            if obj.get("type") == "content_block_delta":
                                delta = obj.get("delta", {}).get("text", "")
                                if delta:
                                    collected.append(delta)
                                    yield delta
                        except Exception:
                            continue

        elif protocol == "ollama":
            ep = (base_url or settings.OLLAMA_BASE_URL).rstrip("/")
            messages = []
            if system_prompt:
                messages.append({"role": "system", "content": system_prompt})
            messages.append({"role": "user", "content": prompt})
            async with httpx.AsyncClient(timeout=120.0) as http:
                async with http.stream(
                    "POST",
                    f"{ep}/api/chat",
                    headers=extra_headers,
                    json={"model": model, "messages": messages, "stream": True},
                ) as resp:
                    resp.raise_for_status()
                    async for line in resp.aiter_lines():
                        if not line.strip():
                            continue
                        try:
                            obj = json.loads(line)
                            delta = obj.get("message", {}).get("content", "")
                            if delta:
                                collected.append(delta)
                                yield delta
                        except Exception:
                            continue
        else:
            raise ModelConfigError(f"Unsupported protocol: {protocol}")

        latency_ms = int((time.perf_counter() - t0) * 1000)
        approx_out = max(1, len("".join(collected)) // 3)
        approx_in = max(1, len(prompt) // 3)
        await self._log_usage(
            db, user_id, task_type, provider_id, model, approx_in, approx_out, latency_ms
        )

    async def embed(
        self,
        *,
        embed_type: str = "embedding_domain",
        texts: list[str],
        prefs: dict[str, Any],
        db: AsyncSession | None = None,
        user_id: str | None = None,
    ) -> EmbedResult:
        if not texts:
            cfg = self._get_task_cfg(prefs, embed_type)
            pid = cfg["provider"]
            mdl = cfg["model"]
            return EmbedResult(vectors=[], provider=pid, model=mdl, model_key=f"{pid}:{mdl}")

        cfg = self._get_task_cfg(prefs, embed_type)
        provider_id = cfg["provider"]
        model = cfg["model"]
        prof = resolve_provider_profile(provider_id, prefs)
        protocol = prof.get("protocol", "openai_compatible")
        api_key = prof.get("api_key", "")
        base_url = prof.get("base_url", "")
        extra_headers = dict(prof.get("extra_headers") or {})
        t0 = time.perf_counter()

        clean_texts = [t.strip() or "empty" for t in texts]
        vectors: list[list[float]] = []
        in_tok = max(1, sum(len(t) for t in clean_texts) // 4)

        if protocol == "gemini":
            if not api_key:
                raise ModelConfigError(
                    f"尚未設定 {prof.get('name', provider_id)} 的 API Key，無法計算向量嵌入。"
                )
            client = self._build_gemini_client(api_key, base_url)
            target_model = model or settings.DEFAULT_EMBEDDING_MODEL
            batch_size = 32
            for idx in range(0, len(clean_texts), batch_size):
                batch = clean_texts[idx : idx + batch_size]
                resp = await client.aio.models.embed_content(
                    model=target_model,
                    contents=batch,
                )
                for emb in resp.embeddings or []:
                    vectors.append([float(x) for x in (emb.values or [])])

        elif protocol == "openai_compatible":
            if not api_key and not base_url.startswith(("http://localhost", "http://127.0.0.1")):
                raise ModelConfigError(f"尚未設定 {prof.get('name', provider_id)} 的 API Key。")
            ep = (base_url or settings.OPENAI_BASE_URL).rstrip("/")
            headers = {"Content-Type": "application/json", **extra_headers}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            tok_sum = 0
            batch_size = 32
            async with httpx.AsyncClient(timeout=60.0) as http:
                for idx in range(0, len(clean_texts), batch_size):
                    batch = clean_texts[idx : idx + batch_size]
                    r = await http.post(
                        f"{ep}/embeddings",
                        headers=headers,
                        json={"model": model, "input": batch},
                    )
                    r.raise_for_status()
                    data = r.json()
                    items = sorted(data.get("data", []), key=lambda x: x.get("index", 0))
                    for item in items:
                        vectors.append([float(x) for x in item["embedding"]])
                    tok_sum += int(data.get("usage", {}).get("prompt_tokens", 0) or 0)
            if tok_sum > 0:
                in_tok = tok_sum

        elif protocol == "ollama":
            ep = (base_url or settings.OLLAMA_BASE_URL).rstrip("/")
            target_model = model or "bge-m3"
            async with httpx.AsyncClient(timeout=90.0) as http:
                r = await http.post(
                    f"{ep}/api/embed",
                    headers=extra_headers,
                    json={"model": target_model, "input": clean_texts},
                )
                if r.status_code == 404:
                    # Fallback to legacy Ollama /api/embeddings single-prompt endpoint
                    for txt in clean_texts:
                        r_legacy = await http.post(
                            f"{ep}/api/embeddings",
                            headers=extra_headers,
                            json={"model": target_model, "prompt": txt},
                        )
                        r_legacy.raise_for_status()
                        vectors.append([float(x) for x in r_legacy.json()["embedding"]])
                else:
                    r.raise_for_status()
                    data = r.json()
                    for vec in data.get("embeddings", []):
                        vectors.append([float(x) for x in vec])

        elif protocol == "anthropic":
            raise ModelConfigError(
                "Anthropic 不提供 Embedding API，請將 Embedding 任務設定為 Gemini、OpenAI 相容平台或本地 Ollama (bge-m3)。"
            )
        else:
            raise ModelConfigError(f"Unsupported embedding protocol: {protocol}")

        latency_ms = int((time.perf_counter() - t0) * 1000)
        await self._log_usage(
            db, user_id, embed_type, provider_id, model, in_tok, 0, latency_ms
        )
        return EmbedResult(
            vectors=vectors,
            provider=provider_id,
            model=model,
            model_key=f"{provider_id}:{model}",
            input_tokens=in_tok,
            latency_ms=latency_ms,
        )

    async def test_connection(
        self,
        *,
        provider: str,
        protocol: str,
        model: str,
        api_key: str | None,
        base_url: str | None,
        extra_headers: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        headers_extra = extra_headers or {}

        if protocol == "gemini":
            key = api_key or settings.GEMINI_API_KEY
            if not key:
                raise ModelConfigError("未提供 Gemini API Key")
            client = self._build_gemini_client(key, base_url or "")
            resp = await client.aio.models.generate_content(
                model=model,
                contents="Reply with OK only.",
            )
            return {
                "ok": True,
                "latency_ms": int((time.perf_counter() - t0) * 1000),
                "sample": (resp.text or "").strip()[:40],
            }

        if protocol == "openai_compatible":
            ep = (base_url or settings.OPENAI_BASE_URL).rstrip("/")
            if not api_key and not ep.startswith(("http://localhost", "http://127.0.0.1")):
                raise ModelConfigError(f"未提供 {provider} API Key")
            headers = {"Content-Type": "application/json", **headers_extra}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            async with httpx.AsyncClient(timeout=25.0) as http:
                r = await http.post(
                    f"{ep}/chat/completions",
                    headers=headers,
                    json={
                        "model": model,
                        "messages": [{"role": "user", "content": "Reply OK"}],
                        "max_tokens": 8,
                    },
                )
                r.raise_for_status()
                data = r.json()
            return {
                "ok": True,
                "latency_ms": int((time.perf_counter() - t0) * 1000),
                "sample": str(data["choices"][0]["message"]["content"])[:40],
            }

        if protocol == "anthropic":
            key = api_key or settings.ANTHROPIC_API_KEY
            if not key:
                raise ModelConfigError("未提供 Anthropic API Key")
            ep = (base_url or "https://api.anthropic.com").rstrip("/")
            if not ep.endswith("/v1"):
                ep = f"{ep}/v1"
            async with httpx.AsyncClient(timeout=25.0) as http:
                r = await http.post(
                    f"{ep}/messages",
                    headers={
                        "x-api-key": key,
                        "anthropic-version": "2023-06-01",
                        **headers_extra,
                    },
                    json={
                        "model": model,
                        "max_tokens": 8,
                        "messages": [{"role": "user", "content": "Reply OK"}],
                    },
                )
                r.raise_for_status()
            return {"ok": True, "latency_ms": int((time.perf_counter() - t0) * 1000), "sample": "OK"}

        if protocol == "ollama":
            ep = (base_url or settings.OLLAMA_BASE_URL).rstrip("/")
            async with httpx.AsyncClient(timeout=10.0) as http:
                r = await http.get(f"{ep}/api/tags", headers=headers_extra)
                r.raise_for_status()
                tags = [m.get("name") for m in r.json().get("models", [])]
            return {
                "ok": True,
                "latency_ms": int((time.perf_counter() - t0) * 1000),
                "sample": f"Connected ({len(tags)} local models)",
                "available_models": tags,
            }

        raise ModelConfigError(f"未知協定類型: {protocol}")

    async def list_models(
        self,
        *,
        provider: str,
        protocol: str,
        api_key: str | None,
        base_url: str | None,
        extra_headers: dict[str, str] | None = None,
    ) -> list[str]:
        headers_extra = extra_headers or {}

        if protocol == "gemini":
            key = api_key or settings.GEMINI_API_KEY
            if not key:
                raise ModelConfigError("未提供 Gemini API Key")
            client = self._build_gemini_client(key, base_url or "")
            models: list[str] = []
            pager = await client.aio.models.list()
            async for m in pager:
                mid = (m.name or "").removeprefix("models/").strip()
                if not mid:
                    continue
                actions = list(m.supported_actions or [])
                if actions and "generateContent" not in actions and "embedContent" not in actions:
                    continue
                if mid not in models:
                    models.append(mid)
            return models

        if protocol == "openai_compatible":
            ep = (base_url or settings.OPENAI_BASE_URL).rstrip("/")
            if not api_key and not ep.startswith(("http://localhost", "http://127.0.0.1")):
                raise ModelConfigError(f"未提供 {provider} API Key")
            headers = {**headers_extra}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            async with httpx.AsyncClient(timeout=20.0) as http:
                r = await http.get(f"{ep}/models", headers=headers)
                r.raise_for_status()
                items = r.json().get("data", [])
            models = sorted({
                str(m.get("id")).strip()
                for m in items
                if isinstance(m, dict) and m.get("id")
            })
            return models

        if protocol == "anthropic":
            key = api_key or settings.ANTHROPIC_API_KEY
            if not key:
                raise ModelConfigError("未提供 Anthropic API Key")
            ep = (base_url or "https://api.anthropic.com").rstrip("/")
            if not ep.endswith("/v1"):
                ep = f"{ep}/v1"
            async with httpx.AsyncClient(timeout=20.0) as http:
                r = await http.get(
                    f"{ep}/models",
                    headers={
                        "x-api-key": key,
                        "anthropic-version": "2023-06-01",
                        **headers_extra,
                    },
                )
                r.raise_for_status()
                items = r.json().get("data", [])
            models = [
                str(m.get("id")).strip()
                for m in items
                if isinstance(m, dict) and m.get("id")
            ]
            return list(dict.fromkeys(models))

        if protocol == "ollama":
            ep = (base_url or settings.OLLAMA_BASE_URL).rstrip("/")
            async with httpx.AsyncClient(timeout=10.0) as http:
                r = await http.get(f"{ep}/api/tags", headers=headers_extra)
                r.raise_for_status()
                items = r.json().get("models", [])
            return [
                str(m.get("name")).strip()
                for m in items
                if isinstance(m, dict) and m.get("name")
            ]

        raise ModelConfigError(f"未知協定類型: {protocol}")


model_router = ModelRouter()
