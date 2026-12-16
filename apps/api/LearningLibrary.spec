# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path
from PyInstaller.utils.hooks import collect_data_files, collect_submodules

api_dir = Path(SPECPATH).resolve()
web_dist = api_dir.parent / "web" / "dist"

if not (web_dist / "index.html").is_file():
    raise SystemExit(
        f"Frontend dist not found at {web_dist}. Run 'npm run build' in apps/web first."
    )

datas = [
    (str(web_dist), "web_dist"),
]
datas += collect_data_files("certifi")
datas += collect_data_files("pymupdf")

hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.http.httptools_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "aiosqlite",
    "sqlalchemy.dialects.sqlite",
    "sqlalchemy.dialects.sqlite.aiosqlite",
    "sqlalchemy.dialects.postgresql",
    "sqlalchemy.dialects.postgresql.asyncpg",
    "asyncpg",
    "pgvector",
    "pgvector.sqlalchemy",
    "passlib.handlers.bcrypt",
    "bcrypt",
    "email_validator",
    "multipart",
    "python_multipart",
    "google.genai",
    "pymupdf",
    "fitz",
    "docx",
    "ebooklib",
    "bs4",
    "lxml",
    "youtube_transcript_api",
    "yt_dlp",
    "arq",
    "redis",
    "numpy",
    "scipy",
    "sklearn",
    "sklearn.cluster",
    "sklearn.decomposition",
    "umap",
    "pynndescent",
    "numba",
    "llvmlite",
    "joblib",
    "anyio",
    "httpx_sse",
    "sse_starlette",
    "jsonschema",
    "referencing",
    "rpds",
]
hiddenimports += collect_submodules("app")
hiddenimports += collect_submodules("passlib.handlers")
hiddenimports += collect_submodules("mcp.server")
hiddenimports += collect_submodules("mcp.shared")
hiddenimports += ["mcp", "mcp.types"]

a = Analysis(
    [str(api_dir / "launcher.py")],
    pathex=[str(api_dir)],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["pytest", "_pytest", "tests"],
    noarchive=False,
    optimize=0,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="LearningLibrary",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    icon=str(api_dir / "app.ico"),
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="LearningLibrary",
)
