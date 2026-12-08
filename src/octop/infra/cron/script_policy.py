"""Authorization and backend-capability checks for ``task_type='script'`` cron jobs."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from octop.infra.agents.settings.profile import parse_config_json
from octop.infra.backend.resolver import (
    backend_spec_can_execute_script,
    resolve_agent_backend_spec,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.resource_policy import raise_if_backend_types_disallowed

if TYPE_CHECKING:
    from octop.infra.db.services import RepoBundle


def _execution_backend_spec(spec: Any) -> Any:
    """Unwrap composite specs to the ``default`` backend that actually runs ``execute``."""
    current = spec
    while isinstance(current, dict) and current.get("type") == "composite":
        current = current.get("default")
    return current


def _assert_row_supports_cron_script(
    repos: RepoBundle,
    *,
    row: Any,
    user_id: int | None = None,
) -> None:
    kind = getattr(row, "kind", None) or "expert"
    if kind != "expert":
        raise OctopError(
            ErrorCode.CRON_SCRIPT_BACKEND_UNSUPPORTED,
            "cron scripts require an execution-capable expert backend",
        )
    cfg = parse_config_json(getattr(row, "config_json", None))
    raw_backend = cfg.get("backend")
    try:
        resolved = (
            resolve_agent_backend_spec(raw_backend, repo=repos.storage_backend_repo)
            if raw_backend is not None
            else None
        )
    except ValueError as exc:
        raise OctopError(ErrorCode.CRON_SCRIPT_BACKEND_UNSUPPORTED, str(exc)) from exc
    if not backend_spec_can_execute_script(resolved):
        raise OctopError(
            ErrorCode.CRON_SCRIPT_BACKEND_UNSUPPORTED,
            "expert backend does not support script execution",
        )

    exec_spec = _execution_backend_spec(raw_backend)

    def _named_kind(name: str) -> str | None:
        backend_row = repos.storage_backend_repo.get_by_name(name)
        return getattr(backend_row, "kind", None) if backend_row is not None else None

    checked_users = {
        uid for uid in (user_id, getattr(row, "user_id", None)) if isinstance(uid, int)
    }
    for uid in checked_users:
        raise_if_backend_types_disallowed(
            repos.user_policy_repo,
            uid,
            exec_spec,
            named_kind=_named_kind,
            previous=None,
            require_present=True,
        )


def assert_cron_script_allowed(
    repos: RepoBundle,
    *,
    agent_id: str,
    user_id: int | None = None,
) -> None:
    """Raise :class:`OctopError` when *agent_id* or *user_id* may not run cron scripts."""
    row = repos.agent_repo.get(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    _assert_row_supports_cron_script(repos, row=row, user_id=user_id)


def can_agent_run_cron_script(
    repos: RepoBundle,
    *,
    row: Any,
    user_id: int | None = None,
) -> bool:
    """True when *row* and *user_id* satisfy all cron script backend/policy checks."""
    if row is None:
        return False
    try:
        _assert_row_supports_cron_script(repos, row=row, user_id=user_id)
    except OctopError:
        return False
    return True
