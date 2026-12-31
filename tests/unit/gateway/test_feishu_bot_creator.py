"""Unit tests for Feishu scan-to-create (lark-oapi register_app)."""

from __future__ import annotations

import json
from typing import Any

import pytest
from lark_oapi.scene.registration.errors import AppAccessDeniedError, RegisterAppError

from octop.infra.gateway.bot_creators import feishu_bot_creator as creator
from octop.infra.gateway.bot_creators.feishu_runner import extract_feishu_credentials


def test_extract_feishu_credentials_from_url_payload() -> None:
    lines = [
        {
            "action": "show_qrcode",
            "content": json.dumps(
                {"url": "https://accounts.feishu.cn/oauth/v1/device/verify?x=1", "expire_in": 600}
            ),
        },
        {
            "action": "finish",
            "level": "success",
            "data": {"app_id": "cli_1", "app_secret": "sec"},
        },
    ]
    qr_url, app_id, app_secret = extract_feishu_credentials(lines)
    assert qr_url == "https://accounts.feishu.cn/oauth/v1/device/verify?x=1"
    assert app_id == "cli_1"
    assert app_secret == "sec"


def test_extract_feishu_credentials_from_bare_url() -> None:
    lines = [{"action": "show_qrcode", "content": "https://accounts.larksuite.com/x"}]
    qr_url, app_id, app_secret = extract_feishu_credentials(lines)
    assert qr_url == "https://accounts.larksuite.com/x"
    assert app_id is None
    assert app_secret is None


def test_register_feishu_app_maps_sdk_result(monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict[str, Any] = {}

    def fake_register_app(**kwargs: Any) -> dict[str, Any]:
        captured.update(kwargs)
        kwargs["on_qr_code"]({"url": "https://accounts.feishu.cn/qr", "expire_in": 120})
        return {
            "client_id": "cli_new",
            "client_secret": "secret_new",
            "user_info": {"open_id": "ou_1", "tenant_brand": "feishu"},
        }

    monkeypatch.setattr(creator.lark, "register_app", fake_register_app)
    monkeypatch.setattr(creator, "_save_state", lambda _data: None)

    finish = creator.register_feishu_app(greeting="hello")
    assert finish["app_id"] == "cli_new"
    assert finish["app_secret"] == "secret_new"
    assert finish["open_id"] == "ou_1"
    assert finish["manage_url"] == "https://open.feishu.cn/app/cli_new"
    assert captured["create_only"] is True
    assert captured["source"] == "octop"
    assert "name" not in captured["app_preset"]
    assert "avatar" not in captured["app_preset"]
    # Pre-requests calendar/docs/bitable scopes on top of the default IM bot preset
    # so channel-derived Feishu CLI tools work out of the box.
    addons = captured["addons"]
    assert addons["preset"] is True
    assert "calendar:calendar:readonly" in addons["scopes"]["tenant"]
    assert "search:docs:read" in addons["scopes"]["user"]
    # Verify SDK validator accepts DEFAULT_TOOL_ADDONS without error.
    from lark_oapi.scene.registration import _normalize_addons

    normalized = _normalize_addons(addons)
    assert normalized["preset"] is True


def test_cmd_create_denied(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def fake_register(**_kwargs: Any) -> dict[str, Any]:
        raise AppAccessDeniedError("access_denied", "user cancelled")

    monkeypatch.setattr(creator.lark, "register_app", fake_register)
    with pytest.raises(SystemExit) as exc:
        creator.cmd_create()
    assert exc.value.code == 1
    out = capsys.readouterr().out
    payload = json.loads(out.strip().splitlines()[-1])
    assert payload["action"] == "finish"
    assert payload["level"] == "error"
    assert "denied" in payload["message"].lower()


def test_register_feishu_app_rejects_none_result(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(creator.lark, "register_app", lambda **_kwargs: None)
    monkeypatch.setattr(creator, "_save_state", lambda _data: None)
    with pytest.raises(RegisterAppError, match=r"missing_credentials"):
        creator.register_feishu_app()


def test_cmd_create_register_error(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def fake_register(**_kwargs: Any) -> dict[str, Any]:
        raise RegisterAppError("unsupported_auth_method", "client_secret missing")

    monkeypatch.setattr(creator.lark, "register_app", fake_register)
    with pytest.raises(SystemExit) as exc:
        creator.cmd_create()
    assert exc.value.code == 1
    payload = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert payload["step"] == "create_app"


def test_parse_version() -> None:
    assert creator._parse_version("1.5.5") >= creator.MIN_LARK_OAPI
    assert creator._parse_version("1.5.4") < creator.MIN_LARK_OAPI
    assert creator._parse_version("1.7.0") >= creator.MIN_LARK_OAPI


def test_state_file_is_scoped_by_agent(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OCTOP_FEISHU_CREATOR_SCOPE", "ETYE0Z")
    path_a = creator._state_file()
    monkeypatch.setenv("OCTOP_FEISHU_CREATOR_SCOPE", "3P278J")
    path_b = creator._state_file()
    assert path_a != path_b
    assert path_a.endswith("octop-feishu-bot-creator-state-ETYE0Z.json")
