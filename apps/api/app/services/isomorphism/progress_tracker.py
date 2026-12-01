from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable


@dataclass
class DiscoveryJobState:
    user_id: str
    status: str = "idle"  # idle | running | completed | failed
    stage: str = "idle"
    message: str = ""
    completed_items: int = 0
    total_items: int = 0
    percent: int = 0
    collect_fresh: bool = False
    started_at: str | None = None
    updated_at: str | None = None
    error: str | None = None
    result_count: int = 0
    extra: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "stage": self.stage,
            "message": self.message,
            "completed_items": self.completed_items,
            "total_items": self.total_items,
            "percent": self.percent,
            "collect_fresh": self.collect_fresh,
            "started_at": self.started_at,
            "updated_at": self.updated_at,
            "error": self.error,
            "result_count": self.result_count,
        }


ProgressCallback = Callable[[str, str, int, int, int], None]


class DiscoveryProgressRegistry:
    """In-memory real-time progress tracker per user so route switches never lose live state."""

    def __init__(self) -> None:
        self._jobs: dict[str, DiscoveryJobState] = {}

    def get(self, user_id: str) -> DiscoveryJobState:
        return self._jobs.get(user_id) or DiscoveryJobState(user_id=user_id)

    def is_running(self, user_id: str) -> bool:
        job = self._jobs.get(user_id)
        return bool(job and job.status == "running")

    def start(self, user_id: str, *, collect_fresh: bool = False) -> DiscoveryJobState:
        now = datetime.now(timezone.utc).isoformat()
        state = DiscoveryJobState(
            user_id=user_id,
            status="running",
            stage="starting",
            message="正在啟動雙軌探索任務...",
            completed_items=0,
            total_items=0,
            percent=5,
            collect_fresh=collect_fresh,
            started_at=now,
            updated_at=now,
            error=None,
            result_count=0,
        )
        self._jobs[user_id] = state
        return state

    def update(
        self,
        user_id: str,
        *,
        stage: str,
        message: str,
        percent: int,
        completed_items: int = 0,
        total_items: int = 0,
    ) -> None:
        job = self._jobs.get(user_id)
        if not job:
            return
        job.stage = stage
        job.message = message
        job.percent = max(0, min(99, int(percent)))
        job.completed_items = int(completed_items)
        job.total_items = int(total_items)
        job.updated_at = datetime.now(timezone.utc).isoformat()

    def complete(self, user_id: str, *, result_count: int) -> DiscoveryJobState:
        job = self._jobs.get(user_id) or DiscoveryJobState(user_id=user_id)
        now = datetime.now(timezone.utc).isoformat()
        job.status = "completed"
        job.stage = "completed"
        job.message = f"探索完成，已產出 {result_count} 篇推薦。"
        job.percent = 100
        job.result_count = result_count
        job.updated_at = now
        job.error = None
        self._jobs[user_id] = job
        return job

    def fail(self, user_id: str, *, error: str) -> DiscoveryJobState:
        job = self._jobs.get(user_id) or DiscoveryJobState(user_id=user_id)
        now = datetime.now(timezone.utc).isoformat()
        job.status = "failed"
        job.stage = "failed"
        job.message = "探索過程發生錯誤"
        job.error = error
        job.updated_at = now
        self._jobs[user_id] = job
        return job

    def make_callback(self, user_id: str | None) -> ProgressCallback | None:
        if not user_id:
            return None

        def _cb(
            stage: str,
            message: str,
            percent: int,
            completed_items: int = 0,
            total_items: int = 0,
        ) -> None:
            self.update(
                user_id,
                stage=stage,
                message=message,
                percent=percent,
                completed_items=completed_items,
                total_items=total_items,
            )

        return _cb


discovery_progress = DiscoveryProgressRegistry()
