"""Persisted environment variables at ``~/.octop/env`` (dotenv format)."""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from octop.infra.desktop import shell_owned_env_key

_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_PROTECTED_EXACT = frozenset(
    {
        "HOME",
        "USER",
        "USERNAME",
        "LOGNAME",
        "SHELL",
        "PWD",
    }
)

# Web-search tools register at agent construction from these keys.
SEARCH_ENV_KEYS = frozenset(
    {
        "TAVILY_API_KEY",
        "BRAVE_API_KEY",
        "DEEPSEEK_API_KEY",
        "GOOGLE_API_KEY",
        "GOOGLE_CSE_ID",
        "MOONSHOT_API_KEY",
        "TENCENTCLOUD_WSA_APIKEY",
    }
)


@dataclass(frozen=True)
class EnvValidationIssue:
    line: int
    code: str
    message: str


def validate_env_text(text: str) -> list[EnvValidationIssue]:
    """Return non-fatal diagnostics for hand-edited dotenv content."""
    issues: list[EnvValidationIssue] = []
    seen: dict[str, int] = {}
    for line_number, raw_line in enumerate(text.splitlines(), start=1):
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        if "=" not in line:
            continue
        key, _, raw_value = line.partition("=")
        key = key.strip()
        if not _KEY_RE.match(key):
            continue
        if key in seen:
            issues.append(
                EnvValidationIssue(
                    line_number,
                    "duplicate-key",
                    f"duplicate key {key!r}; first defined on line {seen[key]}",
                )
            )
        else:
            seen[key] = line_number

        value = raw_value.strip()
        if value[:1] in {'"', "'"}:
            quote = value[0]
            escaped = False
            closed = False
            for char in value[1:]:
                if quote == '"' and char == "\\" and not escaped:
                    escaped = True
                    continue
                if char == quote and not escaped:
                    closed = True
                    break
                escaped = False
            if not closed:
                issues.append(
                    EnvValidationIssue(
                        line_number,
                        "unclosed-quote",
                        f"value opened with {quote} but never closed",
                    )
                )
            continue
        if value and re.search(r"[\s#\"'\\]", value):
            issues.append(
                EnvValidationIssue(
                    line_number,
                    "noncanonical-value",
                    "value contains whitespace or special characters but is not quoted",
                )
            )
    return issues


def env_file_path(root: Path) -> Path:
    return root / "env"


def _looks_like_assignment(line: str) -> bool:
    """True when *line* is a new ``KEY=`` entry, not a quoted continuation."""
    raw = line.strip()
    if not raw or raw.startswith("#"):
        return False
    if raw.startswith("export "):
        raw = raw[7:].strip()
    if "=" not in raw:
        return False
    key, _, _ = raw.partition("=")
    return bool(_KEY_RE.match(key.strip()))


def parse_env_text(text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    lines = text.splitlines()
    index = 0
    while index < len(lines):
        line = lines[index].strip()
        index += 1
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        if "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        if not key or not _KEY_RE.match(key):
            continue
        value = value.strip()
        # ``format_env_file`` quotes any value containing whitespace and leaves embedded line
        # breaks raw, so a multi-line value has to be read back across lines. Only a value with
        # an *unterminated* quote continues onto the next line; a value that already contains a
        # closing quote (or no quote at all) is left alone. A later ``KEY=`` line ends the
        # continuation, so a missing closing quote cannot swallow the rest of the file.
        if value[:1] in {'"', "'"} and value[0] not in value[1:]:
            quote = value[0]
            while index < len(lines) and quote not in value[1:]:
                if _looks_like_assignment(lines[index]):
                    break
                value = f"{value}\n{lines[index]}"
                index += 1
            value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
            quote = value[0]
            value = value[1:-1]
            # format_env_file escapes backslash and double quote inside the
            # double-quoted values it writes; undo exactly those two escapes so a
            # value such as a Windows path survives a save/load roundtrip.
            if quote == '"' and "\\" in value:
                unescaped: list[str] = []
                i, n = 0, len(value)
                while i < n:
                    c = value[i]
                    if c == "\\" and i + 1 < n and value[i + 1] in ('"', "\\"):
                        unescaped.append(value[i + 1])
                        i += 2
                    else:
                        unescaped.append(c)
                        i += 1
                value = "".join(unescaped)
        out[key] = value
    return out


def load_env_file(path: Path) -> dict[str, str]:
    if not path.is_file():
        return {}
    return parse_env_text(path.read_text(encoding="utf-8"))


def format_env_file(values: dict[str, str]) -> str:
    lines: list[str] = []
    for key in sorted(values):
        if not _KEY_RE.match(key):
            continue
        val = values[key]
        if not val:
            lines.append(f"{key}=")
        elif re.search(r"[\s#\"'\\]", val):
            escaped = val.replace("\\", "\\\\").replace('"', '\\"')
            lines.append(f'{key}="{escaped}"')
        else:
            lines.append(f"{key}={val}")
    return "\n".join(lines) + ("\n" if lines else "")


def save_env_file(path: Path, values: dict[str, str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(format_env_file(values), encoding="utf-8")


def apply_env_file(path: Path) -> dict[str, str]:
    """Load ``path`` and merge into ``os.environ`` (does not unset missing keys).

    Shell-owned keys (``OCTOP_DESKTOP_SHELL``, ``OCTOP_PORT``, …) are never
    applied: the shell sets them for the whole process and a persisted env file
    must not be able to flip desktop identity or the loopback bind.
    """
    values = load_env_file(path)
    for key, value in values.items():
        if shell_owned_env_key(key):
            continue
        os.environ[key] = value
    return values


def apply_env_file_replace(path: Path, *, previous: Mapping[str, str]) -> dict[str, str]:
    """Apply the file to ``os.environ`` and drop keys that left the file."""
    values = load_env_file(path)
    for key in previous:
        if key not in values and not shell_owned_env_key(key):
            os.environ.pop(key, None)
    for key, value in values.items():
        if shell_owned_env_key(key):
            continue
        os.environ[key] = value
    return values


def search_env_changed(previous: Mapping[str, str], new: Mapping[str, str]) -> bool:
    return any(previous.get(key, "") != new.get(key, "") for key in SEARCH_ENV_KEYS)


def _is_protected_env_key(key: str) -> bool:
    return key in _PROTECTED_EXACT or key.startswith("OCTOP_")


def overlay_stdio_spec_env(spec: dict[str, Any], global_env: Mapping[str, str]) -> dict[str, Any]:
    """Fold Admin env into an MCP stdio spec (spec env wins; skip protected keys)."""
    if str(spec.get("transport") or "").lower() != "stdio":
        return spec
    raw_env = spec.get("env")
    existing: dict[str, Any] = raw_env if isinstance(raw_env, dict) else {}
    merged = {str(k): str(v) for k, v in global_env.items() if not _is_protected_env_key(str(k))}
    merged.update({str(k): str(v) for k, v in existing.items()})
    out = dict(spec)
    out["env"] = merged
    return out


def overlay_stdio_mcp_configs(
    configs: Mapping[str, Any],
    global_env: Mapping[str, str],
) -> dict[str, Any]:
    """Apply :func:`overlay_stdio_spec_env` to every stdio entry in *configs*."""
    if not configs:
        return {}
    if not global_env:
        return dict(configs)
    out: dict[str, Any] = {}
    for name, spec in configs.items():
        if isinstance(spec, dict):
            out[name] = overlay_stdio_spec_env(spec, global_env)
        else:
            out[name] = spec
    return out


def list_env_items(path: Path) -> list[dict[str, str]]:
    return [{"key": k, "value": v} for k, v in sorted(load_env_file(path).items())]
