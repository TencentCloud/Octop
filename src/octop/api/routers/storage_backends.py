"""Storage backends router — admin-only."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from octop.api.common.content_disposition import content_disposition
from octop.api.deps import current_user, get_server, require_permission
from octop.infra.backend.adapter import row_to_backend_spec, storage_spec_previewable
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.groups import (
    RESOURCE_STORAGE_BACKEND,
    STORAGE_FEATURE_KEY,
    GroupAccess,
)
from octop.infra.utils.secret_fields import (
    Secret,
    merge_config_json,
    persisted_secret,
    redact_config_json,
)

admin_router = APIRouter()


def _ensure_opensandbox_sdk(kind: str) -> None:
    if kind != "opensandbox":
        return
    from octop.infra.backend.opensandbox_deps import ensure_opensandbox_deps

    try:
        ensure_opensandbox_deps(allow_install=True)
    except RuntimeError as exc:
        raise OctopError(ErrorCode.STORAGE_BACKEND_DEPS_FAILED, str(exc)) from exc


class StorageBackendCreateBody(BaseModel):
    name: str
    kind: str
    endpoint: str | None = None
    access_key: Annotated[str | None, Secret()] = None
    secret_key: Annotated[str | None, Secret()] = None
    bucket: str | None = None
    region: str | None = None
    config_json: str | None = None
    note: str | None = None
    visibility: Literal["all", "groups"] | None = None
    group_ids: list[str] | None = None


class StorageBackendPatchBody(BaseModel):
    name: str | None = None
    kind: str | None = None
    endpoint: str | None = None
    access_key: Annotated[str | None, Secret()] = None
    secret_key: Annotated[str | None, Secret()] = None
    bucket: str | None = None
    region: str | None = None
    config_json: str | None = None
    note: str | None = None
    enabled: bool | None = None
    visibility: Literal["all", "groups"] | None = None
    group_ids: list[str] | None = None


class CubeTemplatesBody(BaseModel):
    api_url: str | None = Field(
        None, description="Cube API URL; blank uses the stored backend or the local default"
    )
    api_key: Annotated[str | None, Secret()] = Field(
        None, description="Cube API key; blank reuses the stored backend secret"
    )
    backend_id: int | None = Field(
        None, description="Existing Cube backend whose stored key may be reused"
    )


class StorageBackendProbeBody(BaseModel):
    kind: str
    endpoint: str | None = None
    access_key: Annotated[str | None, Secret()] = None
    secret_key: Annotated[str | None, Secret()] = None
    bucket: str | None = None
    region: str | None = None
    config_json: str | None = None
    """When set, blank secrets in the body are taken from the stored backend."""
    backend_id: int | None = None


def _row_to_dict(r: Any, *, access: GroupAccess | None = None) -> dict[str, Any]:
    """Serialize a BackendRow to API response dict.

    secret_key is intentionally omitted from responses.
    access_key is masked (first 4 chars + asterisks).
    """
    ak = r.access_key or ""
    masked_ak = f"{ak[:4]}{'*' * 8}" if len(ak) > 4 else "*" * len(ak)
    spec = row_to_backend_spec(r)
    config_json, config_secrets_set = redact_config_json(r.config_json)
    payload = {
        "id": r.id,
        "name": r.name,
        "kind": r.kind,
        "endpoint": r.endpoint,
        "access_key": masked_ak if ak else None,
        "secret_key_set": bool(r.secret_key),
        "bucket": r.bucket,
        "region": r.region,
        "config_json": config_json,
        "config_secrets_set": config_secrets_set,
        "note": r.note,
        "enabled": bool(r.enabled),
        "previewable": storage_spec_previewable(spec) if spec is not None else False,
        "created_at": r.created_at,
        "updated_at": r.updated_at,
    }
    if access is not None:
        payload.update(access.visibility(RESOURCE_STORAGE_BACKEND, r.name, shared=None))
    return payload


def _apply_storage_visibility(
    server: Any,
    backend_name: str,
    *,
    visibility: str | None,
    group_ids: list[str] | None,
) -> None:
    if visibility is None:
        return
    access = GroupAccess(server.services.repos)
    # Drop the legacy feature-wide grant if present.
    access.clear(RESOURCE_STORAGE_BACKEND, STORAGE_FEATURE_KEY)
    access.set_visibility(RESOURCE_STORAGE_BACKEND, backend_name, visibility, group_ids)


@admin_router.get(
    "/cube-status",
    summary="Detect whether CubeSandbox is reachable",
)
async def get_cube_status(
    _: Any = Depends(require_permission("storage_backends")),
) -> dict[str, Any]:
    """Probe the local CubeSandbox API without attempting installation.

    Returns ``status`` plus ``install_script`` / ``agent_prompt`` for the UI.
    """
    from octop.infra.utils.cube_env import cube_status

    return await run_in_threadpool(cube_status, attempt_install=False)


@admin_router.get(
    "/opensandbox-status",
    summary="Detect whether OpenSandbox is reachable",
)
async def get_opensandbox_status(
    _: Any = Depends(require_permission("storage_backends")),
) -> dict[str, Any]:
    """Probe the local OpenSandbox health endpoint without starting the server."""
    from octop.infra.utils.opensandbox_env import opensandbox_status

    return await run_in_threadpool(opensandbox_status, attempt_install=False)


@admin_router.post(
    "/ensure-opensandbox",
    summary="Best-effort ensure OpenSandbox for sandbox backends",
)
async def post_ensure_opensandbox(
    _: Any = Depends(require_permission("storage_backends")),
) -> dict[str, Any]:
    """Detect OpenSandbox; if Docker and uv are present, try to start the local server."""
    from octop.infra.utils.opensandbox_env import ensure_opensandbox

    return await run_in_threadpool(ensure_opensandbox)


@admin_router.post(
    "/ensure-cube",
    summary="Best-effort ensure CubeSandbox for sandbox backends",
)
async def post_ensure_cube(
    _: Any = Depends(require_permission("storage_backends")),
) -> dict[str, Any]:
    """Detect CubeSandbox; on Linux with KVM and passwordless sudo, try one-click install.

    Never fails the HTTP call for a missing service — returns guidance fields
    (``install_script``, ``agent_prompt``, ``docs_url``) for the dashboard.
    """
    from octop.infra.utils.cube_env import ensure_cube

    return await run_in_threadpool(ensure_cube)


@admin_router.get(
    "/cube-cert-files",
    summary="Browse host CA certificate files for CubeSandbox",
)
async def get_cube_cert_files(
    path: str = Query("", description="Host directory to list; blank opens the default CA folder"),
    _: Any = Depends(require_permission("storage_backends")),
) -> dict[str, Any]:
    """Single-level listing of directories and ``.pem`` / ``.crt`` files.

    Used by the Cube backend drawer so admins pick ``SSL_CERT_FILE`` on the
    Octop host instead of typing a path. Kernel mounts stay blocked.
    """
    from octop.infra.backend.cube_admin import cube_cert_start_path, list_cube_cert_entries

    target = path.strip() or cube_cert_start_path()
    try:
        return await run_in_threadpool(list_cube_cert_entries, target)
    except ValueError as exc:
        raise OctopError(ErrorCode.WORKSPACE_OP_UNSUPPORTED, str(exc)) from exc


@admin_router.post(
    "/cube-templates",
    summary="List CubeSandbox templates for the backend form",
)
async def post_cube_templates(
    body: CubeTemplatesBody,
    _: Any = Depends(require_permission("storage_backends")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Fetch ``GET /templates`` from the Cube API named in the form.

    Blank ``api_key`` reuses the stored backend secret and is never returned.
    A down API yields ``ok: false`` so the drawer can fall back to manual ID entry.
    """
    from octop.infra.backend.cube_admin import list_cube_templates
    from octop.infra.backend.cube_spec import DEFAULT_CUBE_API_KEY, DEFAULT_CUBE_API_URL

    api_url = (body.api_url or "").strip()
    api_key = persisted_secret(body, "api_key") or ""
    if body.backend_id is not None:
        row = server.services.storage_backend_repo.get(body.backend_id)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "storage backend not found")
        if not api_url:
            api_url = str(row.endpoint or "").strip()
        if not api_key:
            api_key = str(row.secret_key or "").strip()
    if not api_url:
        api_url = DEFAULT_CUBE_API_URL
    if not api_key:
        api_key = DEFAULT_CUBE_API_KEY
    return await run_in_threadpool(list_cube_templates, api_url=api_url, api_key=api_key)


@admin_router.get("")
async def list_storage_backends(
    _: Any = Depends(require_permission("storage_backends")),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    access = GroupAccess(server.services.repos)
    return [
        _row_to_dict(row, access=access) for row in server.services.storage_backend_repo.list_all()
    ]


def _assert_storage_backend_not_control_plane(
    *,
    kind: str,
    bucket: str | None,
    config_json: str | None,
    server: Any,
) -> None:
    normalized = (kind or "").strip().lower()
    if normalized not in {"filesystem", "shell"}:
        return
    cfg: dict[str, Any] = {}
    if config_json:
        import json  # noqa: PLC0415

        try:
            parsed = json.loads(config_json)
            if isinstance(parsed, dict):
                cfg = parsed
        except Exception:
            cfg = {}
    root = (
        cfg.get("root_dir") or cfg.get("path") or bucket
        if normalized == "filesystem"
        else cfg.get("root_dir") or bucket or "/"
    )
    if not root:
        return
    from octop.infra.agents.workspace.dir import assert_backend_not_control_plane  # noqa: PLC0415

    spec_type = "filesystem" if normalized == "filesystem" else "local_shell"
    assert_backend_not_control_plane(
        {"type": spec_type, "root_dir": str(root), "virtual_mode": True},
        paths=getattr(server, "paths", None),
    )


@admin_router.post("", status_code=201)
async def create_storage_backend(
    body: StorageBackendCreateBody,
    _: Any = Depends(require_permission("storage_backends")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    if server.services.storage_backend_repo.get_by_name(body.name) is not None:
        raise OctopError(ErrorCode.STORAGE_BACKEND_NAME_TAKEN, f"name {body.name!r} already exists")
    _assert_storage_backend_not_control_plane(
        kind=body.kind,
        bucket=body.bucket,
        config_json=body.config_json,
        server=server,
    )
    _ensure_opensandbox_sdk((body.kind or "").lower())
    bid = server.services.storage_backend_repo.create(
        name=body.name,
        kind=body.kind,
        endpoint=body.endpoint,
        access_key=body.access_key,
        secret_key=body.secret_key,
        bucket=body.bucket,
        region=body.region,
        config_json=body.config_json,
        note=body.note,
    )
    _apply_storage_visibility(
        server,
        body.name,
        visibility=body.visibility or "all",
        group_ids=body.group_ids,
    )
    access = GroupAccess(server.services.repos)
    return _row_to_dict(server.services.storage_backend_repo.get(bid), access=access)


@admin_router.patch("/{backend_id}")
async def patch_storage_backend(
    backend_id: int,
    body: StorageBackendPatchBody,
    _: Any = Depends(require_permission("storage_backends")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    row = server.services.storage_backend_repo.get(backend_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "storage backend not found")

    # Refuse backup-remote mutations before side effects (SDK install, renames).
    from octop.infra.backup.remote.guards import raise_if_backup_remote_backend

    new_name: str | None = None
    if body.name is not None:
        candidate = body.name.strip()
        if candidate and candidate != row.name:
            taken = server.services.storage_backend_repo.get_by_name(candidate)
            if taken is not None and taken.id != backend_id:
                raise OctopError(
                    ErrorCode.STORAGE_BACKEND_NAME_TAKEN,
                    f"name {candidate!r} already exists",
                )
            new_name = candidate
            raise_if_backup_remote_backend(
                config_path=server.paths.config,
                backend_id=backend_id,
                action="rename",
            )
    if body.enabled is False:
        raise_if_backup_remote_backend(
            config_path=server.paths.config,
            backend_id=backend_id,
            action="disable",
        )
    if body.kind is not None and (body.kind or "").strip().lower() != (row.kind or "").lower():
        raise_if_backup_remote_backend(
            config_path=server.paths.config,
            backend_id=backend_id,
            action="change_kind",
        )

    next_kind = (body.kind or row.kind or "").lower()
    if body.enabled is True:
        _ensure_opensandbox_sdk(next_kind)

    old_name = row.name
    if new_name is not None:
        from octop.infra.backend.resolver import (  # noqa: PLC0415
            rewrite_named_storage_backend_refs,
        )

        assert server.app_runtime is not None
        registry = server.app_runtime.agent_registry
        for ref in registry.find_agents_using_storage_backend(row.name):
            cfg = dict(registry.get_config(ref["agent_id"]))
            cfg["backend"] = rewrite_named_storage_backend_refs(
                cfg.get("backend"),
                old=row.name,
                new=new_name,
            )
            registry.persist_harness_config(ref["agent_id"], cfg)

    config_json = body.config_json
    if config_json is not None:
        config_json = merge_config_json(config_json, row.config_json)
    _assert_storage_backend_not_control_plane(
        kind=body.kind if body.kind is not None else row.kind,
        bucket=body.bucket if body.bucket is not None else row.bucket,
        config_json=config_json if config_json is not None else row.config_json,
        server=server,
    )
    server.services.storage_backend_repo.update(
        backend_id,
        name=new_name,
        kind=body.kind,
        endpoint=body.endpoint,
        access_key=persisted_secret(body, "access_key"),
        secret_key=persisted_secret(body, "secret_key"),
        bucket=body.bucket,
        region=body.region,
        config_json=config_json,
        note=body.note,
        enabled=body.enabled,
    )
    access = GroupAccess(server.services.repos)
    final_name = new_name or old_name
    if new_name is not None and new_name != old_name:
        vis = access.visibility(RESOURCE_STORAGE_BACKEND, old_name, shared=None)
        access.clear(RESOURCE_STORAGE_BACKEND, old_name)
        if vis["visibility"] == "groups":
            access.set_visibility(
                RESOURCE_STORAGE_BACKEND,
                new_name,
                "groups",
                vis["group_ids"],
            )
    if body.visibility is not None:
        _apply_storage_visibility(
            server,
            final_name,
            visibility=body.visibility,
            group_ids=body.group_ids,
        )
    from octop.infra.backend.browse import release_browse_session

    await release_browse_session(backend_id)
    return _row_to_dict(server.services.storage_backend_repo.get(backend_id), access=access)


@admin_router.delete("/{backend_id}", status_code=204)
async def delete_storage_backend(
    backend_id: int,
    _: Any = Depends(require_permission("storage_backends")),
    server: Any = Depends(get_server),
) -> None:
    row = server.services.storage_backend_repo.get(backend_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "storage backend not found")
    from octop.infra.backup.remote.guards import (
        raise_if_backup_remote_backend,
        unlink_backup_remote_backend,
    )

    # Occupied as the active backup destination → refuse. Otherwise clear a
    # dangling link (remote disabled) then delete.
    raise_if_backup_remote_backend(
        config_path=server.paths.config,
        backend_id=backend_id,
        action="delete",
    )
    unlink_backup_remote_backend(server=server, backend_id=backend_id)
    assert server.app_runtime is not None
    refs = server.app_runtime.agent_registry.find_agents_using_storage_backend(row.name)
    if refs:
        raise OctopError(
            ErrorCode.STORAGE_BACKEND_REFERENCED,
            f"storage backend {row.name!r} is referenced by {len(refs)} agent(s)",
            details={"agents": refs},
        )
    from octop.infra.backend.browse import release_browse_session

    await release_browse_session(backend_id)
    GroupAccess(server.services.repos).clear(RESOURCE_STORAGE_BACKEND, row.name)
    server.services.storage_backend_repo.delete(backend_id)


@admin_router.post("/probe")
async def probe_storage_backend_config(
    body: StorageBackendProbeBody,
    _: Any = Depends(require_permission("storage_backends")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Probe connectivity from unsaved form values (optional merge with stored row).

    Blank or masked secrets are taken from ``backend_id`` and are not returned.
    """
    from octop.infra.backend.probe import probe_storage_backend, row_for_probe

    base = None
    if body.backend_id is not None:
        base = server.services.storage_backend_repo.get(body.backend_id)
        if base is None:
            raise OctopError(ErrorCode.NOT_FOUND, "storage backend not found")
    config_json = body.config_json
    if base is not None and config_json is not None:
        config_json = merge_config_json(config_json, base.config_json)
    row = row_for_probe(
        kind=body.kind,
        endpoint=body.endpoint,
        access_key=persisted_secret(body, "access_key"),
        secret_key=persisted_secret(body, "secret_key"),
        bucket=body.bucket,
        region=body.region,
        config_json=config_json,
        base=base,
    )
    if (row.kind or "").lower() == "webdav":
        from octop.infra.backend.probe import probe_webdav_backend

        return await probe_webdav_backend(row)
    return await run_in_threadpool(probe_storage_backend, row)


def _storage_browse_octop_error(exc: BaseException) -> OctopError:
    from octop_harness.backends.storage_errors import classify_storage_error

    from octop.infra.backend.browse import StorageBrowseError

    if isinstance(exc, StorageBrowseError):
        classified = exc.classified
    else:
        classified = classify_storage_error(exc)
    details: dict[str, Any] = {"reason": classified.message}
    if classified.message_key:
        details["message_key"] = classified.message_key
    return OctopError(
        ErrorCode.STORAGE_BROWSE_FAILED,
        classified.message,
        details=details,
    )


@admin_router.get("/{backend_id}/tree")
async def list_storage_backend_tree(
    backend_id: int,
    path: str = "/",
    _: Any = Depends(require_permission("storage_backends")),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    """Single-level directory listing for a configured storage backend."""
    row = server.services.storage_backend_repo.get(backend_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "storage backend not found")
    from octop.infra.backend.browse import (
        StorageBrowseError,
    )
    from octop.infra.backend.browse import (
        list_storage_backend_tree as _list_tree,
    )

    try:
        return await _list_tree(row, path)
    except (StorageBrowseError, ValueError) as exc:
        raise _storage_browse_octop_error(exc) from exc


@admin_router.get("/{backend_id}/file")
async def read_storage_backend_file(
    backend_id: int,
    path: str = Query(..., min_length=1),
    _: Any = Depends(require_permission("storage_backends")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Read a UTF-8 text file for the storage browse preview pane."""
    row = server.services.storage_backend_repo.get(backend_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "storage backend not found")
    from octop.infra.backend.browse import StorageBrowseError, read_storage_backend_text

    try:
        content = await read_storage_backend_text(row, path)
    except FileNotFoundError as exc:
        raise OctopError(ErrorCode.NOT_FOUND, str(exc)) from exc
    except (StorageBrowseError, ValueError) as exc:
        raise _storage_browse_octop_error(exc) from exc
    return {"path": path, "content": content}


@admin_router.get("/{backend_id}/download")
async def download_storage_backend_file(
    backend_id: int,
    path: str = Query(..., min_length=1),
    preview: bool = Query(default=False),
    _: Any = Depends(require_permission("storage_backends")),
    server: Any = Depends(get_server),
) -> Response:
    """Return file bytes for media / document preview and download."""
    row = server.services.storage_backend_repo.get(backend_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "storage backend not found")
    from octop.infra.backend.browse import (
        StorageBrowseError,
    )
    from octop.infra.backend.browse import (
        download_storage_backend_file as _download_file,
    )

    try:
        data = await _download_file(row, path, preview=preview)
    except FileNotFoundError as exc:
        raise OctopError(ErrorCode.NOT_FOUND, str(exc)) from exc
    except (StorageBrowseError, ValueError) as exc:
        raise _storage_browse_octop_error(exc) from exc
    fname = path.replace("\\", "/").rsplit("/", 1)[-1] or "download.bin"
    return Response(
        content=data,
        media_type="application/octet-stream",
        headers={"Content-Disposition": content_disposition(fname)},
    )


@admin_router.delete("/{backend_id}/browse", status_code=204)
async def close_storage_backend_browse(
    backend_id: int,
    _: Any = Depends(require_permission("storage_backends")),
    server: Any = Depends(get_server),
) -> None:
    """Release the cached browse backend (Docker container + temp dir)."""
    row = server.services.storage_backend_repo.get(backend_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "storage backend not found")
    from octop.infra.backend.browse import release_browse_session

    await release_browse_session(backend_id)


@admin_router.post("/{backend_id}/test")
async def test_storage_backend(
    backend_id: int,
    _: Any = Depends(require_permission("storage_backends")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Best-effort connectivity / configuration probe for one backend."""
    row = server.services.storage_backend_repo.get(backend_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "storage backend not found")
    from octop.infra.backend.probe import probe_storage_backend, probe_webdav_backend

    if (row.kind or "").lower() == "webdav":
        return await probe_webdav_backend(row)
    return await run_in_threadpool(probe_storage_backend, row)


user_router = APIRouter()


@user_router.get("")
async def list_storage_backends_for_user(
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    """Read-only storage backend list for regular users (secrets masked)."""
    access = GroupAccess(server.services.repos)
    is_admin = bool(user.is_admin)
    out: list[dict[str, Any]] = []
    for row in server.services.storage_backend_repo.list_all():
        if not access.allows(
            user_id=user.id,
            is_admin=is_admin,
            resource_type=RESOURCE_STORAGE_BACKEND,
            resource_key=row.name,
            is_owner=False,
        ):
            continue
        out.append(_row_to_dict(row, access=access))
    return out
