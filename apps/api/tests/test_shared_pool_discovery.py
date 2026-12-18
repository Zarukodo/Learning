import json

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
from app.models.discovery import PublicCatalogPaper
from app.models.paper import PaperBlock
from app.services.collector.collector_service import (
    _upsert_catalog_items,
    collect_dual_pools_for_platform,
)
from app.services.collector.connectors import (
    fetch_credible_web_search,
    fetch_crossref_works,
    fetch_doaj_articles,
    fetch_europe_pmc_works,
    fetch_rss_feed_entries,
    fetch_semantic_scholar_works,
    fetch_wikipedia_articles,
    parse_rss_or_atom_xml,
)
from app.services.collector.credibility import (
    evaluate_and_filter_candidate,
    is_safe_public_url,
    normalize_canonical_url,
)
from app.services.collector.source_config import (
    load_discovery_source_config,
    save_discovery_source_config,
)
from app.services.isomorphism.discovery_service import save_catalog_paper_to_library


@pytest_asyncio.fixture(autouse=True)
async def _setup_db(tmp_path, monkeypatch):
    test_db_path = tmp_path / "test_shared_pool.db"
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


def test_credibility_gatekeeper_and_ssrf_guard():
    # SSRF rules
    assert is_safe_public_url("https://quantamagazine.org/article") is True
    assert is_safe_public_url("http://127.0.0.1:8000/secret") is False
    assert is_safe_public_url("http://192.168.1.10/admin") is False
    assert is_safe_public_url("http://localhost:8080/search", allow_local=True) is True
    assert is_safe_public_url("file:///etc/passwd") is False

    # Canonical URL removes utm tracking params and normalizes path trailing slash
    assert (
        normalize_canonical_url("https://mitpress.mit.edu/post/?utm_source=x&id=7")
        == "https://mitpress.mit.edu/post?id=7"
    )

    cfg = {
        "min_credibility_tier": 4,
        "web_search": {
            "trusted_domains_only": False,
            "extra_trusted_domains": [],
            "blocked_domains": ["bad-farm.example"],
        },
    }

    # Tier 1 academic
    t1 = evaluate_and_filter_candidate(
        {
            "source_type": "crossref",
            "external_id": "crossref:10.1000/test",
            "doi": "10.1000/test",
            "source_url": "https://doi.org/10.1000/test",
            "title": "Feedback Dynamics in Complex Resilient Grids",
            "abstract": "A detailed empirical evaluation of decentralized stability across coupled energy distribution networks.",
            "citation_count": 42,
        },
        cfg,
    )
    assert t1 is not None
    assert t1["source_category"] == "academic_api"
    assert t1["credibility_tier"] == 1
    assert t1["credibility_score"] >= 0.90

    # Tier 2 edu web page vs Tier 4 open web
    t2_edu = evaluate_and_filter_candidate(
        {
            "source_type": "web_search",
            "external_id": "web:edu1",
            "source_url": "https://cs.stanford.edu/research/consensus-notes",
            "title": "Notes on Asynchronous Byzantine Fault Tolerance",
            "abstract": "Lecture notes explaining quorum intersections, view changes, and liveness guarantees in distributed consensus.",
        },
        cfg,
    )
    assert t2_edu is not None
    assert t2_edu["credibility_tier"] == 2
    assert t2_edu["source_domain"] == "cs.stanford.edu"

    # Blocked domain & content-farm stub rejections
    assert (
        evaluate_and_filter_candidate(
            {
                "source_type": "web_search",
                "external_id": "web:reddit",
                "source_url": "https://www.reddit.com/r/MachineLearning/post",
                "title": "Discussion thread on transformer optimizations",
                "abstract": "Long enough discussion summary on a social platform that should be filtered out by the blocklist.",
            },
            cfg,
        )
        is None
    )
    assert (
        evaluate_and_filter_candidate(
            {
                "source_type": "rss",
                "external_id": "rss:cf",
                "source_url": "https://example.org/protected",
                "title": "Just a moment...",
                "abstract": "Enable JavaScript and cookies to continue reading this protected page behind Cloudflare challenge.",
            },
            cfg,
        )
        is None
    )
    assert (
        evaluate_and_filter_candidate(
            {
                "source_type": "rss",
                "external_id": "rss:short",
                "source_url": "https://quantamagazine.org/short",
                "title": "Valid Long Title Here",
                "abstract": "Too short",
            },
            cfg,
        )
        is None
    )

    # min_credibility_tier=2 drops Tier 3 RSS and Tier 4 web
    strict_cfg = {**cfg, "min_credibility_tier": 2}
    assert (
        evaluate_and_filter_candidate(
            {
                "source_type": "rss",
                "external_id": "rss:quanta",
                "source_url": "https://www.quantamagazine.org/math-article/",
                "title": "How Random Walks Unlock Graph Expansion",
                "abstract": "Mathematicians discovered a tighter spectral bound connecting expander graphs and rapid Markov mixing.",
            },
            strict_cfg,
        )
        is None
    )


@pytest.mark.asyncio
async def test_all_four_tier_connectors_and_rss_atom_parsing(monkeypatch):
    class DummyResp:
        def __init__(self, status_code: int, text: str = "", json_obj=None, headers=None):
            self.status_code = status_code
            self.text = text
            self._json = json_obj
            self.headers = headers or {"content-type": "application/json"}

        def raise_for_status(self):
            if self.status_code >= 400:
                raise httpx.HTTPStatusError("err", request=None, response=self)

        def json(self):
            return self._json

    rss_xml = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Quanta</title>
  <item>
    <title>Topological Flow in Living Tissues</title>
    <link>https://www.quantamagazine.org/topological-flow/?utm_source=rss</link>
    <description><![CDATA[<p>Biophysicists found geometric defects organize collective cellular migration across curved embryos.</p>]]></description>
    <pubDate>Tue, 10 Dec 2026 10:00:00 GMT</pubDate>
  </item>
</channel></rss>"""

    atom_xml = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Martin Fowler</title>
  <entry>
    <title>Graceful Degradation in Event Streams</title>
    <link rel="alternate" href="https://martinfowler.com/articles/event-streams.html"/>
    <summary>Architectural patterns for backpressure and replayable event logs across distributed teams.</summary>
    <updated>2026-12-01T00:00:00Z</updated>
    <author><name>Martin Fowler</name></author>
  </entry>
</feed>"""

    html_page = """<html><head><title>Stanford Systems Lab Note</title>
<meta name="author" content="Prof. Ada"/></head>
<body><article><h1>Stanford Systems Lab Note</h1>
<p>Modern distributed databases rely on deterministic simulation testing to uncover rare consensus edge cases before production.</p>
<p>By modeling network partitions, clock skew, and packet reordering reproducibly, engineers verify correctness quickly.</p>
</article></body></html>"""

    seen_s2_headers: list[dict] = []

    class MockHttp:
        def __init__(self, *args, **kwargs):
            self.client_headers = dict(kwargs.get("headers") or {})

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None, headers=None, **kwargs):
            u = str(url)
            if "api.crossref.org" in u:
                return DummyResp(
                    200,
                    json_obj={
                        "message": {
                            "items": [
                                {
                                    "DOI": "10.1038/s41586-026-0001",
                                    "title": ["Self-Healing Network Topologies"],
                                    "abstract": "<jats:p>Adaptive biological transport networks balance robustness and metabolic efficiency under random edge pruning.</jats:p>",
                                    "author": [{"given": "Ada", "family": "Lovelace"}],
                                    "issued": {"date-parts": [[2026, 5]]},
                                    "container-title": ["Nature"],
                                    "is-referenced-by-count": 88,
                                }
                            ]
                        }
                    },
                )
            if "europepmc/webservices" in u:
                return DummyResp(
                    200,
                    json_obj={
                        "resultList": {
                            "result": [
                                {
                                    "id": "3990001",
                                    "source": "MED",
                                    "pmcid": "PMC998877",
                                    "isOpenAccess": "Y",
                                    "doi": "10.1016/j.cell.2026.01",
                                    "title": "Mitochondrial Metabolic Oscillations",
                                    "abstractText": "Single-cell imaging uncovers coupled redox oscillators regulating metabolic homeostasis during nutrient stress.",
                                    "journalTitle": "Cell",
                                    "pubYear": "2026",
                                    "citedByCount": 54,
                                    "authorString": "E. Bio, F. Chem",
                                }
                            ]
                        }
                    },
                )
            if "api.semanticscholar.org" in u:
                seen_s2_headers.append({**self.client_headers, **(headers or {})})
                return DummyResp(
                    200,
                    json_obj={
                        "data": [
                            {
                                "paperId": "s2abc123",
                                "title": "Scaling Laws in Multi-Agent Coordination",
                                "abstract": "Empirical scaling curves reveal emergent specialization among decentralized learning agents under communication budgets.",
                                "year": 2026,
                                "venue": "ICML",
                                "citationCount": 31,
                                "authors": [{"name": "G. Researcher"}],
                                "externalIds": {"DOI": "10.5555/s2abc123"},
                                "openAccessPdf": {"url": "https://arxiv.org/pdf/2601.0001.pdf"},
                            }
                        ]
                    },
                )
            if "doaj.org/api/search/articles" in u:
                return DummyResp(
                    200,
                    json_obj={
                        "results": [
                            {
                                "id": "doaj99",
                                "bibjson": {
                                    "title": "Open Hydrology Sensor Calibration",
                                    "abstract": "Low-cost watershed sensor arrays calibrate drift locally against neighbor observations across river basins.",
                                    "author": [{"name": "H. Hydro"}],
                                    "year": "2025",
                                    "journal": {"title": "Hydrology Open"},
                                    "identifier": [{"type": "doi", "id": "10.1234/doaj.99"}],
                                    "link": [{"url": "https://doaj.org/article/99.pdf", "contentType": "application/pdf"}],
                                },
                            }
                        ]
                    },
                )
            if "en.wikipedia.org/w/api.php" in u:
                return DummyResp(
                    200,
                    json_obj={
                        "query": {
                            "pages": {
                                "1": {
                                    "pageid": 1001,
                                    "title": "Stigmergy",
                                    "fullurl": "https://en.wikipedia.org/wiki/Stigmergy",
                                    "extract": "Stigmergy is a mechanism of indirect coordination through the environment between agents or actions. The principle is that the trace left in the environment by an individual action stimulates the performance of a succeeding action by the same or different agent.",
                                },
                                "2": {
                                    "pageid": 1002,
                                    "title": "Consensus (disambiguation)",
                                    "extract": "Consensus may refer to multiple topics in politics, computer science, or decision theory across disciplines and societies.",
                                },
                            }
                        }
                    },
                )
            if "quantamagazine.org/feed" in u:
                return DummyResp(200, text=rss_xml, headers={"content-type": "application/xml"})
            if "martinfowler.com/feed.atom" in u:
                return DummyResp(200, text=atom_xml, headers={"content-type": "application/atom+xml"})
            if "searx.local/search" in u:
                return DummyResp(
                    200,
                    json_obj={
                        "results": [
                            {
                                "url": "https://systems.stanford.edu/deterministic-sim",
                                "title": "Stanford Systems Lab Note",
                                "content": "Short snippet",
                            },
                            {
                                "url": "https://untrusted-blog.example/random",
                                "title": "Untrusted Blog",
                                "content": "Should be skipped when trusted_domains_only=True is enabled in web search configuration.",
                            },
                        ]
                    },
                )
            if "api.search.brave.com" in u:
                return DummyResp(
                    200,
                    json_obj={
                        "web": {
                            "results": [
                                {
                                    "url": "https://research.google/blog/distributed-routing/",
                                    "title": "Distributed Routing at Planet Scale",
                                    "description": "Google engineers explain how congestion-aware adaptive routing avoids hot spots across optical wide-area backbones.",
                                }
                            ]
                        }
                    },
                )
            if "systems.stanford.edu/deterministic-sim" in u:
                return DummyResp(200, text=html_page, headers={"content-type": "text/html"})
            return DummyResp(404, json_obj={})

        async def post(self, url, json=None, headers=None, **kwargs):
            u = str(url)
            if "api.tavily.com" in u:
                return DummyResp(
                    200,
                    json_obj={
                        "results": [
                            {
                                "url": "https://deepmind.google/blog/alpha-discovery/",
                                "title": "Automated Scientific Conjecture Search",
                                "content": "DeepMind introduces symbolic program search combined with domain verifiers to discover tighter mathematical bounds.",
                            }
                        ]
                    },
                )
            if "google.serper.dev" in u:
                return DummyResp(
                    200,
                    json_obj={
                        "organic": [
                            {
                                "link": "https://arxiv.org/abs/2602.0001",
                                "title": "Adaptive Feedback Queues",
                                "snippet": "Decentralized feedback queues achieve near-optimal latency under skewed arrival traffic without global state.",
                            }
                        ]
                    },
                )
            return DummyResp(404, json_obj={})

    monkeypatch.setattr(httpx, "AsyncClient", lambda *a, **kw: MockHttp(*a, **kw))

    cr = await fetch_crossref_works("network", "Physics")
    assert len(cr) == 1
    assert cr[0]["source_type"] == "crossref"
    assert "<jats:" not in cr[0]["abstract"]

    epmc = await fetch_europe_pmc_works("metabolic", "Biology")
    assert len(epmc) == 1
    assert epmc[0]["pdf_url"] == "https://europepmc.org/articles/PMC998877?pdf=render"

    s2 = await fetch_semantic_scholar_works("scaling", "AI", api_key="s2-secret-test")
    assert len(s2) == 1
    assert seen_s2_headers[-1].get("x-api-key") == "s2-secret-test"

    doaj = await fetch_doaj_articles("hydrology", "Earth")
    assert len(doaj) == 1
    assert doaj[0]["doi"] == "10.1234/doaj.99"

    wiki = await fetch_wikipedia_articles("stigmergy", "Systems")
    assert len(wiki) == 1  # disambiguation page skipped
    assert wiki[0]["title"] == "Stigmergy"

    rss_items = parse_rss_or_atom_xml(
        rss_xml, {"name": "Quanta Magazine", "discipline": "Science", "is_custom": False}
    )
    atom_items = parse_rss_or_atom_xml(
        atom_xml, {"name": "Martin Fowler", "discipline": "Engineering", "is_custom": False}
    )
    assert len(rss_items) == 1 and rss_items[0]["source_url"] == "https://www.quantamagazine.org/topological-flow"
    assert len(atom_items) == 1 and atom_items[0]["authors"] == ["Martin Fowler"]

    fetched_rss = await fetch_rss_feed_entries(
        [
            {"id": "q", "name": "Quanta", "url": "https://api.quantamagazine.org/feed/", "discipline": "Science"},
            {"id": "mf", "name": "Martin Fowler", "url": "https://martinfowler.com/feed.atom", "discipline": "SE"},
        ],
        keywords=["event", "streams"],
        max_items=2,
    )
    assert len(fetched_rss) == 2

    cfg = load_discovery_source_config()
    searx_hits = await fetch_credible_web_search(
        "deterministic simulation",
        "Systems",
        search_cfg={"provider": "searxng", "searxng_base_url": "http://searx.local", "trusted_domains_only": True},
        full_cfg=cfg,
    )
    assert len(searx_hits) == 1
    assert "deterministic simulation testing" in searx_hits[0]["abstract"].lower()
    assert searx_hits[0]["authors"] == ["Prof. Ada"]

    brave_hits = await fetch_credible_web_search(
        "routing",
        "Networking",
        search_cfg={"provider": "brave", "api_key": "brave-key", "trusted_domains_only": True},
        full_cfg=cfg,
    )
    tavily_hits = await fetch_credible_web_search(
        "conjecture",
        "AI",
        search_cfg={"provider": "tavily", "api_key": "tavily-key", "trusted_domains_only": True},
        full_cfg=cfg,
    )
    serper_hits = await fetch_credible_web_search(
        "queues",
        "CS",
        search_cfg={"provider": "serper", "api_key": "serper-key", "trusted_domains_only": True},
        full_cfg=cfg,
    )
    assert len(brave_hits) == 1 and len(tavily_hits) == 1 and len(serper_hits) == 1


@pytest.mark.asyncio
async def test_collector_dedup_sources_api_filtering_and_web_save(monkeypatch):
    # Prevent real LLM call
    async def fake_complete(**kwargs):
        return CompletionResult(
            text=json.dumps(
                {
                    "core_queries": ["distributed consensus", "adaptive control"],
                    "horizon_topics": [
                        {"discipline": "Ecology", "query": "swarm foraging"},
                        {"discipline": "Biology", "query": "metabolic networks"},
                        {"discipline": "Economics", "query": "mechanism design"},
                        {"discipline": "Physics", "query": "phase transition"},
                    ],
                    "english_broader_queries": ["complex systems"],
                    "multilingual_openalex_queries": [],
                }
            ),
            provider="mock",
            model="mock-flash",
            input_tokens=10,
            output_tokens=20,
            latency_ms=5,
        )

    async def fake_embed(**kwargs):
        return EmbedResult(vectors=[[0.1, 0.2, 0.3, 0.4] for _ in kwargs.get("texts", [])], provider="mock", model_key="mock:emb", input_tokens=5, latency_ms=5)

    monkeypatch.setattr(model_router, "complete", fake_complete)
    monkeypatch.setattr(model_router, "embed", fake_embed)

    rss_xml = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Engineering Blog</title>
  <item>
    <title>Backpressure Control Across Global Edge Pop Clusters</title>
    <link>https://blog.cloudflare.com/backpressure-edge-pop/</link>
    <description>Cloudflare engineers describe adaptive congestion shedding that preserves tail latency across distributed edge nodes.</description>
  </item>
</channel></rss>"""

    web_article_html = """<html><head><title>Backpressure Control Across Global Edge Pop Clusters</title>
<meta name="author" content="Edge Team"/></head>
<body><article><h1>Backpressure Control Across Global Edge Pop Clusters</h1>
<p>When upstream saturation rises across edge clusters, local token-bucket controllers shed non-critical traffic gradually while preserving priority sessions.</p>
<p>Experimental measurements across thirty regions confirm graceful latency curves without central synchronization.</p>
</article></body></html>"""

    class UnifiedMock:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        @staticmethod
        def _ok(u: str, **kwargs):
            return httpx.Response(200, request=httpx.Request("GET", u), **kwargs)

        async def get(self, url, params=None, headers=None, **kwargs):
            u = str(url)
            if "export.arxiv.org" in u:
                return self._ok(
                    u,
                    text="""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><entry>
  <id>http://arxiv.org/abs/2603.11111v1</id>
  <published>2026-03-01T00:00:00Z</published>
  <title>Decentralized Consensus Under Partitioning</title>
  <summary>A quantitative analysis of asynchronous consensus convergence with intermittent network faults.</summary>
  <author><name>K. Author</name></author><category term="cs.DC"/>
</entry></feed>""",
                )
            if "api.openalex.org" in u:
                return self._ok(
                    u,
                    json={
                        "results": [
                            {
                                "id": "https://openalex.org/W9001",
                                "doi": "https://doi.org/10.1000/shared-doi",
                                "title": "Swarm Synchronization in Dynamic Habitats",
                                "publication_year": 2026,
                                "cited_by_count": 20,
                                "abstract_inverted_index": {w: [i] for i, w in enumerate("Empirical observations confirm decentralized synchronization stabilizes foraging efficiency across shifting habitats.".split())},
                                "authorships": [{"author": {"display_name": "B. Ecologist"}}],
                                "primary_topic": {"display_name": "Ecology"},
                            }
                        ]
                    },
                )
            if "api.crossref.org" in u:
                return self._ok(
                    u,
                    json={
                        "message": {
                            "items": [
                                # Same DOI as OpenAlex -> tests cross-source dedup!
                                {
                                    "DOI": "10.1000/shared-doi",
                                    "title": ["Swarm Synchronization Duplicate Entry"],
                                    "abstract": "Empirical observations confirm decentralized synchronization stabilizes foraging efficiency across shifting habitats.",
                                }
                            ]
                        }
                    },
                )
            if "en.wikipedia.org/w/api.php" in u:
                return self._ok(
                    u,
                    json={
                        "query": {
                            "pages": {
                                "55": {
                                    "pageid": 5501,
                                    "title": "Homeostasis",
                                    "fullurl": "https://en.wikipedia.org/wiki/Homeostasis",
                                    "extract": "Homeostasis is the state of steady internal physical and chemical conditions maintained by living systems through feedback regulation across changing external environments.",
                                }
                            }
                        }
                    },
                )
            if "blog.cloudflare.com" in u and "backpressure" in u:
                return self._ok(u, text=web_article_html, headers={"content-type": "text/html"})
            if "feed" in u or "rss" in u or "atom" in u or "xml" in u:
                return self._ok(u, text=rss_xml, headers={"content-type": "application/xml"})
            return self._ok(u, json={})

    monkeypatch.setattr(httpx, "AsyncClient", lambda *a, **kw: UnifiedMock())

    # 1. Test API endpoints for /discovery/sources & secret masking
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "sources@example.com", "password": "password123", "display_name": "Explorer"},
        )
        assert r_reg.status_code == 201
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}
        uid = (await client.get("/api/v1/auth/me", headers=headers)).json()["id"]

        r_src_get = await client.get("/api/v1/discovery/sources", headers=headers)
        assert r_src_get.status_code == 200
        assert len(r_src_get.json()["builtin_rss_feeds"]) == 14

        r_src_put = await client.put(
            "/api/v1/discovery/sources",
            headers=headers,
            json={
                "enabled_categories": {
                    "academic_api": True,
                    "preprint_encyclopedia": True,
                    "curated_rss": True,
                    "web_search": False,
                },
                "min_credibility_tier": 3,
                "semantic_scholar_api_key": "s2-super-secret",
                "custom_rss_feeds": [
                    {
                        "name": "Edge Eng Blog",
                        "url": "https://blog.cloudflare.com/rss/",
                        "discipline": "Distributed Systems",
                        "enabled": True,
                    }
                ],
                "web_search": {
                    "provider": "brave",
                    "api_key": "brave-secret-xyz",
                    "trusted_domains_only": True,
                },
            },
        )
        assert r_src_put.status_code == 200
        body_put = r_src_put.json()
        assert body_put["has_semantic_scholar_api_key"] is True
        assert body_put["web_search"]["has_api_key"] is True
        assert "s2-super-secret" not in json.dumps(body_put)
        assert "brave-secret-xyz" not in json.dumps(body_put)

        # Updating without secret preserves existing secrets
        r_src_put2 = await client.put(
            "/api/v1/discovery/sources",
            headers=headers,
            json={"min_credibility_tier": 4},
        )
        assert r_src_put2.status_code == 200
        assert r_src_put2.json()["has_semantic_scholar_api_key"] is True
        assert r_src_put2.json()["web_search"]["has_api_key"] is True

        r_test_wiki = await client.post(
            "/api/v1/discovery/sources/test",
            headers=headers,
            json={"connector_id": "wikipedia", "query": "homeostasis"},
        )
        assert r_test_wiki.status_code == 200
        assert r_test_wiki.json()["ok"] is True
        assert "Homeostasis" in r_test_wiki.json()["sample_titles"]

        # 2. Multi-source collection + cross-source deduplication + sources_breakdown
        async with db_mod.AsyncSessionLocal() as s:
            # Test _upsert_catalog_items URL dedup explicitly
            ins = await _upsert_catalog_items(
                s,
                [
                    {
                        "source_type": "rss",
                        "external_id": "rss:dup1",
                        "source_url": "https://blog.cloudflare.com/backpressure-edge-pop?utm_source=a",
                        "title": "Edge Pop Control A",
                        "abstract": "Detailed explanation of edge network congestion handling and backpressure signaling across nodes.",
                        "source_category": "curated_rss",
                        "credibility_tier": 3,
                        "credibility_score": 0.78,
                    },
                    {
                        "source_type": "web_search",
                        "external_id": "web:dup2",
                        "source_url": "https://blog.cloudflare.com/backpressure-edge-pop/",
                        "title": "Edge Pop Control B",
                        "abstract": "Detailed explanation of edge network congestion handling and backpressure signaling across nodes.",
                        "source_category": "web_search",
                        "credibility_tier": 3,
                        "credibility_score": 0.75,
                    },
                ],
            )
            assert len(ins) == 1
            rss_catalog_row = ins[0]

            # Save non-PDF RSS item to user library -> extracts full HTML blocks & reader_snapshot_html!
            saved_paper = await save_catalog_paper_to_library(s, user_id=uid, cp=rss_catalog_row)
            assert saved_paper.reader_snapshot_html is not None
            assert "token-bucket controllers" in saved_paper.reader_snapshot_html
            blocks = (
                await s.execute(select(PaperBlock).where(PaperBlock.paper_id == saved_paper.id))
            ).scalars().all()
            assert len(blocks) >= 2

            stats = await collect_dual_pools_for_platform(
                s,
                interest_seeds=["Distributed Systems", "Control Theory"],
                limit_per_pool=6,
                user_id=uid,
            )
            assert stats["core_added"] + stats["horizon_added"] >= 2
            assert isinstance(stats["sources_breakdown"], dict)

        # 3. Verify /catalog filtering by source_category and max_tier
        r_cat_rss = await client.get(
            "/api/v1/discovery/catalog?source_category=curated_rss&max_tier=3", headers=headers
        )
        assert r_cat_rss.status_code == 200
        rss_rows = r_cat_rss.json()
        assert len(rss_rows) >= 1
        assert all(row["catalog_paper"]["source_category"] == "curated_rss" for row in rss_rows)
        assert all(row["catalog_paper"]["credibility_tier"] <= 3 for row in rss_rows)

        # 4. Verify live stats inside GET /discovery/sources
        r_src_stats = await client.get("/api/v1/discovery/sources", headers=headers)
        assert r_src_stats.status_code == 200
        assert r_src_stats.json()["stats"]["total"] >= 3


@pytest.mark.asyncio
async def test_custom_time_range_and_custom_search_domains(monkeypatch):
    from datetime import datetime, timezone
    from app.services.collector.collector_service import (
        fetch_arxiv_recent,
        fetch_openalex_works,
    )

    recorded: list[tuple[str, dict]] = []

    class CaptureClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None, headers=None, **kwargs):
            u = str(url)
            recorded.append((u, dict(params or {})))
            req = httpx.Request("GET", u)
            if "api.openalex.org" in u:
                return httpx.Response(200, request=req, json={"results": []})
            if "api.crossref.org" in u:
                return httpx.Response(200, request=req, json={"message": {"items": []}})
            if "europepmc/webservices" in u:
                return httpx.Response(200, request=req, json={"resultList": {"result": []}})
            if "api.semanticscholar.org" in u:
                return httpx.Response(200, request=req, json={"data": []})
            if "doaj.org/api/search/articles" in u:
                return httpx.Response(
                    200,
                    request=req,
                    json={
                        "results": [
                            {
                                "id": "doaj_old",
                                "bibjson": {
                                    "title": "Foundational 2010 Cybernetics Study",
                                    "abstract": "Classic foundational study on homeostatic feedback loops written in 2010 with complete empirical benchmarks.",
                                    "year": "2010",
                                },
                            },
                            {
                                "id": "doaj_new",
                                "bibjson": {
                                    "title": "Modern 2026 Cybernetics Study",
                                    "abstract": "Recent study on adaptive feedback loops published this year with reproducible simulations.",
                                    "year": str(datetime.now(timezone.utc).year),
                                },
                            },
                        ]
                    },
                )
            if "export.arxiv.org" in u:
                now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                return httpx.Response(
                    200,
                    request=req,
                    text=f"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/1001.00001v1</id>
    <published>2010-01-15T00:00:00Z</published>
    <title>Historical 2010 ArXiv Paper</title>
    <summary>A foundational 2010 preprint examining multi-scale complex systems before modern scaling laws.</summary>
    <author><name>A. Pioneer</name></author><category term="physics.soc-ph"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2604.00002v1</id>
    <published>{now_iso}</published>
    <title>Fresh ArXiv Paper</title>
    <summary>A brand new preprint analyzing adaptive coordination across heterogeneous agent collectives.</summary>
    <author><name>B. Modern</name></author><category term="cs.MA"/>
  </entry>
</feed>""",
                )
            if "searx.local/search" in u or "api.search.brave.com" in u:
                return httpx.Response(200, request=req, json={"results": [], "web": {"results": []}})
            if "rss.example.org" in u:
                now_rfc = datetime.now(timezone.utc).strftime("%a, %d %b %Y %H:%M:%S GMT")
                return httpx.Response(
                    200,
                    request=req,
                    text=f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>TimeTest</title>
  <item>
    <title>Vintage 2010 Essay on Feedback Loops</title>
    <link>https://mit.edu/old-feedback-2010</link>
    <description>Long foundational essay written back in 2010 examining regulatory circuits across ecosystems.</description>
    <pubDate>Fri, 15 Jan 2010 12:00:00 GMT</pubDate>
  </item>
  <item>
    <title>Recent 2026 Essay on Feedback Loops</title>
    <link>https://mit.edu/new-feedback-2026</link>
    <description>Brand new 2026 analysis examining adaptive regulatory circuits across engineered systems.</description>
    <pubDate>{now_rfc}</pubDate>
  </item>
</channel></rss>""",
                )
            return httpx.Response(200, request=req, json={})

        async def post(self, url, json=None, headers=None, **kwargs):
            u = str(url)
            recorded.append((u, dict(json or {})))
            return httpx.Response(
                200,
                request=httpx.Request("POST", u),
                json={"results": [], "organic": []},
            )

    monkeypatch.setattr(httpx, "AsyncClient", lambda *a, **kw: CaptureClient())

    # 1. Unlimited time range (days_back=0 / None) removes date filters and preserves 2010 works
    recorded.clear()
    await fetch_openalex_works("cybernetics", "Systems", days_back=0)
    await fetch_crossref_works("cybernetics", "Systems", days_back=0)
    await fetch_europe_pmc_works("cybernetics", "Systems", days_back=0)
    await fetch_semantic_scholar_works("cybernetics", "Systems", days_back=0)
    oa_params = next(p for u, p in recorded if "api.openalex.org" in u)
    cr_params = next(p for u, p in recorded if "api.crossref.org" in u)
    ep_params = next(p for u, p in recorded if "europepmc/webservices" in u)
    s2_params = next(p for u, p in recorded if "api.semanticscholar.org" in u)
    assert "from_publication_date" not in oa_params["filter"]
    assert "from-pub-date" not in cr_params["filter"]
    assert "PUB_YEAR" not in ep_params["query"]
    assert "year" not in s2_params

    old_arxiv_kept = await fetch_arxiv_recent("cybernetics", days_back=0)
    assert len(old_arxiv_kept) == 2
    old_doaj_kept = await fetch_doaj_articles("cybernetics", "Systems", days_back=0)
    assert len(old_doaj_kept) == 2

    # 2. Strict 30-day window drops 2010 works and passes web search freshness flags
    old_arxiv_filtered = await fetch_arxiv_recent("cybernetics", days_back=30)
    assert len(old_arxiv_filtered) == 1 and "Fresh" in old_arxiv_filtered[0]["title"]
    old_doaj_filtered = await fetch_doaj_articles("cybernetics", "Systems", days_back=30)
    assert len(old_doaj_filtered) == 1 and "Modern" in old_doaj_filtered[0]["title"]

    rss_30 = await fetch_rss_feed_entries(
        [{"id": "t", "name": "MIT", "url": "https://rss.example.org/feed.xml", "discipline": "CS"}],
        keywords=["feedback"],
        days_back=30,
    )
    assert len(rss_30) == 1 and "2026" in rss_30[0]["title"]

    recorded.clear()
    cfg_ws = load_discovery_source_config()
    await fetch_credible_web_search(
        "feedback", "CS", search_cfg={"provider": "searxng", "searxng_base_url": "http://searx.local"}, full_cfg=cfg_ws, days_back=30
    )
    await fetch_credible_web_search(
        "feedback", "CS", search_cfg={"provider": "brave", "api_key": "k"}, full_cfg=cfg_ws, days_back=30
    )
    await fetch_credible_web_search(
        "feedback", "CS", search_cfg={"provider": "tavily", "api_key": "k"}, full_cfg=cfg_ws, days_back=30
    )
    await fetch_credible_web_search(
        "feedback", "CS", search_cfg={"provider": "serper", "api_key": "k"}, full_cfg=cfg_ws, days_back=30
    )
    assert next(p for u, p in recorded if "searx.local" in u)["time_range"] == "month"
    assert next(p for u, p in recorded if "api.search.brave.com" in u)["freshness"] == "pm"
    assert next(p for u, p in recorded if "api.tavily.com" in u)["days"] == 30
    assert next(p for u, p in recorded if "google.serper.dev" in u)["tbs"] == "qdr:m"

    # 3. API persistence for time_range_days, custom_search_domains, and custom_domain_mode
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "timerange@example.com", "password": "password123", "display_name": "TR"},
        )
        assert r_reg.status_code == 201
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}
        uid = (await client.get("/api/v1/auth/me", headers=headers)).json()["id"]

        r_put = await client.put(
            "/api/v1/discovery/sources",
            headers=headers,
            json={
                "time_range_days": 0,
                "custom_search_domains": ["Quantum Computing", "Synthetic Biology"],
                "custom_domain_mode": "override",
            },
        )
        assert r_put.status_code == 200
        body = r_put.json()
        assert body["time_range_days"] == 0
        assert body["custom_search_domains"] == ["Quantum Computing", "Synthetic Biology"]
        assert body["custom_domain_mode"] == "override"

        r_get = await client.get("/api/v1/discovery/sources", headers=headers)
        assert r_get.status_code == 200
        assert r_get.json()["time_range_days"] == 0
        assert r_get.json()["custom_domain_mode"] == "override"

    # 4. Override vs Append domain seeding in collect_dual_pools_for_platform
    async def fake_complete(**kwargs):
        raise RuntimeError("Force deterministic fallback query planner")

    monkeypatch.setattr(model_router, "complete", fake_complete)

    async with db_mod.AsyncSessionLocal() as s:
        res_override = await collect_dual_pools_for_platform(
            s,
            interest_seeds=["User Profile Topic"],
            limit_per_pool=4,
            user_id=uid,
        )
        assert res_override["time_range_days"] == 0
        assert res_override["custom_domain_mode"] == "override"
        assert res_override["sampled_core_seeds"] == ["Quantum Computing", "Synthetic Biology"]
        assert "User Profile Topic" not in res_override["sampled_core_seeds"]

        save_discovery_source_config(
            {
                "time_range_days": 90,
                "custom_search_domains": ["Quantum Computing"],
                "custom_domain_mode": "append",
            }
        )
        res_append = await collect_dual_pools_for_platform(
            s,
            interest_seeds=["User Profile Topic"],
            limit_per_pool=4,
            user_id=uid,
        )
        assert res_append["time_range_days"] == 90
        assert res_append["custom_domain_mode"] == "append"
        assert "Quantum Computing" in res_append["sampled_core_seeds"]
        assert "User Profile Topic" in res_append["sampled_core_seeds"]


@pytest.mark.asyncio
async def test_configurable_fetch_limit_and_right_bookshelf_capacity(monkeypatch):
    async def fake_complete(**kwargs):
        raise RuntimeError("Fallback query planner")

    monkeypatch.setattr(model_router, "complete", fake_complete)

    class EmptyHttp:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None, headers=None, **kwargs):
            u = str(url)
            return httpx.Response(200, request=httpx.Request("GET", u), json={})

    monkeypatch.setattr(httpx, "AsyncClient", lambda *a, **kw: EmptyHttp())

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "capacity@example.com",
                "password": "password123",
                "display_name": "Cap",
            },
        )
        assert r_reg.status_code == 201
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}
        uid = (await client.get("/api/v1/auth/me", headers=headers)).json()["id"]

        # 1. Defaults match right-wing 3D bookshelf capacity (18,000) and balanced batch (6/track)
        r_get0 = await client.get("/api/v1/discovery/sources", headers=headers)
        assert r_get0.status_code == 200
        d0 = r_get0.json()
        assert d0["fetch_limit_per_pool"] == 6
        assert d0["max_catalog_entries"] == 18000
        assert d0["right_bookshelf_capacity"] == 18000

        # 2. Bounds validation (422 for invalid limits)
        assert (
            await client.put(
                "/api/v1/discovery/sources",
                headers=headers,
                json={"fetch_limit_per_pool": 0},
            )
        ).status_code == 422
        assert (
            await client.put(
                "/api/v1/discovery/sources",
                headers=headers,
                json={"fetch_limit_per_pool": 26},
            )
        ).status_code == 422
        assert (
            await client.put(
                "/api/v1/discovery/sources",
                headers=headers,
                json={"max_catalog_entries": 19000},
            )
        ).status_code == 422

        # 3. Persist custom batch size and capacity, and test /catalog?limit=18000
        r_put = await client.put(
            "/api/v1/discovery/sources",
            headers=headers,
            json={"fetch_limit_per_pool": 15, "max_catalog_entries": 18000},
        )
        assert r_put.status_code == 200
        assert r_put.json()["fetch_limit_per_pool"] == 15
        assert r_put.json()["max_catalog_entries"] == 18000

        assert (
            await client.get("/api/v1/discovery/catalog?limit=18000", headers=headers)
        ).status_code == 200
        assert (
            await client.get("/api/v1/discovery/catalog?limit=18001", headers=headers)
        ).status_code == 422

    # 4. Omitting limit_per_pool in collect_dual_pools_for_platform picks up configured 15 & 18000
    async with db_mod.AsyncSessionLocal() as s:
        res = await collect_dual_pools_for_platform(
            s,
            interest_seeds=["Computer Science"],
            user_id=uid,
        )
        assert res["fetch_limit_per_pool"] == 15
        assert res["max_catalog_entries"] == 18000


@pytest.mark.asyncio
async def test_recommendations_persist_across_refresh_and_days_without_duplicates(monkeypatch):
    from datetime import date, timedelta
    from app.models.discovery import DailyRecommendation

    async def fake_complete(*args, **kwargs):
        return CompletionResult(text="{}", model_used="mock:llm", provider="mock")

    async def fake_embed(*args, **kwargs):
        return EmbedResult(vectors=[[0.1, 0.2, 0.3]], model_used="gemini:gemini-embedding-001")

    monkeypatch.setattr(model_router, "complete", fake_complete)
    monkeypatch.setattr(model_router, "embed", fake_embed)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "persist_rec@example.com",
                "password": "password123",
                "display_name": "Persist User",
            },
        )
        assert r_reg.status_code == 201
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}
        uid = (await client.get("/api/v1/auth/me", headers=headers)).json()["id"]

        await client.patch(
            "/api/v1/discovery/preferences",
            headers=headers,
            json={"cross_domain_ratio": 0.4, "daily_rec_count": 3},
        )

        # Seed 6 distinct catalog papers with precomputed skeletons
        async with db_mod.AsyncSessionLocal() as s:
            for i in range(6):
                s.add(
                    PublicCatalogPaper(
                        source_type="openalex",
                        external_id=f"openalex:PERSIST_{i}",
                        doi=f"10.1000/persist.{i}",
                        source_url=f"https://journal.example.org/persist/{i}",
                        title=f"Adaptive Distributed Resilience Mechanism Study {i}",
                        abstract=f"Detailed empirical evaluation of feedback stability in system {i}.",
                        primary_discipline="Ecology" if i % 2 == 0 else "Computer Science",
                        pool_track="horizon" if i % 2 == 0 else "core",
                        core_tension=f"Tension {i}",
                        mechanism_pattern=f"Mechanism {i}",
                    )
                )
            await s.commit()

        # 1. First refresh draws 3 pending recommendations
        r_ref1 = await client.post("/api/v1/discovery/refresh", headers=headers)
        assert r_ref1.status_code == 200
        recs1 = r_ref1.json()["recommendations"]
        assert len(recs1) == 3
        first_ids = {r["catalog_paper"]["id"] for r in recs1}

        # 2. Simulate app restart / calendar rollover by backdating those recs to 2 days ago
        async with db_mod.AsyncSessionLocal() as s:
            rows = (
                await s.execute(
                    select(DailyRecommendation).where(DailyRecommendation.user_id == uid)
                )
            ).scalars().all()
            for row in rows:
                row.rec_date = date.today() - timedelta(days=2)
            await s.commit()

        r_daily_after_rollover = await client.get("/api/v1/discovery/daily", headers=headers)
        assert r_daily_after_rollover.status_code == 200
        rolled = r_daily_after_rollover.json()["recommendations"]
        assert len(rolled) == 3
        assert {r["catalog_paper"]["id"] for r in rolled} == first_ids

        # 3. Second refresh appends 3 NEW unseen cards while preserving the 3 older pending ones
        r_ref2 = await client.post("/api/v1/discovery/refresh", headers=headers)
        assert r_ref2.status_code == 200
        recs2 = r_ref2.json()["recommendations"]
        assert len(recs2) == 6
        all_cat_ids = [r["catalog_paper"]["id"] for r in recs2]
        assert len(set(all_cat_ids)) == 6  # Zero duplicates!
        assert first_ids.issubset(set(all_cat_ids))

        # 4. Dismiss one card; refreshing again when pool is exhausted must NOT resurrect it
        dismiss_rec_id = recs2[0]["id"]
        dismissed_cat_id = recs2[0]["catalog_paper"]["id"]
        r_dis = await client.post(
            f"/api/v1/discovery/recommendations/{dismiss_rec_id}/feedback",
            headers=headers,
            json={"status": "dismissed", "reason": "Already know this"},
        )
        assert r_dis.status_code == 200

        r_ref3 = await client.post("/api/v1/discovery/refresh", headers=headers)
        assert r_ref3.status_code == 200
        recs3 = r_ref3.json()["recommendations"]
        assert len(recs3) == 5
        assert dismissed_cat_id not in {r["catalog_paper"]["id"] for r in recs3}


@pytest.mark.asyncio
async def test_dedup_excludes_library_papers_and_blocks_duplicate_save(monkeypatch):
    from app.models.paper import Paper

    async def fake_complete(*args, **kwargs):
        return CompletionResult(text="{}", model_used="mock:llm", provider="mock")

    async def fake_embed(*args, **kwargs):
        return EmbedResult(vectors=[[0.1, 0.2, 0.3]], model_used="gemini:gemini-embedding-001")

    monkeypatch.setattr(model_router, "complete", fake_complete)
    monkeypatch.setattr(model_router, "embed", fake_embed)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "dedup_lib@example.com",
                "password": "password123",
                "display_name": "Dedup User",
            },
        )
        assert r_reg.status_code == 201
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}
        uid = (await client.get("/api/v1/auth/me", headers=headers)).json()["id"]

        # Seed existing personal library paper imported manually via URL with tracking params
        async with db_mod.AsyncSessionLocal() as s:
            existing_p = Paper(
                user_id=uid,
                source_type="url",
                external_id="manual-web-alpha",
                source_url="https://example.org/papers/alpha-grid?utm_source=twitter",
                title="Resilient Microgrid Equilibrium Under Intermittent Supply",
                abstract="Personal library paper already imported.",
                primary_discipline="Energy Systems",
                lifecycle_stage="star",
                parse_status="ready",
            )
            s.add(existing_p)
            await s.commit()
            await s.refresh(existing_p)
            existing_pid = existing_p.id

            # Catalog item 1: shares canonical URL (http + www + trailing slash) despite different external_id
            cp_same_url = PublicCatalogPaper(
                source_type="rss",
                external_id="rss:example.org/alpha-grid",
                source_url="http://www.example.org/papers/alpha-grid/",
                title="Completely Different Feed Headline For Alpha Grid",
                abstract="Same canonical article link already owned by user.",
                primary_discipline="Energy Systems",
                pool_track="horizon",
                core_tension="T",
                mechanism_pattern="M",
            )
            # Catalog item 2: shares normalized title with existing paper
            cp_same_title = PublicCatalogPaper(
                source_type="openalex",
                external_id="openalex:W_DUP_TITLE",
                source_url="https://openalex.org/W_DUP_TITLE",
                title="Resilient Microgrid Equilibrium Under Intermittent Supply!",
                abstract="Duplicate title across different repository.",
                primary_discipline="Energy Systems",
                pool_track="horizon",
                core_tension="T",
                mechanism_pattern="M",
            )
            # Catalog item 3: genuinely new unseen article
            cp_fresh = PublicCatalogPaper(
                source_type="openalex",
                external_id="openalex:W_BRAND_NEW",
                source_url="https://example.org/papers/brand-new-topic",
                title="Biological Slime Mold Network Optimization Under Nutrient Scarcity",
                abstract="Completely distinct unseen research paper.",
                primary_discipline="Biology",
                pool_track="horizon",
                core_tension="T-new",
                mechanism_pattern="M-new",
            )
            s.add_all([cp_same_url, cp_same_title, cp_fresh])
            await s.commit()
            await s.refresh(cp_same_url)
            dup_url_cat_id = cp_same_url.id

        # 1. Refresh should only recommend cp_fresh, never the 2 articles already in personal library
        r_ref = await client.post("/api/v1/discovery/refresh", headers=headers)
        assert r_ref.status_code == 200
        recs = r_ref.json()["recommendations"]
        assert len(recs) == 1
        assert recs[0]["catalog_paper"]["external_id"] == "openalex:W_BRAND_NEW"

        # 2. GET /catalog should recognize cp_same_url & cp_same_title as already saved in library
        r_cat = await client.get("/api/v1/discovery/catalog", headers=headers)
        assert r_cat.status_code == 200
        by_ext = {item["catalog_paper"]["external_id"]: item for item in r_cat.json()}
        assert by_ext["rss:example.org/alpha-grid"]["saved_paper_id"] == existing_pid
        assert by_ext["openalex:W_DUP_TITLE"]["saved_paper_id"] == existing_pid
        assert by_ext["openalex:W_BRAND_NEW"]["saved_paper_id"] is None

        # 3. Direct save attempt on duplicate-source catalog paper returns existing paper cleanly with zero duplicate rows
        r_save = await client.post(
            f"/api/v1/discovery/catalog/{dup_url_cat_id}/save",
            headers=headers,
        )
        assert r_save.status_code == 200
        save_data = r_save.json()
        assert save_data["saved_paper_id"] == existing_pid
        assert save_data["already_in_library"] is True

        r_papers = await client.get("/api/v1/papers", headers=headers)
        assert r_papers.status_code == 200
        assert len(r_papers.json()) == 1


@pytest.mark.asyncio
async def test_recommendations_include_utc_batch_timestamps(monkeypatch):
    from datetime import datetime, timedelta, timezone
    from app.models.discovery import DailyRecommendation

    async def fake_complete(*args, **kwargs):
        return CompletionResult(text="{}", model_used="mock:llm", provider="mock")

    async def fake_embed(*args, **kwargs):
        return EmbedResult(vectors=[[0.1, 0.2, 0.3]], model_used="gemini:gemini-embedding-001")

    monkeypatch.setattr(model_router, "complete", fake_complete)
    monkeypatch.setattr(model_router, "embed", fake_embed)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "ts_batch@example.com",
                "password": "password123",
                "display_name": "Timestamp User",
            },
        )
        assert r_reg.status_code == 201
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}
        uid = (await client.get("/api/v1/auth/me", headers=headers)).json()["id"]

        await client.patch(
            "/api/v1/discovery/preferences",
            headers=headers,
            json={"cross_domain_ratio": 0.5, "daily_rec_count": 2},
        )

        async with db_mod.AsyncSessionLocal() as s:
            for i in range(4):
                s.add(
                    PublicCatalogPaper(
                        source_type="openalex",
                        external_id=f"openalex:TS_BATCH_{i}",
                        doi=f"10.1000/ts.{i}",
                        source_url=f"https://journal.example.org/ts/{i}",
                        title=f"Timestamped Discovery Paper {i}",
                        abstract=f"Study on temporal batch distinction {i}.",
                        primary_discipline="Ecology" if i % 2 == 0 else "Computer Science",
                        pool_track="horizon" if i % 2 == 0 else "core",
                        core_tension=f"Tension {i}",
                        mechanism_pattern=f"Mechanism {i}",
                    )
                )
            await s.commit()

        # 1. First refresh creates batch 1 with explicit UTC timestamp shared across the batch
        r_ref1 = await client.post("/api/v1/discovery/refresh", headers=headers)
        assert r_ref1.status_code == 200
        recs1 = r_ref1.json()["recommendations"]
        assert len(recs1) == 2
        ts1_raw = [r["created_at"] for r in recs1]
        assert all(ts.endswith("Z") or ts.endswith("+00:00") for ts in ts1_raw)
        assert len(set(ts1_raw)) == 1
        batch1_ids = {r["id"] for r in recs1}

        # 2. Backdate batch 1 by 2 hours to simulate an earlier search batch on the same day
        older_dt = datetime.now(timezone.utc) - timedelta(hours=2)
        async with db_mod.AsyncSessionLocal() as s:
            rows = (
                await s.execute(
                    select(DailyRecommendation).where(DailyRecommendation.user_id == uid)
                )
            ).scalars().all()
            for row in rows:
                row.created_at = older_dt
            await s.commit()

        # 3. Second refresh appends 2 new cards with a newer shared batch timestamp
        r_ref2 = await client.post("/api/v1/discovery/refresh", headers=headers)
        assert r_ref2.status_code == 200

        r_daily = await client.get("/api/v1/discovery/daily", headers=headers)
        assert r_daily.status_code == 200
        all_recs = r_daily.json()["recommendations"]
        assert len(all_recs) == 4
        for r in all_recs:
            ts = r["created_at"]
            assert ts.endswith("Z") or ts.endswith("+00:00")
            parsed = datetime.fromisoformat(ts.replace("Z", "+00:00"))
            assert parsed.tzinfo is not None

        batch2_recs = [r for r in all_recs if r["id"] not in batch1_ids]
        batch1_recs = [r for r in all_recs if r["id"] in batch1_ids]
        assert len(batch2_recs) == 2
        assert len({r["created_at"] for r in batch2_recs}) == 1
        assert (
            datetime.fromisoformat(batch2_recs[0]["created_at"].replace("Z", "+00:00"))
            > datetime.fromisoformat(batch1_recs[0]["created_at"].replace("Z", "+00:00"))
        )
        # Newest batch cards appear before older batch cards
        assert {r["id"] for r in all_recs[:2]} == {r["id"] for r in batch2_recs}




