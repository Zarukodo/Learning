import io
import json
import zipfile
import httpx
import pymupdf
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core import database as db_mod
from app.core import storage as storage_mod
from app.core.config import settings
from app.core.database import Base, get_db
from app.core.model_router import CompletionResult, model_router
from app.main import app
from app.routers import auth as auth_router
from app.services import link_extractor, paper_service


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
async def _setup_db(tmp_path, monkeypatch):
    """Isolate every test run onto a fresh temporary SQLite DB and storage dir so dev data is never touched."""
    test_db_path = tmp_path / "test_academic_nebula.db"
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


@pytest.mark.asyncio
async def test_phase1_full_flow_and_isolation(monkeypatch):
    async def fake_complete(**kwargs):
        if "舊論文" in kwargs.get("prompt", ""):
            payload = {"anchors": []}
        elif '"block_id"' in kwargs.get("prompt", ""):
            import re as _re
            ids = _re.findall(r'"block_id":\s*"([^"]+)"', kwargs.get("prompt", ""))
            lang_prefix = "日本語訳_" if "日本語" in kwargs.get("prompt", "") else "中文譯文_"
            payload = {
                "items": [
                    {"block_id": bid, "translated_text": f"{lang_prefix}{i}"}
                    for i, bid in enumerate(ids)
                ]
            }
        else:
            payload = {
                "one_line_hook": "借鏡螞蟻費洛蒙正回饋與揮發機制，解決斷線網路的動態路由。",
                "pain_point_story": "傳統路由表在頻繁斷線下會來不及同步。",
                "core_trick": "局部路徑評分隨時間衰減。",
                "familiar_analogy": "就像分散式微服務裡的 Redis TTL 熔斷權重。",
                "mermaid_diagram": 'flowchart LR\nA["封包探測"] --> B["更新局部權重"]',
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

        # 3. Universal Cloud Provider Profile Creation
        r_models = await client.get("/api/v1/settings/models", headers=headers_a)
        assert r_models.status_code == 200
        assert len(r_models.json()["providers"]) >= 9

        r_custom = await client.put(
            "/api/v1/settings/models",
            headers=headers_a,
            json={
                "providers": [
                    {
                        "id": "custom_siliconflow",
                        "name": "SiliconFlow Cloud",
                        "protocol": "openai_compatible",
                        "deployment": "cloud",
                        "base_url": "https://api.siliconflow.cn/v1",
                        "default_model": "Qwen/Qwen2.5-72B-Instruct",
                        "api_key": "sf-secret-key",
                        "is_custom": True,
                    }
                ],
                "task_configs": {
                    "macro_overview": {
                        "provider": "custom_siliconflow",
                        "model": "Qwen/Qwen2.5-72B-Instruct",
                        "deployment": "cloud",
                    }
                },
            },
        )
        assert r_custom.status_code == 200
        assert "by_provider" in r_custom.json()["usage_summary"]
        custom_p = [p for p in r_custom.json()["providers"] if p["id"] == "custom_siliconflow"]
        assert len(custom_p) == 1
        assert custom_p[0]["has_api_key"] is True
        assert r_custom.json()["task_configs"]["macro_overview"]["provider"] == "custom_siliconflow"

        # 4. Upload PDF & test PDF download
        pdf_bytes = _make_sample_pdf()
        r_up = await client.post(
            "/api/v1/papers/import",
            headers=headers_a,
            files={"file": ("ant_routing.pdf", pdf_bytes, "application/pdf")},
        )
        assert r_up.status_code == 200
        paper_id = r_up.json()["id"]
        assert r_up.json()["has_pdf"] is True

        r_pdf = await client.get(f"/api/v1/papers/{paper_id}/pdf", headers=headers_a)
        assert r_pdf.status_code == 200

        # 5. Macro, Anchors, Micro SSE, Analogy SSE, Vault Export
        r_macro = await client.post(f"/api/v1/papers/{paper_id}/macro", headers=headers_a)
        assert r_macro.status_code == 200
        assert "Redis TTL" in r_macro.json()["content_json"]["familiar_analogy"]

        # Micro by page_number (for PDF.js native page reader)
        r_micro_page = await client.post(
            f"/api/v1/papers/{paper_id}/micro?page_number=1",
            headers=headers_a,
        )
        assert r_micro_page.status_code == 200
        assert "TTL 權重衰減機制" in r_micro_page.text

        # PDF Page Bilingual Translation (Mode A + Mode B norm_bbox)
        r_trans = await client.post(
            f"/api/v1/papers/{paper_id}/translate?page_number=1",
            headers=headers_a,
        )
        assert r_trans.status_code == 200
        t_items = r_trans.json()["content_json"]["items"]
        assert len(t_items) >= 1
        assert t_items[0]["translated"].startswith("中文譯文_")
        assert "x" in t_items[0]["norm_bbox"]

        # Highlight save & delete
        r_hl = await client.post(
            f"/api/v1/papers/{paper_id}/notes",
            headers=headers_a,
            json={
                "layer_type": "user_highlight",
                "content_md": "> fault-tolerant packet routing",
                "content_json": {
                    "quote": "fault-tolerant packet routing",
                    "pdf_highlight": {"page": 1, "rects": [{"x": 0.1, "y": 0.2, "w": 0.4, "h": 0.02}]},
                },
            },
        )
        assert r_hl.status_code == 200
        hl_id = r_hl.json()["id"]
        r_del_hl = await client.delete(f"/api/v1/papers/{paper_id}/notes/{hl_id}", headers=headers_a)
        assert r_del_hl.status_code == 204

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

        r_zip = await client.get("/api/v1/export/markdown", headers=headers_a)
        assert r_zip.status_code == 200
        zf = zipfile.ZipFile(io.BytesIO(r_zip.content))
        assert "INDEX.md" in zf.namelist()

        # Verify per-provider usage breakdown works cleanly
        from app.models.event import ModelUsageLog
        async with db_mod.AsyncSessionLocal() as s:
            me_res = await client.get("/api/v1/auth/me", headers=headers_a)
            uid = me_res.json()["id"]
            s.add(
                ModelUsageLog(
                    user_id=uid,
                    task_type="macro_overview",
                    provider="gemini",
                    model="gemini-3.8-flash",
                    input_tokens=1200,
                    output_tokens=800,
                    latency_ms=320,
                )
            )
            s.add(
                ModelUsageLog(
                    user_id=uid,
                    task_type="analogy_chat",
                    provider="openrouter",
                    model="anthropic/claude-sonnet-4",
                    input_tokens=600,
                    output_tokens=400,
                    latency_ms=450,
                )
            )
            await s.commit()

        r_usage = await client.get("/api/v1/settings/models", headers=headers_a)
        assert r_usage.status_code == 200
        by_p = {u["provider_id"]: u for u in r_usage.json()["usage_summary"]["by_provider"]}
        assert by_p["gemini"]["total_tokens"] == 2000
        assert by_p["openrouter"]["total_tokens"] == 1000

        # 6. Multi-tenant isolation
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


@pytest.mark.asyncio
async def test_email_otp_and_google_oauth_config(monkeypatch):
    sent_codes: list[tuple[str, str]] = []
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.test.local")
    monkeypatch.setattr(
        auth_router,
        "_send_otp_email_sync",
        lambda recipient, code: sent_codes.append((recipient, code)),
    )

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_prov = await client.get("/api/v1/auth/providers")
        assert r_prov.status_code == 200
        assert r_prov.json()["email_otp_enabled"] is True

        # Request OTP
        r_req = await client.post(
            "/api/v1/auth/email-otp/request",
            json={"email": "otpuser@example.com"},
        )
        assert r_req.status_code == 200
        assert len(sent_codes) == 1
        code = sent_codes[0][1]

        # Wrong OTP fails
        r_bad = await client.post(
            "/api/v1/auth/email-otp/verify",
            json={"email": "otpuser@example.com", "code": "000000"},
        )
        assert r_bad.status_code == 400

        # Valid OTP creates account & returns JWT
        r_ok = await client.post(
            "/api/v1/auth/email-otp/verify",
            json={"email": "otpuser@example.com", "code": code, "display_name": "OTP User"},
        )
        assert r_ok.status_code == 200
        assert r_ok.json()["access_token"]

        # Google OAuth redirect when configured
        monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "test-client-id")
        monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", "test-client-secret")
        r_g = await client.get("/api/v1/auth/google/login", follow_redirects=False)
        assert r_g.status_code == 307
        assert "accounts.google.com/o/oauth2/v2/auth" in r_g.headers["location"]


@pytest.mark.asyncio
async def test_forgot_password_change_password_and_google_origin(monkeypatch):
    from urllib.parse import parse_qs, urlparse
    from jose import jwt

    reset_codes: list[tuple[str, str]] = []
    login_codes: list[tuple[str, str]] = []

    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "test-client-id")
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", "test-client-secret")
    monkeypatch.setattr(settings, "SMTP_HOST", "")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Google OAuth state preserves safe local origin and blocks external open-redirect origin
        r_safe = await client.get(
            "/api/v1/auth/google/login?origin=http://127.0.0.1:8000", follow_redirects=False
        )
        assert r_safe.status_code == 307
        q_safe = parse_qs(urlparse(r_safe.headers["location"]).query)
        st_safe = jwt.decode(q_safe["state"][0], settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        assert st_safe["frontend_origin"] == "http://127.0.0.1:8000"

        r_evil = await client.get(
            "/api/v1/auth/google/login?origin=https://evil.example.com", follow_redirects=False
        )
        assert r_evil.status_code == 307
        q_evil = parse_qs(urlparse(r_evil.headers["location"]).query)
        st_evil = jwt.decode(q_evil["state"][0], settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        assert st_evil["frontend_origin"] == settings.FRONTEND_URL.rstrip("/")

        # 2. Forgot password without SMTP: localhost falls back to local file, remote returns 503
        r_no_smtp_local = await client.post(
            "/api/v1/auth/forgot-password/request",
            json={"email": "resetuser@example.com"},
        )
        assert r_no_smtp_local.status_code == 200
        assert r_no_smtp_local.json()["delivery_mode"] == "local_file"

        remote_transport = ASGITransport(app=app, client=("203.0.113.10", 54321))
        async with AsyncClient(transport=remote_transport, base_url="http://test") as remote_client:
            r_no_smtp_remote = await remote_client.post(
                "/api/v1/auth/forgot-password/request",
                json={"email": "resetuser@example.com"},
            )
            assert r_no_smtp_remote.status_code == 503

        # 3. Passwordless OTP user can set initial password via /change-password
        monkeypatch.setattr(settings, "SMTP_HOST", "smtp.test.local")
        monkeypatch.setattr(
            auth_router, "_send_otp_email_sync", lambda r, c: login_codes.append((r, c))
        )
        monkeypatch.setattr(
            auth_router, "_send_reset_email_sync", lambda r, c: reset_codes.append((r, c))
        )

        r_otp_req = await client.post(
            "/api/v1/auth/email-otp/request", json={"email": "pwless@example.com"}
        )
        assert r_otp_req.status_code == 200
        r_otp_ok = await client.post(
            "/api/v1/auth/email-otp/verify",
            json={"email": "pwless@example.com", "code": login_codes[-1][1]},
        )
        assert r_otp_ok.status_code == 200
        tok_pwless = r_otp_ok.json()["access_token"]
        h_pwless = {"Authorization": f"Bearer {tok_pwless}"}

        r_me = await client.get("/api/v1/auth/me", headers=h_pwless)
        assert r_me.json()["has_password"] is False

        r_set = await client.post(
            "/api/v1/auth/change-password",
            headers=h_pwless,
            json={"current_password": "", "new_password": "initpass1"},
        )
        assert r_set.status_code == 200
        r_me2 = await client.get("/api/v1/auth/me", headers=h_pwless)
        assert r_me2.json()["has_password"] is True

        # Wrong current password rejected; correct current password updates password
        r_bad_chg = await client.post(
            "/api/v1/auth/change-password",
            headers=h_pwless,
            json={"current_password": "wrong", "new_password": "secondpass2"},
        )
        assert r_bad_chg.status_code == 400

        r_good_chg = await client.post(
            "/api/v1/auth/change-password",
            headers=h_pwless,
            json={"current_password": "initpass1", "new_password": "secondpass2"},
        )
        assert r_good_chg.status_code == 200

        r_old_login = await client.post(
            "/api/v1/auth/login", json={"email": "pwless@example.com", "password": "initpass1"}
        )
        assert r_old_login.status_code == 401
        r_new_login = await client.post(
            "/api/v1/auth/login", json={"email": "pwless@example.com", "password": "secondpass2"}
        )
        assert r_new_login.status_code == 200

        # 4. Forgot password via SMTP OTP resets password and cannot be abused for login-OTP endpoint
        r_fp_req = await client.post(
            "/api/v1/auth/forgot-password/request",
            json={"email": "pwless@example.com"},
        )
        assert r_fp_req.status_code == 200
        assert len(reset_codes) == 1
        reset_code = reset_codes[0][1]

        r_cross = await client.post(
            "/api/v1/auth/email-otp/verify",
            json={"email": "pwless@example.com", "code": reset_code},
        )
        assert r_cross.status_code == 400

        r_fp_ok = await client.post(
            "/api/v1/auth/forgot-password/reset",
            json={"email": "pwless@example.com", "code": reset_code, "new_password": "resetpass9"},
        )
        assert r_fp_ok.status_code == 200

        r_fp_reuse = await client.post(
            "/api/v1/auth/forgot-password/reset",
            json={"email": "pwless@example.com", "code": reset_code, "new_password": "resetpass9"},
        )
        assert r_fp_reuse.status_code == 400

        r_final_login = await client.post(
            "/api/v1/auth/login", json={"email": "pwless@example.com", "password": "resetpass9"}
        )
        assert r_final_login.status_code == 200


@pytest.mark.asyncio
async def test_universal_link_extractor_and_unreadable_alerts(monkeypatch):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "linkuser@example.com", "password": "password123", "display_name": "Link"},
        )
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}

        # 1. Mock HTML web article & blocked pages
        class DummyResponse:
            def __init__(self, status_code: int, text: str, ctype: str = "text/html"):
                self.status_code = status_code
                self.text = text
                self.content = text.encode("utf-8")
                self.headers = {"content-type": ctype}

            def json(self):
                return json.loads(self.text)

        html_map = {
            "https://blog.example.com/good-article": DummyResponse(
                200,
                "<html><head><title>Self-Organizing Queues</title></head><body><article>"
                "<h1>Self-Organizing Queues</h1>"
                "<h2>Core Idea</h2>"
                '<img src="/images/arch.png" onerror="alert(1)" />'
                "<script>window.evil=true</script>"
                "<p>Distributed message queues can adaptively balance partitions using local latency signals without a central coordinator.</p>"
                "<p>When backpressure builds up, downstream consumers propagate lightweight tokens upstream to throttle producers gracefully.</p>"
                "</article></body></html>",
            ),
            "https://blog.example.com/good-article-bg": DummyResponse(
                200,
                "<html><head><title>Background Article</title></head><body><article>"
                "<h1>Background Article</h1>"
                "<p>This article is imported asynchronously in the background while the user watches the loading animation in the reader page.</p>"
                "<p>Once complete, the reader page polls and renders the full reading snapshot seamlessly.</p>"
                "</article></body></html>",
            ),
            "https://paywall.example.com/blocked": DummyResponse(403, "Forbidden"),
            "https://bot.example.com/cf": DummyResponse(200, "<html><title>Just a moment...</title><body>cf-browser-verification</body></html>"),
            "https://spa.example.com/empty": DummyResponse(200, "<html><body><div id='root'></div></body></html>"),
        }

        class DummyAsyncClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, **kwargs):
                if "youtube.com/oembed" in str(url):
                    return DummyResponse(
                        200,
                        json.dumps({"title": "Distributed Consensus Lecture", "author_name": "MIT OCW"}),
                        "application/json",
                    )
                return html_map[str(url)]

        monkeypatch.setattr(httpx, "AsyncClient", DummyAsyncClient)

        # Good article succeeds (sync)
        r_art = await client.post(
            "/api/v1/papers/import-url",
            headers=headers,
            json={"url_or_id": "https://blog.example.com/good-article"},
        )
        assert r_art.status_code == 200
        assert r_art.json()["source_type"] == "web_article"
        assert r_art.json()["title"] == "Self-Organizing Queues"
        assert r_art.json()["has_pdf"] is False

        # Background import returns immediately and completes via BackgroundTasks
        r_bg = await client.post(
            "/api/v1/papers/import-url?background=true",
            headers=headers,
            json={"url_or_id": "https://blog.example.com/good-article-bg"},
        )
        assert r_bg.status_code == 200
        bg_id = r_bg.json()["id"]
        r_bg_det = await client.get(f"/api/v1/papers/{bg_id}", headers=headers)
        assert r_bg_det.status_code == 200
        assert r_bg_det.json()["parse_status"] == "ready"
        assert r_bg_det.json()["title"] == "Background Article"

        r_art_det = await client.get(f"/api/v1/papers/{r_art.json()['id']}", headers=headers)
        snap = r_art_det.json()["reader_snapshot_html"]
        assert "https://blog.example.com/images/arch.png" in snap
        assert "<script>" not in snap
        assert "onerror" not in snap

        # 403 Paywall / Anti-bot / Empty SPA give clear 422 reminders
        for bad_url in (
            "https://paywall.example.com/blocked",
            "https://bot.example.com/cf",
            "https://spa.example.com/empty",
        ):
            r_bad = await client.post(
                "/api/v1/papers/import-url",
                headers=headers,
                json={"url_or_id": bad_url},
            )
            assert r_bad.status_code == 422
            assert r_bad.json()["detail"]

        # 2. YouTube with transcript succeeds
        monkeypatch.setattr(
            link_extractor,
            "_fetch_yt_transcript_sync",
            lambda vid: [
                {"text": "Today we talk about Raft consensus.", "start": 0.0},
                {"text": "Leader election uses randomized timeouts to avoid split votes.", "start": 50.0},
            ],
        )
        r_yt = await client.post(
            "/api/v1/papers/import-url",
            headers=headers,
            json={"url_or_id": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"},
        )
        assert r_yt.status_code == 200
        assert r_yt.json()["source_type"] == "youtube"
        assert r_yt.json()["title"] == "Distributed Consensus Lecture"
        r_yt_det = await client.get(f"/api/v1/papers/{r_yt.json()['id']}", headers=headers)
        assert r_yt_det.json()["blocks"][0]["bbox"]["start_sec"] == 0.0

        # 3. YouTube without captions triggers AI fallback (and alerts cleanly when no key is set)
        def _raise_no_subs(_vid):
            raise RuntimeError("TranscriptsDisabled")

        monkeypatch.setattr(link_extractor, "_fetch_yt_transcript_sync", _raise_no_subs)
        monkeypatch.setattr(settings, "GEMINI_API_KEY", "")
        monkeypatch.setattr(settings, "OPENAI_API_KEY", "")
        r_yt_fail = await client.post(
            "/api/v1/papers/import-url",
            headers=headers,
            json={"url_or_id": "https://youtu.be/abcdefghijk"},
        )
        assert r_yt_fail.status_code == 422
        assert "字幕" in r_yt_fail.json()["detail"]

        # When fallback transcription succeeds, captionless YouTube imports cleanly
        async def _fake_ai_transcribe(url, prefs, is_youtube=False):
            return [{"text": "AI transcribed lecture segment.", "start": 12.0, "duration": 15.0}]

        monkeypatch.setattr(link_extractor, "_transcribe_video_via_cloud_ai", _fake_ai_transcribe)
        r_yt_ai = await client.post(
            "/api/v1/papers/import-url",
            headers=headers,
            json={"url_or_id": "https://youtu.be/xyz12345678"},
        )
        assert r_yt_ai.status_code == 200
        assert r_yt_ai.json()["source_type"] == "youtube"


@pytest.mark.asyncio
async def test_multi_format_document_uploads(tmp_path, monkeypatch):
    import docx
    from ebooklib import epub

    async def fake_tr_complete(**kwargs):
        import re as _re
        ids = _re.findall(r'"block_id":\s*"([^"]+)"', kwargs.get("prompt", ""))
        lang_prefix = "日本語訳_" if "日本語" in kwargs.get("prompt", "") else "中文譯文_"
        return CompletionResult(
            text=json.dumps(
                {
                    "items": [
                        {"block_id": bid, "translated_text": f"{lang_prefix}{i}"}
                        for i, bid in enumerate(ids)
                    ]
                },
                ensure_ascii=False,
            ),
            provider="gemini",
            model="gemini-3.8-flash",
            input_tokens=50,
            output_tokens=40,
            latency_ms=50,
        )

    monkeypatch.setattr(model_router, "complete", fake_tr_complete)

    # Prepare DOCX bytes
    doc = docx.Document()
    doc.core_properties.title = "Word Architecture Spec"
    doc.add_heading("1. Overview", level=1)
    doc.add_paragraph("Microservices communicate through asynchronous event streams.")
    tbl = doc.add_table(rows=2, cols=2)
    tbl.cell(0, 0).text = "Component"
    tbl.cell(0, 1).text = "Role"
    tbl.cell(1, 0).text = "Broker"
    tbl.cell(1, 1).text = "Message Queue"
    docx_buf = io.BytesIO()
    doc.save(docx_buf)
    docx_bytes = docx_buf.getvalue()

    # Prepare EPUB bytes
    book = epub.EpubBook()
    book.set_identifier("id123456")
    book.set_title("Complexity & Emergence")
    book.set_language("en")
    book.add_author("Jane Doe")
    c1 = epub.EpubHtml(title="Chapter 1", file_name="chap_01.xhtml", lang="en")
    c1.content = "<html><body><h1>Chapter 1: Emergence</h1><p>Local rules can give rise to surprising global order without central control.</p></body></html>"
    book.add_item(c1)
    book.spine = ["nav", c1]
    book.add_item(epub.EpubNcx())
    book.add_item(epub.EpubNav())
    epub_file = tmp_path / "sample.epub"
    epub.write_epub(str(epub_file), book)
    epub_bytes = epub_file.read_bytes()

    md_bytes = b"# Cross-Domain Notes\n\n## Pheromones\n\nStigmergy coordinates agents via environment state.\n"
    txt_bytes = "這是一份繁體中文純文字研究筆記，探討分散式共識與生物群體行為的同構性。".encode("utf-8")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "formats@example.com", "password": "password123", "display_name": "Fmt"},
        )
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}

        # MD + full-text multi-language translation cache check
        r_md = await client.post(
            "/api/v1/papers/import",
            headers=headers,
            files={"file": ("notes.md", md_bytes, "text/markdown")},
        )
        assert r_md.status_code == 200
        assert r_md.json()["source_type"] == "upload_md"
        assert r_md.json()["title"] == "Cross-Domain Notes"
        md_id = r_md.json()["id"]

        r_tr_zh = await client.post(
            f"/api/v1/papers/{md_id}/translate?target_language=繁體中文",
            headers=headers,
        )
        assert r_tr_zh.status_code == 200
        assert r_tr_zh.json()["content_json"]["items"][0]["translated"].startswith("中文譯文_")

        r_tr_ja = await client.post(
            f"/api/v1/papers/{md_id}/translate?target_language=日本語",
            headers=headers,
        )
        assert r_tr_ja.status_code == 200
        assert r_tr_ja.json()["content_json"]["items"][0]["translated"].startswith("日本語訳_")

        # TXT
        r_txt = await client.post(
            "/api/v1/papers/import",
            headers=headers,
            files={"file": ("memo.txt", txt_bytes, "text/plain")},
        )
        assert r_txt.status_code == 200
        assert r_txt.json()["source_type"] == "upload_txt"

        # DOCX
        r_docx = await client.post(
            "/api/v1/papers/import",
            headers=headers,
            files={"file": ("spec.docx", docx_bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
        assert r_docx.status_code == 200
        assert r_docx.json()["source_type"] == "upload_docx"
        assert r_docx.json()["title"] == "Word Architecture Spec"
        r_docx_det = await client.get(f"/api/v1/papers/{r_docx.json()['id']}", headers=headers)
        assert "<table>" in r_docx_det.json()["reader_snapshot_html"]

        # EPUB
        r_epub = await client.post(
            "/api/v1/papers/import",
            headers=headers,
            files={"file": ("book.epub", epub_bytes, "application/epub+zip")},
        )
        assert r_epub.status_code == 200
        assert r_epub.json()["source_type"] == "upload_epub"
        assert r_epub.json()["title"] == "Complexity & Emergence"
        r_epub_det = await client.get(f"/api/v1/papers/{r_epub.json()['id']}", headers=headers)
        assert "Emergence" in r_epub_det.json()["reader_snapshot_html"]

        # Unsupported extension rejected cleanly
        r_bad = await client.post(
            "/api/v1/papers/import",
            headers=headers,
            files={"file": ("virus.exe", b"MZ...", "application/octet-stream")},
        )
        assert r_bad.status_code == 400


@pytest.mark.asyncio
async def test_list_provider_models_endpoint(monkeypatch):
    from app.core.model_router import model_router, ModelConfigError

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "models@example.com", "password": "password123", "display_name": "Models"},
        )
        assert r_reg.status_code == 201
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}

        async def fake_list_models(**kwargs):
            if not kwargs.get("api_key") and kwargs.get("protocol") == "gemini":
                raise ModelConfigError("未提供 Gemini API Key")
            return ["gemini-2.5-flash", "gemini-2.5-pro"]

        monkeypatch.setattr(model_router, "list_models", fake_list_models)

        r_err = await client.post(
            "/api/v1/settings/models/list",
            headers=headers,
            json={"provider": "gemini", "protocol": "gemini"},
        )
        assert r_err.status_code == 400

        r_ok = await client.post(
            "/api/v1/settings/models/list",
            headers=headers,
            json={"provider": "gemini", "protocol": "gemini", "api_key": "test-key"},
        )
        assert r_ok.status_code == 200
        data = r_ok.json()
        assert data["ok"] is True
        assert data["provider"] == "gemini"
        assert "gemini-2.5-flash" in data["models"]

        # Verify built-in provider names override any legacy saved labels
        r_save = await client.put(
            "/api/v1/settings/models",
            headers=headers,
            json={
                "providers": [
                    {
                        "id": "gemini",
                        "name": "Google Gemini (預設推薦)",
                        "protocol": "gemini",
                        "deployment": "cloud",
                        "base_url": "",
                        "default_model": "gemini-2.5-flash",
                        "is_custom": False,
                    },
                    {
                        "id": "openrouter",
                        "name": "OpenRouter (全平台聚合)",
                        "protocol": "openai_compatible",
                        "deployment": "cloud",
                        "base_url": "https://openrouter.ai/api/v1",
                        "default_model": "google/gemini-2.5-flash",
                        "is_custom": False,
                    },
                ]
            },
        )
        assert r_save.status_code == 200
        names_by_id = {p["id"]: p["name"] for p in r_save.json()["providers"]}
        assert names_by_id["gemini"] == "Google Gemini"
        assert names_by_id["openrouter"] == "OpenRouter"


@pytest.mark.asyncio
async def test_password_recovery_modes_and_mail_settings(monkeypatch):
    import re
    from app.core.config import settings
    from app.core.mail import get_local_reset_code_path
    from app.routers import auth as auth_router
    from app.routers import settings as settings_router

    monkeypatch.setattr(settings, "SMTP_HOST", "")
    monkeypatch.setattr(settings, "MAIL_PROVIDER", "none")
    monkeypatch.setattr(settings, "RESEND_API_KEY", "")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r_reg = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "recover@example.com",
                "password": "initialpass1",
                "display_name": "Recover User",
            },
        )
        assert r_reg.status_code == 201
        headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}

        # 1. Localhost zero-setup fallback writes password_reset_code.txt & clears it after reset
        r_prov = await client.get("/api/v1/auth/providers")
        assert r_prov.status_code == 200
        prov_data = r_prov.json()
        assert prov_data["email_otp_enabled"] is False
        assert prov_data["local_reset_available"] is True
        assert prov_data["mail_provider"] == "none"

        r_local_fp = await client.post(
            "/api/v1/auth/forgot-password/request",
            json={"email": "recover@example.com"},
        )
        assert r_local_fp.status_code == 200
        fp_data = r_local_fp.json()
        assert fp_data["delivery_mode"] == "local_file"

        code_file = get_local_reset_code_path()
        assert code_file.exists()
        content = code_file.read_text(encoding="utf-8")
        m = re.search(r"(\d{6})", content)
        assert m is not None
        local_code = m.group(1)

        r_reset_ok = await client.post(
            "/api/v1/auth/forgot-password/reset",
            json={
                "email": "recover@example.com",
                "code": local_code,
                "new_password": "localresetpass2",
            },
        )
        assert r_reset_ok.status_code == 200
        assert not code_file.exists()

        r_login2 = await client.post(
            "/api/v1/auth/login",
            json={"email": "recover@example.com", "password": "localresetpass2"},
        )
        assert r_login2.status_code == 200

        # Remote client without mail config should be rejected with 503
        remote_transport = ASGITransport(app=app, client=("203.0.113.5", 43210))
        async with AsyncClient(transport=remote_transport, base_url="http://test") as remote_client:
            r_remote_prov = await remote_client.get("/api/v1/auth/providers")
            assert r_remote_prov.status_code == 200
            assert r_remote_prov.json()["local_reset_available"] is False

            r_remote_fp = await remote_client.post(
                "/api/v1/auth/forgot-password/request",
                json={"email": "recover@example.com"},
            )
            assert r_remote_fp.status_code == 503

        # 2. Offline Recovery Key generation, usage, and single-use invalidation
        r_me_before = await client.get("/api/v1/auth/me", headers=headers)
        assert r_me_before.json()["has_recovery_key"] is False

        r_gen = await client.post("/api/v1/auth/recovery-key/generate", headers=headers)
        assert r_gen.status_code == 200
        gen_data = r_gen.json()
        assert gen_data["recovery_key"].startswith("NEB-")
        assert gen_data["has_recovery_key"] is True

        r_me_after = await client.get("/api/v1/auth/me", headers=headers)
        assert r_me_after.json()["has_recovery_key"] is True

        r_bad_key = await client.post(
            "/api/v1/auth/forgot-password/reset-with-recovery-key",
            json={
                "email": "recover@example.com",
                "recovery_key": "NEB-0000-0000-0000",
                "new_password": "shouldfail9",
            },
        )
        assert r_bad_key.status_code == 400

        r_rk_ok = await client.post(
            "/api/v1/auth/forgot-password/reset-with-recovery-key",
            json={
                "email": "recover@example.com",
                "recovery_key": gen_data["recovery_key"].lower(),
                "new_password": "recoverykeypass3",
            },
        )
        assert r_rk_ok.status_code == 200

        r_rk_reuse = await client.post(
            "/api/v1/auth/forgot-password/reset-with-recovery-key",
            json={
                "email": "recover@example.com",
                "recovery_key": gen_data["recovery_key"],
                "new_password": "reusefail9",
            },
        )
        assert r_rk_reuse.status_code == 400

        r_login3 = await client.post(
            "/api/v1/auth/login",
            json={"email": "recover@example.com", "password": "recoverykeypass3"},
        )
        assert r_login3.status_code == 200

        r_me_consumed = await client.get("/api/v1/auth/me", headers=headers)
        assert r_me_consumed.json()["has_recovery_key"] is False

        # 3. Mail settings persistence (SMTP & Resend) + masked secrets + test endpoint
        r_mail_get0 = await client.get("/api/v1/settings/mail", headers=headers)
        assert r_mail_get0.status_code == 200
        assert r_mail_get0.json()["is_configured"] is False

        r_mail_smtp = await client.put(
            "/api/v1/settings/mail",
            headers=headers,
            json={
                "provider": "smtp",
                "smtp_host": "smtp.gmail.com",
                "smtp_port": 587,
                "smtp_user": "sender@gmail.com",
                "smtp_password": "app-secret-password",
                "smtp_from": "LearningLibrary <sender@gmail.com>",
                "smtp_use_tls": True,
            },
        )
        assert r_mail_smtp.status_code == 200
        smtp_body = r_mail_smtp.json()["mail"]
        assert smtp_body["provider"] == "smtp"
        assert smtp_body["is_configured"] is True
        assert smtp_body["has_smtp_password"] is True
        assert "app-secret-password" not in json.dumps(smtp_body)

        # Updating without smtp_password preserves existing secret
        r_mail_smtp2 = await client.put(
            "/api/v1/settings/mail",
            headers=headers,
            json={
                "provider": "smtp",
                "smtp_host": "smtp.gmail.com",
                "smtp_port": 587,
                "smtp_user": "sender@gmail.com",
                "smtp_from": "LearningLibrary <sender@gmail.com>",
                "smtp_use_tls": True,
            },
        )
        assert r_mail_smtp2.status_code == 200
        assert r_mail_smtp2.json()["mail"]["has_smtp_password"] is True

        r_prov_smtp = await client.get("/api/v1/auth/providers")
        assert r_prov_smtp.json()["email_otp_enabled"] is True
        assert r_prov_smtp.json()["mail_provider"] == "smtp"

        # Configure Resend and test delivery + forgot-password email path
        sent_resend = []

        async def fake_resend(recipient: str, subject: str, body: str, cfg=None):
            sent_resend.append((recipient, subject, body))

        monkeypatch.setattr(settings_router, "send_resend_email_async", fake_resend)
        monkeypatch.setattr(auth_router, "send_resend_email_async", fake_resend)

        r_mail_resend = await client.put(
            "/api/v1/settings/mail",
            headers=headers,
            json={
                "provider": "resend",
                "resend_api_key": "re_test_123456",
                "resend_from": "LearningLibrary <onboarding@resend.dev>",
            },
        )
        assert r_mail_resend.status_code == 200
        assert r_mail_resend.json()["mail"]["provider"] == "resend"
        assert r_mail_resend.json()["mail"]["has_resend_api_key"] is True

        r_prov_resend = await client.get("/api/v1/auth/providers")
        assert r_prov_resend.json()["mail_provider"] == "resend"

        r_test_mail = await client.post(
            "/api/v1/settings/mail/test",
            headers=headers,
            json={"recipient": "check@example.com"},
        )
        assert r_test_mail.status_code == 200
        assert sent_resend[-1][0] == "check@example.com"

        r_fp_resend = await client.post(
            "/api/v1/auth/forgot-password/request",
            json={"email": "recover@example.com"},
        )
        assert r_fp_resend.status_code == 200
        assert r_fp_resend.json()["delivery_mode"] == "email"
        assert sent_resend[-1][0] == "recover@example.com"

