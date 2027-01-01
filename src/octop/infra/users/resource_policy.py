"""Per-user named policies: workspace root, token quota, backend types, and future rows."""

from __future__ import annotations

import json
import os
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.host_dirs import (
    assert_backend_root_dirs_allowed,
    assert_safe_host_path,
    host_path_text,
    is_host_filesystem_root,
    is_multi_tenant_container,
    iter_local_backend_root_dirs,
    running_in_container,
)

_LOCAL_BACKEND_KINDS = {"local_shell", "filesystem"}

POLICY_WORKSPACE_ROOT_DIR = "workspace_root_dir"
POLICY_TOKEN_QUOTA = "token_quota"
POLICY_MAX_AGENTS = "max_agents"
POLICY_ALLOWED_BACKEND_TYPES = "allowed_backend_types"
POLICY_DEFAULT_BACKEND_TYPE = "default_backend_type"

# Create-time backend when the user has no default, and when an omitted spec
# is checked against the allow-list.
FALLBACK_BACKEND_TYPE = "local_shell"

# Expert-picker types. Storage kind ``shell`` is the same capability as builtin
# ``local_shell``. Builtin filesystem and storage kind ``filesystem`` share one
# type. ``composite`` is a wrapper, not a policy value.
BACKEND_POLICY_TYPES: tuple[str, ...] = (
    "local_shell",
    "filesystem",
    "cos",
    "s3",
    "oss",
    "obs",
    "tos",
    "custom",
    "postgres",
    "docker",
    "opensandbox",
    "cubesandbox",
    "e2b_compat",
)
_BACKEND_POLICY_TYPE_SET = frozenset(BACKEND_POLICY_TYPES)
_POLICY_TYPE_ALIASES = {"shell": "local_shell"}

TOKEN_QUOTA_PERIOD_DAILY = "daily"
TOKEN_QUOTA_PERIOD_MONTHLY = "monthly"
TokenQuotaPeriod = Literal["daily", "monthly"]
_VALID_TOKEN_PERIODS: frozenset[str] = frozenset(
    {TOKEN_QUOTA_PERIOD_DAILY, TOKEN_QUOTA_PERIOD_MONTHLY}
)


@dataclass(frozen=True)
class TokenQuotaRule:
    """Parsed token-quota policy: numeric limit plus optional reset period."""

    limit: int
    period: TokenQuotaPeriod | None


def _zoneinfo(timezone: str) -> ZoneInfo:
    try:
        return ZoneInfo(timezone)
    except ZoneInfoNotFoundError:
        return ZoneInfo("UTC")


def parse_token_quota(raw: Any) -> TokenQuotaRule | None:
    """Parse a stored ``token_quota`` value.

    Accepts ``int``, ``"N"`` (lifetime), ``"N:daily"``, and ``"N:monthly"``.
    Missing or malformed input returns ``None`` so dirty SSO/LDAP writes do
    not crash quota checks.
    """
    if isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        return TokenQuotaRule(limit=raw, period=None) if raw >= 0 else None
    if isinstance(raw, Mapping) and "value" not in raw:
        raw = raw.get(POLICY_TOKEN_QUOTA)
        if isinstance(raw, bool):
            return None
        if isinstance(raw, int):
            return TokenQuotaRule(limit=raw, period=None) if raw >= 0 else None
    text = active_policy_value(raw)
    if text is None:
        return None
    if ":" in text:
        limit_str, _, period_str = text.partition(":")
        period_str = period_str.strip()
        if period_str not in _VALID_TOKEN_PERIODS:
            return None
        try:
            limit = int(limit_str)
        except (TypeError, ValueError):
            return None
        if limit < 0:
            return None
        return TokenQuotaRule(limit=limit, period=period_str)  # type: ignore[arg-type]
    try:
        limit = int(text)
    except (TypeError, ValueError):
        return None
    if limit < 0:
        return None
    return TokenQuotaRule(limit=limit, period=None)


def parse_token_quota_strict(raw: Any) -> TokenQuotaRule:
    """Parse an explicitly supplied quota policy, raising on invalid input."""
    rule = parse_token_quota(raw)
    if rule is None:
        raise OctopError(
            ErrorCode.FORBIDDEN,
            f"invalid token quota: {raw!r}",
            status=400,
        )
    return rule


def format_token_quota(limit: int | None, period: TokenQuotaPeriod | None) -> str | None:
    """Serialize a quota rule for storage. ``None`` limit clears the policy."""
    if limit is None:
        return None
    if period is None:
        return str(limit)
    return f"{limit}:{period}"


def normalize_token_period(raw: Any) -> TokenQuotaPeriod | None:
    """Validate a period string. ``None`` / empty → ``None`` (lifetime)."""
    if raw is None:
        return None
    text = str(raw).strip()
    if not text:
        return None
    if text not in _VALID_TOKEN_PERIODS:
        raise OctopError(
            ErrorCode.FORBIDDEN,
            f"invalid token quota period: {raw!r}",
            status=400,
        )
    return text  # type: ignore[return-value]


def period_start_ts(period: TokenQuotaPeriod, timezone: str, *, now: int | None = None) -> int:
    """Unix seconds at the start of the current natural period in *timezone*."""
    tz = _zoneinfo(timezone)
    now_dt = datetime.fromtimestamp(int(time.time() if now is None else now), tz=tz)
    if period == TOKEN_QUOTA_PERIOD_DAILY:
        start = datetime(now_dt.year, now_dt.month, now_dt.day, tzinfo=tz)
    else:
        start = datetime(now_dt.year, now_dt.month, 1, tzinfo=tz)
    return int(start.timestamp())


def token_quota_rule_of(raw: Any) -> TokenQuotaRule | None:
    return parse_token_quota(raw)


def token_period_of(raw: Any) -> TokenQuotaPeriod | None:
    rule = parse_token_quota(raw)
    return rule.period if rule is not None else None


def active_policy_value(row: Any) -> str | None:
    """Return ``value`` when the policy row exists and is enabled."""
    if row is None:
        return None
    if isinstance(row, str):
        return row.strip() or None
    enabled = True
    value: Any = row
    if isinstance(row, Mapping):
        if "value" in row or "enabled" in row:
            enabled = bool(row.get("enabled", True))
            value = row.get("value")
        else:
            return None
    else:
        enabled = bool(getattr(row, "enabled", True))
        value = getattr(row, "value", None)
    if not enabled:
        return None
    if not isinstance(value, str) or not value.strip():
        return None
    return value.strip()


def workspace_root_dir_of(raw: Any) -> str | None:
    if isinstance(raw, Mapping) and "value" not in raw:
        raw = raw.get(POLICY_WORKSPACE_ROOT_DIR)
        if isinstance(raw, str):
            return raw.strip() or None
        if raw is None:
            return None
    return active_policy_value(raw)


def effective_workspace_root_dir(raw: Any) -> str | None:
    """Stored workspace-root policy, ignored only in single-tenant containers."""
    if running_in_container() and not is_multi_tenant_container():
        return None
    return workspace_root_dir_of(raw)


def token_quota_of(raw: Any) -> int | None:
    """Return the numeric limit (``N:daily`` still yields ``N``)."""
    rule = parse_token_quota(raw)
    return rule.limit if rule is not None else None


def max_agents_of(raw: Any) -> int | None:
    if isinstance(raw, int):
        return raw
    if isinstance(raw, Mapping) and "value" not in raw:
        raw = raw.get(POLICY_MAX_AGENTS)
    text = active_policy_value(raw)
    if text is None:
        return None
    try:
        return int(text)
    except (TypeError, ValueError):
        return None


def public_policy_fields(rows: Sequence[Any] | Mapping[str, str] | None) -> dict[str, Any]:
    """HTTP-facing subset of known policies (disabled / missing = unlimited)."""
    by_name: dict[str, str] = {}
    if isinstance(rows, Mapping):
        by_name = {str(key): str(value) for key, value in rows.items() if value}
    elif rows:
        for row in rows:
            name = getattr(row, "name", None)
            value = active_policy_value(row)
            if isinstance(name, str) and value is not None:
                by_name[name] = value
    return {
        "workspace_root_dir": workspace_root_dir_of(by_name),
        "token_quota": token_quota_of(by_name.get(POLICY_TOKEN_QUOTA)),
        "token_period": token_period_of(by_name.get(POLICY_TOKEN_QUOTA)),
        "max_agents": max_agents_of(by_name.get(POLICY_MAX_AGENTS)),
        "allowed_backend_types": allowed_backend_types_of(
            by_name.get(POLICY_ALLOWED_BACKEND_TYPES)
        ),
        "default_backend_type": default_backend_type_of(by_name.get(POLICY_DEFAULT_BACKEND_TYPE)),
    }


def normalize_workspace_root_dir(raw: str | None) -> str | None:
    """Return a canonical host path, or ``None`` when unrestricted.

    Setting a non-empty root is refused in container deployments — the
    container filesystem is already the isolation boundary.
    """
    if raw is None or not str(raw).strip():
        return None
    if running_in_container() and not is_multi_tenant_container():
        raise OctopError(
            ErrorCode.WORKSPACE_ROOT_CONTAINER_UNSUPPORTED,
            "workspace root policy is unavailable in container deployments",
        )
    path = assert_safe_host_path(str(raw).strip(), restrict_to_home=False)
    resolved = os.path.realpath(os.fspath(path))
    drive, _tail = os.path.splitdrive(resolved)
    # Own drive root on Windows, ``/`` on POSIX. ``startswith`` after
    # ``realpath`` is the containment barrier CodeQL requires before isdir.
    base = f"{drive}{os.sep}" if drive else os.sep
    if resolved.startswith(base):
        if not os.path.isdir(resolved):
            raise OctopError(
                ErrorCode.WORKSPACE_ROOT_RESTRICTED,
                "workspace root must be a directory",
            )
        return host_path_text(path)
    raise OctopError(
        ErrorCode.WORKSPACE_ROOT_RESTRICTED,
        "path not allowed",
    )


def normalize_token_quota(raw: int | None) -> int | None:
    if raw is None:
        return None
    quota = int(raw)
    if quota < 0:
        raise OctopError(ErrorCode.FORBIDDEN, "token quota must be >= 0", status=400)
    return quota


def normalize_max_agents(raw: int | None) -> int | None:
    if raw is None:
        return None
    limit = int(raw)
    if limit < 0:
        raise OctopError(ErrorCode.FORBIDDEN, "max agents must be >= 0", status=400)
    return limit


def _backend_type_tokens(raw: Any) -> list[str]:
    if raw is None:
        return []
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return []
        if text.startswith("["):
            try:
                parsed = json.loads(text)
            except json.JSONDecodeError as exc:
                raise OctopError(
                    ErrorCode.FORBIDDEN,
                    "invalid backend type list",
                    status=400,
                ) from exc
            raw = parsed
        else:
            raw = [part.strip() for part in text.split(",")]
    if isinstance(raw, (list, tuple, set)):
        tokens: list[str] = []
        seen: set[str] = set()
        for item in raw:
            token = str(item).strip().lower()
            if not token or token in seen:
                continue
            seen.add(token)
            tokens.append(token)
        return tokens
    raise OctopError(ErrorCode.FORBIDDEN, "invalid backend type list", status=400)


def _canonical_policy_type(token: str) -> str:
    return _POLICY_TYPE_ALIASES.get(token, token)


def normalize_allowed_backend_types(raw: Any) -> str | None:
    """Return catalog-ordered types, or ``None`` when the user is unrestricted.

    Empty input clears the policy. Unknown names are rejected. ``shell`` is
    stored as ``local_shell``.
    """
    tokens = _backend_type_tokens(raw)
    if not tokens:
        return None
    selected = {_canonical_policy_type(token) for token in tokens}
    unknown = [
        token for token in tokens if _canonical_policy_type(token) not in _BACKEND_POLICY_TYPE_SET
    ]
    if unknown:
        raise OctopError(
            ErrorCode.FORBIDDEN,
            f"unknown backend types: {unknown}",
            status=400,
        )
    return ",".join(token for token in BACKEND_POLICY_TYPES if token in selected)


def normalize_default_backend_type(raw: Any) -> str | None:
    """Return one catalog type, or ``None`` when the default is unset.

    Empty input clears the policy. ``shell`` is stored as ``local_shell``.
    """
    if raw is None:
        return None
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return None
        token = _canonical_policy_type(text.lower())
        if token not in _BACKEND_POLICY_TYPE_SET:
            raise OctopError(
                ErrorCode.FORBIDDEN,
                f"unknown backend type: {text}",
                status=400,
            )
        return token
    raise OctopError(ErrorCode.FORBIDDEN, "invalid default backend type", status=400)


def default_backend_type_of(raw: Any) -> str | None:
    """Stored default backend type, or ``None`` when this policy does not apply."""
    if isinstance(raw, str):
        token = raw.strip()
        if not token:
            return None
        try:
            return normalize_default_backend_type(token)
        except OctopError:
            return None
    if isinstance(raw, Mapping) and "value" not in raw and POLICY_DEFAULT_BACKEND_TYPE in raw:
        raw = raw.get(POLICY_DEFAULT_BACKEND_TYPE)
    text = active_policy_value(raw)
    if text is None:
        return None
    try:
        return normalize_default_backend_type(text)
    except OctopError:
        return None


def effective_default_backend_type(
    stored: str | None,
    allowed: list[str] | None,
) -> str:
    """Backend type used when a create call does not choose one.

    A stored default wins when it is still inside the allow-list. Otherwise
    the request means ``local_shell``. Callers reject that fallback when the
    allow-list does not include it, instead of substituting another type.
    """
    if stored and (not allowed or stored in allowed):
        return stored
    return FALLBACK_BACKEND_TYPE


def assert_default_backend_allowed(default: str | None, allowed_csv: str | None) -> None:
    """Reject a default that sits outside an enabled allow-list."""
    if not default or not allowed_csv:
        return
    allowed = {part for part in allowed_csv.split(",") if part}
    if default in allowed:
        return
    raise OctopError(
        ErrorCode.FORBIDDEN,
        "default backend type is not in the allow-list",
        status=400,
        details={"type": default},
    )


def apply_default_backend_type(policy_repo: Any, user_id: int, config: dict[str, Any]) -> None:
    """Fill a missing ``backend`` from the user's default type.

    An explicit backend is left alone. Callers that pin a managed backend
    should do that before this runs.
    """
    backend = config.get("backend")
    if isinstance(backend, str) and backend.strip():
        return
    if isinstance(backend, dict) and str(backend.get("type") or "").strip():
        return
    stored = default_backend_type_of(policy_repo.get(user_id, POLICY_DEFAULT_BACKEND_TYPE))
    allowed = allowed_backend_types_of(policy_repo.get(user_id, POLICY_ALLOWED_BACKEND_TYPES))
    kind = effective_default_backend_type(stored, allowed)
    if kind in _LOCAL_BACKEND_KINDS:
        config["backend"] = {"type": kind, "root_dir": "/", "virtual_mode": True}
        return
    config["backend"] = {"type": kind}


def allowed_backend_types_of(raw: Any) -> list[str] | None:
    """Enabled allow-list, or ``None`` when this policy does not apply."""
    if isinstance(raw, (list, tuple, set)):
        stored = normalize_allowed_backend_types(raw)
        return stored.split(",") if stored else None
    if isinstance(raw, Mapping) and "value" not in raw and POLICY_ALLOWED_BACKEND_TYPES in raw:
        raw = raw.get(POLICY_ALLOWED_BACKEND_TYPES)
    text = active_policy_value(raw)
    if text is None:
        return None
    selected = [
        _canonical_policy_type(token)
        for token in (part.strip().lower() for part in text.split(","))
        if _canonical_policy_type(token) in _BACKEND_POLICY_TYPE_SET
    ]
    ordered = [token for token in BACKEND_POLICY_TYPES if token in selected]
    return ordered or None


def backend_policy_types_in(
    spec: Any,
    *,
    named_kind: Callable[[str], str | None],
) -> set[str]:
    """Policy types referenced by an agent backend spec, including composites."""
    found: set[str] = set()

    def add_named(name: str) -> None:
        kind = named_kind(name)
        if kind:
            found.add(_canonical_policy_type(kind.strip().lower()))

    def walk(node: Any) -> None:
        if node is None:
            return
        if isinstance(node, str):
            text = node.strip()
            if not text:
                return
            if text.startswith("named:"):
                add_named(text.split(":", 1)[1])
                return
            found.add(_canonical_policy_type(text.lower()))
            return
        if not isinstance(node, dict):
            return
        kind = node.get("type")
        if not isinstance(kind, str) or not kind.strip():
            return
        kind = kind.strip().lower()
        if kind == "named":
            name = node.get("name")
            if isinstance(name, str) and name.strip():
                add_named(name.strip())
            return
        if kind == "composite":
            walk(node.get("default"))
            routes = node.get("routes")
            if isinstance(routes, dict):
                for sub in routes.values():
                    walk(sub)
            return
        found.add(_canonical_policy_type(kind))

    walk(spec)
    return found


def _is_missing_backend_spec(spec: Any) -> bool:
    if spec is None or spec == {}:
        return True
    return isinstance(spec, str) and not spec.strip()


def _canonical_json_value(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {str(k): _canonical_json_value(v) for k, v in sorted(value.items())}
    if isinstance(value, list):
        return [_canonical_json_value(v) for v in value]
    return value


def canonical_backend_spec(raw: Any) -> dict[str, Any]:
    """Normalize a backend spec for key-order-insensitive semantic comparison.

    ``None``, ``""``, and ``{}`` resolve to ``{"type": "local_shell"}``.
    Alias ``shell`` normalizes to ``local_shell``.
    """
    if _is_missing_backend_spec(raw):
        return {"type": FALLBACK_BACKEND_TYPE}
    if isinstance(raw, str):
        text = raw.strip()
        if text.startswith("named:"):
            return {"type": "named", "name": text.split(":", 1)[1].strip()}
        return {"type": _canonical_policy_type(text.lower())}
    if isinstance(raw, Mapping):
        normalized: dict[str, Any] = {}
        for key, value in sorted(raw.items()):
            key_str = str(key)
            if key_str == "type" and isinstance(value, str):
                normalized["type"] = _canonical_policy_type(value.strip().lower())
            elif key_str == "default" and str(raw.get("type") or "").strip().lower() == "composite":
                normalized["default"] = canonical_backend_spec(value)
            elif (
                key_str == "routes"
                and isinstance(value, Mapping)
                and str(raw.get("type") or "").strip().lower() == "composite"
            ):
                normalized["routes"] = {
                    str(rk): canonical_backend_spec(rv) for rk, rv in sorted(value.items())
                }
            else:
                normalized[key_str] = _canonical_json_value(value)
        if not str(normalized.get("type") or "").strip():
            normalized["type"] = FALLBACK_BACKEND_TYPE
        return normalized
    return {"type": str(raw)}


def backends_semantically_equal(left: Any, right: Any) -> bool:
    """True when two backend specs represent the same effective configuration."""
    return canonical_backend_spec(left) == canonical_backend_spec(right)


def is_implicit_local_shell_clear(requested: Any, stored: Any) -> bool:
    """True when clearing *requested* would silently fall back from a restricted backend."""
    if not _is_missing_backend_spec(requested) or _is_missing_backend_spec(stored):
        return False
    return canonical_backend_spec(stored).get("type") != FALLBACK_BACKEND_TYPE


def raise_if_backend_types_disallowed(
    policy_repo: Any,
    user_id: int,
    backend: Any,
    *,
    named_kind: Callable[[str], str | None],
    previous: Any = None,
) -> None:
    """Reject backend types outside the user's allow-list.

    A missing policy is unrestricted. On update, types already stored on the
    agent stay valid so an unrelated edit can still save. Omitted or empty
    backend specs resolve to ``local_shell`` at runtime and are always checked
    as ``local_shell``.
    """
    allowed = allowed_backend_types_of(policy_repo.get(user_id, POLICY_ALLOWED_BACKEND_TYPES))
    if not allowed:
        return
    allowed_set = set(allowed)
    if _is_missing_backend_spec(backend):
        used = {"local_shell"}
    else:
        used = backend_policy_types_in(backend, named_kind=named_kind)
    if previous is not None:
        used -= backend_policy_types_in(previous, named_kind=named_kind)
    blocked = [
        token for token in BACKEND_POLICY_TYPES if token in used and token not in allowed_set
    ]
    blocked.extend(sorted(used - allowed_set - _BACKEND_POLICY_TYPE_SET))
    if not blocked:
        return
    types = ", ".join(blocked)
    raise OctopError(
        ErrorCode.BACKEND_TYPE_NOT_ALLOWED,
        f"backend types not allowed: {types}",
        details={"types": types},
    )


def assert_backend_within_user_root(
    backend: Any,
    allowed_root: str | None,
    *,
    reject_host_root: bool = False,
) -> None:
    """Raise ``ValueError`` when a local backend root is outside *allowed_root*.

    A missing ``root_dir`` or the host filesystem root is not a violation unless
    *reject_host_root* is set. Create snaps those sentinels onto the allowed
    directory. An update whose workspace already lives outside that directory
    must reject them instead of rewriting ``root_dir`` away from the files.
    """
    if _is_missing_backend_spec(backend):
        if allowed_root and reject_host_root:
            raise ValueError("path outside allowed workspace root")
        return
    if not allowed_root:
        assert_backend_root_dirs_allowed(backend, restrict_to_home=False)
        return
    for root_dir in iter_local_backend_root_dirs(backend):
        if is_host_filesystem_root(root_dir) and not reject_host_root:
            continue
        assert_safe_host_path(root_dir, restrict_to_root=allowed_root)


def raise_if_workspace_dir_outside_user_root(
    policy_repo: Any,
    user_id: int,
    config: Mapping[str, Any],
) -> None:
    """Raise when a user-assigned ``workspace_dir`` sits outside the allowed root.

    No-op when the user has no workspace-root policy or the config omits
    ``workspace_dir``. Call this only for a path the user just chose — a stored
    directory that predates the policy must not block unrelated edits.
    """
    allowed = effective_workspace_root_dir(policy_repo.get(user_id, POLICY_WORKSPACE_ROOT_DIR))
    if not allowed:
        return
    raw = config.get("workspace_dir")
    if not isinstance(raw, str) or not raw.strip():
        return
    from octop.infra.agents.workspace.dir import resolve_workspace_host_path

    try:
        host = resolve_workspace_host_path(raw, dict(config))
        assert_safe_host_path(os.fspath(host), restrict_to_root=allowed)
    except ValueError as exc:
        raise OctopError(ErrorCode.WORKSPACE_ROOT_RESTRICTED, str(exc)) from exc


def raise_if_backend_outside_user_root(
    policy_repo: Any,
    user_id: int,
    backend: Any,
    *,
    reject_host_root: bool = False,
) -> None:
    allowed = effective_workspace_root_dir(policy_repo.get(user_id, POLICY_WORKSPACE_ROOT_DIR))
    try:
        assert_backend_within_user_root(backend, allowed, reject_host_root=reject_host_root)
    except ValueError as exc:
        code = (
            ErrorCode.WORKSPACE_ROOT_RESTRICTED if allowed else ErrorCode.WORKSPACE_OP_UNSUPPORTED
        )
        raise OctopError(code, str(exc)) from exc


def persisted_workspace_within_root(config: Mapping[str, Any], allowed_root: str | None) -> bool:
    """True when the on-disk workspace already sits inside *allowed_root*.

    Rewriting a local root is safe only in that case. A host workspace such as
    ``~/.octop/agents/<id>`` stays put; snapping its backend root would hide
    the agent's files.
    """
    if not allowed_root:
        return False
    raw = config.get("workspace_dir")
    if not isinstance(raw, str) or not raw.strip():
        return False
    from octop.infra.agents.workspace.dir import resolve_workspace_host_path

    try:
        host = resolve_workspace_host_path(raw, dict(config))
    except (OSError, ValueError):
        return False
    try:
        assert_safe_host_path(os.fspath(host), restrict_to_root=allowed_root)
    except ValueError:
        return False
    return True


def clamp_backend_to_workspace_root(backend: Any, allowed_root: str | None) -> Any:
    """Snap local roots to *allowed_root*.

    ``local_shell`` and ``filesystem`` (including every composite ``default``
    and route) use *allowed_root* when ``root_dir`` is missing or is the host
    filesystem root. An explicit root inside the jail is kept; one outside
    raises ``ValueError``. Other backend types are returned unchanged. A
    missing backend becomes the default local backend rooted at *allowed_root*.
    """
    if not allowed_root:
        return backend
    if not isinstance(backend, Mapping) or not backend:
        if backend not in (None, {}):
            return backend
        # Lazy: ``default_agent`` imports this module at load time.
        from octop.infra.agents.experts.default_agent import default_home_local_backend

        return default_home_local_backend(root_dir=allowed_root)
    return _clamp_backend_tree(backend, allowed_root)


def _clamp_backend_tree(spec: Mapping[str, Any], allowed_root: str) -> Any:
    kind = str(spec.get("type") or "").strip().lower()
    if kind in _LOCAL_BACKEND_KINDS:
        root = spec.get("root_dir")
        if is_host_filesystem_root(root):
            return {**spec, "root_dir": allowed_root}
        if not isinstance(root, str):
            raise ValueError("invalid path")
        assert_safe_host_path(root, restrict_to_root=allowed_root)
        return spec
    if kind == "composite":
        out = dict(spec)
        default = out.get("default")
        if isinstance(default, Mapping):
            out["default"] = _clamp_backend_tree(default, allowed_root)
        routes = out.get("routes")
        if isinstance(routes, Mapping):
            out["routes"] = {
                str(prefix): (
                    _clamp_backend_tree(route, allowed_root)
                    if isinstance(route, Mapping)
                    else route
                )
                for prefix, route in routes.items()
            }
        return out
    return spec


def apply_workspace_root_to_config(
    policy_repo: Any,
    user_id: int,
    config: dict[str, Any],
    *,
    fill_missing: bool,
) -> None:
    """Persist :func:`clamp_backend_to_workspace_root` onto *config*.

    *fill_missing* is for create: an omitted backend is stored as the default
    local backend under the user's workspace root, so the workspace lands in
    that directory. Updates leave a missing backend alone and only snap roots
    that the caller included.
    """
    allowed = effective_workspace_root_dir(policy_repo.get(user_id, POLICY_WORKSPACE_ROOT_DIR))
    if not allowed:
        return
    backend = config.get("backend")
    if backend in (None, {}) and not fill_missing:
        return
    try:
        config["backend"] = clamp_backend_to_workspace_root(backend, allowed)
    except ValueError as exc:
        raise OctopError(ErrorCode.WORKSPACE_ROOT_RESTRICTED, str(exc)) from exc


def assert_token_quota_available(
    policy_repo: Any,
    usage_repo: Any,
    user_id: int,
    *,
    timezone: str = "UTC",
) -> None:
    """Raise when the user's token usage is at or above quota.

    Lifetime quotas (``"N"``) sum every usage row. Fixed windows
    (``"N:daily"``, ``"N:monthly"``) count from the natural period start
    in *timezone*.
    """
    rule = token_quota_rule_of(policy_repo.get(user_id, POLICY_TOKEN_QUOTA))
    if rule is None:
        return
    if rule.period is None:
        used = int(usage_repo.total_tokens_for_user(user_id))
    else:
        since = period_start_ts(rule.period, timezone)
        used = int(usage_repo.total_tokens_for_user(user_id, since=since))
    if used >= rule.limit:
        raise OctopError(
            ErrorCode.TOKEN_QUOTA_EXCEEDED,
            "token quota exceeded",
            details={
                "used": used,
                "quota": rule.limit,
                "period": rule.period,
                "timezone": timezone,
            },
        )


def assert_agent_quota_available(policy_repo: Any, agent_repo: Any, user_id: int) -> None:
    """Raise when the user already owns ``max_agents`` expert agents."""
    limit = max_agents_of(policy_repo.get(user_id, POLICY_MAX_AGENTS))
    if limit is None:
        return
    owned = int(agent_repo.count_by_user(user_id, kind="expert"))
    if owned >= limit:
        raise OctopError(
            ErrorCode.AGENT_QUOTA_EXCEEDED,
            "agent quota exceeded",
            details={"used": owned, "quota": limit},
        )


def policy_kwargs_replace_from_pairs(pairs: list[tuple[str, str]]) -> dict[str, Any]:
    """Full replace kwargs for ``UserManager.set_resource_policy`` from template pairs.

    Every known policy key is explicitly set or cleared so limits from a
    previous role template cannot linger after a role switch or template edit.
    """
    by_name = dict(pairs)
    return {
        "workspace_root_dir": by_name.get(POLICY_WORKSPACE_ROOT_DIR),
        "token_quota": token_quota_of(by_name.get(POLICY_TOKEN_QUOTA)),
        "token_period": token_period_of(by_name.get(POLICY_TOKEN_QUOTA)),
        "max_agents": max_agents_of(by_name.get(POLICY_MAX_AGENTS)),
        "allowed_backend_types": allowed_backend_types_of(
            by_name.get(POLICY_ALLOWED_BACKEND_TYPES)
        ),
        "default_backend_type": default_backend_type_of(by_name.get(POLICY_DEFAULT_BACKEND_TYPE)),
    }
