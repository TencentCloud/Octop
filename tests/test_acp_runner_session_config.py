"""ACP runner session_config_options API/persistence round-trip."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from fastapi import FastAPI

from octop.api.deps import current_user, get_server
from octop.api.routers import acp as acp_router
from octop.api.routers.acp import ACPRunnerBody, _validate_runner
from octop.infra.agents.settings.acp import ACPSettingsStore, runtime_acp_config
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.errors import OctopError

MODEL_A = {"model": "model-a", "thought_level": "medium"}
MODEL_B = {"model": "model-b", "thought_level": "medium"}


class _Registry:
    def __init__(self, store: ACPSettingsStore) -> None:
        self.acp_settings = store

    def list_agents(self, user_id: int) -> list[Any]:
        del user_id
        return []


class _Server:
    _started = True

    def __init__(self, store: ACPSettingsStore) -> None:
        self.app_runtime = SimpleNamespace(agent_registry=_Registry(store))


def _new_store(db: Path) -> tuple[ACPSettingsStore, SqlitePool]:
    pool = SqlitePool(db)
    run_migrations(pool)
    store = ACPSettingsStore(
        settings_repo=SettingsRepo(pool),
        agents_repo=AgentRepo(pool),
    )
    return store, pool


def _app(store: ACPSettingsStore) -> FastAPI:
    server = _Server(store)
    user = SimpleNamespace(id=1, is_admin=True)
    app = FastAPI()
    app.include_router(acp_router.router, prefix="/api")
    app.dependency_overrides[current_user] = lambda: user
    app.dependency_overrides[get_server] = lambda: server

    @app.exception_handler(OctopError)
    async def _octop_error(_request: Any, exc: OctopError) -> Any:
        from fastapi.responses import JSONResponse

        return JSONResponse(status_code=exc.status, content={"code": exc.code.value})

    return app


def _client(store: ACPSettingsStore) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=_app(store)),
        base_url="http://test",
    )


def _runner(
    *,
    options: dict[str, str | bool] | None,
    args: list[str] | None = None,
) -> dict[str, Any]:
    body: dict[str, Any] = {
        "enabled": True,
        "command": "agy",
        "args": args or ["acp"],
    }
    if options is not None:
        body["session_config_options"] = options
    return body


@pytest.mark.asyncio
async def test_put_get_persist_and_runtime_round_trip(tmp_path: Path) -> None:
    db = tmp_path / "octop.db"
    store, _pool = _new_store(db)
    async with _client(store) as client:
        response = await client.put("/api/acp/antigravity", json=_runner(options=MODEL_A))
        assert response.status_code == 200
        assert response.json()["session_config_options"] == MODEL_A

        response = await client.get("/api/acp/antigravity")
        assert response.status_code == 200
        assert response.json()["session_config_options"] == MODEL_A

    # Simulate a process/store reload from the same SQLite file.
    reloaded, _pool2 = _new_store(db)
    async with _client(reloaded) as client:
        response = await client.get("/api/acp/antigravity")
        assert response.json()["session_config_options"] == MODEL_A

    config = runtime_acp_config(reloaded.load_runners(1))
    assert config.runners["antigravity"].session_config_options == MODEL_A


@pytest.mark.asyncio
async def test_update_other_fields_preserves_options_and_explicit_empty_clears(
    tmp_path: Path,
) -> None:
    store, _pool = _new_store(tmp_path / "octop.db")
    async with _client(store) as client:
        await client.put("/api/acp/antigravity", json=_runner(options=MODEL_A))

        # Old UI only knows command/args and omits session_config_options.
        response = await client.put(
            "/api/acp/antigravity",
            json=_runner(options=None, args=["acp", "--changed"]),
        )
        assert response.status_code == 200
        assert response.json()["session_config_options"] == MODEL_A

        response = await client.get("/api/acp/antigravity")
        assert response.json()["session_config_options"] == MODEL_A

        # Full replacement also preserves an omitted field.
        response = await client.put(
            "/api/acp",
            json={"runners": {"antigravity": _runner(options=None, args=["acp", "--full"])}},
        )
        assert response.status_code == 200
        assert response.json()["runners"]["antigravity"]["session_config_options"] == MODEL_A

        # Explicit {} is a clear.
        response = await client.put(
            "/api/acp/antigravity",
            json=_runner(options={}),
        )
        assert response.status_code == 200
        response = await client.get("/api/acp/antigravity")
        assert "session_config_options" not in response.json()


@pytest.mark.asyncio
async def test_two_runner_configs_survive_full_put(tmp_path: Path) -> None:
    store, _pool = _new_store(tmp_path / "octop.db")
    async with _client(store) as client:
        await client.put("/api/acp/local_a", json=_runner(options=MODEL_A))
        await client.put("/api/acp/local_b", json=_runner(options=MODEL_B))

        response = await client.put(
            "/api/acp",
            json={
                "runners": {
                    "local_a": _runner(options=None, args=["acp", "--c"]),
                    "local_b": _runner(options=None, args=["acp", "--h"]),
                },
            },
        )
        assert response.status_code == 200
        assert response.json()["runners"]["local_a"]["session_config_options"] == MODEL_A
        assert response.json()["runners"]["local_b"]["session_config_options"] == MODEL_B

    config = runtime_acp_config(store.load_runners(1))
    assert config.runners["local_a"].session_config_options == MODEL_A
    assert config.runners["local_b"].session_config_options == MODEL_B


@pytest.mark.asyncio
async def test_invalid_value_is_422(tmp_path: Path) -> None:
    store, _pool = _new_store(tmp_path / "octop.db")
    async with _client(store) as client:
        response = await client.put(
            "/api/acp/antigravity",
            json={"enabled": True, "command": "agy", "session_config_options": {"model": 1}},
        )
        assert response.status_code == 422


def test_mode_is_rejected_explicitly() -> None:
    with pytest.raises(OctopError, match="must not contain 'mode'"):
        _validate_runner(
            "antigravity",
            ACPRunnerBody(
                enabled=True,
                command="agy",
                session_config_options={"mode": "plan"},
            ),
        )


@pytest.mark.asyncio
async def test_default_runner_has_no_options(tmp_path: Path) -> None:
    store, _pool = _new_store(tmp_path / "octop.db")
    async with _client(store) as client:
        response = await client.get("/api/acp/antigravity")
        assert response.status_code == 200
        assert "session_config_options" not in response.json()
    config = runtime_acp_config(store.load_runners(1))
    assert config.runners["antigravity"].session_config_options == {}
