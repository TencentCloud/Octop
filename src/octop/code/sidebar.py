"""Project navigation for the local Code workspace."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, cast

from rich.text import Text
from textual import events
from textual.app import ComposeResult
from textual.binding import Binding
from textual.containers import Vertical
from textual.widgets import Input, OptionList, Static
from textual.widgets.option_list import Option

from octop.code import theme
from octop.code.session import rename_session
from octop.infra.utils.json_file import JsonFileCorruptError, read_json_object, write_json_atomic

if TYPE_CHECKING:
    from octop.code.app import CodeApp

Key = tuple[Path, str, str]


@dataclass(frozen=True)
class Entry:
    key: Key
    title: str
    expert: str
    store: Path
    at: int = 0
    state: str = ""
    detail: str = ""


class Sidebar(Vertical):
    DEFAULT_CSS = """
    Sidebar {
        display: none; width: 25%; min-width: 28; max-width: 34; height: 1fr;
        background: $background; border-right: solid $panel; padding: 0 1;
    }
    Sidebar.floating { position: absolute; layer: drawer; width: 34; height: 100%; }
    #session-heading { height: auto; margin-top: 1; }
    #session-list { height: 1fr; margin: 1 0; padding: 0; border: none;
        background: transparent; scrollbar-size-vertical: 1; }
    #session-list > .option-list--option { padding: 0; }
    #session-list > .option-list--option-highlighted { background: $user-band; text-style: bold; }
    #session-edit { display: none; height: 1; padding: 0; border: none; background: $user-band; }
    #session-keys { height: auto; color: $text-muted; margin-bottom: 1; }
    """
    BINDINGS = [
        Binding("escape", "back", priority=True, show=False),
        Binding("n", "new_session", priority=True, show=False),
    ]

    def __init__(self, home: Path) -> None:
        super().__init__()
        self.path = home / "code_sidebar.json"
        try:
            pref = (read_json_object(self.path) or {}).get("open")
        except JsonFileCorruptError:
            pref = None
        self.preference = pref if isinstance(pref, bool) else None
        self.all_projects = False
        self.folded: set[Path] = set()
        self.items: list[Key | Path | None] = []
        self.pending_only = False
        self.mode = ""
        self.target: Entry | None = None
        self.options = OptionList(id="session-list")
        self.editor = Input(id="session-edit")

    @property
    def host(self) -> CodeApp:
        return cast("CodeApp", self.app)

    def t(self, name: str, **values: object) -> str:
        return self.host.session.t(f"sidebar.{name}", **values)

    def compose(self) -> ComposeResult:
        yield Static(id="session-heading")
        yield self.editor
        yield self.options
        yield Static(id="session-keys")

    def _default_open(self) -> bool:
        if self.preference is not None:
            return self.preference
        return (
            self.host.size.width >= 120
            and sum(key[0] == self.host.ctx.project for key in self.host.entries) > 1
        )

    def layout_for_width(self) -> None:
        narrow = self.host.size.width < 90
        if narrow != self.has_class("floating"):
            self.set_class(narrow, "floating")
            if narrow:
                self.dismiss()
        if not narrow and not self.has_focus_within and not self.mode:
            self.display = self._default_open()
        self.draw()

    def toggle(self, *, opening: bool = False) -> None:
        if not self.has_class("floating"):
            self.preference = opening
            write_json_atomic(self.path, {"open": opening})
        if opening:
            self.show()
        else:
            self.display = False
            self.dismiss()

    def show(self, *, search: bool = False) -> None:
        self.display = True
        self.host._draw_alert()
        if self.has_class("floating"):
            self.host.session._drop_images()
        self.reset()
        self.folded.discard(self.host.ctx.project)
        self.draw(current=True)
        if search:
            self.edit("search")
        else:
            self.options.focus()

    def dismiss(self) -> None:
        if self.has_class("floating") or not self._default_open():
            self.display = False
        self.reset()
        self.all_projects = False
        self.host._draw_alert()
        self.host.focus_session()
        self.draw(current=True)

    def reset(self) -> None:
        self.mode = ""
        self.target = None
        self.pending_only = False
        self.editor.display = False
        self.editor.value = ""

    @property
    def selected(self) -> Key | Path | None:
        index = self.options.highlighted
        return self.items[index] if index is not None and index < len(self.items) else None

    def _shortcuts(self) -> Text:
        # Align keys and labels independently in terminal cells, including CJK labels.
        p = theme.current
        rows = []
        for key, label, other, action in (
            ("Ctrl+R", "find", "n", "create"),
            ("r", "edit", "d", "remove"),
            ("!", "filter", "Esc", "back"),
        ):
            line = Text()
            line.append(f"{key:<6} ", style=f"bold {p.text}")
            line.append(self.t(label), style=p.dim)
            line.pad_right(max(1, 15 - line.cell_len))
            line.append(f"{other:<3} ", style=f"bold {p.text}")
            line.append(self.t(action), style=p.dim)
            rows.append(line)
        return Text("\n").join(rows)

    def _heading(self, all_projects: bool, running: int, waiting: int) -> Text:
        p = theme.current
        width = self.content_size.width
        heading = Text(self.t("title"), style="bold")
        heading.pad_right(max(1, width - heading.cell_len - 6))
        heading.append("Ctrl+B\n", style=p.dim)
        heading.append("← ", style=p.dim)
        for active, name in ((not all_projects, "current"), (all_projects, "all")):
            label = Text(" " + self.t(name) + " ")
            label.align("center", max(1, (width - 4) // 2))
            label.stylize(p.selected if active else p.dim)
            heading.append_text(label)
        heading.append(" →", style=p.dim)
        if running or waiting:
            heading.append(
                "\n" + self.t("counts", running=running, waiting=waiting),
                style=p.warn if waiting else p.dim,
            )
        return heading

    def draw(self, *, current: bool = False) -> None:
        if not self.display or not self.is_mounted:
            return
        p = theme.current
        active = self.host.session.key
        selected = active if current or not self.has_focus_within else self.selected
        entries = self.host.entries
        waiting = sum(item.state == "waiting" for item in entries.values())
        running = sum(item.state == "running" for item in entries.values())
        groups: dict[Path, list[Entry]] = {}
        query = self.editor.value.casefold().strip() if self.mode == "search" else ""
        across = self.all_projects or self.pending_only or bool(query)
        self.query_one("#session-heading", Static).update(self._heading(across, running, waiting))
        for item in entries.values():
            project, agent, thread = item.key
            if not across and project != active[0]:
                continue
            if self.pending_only and item.state != "waiting":
                continue
            if (
                query
                and query not in f"{project} {agent} {thread} {item.expert} {item.title}".casefold()
            ):
                continue
            groups.setdefault(project, []).append(item)
        rows: list[Option] = []
        self.items = []
        width = max(20, self.content_size.width - 1)

        def add(key: Key | Path | None, line: Text, detail: Text | None = None) -> None:
            line.truncate(width, overflow="ellipsis")
            if detail:
                detail.truncate(width, overflow="ellipsis")
                line.append("\n").append_text(detail)
            self.items.append(key)
            rows.append(Option(line))

        if not (query or self.pending_only):
            add(None, Text("+ " + self.t("new"), style=f"bold {p.accent}"))
        for project, group in groups.items():
            folded = project in self.folded and not (query or self.pending_only)
            path = str(project)
            if project.is_relative_to(Path.home()):
                path = (
                    "~" if project == Path.home() else "~/" + str(project.relative_to(Path.home()))
                )
            if Text(path).cell_len > width - 7:
                tail = Text(path[::-1])
                tail.truncate(width - 8)
                path = "…" + tail.plain[::-1]
            add(project, Text(("▸ " if folded else "▾ ") + path + f"  {len(group)}", style=p.dim))
            if folded:
                continue
            multiple_experts = len({row.key[1] for row in group}) > 1
            for item in group:
                color = {
                    "waiting": p.warn,
                    "running": p.accent,
                    "done": p.good,
                    "failed": p.bad,
                    "stopped": p.dim,
                }.get(item.state, p.dim)
                marker = {
                    "waiting": "!",
                    "running": "●",
                    "done": "✓",
                    "failed": "×",
                    "stopped": "■",
                }.get(item.state, "○")
                line = Text("› " if item.key == active else "  ", style=p.accent)
                line.append(marker + " ", style=color)
                line.append(
                    " ".join(item.title.split()),
                    style=f"bold {p.accent}" if item.key == active else p.text,
                )
                detail = None
                if item.detail or multiple_experts:
                    detail = Text("    ", style=p.dim)
                    if item.state:
                        detail.append(self.t(item.state) + " · ", style=color)
                    detail.append(" ".join((item.detail or item.expert).split()))
                add(item.key, line, detail)
        self.options.clear_options().add_options(rows)
        index = self.items.index(selected) if selected in self.items else 0
        if query or self.pending_only:
            index = (
                next((i for i, key in enumerate(self.items) if isinstance(key, tuple)), 0)
                if selected not in self.items
                else index
            )
        if rows:
            self.options.highlighted = index
            self.options.scroll_to_highlight()
        hint = self.mode or ("pending" if self.pending_only else "")
        if not rows:
            hint = "empty"
        self.query_one("#session-keys", Static).update(
            Text(self.t(hint)) if hint else self._shortcuts()
        )

    def set_scope(self, all_projects: bool) -> None:
        self.reset()
        self.all_projects = all_projects
        self.options.focus()
        self.draw(current=True)

    def on_click(self, event: events.Click) -> None:
        if event.widget is self.query_one("#session-heading"):
            if event.offset.y == 0:
                self.toggle()
            elif event.offset.y == 1:
                self.set_scope(event.offset.x >= self.content_size.width // 2)
            else:
                self.reset()
                self.pending_only = True
                self.options.focus()
                self.draw()

    def on_resize(self) -> None:
        self.draw()

    def edit(self, mode: str, target: Entry | None = None) -> None:
        self.mode, self.target = mode, target
        self.editor.display = mode != "delete"
        if self.editor.display:
            self.editor.placeholder = self.t(mode)
            self.editor.value = target.title if target else ""
            self.editor.focus()
        self.draw()

    def action_back(self) -> None:
        if self.mode in ("rename", "delete") or self.pending_only:
            self.reset()
            self.options.focus()
            self.draw(current=True)
        else:
            self.dismiss()

    def check_action(self, action: str, parameters: tuple[object, ...]) -> bool:
        return action != "new_session" or (self.options.has_focus and self.mode != "delete")

    async def action_new_session(self) -> None:
        # Finish switching before Textual routes the next keystroke.
        await self.host.open_session(None)

    async def on_key(self, event: events.Key) -> None:
        key = event.key
        if self.editor.has_focus:
            if self.mode == "search" and key in ("up", "down"):
                event.stop()
                event.prevent_default()
                self.options.focus()
            return
        if self.mode == "delete":
            if key == "y" and self.target and self.selected == self.target.key:
                await self.host.remove_session(self.target)
            self.action_back()
        elif key in ("left", "right"):
            self.set_scope(key == "right")
        elif key == "exclamation_mark":
            self.pending_only = not self.pending_only
            self.draw()
        elif key in ("r", "d") and isinstance(self.selected, tuple):
            item = self.host.entries.get(self.selected)
            if item and item.key in self.host.saved:
                self.edit("rename" if key == "r" else "delete", item)
        else:
            return
        event.stop()

    def on_input_changed(self, event: Input.Changed) -> None:
        if self.mode == "search":
            self.draw()

    async def on_input_submitted(self, event: Input.Submitted) -> None:
        if self.mode == "rename" and self.target:
            project, _, thread = self.target.key
            if rename_session(self.target.store, project, thread, event.value):
                self.host.reload_index()
                self.action_back()
        elif self.mode == "search" and isinstance(self.selected, tuple):
            await self.host.open_session(self.selected)

    async def on_option_list_option_selected(self, event: OptionList.OptionSelected) -> None:
        if self.mode in ("delete", "rename"):
            self.action_back()
            return
        key = self.items[event.option_index]
        if isinstance(key, Path):
            self.folded.symmetric_difference_update({key})
            self.draw()
        else:
            await self.host.open_session(key)
