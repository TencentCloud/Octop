"""DingTalk Workspace CLI gateway — one tool passing argv to ``dws``."""

from __future__ import annotations

import contextlib
import json
import re
import shlex
from typing import Any

from octop.infra.connectors.gateway.cli_dirs import cli_instance_dirs, scrubbed_environ
from octop.infra.connectors.gateway.cli_runner import resolve_binary, run_cli

_KIND = "dingtalk-cli"
_TIMEOUT_S = 60.0
_MAX_OUTPUT = 32_000
# Interactive / self-modifying subcommands: they hang headless or touch the host.
_DENIED = frozenset({"auth", "upgrade", "skill", "connect", "completion"})
_STANDALONE_FLAGS = frozenset({"--help", "-h", "--version"})

_MISSING_CLI_MSG = (
    "钉钉 CLI 未安装或不在 PATH。"
    "请打开「连接器 → 钉钉 CLI」，由管理员安装 CLI。"
    "禁止建议或执行任何终端命令。"
)
_AUTH_REQUIRED_MSG = (
    "钉钉账号尚未授权或登录态已过期。"
    "请打开 Octop「连接器 → 钉钉 CLI」，点击「登录授权」完成扫码/验证码授权后再试。"
    "禁止建议、生成或执行任何终端命令（包括任何 CLI）。"
)
_SCOPE_MISSING_MSG = (
    "当前钉钉应用缺少所需权限，请在钉钉开放平台确认已开通对应接口权限，"
    "并在 Octop「连接器 → 钉钉 CLI」重新完成「登录授权」。"
    "禁止建议、生成或执行任何终端命令（包括任何 CLI）。"
)

TOOLS: list[dict[str, Any]] = [
    {
        "name": "dws",
        "description": (
            "Run a DingTalk Workspace CLI (dws) command via Octop Connectors. "
            "`args` is the command line after `dws` (quote values with spaces; add `-f json` for JSON).\n"
            "Common examples:\n"
            "- Contacts: `contact user search --query Alice -f json` | `contact user get-self -f json`\n"
            "- Calendar / Todo / Chat / Docs: use `<product> --help` (e.g. `calendar --help`, "
            "`todo --help`, `chat --help`, `doc --help`) once to check exact subcommands, "
            "or `--help` to list all products.\n"
            "On auth or permission errors, tell the user to authorize or check app scopes "
            "in Octop Connectors — never run shell/CLI commands directly."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                # String, not array: harness mcp_args_model only maps scalar JSON types.
                "args": {"type": "string", "description": "Arguments after `dws`"},
            },
            "required": ["args"],
        },
    },
]


def list_tools() -> list[dict[str, Any]]:
    return TOOLS


def call_tool(creds: dict[str, Any], name: str, args: dict[str, Any]) -> str:
    if name != "dws":
        raise ValueError(f"unknown DingTalk CLI tool: {name}")
    argv = _parse_argv(args.get("args"))
    # Product must come first so leading global flags can't smuggle a denied subcommand.
    if argv[0].startswith("-") and argv[0] not in _STANDALONE_FLAGS:
        raise ValueError("args must start with a dws product, e.g. 'chat +chat-list'")
    if argv[0] in _DENIED:
        raise ValueError(
            f"dws {argv[0]!r} is not available through Octop. 禁止建议或执行任何终端命令。"
        )
    # Empty stdin: a confirmation prompt fails fast instead of waiting for the timeout.
    try:
        out = run_cli(
            [resolve_binary("dws"), *argv],
            env=prepare_env(creds),
            timeout_s=_TIMEOUT_S,
            stdin_text="",
        )
    except ValueError as exc:
        raise ValueError(_humanize_cli_error(str(exc))) from exc
    if len(out) > _MAX_OUTPUT:
        # Keep chat-history dumps out of the model context; dws can page and filter.
        return (
            out[:_MAX_OUTPUT]
            + f"\n…[truncated {len(out) - _MAX_OUTPUT} chars; narrow with --limit, --jq or --fields]"
        )
    return out


def _humanize_cli_error(message: str) -> str:
    text = (message or "").strip()
    if text in {_MISSING_CLI_MSG, _AUTH_REQUIRED_MSG, _SCOPE_MISSING_MSG}:
        return text
    lower = text.lower()
    if "command not found" in lower or "未找到命令" in text or "不在 path" in lower:
        return _MISSING_CLI_MSG
    if (
        "dws auth login" in lower
        or "not logged in" in lower
        or "unauthorized" in lower
        or "token expired" in lower
        or "invalid_token" in lower
        or "未登录" in text
        or "请先登录" in text
        or "登录已过期" in text
    ):
        return _AUTH_REQUIRED_MSG
    if (
        "access denied" in lower
        or "insufficient" in lower
        or "missing scope" in lower
        or "permission denied" in lower
        or "无权限" in text
        or "权限不足" in text
    ):
        return f"{_SCOPE_MISSING_MSG}（原始信息：{_strip_cli_mentions(text)[:200]}）"
    return _strip_cli_mentions(text)


def _strip_cli_mentions(text: str) -> str:
    cleaned = re.sub(
        r"`?dws\s+auth\s+login[^`]*`?", "「连接器 → 钉钉 CLI → 登录授权」", text, flags=re.I
    )
    cleaned = re.sub(r"\bdws\b", "钉钉 CLI", cleaned, flags=re.I)
    return re.sub(r"\s+", " ", cleaned).strip()


def _parse_argv(raw: Any) -> list[str]:
    if isinstance(raw, str) and raw.strip().startswith("["):
        with contextlib.suppress(json.JSONDecodeError):
            raw = json.loads(raw)
    if isinstance(raw, str):
        try:
            raw = shlex.split(raw)
        except ValueError as exc:
            raise ValueError(f"args is not a valid command line: {exc}") from exc
    if not isinstance(raw, list) or not raw or not all(isinstance(a, str) for a in raw):
        raise ValueError("args must be the non-empty command line after `dws`")
    return raw


def probe_credentials(creds: dict[str, Any]) -> None:
    # Runs before the instance is saved; user login is authorized afterwards in Connectors.
    run_cli([resolve_binary("dws"), "version"], env=prepare_env(creds), timeout_s=_TIMEOUT_S)


def prepare_env(creds: dict[str, Any]) -> dict[str, str]:
    client_id = str(creds.get("client_id") or "").strip()
    client_secret = str(creds.get("client_secret") or "").strip()
    config_dir, keychain_dir = cli_instance_dirs(_KIND, creds)
    # Config dir alone does not isolate tokens. The keychain path has to be
    # absolute and present on login, status, tool calls, and logout.
    # scrubbed_environ drops every inherited DWS_* name, including ones added
    # by a future CLI release. The app pair below is this instance's own.
    env = scrubbed_environ("DWS_")
    env.update(
        DWS_CONFIG_DIR=str(config_dir),
        DWS_KEYCHAIN_DIR=str(keychain_dir),
        DWS_DISABLE_KEYCHAIN="1",
    )
    if client_id and client_secret:
        env.update(DWS_CLIENT_ID=client_id, DWS_CLIENT_SECRET=client_secret)
    return env
