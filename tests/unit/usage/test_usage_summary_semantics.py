"""Unit tests for usage summary semantics, source filtering, and truncation (#3239, #3241, #3243)."""

from __future__ import annotations

from datetime import datetime
from io import BytesIO
from pathlib import Path
from zoneinfo import ZoneInfo

from openpyxl import load_workbook

from octop.api.common.usage_xlsx import build_usage_xlsx
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.usage import UsageRepo
from octop.infra.db.repos.users import UserRepo


def test_summary_semantics_source_filters_and_unbounded_days(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "usage.db")
    run_migrations(pool)
    users = UserRepo(pool)
    agents = AgentRepo(pool)
    usage = UsageRepo(pool)

    uid = users.create(username="bob", password_hash="hash", role="user")
    agents.create(agent_id="a1", user_id=uid, name="Alpha")

    tz = ZoneInfo("Asia/Shanghai")
    base_ts = int(datetime(2026, 1, 1, 12, 0, tzinfo=tz).timestamp())

    # Insert 120 distinct days so > 100 days are never silently truncated (#3243)
    for i in range(120):
        usage.record(
            agent_id="a1",
            user_id=uid,
            thread_id=f"t-{i}",
            model="anthropic/claude-sonnet-4-6",
            input_tokens=100,
            output_tokens=50,
            source="chat" if i < 100 else "memory_extract",
            ts=base_ts + i * 86400,
        )

    all_day = usage.summary(
        user_id=uid, window="all", granularity="by_day", timezone="Asia/Shanghai"
    )
    assert all_day["truncated"] is False
    assert all_day["total_buckets"] == 120
    assert len(all_day["buckets"]) == 120
    assert all_day["ledger_rows"] == 120
    assert all_day["chat_turns"] == 100
    assert all_day["turns"] == 100
    assert all_day["avg_per_turn"] == 150

    bg = usage.summary(user_id=uid, window="all", source="background", granularity="by_source")
    assert bg["ledger_rows"] == 20
    assert bg["chat_turns"] == 0
    assert bg["turns"] == 20
    assert bg["buckets"][0]["key"] == "memory_extract"

    capped = usage.summary(user_id=uid, window="all", granularity="by_source", max_buckets=1)
    assert capped["truncated"] is True
    assert capped["total_buckets"] == 2
    assert len(capped["buckets"]) == 1

    # Verify Excel export appends truncation notice when total_detail_rows > len(rows) (#3241)
    rows = usage.list_detail(user_id=uid, window="all", limit=5)
    assert len(rows) == 5
    assert usage.count_detail(user_id=uid, window="all") == 120
    xlsx = build_usage_xlsx(
        rows=rows,
        by_day=all_day["buckets"],
        by_agent=usage.summary(user_id=uid, window="all", granularity="by_agent")["buckets"],
        by_model=usage.summary(user_id=uid, window="all", granularity="by_model")["buckets"],
        agent_names={"a1": "Alpha"},
        usernames={uid: "bob"},
        timezone="Asia/Shanghai",
        locale="en",
        total_detail_rows=120,
    )
    wb = load_workbook(BytesIO(xlsx))
    detail = wb.worksheets[0]
    texts = [str(detail.cell(r, 1).value or "") for r in range(1, detail.max_row + 1)]
    assert any("5" in t and "120" in t for t in texts)
    pool.close()
