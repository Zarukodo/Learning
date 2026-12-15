import json
from datetime import date

import httpx
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core import database as db_mod
from app.core import storage as storage_mod
from app.core.database import Base, get_db
from app.core.model_router import CompletionResult, EmbedResult, model_router
from app.main import app
from app.models.discovery import DailyRecommendation, PublicCatalogPaper
from app.models.paper import Paper, PaperSkeleton
from app.workers.scheduler import run_daily_pipeline


@pytest_asyncio.fixture(autouse=True)
async def _setup_db(tmp_path, monkeypatch):
    test_db_path = tmp_path / "test_phase2.db"
    test_engine = create_async_engine(
        f"sqlite+aiosqlite:///{test_db_path.as_posix()}",
        connect_args={"check_same_thread": False},
    )
    TestSessionLocal = async_sessionmaker(
        bind=test_engine,
        class_=AsyncSession,
        expire_on_commit=False,
    )

    async def override_get_db():
        async with TestSessionLocal() as session:
            yield session

    test_storage_dir = (tmp_path / "storage").resolve()
    test_storage_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(storage_mod.storage_backend, "base_path", test_storage_dir)
    monkeypatch.setattr(db_mod, "engine", test_engine)
    monkeypatch.setattr(db_mod, "AsyncSessionLocal", TestSessionLocal)
    app.dependency_overrides[get_db] = override_get_db

    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    yield

    app.dependency_overrides.clear()
    await test_engine.dispose()


def _deterministic_vec(text: str, dim: int, seed_bias: list[float] | None = None) -> list[float]:
    vec = [0.0] * dim
    if seed_bias:
        for i, v in enumerate(seed_bias[:dim]):
            vec[i] += v
    for idx, ch in enumerate(text.lower()):
        vec[(ord(ch) + idx) % dim] += 0.15
    norm = sum(x * x for x in vec) ** 0.5 or 1.0
    return [round(x / norm, 6) for x in vec]


def _make_mock_handlers():
    skeleton_calls = {"count": 0}

    async def fake_complete(**kwargs):
        task_type = kwargs.get("task_type", "")
        prompt = kwargs.get("prompt", "")

        if task_type == "skeleton_extract":
            skeleton_calls["count"] += 1
            payload = {
                "core_tension": "大量異質節點在缺乏全局協調者下，需達成動態資源分配與局部容錯",
                "mechanism_pattern": "基於局部環境訊號衰減的正負回饋自組織機制",
                "constraints_and_tradeoffs": "犧牲單步全域最優性，換取對局部節點失效的高韌性",
                "abstract_analogy": "多節點透過環境留下會隨時間消散的局部訊號來動態協調負荷與容錯。",
                "keywords_de_domainized": ["局部回饋自組織", "動態資源分配", "局部容錯"],
            }
        elif "搜尋關鍵字" in prompt:
            payload = {
                "core_queries": ["distributed systems", "computer science"],
                "horizon_topics": [
                    {"discipline": "Ecology & Swarm Systems", "query": "swarm foraging"},
                    {"discipline": "Economics & Mechanism Design", "query": "auction pricing"},
                    {"discipline": "Complex Systems & Statistical Physics", "query": "phase transition"},
                    {"discipline": "Neuroscience & Biological Control", "query": "predictive coding"},
                    {"discipline": "Materials Physics & Thermodynamics", "query": "self assembly"},
                    {"discipline": "Operations Research & Control Theory", "query": "feedback control"},
                ],
                "english_broader_queries": ["complex adaptive systems", "resilience dynamics"],
                "multilingual_openalex_queries": [
                    {"language": "ja", "discipline": "Control Theory (JA)", "query": "自己組織化 制御"}
                ],
            }
        elif "候選論文列表" in prompt:
            import re as _re

            cids = _re.findall(r"catalog_id=([0-9a-f-]+)", prompt)
            payload = {
                "items": [
                    {
                        "catalog_id": cid,
                        "is_valid_match": True,
                        "bridge_label": "🌉 跨領域橋樑：結構同構解法",
                        "common_tension": "兩者都在無中心調度下解決局部擁塞與失效恢復。",
                        "new_perspective": "借鏡跨學科的局部訊號衰減率調控，能降低全域狀態同步成本。",
                        "core_breakthrough": "提出可證明收斂的局部自組織分配策略。",
                        "matched_paper_title": "Decentralized Queue Routing",
                    }
                    for cid in cids
                ]
            }
        elif "宏觀預覽" in prompt:
            payload = {
                "one_line_hook": "用局部衰減訊號取代全域協調器，讓異質系統自動避開擁塞。",
                "pain_point_story": "當節點動態加入與斷線時，全域狀態同步總是慢半拍。",
                "core_trick": "每個節點只根據鄰居殘留訊號權重做隨機路由決策。",
                "familiar_analogy": "就像微服務裡的自適應熔斷加上帶有 TTL 的健康權重表。",
                "worth_deep_reading_for": "適合設計高容錯分散式系統或資源排程演算法的工程師。",
            }
        elif "品味畫像" in prompt:
            payload = {
                "taste_summary_md": "偏好分散式自組織與局部回饋機制，重視系統容錯韌性並熱衷從生態與經濟學汲取結構類比。",
                "dimensions": {
                    "theoretical_rigor": 0.78,
                    "systems_engineering": 0.85,
                    "mathematical_formalism": 0.62,
                    "cross_domain_curiosity": 0.91,
                    "decentralized_emergence": 0.88,
                },
                "top_mechanism_preferences": ["局部回饋自組織", "去中心化排程", "容錯韌性"],
            }
        else:
            payload = {"ok": True}

        return CompletionResult(
            text=json.dumps(payload, ensure_ascii=False),
            provider="gemini",
            model="gemini-3.8-flash",
            input_tokens=80,
            output_tokens=60,
            latency_ms=40,
        )

    async def fake_embed(**kwargs):
        embed_type = kwargs.get("embed_type", "embedding_domain")
        texts = kwargs.get("texts", [])
        prefs = kwargs.get("prefs", {})
        cfg = prefs.get("task_configs", {}).get(embed_type, {})
        prov = cfg.get("provider", "gemini")
        mdl = cfg.get("model", "gemini-embedding-001")
        dim = 12 if mdl == "bge-m3" else 8

        vectors = []
        for t in texts:
            if embed_type == "embedding_structure":
                # Strongly align isomorphic structure texts across CS, Ecology, Economics, Physics
                if any(k in t for k in ("局部", "分散", "自組織", "decentral", "resilience", "feedback")):
                    vectors.append(_deterministic_vec("shared_self_org_skeleton", dim, [1.0, 0.9, 0.8]))
                else:
                    vectors.append(_deterministic_vec(t, dim))
            else:
                # Keep domain embeddings separated by surface discipline!
                low = t.lower()
                if "ant" in low or "ecology" in low or "foraging" in low:
                    vectors.append(_deterministic_vec(t, dim, [0.0, 1.0, 0.0, 0.0]))
                elif "auction" in low or "economic" in low or "pricing" in low:
                    vectors.append(_deterministic_vec(t, dim, [0.0, 0.0, 1.0, 0.0]))
                elif "phase transition" in low or "physics" in low:
                    vectors.append(_deterministic_vec(t, dim, [0.0, 0.0, 0.0, 1.0]))
                else:
                    vectors.append(_deterministic_vec(t, dim, [1.0, 0.0, 0.0, 0.0]))

        return EmbedResult(
            vectors=vectors,
            provider=prov,
            model=mdl,
            model_key=f"{prov}:{mdl}",
            input_tokens=len(texts) * 20,
            latency_ms=25,
        )

    return fake_complete, fake_embed, skeleton_calls


def _install_mock_http(monkeypatch):
    openalex_payload = {
        "results": [
            {
                "id": "https://openalex.org/W1001",
                "title": "Self-Organized Swarm Foraging in Dynamic Ecosystems",
                "doi": "https://doi.org/10.1000/eco.1001",
                "publication_year": 2025,
                "cited_by_count": 120,
                "abstract_inverted_index": {
                    "Ecological": [0],
                    "colonies": [1],
                    "allocate": [2],
                    "foraging": [3],
                    "workers": [4],
                    "under": [5],
                    "local": [6],
                    "feedback": [7],
                    "without": [8],
                    "central": [9],
                    "control": [10],
                    "achieving": [11],
                    "resilience": [12],
                    "against": [13],
                    "habitat": [14],
                    "disruptions.": [15],
                },
                "authorships": [{"author": {"display_name": "E. Biologist"}}],
                "open_access": {"oa_url": "https://paywalled.example.com/eco1001.pdf"},
                "primary_location": {
                    "landing_page_url": "https://journal.example.com/eco1001",
                    "source": {"display_name": "Nature Ecology"},
                },
                "primary_topic": {"display_name": "Ecology & Swarm Systems"},
            },
            {
                "id": "https://openalex.org/W1002",
                "title": "Incentive-Compatible Congestion Pricing Auctions in Multi-Agent Markets",
                "doi": "https://doi.org/10.1000/econ.1002",
                "publication_year": 2025,
                "cited_by_count": 95,
                "abstract_inverted_index": {
                    "Decentralized": [0],
                    "auction": [1],
                    "mechanisms": [2],
                    "use": [3],
                    "local": [4],
                    "shadow": [5],
                    "prices": [6],
                    "and": [7],
                    "decay": [8],
                    "feedback": [9],
                    "to": [10],
                    "balance": [11],
                    "scarce": [12],
                    "resource": [13],
                    "allocation": [14],
                    "without": [15],
                    "global": [16],
                    "clearing.": [17],
                },
                "authorships": [{"author": {"display_name": "A. Economist"}}],
                "open_access": {},
                "primary_location": {
                    "landing_page_url": "https://journal.example.com/econ1002",
                    "source": {"display_name": "Econometrica"},
                },
                "primary_topic": {"display_name": "Economics & Mechanism Design"},
            },
            {
                "id": "https://openalex.org/W1003",
                "title": "Critical Phase Transitions in Dissipative Spin Networks",
                "doi": "https://doi.org/10.1000/phys.1003",
                "publication_year": 2024,
                "cited_by_count": 150,
                "abstract_inverted_index": {
                    "Statistical": [0],
                    "physics": [1],
                    "models": [2],
                    "of": [3],
                    "coupled": [4],
                    "oscillators": [5],
                    "show": [6],
                    "how": [7],
                    "local": [8],
                    "damping": [9],
                    "preserves": [10],
                    "global": [11],
                    "resilience": [12],
                    "under": [13],
                    "node": [14],
                    "failure.": [15],
                },
                "authorships": [{"author": {"display_name": "P. Physicist"}}],
                "open_access": {},
                "primary_location": {
                    "landing_page_url": "https://journal.example.com/phys1003",
                    "source": {"display_name": "Physical Review Letters"},
                },
                "primary_topic": {"display_name": "Complex Systems & Statistical Physics"},
            },
        ]
    }

    arxiv_xml = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2501.00001v1</id>
    <published>2025-01-10T00:00:00Z</published>
    <title>Fault-Tolerant Distributed Queue Routing at Scale</title>
    <summary>We present a decentralized distributed systems protocol that routes requests using local backpressure feedback when nodes fail.</summary>
    <author><name>C. Systems</name></author>
    <category term="cs.DC"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2501.00002v1</id>
    <published>2025-01-12T00:00:00Z</published>
    <title>Adaptive Microservice Load Shedding with Local Tokens</title>
    <summary>Distributed microservices use decaying token buckets and local feedback to prevent cascading overload under intermittent network partitions.</summary>
    <author><name>D. Engineer</name></author>
    <category term="cs.DC"/>
  </entry>
</feed>"""

    class DummyResp:
        def __init__(self, status_code: int, text: str = "", content: bytes | None = None, json_obj=None):
            self.status_code = status_code
            self.text = text
            self.content = content if content is not None else text.encode("utf-8")
            self._json = json_obj

        def raise_for_status(self):
            if self.status_code >= 400:
                raise httpx.HTTPStatusError("err", request=None, response=self)

        def json(self):
            return self._json

    class DummyAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None, **kwargs):
            u = str(url)
            if "api.openalex.org" in u:
                # Filter by track hint so core vs horizon stays clean
                q = (params or {}).get("search", "")
                if "Distributed" in q or "Machine" in q:
                    return DummyResp(200, json_obj={"results": []})
                return DummyResp(200, json_obj=openalex_payload)
            if "export.arxiv.org" in u:
                return DummyResp(200, text=arxiv_xml)
            if "paywalled.example.com" in u:
                return DummyResp(403, text="Forbidden")
            return DummyResp(404, text="Not Found")

    monkeypatch.setattr(httpx, "AsyncClient", DummyAsyncClient)


@pytest.mark.asyncio
async def test_phase2_discovery_isomorphism_taste_and_reindex(monkeypatch):
    fake_complete, fake_embed, skeleton_calls = _make_mock_handlers()
    monkeypatch.setattr(model_router, "complete", fake_complete)
    monkeypatch.setattr(model_router, "embed", fake_embed)
    _install_mock_http(monkeypatch)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Register User A (CS / Distributed Systems) and complete Onboarding
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "cs_researcher@example.com", "password": "password123", "display_name": "CS User"},
        )
        assert r_reg.status_code == 201
        headers_a = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}

        r_onb = await client.put(
            "/api/v1/profile/onboarding",
            headers=headers_a,
            json={
                "interest_domains": ["Distributed Systems", "Computer Science"],
                "familiar_domains": ["Backend Microservices"],
                "familiar_background_note": "5 years distributed queue systems",
                "reading_preferences": {"style": "intuition_first", "language": "zh-TW"},
            },
        )
        assert r_onb.status_code == 200

        # 2. Default GET /daily is read-only (does not auto-collect or burn tokens);
        #    Manual trigger via POST /refresh performs Cold-Start Discovery
        r_idle = await client.get("/api/v1/discovery/daily", headers=headers_a)
        assert r_idle.status_code == 200
        assert r_idle.json()["recommendations"] == []
        assert r_idle.json()["catalog_size"] == 0

        r_cold = await client.post("/api/v1/discovery/refresh?collect_fresh=true", headers=headers_a)
        assert r_cold.status_code == 200
        cold_data = r_cold.json()
        assert cold_data["catalog_size"] >= 4
        assert len(cold_data["recommendations"]) >= 3

        # Verify deduplication if collector runs again
        async with db_mod.AsyncSessionLocal() as s:
            from app.services.collector.collector_service import collect_dual_pools_for_platform

            dedup_res = await collect_dual_pools_for_platform(s, interest_seeds=["Distributed Systems"])
            assert dedup_res["core_added"] == 0
            assert dedup_res["horizon_added"] == 0

        # 3. Import a CS markdown paper & mark as `star` -> auto skeleton + dual embeddings
        r_md = await client.post(
            "/api/v1/papers/import",
            headers=headers_a,
            files={
                "file": (
                    "queue_routing.md",
                    b"# Decentralized Queue Routing\n\nNodes balance load via local feedback without central coordinator.\n",
                    "text/markdown",
                )
            },
        )
        assert r_md.status_code == 200
        seed_paper_id = r_md.json()["id"]
        await client.patch(
            f"/api/v1/papers/{seed_paper_id}/lifecycle",
            headers=headers_a,
            json={"lifecycle_stage": "star"},
        )

        # 4. Adjust slider to 80% cross-domain & refresh -> >= 2 non-CS disciplines recommended
        r_pref = await client.patch(
            "/api/v1/discovery/preferences",
            headers=headers_a,
            json={"cross_domain_ratio": 0.8, "daily_rec_count": 5},
        )
        assert r_pref.status_code == 200

        r_ref = await client.post("/api/v1/discovery/refresh", headers=headers_a)
        assert r_ref.status_code == 200
        recs = r_ref.json()["recommendations"]
        cross_recs = [r for r in recs if r["track_type"] == "cross_domain_isomorphic"]
        assert len(cross_recs) >= 3
        cross_disciplines = {r["catalog_paper"]["primary_discipline"] for r in cross_recs}
        assert len(cross_disciplines) >= 2
        assert all(r["plain_reason_json"].get("common_tension") for r in cross_recs)
        assert all(r["plain_reason_json"].get("new_perspective") for r in cross_recs)

        # Confirm seed paper now has skeleton & dual embeddings (Phase 3 readiness)
        async with db_mod.AsyncSessionLocal() as s:
            p_row = (await s.execute(select(Paper).where(Paper.id == seed_paper_id))).scalar_one()
            skel_row = (
                await s.execute(select(PaperSkeleton).where(PaperSkeleton.paper_id == seed_paper_id))
            ).scalar_one_or_none()
            assert p_row.domain_embedding is not None
            assert p_row.structure_embedding is not None
            assert p_row.domain_embedding_model == "gemini:gemini-embedding-001"
            assert p_row.structure_embedding_model == "gemini:gemini-embedding-001"
            assert skel_row is not None and skel_row.core_tension

        # 5. Preview card WITHOUT importing to library
        target_rec = next(
            r for r in cross_recs if r["catalog_paper"]["external_id"] == "openalex:W1001"
        )
        r_prev = await client.post(
            f"/api/v1/discovery/recommendations/{target_rec['id']}/preview",
            headers=headers_a,
        )
        assert r_prev.status_code == 200
        assert r_prev.json()["one_line_hook"]
        # Ensure paper count did NOT increase
        r_lib_before = await client.get("/api/v1/papers", headers=headers_a)
        assert len(r_lib_before.json()) == 1

        # 6. Save OpenAlex paywalled (403) recommendation -> fallback abstract paper + reused skeleton
        skel_calls_before_save = skeleton_calls["count"]
        r_save = await client.post(
            f"/api/v1/discovery/recommendations/{target_rec['id']}/feedback",
            headers=headers_a,
            json={"status": "saved"},
        )
        assert r_save.status_code == 200
        saved_pid = r_save.json()["saved_paper_id"]
        assert saved_pid is not None
        # Skeleton reused from PublicCatalogPaper -> NO extra skeleton_extract LLM call!
        assert skeleton_calls["count"] == skel_calls_before_save

        r_saved_det = await client.get(f"/api/v1/papers/{saved_pid}", headers=headers_a)
        assert r_saved_det.status_code == 200
        assert r_saved_det.json()["parse_status"] == "ready"
        assert r_saved_det.json()["lifecycle_stage"] == "stardust"
        assert len(r_saved_det.json()["blocks"]) >= 2

        # Dismiss another recommendation with reason
        other_rec = next(r for r in recs if r["id"] != target_rec["id"])
        r_dis = await client.post(
            f"/api/v1/discovery/recommendations/{other_rec['id']}/feedback",
            headers=headers_a,
            json={"status": "dismissed", "reason": "偏純理論推導"},
        )
        assert r_dis.status_code == 200
        assert r_dis.json()["feedback_reason"] == "偏純理論推導"

        # 7. Implicit Taste Evolution (dwell > 300s + highlight + analogy) & Manual Override
        r_ev = await client.post(
            "/api/v1/events",
            headers=headers_a,
            json={
                "events": [
                    {"paper_id": seed_paper_id, "event_type": "dwell_heartbeat", "payload": {"seconds": 180}},
                    {"paper_id": seed_paper_id, "event_type": "dwell_heartbeat", "payload": {"seconds": 180}},
                    {"paper_id": seed_paper_id, "event_type": "highlight_text", "payload": {"block_id": "b1"}},
                    {"paper_id": seed_paper_id, "event_type": "ask_analogy", "payload": {"question": "why"}},
                ]
            },
        )
        assert r_ev.status_code == 202

        r_taste = await client.get("/api/v1/taste/profile?refresh=true", headers=headers_a)
        assert r_taste.status_code == 200
        t_data = r_taste.json()
        assert t_data["signal_stats"]["total_dwell_seconds"] >= 360
        assert t_data["signal_stats"]["deep_dwell_papers"] >= 1
        assert t_data["signal_stats"]["highlight_count"] >= 1
        assert len(t_data["history"]) >= 1
        assert "自組織" in t_data["taste_summary_md"] or t_data["taste_summary_md"]

        r_ovr = await client.put(
            "/api/v1/taste/profile/override",
            headers=headers_a,
            json={
                "taste_summary_md": "我最喜歡可實作的分散式韌性設計，並用微服務類比學習。",
                "dimensions": {"systems_engineering": 0.95},
                "top_mechanisms": ["微服務熔斷", "局部回饋"],
            },
        )
        assert r_ovr.status_code == 200
        assert r_ovr.json()["dimensions"]["systems_engineering"] == 0.95
        assert "微服務熔斷" in r_ovr.json()["top_mechanisms"]

        # 8. Heterogeneous Dual-Embedding Switch + Scoped Reindex + Multi-tenant Isolation
        r_reg_b = await client.post(
            "/api/v1/auth/register",
            json={"email": "bob_isolated@example.com", "password": "password123", "display_name": "Bob"},
        )
        headers_b = {"Authorization": f"Bearer {r_reg_b.json()['access_token']}"}

        # User B cannot access/preview User A's recommendation
        r_forbid = await client.post(
            f"/api/v1/discovery/recommendations/{target_rec['id']}/preview",
            headers=headers_b,
        )
        assert r_forbid.status_code == 404

        # User B imports their own paper
        r_md_b = await client.post(
            "/api/v1/papers/import",
            headers=headers_b,
            files={"file": ("bob.md", b"# Bob Paper\n\nSome content for isolation check.", "text/markdown")},
        )
        bob_paper_id = r_md_b.json()["id"]

        # User A switches ONLY `embedding_structure` to Ollama `bge-m3` (12-dim), keeping `embedding_domain` on Gemini (8-dim)
        r_sw = await client.put(
            "/api/v1/settings/models",
            headers=headers_a,
            json={
                "task_configs": {
                    "embedding_structure": {
                        "provider": "ollama",
                        "model": "bge-m3",
                        "deployment": "local",
                    }
                }
            },
        )
        assert r_sw.status_code == 200

        r_re = await client.post(
            "/api/v1/settings/models/reindex",
            headers=headers_a,
            json={"space": "structure", "background": False},
        )
        assert r_re.status_code == 200
        assert r_re.json()["reindexed_count"] >= 2

        async with db_mod.AsyncSessionLocal() as s:
            pa = (await s.execute(select(Paper).where(Paper.id == seed_paper_id))).scalar_one()
            pb = (await s.execute(select(Paper).where(Paper.id == bob_paper_id))).scalar_one()
            assert pa.domain_embedding_model == "gemini:gemini-embedding-001"
            assert len(pa.domain_embedding) == 8
            assert pa.structure_embedding_model == "ollama:bge-m3"
            assert len(pa.structure_embedding) == 12
            assert pa.structure_space_version == 2
            assert pa.domain_space_version == 1
            # Bob's paper was NOT touched by Alice's reindex
            assert pb.structure_embedding_model != "ollama:bge-m3"

        # 9. Idempotent daily scheduler check
        run1 = await run_daily_pipeline(force=False)
        assert run1.get("skipped") is not True
        run2 = await run_daily_pipeline(force=False)
        assert run2.get("skipped") is True


@pytest.mark.asyncio
async def test_model_router_embed_protocols_and_mismatch_safety(monkeypatch):
    from types import SimpleNamespace
    from app.core.model_router import get_effective_model_prefs
    from app.services.isomorphism.discovery_service import _score_candidate_against_seeds

    # 1. Verify Ollama /api/embed + /api/embeddings fallback and OpenAI /embeddings
    class FakeHttpResp:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self._payload = payload

        def raise_for_status(self):
            if self.status_code >= 400:
                raise httpx.HTTPStatusError("err", request=None, response=self)

        def json(self):
            return self._payload

    class FakeHttpClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, **kwargs):
            if url.endswith("/api/embed"):
                return FakeHttpResp(200, {"embeddings": [[0.1, 0.2, 0.3], [0.4, 0.5, 0.6]]})
            if url.endswith("/embeddings"):
                return FakeHttpResp(
                    200,
                    {
                        "data": [
                            {"index": 1, "embedding": [0.9, 0.1]},
                            {"index": 0, "embedding": [0.2, 0.8]},
                        ],
                        "usage": {"prompt_tokens": 12},
                    },
                )
            return FakeHttpResp(404, {})

    monkeypatch.setattr(httpx, "AsyncClient", FakeHttpClient)

    prefs = get_effective_model_prefs(None)
    prefs["task_configs"]["embedding_structure"] = {
        "provider": "ollama",
        "model": "bge-m3",
        "deployment": "local",
    }
    res_ollama = await model_router.embed(
        embed_type="embedding_structure", texts=["a", "b"], prefs=prefs
    )
    assert res_ollama.vectors == [[0.1, 0.2, 0.3], [0.4, 0.5, 0.6]]
    assert res_ollama.model_key == "ollama:bge-m3"

    prefs["task_configs"]["embedding_domain"] = {
        "provider": "openai",
        "model": "text-embedding-3-small",
        "deployment": "cloud",
    }
    prefs["providers"]["openai"]["api_key"] = "sk-test"
    res_openai = await model_router.embed(
        embed_type="embedding_domain", texts=["x", "y"], prefs=prefs
    )
    assert res_openai.vectors == [[0.2, 0.8], [0.9, 0.1]]

    # 2. Verify Gemini embed_content call shape
    class FakeGeminiClient:
        def __init__(self):
            class _Models:
                async def embed_content(self, *, model, contents):
                    return SimpleNamespace(
                        embeddings=[SimpleNamespace(values=[0.5, 0.5]) for _ in contents]
                    )

            self.aio = SimpleNamespace(models=_Models())

    monkeypatch.setattr(model_router, "_build_gemini_client", lambda key, url="": FakeGeminiClient())
    prefs["task_configs"]["embedding_domain"] = {
        "provider": "gemini",
        "model": "gemini-embedding-001",
        "deployment": "cloud",
    }
    prefs["providers"]["gemini"]["api_key"] = "gem-test"
    res_gem = await model_router.embed(
        embed_type="embedding_domain", texts=["hello"], prefs=prefs
    )
    assert res_gem.vectors == [[0.5, 0.5]]

    # 3. Verify heterogeneous vector model mismatch never computes raw vector cosine
    cp = PublicCatalogPaper(
        id="cat-1",
        source_type="openalex",
        external_id="openalex:W999",
        title="Mismatched Model Paper",
        abstract="Some abstract",
        primary_discipline="Ecology",
        core_tension="alpha beta",
        mechanism_pattern="gamma delta",
        domain_embedding=[1.0, 0.0, 0.0],
        domain_embedding_model="gemini:gemini-embedding-001",
        structure_embedding=[1.0, 0.0, 0.0],
        structure_embedding_model="gemini:gemini-embedding-001",
    )
    seeds = [
        {
            "paper_id": "p1",
            "title": "Seed",
            "discipline": "CS",
            "domain_vec": [1.0, 0.0, 0.0],
            "domain_model": "ollama:bge-m3",
            "structure_vec": [1.0, 0.0, 0.0],
            "structure_model": "ollama:bge-m3",
            "text_hint": "unrelated words",
        }
    ]
    scored = _score_candidate_against_seeds(cp, seeds, None)
    # Even though raw [1,0,0] == [1,0,0], model mismatch prevents false 1.0 cosine similarity!
    assert scored["structure_sim"] == 0.0
    assert scored["domain_sim"] == 0.0


@pytest.mark.asyncio
async def test_two_stage_funnel_caps_skeleton_tokens(monkeypatch):
    from app.services.isomorphism.discovery_service import generate_daily_recommendations_for_user

    fake_complete, fake_embed, skeleton_calls = _make_mock_handlers()
    monkeypatch.setattr(model_router, "complete", fake_complete)
    monkeypatch.setattr(model_router, "embed", fake_embed)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "funnel@example.com", "password": "password123", "display_name": "Funnel"},
        )
        assert r_reg.status_code == 201
        token = r_reg.json()["access_token"]
        me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
        user_id = me.json()["id"]

    # Insert 18 catalog papers with NO skeletons yet
    async with db_mod.AsyncSessionLocal() as s:
        for i in range(18):
            s.add(
                PublicCatalogPaper(
                    source_type="openalex",
                    external_id=f"openalex:FUNNEL_{i}",
                    title=f"Candidate Paper {i}",
                    abstract=f"Decentralized feedback control and resilience mechanism number {i}.",
                    primary_discipline="Ecology" if i % 2 == 0 else "Computer Science",
                    pool_track="horizon" if i % 2 == 0 else "core",
                )
            )
        await s.commit()

        recs = await generate_daily_recommendations_for_user(s, user_id, force_refresh=True)
        assert len(recs) >= 3
        # Funnel shortlist cap is <= 10, so skeleton_extract is NOT called on all 18 papers!
        assert 1 <= skeleton_calls["count"] <= 10


def test_chinese_onboarding_seed_translation_for_collector():
    from app.services.collector.collector_service import _to_search_query

    assert _to_search_query("資訊工程") == "distributed systems"
    assert _to_search_query("人工智慧") == "artificial intelligence"
    assert _to_search_query("經濟學") == "economics game theory"
    assert _to_search_query("Custom AI Systems") == "Custom AI Systems"


@pytest.mark.asyncio
async def test_ai_collector_multilingual_fallback_count_cap_and_pruning(monkeypatch):
    from datetime import datetime, timedelta, timezone
    from app.services.collector.collector_service import (
        collect_dual_pools_for_platform,
        prune_stale_catalog_papers,
    )

    fake_complete, fake_embed, _ = _make_mock_handlers()
    monkeypatch.setattr(model_router, "complete", fake_complete)
    monkeypatch.setattr(model_router, "embed", fake_embed)

    # Mock HTTP where English queries return 1 paper, broader English returns 1, and Japanese OpenAlex returns 1
    seen_arxiv_queries: list[str] = []
    seen_openalex_queries: list[str] = []

    class DummyResp:
        def __init__(self, status_code: int, text: str = "", json_obj=None):
            self.status_code = status_code
            self.text = text
            self._json = json_obj

        def raise_for_status(self):
            pass

        def json(self):
            return self._json

    class DummyClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None, **kwargs):
            u = str(url)
            if "export.arxiv.org" in u:
                seen_arxiv_queries.append((params or {}).get("search_query", ""))
                return DummyResp(
                    200,
                    text="""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2502.00001v1</id>
    <published>2025-02-01T00:00:00Z</published>
    <title>Core Paper One</title>
    <summary>A detailed decentralized distributed consensus study with quantitative evaluation.</summary>
    <author><name>A. Author</name></author>
    <category term="cs.DC"/>
  </entry>
</feed>""",
                )
            q = (params or {}).get("search", "")
            seen_openalex_queries.append(q)
            if "自己組織化" in q:
                wid = "https://openalex.org/W_JA_1"
                title = "Japanese Self-Organization Study"
                disc = "Control Theory (JA)"
            elif "complex adaptive" in q:
                wid = "https://openalex.org/W_BROAD_1"
                title = "Broader Adaptive Systems"
                disc = "Cross-Disciplinary Systems"
            else:
                wid = "https://openalex.org/W_EN_1"
                title = "English Horizon Paper"
                disc = "Ecology & Swarm Systems"
            return DummyResp(
                200,
                json_obj={
                    "results": [
                        {
                            "id": wid,
                            "title": title,
                            "publication_year": 2025,
                            "cited_by_count": 10,
                            "abstract_inverted_index": {
                                "This": [0],
                                "paper": [1],
                                "investigates": [2],
                                "self-organization": [3],
                                "and": [4],
                                "adaptive": [5],
                                "control": [6],
                                "across": [7],
                                "complex": [8],
                                "networks.": [9],
                            },
                            "authorships": [{"author": {"display_name": "Researcher"}}],
                            "primary_topic": {"display_name": disc},
                        }
                    ]
                },
            )

    monkeypatch.setattr(httpx, "AsyncClient", lambda *a, **kw: DummyClient())

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "cap5@example.com", "password": "password123", "display_name": "Cap5"},
        )
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}
        me = await client.get("/api/v1/auth/me", headers=headers)
        uid = me.json()["id"]

        # Daily count > 5 is rejected cleanly (capped at 5)
        r_too_many = await client.patch(
            "/api/v1/discovery/preferences",
            headers=headers,
            json={"cross_domain_ratio": 0.4, "daily_rec_count": 6},
        )
        assert r_too_many.status_code == 422

        r_ok_pref = await client.patch(
            "/api/v1/discovery/preferences",
            headers=headers,
            json={"cross_domain_ratio": 0.4, "daily_rec_count": 5},
        )
        assert r_ok_pref.status_code == 200

    # Verify AI query plan + broader English + multilingual OpenAlex fallback (and arXiv stays English-only)
    async with db_mod.AsyncSessionLocal() as s:
        from app.core.model_router import get_effective_model_prefs

        res = await collect_dual_pools_for_platform(
            s,
            interest_seeds=["資訊工程", "人工智慧", "物理", "經濟學"],
            limit_per_pool=6,
            prefs=get_effective_model_prefs(None),
            user_id=uid,
            max_catalog_entries=10_000,
        )
        assert len(res["sampled_core_seeds"]) == 2
        assert len(res["horizon_disciplines"]) == 6
        assert any("自己組織化" in q for q in seen_openalex_queries)
        assert all("自己組織化" not in q for q in seen_arxiv_queries)

        # Verify pruning protects saved/accepted entries and removes oldest unused entries
        now = datetime.now(timezone.utc)
        for i in range(8):
            s.add(
                PublicCatalogPaper(
                    source_type="openalex",
                    external_id=f"openalex:PRUNE_{i}",
                    title=f"Prune Candidate {i}",
                    abstract="Abstract content for pruning verification test case.",
                    fetched_at=now - timedelta(days=60 - i),
                )
            )
        await s.commit()

        oldest_row = (
            await s.execute(
                select(PublicCatalogPaper).where(PublicCatalogPaper.external_id == "openalex:PRUNE_0")
            )
        ).scalar_one()
        s.add(
            DailyRecommendation(
                user_id=uid,
                rec_date=(now - timedelta(days=40)).date(),
                catalog_paper_id=oldest_row.id,
                track_type="cross_domain_isomorphic",
                feedback_status="saved",
            )
        )
        await s.commit()

        pruned = await prune_stale_catalog_papers(s, max_entries=5)
        assert pruned > 0
        remaining_ids = set(
            (await s.execute(select(PublicCatalogPaper.external_id))).scalars().all()
        )
        # Saved oldest row MUST be preserved!
        assert "openalex:PRUNE_0" in remaining_ids


@pytest.mark.asyncio
async def test_async_refresh_status_and_delete_isolation(monkeypatch):
    fake_complete, fake_embed, _ = _make_mock_handlers()
    monkeypatch.setattr(model_router, "complete", fake_complete)
    monkeypatch.setattr(model_router, "embed", fake_embed)
    _install_mock_http(monkeypatch)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_a = await client.post(
            "/api/v1/auth/register",
            json={"email": "async_a@example.com", "password": "password123", "display_name": "AsyncA"},
        )
        headers_a = {"Authorization": f"Bearer {r_a.json()['access_token']}"}
        r_b = await client.post(
            "/api/v1/auth/register",
            json={"email": "async_b@example.com", "password": "password123", "display_name": "AsyncB"},
        )
        headers_b = {"Authorization": f"Bearer {r_b.json()['access_token']}"}

        # Trigger async refresh (BackgroundTasks runs right after request in ASGITransport)
        r_async = await client.post(
            "/api/v1/discovery/refresh?collect_fresh=true&async_mode=true",
            headers=headers_a,
        )
        assert r_async.status_code == 200
        assert r_async.json()["status"] in ("running", "completed")

        r_status = await client.get("/api/v1/discovery/status", headers=headers_a)
        assert r_status.status_code == 200
        assert r_status.json()["status"] == "completed"
        assert r_status.json()["percent"] == 100

        # User B's status remains independent (idle)
        r_status_b = await client.get("/api/v1/discovery/status", headers=headers_b)
        assert r_status_b.json()["status"] == "idle"

        r_daily_a = await client.get("/api/v1/discovery/daily", headers=headers_a)
        recs_a = r_daily_a.json()["recommendations"]
        assert len(recs_a) >= 3

        # User A saves one recommendation and dismisses another, then deletes the saved paper
        rec_to_save = recs_a[0]
        rec_to_dismiss = recs_a[1]
        cat_id_saved = rec_to_save["catalog_paper"]["id"]

        r_saved = await client.post(
            f"/api/v1/discovery/recommendations/{rec_to_save['id']}/feedback",
            headers=headers_a,
            json={"status": "saved"},
        )
        saved_pid = r_saved.json()["saved_paper_id"]

        await client.post(
            f"/api/v1/discovery/recommendations/{rec_to_dismiss['id']}/feedback",
            headers=headers_a,
            json={"status": "dismissed", "reason": "不合胃口"},
        )

        # User A deletes their saved paper from /library
        r_del = await client.delete(f"/api/v1/papers/{saved_pid}", headers=headers_a)
        assert r_del.status_code == 204

        # Verify shared PublicCatalogPaper is still intact AND User B can still receive recommendations from it
        async with db_mod.AsyncSessionLocal() as s:
            cp_still_exists = (
                await s.execute(
                    select(PublicCatalogPaper).where(PublicCatalogPaper.id == cat_id_saved)
                )
            ).scalar_one_or_none()
            assert cp_still_exists is not None

        r_b_refresh = await client.post("/api/v1/discovery/refresh", headers=headers_b)
        assert r_b_refresh.status_code == 200
        b_cat_ids = {r["catalog_paper"]["id"] for r in r_b_refresh.json()["recommendations"]}
        # User A's dismiss/delete did NOT remove papers from User B's pool
        assert len(b_cat_ids) >= 3


@pytest.mark.asyncio
async def test_ui_language_persistence_and_ai_sync(monkeypatch):
    seen_prompts: list[dict] = []
    fake_complete, fake_embed, _ = _make_mock_handlers()

    async def spy_complete(**kwargs):
        seen_prompts.append(
            {
                "prompt": kwargs.get("prompt", ""),
                "system_prompt": kwargs.get("system_prompt", ""),
            }
        )
        return await fake_complete(**kwargs)

    monkeypatch.setattr(model_router, "complete", spy_complete)
    monkeypatch.setattr(model_router, "embed", fake_embed)
    _install_mock_http(monkeypatch)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "lang_en@example.com", "password": "password123", "display_name": "LangTester"},
        )
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}

        # Switch UI language to English
        r_lang = await client.put(
            "/api/v1/profile/language",
            headers=headers,
            json={"language": "en"},
        )
        assert r_lang.status_code == 200
        assert r_lang.json()["language"] == "en"
        assert r_lang.json()["reading_preferences"]["language"] == "en"

        # Verify persisted via /auth/me
        r_me = await client.get("/api/v1/auth/me", headers=headers)
        assert r_me.status_code == 200
        assert r_me.json()["reading_preferences"]["language"] == "en"

        # Verify English advisories in /settings/models?lang=en
        r_adv = await client.get("/api/v1/settings/models?lang=en", headers=headers)
        assert r_adv.status_code == 200
        labels = {a["task_type"]: a["label"] for a in r_adv.json()["advisories"]}
        assert labels["macro_overview"] == "15s Macro Overview"

        # Taste refresh uses English prompts
        seen_prompts.clear()
        r_taste = await client.get("/api/v1/taste/profile?refresh=true", headers=headers)
        assert r_taste.status_code == 200
        assert "primarily explore" in r_taste.json()["taste_summary_md"]

        # Paper macro overview uses English prompt when language=en
        r_imp = await client.post(
            "/api/v1/papers/import",
            headers=headers,
            files={"file": ("swarm.md", b"# Swarm Routing\nDecentralized nodes coordinate locally.", "text/markdown")},
        )
        assert r_imp.status_code in (200, 201)
        pid = r_imp.json()["id"]
        seen_prompts.clear()
        r_macro = await client.post(f"/api/v1/papers/{pid}/macro", headers=headers)
        assert r_macro.status_code == 200
        assert any("natural English" in p["system_prompt"] for p in seen_prompts)


@pytest.mark.asyncio
async def test_shelf_categories_persistence():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "shelf_tax@example.com", "password": "password123", "display_name": "ShelfTester"},
        )
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}

        r_empty = await client.get("/api/v1/profile/shelf-categories", headers=headers)
        assert r_empty.status_code == 200
        assert r_empty.json() == {"categories": [], "manual_overrides": {}}

        payload = {
            "categories": [
                {
                    "id": "ai",
                    "name": "AI 與計算",
                    "color_hex": "#233c63",
                    "keywords": ["LLM", "Transformer"],
                    "stages": ["stardust", "star"],
                    "source_types": [],
                    "is_default": False,
                },
                {
                    "id": "general",
                    "name": "綜合典藏",
                    "color_hex": "#6b252b",
                    "keywords": [],
                    "stages": [],
                    "source_types": [],
                    "is_default": True,
                },
            ],
            "manual_overrides": {"paper-123": "ai"},
        }
        r_put = await client.put("/api/v1/profile/shelf-categories", headers=headers, json=payload)
        assert r_put.status_code == 200
        assert len(r_put.json()["categories"]) == 2
        assert r_put.json()["manual_overrides"] == {"paper-123": "ai"}

        # Saving onboarding must preserve existing shelf_taxonomy
        r_ob = await client.put(
            "/api/v1/profile/onboarding",
            headers=headers,
            json={
                "interest_domains": ["Machine Learning"],
                "familiar_domains": ["Physics"],
                "familiar_background_note": "",
                "reading_preferences": {"language": "zh-TW"},
            },
        )
        assert r_ob.status_code == 200

        r_get = await client.get("/api/v1/profile/shelf-categories", headers=headers)
        assert r_get.status_code == 200
        assert r_get.json()["categories"][0]["id"] == "ai"
        assert r_get.json()["manual_overrides"] == {"paper-123": "ai"}


@pytest.mark.asyncio
async def test_system_shutdown_endpoint():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r = await client.post("/api/v1/system/shutdown")
        assert r.status_code == 200
        assert r.json() == {"status": "shutting_down", "test_mode": True}


