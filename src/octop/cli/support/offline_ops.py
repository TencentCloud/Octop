"""Direct infra/DB helpers for local CLI (no HTTP, no login)."""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import Any

from octop.cli.support.db import (
    open_cli_services,
    resolve_username,
)
from octop.infra.agents.experts.catalog import ExpertCatalog, default_library_root
from octop.infra.agents.providers.model_flags import is_local_runtime_provider
from octop.infra.agents.providers.references import (
    clear_preferred_models_for_provider,
    collect_provider_references,
    provider_in_use_error,
)
from octop.infra.agents.providers.store import (
    merge_provider_display_name_extra,
    provider_display_name_from_row,
)
from octop.infra.cron.script_policy import assert_cron_script_allowed
from octop.infra.cron.session_target import thread_target_key
from octop.infra.cron.task_type import normalize_cron_task
from octop.infra.cron.trigger import build_trigger
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.users.password import hash_password
from octop.infra.utils.locale import DEFAULT_LOCALE
from octop.infra.utils.ulid import new_cron_id, new_ulid

logger = logging.getLogger(__name__)


def _user_row_to_dict(row: Any) -> dict[str, Any]:
    return {
        "id": row.id,
        "username": row.username,
        "role": row.role,
        "display_name": row.display_name,
        "email": row.email,
        "disabled": bool(row.disabled),
    }


def _provider_row_to_dict(row: Any) -> dict[str, Any]:
    return {
        "id": row.id,
        "name": row.name,
        "display_name": provider_display_name_from_row(row),
        "kind": row.kind,
        "base_url": row.base_url,
        "api_key": row.api_key,
        "models": row.get_models(),
        "note": row.note,
        "enabled": bool(row.enabled),
    }


def _channel_row_to_dict(row: Any) -> dict[str, Any]:
    try:
        config = json.loads(row.config_json or "{}")
    except json.JSONDecodeError:
        config = {}
    return {
        "id": row.channel_id,
        "channel_id": row.channel_id,
        "name": row.name,
        "kind": row.kind,
        "enabled": bool(row.enabled),
        "config": config,
    }


def _merge_config(existing: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    """Apply a nested JSON object patch without dropping existing settings."""
    merged = dict(existing)
    for key, value in patch.items():
        current = merged.get(key)
        if isinstance(current, dict) and isinstance(value, dict):
            merged[key] = _merge_config(current, value)
        else:
            merged[key] = value
    return merged


def _require_username(services: Any, username: str) -> int:
    try:
        return resolve_username(username, services)
    except ValueError as exc:
        raise OctopError(ErrorCode.NOT_FOUND, str(exc)) from exc


# ── Users ────────────────────────────────────────────────────────────────────


def list_users_offline(*, home: Path | None = None) -> list[dict[str, Any]]:
    with open_cli_services(home) as svc:
        return [_user_row_to_dict(r) for r in svc.user_repo.list(include_disabled=True)]


def create_user_offline(
    *,
    username: str,
    password: str,
    role: str,
    display_name: str | None = None,
    email: str | None = None,
    home: Path | None = None,
) -> dict[str, Any]:
    from octop.infra.users.email import parse_optional_email

    normalized_email = parse_optional_email(email)
    with open_cli_services(home) as svc:
        if svc.user_repo.get_by_username(username) is not None:
            raise OctopError(ErrorCode.USERNAME_TAKEN, f"username {username!r} already exists")
        if (
            normalized_email is not None
            and svc.user_repo.get_by_email(normalized_email) is not None
        ):
            raise OctopError(ErrorCode.EMAIL_TAKEN, f"email {normalized_email!r} already exists")
        permissions = None
        role_name = None
        policies: list[tuple[str, str]] = []
        if role == "user":
            from octop.infra.db.repos.user_roles import seeded_user_role_assignment

            assignment = seeded_user_role_assignment(svc.db)
            if assignment is not None:
                role, role_name, permissions, policies = assignment
        uid = svc.user_repo.create(
            username=username,
            password_hash=hash_password(password),
            role=role,
            display_name=display_name,
            email=normalized_email,
            permissions=permissions,
            role_name=role_name,
        )
        if policies:
            svc.user_policy_repo.merge(uid, dict(policies))
        row = svc.user_repo.get(uid)
        assert row is not None
        return _user_row_to_dict(row)


def set_user_email_offline(
    username: str, email: str | None, *, home: Path | None = None
) -> dict[str, Any]:
    from octop.infra.users.email import parse_optional_email

    normalized_email = parse_optional_email(email)
    with open_cli_services(home) as svc:
        uid = _require_username(svc, username)
        if normalized_email is not None:
            owner = svc.user_repo.get_by_email(normalized_email)
            if owner is not None and owner.id != uid:
                raise OctopError(
                    ErrorCode.EMAIL_TAKEN, f"email {normalized_email!r} already exists"
                )
        svc.user_repo.set_email(uid, normalized_email)
        row = svc.user_repo.get(uid)
        assert row is not None
        return _user_row_to_dict(row)


def set_user_password_offline(username: str, password: str, *, home: Path | None = None) -> None:
    with open_cli_services(home) as svc:
        uid = _require_username(svc, username)
        svc.user_repo.set_password_hash(uid, hash_password(password))


def reset_user_mfa_offline(username: str, *, home: Path | None = None) -> None:
    """Clear TOTP, passkeys, and recovery codes; bump ``mfa_version``.

    Local failsafe when a user is locked out of MFA (mirrors admin
    ``DELETE /api/users/{id}/mfa``). Does not change the password.
    """
    from octop.infra.auth.mfa.service import MfaService

    with open_cli_services(home) as svc:
        uid = _require_username(svc, username)
        MfaService(svc).admin_reset(target_user_id=uid, actor="cli")


def set_user_role_offline(username: str, role: str, *, home: Path | None = None) -> None:
    with open_cli_services(home) as svc:
        uid = _require_username(svc, username)
        svc.user_repo.set_role(uid, role)


def disable_user_offline(username: str, *, home: Path | None = None) -> None:
    with open_cli_services(home) as svc:
        uid = _require_username(svc, username)
        svc.user_repo.set_disabled(uid, True)


def delete_user_offline(username: str, *, home: Path | None = None) -> None:
    from octop.infra.users.manager import UserManager

    with open_cli_services(home) as svc:
        _require_username(svc, username)
        asyncio.run(UserManager(svc).remove(username))


# ── Cron ─────────────────────────────────────────────────────────────────────


async def _ensure_dashboard_session(
    services: Any,
    *,
    agent_id: str,
    user_id: int,
    session_key: str,
    channel_type: str = ThreadRegistry.CHANNEL_DASHBOARD,
) -> None:
    registry = ThreadRegistry(
        session_repo=services.session_repo,
        thread_repo=services.thread_repo,
    )
    await registry.get_or_create_by_key(
        session_key=session_key,
        agent_id=agent_id,
        user_id=user_id,
        channel_type=channel_type,
    )


def list_cron_offline(agent_id: str, *, home: Path | None = None) -> list[dict[str, Any]]:
    with open_cli_services(home) as svc:
        rows = svc.cron_repo.list_by_agent(agent_id, include_disabled=True)
        return [r.to_public_dict(include_agent=True) for r in rows]


def create_cron_offline(
    *,
    agent_id: str,
    user_id: int,
    trigger: str,
    prompt: str,
    fresh_thread: bool = False,
    task_type: str = "agent",
    thread_id: str | None = None,
    allow_all: bool = False,
    script_lang: str | None = None,
    script_source: str | None = None,
    script_path: str | None = None,
    home: Path | None = None,
) -> dict[str, Any]:
    build_trigger(trigger)
    task = normalize_cron_task(
        task_type=task_type,
        prompt=prompt,
        allow_all=allow_all,
        script_lang=script_lang,
        script_source=script_source,
        script_path=script_path,
    )
    cleaned_prompt = task.prompt
    pinned = (thread_id or "").strip()
    session_key = ThreadRegistry.dashboard_key(agent_id=agent_id, user_id=user_id)
    channel_type = ThreadRegistry.CHANNEL_DASHBOARD
    with open_cli_services(home) as svc:
        if svc.agent_repo.get(agent_id) is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        if task.task_type == "script":
            assert_cron_script_allowed(
                svc.repos,
                agent_id=agent_id,
                user_id=user_id,
            )
        if pinned:
            thread = svc.thread_repo.get(pinned)
            if thread is None or thread.agent_id != agent_id:
                raise OctopError(ErrorCode.NOT_FOUND, f"thread {pinned!r} not found")
            if thread.user_id != user_id:
                raise OctopError(ErrorCode.FORBIDDEN, "thread not owned by user")
            session_key = thread_target_key(pinned)
            channel_type = thread.channel_type
            ensure_key = thread.session_key
        else:
            ensure_key = session_key
        if svc.session_repo.get(ensure_key) is None:
            asyncio.run(
                _ensure_dashboard_session(
                    svc,
                    agent_id=agent_id,
                    user_id=user_id,
                    session_key=ensure_key,
                    channel_type=channel_type,
                )
            )
        cron_id = new_cron_id()
        svc.cron_repo.create(
            cron_id=cron_id,
            agent_id=agent_id,
            user_id=user_id,
            trigger=trigger,
            prompt=cleaned_prompt,
            session_key=session_key,
            fresh_thread=fresh_thread,
            model=None,
            task_type=task.task_type,
            allow_all=task.allow_all,
            script_lang=task.script_lang,
            script_source=task.script_source,
            script_path=task.script_path,
        )
        row = svc.cron_repo.get(cron_id)
        assert row is not None
        user_row = svc.user_repo.get(user_id)
        actor = user_row.username if user_row else str(user_id)
        svc.audit_repo.write(
            actor=actor,
            action="cron.create",
            target=cron_id,
            payload=cleaned_prompt[:80],
        )
        return row.to_public_dict(include_agent=True)


def delete_cron_offline(agent_id: str, cron_id: str, *, home: Path | None = None) -> None:
    with open_cli_services(home) as svc:
        row = svc.cron_repo.get(cron_id)
        if row is None or row.agent_id != agent_id:
            raise OctopError(ErrorCode.NOT_FOUND, "cron job not found")
        svc.cron_repo.delete(cron_id)


def resolve_cron_user_id(agent_id: str, as_user: str | None, *, home: Path | None = None) -> int:
    from octop.cli.support.acting import resolve_cli_acting_user_id

    return resolve_cli_acting_user_id(agent_id, as_user, home=home)


# Backward-compatible alias
resolve_acting_user_id_offline = resolve_cron_user_id


# ── Agents / experts ─────────────────────────────────────────────────────────


def delete_agent_offline(agent_id: str, *, home: Path | None = None) -> None:
    from octop.infra.agents.memory.thread_cleanup import (
        agent_config_from_row,
        delete_agent_memory_and_checkpoints,
        runtime_memory_namespace_for,
    )
    from octop.infra.agents.workspace.dir import workspace_dir_from_config_json

    with open_cli_services(home) as svc:
        row = svc.agent_repo.get(agent_id)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        workspace_dir = workspace_dir_from_config_json(
            row.config_json, paths=svc.paths, agent_id=agent_id
        )
        cfg = agent_config_from_row(row)
        delete_agent_memory_and_checkpoints(
            agent_id=agent_id,
            thread_ids=svc.thread_repo.list_ids_for_agent(agent_id),
            cfg=cfg,
            octop_config=svc.config,
            workspace_dir=workspace_dir,
            paths=svc.paths,
            namespace=runtime_memory_namespace_for(
                agent_id,
                svc.agent_repo.list_all(include_disabled=True),
            ),
        )
        try:
            from octop.infra.agents.workspace.dir import remove_agent_host_dirs

            remove_agent_host_dirs(cfg, paths=svc.paths, agent_id=agent_id)
        except OSError:
            logger.exception("rmtree failed for %s; agent removed from DB anyway", workspace_dir)
        svc.agent_repo.delete(agent_id)


def list_experts_offline() -> list[dict[str, Any]]:
    catalog = ExpertCatalog(default_library_root())
    catalog.refresh()
    out: list[dict[str, Any]] = []
    for summary in catalog.list_summaries():
        out.append(
            {
                "id": summary.id,
                "label": {"zh": summary.label_zh, "en": summary.label_en},
                "description": {"zh": summary.description_zh, "en": summary.description_en},
            }
        )
    return out


# ── Admin ────────────────────────────────────────────────────────────────────


def admin_overview_offline(*, home: Path | None = None) -> dict[str, Any]:
    with open_cli_services(home) as svc:
        users = [
            {"username": r.username, "role": r.role, "agents": []}
            for r in svc.user_repo.list(include_disabled=True)
        ]
        agents = [
            {
                "id": r.id,
                "agent_id": r.agent_id,
                "name": r.name,
                "state": r.last_state or "unknown",
            }
            for r in svc.agent_repo.list_all()
        ]
        return {
            "users": users,
            "agents": agents,
            "totals": {"users": len(users), "agents": len(agents)},
        }


def admin_audit_offline(
    *,
    actor: str | None = None,
    action: str | None = None,
    limit: int = 50,
    home: Path | None = None,
) -> list[dict[str, Any]]:
    with open_cli_services(home) as svc:
        rows = svc.audit_repo.query(actor=actor, action=action, limit=limit)
        return [
            {
                "id": r.id,
                "ts": r.ts,
                "actor": r.actor,
                "action": r.action,
                "target": r.target,
                "payload": r.payload,
            }
            for r in rows
        ]


# ── Providers / models ─────────────────────────────────────────────────────────


def list_providers_offline(*, home: Path | None = None) -> list[dict[str, Any]]:
    with open_cli_services(home) as svc:
        return [_provider_row_to_dict(r) for r in svc.provider_repo.list_all()]


def create_provider_offline(
    *,
    name: str,
    kind: str,
    base_url: str | None = None,
    api_key: str | None = None,
    display_name: str | None = None,
    models: list[dict[str, Any]] | None = None,
    home: Path | None = None,
) -> dict[str, Any]:
    models_json = json.dumps(models) if models is not None else None
    extra_json = (
        merge_provider_display_name_extra(None, display_name) if display_name is not None else None
    )
    with open_cli_services(home) as svc:
        if svc.provider_repo.get_by_name(name) is not None:
            raise OctopError(ErrorCode.PROVIDER_NAME_TAKEN, f"provider {name!r} already exists")
        pid = svc.provider_repo.create(
            name=name,
            kind=kind,
            base_url=base_url,
            api_key=api_key,
            extra_json=extra_json,
            models_json=models_json,
        )
        row = svc.provider_repo.get(pid)
        assert row is not None
        return _provider_row_to_dict(row)


def delete_provider_offline(provider_id: int, *, home: Path | None = None) -> None:
    with open_cli_services(home) as svc:
        row = svc.provider_repo.get(provider_id)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "provider not found")
        if is_local_runtime_provider(
            row.name,
            provider_api_key=row.api_key,
            provider_base_url=row.base_url,
        ):
            raise OctopError(
                ErrorCode.PROVIDER_LOCAL_PROTECTED,
                "local runtime providers cannot be deleted",
            )
        refs = collect_provider_references(
            agent_repo=svc.agent_repo,
            settings_repo=svc.settings_repo,
            thread_repo=svc.thread_repo,
            care_repo=svc.proactive_care_config_repo,
            provider_id=row.id,
            provider_name=row.name,
        )
        if refs:
            raise provider_in_use_error(refs, locale=DEFAULT_LOCALE)
        clear_preferred_models_for_provider(svc.user_repo, row.name)
        svc.provider_repo.delete(provider_id)


def load_provider_presets_offline() -> list[dict[str, Any]]:
    from octop.infra.agents.providers.presets import load_provider_presets

    return load_provider_presets()


def list_resolved_models_offline(*, home: Path | None = None) -> list[dict[str, Any]]:
    from octop.infra.agents.providers.resolved import list_resolved_models

    with open_cli_services(home) as svc:
        return list_resolved_models(svc.provider_repo.list_all())


def get_active_model_offline(*, home: Path | None = None) -> dict[str, str]:
    with open_cli_services(home) as svc:
        name, model = svc.settings_repo.get_active_model()
        return {"provider_name": name, "model": model}


def set_active_model_offline(
    provider_name: str, model: str, *, home: Path | None = None
) -> dict[str, str]:
    with open_cli_services(home) as svc:
        svc.settings_repo.set_active_model(provider_name, model)
        return {"provider_name": provider_name, "model": model}


# ── Channels ─────────────────────────────────────────────────────────────────


def list_channels_offline(agent_id: str, *, home: Path | None = None) -> list[dict[str, Any]]:
    with open_cli_services(home) as svc:
        return [_channel_row_to_dict(r) for r in svc.channel_repo.list_by_agent(agent_id)]


def get_channel_offline(
    agent_id: str, channel_id: str, *, home: Path | None = None
) -> dict[str, Any]:
    with open_cli_services(home) as svc:
        row = svc.channel_repo.get(channel_id)
        if row is None or row.agent_id != agent_id:
            raise OctopError(ErrorCode.NOT_FOUND, f"channel {channel_id!r} not found")
        return _channel_row_to_dict(row)


def create_channel_offline(
    *,
    agent_id: str,
    user_id: int,
    kind: str,
    name: str,
    config: dict[str, Any],
    enabled: bool = True,
    home: Path | None = None,
) -> dict[str, Any]:
    channel_id = new_ulid()
    with open_cli_services(home) as svc:
        if svc.agent_repo.get(agent_id) is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        if svc.channel_repo.get_by_agent_and_name(agent_id, name):
            raise OctopError(ErrorCode.CHANNEL_NAME_TAKEN, f"channel name {name!r} already in use")
        svc.channel_repo.create(
            channel_id=channel_id,
            agent_id=agent_id,
            user_id=user_id,
            kind=kind,
            name=name,
            config_json=json.dumps(config),
            enabled=enabled,
        )
        row = svc.channel_repo.get(channel_id)
        assert row is not None
        svc.session_repo.assign_dm_channel(
            agent_id=row.agent_id,
            channel_type=row.kind,
            channel_id=row.channel_id,
        )
        return _channel_row_to_dict(row)


def patch_channel_offline(
    agent_id: str,
    channel_id: str,
    *,
    name: str | None = None,
    config: dict[str, Any] | None = None,
    enabled: bool | None = None,
    home: Path | None = None,
) -> dict[str, Any]:
    with open_cli_services(home) as svc:
        row = svc.channel_repo.get(channel_id)
        if row is None or row.agent_id != agent_id:
            raise OctopError(ErrorCode.NOT_FOUND, f"channel {channel_id!r} not found")
        if name and name != row.name and svc.channel_repo.get_by_agent_and_name(agent_id, name):
            raise OctopError(ErrorCode.CHANNEL_NAME_TAKEN, f"channel name {name!r} already in use")
        merged_config: str | None = None
        if config is not None:
            try:
                stored_config = json.loads(row.config_json or "{}")
            except json.JSONDecodeError:
                stored_config = {}
            if not isinstance(stored_config, dict):
                stored_config = {}
            merged_config = json.dumps(_merge_config(stored_config, config))
        svc.channel_repo.update(
            channel_id,
            name=name,
            config_json=merged_config,
            enabled=enabled,
        )
        updated = svc.channel_repo.get(channel_id)
        assert updated is not None
        svc.session_repo.assign_dm_channel(
            agent_id=updated.agent_id,
            channel_type=updated.kind,
            channel_id=updated.channel_id,
        )
        return _channel_row_to_dict(updated)


def delete_channel_offline(agent_id: str, channel_id: str, *, home: Path | None = None) -> None:
    with open_cli_services(home) as svc:
        row = svc.channel_repo.get(channel_id)
        if row is None or row.agent_id != agent_id:
            raise OctopError(ErrorCode.NOT_FOUND, f"channel {channel_id!r} not found")
        svc.channel_repo.delete(channel_id)
        svc.session_repo.clear_dm_channel(
            agent_id=row.agent_id,
            channel_type=row.kind,
            channel_id=row.channel_id,
        )


# ── Threads ──────────────────────────────────────────────────────────────────


def create_thread_offline(
    *,
    agent_id: str,
    user_id: int,
    home: Path | None = None,
) -> dict[str, Any]:
    session_key = ThreadRegistry.dashboard_key(agent_id=agent_id, user_id=user_id)
    with open_cli_services(home) as svc:
        registry = ThreadRegistry(
            session_repo=svc.session_repo,
            thread_repo=svc.thread_repo,
        )
        tid = asyncio.run(
            registry.get_or_create_by_key(
                session_key=session_key,
                agent_id=agent_id,
                user_id=user_id,
                channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
            )
        )
        row = registry.get_thread(tid)
        assert row is not None
        return {
            "thread_id": row.thread_id,
            "title": row.title,
            "session_key": session_key,
            "is_active": True,
        }


def update_thread_offline(
    agent_id: str,
    thread_id: str,
    *,
    title: str | None = None,
    pinned: bool | None = None,
    home: Path | None = None,
) -> dict[str, Any]:
    with open_cli_services(home) as svc:
        row = svc.thread_repo.get(thread_id)
        if row is None or row.agent_id != agent_id:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"thread {thread_id!r} not found")
        if title is not None:
            svc.thread_repo.update_title(thread_id, title)
        if pinned is not None:
            svc.thread_repo.set_pinned(thread_id, pinned)
        updated = svc.thread_repo.get(thread_id)
        assert updated is not None
        return {
            "thread_id": updated.thread_id,
            "title": updated.title,
            "pinned": updated.pinned,
        }


def delete_thread_offline(agent_id: str, thread_id: str, *, home: Path | None = None) -> None:
    from octop.infra.agents.memory.thread_cleanup import (
        agent_config_from_row,
        delete_thread_from_agent_stores,
        workspace_for_agent_row,
    )

    with open_cli_services(home) as svc:
        row = svc.thread_repo.get(thread_id)
        if row is None or row.agent_id != agent_id:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"thread {thread_id!r} not found")
        agent = svc.agent_repo.get(agent_id)
        if agent is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        cfg = agent_config_from_row(agent)
        workspace = workspace_for_agent_row(agent, paths=svc.paths)
        delete_thread_from_agent_stores(
            agent_id=agent_id,
            thread_id=thread_id,
            cfg=cfg,
            octop_config=svc.config,
            workspace_dir=workspace,
            paths=svc.paths,
        )
        try:
            svc.trajectory_event_repo.delete_for_thread(thread_id)
        except Exception:
            logger.exception("trajectory cascade delete failed thread=%s", thread_id)
        registry = ThreadRegistry(
            session_repo=svc.session_repo,
            thread_repo=svc.thread_repo,
        )
        registry.delete_thread(thread_id)
