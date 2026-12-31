"""The full-screen ``octop code`` interface."""

from __future__ import annotations

import asyncio
import re
import time
import uuid
from dataclasses import dataclass, field, replace
from datetime import datetime
from pathlib import Path
from typing import Any, cast

from octop_harness.context_usage import context_usage_from_messages
from rich.text import Text
from textual import events
from textual.actions import SkipAction
from textual.app import App, ComposeResult
from textual.binding import Binding
from textual.containers import Horizontal, Vertical, VerticalScroll
from textual.scrollbar import ScrollBar
from textual.widgets import Input, OptionList, Static, TextArea
from textual.widgets.option_list import Option

from octop.code import project as repo
from octop.code import theme
from octop.code.commands import CommandError, find_command, load_commands, render_command
from octop.code.images import (
    MARKER,
    draft_paths,
    graphics_protocol,
    human_images,
    image_bytes,
    iterm_image,
    kitty_delete,
    kitty_place,
    kitty_transmit,
    kitty_unplace,
    message_text,
    model_content,
    next_image_id,
    read_clipboard_image,
    store_image,
    take_images,
)
from octop.code.policy import (
    auto_editable,
    change_lines,
    describe_action,
    printable,
    session_key,
)
from octop.code.session import (
    delete_session,
    list_sessions,
    new_thread_id,
    project_sessions,
    rename_session,
    save_session,
)
from octop.code.sidebar import Entry, Key, Sidebar
from octop.code.store import append_history, load_history, sessions_path
from octop.code.theme import DARK, LIGHT, textual_theme
from octop.code.turn import (
    REJECTED,
    STEER_DEPTH_CAP,
    STEER_TEXT_CAP_BYTES,
    parse_action,
    rejection_reason,
    run_turn,
)
from octop.code.widgets import (
    Approval,
    BottomSheet,
    Composer,
    DiffView,
    HalfScrollBar,
    HelpSection,
    Note,
    ProcessGroup,
    Reply,
    Splash,
    SubagentScreen,
    Thought,
    TodoSheet,
    ToolBlock,
    UserMessage,
    gutter,
    label,
    option_row,
    status_icon,
    styled_diff,
    tool_head,
    tool_target,
)
from octop.i18n import tr
from octop.infra.utils.json_file import JsonFileCorruptError

ScrollBar.renderer = HalfScrollBar

_EXIT_WORDS = frozenset({"exit", "quit", "/exit", "/quit", ":q"})


@dataclass
class _Step:
    """Something a subtask said, a tool it called, or an error it hit."""

    kind: str  # "say", "tool" or "error"
    text: str = ""
    tool: str = ""
    args: dict[str, Any] = field(default_factory=dict)
    call_id: str = ""
    state: str = "run"
    output: str = ""


@dataclass
class _Subtask:
    """One ``task`` call: the summary row, and the steps the detail window shows."""

    call_id: str
    summary: str
    started: float
    ended: float | None = None
    steps: list[_Step] = field(default_factory=list)
    spoken: str = ""
    result: str = ""
    failed: bool = False
    timed: bool = True


_COMMANDS = (
    "/model",
    "/resume",
    "/doctor",
    "/init",
    "/review",
    "/usage",
    "/cost",
    "/fork",
    "/tree",
    "/undo",
    "/restore",
    "/worktree",
    "/new",
    "/experts",
    "/skills",
    "/status",
    "/compact",
    "/permissions",
    "/yolo",
    "/copy",
    "/diff",
    "/theme",
    "/help",
    "/exit",
    "/rename",
    "/delete",
    "/export",
    "/plan",
    "/trust",
    "/memory",
    "/effort",
    "/add-dir",
    "/dirs",
    "/login",
    "/settings",
    "/sandbox",
    "/plugins",
    "/lsp",
    "/mcp",
    "/hooks",
)
_HELP_KEYS = (
    (
        "input",
        (
            ("Enter", "send"),
            ("Enter Enter", "steer"),
            ("↑", "edit_queue"),
            ("Shift+Enter", "newline"),
            ("↑↓", "history"),
            ("Ctrl+V", "image"),
            ("Ctrl+S", "stash"),
            ("Ctrl+G", "editor"),
        ),
    ),
    (
        "control",
        (
            ("Esc", "escape"),
            ("Ctrl+B", "sidebar"),
            ("Ctrl+R", "search_sessions"),
            ("Ctrl+O", "expand"),
            ("Ctrl+T", "tasks"),
            ("Shift+Tab", "mode"),
            ("PgUp PgDn", "page"),
            ("Ctrl+C", "copy_exit"),
            ("/", "commands"),
            ("@", "files"),
            ("!", "shell"),
        ),
    ),
    (
        "subtask",
        (
            ("↓", "subtask_select"),
            ("Enter", "subtask_open"),
            ("Esc", "subtask_close"),
        ),
    ),
)
_COMMAND_ALIASES = {"/expert": "/experts", "/quit": "/exit"}
_SLASH = re.compile(r"/[A-Za-z][\w:-]*(?:\s.*)?")
_FRAMES = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"
_FOLD_PASTE_LINES = 6
_TASK_ROWS = 4
_SHELL_OUTPUT_CHARS = 20_000


@dataclass
class CodeContext:
    """Everything the screen needs from outside."""

    agent: Any
    shell: Any
    agent_id: str
    expert: str
    project: Path
    home: Path
    expert_home: Path
    locale: str
    welcome: str = ""
    quick: list[tuple[str, str]] = field(default_factory=list)
    thread_id: str | None = None
    terminal_theme: str | None = None
    services: Any = None
    user_id: int | None = None
    sessions: Path | None = None
    trusted: bool = True
    extra_dirs: list[Path] = field(default_factory=list)
    effort: str = ""


@dataclass
class _Menu:
    kind: str  # "slash", "file", "model", "resume", "theme", "experts", "skills" or "diff"
    values: list[str]


def _short(path: Path) -> str:
    home = Path.home()
    if not path.is_relative_to(home):
        return str(path)
    relative = path.relative_to(home)
    return "~" if relative == Path(".") else f"~/{relative}"


def _provider_error(message: str) -> str | None:
    """Map provider responses to actionable hints without echoing credentials."""
    text = message.casefold()
    # A quota error may use HTTP 429, as does temporary throttling.
    if re.search(
        r"insufficient[_ ](?:quota|balance|credits?|funds)|credit balance|exceeded your current quota|余额不足|额度不足|payment required",
        text,
    ):
        return "quota"
    if re.search(
        r"invalid[_ ]api[_ ]?key|incorrect api key|authentication error|unauthorized|expired[_ ]token|invalid[_ ]token|密钥无效",
        text,
    ):
        return "auth"
    status = re.search(
        r"(?:^|error code[: ]+|http(?:/\d\.\d)? |status(?: code)?[: =]+)(401|402|403|429)\b", text
    )
    if status:
        return {"401": "auth", "402": "quota", "403": "permission", "429": "limit"}[status[1]]
    if re.search(
        r"connection (?:error|refused|reset)|connecterror|apiconnectionerror|failed to connect|timed out|network is unreachable|name or service not known|连接失败|连接超时",
        text,
    ):
        return "connection"
    return None


def _one_line(text: str) -> str:
    """Skill descriptions are trigger prose and often span several lines."""
    return " ".join(text.split())


def _keep_spoken(task: _Subtask) -> None:
    """Move what the subtask just said above the step that follows it."""
    spoken, task.spoken = task.spoken.strip(), ""
    if spoken:
        task.steps.append(_Step("say", spoken))


def _subtask_state(task: _Subtask) -> str:
    if task.ended is None:
        return "run"
    return "bad" if task.failed else "ok"


def _frame() -> str:
    return _FRAMES[int(time.monotonic() * 11) % len(_FRAMES)]


async def close_agent(agent: Any) -> None:
    from octop.code.settings import agent_hooks

    try:
        hooks = agent_hooks(agent)
        if hooks is not None:
            await hooks.arun("SessionEnd", {"reason": "exit"})
    finally:
        await agent.aclose()


class CodeApp(App[str]):
    """Returns the id of the last thread that was used, or ``""``."""

    BINDINGS = [
        Binding("ctrl+b", "sidebar", priority=True, show=False),
        Binding("ctrl+r", "search", priority=True, show=False),
    ]
    ENABLE_COMMAND_PALETTE = False
    CSS = """
    #workspace { height: 1fr; layers: base drawer; }
    #session-alert { display: none; height: 1; padding: 0 2; background: $user-band; }
    SessionPane { width: 1fr; height: 1fr; }
    Screen { background: $background; color: $foreground; }
    #splash #octopus { width: 100%; height: auto; text-align: left; }
    #log { width: 100%; height: 1fr; padding: 1 0; scrollbar-size-vertical: 1; scrollbar-gutter: stable; }
    #splash { height: auto; min-height: 100%; margin: 0 1 0 2; align: center middle; }
    #splash Static { width: 100%; text-align: center; }
    #welcome, #quick, #keys { margin-top: 1; }
    #info { color: $text-muted; }
    .user { margin: 1 0 0 0; padding: 1 1 1 2; background: $user-band; }
    .reply { height: auto; margin: 1 1 0 2; }
    .reply .bullet { width: 2; color: $success; }
    .reply Markdown { width: 1fr; padding: 0; margin: 0; background: transparent; }
    .reply MarkdownParagraph { margin: 0 0 1 0; }
    .reply MarkdownH1, .reply MarkdownH2 { margin: 1 0 1 0; }
    .reply MarkdownH1 { content-align: left top; background: transparent; }
    .reply MarkdownH3, .reply MarkdownH4, .reply MarkdownH5, .reply MarkdownH6 { margin: 1 0 1 0; }
    .reply MarkdownList MarkdownParagraph { margin: 0; }
    .reply MarkdownBullet { color: $text-muted; }
    .reply MarkdownBlock > .code_inline { color: $primary; background: transparent; text-style: bold; }
    .reply MarkdownBlockQuote { background: transparent; border-left: solid $panel; padding: 0 0 0 1; color: $text-muted; }
    .reply MarkdownBlockQuote > MarkdownParagraph { margin: 0; }
    .reply MarkdownHorizontalRule { border-bottom: solid $panel; padding-top: 0; }
    .reply MarkdownFence { margin: 1 0; background: $code-band; border: none; color: $foreground; }
    .reply MarkdownFence > Label { padding: 0 2; }
    .reply .fence-lang { color: $text-muted; }
    .reply Markdown > *:first-child { margin-top: 0; }
    .reply Markdown > *:last-child { margin-bottom: 0; }
    .reply Markdown > MarkdownParagraph:first-child { margin: 0 0 1 0; }
    .reply Markdown > MarkdownH1:first-child, .reply Markdown > MarkdownH2:first-child { margin: 0 0 1 0; }
    .reply Markdown > MarkdownH3:first-child, .reply Markdown > MarkdownH4:first-child { margin: 0 0 1 0; }
    .reply Markdown > MarkdownH5:first-child, .reply Markdown > MarkdownH6:first-child { margin: 0 0 1 0; }
    .reply Markdown > ReplyFence:first-child { margin: 0 0 1 0; }
    .reply Markdown > MarkdownParagraph:first-child:last-child,
    .reply Markdown > MarkdownHeader:first-child:last-child,
    .reply Markdown > ReplyFence:first-child:last-child { margin: 0; }
    .reply MarkdownTable:first-child .reply-table { margin-top: 0; }
    .reply-table { width: 1fr; height: auto; margin: 1 0 0 0; scrollbar-size-horizontal: 1; }
    .reply-table-body { width: auto; height: auto; }
    .process { height: auto; margin: 1 1 0 2; }
    .process-head { height: 1; }
    .process-body { height: auto; }
    .process.grouped .process-body { border-left: solid $panel; padding-left: 1; }
    .process.opened .process-body { margin-top: 1; }
    .thought { height: auto; }
    .thought-head { height: 1; color: $text-muted; text-wrap: nowrap; text-overflow: ellipsis; }
    .thought-scroll { height: auto; border-left: solid $panel; padding: 0 0 0 1; overflow-y: hidden; }
    .thought.live .thought-scroll { max-height: 6; overflow-y: auto; scrollbar-size-vertical: 1; }
    .thought-body { height: auto; color: $text-muted; }
    .tool { height: auto; }
    .note, .error, .diff { height: auto; margin: 1 1 0 2; }
    .note.summary { margin-top: 0; }
    #sheet-body HelpView { margin: 0; padding: 0; }
    #todos.expanded { border-top: solid $panel; }
    #todos, #tasks, #working, #queued { height: auto; padding: 0 2; color: $text-muted; text-wrap: nowrap; text-overflow: ellipsis; }
    #working { height: 1; }
    BottomSheet { align: center bottom; background: transparent; }
    SubagentScreen { align: center middle; background: $background 60%; }
    #subagent-box { width: 80%; height: auto; max-height: 70%; border: round $primary; background: $background; padding: 1 2; overflow: hidden; }
    #subagent-title { height: auto; max-height: 3; margin-bottom: 1; text-overflow: ellipsis; }
    #subagent-body { height: auto; scrollbar-size-vertical: 1; }
    #subagent-text { height: auto; }
    #subagent-hint { height: 1; margin-top: 1; padding-left: 2; color: $text-muted; }
    #menu { height: auto; max-height: 8; margin: 0 2; padding: 0; border: none; background: $background; scrollbar-size-vertical: 1; }
    #menu > .option-list--option { padding: 0; }
    #menu > .option-list--option-highlighted { background: $select-band; color: $select-text; text-style: bold; }
    #menu > .option-list--option-hover { background: $surface; }
    #menu-count { height: 1; padding: 0 2; text-align: right; color: $text-muted; }
    #composer-box { height: auto; margin: 0 1; border: round $panel; background: $background; }
    #composer-box:focus-within { border: round $primary; }
    #composer-box.shell { border: round $warning; }
    .prompt { width: 2; height: 1; color: $primary; text-style: bold; }
    #composer { width: 1fr; height: auto; max-height: 6; padding: 0; border: none; background: $background; }
    #composer:focus { border: none; }
    #composer .text-area--cursor-line { background: transparent; }
    #login-key { display: none; margin: 0 1; border: round $primary; background: $background; }
    #approval { height: auto; max-height: 60%; padding: 0 2; border-top: solid $warning; background: $surface; }
    #approval-scroll { height: auto; max-height: 16; margin: 1 0; padding-left: 2; scrollbar-size-vertical: 1; }
    #approval-options { height: auto; }
    #approval-title, #approval-detail { height: auto; }
    #approval-entry { height: 1; }
    #approval-reason { width: 1fr; height: 1; padding: 0; border: none; background: $background; }
    #approval-reason:focus { border: none; }
    #footer { height: 1; padding: 0 2; color: $text-muted; }
    """

    def __init__(self, ctx: CodeContext) -> None:
        self.theme_choice = theme.load(ctx.home)
        mode = theme.resolve(self.theme_choice, ctx.terminal_theme)
        from octop.code.settings import agent_settings

        settings = agent_settings(ctx.agent)
        self._shortcuts = settings.shortcuts if settings else {}
        colors = settings.colors if settings else {}
        self._palettes = {"dark": replace(DARK, **colors), "light": replace(LIGHT, **colors)}
        theme.current = self._palettes[mode]
        super().__init__()
        if self._shortcuts:
            self.set_keymap(self._shortcuts)
        self.register_theme(textual_theme("octop-dark", self._palettes["dark"], dark=True))
        self.register_theme(textual_theme("octop-light", self._palettes["light"], dark=False))
        self.theme = f"octop-{mode}"
        self.session = SessionPane(ctx)
        self.panes = [self.session]
        self.sidebar = Sidebar(ctx.home)
        self.alert = Static(id="session-alert")
        self.entries: dict[Key, Entry] = {}
        self.saved: dict[Key, Entry] = {}
        self.background_counts = (0, 0, 0)
        self.quit_until = 0.0
        self.switch_lock = asyncio.Lock()

    @property
    def ctx(self) -> CodeContext:
        return self.session.ctx

    def compose(self) -> ComposeResult:
        with Horizontal(id="workspace"):
            yield self.sidebar
            yield self.session
        yield self.alert

    def on_mount(self) -> None:
        self.reload_index()

    def on_resize(self) -> None:
        if self.sidebar.is_mounted:
            self.sidebar.layout_for_width()
            self._draw_alert()

    async def action_quit(self) -> None:
        await self.session._quit()

    def action_sidebar(self) -> None:
        if not self.screen.is_modal:
            if self.sidebar.display:
                self.sidebar.toggle()
            else:
                self.reload_index()
                self.sidebar.toggle(opening=True)

    def action_search(self) -> None:
        if not self.screen.is_modal:
            self.reload_index()
            self.sidebar.show(search=True)

    def reload_index(self) -> None:
        from octop.infra.agents.workspace.dir import workspace_dir_from_config_json

        stores = {self.ctx.agent_id: (self.ctx.expert, self.session._session_store())}
        for row in self.session._expert_rows():
            if row.agent_id not in stores:
                home = workspace_dir_from_config_json(
                    row.config_json,
                    paths=self.ctx.services.paths,
                    agent_id=row.agent_id,
                    ensure=False,
                ).resolve()
                stores[row.agent_id] = (
                    row.name or row.agent_id,
                    sessions_path(home, row.config_json),
                )
        saved = []
        for agent_id, (name, store) in stores.items():
            try:
                rows = project_sessions(store, agent_id)
            except (JsonFileCorruptError, OSError):
                continue
            for path, row in rows:
                key = path, agent_id, row["thread_id"]
                saved.append(Entry(key, row["title"], name, store, row.get("at") or 0))
        saved.sort(key=lambda item: item.at, reverse=True)
        self.saved = {item.key: item for item in saved}
        self.refresh_sessions()
        self.sidebar.layout_for_width()

    def refresh_sessions(self) -> None:
        entries = self.saved.copy()
        background = []
        for pane in self.panes:
            if not pane.is_mounted:
                continue
            entry = entries.get(pane.key) or Entry(
                pane.key, pane.t("sidebar.new"), pane.ctx.expert, pane._session_store()
            )
            state = pane.unread
            if pane.query_one(Approval).waiting:
                state = "waiting"
            elif pane.running:
                state = "running"
            count = sum(task.ended is None for task in pane._subtasks)
            details = [entry.expert, pane.worktree]
            if count:
                details.insert(0, pane.t("sidebar.agents", count=count))
            entries[pane.key] = replace(
                entry, state=state, detail=" · ".join(filter(None, details))
            )
            if pane is not self.session and state:
                background.append(state)
        if entries != self.entries:
            self.entries = entries
            self.sidebar.draw()
        running = background.count("running")
        waiting = background.count("waiting")
        self.background_counts = (waiting, running, len(background) - running - waiting)
        self._draw_alert()

    def _draw_alert(self) -> None:
        self.alert.display = any(self.background_counts)
        if self.alert.display:
            width = max(1, self.size.width - 4)
            line = Text()
            for key, count in zip(
                ("waiting", "running", "unread"), self.background_counts, strict=True
            ):
                if not count:
                    continue
                label = self.session.t(f"sidebar.alert_{key}", count=count)
                color = theme.current.warn if key == "waiting" else theme.current.dim
                if line:
                    line.append(" · ", style=theme.current.dim)
                line.append(label, style=color)
            if not self.sidebar.display and line.cell_len + 8 <= width:
                line.append("  Ctrl+B", style=theme.current.dim)
            line.truncate(width, overflow="ellipsis")
            self.alert.update(line)
        self.session._refresh_chrome()

    def on_click(self, event: events.Click) -> None:
        if event.widget is self.alert:
            self.sidebar.show()
            if self.background_counts[0]:
                self.sidebar.pending_only = True
                self.sidebar.draw()
            elif any(
                item.state and item.key[0] != self.ctx.project for item in self.entries.values()
            ):
                self.sidebar.set_scope(True)

    def focus_session(self) -> None:
        approval = self.session.query_one(Approval)
        if approval.waiting:
            if approval.typing:
                approval.query_one(Input).focus()
            else:
                approval.focus()
        elif self.session._login:
            self.session.query_one("#login-key").focus()
        else:
            self.screen.set_focus(self.session.query_one(Composer))

    async def new_context(self, key: Key | None) -> CodeContext:
        from octop.code.agent import build_coding_agent
        from octop.code.settings import agent_hooks
        from octop.code.shell import ProjectShell
        from octop.code.trust import is_trusted
        from octop.code.welcome import load_welcome
        from octop.infra.agents.workspace.dir import workspace_dir_from_config_json

        ctx = self.ctx
        project, aid, thread = key or (ctx.project, ctx.agent_id, "")
        if not project.is_dir():
            raise FileNotFoundError(self.session.t("sidebar.missing", path=project))
        project = project.resolve()
        same = project == ctx.project
        child = replace(
            ctx,
            project=project,
            agent_id=aid,
            thread_id=thread or None,
            trusted=ctx.trusted if same else is_trusted(ctx.home, project),
            extra_dirs=list(ctx.extra_dirs) if same else [],
            shell=ProjectShell(
                root_dir=project, virtual_mode=True, sandbox=ctx.shell.sandbox if same else True
            ),
        )
        if ctx.services is None:
            return child
        row = next((r for r in self.session._expert_rows() if r.agent_id == aid), None)
        if row is None or ctx.user_id is None:
            raise ValueError(self.session.t("unknown_expert", name=aid))
        child.expert = row.name or aid
        child.expert_home = workspace_dir_from_config_json(
            row.config_json, paths=ctx.services.paths, agent_id=aid, ensure=False
        ).resolve()
        child.sessions = sessions_path(child.expert_home, row.config_json)
        child.agent = build_coding_agent(
            ctx.services,
            agent_id=aid,
            user_id=ctx.user_id,
            project=project,
            shell=child.shell,
            trust_project=child.trusted,
            extra_dirs=child.extra_dirs,
        )
        try:
            child.welcome, child.quick = await load_welcome(row, child.agent.workspace, ctx.locale)
            hooks = agent_hooks(child.agent)
            if hooks is not None:
                await hooks.arun("SessionStart", {"source": "resume" if thread else "startup"})
        except BaseException:
            await child.agent.aclose()
            raise
        return child

    async def open_session(self, key: Key | None) -> None:
        async with self.switch_lock:
            await self._activate(key)

    async def _activate(self, key: Key | None) -> None:
        pane = next((p for p in self.panes if p.key == key), None)
        if key is None:
            # Reuse a blank prompt, never an in-flight session or a draft.
            pane = next(
                (
                    p
                    for p in self.panes
                    if p.key[:2] == self.session.key[:2]
                    and not p.running
                    and not p.used_thread
                    and not p._login
                    and not p.query_one(Approval).waiting
                    and not p.query_one(Composer).text
                    and p.query(Splash)
                    and not p._todos
                    and not p.unread
                ),
                None,
            )
        if pane is None:
            try:
                ctx = await self.new_context(key)
            except Exception as exc:
                self.notify(str(exc), severity="error", markup=False)
                return
            pane = SessionPane(ctx)
            self.panes.append(pane)
        if pane is not self.session:
            self.session._drop_images()
            self.session.display = False
            self.session = pane
            if not pane.is_mounted:
                await self.query_one("#workspace").mount(pane)
            pane.display = True
        pane.unread = ""
        self.sidebar.folded.discard(pane.ctx.project)
        self.reload_index()
        self.sidebar.dismiss()
        pane.call_after_refresh(pane._refresh_chrome)

    async def remove_session(self, item: Entry) -> None:
        pane = next((p for p in self.panes if p.key == item.key), None)
        if pane is not None:
            if pane.running or pane.query_one(Approval).waiting or pane.query_one(Composer).text:
                self.notify(pane.t("sidebar.busy"), severity="warning")
                return
            if pane is self.session:
                await pane._delete_command()
                return
            self.panes.remove(pane)
            await pane.remove()
            if pane.ctx.services is not None:
                await close_agent(pane.ctx.agent)
        project, _, thread = item.key
        delete_session(item.store, project, thread)
        self.reload_index()

    def post_display_hook(self) -> None:
        super().post_display_hook()
        if self.sidebar.display and self.sidebar.has_class("floating"):
            return
        if not self.is_headless and graphics_protocol() and self._driver is not None:
            self.session._place_images()


class SessionPane(Vertical):
    """One conversation, including its workers, approval and input state."""

    BINDINGS = [
        Binding("escape", "escape", priority=True, show=False),
        Binding("ctrl+c", "ctrl_c", priority=True, show=False),
        Binding("ctrl+d", "eof", priority=True, show=False),
        Binding("ctrl+t", "todos", id="todos", priority=True, show=False),
        Binding("ctrl+o", "expand", id="expand", priority=True, show=False),
        Binding("shift+tab", "mode", priority=True, show=False),
        Binding("ctrl+s", "stash", id="stash", priority=True, show=False),
        Binding("ctrl+g", "editor", id="editor", priority=True, show=False),
        Binding("pageup", "page_up", priority=True, show=False),
        Binding("pagedown", "page_down", priority=True, show=False),
        Binding("down", "subtask_step(1)", priority=True, show=False),
        Binding("up", "subtask_step(-1)", priority=True, show=False),
        Binding("enter", "subtask_enter", priority=True, show=False),
    ]

    def __init__(self, ctx: CodeContext) -> None:
        super().__init__()
        self.ctx = ctx
        self._command_hints: dict[str, str] = {}
        self.unread = ""
        self.failed = False
        self.worktree = ""
        self.thread_id = ctx.thread_id or new_thread_id()
        self.used_thread = ctx.thread_id or ""
        self.model: str | None = None
        self._approval_mode = "ask"
        self.effort = ctx.effort
        self._login: dict[str, str] | None = None
        self._diff_files: dict[str, str] = {}
        self.allowed: set[tuple[str, str]] = set()
        self.queue: list[str] = []
        self.steers: list[str] = []
        self._queued_ready = False
        self._queue_edit: int | None = None
        self.running = False
        self.interrupted = False
        self.last_typed = 0.0
        self.ctx_percent = 0
        self._history: list[str] = load_history(self._history_path())
        self._history_at: int | None = None
        self._pastes: list[tuple[str, str]] = []
        self._shell_context: list[str] = []
        self._menu: _Menu | None = None
        self._menu_rows: list[Text] = []
        self._files: list[str] | None = None
        self._branch = ""
        self._exit_armed = 0.0
        self._following = False
        self._activity = ""
        self._started = self._activity_since = 0.0
        self._reply: Reply | None = None
        self._suggestion = ""
        self._suggest_gen = 0
        self._last_user = ""
        self._reply_text = ""
        self._thought: Thought | None = None
        self._todos: list[tuple[str, str]] = []
        self._tools: dict[str, ToolBlock] = {}
        self._subtasks: list[_Subtask] = []
        self._sub_at: int | None = None
        self._sub_screen: SubagentScreen | None = None
        self._task_lines: list[int] = []
        self._rejections: list[tuple[str, str]] = []
        self._cost: float | None = None
        self._tokens = [0, 0]
        self._changed: dict[str, list[int]] = {}
        self._skills: list[dict[str, Any]] = []
        self._graphics: dict[int, bytes] = {}
        self._graphic_at: dict[
            int, tuple[int, int, int, int, tuple[int, int, int, int] | None, bytes]
        ] = {}

    @property
    def host(self) -> CodeApp:
        return cast(CodeApp, self.app)

    @property
    def key(self) -> Key:
        return self.ctx.project, self.ctx.agent_id, self.thread_id

    def t(self, key: str, **values: object) -> str:
        return tr(f"code_cli.{key}", self.ctx.locale, **values)

    # ----- layout -----

    def compose(self) -> ComposeResult:
        yield VerticalScroll(id="log")
        yield Static(id="todos")
        yield Static(id="tasks")
        yield Static(id="working")
        yield Static(id="queued")
        yield Static(id="menu-count")
        yield OptionList(id="menu")
        with Horizontal(id="composer-box"):
            yield Static("›", classes="prompt")
            yield Composer(id="composer", soft_wrap=True, show_line_numbers=False)
        yield Input(password=True, id="login-key")
        yield Approval(self.t)
        yield Static(id="footer")

    async def on_mount(self) -> None:
        self.worktree = await asyncio.to_thread(
            repo.worktree_status, self.ctx.project, trusted=self.ctx.trusted
        )
        self._branch = self.worktree.removesuffix(" *")
        for selector in (
            "#todos",
            "#tasks",
            "#working",
            "#queued",
            "#menu-count",
            "#menu",
            "#approval",
        ):
            self.query_one(selector).display = False
        menu = self.query_one("#menu", OptionList)
        menu.can_focus = False
        composer = self.query_one(Composer)
        composer.placeholder = self.t("placeholder")
        composer.focus()
        await self._reload_skills()
        if self is self.host.panes[0]:
            self._restore_draft()

        if self.ctx.thread_id:
            await self._replay(self.ctx.thread_id)
        else:
            await self._show_splash()
        self.set_interval(0.1, self._tick)
        self._refresh_chrome()

    @property
    def log_view(self) -> VerticalScroll:
        return self.query_one("#log", VerticalScroll)

    def _model_name(self) -> str:
        return self.model or str(self.ctx.agent.config.default_model or "-")

    def _model_label(self, ref: str | None = None) -> str:
        """The model id shown to the user, without the provider prefix."""
        text = self._model_name() if ref is None else ref
        return text.split("/", 1)[1] if "/" in text else text

    def _directory(self) -> str:
        where = _short(self.ctx.project)
        return f"{where} ({self._branch})" if self._branch else where

    async def _show_splash(self) -> None:
        await self._clear_log()
        await self.log_view.mount(
            Splash(
                welcome=self.ctx.welcome,
                expert=self.ctx.expert,
                rows=[(self.t("info.safety"), self._safety_text())],
                quick=self.ctx.quick,
                keys=self.t("splash_keys"),
            )
        )

    async def _add(self, widget: Any) -> None:
        if self.query("#splash"):
            await self._clear_log()
        await self.log_view.mount(widget)

    async def _clear_log(self) -> None:
        self.log_view.anchor(False)
        self._following = False
        self._todos = []
        self.query_one("#todos").display = False
        await self.log_view.remove_children()
        self._clear_subtasks()

    def _clear_subtasks(self) -> None:
        if self._sub_screen is not None:
            self._sub_screen.dismiss()
        self._subtasks = []
        self._sub_at = None
        self._draw_tasks()

    def _follow(self) -> None:
        """Stick to the bottom once the transcript is taller than the screen.

        Anchoring a short transcript would push it to the bottom. After this the
        user's own scrolling releases and restores the anchor.
        """
        if not self._following and self.log_view.max_scroll_y > 0 and not self.query("#splash"):
            self._following = True
            self.log_view.anchor()

    async def _step(self, step: Thought | ToolBlock) -> None:
        """Add a thought or tool call to the run of steps at the end of the transcript."""
        children = self.log_view.children
        group = children[-1] if children else None
        if not isinstance(group, ProcessGroup):
            group = ProcessGroup(self.t)
            await self._add(group)
        await group.add(step)

    async def _note(self, text: str, *, classes: str = "note", kind: str = "") -> None:
        await self._add(Note(text, classes=classes, kind=kind))

    def _refresh_chrome(self) -> None:
        if not self.query("#footer"):
            return
        approval = self.query_one(Approval)
        composer = self.query_one(Composer)
        box = self.query_one("#composer-box")
        box.display = not approval.waiting and not self.query_one("#login-key").display
        shell = composer.text.startswith("!")
        box.set_class(shell, "shell")
        if approval.waiting:
            hint = self.t("hint.approval_short" if self.size.width < 52 else "hint.approval")
        elif self._login:
            hint = self.t("hint.login")
        elif self._menu:
            hint = self.t("hint.menu")
        elif self._queue_edit is not None:
            hint = self.t("hint.edit_queue")
        elif self._exit_armed > time.monotonic():
            hint = self.t("hint.exit_again")
        elif shell:
            hint = self.t("hint.shell")
        else:
            hint = ""
        palette = theme.current
        width = max(self.size.width - 4, 8)
        accent = palette.bad if self.yolo else palette.warn if self.auto_edit else palette.accent
        badge = Text(f" {self._mode_text()} ", style=f"bold {palette.background} on {accent}")
        room = max(width - badge.cell_len - 1, 0)
        left = Text(hint or self.t("hint.help"), style=palette.text if hint else palette.dim)
        if (
            not hint
            and width >= 74
            and not self.host.sidebar.display
            and not self.host.alert.display
        ):
            left.append(" · " + self.t("sidebar.shortcut"))
        left.truncate(room, overflow="ellipsis")
        context = self.t("context", percent=self.ctx_percent)
        model = Text(self._model_label(), style=palette.text)
        available = room - left.cell_len - Text(context).cell_len - 7
        meta = Text()
        if available >= 4:
            model.truncate(available, overflow="ellipsis")
            meta = Text.assemble(model, f" · {context}  ")
        elif room >= left.cell_len + Text(context).cell_len + 4:
            meta = Text(f"{context}  ")
        if not hint:
            for path in (self._directory(), self.ctx.project.name):
                prefix = Text(f"{path} · ", style=palette.dim)
                if prefix.cell_len + left.cell_len + meta.cell_len + 2 <= room:
                    left = prefix + left
                    break
        left.pad_right(max(0, width - badge.cell_len - meta.cell_len - left.cell_len))
        self.query_one("#footer", Static).update(Text.assemble(left, meta, badge))

        queued = self.query_one("#queued", Static)
        waiting = [(self.t("steered"), item, palette.accent, False) for item in self.steers]
        waiting += [
            (self.t("queued"), item, palette.dim, index == self._queue_edit)
            for index, item in enumerate(self.queue)
        ]
        if len(waiting) > 2:
            selected = next((i for i, row in enumerate(waiting) if row[3]), len(waiting) - 1)
            waiting = [(f"{selected + 1}/{len(waiting)}", *waiting[selected][1:])]
        rows = [
            option_row(
                Text.assemble((kind, colour), " ", (printable(_one_line(item)), palette.text)),
                width,
                chosen=chosen,
                icon=None if chosen else Text("↳", style=colour),
            )
            for kind, item, colour, chosen in waiting
        ]
        queued.display = bool(rows) and not approval.waiting
        menu = self.query_one("#menu", OptionList)
        menu.styles.max_height = max(
            1,
            min(
                8,
                self.size.height
                - 7
                - len(rows)
                - min(len(self._subtasks), _TASK_ROWS)
                - min(5, composer.text.count("\n"))
                - int(self.running),
            ),
        )
        queued.update(Text("\n").join(rows))
        self._draw_todos()
        self._draw_tasks()

    def _tick(self) -> None:
        if not self.display:
            return
        if not self.query("#working"):  # the screen is being torn down
            return
        self._follow()
        working = self.query_one("#working", Static)
        working.display = self.running and not self.query_one(Approval).waiting
        if working.display:
            frame = _frame()
            seconds = int(time.monotonic() - self._activity_since)
            hint = ""
            if any(task.ended is None for task in self._subtasks):
                hint = f" · {self.t('subtask_hint')}"
            if self.size.width < 86:
                hint = ""
            action = self.t("enter_steer" if self._queued_ready else "enter_queue")
            if self.size.width >= 86 and not hint:
                action = f"{self.t('enter_queue')} · {self.t('enter_steer')}"
            suffix = f" {seconds}s · {action} · {self.t('esc_interrupt')}{hint}"
            if Text(suffix).cell_len + 12 > self.size.width:
                suffix = f" {seconds}s · {self.t('esc_interrupt')}"
            activity = Text(self._activity)
            activity.truncate(
                max(3, self.size.width - Text(suffix).cell_len - 6), overflow="ellipsis"
            )
            working.update(
                Text.assemble(
                    (f"{frame} {activity.plain}", theme.current.warn),
                    suffix,
                )
            )
        if self._exit_armed and self._exit_armed < time.monotonic():
            self._exit_armed = 0.0
            self._refresh_chrome()
        if self.running and self.query_one("#todos").has_class("expanded"):
            self._draw_todos()
        if self._subtasks:
            self._draw_tasks()
        pulse = _frame()
        if self._thought is not None:
            self._thought.pulse(pulse)
        if self.running:
            for block in self._tools.values():
                block.pulse(pulse)
        for splash in self.query(Splash):
            splash._tick()

    def on_resize(self) -> None:
        # The new size lands after this handler, so the footer is measured once layout settles.
        self.call_after_refresh(self._refresh_chrome)
        if self._menu and self._menu.kind == "slash":
            self.call_after_refresh(self._update_menu)
        elif self._menu:
            self.call_after_refresh(self._fit_menu)

    def _recolour(self) -> None:
        """Colours are stored as styles, so a switch rewrites the ones on screen."""
        theme.current = self.host._palettes["light" if self.host.theme == "octop-light" else "dark"]
        for splash in self.query(Splash):
            splash._shortcuts()
        for message in self.query(UserMessage):
            message.redraw()
        for note in self.query(Note):
            note.redraw()
        for view in self.query(DiffView):
            view.redraw()
        for thought in self.query(Thought):
            thought._draw()
        for block in self.query(ToolBlock):
            if block._preview is not None:
                block._preview = theme.recoloured(block._preview)
            if block._full is not None:
                block._full = theme.recoloured(block._full)
            block._draw()
        for group in self.query(ProcessGroup):
            group.refresh_rows()
        approval = self.query_one(Approval)
        if approval.waiting:
            approval.recolour()
        for splash in self.query(Splash):
            splash._tick()
        self._refresh_chrome()

    # ----- input -----

    def _set_input(self, text: str) -> None:
        composer = self.query_one(Composer)
        composer.load_text(text)
        composer.move_cursor(composer.document.end)

    def composer_key(self, key: str) -> bool:
        """Keys the input box hands over to menus, quick prompts and history."""
        composer = self.query_one(Composer)
        menu = self.query_one("#menu", OptionList)
        if self._login:
            return False
        if self._menu and self._menu.kind == "slash" and key in ("enter", "tab"):
            # TextArea.Changed may be queued behind a burst of keystrokes.
            selected = self._menu.values[menu.highlighted or 0]
            if (
                not selected.startswith(composer.text)
                or composer.text in _COMMANDS
                or composer.text == selected
            ):
                self._update_menu()
        if self._menu:
            if key == "up":
                menu.action_cursor_up()
            elif key == "down":
                menu.action_cursor_down()
            elif key in ("enter", "tab"):
                self.run_worker(
                    self._pick(menu.highlighted or 0, submit=key == "enter", picked=self._menu)
                )
            else:
                # A picker owns the keyboard until it is closed.
                return self._menu.kind in ("model", "resume")
            return True
        text = composer.text
        if self._suggestion and not text and key in ("tab", "right", "enter"):
            self._accept_suggestion()
            return True
        if self._suggestion and key not in ("up", "down", "left", "right"):
            self._clear_suggestion()
        quick = {str(n): prompt for n, (_title, prompt) in enumerate(self.ctx.quick, 1)}
        if not text and key in quick and self.query("#splash"):
            self._set_input(quick[key])
            return True
        if key == "question_mark" and not text:
            self.run_worker(self._help())
            return True
        if self._subtasks and self._sub_at is not None and key in ("up", "down"):
            if key == "up" and self._sub_at == 0:
                self._sub_at = None
            elif key == "up":
                self._sub_at -= 1
            else:
                self._sub_at = min(self._sub_at + 1, len(self._subtasks) - 1)
            self._draw_tasks()
            return True
        if key == "up" and self.queue and (self._queue_edit is not None or not text):
            if self._queue_edit is None:
                self._queue_edit = len(self.queue) - 1
            else:
                self.queue[self._queue_edit] = composer.text
                self._queue_edit = max(self._queue_edit - 1, 0)
            self._set_input(self.queue[self._queue_edit])
            self._queued_ready = False
            self._refresh_chrome()
            return True
        if key == "down" and self._queue_edit is not None:
            self.queue[self._queue_edit] = composer.text
            if self._queue_edit + 1 < len(self.queue):
                self._queue_edit += 1
                self._set_input(self.queue[self._queue_edit])
            else:
                self._queue_edit = None
                self._set_input("")
                self.run_worker(self._advance_queue())
            self._refresh_chrome()
            return True
        if key == "up" and self._history and (not text or self._history_at is not None):
            at = len(self._history) if self._history_at is None else self._history_at
            self._history_at = max(at - 1, 0)
            self._set_input(self._history[self._history_at])
            return True
        if key == "down" and self._history_at is not None:
            at = self._history_at + 1
            self._history_at = at if at < len(self._history) else None
            self._set_input("" if self._history_at is None else self._history[at])
            return True
        if key == "down" and self._subtasks and not text:
            self._sub_at = 0
            self._draw_tasks()
            return True
        return False

    def on_text_area_changed(self, event: TextArea.Changed) -> None:
        if self._history_at is not None and event.text_area.text != self._history[self._history_at]:
            self._history_at = None
        if event.text_area.text:
            self._queued_ready = False
            self._sub_at = None
        self._update_menu()
        self._refresh_chrome()

    def on_composer_pasted(self, message: Composer.Pasted) -> None:
        text = message.text.replace("\r\n", "\n").replace("\r", "\n")
        text, problem = draft_paths(
            text, project=self.ctx.project, expert_home=self.ctx.expert_home
        )
        if problem:
            self.run_worker(self._note(self.t(problem)))
        lines = text.count("\n") + 1
        if lines >= _FOLD_PASTE_LINES:
            tag = f"[{self.t('pasted', lines=lines, number=len(self._pastes) + 1)}]"
            self._pastes.append((tag, text))
            text = tag
        self.last_typed = time.monotonic()
        self.query_one(Composer).insert(text)

    async def paste_clipboard_image(self) -> bool:
        """Attach a clipboard image. False means the key should paste text."""
        found = await asyncio.to_thread(read_clipboard_image)
        if found is None:
            return False
        composer = self.query_one(Composer)
        if len(MARKER.findall(composer.text)) >= 4:
            self.run_worker(self._note(self.t("image_limit")))
            return True
        data, name = found
        try:
            item = await asyncio.to_thread(store_image, self.ctx.expert_home, data, name)
        except (OSError, ValueError):
            self.run_worker(self._note(self.t("image_unreadable")))
            return True
        self.last_typed = time.monotonic()
        composer.insert(f"{item.marker} ")
        return True

    async def on_composer_submitted(self, _message: Composer.Submitted) -> None:
        composer = self.query_one(Composer)
        if self._queue_edit is not None:
            edited = composer.text.strip()
            index = self._queue_edit
            self._queue_edit = None
            if edited:
                self.queue[index] = edited
            else:
                del self.queue[index]
            self._set_input("")
            self._refresh_chrome()
            await self._advance_queue()
            return
        shown = composer.text.strip()
        if not shown and self._suggestion:
            self._accept_suggestion()
            return
        if self._login is not None:
            self._set_input("")
            await self._login_answer(shown)
            return
        if not shown:
            if self._sub_at is not None:
                self._open_subtask()
            elif self.running and self._queued_ready and self.queue:
                await self._promote_steer()
            return
        self._set_input("")
        self._history.append(shown)
        self._history_at = None
        append_history(self._history_path(), shown)
        if shown in _EXIT_WORDS:
            await self._quit()
        elif _SLASH.fullmatch(shown):
            await self._command(shown)
        elif self.running:
            self.queue.append(shown)
            self._queued_ready = True
            self._refresh_chrome()
        elif shown.startswith("!"):
            if command := shown[1:].strip():
                self._start(self._shell_command(command))
        else:
            await self._send(shown)

    def _expand_pastes(self, text: str) -> str:
        for tag, full in self._pastes:
            text = text.replace(tag, full)
        return text

    async def _send(self, shown: str) -> None:
        text = self._expand_pastes(shown)
        spoken, images, problem = take_images(
            text, project=self.ctx.project, expert_home=self.ctx.expert_home
        )
        if problem:
            await self._note(self.t(problem))
        if not spoken and not images:
            return
        display = spoken or " ".join(item.name for item in images)
        self._last_user = spoken
        self._reply_text = ""
        self._suggest_gen += 1
        self._clear_suggestion()
        await self._add(UserMessage(display, [(item.name, item.data) for item in images]))
        self.log_view.scroll_end(animate=False)
        if self._shell_context:
            spoken = "\n\n".join([*self._shell_context, spoken])
            self._shell_context = []
            await self._note(self.t("shell_attached"))
        await self._save_session(display)
        self.used_thread = self.thread_id
        self._start(self._turn(model_content(spoken, images)))

    def _start(self, job: Any) -> None:
        self.running, self.interrupted = True, False
        self.failed = False
        self.host.refresh_sessions()
        self._started = self._activity_since = time.monotonic()
        self._activity = self.t("activity.thinking")
        self._refresh_chrome()
        self.run_worker(self._run(job), group="turn", exit_on_error=False)

    async def _run(self, job: Any) -> None:
        try:
            await job
        except Exception as exc:  # a failed turn must not end the session
            await self.error(str(exc))
        finally:
            self.worktree = await asyncio.to_thread(
                repo.worktree_status, self.ctx.project, trusted=self.ctx.trusted
            )
            for pane in self.host.panes:
                if pane.ctx.project == self.ctx.project:
                    pane.worktree = self.worktree
                    pane._branch = self.worktree.removesuffix(" *")
            self.running = False
            self._files = None
        await self.commit()
        for task in self._subtasks:
            if task.ended is None:
                task.ended = time.monotonic()
                task.failed = True
        for block in self._tools.values():
            block.interrupt()
        if self.interrupted:
            await self._note(self.t("interrupted"), kind="stop")
            if self._queue_edit is not None:
                self.queue[self._queue_edit] = self.query_one(Composer).text
                self._set_input("")
            pending = [*self.steers, *self.queue]
            if pending:
                self._set_input("\n".join([*pending, self.query_one(Composer).text]).strip())
                self.steers = []
                self.queue = []
                self._queue_edit = None
        self._tools = {}
        self._refresh_chrome()
        await self._advance_queue()
        if self is not self.host.session and not self.running:
            self.unread = "stopped" if self.interrupted else "failed" if self.failed else "done"
            self._notify_background(self.unread)
        self.host.refresh_sessions()

    def _notify_background(self, state: str) -> None:
        entry = self.host.entries.get(self.key)
        self.host.notify(
            self.t("sidebar." + state),
            title=entry.title if entry else self.ctx.project.name,
            severity="warning" if state in ("waiting", "failed") else "information",
            markup=False,
        )

    async def _advance_queue(self) -> None:
        if self.queue and self._queue_edit is None and not self.running:
            next_text = self.queue.pop(0)
            if next_text.startswith("!"):
                self._start(self._shell_command(next_text[1:].strip()))
            else:
                await self._send(next_text)

    async def _turn(self, content: str | list[dict[str, Any]]) -> None:
        self._cost = None
        try:
            await self._model_turn(content)
        finally:
            pop = getattr(self.ctx.agent, "pop_file_changes", None)
            if pop and (changes := pop(self.thread_id)):
                from octop.infra.agents.file_checkpoints import save_checkpoints

                await asyncio.to_thread(
                    save_checkpoints,
                    self.ctx.expert_home,
                    self.thread_id,
                    uuid.uuid4().hex,
                    changes,
                )

    async def _model_turn(self, content: str | list[dict[str, Any]]) -> None:
        self._tokens, self._changed = [0, 0], {}
        self._clear_subtasks()
        await run_turn(
            self.ctx.agent,
            content,
            thread_id=self.thread_id,
            project=self.ctx.project,
            model=self.model,
            view=self,
            conversation_mode="plan" if self.plan else None,
            mcp=bool(getattr(self.ctx.agent.config, "mcp_default_servers", None)),
            reasoning=self._reasoning(),
        )
        if self.interrupted:
            return
        parts = []
        if self._changed:
            added = sum(v[0] for v in self._changed.values())
            removed = sum(v[1] for v in self._changed.values())
            parts.append(
                self.t("summary.changed", files=len(self._changed), added=added, removed=removed)
            )
        parts.append(self.t("summary.time", seconds=int(time.monotonic() - self._started)))
        if any(self._tokens):
            sent, received = (f"{n / 1000:.1f}k" for n in self._tokens)
            parts.append(self.t("summary.tokens", sent=sent, received=received))
        await self._note(" · ".join(parts), classes="note summary", kind="plain")
        self._offer_suggestion()

    async def _shell_command(self, command: str) -> None:
        self._activity = self.t("activity.running", tool="Bash")
        block = ToolBlock("execute", {"command": command}, self.t)
        self._tools["!"] = block
        await self._step(block)
        result = await asyncio.to_thread(self.ctx.shell.execute, command)
        output = str(result.output)
        self.failed = result.exit_code not in (0, None)
        block.done(printable(output), failed=self.failed)
        self._shell_context.append(
            f"I ran `{command}` in the project myself:\n```\n{output[-_SHELL_OUTPUT_CHARS:]}\n```"
        )

    # ----- what a turn reports (TurnView) -----

    async def text(self, fragment: str) -> None:
        self._set_activity(self.t("activity.writing"))
        if self._reply is None:
            if not fragment.strip():
                return
            await self._finish_thought()
            self._reply = Reply()
            await self._add(self._reply)
        await self._reply.write(fragment)
        self._reply_text += fragment

    async def reasoning(self, fragment: str) -> None:
        if self._thought is None:
            self._thought = Thought(self.t)
            await self._step(self._thought)
        self._thought.add(fragment)

    async def thinking(self) -> None:
        if any(task.ended is None for task in self._subtasks):
            self.activity("running", "task")
        else:
            self._set_activity(self.t("activity.thinking"))

    async def _finish_thought(self) -> None:
        if self._thought is not None:
            self._thought.finish()
            self._thought = None

    async def discard_partial(self) -> None:
        """Retract just the unfinished message before the next model attempt."""
        reply = self._reply
        await self.commit()
        if reply is not None:
            self._reply_text = self._reply_text.removesuffix(reply.source)
            await reply.remove()
        await self.thinking()

    async def commit(self) -> None:
        await self._finish_thought()
        if self._reply is not None:
            reply, self._reply = self._reply, None
            await reply.finish()

    def _set_activity(self, text: str) -> None:
        if self._activity != text:
            self._activity_since = time.monotonic()
            self._activity = text

    def activity(self, verb: str, name: str) -> None:
        self._set_activity(self.t(f"activity.{verb}", tool=label(name, self.t)))

    async def tool_start(self, call_id: str, name: str, args: dict[str, Any]) -> None:
        self.activity("running", name)
        if name == "ask_user_question":
            return
        if name == "task":
            summary = printable(str(args.get("description") or args.get("subagent_type") or name))
            summary = _one_line(summary) or name
            self._subtasks.append(_Subtask(call_id, summary, time.monotonic()))
            self.host.refresh_sessions()
            self._draw_tasks()
            return
        block = ToolBlock(name, args, self.t)
        if name == "edit_file":
            block.start = self._edit_line(args, "old_string")
        self._tools[call_id] = block
        await self._step(block)

    async def tool_done(
        self,
        call_id: str,
        content: str,
        *,
        failed: bool,
        timed: bool = True,
        image: bytes | None = None,
    ) -> None:
        task = next((item for item in self._subtasks if item.call_id == call_id), None)
        if task is not None:
            task.ended = time.monotonic()
            task.failed = failed
            task.result = content
            task.timed = timed
            self.host.refresh_sessions()
            self._draw_tasks()
            self._refresh_subtask_screen()
            self._note_subtask_activity()
            return
        block = self._tools.pop(call_id, None)
        if block is None:
            return
        reason = rejection_reason(content)
        rejected = None
        if reason is not None:
            rejected = self.t("you_said", reason=reason) if reason else self.t("rejected_plain")
        if block.tool == "edit_file" and block.start is None and not failed:
            block.start = self._edit_line(block.args, "new_string")
        block.done(content, failed=failed, rejected=rejected, timed=timed, image=image)
        if block.tool == "write_todos" and rejected is None and not failed:
            if self._todos == block.todos:
                return
            self._todos = block.todos
            self._draw_todos()
            if self is self.host.session and isinstance(self.host.screen, TodoSheet):
                if self._todos:
                    self.host.screen.refresh_tasks(self._todo_entries())
                else:
                    self.host.screen.dismiss()
            if self._todos and all(state == "completed" for state, _ in self._todos):
                await self._note(self.t("todo_done", count=len(self._todos)), kind="ok")
        if rejected is None and not failed and block.tool in ("write_file", "edit_file"):
            changes = change_lines(block.tool, block.args)
            count = self._changed.setdefault(str(block.args.get("file_path")), [0, 0])
            count[0] += sum(1 for c in changes if c.startswith("+"))
            count[1] += sum(1 for c in changes if c.startswith("-"))

    def _edit_line(self, args: dict[str, Any], key: str) -> int | None:
        """The line of the project file where an edit begins, when it can be found."""
        raw = str(args.get("file_path") or args.get("path") or "")
        needle = str(args.get(key) or "")
        if not raw or not needle:
            return None
        project = self.ctx.project.resolve()
        given = Path(raw)
        path = given if given.is_relative_to(project) else project / raw.lstrip("/")
        try:
            path = path.resolve()
            if not path.is_relative_to(project) or path.stat().st_size > 2_000_000:
                return None
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            return None
        at = text.find(needle)
        return None if at < 0 else text.count("\n", 0, at) + 1

    def context_usage(self, used: int, limit: int) -> None:
        if limit > 0:
            self.ctx_percent = min(round(used / limit * 100), 100)
            self._refresh_chrome()

    def usage(self, usage: dict[str, Any]) -> None:
        cost = usage.get("cost_usd")
        if isinstance(cost, (float, int)):
            self._cost = (self._cost or 0) + cost
        self._tokens[0] += int(usage.get("input_tokens") or usage.get("prompt_tokens") or 0)
        self._tokens[1] += int(usage.get("output_tokens") or usage.get("completion_tokens") or 0)

    async def error(self, message: str) -> None:
        self.failed = True
        key = _provider_error(message)
        text = self.t(f"provider_error.{key}") if key else self.t("error", message=message)
        await self._note(text, classes="error")

    async def sub_event(self, call_id: str, chunk: dict[str, Any]) -> None:
        task = next((item for item in self._subtasks if item.call_id == call_id), None)
        if task is None or task.ended is not None:
            return
        kind = chunk.get("type")
        calls = {step.call_id: step for step in task.steps if step.call_id}
        if kind == "token":
            task.spoken = (task.spoken + printable(str(chunk.get("content") or "")))[-400:]
        elif kind == "tool_call_chunk" and chunk.get("id") and chunk.get("name"):
            _keep_spoken(task)
            step = _Step("tool", tool=printable(str(chunk["name"])), call_id=str(chunk["id"]))
            task.steps.append(step)
        elif kind == "state_update" and chunk.get("node") == "model":
            for message in (chunk.get("data") or {}).get("messages") or []:
                for call in getattr(message, "tool_calls", None) or []:
                    key = str(call.get("id") or "")
                    args = call.get("args") or {}
                    found = calls.get(key)
                    if found is None:
                        _keep_spoken(task)
                        name = printable(str(call.get("name") or ""))
                        task.steps.append(_Step("tool", tool=name, args=args, call_id=key))
                    else:
                        found.args = args
        elif kind == "tool_result":
            for message in chunk.get("messages") or []:
                found = calls.get(str(getattr(message, "tool_call_id", "") or ""))
                if found is None:
                    continue
                failed = getattr(message, "status", "success") == "error"
                found.state = "bad" if failed else "ok"
                text = printable(message_text(message)).strip().splitlines()
                found.output = text[0][:160] if text else ""
        elif kind == "error":
            _keep_spoken(task)
            task.steps.append(_Step("error", printable(str(chunk.get("message") or "error"))))
        else:
            return
        if len(task.steps) > 200:
            task.steps = task.steps[-200:]
        self._draw_tasks()
        self._refresh_subtask_screen()
        self._note_subtask_activity()

    def _subtask_seconds(self, task: _Subtask) -> int | None:
        if not task.timed:
            return None
        end = task.ended if task.ended is not None else time.monotonic()
        return max(int(end - task.started), 0)

    def _subtask_view(self, task: _Subtask) -> tuple[Text, Text]:
        """The title and steps of the subtask window, drawn like the conversation."""
        palette = theme.current
        width = max(int(self.size.width * 0.8) - 7, 20)
        frame = _frame()
        state = _subtask_state(task)
        seconds = self._subtask_seconds(task)
        heading = Text(task.summary, style=f"bold {palette.text}")
        if seconds is not None:
            heading.append(f"  {seconds}s", style=f"not bold {palette.dim}")
        title = gutter(status_icon(state, frame), heading, width)

        steps = list(task.steps)
        spoken, result = task.spoken.strip(), printable(task.result).strip()
        if spoken and not (result and (spoken in result or result in spoken)):
            steps.append(_Step("say", spoken))
        rows: list[Text] = []
        last = ""
        for step in steps:
            if rows and (step.kind != "tool" or last != "tool"):
                rows.append(Text())
            last = step.kind
            if step.kind == "say":
                rows.append(gutter(" ", Text(step.text, style=palette.dim), width))
            elif step.kind == "error":
                rows.append(gutter(status_icon("bad"), Text(step.text, style=palette.bad), width))
            else:
                shown = "stop" if step.state == "run" and task.ended is not None else step.state
                rows.append(
                    tool_head(
                        step.tool, tool_target(step.args), shown, self.t, width=width, frame=frame
                    )
                )
                if step.output and (shown == "bad" or step.tool == "execute"):
                    colour = palette.bad if shown == "bad" else palette.dim
                    rows.append(gutter(" ", Text(step.output, style=colour), width))
        if result and (not steps or steps[-1].text != result):
            if rows:
                rows.append(Text())
            colour = palette.bad if task.failed else palette.text
            rows.append(gutter(status_icon(state), Text(result, style=colour), width))
        if not rows:
            idle = "subagent_running" if task.ended is None else "subagent_idle"
            rows.append(gutter(" ", Text(self.t(idle), style=palette.dim), width))
        return title, Text("\n").join(rows)

    def _subtask_now(self, task: _Subtask) -> str:
        """What a running subtask is doing, for the summary row."""
        if task.ended is not None:
            return ""
        for step in reversed(task.steps):
            if step.kind == "tool" and step.state == "run":
                target = tool_target(step.args)
                name = label(step.tool, self.t)
                return f"{name}  {target}".rstrip()
        return _one_line(task.spoken)

    def _note_subtask_activity(self) -> None:
        """Keep the working line on the subtask's current tool."""
        live = next((task for task in reversed(self._subtasks) if task.ended is None), None)
        if live is None:
            return
        step = next(
            (item for item in reversed(live.steps) if item.kind == "tool" and item.state == "run"),
            None,
        )
        if step is None:
            self.activity("running", "task")
            return
        activity = self.t("activity.running", tool=label(step.tool, self.t))
        target = tool_target(step.args)
        if target:
            activity = f"{activity.removesuffix('…')} {target}…"
        self._set_activity(activity)

    def _todo_entries(self) -> list[tuple[str, str]]:
        marks = {"completed": "✓", "cancelled": "⊘", "in_progress": "◐"}
        return [
            (f"{i} {marks.get(state, '○')}", title)
            for i, (state, title) in enumerate(self._todos, 1)
        ]

    async def action_todos(self) -> None:
        if (
            not self._todos
            or self._login
            or self._menu
            or self._sub_screen
            or self.query_one(Approval).waiting
        ):
            return
        await self.host.push_screen(
            TodoSheet(
                self.t("help.tasks"), [("", [("", self._todo_entries())])], self.t("help.close")
            )
        )

    def _draw_todos(self) -> None:
        panel = self.query_one("#todos", Static)
        pending = [
            (state, title)
            for state, title in self._todos
            if state not in ("completed", "cancelled")
        ]
        panel.display = bool(pending) and not self.query_one(Approval).waiting and not self._menu
        if not panel.display:
            return
        pending.sort(key=lambda row: row[0] != "in_progress")
        total = len(self._todos)
        done = total - len(pending)
        width = max(1, self.size.width - 4)
        compact = (
            width < 54
            or self.size.height < 23
            or bool(self._subtasks)
            or bool(self.queue or self.steers)
            or not self.running
        )
        panel.set_class(not compact, "expanded")
        palette = theme.current
        head = Text(self.t("help.tasks") + f"  {done}/{total}", style=f"bold {palette.text}")
        if not compact:
            fill = 12 * done // total
            head.append("  " + "━" * fill, style=palette.good)
            head.append("─" * (12 - fill), style=palette.line)
        hint = "  Ctrl+T"
        if compact:
            current = Text("  " + _one_line(pending[0][1]), style=palette.dim)
            current.truncate(max(0, width - head.cell_len - len(hint)), overflow="ellipsis")
            head.append_text(current)
        head.pad_right(max(0, width - head.cell_len - len(hint)))
        head.append(hint, style=palette.accent)
        if not compact:
            for state, title in pending[:3]:
                active = state == "in_progress"
                line = Text.assemble(
                    (f"{_frame()} " if active else "○ ", palette.warn if active else palette.dim),
                    (_one_line(title), palette.text if active else palette.dim),
                )
                line.truncate(width, overflow="ellipsis")
                head.append("\n")
                head.append_text(line)
            if len(pending) > 3:
                head.append("\n  " + self.t("todo_more", count=len(pending) - 3), style=palette.dim)
        panel.update(head)

    def _draw_tasks(self) -> None:
        if not self.query("#tasks"):
            return
        row = self.query_one("#tasks", Static)
        row.display = bool(self._subtasks) and not self.query_one(Approval).waiting
        if not self._subtasks:
            return
        palette = theme.current
        width = max(self.size.width - 4, 8)
        frame = _frame()
        start = 0 if self._sub_at is None else max(self._sub_at - _TASK_ROWS + 1, 0)
        rows = []
        self._task_lines = []
        for index in range(start, min(start + _TASK_ROWS, len(self._subtasks))):
            task = self._subtasks[index]
            seconds = self._subtask_seconds(task)
            elapsed = f"  {seconds}s" if seconds is not None else ""
            line = Text(task.summary, style=palette.dim)
            line.truncate(max(width - 2 - len(elapsed), 1), overflow="ellipsis", pad=True)
            line.append(elapsed, style=palette.dim)
            rows.append(
                option_row(
                    line,
                    width,
                    chosen=index == self._sub_at,
                    icon=status_icon(_subtask_state(task), frame),
                )
            )
            now = self._subtask_now(task)
            if now:
                detail = Text(now, style=palette.dim)
                detail.truncate(max(width - 2, 1), overflow="ellipsis")
                rows.append(option_row(detail, width, chosen=False, icon=Text(" ")))
            self._task_lines.append(len(rows))
        row.update(Text("\n").join(rows))

    def check_action(self, action: str, parameters: tuple[object, ...]) -> bool | None:
        """Subtask keys work while the transcript has focus, if the input is empty."""
        if isinstance(self.host.screen, BottomSheet):
            return False
        if action not in {"subtask_step", "subtask_enter"}:
            return True
        if not self.query("#composer") or self._sub_screen is not None or self._menu:
            return False
        if self.query_one(Approval).waiting or not self._subtasks:
            return False
        composer = self.query_one(Composer)
        if composer.has_focus or composer.text:
            return False
        if action == "subtask_enter":
            return self._sub_at is not None
        return not (parameters == (-1,) and self._sub_at is None)

    def action_subtask_step(self, direction: int) -> None:
        if self._sub_at is None:
            self._sub_at = 0
        elif direction < 0 and self._sub_at == 0:
            self._sub_at = None
        else:
            self._sub_at = min(max(self._sub_at + direction, 0), len(self._subtasks) - 1)
        self._draw_tasks()

    def action_subtask_enter(self) -> None:
        self._open_subtask()

    def on_click(self, event: events.Click) -> None:
        if event.widget is None or event.widget.id != "tasks" or not self._subtasks:
            return
        line = event.y
        start = 0 if self._sub_at is None else max(self._sub_at - _TASK_ROWS + 1, 0)
        for offset, end in enumerate(self._task_lines):
            if line < end:
                self._sub_at = start + offset
                self._draw_tasks()
                self._open_subtask()
                event.stop()
                return

    def _open_subtask(self) -> None:
        if self._sub_at is None or self._sub_at >= len(self._subtasks):
            return
        task = self._subtasks[self._sub_at]
        screen = SubagentScreen(*self._subtask_view(task), self.t("subagent_close"))
        self._sub_screen = screen
        self.host.push_screen(screen, lambda _result: self._subtask_closed())

    def _subtask_closed(self) -> None:
        self._sub_screen = None
        if not self.query_one(Approval).waiting:
            self.query_one(Composer).focus()

    def _refresh_subtask_screen(self) -> None:
        screen = self._sub_screen
        if screen is None or self._sub_at is None or self._sub_at >= len(self._subtasks):
            return
        screen.show(*self._subtask_view(self._subtasks[self._sub_at]))

    def steer_pending(self) -> bool:
        return bool(self.steers) and not self.query_one(Approval).waiting

    def take_steers(self) -> list[str]:
        texts = self.steers
        self.steers = []
        self._refresh_chrome()
        return texts

    def discard_steers(self) -> None:
        self.steers = []
        self.run_worker(self._note(self.t("steer_exhausted")))
        self._refresh_chrome()

    async def steered(self, texts: list[str]) -> str | list[dict[str, Any]]:
        shown = "\n\n".join(texts)
        spoken, images, problem = take_images(
            shown, project=self.ctx.project, expert_home=self.ctx.expert_home
        )
        if problem:
            await self._note(self.t(problem))
        display = spoken or " ".join(item.name for item in images)
        await self._add(UserMessage(display, [(item.name, item.data) for item in images]))
        self.log_view.scroll_end(animate=False)
        await self._save_session(display)
        return model_content(spoken, images)

    async def _promote_steer(self) -> None:
        self._queued_ready = False
        if self.query_one(Approval).waiting:
            await self._note(self.t("steer_hitl"))
            return
        if len(self.steers) >= STEER_DEPTH_CAP:
            await self._note(self.t("steer_full"))
            return
        item = self._expand_pastes(self.queue[-1])
        if len(item.encode("utf-8")) > STEER_TEXT_CAP_BYTES:
            await self._note(self.t("steer_too_long"))
            return
        self.queue.pop()
        self.steers.append(item)
        self._refresh_chrome()

    async def decide(self, actions: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """One decision per pending action, in order."""
        # The harness resumes the whole batch only after the last decision.
        requests = [parse_action(action) for action in actions]
        held = [b for b in self._tools.values() if (b.tool, b.args) in requests]
        for block in held:
            block.hold(True)
        paused = time.monotonic()
        decisions = []
        try:
            for name, args in requests:
                if name == "ask_user_question":
                    decisions.append(await self._answer_questions(args.get("questions") or []))
                else:
                    decisions.append(await self._approve(name, args))
        finally:
            self._activity_since = time.monotonic()
            self._started += self._activity_since - paused
            for block in held:
                block.hold(False)
        await self.thinking()
        for (name, _), decision in zip(requests, decisions, strict=True):
            if decision.get("type") == "approve":
                self.activity("running", name)
                break
        return decisions

    async def _approve(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        key = session_key(name, args)
        home = str(self.ctx.expert_home)
        editable = auto_editable(
            name,
            args,
            expert_home=home,
            project=self.ctx.project,
            extra_dirs=tuple(self.ctx.extra_dirs),
        )
        if self.yolo or (editable and self.auto_edit) or (key and (name, key) in self.allowed):
            return {"type": "approve"}
        options = [("yes", self.t("approve.yes"))]
        if editable and not self.plan:
            options.append(("auto", self.t("approve.auto")))
        elif key:
            kind = "host" if name == "web_fetch" else "command"
            options.append(("session", self.t(f"approve.session_{kind}", what=printable(key))))
        options.append(("no", self.t("approve.no")))

        if name == "execute":
            detail = Text(describe_action(name, args), overflow="fold")
        else:
            target, *changes = describe_action(name, args).split("\n")
            start = self._edit_line(args, "old_string") if name == "edit_file" else 1
            diff = styled_diff(
                changes, width=max(self.size.width - 7, 20), path=target, start=start
            )
            detail = Text.assemble(target, "\n" if changes else "", diff)
        kind = (
            name
            if name in ("write_file", "edit_file", "delete", "execute", "web_fetch")
            else "other"
        )
        choice, text = await self._ask(
            self.t(f"approve.title.{kind}", tool=label(name, self.t)),
            detail,
            options,
            text_key="no",
        )
        if choice == "no":
            reason = f": {text}" if text else ""
            return {"type": "reject", "message": f"{REJECTED}{reason}"}
        if choice == "auto":
            self._approval_mode = "auto"
            await self._note(self.t("auto_on"), kind="ok")
        if choice == "session" and key:
            self.allowed.add((name, key))
            await self._note(self.t("allowed", what=key), kind="ok")
        self._refresh_chrome()
        return {"type": "approve"}

    async def _answer_questions(self, questions: list[Any]) -> dict[str, Any]:
        answers = []
        for item in questions:
            question = printable(str(item.get("question", "")))
            labels = [printable(str(o.get("label", ""))) for o in item.get("options") or []]
            options = [(str(i), text) for i, text in enumerate(labels)]
            options.append(("other", self.t("approve.other")))
            choice, text = await self._ask(
                self.t("approve.title.question"), Text(question), options, text_key="other"
            )
            if choice == "no":
                await self._note(f"{question} → {self.t('question_declined')}")
                answers.append(
                    f"{question}\nThe user declined to answer. Do not repeat the remaining "
                    "questions; wait for the user's next message."
                )
                break
            reply = text if choice == "other" else labels[int(choice)]
            answers.append(f"{question}\n{reply}")
            await self._note(f"{question} → {reply}", kind="ok")
        return {"type": "respond", "message": "\n\n".join(answers)}

    async def _ask(
        self, title: str, detail: Text, options: list[tuple[str, str]], *, text_key: str
    ) -> tuple[str, str]:
        self._close_menu()
        if self is self.host.session and isinstance(self.host.screen, BottomSheet):
            await self.host.pop_screen()
        if self._sub_screen is not None:
            self._sub_screen.dismiss()
        self._sub_at = None
        approval = self.query_one(Approval)
        answer = asyncio.create_task(
            approval.ask(
                title,
                detail,
                options,
                text_key=text_key,
                placeholder=self.t("approve.reason"),
            )
        )
        await asyncio.sleep(0)
        self._refresh_chrome()
        self.host.refresh_sessions()
        if self is not self.host.session:
            self._notify_background("waiting")
        try:
            return await answer
        finally:
            self.query_one("#composer-box").display = True
            if self is self.host.session and not self.host.sidebar.has_focus_within:
                self.query_one(Composer).focus()
            self._refresh_chrome()
            self.host.refresh_sessions()

    # ----- menus and commands -----

    def _show_menu(self, menu: _Menu, rows: list[Text], *, highlighted: int = 0) -> None:
        options = self.query_one("#menu", OptionList)
        options.clear_options()
        self._menu_rows = rows
        width = self._menu_width() - (1 if len(rows) > 8 else 0)
        options.add_options(
            [
                Option(option_row(row, width, chosen=index == highlighted))
                for index, row in enumerate(rows)
            ]
        )
        options.highlighted = highlighted
        options.display = True
        self._menu = menu
        self._draw_menu_count()
        self.call_after_refresh(self._fit_menu)

    def _fit_menu(self) -> None:
        """Redraw the menu rows at their final width, marking the chosen one."""
        if self._menu is None:
            return
        options = self.query_one("#menu", OptionList)
        if self._menu.kind == "slash":
            self._menu_rows = self._slash_rows(list(self._menu.values))
        width = self._menu_width()
        if options.option_count > 8 and not options.show_vertical_scrollbar:
            width -= 1
        chosen = options.highlighted or 0
        for index, row in enumerate(self._menu_rows[: options.option_count]):
            shown = option_row(row, width, chosen=index == chosen)
            current = options.get_option_at_index(index).prompt
            if not isinstance(current, Text) or current.plain != shown.plain:
                options.replace_option_prompt_at_index(index, shown)

    def _choices(self, entries: list[tuple[str, str]]) -> list[Text]:
        """Menu rows with a name column and a dim description column."""
        column = max((Text(name).cell_len for name, _ in entries), default=0)
        column = min(column, max((self._menu_width() - 2) // 2, 8))
        rows = []
        for name, desc in entries:
            row = Text(printable(name))
            if desc:
                row.truncate(column, overflow="ellipsis", pad=True)
                row.append("  ")
                row.append(printable(desc), style=theme.current.dim)
            rows.append(row)
        return rows

    def _close_menu(self) -> None:
        self._menu = None
        self.query_one("#menu").display = False
        self.query_one("#menu-count").display = False

    def _draw_menu_count(self) -> None:
        count = self.query_one("#menu-count", Static)
        menu = self.query_one("#menu", OptionList)
        if self._menu is None or menu.option_count == 0:
            count.display = False
            return
        current = (menu.highlighted or 0) + 1
        count.display = True
        count.update(Text(f"{current}/{menu.option_count}", style="dim"))

    def on_option_list_option_highlighted(self, event: OptionList.OptionHighlighted) -> None:
        if event.option_list.id == "menu":
            self._draw_menu_count()
            self._fit_menu()

    def _update_menu(self) -> None:
        if self._login:
            return
        if self._menu and self._menu.kind in (
            "model",
            "resume",
            "theme",
            "experts",
            "skills",
            "diff",
            "effort",
        ):
            return
        composer = self.query_one(Composer)
        text = composer.text
        row, column = composer.cursor_location
        before = text.split("\n")[row][:column] if text else ""
        if re.fullmatch(r"/[\w:-]*", text):
            self._command_hints = {
                f"/{command.name}": _one_line(command.description or self.t("command.project"))
                for command in load_commands(
                    self.ctx.project, user_home=self.ctx.home, trusted=self.ctx.trusted
                )
            }
            project_cmds = list(self._command_hints)
            taken = {command[1:] for command in project_cmds}
            skill_cmds = [
                f"/{row['slug']}"
                for row in self._skills
                if row.get("enabled")
                and str(row.get("slug") or "")
                and str(row.get("slug") or "") not in taken
            ]
            known = dict.fromkeys([*_COMMANDS, *project_cmds, *skill_cmds])
            values = [] if text in known else [c for c in known if c.startswith(text)]
            rows = self._slash_rows(values)
            kind = "slash"
        elif found := re.search(r"(?:^|\s)@(\S*)$", before):
            if self._files is None:
                self._files = repo.list_files(self.ctx.project)
            needle = found.group(1).lower()
            values = [f for f in self._files if needle in f.lower()][:50]
            rows = [Text(printable(f)) for f in values]
            kind = "file"
        else:
            values, rows, kind = [], [], ""
        if values:
            self._show_menu(_Menu(kind, values), rows)
        else:
            self._close_menu()

    async def _pick(self, index: int, *, submit: bool, picked: _Menu | None = None) -> None:
        menu = picked or self._menu
        if menu is None or not 0 <= index < len(menu.values):
            return
        value = menu.values[index]
        self._close_menu()
        composer = self.query_one(Composer)
        if menu.kind == "slash":
            if submit:
                self._set_input("")
                await self._command(value)
            else:
                self._set_input(value)
        elif menu.kind == "file":
            row, column = composer.cursor_location
            line = composer.text.split("\n")[row]
            start = line.rfind("@", 0, column) + 1
            composer.replace(f"{value} ", (row, start), (row, column))
        elif menu.kind == "model":
            self.model = value
            await self._note(self.t("model_changed", model=self._model_label(value)), kind="ok")
        elif menu.kind == "resume":
            await self.host.open_session((self.ctx.project, self.ctx.agent_id, value))
        elif menu.kind == "diff":
            text = self._diff_files.get(value, "")
            if text:
                await self._add(DiffView(text, self.t))
        elif menu.kind == "theme":
            await self._set_theme(value)
        elif menu.kind == "experts":
            await self._switch_expert(value)
        elif menu.kind == "skills":
            await self._toggle_skill(value)
        elif menu.kind == "effort":
            await self._set_effort(value)
        self._refresh_chrome()

    async def on_option_list_option_selected(self, event: OptionList.OptionSelected) -> None:
        await self._pick(event.option_index, submit=True)
        self.host.focus_session()

    async def _set_theme(self, choice: str) -> None:
        self.host.theme_choice = choice
        theme.save(self.ctx.home, choice)
        self.host.theme = f"octop-{theme.resolve(choice, self.ctx.terminal_theme)}"
        for pane in self.host.panes:
            pane._recolour()
        self.host.sidebar.draw()
        await self._note(self.t("theme_set", what=self.t(f"theme.{choice}")), kind="ok")

    def _session_store(self) -> Path:
        if self.ctx.sessions is not None:
            return self.ctx.sessions
        return sessions_path(self.ctx.expert_home, None)

    async def _save_session(self, title: str) -> None:
        backup = save_session(
            self._session_store(),
            self.ctx.project,
            thread_id=self.thread_id,
            agent_id=self.ctx.agent_id,
            title=title,
        )
        self.host.reload_index()
        if backup is not None:
            await self._note(self.t("sessions_backed_up", path=str(backup)), classes="error")

    def _history_path(self) -> Path:
        return self._session_store().with_name("code_history")

    def _menu_width(self) -> int:
        menu = self.query_one("#menu", OptionList)
        # Padding on both sides, and a scrollbar once the list is taller than the menu.
        limit = max(self.size.width - 4, 8)
        width = menu.scrollable_content_region.width
        if width > 0 and menu.display:
            return min(width, limit)
        return limit

    def _slash_rows(self, commands: list[str]) -> list[Text]:
        room = max(self._menu_width() - 2, 6)
        column = max((Text(command).cell_len for command in commands), default=0) + 2
        column = min(column, max(room - 8, 1))
        rows: list[Text] = []
        for command in commands:
            label = Text(command)
            if label.cell_len >= column:
                label.truncate(column, overflow="ellipsis")
            pad = max(column - label.cell_len, 1)
            hint = Text(self._slash_hint(command), style=theme.current.dim)
            hint_room = room - column
            if hint_room <= 0:
                rows.append(label)
                continue
            hint.truncate(hint_room, overflow="ellipsis")
            rows.append(Text.assemble(label, " " * pad, hint))
        return rows

    def _slash_hint(self, command: str) -> str:
        if command in self._command_hints:
            return self._command_hints[command]
        if command in _COMMANDS:
            return self.t(f"command.{command[1:]}")
        slug = command[1:]
        for skill in self._skills:
            if skill.get("slug") == slug:
                return _one_line(str(skill.get("description") or skill.get("name") or ""))
        return ""

    async def _reload_skills(self) -> None:
        listing = getattr(self.ctx.agent, "list_skill_summaries", None)
        if listing is None:
            self._skills = []
            return
        try:
            rows = await listing()
        except (OSError, RuntimeError, ValueError):
            self._skills = []
            return
        self._skills = [row for row in rows if isinstance(row, dict) and row.get("slug")]

    def _skill(self, name: str) -> dict[str, Any] | None:
        wanted = name.strip().lstrip("/")
        for skill in self._skills:
            if wanted in {str(skill.get("slug") or ""), str(skill.get("name") or "")}:
                return skill
        return None

    async def _command(self, line: str) -> None:
        name, _, argument = line.partition(" ")
        name = _COMMAND_ALIASES.get(name, name)
        if name == "/help":
            await self._help()
        elif name == "/exit":
            await self._quit()
        elif (name not in _COMMANDS or name == "/review") and (
            project_command := find_command(
                self.ctx.project, name, user_home=self.ctx.home, trusted=self.ctx.trusted
            )
        ):
            # Approval waits for a key. The submit handler must return first.
            self.run_worker(
                self._project_command(project_command.name, argument),
                exit_on_error=False,
            )
        elif name not in _COMMANDS:
            skill = self._skill(name)
            if skill is None:
                await self._reload_skills()
                skill = self._skill(name)
            if skill is None:
                await self._note(self.t("unknown_command", command=name))
            elif not skill.get("enabled", True):
                await self._note(self.t("skill_disabled", name=name))
            elif self.running:
                await self._note(self.t("busy", command=name))
            else:
                await self._send(line)
        elif name == "/new":
            await self.host.open_session(None)
        elif name == "/diff":
            files = await asyncio.to_thread(repo.diff_files, self.ctx.project)
            if files is None:
                await self._note(self.t("not_a_repository"))
            elif not files:
                await self._note(self.t("no_changes"))
            else:
                self._diff_files = dict(files)
                self._show_menu(
                    _Menu("diff", [path for path, _text in files]),
                    self._choices([(path, "") for path, _text in files]),
                )
        elif self.running:
            await self._note(self.t("busy", command=name))
        elif name in ("/init", "/review"):
            await self._send((self.t(name[1:] + "_prompt") + " " + argument).strip())
        elif name in ("/usage", "/cost"):
            await self._status_command()
        elif name in ("/doctor", "/worktree", "/fork", "/tree", "/undo", "/restore"):
            try:
                await self._project_action(name, argument.strip())
            except Exception as exc:
                await self._note(self.t("error", message=str(exc)), classes="error")
        elif name == "/theme":
            wanted = argument.strip()
            if wanted in theme.CHOICES:
                await self._set_theme(wanted)
            else:
                self._show_menu(
                    _Menu("theme", list(theme.CHOICES)),
                    self._choices(
                        [
                            (
                                self.t(f"theme.{choice}"),
                                self.t("menu_current") if choice == self.host.theme_choice else "",
                            )
                            for choice in theme.CHOICES
                        ]
                    ),
                    highlighted=theme.CHOICES.index(self.host.theme_choice),
                )
        elif name == "/model":
            known = [f"{p.id}/{m.id}" for p in self.ctx.agent.config.providers for m in p.models]
            wanted = argument.strip()
            chosen = wanted if wanted in known else ""
            if not chosen and wanted:
                matches = [ref for ref in known if self._model_label(ref) == wanted]
                chosen = matches[0] if len(matches) == 1 else ""
            if chosen:
                self.model = chosen
                await self._note(
                    self.t("model_changed", model=self._model_label(chosen)), kind="ok"
                )
            else:
                current = self._model_name()
                self._show_menu(
                    _Menu("model", known),
                    self._choices(
                        [
                            (
                                ref
                                if sum(
                                    self._model_label(m) == self._model_label(ref) for m in known
                                )
                                > 1
                                else self._model_label(ref),
                                self.t("menu_current") if ref == current else "",
                            )
                            for ref in known
                        ]
                    ),
                    highlighted=known.index(current) if current in known else 0,
                )
        elif name == "/experts":
            await self._experts_command(argument.strip())
        elif name == "/skills":
            await self._skills_command(argument.strip())
        elif name == "/status":
            await self._status_command()
        elif name == "/compact":
            await self._compact_command()
        elif name == "/permissions":
            await self._permissions_command(argument.strip())
        elif name == "/yolo":
            await self._yolo_command()
        elif name == "/plan":
            await self._plan_command()
        elif name == "/trust":
            await self._trust_command()
        elif name == "/memory":
            await self._memory_command(argument.strip())
        elif name == "/effort":
            await self._effort_command(argument.strip())
        elif name == "/add-dir":
            await self._add_dir_command(argument.strip())
        elif name == "/dirs":
            await self._dirs_command()
        elif name == "/login":
            await self._login_command(argument.strip())
        elif name == "/settings":
            await self._settings_command(argument.strip())
        elif name == "/sandbox":
            await self._sandbox_command(argument.strip())
        elif name == "/plugins":
            await self._plugins_command()
        elif name == "/lsp":
            await self._lsp_command()
        elif name == "/mcp":
            await self._mcp_command()
        elif name == "/hooks":
            await self._hooks_command()
        elif name == "/rename":
            await self._rename_command(argument.strip())
        elif name == "/delete":
            await self._delete_command()
        elif name == "/export":
            await self._export_command(argument.strip())
        elif name == "/copy":
            await self._copy_command()
        elif name == "/resume":
            try:
                sessions = list_sessions(
                    self._session_store(),
                    self.ctx.project,
                    agent_id=self.ctx.agent_id,
                )
            except JsonFileCorruptError as exc:
                await self._note(self.t("sessions_corrupt", path=str(exc.path)), classes="error")
                self._refresh_chrome()
                return
            if not sessions:
                await self._note(self.t("no_sessions"))
            else:
                rows = self._choices(
                    [
                        (
                            _one_line(str(s.get("title") or s["thread_id"])),
                            datetime.fromtimestamp(s["at"]).strftime("%m-%d %H:%M")
                            if s.get("at")
                            else "",
                        )
                        for s in sessions
                    ]
                )
                self._show_menu(_Menu("resume", [s["thread_id"] for s in sessions]), rows)
        self._refresh_chrome()

    async def _help(self) -> None:
        sections = [
            (
                self.t(f"help.{group}"),
                [
                    (
                        self.host._shortcuts.get("todos" if what == "tasks" else what, key),
                        self.t(f"help.{what}"),
                    )
                    for key, what in keys
                ],
            )
            for group, keys in _HELP_KEYS
        ]
        commands = [(command, self.t(f"command.{command[1:]}")) for command in _COMMANDS]
        commands.append((self.t("help.skill_key"), self.t("help.skill")))
        commands.append((".octop/commands", self.t("help.project")))
        pages = [(self.t("help.keys"), sections), (self.t("help.command_list"), [("", commands)])]
        skills = [
            (f"/{row['slug']}", _one_line(str(row.get("description") or row.get("name") or "")))
            for row in self._skills
            if row.get("enabled", True)
        ]
        if skills:
            pages.append((self.t("help.skills"), [("", skills)]))
        rows = load_commands(self.ctx.project, user_home=self.ctx.home, trusted=self.ctx.trusted)
        if rows:
            project = [
                (f"/{cmd.name}", _one_line(cmd.description or self.t("command.project")))
                for cmd in rows
            ]
            pages.append((self.t("help.project_tab"), [("", project)]))
        await self._sheet(self.t("help.title"), pages, single=False)

    async def _sheet(
        self, title: str, pages: list[tuple[str, list[HelpSection]]], *, single: bool = True
    ) -> None:
        if (
            self is self.host.session
            and not isinstance(self.host.screen, BottomSheet)
            and not self.query_one(Approval).waiting
        ):
            hint = self.t("help.navigate" if len(pages) > 1 else "help.close")
            await self.host.push_screen(BottomSheet(title, pages, hint, single=single))

    async def _project_command(self, name: str, argument: str) -> None:
        if self.running:
            await self._note(self.t("busy", command=f"/{name}"))
            return
        command = find_command(
            self.ctx.project, name, user_home=self.ctx.home, trusted=self.ctx.trusted
        )
        if command is None:
            await self._note(self.t("unknown_command", command=f"/{name}"))
            return
        self.running = True
        self.host.refresh_sessions()
        self._refresh_chrome()
        started = False

        async def approve(shell: str) -> bool:
            decision = await self._approve("execute", {"command": shell})
            return decision.get("type") == "approve"

        async def run(shell: str) -> str:
            self.interrupted = False
            self._started = self._activity_since = time.monotonic()
            self._activity = self.t("activity.running", tool="Bash")
            self._refresh_chrome()
            block = ToolBlock("execute", {"command": shell}, self.t)
            self._tools["!"] = block
            await self._step(block)
            result = await asyncio.to_thread(self.ctx.shell.execute, shell)
            self._tools.pop("!", None)
            output = str(result.output)
            block.done(printable(output), failed=result.exit_code not in (0, None))
            if self.interrupted:
                raise CommandError("command_rejected", command=f"/{name}")
            return output

        try:
            try:
                prompt = await render_command(
                    command,
                    argument.strip(),
                    project=self.ctx.project,
                    approve=approve,
                    run=run,
                )
            except CommandError as exc:
                await self._note(self.t(exc.key, **exc.values))
                return
            if not prompt:
                await self._note(self.t("command_empty", command=f"/{name}"))
                return
            shown = f"/{name}" + (f" {argument.strip()}" if argument.strip() else "")
            await self._add(UserMessage(shown))
            self.log_view.scroll_end(animate=False)
            await self._save_session(shown)
            self.used_thread = self.thread_id
            self.running = False
            self._start(self._turn(prompt))
            started = True
        finally:
            if not started:
                self.running = False
                self.host.refresh_sessions()
                self._refresh_chrome()

    def _expert_rows(self) -> list[Any]:
        services = self.ctx.services
        if services is None or self.ctx.user_id is None:
            return []
        rows = services.agent_repo.list_by_user(self.ctx.user_id, include_disabled=False)
        experts = [row for row in rows if row.kind == "expert"]
        if all(row.agent_id != self.ctx.agent_id for row in experts):
            current = services.agent_repo.get(self.ctx.agent_id)
            if current is not None:
                experts.insert(0, current)
        return experts

    async def _experts_command(self, wanted: str) -> None:
        rows = self._expert_rows()
        if not rows:
            await self._note(self.t("no_experts"))
            return
        if wanted:
            match = next(
                (row for row in rows if wanted in {row.agent_id, row.name}),
                None,
            )
            if match is None:
                await self._note(self.t("unknown_expert", name=wanted))
                return
            await self._switch_expert(match.agent_id)
            return
        self._show_menu(
            _Menu("experts", [row.agent_id for row in rows]),
            self._choices(
                [
                    (
                        row.name or row.agent_id,
                        self.t("menu_current") if row.agent_id == self.ctx.agent_id else "",
                    )
                    for row in rows
                ]
            ),
            highlighted=next(
                (i for i, row in enumerate(rows) if row.agent_id == self.ctx.agent_id),
                0,
            ),
        )

    async def _switch_expert(self, agent_id: str) -> None:
        if agent_id == self.ctx.agent_id:
            await self._note(self.t("expert_same", name=self.ctx.expert))
            return
        if self.ctx.services is None or self.ctx.user_id is None:
            await self._note(self.t("no_experts"))
            return
        from octop.code.agent import build_coding_agent
        from octop.code.store import remember_expert, sessions_path
        from octop.code.welcome import load_welcome
        from octop.infra.agents.workspace.dir import workspace_dir_from_config_json
        from octop.infra.errors import OctopError

        try:
            agent = build_coding_agent(
                self.ctx.services,
                agent_id=agent_id,
                user_id=self.ctx.user_id,
                project=self.ctx.project,
                shell=self.ctx.shell,
                trust_project=self.ctx.trusted,
                extra_dirs=self.ctx.extra_dirs,
            )
        except OctopError as exc:
            await self._note(self.t("error", message=str(exc)), classes="error")
            return
        row = self.ctx.services.agent_repo.get(agent_id)
        if row is None:
            await agent.aclose()
            await self._note(self.t("unknown_expert", name=agent_id))
            return
        previous = self.ctx.agent
        expert_home = workspace_dir_from_config_json(
            row.config_json,
            paths=self.ctx.services.paths,
            agent_id=agent_id,
            ensure=False,
        ).resolve()
        welcome, quick = await load_welcome(row, agent.workspace, self.ctx.locale)
        self.ctx.agent = agent
        self.ctx.agent_id = agent_id
        self.ctx.expert = row.name or agent_id
        self.ctx.expert_home = expert_home
        self.ctx.welcome = welcome
        self.ctx.quick = quick
        self.ctx.sessions = sessions_path(expert_home, row.config_json)
        self._history = load_history(self._history_path())
        self._history_at = None
        self.model = None
        self.thread_id = new_thread_id()
        self.used_thread = ""
        self.ctx_percent = 0
        self._cost = None
        self._tokens = [0, 0]
        self._shell_context = []
        self.queue.clear()
        self.steers.clear()
        self._queue_edit = None
        if self.ctx.trusted:
            remember_expert(self.ctx.project, agent_id)
        self.allowed.clear()
        self._approval_mode = "ask"
        await close_agent(previous)
        self.host.reload_index()
        await self._reload_skills()
        await self._show_splash()
        await self._note(self.t("expert_changed", name=self.ctx.expert), kind="ok")

    async def _skills_command(self, wanted: str) -> None:
        await self._reload_skills()
        if not self._skills:
            await self._note(self.t("no_skills"))
            return
        if wanted:
            skill = self._skill(wanted)
            if skill is None:
                await self._note(self.t("unknown_skill", name=wanted))
                return
            await self._toggle_skill(str(skill["slug"]))
            return
        self._show_skill_menu()

    def _show_skill_menu(self) -> None:
        self._show_menu(
            _Menu("skills", [str(skill["slug"]) for skill in self._skills]),
            self._choices(
                [
                    (
                        str(skill.get("name") or skill["slug"]),
                        self.t("skill_on" if skill.get("enabled", True) else "skill_off"),
                    )
                    for skill in self._skills
                ]
            ),
        )

    async def _toggle_skill(self, slug: str) -> None:
        skill = self._skill(slug)
        if skill is None:
            await self._note(self.t("unknown_skill", name=slug))
            return
        enabled = not bool(skill.get("enabled", True))
        if self.ctx.services is None:
            await self._note(self.t("skills_unsaved"))
            return
        import json

        from octop.infra.agents.builtin_skills import store_skills_disabled
        from octop.infra.agents.manager import skills_disabled_set

        row = self.ctx.services.agent_repo.get(self.ctx.agent_id)
        if row is None:
            await self._note(self.t("unknown_expert", name=self.ctx.agent_id))
            return
        try:
            cfg = json.loads(row.config_json or "{}")
        except json.JSONDecodeError:
            cfg = {}
        if not isinstance(cfg, dict):
            cfg = {}
        disabled = skills_disabled_set(cfg)
        if enabled:
            disabled.discard(slug)
            disabled.discard(str(skill.get("name") or slug))
        else:
            disabled.add(slug)
        store_skills_disabled(cfg, disabled)
        self.ctx.services.agent_repo.update_config(self.ctx.agent_id, config_json=json.dumps(cfg))
        setter = getattr(self.ctx.agent, "set_skills_disabled", None)
        if setter is not None:
            setter(skills_disabled_set(cfg))
        await self._reload_skills()
        await self._note(self.t("skill_enabled" if enabled else "skill_disabled_now", name=slug))

    async def _project_action(self, name: str, arg: str) -> None:
        project = self.ctx.project
        title = self.t("command." + name[1:])
        rows: list[tuple[str, str]] = []
        if name == "/doctor":
            import shutil
            import sys

            rows = [
                ("Python", sys.version.split()[0]),
                ("Git", shutil.which("git") or self.t("unavailable")),
                (self.t("status.directory"), str(project)),
                (self.t("trust_label"), "✓" if self.ctx.trusted else self.t("trust_needed")),
                (self.t("status.model"), self._model_label()),
                (self.t("permissions.mode"), self._mode_text()),
                (
                    self.t("status.sandbox"),
                    self.t(
                        "sandbox_on" if getattr(self.ctx.shell, "sandbox", False) else "sandbox_off"
                    ),
                ),
            ]
        elif name == "/worktree":
            if arg and not self.ctx.trusted:
                await self._note(self.t("trust_needed"))
                return
            listing = await asyncio.to_thread(repo.worktrees, project, arg)
            rows = [("git", line) for line in listing.splitlines()]
        elif name == "/fork":
            parent = self.used_thread
            messages = await self.ctx.agent.aget_history(parent, limit=100001) if parent else []
            if not messages or len(messages) > 100000:
                await self._note(self.t("unavailable"))
                return
            child = new_thread_id()
            await self.ctx.agent.aappend_messages(child, messages)
            save_session(
                self._session_store(),
                project,
                thread_id=child,
                agent_id=self.ctx.agent_id,
                title=arg or title,
                parent=parent,
            )
            self.thread_id = self.used_thread = child
            self.allowed.clear()
            self._approval_mode = "ask"
            self.host.reload_index()
            await self._replay(child)
            return
        elif name == "/tree":
            items = list_sessions(self._session_store(), project, agent_id=self.ctx.agent_id)
            for item in items:
                parent_id = str(item.get("parent", ""))
                branch = (parent_id[-8:] + " → " if parent_id else "") + item["thread_id"][-8:]
                rows.append(
                    (branch, ("● " if item["thread_id"] == self.thread_id else "") + item["title"])
                )
        else:
            from octop.code.rewind import rewind

            paths = await asyncio.to_thread(
                rewind,
                self.ctx.expert_home,
                self.thread_id,
                self.ctx.agent.workspace,
                name == "/restore",
            )
            if paths is None:
                await self._note(self.t("conflict"))
                return
            rows = [("✓", path) for path in paths]
        if rows:
            await self._sheet(title, [("", [("", rows)])])
        else:
            await self._note(self.t("no_changes"))

    async def _status_command(self) -> None:
        getter = getattr(self.ctx.agent, "aget_context_usage", None)
        if getter is not None and self.used_thread:
            snap = await getter(self.used_thread)
            limit = int(getattr(snap, "max_tokens", 0) or 0)
            used = int(getattr(snap, "used_tokens", 0) or 0)
            if limit:
                self.ctx_percent = min(round(used / limit * 100), 100)
        sent, received = self._tokens
        usage = self.t("status_tokens", sent=sent, received=received)
        filled = min(12, max(0, round(self.ctx_percent * 12 / 100)))
        bar = "█" * filled + "░" * (12 - filled)
        overview = [
            (self.t("status.expert"), self.ctx.expert),
            (self.t("status.model"), self._model_label()),
            (self.t("status.context"), f"{bar}  {self.ctx_percent}%"),
            (self.t("status.tokens"), usage),
            (
                self.t("command.cost"),
                self.t("cost_unknown") if self._cost is None else f"USD {self._cost:.6f}",
            ),
        ]
        config = [
            (self.t("permissions.mode"), self._mode_text()),
            (self.t("status.effort"), self.effort or self.t("effort_auto")),
            (self.t("settings_theme"), self.host.theme_choice),
            (
                self.t("status.sandbox"),
                self.t(
                    "sandbox_on" if getattr(self.ctx.shell, "sandbox", False) else "sandbox_off"
                ),
            ),
        ]
        session = [
            (self.t("status.directory"), str(self.ctx.project)),
            (self.t("status.thread"), self.thread_id),
        ]
        await self._sheet(
            self.t("status.title"),
            [
                (self.t("help.overview"), [("", overview)]),
                (self.t("help.config"), [("", config)]),
                (self.t("help.session"), [("", session)]),
            ],
        )

    async def _compact_command(self) -> None:
        compact = getattr(self.ctx.agent, "acompact_conversation", None)
        if compact is None or not self.used_thread:
            await self._note(self.t("compact_empty"))
            return
        self._start(self._compact(compact))

    async def _compact(self, compact: Any) -> None:
        self._activity = self.t("activity.compacting")
        result = await compact(self.used_thread, model=self.model)
        if getattr(result, "ok", False):
            done = self.t("compact_done", count=getattr(result, "summarized_count", 0))
            await self._note(done, kind="ok")
        else:
            reason = getattr(result, "reason", "") or getattr(result, "error", "") or ""
            await self._note(self.t("compact_failed", reason=reason), classes="error")

    async def _permissions_command(self, argument: str = "") -> None:
        verb, _, rest = argument.partition(" ")
        rest = rest.strip()
        if verb == "clear":
            self.allowed.clear()
            await self._note(self.t("permissions_cleared"), kind="ok")
        elif verb == "forget" and rest:
            before = len(self.allowed)
            self.allowed = {item for item in self.allowed if item[1] != rest}
            note = "permissions_forgot" if len(self.allowed) < before else "permissions_missing"
            await self._note(self.t(note, what=rest))
        elif verb == "allow" and rest:
            key = session_key("execute", {"command": rest})
            if key is None:
                await self._note(self.t("permissions_unsafe"))
            else:
                self.allowed.add(("execute", rest))
                await self._note(self.t("allowed", what=rest), kind="ok")
        elif argument:
            await self._note(self.t("permissions_usage"))
            return
        allowed = ", ".join(f"{name} {key}" for name, key in sorted(self.allowed)) or self.t(
            "permissions_none"
        )
        entries = [
            (self.t("permissions.mode"), self._mode_text()),
            (self.t("permissions.allowed"), allowed),
        ]
        if not argument:
            await self._sheet(self.t("permissions.title"), [("", [("", entries)])])

    async def _yolo_command(self) -> None:
        self._approval_mode = "ask" if self.yolo else "yolo"
        await self._note(self.t("yolo_on" if self.yolo else "yolo_off"))
        self._refresh_chrome()

    @property
    def plan(self) -> bool:
        return self._approval_mode == "plan"

    @property
    def auto_edit(self) -> bool:
        return self._approval_mode == "auto"

    @property
    def yolo(self) -> bool:
        return self._approval_mode == "yolo"

    def _mode_text(self) -> str:
        return self.t(f"mode.{self._approval_mode}")

    def _safety_text(self) -> str:
        if self.auto_edit:
            return self.t("info.auto_edit")
        if self.plan:
            return self.t("plan_on")
        return self.t("info.runs_free" if self.yolo else "info.asks_first")

    def _draft_path(self) -> Path:
        return self._session_store().with_name("code_draft")

    def _restore_draft(self) -> None:
        path = self._draft_path()
        if path.is_file() and not self.query_one(Composer).text:
            self._set_input(path.read_text(encoding="utf-8"))
            path.unlink(missing_ok=True)

    async def _plan_command(self) -> None:
        self._approval_mode = "ask" if self.plan else "plan"
        await self._note(self.t("plan_on" if self.plan else "plan_off"), kind="ok")
        self._refresh_chrome()

    async def _trust_command(self) -> None:
        from octop.code.trust import remember_trust

        if self.ctx.trusted:
            await self._note(self.t("trust_already"))
            return
        if self.ctx.services is None or self.ctx.user_id is None:
            await self._note(self.t("trust_skipped"))
            return
        self.ctx.trusted = True
        from octop.code.agent import build_coding_agent
        from octop.infra.errors import OctopError

        try:
            agent = build_coding_agent(
                self.ctx.services,
                agent_id=self.ctx.agent_id,
                user_id=self.ctx.user_id,
                project=self.ctx.project,
                shell=self.ctx.shell,
                trust_project=True,
                extra_dirs=self.ctx.extra_dirs,
            )
        except OctopError as exc:
            self.ctx.trusted = False
            await self._note(self.t("error", message=str(exc)), classes="error")
            return
        previous = self.ctx.agent
        self.ctx.agent = agent
        await previous.aclose()
        await self._reload_skills()
        remember_trust(self.ctx.home, self.ctx.project)
        await self._note(self.t("trust_on"), kind="ok")

    async def _memory_command(self, query: str) -> None:
        memory = getattr(self.ctx.agent, "memory", None)
        if memory is None:
            await self._note(self.t("memory_off"))
            return
        if not query:
            await self._note(self.t("memory_on"))
            return
        search = getattr(memory, "search", None) or getattr(memory, "asearch", None)
        if search is None:
            await self._note(self.t("memory_on"))
            return
        found = search(query)
        if asyncio.iscoroutine(found):
            found = await found
        lines = [str(item) for item in (found or [])][:20]
        await self._note("\n".join(lines) if lines else self.t("memory_empty"))

    def _reasoning(self) -> dict[str, Any] | None:
        if not self.effort or self.ctx.services is None:
            return None
        from octop.code.effort import reasoning_overrides

        return reasoning_overrides(self.ctx.services, self._model_name(), self.effort)

    async def _effort_command(self, wanted: str) -> None:
        from octop.code.effort import capability_for, effort_choices

        if self.ctx.services is None:
            await self._note(self.t("effort_unavailable"))
            return
        choices = effort_choices(capability_for(self.ctx.services, self._model_name()))
        if not choices:
            await self._note(self.t("effort_unavailable"))
            return
        if wanted:
            if wanted not in choices:
                await self._note(self.t("effort_unknown", effort=wanted))
                return
            await self._set_effort(wanted)
            return
        current = self.effort or "auto"
        self._show_menu(
            _Menu("effort", choices),
            self._choices(
                [
                    (choice, self.t("menu_current") if choice == current else "")
                    for choice in choices
                ]
            ),
            highlighted=choices.index(current) if current in choices else 0,
        )

    async def _set_effort(self, effort: str) -> None:
        self.effort = "" if effort == "auto" else effort
        self.ctx.effort = self.effort
        await self._note(self.t("effort_set", effort=effort), kind="ok")

    async def _rebuild(self) -> bool:
        if self.ctx.services is None or self.ctx.user_id is None:
            await self._note(self.t("trust_skipped"))
            return False
        from octop.code.agent import build_coding_agent
        from octop.infra.errors import OctopError

        try:
            agent = build_coding_agent(
                self.ctx.services,
                agent_id=self.ctx.agent_id,
                user_id=self.ctx.user_id,
                project=self.ctx.project,
                shell=self.ctx.shell,
                trust_project=self.ctx.trusted,
                extra_dirs=self.ctx.extra_dirs,
            )
        except OctopError as exc:
            await self._note(self.t("error", message=str(exc)), classes="error")
            return False
        previous = self.ctx.agent
        self.ctx.agent = agent
        await previous.aclose()
        await self._reload_skills()
        return True

    async def _add_dir_command(self, raw: str) -> None:
        if not raw:
            await self._note(self.t("add_dir_usage"))
            return
        path = Path(raw).expanduser()
        if not path.is_absolute():
            path = self.ctx.project / path
        path = path.resolve()
        if not path.is_dir():
            await self._note(self.t("add_dir_missing", path=str(path)))
            return
        if path == self.ctx.project.resolve() or path in self.ctx.extra_dirs:
            await self._note(self.t("add_dir_same"))
            return
        self.ctx.extra_dirs.append(path)
        if not await self._rebuild():
            self.ctx.extra_dirs.remove(path)
            return
        await self._note(self.t("add_dir_done", path=str(path)), kind="ok")

    async def _dirs_command(self) -> None:
        rows = [(self.t("status.directory"), str(self.ctx.project))]
        rows.extend((self.t("dirs_extra"), str(path)) for path in self.ctx.extra_dirs)
        await self._sheet(self.t("dirs_title"), [("", [("", rows)])])

    async def _login_command(self, argument: str) -> None:
        if self.ctx.services is None:
            await self._note(self.t("login_unavailable"))
            return
        if argument in {"", "list"}:
            rows = self.ctx.services.provider_repo.list_all()
            if not rows:
                await self._note(self.t("login_none"))
            else:
                lines = [
                    f"{row.name}  {row.kind}"
                    + ("" if row.api_key else f"  {self.t('login_no_key')}")
                    for row in rows
                ]
                await self._note("\n".join(lines))
            await self._note(self.t("login_usage"))
            return
        if argument != "add":
            await self._note(self.t("login_usage"))
            return
        self._login = {"step": "name"}
        await self._note(self.t("login_name"))

    def _close_key_field(self) -> None:
        field = self.query_one("#login-key", Input)
        field.value = ""
        field.display = False
        self._refresh_chrome()
        self.query_one(Composer).focus()

    async def on_input_submitted(self, event: Input.Submitted) -> None:
        if event.input.id == "login-key":
            self._close_key_field()
            await self._login_answer(event.value.strip())

    async def _login_answer(self, answer: str) -> None:
        pending = self._login
        if pending is None:
            return
        if not answer:
            self._login = None
            await self._note(self.t("login_cancelled"))
            return
        step = pending["step"]
        if step == "name":
            pending["name"] = answer
            pending["step"] = "kind"
            await self._note(self.t("login_kind"))
            return
        if step == "kind":
            from octop.infra.agents.providers.store import KIND_TO_PROTOCOL

            kind = answer.strip().lower()
            if kind not in KIND_TO_PROTOCOL:
                await self._note(self.t("login_kind"))
                return
            pending["kind"] = kind
            pending["step"] = "url"
            await self._note(self.t("login_url"))
            return
        if step == "url":
            pending["url"] = "" if answer == "-" else answer
            pending["step"] = "key"
            await self._note(self.t("login_key"))
            field = self.query_one("#login-key", Input)
            field.display = True
            field.focus()
            self._refresh_chrome()
            return
        if step == "key":
            pending["key"] = "" if answer == "-" else answer
            pending["step"] = "model"
            await self._note(self.t("login_model"))
            return
        pending["model"] = answer
        self._login = None
        await self._finish_login(pending)

    async def _finish_login(self, pending: dict[str, str]) -> None:
        import json

        services = self.ctx.services
        if services is None:
            return
        name = pending["name"]
        if services.provider_repo.get_by_name(name) is not None:
            await self._note(self.t("login_taken", name=name))
            return
        model_id = pending["model"]
        try:
            services.provider_repo.create(
                name=name,
                kind=pending["kind"],
                base_url=pending["url"] or None,
                api_key=pending["key"] or None,
                models_json=json.dumps([{"id": model_id, "name": model_id}]),
            )
        except Exception as exc:
            await self._note(self.t("error", message=str(exc)), classes="error")
            return
        active = services.settings_repo.get_active_model()
        if not active or not active[0]:
            services.settings_repo.set_active_model(name, model_id)
        if await self._rebuild():
            await self._note(self.t("login_done", name=name), kind="ok")

    async def _settings_command(self, argument: str) -> None:
        kind, _, value = argument.partition(" ")
        value = value.strip()
        if kind == "theme" and value:
            if value not in theme.CHOICES:
                await self._note(self.t("settings_usage"))
                return
            await self._set_theme(value)
            return
        if kind == "effort" and value:
            await self._effort_command(value)
            return
        if kind == "sandbox" and value:
            await self._sandbox_command(value)
            return
        if argument:
            await self._note(self.t("settings_usage"))
            return
        rows = [
            (self.t("status.model"), self._model_label()),
            (self.t("settings_theme"), self.host.theme_choice),
            (self.t("status.effort"), self.effort or self.t("effort_auto")),
            (
                self.t("status.sandbox"),
                self.t(
                    "sandbox_on" if getattr(self.ctx.shell, "sandbox", False) else "sandbox_off"
                ),
            ),
        ]
        if self.ctx.services is not None:
            names = ", ".join(row.name for row in self.ctx.services.provider_repo.list_all())
            rows.append((self.t("settings_providers"), names or self.t("login_none")))
        rows.append((self.t("help.command_list"), self.t("settings_usage")))
        await self._sheet(self.t("settings_title"), [("", [("", rows)])])

    async def _sandbox_command(self, argument: str) -> None:
        from octop.code.sandbox import jail_kind

        shell = self.ctx.shell
        if argument in {"", "status"}:
            on = bool(getattr(shell, "sandbox", False))
            await self._note(self.t("sandbox_on" if on else "sandbox_off"))
            return
        if argument not in {"on", "off"}:
            await self._note(self.t("sandbox_usage"))
            return
        if argument == "on" and not jail_kind():
            await self._note(self.t("sandbox_missing"))
            return
        shell.sandbox = argument == "on"
        await self._note(self.t("sandbox_on" if shell.sandbox else "sandbox_off"), kind="ok")

    async def _plugins_command(self) -> None:
        tools = getattr(self.ctx.agent.config, "tools", None) or []
        names = [
            str(getattr(tool, "name", ""))
            for tool in tools
            if str(getattr(tool, "name", "") or "")
            and not str(getattr(tool, "name", "")).startswith("lsp_")
        ]
        await self._note("\n".join(names) if names else self.t("plugins_none"))

    async def _lsp_command(self) -> None:
        from octop.code.lsp import installed_servers

        names = installed_servers()
        await self._note("\n".join(names) if names else self.t("lsp_none"))

    def _clear_suggestion(self) -> None:
        if not self._suggestion:
            return
        self._suggestion = ""
        self._suggest_gen += 1
        self.query_one(Composer).placeholder = self.t("placeholder")

    def _accept_suggestion(self) -> None:
        text = self._suggestion
        self._clear_suggestion()
        if text:
            self._set_input(text)

    def _offer_suggestion(self) -> None:
        from octop.code.settings import agent_settings

        settings = agent_settings(self.ctx.agent)
        if self.plan or (settings is not None and not settings.followup_suggestions):
            return
        if not self._last_user.strip() or not self._reply_text.strip():
            return
        self._suggest_gen += 1
        self.run_worker(
            self._load_suggestion(self._suggest_gen), group="suggest", exit_on_error=False
        )

    async def _load_suggestion(self, generation: int) -> None:
        from octop.code.suggest import suggest_reply

        text = await suggest_reply(
            self.ctx.agent,
            self._last_user,
            self._reply_text,
            model_ref=self.model,
        )
        composer = self.query_one(Composer)
        if text and generation == self._suggest_gen and not composer.text:
            self._suggestion = text
            composer.placeholder = text

    async def _mcp_command(self) -> None:
        configs = getattr(self.ctx.agent.config, "mcp_server_configs", None) or {}
        if not configs:
            await self._note(self.t("mcp_none"))
            return
        lines = []
        for name, spec in configs.items():
            transport = spec.get("transport", "") if isinstance(spec, dict) else ""
            lines.append(f"{name}  {transport}".rstrip())
        await self._note("\n".join(lines))

    async def _hooks_command(self) -> None:
        from octop.code.settings import agent_settings

        settings = agent_settings(self.ctx.agent)
        hooks = getattr(settings, "hooks", None) or {}
        if settings is not None and settings.disable_all_hooks:
            await self._note(self.t("hooks_off"))
            return
        if not hooks:
            await self._note(self.t("hooks_none"))
            return
        lines = []
        for event, groups in hooks.items():
            count = sum(
                len(group.get("hooks") or []) for group in groups if isinstance(group, dict)
            )
            lines.append(f"{event}  {count}")
        await self._note("\n".join(lines))

    async def _rename_command(self, title: str) -> None:
        if not title or not self.used_thread:
            await self._note(self.t("rename_usage"))
            return
        if rename_session(self._session_store(), self.ctx.project, self.used_thread, title):
            self.host.reload_index()
            await self._note(self.t("renamed", title=title), kind="ok")
        else:
            await self._note(self.t("rename_usage"))

    async def _delete_command(self) -> None:
        if not self.used_thread:
            await self._note(self.t("delete_empty"))
            return
        delete_session(self._session_store(), self.ctx.project, self.used_thread)
        self.thread_id = new_thread_id()
        self.used_thread = ""
        self.allowed.clear()
        self._approval_mode = "ask"
        self._shell_context.clear()
        self._tokens = [0, 0]
        self.ctx_percent = 0
        self._cost = None
        self.host.reload_index()
        await self._show_splash()
        await self._note(self.t("deleted"), kind="ok")

    async def _export_command(self, argument: str) -> None:
        if not self.used_thread:
            await self._note(self.t("export_empty"))
            return
        target = Path(argument) if argument else self.ctx.project / ".octop" / "export.md"
        if not target.is_absolute():
            target = self.ctx.project / target
        resolved = target.resolve()
        if (
            self.ctx.project.resolve() not in resolved.parents
            and resolved != self.ctx.project.resolve()
        ):
            await self._note(self.t("export_outside"))
            return
        try:
            history = await self.ctx.agent.aget_history(self.used_thread, limit=400)
        except TypeError:
            history = await self.ctx.agent.aget_history(self.used_thread)
        lines = []
        for message in history:
            text = printable(message_text(message)).strip()
            if not text:
                continue
            role = {"human": "User", "ai": "Assistant"}.get(message.type, message.type)
            lines.append(f"## {role}\n\n{text}\n")
        resolved.parent.mkdir(parents=True, exist_ok=True)
        resolved.write_text("\n".join(lines), encoding="utf-8")
        await self._note(self.t("exported", path=str(resolved)), kind="ok")

    async def _copy_command(self) -> None:
        replies = list(self.query(Reply))
        text = replies[-1].source.strip() if replies else ""
        if not text:
            await self._note(self.t("copy_empty"))
            return
        self.host.copy_to_clipboard(text)
        await self._note(self.t("copied"), kind="ok")

    async def _replay(self, thread_id: str) -> None:
        """Show the last few exchanges of a saved thread."""
        try:
            history = await self.ctx.agent.aget_history(thread_id, limit=400)
        except TypeError:
            history = await self.ctx.agent.aget_history(thread_id)
        self._cost = None
        self.ctx_percent = 0
        self._tokens = [0, 0]
        await self._clear_log()
        if usage := context_usage_from_messages(history):
            self.context_usage(usage.used_tokens, usage.max_tokens)
        await self._note(self.t("resumed", count=len(history)))
        asked = [i for i, message in enumerate(history) if message.type == "human"]
        for message in history[asked[-12:][0] if asked else 0 :]:
            content = printable(message_text(message)).strip()
            if message.type == "human" and (content or human_images(message)):
                pictures = [
                    (f"image {index}", data) for index, data in enumerate(human_images(message), 1)
                ]
                await self._add(UserMessage(content[:2000], pictures))
            elif message.type == "ai":
                if content:
                    reply = Reply()
                    await self._add(reply)
                    await reply.write(content)
                    await reply.finish()
                for call in message.tool_calls:
                    await self.tool_start(str(call["id"]), call["name"], call["args"])
            elif message.type == "tool":
                failed = getattr(message, "status", "success") == "error"
                picture = None if failed else image_bytes(message)
                await self.tool_done(
                    message.tool_call_id,
                    "" if picture else content,
                    failed=failed,
                    timed=False,
                    image=picture,
                )
        for task in self._subtasks:
            if task.ended is None:
                task.ended, task.timed = task.started, False
        for block in self._tools.values():
            block.interrupt()
        self._tools.clear()
        self._changed.clear()

    # ----- keys -----

    def action_escape(self) -> None:
        if self._login:
            self._login = None
            self._set_input("")
            self._close_key_field()
            self.run_worker(self._note(self.t("login_cancelled")))
            return
        if self._sub_screen is not None:
            self._sub_screen.dismiss()
            return
        approval = self.query_one(Approval)
        if approval.waiting:
            if not approval.back():
                approval.answer("no")
        elif self._menu:
            self._close_menu()
        elif self._queue_edit is not None:
            self._queue_edit = None
            self._set_input("")
            self.run_worker(self._advance_queue())
        elif self._sub_at is not None:
            self._sub_at = None
        elif self.running:
            self._interrupt()
        else:
            self._set_input("")
        self._refresh_chrome()

    def _interrupt(self) -> None:
        self.interrupted = True
        self.ctx.agent.cancel(self.thread_id)
        self.ctx.shell.kill_running()

    async def action_ctrl_c(self) -> None:
        if selected := self.screen.get_selected_text():
            self.host.copy_to_clipboard(selected)
            self.screen.clear_selection()
        elif self.query_one(Approval).waiting or self._menu or self._login:
            self.action_escape()
        elif self.running:
            self._interrupt()
        elif self.query_one(Composer).text:
            self._set_input("")
        elif self._exit_armed > time.monotonic():
            await self._quit()
        else:
            self._exit_armed = time.monotonic() + 2
            self._refresh_chrome()

    async def action_eof(self) -> None:
        if self.query_one(Composer).text or self.running or self.query_one(Approval).waiting:
            raise SkipAction()
        await self._quit()

    def action_expand(self) -> None:
        groups = [group for group in self.query(ProcessGroup) if len(group.steps) > 1]
        blocks = [block for block in self.query(ToolBlock) if block.expandable]
        thoughts = [thought for thought in self.query(Thought) if not thought.live]
        items: list[ProcessGroup | ToolBlock | Thought] = [*groups, *blocks, *thoughts]
        opened = not any(item.open for item in items)
        for item in items:
            item.show(opened)

    def action_mode(self) -> None:
        if self.query_one(Approval).waiting or self._login or (self.running and self.plan):
            return
        self._approval_mode = "auto" if self._approval_mode == "ask" else "ask"
        for splash in self.query(Splash):
            splash.query_one("#info", Static).update(
                Text.assemble((self.t("info.safety"), "dim"), "  ", self._safety_text())
            )
        self._refresh_chrome()

    def _page_target(self) -> VerticalScroll:
        if self.query_one(Approval).waiting:
            return self.query_one("#approval-scroll", VerticalScroll)
        return self.log_view

    def action_page_up(self) -> None:
        self._page_target().scroll_page_up(animate=False)

    def action_page_down(self) -> None:
        self._page_target().scroll_page_down(animate=False)

    def action_stash(self) -> None:
        if self._login or self.query_one(Approval).waiting:
            return
        composer = self.query_one(Composer)
        path = self._draft_path()
        if composer.text.strip():
            path.write_text(composer.text, encoding="utf-8")
            self._set_input("")
            self.run_worker(self._note(self.t("stashed"), kind="ok"), exit_on_error=False)
        elif path.is_file():
            self._set_input(path.read_text(encoding="utf-8"))
            path.unlink(missing_ok=True)
        self._refresh_chrome()

    async def action_editor(self) -> None:
        if self._login or self.query_one(Approval).waiting:
            return
        import os
        import shlex
        import subprocess
        import tempfile

        editor = os.environ.get("VISUAL") or os.environ.get("EDITOR")
        if not editor:
            await self._note(self.t("editor_missing"))
            return
        composer = self.query_one(Composer)
        with tempfile.NamedTemporaryFile(
            "w", suffix=".md", delete=False, encoding="utf-8"
        ) as handle:
            handle.write(composer.text)
            path = handle.name
        try:
            with self.host.suspend():
                subprocess.run([*shlex.split(editor), path], check=False)
            self._set_input(Path(path).read_text(encoding="utf-8"))
        finally:
            Path(path).unlink(missing_ok=True)
        self._refresh_chrome()

    def _place_images(self) -> None:
        """Draw inline images after Textual paints, clipped to the transcript."""
        driver = self.host._driver
        if driver is None:
            return
        log = self.query_one("#log").scrollable_content_region
        visible: dict[int, tuple[int, int, int, int, tuple[int, int, int, int] | None, bytes]] = {}
        for widget, items, clip in self._image_widgets():
            region = widget.content_region
            for index, (row, indent, cols, rows, png, width, height) in enumerate(items):
                image_id = self._image_id(widget, index)
                top = region.y + row
                left = region.x + indent
                if clip:
                    clip_top = max(top, log.y)
                    clip_bottom = min(top + rows, log.y + log.height)
                    if clip_bottom <= clip_top or left >= log.x + log.width:
                        continue
                else:
                    clip_top = top
                    clip_bottom = top + rows
                shown_rows = clip_bottom - clip_top
                source = None
                if shown_rows != rows or clip_top != top:
                    src_y = round((clip_top - top) / rows * height)
                    src_h = max(1, round(shown_rows / rows * height))
                    source = (0, src_y, width, src_h)
                visible[image_id] = (left, clip_top, cols, shown_rows, source, png)
                if self._graphics.get(image_id) != png:
                    driver.write(
                        kitty_transmit(image_id, png) if graphics_protocol() == "kitty" else ""
                    )
                    self._graphics[image_id] = png
        gone = [image_id for image_id in self._graphics if image_id not in visible]
        chunks = ["\x1b7"]
        if graphics_protocol() == "kitty":
            chunks.extend(kitty_delete(image_id) for image_id in gone)
        for image_id in gone:
            self._graphics.pop(image_id, None)
            self._graphic_at.pop(image_id, None)
        for image_id, placed in visible.items():
            left, top, cols, rows, source, png = placed
            moved = self._graphic_at.get(image_id) != placed
            if graphics_protocol() == "kitty" and moved and image_id in self._graphic_at:
                chunks.append(kitty_unplace(image_id))
            if graphics_protocol() != "kitty" and not moved:
                continue
            chunks.append(f"\x1b[{top + 1};{left + 1}H")
            if graphics_protocol() == "kitty":
                chunks.append(kitty_place(image_id, columns=cols, rows=rows, source=source))
            else:
                chunks.append(iterm_image(self._graphics[image_id], columns=cols, rows=rows))
            self._graphic_at[image_id] = placed
        chunks.append("\x1b8")
        driver.write("".join(chunks))
        driver.flush()

    def _image_widgets(
        self,
    ) -> list[tuple[Any, list[tuple[int, int, int, int, bytes, int, int]], bool]]:
        found: list[tuple[Any, list[tuple[int, int, int, int, bytes, int, int]], bool]] = []
        for message in self.query(UserMessage):
            if message.placements:
                found.append((message, message.placements, True))
        for block in self.query(ToolBlock):
            if block.placement is not None and block.display:
                found.append((block, [block.placement], True))
        return found

    def _image_id(self, widget: Any, index: int) -> int:
        ids = getattr(widget, "_graphic_ids", None)
        if ids is None:
            ids = {}
            widget._graphic_ids = ids
        if index not in ids:
            ids[index] = next_image_id()
        image_id = ids[index]
        assert isinstance(image_id, int)
        return image_id

    def _drop_images(self) -> None:
        driver = self.host._driver
        if driver is None or graphics_protocol() != "kitty" or not self._graphics:
            self._graphics.clear()
            self._graphic_at.clear()
            return
        driver.write("".join(kitty_delete(image_id) for image_id in self._graphics))
        driver.flush()
        self._graphics.clear()
        self._graphic_at.clear()

    async def _quit(self) -> None:
        busy = [
            pane for pane in self.host.panes if pane.running or pane.query_one(Approval).waiting
        ]
        if busy and self.host.quit_until < time.monotonic():
            self.host.quit_until = time.monotonic() + 5
            self.host.notify(self.t("sidebar.quit", count=len(busy)), severity="warning")
            return
        for pane in busy:
            pane._interrupt()
        self._drop_images()
        self.host.exit(self.used_thread)
