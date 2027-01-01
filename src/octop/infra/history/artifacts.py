"""Private artifact copies survive deletion of their originating thread."""

from typing import Any

from octop.infra.db.services import SharedServices
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.threads import ThreadRegistry


def list_owned(services: SharedServices, user_id: int) -> list[dict[str, Any]]:
    return services.artifact_repo.list_owned(user_id)


def owned(services: SharedServices, user_id: int, key: str) -> dict[str, Any]:
    item = services.artifact_repo.get(user_id, key)
    if not item:
        raise OctopError(ErrorCode.NOT_FOUND, "Artifact not found")
    if item["kind"] == "a2ui" and not item["archived"]:
        row = services.thread_repo.get(item["thread_id"])
        item["can_refresh"] = bool(
            row
            and row.user_id == user_id
            and row.agent_id == item["agent_id"]
            and row.channel_type == ThreadRegistry.CHANNEL_DASHBOARD
            and not row.contributed
        )
    return item


def save(
    services: SharedServices,
    user_id: int,
    agent_id: str,
    thread_id: str,
    title: str,
    kind: str,
    source: str,
) -> dict[str, Any]:
    row = services.thread_repo.get(thread_id)
    if (
        not row
        or row.user_id != user_id
        or row.agent_id != agent_id
        or (
            row.channel_type != ThreadRegistry.CHANNEL_DASHBOARD
            and not (
                row.channel_type in {"feishu", "telegram", "qq", "weixin"}
                and row.session_key.startswith(f"{agent_id}:{row.channel_type}:")
                and row.session_key.endswith(":dm")
            )
        )
    ):
        raise OctopError(ErrorCode.NOT_FOUND, "Thread not found")
    key = services.artifact_repo.create(user_id, agent_id, thread_id, title, kind, source)
    return owned(services, user_id, key)


def update(
    services: SharedServices,
    user_id: int,
    key: str,
    revision: int,
    title: str | None,
    favorite: bool | None,
    archived: bool | None,
    source: str | None,
) -> dict[str, Any]:
    item = owned(services, user_id, key)
    versions = item["versions"]
    if source is not None and source != versions[-1]:
        versions = [versions[0], *versions[1:][-9:], source]
    if not services.artifact_repo.replace(
        user_id,
        key,
        revision,
        title or item["title"],
        item["favorite"] if favorite is None else favorite,
        item["archived"] if archived is None else archived,
        versions,
    ):
        raise OctopError(ErrorCode.ARTIFACT_CONFLICT, "Stale revision")
    return owned(services, user_id, key)


def delete(services: SharedServices, user_id: int, key: str, revision: int) -> None:
    owned(services, user_id, key)
    if not services.artifact_repo.delete(user_id, key, revision):
        raise OctopError(ErrorCode.ARTIFACT_CONFLICT, "Stale revision")
