import io
import json
import zipfile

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
from app.models.nebula import GraphEdge, InsightCard, NebulaCluster
from app.models.paper import Paper, PaperBlock, PaperSkeleton


@pytest_asyncio.fixture(autouse=True)
async def _setup_db(tmp_path, monkeypatch):
    test_db_path = tmp_path / "test_phase3.db"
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


def _unit_vec(bias: list[float], text: str, dim: int = 10) -> list[float]:
    vec = [0.0] * dim
    for i, b in enumerate(bias[:dim]):
        vec[i] += b
    for idx, ch in enumerate(text.lower()):
        vec[(ord(ch) + idx) % dim] += 0.05
    norm = sum(x * x for x in vec) ** 0.5 or 1.0
    return [round(x / norm, 6) for x in vec]


def _install_phase3_mocks(monkeypatch):
    async def fake_complete(**kwargs):
        prompt = kwargs.get("prompt", "")
        sys_prompt = kwargs.get("system_prompt", "")

        if "cluster_index=" in prompt:
            import re as _re

            cids = [int(x) for x in _re.findall(r"cluster_index=(\d+)", prompt)]
            names = ["分散式容錯", "生物自組織", "賽局機制設計", "神經網路控制", "統計物理轉移"]
            payload = {
                "clusters": [
                    {"cluster_index": cid, "label": names[cid % len(names)]}
                    for cid in cids
                ]
            }
            text = json.dumps(payload, ensure_ascii=False)
        elif "pair_index=" in prompt:
            import re as _re

            pids = [int(x) for x in _re.findall(r"pair_index=(\d+)", prompt)]
            rels = ["isomorphic_to", "improves", "inherits", "contradicts"]
            payload = {
                "items": [
                    {
                        "pair_index": pid,
                        "is_relevant": True,
                        "relation_type": rels[pid % len(rels)],
                        "weight": 0.89,
                        "explanation_md": "此段落提出的局部衰減權重機制，與歷史論文的無中心協調思路高度相通，並補強了延遲容忍假設。",
                    }
                    for pid in pids[:3]
                ]
            }
            text = json.dumps(payload, ensure_ascii=False)
        elif "Step 4" in sys_prompt or "延伸研究問題清單" in sys_prompt or "converge" in prompt.lower() or "子研究問題" in prompt:
            payload = {
                "suggested_title": "生物費洛蒙衰減權重導入無中心微服務負載均衡",
                "synthesis_takeaway": "透過局部訊號衰減取代全局健康檢查表，可在高斷線拓樸下降低 40% 同步開銷，同時需引入上界鎖定避免振盪。",
                "conflicts_summary": [
                    "高突發流量下費洛蒙揮發率過慢會導致路由過時",
                    "微服務異質容量違反生物同質工蟻假設",
                ],
                "questions": [
                    {
                        "title": "自適應衰減率與突發流量的穩定邊界",
                        "hypothesis": "將 TTL 衰減率耦合到局部排隊延遲二階導數，可在突發流量切換時避免路由振盪。",
                        "metrics_and_baseline": "P99 尾延遲與控制訊息開銷，對照靜態 Round-Robin 與 Envoy Least-Request。",
                        "pilot_direction": "在 20 節點離散事件模擬器中對比固定與自適應衰減率的收斂速度。",
                    },
                    {
                        "title": "異質節點容量加權之局部選擇機率正規化",
                        "hypothesis": "以節點即時 CPU 餘裕修正局部路徑吸引力 η，可防止慢節點發生飢餓或雪崩。",
                        "metrics_and_baseline": "吞吐量均衡度（Jain Fairness Index）與雪崩恢復時間。",
                        "pilot_direction": "於 3 種混合規格容器中壓測局部加權探索機制的負載均衡性。",
                    },
                ],
            }
            text = json.dumps(payload, ensure_ascii=False)
        elif kwargs.get("task_type") == "skeleton_extract":
            payload = {
                "core_tension": "異質節點在缺乏全局協調者與穩定拓樸時，仍需達成即時資源分配",
                "mechanism_pattern": "透過局部訊號正回饋與時間衰減進行去中心化調度",
                "constraints_and_tradeoffs": "犧牲全域即時最優解，換取網路分割與節點失效下的高韌性",
                "abstract_analogy": "節點依照環境留下的短效線索動態分流，不需要中央調度中心。",
                "keywords_de_domainized": ["局部回饋", "去中心化", "容錯韌性"],
            }
            text = json.dumps(payload, ensure_ascii=False)
        else:
            text = json.dumps({"ok": True})

        return CompletionResult(
            text=text,
            provider="gemini",
            model="gemini-2.5-pro",
            input_tokens=120,
            output_tokens=90,
            latency_ms=45,
        )

    async def fake_stream_complete(**kwargs):
        sys_prompt = kwargs.get("system_prompt", "")
        if "Step 1" in sys_prompt:
            yield "### 核心張力對比\n- 論文 A 依賴局部環境衰減訊號；"
            yield "論文 B 需要處理高頻突發排隊瓶頸。"
        elif "Step 2" in sys_prompt:
            yield "### 元件嫁接設計\n以 A 的局部權重衰減表取代 B 的全域狀態廣播模組。"
        elif "Step 3" in sys_prompt or "審稿人" in sys_prompt:
            yield "### 審稿人衝突警示\n1. **同質假設失效**：B 的異質節點會造成慢節點擁塞；\n2. **解法**：引入節點容量正規化因子與最小 TTL 下限。"
        else:
            yield "綜合推演完成。"

    async def fake_embed(**kwargs):
        texts = kwargs.get("texts", [])
        embed_type = kwargs.get("embed_type", "embedding_domain")
        vectors = []
        for t in texts:
            low = t.lower()
            if embed_type == "embedding_structure":
                if "pheromone" in low or "queue" in low or "local" in low:
                    vectors.append(_unit_vec([1.0, 0.8, 0.0], t))
                else:
                    vectors.append(_unit_vec([0.0, 0.1, 1.0], t))
            else:
                if "ecology" in low or "ant" in low:
                    vectors.append(_unit_vec([1.0, 0.0, 0.0], t))
                elif "econom" in low or "auction" in low:
                    vectors.append(_unit_vec([0.0, 1.0, 0.0], t))
                else:
                    vectors.append(_unit_vec([0.0, 0.0, 1.0], t))
        return EmbedResult(
            vectors=vectors,
            provider="gemini",
            model="gemini-embedding-001",
            model_key="gemini:gemini-embedding-001",
            input_tokens=len(texts) * 15,
            latency_ms=20,
        )

    monkeypatch.setattr(model_router, "complete", fake_complete)
    monkeypatch.setattr(model_router, "stream_complete", fake_stream_complete)
    monkeypatch.setattr(model_router, "embed", fake_embed)


@pytest.mark.asyncio
async def test_phase3_nebula_umap_stability_anchors_collision_and_vault(monkeypatch):
    _install_phase3_mocks(monkeypatch)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Register User A and User B
        r_a = await client.post(
            "/api/v1/auth/register",
            json={"email": "nebula_a@example.com", "password": "password123", "display_name": "Alice"},
        )
        assert r_a.status_code == 201
        headers_a = {"Authorization": f"Bearer {r_a.json()['access_token']}"}
        me_a = await client.get("/api/v1/auth/me", headers=headers_a)
        user_a_id = me_a.json()["id"]

        r_b = await client.post(
            "/api/v1/auth/register",
            json={"email": "nebula_b@example.com", "password": "password123", "display_name": "Bob"},
        )
        headers_b = {"Authorization": f"Bearer {r_b.json()['access_token']}"}

        # 2. Seed 16 cross-disciplinary papers for User A (>= 15 threshold for UMAP + HDBSCAN/KMeans)
        disciplines = [
            ("Distributed Systems", [1.0, 0.0, 0.0, 0.0], [1.0, 0.9, 0.0, 0.0]),
            ("Ecology", [0.0, 1.0, 0.0, 0.0], [0.95, 0.85, 0.0, 0.0]),
            ("Economics", [0.0, 0.0, 1.0, 0.0], [0.0, 0.1, 1.0, 0.8]),
            ("Physics", [0.0, 0.0, 0.0, 1.0], [0.0, 0.0, 0.9, 0.9]),
        ]
        seeded_ids: list[str] = []
        async with db_mod.AsyncSessionLocal() as s:
            for i in range(16):
                disc, dom_bias, str_bias = disciplines[i % len(disciplines)]
                pid = f"paper-seed-{i:02d}"
                stage = "transformed" if i == 0 else ("star" if i == 1 else "stardust")
                p = Paper(
                    id=pid,
                    user_id=user_a_id,
                    source_type="upload_md",
                    title=f"{disc} Mechanism Study #{i}",
                    abstract=f"Study #{i} on {disc} covering local feedback control, pheromone decay, and decentralized queue routing.",
                    primary_discipline=disc,
                    lifecycle_stage=stage,
                    parse_status="ready",
                    domain_embedding=_unit_vec(dom_bias, f"dom_{i}_{disc}", dim=10),
                    structure_embedding=_unit_vec(str_bias, f"str_{i}_{disc}", dim=10),
                    domain_embedding_model="gemini:gemini-embedding-001",
                    structure_embedding_model="gemini:gemini-embedding-001",
                )
                s.add(p)
                s.add(
                    PaperSkeleton(
                        paper_id=pid,
                        core_tension=f"Tension {i}: decentralized coordination under dynamic load",
                        mechanism_pattern=f"Mechanism {i}: local decay feedback and bounded queue routing",
                        constraints_and_tradeoffs="Bounded memory and eventual convergence",
                        abstract_analogy=f"Analogy {i}: agents leave decaying signals in local buffers.",
                        keywords_de_domainized=["局部回饋", "容錯"],
                    )
                )
                s.add(
                    PaperBlock(
                        paper_id=pid,
                        block_index=0,
                        block_type="paragraph",
                        section_path="1. Introduction",
                        page_number=1,
                        content_md=(
                            f"In {disc}, decentralized agents must balance throughput and fault tolerance without global state synchronization or central coordinator overhead."
                        ),
                    )
                )
                s.add(
                    PaperBlock(
                        paper_id=pid,
                        block_index=1,
                        block_type="paragraph",
                        section_path="2. Method",
                        page_number=2,
                        content_md=(
                            "Our routing method updates local pheromone decay weights using real-time backpressure signals so congested links shed load smoothly."
                        ),
                    )
                )
                seeded_ids.append(pid)
            await s.commit()

        # 3. Verify GET /api/v1/nebula builds Domain, Structure, and Hybrid UMAP layouts + clusters
        r_dom = await client.get("/api/v1/nebula?view_mode=domain", headers=headers_a)
        assert r_dom.status_code == 200
        dom_data = r_dom.json()
        assert dom_data["paper_count"] == 16
        assert len(dom_data["nodes"]) == 16
        assert len(dom_data["clusters"]) >= 2
        assert dom_data["clusters_by_mode"].get("structure")

        r_str = await client.get("/api/v1/nebula?view_mode=structure", headers=headers_a)
        assert r_str.status_code == 200
        str_data = r_str.json()
        assert len(str_data["clusters"]) >= 1

        # Verify domain view and structure view produce distinct layouts
        dom_coords = {n["id"]: (n["domain_x"], n["domain_y"]) for n in dom_data["nodes"]}
        str_coords = {n["id"]: (n["struct_x"], n["struct_y"]) for n in dom_data["nodes"]}
        coord_diffs = [
            abs(dom_coords[pid][0] - str_coords[pid][0]) + abs(dom_coords[pid][1] - str_coords[pid][1])
            for pid in seeded_ids
        ]
        assert max(coord_diffs) > 5.0

        # 4. Incremental Update Stability: Add 1 new paper (17 <= 1.5*16) -> ALL 16 old coordinates stay EXACT!
        r_new = await client.post(
            "/api/v1/papers/import",
            headers=headers_a,
            files={
                "file": (
                    "new_swarm.md",
                    (
                        "# Swarm Pheromone Queue Routing\n\n"
                        "## Introduction\n\n"
                        "Modern distributed microservices face unpredictable link failures and cascading overload when global routing tables lag behind topology shifts.\n\n"
                        "## Method\n\n"
                        "Each microservice worker maintains decaying pheromone weights inspired by ecological ant foraging, allowing local queues to shed overload rapidly without central coordination.\n\n"
                        "## Discussion\n\n"
                        "Empirical benchmarks show our local feedback design improves tail latency and remains resilient under partial network partitions.\n"
                    ).encode("utf-8"),
                    "text/markdown",
                )
            },
        )
        assert r_new.status_code == 200
        new_paper_id = r_new.json()["id"]

        r_after_add = await client.get("/api/v1/nebula?view_mode=domain", headers=headers_a)
        assert r_after_add.status_code == 200
        after_data = r_after_add.json()
        assert after_data["paper_count"] == 17
        after_dom_coords = {n["id"]: (n["domain_x"], n["domain_y"]) for n in after_data["nodes"]}
        after_str_coords = {n["id"]: (n["struct_x"], n["struct_y"]) for n in after_data["nodes"]}
        for pid in seeded_ids:
            assert after_dom_coords[pid] == pytest.approx(dom_coords[pid], abs=1e-5)
            assert after_str_coords[pid] == pytest.approx(str_coords[pid], abs=1e-5)

        # Manual full recompute succeeds & aligns orientation
        r_recomp = await client.post("/api/v1/nebula/recompute", headers=headers_a, json={"view_mode": "all"})
        assert r_recomp.status_code == 200
        assert r_recomp.json()["paper_count"] == 17

        # 5. Paragraph-Level Historical Reading Anchors (GraphAnchorService)
        r_scan = await client.post(
            f"/api/v1/papers/{new_paper_id}/anchors/deep-scan?force=true",
            headers=headers_a,
        )
        assert r_scan.status_code == 200
        scan_data = r_scan.json()
        assert scan_data["scanned_blocks"] >= 2
        assert len(scan_data["anchors"]) >= 1
        first_anc = scan_data["anchors"][0]
        assert first_anc["anchor_block_id"] is not None
        assert first_anc["relation_type"] in ("inherits", "improves", "contradicts", "isomorphic_to")
        assert first_anc["explanation_md"]

        # GET /papers/{id} includes graph_anchors directly
        r_det = await client.get(f"/api/v1/papers/{new_paper_id}", headers=headers_a)
        assert r_det.status_code == 200
        assert len(r_det.json()["graph_anchors"]) >= 1

        # 6. Manual Edge Create & Delete via POST /api/v1/graph/edges
        r_edge_add = await client.post(
            "/api/v1/graph/edges",
            headers=headers_a,
            json={
                "action": "create",
                "source_node_type": "paper",
                "source_node_id": seeded_ids[0],
                "target_node_type": "paper",
                "target_node_id": seeded_ids[1],
                "relation_type": "isomorphic_to",
                "explanation_md": "分散式排程與生態蟻群具備相同的負回饋自組織結構。",
            },
        )
        assert r_edge_add.status_code == 200
        manual_edge_id = r_edge_add.json()["edge"]["id"]
        assert r_edge_add.json()["edge"]["is_user_verified"] is True

        r_edge_del = await client.post(
            "/api/v1/graph/edges",
            headers=headers_a,
            json={"action": "delete", "edge_id": manual_edge_id},
        )
        assert r_edge_del.status_code == 200
        assert r_edge_del.json()["deleted"] is True

        # 7. Dual-Paper Collision Synthesis SSE (/api/v1/collision/run)
        r_col = await client.post(
            "/api/v1/collision/run",
            headers=headers_a,
            json={
                "paper_a_id": seeded_ids[1],  # Ecology
                "paper_b_id": seeded_ids[0],  # Distributed Systems
                "direction": "a_to_b",
                "user_prompt": "如何在異質延遲下維持收斂？",
            },
        )
        assert r_col.status_code == 200
        events = []
        for raw_line in r_col.text.splitlines():
            if raw_line.startswith("data: "):
                events.append(json.loads(raw_line[6:]))

        event_types = [ev.get("event") for ev in events]
        assert "model_meta" in event_types
        assert event_types.count("step_complete") == 4
        res_ev = next(ev for ev in events if ev.get("event") == "collision_result")
        col_res = res_ev["result"]
        assert len(col_res["question_tree"]) >= 2
        assert col_res["steps"]["conflict_audit"]

        # 8. Save as Insight Card -> appears in /nebula with collided_from edges + Vault Export
        r_ins = await client.post(
            "/api/v1/insights",
            headers=headers_a,
            json={
                "title": col_res["suggested_title"],
                "card_type": "collision_synthesis",
                "content_md": col_res["content_md"],
                "content_json": {
                    "question_tree": col_res["question_tree"],
                    "conflicts_summary": col_res["conflicts_summary"],
                },
                "source_paper_ids": [seeded_ids[1], seeded_ids[0]],
            },
        )
        assert r_ins.status_code == 200
        card_id = r_ins.json()["card"]["id"]
        created_edges = r_ins.json()["created_edges"]
        assert len(created_edges) == 2
        assert all(e["relation_type"] == "collided_from" for e in created_edges)

        # Confirm card & collided_from edges appear immediately in /api/v1/nebula
        r_neb_ins = await client.get("/api/v1/nebula", headers=headers_a)
        assert r_neb_ins.status_code == 200
        neb_ins = r_neb_ins.json()
        assert neb_ins["insight_count"] == 1
        assert any(n["id"] == card_id and n["node_type"] == "insight_card" for n in neb_ins["nodes"])
        assert any(
            e["source_node_id"] == card_id and e["relation_type"] == "collided_from"
            for e in neb_ins["edges"]
        )

        # GET / PATCH insight card
        r_ins_get = await client.get(f"/api/v1/insights/{card_id}", headers=headers_a)
        assert r_ins_get.status_code == 200
        r_ins_patch = await client.patch(
            f"/api/v1/insights/{card_id}",
            headers=headers_a,
            json={"title": "更新後：生態費洛蒙微服務路由設計"},
        )
        assert r_ins_patch.status_code == 200
        assert r_ins_patch.json()["title"] == "更新後：生態費洛蒙微服務路由設計"

        # Markdown Vault export includes insight_cards & graph links
        r_zip = await client.get("/api/v1/export/markdown", headers=headers_a)
        assert r_zip.status_code == 200
        zf = zipfile.ZipFile(io.BytesIO(r_zip.content))
        names = zf.namelist()
        insight_files = [n for n in names if n.startswith("insights/") and n.endswith(".md")]
        assert len(insight_files) == 1
        insight_md_text = zf.read(insight_files[0]).decode("utf-8")
        assert "更新後：生態費洛蒙微服務路由設計" in insight_md_text
        assert "collided_from" in insight_md_text.lower() or "來源論文" in insight_md_text
        index_md = zf.read("INDEX.md").decode("utf-8")
        assert "insights/" in index_md

        # 9. Multi-tenant User Isolation Checks
        r_b_neb = await client.get("/api/v1/nebula", headers=headers_b)
        assert r_b_neb.status_code == 200
        assert r_b_neb.json()["paper_count"] == 0
        assert r_b_neb.json()["insight_count"] == 0

        r_b_scan = await client.post(
            f"/api/v1/papers/{new_paper_id}/anchors/deep-scan",
            headers=headers_b,
        )
        assert r_b_scan.status_code == 404

        r_b_ins = await client.get(f"/api/v1/insights/{card_id}", headers=headers_b)
        assert r_b_ins.status_code == 404

        r_b_del = await client.delete(f"/api/v1/insights/{card_id}", headers=headers_b)
        assert r_b_del.status_code == 404

        # User A deletes insight card -> edges cascade cleanly
        r_a_del = await client.delete(f"/api/v1/insights/{card_id}", headers=headers_a)
        assert r_a_del.status_code == 204
        r_neb_after_del = await client.get("/api/v1/nebula", headers=headers_a)
        assert r_neb_after_del.json()["insight_count"] == 0
        assert not any(e["source_node_id"] == card_id for e in r_neb_after_del.json()["edges"])


@pytest.mark.asyncio
async def test_phase3_pure_services_and_small_library_pca(monkeypatch):
    """Verify pure Python service layer (Phase 4 MCP precondition) & <15 paper PCA fallback without API keys."""
    from app.services.collision.collision_service import run_dual_paper_collision
    from app.services.nebula.anchor_service import deep_scan_paper_anchors
    from app.services.nebula.insight_service import (
        create_insight_card,
        delete_insight_card,
        get_insight_card,
    )
    from app.services.nebula.nebula_service import get_nebula_graph

    _install_phase3_mocks(monkeypatch)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r = await client.post(
            "/api/v1/auth/register",
            json={"email": "pure_svc@example.com", "password": "password123", "display_name": "Pure"},
        )
        assert r.status_code == 201
        me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})
        uid = me.json()["id"]

    async with db_mod.AsyncSessionLocal() as db:
        p1 = Paper(
            id="svc-p1",
            user_id=uid,
            source_type="upload_md",
            title="Control Theory Feedback",
            abstract="PID feedback loops stabilize dynamic systems.",
            primary_discipline="Control Theory",
            lifecycle_stage="transformed",
            parse_status="ready",
        )
        p2 = Paper(
            id="svc-p2",
            user_id=uid,
            source_type="upload_md",
            title="Ecological Population Cycles",
            abstract="Predator-prey feedback cycles regulate population oscillation.",
            primary_discipline="Ecology",
            lifecycle_stage="stardust",
            parse_status="ready",
        )
        db.add_all([p1, p2])
        db.add(
            PaperBlock(
                paper_id="svc-p2",
                block_index=0,
                block_type="paragraph",
                section_path="Method",
                page_number=1,
                content_md=(
                    "Feedback regulation dampens overshoot in biological predator-prey populations through delayed local density signals."
                ),
            )
        )
        await db.commit()

        # 1. Small library (<15 papers, no embeddings) uses PCA layout gracefully
        neb = await get_nebula_graph(db, uid, view_mode="domain")
        assert neb["paper_count"] == 2
        assert len(neb["nodes"]) == 2

        # 2. Pure GraphAnchorService call
        scan = await deep_scan_paper_anchors(db, p2, force=True)
        assert scan["paper_id"] == "svc-p2"
        assert len(scan["anchors"]) >= 1

        # 3. Pure CollisionService call
        col = await run_dual_paper_collision(
            db, uid, paper_a_id="svc-p1", paper_b_id="svc-p2", direction="bidirectional"
        )
        assert col["suggested_title"]
        assert len(col["question_tree"]) >= 2

        # 4. Pure InsightService CRUD
        created = await create_insight_card(
            db,
            uid,
            title=col["suggested_title"],
            card_type="research_question_tree",
            content_md=col["content_md"],
            source_paper_ids=["svc-p1", "svc-p2"],
        )
        cid = created["card"]["id"]
        fetched = await get_insight_card(db, uid, cid)
        assert fetched is not None and fetched["title"] == col["suggested_title"]
        assert await delete_insight_card(db, uid, cid) is True


def test_phase3_scale_serialization_and_procrustes_alignment():
    """Verify Procrustes stability helper and 1,000-node + 3,000-edge payload serialization speed."""
    import time
    from datetime import datetime, timezone

    import numpy as np

    from app.schemas.nebula import GraphEdgeOut, NebulaGraphResponse, NebulaNodeOut
    from app.services.nebula.nebula_service import _procrustes_align

    base = np.array([[0.0, 2.0], [1.5, 0.0], [0.0, -2.0], [-1.5, 0.0]], dtype=np.float64)
    # Rotate new coordinates by 90 degrees and translate; Procrustes should recover base orientation
    rot_90 = np.array([[0.0, -1.0], [1.0, 0.0]], dtype=np.float64)
    rotated = base @ rot_90 + np.array([25.0, -10.0])
    aligned, _, _ = _procrustes_align(
        rotated,
        ["p1", "p2", "p3", "p4"],
        {"p1": (0.0, 2.0), "p2": (1.5, 0.0), "p3": (0.0, -2.0), "p4": (-1.5, 0.0)},
    )
    assert np.allclose(aligned, base, atol=1e-5)

    now = datetime.now(timezone.utc)
    nodes = [
        NebulaNodeOut(
            id=f"n-{i}",
            node_type="paper" if i % 10 != 0 else "insight_card",
            title=f"Node {i}",
            lifecycle_stage="star" if i % 3 == 0 else ("transformed" if i % 5 == 0 else "stardust"),
            x=float((i % 40) * 10 - 200),
            y=float((i // 40) * 10 - 120),
            domain_x=float((i % 40) * 10 - 200),
            domain_y=float((i // 40) * 10 - 120),
            struct_x=float((i % 40) * 10 - 200),
            struct_y=float((i // 40) * 10 - 120),
            hybrid_x=float((i % 40) * 10 - 200),
            hybrid_y=float((i // 40) * 10 - 120),
            cluster_id=i % 6,
            cluster_label=f"Cluster {i % 6}",
            created_at=now,
        )
        for i in range(1000)
    ]
    edges = [
        GraphEdgeOut(
            id=f"e-{i}",
            source_node_type="paper",
            source_node_id=f"n-{i % 1000}",
            target_node_type="paper",
            target_node_id=f"n-{(i * 7 + 13) % 1000}",
            relation_type="improves" if i % 2 == 0 else "isomorphic_to",
            weight=0.82,
            explanation_md="Cross-domain structural edge",
            is_user_verified=False,
            created_at=now,
        )
        for i in range(3000)
    ]
    t0 = time.perf_counter()
    resp = NebulaGraphResponse(
        view_mode="domain",
        weight=0.5,
        paper_count=900,
        insight_count=100,
        nodes=nodes,
        clusters=[],
        edges=edges,
    )
    dumped = resp.model_dump_json()
    elapsed = time.perf_counter() - t0
    assert len(dumped) > 10000
    assert elapsed < 2.0
