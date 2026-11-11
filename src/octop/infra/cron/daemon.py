"""Supervised long-running scripts: process + queue + single-flight batching.

A supervisor task owns one child process. The child prints one JSON object per
line on stdout (same decision shape as a guard script, plus type/id). ``agent``
events queue up while a turn is running and are drained as one batch; ``skip``
is dropped immediately and ``notify`` is pushed without the model.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import signal
import time
from collections import OrderedDict, deque
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from octop.infra.cron.delivery import CronDeliveryCommand, CronDeliveryService
from octop.infra.cron.script import (
    GuardProtocolError,
    ScriptSpec,
    ScriptSpecError,
    parse_decision,
    resolve_script_path,
    script_argv,
    script_env,
)
from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)

_LOG_LEVELS = {
    "debug": logging.DEBUG,
    "info": logging.INFO,
    "warning": logging.WARNING,
    "error": logging.ERROR,
}

MAX_LINE_BYTES = 8 * 1024 * 1024
SEEN_LIMIT = 1000
STOP_GRACE_SECONDS = 5.0
MAX_PENDING_NOTIFY = 16
MAX_LOG_LINES = 100
MAX_LOG_CHARS = 300
EVENT_ID_RE = re.compile(r"[A-Za-z0-9._:@-]{1,64}")
# Parsing never sees a line larger than MAX_LINE_BYTES, so this is the real ceiling.
PARSE_HARD_CAP = MAX_LINE_BYTES
TRAILING_MARK = "\n…[truncated {n} chars]…\n"


class SupervisorSpecError(ValueError):
    """Invalid supervisor_spec."""


def _clamp_int(raw: Any, default: int, low: int, high: int, name: str) -> int:
    if raw is None:
        return default
    try:
        value = int(raw)
    except (TypeError, ValueError) as exc:
        raise SupervisorSpecError(f"{name} must be an integer") from exc
    if not low <= value <= high:
        raise SupervisorSpecError(f"{name} must be between {low} and {high}")
    return value


@dataclass(frozen=True)
class SupervisorSpec:
    """Runtime knobs for one supervised task (path/args/env come from script_spec)."""

    max_queue: int = 32
    max_queue_bytes: int = 32 * 1024 * 1024
    max_batch_events: int = 20
    max_batch_chars: int = 200_000
    max_event_chars: int = 200_000
    max_event_age_seconds: int = 600
    max_restarts: int = 10
    backoff_max: int = 60

    @classmethod
    def parse(cls, raw: Any) -> SupervisorSpec:
        if raw is None or raw == "":
            return cls()
        if isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except ValueError as exc:
                raise SupervisorSpecError(f"supervisor_spec is not valid JSON: {exc}") from exc
        if not isinstance(raw, dict):
            raise SupervisorSpecError("supervisor_spec must be an object")
        restart = raw.get("restart") if isinstance(raw.get("restart"), dict) else {}
        return cls(
            max_queue=_clamp_int(raw.get("max_queue"), 32, 1, 512, "max_queue"),
            max_queue_bytes=_clamp_int(
                raw.get("max_queue_bytes"), 32 * 1024 * 1024, 1024 * 1024, 512 * 1024 * 1024,
                "max_queue_bytes",
            ),
            max_batch_events=_clamp_int(
                raw.get("max_batch_events"), 20, 1, 100, "max_batch_events"
            ),
            max_batch_chars=max(
                _clamp_int(
                    raw.get("max_batch_chars"), 200_000, 10_000, 2_000_000, "max_batch_chars"
                ),
                _clamp_int(
                    raw.get("max_event_chars"), 200_000, 1_000, 2_000_000, "max_event_chars"
                ),
            ),
            max_event_chars=_clamp_int(
                raw.get("max_event_chars"), 200_000, 1_000, 2_000_000, "max_event_chars"
            ),
            max_event_age_seconds=_clamp_int(
                raw.get("max_event_age_seconds"), 600, 0, 86_400, "max_event_age_seconds"
            ),
            max_restarts=_clamp_int(
                restart.get("max_restarts"), 10, 1, 100, "restart.max_restarts"
            ),
            backoff_max=_clamp_int(
                restart.get("backoff_max"), 60, 1, 600, "restart.backoff_max"
            ),
        )

    def to_json(self) -> str:
        return json.dumps(
            {
                "max_queue": self.max_queue,
                "max_queue_bytes": self.max_queue_bytes,
                "max_batch_events": self.max_batch_events,
                "max_batch_chars": self.max_batch_chars,
                "max_event_chars": self.max_event_chars,
                "max_event_age_seconds": self.max_event_age_seconds,
                "restart": {
                    "max_restarts": self.max_restarts,
                    "backoff_max": self.backoff_max,
                },
            },
            ensure_ascii=False,
        )


@dataclass(frozen=True)
class DaemonEvent:
    event_id: str
    text: str
    at: float


def truncate(text: str, limit: int) -> str:
    """Keep the head and the tail, and never exceed the given limit."""
    if len(text) <= limit:
        return text
    reserve = len(TRAILING_MARK.format(n=len(text)))
    budget = max(0, limit - reserve)
    head = int(budget * 0.6)
    tail = budget - head
    removed = len(text) - head - tail
    marker = TRAILING_MARK.format(n=removed)
    return text[:head] + marker + (text[-tail:] if tail else "")


def _pid_alive(pid: int) -> bool:
    """Best-effort liveness check for a recorded supervisor pid."""
    if pid <= 0 or os.name != "posix":
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _claim_path(cron_id: str) -> Path:
    return PathLayout.from_env().root / "run" / "supervisors" / f"{cron_id}.pid"


def _byte_size(text: str) -> int:
    return len(text.encode("utf-8", "replace"))


def render_batch(events: list[DaemonEvent]) -> str:
    if len(events) == 1:
        return events[0].text
    return "\n\n".join(f"--- event {e.event_id} ---\n{e.text}" for e in events)


class SupervisorTask:
    """One supervised child process, its queue, and its single-flight worker."""

    def __init__(
        self,
        *,
        row: Any,
        workspace_dir: Path,
        delivery_service: CronDeliveryService,
        cron_repo: Any,
    ) -> None:
        self._row = row
        self._workspace = workspace_dir
        self._delivery = delivery_service
        self._repo = cron_repo
        self._spec = SupervisorSpec.parse(getattr(row, "supervisor_spec", None))
        self._queue: deque[DaemonEvent] = deque()
        self._queued_bytes = 0
        self._seen: OrderedDict[str, None] = OrderedDict()
        self._wake = asyncio.Event()
        self._stopping = False
        self._proc: asyncio.subprocess.Process | None = None
        self._tasks: list[asyncio.Task[Any]] = []
        self._status = "idle"
        self._busy = False
        self._notify_tasks: set[asyncio.Task[Any]] = set()
        self._pid: int | None = None
        self._restarts = 0
        self._dropped = 0
        self._skipped = 0
        self._notified = 0
        self._stale = 0
        self._runs = 0
        self._last_batch: list[str] = []
        self._stderr_tail = ""
        self._logs: deque[dict[str, Any]] = deque(maxlen=MAX_LOG_LINES)
        self._auto_id = 0
        self._last_error = ""

    @property
    def cron_id(self) -> str:
        return str(self._row.cron_id)

    def _claim(self) -> bool:
        """Refuse to run a second copy for the same job in another process."""
        path = _claim_path(self.cron_id)
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            if path.exists():
                recorded = path.read_text(encoding="utf-8").strip()
                other = int(recorded) if recorded.isdigit() else 0
                if other and other != os.getpid() and _pid_alive(other):
                    return False
            path.write_text(str(os.getpid()), encoding="utf-8")
        except OSError:
            return True
        return True

    def _release(self) -> None:
        path = _claim_path(self.cron_id)
        try:
            if path.exists() and path.read_text(encoding="utf-8").strip() == str(os.getpid()):
                path.unlink()
        except OSError:
            pass

    @property
    def finished(self) -> bool:
        """True once the supervision loop exited (completed, failed, or stopped)."""
        task = getattr(self, "_supervise_task", None)
        return task is not None and task.done()

    async def start(self) -> None:
        if not self._claim():
            logger.warning(
                "supervisor %s is already owned by another process", self.cron_id
            )
            return
        self._tasks.append(asyncio.create_task(self._worker_loop()))
        self._supervise_task = asyncio.create_task(self._supervise())
        self._tasks.append(self._supervise_task)

    async def stop(self) -> None:
        self._stopping = True
        for task in list(self._notify_tasks):
            task.cancel()
        await self._terminate()
        # Give the in-flight turn a moment to finish, then cancel hard.
        if self._tasks:
            _, pending = await asyncio.wait(self._tasks, timeout=STOP_GRACE_SECONDS)
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
        self._tasks.clear()
        self._release()
        await self._write_state("stopped")

    # ── process supervision ────────────────────────────────────────────────

    async def _supervise(self) -> None:
        restarts = 0
        while not self._stopping:
            started = time.monotonic()
            try:
                code = await self._run_once()
            except (ScriptSpecError, OSError) as exc:
                self._last_error = str(exc)
                logger.warning("supervisor %s cannot start: %s", self.cron_id, exc)
                await self._write_state("failed")
                return
            if self._stopping:
                return
            if code == 0:
                await self._drain_pending()
                await self._write_state("completed")
                return
            if time.monotonic() - started > 600:
                # A long healthy run earns a fresh restart budget.
                restarts = 0
            restarts += 1
            self._restarts = restarts
            if restarts > self._spec.max_restarts:
                self._last_error = f"exited with code {code} {restarts} times"
                await self._write_state("failed")
                return
            delay = min(self._spec.backoff_max, 2 ** (restarts - 1))
            await self._write_state("backoff", restart_in=delay)
            deadline = time.monotonic() + delay
            while not self._stopping and time.monotonic() < deadline:
                await asyncio.sleep(min(0.5, max(0.0, deadline - time.monotonic())))

    async def _run_once(self) -> int:
        script = ScriptSpec.parse(getattr(self._row, "script_spec", None))
        if script is None:
            raise ScriptSpecError("supervisor task has no script")
        resolved = resolve_script_path(script, self._workspace)
        proc = await asyncio.create_subprocess_exec(
            *script_argv(resolved, script),
            cwd=str(self._workspace),
            env=script_env(self._workspace, script.env),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            start_new_session=(os.name == "posix"),
        )
        self._proc = proc
        self._pid = proc.pid
        if self._stopping:  # stop() raced the spawn
            await self._terminate()
            return -1
        await self._write_state("running")
        pumps = [
            asyncio.create_task(self._pump(proc)),
            asyncio.create_task(self._drain_stderr(proc)),
        ]
        try:
            return await proc.wait()
        finally:
            for task in pumps:
                task.cancel()
            await asyncio.gather(*pumps, return_exceptions=True)
            self._proc = None
            self._pid = None

    async def _terminate(self) -> None:
        proc = self._proc
        if proc is None or proc.returncode is not None:
            return
        try:
            if os.name == "posix":
                os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
            else:
                proc.terminate()
        except (ProcessLookupError, OSError):
            return
        try:
            await asyncio.wait_for(proc.wait(), STOP_GRACE_SECONDS)
        except (TimeoutError, asyncio.TimeoutError):
            try:
                if os.name == "posix":
                    os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
                else:
                    proc.kill()
            except (ProcessLookupError, OSError):
                pass

    async def _drain_stderr(self, proc: asyncio.subprocess.Process) -> None:
        assert proc.stderr is not None
        buf = b""
        while True:
            chunk = await proc.stderr.read(4096)
            if not chunk:
                return
            buf = (buf + chunk)[-4096:]
            self._stderr_tail = buf.decode("utf-8", "replace")

    # ── event pump ─────────────────────────────────────────────────────────

    async def _pump(self, proc: asyncio.subprocess.Process) -> None:
        assert proc.stdout is not None
        buf = b""
        dropping = False
        while True:
            chunk = await proc.stdout.read(65536)
            if not chunk:
                if buf and not dropping:
                    self._dispatch(buf)
                return
            buf += chunk
            while True:
                index = buf.find(b"\n")
                if index < 0:
                    break
                line, buf = buf[:index], buf[index + 1 :]
                if dropping:
                    dropping = False
                    continue
                if len(line) > MAX_LINE_BYTES:
                    logger.warning(
                        "supervisor %s dropped an oversized stdout line", self.cron_id
                    )
                    continue
                self._dispatch(line)
            if len(buf) > MAX_LINE_BYTES:
                # Longer than the cap: drop the whole line once its newline shows up.
                dropping = True
                buf = b""

    def _dispatch(self, raw: bytes) -> None:
        line = raw.decode("utf-8", "replace").strip()
        if not line:
            return
        try:
            self._handle_line(line)
        except Exception:  # pragma: no cover - a bad line must not kill the pump
            logger.warning("supervisor %s failed to handle a line", self.cron_id, exc_info=True)

    def _handle_line(self, line: str) -> None:
        """One JSON object per line: an ``action`` makes it an event, else it is a log."""
        try:
            payload = json.loads(line)
        except ValueError:
            logger.debug("supervisor %s ignored non-JSON stdout", self.cron_id)
            return
        if not isinstance(payload, dict):
            return
        kind = str(payload.get("type") or "")
        if kind == "log":
            self._ingest_log(payload)
            return
        if kind != "event" and "action" not in payload:
            # No action: a plain log/metrics line, never a trigger.
            self._ingest_log(payload)
            return

        try:
            decision = parse_decision(
                json.dumps(payload, ensure_ascii=False),
                max_text_chars=PARSE_HARD_CAP,
                default_action=(
                    "notify" if str(self._row.task_type) == "text" else "agent"
                ),
            )
        except GuardProtocolError as exc:
            raw_id = payload.get("id")
            label = raw_id.strip() if isinstance(raw_id, str) and raw_id.strip() else "<no id>"
            logger.warning(
                "supervisor %s dropped event %s: %s", self.cron_id, label, exc
            )
            return
        # Only burn the id once the event parsed: a corrected retry must survive.
        explicit_id = decision.event_id
        if explicit_id and not EVENT_ID_RE.fullmatch(explicit_id):
            logger.warning("supervisor %s ignored an event with an invalid id", self.cron_id)
            return
        if explicit_id and explicit_id in self._seen:
            return
        if explicit_id:
            self._remember(explicit_id)
            event_id = explicit_id
        else:
            self._auto_id += 1
            event_id = f"auto-{self._auto_id}"
        if decision.action == "skip":
            self._skipped += 1
            return
        text = truncate(decision.text, self._spec.max_event_chars)
        if decision.action == "notify":
            self._notified += 1
            self._spawn_notify(text)
            return
        self._enqueue(DaemonEvent(event_id=event_id, text=text, at=time.monotonic()))

    def _ingest_log(self, payload: dict[str, Any]) -> None:
        """Keep recent script log lines for the dashboard and mirror them server-side."""
        raw = payload.get("message")
        if not isinstance(raw, str) or not raw.strip():
            raw = payload.get("msg")
        if not isinstance(raw, str) or not raw.strip():
            return
        level = str(payload.get("level") or "info").strip().lower()
        if level == "warn":
            level = "warning"
        if level not in _LOG_LEVELS:
            level = "info"
        message = truncate(raw.strip(), MAX_LOG_CHARS)
        self._logs.append({"at": int(time.time()), "level": level, "message": message})
        logger.log(_LOG_LEVELS[level], "supervisor %s: %s", self.cron_id, message)

    def _spawn_notify(self, text: str) -> None:
        if not text.strip():
            return
        self._notify_tasks = {task for task in self._notify_tasks if not task.done()}
        if len(self._notify_tasks) >= MAX_PENDING_NOTIFY:
            self._dropped += 1
            return
        task = asyncio.create_task(self._deliver_notify(text))
        self._notify_tasks.add(task)
        task.add_done_callback(self._notify_tasks.discard)

    def _remember(self, event_id: str) -> None:
        self._seen[event_id] = None
        while len(self._seen) > SEEN_LIMIT:
            self._seen.popitem(last=False)

    def _enqueue(self, event: DaemonEvent) -> None:
        size = _byte_size(event.text)
        if size > self._spec.max_queue_bytes:
            self._dropped += 1
            return
        while self._queue and (
            len(self._queue) >= self._spec.max_queue
            or self._queued_bytes + size > self._spec.max_queue_bytes
        ):
            dropped = self._queue.popleft()
            self._queued_bytes -= _byte_size(dropped.text)
            self._dropped += 1
        self._queue.append(event)
        self._queued_bytes += size
        self._wake.set()

    # ── worker (single flight) ─────────────────────────────────────────────

    async def _drain_pending(self) -> None:
        """Let the worker flush whatever already queued before we report completion."""
        deadline = time.monotonic() + 600
        while (self._queue or self._busy) and not self._stopping:
            if time.monotonic() > deadline:
                logger.warning("supervisor %s gave up draining its queue", self.cron_id)
                return
            await asyncio.sleep(0.2)

    async def _worker_loop(self) -> None:
        while not self._stopping:
            await self._wake.wait()
            self._wake.clear()
            while self._queue and not self._stopping:
                batch = self._take_batch()
                if not batch:
                    continue
                self._busy = True
                try:
                    await self._deliver_batch(batch)
                finally:
                    self._busy = False

    def _take_batch(self) -> list[DaemonEvent]:
        batch: list[DaemonEvent] = []
        chars = 0
        now = time.monotonic()
        while self._queue and len(batch) < self._spec.max_batch_events:
            event = self._queue[0]
            if (
                self._spec.max_event_age_seconds
                and now - event.at > self._spec.max_event_age_seconds
            ):
                self._queue.popleft()
                self._queued_bytes -= _byte_size(event.text)
                self._stale += 1
                continue
            if batch and chars + _byte_size(event.text) > self._spec.max_batch_chars:
                break
            self._queue.popleft()
            self._queued_bytes -= _byte_size(event.text)
            batch.append(event)
            chars += _byte_size(event.text)
        return batch

    def _requeue(self, batch: list[DaemonEvent]) -> None:
        """Put a batch back in front so a failed or cancelled run loses nothing."""
        for event in reversed(batch):
            size = _byte_size(event.text)
            if (
                len(self._queue) >= self._spec.max_queue
                or self._queued_bytes + size > self._spec.max_queue_bytes
            ):
                self._dropped += 1
                continue
            self._queue.appendleft(event)
            self._queued_bytes += size
        self._wake.set()

    async def _deliver_batch(self, batch: list[DaemonEvent]) -> None:
        text = render_batch(batch)
        try:
            await self._delivery.deliver(self._command(text, "agent"))
            self._runs += 1
            self._last_batch = [event.event_id for event in batch][:20]
            await self._write_state(self._status)
        except asyncio.CancelledError:
            self._requeue(batch)
            raise
        except Exception as exc:  # pragma: no cover - delivery failures are recorded
            self._requeue(batch)
            self._last_error = str(exc)
            logger.warning("supervisor %s batch delivery failed", self.cron_id, exc_info=True)
            await self._write_state(self._status)

    async def _deliver_notify(self, text: str) -> None:
        if not text.strip():
            return
        try:
            await self._delivery.deliver_notify(self._command(text, "text"))
        except Exception:  # pragma: no cover
            logger.warning("supervisor %s notify delivery failed", self.cron_id, exc_info=True)

    def _command(self, text: str, action: str) -> CronDeliveryCommand:
        row = self._row
        return CronDeliveryCommand(
            cron_id=str(row.cron_id),
            cron_name=str(row.name),
            agent_id=str(row.agent_id),
            user_id=int(row.user_id),
            session_key=str(row.session_key),
            prompt=str(row.prompt),
            fresh_thread=bool(row.fresh_thread),
            task_type="text" if str(row.task_type) == "text" else "agent",
            model=row.model,
            mcp_servers=tuple(row.mcp_servers or ()),
            script_output=text,
            script_action=action,
            extra_session_keys=tuple(row.extra_session_keys or ()),
        )

    async def _write_state(self, status: str, **extra: Any) -> None:
        self._status = status
        payload = {
            "status": status,
            "pid": self._pid,
            "queue": len(self._queue),
            "queue_bytes": self._queued_bytes,
            "dropped": self._dropped,
            "skipped": self._skipped,
            "notified": self._notified,
            "stale": self._stale,
            "runs": self._runs,
            "restarts": self._restarts,
            "last_batch": list(self._last_batch),
            "logs": list(self._logs),
            "last_error": self._last_error,
            "stderr_tail": self._stderr_tail[-2000:],
            "updated_at": int(time.time()),
            **extra,
        }
        try:
            await asyncio.to_thread(
                self._repo.set_supervisor_state,
                self.cron_id,
                json.dumps(payload, ensure_ascii=False),
            )
        except Exception:  # pragma: no cover - state is diagnostic only
            logger.warning("supervisor %s failed to persist state", self.cron_id)


class DaemonSupervisor:
    """Owns one SupervisorTask per enabled supervisor job."""

    def __init__(self, *, delivery_service: CronDeliveryService, cron_repo: Any) -> None:
        self._delivery = delivery_service
        self._repo = cron_repo
        self._tasks: dict[str, SupervisorTask] = {}

    def is_running(self, cron_id: str) -> bool:
        task = self._tasks.get(cron_id)
        return task is not None and not task.finished

    async def start(self, row: Any, workspace_dir: Path) -> None:
        cron_id = str(row.cron_id)
        existing = self._tasks.get(cron_id)
        if existing is not None and not existing.finished:
            return
        task = SupervisorTask(
            row=row,
            workspace_dir=workspace_dir,
            delivery_service=self._delivery,
            cron_repo=self._repo,
        )
        self._tasks[cron_id] = task
        await task.start()
        logger.info("supervisor started for cron %s", cron_id)

    async def stop(self, cron_id: str) -> None:
        task = self._tasks.pop(cron_id, None)
        if task is not None:
            await task.stop()
            logger.info("supervisor stopped for cron %s", cron_id)

    async def close(self) -> None:
        for cron_id in list(self._tasks):
            await self.stop(cron_id)

