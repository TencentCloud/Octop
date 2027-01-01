"""Per-thread HITL bypass chosen during chat (Codex-style allow-all / allow-tool).

Does not change the global SecurityPolicy. ``ask_user_question`` is never skipped.
"""

from __future__ import annotations

import json
import threading
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar, Token
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Literal

import octop_harness.security.tool_guard as _tool_guard

if TYPE_CHECKING:
    from octop.infra.db.repos.threads import ThreadRepo

HitlSessionMode = Literal["ask", "allow_all", "allow_tools", "smart"]

_ASK_USER_TOOL_NAME = "ask_user_question"
# Tools that only read. Smart approval lets these run without a card; every
# other tool still asks unless it is a plainly read-only shell command.
_READONLY_TOOLS = frozenset({"ls", "read_file", "glob", "grep"})
_SHELL_TOOLS = frozenset({"bash", "execute"})

# The classifier ships in a newer harness. A released wheel still imports;
# smart mode then keeps asking before shell tools.
_readonly_shell = getattr(_tool_guard, "is_readonly_shell_command", None)


def is_readonly_shell_command(command: object) -> bool:
    if not callable(_readonly_shell):
        return False
    return bool(_readonly_shell(command))


_MAX_TOOLS = 64
_MAX_TOOL_NAME = 128
_CURRENT_HITL_THREAD: ContextVar[str | None] = ContextVar(
    "octop_hitl_thread",
    default=None,
)


def _normalize_tools(raw: object) -> tuple[str, ...]:
    if not isinstance(raw, list):
        return ()
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, str):
            continue
        name = item.strip()
        if not name or name == _ASK_USER_TOOL_NAME or len(name) > _MAX_TOOL_NAME or name in seen:
            continue
        seen.add(name)
        out.append(name)
        if len(out) >= _MAX_TOOLS:
            break
    return tuple(out)


@dataclass(frozen=True)
class HitlSessionPolicy:
    """Sticky approval bypass for one conversation thread."""

    mode: HitlSessionMode = "ask"
    tools: tuple[str, ...] = ()

    def allows(self, tool_name: str, args: dict[str, Any] | None = None) -> bool:
        if not tool_name or tool_name == _ASK_USER_TOOL_NAME:
            return False
        if self.mode == "allow_all":
            return True
        if self.tools and tool_name in self.tools:
            return True
        if self.mode == "allow_tools":
            return False
        if self.mode == "smart":
            if tool_name in _READONLY_TOOLS:
                return True
            if tool_name in _SHELL_TOOLS and isinstance(args, dict):
                command = args.get("command") or args.get("cmd")
                return is_readonly_shell_command(command)
            return False
        return False

    def allows_action(self, action: dict[str, Any]) -> bool:
        """Smart/allow check for one HITL action request (name + args)."""
        name = action.get("name")
        if not isinstance(name, str):
            return False
        raw_args = action.get("args")
        return self.allows(name, raw_args if isinstance(raw_args, dict) else None)

    def with_tools(self, names: Iterable[str]) -> HitlSessionPolicy:
        extra = _normalize_tools(list(names))
        if self.mode == "allow_all":
            return self
        merged = _normalize_tools([*self.tools, *extra])
        if not merged:
            return HitlSessionPolicy(mode="smart") if self.mode == "smart" else HitlSessionPolicy()
        if self.mode == "smart":
            return HitlSessionPolicy(mode="smart", tools=merged)
        return HitlSessionPolicy(mode="allow_tools", tools=merged)

    def without_tools(self, names: Iterable[str]) -> HitlSessionPolicy:
        if self.mode not in ("allow_tools", "smart"):
            return self
        drop = set(_normalize_tools(list(names)))
        kept = tuple(item for item in self.tools if item not in drop)
        if not kept:
            return HitlSessionPolicy(mode="smart") if self.mode == "smart" else HitlSessionPolicy()
        return HitlSessionPolicy(mode=self.mode, tools=kept)

    def to_dict(self) -> dict[str, Any]:
        if self.mode == "allow_all":
            return {"mode": "allow_all"}
        if self.mode == "smart":
            return {"mode": "smart", **({"tools": list(self.tools)} if self.tools else {})}
        if self.mode == "allow_tools" and self.tools:
            return {"mode": "allow_tools", "tools": list(self.tools)}
        return {"mode": "ask"}

    def to_json(self) -> str | None:
        # Ask is stored too. An empty column means the thread never chose, so a
        # managed expert can apply its own default on the next turn.
        return json.dumps(self.to_dict(), ensure_ascii=False)


def parse_hitl_session_policy(raw: object) -> HitlSessionPolicy:
    """Accept JSON text, a dict, or ``None``; invalid input becomes ask-every-time."""
    if raw is None:
        return HitlSessionPolicy()
    if isinstance(raw, HitlSessionPolicy):
        return raw
    parsed: object = raw
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return HitlSessionPolicy()
        try:
            parsed = json.loads(text)
        except (ValueError, TypeError):
            return HitlSessionPolicy()
    if not isinstance(parsed, dict):
        return HitlSessionPolicy()
    mode = parsed.get("mode")
    if mode == "allow_all":
        return HitlSessionPolicy(mode="allow_all")
    if mode == "smart":
        return HitlSessionPolicy(mode="smart", tools=_normalize_tools(parsed.get("tools")))
    if mode == "allow_tools":
        tools = _normalize_tools(parsed.get("tools"))
        if not tools:
            return HitlSessionPolicy()
        return HitlSessionPolicy(mode="allow_tools", tools=tools)
    return HitlSessionPolicy()


def _thread_id_from_mapping(raw: object) -> str | None:
    if not isinstance(raw, dict):
        return None
    direct = raw.get("thread_id")
    if isinstance(direct, str) and direct.strip():
        return direct.strip()
    cfg = raw.get("configurable")
    if isinstance(cfg, dict):
        nested = cfg.get("thread_id")
        if isinstance(nested, str) and nested.strip():
            return nested.strip()
    return None


def _args_from_interrupt(req: Any) -> dict[str, Any] | None:
    tool_call = getattr(req, "tool_call", None)
    if isinstance(tool_call, dict):
        raw = tool_call.get("args")
        if isinstance(raw, dict):
            return raw
    if isinstance(req, dict):
        raw = req.get("args")
        if isinstance(raw, dict):
            return raw
    return None


def thread_id_from_request(request: dict[str, Any]) -> str | None:
    """Read ``thread_id`` from a harness request dict."""
    return _thread_id_from_mapping(request)


def thread_id_from_interrupt_request(req: Any) -> str | None:
    """Resolve the conversation thread for a HITL ``when`` predicate.

    LangGraph evaluates ``when`` inside ``after_model``. That may run without
    :func:`hitl_thread_scope`, but the runnable config still carries
    ``configurable.thread_id``.
    """
    bound = current_hitl_thread_id()
    if bound:
        return bound
    runtime = getattr(req, "runtime", None)
    from_runtime = _thread_id_from_mapping(getattr(runtime, "config", None))
    if from_runtime:
        return from_runtime
    if isinstance(req, dict):
        from_req = _thread_id_from_mapping(req)
        if from_req:
            return from_req
    try:
        from langgraph.config import get_config
    except ImportError:
        return None
    try:
        return _thread_id_from_mapping(get_config())
    except RuntimeError:
        return None


@contextmanager
def hitl_thread_scope(thread_id: str | None) -> Iterator[None]:
    """Bind *thread_id* for interrupt ``when`` predicates."""
    incoming = (thread_id or "").strip() or None
    token: Token[str | None] = _CURRENT_HITL_THREAD.set(incoming)
    try:
        yield
    finally:
        _CURRENT_HITL_THREAD.reset(token)


def current_hitl_thread_id() -> str | None:
    """Thread id bound by :func:`hitl_thread_scope`, or ``None`` if unset."""
    return _CURRENT_HITL_THREAD.get()


@contextmanager
def ephemeral_hitl_policy(
    store: HitlSessionPolicyStore | None,
    thread_id: str | None,
    policy: HitlSessionPolicy | object,
) -> Iterator[None]:
    """Apply *policy* for one run without writing ``threads.hitl_policy``.

    A real :meth:`HitlSessionPolicyStore.set` that lands during the run is kept.
    """
    tid = (thread_id or "").strip()
    if store is None or not tid:
        yield
        return
    saved = store.begin_ephemeral(tid, policy)
    try:
        yield
    finally:
        store.end_ephemeral(tid, saved)


class HitlSessionPolicyStore:
    """Thread bypass policy backed by ``threads.hitl_policy`` with ephemeral run overrides."""

    def __init__(self, threads_repo: ThreadRepo | None = None) -> None:
        self._repo = threads_repo
        # Guards ``_cache`` / ``_ephemeral`` / ``_rev``. The store is reached
        # from asyncio request handlers and from harness worker threads
        # (``when`` predicates, approval callbacks), so the read-modify-write
        # sequences below can interleave on plain dicts; ``compare_set`` in
        # particular must not race a concurrent ``set``.
        self._lock = threading.Lock()
        self._cache: dict[str, HitlSessionPolicy] = {}
        self._ephemeral: dict[str, HitlSessionPolicy] = {}
        self._rev: dict[str, int] = {}

    def replace_repo(self, threads_repo: ThreadRepo | None) -> None:
        with self._lock:
            self._repo = threads_repo
            self._cache.clear()
            self._ephemeral.clear()
            self._rev.clear()

    def get(self, thread_id: str) -> HitlSessionPolicy:
        tid = (thread_id or "").strip()
        if not tid:
            return HitlSessionPolicy()
        with self._lock:
            overlay = self._ephemeral.get(tid)
            if overlay is not None:
                return overlay
        # ``_explicit`` may read the thread row; keep that I/O out of the lock.
        saved = self._explicit(tid)
        if saved is not None:
            with self._lock:
                self._cache[tid] = saved
            return saved
        return self._inherited(tid)

    def set(self, thread_id: str, policy: HitlSessionPolicy | object) -> HitlSessionPolicy:
        tid = (thread_id or "").strip()
        resolved = parse_hitl_session_policy(policy)
        if not tid:
            return resolved
        with self._lock:
            self._apply_locked(tid, resolved)
        repo = self._repo
        if repo is not None:
            repo.update_composer(tid, hitl_policy=resolved.to_json())
        return resolved

    def _apply_locked(self, tid: str, resolved: HitlSessionPolicy) -> None:
        """Record an explicit choice. The caller holds ``self._lock``."""
        self._ephemeral.pop(tid, None)
        self._cache[tid] = resolved
        self._rev[tid] = self._rev.get(tid, 0) + 1

    def has_saved_policy(self, thread_id: str) -> bool:
        """Whether this thread carries a choice of its own, not an inherited one."""
        tid = (thread_id or "").strip()
        return bool(tid) and self._explicit(tid) is not None

    def revision(self, thread_id: str) -> int:
        with self._lock:
            return self._rev.get((thread_id or "").strip(), 0)

    def compare_set(
        self,
        thread_id: str,
        policy: HitlSessionPolicy | object,
        expected_revision: int,
    ) -> bool:
        """Write *policy* only when no later ``set`` has moved *thread_id*.

        The revision check and the write happen under one lock hold, so a
        ``set`` that lands in between moves the revision and makes this
        return ``False`` instead of silently overwriting the newer choice.
        """
        tid = (thread_id or "").strip()
        resolved = parse_hitl_session_policy(policy)
        if not tid:
            return False
        with self._lock:
            if self._rev.get(tid, 0) != expected_revision:
                return False
            self._apply_locked(tid, resolved)
        repo = self._repo
        if repo is not None:
            repo.update_composer(tid, hitl_policy=resolved.to_json())
        return True

    def begin_ephemeral(
        self, thread_id: str, policy: HitlSessionPolicy | object
    ) -> tuple[bool, HitlSessionPolicy | None, int]:
        """Overlay *policy* for one run without writing ``threads.hitl_policy``."""
        tid = (thread_id or "").strip()
        parsed = parse_hitl_session_policy(policy)
        with self._lock:
            had = tid in self._ephemeral
            previous = self._ephemeral.get(tid)
            revision = self._rev.get(tid, 0)
            self._ephemeral[tid] = parsed
            self._cache[tid] = parsed
            return had, previous, revision

    def end_ephemeral(
        self, thread_id: str, saved: tuple[bool, HitlSessionPolicy | None, int]
    ) -> None:
        """Undo :meth:`begin_ephemeral` unless a real ``set`` has since landed."""
        tid = (thread_id or "").strip()
        had, previous, revision = saved
        with self._lock:
            if self._rev.get(tid, 0) == revision:
                if had and previous is not None:
                    self._ephemeral[tid] = previous
                    self._cache[tid] = previous
                else:
                    self._ephemeral.pop(tid, None)
                    self._cache.pop(tid, None)
            else:
                self._ephemeral.pop(tid, None)

    def reset_bypass(self, thread_id: str) -> None:
        """Restore ask-every-time for one conversation and its loaded member threads."""
        tid = (thread_id or "").strip()
        if not tid:
            return
        self.set(tid, {"mode": "ask"})
        prefix = f"{tid}~"
        with self._lock:
            members = [key for key in self._cache if key.startswith(prefix)]
        for key in members:
            self.set(key, {"mode": "ask"})

    def allows(self, thread_id: str, tool_name: str, args: dict[str, Any] | None = None) -> bool:
        return self.get(thread_id).allows(tool_name, args)

    def allows_action(self, thread_id: str, action: dict[str, Any]) -> bool:
        return self.get(thread_id).allows_action(action)

    def allows_current(self, tool_name: str) -> bool:
        tid = current_hitl_thread_id()
        if not tid:
            return False
        return self.allows(tid, tool_name)

    def allows_interrupt(self, tool_name: str, req: Any = None) -> bool:
        tid = thread_id_from_interrupt_request(req)
        if not tid:
            return False
        return self.allows(tid, tool_name, _args_from_interrupt(req))

    def _explicit(self, thread_id: str) -> HitlSessionPolicy | None:
        """Return a choice saved on this thread.

        ``None`` means the thread has not chosen. An explicit ``ask`` is stored
        and does not count as missing.
        """
        if self._repo is None:
            with self._lock:
                return self._cache.get(thread_id)
        row = self._repo.get(thread_id)
        raw = getattr(row, "hitl_policy", None) if row is not None else None
        if not isinstance(raw, str) or not raw.strip():
            return None
        return parse_hitl_session_policy(raw)

    def _inherited(self, thread_id: str) -> HitlSessionPolicy:
        """Use the team room policy for a member thread that never chose.

        The room row stays the only saved choice. Member rows are not updated,
        so clearing the room applies to the next member tool immediately.
        """
        room, sep, member = thread_id.partition("~")
        if not sep or not room or not member:
            return HitlSessionPolicy()
        return self.get(room)


def apply_session_bypass(
    interrupt_on: dict[str, Any] | None,
    store: HitlSessionPolicyStore | None,
) -> dict[str, Any] | None:
    """Wrap HITL ``when`` predicates so a thread bypass can skip the interrupt."""
    if not interrupt_on or store is None:
        return interrupt_on
    out: dict[str, Any] = {}
    for name, cfg in interrupt_on.items():
        if name == _ASK_USER_TOOL_NAME:
            out[name] = cfg
            continue
        entry = dict(cfg) if isinstance(cfg, dict) else {}
        original_when = entry.get("when")

        def _when(
            req: Any,
            *,
            _tool: str = name,
            _orig: Any = original_when,
        ) -> bool:
            if store.allows_interrupt(_tool, req):
                return False
            if _orig is None:
                return True
            return bool(_orig(req))

        entry["when"] = _when
        out[name] = entry
    return out


__all__ = [
    "HitlSessionMode",
    "HitlSessionPolicy",
    "HitlSessionPolicyStore",
    "apply_session_bypass",
    "current_hitl_thread_id",
    "ephemeral_hitl_policy",
    "hitl_thread_scope",
    "parse_hitl_session_policy",
    "thread_id_from_interrupt_request",
    "thread_id_from_request",
]
