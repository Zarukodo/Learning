import argparse
import json
import multiprocessing
import os
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path
from typing import Any

from dotenv import dotenv_values

DEV_PLACEHOLDER_SECRET = "dev-change-this-secret-key-in-production"


def _configure_output_streams(app_dir: Path) -> None:
    # When built with PyInstaller console=False on Windows, stdout/stderr are None.
    # Redirect them to data/app.log so uvicorn logging never crashes on NoneType.
    if sys.stdout is None or sys.stderr is None:
        log_dir = app_dir / "data"
        log_dir.mkdir(parents=True, exist_ok=True)
        log_file = open(log_dir / "app.log", "a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = log_file
        if sys.stderr is None:
            sys.stderr = log_file
        return

    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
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
            'APP_NAME="LearningLibrary"\n'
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


def _find_app_browser() -> Path | None:
    """Locate Edge or Chrome binary for standalone --app desktop window mode."""
    candidates: list[Path] = []
    local_app = os.environ.get("LOCALAPPDATA", "")
    prog_x86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
    prog_x64 = os.environ.get("ProgramFiles", r"C:\Program Files")

    if sys.platform == "win32":
        candidates.extend(
            [
                Path(prog_x86) / "Microsoft" / "Edge" / "Application" / "msedge.exe",
                Path(prog_x64) / "Microsoft" / "Edge" / "Application" / "msedge.exe",
                Path(local_app) / "Microsoft" / "Edge" / "Application" / "msedge.exe" if local_app else Path(),
                Path(prog_x64) / "Google" / "Chrome" / "Application" / "chrome.exe",
                Path(prog_x86) / "Google" / "Chrome" / "Application" / "chrome.exe",
                Path(local_app) / "Google" / "Chrome" / "Application" / "chrome.exe" if local_app else Path(),
            ]
        )

    for candidate in candidates:
        if str(candidate) and candidate.is_file():
            return candidate

    for cmd in ("msedge", "microsoft-edge", "chrome", "google-chrome", "chromium"):
        found = shutil.which(cmd)
        if found:
            return Path(found)
    return None


def _is_health_ok(port: int, timeout: float = 1.0) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


def _check_existing_instance(app_dir: Path) -> int | None:
    state_file = app_dir / "data" / "running.json"
    if not state_file.is_file():
        return None
    try:
        info = json.loads(state_file.read_text(encoding="utf-8"))
        port = int(info.get("port", 0))
        if port > 0 and _is_health_ok(port, timeout=0.8):
            return port
    except Exception:
        pass
    return None


def _launch_app_window(browser: Path, url: str, app_dir: Path) -> subprocess.Popen[bytes]:
    profile_dir = app_dir / "data" / "browser_profile"
    profile_dir.mkdir(parents=True, exist_ok=True)
    return subprocess.Popen(
        [
            str(browser),
            f"--app={url}",
            f"--user-data-dir={profile_dir}",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-mode",
            "--disable-features=msEdgeStartupBoost",
            "--window-size=1280,860",
        ]
    )


def _is_profile_locked(profile_dir: Path) -> bool:
    """Return True if Edge/Chrome still holds an exclusive lock on profile_dir/lockfile."""
    lockfile = profile_dir / "lockfile"
    if not lockfile.exists():
        return False
    if sys.platform == "win32":
        import msvcrt

        try:
            with open(lockfile, "r+b") as fh:
                msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
                msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
            return False
        except OSError:
            return True
    return True


def _terminate_app_browser(proc: subprocess.Popen[bytes] | None, profile_dir: Path) -> None:
    """Close only the isolated app browser window launched for LearningLibrary."""
    time.sleep(0.35)
    if proc is not None and proc.poll() is None:
        if sys.platform == "win32":
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                check=False,
            )
        else:
            proc.terminate()
            try:
                proc.wait(timeout=1.0)
            except Exception:
                proc.kill()

    if sys.platform == "win32" and _is_profile_locked(profile_dir):
        ps_script = (
            "$p = $env:NEBULA_PROFILE_DIR; "
            "if ($p) { "
            "Get-CimInstance Win32_Process | "
            "Where-Object { $_.CommandLine -and $_.CommandLine.Contains($p) } | "
            "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } "
            "}"
        )
        env = os.environ.copy()
        env["NEBULA_PROFILE_DIR"] = str(profile_dir)
        subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=env,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            check=False,
        )


def _shutdown_server_and_exit(server: Any, state_file: Path) -> None:
    server.should_exit = True
    deadline = time.monotonic() + 2.5
    while time.monotonic() < deadline:
        if getattr(server, "started", False) is False:
            break
        time.sleep(0.1)
    server.force_exit = True
    time.sleep(0.3)
    try:
        if state_file.exists():
            state_file.unlink()
    except OSError:
        pass
    os._exit(0)


def _notify_and_manage_window(
    url: str,
    port: int,
    app_dir: Path,
    no_browser: bool,
    runtime_state: dict[str, Any],
    trigger_full_shutdown: Any,
) -> None:
    deadline = time.monotonic() + 30.0
    while time.monotonic() < deadline:
        if _is_health_ok(port, timeout=1.5):
            break
        time.sleep(0.25)
    else:
        return

    time.sleep(0.15)
    print("", flush=True)
    print("-" * 60, flush=True)

    if no_browser:
        print("  [就緒] 伺服器已啟動！請手動打開瀏覽器並輸入以下網址：", flush=True)
        print(f"         http://localhost:{port}  (或 {url})", flush=True)
        print("  [提示] 若在 Docker 內連接主機上的 Ollama，位址請填：", flush=True)
        print("         http://host.docker.internal:11434", flush=True)
        print("-" * 60, flush=True)
        return

    browser = _find_app_browser()
    if browser is not None:
        print(f"  [就緒] 正在啟動桌面視窗 ({browser.name})：{url}", flush=True)
        print("         關閉應用程式視窗後，本機伺服器將自動結束。", flush=True)
        print("-" * 60, flush=True)
        proc = _launch_app_window(browser, url, app_dir)
        runtime_state["browser_proc"] = proc
        started_at = time.monotonic()
        proc.wait()
        # If Edge delegated to an existing instance using browser_profile, wait until
        # the profile lockfile is actually released before shutting down the server.
        if time.monotonic() - started_at < 1.5 and not runtime_state.get("shutting_down"):
            profile_dir = app_dir / "data" / "browser_profile"
            time.sleep(1.0)
            while _is_profile_locked(profile_dir) and not runtime_state.get("shutting_down"):
                time.sleep(0.5)
        trigger_full_shutdown()
        return

    # Fallback when neither Edge nor Chrome is available on the system.
    print(f"  [就緒] 伺服器已啟動，正在以預設瀏覽器開啟：{url}", flush=True)
    print("-" * 60, flush=True)
    webbrowser.open(url)


def _configure_mcp_stderr(app_dir: Path) -> None:
    """In --mcp stdio mode, never redirect stdout/stdin; only ensure stderr is writable."""
    if sys.stderr is None:
        log_dir = app_dir / "data"
        log_dir.mkdir(parents=True, exist_ok=True)
        sys.stderr = open(log_dir / "mcp.log", "a", encoding="utf-8", buffering=1)


def _run_mcp_stdio_mode(app_dir: Path, token: str | None) -> int:
    import asyncio

    _configure_mcp_stderr(app_dir)
    env_values = _ensure_portable_env(app_dir)
    for k, v in env_values.items():
        os.environ.setdefault(k, v)
    os.environ.setdefault("SECRET_KEY", env_values["SECRET_KEY"])

    from app.mcp_server import run_stdio_mcp_server
    from app.services.mcp import McpAuthError

    try:
        asyncio.run(run_stdio_mcp_server(token=token))
        return 0
    except McpAuthError as exc:
        if sys.stderr is not None:
            sys.stderr.write(f"MCP authentication failed: {exc}\n")
        return 2


def main() -> None:
    multiprocessing.freeze_support()
    app_dir = _resolve_app_dir()
    os.chdir(app_dir)

    parser = argparse.ArgumentParser(description="LearningLibrary 本機啟動器")
    parser.add_argument("--host", default=os.environ.get("NEBULA_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("NEBULA_PORT", "8000")))
    parser.add_argument(
        "--no-browser",
        action="store_true",
        default=os.environ.get("NEBULA_NO_BROWSER", "").lower() in {"1", "true", "yes"},
    )
    parser.add_argument(
        "--mcp",
        action="store_true",
        help="Run built-in local stdio MCP Server without starting web UI or browser window",
    )
    parser.add_argument(
        "--token",
        default=None,
        help="Local MCP access token (neb_local_...) used with --mcp",
    )
    parser.add_argument(
        "--reset-password",
        action="store_true",
        help="Reset a local account password via CLI without starting the web window",
    )
    parser.add_argument("--email", default=None, help="Account email used with --reset-password")
    parser.add_argument("--password", default="", help="New password used with --reset-password")
    args = parser.parse_args()

    if args.mcp:
        exit_code = _run_mcp_stdio_mode(app_dir, args.token)
        if exit_code != 0:
            raise SystemExit(exit_code)
        return

    if args.reset_password:
        env_values = _ensure_portable_env(app_dir)
        for k, v in env_values.items():
            os.environ.setdefault(k, v)
        os.environ.setdefault("SECRET_KEY", env_values["SECRET_KEY"])
        import asyncio
        from app.reset_password import _reset_password_async
        if not args.email or len(args.password) < 6:
            print("Usage: LearningLibrary.exe --reset-password --email user@example.com --password newpass", file=sys.stderr)
            raise SystemExit(1)
        raise SystemExit(asyncio.run(_reset_password_async(args.email, args.password)))

    _configure_output_streams(app_dir)

    # If the desktop app is already running, open a window pointing to it and exit.
    if not args.no_browser:
        existing_port = _check_existing_instance(app_dir)
        if existing_port is not None:
            existing_url = f"http://127.0.0.1:{existing_port}"
            browser = _find_app_browser()
            if browser is not None:
                _launch_app_window(browser, existing_url, app_dir)
            else:
                webbrowser.open(existing_url)
            return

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

    state_file = app_dir / "data" / "running.json"
    state_file.parent.mkdir(parents=True, exist_ok=True)
    state_file.write_text(json.dumps({"port": port, "pid": os.getpid()}), encoding="utf-8")

    print("=" * 60, flush=True)
    print("  LearningLibrary — 發散思維的個人書庫", flush=True)
    print(f"  本機網址 / URL : {base_url}", flush=True)
    print(f"  資料目錄 / Data: {app_dir / 'data'}", flush=True)
    print("=" * 60, flush=True)

    server = uvicorn.Server(
        uvicorn.Config(
            fastapi_app,
            host=args.host,
            port=port,
            log_level="info",
            timeout_graceful_shutdown=2,
        )
    )

    runtime_state: dict[str, Any] = {"browser_proc": None, "shutting_down": False}
    shutdown_lock = threading.Lock()
    profile_dir = app_dir / "data" / "browser_profile"

    def trigger_full_shutdown() -> None:
        with shutdown_lock:
            if runtime_state["shutting_down"]:
                return
            runtime_state["shutting_down"] = True
        _terminate_app_browser(runtime_state["browser_proc"], profile_dir)
        _shutdown_server_and_exit(server, state_file)

    fastapi_app.state.shutdown_handler = trigger_full_shutdown

    threading.Thread(
        target=_notify_and_manage_window,
        args=(base_url, port, app_dir, args.no_browser, runtime_state, trigger_full_shutdown),
        daemon=True,
    ).start()

    try:
        server.run()
    finally:
        try:
            if state_file.exists():
                state_file.unlink()
        except OSError:
            pass


if __name__ == "__main__":
    main()
