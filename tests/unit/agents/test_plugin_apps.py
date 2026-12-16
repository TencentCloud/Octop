"""Unit tests for plugin frontend apps, dynamic permissions, and sidebar preferences."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import pytest

from octop.infra.agents.plugins.apps import (
    parse_plugin_apps,
    plugin_app_entry_api_path,
    plugin_app_to_dict,
)
from octop.infra.auth.tokens import (
    PURPOSE_PLUGIN_APP,
    decode_token,
    sign_token,
    token_purpose,
)
from octop.infra.errors import OctopError
from octop.infra.users.permissions import (
    expand_permission_grants,
    is_plugin_app_permission,
    user_has_permission,
    validate_permission_keys,
)
from octop.infra.users.preferences import (
    is_valid_sidebar_nav_key,
    validate_sidebar_nav,
)


@dataclass
class _DummyUser:
    is_admin: bool
    permissions: list[str] = field(default_factory=list)


def test_parse_plugin_apps_valid_and_invalid_entries(tmp_path: Path) -> None:
    plugin_dir = tmp_path / "suite"
    (plugin_dir / "ui" / "kanban").mkdir(parents=True)
    (plugin_dir / "ui" / "kanban" / "index.html").write_text("<h1>Kanban</h1>", encoding="utf-8")
    (plugin_dir / "ui" / "report").mkdir(parents=True)
    (plugin_dir / "ui" / "report" / "index.js").write_text(
        "export default () => null;", encoding="utf-8"
    )
    (plugin_dir / "plugin.yaml").write_text(
        """
id: suite
version: 0.1.0
name: Suite
kind: tool
entry: main.py
apps:
  - id: report
    name: Report
    labels:
      zh: 周报
      en: Weekly Report
    mode: esm
    entry: ui/report/index.js
    order: 20
  - id: kanban
    name: Kanban
    labels:
      zh: 看板
    icon: kanban
    entry: ui/kanban/index.html
    order: 10
  - id: kanban
    name: Duplicate
    entry: ui/kanban/index.html
  - id: bad id!
    name: Bad
    entry: ui/kanban/index.html
  - id: escape
    name: Escape
    entry: ../secret.txt
  - id: missing
    name: Missing
    entry: ui/does-not-exist.html
  - id: badmode
    name: BadMode
    mode: webassembly
    entry: ui/kanban/index.html
""",
        encoding="utf-8",
    )

    apps = parse_plugin_apps(plugin_dir, "suite")
    assert [a.app_id for a in apps] == ["kanban", "report"]

    kanban, report = apps
    assert kanban.mode == "iframe"
    assert kanban.nav_key == "app:suite:kanban"
    assert kanban.permission_key == "plugin_app:suite:kanban"
    assert kanban.localized_name("zh-CN") == "看板"
    assert kanban.localized_name("en-US") == "Kanban"
    assert (
        plugin_app_entry_api_path("suite", kanban.entry)
        == "/api/plugins/suite/ui/kanban/index.html"
    )

    assert report.mode == "esm"
    assert report.localized_name("en") == "Weekly Report"
    payload = plugin_app_to_dict(report)
    assert payload["key"] == "app:suite:report"
    assert payload["permission"] == "plugin_app:suite:report"
    assert payload["mode"] == "esm"


def test_example_expert_workbench_app_manifest_is_valid() -> None:
    repo_root = Path(__file__).resolve().parents[3]
    example_dir = repo_root / "examples" / "plugins" / "expert-workbench-app"
    apps = parse_plugin_apps(example_dir, "expert-workbench-app")
    assert len(apps) == 1
    app = apps[0]
    assert app.app_id == "workbench"
    assert app.mode == "iframe"
    assert app.localized_name("zh-CN") == "专家工作台"
    assert app.localized_name("en") == "Expert Workbench"


def test_plugin_app_dynamic_permissions() -> None:
    key = "plugin_app:expert-workbench-app:workbench"
    assert is_plugin_app_permission(key)
    assert not is_plugin_app_permission("plugin_app:bad:key!")
    assert not is_plugin_app_permission("plugin_app:only-one")

    validated = validate_permission_keys(["experts", key, key])
    assert validated == ["experts", key]
    assert expand_permission_grants([key, "experts"]) == [key, "experts"]

    admin = _DummyUser(is_admin=True, permissions=[])
    regular_with = _DummyUser(is_admin=False, permissions=[key])
    regular_without = _DummyUser(is_admin=False, permissions=["experts"])

    assert user_has_permission(admin, key) is True
    assert user_has_permission(regular_with, key) is True
    assert user_has_permission(regular_without, key) is False

    with pytest.raises(ValueError, match="unknown permission keys"):
        validate_permission_keys(["plugin_app:BAD_CAPS:x"])


def test_sidebar_nav_accepts_apps_group_and_plugin_app_keys() -> None:
    app_key = "app:expert-workbench-app:workbench"
    assert is_valid_sidebar_nav_key(app_key)
    assert not is_valid_sidebar_nav_key("app:invalid")

    groups, items = validate_sidebar_nav(
        {
            "groups": [{"id": "apps"}, {"id": "settings"}],
            "items": [
                {"key": "chat"},
                {"key": app_key, "group": "apps"},
            ],
        }
    )
    assert [g.id for g in groups] == ["apps", "settings"]
    assert [(i.key, i.group) for i in items] == [("chat", None), (app_key, "apps")]

    with pytest.raises(OctopError):
        validate_sidebar_nav({"groups": [], "items": [{"key": "app:bad:key!"}]})


def test_plugin_app_session_token_roundtrip() -> None:
    secret = b"test-secret-bytes-for-plugin-apps-32b"
    token = sign_token(
        secret,
        sub=42,
        uname="alice",
        role="user",
        purpose=PURPOSE_PLUGIN_APP,
        ttl_seconds=600,
        plugin_id="expert-workbench-app",
        app_id="workbench",
    )
    payload = decode_token(secret, token)
    assert token_purpose(payload) == PURPOSE_PLUGIN_APP
    assert payload["sub"] == 42
    assert payload["plugin_id"] == "expert-workbench-app"
    assert payload["app_id"] == "workbench"


def test_plugin_app_session_endpoint_enforces_permission_and_sets_cookie(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from types import SimpleNamespace

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from octop.api.app import _install_exception_handlers
    from octop.api.deps import current_user, get_server
    from octop.api.routers import plugins as plugins_mod
    from octop.api.routers.plugins import PLUGIN_APP_SESSION_COOKIE
    from octop.api.routers.plugins import router as plugins_router
    from octop.infra.agents.plugins.apps import PluginAppDef

    app_def = PluginAppDef(
        plugin_id="demo",
        app_id="board",
        name="Board",
        labels={"zh": "看板", "en": "Board"},
        description="",
        icon="monitor",
        mode="iframe",
        entry="ui/board/index.html",
        order=10,
    )

    class _FakeGroupAccess:
        def allows(self, **_kwargs: object) -> bool:
            return True

    monkeypatch.setattr(plugins_mod, "_plugin_group_access", lambda _s: _FakeGroupAccess())

    class _FakePluginMgr:
        def get_enabled_app(self, plugin_id: str, app_id: str) -> PluginAppDef | None:
            if plugin_id == "demo" and app_id == "board":
                return app_def
            return None

        def list_enabled_apps(self) -> list[PluginAppDef]:
            return [app_def]

    fake_server = SimpleNamespace(
        plugin_manager=_FakePluginMgr(),
        services=SimpleNamespace(
            secret_repo=SimpleNamespace(get=lambda _k: b"test-secret-bytes-for-plugin-apps-32b"),
            group_access=_FakeGroupAccess(),
        ),
        paths=SimpleNamespace(plugins_dir=tmp_path),
    )

    active_user: dict[str, object] = {
        "user": SimpleNamespace(id=7, username="bob", role="user", is_admin=False, permissions=[])
    }

    web = FastAPI()
    _install_exception_handlers(web)
    web.include_router(plugins_router, prefix="/api")
    web.dependency_overrides[get_server] = lambda: fake_server
    web.dependency_overrides[current_user] = lambda: active_user["user"]

    client = TestClient(web)

    # Without plugin_app:demo:board permission -> 403
    denied = client.post("/api/plugins/demo/apps/board/session")
    assert denied.status_code == 403

    # With plugin_app:demo:board permission -> 200 + scoped HttpOnly cookie
    active_user["user"] = SimpleNamespace(
        id=7,
        username="bob",
        role="user",
        is_admin=False,
        permissions=["plugin_app:demo:board"],
    )
    allowed = client.post("/api/plugins/demo/apps/board/session")
    assert allowed.status_code == 200
    body = allowed.json()
    assert body["entry_url"] == "/api/plugins/demo/ui/board/index.html"
    set_cookie = allowed.headers.get("set-cookie", "")
    assert f"{PLUGIN_APP_SESSION_COOKIE}=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "SameSite=strict" in set_cookie or "SameSite=Strict" in set_cookie
    assert "Path=/api/plugins/demo/ui/" in set_cookie
