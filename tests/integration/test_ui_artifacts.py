from pathlib import Path

from tests.support.app import octop_client
from tests.support.auth import (
    auth_header,
    bootstrap_admin,
    create_agent,
    create_user,
    seed_openai_provider,
)


async def test_private_library(tmp_octop_home: Path) -> None:
    async with octop_client(tmp_octop_home) as (c, _):
        await bootstrap_admin(c, tmp_octop_home)
        me = await auth_header(c)
        other = await create_user(c, me, username="reader")
        await seed_openai_provider(c, me)
        aid = await create_agent(c, me)
        tid = (await c.post(f"/api/agents/{aid}/threads", headers=me)).json()["thread_id"]
        url = "/api/ui-artifacts"
        payload = {
            "agent_id": aid,
            "thread_id": tid,
            "title": "Plan",
            "source": "<p>Draft</p>",
            "kind": "artifact",
        }
        assert (await c.post(url, json=payload)).status_code == 401
        assert (await c.post(url, headers=other, json=payload)).status_code in (403, 404)
        assert (
            await c.post(url, headers=me, json={**payload, "thread_id": "missing"})
        ).status_code == 404
        assert (
            await c.post(url, headers=me, json={**payload, "source": "x" * 262145})
        ).status_code == 422
        created = await c.post(url, headers=me, json=payload)
        assert created.status_code == 201, created.text
        key = url + "/" + created.json()["artifact_id"]
        assert (await c.get(url, headers=other)).json() == []
        assert "versions" not in (await c.get(url, headers=me)).json()[0]
        assert (await c.get(key, headers=other)).status_code == 404
        assert (
            await c.patch(key, headers=other, json={"revision": 1, "favorite": True})
        ).status_code == 404
        assert (await c.delete(key + "?revision=1", headers=other)).status_code == 404
        for i in range(1, 13):
            r = await c.patch(
                key, headers=me, json={"revision": i, "source": str(i), "favorite": True}
            )
            assert r.status_code == 200
        saved = (await c.get(key, headers=me)).json()
        assert saved["favorite"]
        assert saved["versions"] == [payload["source"], *[str(i) for i in range(3, 13)]]
        assert (
            await c.patch(key, headers=me, json={"revision": 2, "title": "Old"})
        ).status_code == 409
        assert (await c.delete(key + "?revision=1", headers=me)).status_code == 409
        assert (await c.delete(key + "?revision=13", headers=me)).status_code == 204
        assert (await c.get(key, headers=me)).status_code == 404
