import json

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core import database as db_mod
from app.core import storage as storage_mod
from app.core.database import Base, get_db
from app.core.model_router import CompletionResult, EmbedResult, ModelConfigError, model_router
from app.main import app
from app.models.discovery import PublicCatalogPaper
from app.models.paper import Paper, PaperArtifact, PaperSkeleton


@pytest_asyncio.fixture(autouse=True)
async def _setup_db(tmp_path, monkeypatch):
    test_db_path = tmp_path / "test_desk_shelf.db"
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


async def _register_user(client: AsyncClient, email: str, name: str = "Reader") -> tuple[dict[str, str], str]:
    r_reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "password123", "display_name": name},
    )
    assert r_reg.status_code == 201
    headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}
    uid = (await client.get("/api/v1/auth/me", headers=headers)).json()["id"]
    return headers, uid


@pytest.mark.asyncio
async def test_ai_library_chat_search_fallback_and_llm(monkeypatch):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers, uid = await _register_user(client, "chat_search@example.com")

        async with db_mod.AsyncSessionLocal() as s:
            p1 = Paper(
                user_id=uid,
                source_type="arxiv",
                external_id="arxiv:2601.10001",
                title="Byzantine Fault Tolerant State Machine Replication",
                abstract="Consensus protocols for asynchronous distributed networks under adversarial faults.",
                primary_discipline="Computer Science",
                lifecycle_stage="star",
                parse_status="ready",
            )
            p2 = Paper(
                user_id=uid,
                source_type="web_article",
                external_id="web:slime-mold",
                title="Physarum Polycephalum Optimal Transport Networks",
                abstract="How slime mold organisms build resilient routing topologies without central control.",
                primary_discipline="Biology",
                lifecycle_stage="stardust",
                parse_status="ready",
            )
            s.add_all([p1, p2])
            await s.commit()
            await s.refresh(p1)
            await s.refresh(p2)
            p1_id, p2_id = p1.id, p2.id

            s.add(
                PaperArtifact(
                    paper_id=p2_id,
                    user_id=uid,
                    layer_type="qa_note",
                    content_md="跟東京鐵路網很像的黏菌路徑最佳化筆記",
                    model_used="user",
                )
            )
            await s.commit()

        # 1. Deterministic fallback when no LLM key is configured
        async def no_key_complete(*args, **kwargs):
            raise ModelConfigError("No key configured")

        async def no_key_embed(*args, **kwargs):
            raise ModelConfigError("No embed key")

        monkeypatch.setattr(model_router, "complete", no_key_complete)
        monkeypatch.setattr(model_router, "embed", no_key_embed)

        r_fb = await client.post(
            "/api/v1/papers/ai-search",
            headers=headers,
            json={"query": "東京鐵路 黏菌", "history": [], "top_k": 3},
        )
        assert r_fb.status_code == 200
        data_fb = r_fb.json()
        assert data_fb["used_llm"] is False
        assert len(data_fb["matches"]) >= 1
        assert data_fb["matches"][0]["paper_id"] == p2_id

        # 2. LLM structured chat search filters out hallucinated paper IDs
        async def fake_complete(*args, **kwargs):
            return CompletionResult(
                text=json.dumps(
                    {
                        "reply": "你找的應該就是這篇關於分散式共識容錯的文章！",
                        "matches": [
                            {"paper_id": p1_id, "reason": "討論拜占庭容錯與分散式系統共識"},
                            {"paper_id": "non-existent-hallucinated-id", "reason": "Fake"},
                        ],
                    }
                ),
                provider="mock",
                model="mock-chat",
                input_tokens=20,
                output_tokens=25,
                latency_ms=5,
            )

        async def fake_embed(*args, **kwargs):
            return EmbedResult(vectors=[[0.1, 0.2, 0.3]], provider="mock", model_key="mock:emb")

        monkeypatch.setattr(model_router, "complete", fake_complete)
        monkeypatch.setattr(model_router, "embed", fake_embed)

        r_llm = await client.post(
            "/api/v1/papers/ai-search",
            headers=headers,
            json={
                "query": "之前那篇講分散式節點壞掉還是能達成共識的",
                "history": [{"role": "user", "content": "我想找系統容錯的論文"}],
                "top_k": 5,
            },
        )
        assert r_llm.status_code == 200
        data_llm = r_llm.json()
        assert data_llm["used_llm"] is True
        assert data_llm["model_used"] == "mock/mock-chat"
        assert len(data_llm["matches"]) == 1
        assert data_llm["matches"][0]["paper_id"] == p1_id


@pytest.mark.asyncio
async def test_desk_books_crud_preserves_library_paper():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers, uid = await _register_user(client, "desk_books@example.com")

        async with db_mod.AsyncSessionLocal() as s:
            p = Paper(
                user_id=uid,
                source_type="upload_pdf",
                title="Active Reading Desk Paper",
                abstract="Paper placed on the desk without disappearing from shelves.",
                primary_discipline="Physics",
                lifecycle_stage="star",
                parse_status="ready",
            )
            s.add(p)
            await s.commit()
            await s.refresh(p)
            pid = p.id

        # Empty initially
        r_empty = await client.get("/api/v1/profile/desk-books", headers=headers)
        assert r_empty.status_code == 200
        assert r_empty.json()["paper_ids"] == []

        # Put on desk
        r_add = await client.post(f"/api/v1/profile/desk-books/{pid}", headers=headers)
        assert r_add.status_code == 200
        assert r_add.json()["paper_ids"] == [pid]

        # Library still has the paper untouched
        r_papers = await client.get("/api/v1/papers", headers=headers)
        assert r_papers.status_code == 200
        assert len(r_papers.json()) == 1
        assert r_papers.json()[0]["id"] == pid

        # Remove from desk
        r_del = await client.delete(f"/api/v1/profile/desk-books/{pid}", headers=headers)
        assert r_del.status_code == 200
        assert r_del.json()["paper_ids"] == []

        # Underlying paper is still in library!
        r_papers_after = await client.get("/api/v1/papers", headers=headers)
        assert r_papers_after.status_code == 200
        assert len(r_papers_after.json()) == 1


@pytest.mark.asyncio
async def test_move_paper_to_catalog_clears_learning_data_and_roundtrip_sets_stardust(monkeypatch):
    async def fake_embed(*args, **kwargs):
        return EmbedResult(vectors=[[0.1, 0.2, 0.3]], provider="mock", model_key="mock:emb")

    monkeypatch.setattr(model_router, "embed", fake_embed)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers, uid = await _register_user(client, "move_shelf@example.com")

        async with db_mod.AsyncSessionLocal() as s:
            p = Paper(
                user_id=uid,
                source_type="arxiv",
                external_id="arxiv:2605.99999",
                source_url="https://arxiv.org/abs/2605.99999",
                title="Thermodynamic Limits of Cellular Signaling",
                abstract="Energy-accuracy tradeoffs in biochemical sensing cascades.",
                primary_discipline="Biophysics",
                lifecycle_stage="transformed",
                parse_status="ready",
            )
            s.add(p)
            await s.commit()
            await s.refresh(p)
            pid = p.id

            s.add(
                PaperSkeleton(
                    paper_id=pid,
                    core_tension="Accuracy vs energy dissipation",
                    mechanism_pattern="Kinetic proofreading",
                )
            )
            s.add(
                PaperArtifact(
                    paper_id=pid,
                    user_id=uid,
                    layer_type="qa_note",
                    content_md="My private study note that should be cleared",
                    model_used="user",
                )
            )
            s.add(
                PaperArtifact(
                    paper_id=pid,
                    user_id=uid,
                    layer_type="macro_overview",
                    content_json={"one_line_hook": "Private macro hook"},
                    content_md="Private macro overview",
                    model_used="mock",
                )
            )
            await s.commit()

        # Put on desk & set manual shelf taxonomy override
        await client.post(f"/api/v1/profile/desk-books/{pid}", headers=headers)
        await client.put(
            "/api/v1/profile/shelf-categories",
            headers=headers,
            json={
                "categories": [
                    {"id": "completed", "name": "Finished", "color_hex": "#233c63", "keywords": [], "stages": ["transformed"], "source_types": [], "is_default": False},
                    {"id": "active", "name": "Active", "color_hex": "#6b252b", "keywords": [], "stages": ["stardust", "star"], "source_types": [], "is_default": True},
                ],
                "manual_overrides": {pid: "completed"},
            },
        )

        # Move personal library book -> Shared Exploration Pool
        r_move = await client.post(f"/api/v1/papers/{pid}/move-to-catalog", headers=headers)
        assert r_move.status_code == 200
        move_data = r_move.json()
        assert move_data["cleared_paper_id"] == pid
        cat_id = move_data["catalog_paper_id"]

        # Verify personal paper, artifacts, skeleton, desk pin, and taxonomy override are cleared
        assert (await client.get("/api/v1/papers", headers=headers)).json() == []
        assert (await client.get("/api/v1/profile/desk-books", headers=headers)).json()["paper_ids"] == []
        tax_after = (await client.get("/api/v1/profile/shelf-categories", headers=headers)).json()
        assert pid not in tax_after["manual_overrides"]

        async with db_mod.AsyncSessionLocal() as s:
            assert (
                await s.execute(select(PaperArtifact).where(PaperArtifact.paper_id == pid))
            ).scalars().all() == []
            assert (
                await s.execute(select(PaperSkeleton).where(PaperSkeleton.paper_id == pid))
            ).scalars().all() == []
            cp = (
                await s.execute(select(PublicCatalogPaper).where(PublicCatalogPaper.id == cat_id))
            ).scalar_one_or_none()
            assert cp is not None
            assert cp.title == "Thermodynamic Limits of Cellular Signaling"

        # Catalog lists it as unsaved
        r_cat = await client.get("/api/v1/discovery/catalog", headers=headers)
        assert r_cat.status_code == 200
        matched_cat = next(x for x in r_cat.json() if x["catalog_paper"]["id"] == cat_id)
        assert matched_cat["saved_paper_id"] is None

        # Now move it back from Shared Pool -> Personal Bookshelf with reset_stage=true
        r_back = await client.post(
            f"/api/v1/discovery/catalog/{cat_id}/save?reset_stage=true", headers=headers
        )
        assert r_back.status_code == 200
        new_pid = r_back.json()["saved_paper_id"]
        assert new_pid != pid

        r_papers_back = await client.get("/api/v1/papers", headers=headers)
        assert r_papers_back.status_code == 200
        assert len(r_papers_back.json()) == 1
        restored = r_papers_back.json()[0]
        assert restored["lifecycle_stage"] == "stardust"
        assert restored["macro_hook"] is None

        r_detail = await client.get(f"/api/v1/papers/{new_pid}", headers=headers)
        assert r_detail.status_code == 200
        assert r_detail.json()["artifacts"] == []
