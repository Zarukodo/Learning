import pytest

from app.core.config import settings


@pytest.fixture(autouse=True, scope="session")
def _disable_background_scheduler_in_tests():
    settings.ENABLE_BACKGROUND_SCHEDULER = False
    yield
