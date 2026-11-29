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
from app.models.event import ModelUsageLog
from app.models.paper import Paper
from app.models.user import UserProfile
from app.schemas.settings import ModelAdvisoryItem, TaskModelConfig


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
        "model": settings.DEFAULT_MACRO_MODEL,
        "deployment": "cloud",
    },
    "embedding_domain": {
        "provider": "gemini",
        "model": "text-embedding-004",
        "deployment": "cloud",
    },
    "embedding_structure": {
        "provider": "gemini",
        "model": "text-embedding-004",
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


def get_effective_model_prefs(profile: UserProfile | None) -> dict[str, Any]:
    raw = dict(profile.model_preferences) if profile and profile.model_preferences else {}
    task_configs = dict(DEFAULT_TASK_CONFIGS)
    user_tasks = raw.get("task_configs", {})
    for k, v in user_tasks.items():
        if k in task_configs and isinstance(v, dict):
            task_configs[k] = {**task_configs[k], **v}

    return {
        "task_configs": task_configs,
        "api_keys": raw.get("api_keys", {}),
        "endpoints": {
            "openai_base_url": raw.get("endpoints", {}).get(
                "openai_base_url", settings.OPENAI_BASE_URL
            ),
            "ollama_base_url": raw.get("endpoints", {}).get(
                "ollama_base_url", settings.OLLAMA_BASE_URL
            ),
        },
    }


def resolve_api_key(provider: str, prefs: dict[str, Any]) -> str:
    user_keys = prefs.get("api_keys", {})
    if provider == "gemini":
        return user_keys.get("gemini") or settings.GEMINI_API_KEY
    if provider == "openai":
        return user_keys.get("openai") or settings.OPENAI_API_KEY
    if provider == "anthropic":
        return user_keys.get("anthropic") or settings.ANTHROPIC_API_KEY
    return ""


class ModelAdvisoryService:
    """Recommends Cloud vs Local model deployment per task workload."""

    CATALOG = [
        {
            "task_type": "macro_overview",
            "label": "宏觀意象層翻譯",
            "phase": "Phase 1",
            "recommended_deployment": "cloud",
            "recommendation_badge": "建議維持雲端 API",
            "rationale": "需在 15 秒內產出流暢跨領域比喻與結構圖表，雲端模型延遲低且比喻品質最穩定；僅在大量匯入機密未公開手稿時可考慮本機 14B+ 模型。",
            "local_candidate": "ollama/qwen2.5:14b",
        },
        {
            "task_type": "micro_rigor",
            "label": "微觀公式拆解與批判審查",
            "phase": "Phase 1",
            "recommended_deployment": "cloud",
            "recommendation_badge": "強烈建議雲端旗艦模型",
            "rationale": "涉及複雜數學符號推導與實驗設計盲點批判，小參數量本地模型容易產生自信幻覺，強烈建議留存雲端旗艦推理模型。",
            "local_candidate": None,
        },
        {
            "task_type": "analogy_chat",
            "label": "隨選框選降維追問",
            "phase": "Phase 1",
            "recommended_deployment": "cloud",
            "recommendation_badge": "建議維持雲端 API",
            "rationale": "必須同時跨足『陌生論文學科』與『你的熟悉背景領域』作精準映射，高度依賴雲端大模型的廣博跨界知識。",
            "local_candidate": "ollama/qwen2.5:14b",
        },
        {
            "task_type": "skeleton_extract",
            "label": "去領域問題骨架抽取",
            "phase": "Phase 2",
            "recommended_deployment": "cloud",
            "recommendation_badge": "強烈建議雲端結構化模型",
            "rationale": "決定跨領域結構同構推薦精準度的關鍵步驟，需要高度穩定的去領域化抽象能力。",
            "local_candidate": None,
        },
        {
            "task_type": "embedding_domain",
            "label": "領域語意向量化 (Embedding)",
            "phase": "Phase 2+",
            "recommended_deployment": "cloud",
            "recommendation_badge": "低量用雲端；高量推薦切本地",
            "rationale": "初期論文數少時雲端成本極低且免維運；若個人文獻庫超過 200 篇或每日批次索引大量新論文，切換本地 Ollama bge-m3 可將邊際成本降至零。",
            "local_candidate": "ollama/bge-m3",
        },
        {
            "task_type": "embedding_structure",
            "label": "結構骨架向量化 (Embedding)",
            "phase": "Phase 2+",
            "recommended_deployment": "cloud",
            "recommendation_badge": "低量用雲端；高量推薦切本地",
            "rationale": "對純抽象骨架做向量索引，高用量情境下切換至本地多語 Embedding 模型具備極高性價比。",
            "local_candidate": "ollama/bge-m3",
        },
        {
            "task_type": "collision_synthesis",
            "label": "雙論文概念碰撞推演",
            "phase": "Phase 3",
            "recommended_deployment": "cloud",
            "recommendation_badge": "強烈建議雲端旗艦模型",
            "rationale": "屬低頻高價值深度推理，需要多步驟機制嫁接與審稿人級衝突偵測，請保留最強雲端推理模型。",
            "local_candidate": None,
        },
        {
            "task_type": "academic_brain_mcp",
            "label": "MCP 外部多腦聯合會診",
            "phase": "Phase 4",
            "recommended_deployment": "cloud",
            "recommendation_badge": "建議雲端（或交由外部強 Agent）",
            "rationale": "作為外部執行 Agent 的理論顧問需高品質綜整能力；若外部 IDE 本身已使用頂級雲端模型，亦可精簡為純檢索模式。",
            "local_candidate": "ollama/qwen2.5:32b",
        },
    ]

    @classmethod
    async def build_advisories(
        cls,
        db: AsyncSession,
        user_id: str,
        prefs: dict[str, Any],
    ) -> tuple[list[ModelAdvisoryItem], dict[str, Any]]:
        paper_count_res = await db.execute(
            select(func.count(Paper.id)).where(Paper.user_id == user_id)
        )
        paper_count = int(paper_count_res.scalar() or 0)

        usage_res = await db.execute(
            select(
                func.count(ModelUsageLog.id),
                func.coalesce(func.sum(ModelUsageLog.input_tokens), 0),
                func.coalesce(func.sum(ModelUsageLog.output_tokens), 0),
            ).where(ModelUsageLog.user_id == user_id)
        )
        total_calls, total_in, total_out = usage_res.one()

        task_configs = prefs["task_configs"]
        advisories: list[ModelAdvisoryItem] = []
        for entry in cls.CATALOG:
            tt = entry["task_type"]
            cfg = TaskModelConfig(**task_configs.get(tt, DEFAULT_TASK_CONFIGS[tt]))
            rec_dep = entry["recommended_deployment"]
            badge = entry["recommendation_badge"]
            rationale = entry["rationale"]

            # Dynamic threshold: recommend local embedding once user library grows >= 200
            if tt in ("embedding_domain", "embedding_structure") and paper_count >= 200:
                rec_dep = "local"
                badge = f"已達 {paper_count} 篇：建議評估切換本地 Embedding"

            advisories.append(
                ModelAdvisoryItem(
                    task_type=tt,
                    label=entry["label"],
                    phase=entry["phase"],
                    current_config=cfg,
                    recommended_deployment=rec_dep,
                    recommendation_badge=badge,
                    rationale=rationale,
                    local_candidate=entry["local_candidate"],
                )
            )

        usage_summary = {
            "paper_count": paper_count,
            "total_calls": int(total_calls or 0),
            "total_input_tokens": int(total_in or 0),
            "total_output_tokens": int(total_out or 0),
        }
        return advisories, usage_summary


class ModelRouter:
    """Unified AI Router defaulting to Cloud APIs with per-task Cloud/Local switching."""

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
        provider = cfg["provider"]
        model = cfg["model"]
        t0 = time.perf_counter()

        if provider == "gemini":
            api_key = resolve_api_key("gemini", prefs)
            if not api_key:
                raise ModelConfigError(
                    "尚未設定 Gemini API Key，請前往「模型與雲端設定」填入您的金鑰，或在伺服器 .env 設定 GEMINI_API_KEY。"
                )
            client = genai.Client(api_key=api_key)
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

        elif provider == "openai":
            api_key = resolve_api_key("openai", prefs)
            if not api_key:
                raise ModelConfigError("尚未設定 OpenAI API Key。")
            base_url = prefs["endpoints"]["openai_base_url"].rstrip("/")
            messages = []
            if system_prompt:
                messages.append({"role": "system", "content": system_prompt})
            messages.append({"role": "user", "content": prompt})
            body: dict[str, Any] = {"model": model, "messages": messages}
            if response_schema:
                body["response_format"] = {"type": "json_object"}
            async with httpx.AsyncClient(timeout=90.0) as http:
                r = await http.post(
                    f"{base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json=body,
                )
                r.raise_for_status()
                data = r.json()
            text = data["choices"][0]["message"]["content"]
            in_tok = int(data.get("usage", {}).get("prompt_tokens", 0))
            out_tok = int(data.get("usage", {}).get("completion_tokens", 0))

        elif provider == "anthropic":
            api_key = resolve_api_key("anthropic", prefs)
            if not api_key:
                raise ModelConfigError("尚未設定 Anthropic API Key。")
            body = {
                "model": model,
                "max_tokens": 4096,
                "messages": [{"role": "user", "content": prompt}],
            }
            if system_prompt:
                body["system"] = system_prompt
            async with httpx.AsyncClient(timeout=90.0) as http:
                r = await http.post(
                    "https://api.anthropic.com/v1/messages",
                    headers={
                        "x-api-key": api_key,
                        "anthropic-version": "2023-06-01",
                    },
                    json=body,
                )
                r.raise_for_status()
                data = r.json()
            text = "".join(
                blk.get("text", "") for blk in data.get("content", []) if blk.get("type") == "text"
            )
            in_tok = int(data.get("usage", {}).get("input_tokens", 0))
            out_tok = int(data.get("usage", {}).get("output_tokens", 0))

        elif provider == "ollama":
            base_url = prefs["endpoints"]["ollama_base_url"].rstrip("/")
            messages = []
            if system_prompt:
                messages.append({"role": "system", "content": system_prompt})
            messages.append({"role": "user", "content": prompt})
            body = {"model": model, "messages": messages, "stream": False}
            if response_schema:
                body["format"] = "json"
            async with httpx.AsyncClient(timeout=120.0) as http:
                r = await http.post(f"{base_url}/api/chat", json=body)
                r.raise_for_status()
                data = r.json()
            text = data.get("message", {}).get("content", "")
            in_tok = int(data.get("prompt_eval_count", 0) or 0)
            out_tok = int(data.get("eval_count", 0) or 0)
        else:
            raise ModelConfigError(f"Unsupported provider: {provider}")

        latency_ms = int((time.perf_counter() - t0) * 1000)
        await self._log_usage(db, user_id, task_type, provider, model, in_tok, out_tok, latency_ms)
        return CompletionResult(
            text=text,
            provider=provider,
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
        provider = cfg["provider"]
        model = cfg["model"]
        t0 = time.perf_counter()
        collected: list[str] = []

        if provider == "gemini":
            api_key = resolve_api_key("gemini", prefs)
            if not api_key:
                raise ModelConfigError(
                    "尚未設定 Gemini API Key，請前往「模型與雲端設定」填入您的金鑰，或在伺服器 .env 設定 GEMINI_API_KEY。"
                )
            client = genai.Client(api_key=api_key)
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

        elif provider == "openai":
            api_key = resolve_api_key("openai", prefs)
            if not api_key:
                raise ModelConfigError("尚未設定 OpenAI API Key。")
            base_url = prefs["endpoints"]["openai_base_url"].rstrip("/")
            messages = []
            if system_prompt:
                messages.append({"role": "system", "content": system_prompt})
            messages.append({"role": "user", "content": prompt})
            async with httpx.AsyncClient(timeout=120.0) as http:
                async with http.stream(
                    "POST",
                    f"{base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}"},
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

        elif provider == "anthropic":
            api_key = resolve_api_key("anthropic", prefs)
            if not api_key:
                raise ModelConfigError("尚未設定 Anthropic API Key。")
            body: dict[str, Any] = {
                "model": model,
                "max_tokens": 4096,
                "messages": [{"role": "user", "content": prompt}],
                "stream": True,
            }
            if system_prompt:
                body["system"] = system_prompt
            async with httpx.AsyncClient(timeout=120.0) as http:
                async with http.stream(
                    "POST",
                    "https://api.anthropic.com/v1/messages",
                    headers={
                        "x-api-key": api_key,
                        "anthropic-version": "2023-06-01",
                    },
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

        elif provider == "ollama":
            base_url = prefs["endpoints"]["ollama_base_url"].rstrip("/")
            messages = []
            if system_prompt:
                messages.append({"role": "system", "content": system_prompt})
            messages.append({"role": "user", "content": prompt})
            async with httpx.AsyncClient(timeout=120.0) as http:
                async with http.stream(
                    "POST",
                    f"{base_url}/api/chat",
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
            raise ModelConfigError(f"Unsupported provider: {provider}")

        latency_ms = int((time.perf_counter() - t0) * 1000)
        approx_out = max(1, len("".join(collected)) // 3)
        approx_in = max(1, len(prompt) // 3)
        await self._log_usage(
            db, user_id, task_type, provider, model, approx_in, approx_out, latency_ms
        )

    async def test_connection(
        self,
        *,
        provider: str,
        model: str,
        api_key: str | None,
        base_url: str | None,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        if provider == "gemini":
            key = api_key or settings.GEMINI_API_KEY
            if not key:
                raise ModelConfigError("未提供 Gemini API Key")
            client = genai.Client(api_key=key)
            resp = await client.aio.models.generate_content(
                model=model,
                contents="Reply with OK only.",
            )
            return {
                "ok": True,
                "latency_ms": int((time.perf_counter() - t0) * 1000),
                "sample": (resp.text or "").strip()[:40],
            }
        if provider == "openai":
            key = api_key or settings.OPENAI_API_KEY
            if not key:
                raise ModelConfigError("未提供 OpenAI API Key")
            ep = (base_url or settings.OPENAI_BASE_URL).rstrip("/")
            async with httpx.AsyncClient(timeout=20.0) as http:
                r = await http.post(
                    f"{ep}/chat/completions",
                    headers={"Authorization": f"Bearer {key}"},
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
                "sample": data["choices"][0]["message"]["content"][:40],
            }
        if provider == "anthropic":
            key = api_key or settings.ANTHROPIC_API_KEY
            if not key:
                raise ModelConfigError("未提供 Anthropic API Key")
            async with httpx.AsyncClient(timeout=20.0) as http:
                r = await http.post(
                    "https://api.anthropic.com/v1/messages",
                    headers={
                        "x-api-key": key,
                        "anthropic-version": "2023-06-01",
                    },
                    json={
                        "model": model,
                        "max_tokens": 8,
                        "messages": [{"role": "user", "content": "Reply OK"}],
                    },
                )
                r.raise_for_status()
            return {"ok": True, "latency_ms": int((time.perf_counter() - t0) * 1000), "sample": "OK"}
        if provider == "ollama":
            ep = (base_url or settings.OLLAMA_BASE_URL).rstrip("/")
            async with httpx.AsyncClient(timeout=10.0) as http:
                r = await http.get(f"{ep}/api/tags")
                r.raise_for_status()
                tags = [m.get("name") for m in r.json().get("models", [])]
            return {
                "ok": True,
                "latency_ms": int((time.perf_counter() - t0) * 1000),
                "sample": f"Connected ({len(tags)} local models)",
                "available_models": tags,
            }
        raise ModelConfigError(f"未知供應商: {provider}")


model_router = ModelRouter()
