"""Guard scripts: spec validation and outcome classification."""

from __future__ import annotations

import json
import os
import shlex
from pathlib import Path

import pytest

from octop.infra.cron.script import (
    ScriptSpec,
    ScriptSpecError,
    resolve_script_path,
    run_script,
)

posix_only = pytest.mark.skipif(os.name != "posix", reason="guard scripts need POSIX exec bits")


def _write_script(directory: Path, body: str, name: str = "guard.sh") -> Path:
    path = directory / name
    path.write_text("#!/bin/sh\n" + body, encoding="utf-8")
    path.chmod(0o755)
    return path


def test_parse_accepts_mapping_and_json() -> None:
    spec = ScriptSpec.parse({"path": "mail.sh", "args": ["--a"], "timeout_seconds": 5})
    assert spec is not None
    assert spec.path == "mail.sh"
    assert spec.args == ("--a",)
    assert spec.timeout_seconds == 5
    assert ScriptSpec.parse(spec.to_json()) == spec
    assert ScriptSpec.parse(None) is None
    assert ScriptSpec.parse("") is None


@pytest.mark.parametrize("path", ["/etc/passwd", "../escape.sh", "a/../../b.sh", "~/x.sh", ""])
def test_parse_rejects_untrusted_paths(path: str) -> None:
    with pytest.raises(ScriptSpecError):
        ScriptSpec.parse({"path": path})


@pytest.mark.parametrize("timeout", [0, -1, 601, "abc"])
def test_parse_rejects_bad_timeout(timeout: object) -> None:
    with pytest.raises(ScriptSpecError):
        ScriptSpec.parse({"path": "mail.sh", "timeout_seconds": timeout})


@posix_only
async def test_run_script_returns_output(tmp_path: Path) -> None:
    body = "cat >/dev/null; echo " + shlex.quote(
        json.dumps({"action": "agent", "text": "hello"})
    )
    _write_script(tmp_path, body + "\n")
    result = await run_script(
        ScriptSpec(path="guard.sh"),
        payload={"cron_id": "c1"},
        base_dir=tmp_path,
    )
    assert result.status == "ok"
    assert result.decision is not None
    assert result.decision.action == "agent"
    assert result.stdout == "hello"


@posix_only
async def test_empty_output_is_an_error(tmp_path: Path) -> None:
    _write_script(tmp_path, "exit 0\n")
    result = await run_script(
        ScriptSpec(path="guard.sh"),
        payload={},
        base_dir=tmp_path,
    )
    assert result.status == "error"
    assert "expected a JSON decision" in result.detail


@posix_only
async def test_nonzero_exit_is_an_error(tmp_path: Path) -> None:
    _write_script(tmp_path, "echo pending && exit 75\n")
    result = await run_script(
        ScriptSpec(path="guard.sh"),
        payload={},
        base_dir=tmp_path,
    )
    assert result.status == "error"


@posix_only
async def test_failure_reports_stderr(tmp_path: Path) -> None:
    _write_script(tmp_path, "echo boom >&2 && exit 2\n")
    result = await run_script(
        ScriptSpec(path="guard.sh"),
        payload={},
        base_dir=tmp_path,
    )
    assert result.status == "error"
    assert result.code == 2
    assert "boom" in result.detail


@posix_only
async def test_timeout_is_an_error(tmp_path: Path) -> None:
    _write_script(tmp_path, "sleep 5\n")
    result = await run_script(
        ScriptSpec(path="guard.sh", timeout_seconds=1),
        payload={},
        base_dir=tmp_path,
    )
    assert result.status == "error"
    assert "timed out" in result.detail


async def test_missing_script_is_an_error(tmp_path: Path) -> None:
    result = await run_script(ScriptSpec(path="nope.sh"), payload={}, base_dir=tmp_path)
    assert result.status == "error"
    assert "not found" in result.detail


async def test_escaping_the_scripts_dir_is_an_error(tmp_path: Path) -> None:
    outside = tmp_path.parent / "escape.sh"
    outside.write_text("#!/bin/sh\necho hi\n", encoding="utf-8")
    outside.chmod(0o755)
    root = tmp_path / "scripts"
    root.mkdir()
    result = await run_script(ScriptSpec(path="../escape.sh"), payload={}, base_dir=root)
    assert result.status == "error"
    assert "escapes" in result.detail


def test_parse_env_roundtrip() -> None:
    spec = ScriptSpec.parse({"path": "m.sh", "env": {"MAIL_TOKEN": "s3cret"}})
    assert spec is not None
    assert spec.env == {"MAIL_TOKEN": "s3cret"}
    assert ScriptSpec.parse(spec.to_json()) == spec


def test_parse_env_absent_means_inherit() -> None:
    spec = ScriptSpec.parse({"path": "m.sh"})
    assert spec is not None
    assert spec.env is None
    assert "env" not in json.loads(spec.to_json())


@pytest.mark.parametrize(
    "env",
    [
        {"bad key": "x"},
        {"1TOKEN": "x"},
        {"LD_PRELOAD": "/tmp/x.so"},
        {"TOKEN": 1},
    ],
)
def test_parse_env_rejects_invalid_entries(env: dict[str, object]) -> None:
    with pytest.raises(ScriptSpecError):
        ScriptSpec.parse({"path": "m.sh", "env": env})


@posix_only
async def test_env_reaches_the_script(tmp_path: Path) -> None:
    _write_script(tmp_path, "printf %s \"$MAIL_TOKEN\"\n")
    result = await run_script(
        ScriptSpec(path="guard.sh", env={"MAIL_TOKEN": "s3cret"}),
        payload={},
        base_dir=tmp_path,
    )
    assert result.status == "ok"
    assert result.stdout == "s3cret"


@posix_only
async def test_octop_home_cannot_be_overridden(
    tmp_path: Path, monkeypatch
) -> None:
    home = tmp_path / "octop-home"
    monkeypatch.setenv("OCTOP_HOME", str(home))
    _write_script(tmp_path, "printf %s \"$OCTOP_HOME\"\n")
    result = await run_script(
        ScriptSpec(path="guard.sh", env={"OCTOP_HOME": "/elsewhere"}),
        payload={},
        base_dir=tmp_path,
    )
    assert result.status == "ok"
    assert result.stdout == str(home)


def test_public_dict_never_exposes_env_values() -> None:
    from octop.infra.db.repos.cron import _decode_script

    decoded = _decode_script('{"path": "m.sh", "env": {"MAIL_TOKEN": "s3cret"}}')
    assert decoded is not None
    assert decoded["env_keys"] == ["MAIL_TOKEN"]
    assert "env" not in decoded



def test_resolve_script_path_rejects_missing(tmp_path: Path) -> None:
    with pytest.raises(ScriptSpecError):
        resolve_script_path(ScriptSpec(path="nope.sh"), tmp_path)


@posix_only
def test_resolve_script_path_requires_exec_bit(tmp_path: Path) -> None:
    path = tmp_path / "guard.sh"
    path.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    path.chmod(0o644)
    with pytest.raises(ScriptSpecError):
        resolve_script_path(ScriptSpec(path="guard.sh"), tmp_path)



@pytest.mark.asyncio
async def test_python_guard_needs_no_exec_bit(tmp_path: Path) -> None:
    path = tmp_path / "guard.py"
    path.write_text(
        "import json\n"
        + 'print(json.dumps({"action": "agent", "text": "from-py"}))\n',
        encoding="utf-8",
    )
    path.chmod(0o644)
    result = await run_script(
        ScriptSpec(path="guard.py"), payload={}, base_dir=tmp_path
    )
    assert result.status == "ok"
    assert result.stdout == "from-py"
    assert result.decision is not None and result.decision.action == "agent"



@pytest.mark.asyncio
async def test_python_guard_matches_case_and_shebang(tmp_path: Path) -> None:
    (tmp_path / "POLL.PY").write_text(
        'print(json.dumps({"action": "skip"}))\n', encoding="utf-8"
    )
    upper = await run_script(ScriptSpec(path="POLL.PY"), payload={}, base_dir=tmp_path)
    assert upper.status == "ok"
    assert upper.decision is not None and upper.decision.action == "skip"

    (tmp_path / "guard").write_text(
        "#!/usr/bin/env python3\n"
        + 'print(json.dumps({"action": "agent", "text": "shebang"}))\n',
        encoding="utf-8",
    )
    shebang = await run_script(ScriptSpec(path="guard"), payload={}, base_dir=tmp_path)
    assert shebang.status == "ok"
    assert shebang.stdout == "shebang"



def test_args_are_shell_split() -> None:
    spec = ScriptSpec.parse({"path": "p.py", "args": ["--agent test-agent"]})
    assert spec is not None
    assert spec.args == ("--agent", "test-agent")
    assert ScriptSpec.parse(spec.to_json()).args == spec.args


def test_args_keep_quoted_spaces() -> None:
    spec = ScriptSpec.parse({"path": "p.py", "args": ["--query", '"a b"']})
    assert spec is not None
    assert spec.args == ("--query", "a b")



def test_parse_decision_default_action_only_when_absent() -> None:
    decision = parse_decision('{"text": "x"}', default_action="notify")
    assert decision.action == "notify"
    with pytest.raises(GuardProtocolError):
        parse_decision('{"action": "nope", "text": "x"}', default_action="notify")
    with pytest.raises(GuardProtocolError):
        parse_decision('{"text": "x"}')



def test_parse_decision_extracts_optional_id() -> None:
    decision = parse_decision('{"action": "agent", "text": "x", "id": " msg_1 "}')
    assert decision.event_id == "msg_1"

    # A guard script may include an id; it is simply carried, never required.
    without = parse_decision('{"action": "agent", "text": "x"}')
    assert without.event_id is None



def test_script_spec_max_text_chars_is_configurable() -> None:
    spec = ScriptSpec.parse({"path": "mail.sh", "max_text_chars": 500_000})
    assert spec is not None
    assert spec.max_text_chars == 500_000
    assert ScriptSpec.parse(spec.to_json()) == spec

    default = ScriptSpec.parse({"path": "mail.sh"})
    assert default is not None
    assert default.max_text_chars == 200_000

    with pytest.raises(ScriptSpecError):
        ScriptSpec.parse({"path": "mail.sh", "max_text_chars": 10})

