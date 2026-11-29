from pathlib import Path
from app.core.config import settings


class LocalStorageBackend:
    """File storage abstraction for PDFs and parsed assets (S3-swappable later)."""

    def __init__(self, base_dir: str | None = None):
        self.base_path = Path(base_dir or settings.STORAGE_DIR).resolve()
        self.base_path.mkdir(parents=True, exist_ok=True)

    def save_bytes(self, user_id: str, key: str, data: bytes) -> str:
        rel_path = Path(user_id) / key
        full_path = (self.base_path / rel_path).resolve()
        if not str(full_path).startswith(str(self.base_path)):
            raise ValueError("Invalid storage key path")
        full_path.parent.mkdir(parents=True, exist_ok=True)
        full_path.write_bytes(data)
        return str(rel_path).replace("\\", "/")

    def read_bytes(self, storage_key: str) -> bytes:
        full_path = (self.base_path / storage_key).resolve()
        if not str(full_path).startswith(str(self.base_path)) or not full_path.exists():
            raise FileNotFoundError(f"Storage object not found: {storage_key}")
        return full_path.read_bytes()

    def get_local_path(self, storage_key: str) -> Path:
        full_path = (self.base_path / storage_key).resolve()
        if not str(full_path).startswith(str(self.base_path)):
            raise ValueError("Invalid storage key")
        return full_path


storage_backend = LocalStorageBackend()
