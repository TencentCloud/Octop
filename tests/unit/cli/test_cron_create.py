"""Offline cron create: latest channel vs a pinned historical thread."""

from __future__ import annotations

from pathlib import Path

from octop.cli.support.db import open_cli_services
from octop.cli.support.offline_ops import create_cron_offline
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.utils.ulid import new_ulid


def test_create_cron_offline_pins_history_thread(tmp_path: Path) -> None:
    aid = new_ulid()
    with open_cli_services(tmp_path) as svc:
        uid = svc.user_repo.create(username="u", password_hash="h", role="user")
        svc.agent_repo.create(agent_id=aid, user_id=uid, name="bot")
        session_key = ThreadRegistry.dashboard_key(agent_id=aid, user_id=uid)
        svc.thread_repo.insert(
            thread_id="thr_hist",
            agent_id=aid,
            user_id=uid,
            channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
            session_key=session_key,
            title="old chat",
            last_active=10,
        )
        svc.session_repo.upsert(
            session_key=session_key,
            agent_id=aid,
            user_id=uid,
            channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
            chat_type=ThreadRegistry.CHAT_TYPE_DM,
            thread_id="thr_hist",
        )

    row = create_cron_offline(
        agent_id=aid,
        user_id=uid,
        trigger="interval:60",
        prompt="ping",
        thread_id="thr_hist",
        home=tmp_path,
    )
    assert row["session_key"] == "thread:thr_hist"


def test_create_cron_offline_defaults_to_dashboard_channel(tmp_path: Path) -> None:
    aid = new_ulid()
    with open_cli_services(tmp_path) as svc:
        uid = svc.user_repo.create(username="u", password_hash="h", role="user")
        svc.agent_repo.create(agent_id=aid, user_id=uid, name="bot")

    row = create_cron_offline(
        agent_id=aid,
        user_id=uid,
        trigger="interval:60",
        prompt="ping",
        home=tmp_path,
    )
    assert row["session_key"] == ThreadRegistry.dashboard_key(agent_id=aid, user_id=uid)


def test_create_cron_offline_rejects_script_when_backend_or_policy_disallows(
    tmp_path: Path,
) -> None:
    import pytest

    from octop.infra.errors import ErrorCode, OctopError
    from octop.infra.users.resource_policy import POLICY_ALLOWED_BACKEND_TYPES

    fs_aid = new_ulid()
    shell_aid = new_ulid()
    with open_cli_services(tmp_path) as svc:
        uid = svc.user_repo.create(username="u", password_hash="h", role="user")
        svc.user_policy_repo.set(uid, POLICY_ALLOWED_BACKEND_TYPES, "filesystem")
        svc.agent_repo.create(
            agent_id=fs_aid,
            user_id=uid,
            name="fs-bot",
            config_json='{"backend":{"type":"filesystem","virtual_mode":true}}',
        )
        svc.agent_repo.create(agent_id=shell_aid, user_id=uid, name="shell-bot")

    with pytest.raises(OctopError) as fs_exc:
        create_cron_offline(
            agent_id=fs_aid,
            user_id=uid,
            trigger="interval:60",
            prompt="id",
            task_type="script",
            script_lang="bash",
            script_source="inline",
            home=tmp_path,
        )
    assert fs_exc.value.code == ErrorCode.CRON_SCRIPT_BACKEND_UNSUPPORTED

    with pytest.raises(OctopError) as policy_exc:
        create_cron_offline(
            agent_id=shell_aid,
            user_id=uid,
            trigger="interval:60",
            prompt="print(1)",
            task_type="script",
            script_lang="python",
            script_source="inline",
            home=tmp_path,
        )
    assert policy_exc.value.code == ErrorCode.BACKEND_TYPE_NOT_ALLOWED
