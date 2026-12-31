"""Unit tests for usage ledger retention and snapshot preservation (#3237)."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path

from openpyxl import load_workbook

from octop.api.common.usage_xlsx import build_usage_xlsx
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.usage import UsageRepo
from octop.infra.db.repos.users import UserRepo


def test_migration_027_preserves_usage_on_agent_and_user_delete(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "usage.db")
    run_migrations(pool)
    users = UserRepo(pool)
    agents = AgentRepo(pool)
    usage = UsageRepo(pool)

    with pool.connect() as conn:
        fks = conn.execute("PRAGMA foreign_key_list(usage_log)").fetchall()
    assert fks == []

    uid = users.create(username="alice", password_hash="hash", role="user")
    agents.create(agent_id="agt-del", user_id=uid, name="Deleted Expert")

    usage.record(
        agent_id="agt-del",
        user_id=uid,
        thread_id="t-keep",
        model="anthropic/claude-sonnet-4-6",
        input_tokens=1000,
        output_tokens=200,
        source="chat",
        agent_name="Deleted Expert",
        username="alice",
        ts=1_750_000_000,
    )

    # Delete both the agent and the user — usage_log MUST remain intact
    agents.delete("agt-del")
    users.delete(uid)
    assert agents.get("agt-del") is None
    assert users.get(uid) is None

    assert usage.has_agent_usage(user_id=uid, agent_id="agt-del")
    assert not usage.has_agent_usage(user_id=uid + 1, agent_id="agt-del")
    assert usage.agent_snapshots(
        user_id=uid, start=1_750_000_000, end=1_750_000_001, model=None
    ) == {"agt-del": "Deleted Expert"}
    assert usage.agent_snapshots(user_id=uid, start=0, end=1_750_000_000, model=None) == {}
    rows = usage.list_detail(user_id=uid, window="all")
    assert len(rows) == 1
    assert rows[0].agent_id == "agt-del"
    assert rows[0].agent_name == "Deleted Expert"
    assert rows[0].username == "alice"
    assert rows[0].total_tokens == 1200

    by_agent = usage.summary(window="all", granularity="by_agent")
    assert by_agent["buckets"][0]["key"] == "agt-del"
    assert by_agent["buckets"][0]["label"] == "Deleted Expert"

    by_user = usage.summary(window="all", granularity="by_user")
    assert by_user["buckets"][0]["key"] == str(uid)
    assert by_user["buckets"][0]["label"] == "alice"

    xlsx = build_usage_xlsx(
        rows=rows,
        by_day=usage.summary(window="all", granularity="by_day")["buckets"],
        by_agent=by_agent["buckets"],
        by_model=usage.summary(window="all", granularity="by_model")["buckets"],
        agent_names={},
        usernames={},
        timezone="UTC",
        locale="en",
    )
    wb = load_workbook(BytesIO(xlsx))
    detail = wb.worksheets[0]
    assert detail.cell(2, 3).value == "alice"
    assert detail.cell(2, 5).value == "Deleted Expert"
    pool.close()
