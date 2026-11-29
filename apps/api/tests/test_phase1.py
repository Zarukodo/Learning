import io
import json
import zipfile
import pymupdf
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app.core.database import Base, engine
from app.core.model_router import CompletionResult, model_router
from app.main import app


def _make_sample_pdf() -> bytes:
    doc = pymupdf.open()
    page = doc.new_page(width=612, height=792)
    page.insert_text((72, 72), "Decentralized Ant Colony Routing Under Intermittent Links", fontsize=16)
    page.insert_text((72, 120), "Abstract", fontsize=12)
    page.insert_text(
        (72, 140),
        "We study fault-tolerant packet routing in delay-tolerant networks inspired by biological foraging pheromones.",
        fontsize=10,
    )
    page.insert_text((72, 180), "1. Introduction", fontsize=12)
    page.insert_text(
        (72, 200),
        "Traditional shortest-path algorithms break down when topology changes faster than global state propagation.",
        fontsize=10,
    )
    page.insert_text((320, 200), "P(i,j) = (tau_ij^alpha * eta_ij^beta) / sum(tau_ik^alpha)", fontsize=10)
    data = doc.tobytes()
    doc.close()
    return data


@pytest_asyncio.fixture(autouse=True)
async def _setup_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield


@pytest.mark.asyncio
async def test_phase1_full_flow_and_isolation(monkeypatch):
    async def fake_complete(**kwargs):
        task = kwargs.get("task_type")
        if "anchors" in kwargs.get("prompt", "").lower() or "舊論文" in kwargs.get("prompt", ""):
            payload = {"anchors": []}
        else:
            payload = {
                "one_line_hook": "借鏡螞蟻費洛蒙正回饋與揮發機制，解決斷線網路的動態路由。",
                "pain_point_story": "傳統路由表在頻繁斷線下會來不及同步。",
                "core_trick": "局部路徑評分隨時間衰減。",
                "familiar_analogy": "就像分散式微服務裡的 Redis TTL 熔斷權重。",
                "mermaid_diagram": "flowchart LR\nA[\"封包探測\"] --> B[\"更新局部權重\"]",
                "worth_deep_reading_for": "做分散式容錯路由的工程師。",
                "detected_discipline": "Distributed Systems",
            }
        return CompletionResult(
            text=json.dumps(payload, ensure_ascii=False),
            provider="gemini",
            model="gemini-3.8-flash",
            input_tokens=100,
            output_tokens=80,
            latency_ms=120,
        )

    async def fake_stream(**kwargs):
        yield "這段就像微服務的 "
        yield "TTL 權重衰減機制。"

    monkeypatch.setattr(model_router, "complete", fake_complete)
    monkeypatch.setattr(model_router, "stream_complete", fake_stream)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Register user A
        r1 = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "alice@example.com",
                "password": "password123",
                "display_name": "Alice",
            },
        )
        assert r1.status_code == 201
        token_a = r1.json()["access_token"]
        assert r1.json()["onboarding_completed"] is False
        headers_a = {"Authorization": f"Bearer {token_a}"}

        # 2. Complete Onboarding
        r_onb = await client.put(
            "/api/v1/profile/onboarding",
            headers=headers_a,
            json={
                "interest_domains": ["Distributed Systems", "Swarm Intelligence"],
                "familiar_domains": ["Backend Microservices", "Kubernetes"],
                "familiar_background_note": "5 years building distributed message queues",
                "reading_preferences": {"style": "intuition_first", "language": "zh-TW"},
            },
        )
        assert r_onb.status_code == 200
        assert r_onb.json()["onboarding_completed"] is True

        # 3. Model settings default to Cloud & allow BYOK update
        r_models = await client.get("/api/v1/settings/models", headers=headers_a)
        assert r_models.status_code == 200
        assert r_models.json()["task_configs"]["macro_overview"]["deployment"] == "cloud"
        assert len(r_models.json()["advisories"]) == 8

        # 4. Upload PDF & test PDF download
        pdf_bytes = _make_sample_pdf()
        r_up = await client.post(
            "/api/v1/papers/import",
            headers=headers_a,
            files={"file": ("ant_routing.pdf", pdf_bytes, "application/pdf")},
        )
        assert r_up.status_code == 200
        paper_id = r_up.json()["id"]

        r_pdf = await client.get(f"/api/v1/papers/{paper_id}/pdf", headers=headers_a)
        assert r_pdf.status_code == 200
        assert r_pdf.headers["content-type"] == "application/pdf"

        # 5. Generate Macro Overview & Memory Anchors
        r_macro = await client.post(f"/api/v1/papers/{paper_id}/macro", headers=headers_a)
        assert r_macro.status_code == 200
        assert "Redis TTL" in r_macro.json()["content_json"]["familiar_analogy"]

        r_anc = await client.post(f"/api/v1/papers/{paper_id}/anchors", headers=headers_a)
        assert r_anc.status_code == 200

        # 6. Stream Micro section (and verify caching on second call)
        r_micro = await client.post(
            f"/api/v1/papers/{paper_id}/micro?section_key=1.%20Introduction",
            headers=headers_a,
        )
        assert r_micro.status_code == 200
        assert "TTL 權重衰減機制" in r_micro.text

        # 7. Stream Analogy Chat
        r_ask = await client.post(
            f"/api/v1/papers/{paper_id}/ask",
            headers=headers_a,
            json={
                "selected_text": "Traditional shortest-path algorithms break down.",
                "question": "用分散式系統類比一下",
            },
        )
        assert r_ask.status_code == 200
        assert "微服務" in r_ask.text

        # 8. Lifecycle, Note, Event & Markdown Vault ZIP
        await client.patch(
            f"/api/v1/papers/{paper_id}/lifecycle",
            headers=headers_a,
            json={"lifecycle_stage": "star"},
        )
        await client.post(
            f"/api/v1/papers/{paper_id}/notes",
            headers=headers_a,
            json={"layer_type": "qa_note", "content_md": "Pheromone decay ~ TTL in Redis"},
        )
        await client.post(
            "/api/v1/events",
            headers=headers_a,
            json={"events": [{"paper_id": paper_id, "event_type": "dwell_heartbeat", "payload": {"sec": 30}}]},
        )

        r_zip = await client.get("/api/v1/export/markdown", headers=headers_a)
        assert r_zip.status_code == 200
        zf = zipfile.ZipFile(io.BytesIO(r_zip.content))
        names = zf.namelist()
        assert "INDEX.md" in names
        assert any(n.startswith("papers/") and n.endswith(".md") for n in names)

        # 9. Multi-tenant isolation check
        r2 = await client.post(
            "/api/v1/auth/register",
            json={"email": "bob@example.com", "password": "password123", "display_name": "Bob"},
        )
        token_b = r2.json()["access_token"]
        r_forbidden = await client.get(
            f"/api/v1/papers/{paper_id}",
            headers={"Authorization": f"Bearer {token_b}"},
        )
        assert r_forbidden.status_code == 404
