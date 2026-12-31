"""WeCom official CLI gateway — one tool passing argv to ``wecom-cli``."""

from __future__ import annotations

import contextlib
import json
import re
import shlex
from pathlib import Path
from typing import Any

from octop.infra.connectors.gateway.cli_dirs import resolve_cli_config_key, scrubbed_environ
from octop.infra.connectors.gateway.cli_runner import resolve_binary, run_cli
from octop.infra.connectors.gateway.wecom_creds import (
    materialize_wecom_bot_config,
    read_mcp_items_count,
)
from octop.infra.utils.paths import PathLayout

_KIND = "wecom-cli"
_TIMEOUT_S = 60.0
_MAX_OUTPUT = 32_000
# Interactive / self-modifying subcommands: they hang headless or touch the host.
_DENIED = frozenset({"auth", "upgrade", "update", "completion"})
_STANDALONE_FLAGS = frozenset({"--help", "-h", "--version", "-V"})

_MISSING_CLI_MSG = (
    "企业微信 CLI 未安装或不在 PATH。"
    "请打开「连接器 → 企业微信 CLI」，由管理员安装 CLI。"
    "禁止建议或执行任何终端命令。"
)
_BAD_CREDS_MSG = (
    "企业微信 Bot 凭证无效或 MCP 配置未就绪。"
    "请核对 Bot ID / Secret，并确认机器人已开通 CLI 能力。"
    "禁止建议或执行任何终端命令。"
)

TOOLS: list[dict[str, Any]] = [
    {
        "name": "wecom",
        "description": (
            "Run an official WeCom CLI (wecom-cli) command via Octop Connectors. "
            "Pass the command line after `wecom-cli` in `args` "
            "(supports named flags or `--json '{...}'`).\n"
            "Common commands (call directly — do NOT run `--help` first for these):\n"
            "- Meetings: `meeting list --begin-time 'YYYY-MM-DD HH:mm:ss' "
            "--end-time 'YYYY-MM-DD HH:mm:ss' [--limit 20]`\n"
            "- Calendar schedules: `calendar schedules list --begin-time 'YYYY-MM-DD HH:mm:ss' "
            "--end-time 'YYYY-MM-DD HH:mm:ss'`\n"
            "- Docs: `doc search --keywords <kw> [--limit 10]` | "
            "`doc create --doc-name <name> [--doc-type doc|sheet|smartsheet|smartpage|ppt|mind|flowchart]`\n"
            '- Messages: `message send --chat-id <id> --msg-type text --text \'{"content":"..."}\'`\n'
            "- Todos: `todo list` | `todo create --json '{...}'` | `todo finish --json '{...}'`\n"
            "Efficiency tips: to check today's meetings/schedule, call `meeting list` and "
            "`calendar schedules list` directly (in parallel) and answer from the list output; "
            "do NOT call `get` or `search` for each item unless the user asks for full details.\n"
            "Other services: sheet, smartsheet, smartpage, slide, chat, contact, mail, disk, media. "
            "Only use `<service> --help` or `<service> <cmd> --help` for commands not listed above.\n"
            "On setup/auth errors, tell the user to check WeCom Bot credentials in "
            "Octop Connectors — never run shell/CLI commands directly."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                # String, not array: harness mcp_args_model only maps scalar JSON types.
                "args": {
                    "type": "string",
                    "description": "Arguments after `wecom-cli`",
                },
            },
            "required": ["args"],
        },
    },
]


def list_tools() -> list[dict[str, Any]]:
    return TOOLS


def call_tool(creds: dict[str, Any], name: str, args: dict[str, Any]) -> str:
    if name != "wecom":
        raise ValueError(f"unknown WeCom CLI tool: {name}")
    try:
        argv = _parse_argv(args.get("args"))
        # Service name must come first so leading global flags can't smuggle a denied subcommand.
        if argv[0].startswith("-") and argv[0] not in _STANDALONE_FLAGS:
            raise ValueError(
                "args must start with a WeCom service name, e.g. 'meeting list' or '--help'"
            )
        if argv[0] in _DENIED:
            raise ValueError(
                f"wecom-cli {argv[0]!r} is not available through Octop. 禁止建议或执行任何终端命令。"
            )
        binary = resolve_binary("wecom-cli")
        env = _prepare_env(creds)
        out = run_cli(
            [binary, *argv],
            env=env,
            timeout_s=_TIMEOUT_S,
            stdin_text="",
        )
        if len(out) > _MAX_OUTPUT:
            return (
                out[:_MAX_OUTPUT]
                + f"\n…[truncated {len(out) - _MAX_OUTPUT} chars; narrow with --limit or filters]"
            )
        return out
    except ValueError as exc:
        raise ValueError(_humanize_cli_error(str(exc))) from exc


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
        raise ValueError("args must be the non-empty command line after `wecom-cli`")
    return raw


def probe_credentials(creds: dict[str, Any]) -> None:
    try:
        binary = resolve_binary("wecom-cli")
        env = _prepare_env(creds)
        config_dir = Path(env["WECOM_CLI_CONFIG_DIR"])
        if not (config_dir / "mcp_config.enc").is_file():
            raise ValueError(_BAD_CREDS_MSG)
        if read_mcp_items_count(config_dir) <= 0:
            raise ValueError("企业微信 MCP 配置为空，请确认机器人已开通 CLI 能力并核对 Bot 凭证。")
        out = run_cli([binary, "doc", "--help"], env=env, timeout_s=60.0)
        if "未找到 MCP" in out or "请先运行" in out:
            raise ValueError(_BAD_CREDS_MSG)
    except ValueError as exc:
        raise ValueError(_humanize_cli_error(str(exc))) from exc


def _prepare_env(creds: dict[str, Any]) -> dict[str, str]:
    bot_id = str(creds.get("bot_id") or "").strip()
    bot_secret = str(creds.get("bot_secret") or creds.get("api_key") or "").strip()
    if not bot_id or not bot_secret:
        raise ValueError("WeCom bot_id and bot_secret are required")
    instance_key = resolve_cli_config_key(creds)
    config_dir = PathLayout.from_env().ensure_connector_cli_instance_dir(_KIND, instance_key)
    materialize_wecom_bot_config(config_dir, bot_id=bot_id, bot_secret=bot_secret)
    # Bot id/secret live in this instance's config dir. Any WECOM_CLI_* value
    # inherited from the process (access token, config dir, future names)
    # would override that file for every user.
    env = scrubbed_environ("WECOM_CLI_")
    env["WECOM_CLI_CONFIG_DIR"] = str(config_dir.resolve())
    return env


def _humanize_cli_error(message: str) -> str:
    text = (message or "").strip()
    if text in {_MISSING_CLI_MSG, _BAD_CREDS_MSG}:
        return text
    lower = text.lower()
    if "未找到命令" in text or "command not found" in lower or "不在 path" in lower:
        return _MISSING_CLI_MSG

    # Unknown method / clap usage — not a credential problem.
    if (
        "unrecognized subcommand" in lower
        or "unrecognized arguments" in lower
        or "unexpected argument" in lower
        or "该接口不存在" in text
    ):
        return _sanitize_unknown_method_error(text)

    authish = (
        "请先运行" in text
        or "未找到 mcp" in lower
        or "get_mcp_config" in lower
        or "凭证校验失败" in text
        or "autherror" in lower
        or "code=893201" in lower
        or ("bot_id" in lower and ("invalid" in lower or "required" in lower or "失败" in text))
        or ("bot_secret" in lower and ("invalid" in lower or "required" in lower or "失败" in text))
    )
    if authish:
        return _BAD_CREDS_MSG

    # Strip CLI binary names so agents don't try shell installs; keep business text.
    cleaned = _strip_cli_binary_mentions(text)
    if "mcp" in cleaned.lower() and ("空" in cleaned or "未" in cleaned) and "禁止" not in cleaned:
        return f"{cleaned} 禁止建议或执行任何终端命令。"
    return cleaned


def _sanitize_unknown_method_error(text: str) -> str:
    m = re.search(r"unrecognized subcommand ['\"]?([^'\"\s]+)['\"]?", text, re.I)
    method = m.group(1) if m else ""
    if method:
        return (
            f"未知子命令或方法 {method!r}。"
            "请先传 '--help' 或 '<service> --help' 查看可用子命令与参数。"
            "禁止建议或执行任何终端命令。"
        )
    return (
        "未知子命令或参数。请先传 '--help' 或 '<service> --help' 查看可用命令与参数。"
        "禁止建议或执行任何终端命令。"
    )


def _strip_cli_binary_mentions(text: str) -> str:
    cleaned = re.sub(r"`?wecom-cli`?", "企业微信 CLI", text, flags=re.I)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned
