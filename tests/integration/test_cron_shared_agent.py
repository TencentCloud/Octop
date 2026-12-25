"""Personal automation on a shared expert remains scoped to the job owner."""

from __future__ import annotations

import pytest

from octop.infra.errors import ErrorCode, OctopError
from tests.support.auth import create_agent, create_user, resolve_user_id, seed_openai_provider


@pytest.fixture
async def shared_expert(env):
    client, server, admin = env
    await seed_openai_provider(client, admin)
    expert = await create_agent(client, admin, name="shared-cron-expert")
    first = await create_user(client, admin, username="first_cron_user")
    second = await create_user(client, admin, username="second_cron_user")
    updated = await client.patch(f"/api/agents/{expert}", headers=admin, json={"is_shared": True})
    assert updated.status_code == 200, updated.text
    return client, server, admin, first, second, expert


def job_body(**overrides):
    return {
        "name": "Morning brief",
        "trigger": "interval:3600",
        "prompt": "Summarize today's calendar",
        "task_type": "agent",
        **overrides,
    }


async def test_shared_cron_crud_and_history_are_personal(shared_expert) -> None:
    client, server, admin, first, second, expert = shared_expert
    base = f"/api/agents/{expert}/cron"
    created_ids = []
    for auth in (admin, first, second):
        response = await client.post(base, headers=auth, json=job_body(enabled=False))
        assert response.status_code == 201, response.text
        created_ids.append(response.json()["id"])

    for auth, own_id in zip((admin, first, second), created_ids, strict=True):
        response = await client.get(base, headers=auth)
        assert response.status_code == 200, response.text
        assert [row["id"] for row in response.json()] == [own_id]

    first_id = created_ids[1]
    first_path = f"{base}/{first_id}"
    row = server.services.cron_repo.get(first_id)
    assert row.user_id == await resolve_user_id(client, admin, "first_cron_user")
    assert (await client.get(first_path, headers=first)).status_code == 200
    response = await client.patch(first_path, headers=first, json={"name": "My new title"})
    assert response.status_code == 200, response.text
    assert response.json()["name"] == "My new title"
    assert (await client.get(f"{first_path}/runs", headers=first)).status_code == 200

    status = await client.get(f"/api/agents/{expert}/status", headers=admin)
    assert status.status_code == 200, status.text
    assert [job["id"] for job in status.json()["cron_jobs"]] == [created_ids[0]]

    for other in (admin, second):
        for method, suffix, payload in (
            ("GET", "", None),
            ("GET", "/runs", None),
            ("PATCH", "", {"name": "changed by another user"}),
            ("POST", "/run-now", None),
            ("DELETE", "", None),
        ):
            response = await client.request(
                method, first_path + suffix, headers=other, json=payload
            )
            assert response.status_code == 403, response.text

    other_expert = await create_agent(client, first, name="personal-cron-expert")
    response = await client.get(f"/api/agents/{other_expert}/cron/{first_id}", headers=first)
    assert response.status_code == 404, response.text
    assert (await client.delete(first_path, headers=first)).status_code == 204


async def test_share_group_visibility_and_run_revocation(shared_expert) -> None:
    client, server, admin, first, second, expert = shared_expert
    base = f"/api/agents/{expert}"
    group_response = await client.post(
        "/api/user-groups", headers=admin, json={"name": "Cron users"}
    )
    assert group_response.status_code == 201, group_response.text
    group_id = group_response.json()["user_group_id"]
    first_user_id = await resolve_user_id(client, admin, "first_cron_user")
    response = await client.put(
        f"/api/user-groups/{group_id}/members", headers=admin, json={"user_ids": [first_user_id]}
    )
    assert response.status_code == 200, response.text
    response = await client.patch(
        base, headers=admin, json={"visibility": "groups", "group_ids": [group_id]}
    )
    assert response.status_code == 200, response.text
    denied = await client.post(f"{base}/cron", headers=second, json=job_body())
    assert denied.status_code == 403, denied.text

    response = await client.post(f"{base}/cron", headers=first, json=job_body(fresh_thread=True))
    assert response.status_code == 201, response.text
    cron_id = response.json()["id"]
    runtime = server.app_runtime
    harness = runtime.agent_registry.get_agent(expert)
    harness.chunks = [{"type": "token", "content": "Scheduled summary."}]
    for _ in range(2):
        await runtime.cron_manager.run_now(cron_id, wait=True)

    runs = await client.get(f"{base}/cron/{cron_id}/runs", headers=first)
    assert runs.status_code == 200, runs.text
    run_threads = {run["thread_id"] for run in runs.json()["items"]}
    assert len(run_threads) == 2
    for thread_id in run_threads:
        thread = runtime.gateway.thread_registry.get_thread(thread_id)
        assert thread.user_id == first_user_id
        assert thread.agent_id == expert

    response = await client.put(
        f"/api/user-groups/{group_id}/members", headers=admin, json={"user_ids": []}
    )
    assert response.status_code == 200, response.text
    with pytest.raises(OctopError) as denied_run:
        await runtime.cron_manager.run_now(cron_id, wait=True)
    assert denied_run.value.code == ErrorCode.FORBIDDEN
    await runtime.cron_manager._run_user_job(cron_id)
    assert server.services.cron_repo.get(cron_id).last_status == "error"
    assert server.services.cron_run_repo.count_for_cron(cron_id) == 2


@pytest.mark.parametrize(
    "overrides",
    [
        {"task_type": "script", "prompt": "print(1)"},
        {"task_type": "text"},
        {"allow_all": True},
    ],
)
async def test_shared_cron_rejects_privileged_task_options(shared_expert, overrides) -> None:
    client, _server, _admin, first, _second, expert = shared_expert
    base = f"/api/agents/{expert}/cron"
    response = await client.post(base, headers=first, json=job_body(**overrides))
    assert response.status_code == 403, response.text

    response = await client.post(base, headers=first, json=job_body(enabled=False))
    assert response.status_code == 201, response.text
    cron_id = response.json()["id"]
    response = await client.patch(f"{base}/{cron_id}", headers=first, json=overrides)
    assert response.status_code == 403, response.text
