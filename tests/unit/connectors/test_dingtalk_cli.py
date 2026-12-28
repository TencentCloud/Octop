from __future__ import annotations

from pathlib import Path

import pytest
from tests.support.fakes import fake_bin_path

from octop.infra.connectors.builder import validate_create_credentials
from octop.infra.connectors.gateway import agently_auth
from octop.infra.connectors.gateway.adapters import dingtalk_cli
from octop.infra.connectors.gateway.registry import get_gateway_adapter


def test_credentials_are_an_optional_pair_with_isolation_key() -> None:
    with pytest.raises(ValueError, match="client_id and client_secret"):
        validate_create_credentials("dingtalk-cli", {"client_id": "k"})
    out = validate_create_credentials("dingtalk-cli", {"client_id": "k", "client_secret": "s"})
    assert out["client_id"] == "k" and out["cli_config_key"] and out["internal_token"]
    official = validate_create_credentials("dingtalk-cli", {})
    assert "client_id" not in official and official["cli_config_key"]


def test_env_uses_official_app_without_pair(monkeypatch, tmp_path) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.setenv("DWS_CLIENT_ID", "host-wide")
    monkeypatch.setenv("DWS_KEYCHAIN_DIR", str(tmp_path / "host-keychain"))
    monkeypatch.setenv("DWS_KEYCHAIN_TEST_NAMESPACE", "shared")
    monkeypatch.setenv("DWS_FUTURE_TOKEN", "leak")
    creds = {"cli_config_key": "inst2"}
    env = dingtalk_cli.prepare_env(creds)
    other = dingtalk_cli.prepare_env({"cli_config_key": "inst3"})
    assert "DWS_CLIENT_ID" not in env and "DWS_CLIENT_SECRET" not in env
    assert "DWS_KEYCHAIN_TEST_NAMESPACE" not in env
    assert "DWS_FUTURE_TOKEN" not in env
    assert env["DWS_DISABLE_KEYCHAIN"] == "1"
    assert env["DWS_CONFIG_DIR"].endswith("inst2")
    # Login and a later command must keep resolving the same directory.
    assert dingtalk_cli.prepare_env(creds)["DWS_KEYCHAIN_DIR"] == env["DWS_KEYCHAIN_DIR"]
    keychain = env["DWS_KEYCHAIN_DIR"]
    assert keychain != str(tmp_path / "host-keychain")
    assert keychain != other["DWS_KEYCHAIN_DIR"]
    keychain_path = Path(keychain)
    assert keychain_path.is_absolute() and keychain_path.is_dir()
    assert keychain_path == Path(env["DWS_CONFIG_DIR"]) / "keychain"


def test_call_tool_passes_argv_and_isolated_env(monkeypatch, tmp_path) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    seen: dict = {}
    monkeypatch.setattr(dingtalk_cli, "resolve_binary", lambda _n: fake_bin_path("dws"))

    def fake_run(argv, *, env, timeout_s, stdin_text):
        seen.update(argv=argv, env=env, stdin_text=stdin_text)
        return "{}"

    monkeypatch.setattr(dingtalk_cli, "run_cli", fake_run)
    creds = {"client_id": "k", "client_secret": "s", "cli_config_key": "inst1"}
    dingtalk_cli.call_tool(creds, "dws", {"args": ["contact", "user", "search"]})
    assert seen["argv"][1:] == ["contact", "user", "search"]
    assert seen["env"]["DWS_CLIENT_ID"] == "k"
    assert seen["env"]["DWS_CLIENT_SECRET"] == "s"
    assert seen["env"]["DWS_DISABLE_KEYCHAIN"] == "1"
    assert Path(seen["env"]["DWS_KEYCHAIN_DIR"]) == Path(seen["env"]["DWS_CONFIG_DIR"]) / "keychain"
    assert seen["stdin_text"] == ""  # never inherit the server's stdin
    dingtalk_cli.call_tool(creds, "dws", {"args": "--help"})
    assert seen["argv"][1:] == ["--help"]
    assert "inst1" in seen["env"]["DWS_CONFIG_DIR"]


def test_auth_login_uses_the_same_instance_keychain(monkeypatch, tmp_path) -> None:
    # Device login, status, and logout all go through agently_auth._prepare.
    # The lifecycle test replaces that helper, so it cannot see a dropped keychain.
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.setenv("DWS_KEYCHAIN_DIR", str(tmp_path / "host-keychain"))
    monkeypatch.setattr(agently_auth, "resolve_binary", lambda name: fake_bin_path(name))
    binary, env = agently_auth._prepare(
        agently_auth._SPECS["dingtalk-cli"], {"cli_config_key": "inst"}
    )
    _, again = agently_auth._prepare(
        agently_auth._SPECS["dingtalk-cli"], {"cli_config_key": "inst"}
    )
    assert binary == fake_bin_path("dws")
    assert again["DWS_KEYCHAIN_DIR"] == env["DWS_KEYCHAIN_DIR"]
    assert env["DWS_KEYCHAIN_DIR"] != str(tmp_path / "host-keychain")
    assert Path(env["DWS_KEYCHAIN_DIR"]) == Path(env["DWS_CONFIG_DIR"]) / "keychain"
    assert env["DWS_DISABLE_KEYCHAIN"] == "1"


def test_call_tool_rejects_interactive_and_bad_args() -> None:
    creds = {"client_id": "k", "client_secret": "s", "cli_config_key": "i"}
    with pytest.raises(ValueError, match="not available"):
        dingtalk_cli.call_tool(creds, "dws", {"args": ["auth", "login"]})
    for smuggled in ("--profile x auth login", "-v upgrade -y"):
        with pytest.raises(ValueError, match="must start with a dws product"):
            dingtalk_cli.call_tool(creds, "dws", {"args": smuggled})
    with pytest.raises(ValueError, match="non-empty command line"):
        dingtalk_cli.call_tool(creds, "dws", {"args": "   "})
    with pytest.raises(ValueError, match="not a valid command line"):
        dingtalk_cli.call_tool(creds, "dws", {"args": 'contact "unclosed'})


def test_llm_facing_schema_round_trips_a_command_line(monkeypatch, tmp_path) -> None:
    # Regression: harness mcp_args_model maps non-scalar JSON types to str, so an
    # array schema made every real LLM call fail validation in the adapter.
    from octop_harness.mcp import mcp_args_model

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    seen: dict = {}
    monkeypatch.setattr(dingtalk_cli, "resolve_binary", lambda _n: fake_bin_path("dws"))
    monkeypatch.setattr(dingtalk_cli, "run_cli", lambda argv, **_: seen.setdefault("argv", argv))
    model = mcp_args_model("dws", dingtalk_cli.TOOLS[0]["inputSchema"])
    for raw, want in (
        (
            'contact user search --query "Ada Lovelace" -f json',
            ["contact", "user", "search", "--query", "Ada Lovelace", "-f", "json"],
        ),
        ('["contact", "user", "get-self"]', ["contact", "user", "get-self"]),
    ):
        seen.clear()
        payload = model(args=raw).model_dump()
        dingtalk_cli.call_tool({"cli_config_key": "i"}, "dws", payload)
        assert seen["argv"][1:] == want


def test_registered() -> None:
    assert get_gateway_adapter("dingtalk-cli") is dingtalk_cli


def test_large_output_is_truncated_with_a_hint(monkeypatch, tmp_path) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.setattr(dingtalk_cli, "resolve_binary", lambda _n: fake_bin_path("dws"))
    monkeypatch.setattr(dingtalk_cli, "run_cli", lambda argv, **_: "x" * 40_000)
    out = dingtalk_cli.call_tool({"cli_config_key": "i"}, "dws", {"args": "chat +chat-messages"})
    assert out.startswith("x" * 32_000) and "truncated 8000 chars" in out


def test_humanize_auth_and_scope_errors(monkeypatch, tmp_path) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.setattr(dingtalk_cli, "resolve_binary", lambda _n: fake_bin_path("dws"))

    def _raise_auth(*_a, **_k):
        raise ValueError("Error: not logged in, run `dws auth login` first")

    monkeypatch.setattr(dingtalk_cli, "run_cli", _raise_auth)
    with pytest.raises(ValueError, match="登录授权") as ei:
        dingtalk_cli.call_tool({"cli_config_key": "i"}, "dws", {"args": "calendar list"})
    assert "dws auth login" not in str(ei.value)
    assert "禁止" in str(ei.value)

    def _raise_perm(*_a, **_k):
        raise ValueError("access denied: missing scope calendar.read")

    monkeypatch.setattr(dingtalk_cli, "run_cli", _raise_perm)
    with pytest.raises(ValueError, match="钉钉开放平台") as ei2:
        dingtalk_cli.call_tool({"cli_config_key": "i"}, "dws", {"args": "calendar list"})
    assert "禁止" in str(ei2.value)
