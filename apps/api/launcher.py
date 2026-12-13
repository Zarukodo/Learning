import argparse
import json
import multiprocessing
import os
import secrets
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

from dotenv import dotenv_values

DEV_PLACEHOLDER_SECRET = "dev-change-this-secret-key-in-production"


def _configure_console_utf8() -> None:
    for stream in (sys.stdout, sys.stderr):
        if stream is not None and hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def _resolve_app_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def _ensure_portable_env(app_dir: Path) -> dict[str, str]:
    custom_env_file = os.environ.get("NEBULA_ENV_FILE")
    env_path = Path(custom_env_file) if custom_env_file else (app_dir / ".env")
    env_path.parent.mkdir(parents=True, exist_ok=True)
    if not env_path.exists():
        generated_secret = secrets.token_hex(32)
        default_env = (
            'APP_NAME="發散思維的個人書庫"\n'
            'ENVIRONMENT="production"\n'
            f'SECRET_KEY="{generated_secret}"\n'
            'DATABASE_URL="sqlite+aiosqlite:///./data/academic_nebula.db"\n'
            'STORAGE_DIR="./data/storage"\n'
            "ENABLE_BACKGROUND_SCHEDULER=true\n"
            'DEFAULT_CLOUD_PROVIDER="gemini"\n'
            'OLLAMA_BASE_URL="http://localhost:11434"\n'
        )
        env_path.write_text(default_env, encoding="utf-8")

    raw_values = dotenv_values(env_path)
    values = {k: v for k, v in raw_values.items() if k and v is not None}

    if not values.get("SECRET_KEY") or values.get("SECRET_KEY") == DEV_PLACEHOLDER_SECRET:
        new_secret = secrets.token_hex(32)
        values["SECRET_KEY"] = new_secret
        lines = env_path.read_text(encoding="utf-8").splitlines()
        replaced = False
        new_lines: list[str] = []
        for line in lines:
            if line.strip().startswith("SECRET_KEY="):
                new_lines.append(f'SECRET_KEY="{new_secret}"')
                replaced = True
            else:
                new_lines.append(line)
        if not replaced:
            new_lines.append(f'SECRET_KEY="{new_secret}"')
        env_path.write_text("\n".join(new_lines) + "\n", encoding="utf-8")

    return values


def _is_port_available(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind((host, port))
            return True
        except OSError:
            return False


def _pick_port(host: str, preferred_port: int) -> int:
    for port in range(preferred_port, preferred_port + 20):
        if _is_port_available(host, port):
            return port
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        return int(sock.getsockname()[1])


def _notify_when_ready(url: str, port: int, open_browser: bool) -> None:
    health_url = f"http://127.0.0.1:{port}/health"
    deadline = time.monotonic() + 30.0
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(health_url, timeout=1.5) as resp:
                if resp.status == 200:
                    # Wait briefly so Uvicorn's own startup log finishes printing first.
                    time.sleep(0.15)
                    print("", flush=True)
                    print("-" * 60, flush=True)
                    if open_browser:
                        print(f"  [就緒] 伺服器已啟動，正在為您開啟瀏覽器：{url}", flush=True)
                        print("         若未自動彈出視窗，請手動開啟上方網址。", flush=True)
                        print("-" * 60, flush=True)
                        webbrowser.open(url)
                    else:
                        print("  [就緒] 伺服器已啟動！請手動打開瀏覽器並輸入以下網址：", flush=True)
                        print(f"         http://localhost:{port}  (或 {url})", flush=True)
                        print("  [提示] 若在 Docker 內連接主機上的 Ollama，位址請填：", flush=True)
                        print("         http://host.docker.internal:11434", flush=True)
                        print("-" * 60, flush=True)
                    return
        except Exception:
            time.sleep(0.3)


def main() -> None:
    multiprocessing.freeze_support()
    _configure_console_utf8()

    parser = argparse.ArgumentParser(description="發散思維的個人書庫 本機啟動器")
    parser.add_argument("--host", default=os.environ.get("NEBULA_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("NEBULA_PORT", "8000")))
    parser.add_argument(
        "--no-browser",
        action="store_true",
        default=os.environ.get("NEBULA_NO_BROWSER", "").lower() in {"1", "true", "yes"},
    )
    args = parser.parse_args()

    app_dir = _resolve_app_dir()
    os.chdir(app_dir)

    env_values = _ensure_portable_env(app_dir)
    for k, v in env_values.items():
        os.environ.setdefault(k, v)
    port = _pick_port(args.host, args.port)

    browser_host = "127.0.0.1" if args.host in {"0.0.0.0", "::"} else args.host
    base_url = f"http://{browser_host}:{port}"

    os.environ.setdefault("SECRET_KEY", env_values["SECRET_KEY"])
    os.environ.setdefault("FRONTEND_URL", env_values.get("FRONTEND_URL", base_url))
    # Portable release disables Google OAuth unless explicitly configured in portable .env
    if "GOOGLE_CLIENT_ID" not in env_values:
        os.environ["GOOGLE_CLIENT_ID"] = ""
    if "GOOGLE_CLIENT_SECRET" not in env_values:
        os.environ["GOOGLE_CLIENT_SECRET"] = ""
    if "CORS_ORIGINS" not in env_values and "CORS_ORIGINS" not in os.environ:
        os.environ["CORS_ORIGINS"] = json.dumps(
            [f"http://127.0.0.1:{port}", f"http://localhost:{port}", base_url]
        )

    # Import after environment setup so Settings loads portable defaults.
    import uvicorn
    from app.main import app as fastapi_app

    print("=" * 60)
    print("  發散思維的個人書庫 (Divergent Personal Library)")
    print(f"  本機網址 / URL : {base_url}")
    print(f"  資料目錄 / Data: {app_dir / 'data'}")
    print("  提示：請勿關閉此視窗，關閉視窗即停止伺服器。")
    print("=" * 60)

    threading.Thread(
        target=_notify_when_ready,
        args=(base_url, port, not args.no_browser),
        daemon=True,
    ).start()

    uvicorn.run(
        fastapi_app,
        host=args.host,
        port=port,
        log_level="info",
    )


if __name__ == "__main__":
    main()
