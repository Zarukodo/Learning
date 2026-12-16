import asyncio
import io
import json
import sys
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from mcp.client.session import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import launcher
from app.core import database as db_mod
from app.core import storage as storage_mod
from app.core.database import Base, get_db
from app.core.model_router import CompletionResult, EmbedResult, model_router
from app.main import app
from app.models.discovery import PublicCatalogPaper
from app.models.mcp import McpAuditLog, McpToken, WorkspaceContext
from app.models.nebula import GraphEdge, InsightCard
from app.models.paper import Paper, PaperArtifact, PaperBlock, PaperSkeleton


@pytest_asyncio.fixture(autouse=True)
async def _setup_db(tmp_path, monkeypatch):
    test_db_path = tmp_path / "test_phase4.db"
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


def _unit_vec(bias: list[float], text: str, dim: int = 10) -> list[float]:
    vec = [0.0] * dim
    for i, b in enumerate(bias[:dim]):
        vec[i] += b
    for idx, ch in enumerate(text.lower()):
        vec[(ord(ch) + idx) % dim] += 0.05
    norm = sum(x * x for x in vec) ** 0.5 or 1.0
    return [round(x / norm, 6) for x in vec]


async def _register_user(client: AsyncClient, email: str, display_name: str) -> tuple[str, dict[str, str]]:
    res = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "password123", "display_name": display_name},
    )
    assert res.status_code in (200, 201), res.text
    token = res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    me = await client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 200, me.text
    user_id = me.json()["id"]
    await client.put(
        "/api/v1/profile/onboarding",
        headers=headers,
        json={
            "interest_domains": ["Distributed Systems", "Consensus"],
            "familiar_domains": ["Software Engineering", "Databases"],
            "familiar_background_note": "Backend architecture and event-driven systems",
            "reading_style": "intuition_first",
        },
    )
    return user_id, headers


async def _seed_user_paper(
    user_id: str,
    *,
    title: str,
    discipline: str,
    lifecycle_stage: str = "star",
    core_tension: str = "Bounded latency vs decentralized consistency under node churn",
    mechanism_pattern: str = "Local quorum gossip with adaptive backoff",
    note_text: str = "Key takeaway: use bounded jittered backoff for partition recovery.",
    bias: list[float] | None = None,
) -> str:
    b = bias or [1.0, 0.2, 0.1, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
    async with db_mod.AsyncSessionLocal() as session:
        paper = Paper(
            user_id=user_id,
            source_type="upload_pdf",
            title=title,
            abstract=f"Abstract for {title}. {core_tension}.",
            primary_discipline=discipline,
            lifecycle_stage=lifecycle_stage,
            parse_status="ready",
            domain_embedding=_unit_vec(b, f"{discipline} {title}"),
            structure_embedding=_unit_vec(b, f"{core_tension} {mechanism_pattern}"),
            domain_embedding_model="gemini:gemini-embedding-001",
            structure_embedding_model="gemini:gemini-embedding-001",
        )
        session.add(paper)
        await session.flush()

        session.add(
            PaperSkeleton(
                paper_id=paper.id,
                core_tension=core_tension,
                mechanism_pattern=mechanism_pattern,
                constraints_and_tradeoffs="Assumes bounded clock drift and local observability.",
                abstract_analogy="Like neighbors agreeing on meeting times without a central bell.",
                keywords_de_domainized=["local consensus", "adaptive backoff"],
            )
        )
        session.add(
            PaperBlock(
                paper_id=paper.id,
                block_index=0,
                block_type="paragraph",
                section_path="3. Method",
                page_number=4,
                content_md=f"{title}: {mechanism_pattern}. Detailed section text for testing.",
            )
        )
        session.add(
            PaperArtifact(
                paper_id=paper.id,
                user_id=user_id,
                layer_type="macro_overview",
                content_json={"one_line_hook": f"Hook for {title}"},
                content_md=f"Macro summary of {title}",
                model_used="test/mock",
            )
        )
        session.add(
            PaperArtifact(
                paper_id=paper.id,
                user_id=user_id,
                layer_type="qa_note",
                content_json={"note": note_text},
                content_md=note_text,
                model_used="user",
            )
        )
        await session.commit()
        return paper.id


@pytest.mark.asyncio
async def test_mcp_token_lifecycle_scopes_and_http_guards():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
        user_id, headers = await _register_user(client, "tok@example.com", "Token User")
        paper_id = await _seed_user_paper(user_id, title="Gossip Protocol Stability", discipline="Distributed Systems")

        # 1. Create token with read:library only
        res = await client.post(
            "/api/v1/mcp/tokens",
            headers=headers,
            json={"name": "ReadOnly Agent", "scopes": ["read:library"]},
        )
        assert res.status_code == 200, res.text
        body = res.json()
        plaintext = body["plaintext_token"]
        token_id = body["token"]["id"]
        assert plaintext.startswith("neb_local_")
        assert body["token"]["scopes"] == ["read:library"]

        # Verify DB stores SHA-256 hash only (never plaintext)
        async with db_mod.AsyncSessionLocal() as session:
            row = (await session.execute(select(McpToken).where(McpToken.id == token_id))).scalar_one()
            assert row.token_hash != plaintext
            assert len(row.token_hash) == 64

        # 2. HTTP /mcp missing token -> 401
        r_unauth = await client.post(
            "/mcp",
            json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
        )
        assert r_unauth.status_code == 401

        # 3. HTTP /mcp non-local Host header -> 403
        r_remote = await client.post(
            "/mcp",
            headers={"Host": "evil.example.com", "Authorization": f"Bearer {plaintext}"},
            json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
        )
        assert r_remote.status_code == 403

        # 4. Valid HTTP /mcp initialize + tools/list + tool call
        mcp_headers = {
            "Authorization": f"Bearer {plaintext}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "X-MCP-Client": "pytest-http-client",
        }
        r_init = await client.post(
            "/mcp",
            headers=mcp_headers,
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "capabilities": {},
                    "clientInfo": {"name": "pytest", "version": "1.0"},
                },
            },
        )
        assert r_init.status_code == 200, r_init.text
        assert r_init.json()["result"]["serverInfo"]["name"] == "learning-library-nebula"

        r_tools = await client.post(
            "/mcp",
            headers=mcp_headers,
            json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        )
        assert r_tools.status_code == 200
        tool_names = {t["name"] for t in r_tools.json()["result"]["tools"]}
        assert {
            "search_papers_by_problem_structure",
            "get_paper_details_and_notes",
            "consult_academic_brain",
            "save_insight_card",
            "sync_external_workspace_context",
        }.issubset(tool_names)

        # Read-only token can call get_paper_details_and_notes
        r_details = await client.post(
            "/mcp",
            headers=mcp_headers,
            json={
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "get_paper_details_and_notes",
                    "arguments": {"paper_id": paper_id, "include_blocks": True},
                },
            },
        )
        assert r_details.status_code == 200
        assert r_details.json()["result"]["isError"] is False
        assert "Gossip Protocol Stability" in r_details.json()["result"]["content"][0]["text"]

        # Read-only token is DENIED for save_insight_card & deep_consult
        r_denied_write = await client.post(
            "/mcp",
            headers=mcp_headers,
            json={
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "save_insight_card",
                    "arguments": {"title": "Blocked", "content_md": "No write scope"},
                },
            },
        )
        assert r_denied_write.status_code == 200
        assert r_denied_write.json()["result"]["isError"] is True
        assert "write:insights" in r_denied_write.json()["result"]["content"][0]["text"]

        r_denied_deep = await client.post(
            "/mcp",
            headers=mcp_headers,
            json={
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "consult_academic_brain",
                    "arguments": {
                        "project_context": "Distributed queue",
                        "question": "How to avoid split brain?",
                        "mode": "deep_consult",
                    },
                },
            },
        )
        assert r_denied_deep.status_code == 200
        assert r_denied_deep.json()["result"]["isError"] is True
        assert "consult:brain" in r_denied_deep.json()["result"]["content"][0]["text"]

        # 5. Revoke token -> subsequent /mcp calls return 401
        r_rev = await client.post(f"/api/v1/mcp/tokens/{token_id}/revoke", headers=headers)
        assert r_rev.status_code == 200
        assert r_rev.json()["revoked_at"] is not None

        r_after_rev = await client.post(
            "/mcp",
            headers=mcp_headers,
            json={"jsonrpc": "2.0", "id": 6, "method": "tools/list", "params": {}},
        )
        assert r_after_rev.status_code == 401

        # 6. Overview, self-test, & Audit feed recorded
        r_ov = await client.get("/api/v1/mcp/overview", headers=headers)
        assert r_ov.status_code == 200
        assert r_ov.json()["health"]["is_wal"] is True
        assert r_ov.json()["health"]["total_calls"] >= 3

        r_self = await client.post("/api/v1/mcp/self-test", headers=headers)
        assert r_self.status_code == 200
        self_data = r_self.json()
        assert self_data["ok"] is True
        assert self_data["wal_ok"] is True
        assert self_data["library_readable"] is True
        assert self_data["paper_count"] >= 1
        assert self_data["external_connected"] is True

        r_models = await client.get("/api/v1/settings/models?lang=zh-TW", headers=headers)
        assert r_models.status_code == 200
        assert all("phase" not in item["phase"].lower() for item in r_models.json()["advisories"])


@pytest.mark.asyncio
async def test_stdio_closed_window_and_multi_tenant_isolation(tmp_path: Path):
    db_path: Path = tmp_path / "test_phase4.db"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
        user_a_id, headers_a = await _register_user(client, "alice@example.com", "Alice")
        user_b_id, headers_b = await _register_user(client, "bob@example.com", "Bob")

        paper_a = await _seed_user_paper(user_a_id, title="Alice Paper On Raft", discipline="Distributed Systems")
        paper_b = await _seed_user_paper(user_b_id, title="Bob Secret Paper On Genetics", discipline="Biology")

        tok_res = await client.post(
            "/api/v1/mcp/tokens",
            headers=headers_a,
            json={
                "name": "Alice Stdio",
                "scopes": ["read:library", "consult:brain", "write:insights"],
            },
        )
        alice_token = tok_res.json()["plaintext_token"]

    # Spawn a real headless stdio MCP Server subprocess (app window completely closed)
    api_dir = Path(__file__).resolve().parents[1]
    env = {
        "PATH": "",
        "SYSTEMROOT": r"C:\Windows",
        "DATABASE_URL": f"sqlite+aiosqlite:///{db_path.as_posix()}",
        "STORAGE_DIR": (tmp_path / "storage").as_posix(),
        "SECRET_KEY": "stdio-test-secret",
        "NEBULA_MCP_TOKEN": alice_token,
        "ENABLE_BACKGROUND_SCHEDULER": "false",
    }
    params = StdioServerParameters(
        command=sys.executable,
        args=["-m", "app.mcp_server"],
        cwd=str(api_dir),
        env=env,
    )

    async with stdio_client(params) as (read_stream, write_stream):
        async with ClientSession(read_stream, write_stream) as session:
            init_res = await session.initialize()
            assert init_res.serverInfo.name == "learning-library-nebula"

            res_list = await session.list_resources()
            uris = {str(r.uri) for r in res_list.resources}
            assert "nebula://library/index" in uris
            assert "nebula://insights/list" in uris
            assert "nebula://taste/profile" in uris

            # Read Alice's library index -> sees ONLY Alice's paper, NEVER Bob's
            lib_res = await session.read_resource("nebula://library/index")
            lib_json = json.loads(lib_res.contents[0].text)
            titles = [p["title"] for p in lib_json["papers"]]
            assert "Alice Paper On Raft" in titles
            assert "Bob Secret Paper On Genetics" not in titles

            # Read Alice's multiscale & skeleton & neighbors & taste
            ms_res = await session.read_resource(f"nebula://paper/{paper_a}/multiscale")
            assert "Alice Paper On Raft" in ms_res.contents[0].text

            sk_res = await session.read_resource(f"nebula://paper/{paper_a}/skeleton")
            assert "Bounded latency" in sk_res.contents[0].text

            # Attempt to read Bob's paper via Alice's token -> MUST fail (not found)
            with pytest.raises(Exception):
                await session.read_resource(f"nebula://paper/{paper_b}/multiscale")

            # Attempt tool access to Bob's paper -> isError=True
            bob_tool = await session.call_tool(
                "get_paper_details_and_notes",
                {"paper_id": paper_b},
            )
            assert bob_tool.isError is True

            # Save insight card passing both Alice's and Bob's IDs -> Bob's ID is filtered out
            save_res = await session.call_tool(
                "save_insight_card",
                {
                    "title": "Alice Stdio Insight",
                    "content_md": "Derived from Raft consensus study.",
                    "source_paper_ids": [paper_a, paper_b],
                    "external_project_name": "raft-kv",
                },
            )
            assert save_res.isError is False
            saved_payload = json.loads(save_res.content[0].text)
            assert saved_payload["card"]["source_paper_ids"] == [paper_a]

            # Read insights list resource
            ins_res = await session.read_resource("nebula://insights/list")
            ins_json = json.loads(ins_res.contents[0].text)
            assert any(c["title"] == "Alice Stdio Insight" for c in ins_json["insights"])

            # Prompts work cleanly
            prompts = await session.list_prompts()
            prompt_names = {p.name for p in prompts.prompts}
            assert {"architecture_review_with_nebula", "literature_to_implementation_plan"} <= prompt_names


@pytest.mark.asyncio
async def test_sqlite_wal_concurrent_app_and_mcp(tmp_path: Path):
    db_path: Path = tmp_path / "test_phase4.db"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
        user_id, headers = await _register_user(client, "wal@example.com", "WAL User")
        paper_id = await _seed_user_paper(user_id, title="Concurrent Paper", discipline="Systems")
        tok = (
            await client.post(
                "/api/v1/mcp/tokens",
                headers=headers,
                json={"name": "WAL Client", "scopes": ["read:library", "write:insights"]},
            )
        ).json()["plaintext_token"]

        async def app_writes():
            for idx in range(6):
                r = await client.post(
                    "/api/v1/events",
                    headers=headers,
                    json={
                        "events": [
                            {"paper_id": paper_id, "event_type": "dwell_heartbeat", "payload": {"seconds": 10 + idx}}
                        ]
                    },
                )
                assert r.status_code == 202
                await asyncio.sleep(0.01)

        async def mcp_reads_and_writes():
            mcp_h = {
                "Authorization": f"Bearer {tok}",
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
            }
            for idx in range(6):
                r = await client.post(
                    "/mcp",
                    headers=mcp_h,
                    json={
                        "jsonrpc": "2.0",
                        "id": 100 + idx,
                        "method": "tools/call",
                        "params": {
                            "name": "sync_external_workspace_context",
                            "arguments": {
                                "project_name": "wal-test-proj",
                                "active_topics": ["sqlite", "wal", f"iter-{idx}"],
                                "current_challenges_md": "Parallel read/write stress",
                            },
                        },
                    },
                )
                assert r.status_code == 200
                assert r.json()["result"]["isError"] is False
                await asyncio.sleep(0.01)

        # Also run a concurrent stdio subprocess against the exact same SQLite WAL DB
        api_dir = Path(__file__).resolve().parents[1]
        env = {
            "PATH": "",
            "SYSTEMROOT": r"C:\Windows",
            "DATABASE_URL": f"sqlite+aiosqlite:///{db_path.as_posix()}",
            "STORAGE_DIR": (tmp_path / "storage").as_posix(),
            "SECRET_KEY": "wal-stdio-secret",
            "NEBULA_MCP_TOKEN": tok,
            "ENABLE_BACKGROUND_SCHEDULER": "false",
        }
        params = StdioServerParameters(
            command=sys.executable,
            args=["-m", "app.mcp_server"],
            cwd=str(api_dir),
            env=env,
        )

        async def stdio_reader():
            async with stdio_client(params) as (rs, ws):
                async with ClientSession(rs, ws) as session:
                    await session.initialize()
                    lib_res = await session.read_resource("nebula://library/index")
                    assert "Concurrent Paper" in lib_res.contents[0].text

        await asyncio.gather(app_writes(), mcp_reads_and_writes(), stdio_reader())


@pytest.mark.asyncio
async def test_consult_dual_modes_rate_limit_and_catalog_preferences(monkeypatch):
    llm_calls: list[dict] = []

    async def fake_complete(**kwargs):
        llm_calls.append(kwargs)
        return CompletionResult(
            text="### 理論對照實務\n根據《Ant Colony Quorum》建議採用局部衰減機制。\n| 方案 | 優點 |\n|---|---|\n| 局部退避 | 低延遲 |",
            provider="gemini",
            model="gemini-2.5-pro",
            input_tokens=320,
            output_tokens=180,
            latency_ms=42,
        )

    async def fake_embed(**kwargs):
        texts = kwargs.get("texts", [])
        return EmbedResult(
            vectors=[_unit_vec([1.0, 0.0, 0.0], t) for t in texts],
            provider="gemini",
            model="gemini-embedding-001",
            model_key="gemini:gemini-embedding-001",
            input_tokens=10,
            latency_ms=5,
        )

    monkeypatch.setattr(model_router, "complete", fake_complete)
    monkeypatch.setattr(model_router, "embed", fake_embed)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
        user_id, headers = await _register_user(client, "brain@example.com", "Brain User")
        p_id = await _seed_user_paper(
            user_id,
            title="Ant Colony Quorum",
            discipline="Ecology",
            core_tension="Decentralized load balancing without global clock",
            mechanism_pattern="Pheromone decay weighted routing",
            bias=[1.0, 0.1, 0.0],
        )

        # Add a PublicCatalogPaper to verify user-adjustable catalog search preference
        async with db_mod.AsyncSessionLocal() as session:
            cat = PublicCatalogPaper(
                source_type="openalex",
                external_id="oa:cat-001",
                source_url="https://openalex.org/Wcat001",
                title="Public Catalog Decentralized Market Clearing",
                authors=["E. Economist"],
                abstract="Decentralized load balancing via local price signals.",
                primary_discipline="Economics",
                pool_track="horizon",
                core_tension="Decentralized load balancing without global coordinator",
                mechanism_pattern="Local price auction",
                domain_embedding=_unit_vec([0.9, 0.2, 0.0], "Economics Market"),
                structure_embedding=_unit_vec([1.0, 0.1, 0.0], "Decentralized load balancing"),
                domain_embedding_model="gemini:gemini-embedding-001",
                structure_embedding_model="gemini:gemini-embedding-001",
            )
            session.add(cat)
            await session.commit()

        tok = (
            await client.post(
                "/api/v1/mcp/tokens",
                headers=headers,
                json={"name": "Brain Agent", "scopes": ["read:library", "consult:brain", "write:insights"]},
            )
        ).json()["plaintext_token"]
        mcp_h = {
            "Authorization": f"Bearer {tok}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }

        # 1. Default include_catalog_default=False -> catalog excluded
        r_search_default = await client.post(
            "/mcp",
            headers=mcp_h,
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "search_papers_by_problem_structure",
                    "arguments": {"problem_description": "Decentralized load balancing without global clock"},
                },
            },
        )
        s_data_1 = json.loads(r_search_default.json()["result"]["content"][0]["text"])
        assert s_data_1["include_catalog_used"] is False
        assert all(item["source"] == "personal_library" for item in s_data_1["results"])

        # 2. User turns on include_catalog_default=True -> catalog included when omitted
        r_pref_on = await client.put(
            "/api/v1/mcp/preferences",
            headers=headers,
            json={
                "allow_catalog_search": True,
                "include_catalog_default": True,
                "default_consult_mode": "retrieval_only",
                "max_deep_consult_per_minute": 1,
                "max_calls_per_minute": 60,
                "max_context_chars": 24000,
            },
        )
        assert r_pref_on.status_code == 200
        assert r_pref_on.json()["preferences"]["include_catalog_default"] is True

        r_search_cat = await client.post(
            "/mcp",
            headers=mcp_h,
            json={
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {
                    "name": "search_papers_by_problem_structure",
                    "arguments": {"problem_description": "Decentralized load balancing"},
                },
            },
        )
        s_data_2 = json.loads(r_search_cat.json()["result"]["content"][0]["text"])
        assert s_data_2["include_catalog_used"] is True
        assert any(item["source"] == "public_catalog" for item in s_data_2["results"])

        # 3. User disables allow_catalog_search=False -> blocked even when include_catalog=True
        await client.put(
            "/api/v1/mcp/preferences",
            headers=headers,
            json={
                "allow_catalog_search": False,
                "include_catalog_default": True,
                "default_consult_mode": "retrieval_only",
                "max_deep_consult_per_minute": 1,
                "max_calls_per_minute": 60,
                "max_context_chars": 24000,
            },
        )
        r_search_blocked = await client.post(
            "/mcp",
            headers=mcp_h,
            json={
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "search_papers_by_problem_structure",
                    "arguments": {"problem_description": "Decentralized load balancing", "include_catalog": True},
                },
            },
        )
        s_data_3 = json.loads(r_search_blocked.json()["result"]["content"][0]["text"])
        assert s_data_3["include_catalog_used"] is False
        assert all(item["source"] == "personal_library" for item in s_data_3["results"])

        # 4. consult_academic_brain retrieval_only -> 0 LLM calls
        llm_calls.clear()
        r_ret = await client.post(
            "/mcp",
            headers=mcp_h,
            json={
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "consult_academic_brain",
                    "arguments": {
                        "project_context": "Microservice router",
                        "question": "How to route without central coordinator?",
                        "referenced_paper_ids": [p_id],
                        "mode": "retrieval_only",
                    },
                },
            },
        )
        ret_data = json.loads(r_ret.json()["result"]["content"][0]["text"])
        assert ret_data["mode"] == "retrieval_only"
        assert ret_data["tokens_used"] == 0
        assert len(llm_calls) == 0
        assert ret_data["evidence_packs"][0]["title"] == "Ant Colony Quorum"

        # 5. consult_academic_brain deep_consult -> calls academic_brain_mcp & logs tokens
        r_deep = await client.post(
            "/mcp",
            headers=mcp_h,
            json={
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "consult_academic_brain",
                    "arguments": {
                        "project_context": "Microservice router",
                        "question": "How to route without central coordinator?",
                        "referenced_paper_ids": [p_id],
                        "mode": "deep_consult",
                    },
                },
            },
        )
        deep_data = json.loads(r_deep.json()["result"]["content"][0]["text"])
        assert deep_data["mode"] == "deep_consult"
        assert deep_data["tokens_used"] == 500
        assert len(llm_calls) == 1
        assert llm_calls[0]["task_type"] == "academic_brain_mcp"
        assert "Ant Colony Quorum" in deep_data["advice_md"]

        # 6. Rate limit enforcement: 2nd deep_consult within 60s exceeds max_deep_consult_per_minute=1
        r_rate_limited = await client.post(
            "/mcp",
            headers=mcp_h,
            json={
                "jsonrpc": "2.0",
                "id": 6,
                "method": "tools/call",
                "params": {
                    "name": "consult_academic_brain",
                    "arguments": {
                        "project_context": "Microservice router",
                        "question": "Second call",
                        "mode": "deep_consult",
                    },
                },
            },
        )
        assert r_rate_limited.json()["result"]["isError"] is True
        assert "rate limit" in r_rate_limited.json()["result"]["content"][0]["text"].lower()

        # Verify audit logs recorded status=rate_limited & tokens_used=500
        logs_res = await client.get("/api/v1/mcp/audit-logs", headers=headers)
        assert logs_res.status_code == 200
        logs = logs_res.json()["logs"]
        assert any(l["status"] == "rate_limited" for l in logs)
        assert any(l["tokens_used"] == 500 and l["referenced_papers"] for l in logs)


@pytest.mark.asyncio
async def test_writeback_nebula_export_and_workspace_context_awareness(monkeypatch):
    captured_prompts: list[str] = []

    async def fake_complete(**kwargs):
        captured_prompts.append(kwargs.get("prompt", ""))
        sys_p = kwargs.get("system_prompt", "")
        if "one_line_hook" in str(kwargs.get("response_schema", "")) or "MacroOverviewSchema" in str(kwargs.get("response_schema", "")) or "白話總覽" in kwargs.get("prompt", ""):
            return CompletionResult(
                text=json.dumps(
                    {
                        "one_line_hook": "Pheromone decay balances distributed traffic",
                        "pain_point_story": "Avoid hotspot bottlenecks",
                        "core_trick": "Exponential decay weights",
                        "familiar_analogy": "Like adaptive microservice routing",
                        "mermaid_diagram": 'flowchart LR\n  A["Node"] --> B["Decay"]',
                        "worth_deep_reading_for": "Backend engineers",
                        "detected_discipline": "Distributed Systems",
                    },
                    ensure_ascii=False,
                ),
                provider="gemini",
                model="gemini-3.8-flash",
            )
        if "catalog_id=" in kwargs.get("prompt", ""):
            import re as _re

            cids = _re.findall(r"catalog_id=([^\s|]+)", kwargs.get("prompt", ""))
            return CompletionResult(
                text=json.dumps(
                    {
                        "items": [
                            {
                                "catalog_id": cid,
                                "is_valid_match": True,
                                "bridge_label": "Bridge",
                                "common_tension": "Congestion control",
                                "new_perspective": "Decay weights",
                                "core_breakthrough": "Adaptive queue",
                                "matched_paper_title": "Paper",
                            }
                            for cid in cids
                        ]
                    },
                    ensure_ascii=False,
                ),
                provider="gemini",
                model="gemini-3.8-flash",
            )
        return CompletionResult(text="{}", provider="gemini", model="gemini-3.8-flash")

    async def fake_embed(**kwargs):
        texts = kwargs.get("texts", [])
        return EmbedResult(
            vectors=[_unit_vec([0.5, 0.5, 0.1], t) for t in texts],
            provider="gemini",
            model="gemini-embedding-001",
            model_key="gemini:gemini-embedding-001",
        )

    monkeypatch.setattr(model_router, "complete", fake_complete)
    monkeypatch.setattr(model_router, "embed", fake_embed)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
        user_id, headers = await _register_user(client, "ws@example.com", "Workspace User")
        p_id = await _seed_user_paper(user_id, title="Adaptive Mesh Routing", discipline="Networks")

        tok = (
            await client.post(
                "/api/v1/mcp/tokens",
                headers=headers,
                json={"name": "Workspace Agent", "scopes": ["read:library", "write:insights"]},
            )
        ).json()["plaintext_token"]
        mcp_h = {
            "Authorization": f"Bearer {tok}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }

        # 1. save_insight_card -> appears in /api/v1/nebula/graph & /api/v1/export/markdown
        r_save = await client.post(
            "/mcp",
            headers=mcp_h,
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "save_insight_card",
                    "arguments": {
                        "title": "Mesh Decay Gateway Design",
                        "content_md": "Apply pheromone decay to avoid hot shards.",
                        "source_paper_ids": [p_id],
                        "external_project_name": "edge-gateway",
                    },
                },
            },
        )
        assert r_save.json()["result"]["isError"] is False

        r_graph = await client.get("/api/v1/nebula?view_mode=domain", headers=headers)
        assert r_graph.status_code == 200
        graph = r_graph.json()
        assert any(n["node_type"] == "insight_card" and n["title"] == "Mesh Decay Gateway Design" for n in graph["nodes"])
        assert any(e["relation_type"] == "collided_from" and e["target_node_id"] == p_id for e in graph["edges"])

        r_zip = await client.get("/api/v1/export/markdown", headers=headers)
        assert r_zip.status_code == 200
        with zipfile.ZipFile(io.BytesIO(r_zip.content)) as zf:
            names = zf.namelist()
            assert any(n.startswith("insights/") and n.endswith(".md") for n in names)

        # 2. sync_external_workspace_context -> injected into Phase 1 macro & Phase 2 discovery
        r_sync = await client.post(
            "/mcp",
            headers=mcp_h,
            json={
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {
                    "name": "sync_external_workspace_context",
                    "arguments": {
                        "project_name": "edge-gateway-v2",
                        "active_topics": ["backpressure", "rate-limiting"],
                        "current_challenges_md": "Prevent cascading retry storms in edge gateway",
                        "is_active": True,
                    },
                },
            },
        )
        assert r_sync.json()["result"]["isError"] is False

        r_ws_list = await client.get("/api/v1/mcp/workspace-contexts", headers=headers)
        assert r_ws_list.status_code == 200
        ctx_id = r_ws_list.json()["contexts"][0]["id"]

        # Trigger Phase 1 macro generation -> prompt contains synced workspace project & challenge
        captured_prompts.clear()
        r_macro = await client.post(f"/api/v1/papers/{p_id}/macro?force=true", headers=headers)
        assert r_macro.status_code == 200
        assert any("edge-gateway-v2" in p and "retry storms" in p for p in captured_prompts)

        # Seed a catalog paper and trigger Phase 2 discovery -> rerank prompt contains synced workspace
        async with db_mod.AsyncSessionLocal() as session:
            session.add(
                PublicCatalogPaper(
                    source_type="openalex",
                    external_id="oa:ws-001",
                    source_url="https://openalex.org/Wws001",
                    title="Retry Storm Backpressure Control",
                    authors=["A. Researcher"],
                    abstract="Preventing cascading retry storms with adaptive backpressure.",
                    primary_discipline="Networks",
                    pool_track="core",
                    core_tension="Retry storms under overload",
                    mechanism_pattern="Token bucket backpressure",
                    domain_embedding=_unit_vec([0.5, 0.5, 0.1], "Networks"),
                    structure_embedding=_unit_vec([0.5, 0.5, 0.1], "Retry storms"),
                    domain_embedding_model="gemini:gemini-embedding-001",
                    structure_embedding_model="gemini:gemini-embedding-001",
                )
            )
            await session.commit()

        captured_prompts.clear()
        r_disc = await client.post("/api/v1/discovery/refresh", headers=headers)
        assert r_disc.status_code == 200
        assert any("edge-gateway-v2" in p for p in captured_prompts)

        # Pause & clear workspace context via UI management endpoints
        r_pause = await client.patch(
            f"/api/v1/mcp/workspace-contexts/{ctx_id}",
            headers=headers,
            json={"is_active": False},
        )
        assert r_pause.status_code == 200
        assert r_pause.json()["is_active"] is False

        r_clear = await client.delete("/api/v1/mcp/workspace-contexts", headers=headers)
        assert r_clear.status_code == 200
        assert r_clear.json()["cleared"] == 1


def test_launcher_mcp_flag_routes_without_server(tmp_path: Path, monkeypatch):
    called: list[tuple[Path, str | None]] = []

    monkeypatch.setattr(launcher, "_resolve_app_dir", lambda: tmp_path)
    monkeypatch.setattr(
        launcher,
        "_run_mcp_stdio_mode",
        lambda app_dir, token: called.append((app_dir, token)) or 0,
    )
    monkeypatch.setattr(
        launcher,
        "_configure_output_streams",
        lambda _dir: (_ for _ in ()).throw(AssertionError("Must not touch stdout in --mcp mode")),
    )
    monkeypatch.setattr(sys, "argv", ["LearningLibrary.exe", "--mcp", "--token", "neb_local_abc123"])

    launcher.main()
    assert called == [(tmp_path, "neb_local_abc123")]
