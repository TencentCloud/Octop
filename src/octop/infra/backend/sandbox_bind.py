"""Sandbox bind keys, spec injection, and live sandbox ID lookup."""

from __future__ import annotations

import os
import socket
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from octop.infra.backend.adapter import cube_spec_scope
from octop.infra.backend.cube_spec import DEFAULT_CUBE_API_URL

SANDBOX_BIND_WAIT_SECONDS = 600

_SANDBOX_KINDS = frozenset({"cubesandbox", "e2b_compat", "opensandbox", "docker"})
_BACKEND_CLASS_KIND = {
    "CubeSandbox": "cubesandbox",
    "E2BCompatSandbox": "e2b_compat",
    "OpenSandbox": "opensandbox",
    "DockerSandbox": "docker",
}


def sandbox_cluster_id(kind: str, spec: dict[str, Any] | None = None) -> str:
    spec = spec if isinstance(spec, dict) else {}
    if kind == "cubesandbox":
        raw = str(spec.get("api_url") or "").strip()
        if not raw:
            raw = (os.environ.get("CUBE_API_URL") or os.environ.get("E2B_API_URL") or "").strip()
        return raw or DEFAULT_CUBE_API_URL
    if kind == "e2b_compat":
        raw = str(spec.get("api_url") or spec.get("domain") or "").strip()
        if not raw:
            raw = (os.environ.get("E2B_API_URL") or os.environ.get("E2B_DOMAIN") or "").strip()
        return raw or "e2b"
    if kind == "opensandbox":
        return str(spec.get("domain") or "").strip() or "localhost:8080"
    if kind == "docker":
        from octop.infra.backend.docker_spec import docker_cluster_id

        return docker_cluster_id(spec)
    return "local"


def sandbox_spec_kind(spec: Any) -> str:
    if isinstance(spec, str) and spec in _SANDBOX_KINDS:
        return spec
    if isinstance(spec, dict):
        kind = str(spec.get("type") or "").strip().lower()
        if kind in _SANDBOX_KINDS:
            return kind
    return ""


def sandbox_spec_scope(spec: dict[str, Any]) -> str:
    kind = sandbox_spec_kind(spec)
    if kind == "cubesandbox":
        return cube_spec_scope(spec)
    if kind == "docker":
        scope = str(spec.get("sandbox_scope") or "agent").strip().lower()
        return scope if scope in {"agent", "user", "fixed"} else "agent"
    for key in ("sandbox_scope", "octop_scope"):
        scope = str(spec.get(key) or "").strip().lower()
        if scope in {"agent", "user"}:
            return scope
    return "agent"


def sandbox_spec_persistent(spec: dict[str, Any]) -> bool:
    kind = sandbox_spec_kind(spec)
    if kind in {"cubesandbox", "docker"}:
        return True
    if kind == "e2b_compat":
        from octop_harness.backends.e2b_compat_sandbox import e2b_compat_spec_lifecycle

        return e2b_compat_spec_lifecycle(spec) == "persistent"
    if kind == "opensandbox":
        from octop_harness.backends.opensandbox_sandbox import opensandbox_spec_lifecycle

        return opensandbox_spec_lifecycle(spec) == "persistent"
    return False


def sandbox_bind_key(
    *,
    kind: str,
    user_id: int | str,
    agent_id: str,
    scope: str,
    cluster: str | None = None,
) -> str:
    host = (cluster or "").strip() or sandbox_cluster_id(kind)
    if scope == "user":
        return f"{kind}:user:{user_id}:{host}"
    if scope == "fixed":
        return f"{kind}:fixed:{agent_id}:{host}"
    return f"{kind}:agent:{user_id}:{agent_id}:{host}"


def sandbox_bind_key_for_spec(spec: dict[str, Any], *, user_id: int | str, agent_id: str) -> str:
    kind = sandbox_spec_kind(spec)
    if not kind:
        raise ValueError("sandbox bind key requires a sandbox backend spec")
    return sandbox_bind_key(
        kind=kind,
        user_id=user_id,
        agent_id=agent_id,
        scope=sandbox_spec_scope(spec),
        cluster=sandbox_cluster_id(kind, spec),
    )


def iter_sandbox_specs(spec: Any) -> list[dict[str, Any]]:
    if isinstance(spec, str) and spec in _SANDBOX_KINDS:
        return [{"type": spec}]
    if not isinstance(spec, dict):
        return []
    kind = sandbox_spec_kind(spec)
    if kind:
        return [spec]
    if spec.get("type") != "composite":
        return []
    found: list[dict[str, Any]] = []
    found.extend(iter_sandbox_specs(spec.get("default")))
    routes = spec.get("routes")
    if isinstance(routes, dict):
        for child in routes.values():
            found.extend(iter_sandbox_specs(child))
    return found


def inject_sandbox_id(
    spec: Any, sandbox_id: str, *, kinds: set[str] | frozenset[str] | None = None
) -> Any:
    sid = sandbox_id.strip()
    if not sid:
        return spec
    allowed = kinds or _SANDBOX_KINDS
    if isinstance(spec, str) and spec in allowed:
        return {"type": spec, "sandbox_id": sid}
    if not isinstance(spec, dict):
        return spec
    kind = sandbox_spec_kind(spec)
    if kind in allowed:
        if kind == "docker" and sandbox_spec_scope(spec) != "fixed" and not spec.get("sandbox_id"):
            return spec
        return {**spec, "sandbox_id": sid}
    if spec.get("type") != "composite":
        return spec
    routes = spec.get("routes")
    return {
        **spec,
        "default": inject_sandbox_id(spec.get("default"), sid, kinds=allowed),
        "routes": {
            str(prefix): inject_sandbox_id(child, sid, kinds=allowed)
            for prefix, child in (routes.items() if isinstance(routes, dict) else ())
        },
    }


def sandbox_id_from_backend(backend: Any, *, kinds: set[str] | frozenset[str] | None = None) -> str:
    if backend is None:
        return ""
    allowed = kinds or _SANDBOX_KINDS
    kind = _BACKEND_CLASS_KIND.get(type(backend).__name__, "")
    if kind in allowed:
        sid = str(getattr(backend, "id", "") or getattr(backend, "sandbox_id", "") or "").strip()
        if not sid:
            sid = str(getattr(backend, "container_name", "") or "").strip()
        if sid:
            return sid
    for attr in ("default", "_default", "backend"):
        found = sandbox_id_from_backend(getattr(backend, attr, None), kinds=allowed)
        if found:
            return found
    routes = getattr(backend, "routes", None) or getattr(backend, "_routes", None)
    if isinstance(routes, dict):
        for child in routes.values():
            found = sandbox_id_from_backend(child, kinds=allowed)
            if found:
                return found
    return ""


def persistent_sandbox_bind_key(spec: Any, *, user_id: int | str, agent_id: str) -> str | None:
    """Return the bind key for the first persistent sandbox leaf in *spec*."""
    leaves = [leaf for leaf in iter_sandbox_specs(spec) if sandbox_spec_persistent(leaf)]
    if not leaves:
        return None
    return sandbox_bind_key_for_spec(leaves[0], user_id=user_id, agent_id=agent_id)


def inject_persisted_sandbox_id(spec: Any, repo: Any, bind_key: str | None) -> Any:
    if repo is None or not bind_key:
        return spec
    return inject_sandbox_id(spec, repo.get_sandbox_id(bind_key))


def persist_sandbox_id_from_backend(repo: Any, bind_key: str | None, backend: Any) -> None:
    if repo is None or not bind_key or bind_key.startswith("docker:"):
        return
    sandbox_id = sandbox_id_from_backend(backend)
    if sandbox_id:
        repo.set_sandbox_id(bind_key, sandbox_id)


def wait_sandbox_bind_claim(
    repo: Any,
    bind_key: str,
    *,
    wait_seconds: float = SANDBOX_BIND_WAIT_SECONDS,
) -> Any:
    owner = f"{socket.gethostname()}:{os.getpid()}"
    deadline = time.monotonic() + wait_seconds
    while True:
        claim = repo.claim(bind_key, owner=owner)
        if claim is not None:
            return claim
        if time.monotonic() >= deadline:
            raise TimeoutError(f"timed out waiting for sandbox bind lock {bind_key}")
        time.sleep(0.2)


@contextmanager
def hold_sandbox_bind(repo: Any, bind_key: str | None) -> Iterator[str | None]:
    """Claim the bind row for create/reconnect, then release it."""
    if repo is None or not bind_key:
        yield None
        return
    claim = wait_sandbox_bind_claim(repo, bind_key)
    stop = threading.Event()

    def _renew() -> None:
        from octop.infra.db.lease import RENEW_SECONDS

        while not stop.wait(RENEW_SECONDS):
            if not repo.renew(claim):
                return

    renew_thread = threading.Thread(
        target=_renew, name=f"sandbox-bind-renew-{bind_key}", daemon=True
    )
    renew_thread.start()
    try:
        yield bind_key
    finally:
        stop.set()
        renew_thread.join(timeout=1)
        repo.release(claim)
