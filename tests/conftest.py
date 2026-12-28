"""Shared pytest fixtures."""

from __future__ import annotations

import os
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

_REPO_ROOT = Path(__file__).resolve().parents[1]

# Git exports these to hooks and ``rebase --exec`` commands. When the suite runs
# there (the pre-commit hook runs it), every ``git`` a test starts in its own
# temporary repository would act on the outer repository instead: in a linked
# worktree GIT_DIR and GIT_INDEX_FILE are absolute, so test commits land on the
# branch being committed and ``git config`` writes the outer .git/config.
# The first list is ``git rev-parse --local-env-vars``; the identity variables
# would also override the identity test repositories configure.
_OUTER_GIT_ENV = (
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_CONFIG",
    "GIT_CONFIG_PARAMETERS",
    "GIT_CONFIG_COUNT",
    "GIT_OBJECT_DIRECTORY",
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_IMPLICIT_WORK_TREE",
    "GIT_GRAFT_FILE",
    "GIT_INDEX_FILE",
    "GIT_NO_REPLACE_OBJECTS",
    "GIT_REPLACE_REF_BASE",
    "GIT_PREFIX",
    "GIT_SHALLOW_FILE",
    "GIT_COMMON_DIR",
    "GIT_AUTHOR_NAME",
    "GIT_AUTHOR_EMAIL",
    "GIT_AUTHOR_DATE",
    "GIT_COMMITTER_NAME",
    "GIT_COMMITTER_EMAIL",
    "GIT_COMMITTER_DATE",
)


def pytest_configure(config: pytest.Config) -> None:
    for name in _OUTER_GIT_ENV:
        os.environ.pop(name, None)
    os.environ.setdefault("OCTOP_TEST_FAST_SQLITE", "1")


_REAL_SQLITE_MODULES = frozenset(
    {
        "tests/unit/db/test_db_pool.py",
        "tests/unit/db/test_sqlite_doctor.py",
    },
)
_REAL_PASSWORD_HASHER_MODULES = frozenset(
    {
        "tests/unit/test_password.py",
    },
)


# Modules whose tests boot OctopServer, real harness, browser tooling, or bwrap.
# Tagged ``slow`` so ``make test-fast`` can skip them during local iteration.
_SLOW_TEST_MODULES = frozenset(
    {
        "tests/unit/browser/test_browser_setup.py",
        "tests/unit/infra/utils/test_bwrap.py",
        "tests/unit/agents/test_skills_hub_raw.py",
        "tests/unit/agents/test_skillhub_market.py",
        "tests/unit/gateway/test_attachment_hints.py",
        "tests/unit/agents/test_agent_manager.py",
        "tests/unit/agents/test_agent_registry.py",
        "tests/unit/api/test_jwt_auth_middleware.py",
        "tests/unit/api/test_openapi_meta.py",
        "tests/unit/api/test_exception_handlers.py",
    },
)


def _module_path(nodeid: str) -> str:
    return nodeid.split("::", 1)[0]


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    for item in items:
        module = _module_path(item.nodeid)
        if module in _SLOW_TEST_MODULES or module.startswith("tests/integration/"):
            item.add_marker(pytest.mark.slow)


@pytest.fixture(scope="session")
def repo_root() -> Path:
    return _REPO_ROOT


# Creating an agent now starts a multi-hour asyncio.sleep (proactive care
# defaults to on). pytest-asyncio waits for leftover tasks before fixture
# teardown, so any test that boots OctopServer without going through
# ``octop_client`` would hang the suite. Scheduler unit tests opt out.
_PROACTIVE_SCHEDULER_TESTS = "tests/unit/proactive/test_scheduler.py"


@pytest.fixture(scope="session", autouse=True)
def _fast_password_hasher() -> Iterator[None]:
    """Use minimum-cost Argon2id params across tests to avoid worker contention."""
    from argon2 import PasswordHasher

    from octop.infra.users import password as password_mod

    orig = password_mod._HASHER
    password_mod._HASHER = PasswordHasher(time_cost=1, memory_cost=8, parallelism=1)
    try:
        yield
    finally:
        password_mod._HASHER = orig


@pytest.fixture(autouse=True)
def _disable_remote_market(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep expert/plugin bootstrap off the public market during tests."""
    monkeypatch.setenv("OCTOP_PORTAL_ORIGIN", "")


@pytest.fixture(autouse=True)
def _restore_real_test_primitives(
    request: pytest.FixtureRequest,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = _module_path(request.node.nodeid)
    if module in _REAL_SQLITE_MODULES:
        monkeypatch.setenv("OCTOP_TEST_FAST_SQLITE", "0")
    if module in _REAL_PASSWORD_HASHER_MODULES:
        from argon2 import PasswordHasher

        from octop.infra.users import password as password_mod

        monkeypatch.setattr(password_mod, "_HASHER", PasswordHasher())


@pytest.fixture(autouse=True)
def _suspend_proactive_care_loops(
    request: pytest.FixtureRequest,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    if _module_path(request.node.nodeid) == _PROACTIVE_SCHEDULER_TESTS:
        return
    from octop.infra.proactive.scheduler import ProactiveCareScheduler

    monkeypatch.setattr(ProactiveCareScheduler, "ensure_scheduled", lambda self, _id: None)

    async def _start_all(self: Any) -> None:
        return None

    monkeypatch.setattr(ProactiveCareScheduler, "start_all", _start_all)
    monkeypatch.setattr(ProactiveCareScheduler, "_schedule", lambda self, _id: None)


@pytest.fixture(autouse=True)
def _isolated_user_home(
    tmp_path_factory: pytest.TempPathFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> Path:
    """Per-test HOME outside the test's ``tmp_path``.

    Keeping HOME off ``tmp_path`` avoids polluting directory listings and
    colliding with tests that create ``tmp_path / \"home\"`` themselves.
    Required for xdist so workers never share ``~/.octop`` / CLI state.
    """
    home = tmp_path_factory.mktemp("user-home")
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))
    for key in (
        "OCTOP_CAPTCHA_PROVIDER",
        "OCTOP_CAPTCHA_SITE_KEY",
        "OCTOP_CAPTCHA_SECRET",
        "OCTOP_CAPTCHA_V3_MIN_SCORE",
    ):
        monkeypatch.delenv(key, raising=False)
    return home


@pytest.fixture
def tmp_octop_home(_isolated_user_home: Path) -> Iterator[Path]:
    """Redirect ``~/.octop`` under the autouse isolated HOME."""
    octop = _isolated_user_home / ".octop"
    octop.mkdir(exist_ok=True)
    yield octop
