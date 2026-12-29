"""Shared SQLite/PG setup for PR 3 search tests."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from tests.unit.search.fakes import TEXT, FakeSearchStore, FakeSearchWorker, message_json

from octop.infra.db.migrate import run_migrations
from octop.infra.db.repos.thread_messages import ThreadMessageInput
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.services import RepoBundle
from octop.infra.search.service import GlobalSearchService
from octop.infra.utils.paths import PathLayout


def make_services(pool: Any, home: Path) -> SimpleNamespace:
    repos = RepoBundle.from_pool(pool)
    return SimpleNamespace(repos=repos, paths=PathLayout(home), config=None, db=pool)


def seed_user_agent(repos: RepoBundle, *, username: str, role: str, agent_id: str) -> int:
    user_id = repos.user_repo.create(username=username, password_hash="h", role=role)
    repos.agent_repo.create(agent_id=agent_id, user_id=user_id, name=f"Agent {agent_id}")
    return user_id


def insert_thread(
    repos: RepoBundle,
    *,
    thread_id: str,
    agent_id: str,
    user_id: int,
    title: str | None,
    last_active: int,
    store: FakeSearchStore | None = None,
    contributed: bool = False,
) -> None:
    repos.thread_repo.insert(
        thread_id=thread_id,
        agent_id=agent_id,
        user_id=user_id,
        channel_type="dashboard",
        session_key=thread_id,
        title=title,
        last_active=last_active,
    )
    if store is not None and title:
        store.add(
            thread_id=thread_id,
            agent_id=agent_id,
            user_id=user_id,
            contributed=contributed,
            kind="title",
            source_key="title",
            msg_seq=None,
            generation=1,
            last_active=last_active,
            text=title,
        )


def add_message(
    repos: RepoBundle,
    store: FakeSearchStore,
    *,
    thread_id: str,
    agent_id: str,
    user_id: int,
    seq_text: str,
    last_active: int,
    message_id: str | None,
    contributed: bool = False,
    generation: int = 1,
) -> int:
    repos.thread_message_repo.append_if_ready(
        thread_id,
        [
            ThreadMessageInput(
                message_id,
                "human",
                message_json(seq_text, message_id=message_id),
                last_active,
            )
        ],
    )
    with repos.db.connect() as conn:
        row = conn.execute(
            "SELECT COALESCE(MAX(seq), 1) AS seq FROM thread_messages WHERE thread_id = ?",
            (thread_id,),
        ).fetchone()
    seq = int(row["seq"]) if row is not None else 1
    source = f"msg:{message_id}" if message_id else f"seq:{generation}:{seq}"
    store.add(
        thread_id=thread_id,
        agent_id=agent_id,
        user_id=user_id,
        contributed=contributed,
        kind="message",
        source_key=source,
        msg_seq=seq,
        generation=generation,
        last_active=last_active,
        text=seq_text,
    )
    return seq


def make_search(
    services: Any, worker: FakeSearchWorker, *, time_budget_s: float = 5.0
) -> GlobalSearchService:
    return GlobalSearchService(
        services=services,
        worker=worker,
        text_api=TEXT,
        time_budget_s=time_budget_s,
    )


def migrate(pool: Any) -> RepoBundle:
    run_migrations(pool)
    return RepoBundle.from_pool(pool)


def set_artifacts(repo: ThreadRepo, thread_id: str, artifacts: list[Any]) -> None:
    with repo._db.connect() as conn:  # noqa: SLF001
        conn.execute(
            "UPDATE threads SET artifacts = ? WHERE thread_id = ?",
            (json.dumps(artifacts, ensure_ascii=False), thread_id),
        )
