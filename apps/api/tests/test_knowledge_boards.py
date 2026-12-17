import json
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core import database as db_mod
from app.core import storage as storage_mod
from app.core.database import Base, get_db
from app.main import app
from app.mcp_server import create_mcp_server, current_client_name, current_principal, current_transport
from app.models.nebula import InsightCard
from app.models.paper import Paper, PaperArtifact, PaperBlock, PaperSkeleton
from app.services.mcp import authenticate_mcp_token


@pytest_asyncio.fixture(autouse=True)
async def _setup_db(tmp_path, monkeypatch):
    test_db_path = tmp_path / "test_boards.db"
    test_engine = create_async_engine(
        f"sqlite+aiosqlite:///{test_db_path.as_posix()}",
        connect_args={"check_same_thread": False, "timeout": 30},
    )

    @event.listens_for(test_engine.sync_engine, "connect")
    def _set_wal(dbapi_connection, _conn_record):
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.execute("PRAGMA busy_timeout=15000")
        finally:
            cursor.close()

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

    yield test_db_path

    app.dependency_overrides.clear()
    await test_engine.dispose()


async def _register_user(client: AsyncClient, email: str, display_name: str) -> tuple[str, dict[str, str]]:
    res = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "password123", "display_name": display_name},
    )
    assert res.status_code in (200, 201), res.text
    token = res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    me = await client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 200
    user_id = me.json()["id"]
    await client.put(
        "/api/v1/profile/onboarding",
        headers=headers,
        json={
            "interest_domains": ["Cognitive Science", "Learning Systems"],
            "familiar_domains": ["Education", "Gardening"],
            "familiar_background_note": "Analogies from teaching and botany",
            "reading_style": "intuition_first",
        },
    )
    return user_id, headers


async def _seed_paper(
    user_id: str,
    *,
    title: str,
    discipline: str,
    core_tension: str,
    mechanism_pattern: str,
    note_text: str,
) -> str:
    async with db_mod.AsyncSessionLocal() as session:
        p = Paper(
            user_id=user_id,
            source_type="upload_pdf",
            title=title,
            abstract=f"{title}: {core_tension}",
            primary_discipline=discipline,
            lifecycle_stage="star",
            parse_status="ready",
        )
        session.add(p)
        await session.flush()
        session.add(
            PaperSkeleton(
                paper_id=p.id,
                core_tension=core_tension,
                mechanism_pattern=mechanism_pattern,
                constraints_and_tradeoffs="Requires longitudinal follow-up and clear baseline control.",
                abstract_analogy="Like pruning branches so roots can focus nutrients.",
                keywords_de_domainized=["spacing", "retrieval", "pruning"],
            )
        )
        session.add(
            PaperBlock(
                paper_id=p.id,
                block_index=0,
                block_type="paragraph",
                section_path="2. Experiment",
                page_number=3,
                content_md=f"{title} experimental protocol details.",
            )
        )
        session.add(
            PaperArtifact(
                paper_id=p.id,
                user_id=user_id,
                layer_type="macro_overview",
                content_json={"one_line_hook": f"Hook for {title}"},
                content_md=f"Overview of {title}",
                model_used="test",
            )
        )
        session.add(
            PaperArtifact(
                paper_id=p.id,
                user_id=user_id,
                layer_type="qa_note",
                content_json={"note": note_text},
                content_md=note_text,
                model_used="user",
            )
        )
        await session.commit()
        return p.id


@pytest.mark.asyncio
async def test_board_crud_stances_lenses_and_isolation():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        alice_id, alice_headers = await _register_user(client, "alice@test.dev", "Alice")
        bob_id, bob_headers = await _register_user(client, "bob@test.dev", "Bob")

        p1 = await _seed_paper(
            alice_id,
            title="Spaced Retrieval Effects",
            discipline="Cognitive Psychology",
            core_tension="Immediate fluency vs durable retention",
            mechanism_pattern="Expanding retrieval intervals",
            note_text="My personal note: delay interval beats massed cramming.",
        )
        p2 = await _seed_paper(
            alice_id,
            title="Limits of Desirable Difficulties",
            discipline="Educational Psychology",
            core_tension="Challenge overload vs productive struggle",
            mechanism_pattern="Cognitive load ceiling guardrails",
            note_text="Watch out for novice overload.",
        )
        p3 = await _seed_paper(
            alice_id,
            title="Mycorrhizal Nutrient Sharing",
            discipline="Forest Ecology",
            core_tension="Resource scarcity vs network resilience",
            mechanism_pattern="Decentralized underground resource routing",
            note_text="Interesting forest analogy.",
        )
        p4 = await _seed_paper(
            alice_id,
            title="Active Recall in Medical Training",
            discipline="Medical Education",
            core_tension="Time cost vs clinical recall accuracy",
            mechanism_pattern="Low-stakes micro-quizzes",
            note_text="Only note matters here.",
        )

        # Create board from template
        tpl_res = await client.get("/api/v1/boards/templates", headers=alice_headers)
        assert tpl_res.status_code == 200
        assert len(tpl_res.json()["templates"]) == 4

        b_res = await client.post(
            "/api/v1/boards",
            headers=alice_headers,
            json={"title": "Thesis Ch3", "template_type": "literature_review"},
        )
        assert b_res.status_code == 200
        board = b_res.json()
        assert board["is_active"] is True
        assert board["briefing_lens"] == "academic"
        board_id = board["id"]

        # Bob cannot read Alice's board
        bob_get = await client.get(f"/api/v1/boards/{board_id}", headers=bob_headers)
        assert bob_get.status_code == 404

        # Pin items with all 4 stances + mute test
        it1 = (
            await client.post(
                f"/api/v1/boards/{board_id}/items",
                headers=alice_headers,
                json={"item_type": "paper", "ref_id": p1, "stance": "must_follow", "user_note": "Primary baseline"},
            )
        ).json()
        it2 = (
            await client.post(
                f"/api/v1/boards/{board_id}/items",
                headers=alice_headers,
                json={"item_type": "paper", "ref_id": p2, "stance": "devils_advocate"},
            )
        ).json()
        it3 = (
            await client.post(
                f"/api/v1/boards/{board_id}/items",
                headers=alice_headers,
                json={"item_type": "paper", "ref_id": p3, "stance": "analogy_only"},
            )
        ).json()
        it4 = (
            await client.post(
                f"/api/v1/boards/{board_id}/items",
                headers=alice_headers,
                json={"item_type": "paper", "ref_id": p4, "stance": "notes_only"},
            )
        ).json()

        # Draw a link between card 1 and card 2
        await client.patch(
            f"/api/v1/boards/{board_id}",
            headers=alice_headers,
            json={
                "links": [
                    {"source_item_id": it2["id"], "target_item_id": it1["id"], "relation": "contradicts"}
                ]
            },
        )

        # Compile academic briefing
        br_acad = (
            await client.get(f"/api/v1/boards/{board_id}/briefing", headers=alice_headers)
        ).json()
        assert br_acad["included_count"] == 4
        assert "嚴謹學術視角" in br_acad["briefing_md"]
        assert "Primary baseline" in br_acad["briefing_md"]
        assert "Like pruning branches" in br_acad["briefing_md"]  # analogy_only skeleton
        assert "Only note matters here." in br_acad["briefing_md"]
        assert "Hook for Active Recall in Medical Training" not in br_acad["briefing_md"]  # notes_only hides overview

        # Switch to plain lens & mute one card
        await client.patch(
            f"/api/v1/boards/{board_id}",
            headers=alice_headers,
            json={"briefing_lens": "plain"},
        )
        await client.patch(
            f"/api/v1/boards/{board_id}/items/{it3['id']}",
            headers=alice_headers,
            json={"included_in_briefing": False},
        )
        br_plain = (
            await client.get(f"/api/v1/boards/{board_id}/briefing", headers=alice_headers)
        ).json()
        assert br_plain["included_count"] == 3
        assert br_plain["excluded_count"] == 1
        assert "白話共學視角" in br_plain["briefing_md"]
        assert "Education" in br_plain["briefing_md"]

        # Delete item
        del_res = await client.delete(
            f"/api/v1/boards/{board_id}/items/{it4['id']}",
            headers=alice_headers,
        )
        assert del_res.status_code == 200
        assert del_res.json()["ok"] is True


@pytest.mark.asyncio
async def test_standby_librarian_inbox_and_mcp_active_board_scope():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        alice_id, alice_headers = await _register_user(client, "alice2@test.dev", "Alice2")
        p1 = await _seed_paper(
            alice_id,
            title="Active Board Core Paper",
            discipline="Systems",
            core_tension="Latency vs consistency",
            mechanism_pattern="Bounded lease quorum",
            note_text="Core paper on board.",
        )
        p2 = await _seed_paper(
            alice_id,
            title="Active Board Secondary Paper",
            discipline="Systems",
            core_tension="Throughput vs tail latency",
            mechanism_pattern="Batching window control",
            note_text="Second paper on board.",
        )
        p_extra = await _seed_paper(
            alice_id,
            title="Off-Board Supplement Paper",
            discipline="Biology",
            core_tension="Swarm consensus under noise",
            mechanism_pattern="Quorum sensing threshold",
            note_text="Waiting in library.",
        )

        # Create active board with p1 & p2 (both must_follow, missing devils_advocate)
        b = (
            await client.post(
                "/api/v1/boards",
                headers=alice_headers,
                json={"title": "Focused Board", "template_type": "perspective_clash"},
            )
        ).json()
        board_id = b["id"]
        await client.post(
            f"/api/v1/boards/{board_id}/items",
            headers=alice_headers,
            json={"item_type": "paper", "ref_id": p1, "stance": "must_follow"},
        )
        await client.post(
            f"/api/v1/boards/{board_id}/items",
            headers=alice_headers,
            json={"item_type": "paper", "ref_id": p2, "stance": "must_follow"},
        )

        # Standby librarian: audit + suggest supplements + chat fallback
        audit = (
            await client.post(f"/api/v1/boards/{board_id}/librarian/audit", headers=alice_headers)
        ).json()
        assert any("反方檢核" in c["title"] for c in audit["checks"])

        sug = (
            await client.post(
                f"/api/v1/boards/{board_id}/librarian/suggest",
                headers=alice_headers,
                json={"query": "consensus quorum", "top_k": 3},
            )
        ).json()
        assert any(s["paper_id"] == p_extra for s in sug["suggestions"])

        chat_res = (
            await client.post(
                "/api/v1/boards/librarian/chat",
                headers=alice_headers,
                json={"board_id": board_id, "message": "這張白板還缺什麼？"},
            )
        ).json()
        assert chat_res["used_fallback"] is True
        assert chat_res["reply"]

        # Create MCP token & test MCP active-board resources/tools
        tok_res = await client.post(
            "/api/v1/mcp/tokens",
            headers=alice_headers,
            json={"name": "Board Test Client", "scopes": ["read:library", "write:insights"]},
        )
        assert tok_res.status_code == 200
        plaintext_tok = tok_res.json()["plaintext_token"]

        async with db_mod.AsyncSessionLocal() as db:
            principal = await authenticate_mcp_token(db, plaintext_tok)

        server = create_mcp_server()
        t_tok = current_principal.set(principal)
        t_tr = current_transport.set("stdio")
        t_cl = current_client_name.set("pytest")
        try:
            # 1. Read active board resource
            read_handler = server.request_handlers[
                __import__("mcp.types", fromlist=["ReadResourceRequest"]).ReadResourceRequest
            ]
            # Call underlying service functions directly via MCP server handlers or brain_service
            from app.services.mcp import (
                get_active_board_guide,
                request_librarian_supplement_via_mcp,
                search_papers_by_problem_structure,
                submit_to_return_inbox_via_mcp,
            )

            async with db_mod.AsyncSessionLocal() as db:
                guide = await get_active_board_guide(db, alice_id)
                assert guide["has_active_board"] is True
                assert guide["title"] == "Focused Board"

                # Scoped search returns ONLY p1 (active board), NOT p_extra
                scoped = await search_papers_by_problem_structure(
                    db,
                    alice_id,
                    problem_description="consensus quorum latency",
                    include_catalog=False,
                    scope="auto",
                )
                assert scoped["scope_used"] == "active_board"
                scoped_ids = {r["paper_id"] for r in scoped["results"]}
                assert scoped_ids == {p1, p2}

                # Request librarian supplement searches full library & stages into inbox
                sup_mcp = await request_librarian_supplement_via_mcp(
                    db,
                    alice_id,
                    gap_description="consensus quorum sensing",
                    top_k=2,
                    save_to_inbox=True,
                    can_write=True,
                )
                assert any(c["paper_id"] == p_extra for c in sup_mcp["candidates"])
                assert len(sup_mcp["staged_to_inbox_ids"]) >= 1

                # Submit insight draft into return inbox (not directly written to InsightCard)
                inbox_entry = await submit_to_return_inbox_via_mcp(
                    db,
                    alice_id,
                    title="Lease + Quorum Analogy Draft",
                    content_md="Combine bounded lease with biological quorum threshold.",
                    source_paper_ids=[p1],
                    source_agent="claude-test",
                )
                assert inbox_entry["status"] == "pending"

                cards_before = (
                    await db.execute(select(InsightCard).where(InsightCard.user_id == alice_id))
                ).scalars().all()
                assert len(cards_before) == 0
        finally:
            current_principal.reset(t_tok)
            current_transport.reset(t_tr)
            current_client_name.reset(t_cl)

        # User approves inbox draft into Nebula InsightCard
        inbox_list = (
            await client.get(f"/api/v1/boards/inbox?board_id={board_id}&status=pending", headers=alice_headers)
        ).json()["items"]
        draft = next(i for i in inbox_list if i["title"] == "Lease + Quorum Analogy Draft")
        approve_res = await client.post(
            f"/api/v1/boards/inbox/{draft['id']}/review",
            headers=alice_headers,
            json={"action": "approve_to_nebula"},
        )
        assert approve_res.status_code == 200
        assert approve_res.json()["created_insight_card_id"]

        # Also test librarian triage endpoint
        triage = (
            await client.post(
                f"/api/v1/boards/librarian/triage?board_id={board_id}",
                headers=alice_headers,
            )
        ).json()
        assert triage["pending_count"] >= 1

        # Approve staged supplement suggestion onto board
        sup_inbox = next(
            i for i in inbox_list if i["entry_type"] == "supplement_suggestion" and i["suggested_paper_id"] == p_extra
        )
        app_board_res = await client.post(
            f"/api/v1/boards/inbox/{sup_inbox['id']}/review",
            headers=alice_headers,
            json={"action": "approve_to_board"},
        )
        assert app_board_res.status_code == 200
        assert app_board_res.json()["added_board_item"]["ref_id"] == p_extra

        # Create & approve_to_paper_note + create & dismiss
        note_inbox = (
            await client.post(
                "/api/v1/boards/inbox",
                headers=alice_headers,
                json={
                    "board_id": board_id,
                    "entry_type": "paper_note",
                    "title": "Follow-up Question",
                    "content_md": "Verify bounded lease jitter assumptions.",
                    "source_paper_ids": [p1],
                },
            )
        ).json()
        app_note_res = await client.post(
            f"/api/v1/boards/inbox/{note_inbox['id']}/review",
            headers=alice_headers,
            json={"action": "approve_to_paper_note"},
        )
        assert app_note_res.status_code == 200
        assert app_note_res.json()["created_artifact_id"]

        dismiss_inbox = (
            await client.post(
                "/api/v1/boards/inbox",
                headers=alice_headers,
                json={"board_id": board_id, "title": "Skip Me", "content_md": "Noise"},
            )
        ).json()
        dis_res = await client.post(
            f"/api/v1/boards/inbox/{dismiss_inbox['id']}/review",
            headers=alice_headers,
            json={"action": "dismiss"},
        )
        assert dis_res.status_code == 200
        assert dis_res.json()["inbox_item"]["status"] == "dismissed"
