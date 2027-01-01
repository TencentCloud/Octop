"""Encrypted local task snapshots. Never replay an interrupted tool invocation."""

from __future__ import annotations

from typing import Any

from octop.infra.crypto.fernet import PURPOSE_CONNECTOR, decrypt_json, encrypt_json


def _read(repos: Any, row: Any) -> tuple[str | None, dict[str, Any]]:
    raw = repos.settings_repo.get(f"a2ajobs.{row.id}")
    identity = [row.user_id, row.agent_id, row.kind]
    if raw:
        data = decrypt_json(repos.secret_repo, PURPOSE_CONNECTOR, raw.encode("ascii"))
        if data.get("identity") == identity:
            return raw, data
    return raw, {"identity": identity, "snapshots": {}}


def snapshot(repos: Any, row: Any, slot: str, revision: str) -> dict[str, Any]:
    item = _read(repos, row)[1]["snapshots"].get(slot)
    return item["data"] if item and item["revision"] == revision else {}


def store(repos: Any, row: Any, slot: str, revision: str, value: dict[str, Any] | None) -> None:
    for _ in range(6):
        previous, data = _read(repos, row)
        if value is None:
            data["snapshots"].pop(slot, None)
        else:
            data["snapshots"][slot] = {"revision": revision, "data": value}
        sealed = encrypt_json(repos.secret_repo, PURPOSE_CONNECTOR, data).decode("ascii")
        if repos.settings_repo.compare_and_set(f"a2ajobs.{row.id}", previous, sealed):
            return
    raise RuntimeError("Concurrent task update")
