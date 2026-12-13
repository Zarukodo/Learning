from pathlib import Path
from fastapi import FastAPI
from fastapi.testclient import TestClient

import launcher
from app.core import config as config_mod
from app.main import _mount_frontend_dist


def test_ensure_portable_env_creates_and_preserves_secret(tmp_path: Path):
    first = launcher._ensure_portable_env(tmp_path)
    assert first["SECRET_KEY"]
    assert first["SECRET_KEY"] != launcher.DEV_PLACEHOLDER_SECRET
    assert first["ENABLE_BACKGROUND_SCHEDULER"].lower() == "true"

    # Calling again keeps the same generated secret key
    second = launcher._ensure_portable_env(tmp_path)
    assert second["SECRET_KEY"] == first["SECRET_KEY"]

    # If placeholder secret is present, it is replaced with a strong random secret
    env_file = tmp_path / ".env"
    env_file.write_text(
        f'SECRET_KEY="{launcher.DEV_PLACEHOLDER_SECRET}"\nCUSTOM_FLAG="keep_me"\n',
        encoding="utf-8",
    )
    third = launcher._ensure_portable_env(tmp_path)
    assert third["SECRET_KEY"] != launcher.DEV_PLACEHOLDER_SECRET
    assert third["CUSTOM_FLAG"] == "keep_me"


def test_mount_frontend_dist_spa_and_api_404(tmp_path: Path, monkeypatch):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "locales").mkdir(parents=True)
    (dist / "index.html").write_text("<html><body>SPA_ROOT</body></html>", encoding="utf-8")
    (dist / "assets" / "worker.mjs").write_text("export default 1;", encoding="utf-8")
    (dist / "locales" / "manifest.json").write_text('{"defaultLocale":"zh-TW"}', encoding="utf-8")

    monkeypatch.setattr(config_mod.settings, "WEB_DIST_DIR", str(dist))

    test_app = FastAPI()

    @test_app.get("/api/v1/ping")
    async def ping():
        return {"ok": True}

    _mount_frontend_dist(test_app)
    client = TestClient(test_app)

    assert client.get("/api/v1/ping").json() == {"ok": True}
    assert client.get("/api/v1/does-not-exist").status_code == 404

    r_root = client.get("/")
    assert r_root.status_code == 200
    assert "SPA_ROOT" in r_root.text

    r_spa = client.get("/library")
    assert r_spa.status_code == 200
    assert "SPA_ROOT" in r_spa.text

    r_mjs = client.get("/assets/worker.mjs")
    assert r_mjs.status_code == 200
    assert "javascript" in r_mjs.headers.get("content-type", "")

    r_locale = client.get("/locales/manifest.json")
    assert r_locale.status_code == 200
    assert r_locale.json()["defaultLocale"] == "zh-TW"


def test_check_existing_instance_and_browser_lookup(tmp_path: Path, monkeypatch):
    assert launcher._check_existing_instance(tmp_path) is None

    (tmp_path / "data").mkdir(parents=True)
    (tmp_path / "data" / "running.json").write_text('{"port": 19999}', encoding="utf-8")

    monkeypatch.setattr(launcher, "_is_health_ok", lambda port, timeout=0.8: port == 19999)
    assert launcher._check_existing_instance(tmp_path) == 19999

    monkeypatch.setattr(launcher, "_is_health_ok", lambda port, timeout=0.8: False)
    assert launcher._check_existing_instance(tmp_path) is None
