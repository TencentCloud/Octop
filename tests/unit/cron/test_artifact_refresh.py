"""A scheduled update may replace rows, never a saved layout or form."""

import json
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock

import pytest

from octop.infra.cron.delivery import CronDeliveryCommand
from octop.infra.cron.refresh import begin_refresh, finish_refresh, refreshed_source
from octop.infra.cron.session_target import pinned_thread_id
from octop.infra.errors import OctopError
from octop.infra.gateway.threads import ThreadRegistry


def source(rows: Any, note: str = "draft") -> str:
    return json.dumps(
        {
            "version": "1.0",
            "createSurface": {
                "surfaceId": "weekly",
                "catalogId": "urn:octop:ui:1",
                "components": [
                    {
                        "id": "root",
                        "component": "Table",
                        "rows": {"path": "/series"},
                        "columns": ["day", "count"],
                    }
                ],
                "dataModel": {"note": note, "series": rows},
            },
        }
    )


def reply(rows: Any) -> str:
    return "```a2ui\n" + source(rows, "replace me") + "\n```"


def test_refresh_updates_only_declared_rows() -> None:
    old = source([{"day": "Mon", "count": 1}])
    rows = [{"day": "Tue", "count": 2}]
    assert json.loads(refreshed_source(old, reply(rows))) == json.loads(source(rows))
    assert refreshed_source(old, reply([{"day": "Mon", "count": 1}])) == old
    with pytest.raises(ValueError, match="No refreshable rows"):
        refreshed_source(old.replace('"Table"', '"TextField"'), reply(rows))
    for bad in [
        reply([]),
        reply([{"wrong": 4}]),
        reply([{"day": "Fri", "count": []}]),
        reply(rows).replace("weekly", "other"),
        "```octop-artifact\n<div/>\n```",
    ]:
        with pytest.raises(ValueError):
            refreshed_source(old, bad)


async def test_refresh_rechecks_ownership_revision_and_policy() -> None:
    command = CronDeliveryCommand(
        cron_id="job",
        cron_name="daily",
        user_id=2,
        agent_id="a",
        session_key="artifact:work:t",
        task_type="agent",
        prompt="Update",
        fresh_thread=False,
        model=None,
        mcp_servers=(),
    )
    assert pinned_thread_id(command.session_key) == "t"
    repos = Mock()
    item = {
        "artifact_id": "work",
        "thread_id": "t",
        "agent_id": "a",
        "archived": False,
        "kind": "a2ui",
        "revision": 1,
        "versions": [source([{"day": "Mon", "count": 1}])],
        "title": "week",
        "favorite": True,
    }
    repos.artifact_repo.get.return_value = item
    row = SimpleNamespace(
        user_id=2, agent_id="a", contributed=False, channel_type=ThreadRegistry.CHANNEL_DASHBOARD
    )
    repos.thread_repo.get.return_value = row
    before = await begin_refresh(repos, command)
    result = reply([{"day": "Fri", "count": 7}])
    repos.artifact_repo.get.return_value = {**item, "revision": 2}
    with pytest.raises(OctopError):
        await finish_refresh(repos, command, before, result)
    repos.artifact_repo.get.return_value = item
    row.user_id = 3
    with pytest.raises(OctopError):
        await finish_refresh(repos, command, before, result)
    row.user_id = 2
    row.contributed = True
    with pytest.raises(OctopError):
        await begin_refresh(repos, command)
    row.contributed = False
    repos.artifact_repo.replace.assert_not_called()
    repos.artifact_repo.replace.return_value = False
    with pytest.raises(OctopError):
        await finish_refresh(repos, command, before, result)
    args = repos.artifact_repo.replace.call_args.args
    assert args[:6] == (2, "work", 1, "week", True, False)
    assert len(args[6]) == 2 and args[6][0] == item["versions"][0]
