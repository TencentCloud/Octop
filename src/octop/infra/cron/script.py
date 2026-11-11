"""Guard scripts for cron jobs.

A job may declare a script that runs before any delivery. The script decides
whether the run does anything at all:

* exit 0 with output       -> the run proceeds; the output becomes the input.
* exit 75, or empty output -> the run is skipped (no model call, no delivery).
* any other exit code, or a timeout -> the run fails without delivering.

The guard runs outside the channel session lock (CronJob.run), so a slow
script never blocks the conversation it may or may not write to.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shlex
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)

MAX_OUTPUT_BYTES = 64 * 1024
# Hard ceiling for captured stdout when max_text_chars is large.
MAX_CAPTURE_BYTES = 16 * 1024 * 1024
DEFAULT_TIMEOUT_SECONDS = 60
MAX_TIMEOUT_SECONDS = 600
DEBUG_STDOUT_CHARS = 4000
DEBUG_STDERR_CHARS = 1000
MAX_ARGS = 64
MAX_ARG_CHARS = 2048
MAX_ENV_KEYS = 32
MAX_ENV_VALUE_CHARS = 4096
MAX_ENV_TOTAL_CHARS = 16384
_ENV_KEY_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
# Loader hooks would change what the script can execute, not just what it reads.
_ENV_DENY_PREFIXES = ("LD_", "DYLD_")
_ENV_DENY_NAMES = frozenset(
    {
        "PATH",
        "PYTHONPATH",
        "PYTHONHOME",
        "PYTHONSTARTUP",
        "BASH_ENV",
        "ENV",
        "NODE_OPTIONS",
    }
)
# Kept from the host so proxy/TLS setups and Windows still work.
_ENV_PASSTHROUGH = (
    "HOME",
    "SYSTEMROOT",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "REQUESTS_CA_BUNDLE",
    "CURL_CA_BUNDLE",
)

ScriptStatus = Literal["ok", "error"]
GuardAction = Literal["skip", "notify", "agent"]
GUARD_ACTIONS: tuple[str, ...] = ("skip", "notify", "agent")
GUARD_ACTIONS_HINT = ", ".join(GUARD_ACTIONS)
MIN_DECISION_TEXT_CHARS = 1_000
MAX_DECISION_TEXT_CHARS = 200_000
MAX_DECISION_TEXT_CHARS_CAP = 2_000_000
MAX_DECISION_META_CHARS = 4000


class ScriptSpecError(ValueError):
    """A script_spec that cannot be trusted or executed."""


@dataclass(frozen=True)
class ScriptSpec:
    """A guard script, always relative to the agent workspace."""

    path: str
    args: tuple[str, ...] = ()
    timeout_seconds: int = DEFAULT_TIMEOUT_SECONDS
    # None means "inherit the stored env" on update; {} clears it.
    env: dict[str, str] | None = None
    # Ceiling for the decision text; large payloads are legitimate for mail.
    max_text_chars: int = MAX_DECISION_TEXT_CHARS

    @classmethod
    def parse(cls, raw: Any) -> ScriptSpec | None:
        """Build a spec from a JSON string (DB row) or a mapping (API body)."""
        if raw is None or raw == "":
            return None
        if isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except ValueError as exc:
                raise ScriptSpecError(f"script_spec is not valid JSON: {exc}") from exc
        if not isinstance(raw, dict):
            raise ScriptSpecError("script_spec must be an object")
        path = str(raw.get("path") or "").strip()
        if not path:
            raise ScriptSpecError("script_spec.path must not be empty")
        _check_path(path)
        args = _parse_args(raw.get("args"))
        timeout = raw.get("timeout_seconds", DEFAULT_TIMEOUT_SECONDS)
        try:
            timeout_int = int(timeout)
        except (TypeError, ValueError) as exc:
            raise ScriptSpecError("script_spec.timeout_seconds must be an integer") from exc
        if not 1 <= timeout_int <= MAX_TIMEOUT_SECONDS:
            raise ScriptSpecError(
                f"script_spec.timeout_seconds must be between 1 and {MAX_TIMEOUT_SECONDS}"
            )
        max_text = raw.get("max_text_chars", MAX_DECISION_TEXT_CHARS)
        try:
            max_text_int = int(max_text)
        except (TypeError, ValueError) as exc:
            raise ScriptSpecError(
                "script_spec.max_text_chars must be an integer"
            ) from exc
        if not MIN_DECISION_TEXT_CHARS <= max_text_int <= MAX_DECISION_TEXT_CHARS_CAP:
            raise ScriptSpecError(
                "script_spec.max_text_chars must be between "
                f"{MIN_DECISION_TEXT_CHARS} and {MAX_DECISION_TEXT_CHARS_CAP}"
            )
        return cls(
            path=path,
            args=args,
            timeout_seconds=timeout_int,
            env=_parse_env(raw.get("env")),
            max_text_chars=max_text_int,
        )

    def to_json(self) -> str:
        payload: dict[str, Any] = {
            "path": self.path,
            "args": list(self.args),
            "timeout_seconds": self.timeout_seconds,
            "max_text_chars": self.max_text_chars,
        }
        if self.env is not None:
            payload["env"] = dict(self.env)
        return json.dumps(payload, ensure_ascii=False)


class GuardProtocolError(ValueError):
    """The script did not print the required JSON decision."""


@dataclass(frozen=True)
class GuardDecision:
    """One decision object, shared by guard scripts and supervised events.

    ``event_id`` is optional everywhere: supervised tasks use it for dedupe and
    result correlation, guard scripts simply ignore it.
    """

    action: GuardAction
    text: str = ""
    meta: dict[str, Any] | None = None
    event_id: str | None = None


def parse_decision(
    raw: str,
    *,
    max_text_chars: int = MAX_DECISION_TEXT_CHARS,
    default_action: GuardAction | None = None,
) -> GuardDecision:
    """Parse the mandatory JSON envelope printed by a guard script or daemon event.

    ``default_action`` lets a supervised task fall back to its configured task
    type when an event omits ``action``. An explicit but invalid value is still
    rejected: only a missing key falls back.
    """
    text = (raw or "").strip()
    if not text:
        raise GuardProtocolError(
            "guard script produced no output; expected a JSON decision"
        )
    try:
        payload = json.loads(text)
    except ValueError as exc:
        raise GuardProtocolError(f"guard script output is not valid JSON: {exc}") from exc
    if not isinstance(payload, dict):
        raise GuardProtocolError("guard script output must be a JSON object")
    action = payload.get("action")
    if action is None and default_action is not None:
        action = default_action
    if not isinstance(action, str) or action not in GUARD_ACTIONS:
        raise GuardProtocolError(
            "guard script decision is missing a valid action "
            f"(expected one of: {GUARD_ACTIONS_HINT})"
        )
    body = payload.get("text") or ""
    if not isinstance(body, str):
        raise GuardProtocolError("guard script decision text must be a string")
    body = body.strip()
    if len(body) > max_text_chars:
        raise GuardProtocolError(
            f"guard script decision text exceeds {max_text_chars} characters"
        )
    if action == "notify" and not body:
        raise GuardProtocolError(
            "guard script decision notify requires a non-empty text"
        )
    meta = payload.get("meta")
    if meta is not None and not isinstance(meta, dict):
        raise GuardProtocolError("guard script decision meta must be an object")
    if (
        meta is not None
        and len(json.dumps(meta, ensure_ascii=False)) > MAX_DECISION_META_CHARS
    ):
        raise GuardProtocolError(
            f"guard script decision meta exceeds {MAX_DECISION_META_CHARS} characters"
        )
    raw_id = payload.get("id")
    event_id = raw_id.strip() if isinstance(raw_id, str) else None
    return GuardDecision(
        action=action,
        text=body,
        meta=meta,
        event_id=event_id or None,
    )


@dataclass(frozen=True)
class ScriptResult:
    status: ScriptStatus
    stdout: str = ""
    code: int = 0
    detail: str = ""
    stderr: str = ""
    decision: GuardDecision | None = None
    raw: str = ""

    def to_debug(self, *, at: int) -> dict[str, Any]:
        """Bounded snapshot stored on the job row for the dashboard."""
        return {
            "at": at,
            "status": self.status,
            "code": self.code,
            "action": self.decision.action if self.decision else None,
            "detail": self.detail[:DEBUG_STDERR_CHARS],
            "stdout": self.stdout[:DEBUG_STDOUT_CHARS],
            "stderr": self.stderr[:DEBUG_STDERR_CHARS],
            "raw": self.raw[:DEBUG_STDOUT_CHARS],
        }




def _parse_args(raw: Any) -> tuple[str, ...]:
    """Normalise args: each element is shell-split, so "a b" pasted as one tag works."""
    if raw is None or raw == "":
        return ()
    if isinstance(raw, str):
        raw = [raw]
    if not isinstance(raw, list):
        raise ScriptSpecError("script_spec.args must be a list of strings")
    out: list[str] = []
    for item in raw:
        text = str(item).strip()
        if not text:
            continue
        try:
            out.extend(shlex.split(text))
        except ValueError as exc:
            raise ScriptSpecError(f"script_spec.args is not parseable: {exc}") from exc
    if len(out) > MAX_ARGS:
        raise ScriptSpecError(f"script_spec.args supports at most {MAX_ARGS} values")
    for value in out:
        if len(value) > MAX_ARG_CHARS:
            raise ScriptSpecError(
                f"script_spec.args value exceeds {MAX_ARG_CHARS} characters"
            )
    return tuple(out)


def _parse_env(raw: Any) -> dict[str, str] | None:
    """Validate the per-job environment. None = inherit, {} = clear."""
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ScriptSpecError("script_spec.env must be an object of string values")
    if len(raw) > MAX_ENV_KEYS:
        raise ScriptSpecError(f"script_spec.env supports at most {MAX_ENV_KEYS} keys")
    env: dict[str, str] = {}
    total = 0
    for key, value in raw.items():
        name = str(key)
        if not _ENV_KEY_RE.fullmatch(name):
            raise ScriptSpecError(f"script_spec.env key {name!r} is not a valid variable name")
        if name in _ENV_DENY_NAMES or name.startswith(_ENV_DENY_PREFIXES):
            raise ScriptSpecError(f"script_spec.env key {name!r} is reserved")
        if not isinstance(value, str):
            raise ScriptSpecError(f"script_spec.env[{name!r}] must be a string")
        if len(value) > MAX_ENV_VALUE_CHARS:
            raise ScriptSpecError(
                f"script_spec.env[{name!r}] exceeds {MAX_ENV_VALUE_CHARS} characters"
            )
        total += len(name) + len(value)
        env[name] = value
    if total > MAX_ENV_TOTAL_CHARS:
        raise ScriptSpecError(f"script_spec.env exceeds {MAX_ENV_TOTAL_CHARS} characters")
    return env


def _check_path(path: str) -> None:
    candidate = Path(path)
    if candidate.is_absolute():
        raise ScriptSpecError("script_spec.path must be relative to the agent workspace")
    if any(part in {"..", ""} for part in candidate.parts):
        raise ScriptSpecError("script_spec.path must not contain ..")
    if path.startswith("~"):
        raise ScriptSpecError("script_spec.path must not start with ~")


def script_env(base_dir: Path, extra: dict[str, str] | None = None) -> dict[str, str]:
    """Minimal host env plus the job-declared variables; OCTOP_HOME cannot be overridden."""
    env = {
        "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
        "LANG": os.environ.get("LANG", "C.UTF-8"),
        "LC_ALL": os.environ.get("LC_ALL", "C.UTF-8"),
        "PYTHONUNBUFFERED": "1",
    }
    for name in _ENV_PASSTHROUGH:
        value = os.environ.get(name)
        if value:
            env[name] = value
    tz = os.environ.get("TZ", "").strip()
    if tz:
        env["TZ"] = tz
    if extra:
        env.update(extra)
    env["OCTOP_HOME"] = str(PathLayout.from_env().root)
    return env


def resolve_script_path(spec: ScriptSpec, base_dir: Path) -> Path:
    """Resolve a guard script inside the workspace, or raise ScriptSpecError."""
    try:
        root = base_dir.resolve()
        resolved = (base_dir / spec.path).resolve()
    except OSError as exc:
        raise ScriptSpecError(f"cannot resolve script path: {exc}") from exc
    if not resolved.is_relative_to(root):
        raise ScriptSpecError("script path escapes the agent workspace")
    if not resolved.is_file():
        raise ScriptSpecError(f"script not found in the agent workspace: {spec.path}")
    # Python guards run through Octop's interpreter: no shebang, no exec bit.
    if python_prefix(resolved) is None and not os.access(resolved, os.X_OK):
        raise ScriptSpecError(
            f"script is not executable: {spec.path} (chmod +x, or name it *.py)"
        )
    return resolved


def python_prefix(resolved: Path) -> list[str] | None:
    """Octop's interpreter for .py (any case) and for shebang-python files."""
    if resolved.suffix.lower() == ".py":
        return [sys.executable, str(resolved)]
    try:
        with resolved.open("rb") as handle:
            head = handle.read(128)
    except OSError:
        return None
    first = head.split(b"\n", 1)[0].lower()
    if head.startswith(b"#!") and b"python" in first:
        return [sys.executable, str(resolved)]
    return None


def script_argv(resolved: Path, spec: ScriptSpec) -> list[str]:
    """Interpreter prefix for python guards, direct exec for everything else."""
    prefix = python_prefix(resolved) or [str(resolved)]
    return [*prefix, *spec.args]


async def run_script(
    spec: ScriptSpec,
    *,
    payload: dict[str, Any],
    base_dir: Path,
) -> ScriptResult:
    """Run one guard script from the agent workspace and classify its outcome."""
    try:
        resolved = resolve_script_path(spec, base_dir)
        root_resolved = base_dir.resolve()
    except ScriptSpecError as exc:
        return ScriptResult("error", detail=str(exc))

    stdin_payload = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    try:
        proc = await asyncio.create_subprocess_exec(
            *script_argv(resolved, spec),
            cwd=str(root_resolved),
            env=script_env(root_resolved, spec.env),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
    except OSError as exc:
        return ScriptResult("error", detail=f"cannot start script: {exc}")

    try:
        out, err = await asyncio.wait_for(
            proc.communicate(stdin_payload),
            timeout=spec.timeout_seconds,
        )
    except TimeoutError:
        try:
            proc.kill()
        except ProcessLookupError:
            pass
        await proc.wait()
        return ScriptResult(
            "error", detail=f"script timed out after {spec.timeout_seconds}s"
        )

    # UTF-8 uses up to 4 bytes per char; the JSON envelope needs a little more.
    capture = min(MAX_CAPTURE_BYTES, max(MAX_OUTPUT_BYTES, spec.max_text_chars * 4 + 64 * 1024))
    stdout = out[:capture].decode("utf-8", "replace").strip()
    stderr = err[:MAX_OUTPUT_BYTES].decode("utf-8", "replace").strip()
    code = proc.returncode if proc.returncode is not None else -1
    logger.debug("guard script %s finished code=%s stdout=%d bytes", spec.path, code, len(stdout))
    if code != 0:
        return ScriptResult(
            "error", stdout, code, detail=stderr or f"exit {code}", stderr=stderr, raw=stdout
        )
    try:
        decision = parse_decision(stdout, max_text_chars=spec.max_text_chars)
    except GuardProtocolError as exc:
        return ScriptResult("error", stdout, code, detail=str(exc), stderr=stderr, raw=stdout)
    return ScriptResult(
        "ok",
        decision.text,
        code,
        stderr=stderr,
        decision=decision,
        raw=stdout,
    )
