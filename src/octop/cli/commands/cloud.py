"""``octop cloud`` — bridge the Workbench cloud login and the local tccli file.

Why this exists
---------------
The Workbench keeps a per-user Tencent Cloud login (local files on SQLite,
the shared ``secrets`` table on PostgreSQL) while the ops expert's skill
drives ``tccli``
off ``~/.tccli/<profile>.credential``. Authorizing in one place used to leave
the other side stale — the user saw "I just authorized, why is it expired
again?". ``import-tccli`` closes the loop in the tccli → Octop direction
(the reverse direction is mirrored automatically whenever the Workbench
authorizes or renews).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import click

from octop.infra.errors import OctopError


@click.group()
def cloud() -> None:
    """Tencent Cloud credential helpers."""


def _first_admin_id() -> int | None:
    """First admin user id, so an unattended import (agent → Workbench) has an owner."""
    from octop.cli.support.db import open_cli_services

    try:
        with open_cli_services() as services:
            admins = [row for row in services.user_repo.list() if row.role == "admin"]
    except Exception:  # noqa: BLE001 - CLI fallback must not raise
        return None
    if not admins:
        return None
    return int(min(admins, key=lambda row: int(row.id)).id)


def _one_line(credential: Any) -> str:
    import time

    if not credential.has_expiry():
        return f"认证方式={credential.auth_mode}（长期有效）"
    remaining = int(credential.expires_at - time.time())
    hours, minutes = max(0, remaining // 3600), max(0, (remaining % 3600) // 60)
    return f"有效 {hours}小时{minutes}分钟（STS 到期 {time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(credential.expires_at))}）"


def _resolve_uid(as_user: str | None) -> int:
    from octop.cli.support.acting import resolve_cli_acting_user_id

    try:
        acting = resolve_cli_acting_user_id(None, as_user)
    except OctopError as exc:
        if as_user is not None:
            raise SystemExit(f"error: {exc}") from exc
        fallback = _first_admin_id()
        if fallback is None:
            raise SystemExit(f"error: {exc}") from exc
        return fallback
    return acting


@cloud.command("import-tccli")
@click.option(
    "--profile",
    default=None,
    help="tccli profile. Defaults to octop-<id> for the acting user.",
)
@click.option("--user", "as_user", default=None, help="Import for another user (admin only).")
@click.option(
    "--json", "as_json", is_flag=True, default=False, help="Print machine-readable status."
)
@click.option("--quiet", is_flag=True, default=False, help="Only print errors.")
def import_tccli(profile: str | None, as_user: str | None, as_json: bool, quiet: bool) -> None:
    """Import ``~/.tccli/<profile>.credential`` into the Octop cloud store.

    Run right after an interactive tccli/OAuth login so the Workbench console
    (and every other surface) shares the same credential, with no second scan.
    """
    import time

    from octop.cli.support.acting import resolve_cli_acting_user_id
    from octop.cli.support.db import open_cli_services
    from octop.infra.cloud.tencent import (
        CRED_REFRESH_SAFE_S,
        CloudError,
        credential_from_tccli,
        open_cloud_credential_store,
        refresh_credential,
        tccli_profile_for_user,
        tccli_profile_owner,
    )
    from octop.infra.utils.paths import PathLayout

    try:
        acting = resolve_cli_acting_user_id(None, as_user)
    except OctopError as exc:
        acting = None
        acting_error: OctopError | None = exc
    else:
        acting_error = None

    owner = tccli_profile_owner(profile)
    if as_user is not None:
        if acting is None:
            raise SystemExit(f"error: {acting_error}") from acting_error
        uid = acting
    elif owner is not None:
        uid = owner
    elif acting is not None:
        uid = acting
    else:
        fallback = _first_admin_id()
        if fallback is None:
            raise SystemExit(f"error: {acting_error}") from acting_error
        uid = fallback
    expected = tccli_profile_for_user(uid)
    if profile and profile != expected:
        raise SystemExit("error: tccli profile does not belong to this user")
    profile = expected

    path = Path.home() / ".tccli" / f"{profile}.credential"
    if not path.is_file():
        raise SystemExit(f"error: tccli 凭证不存在: {path}")

    try:
        credential = credential_from_tccli(path)
    except CloudError as exc:
        raise SystemExit(f"error: {exc}") from exc

    refreshed = False
    if credential.remaining() <= CRED_REFRESH_SAFE_S and credential.can_refresh():
        try:
            credential = refresh_credential(credential)
            refreshed = True
        except CloudError as exc:
            raise SystemExit(f"error: 本机凭证已失效: {exc}") from exc

    paths = PathLayout.from_env()
    with open_cli_services() as services:
        try:
            store = open_cloud_credential_store(
                paths.root,
                services.config,
                services.repos.secret_repo,
            )
        except OctopError as exc:
            raise click.ClickException(exc.message) from exc
        store.save(uid, credential)
        owner_row = services.user_repo.get(uid)
        services.audit_repo.user_event(
            owner_row.username if owner_row is not None and owner_row.username else str(uid),
            "cloud.import_tccli",
            target=f"user:{uid}",
            payload=f"{profile}.credential",
        )

    payload = {
        "user_id": uid,
        "profile": profile,
        "auth_mode": credential.auth_mode,
        "refreshed": refreshed,
        "expires_at": credential.expires_at if credential.has_expiry() else None,
        "remaining_seconds": (
            int(credential.expires_at - time.time()) if credential.has_expiry() else None
        ),
        "can_refresh": credential.can_refresh(),
    }
    if as_json:
        click.echo(json.dumps(payload, ensure_ascii=False))
    elif not quiet:
        click.echo(f"✅ 已导入 user={uid} profile={profile}，{_one_line(credential)}")
        if refreshed:
            click.echo("   （导入前已自动续期一次）")


@cloud.command("status")
@click.option("--user", "as_user", default=None, help="Inspect another user (admin only).")
@click.option("--json", "as_json", is_flag=True, default=False, help="Print JSON output.")
def cloud_status(as_user: str | None, as_json: bool) -> None:
    """Show the acting user's Tencent Cloud / CAM credential status."""
    from octop.cli.support.db import open_cli_services
    from octop.infra.cloud.auth import open_cloud_credential_store, status_payload_for
    from octop.infra.utils.paths import PathLayout

    uid = _resolve_uid(as_user)
    paths = PathLayout.from_env()
    with open_cli_services() as services:
        store = open_cloud_credential_store(
            paths.root,
            services.config,
            services.repos.secret_repo,
        )
        cred = store.load(uid)
    payload = {"user_id": uid, **status_payload_for(cred)}
    if as_json:
        click.echo(json.dumps(payload, ensure_ascii=False))
        return
    if cred is None:
        click.echo(f"user={uid}: 尚未绑定腾讯云或 CAM 凭证")
        return
    uin = cred.identity.account_id if cred.identity is not None else "-"
    id_type = cred.identity.identity_type if cred.identity is not None else "-"
    click.echo(f"user={uid} mode={cred.auth_mode} uin={uin} type={id_type} {_one_line(cred)}")


@cloud.command("logout")
@click.option("--user", "as_user", default=None, help="Clear for another user (admin only).")
@click.option("--json", "as_json", is_flag=True, default=False, help="Print JSON output.")
def cloud_logout(as_user: str | None, as_json: bool) -> None:
    """Clear the acting user's stored Tencent Cloud / CAM credential and tccli mirror."""
    from octop.cli.support.db import open_cli_services
    from octop.infra.cloud.auth import open_cloud_credential_store, remove_tccli_mirror
    from octop.infra.utils.paths import PathLayout

    uid = _resolve_uid(as_user)
    paths = PathLayout.from_env()
    with open_cli_services() as services:
        store = open_cloud_credential_store(
            paths.root,
            services.config,
            services.repos.secret_repo,
        )
        cleared = store.clear(uid)
    removed_tccli = remove_tccli_mirror(uid=uid)
    payload = {"user_id": uid, "cleared": cleared, "tccli_removed": removed_tccli}
    if as_json:
        click.echo(json.dumps(payload, ensure_ascii=False))
    else:
        click.echo(
            f"已清理 user={uid} 腾讯云凭证 (cleared={cleared}, tccli_removed={removed_tccli})"
        )
