"""The coding agent against a fake model: approval, isolation, the full-screen app."""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from octop_harness import ModelConfig, ProviderConfig
from rich.cells import cell_len
from rich.text import Text
from textual import events
from textual.widgets import OptionList, Static

from octop.code import agent as coding
from octop.code.app import CodeApp, CodeContext, _short
from octop.code.policy import auto_editable, command_key, describe_action, session_key
from octop.code.session import list_sessions, save_session
from octop.code.shell import INTERRUPTED, ProjectShell
from octop.code.turn import run_turn
from octop.code.widgets import (
    Approval,
    Composer,
    Note,
    Reply,
    Splash,
    SubagentScreen,
    ToolBlock,
    UserMessage,
)
from octop.infra.errors import OctopError

requires_project_harness = pytest.mark.skipif(
    not coding.supports_project_sessions(),
    reason="Project sessions require TencentCloud/octop-harness#437",
)

_CALLS = [
    ("write_file", {"file_path": "/kept.txt", "content": "hi\n"}),
    ("execute", {"command": "echo ran > ran.txt"}),
]


class _Model(BaseHTTPRequestHandler):
    tools: set[str] = set()

    def log_message(self, *args: Any) -> None:
        pass

    def do_POST(self) -> None:  # noqa: N802
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        type(self).tools |= {t["function"]["name"] for t in body.get("tools", [])}
        done = sum(1 for m in body["messages"] if m["role"] == "tool")
        message: dict[str, Any] = {"role": "assistant", "content": "all done"}
        if done < len(_CALLS):
            name, args = _CALLS[done]
            function = {"name": name, "arguments": json.dumps(args)}
            call = {"index": 0, "id": f"c{done}", "type": "function", "function": function}
            message = {"role": "assistant", "content": None, "tool_calls": [call]}
        choice = {"index": 0, "delta": message, "finish_reason": None}
        chunk = {"id": "x", "object": "chat.completion.chunk", "created": 0, "model": "m"}
        payload = f"data: {json.dumps({**chunk, 'choices': [choice]})}\n\ndata: [DONE]\n\n".encode()
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("content-length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


@pytest.fixture
def model_url():
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Model)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}/v1"
    server.shutdown()
    server.server_close()


def _services(tmp_path: Path) -> SimpleNamespace:
    home = tmp_path / "octop" / "agents" / "a1"
    home.mkdir(parents=True)
    row = SimpleNamespace(
        agent_id="a1",
        user_id=1,
        kind="expert",
        default_model=None,
        config_json=json.dumps({"workspace_dir": str(home)}),
    )
    user = SimpleNamespace(role="user", locale="en")
    return SimpleNamespace(
        agent_repo=SimpleNamespace(get=lambda _id: row),
        user_repo=SimpleNamespace(get=lambda _id: user),
        provider_repo=None,
        settings_repo=SimpleNamespace(get_active_model=lambda: (None, None)),
        paths=SimpleNamespace(root=tmp_path / "octop"),
        config=SimpleNamespace(default_timezone="UTC"),
    )


def _fake_providers(monkeypatch: pytest.MonkeyPatch, url: str) -> None:
    provider = ProviderConfig("p", base_url=url, api_key="sk-xxx", models=[ModelConfig("m", "m")])
    store = SimpleNamespace(
        build_harness_configs=lambda: [provider],
        resolve_explicit_default_model=lambda _row, _cfg: None,
        is_model_ref_usable=lambda ref: ref == "p/m",
        resolve_first_model_ref=lambda: "p/m",
    )
    monkeypatch.setattr(coding, "ProviderStore", lambda **_kw: store)


def _app(tmp_path: Path, agent: Any, project: Path, shell: ProjectShell) -> CodeApp:
    return CodeApp(
        CodeContext(
            agent=agent,
            shell=shell,
            agent_id="a1",
            expert="Coder",
            project=project,
            home=tmp_path / "octop",
            expert_home=tmp_path / "octop" / "agents" / "a1",
            locale="en",
            welcome="Tell me what you need",
            quick=[("Plan", "Make a plan first")],
        )
    )


def _fake_agent(**methods: Any) -> SimpleNamespace:
    config = SimpleNamespace(default_model="p/m", providers=[])
    return SimpleNamespace(config=config, cancel=lambda _thread: None, **methods)


async def _until(pilot: Any, done: Callable[[], object], seconds: float = 20) -> None:
    deadline = time.monotonic() + seconds
    while not done():
        assert time.monotonic() < deadline, "timed out"
        await pilot.pause(0.05)


def _screen(app: CodeApp) -> str:
    out = []
    for block in app.query(ToolBlock):
        out.append(f"{block.tool} {block.args.get('command') or block.args.get('file_path')}")
    out += [reply.source for reply in app.query(Reply)]
    return "\n".join(out)


@requires_project_harness
@pytest.mark.parametrize("approve", [True, False])
async def test_tools_run_in_project_only_after_approval(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, model_url: str, approve: bool
) -> None:
    _fake_providers(monkeypatch, model_url)
    project = tmp_path / "project"
    project.mkdir()
    shell = ProjectShell(root_dir=project, virtual_mode=True)
    _Model.tools = set()
    agent = coding.build_coding_agent(
        _services(tmp_path), agent_id="a1", user_id=1, project=project, shell=shell
    )
    app = _app(tmp_path, agent, project, shell)
    seen: list[list[str]] = []
    try:
        async with app.run_test(size=(100, 40)) as pilot:
            await pilot.press("g", "o", "enter")
            approval = app.query_one(Approval)
            answered = None
            for _ in _CALLS:
                await _until(
                    pilot,
                    lambda previous=answered: approval.waiting and approval._answer is not previous,
                )
                seen.append(sorted(p.name for p in project.iterdir()))
                await pilot.pause(Approval.GUARD)
                answered = approval._answer
                await pilot.press("enter" if approve else "escape")
                await _until(pilot, answered.done)
            await _until(pilot, lambda: not app.session.running)
            screen = _screen(app)
            if approve:
                from octop.code.rewind import rewind

                home = app.ctx.expert_home
                target = project / "kept.txt"
                original = target.read_bytes()
                target.write_bytes(b"external")
                assert rewind(home, app.session.thread_id, agent.workspace, False) is None
                assert target.read_bytes() == b"external"
                target.write_bytes(b"\xff")
                assert rewind(home, app.session.thread_id, agent.workspace, False) is None
                assert target.read_bytes() == b"\xff"
                target.write_bytes(original)
                assert rewind(home, app.session.thread_id, agent.workspace, False)
                assert not target.exists()
                assert rewind(home, app.session.thread_id, agent.workspace, True)
                assert target.read_bytes() == original
                await app.session._command("/fork experiment")
                assert app.session.thread_id.startswith("octop-")
                assert (
                    list_sessions(app.session._session_store(), project)[0]["parent"]
                    != app.session.thread_id
                )
                assert await agent.aget_history(app.session.thread_id)
    finally:
        await agent.aclose()

    assert "write_file /kept.txt" in screen and "execute echo ran > ran.txt" in screen
    assert "all done" in screen
    assert seen[0] == []  # nothing happened before the first approval
    expected = ["kept.txt", "ran.txt"] if approve else []
    assert sorted(p.name for p in project.iterdir()) == expected
    assert not _Model.tools & coding.DISABLED_TOOLS
    assert {"write_file", "execute"} <= _Model.tools
    store = tmp_path / "octop" / "agents" / "a1" / "code_sessions.json"
    assert list_sessions(store, project)[-1]["title"] == "go"
    assert not (tmp_path / "octop" / "code_sessions.json").exists()


@requires_project_harness
async def test_auto_edit_still_asks_for_commands(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, model_url: str
) -> None:
    _fake_providers(monkeypatch, model_url)
    project = tmp_path / "project"
    project.mkdir()
    shell = ProjectShell(root_dir=project, virtual_mode=True)
    agent = coding.build_coding_agent(
        _services(tmp_path), agent_id="a1", user_id=1, project=project, shell=shell
    )
    app = _app(tmp_path, agent, project, shell)
    try:
        async with app.run_test(size=(100, 40)) as pilot:
            await pilot.press("shift+tab", "g", "o", "enter")
            approval = app.query_one(Approval)
            await _until(pilot, lambda: approval.waiting)
            assert (project / "kept.txt").exists() and not (project / "ran.txt").exists()
            await pilot.pause(Approval.GUARD)
            await pilot.press("escape")
            await _until(pilot, lambda: not app.session.running)
    finally:
        await agent.aclose()


@requires_project_harness
async def test_yolo_runs_writes_and_commands_without_asking(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, model_url: str
) -> None:
    _fake_providers(monkeypatch, model_url)
    project = tmp_path / "project"
    project.mkdir()
    shell = ProjectShell(root_dir=project, virtual_mode=True)
    agent = coding.build_coding_agent(
        _services(tmp_path), agent_id="a1", user_id=1, project=project, shell=shell
    )
    app = _app(tmp_path, agent, project, shell)
    try:
        async with app.run_test(size=(100, 40)) as pilot:
            await pilot.press(*"/yolo", "enter")
            await _until(pilot, lambda: app.session.yolo)
            await pilot.press("g", "o", "enter")
            await _until(
                pilot,
                lambda: (project / "kept.txt").exists() and (project / "ran.txt").exists(),
            )
            assert not app.query_one(Approval).waiting
            await _until(pilot, lambda: not app.session.running)
            await pilot.press(*"/yolo", "enter")
            await _until(pilot, lambda: not app.session.yolo)
    finally:
        await agent.aclose()


async def test_typing_does_not_approve_by_accident(tmp_path: Path) -> None:
    resumed: list[list[dict[str, Any]]] = []
    release = asyncio.Event()
    request = {"action_requests": [{"name": "execute", "args": {"command": "rm x"}}]}

    async def stream(_request: dict[str, Any]) -> Any:
        await release.wait()
        # Octop's stream compat patch can deliver the same event twice.
        yield {"type": "hitl_required", "request": request}
        yield {"type": "hitl_required", "request": request}

    async def resume_hitl(_thread: str, decisions: list[dict[str, Any]], **kwargs: Any) -> Any:
        resumed.append(decisions)
        yield {"type": "done"}

    agent = _fake_agent(stream=stream, resume_hitl=resume_hitl)
    app = _app(tmp_path, agent, tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("g", "o", "enter", "n", "e", "x", "t")
        release.set()
        approval = app.query_one(Approval)
        await _until(pilot, lambda: approval.waiting)
        await pilot.press("enter", "1")
        assert approval.waiting and not resumed
        await pilot.pause(Approval.GUARD)
        await pilot.press("enter")
        await _until(pilot, lambda: not app.session.running)
        assert app.query_one(Composer).text == "next"
    assert resumed == [[{"type": "approve"}]]


async def test_reject_with_a_reason(tmp_path: Path) -> None:
    resumed: list[list[dict[str, Any]]] = []

    async def stream(_request: dict[str, Any]) -> Any:
        action = {"name": "execute", "args": {"command": "pytest"}}
        yield {"type": "hitl_required", "request": {"action_requests": [action]}}

    async def resume_hitl(_thread: str, decisions: list[dict[str, Any]], **kwargs: Any) -> Any:
        resumed.append(decisions)
        yield {"type": "done"}

    agent = _fake_agent(stream=stream, resume_hitl=resume_hitl)
    app = _app(tmp_path, agent, tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("g", "o", "enter")
        approval = app.query_one(Approval)
        await _until(pilot, lambda: approval.waiting)
        await pilot.pause(Approval.GUARD)
        await pilot.press("3", "n", "o", "enter")
        await _until(pilot, lambda: not app.session.running)
    assert resumed == [[{"type": "reject", "message": "The user rejected this: no"}]]


async def test_start_screen_menus_and_exit(tmp_path: Path) -> None:
    (tmp_path / "hello.py").write_text("")
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        assert app.query(Splash)
        composer = app.query_one(Composer)
        await pilot.press("1")
        assert composer.text == "Make a plan first"
        await pilot.press("escape", "@", "h", "e", "l", "tab")
        assert composer.text == "@hello.py "
        await pilot.press("escape", "slash", "h")
        assert app.query_one("#menu", OptionList).display
        await pilot.press("enter")
        await _until(pilot, lambda: app.screen.query("#sheet-box"))
        assert app.query(Splash)
        await pilot.press("escape")
        await pilot.press("ctrl+c")
        assert app.is_running
        await pilot.press("ctrl+c")
    assert app.return_value == ""


async def test_exit_word_leaves(tmp_path: Path) -> None:
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(60, 20)) as pilot:
        await pilot.press("e", "x", "i", "t", "enter")
    assert app.return_value == ""


async def test_messages_sent_while_running_are_queued(tmp_path: Path) -> None:
    sent: list[str] = []
    release = asyncio.Event()

    async def stream(request: dict[str, Any]) -> Any:
        sent.append(request["messages"][0]["content"])
        await release.wait()
        yield {"type": "token", "content": "ok"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("a", "enter", "b", "enter")
        assert app.session.queue == ["b"]
        release.set()
        await _until(pilot, lambda: len(sent) == 2 and not app.session.running)
    assert sent == ["a", "b"]


async def test_second_enter_steers_after_tools_and_hides_the_dropped_reply(
    tmp_path: Path,
) -> None:
    sent: list[str] = []
    waiting = asyncio.Event()
    cancelled = asyncio.Event()

    async def stream(request: dict[str, Any]) -> Any:
        sent.append(request["messages"][0]["content"])
        if len(sent) == 1:
            yield {"type": "tool_result", "messages": []}
            await waiting.wait()
            if cancelled.is_set():
                return
            yield {"type": "token", "content": "should drop"}
        else:
            yield {"type": "token", "content": "after steer"}

    agent = _fake_agent(stream=stream)

    def cancel(_thread: str) -> None:
        cancelled.set()
        waiting.set()

    agent.cancel = cancel
    app = _app(tmp_path, agent, tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("a", "enter")
        await _until(pilot, lambda: sent == ["a"] and app.session.running)
        await pilot.press("b", "enter", "enter")
        assert app.session.queue == []
        assert app.session.steers == ["b"]
        waiting.set()
        await _until(pilot, lambda: sent == ["a", "b"] and not app.session.running)
        assert "should drop" not in _screen(app)
        assert "after steer" in _screen(app)


async def test_typing_between_enters_queues_again(tmp_path: Path) -> None:
    release = asyncio.Event()

    async def stream(request: dict[str, Any]) -> Any:
        await release.wait()
        yield {"type": "token", "content": "ok"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("a", "enter", "b", "enter", "c", "enter")
        assert app.session.queue == ["b", "c"]
        assert app.session.steers == []
        release.set()
        await _until(pilot, lambda: not app.session.running and not app.session.queue)


async def test_up_arrow_edits_a_queued_message_in_place(tmp_path: Path) -> None:
    release = asyncio.Event()

    async def stream(request: dict[str, Any]) -> Any:
        await release.wait()
        yield {"type": "token", "content": "ok"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("a", "enter", "b", "enter", "c", "enter")
        await pilot.press("up")
        assert app.query_one(Composer).text == "c"
        await pilot.press("2")
        await pilot.press("enter")
        assert app.session.queue == ["b", "c2"]
        assert app.query_one(Composer).text == ""
        release.set()
        await _until(pilot, lambda: not app.session.running)


async def test_shell_command_output_goes_with_the_next_message(tmp_path: Path) -> None:
    sent: list[str] = []

    async def stream(request: dict[str, Any]) -> Any:
        sent.append(request["messages"][0]["content"])
        yield {"type": "token", "content": "ok"}

    shell = ProjectShell(root_dir=tmp_path, virtual_mode=True)
    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, shell)
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press(*"!echo marker", "enter")
        await _until(pilot, lambda: not app.session.running and app.query(ToolBlock))
        await pilot.press("h", "i", "enter")
        await _until(pilot, lambda: sent and not app.session.running)
    assert "marker" in sent[0] and sent[0].endswith("hi")


@pytest.mark.skipif(sys.platform == "win32", reason="sleep and wait are POSIX")
async def test_esc_kills_the_running_command(tmp_path: Path) -> None:
    shell = ProjectShell(root_dir=tmp_path, virtual_mode=True)
    app = _app(tmp_path, _fake_agent(), tmp_path, shell)
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press(*"!sleep 30 & wait", "enter")
        await _until(pilot, lambda: shell._running)
        started = time.monotonic()
        await pilot.press("escape")
        await _until(pilot, lambda: not app.session.running)
    assert time.monotonic() - started < 10


@pytest.mark.skipif(sys.platform == "win32", reason="sleep is POSIX")
def test_killed_command_reports_the_interrupt(tmp_path: Path) -> None:
    shell = ProjectShell(root_dir=tmp_path, virtual_mode=True)
    timer = threading.Timer(0.5, shell.kill_running)
    timer.start()
    result = shell.execute("sleep 30")
    assert result.output == INTERRUPTED and result.exit_code == 130
    assert shell.execute("echo again").output.strip() == "again"
    assert shell.execute("sleep 5", timeout=1).exit_code == 124


@requires_project_harness
async def test_the_globally_active_model_is_used(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = ProviderConfig(
        "p",
        base_url="http://127.0.0.1:1/v1",
        api_key="sk-xxx",
        models=[ModelConfig("first", "first"), ModelConfig("chosen", "chosen")],
    )
    store = SimpleNamespace(
        build_harness_configs=lambda: [provider],
        resolve_explicit_default_model=lambda _row, _cfg: None,
        is_model_ref_usable=lambda ref: ref == "p/chosen",
        resolve_first_model_ref=lambda: "p/first",
    )
    monkeypatch.setattr(coding, "ProviderStore", lambda **_kw: store)
    services = _services(tmp_path)
    services.settings_repo = SimpleNamespace(get_active_model=lambda: ("p", "chosen"))
    (tmp_path / "project").mkdir()
    agent = coding.build_coding_agent(
        services, agent_id="a1", user_id=1, project=tmp_path / "project"
    )
    try:
        assert agent.config.default_model == "p/chosen"
    finally:
        await agent.aclose()


@requires_project_harness
@pytest.mark.parametrize(
    ("relative", "config"),
    [(".", "/octop/config.json"), ("octop", "/config.json")],
)
async def test_project_may_contain_octop_home(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, relative: str, config: str
) -> None:
    _fake_providers(monkeypatch, "http://127.0.0.1:9/v1")
    services = _services(tmp_path)
    (tmp_path / "octop" / "config.json").write_text("model = local\n", encoding="utf-8")
    agent = coding.build_coding_agent(
        services, agent_id="a1", user_id=1, project=tmp_path / relative
    )
    try:
        result = agent.backend.read(config)
        assert result.error is None and result.file_data is not None
        assert "model = local" in result.file_data["content"]
        edited = config.replace("config.json", "edited.json")
        written = agent.backend.write(edited, "model = edited\n")
        assert written.error is None
        host = tmp_path / "octop" / "edited.json"
        assert host.read_text(encoding="utf-8") == "model = edited\n"
    finally:
        await agent.aclose()


@requires_project_harness
async def test_project_inside_octop_home_can_start(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _fake_providers(monkeypatch, "http://127.0.0.1:9/v1")
    agent = coding.build_coding_agent(
        _services(tmp_path), agent_id="a1", user_id=1, project=tmp_path / "octop" / "agents"
    )
    await agent.aclose()


def test_home_directory_is_shown_as_tilde() -> None:
    assert _short(Path.home()) == "~"
    assert _short(Path.home() / "Projects") == "~/Projects"


def test_legacy_harness_reports_upgrade_before_project_setup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        coding.HarnessAgent,
        "resume_hitl",
        lambda self, thread_id, decisions, *, configurable=None: None,
    )
    with pytest.raises(OctopError, match="workspace_cwd"):
        coding.build_coding_agent(_services(tmp_path), agent_id="a1", user_id=1, project=tmp_path)


def test_another_users_expert_is_refused(tmp_path: Path) -> None:
    with pytest.raises(OctopError, match="not found"):
        coding.build_coding_agent(_services(tmp_path), agent_id="a1", user_id=2, project=tmp_path)


def test_approval_card_drops_terminal_escapes_and_keeps_the_whole_command() -> None:
    command = "echo safe\x1b[2K\r" + "x\n" * 100 + "rm -rf build"
    card = describe_action("execute", {"command": command})
    assert "\x1b" not in card and "\r" not in card
    assert card.endswith("rm -rf build")


@pytest.mark.parametrize(
    ("command", "key"),
    [
        ("pytest -q tests", "pytest"),
        ("git status", "git status"),
        ("npm run build", "npm run build"),
        ("uv run pytest -q", "uv run pytest"),
        ("make test", "make test"),
        ("rm -rf build", None),
        ("python -c 'print(1)'", None),
        ("uv run python x.py", None),
        ("git push --force", None),
        ("git -c core.pager=sh log", None),
        ("pytest && rm -rf .", None),
        ("pytest $(rm x)", None),
        ("pytest\nrm x", None),
        ("./pytest", None),
        ("X=1 pytest", None),
        ("cat /etc/passwd", None),
    ],
)
def test_only_known_safe_prefixes_can_be_allowed(command: str, key: str | None) -> None:
    assert command_key(command) == key


def test_session_key_and_auto_edit_scope() -> None:
    assert session_key("web_fetch", {"url": "https://example.com/a"}) == "example.com"
    assert session_key("web_fetch", {"url": "file:///etc/passwd"}) is None
    assert session_key("web_fetch", {"url": "http://[::1"}) is None
    assert session_key("delete", {"file_path": "/a"}) is None
    home = "/workspace/.octop/agents/a1"
    assert auto_editable("write_file", {"file_path": "/src/a.py"}, expert_home=home)
    for path in ("/.git/hooks/pre-commit", "/a/../../x", f"{home}/SOUL.md", ""):
        assert not auto_editable("write_file", {"file_path": path}, expert_home=home)
    assert not auto_editable("delete", {"file_path": "/a"}, expert_home=home)


def test_auto_edit_resolves_relative_and_home_paths(tmp_path: Path) -> None:
    project = tmp_path / "project"
    home = project / ".octop" / "agents" / "a1"
    home.mkdir(parents=True)
    (project / "src").mkdir()
    assert not auto_editable(
        "write_file",
        {"file_path": str(tmp_path / "other" / "file")},
        expert_home=str(home),
        project=project,
        extra_dirs=(tmp_path / "other",),
    )
    assert not auto_editable(
        "write_file",
        {"file_path": str(tmp_path / "unrelated")},
        expert_home=str(home),
        project=project,
    )
    assert auto_editable(
        "write_file",
        {"file_path": "src/a.py"},
        expert_home=str(home),
        project=project,
    )
    assert not auto_editable(
        "write_file",
        {"file_path": ".octop/agents/a1/SOUL.md"},
        expert_home=str(home),
        project=project,
    )
    assert not auto_editable(
        "write_file",
        {"file_path": str(home / "settings.json")},
        expert_home=str(home),
        project=project,
    )


def test_sessions_are_listed_newest_first_and_read_the_old_format(tmp_path: Path) -> None:
    store = tmp_path / "s.json"
    store.write_text(json.dumps({str(tmp_path): {"thread_id": "old", "agent_id": "a1"}}))
    save_session(store, tmp_path, thread_id="new", agent_id="a1", title="first words")
    save_session(store, tmp_path, thread_id="new", agent_id="a1", title="later words")
    assert [s["thread_id"] for s in list_sessions(store, tmp_path)] == ["new", "old"]
    assert list_sessions(store, tmp_path)[0]["title"] == "first words"
    assert list_sessions(store, tmp_path, agent_id="other") == []


async def test_repeated_history_is_not_shown_again(tmp_path: Path) -> None:
    calls: list[str] = []
    replayed = SimpleNamespace(tool_call_id="old", content="stale", status="success")

    async def stream(_request: dict[str, Any]) -> Any:
        yield {"type": "tool_result", "messages": [replayed]}

    class View:
        interrupted = False

        async def tool_done(
            self, call_id: str, content: str, *, failed: bool, image: bytes | None = None
        ) -> None:
            calls.append(call_id)

        async def commit(self) -> None:
            pass

        async def thinking(self) -> None:
            pass

        def steer_pending(self) -> bool:
            return False

        def take_steers(self) -> list[str]:
            return []

        def discard_steers(self) -> None:
            pass

        async def steered(self, texts: list[str]) -> str:
            return "\n\n".join(texts)

        async def sub_event(self, call_id: str, chunk: dict[str, Any]) -> None:
            pass

    await run_turn(
        _fake_agent(stream=stream), "go", thread_id="t", project=tmp_path, model=None, view=View()
    )
    assert calls == []


async def test_parallel_approvals_are_all_answered(tmp_path: Path) -> None:
    decided: list[list[str]] = []
    resumed: list[list[dict[str, Any]]] = []

    async def stream(_request: dict[str, Any], **_kwargs: Any) -> Any:
        assert _request["configurable"]["workspace_cwd"] == str(tmp_path)
        yield {
            "type": "hitl_required",
            "interrupt_id": "a" * 32,
            "ns": ["tools:one"],
            "request": {
                "action_requests": [{"name": "write_file", "args": {"file_path": "a.txt"}}]
            },
        }
        yield {
            "type": "hitl_required",
            "interrupt_id": "a" * 32,
            "request": {
                "action_requests": [{"name": "write_file", "args": {"file_path": "a.txt"}}]
            },
        }
        yield {
            "type": "hitl_required",
            "interrupt_id": "b" * 32,
            "ns": ["tools:two"],
            "request": {"action_requests": [{"name": "execute", "args": {"command": "ls"}}]},
        }

    async def resume_hitl(_thread: str, decisions: list[dict[str, Any]], **_kwargs: Any) -> Any:
        assert _kwargs == {"subgraphs": True, "configurable": {"workspace_cwd": str(tmp_path)}}
        resumed.append(decisions)
        yield {"type": "token", "content": "done"}

    class View:
        interrupted = False

        async def decide(self, actions: list[dict[str, Any]]) -> list[dict[str, Any]]:
            decided.append([str(action.get("name")) for action in actions])
            return [{"type": "approve"} for _ in actions]

        async def commit(self) -> None:
            pass

        async def thinking(self) -> None:
            pass

        def steer_pending(self) -> bool:
            return False

        async def text(self, _content: str) -> None:
            pass

        async def sub_event(self, _call_id: str, _chunk: dict[str, Any]) -> None:
            pass

    await run_turn(
        _fake_agent(stream=stream, resume_hitl=resume_hitl),
        "go",
        thread_id="t",
        project=tmp_path,
        model=None,
        view=View(),
    )
    assert decided == [["write_file", "execute"]]
    assert resumed == [[{"type": "approve"}, {"type": "approve"}]]


def test_git_listing_ignores_ignored_files(tmp_path: Path) -> None:
    from octop.code.project import list_files

    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    (tmp_path / ".gitignore").write_text("secret.txt\n")
    (tmp_path / "secret.txt").write_text("")
    (tmp_path / "a.py").write_text("")
    assert list_files(tmp_path) == [".gitignore", "a.py"]


async def test_retry_retracts_only_the_failed_attempt(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    events: list[dict[str, Any]] = []
    monkeypatch.setattr("octop.code.turn.get_stream_writer", lambda: events.append)

    async def stream(request: dict[str, Any], **_kwargs: Any) -> Any:
        yield {"type": "token", "content": "Earlier reply."}
        yield {"type": "state_update", "node": "model"}
        yield {"type": "token", "content": "Incomplete"}
        await request["callbacks"][0].on_llm_error(ConnectionError())
        yield {"type": "custom", "data": events.pop()}
        yield {"type": "token", "content": "Again, "}
        yield {"type": "custom", "ns": ("child",), "data": {"type": "code.discard_partial"}}
        yield {"type": "token", "content": "again."}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test() as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: not app.session.running)
        assert [reply.source for reply in app.query(Reply)] == ["Earlier reply.", "Again, again."]
        assert app.session._reply_text == "Earlier reply.Again, again."


async def test_resume_restores_latest_context_before_next_turn(tmp_path: Path) -> None:
    async def aget_history(thread: str, *, limit: int) -> list[Any]:
        if thread == "empty":
            return [HumanMessage("new question")]
        return [
            AIMessage(
                "reply",
                additional_kwargs={"context_usage": {"used_tokens": used, "max_tokens": 1000}},
            )
            for used in (20, 275)
        ] + [HumanMessage("interrupted")]

    agent = _fake_agent(aget_history=aget_history)
    app = _app(tmp_path, agent, tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)):
        await app.session._replay("saved")
        assert "context 28%" in str(app.query_one("#footer", Static).content)
        await app.session._replay("empty")
        assert app.session.ctx_percent == 0


async def test_resume_shows_the_question_and_the_tools(tmp_path: Path) -> None:
    call = {"id": "c1", "name": "execute", "args": {"command": "pytest -q"}}
    history: list[Any] = [
        HumanMessage("fix the test"),
        AIMessage("", tool_calls=[call]),
        ToolMessage("1 passed", tool_call_id="c1"),
    ]
    history += [AIMessage(f"note {i}") for i in range(20)]

    async def aget_history(_thread: str) -> list[Any]:
        return history

    agent = _fake_agent(aget_history=aget_history)
    app = _app(tmp_path, agent, tmp_path, ProjectShell(root_dir=tmp_path, virtual_mode=True))
    async with app.run_test(size=(100, 40)) as pilot:
        await app.session._replay("t1")
        await pilot.pause()
        assert list(app.query(UserMessage))
        assert [(b.tool, b.args) for b in app.query(ToolBlock)] == [("execute", call["args"])]


def test_project_agents_md_is_sent_but_not_through_a_link(tmp_path: Path) -> None:
    project = tmp_path / "project"
    project.mkdir()
    assert "project's own instructions" not in coding._system_prompt(project)

    (project / "AGENTS.md").write_text("Use tabs.\n")
    assert "Use tabs." in coding._system_prompt(project)

    (project / "AGENTS.md").unlink()
    (tmp_path / "secret").write_text("sk-xxx-secret")
    (project / "AGENTS.md").symlink_to(tmp_path / "secret")
    assert "sk-xxx-secret" not in coding._system_prompt(project)

    (project / "CLAUDE.md").write_text("Prefer pathlib.\n")
    assert "Prefer pathlib." in coding._system_prompt(project)


def test_terminal_reply_and_saved_choice(tmp_path: Path) -> None:
    from octop.code import theme

    assert theme.mode_of(b"\x1b]11;rgb:ffff/ffff/ffff\x1b\\") == "light"
    assert theme.mode_of(b"\x1b]11;rgb:1e1e/1e1e/1e1e\x07") == "dark"
    assert theme.mode_of(b"") is None
    assert theme.load(tmp_path) == "auto"
    theme.save(tmp_path, "light")
    assert theme.load(tmp_path) == "light"
    assert theme.resolve("auto", None) == "dark"
    assert theme.resolve("auto", "light") == "light"
    assert theme.resolve("dark", "light") == "dark"


@requires_project_harness
def test_project_skills_and_expert_memory_are_wired(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _fake_providers(monkeypatch, "http://127.0.0.1:9/v1")
    project = tmp_path / "project"
    skill = project / ".agents" / "skills" / "demo-skill"
    skill.mkdir(parents=True)
    (skill / "SKILL.md").write_text(
        "---\nname: demo-skill\ndescription: demo\n---\n", encoding="utf-8"
    )
    later = project / ".octop" / "skills" / "demo-skill"
    later.mkdir(parents=True)
    (later / "SKILL.md").write_text(
        "---\nname: demo-skill\ndescription: from octop\n---\n", encoding="utf-8"
    )
    services = _services(tmp_path)
    row = services.agent_repo.get("a1")
    row.config_json = json.dumps(
        {
            "workspace_dir": str(tmp_path / "octop" / "agents" / "a1"),
            "skills_disabled": ["office-documents"],
            "memory": {"memory_enabled": True},
        }
    )

    async def run() -> None:
        agent = coding.build_coding_agent(services, agent_id="a1", user_id=1, project=project)
        try:
            assert agent.config.memory_enabled is True
            assert agent.config.memory_namespace == "agent_a1"
            assert "office-documents" in agent.config.skills_disabled
            assert agent.config.skills_dir == ["/.agents/skills", "/.octop/skills"]
            rows = await agent.list_skill_summaries()
            found = next(item for item in rows if item["slug"] == "demo-skill")
            assert found["description"] == "from octop"
        finally:
            await agent.aclose()

    asyncio.run(run())


def test_session_index_and_history_move_onto_the_expert(tmp_path: Path) -> None:
    from octop.code.store import (
        append_history,
        history_path,
        load_history,
        migrate_global_history,
        migrate_global_sessions,
        remember_expert,
        remembered_expert,
        sessions_path,
    )

    project = tmp_path / "project"
    project.mkdir()
    expert = tmp_path / "expert"
    expert.mkdir()
    home = tmp_path / "octop"
    home.mkdir()
    (home / "code_sessions.json").write_text(
        json.dumps({str(project): {"thread_id": "code-old", "agent_id": "a1", "title": "old"}}),
        encoding="utf-8",
    )
    (home / "code_history").write_text("\n# 2026-12-23 20:00:00\n+hello\n", encoding="utf-8")

    def locate(agent_id: str) -> Path | None:
        return sessions_path(expert, None) if agent_id == "a1" else None

    migrate_global_sessions(home, locate)
    migrate_global_history(home, history_path(expert, None))
    assert list_sessions(sessions_path(expert, None), project)[0]["thread_id"] == "code-old"
    assert load_history(history_path(expert, None)) == ["hello"]
    assert not (home / "code_sessions.json").exists()
    assert (home / "code_history.migrated").is_file()
    remember_expert(project, "a1")
    assert remembered_expert(project) == "a1"
    append_history(history_path(expert, None), "next")
    assert load_history(history_path(expert, None)) == ["hello", "next"]


async def test_status_and_hyphenated_skill_commands(tmp_path: Path) -> None:
    sent: list[str] = []

    async def stream(request: dict[str, Any]) -> Any:
        sent.append(request["messages"][0]["content"])
        yield {"type": "token", "content": "ok"}

    async def list_skill_summaries() -> list[dict[str, Any]]:
        return [
            {
                "slug": "skill-creator",
                "name": "skill-creator",
                "enabled": True,
                "description": "make",
            }
        ]

    agent = _fake_agent(stream=stream, list_skill_summaries=list_skill_summaries)
    app = _app(tmp_path, agent, tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press(*"/status", "enter")
        await _until(
            pilot, lambda: any("Coder" in str(note.render()) for note in app.screen.query(Note))
        )
        status = "\n".join(str(note.render()) for note in app.screen.query(Note))
        assert any(line.split() == ["Model", "m"] for line in status.splitlines())
        assert "p/m" not in status
        await pilot.press("escape")
        await pilot.press(*"/skill-creator", "enter")
        await _until(pilot, lambda: sent and not app.session.running)
    assert sent == ["/skill-creator"]


async def test_theme_command_switches_and_is_remembered(tmp_path: Path) -> None:
    from octop.code import theme

    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        assert app.theme == "octop-dark"
        await pilot.press(*"/theme light", "enter")
        await _until(pilot, lambda: app.theme == "octop-light")
        assert app.screen.styles.background.hex.lower().startswith("#fbfbfc")
    assert theme.load(tmp_path / "octop") == "light"

    again = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with again.run_test(size=(100, 40)):
        assert again.theme == "octop-light"
    theme.use("dark")


def test_project_commands_load_nested_names_and_skip_reserved(tmp_path: Path) -> None:
    from octop.code.commands import find_command, load_commands

    root = tmp_path / ".octop" / "commands"
    nested = root / "git"
    nested.mkdir(parents=True)
    (nested / "commit.md").write_text(
        "---\ndescription: draft a commit\n---\nCommit {{args}}\n", encoding="utf-8"
    )
    (root / "review.md").write_text("Review the change.\n", encoding="utf-8")
    (root / "exit.md").write_text("do not replace exit\n", encoding="utf-8")
    (root / "yolo.md").write_text("do not replace yolo\n", encoding="utf-8")
    (root / "bad name.md").write_text("nope\n", encoding="utf-8")
    linked = root / "linked.md"
    linked.symlink_to(root / "review.md")
    names = [command.name for command in load_commands(tmp_path)]
    assert names == ["git:commit", "review"]
    found = find_command(tmp_path, "/git:commit")
    assert found is not None and found.description == "draft a commit"
    assert find_command(tmp_path, "/exit") is None
    assert find_command(tmp_path, "/yolo") is None


async def test_project_command_expands_args_and_project_files(tmp_path: Path) -> None:
    from octop.code.commands import CommandError, find_command, render_command

    (tmp_path / "notes.md").write_text("keep it short\n", encoding="utf-8")
    root = tmp_path / ".octop" / "commands"
    root.mkdir(parents=True)
    (root / "review.md").write_text("Review {{args}}\n\n@{notes.md}\n", encoding="utf-8")
    (root / "plain.md").write_text("Look at this.\n", encoding="utf-8")
    (root / "escape.md").write_text("@{../secret.txt}\n", encoding="utf-8")

    async def approve(_shell: str) -> bool:
        raise AssertionError("no shell")

    async def run(_shell: str) -> str:
        raise AssertionError("no shell")

    review = find_command(tmp_path, "review")
    plain = find_command(tmp_path, "plain")
    escape = find_command(tmp_path, "escape")
    assert review and plain and escape
    assert (
        await render_command(review, "parser", project=tmp_path, approve=approve, run=run)
        == "Review parser\n\nkeep it short"
    )
    assert (
        await render_command(plain, "now", project=tmp_path, approve=approve, run=run)
        == "Look at this.\n\nnow"
    )
    with pytest.raises(CommandError, match="command_file"):
        await render_command(escape, "", project=tmp_path, approve=approve, run=run)


async def test_project_command_beats_a_skill_and_builtin_stays(
    tmp_path: Path,
) -> None:
    sent: list[str] = []

    async def stream(request: dict[str, Any]) -> Any:
        sent.append(request["messages"][0]["content"])
        yield {"type": "token", "content": "ok"}

    async def list_skill_summaries() -> list[dict[str, Any]]:
        return [{"slug": "review", "name": "review", "enabled": True, "description": "skill"}]

    root = tmp_path / ".octop" / "commands" / "git"
    root.mkdir(parents=True)
    (root / "commit.md").write_text(
        "---\ndescription: draft a commit\n---\nWrite a commit for {{args}}\n",
        encoding="utf-8",
    )
    (tmp_path / ".octop" / "commands" / "review.md").write_text(
        "Project review of {{args}}\n", encoding="utf-8"
    )
    (tmp_path / ".octop" / "commands" / "exit.md").write_text(
        "This must not quit or run.\n", encoding="utf-8"
    )
    agent = _fake_agent(stream=stream, list_skill_summaries=list_skill_summaries)
    app = _app(tmp_path, agent, tmp_path, ProjectShell(root_dir=tmp_path, virtual_mode=True))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press(*"/git:c", "tab")
        assert app.query_one(Composer).text == "/git:commit"
        await pilot.press(*" parser", "enter")
        await _until(pilot, lambda: sent and not app.session.running)
        await pilot.press(*"/review parser", "enter")
        await _until(pilot, lambda: len(sent) == 2 and not app.session.running)
        await pilot.press(*"/help", "enter")
        await _until(
            pilot,
            lambda: any("/git:commit" in str(note.render()) for note in app.screen.query(Note)),
        )
    assert sent == ["Write a commit for parser", "Project review of parser"]

    leaving = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with leaving.run_test(size=(80, 24)) as pilot:
        await pilot.press(*"/exit", "enter")
    assert leaving.return_value == ""


async def test_project_command_shell_runs_only_after_approval(tmp_path: Path) -> None:
    sent: list[str] = []

    async def stream(request: dict[str, Any]) -> Any:
        sent.append(request["messages"][0]["content"])
        yield {"type": "token", "content": "ok"}

    root = tmp_path / ".octop" / "commands"
    root.mkdir(parents=True)
    (root / "show.md").write_text("Output:\n!{printf %s {{args}}}\n", encoding="utf-8")
    agent = _fake_agent(stream=stream)
    shell = ProjectShell(root_dir=tmp_path, virtual_mode=True)
    app = _app(tmp_path, agent, tmp_path, shell)
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press(*"/show hello;touch pwned", "enter")
        approval = app.query_one(Approval)
        await _until(pilot, lambda: approval.waiting)
        assert not (tmp_path / "pwned").exists()
        assert sent == []
        await pilot.pause(Approval.GUARD)
        await pilot.press("escape")
        await _until(pilot, lambda: not approval.waiting)
        assert sent == []
        assert not (tmp_path / "pwned").exists()

        await pilot.press(*"/show hello;touch pwned", "enter")
        await _until(pilot, lambda: approval.waiting)
        await pilot.pause(Approval.GUARD)
        await pilot.press("enter")
        await _until(pilot, lambda: sent and not app.session.running)
    assert not (tmp_path / "pwned").exists()
    assert sent[0].startswith("Output:")
    assert "hello;touch pwned" in sent[0]


def _png() -> bytes:
    from io import BytesIO

    from PIL import Image

    buf = BytesIO()
    Image.new("RGB", (12, 8), (200, 40, 40)).save(buf, format="PNG")
    return buf.getvalue()


def _translate(locale: str):
    from octop.i18n import tr

    def translate(key: str, **values: object) -> str:
        return tr(f"code_cli.{key}", locale, **values)

    return translate


def test_tool_labels_follow_the_locale_and_failures_keep_the_file_name(tmp_path: Path) -> None:
    from octop.code.widgets import label

    assert label("read_file", _translate("zh")) == "读取"
    assert label("execute", _translate("en")) == "Bash"
    path = str(tmp_path / "clipboard-shot.png")
    block = ToolBlock("read_file", {"file_path": path}, _translate("zh"))
    block.done(f"Error: File '{path}' not found", failed=True)
    assert "clipboard-shot.png" in block._preview.plain
    assert str(tmp_path) not in block._preview.plain
    assert "读取" in str(block.render()) or block._preview.plain


async def test_pasted_image_path_is_previewed_and_sent(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    shot = tmp_path / "outside" / "clipboard-shot.png"
    shot.parent.mkdir()
    shot.write_bytes(_png())
    sent: list[Any] = []

    async def stream(request: dict[str, Any]) -> Any:
        sent.append(request["messages"][0]["content"])
        yield {"type": "token", "content": "a red square"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        app.session.on_composer_pasted(Composer.Pasted(f"{shot}\nplease identify the image"))
        await pilot.pause()
        drafted = app.query_one(Composer).text
        assert str(shot) not in drafted
        assert "clipboard-shot.png" in drafted
        await pilot.press("enter")
        await _until(pilot, lambda: sent and not app.session.running)
        shown = app.query_one(UserMessage)
        assert "please identify the image" in shown.plain
        assert "clipboard-shot.png" in shown.plain
        assert str(shot) not in shown.plain
        assert "▀" in shown.plain
    content = sent[0]
    assert isinstance(content, list)
    text = content[0]["text"]
    stored = list((tmp_path / "octop" / "agents" / "a1" / "code-attachments").glob("*.png"))
    assert len(stored) == 1
    assert str(stored[0]) in text
    assert str(shot) not in text
    assert any(block.get("type") == "image_url" for block in content)


async def test_ctrl_v_attaches_a_clipboard_image(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("octop.code.app.read_clipboard_image", lambda: (_png(), "clipboard.png"))
    sent: list[Any] = []

    async def stream(request: dict[str, Any]) -> Any:
        sent.append(request["messages"][0]["content"])
        yield {"type": "token", "content": "seen"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("ctrl+v")
        assert "clipboard.png" in app.query_one(Composer).text
        await pilot.press("enter")
        await _until(pilot, lambda: sent and not app.session.running)
        assert "▀" in app.query_one(UserMessage).plain
    assert isinstance(sent[0], list)
    assert any(block.get("type") == "image_url" for block in sent[0])


async def test_image_read_shows_a_preview_instead_of_bytes(tmp_path: Path) -> None:
    import base64

    encoded = base64.b64encode(_png()).decode("ascii")
    call = {"id": "c1", "name": "read_file", "args": {"file_path": "/shot.png"}}

    async def stream(_request: dict[str, Any]) -> Any:
        yield {
            "type": "state_update",
            "node": "model",
            "data": {"messages": [AIMessage("", tool_calls=[call])]},
        }
        yield {
            "type": "tool_result",
            "messages": [
                ToolMessage(
                    content_blocks=[{"type": "image", "base64": encoded, "mime_type": "image/png"}],
                    tool_call_id="c1",
                    name="read_file",
                    additional_kwargs={
                        "read_file_path": "/shot.png",
                        "read_file_media_type": "image/png",
                    },
                )
            ],
        }
        yield {"type": "token", "content": "red"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: app.query(ToolBlock) and not app.session.running)
        block = app.query_one(ToolBlock)
        assert "▀" in block._preview.plain
        assert encoded[:20] not in block._preview.plain


def test_inline_image_protocol_and_cell_box(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.code import images

    monkeypatch.delenv("TMUX", raising=False)
    monkeypatch.setenv("TERM", "xterm-256color")
    monkeypatch.setenv("TERM_PROGRAM", "rex")
    assert images.detect_protocol() == "kitty"
    monkeypatch.setenv("TERM_PROGRAM", "iTerm.app")
    monkeypatch.delenv("KITTY_WINDOW_ID", raising=False)
    monkeypatch.delenv("WEZTERM_PANE", raising=False)
    monkeypatch.delenv("GHOSTTY_RESOURCES_DIR", raising=False)
    monkeypatch.delenv("ITERM_SESSION_ID", raising=False)
    assert images.detect_protocol() == "iterm2"
    monkeypatch.setenv("TMUX", "/tmp/tmux")
    assert images.detect_protocol() is None

    images.remember_cell_size((9, 18))
    cols, rows = images.image_cells(_png())
    assert 1 <= cols <= 60 and 1 <= rows <= 18
    encoded = images.kitty_transmit(7, _png())
    assert encoded.startswith("\x1b_G") and "i=7" in encoded
    placed = images.kitty_place(7, columns=cols, rows=rows, source=(0, 0, 8, 8))
    assert "a=p" in placed and "c=" in placed and "p=1" in placed
    assert "d=i" in images.kitty_unplace(7)

    images.enable_graphics()
    try:
        monkeypatch.delenv("TMUX", raising=False)
        monkeypatch.setenv("TERM_PROGRAM", "rex")
        images.enable_graphics()
        shown = UserMessage("see", [("shot.png", _png())])
        assert shown.placements
        row, _indent, box_cols, box_rows, png, width, height = shown.placements[0]
        assert row >= 1 and box_cols == cols and box_rows == rows
        assert png.startswith(b"\x89PNG") and width > 0 and height > 0
        assert "▀" not in shown.plain
        assert "shot.png" in shown.plain
    finally:
        images._PROTOCOL = None


@requires_project_harness
async def test_copied_image_is_readable_by_the_coding_agent(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, model_url: str
) -> None:
    from octop.code.images import store_image

    _fake_providers(monkeypatch, model_url)
    project = tmp_path / "project"
    project.mkdir()
    outside = tmp_path / "clipboard-shot.png"
    outside.write_bytes(_png())
    shell = ProjectShell(root_dir=project, virtual_mode=True)
    agent = coding.build_coding_agent(
        _services(tmp_path), agent_id="a1", user_id=1, project=project, shell=shell
    )
    try:
        missed = agent.backend.read(str(outside))
        assert missed.error
        saved = store_image(tmp_path / "octop" / "agents" / "a1", _png(), outside.name)
        found = agent.backend.read(str(saved.path))
        assert found.error is None
        assert found.file_data is not None
    finally:
        await agent.aclose()


def test_thought_stays_open_until_it_finishes_then_toggles() -> None:
    from octop.code.widgets import Thought

    thought = Thought(_translate("zh"))
    thought.add("先看图片")
    assert thought.open and thought.source == "先看图片"
    thought.on_click()
    assert thought.open
    thought.finish()
    assert not thought.open
    thought.on_click()
    assert thought.open and thought.source == "先看图片"


async def test_thinking_row_grows_with_its_text_and_the_mark_moves(tmp_path: Path) -> None:
    from octop.code.widgets import Thought

    release = asyncio.Event()

    async def stream(_request: dict[str, Any]) -> Any:
        yield {"type": "reasoning", "content": "先想表格"}
        await release.wait()
        yield {"type": "token", "content": "好"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(80, 24)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: app.query(Thought))
        thought = app.query_one(Thought)
        user = app.query_one(UserMessage)
        assert user.styles.padding.top == 1 and user.styles.padding.left == 2
        assert thought.region.x == user.content_region.x == 2
        assert thought.query_one(".thought-scroll").styles.border_left[0] == "solid"
        assert thought.query_one(".thought-body").region.x == 4
        assert app.query_one("#composer").content_region.x == 4
        first = thought.headline
        await _until(pilot, lambda: thought.headline != first)
        assert thought.headline[0] in "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"
        assert "expand" not in thought.headline and "collapse" not in thought.headline
        assert thought.query_one(".thought-scroll").size.height == 1
        await app.session.reasoning("\n" + "\n".join(f"step {n}" for n in range(10)))
        await pilot.pause()
        assert thought.query_one(".thought-scroll").size.height == 6
        thought.on_click()
        assert thought.open and thought.query_one(".thought-scroll").display
        release.set()
        await _until(pilot, lambda: not app.session.running)
        assert thought.headline.startswith("✻")
        assert thought.headline.endswith("expand")
        assert not thought.query_one(".thought-scroll").display


async def test_finished_thought_expands_without_an_inner_scrollbar(tmp_path: Path) -> None:
    from octop.code.widgets import Thought

    lines = [f"第{index}步，先把这一段想清楚。" for index in range(12)]

    async def stream(_request: dict[str, Any]) -> Any:
        yield {"type": "reasoning", "content": "\n".join(lines)}
        yield {"type": "token", "content": "好"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(80, 24)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: not app.session.running and app.query(Thought))
        thought = app.query_one(Thought)
        thought.on_click()
        await pilot.pause()
        scroll = thought.query_one(".thought-scroll")
        body = thought.query_one(".thought-body", Static).render().plain
        assert thought.open and scroll.display
        assert lines[-1] in body
        assert scroll.size.height > 6
        assert not scroll.show_vertical_scrollbar


async def test_chat_scrollbar_is_half_width_on_the_right_edge(tmp_path: Path) -> None:
    async def stream(_request: dict[str, Any]) -> Any:
        yield {"type": "token", "content": "\n\n".join(f"line {index}" for index in range(40))}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(80, 24)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: not app.session.running and app.query(Reply))
        log = app.query_one("#log")
        await _until(pilot, lambda: log.vertical_scrollbar.display)
        bar = log.vertical_scrollbar
        user = app.query_one(UserMessage)
        assert log.styles.padding.left == 0 and log.styles.padding.right == 0
        assert log.region.width == app.size.width
        assert bar.display and bar.region.width == 1
        assert bar.region.x == app.size.width - 1
        assert user.region.x == 0 and user.content_region.x == 2
        assert user.styles.margin.top == 1
        assert user.content_region.right == app.size.width - 2
        glyphs = []
        for strip in app.screen._compositor.render_strips():
            column = 0
            for segment in strip:
                for char in segment.text:
                    if column == bar.region.x:
                        glyphs.append(char)
                    column += 1
        assert "▐" in glyphs
        assert set(glyphs) <= {" ", "▐"}


def test_diff_lines_paint_the_row_and_a_failed_command_keeps_its_error() -> None:
    from octop.code import theme
    from octop.code.widgets import styled_diff

    theme.use("light")
    painted = styled_diff(["-old", "+new"], width=20)
    assert painted.plain.splitlines() == ["1 - old".ljust(20), "1 + new".ljust(20)]
    assert any("on #ffebe9" in str(span.style) for span in painted.spans)
    wrapped = styled_diff(["-abcdefghijklmnopqrstuvwxyz"], width=16).plain.splitlines()
    assert wrapped[0].startswith("1 - ") and wrapped[1].startswith("  - ")
    assert all(cell_len(row) == 16 for row in wrapped)
    block = ToolBlock("execute", {"command": "python3 -c 'import vision'"}, _translate("zh"))
    block.done(
        "Traceback\n  File\nModuleNotFoundError: No module named 'vision'\nexit 1",
        failed=True,
    )
    assert "Traceback" in block._preview.plain
    assert block.expandable
    block.toggle()
    assert block._full is not None and "exit 1" in block._full.plain
    theme.use("dark")


async def test_chat_turn_shows_thinking_code_and_a_diff(tmp_path: Path) -> None:
    from octop.code.widgets import Thought

    call = {
        "id": "c1",
        "name": "edit_file",
        "args": {
            "file_path": "welcome.py",
            "old_string": "return 'old'",
            "new_string": "return 'new'",
        },
    }

    async def stream(_request: dict[str, Any]) -> Any:
        yield {"type": "reasoning", "content": "先改欢迎语"}
        yield {
            "type": "state_update",
            "node": "model",
            "data": {"messages": [AIMessage("", tool_calls=[call])]},
        }
        yield {
            "type": "tool_result",
            "messages": [ToolMessage(content="updated", tool_call_id="c1", name="edit_file")],
        }
        yield {
            "type": "token",
            "content": "改好了。\n\n```python\ndef welcome() -> str:\n    return 'new'\n```\n",
        }

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(
            pilot, lambda: not app.session.running and app.query(ToolBlock) and app.query(Reply)
        )
        thought = app.query_one(Thought)
        assert not thought.open
        assert not thought.query_one(".thought-scroll").display
        thought.on_click()
        scroll = thought.query_one(".thought-scroll")
        assert scroll.display
        assert "先改欢迎语" in thought.query_one(".thought-body", Static).render().plain
        assert not scroll.show_vertical_scrollbar
        block = app.query_one(ToolBlock)
        assert block.has_class("ok")
        assert block._changes is not None
        assert any("return 'new'" in line for line in block._changes)
        reply = app.query_one(Reply)
        assert "welcome" in reply.source
        assert "```python" in reply.source
        assert "›" in app.query_one(UserMessage).plain


async def test_home_draws_the_logo_mark_with_blocks(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from textual.widgets import Static

    from octop.code.art import LOGO_COLS

    monkeypatch.setattr("octop.code.app.graphics_protocol", lambda: "kitty")
    monkeypatch.setattr("octop.code.widgets.graphics_protocol", lambda: "kitty")
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.pause(0.4)
        assert not app.query("#header")
        mark = app.query_one("#octopus", Static).content
        assert isinstance(mark, Text)
        line = mark.plain.splitlines()[0]
        assert line.count("▀") == LOGO_COLS
        assert line.startswith(" ")
        pad = len(line) - len(line.lstrip(" "))
        assert pad == (app.query_one("#octopus", Static).size.width - LOGO_COLS) // 2
        assert "█" not in mark.plain
        assert "╗" not in mark.plain


def test_home_logo_uses_flat_pixel_colours() -> None:
    from octop.code import theme
    from octop.code.art import splash_text

    theme.use("dark")
    for width in (100, 80):
        quiet = splash_text(width, 0.2)
        colours: set[str] = set()
        for span in quiet.spans:
            style = str(span.style)
            for part in style.replace(" on ", " ").split():
                if part.startswith("#"):
                    colours.add(part)
        assert colours <= {theme.DARK.background, theme.DARK.logo, "#f4f6f8"}
        assert theme.DARK.logo in colours and "#f4f6f8" in colours
    theme.use("light")
    for width in (100, 80):
        light = splash_text(width, 0.2)
        light_colours: set[str] = set()
        for span in light.spans:
            style = str(span.style)
            for part in style.replace(" on ", " ").split():
                if part.startswith("#"):
                    light_colours.add(part)
        assert light_colours <= {theme.LIGHT.background, theme.LIGHT.logo, theme.LIGHT.text}
        assert theme.LIGHT.logo in light_colours and theme.LIGHT.text in light_colours
    theme.use("dark")


def test_logo_mark_shine_changes_colour_and_keeps_the_shape() -> None:
    from octop.code.art import splash_text

    quiet = splash_text(100, 0.2)
    lit = next(
        frame
        for frame in (splash_text(100, elapsed) for elapsed in (1.4, 1.8, 2.2, 2.6, 3.0, 3.4))
        if [span.style for span in frame.spans] != [span.style for span in quiet.spans]
    )
    assert lit.plain == quiet.plain
    assert "▀" in lit.plain


def test_narrow_home_draws_the_wordmark_when_the_lockup_does_not_fit() -> None:
    from octop.code.art import LOGO_COLS, WORD_COLS, logo_fit, splash_text

    assert logo_fit(100, 30) == (LOGO_COLS, 8)
    assert logo_fit(76, 18) == (LOGO_COLS, 8)
    assert logo_fit(40, 30) == (WORD_COLS, 6)
    assert logo_fit(WORD_COLS - 1, 30) is None
    wide = splash_text(100, 0.2, 30)
    narrow = splash_text(40, 0.2, 18)
    assert wide.plain.splitlines()[0].count("▀") == LOGO_COLS
    assert narrow.plain.splitlines()[0].count("▀") == WORD_COLS


def test_rejection_and_listing_stay_readable() -> None:
    from octop.code.turn import rejection_reason
    from octop.code.widgets import ToolBlock, listing_lines

    wrapped = (
        "User rejected the tool call for `execute` with reason: "
        "The user rejected this: 给我一个表格的示例"
    )
    assert rejection_reason(wrapped) == "给我一个表格的示例"
    assert rejection_reason("The user rejected this") == ""
    assert rejection_reason("ok") is None
    listing = "['/tmp/one/', '/tmp/two/', '/tmp/three/', '/tmp/four/']"
    assert listing_lines(listing) == ["/tmp/one/", "/tmp/two/", "/tmp/three/", "/tmp/four/"]
    block = ToolBlock("ls", {"path": "/tmp"}, _translate("zh"))
    block.done(listing, failed=False)
    assert block._preview.plain == "" and block.expandable
    assert block._full is not None
    assert block._full.plain.splitlines() == ["/tmp/one/", "/tmp/two/", "/tmp/three/", "/tmp/four/"]
    refused = ToolBlock("execute", {"command": "mkdir out"}, _translate("zh"))
    reason = rejection_reason(wrapped)
    assert reason is not None
    refused.done(wrapped, failed=True, rejected=f"⎿ 你说：{reason}")
    assert "User rejected" not in refused._preview.plain
    assert "给我一个表格的示例" in refused._preview.plain
    english = ToolBlock("execute", {"command": "mkdir out"}, _translate("en"))
    english.done(wrapped, failed=True, rejected="This was not run.")
    assert english._preview.plain == "This was not run."


async def test_wide_table_keeps_full_headers(tmp_path: Path) -> None:
    from textual.widgets._markdown import MarkdownTable

    release = asyncio.Event()
    table = (
        "| 排名 | 供应商 | 安全 38% | 性能 20% | 成本 25% | 交付 15% | 结论 |\n"
        "| :--- | :--- | ---: | ---: | ---: | ---: | :--- |\n"
        "| 1 | 北辰 | 91 | 88 | 76 | 84 | 优先 |\n"
    )

    async def stream(_request: dict[str, Any]) -> Any:
        yield {"type": "token", "content": table}
        await release.wait()

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(48, 24)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: app.query(MarkdownTable))
        await pilot.pause(0.2)
        body = app.query_one(".reply-table-body", Static)
        shown = body.render().plain
        assert "安全 38%" in shown and "供应商" in shown
        assert "…" not in shown
        assert body.size.width > app.query_one(Reply).size.width
        lines = shown.splitlines()
        header, row = lines[0], lines[2]
        assert cell_len(header[: header.index("安全 38%")]) + cell_len("安全 38%") == cell_len(
            row[: row.index("91")]
        ) + cell_len("91")
        release.set()
        await _until(pilot, lambda: not app.session.running)


def test_painted_table_follows_markdown_alignment() -> None:
    from octop.code.widgets import painted_table

    shown = painted_table(
        ["区域", "收入", "健康度"],
        [["华东", "42.8", "🟢"], ["合计", "196.7", "🟢"]],
        aligns=["left", "right", "center"],
    ).plain.splitlines()
    assert shown[0] == "区域   收入  健康度"
    assert shown[2] == "华东   42.8    🟢  "
    assert shown[3] == "合计  196.7    🟢  "


async def test_reply_paragraphs_keep_a_blank_line_and_list_items_stay_tight(tmp_path: Path) -> None:
    from textual.widgets._markdown import MarkdownBulletList, MarkdownParagraph

    async def stream(_request: dict[str, Any]) -> Any:
        yield {
            "type": "token",
            "content": "先说一句。\n\n**代码与工程**\n- 读代码\n- 写测试\n",
        }

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(72, 20)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: not app.session.running and app.query(MarkdownBulletList))
        reply = app.query_one(Reply)
        blocks = list(reply.markdown.children)
        intro, heading, listing = blocks[0], blocks[1], blocks[2]
        assert isinstance(intro, MarkdownParagraph) and isinstance(heading, MarkdownParagraph)
        assert isinstance(listing, MarkdownBulletList)
        assert heading.region.y == intro.region.y + intro.region.height + 1
        assert listing.region.y == heading.region.y + heading.region.height + 1
        items = [child for child in listing.children if child.region.height]
        assert items[1].region.y == items[0].region.y + items[0].region.height


async def test_reply_heading_keeps_one_blank_line_above_and_below(tmp_path: Path) -> None:
    from textual.widgets._markdown import MarkdownBulletList, MarkdownH2, MarkdownParagraph

    async def stream(_request: dict[str, Any]) -> Any:
        yield {
            "type": "token",
            "content": "先说一句。\n\n## 标题\n\n- 读代码\n- 写测试\n\n## 下一节\n\n收尾。\n",
        }

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(72, 24)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: not app.session.running and len(app.query(MarkdownH2)) == 2)
        reply = app.query_one(Reply)
        intro, heading, listing, nxt, closing = list(reply.markdown.children)
        assert isinstance(intro, MarkdownParagraph) and isinstance(heading, MarkdownH2)
        assert isinstance(listing, MarkdownBulletList) and isinstance(nxt, MarkdownH2)
        assert isinstance(closing, MarkdownParagraph)
        assert heading.region.y == intro.region.y + intro.region.height + 1
        assert listing.region.y == heading.region.y + heading.region.height + 1
        assert nxt.region.y == listing.region.y + listing.region.height + 1
        assert closing.region.y == nxt.region.y + nxt.region.height + 1
        items = [child for child in listing.children if child.region.height]
        assert items[1].region.y == items[0].region.y + items[0].region.height
        bullet = reply.query_one(".bullet")
        assert bullet.region.y == intro.region.y


async def test_reply_bullet_lines_up_with_a_leading_heading(tmp_path: Path) -> None:
    from textual.widgets._markdown import MarkdownH2

    async def stream(_request: dict[str, Any]) -> Any:
        yield {"type": "token", "content": "## 标题\n\n正文。\n"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(72, 16)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: not app.session.running and app.query(MarkdownH2))
        reply = app.query_one(Reply)
        bullet = reply.query_one(".bullet")
        heading = reply.query_one(MarkdownH2)
        assert bullet.region.y == heading.region.y


async def test_reply_subheading_and_fence_keep_a_blank_line_before_the_next_block(
    tmp_path: Path,
) -> None:
    from textual.widgets._markdown import MarkdownH3, MarkdownParagraph

    async def stream(_request: dict[str, Any]) -> Any:
        yield {
            "type": "token",
            "content": "先说一句。\n\n### 小节\n\n标题下面。\n\n```python\nprint(1)\n```\n\n代码后面。\n",
        }

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(72, 20)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: not app.session.running and app.query(MarkdownH3))
        reply = app.query_one(Reply)
        _intro, heading, under, fence, after = list(reply.markdown.children)
        assert isinstance(heading, MarkdownH3) and isinstance(under, MarkdownParagraph)
        assert isinstance(after, MarkdownParagraph)
        assert under.region.y == heading.region.y + heading.region.height + 1
        assert after.region.y == fence.region.y + fence.region.height + 1
        assert fence.query_one(".fence-lang").render().plain == "python"


async def test_reply_bullet_lines_up_with_a_leading_code_fence(tmp_path: Path) -> None:
    from textual.widgets._markdown import MarkdownFence

    async def stream(_request: dict[str, Any]) -> Any:
        yield {"type": "token", "content": "```python\nimport random\n```\n"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(72, 18)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: not app.session.running and app.query(MarkdownFence))
        reply = app.query_one(Reply)
        bullet = reply.query_one(".bullet")
        fence = reply.query_one(MarkdownFence)
        assert bullet.region.y == fence.region.y


async def test_chat_has_no_header_and_loading_line_offers_queue(tmp_path: Path) -> None:
    from textual.widgets import Static

    release = asyncio.Event()

    async def stream(_request: dict[str, Any]) -> Any:
        await release.wait()
        yield {"type": "token", "content": "ok"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("h", "i", "enter")
        await _until(
            pilot, lambda: app.session.running and app.query_one("#working", Static).display
        )
        assert not app.query("#header")
        working = app.query_one("#working", Static).content
        assert isinstance(working, Text)
        assert "Enter to queue" in working.plain
        assert "Esc to interrupt" in working.plain
        footer = app.query_one("#footer", Static).content
        assert isinstance(footer, Text)
        assert "Esc" not in footer.plain
        assert "m · context" in footer.plain and "p/m" not in footer.plain
        await pilot.resize_terminal(48, 24)
        await pilot.pause()
        narrow = app.query_one("#footer", Static).content
        assert isinstance(narrow, Text)
        assert "? keys" in narrow.plain
        painted = "".join(segment.text for segment in app.screen._compositor.render_strips()[-1])
        assert "? keys" in painted and "context" in painted
        release.set()
        await _until(pilot, lambda: not app.session.running)


async def test_slash_skill_hint_stays_on_one_line(tmp_path: Path) -> None:
    from textual.widgets import Static

    async def list_skill_summaries() -> list[dict[str, Any]]:
        return [
            {
                "slug": "skill-creator",
                "name": "skill-creator",
                "enabled": True,
                "description": (
                    "创作或改进一个 Skill（包含可执行的、可复用的能力，由 SKILL.md 加可选的\n"
                    "scripts/、references/ 和资产文件组成）。\n"
                    "在以下场景触发此技能：\n"
                    "  - 用户想把重复的工作流捕获为一个新 Skill"
                ),
            }
        ]

    agent = _fake_agent(list_skill_summaries=list_skill_summaries)
    app = _app(tmp_path, agent, tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(72, 24)) as pilot:
        await pilot.press("/", "s", "k")
        menu = app.query_one("#menu", OptionList)
        await _until(pilot, lambda: menu.display and menu.option_count >= 2)
        await pilot.pause()
        prompts = []
        for index in range(menu.option_count):
            prompt = menu.get_option_at_index(index).prompt
            plain = prompt.plain if isinstance(prompt, Text) else str(prompt)
            assert "\n" not in plain
            assert Text(plain).cell_len <= menu.scrollable_content_region.width
            prompts.append(plain)
        skill = next(line for line in prompts if line[2:].startswith("/skill-creator"))
        skills = next(line for line in prompts if line[2:].startswith("/skills"))
        assert "创作或改进一个 Skill" in skill
        assert "用户想把" not in skill
        assert skill.endswith("…")
        assert skills.index("list and toggle") == skill.index("创作或改进")
        assert all(height == 1 for height in menu._heights.values())
        await pilot.press("escape", "escape", "/")
        await pilot.pause()
        menu = app.query_one("#menu", OptionList)
        await _until(pilot, lambda: menu.display and menu.option_count > 8)
        await pilot.pause()
        assert all(height == 1 for height in menu._heights.values())
        for index in range(menu.option_count):
            prompt = menu.get_option_at_index(index).prompt
            plain = prompt.plain if isinstance(prompt, Text) else str(prompt)
            assert Text(plain).cell_len <= menu.scrollable_content_region.width
        await pilot.press("escape", "escape", "/", "s", "k")
        count = app.query_one("#menu-count", Static).content
        assert isinstance(count, Text)
        assert count.plain == "1/2"
        await pilot.press("down")
        count = app.query_one("#menu-count", Static).content
        assert isinstance(count, Text)
        assert count.plain == "2/2"


async def test_shell_timers_skip_the_whole_approval_batch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        now = 100.0
        clock = SimpleNamespace(monotonic=lambda: now)
        monkeypatch.setattr("octop.code.app.time", clock)
        monkeypatch.setattr("octop.code.widgets.time", clock)
        app.session.running = True
        app.session._started = now - 2
        action = {"name": "execute", "args": {"command": "echo hi"}}
        for call_id in ("a", "b"):
            await app.session.tool_start(call_id, action["name"], action["args"])
        blocks = list(app.query(ToolBlock))
        assert len(blocks) == 2
        approval = app.query_one(Approval)
        task = asyncio.create_task(app.session.decide([action, action]))
        previous = None
        for delay in (9, 25):
            await _until(
                pilot,
                lambda previous=previous: approval.waiting and approval._answer is not previous,
            )
            previous = approval._answer
            now += delay
            assert all(block.state == "wait" for block in blocks)
            approval.answer("yes")
        assert await task == [{"type": "approve"}] * 2
        now += 1.5
        app.session._tick()
        assert " 1s " in str(app.query_one("#working", Static).content)
        assert now - app.session._started == 3.5
        for block in blocks:
            block.pulse("⠹")
            assert block._meta == "1s"
            block.done("hi", failed=False)
            assert block._meta == "1.5s"
        app.session.running = False


async def test_session_approval_only_covers_the_exact_command(tmp_path: Path) -> None:
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        approval = app.query_one(Approval)

        async def ask(command: str, choice: str) -> None:
            task = asyncio.create_task(app.session._approve("execute", {"command": command}))
            await _until(pilot, lambda: approval.waiting or task.done(), seconds=3)
            assert approval.waiting
            approval.answer(choice)
            await task

        await ask("git diff --stat", "session")
        assert await asyncio.wait_for(
            app.session._approve("execute", {"command": "git diff --stat"}), 3
        ) == {"type": "approve"}
        await ask("git diff --output=out.txt", "no")
        await ask("git diff  --stat", "no")
        assert session_key("execute", {"command": "rm -rf build"}) is None


async def test_escape_dismisses_a_model_question(tmp_path: Path) -> None:
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    questions = [
        {"question": "Which database?", "options": [{"label": "SQLite"}]},
        {"question": "Which host?", "options": [{"label": "Local"}]},
    ]
    async with app.run_test(size=(100, 40)) as pilot:
        approval = app.query_one(Approval)
        task = asyncio.create_task(
            app.session.decide([{"name": "ask_user_question", "args": {"questions": questions}}])
        )
        await _until(pilot, lambda: approval.waiting)
        await pilot.press("escape")
        decisions = await asyncio.wait_for(task, 3)
        await pilot.pause()
        assert decisions[0]["type"] == "respond"
        assert "declined" in decisions[0]["message"]
        assert not approval.waiting
        notes = "\n".join(str(n.content) for n in app.query(Note))
        assert "Which database?" in notes and "declined" in notes.lower()
        assert "Which host?" not in notes


@pytest.mark.parametrize("corrupt", [b"{broken", b"[]", b"\xff"])
async def test_corrupt_session_index_is_reported_and_backed_up(
    tmp_path: Path, corrupt: bytes
) -> None:
    async def stream(_request: dict[str, Any]) -> Any:
        yield {"type": "token", "content": "ok"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    store = app.session._session_store()
    store.parent.mkdir(parents=True, exist_ok=True)
    store.write_bytes(corrupt)
    async with app.run_test(size=(100, 40)) as pilot:
        await app.session._command("/resume")
        notes = "\n".join(str(n.content).replace("\n  ", "") for n in app.query(Note))
        assert "corrupt" in notes.lower() and str(store) in notes
        assert store.read_bytes() == corrupt

        await app.session._send("hello")
        await _until(pilot, lambda: not app.session.running)
        backup = store.with_name(store.name + ".corrupt")
        assert backup.read_bytes() == corrupt
        assert list_sessions(store, tmp_path)[0]["title"] == "hello"
        notes = "\n".join(str(n.content).replace("\n  ", "") for n in app.query(Note))
        assert str(backup) in notes

        store.write_bytes(b"second corruption")
        await app.session._send("again")
        await _until(pilot, lambda: not app.session.running)
        assert backup.read_bytes() == corrupt
        copies = [p.read_bytes() for p in store.parent.glob(store.name + ".corrupt*")]
        assert sorted(copies) == sorted([corrupt, b"second corruption"])


def test_code_silences_only_retired_history_warning(
    tmp_octop_home: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    from octop.code.command import _open_services
    from octop.config import _warn_retired_history_config, load_config

    monkeypatch.setenv("OCTOP_HOME", str(tmp_octop_home))
    monkeypatch.setenv("OCTOP_HISTORY_V2_ENABLED", "1")
    monkeypatch.setenv("OCTOP_PORT", "invalid")
    config = tmp_octop_home / "config.json"
    config.write_text('{"history_v2_enabled": true}', encoding="utf-8")
    _warn_retired_history_config.cache_clear()
    try:
        with _open_services():
            assert "retired and ignored" not in caplog.text
            assert "OCTOP_PORT" in caplog.text
        load_config(config)
        assert "retired and ignored" in caplog.text
    finally:
        _warn_retired_history_config.cache_clear()


def test_exit_command_reopens_exact_session_in_its_project(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import shlex
    from contextlib import nullcontext
    from unittest.mock import AsyncMock

    import click
    from click.testing import CliRunner

    from octop.code import command, headless
    from octop.code.store import sessions_path
    from octop.code.trust import remember_trust
    from octop.i18n import tr

    services = _services(tmp_path)
    project = (tmp_path / "project folder").resolve()
    project.mkdir()
    expert = tmp_path / "octop" / "agents" / "a1"
    store = sessions_path(expert, services.agent_repo.get("a1").config_json)
    save_session(store, project, thread_id="code-older", agent_id="a1", title="legacy")
    monkeypatch.setattr(command, "_open_services", lambda: nullcontext(services))
    monkeypatch.setattr(command, "_pinned_defaults", lambda: (None, None))
    monkeypatch.setattr(
        coding, "build_coding_agent", lambda *a, **kw: _fake_agent(aclose=AsyncMock())
    )
    run = AsyncMock(return_value=0)
    monkeypatch.setattr(headless, "run_print", run)

    monkeypatch.chdir(tmp_path)
    remember_trust(services.paths.root, tmp_path)
    runner = CliRunner()
    flags = ["--agent", "a1", "--print", "continue"]
    fresh = runner.invoke(command.code_cmd, [str(project), *flags])
    assert fresh.exit_code == 0, fresh.output
    new_id = run.await_args.kwargs["thread_id"]
    assert new_id.startswith("octop-")
    short = command._resume_command(new_id, agent_id=None, user=None)
    assert short == f"octop code resume {new_id}"
    for locale in ("zh", "en"):
        assert tr("code_cli.goodbye", locale, command=short).splitlines()[1] == short
    latest = runner.invoke(command.code_cmd, ["--resume", str(project), *flags])
    assert latest.exit_code == 0, latest.output
    assert run.await_args.kwargs["thread_id"] == new_id

    with click.Context(command.code_cmd, info_name="octopcode"):
        hint = command._resume_command("code-older", agent_id="a1", user=None)
    assert hint == "octop code resume code-older --agent a1"

    def check_project(*args: Any, **kwargs: Any) -> Any:
        assert kwargs["project"] == project
        assert not kwargs["trust_project"]
        return _fake_agent(aclose=AsyncMock())

    monkeypatch.setattr(coding, "build_coding_agent", check_project)
    exact = runner.invoke(command.code_cmd, [*shlex.split(hint)[2:], "--print", "continue"])
    assert exact.exit_code == 0, exact.output
    assert run.await_args.kwargs["thread_id"] == "code-older"

    for thread, path in (("code-missing", project), ("code-older", tmp_path)):
        missing = runner.invoke(command.code_cmd, ["resume", thread, str(path), *flags])
        assert missing.exit_code == 1 and "not found" in missing.output
    newer = runner.invoke(command.code_cmd, ["resume", new_id, *flags])
    assert newer.exit_code == 0, newer.output
    assert run.await_args.kwargs["thread_id"] == new_id
    missing = runner.invoke(command.code_cmd, ["resume", "unknown", *flags])
    assert missing.exit_code == 1 and "not found" in missing.output
    project.rename(tmp_path / "moved")
    unavailable = runner.invoke(command.code_cmd, ["resume", new_id, *flags])
    assert unavailable.exit_code == 1 and "Project unavailable" in unavailable.output
    assert run.await_count == 4


def test_cli_resume_reports_a_corrupt_session_index(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contextlib import nullcontext

    import click

    from octop.code import command
    from octop.code.store import sessions_path
    from octop.infra.users import acting

    services = _services(tmp_path)
    project = tmp_path / "project"
    project.mkdir()
    expert = tmp_path / "octop" / "agents" / "a1"
    store = sessions_path(expert, services.agent_repo.get("a1").config_json)
    store.parent.mkdir(parents=True, exist_ok=True)
    store.write_text("{broken", encoding="utf-8")
    monkeypatch.setattr(command, "_open_services", lambda: nullcontext(services))
    monkeypatch.setattr(command, "_pinned_defaults", lambda: (None, None))
    monkeypatch.setattr(acting, "resolve_acting_user_id", lambda *_a, **_kw: 1)

    with pytest.raises(click.ClickException, match=r"corrupt"):
        asyncio.run(command._run(project, agent_id="a1", as_user=None, resume=True))
    assert store.read_text(encoding="utf-8") == "{broken"


def test_migrated_sessions_keep_their_order_and_timestamps(tmp_path: Path) -> None:
    from octop.code.store import migrate_global_sessions

    project = tmp_path / "project"
    store = tmp_path / "expert" / "code_sessions.json"
    store.parent.mkdir()
    existing = {"thread_id": "existing", "agent_id": "a1", "title": "existing", "at": 300}
    store.write_text(json.dumps({str(project): [existing]}), encoding="utf-8")
    old = [
        {"thread_id": "newest", "agent_id": "a1", "title": "newest", "at": 200},
        {"thread_id": "other", "agent_id": "a2", "title": "other", "at": 150},
        {"thread_id": "oldest", "agent_id": "a1", "title": "oldest", "at": 100},
    ]
    (tmp_path / "code_sessions.json").write_text(json.dumps({str(project): old}), encoding="utf-8")
    migrate_global_sessions(tmp_path, lambda agent: store if agent == "a1" else None)
    assert list_sessions(store, project) == [existing, old[0], old[2]]


@pytest.mark.parametrize("committed", [True, False])
def test_diff_includes_staged_and_unstaged_changes(tmp_path: Path, committed: bool) -> None:
    from octop.code.project import diff

    def git(*args: str) -> None:
        subprocess.run(
            [
                "git",
                "-C",
                str(tmp_path),
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "-c",
                "commit.gpgsign=false",
                *args,
            ],
            check=True,
            capture_output=True,
        )

    git("init", "-q")
    project = tmp_path / "sub"
    project.mkdir()
    if committed:
        (project / "unstaged.txt").write_text("before\n")
        git("add", ".")
        git("commit", "-q", "--no-verify", "-m", "initial")
        (project / "unstaged.txt").write_text("unstaged change\n")
    (project / "staged.txt").write_text("staged change\n")
    (tmp_path / "outside.txt").write_text("outside change\n")
    git("add", str(project / "staged.txt"), "outside.txt")
    (project / "untracked.txt").write_text("untracked change\n")

    result = diff(project)
    assert result is not None
    assert "+staged change" in result
    if committed:
        assert "+unstaged change" in result
    assert "outside change" not in result
    assert "untracked change" not in result


class _SubModel(BaseHTTPRequestHandler):
    tools: list[frozenset[str]] = []

    def log_message(self, *args: Any) -> None:
        pass

    def do_POST(self) -> None:  # noqa: N802
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        names = frozenset(tool["function"]["name"] for tool in body.get("tools", []))
        type(self).tools.append(names)
        tool_msgs = [message for message in body["messages"] if message["role"] == "tool"]
        parent = "task" in names
        message: dict[str, Any] = {
            "role": "assistant",
            "content": "sub done" if not parent else "all done",
        }
        if parent and not tool_msgs:
            args = {"description": "Write the note", "subagent_type": "general-purpose"}
            call = {
                "index": 0,
                "id": "task1",
                "type": "function",
                "function": {"name": "task", "arguments": json.dumps(args)},
            }
            message = {"role": "assistant", "content": None, "tool_calls": [call]}
        elif not parent and not tool_msgs:
            args = {"file_path": "/note.txt", "content": "from sub\n"}
            call = {
                "index": 0,
                "id": "w1",
                "type": "function",
                "function": {"name": "write_file", "arguments": json.dumps(args)},
            }
            message = {"role": "assistant", "content": "writing now", "tool_calls": [call]}
        choice = {"index": 0, "delta": message, "finish_reason": None}
        chunk = {"id": "x", "object": "chat.completion.chunk", "created": 0, "model": "m"}
        payload = f"data: {json.dumps({**chunk, 'choices': [choice]})}\n\ndata: [DONE]\n\n".encode()
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("content-length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


@requires_project_harness
@pytest.mark.parametrize("approve", [True, False])
async def test_subagent_write_waits_for_approval(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, approve: bool
) -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _SubModel)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    _SubModel.tools = []
    _fake_providers(monkeypatch, f"http://127.0.0.1:{server.server_port}/v1")
    project = tmp_path / "project"
    project.mkdir()
    shell = ProjectShell(root_dir=project, virtual_mode=True)
    agent = coding.build_coding_agent(
        _services(tmp_path), agent_id="a1", user_id=1, project=project, shell=shell
    )
    app = _app(tmp_path, agent, project, shell)
    try:
        async with app.run_test(size=(100, 40)) as pilot:
            await pilot.press("g", "o", "enter")
            approval = app.query_one(Approval)
            await _until(pilot, lambda: approval.waiting)
            assert not (project / "note.txt").exists()
            await pilot.pause(Approval.GUARD)
            await pilot.press("enter" if approve else "escape")
            await _until(pilot, lambda: not app.session.running)
            rows = app.query_one("#tasks", Static).content
            shown = rows.plain if isinstance(rows, Text) else str(rows)
    finally:
        await agent.aclose()
        server.shutdown()
        server.server_close()

    assert (project / "note.txt").exists() is approve
    assert "Write the note" in shown
    sub_tools = next(names for names in _SubModel.tools if "task" not in names)
    assert "write_file" in sub_tools
    assert not sub_tools & {
        "task",
        "browser_use",
        "read_env_file",
        "ask_user_question",
        "send_file_to_user",
    }


class _ParallelSubModel(BaseHTTPRequestHandler):
    def log_message(self, *args: Any) -> None:
        pass

    def do_POST(self) -> None:  # noqa: N802
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        names = frozenset(tool["function"]["name"] for tool in body.get("tools", []))
        tool_msgs = [message for message in body["messages"] if message["role"] == "tool"]
        parent = "task" in names
        message: dict[str, Any] = {
            "role": "assistant",
            "content": "all done" if parent else "sub done",
        }
        if parent and not tool_msgs:
            calls = []
            for index, label in enumerate(("alpha", "beta")):
                args = {"description": f"Write {label}", "subagent_type": "general-purpose"}
                calls.append(
                    {
                        "index": index,
                        "id": f"task-{label}",
                        "type": "function",
                        "function": {"name": "task", "arguments": json.dumps(args)},
                    }
                )
            message = {"role": "assistant", "content": None, "tool_calls": calls}
        elif not parent and not tool_msgs:
            text = json.dumps(body["messages"])
            label = "beta" if "beta" in text else "alpha"
            call = {
                "index": 0,
                "id": f"w-{label}",
                "type": "function",
                "function": {
                    "name": "write_file",
                    "arguments": json.dumps(
                        {"file_path": f"/{label}.txt", "content": f"{label}\n"}
                    ),
                },
            }
            message = {"role": "assistant", "content": "writing now", "tool_calls": [call]}
        choice = {"index": 0, "delta": message, "finish_reason": None}
        chunk = {"id": "x", "object": "chat.completion.chunk", "created": 0, "model": "m"}
        payload = f"data: {json.dumps({**chunk, 'choices': [choice]})}\n\ndata: [DONE]\n\n".encode()
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("content-length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


@requires_project_harness
async def test_parallel_subagent_writes_resume_after_approval(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.infra.gateway.hitl.stream_compat import install_harness_hitl_compat

    install_harness_hitl_compat()
    server = ThreadingHTTPServer(("127.0.0.1", 0), _ParallelSubModel)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    _fake_providers(monkeypatch, f"http://127.0.0.1:{server.server_port}/v1")
    project = tmp_path / "project"
    project.mkdir()
    shell = ProjectShell(root_dir=project, virtual_mode=True)
    agent = coding.build_coding_agent(
        _services(tmp_path), agent_id="a1", user_id=1, project=project, shell=shell
    )
    app = _app(tmp_path, agent, project, shell)
    try:
        async with app.run_test(size=(100, 40)) as pilot:
            await pilot.press(*"/yolo", "enter")
            await _until(pilot, lambda: app.session.yolo)
            await pilot.press("g", "o", "enter")
            await _until(
                pilot,
                lambda: (project / "alpha.txt").exists() and (project / "beta.txt").exists(),
            )
            await _until(pilot, lambda: not app.session.running)
    finally:
        await agent.aclose()
        server.shutdown()
        server.server_close()

    assert (project / "alpha.txt").read_text(encoding="utf-8") == "alpha\n"
    assert (project / "beta.txt").read_text(encoding="utf-8") == "beta\n"
    release = asyncio.Event()
    call = {
        "id": "task1",
        "name": "task",
        "args": {"description": "Write the note", "subagent_type": "general-purpose"},
    }

    async def stream(_request: dict[str, Any], **_kwargs: Any) -> Any:
        yield {
            "type": "state_update",
            "node": "model",
            "data": {"messages": [AIMessage("", tool_calls=[call])]},
        }
        yield {
            "type": "token",
            "content": "secret step",
            "node": "model",
            "subagent": "task1",
            "ns": ["tools:abc"],
        }
        yield {
            "type": "tool_call_chunk",
            "id": "w1",
            "name": "write_file",
            "node": "model",
            "subagent": "task1",
        }
        await release.wait()
        yield {
            "type": "tool_result",
            "messages": [ToolMessage("sub done", tool_call_id="task1", name="task")],
        }
        yield {"type": "token", "content": "all done"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: bool(app.session._subtasks))
        row = app.query_one("#tasks", Static)
        shown = row.content.plain if isinstance(row.content, Text) else str(row.content)
        assert "Write the note" in shown and "s" in shown
        assert "Write" in shown.splitlines()[-1]
        assert all("secret step" not in reply.source for reply in app.query(Reply))
        app.session.log_view.focus()
        await pilot.press("down", "enter")
        await _until(pilot, lambda: isinstance(app.screen, SubagentScreen))
        detail = app.screen.query_one("#subagent-text", Static)
        body = detail.content.plain if isinstance(detail.content, Text) else str(detail.content)
        assert "secret step" in body and "Write" in body
        await pilot.press("escape")
        await _until(pilot, lambda: not isinstance(app.screen, SubagentScreen))
        release.set()
        await _until(pilot, lambda: not app.session.running)


def _task_call(call_id: str, description: str) -> dict[str, Any]:
    return {
        "id": call_id,
        "name": "task",
        "args": {"description": description, "subagent_type": "general-purpose"},
    }


def _plain(widget: Static) -> str:
    content = widget.content
    return content.plain if isinstance(content, Text) else str(content)


async def test_subtask_rows_stay_on_one_line_and_up_moves_the_selection(tmp_path: Path) -> None:
    long = "Read the files:\n" + "then summarize every function in the module " * 6
    calls = [_task_call("t1", long), _task_call("t2", "Second job")]

    async def stream(_request: dict[str, Any], **_kwargs: Any) -> Any:
        yield {
            "type": "state_update",
            "node": "model",
            "data": {"messages": [AIMessage("", tool_calls=calls)]},
        }
        for call in calls:
            yield {
                "type": "tool_result",
                "messages": [ToolMessage("ok", tool_call_id=call["id"], name="task")],
            }

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(80, 30)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: bool(app.session._subtasks) and not app.session.running)
        await pilot.pause()
        row = app.query_one("#tasks", Static)
        lines = _plain(row).splitlines()
        assert len(lines) == 2 and row.region.height == 2
        assert "then summarize" in lines[0] and lines[0].rstrip().endswith("s")
        await pilot.press("down", "down", "up")
        assert app.session._sub_at == 0
        assert app.query_one(Composer).text == ""
        await pilot.press("up")
        assert app.session._sub_at is None


async def test_clicking_a_subtask_row_opens_its_steps(tmp_path: Path) -> None:
    release = asyncio.Event()

    async def stream(_request: dict[str, Any], **_kwargs: Any) -> Any:
        yield {
            "type": "state_update",
            "node": "model",
            "data": {"messages": [AIMessage("", tool_calls=[_task_call("t1", "Read the store")])]},
        }
        yield {
            "type": "tool_call_chunk",
            "id": "r1",
            "name": "read_file",
            "subagent": "t1",
            "ns": ["tools:abc"],
        }
        yield {
            "type": "state_update",
            "node": "model",
            "data": {
                "messages": [
                    AIMessage(
                        "",
                        tool_calls=[
                            {
                                "id": "r1",
                                "name": "read_file",
                                "args": {"file_path": "/src/store.ts"},
                            }
                        ],
                    )
                ]
            },
            "ns": ["tools:abc"],
        }
        await release.wait()
        yield {
            "type": "tool_result",
            "messages": [ToolMessage("ok", tool_call_id="t1", name="task")],
        }

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(
            pilot, lambda: bool(app.session._subtasks) and bool(app.session._subtasks[0].steps)
        )
        await pilot.pause()
        shown = _plain(app.query_one("#tasks", Static))
        assert "Read" in shown and "/src/store.ts" in shown
        assert "/src/store.ts" in app.session._activity
        await pilot.click("#tasks")
        await _until(pilot, lambda: isinstance(app.screen, SubagentScreen))
        body = _plain(app.screen.query_one("#subagent-text", Static))
        assert "/src/store.ts" in body
        await pilot.press("escape")
        release.set()
        await _until(pilot, lambda: not app.session.running)

    nested = {"ns": ["tools:abc"]}
    write = {"id": "w1", "name": "write_file", "args": {"file_path": "/n.txt", "content": "x"}}

    async def stream(_request: dict[str, Any], **_kwargs: Any) -> Any:
        yield {
            "type": "state_update",
            "node": "model",
            "data": {"messages": [AIMessage("", tool_calls=[_task_call("t1", "Write")])]},
        }
        yield {"type": "token", "content": "starting", "subagent": "t1", **nested}
        yield {
            "type": "tool_call_chunk",
            "id": "w1",
            "name": "write_file",
            "subagent": "t1",
            **nested,
        }
        yield {
            "type": "state_update",
            "node": "model",
            "data": {"messages": [AIMessage("starting", tool_calls=[write])]},
            **nested,
        }
        yield {
            "type": "tool_result",
            "messages": [ToolMessage("Updated file /n.txt", tool_call_id="w1")],
            **nested,
        }
        yield {"type": "token", "content": "final [bold]answer", "subagent": "t1", **nested}
        yield {
            "type": "tool_result",
            "messages": [ToolMessage("final [bold]answer", tool_call_id="t1", name="task")],
        }

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: bool(app.session._subtasks) and not app.session.running)
        await pilot.press("down", "enter")
        await _until(pilot, lambda: isinstance(app.screen, SubagentScreen))
        await pilot.pause()
        detail = app.screen.query_one("#subagent-text", Static)
        assert isinstance(detail.content, Text)
        body = detail.content.plain
        assert body.count("Write") == 1 and "/n.txt" in body
        assert body.count("final [bold]answer") == 1
        assert body.index("starting") < body.index("/n.txt")
        box = app.screen.query_one("#subagent-box")
        assert box.region.x > 0 and abs(box.region.x - (100 - box.region.right)) <= 1
        assert app.screen.query_one("#subagent-title").parent is box


async def test_approval_closes_the_subtask_window_and_keeps_running_status(
    tmp_path: Path,
) -> None:
    ask = asyncio.Event()
    release = asyncio.Event()

    async def stream(_request: dict[str, Any], **_kwargs: Any) -> Any:
        yield {
            "type": "state_update",
            "node": "model",
            "data": {"messages": [AIMessage("", tool_calls=[_task_call("t1", "Write")])]},
        }
        await ask.wait()
        yield {
            "type": "hitl_required",
            "request": {
                "action_requests": [
                    {"name": "write_file", "args": {"file_path": "/n.txt", "content": "x"}}
                ]
            },
        }

    async def resume_hitl(_thread: str, _decisions: Any, **_kwargs: Any) -> Any:
        await release.wait()
        yield {
            "type": "tool_result",
            "messages": [ToolMessage("ok", tool_call_id="t1", name="task")],
        }

    agent = _fake_agent(stream=stream, resume_hitl=resume_hitl)
    app = _app(tmp_path, agent, tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: bool(app.session._subtasks))
        await pilot.press("down", "enter")
        await _until(pilot, lambda: isinstance(app.screen, SubagentScreen))
        ask.set()
        approval = app.query_one(Approval)
        await _until(pilot, lambda: approval.waiting)
        await pilot.pause()
        assert not isinstance(app.screen, SubagentScreen)
        approval.answer("yes")
        await _until(pilot, lambda: not approval.waiting and "Write" in app.session._activity)
        release.set()
        await _until(pilot, lambda: not app.session.running)


async def test_finished_sibling_keeps_the_subtask_status(tmp_path: Path) -> None:
    release = asyncio.Event()
    calls = [_task_call("t1", "One"), _task_call("t2", "Two")]

    async def stream(_request: dict[str, Any], **_kwargs: Any) -> Any:
        yield {
            "type": "state_update",
            "node": "model",
            "data": {"messages": [AIMessage("", tool_calls=calls)]},
        }
        yield {
            "type": "tool_result",
            "messages": [ToolMessage("ok", tool_call_id="t1", name="task")],
        }
        await release.wait()
        yield {
            "type": "tool_result",
            "messages": [ToolMessage("ok", tool_call_id="t2", name="task")],
        }

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 40)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(
            pilot,
            lambda: bool(app.session._subtasks) and app.session._subtasks[0].ended is not None,
        )
        await pilot.pause()
        assert app.session._activity == "Running Task…"
        release.set()
        await _until(pilot, lambda: not app.session.running)
        await pilot.press("n", "enter")
        await _until(pilot, lambda: not app.session.running)
        assert len(app.session._subtasks) == 2


def test_printable_drops_whole_color_codes() -> None:
    from octop.code.policy import printable

    assert printable("\x1b[32mOK\x1b[0m\n") == "OK\n"
    assert printable("\x1b]0;title\x07done") == "done"


async def test_compact_shows_progress_and_new_session_resets_tokens(tmp_path: Path) -> None:
    release = asyncio.Event()

    async def compact(_thread: str, model: str | None = None) -> Any:
        await release.wait()
        return SimpleNamespace(ok=True, summarized_count=3)

    app = _app(
        tmp_path,
        _fake_agent(acompact_conversation=compact),
        tmp_path,
        ProjectShell(root_dir=tmp_path),
    )
    async with app.run_test(size=(100, 40)) as pilot:
        app.session.used_thread = app.session.thread_id
        await asyncio.wait_for(app.session._command("/compact"), 2)
        working = app.query_one("#working", Static)
        await _until(pilot, lambda: working.display and "Compacting" in _plain(working), 5)
        release.set()
        await _until(pilot, lambda: not app.session.running)
        app.session._tokens = [10, 2]
        first = app.session.thread_id
        assert first.startswith("octop-")
        await app.session._command("/new")
        assert app.session.thread_id.startswith("octop-") and app.session.thread_id != first
        assert app.session._tokens == [0, 0]


async def test_help_groups_keys_in_aligned_highlighted_columns(tmp_path: Path) -> None:
    from octop.code import theme
    from octop.code.widgets import HelpView

    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(120, 50)) as pilot:
        original = app.screen
        await pilot.press("question_mark")
        await _until(pilot, lambda: app.screen.query(HelpView))
        await pilot.pause()
        box = app.screen.query_one("#sheet-box")
        assert box.region.bottom == 50 and box.region.height <= 25
        await pilot.press("right")
        view = next(v for v in app.screen.query(HelpView) if v.display)
        shown = view.content
        assert isinstance(shown, Text)
        lines = shown.plain.splitlines()
        assert _plain(app.screen.query_one(".active", Static)) == "Commands"
        model = next(line for line in lines if line.startswith("/model"))
        resume = next(line for line in lines if line.startswith("/resume"))
        assert model.index("switch model") == resume.index("resume a session")
        assert any(theme.current.accent in str(span.style) for span in shown.spans)
        await pilot.resize_terminal(48, 50)
        await pilot.pause()
        narrow = _plain(view).splitlines()
        assert all(cell_len(line) <= view.content_size.width for line in narrow)
        assert any(line.startswith("/exit") for line in narrow)
        await pilot.press("pagedown")
        await pilot.pause(0.3)
        assert app.screen.query_one("#sheet-body").scroll_y > 0
        await pilot.press("question_mark")
        assert app.screen is original and app.query(Splash)
        await pilot.press(*"/help", "enter", "escape")
        assert app.screen is original and app.query_one(Composer).has_focus
        assert not app.session.log_view.query(HelpView)


def _rows(app: CodeApp) -> list[str]:
    return [
        "".join(segment.text for segment in strip)
        for strip in app.screen._compositor.render_strips()
    ]


async def test_transcript_menu_and_input_share_one_text_column(tmp_path: Path) -> None:
    call = {"id": "c1", "name": "execute", "args": {"command": "echo hi"}}

    async def stream(_request: dict[str, Any]) -> Any:
        yield {"type": "reasoning", "content": "pondering"}
        yield {
            "type": "state_update",
            "node": "model",
            "data": {"messages": [AIMessage("", tool_calls=[call])]},
        }
        yield {"type": "tool_result", "messages": [ToolMessage("hi", tool_call_id="c1")]}
        yield {"type": "token", "content": "finished"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(90, 30)) as pilot:
        await pilot.press(*"question", "enter")
        await _until(pilot, lambda: not app.session.running and app.query(Reply))
        await pilot.press("/", "m")
        menu = app.query_one("#menu", OptionList)
        await _until(pilot, lambda: menu.display)
        await pilot.pause()
        rows = _rows(app)

        def column(word: str) -> int:
            line = next(row for row in rows if word in row)
            return cell_len(line[: line.index(word)])

        assert column("question") == column("finished") == column("/model") == 4
        assert app.query_one(Composer).content_region.x == 4
        assert any(row[2:4] == "❯ " for row in rows if "/model" in row)


async def test_consecutive_steps_fold_into_one_summary_and_ctrl_o_opens_all(
    tmp_path: Path,
) -> None:
    from octop.code.widgets import ProcessGroup, Thought

    calls = [
        {"id": "r1", "name": "read_file", "args": {"file_path": "/a.py"}},
        {"id": "r2", "name": "read_file", "args": {"file_path": "/b.py"}},
    ]

    async def stream(_request: dict[str, Any]) -> Any:
        yield {"type": "reasoning", "content": "look first"}
        yield {
            "type": "state_update",
            "node": "model",
            "data": {"messages": [AIMessage("", tool_calls=calls)]},
        }
        yield {
            "type": "tool_result",
            "messages": [ToolMessage("alpha\nbeta", tool_call_id=c["id"]) for c in calls],
        }
        yield {"type": "token", "content": "done"}

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(90, 30)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: not app.session.running and app.query(Reply))
        await pilot.pause()
        group = app.query_one(ProcessGroup)
        assert group.region.height == 1
        assert "read 2" in _plain(group.query_one(".process-head", Static))
        await pilot.press("ctrl+o")
        await pilot.pause()
        assert group.open and app.query_one(Thought).open
        assert all(block.open and block.display for block in app.query(ToolBlock))
        assert any("beta" in row for row in _rows(app))
        await pilot.press("ctrl+o")
        await pilot.pause()
        assert not group.open and group.region.height == 1


async def test_failed_step_stays_visible_in_a_folded_summary(tmp_path: Path) -> None:
    from octop.code.widgets import ProcessGroup

    calls = [
        {"id": "r1", "name": "read_file", "args": {"file_path": "/a.py"}},
        {"id": "x1", "name": "execute", "args": {"command": "make deploy"}},
    ]

    async def stream(_request: dict[str, Any]) -> Any:
        yield {
            "type": "state_update",
            "node": "model",
            "data": {"messages": [AIMessage("", tool_calls=calls)]},
        }
        yield {
            "type": "tool_result",
            "messages": [
                ToolMessage("alpha", tool_call_id="r1"),
                ToolMessage("no rule", tool_call_id="x1", status="error"),
            ],
        }

    app = _app(tmp_path, _fake_agent(stream=stream), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(90, 30)) as pilot:
        await pilot.press("g", "o", "enter")
        await _until(pilot, lambda: not app.session.running and app.query(ProcessGroup))
        await pilot.pause()
        read, run = app.query(ToolBlock)
        assert not read.display and run.display
        assert _plain(run).startswith("✗")


def test_diff_shows_line_numbers_and_highlights_code() -> None:
    from octop.code import theme
    from octop.code.widgets import styled_diff

    theme.use("dark")
    painted = styled_diff(
        ["@@ -10,2 +10,2 @@", " def f():", "-    return 1", "+    return 2"],
        width=40,
        path="a.py",
    )
    rows = painted.plain.splitlines()
    assert rows[0].split()[:2] == ["10", "def"]
    assert rows[1].split()[:2] == ["11", "-"]
    assert rows[2].split()[:2] == ["11", "+"]
    assert any(theme.current.keyword in str(span.style) for span in painted.spans)
    assert all(cell_len(row) == 40 for row in rows[1:])


async def test_status_and_permissions_use_the_help_layout(tmp_path: Path) -> None:
    from octop.code.widgets import HelpView

    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(90, 30)) as pilot:
        for command, expected in (
            ("/status", "Coder"),
            ("/permissions", "Mode"),
            ("/settings", "Theme"),
        ):
            await app.session._command(command)
            await pilot.pause()
            view = next(v for v in app.screen.query(HelpView) if v.display)
            assert expected.lower() in _plain(view).lower()
            if command == "/status":
                await pilot.press("left")
                assert app.session.thread_id in _plain(
                    next(v for v in app.screen.query(HelpView) if v.display)
                )
            await pilot.click("#sheet-close")
            assert app.query_one(Composer).has_focus
            assert not app.session.log_view.query(HelpView)


async def test_long_subtask_window_scrolls_and_keeps_its_hint(tmp_path: Path) -> None:
    from octop.code.widgets import SubagentScreen

    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 36)) as pilot:
        await app.session.tool_start("t1", "task", {"description": "Long job"})
        for index in range(60):
            await app.session.sub_event(
                "t1", {"type": "tool_call_chunk", "id": f"s{index}", "name": "read_file"}
            )
        app.session._sub_at = 0
        app.session._open_subtask()
        await pilot.pause()
        await pilot.pause()
        screen = app.screen
        assert isinstance(screen, SubagentScreen)
        box = screen.query_one("#subagent-box")
        body = screen.query_one("#subagent-body")
        hint = screen.query_one("#subagent-hint")
        assert body.max_scroll_y > 0
        assert box.max_scroll_y == 0
        assert box.content_region.contains_region(hint.region)
        assert any(app.session.t("subagent_close") in row for row in _rows(app))


async def test_long_approval_keeps_its_choices_on_screen(tmp_path: Path) -> None:
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(80, 24)) as pilot:
        content = "\n".join(f"x{i} = {i}" for i in range(40))
        task = asyncio.create_task(
            app.session._approve("write_file", {"file_path": "/a.py", "content": content})
        )
        approval = app.query_one(Approval)
        await _until(pilot, lambda: approval.waiting)
        await pilot.pause()
        await pilot.pause()
        choices = approval.query_one("#approval-options")
        shown = approval.content_region.contains_region(choices.region)
        scrolls = approval.query_one("#approval-scroll").max_scroll_y > 0
        approval.answer("no")
        await task
        assert shown and scrolls


def test_untrusted_project_guide_stays_out_of_the_prompt(tmp_path: Path) -> None:
    project = tmp_path / "project"
    project.mkdir()
    (project / "AGENTS.md").write_text("Use tabs.\n")
    (project / "CLAUDE.md").write_text("Use pathlib.\n")
    untrusted = coding._system_prompt(project, trusted=False)
    assert "Use tabs." not in untrusted and "Use pathlib." not in untrusted
    trusted = coding._system_prompt(project, trusted=True)
    assert "Use tabs." in trusted and "Use pathlib." in trusted


def test_session_rename_and_delete(tmp_path: Path) -> None:
    from octop.code.session import delete_session, rename_session

    store = tmp_path / "code_sessions.json"
    project = tmp_path / "project"
    save_session(store, project, thread_id="t1", agent_id="a1", title="old")
    assert rename_session(store, project, "t1", "new title")
    assert list_sessions(store, project)[0]["title"] == "new title"
    assert delete_session(store, project, "t1")
    assert list_sessions(store, project) == []


def test_trust_is_remembered(tmp_path: Path) -> None:
    from octop.code.trust import is_trusted, project_offers_content, remember_trust

    project = tmp_path / "project"
    project.mkdir()
    assert not project_offers_content(project)
    (project / "AGENTS.md").write_text("hi\n")
    assert project_offers_content(project)
    only_settings = tmp_path / "settings-only"
    (only_settings / ".octop").mkdir(parents=True)
    (only_settings / ".octop" / "settings.json").write_text("{}\n")
    assert project_offers_content(only_settings)
    home = tmp_path / "octop"
    home.mkdir()
    assert not is_trusted(home, project)
    remember_trust(home, project)
    assert is_trusted(home, project)


def test_user_command_loses_to_the_project(tmp_path: Path) -> None:
    from octop.code.commands import find_command

    home = tmp_path / "octop"
    (home / "commands").mkdir(parents=True)
    (home / "commands" / "ship.md").write_text("user ship\n")
    project = tmp_path / "project"
    (project / ".octop" / "commands").mkdir(parents=True)
    (project / ".octop" / "commands" / "ship.md").write_text("project ship\n")
    assert find_command(project, "/ship", user_home=home, trusted=False).body == "user ship\n"
    assert find_command(project, "/ship", user_home=home, trusted=True).body == "project ship\n"


async def test_plan_mode_and_permission_edits(tmp_path: Path) -> None:
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(100, 30)) as pilot:
        await app.session._command("/plan")
        assert app.session.plan
        await app.session._command("/permissions allow pytest -q")
        assert ("execute", "pytest -q") in app.session.allowed
        await app.session._command("/permissions forget pytest -q")
        assert ("execute", "pytest -q") not in app.session.allowed
        await pilot.pause()


async def test_print_mode_rejects_writes_unless_yolo() -> None:
    from octop.code.headless import PrintView

    view = PrintView(yolo=False)
    denied = await view.decide([{"name": "write_file", "args": {"file_path": "/a"}}])
    assert denied[0]["type"] == "reject"
    allowed = await PrintView(yolo=True).decide([{"name": "execute", "args": {"command": "ls"}}])
    assert allowed[0]["type"] == "approve"


def test_diff_files_include_untracked(tmp_path: Path) -> None:
    from octop.code.project import diff_files

    project = tmp_path / "repo"
    project.mkdir()
    subprocess.run(["git", "init"], cwd=project, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "t@example.com"], cwd=project, check=True)
    subprocess.run(["git", "config", "user.name", "t"], cwd=project, check=True)
    (project / "a.txt").write_text("one\n")
    subprocess.run(["git", "add", "a.txt"], cwd=project, check=True)
    subprocess.run(["git", "commit", "-m", "init"], cwd=project, check=True, capture_output=True)
    (project / "b.txt").write_text("two\n")
    (project / "中文.txt").write_text("new", encoding="utf-8")
    subprocess.run(["git", "add", "中文.txt"], cwd=project, check=True)

    names = [name for name, _text in diff_files(project) or []]
    assert "b.txt" in names and "中文.txt" in names


async def test_todo_progress_tracks_successful_updates_and_resets(tmp_path: Path) -> None:
    from octop.code.widgets import TodoSheet

    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))

    async def update(states: list[str], failed: bool = False) -> None:
        items = [{"content": f"item {i}", "status": state} for i, state in enumerate(states)]
        await app.session.tool_start("todo", "write_todos", {"todos": items})
        await app.session.tool_done("todo", "", failed=failed)

    async with app.run_test(size=(80, 24)) as pilot:
        panel = app.query_one("#todos", Static)
        assert not panel.display
        release = asyncio.Event()
        app.session._start(release.wait())
        await update(["completed", "pending", "in_progress", "pending", "pending"])
        assert panel.display and "1/5" in _plain(panel)
        assert "item 2" in _plain(panel).splitlines()[1]
        await update([], failed=True)
        assert "1/5" in _plain(panel)
        await pilot.resize_terminal(48, 16)
        await pilot.pause()
        assert len(_plain(panel).splitlines()) == 1
        await pilot.press("ctrl+t")
        assert isinstance(app.screen, TodoSheet)
        prompt = asyncio.create_task(app.session._approve("execute", {"command": "pytest"}))
        await _until(pilot, lambda: app.query_one(Approval).waiting)
        await pilot.pause()
        assert not panel.display and not isinstance(app.screen, TodoSheet)
        app.query_one(Approval).answer("no")
        await prompt
        app.session.interrupted = True
        release.set()
        await _until(pilot, lambda: not app.session.running)
        await pilot.pause()
        assert panel.display and "1/5" in _plain(panel)
        await update(["completed"] * 5)
        assert not panel.display
        assert any("All 5 tasks completed" in _plain(n) for n in app.query(Note))
        await update(["pending"])
        await app.session._command("/new")
        assert not app.session._todos and not app.session.query_one("#todos").display
        assert panel.display and not app.panes[0].display
        await app.open_session(app.panes[0].key)
        assert app.session._todos and panel.display


async def test_fast_command_does_not_pick_stale_menu(tmp_path: Path) -> None:
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with app.run_test(size=(80, 24)):
        app.session._set_input("/u")
        app.session._update_menu()
        app.session._set_input("/undo")
        assert not app.session.composer_key("enter")
        assert app.session._menu is None


def test_create_worktree(tmp_path: Path) -> None:
    from octop.code.project import worktrees

    project = tmp_path / "repo"
    project.mkdir()
    subprocess.run(["git", "init"], cwd=project, check=True)
    subprocess.run(
        [
            "git",
            "-c",
            "user.name=test",
            "-c",
            "user.email=test@example.org",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--allow-empty",
            "-m",
            "init",
        ],
        cwd=project,
        check=True,
    )
    assert "feature" in worktrees(project, "feature")
    assert (tmp_path / "repo-feature" / ".git").is_file()
    with pytest.raises(ValueError):
        worktrees(project, "../invalid")


@pytest.mark.parametrize("output", ["json", "jsonl"])
async def test_print_failure_is_structured(
    tmp_path: Path, output: str, capsys: pytest.CaptureFixture[str]
) -> None:
    from octop.code.headless import run_print

    def fail(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("provider unavailable")

    assert (
        await run_print(
            _fake_agent(stream=fail),
            "test",
            thread_id="t",
            project=tmp_path,
            yolo=False,
            mcp=False,
            output=output,
        )
        == 1
    )
    result = json.loads(capsys.readouterr().out)
    assert result["ok"] is False and result["errors"] == ["provider unavailable"]


def test_lsp_reads_complete_frames_and_versions(tmp_path: Path) -> None:
    from octop.code.lsp import _Client, _resolve

    if sys.platform == "win32":
        pytest.skip("POSIX pipe selectors")
    target = tmp_path / "main.py"
    target.write_text("pass", encoding="utf-8")
    assert _resolve(tmp_path, "/main.py") == target.resolve()
    server = """
import json,sys
version=0
while True:
    header=sys.stdin.buffer.readline()
    if not header: break
    sys.stdin.buffer.readline()
    body=json.loads(sys.stdin.buffer.read(int(header.split(b':')[1])))
    if 'textDocument' in body['params']:
        version=body['params']['textDocument']['version']
    if 'id' in body:
        data=json.dumps(dict(id=body['id'],result=version)).encode()
        frame=b'Content-Length: %d\\r\\n\\r\\n'%len(data)+data
        sys.stdout.buffer.write(frame)
        sys.stdout.buffer.flush()
"""
    client = _Client([sys.executable, "-u", "-c", server], tmp_path)
    try:
        for expected in (1, 2, 3):
            client.open_file(target)
            assert client.request("version", {}) == expected
    finally:
        client.close()


@requires_project_harness
async def test_print_relative_write_and_shell_use_the_project(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, model_url: str
) -> None:
    from octop.code.headless import run_print

    _fake_providers(monkeypatch, model_url)
    project = tmp_path / "my project"
    project.mkdir()
    monkeypatch.setattr(_Model, "tools", set())
    monkeypatch.setitem(_CALLS[0][1], "file_path", "relative.txt")
    agent = coding.build_coding_agent(
        _services(tmp_path), agent_id="a1", user_id=1, project=project
    )
    try:
        assert (
            await run_print(agent, "go", thread_id="print", project=project, yolo=True, mcp=False)
            == 0
        )
        assert (project / "relative.txt").read_text(encoding="utf-8").strip() == "hi"
        assert (project / "ran.txt").read_text(encoding="utf-8").strip() == "ran"
        home = tmp_path / "octop" / "agents" / "a1"
        assert not (home / "relative.txt").exists()
        assert not (home / "ran.txt").exists()
    finally:
        await agent.aclose()


async def test_plan_preserves_overlays_with_reasoning(tmp_path: Path) -> None:
    from octop.code.headless import PrintView
    from octop.infra.agents.conversation_mode import CONFIG_MODE_KEY

    async def stream(request: dict[str, Any], **kwargs: Any) -> Any:
        assert request["configurable"]["workspace_cwd"] == str(tmp_path)
        assert request["conversation_mode"] == "plan"
        assert request["configurable"][CONFIG_MODE_KEY] == "plan"
        assert request["configurable"]["octop_reasoning_overrides"] == {"effort": "high"}
        assert request["skills"] == request["mcp_servers"] == []
        assert "mcp_use_default" not in request
        yield {"type": "done"}

    await run_turn(
        _fake_agent(stream=stream),
        "plan",
        thread_id="t",
        project=tmp_path,
        model=None,
        view=PrintView(yolo=False),
        conversation_mode="plan",
        mcp=True,
        reasoning={"effort": "high"},
    )


async def test_sidebar_width_preference_and_escape(tmp_path: Path) -> None:
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    store = app.session._session_store()
    save_session(store, tmp_path, thread_id="code-saved", agent_id="a1", title="Earlier")
    async with app.run_test(size=(130, 32)) as pilot:
        await pilot.pause()
        assert app.sidebar.display and 28 <= app.sidebar.size.width <= 34
        assert app.session.size.width >= 95
        await pilot.press("ctrl+b")
        assert not app.sidebar.display
        await pilot.resize_terminal(80, 24)
        await pilot.press("x", "ctrl+b")
        assert app.sidebar.display and app.sidebar.options.has_focus
        assert app.session.size.width == 80
        await pilot.press("escape")
        assert not app.sidebar.display
        composer = app.session.query_one(Composer)
        assert composer.has_focus and composer.text == "x"
    again = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    async with again.run_test(size=(130, 32)) as pilot:
        await pilot.pause()
        assert not again.sidebar.display
        await pilot.press("ctrl+b", "escape")
        assert again.sidebar.display and again.session.query_one(Composer).has_focus


async def test_sidebar_resume_filter_rename_remove(tmp_path: Path) -> None:
    async def history(thread: str, **_: Any) -> list[Any]:
        return [HumanMessage(content=thread)]

    other = (tmp_path / "other").resolve()
    other.mkdir()
    app = _app(
        tmp_path, _fake_agent(aget_history=history), tmp_path, ProjectShell(root_dir=tmp_path)
    )
    app.ctx.extra_dirs = [tmp_path]
    store = app.session._session_store()
    save_session(store, other, thread_id="code-old", agent_id="a1", title="Target")
    save_session(store, other, thread_id="foreign", agent_id="a2", title="Hidden")
    async with app.run_test(size=(100, 32)) as pilot:
        first = app.session
        assert not app.sidebar.display and len(app.entries) == 2
        await pilot.resize_terminal(130, 32)
        assert not app.sidebar.display  # Another project's history must not open this sidebar.
        await pilot.press("z", "ctrl+r", *"target", "enter")
        await pilot.pause()
        assert app.ctx.project == other and app.session.thread_id == "code-old"
        assert (
            not app.ctx.trusted and not app.ctx.extra_dirs and app.ctx.shell is not first.ctx.shell
        )
        assert first.query_one(Composer).text == "z"
        await pilot.press("ctrl+r", "down", "r")
        assert app.sidebar.editor.has_focus and app.sidebar.mode == "rename"
        await pilot.press(*"updated", "enter")
        assert list_sessions(store, other, agent_id="a1")[0]["title"] == "updated"
        await pilot.press("d", "escape")
        assert app.session.thread_id == "code-old"
        await pilot.press("d", "y")
        assert app.session.thread_id != "code-old"
        assert [row["thread_id"] for row in list_sessions(store, other)] == ["foreign"]


async def test_sidebar_background_approval_queue_and_exit(tmp_path: Path) -> None:
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    ready = asyncio.Event()
    release = asyncio.Event()
    decisions = []
    async with app.run_test(size=(80, 28)) as pilot:
        first = app.session

        async def run() -> None:
            await ready.wait()
            decisions.append(await first._approve("execute", {"command": "echo test"}))

        first._start(run())
        await pilot.press("ctrl+b")
        for key in "nz":
            app.post_message(events.Key(key, key))
        await _until(pilot, lambda: app.session is not first and app.session.is_mounted)
        second = app.session
        await _until(pilot, lambda: second.query_one(Composer).text == "z")
        assert second is not first and first.running
        second._start(release.wait())
        ready.set()
        await _until(pilot, lambda: app.entries[first.key].state == "waiting")
        assert app.alert.display and second.query_one(Composer).has_focus
        assert app.entries[second.key].state == "running"
        await second._quit()
        assert app.is_running and not first.interrupted
        await pilot.press("ctrl+b", "exclamation_mark")
        assert app.sidebar.items == [tmp_path, first.key]
        await pilot.press("enter")
        assert app.session is first and first.query_one(Approval).has_focus
        first.query_one(Approval).answer("yes")
        await _until(pilot, lambda: not first.running)
        assert decisions == [{"type": "approve"}]
        release.set()
        await _until(pilot, lambda: second.unread == "done")
        assert app.alert.display and second.query_one(Composer).text == "z"
        await app.open_session(second.key)
        await pilot.pause()
        assert not second.unread and not app.alert.display and second.query_one(Composer).has_focus


@pytest.mark.parametrize("locale", ["zh", "en"])
async def test_sidebar_scope_experts_and_aligned_keys(tmp_path: Path, locale: str) -> None:
    from octop.code.store import sessions_path

    services = _services(tmp_path)
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    app.ctx.locale = locale
    app.ctx.services = services
    app.ctx.user_id = 1
    rows = []
    other = tmp_path / "child"
    other.mkdir()
    for agent_id, name in (("a1", "Coder"), ("a2", "Reviewer"), ("a3", "测试专家")):
        home = tmp_path / "octop" / "agents" / agent_id
        config = json.dumps({"workspace_dir": str(home)})
        rows.append(
            SimpleNamespace(agent_id=agent_id, name=name, kind="expert", config_json=config)
        )
        store = sessions_path(home, config)
        for project in (tmp_path, other):
            save_session(store, project, thread_id="code-same", agent_id=agent_id, title="Same")
    services.agent_repo.list_by_user = lambda user, include_disabled: rows
    async with app.run_test(size=(100, 28)) as pilot:
        await pilot.press("ctrl+b")
        sidebar = app.sidebar
        assert sidebar.options.has_focus
        assert other not in sidebar.items
        assert all((tmp_path, row.agent_id, "code-same") in sidebar.items for row in rows)
        text = "\n".join(line.text for line in app.screen._compositor.render_strips())
        assert all(row.name in text for row in rows)
        shortcuts = _plain(sidebar.query_one("#session-keys", Static)).splitlines()
        assert len(shortcuts) == 3
        assert all(cell_len(line) <= sidebar.content_size.width for line in shortcuts)
        assert [
            cell_len(line[: line.index(key)])
            for line, key in zip(shortcuts, ("n   ", "d   ", "Esc "), strict=True)
        ] == [15] * 3
        assert ("当前目录" if locale == "zh" else "Current") in text
        await pilot.press("right")
        assert other in sidebar.items
        await pilot.press("left")
        assert other not in sidebar.items
        await pilot.click("#session-heading", offset=(18, 1))
        assert other in sidebar.items
        await pilot.press("escape")
        assert other not in sidebar.items
        await pilot.press("a", "b", "left", "x")
        assert app.session.query_one(Composer).text == "axb"


@pytest.mark.parametrize("locale", ["en", "zh"])
async def test_narrow_approval_and_background_alert(tmp_path: Path, locale: str) -> None:
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    app.ctx.locale = locale
    async with app.run_test(size=(36, 15)) as pilot:
        first = app.session
        task = asyncio.create_task(first._approve("execute", {"command": "git diff --stat"}))
        approval = first.query_one(Approval)
        await _until(pilot, lambda: approval.waiting)
        await pilot.pause()
        assert approval.content_region.contains_region(
            approval.query_one("#approval-options").region
        )
        assert "Esc" in _plain(first.query_one("#footer", Static))
        await app.open_session(None)
        await pilot.pause()
        assert ("待处理 1" if locale == "zh" else "1 waiting") in _plain(app.alert)
        await pilot.resize_terminal(80, 24)
        await pilot.pause()
        lines = "".join(line.text for line in app.screen._compositor.render_strips())
        assert lines.count("Ctrl+B") == 1
        await pilot.click("#session-alert")
        assert app.sidebar.selected == first.key
        await pilot.press("enter", "escape")
        assert (await asyncio.wait_for(task, 3))["type"] == "reject"


@pytest.mark.parametrize("locale", ["en", "zh"])
async def test_provider_errors_explain_next_step_without_credentials(
    tmp_path: Path, locale: str
) -> None:
    app = _app(tmp_path, _fake_agent(), tmp_path, ProjectShell(root_dir=tmp_path))
    app.ctx.locale = locale
    async with app.run_test(size=(105, 30)):
        for message, key in [
            ("Error code: 401 - Incorrect API key provided: sk-do-not-echo", "auth"),
            ("HTTP 403 Forbidden", "permission"),
            ("Error code: 429 - insufficient_quota", "quota"),
            ("Error code: 429 - rate_limit_exceeded", "limit"),
            ("Connection error.", "connection"),
        ]:
            await app.session.error(message)
            note = list(app.session.query(Note))[-1]
            assert note._text == app.session.t("provider_error." + key)
            assert "sk-do-not-echo" not in note._text
        await app.session.error("Invalid tool arguments on line 401")
        assert "Invalid tool arguments on line 401" in list(app.session.query(Note))[-1]._text
