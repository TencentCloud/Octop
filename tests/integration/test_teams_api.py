"""Team HTTP API."""

from __future__ import annotations

from pathlib import Path

import pytest

from tests.support.auth import create_user, resolve_user_id

_LEAD = "/experts/avatars/team-1.svg"
_CIRCLE = "/experts/avatars/team-2.svg"


@pytest.fixture
async def env(env_with_provider):
    yield env_with_provider


async def _expert(c, auth, name: str) -> str:
    created = await c.post("/api/agents", headers=auth, json={"name": name})
    assert created.status_code == 201, created.text
    return created.json()["agent_id"]


async def test_patch_team_icon_url_persists_sample_portrait(env):
    c, _, auth = env
    alpha = await _expert(c, auth, "alpha")
    beta = await _expert(c, auth, "beta")
    created = await c.post(
        "/api/teams",
        headers=auth,
        json={
            "name": "squad",
            "member_ids": [alpha, beta],
            "icon_url": _LEAD,
        },
    )
    assert created.status_code == 200, created.text
    team_id = created.json()["agent_id"]
    assert created.json()["icon_url"] == _LEAD

    renamed = await c.patch(
        f"/api/teams/{team_id}",
        headers=auth,
        json={"name": "squad renamed"},
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["name"] == "squad renamed"
    assert renamed.json()["icon_url"] == _LEAD

    patched = await c.patch(
        f"/api/teams/{team_id}",
        headers=auth,
        json={"icon_url": _CIRCLE},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["icon_url"] == _CIRCLE

    listed = await c.get("/api/agents", headers=auth)
    assert listed.status_code == 200, listed.text
    row = next(item for item in listed.json() if item["agent_id"] == team_id)
    assert row["icon_url"] == _CIRCLE


async def test_team_workspace_dir_on_host_root(
    env, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    c, srv, auth = env
    assert srv.app_runtime is not None
    home = srv.app_runtime.agent_registry.paths.root
    alpha = await _expert(c, auth, "alpha-ws")
    beta = await _expert(c, auth, "beta-ws")

    # Without workspace_root_dir policy, requested workspace_dir is ignored.
    ignored = tmp_path / "team-ignored-ws"
    unassigned = await c.post(
        "/api/teams",
        headers=auth,
        json={
            "name": "squad-no-policy",
            "member_ids": [alpha, beta],
            "config": {
                "backend": {"type": "filesystem", "virtual_mode": True, "root_dir": "/"},
                "workspace_dir": str(ignored),
            },
        },
    )
    assert unassigned.status_code == 200, unassigned.text
    unassigned_id = unassigned.json()["agent_id"]
    unassigned_detail = (await c.get(f"/api/agents/{unassigned_id}", headers=auth)).json()
    assert unassigned_detail["config"]["workspace_dir"] == str(
        (home / "agents" / unassigned_id).resolve()
    )
    assert not ignored.exists()

    # With workspace_root_dir policy set, a chosen workspace_dir inside the root is kept and pinned.
    me = (await c.get("/api/auth/me", headers=auth)).json()
    set_root = await c.patch(
        f"/api/users/{me['id']}",
        headers=auth,
        json={"workspace_root_dir": tmp_path.as_posix()},
    )
    assert set_root.status_code == 200, set_root.text

    picked = tmp_path / "team-picked-ws"
    created = await c.post(
        "/api/teams",
        headers=auth,
        json={
            "name": "squad-ws",
            "member_ids": [alpha, beta],
            "config": {
                "backend": {"type": "filesystem", "virtual_mode": True, "root_dir": "/"},
                "workspace_dir": str(picked),
            },
        },
    )
    assert created.status_code == 200, created.text
    team_id = created.json()["agent_id"]
    detail = (await c.get(f"/api/agents/{team_id}", headers=auth)).json()
    assert detail["config"]["workspace_dir"] == str(picked)
    assert picked.is_dir()

    patched = await c.patch(
        f"/api/teams/{team_id}",
        headers=auth,
        json={"name": "squad-ws", "config": {"workspace_dir": str(tmp_path / "team-moved-ws")}},
    )
    assert patched.status_code == 200, patched.text
    again = (await c.get(f"/api/agents/{team_id}", headers=auth)).json()
    assert again["config"]["workspace_dir"] == str(picked)


def _team_ids(payload: list[dict]) -> set[str]:
    return {item["agent_id"] for item in payload if item.get("kind") == "team"}


async def test_share_team_with_everyone_and_a_group(env):
    c, _, admin_auth = env
    owner_auth = await create_user(c, admin_auth, username="team_owner")
    peer_auth = await create_user(c, admin_auth, username="team_peer")
    outsider_auth = await create_user(c, admin_auth, username="team_out")
    alpha = await _expert(c, owner_auth, "alpha-share")
    beta = await _expert(c, owner_auth, "beta-share")

    denied = await c.post(
        "/api/teams",
        headers=owner_auth,
        json={
            "name": "closed squad",
            "member_ids": [alpha, beta],
            "visibility": "groups",
            "group_ids": [],
        },
    )
    assert denied.status_code == 400, denied.text
    assert _team_ids((await c.get("/api/teams", headers=owner_auth)).json()) == set()

    created = await c.post(
        "/api/teams",
        headers=owner_auth,
        json={"name": "squad", "member_ids": [alpha, beta], "visibility": "owner"},
    )
    assert created.status_code == 200, created.text
    team_id = created.json()["agent_id"]
    assert created.json()["visibility"] == "owner"
    assert created.json()["is_shared"] is False
    assert created.json()["is_owner"] is True

    hidden = await c.get("/api/agents", headers=peer_auth)
    assert team_id not in _team_ids(hidden.json())
    assert (await c.get(f"/api/teams/{team_id}", headers=peer_auth)).status_code == 403

    shared = await c.patch(
        f"/api/teams/{team_id}",
        headers=owner_auth,
        json={"visibility": "all"},
    )
    assert shared.status_code == 200, shared.text
    assert shared.json()["visibility"] == "all"
    assert shared.json()["is_shared"] is True

    peer_list = await c.get("/api/agents", headers=peer_auth)
    assert peer_list.status_code == 200, peer_list.text
    peer_row = next(item for item in peer_list.json() if item["agent_id"] == team_id)
    assert peer_row["is_owner"] is False
    assert peer_row["visibility"] == "all"
    assert {item["name"] for item in peer_row["members"]} == {"alpha-share", "beta-share"}

    peer_team = await c.get(f"/api/teams/{team_id}", headers=peer_auth)
    assert peer_team.status_code == 200, peer_team.text
    assert peer_team.json()["is_owner"] is False
    assert {item["agent_id"] for item in peer_team.json()["members"]} == {alpha, beta}
    assert team_id in _team_ids((await c.get("/api/teams", headers=peer_auth)).json())

    forbidden = await c.patch(
        f"/api/teams/{team_id}",
        headers=peer_auth,
        json={"name": "hijack"},
    )
    assert forbidden.status_code == 403, forbidden.text

    peer_id = await resolve_user_id(c, admin_auth, "team_peer")
    group = await c.post("/api/user-groups", headers=admin_auth, json={"name": "crew"})
    assert group.status_code == 201, group.text
    group_id = group.json()["user_group_id"]
    members = await c.put(
        f"/api/user-groups/{group_id}/members",
        headers=admin_auth,
        json={"user_ids": [peer_id]},
    )
    assert members.status_code == 200, members.text

    narrowed = await c.patch(
        f"/api/teams/{team_id}",
        headers=owner_auth,
        json={"visibility": "groups", "group_ids": [group_id]},
    )
    assert narrowed.status_code == 200, narrowed.text
    assert narrowed.json()["visibility"] == "groups"
    assert narrowed.json()["group_ids"] == [group_id]

    assert team_id in _team_ids((await c.get("/api/agents", headers=peer_auth)).json())
    assert team_id not in _team_ids((await c.get("/api/agents", headers=outsider_auth)).json())
    assert (await c.get(f"/api/teams/{team_id}", headers=outsider_auth)).status_code == 403


async def test_patch_team_default_model_preserves_omitted_and_clears_null_to_auto(env):
    c, _, auth = env
    alpha = await _expert(c, auth, "alpha")
    beta = await _expert(c, auth, "beta")
    created = await c.post(
        "/api/teams",
        headers=auth,
        json={
            "name": "model-squad",
            "member_ids": [alpha, beta],
            "default_model": "openai/gpt-4o-mini",
        },
    )
    assert created.status_code == 200, created.text
    team_id = created.json()["agent_id"]
    assert created.json()["default_model"] == "openai/gpt-4o-mini"

    renamed = await c.patch(
        f"/api/teams/{team_id}",
        headers=auth,
        json={"name": "model-squad-renamed"},
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["default_model"] == "openai/gpt-4o-mini"

    updated = await c.patch(
        f"/api/teams/{team_id}",
        headers=auth,
        json={"default_model": "openai/gpt-4.1"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["default_model"] == "openai/gpt-4.1"

    cleared = await c.patch(
        f"/api/teams/{team_id}",
        headers=auth,
        json={"default_model": None},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["default_model"] is None

    fetched = await c.get(f"/api/teams/{team_id}", headers=auth)
    assert fetched.status_code == 200, fetched.text
    assert fetched.json()["default_model"] is None

    listed = await c.get("/api/agents", headers=auth)
    assert listed.status_code == 200, listed.text
    row = next(item for item in listed.json() if item["agent_id"] == team_id)
    assert row["default_model"] is None

    restored = await c.patch(
        f"/api/teams/{team_id}",
        headers=auth,
        json={"default_model": "openai/gpt-4o-mini"},
    )
    assert restored.status_code == 200, restored.text
    assert restored.json()["default_model"] == "openai/gpt-4o-mini"

    blank = await c.patch(
        f"/api/teams/{team_id}",
        headers=auth,
        json={"default_model": "   "},
    )
    assert blank.status_code == 200, blank.text
    assert blank.json()["default_model"] is None
