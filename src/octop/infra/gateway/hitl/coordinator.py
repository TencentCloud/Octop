"""Orchestrate HITL pause/resume for IM channels."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator, Awaitable, Callable, Coroutine
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Literal

from octop_gateway.models import MessageEvent
from octop_harness.slash import SlashCommand

from octop.i18n.domains.slash import tr
from octop.infra.agents.security.hitl_session import (
    HitlSessionPolicy,
    HitlSessionPolicyStore,
)
from octop.infra.gateway.hitl.approval_prompt import parse_prompt_request_id
from octop.infra.gateway.hitl.format import (
    extract_questions,
    format_ask_card,
    format_hitl_card,
    is_ask_action_requests,
    parse_action_requests,
    parse_ask_reply,
    parse_review_configs,
)
from octop.infra.gateway.hitl.phrases import ApprovalUtterance
from octop.infra.gateway.hitl.store import HitlPendingRecord, HitlPendingStore
from octop.infra.gateway.process.usage_record import UsageTracker
from octop.infra.gateway.slash.ctx import ensure_thread_id
from octop.infra.gateway.slash.formatting import markdown_bullets
from octop.infra.utils.locale import Locale, normalize_locale
from octop.infra.utils.stream_close import close_event_stream

if TYPE_CHECKING:
    from octop.infra.agents.manager import AgentManager
    from octop.infra.gateway.slash.ctx import SlashCtx

_log = logging.getLogger(__name__)

ApprovalSticky = Literal["once", "tool", "all"]


def split_approve_command(arg: str) -> tuple[str, ApprovalSticky]:
    """Split ``/approve <id> tool|all`` into the pending id and the bypass."""
    parts = arg.split()
    if len(parts) >= 2:
        pending = " ".join(parts[:-1])
        suffix = parts[-1]
        if suffix == "tool":
            return pending, "tool"
        if suffix == "all":
            return pending, "all"
        if suffix == "once":
            return pending, "once"
    return arg.strip(), "once"


@dataclass(frozen=True)
class _StickyStamp:
    """Policy this approval wrote, so a later choice is not rolled back."""

    thread_id: str
    previous: HitlSessionPolicy
    revision: int


@dataclass
class HitlStreamContext:
    thread_id: str
    agent_id: str
    user_id: int
    session_key: str
    channel_type: str
    chat_type: str | None = None


@dataclass
class HitlSlashOutcome:
    """Filled by :meth:`HitlChannelCoordinator.iter_slash_resolution` for the caller."""

    completed_turn: bool = False


@dataclass
class HitlAnswerOutcome:
    """Whether an IM answer resumed the graph or only advanced the form."""

    completed_turn: bool = False
    awaiting_more: bool = False


# Marker carried in the description of tool-guard approvals (see
# ``octop_harness.security.tool_guard.engine.format_block_message``). Security
# approvals must never be auto-approved by a per-session "allow all" choice:
# one click would otherwise disable the command guard for the rest of the chat.
_TOOL_GUARD_MARKERS = ("command guard", "command-guard", "命令护栏")


def _is_tool_guard_request(request: dict[str, Any]) -> bool:
    """True when this HITL request comes from the command guard, not a tool gate."""
    actions = request.get("action_requests")
    if not isinstance(actions, list):
        return False
    for action in actions:
        if not isinstance(action, dict):
            continue
        description = str(action.get("description") or "").lower()
        if any(marker in description for marker in _TOOL_GUARD_MARKERS):
            return True
    return False


def _action_allows_approve(request: dict[str, Any], name: str) -> bool:
    """True when this tool's review config accepts an ``approve`` decision."""
    configs = request.get("review_configs")
    if not isinstance(configs, list):
        return True
    for config in configs:
        if not isinstance(config, dict) or config.get("action_name") != name:
            continue
        allowed = config.get("allowed_decisions")
        if not isinstance(allowed, list) or not allowed:
            return True
        return "approve" in {str(item) for item in allowed}
    return True


def approve_decisions_if_allowed(
    policies: Any,
    thread_id: str,
    chunk: dict[str, Any],
) -> list[dict[str, str]] | None:
    """Approve decisions when the thread bypass already covers every action.

    ``ask_user_question`` is never covered. A tool whose ``allowed_decisions``
    omit ``approve`` is not auto-resumed. Returns ``None`` when the chunk must
    still be shown to the user.
    """
    if chunk.get("type") != "hitl_required":
        return None
    allows_action = getattr(policies, "allows_action", None)
    allows = getattr(policies, "allows", None)
    if not callable(allows_action) and not callable(allows):
        return None
    request = chunk.get("request")
    if not isinstance(request, dict):
        return None
    # Security-gated tool calls always go to the human, even in an allow-all chat.
    if _is_tool_guard_request(request):
        return None
    actions = request.get("action_requests")
    if not isinstance(actions, list) or not actions:
        return None
    decisions: list[dict[str, str]] = []
    for action in actions:
        if not isinstance(action, dict):
            return None
        name = action.get("name")
        if not isinstance(name, str):
            return None
        if callable(allows_action):
            allowed = allows_action(thread_id, action)
        else:
            allowed = allows(thread_id, name)  # type: ignore[misc]
        if not allowed:
            return None
        if not _action_allows_approve(request, name):
            return None
        decisions.append({"type": "approve"})
    return decisions


async def iter_with_session_auto_approve(
    source: AsyncIterator[dict[str, Any]],
    *,
    thread_id: str,
    policies: Any,
    resume: Callable[[list[dict[str, Any]]], AsyncIterator[dict[str, Any]]],
    max_rounds: int = 8,
) -> AsyncIterator[dict[str, Any]]:
    """Continue a paused graph when the session policy already allows the tools.

    The client auto-resume of that same card races the next turn, which expires
    the pending id and surfaces "approval request has expired". A failed resume
    yields the held card so the user can still decide.
    """
    held: dict[str, Any] | None = None
    decisions: list[dict[str, Any]] | None = None
    carried: dict[str, Any] | None = None
    for _ in range(max_rounds):
        held = None
        decisions = None
        try:
            try:
                async for chunk in source:
                    if isinstance(chunk, dict) and chunk.get("type") == "hitl_required":
                        allowed = approve_decisions_if_allowed(policies, thread_id, chunk)
                        if allowed is not None:
                            held = chunk
                            decisions = [dict(item) for item in allowed]
                            continue
                        held = None
                        decisions = None
                    yield chunk
            finally:
                await close_event_stream(source)
        except Exception:
            card = held if held is not None else carried
            if card is None:
                raise
            _log.exception("session auto-approve resume failed thread=%s", thread_id)
            yield card
            return
        if decisions is None:
            return
        carried = held
        try:
            source = resume(decisions)
        except Exception:
            _log.exception("session auto-approve resume failed thread=%s", thread_id)
            if carried is not None:
                yield carried
            return
    if carried is not None:
        yield carried


def pending_hitl_payload(
    store: HitlPendingStore,
    *,
    thread_id: str,
    agent_id: str,
    user_id: int | None,
) -> dict[str, Any] | None:
    record = store.resolve_pending_for_thread(
        thread_id,
        agent_id=agent_id,
        user_id=user_id,
    )
    if record is None:
        return None
    return {
        "pending_id": record.pending_id,
        "action_requests": record.action_requests,
        "review_configs": record.review_configs,
    }


def decision_rejection_reason(
    record: HitlPendingRecord,
    decisions: list[dict[str, Any]],
) -> str | None:
    """Check decisions against the pause's ``allowed_decisions``.

    The agent middleware raises deep inside the graph when a decision type is
    not allowed for its tool, which surfaces to the user as an opaque "model
    retry failed". Catching it at the API boundary turns a stale or buggy client
    into an actionable 400 instead.

    Returns an error message, or ``None`` when the decisions are acceptable.
    """
    actions = record.action_requests
    if len(decisions) != len(actions):
        return f"expected {len(actions)} decision(s) for this pause, got {len(decisions)}"
    allowed_by_action: dict[str, set[str]] = {}
    for config in record.review_configs or []:
        name = config.get("action_name")
        allowed = config.get("allowed_decisions")
        if isinstance(name, str) and isinstance(allowed, list):
            allowed_by_action[name] = {str(item) for item in allowed}
    for action, decision in zip(actions, decisions, strict=True):
        allowed = allowed_by_action.get(str(action.get("name")))
        if not allowed:
            continue
        kind = str(decision.get("type"))
        if kind not in allowed:
            return (
                f"decision '{kind}' is not allowed for tool "
                f"'{action.get('name')}' (allowed: {', '.join(sorted(allowed))})"
            )
    return None


class HitlChannelCoordinator:
    def __init__(
        self,
        store: HitlPendingStore | None = None,
        session_policies: HitlSessionPolicyStore | None = None,
    ) -> None:
        self._store = store or HitlPendingStore()
        self.session_policies = session_policies or HitlSessionPolicyStore()
        self._resume_handoff: Callable[[str, list[dict[str, Any]]], bool] | None = None
        self._native_approval_sender: Callable[[HitlPendingRecord], Awaitable[bool]] | None = None

        self._dashboard_resumes: dict[str, asyncio.Task[None]] = {}
        self._dashboard_resumes_closed = False

    def dashboard_resume_active(self, thread_id: str) -> bool:
        task = self._dashboard_resumes.get(thread_id)
        return task is not None and not task.done()

    def start_dashboard_resume(
        self, thread_id: str, run: Callable[[], Coroutine[Any, Any, None]]
    ) -> asyncio.Task[None] | None:
        """Own the processor task independently of the submitting HTTP request."""
        if self._dashboard_resumes_closed or self.dashboard_resume_active(thread_id):
            return None
        task = asyncio.create_task(run(), name=f"dashboard-hitl-resume:{thread_id}")
        self._dashboard_resumes[thread_id] = task

        def finished(done: asyncio.Task[None]) -> None:
            if self._dashboard_resumes.get(thread_id) is done:
                self._dashboard_resumes.pop(thread_id)
            if not done.cancelled() and (error := done.exception()) is not None:
                _log.error("Dashboard HITL resume failed thread=%s", thread_id, exc_info=error)

        task.add_done_callback(finished)
        return task

    async def stop_dashboard_resumes(self) -> None:
        self._dashboard_resumes_closed = True
        tasks = list(self._dashboard_resumes.values())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    def set_resume_handoff(
        self,
        handoff: Callable[[str, list[dict[str, Any]]], bool] | None,
    ) -> None:
        """Let a scheduled run resume itself instead of the inbound handler."""
        self._resume_handoff = handoff

    def set_native_approval_sender(
        self,
        sender: Callable[[HitlPendingRecord], Awaitable[bool]] | None,
    ) -> None:
        """Route a pause to the channel's native approval card when it has one."""
        self._native_approval_sender = sender

    async def send_native_approval(self, record: HitlPendingRecord) -> bool:
        """True when a native card was sent and the text card can be skipped."""
        sender = self._native_approval_sender
        if sender is None:
            return False
        try:
            return bool(await sender(record))
        except Exception:
            _log.exception("native approval card failed pending=%s", record.pending_id)
            return False

    async def present_pending(
        self,
        record: HitlPendingRecord,
        *,
        locale: str | Locale,
        next_card_text: str | None = None,
    ) -> MessageEvent | None:
        """Single presentation entry for approvals, question 1, and follow-up questions.

        Returns ``None`` when the channel already delivered the prompt natively
        (or via its own text fallback), or a ``MessageEvent`` for text-only
        surfaces (dashboard / CLI / channels without ``request_approval``).
        """
        lang = normalize_locale(str(locale))
        if await self.send_native_approval(record):
            return None
        if next_card_text is not None:
            return MessageEvent.text(
                f"{tr('ask.answer_recorded', lang)}\n\n{next_card_text}",
                metadata={"octop_hitl_pending_id": record.pending_id},
            )
        card = format_hitl_card(
            record.action_requests,
            pending_id=record.pending_id,
            locale=lang,
        )
        return MessageEvent.text(
            card,
            metadata={"octop_hitl_pending_id": record.pending_id},
        )

    def try_handoff(self, pending_id: str, decisions: list[dict[str, Any]]) -> bool:
        handoff = self._resume_handoff
        if handoff is None:
            return False
        try:
            return bool(handoff(pending_id, decisions))
        except Exception:
            _log.exception("scheduled-run approval handoff failed pending=%s", pending_id)
            return False

    @property
    def store(self) -> HitlPendingStore:
        return self._store

    def owned_tool_approval(
        self,
        session_key: str,
        *,
        agent_id: str,
        user_id: int,
    ) -> HitlPendingRecord | None:
        """Latest tool approval this user may decide, ignoring question pauses."""
        record = self._store.resolve_for_session(session_key, agent_id=agent_id)
        if record is None or record.status != "pending" or record.user_id != user_id:
            return None
        if is_ask_action_requests(record.action_requests):
            return None
        return record

    def numeric_approval_command(
        self,
        text: str | None,
        session_key: str,
        *,
        agent_id: str,
        user_id: int,
    ) -> str | None:
        """Turn a numbered text fallback choice into a normal HITL command."""
        token = (text or "").strip().rstrip(".)。、")
        if token not in {"1", "2", "3", "4"}:
            return None
        record = self.owned_tool_approval(session_key, agent_id=agent_id, user_id=user_id)
        if record is None:
            return None
        if token == "1":
            return f"/approve {record.pending_id}"
        if token == "2":
            return f"/approve {record.pending_id} tool"
        if token == "3":
            return f"/approve {record.pending_id} all"
        return "/reject"

    def register_from_request(
        self,
        raw_request: dict[str, Any],
        *,
        ctx: HitlStreamContext,
        resume_agent_id: str | None = None,
        resume_thread_id: str | None = None,
    ) -> HitlPendingRecord:
        return self._store.register(
            thread_id=ctx.thread_id,
            agent_id=ctx.agent_id,
            user_id=ctx.user_id,
            session_key=ctx.session_key,
            channel_type=ctx.channel_type,
            action_requests=parse_action_requests(raw_request),
            review_configs=parse_review_configs(raw_request),
            resume_agent_id=resume_agent_id,
            resume_thread_id=resume_thread_id,
        )

    @staticmethod
    def build_decisions(
        action_requests: list[dict[str, Any]],
        *,
        approve: bool,
        message: str | None = None,
    ) -> list[dict[str, Any]]:
        count = len(action_requests) or 1
        if approve:
            return [{"type": "approve"} for _ in range(count)]
        reject_message = message or "Rejected by user"
        return [{"type": "reject", "message": reject_message} for _ in range(count)]

    def hand_member_pause(
        self,
        record: HitlPendingRecord,
        decisions: list[dict[str, Any]],
        *,
        deliver: Callable[[str, list[dict[str, Any]]], bool] | None,
        rejected: bool,
    ) -> bool | None:
        """Wake a team member job that owns this pause.

        Returns None when the pause is a normal host turn. True means the
        member job accepted the decision and the caller must not resume the
        host graph. False means the job is gone.
        """
        if not record.resume_agent_id:
            return None
        ok = bool(deliver is not None and deliver(record.pending_id, decisions))
        self._store.mark_resolved(
            record.pending_id,
            ("rejected" if rejected else "approved") if ok else "expired",
        )
        return ok

    def expire_pending_for_thread(
        self,
        thread_id: str,
        *,
        agent_id: str,
        user_id: int | None = None,
    ) -> None:
        """Expire in-memory pauses for a dashboard thread (new turn / interrupt)."""
        self._store.expire_pending_for_thread(
            thread_id,
            agent_id=agent_id,
            user_id=user_id,
        )

    def expire_pending_for_session(
        self,
        session_key: str,
        *,
        agent_id: str,
        user_id: int | None = None,
    ) -> None:
        """Expire open pauses for an IM session (e.g. ``/new``, ``/stop``, ``/cancel``)."""
        self._store.expire_pending_for_session(
            session_key,
            agent_id=agent_id,
            user_id=user_id,
        )

    def resolve_ask_pending(
        self,
        session_key: str,
        *,
        agent_id: str,
        user_id: int,
        thread_id: str | None = None,
    ) -> HitlPendingRecord | None:
        """Return the open ``ask_user_question`` pause this user may answer.

        Returns ``None`` for approval pauses (those keep using ``/approve``) and
        for questions addressed to a different user in the same group chat.

        When *thread_id* is set (dashboard turns always stamp it), the pause must
        belong to that thread. Dashboard sessions share one ``session_key`` per
        agent+user across many threads; without this guard a new chat's message
        would answer an ask still open on another thread.
        """
        record = self._store.resolve_for_session(session_key, agent_id=agent_id)
        if record is None or record.status != "pending":
            return None
        if record.user_id != user_id:
            return None
        if not is_ask_action_requests(record.action_requests):
            return None
        inbound = (thread_id or "").strip()
        if inbound:
            room_match = record.thread_id == inbound
            member_match = bool(record.resume_thread_id) and record.resume_thread_id == inbound
            if not room_match and not member_match:
                return None
        return record

    def resolve_ask_card_callback(
        self,
        session_key: str,
        *,
        request_id: str,
        agent_id: str,
        user_id: int,
        thread_id: str | None = None,
    ) -> tuple[HitlPendingRecord | None, bool]:
        """Match a native question-card click against the active pending step.

        Returns ``(record, stale)``. When ``stale`` is True, the clicked card
        belongs to an expired, superseded, or out-of-order question and must
        not be forwarded to the model as a regular chat turn.
        """
        target_pending_id, target_index = parse_prompt_request_id(request_id)
        if not target_pending_id:
            return None, True
        record = self.resolve_ask_pending(
            session_key,
            agent_id=agent_id,
            user_id=user_id,
            thread_id=thread_id,
        )
        if record is None:
            return None, True
        if record.pending_id != target_pending_id or record.ask_question_index != target_index:
            return None, True
        return record, False

    @staticmethod
    def build_answer_decisions(
        record: HitlPendingRecord,
        text: str,
        *,
        locale: str,
    ) -> list[dict[str, Any]]:
        """Build ``respond`` decisions carrying the user's answer to the model."""
        message = parse_ask_reply(
            text,
            extract_questions(record.action_requests),
            locale=locale,
        )
        count = len(record.action_requests) or 1
        return [{"type": "respond", "message": message} for _ in range(count)]

    @staticmethod
    def _answer_decisions(
        record: HitlPendingRecord,
        message: str,
    ) -> list[dict[str, Any]]:
        count = len(record.action_requests) or 1
        return [{"type": "respond", "message": message} for _ in range(count)]

    @staticmethod
    def _collected_answer_message(
        questions: list[dict[str, Any]],
        answers: list[str],
        *,
        locale: Locale,
    ) -> str:
        lines = [tr("ask.answered_prefix", locale).rstrip()]
        for index, answer in enumerate(answers):
            question = questions[index] if index < len(questions) else {}
            header = str(question.get("header") or "").strip()
            prompt = str(question.get("question") or "").strip()
            label = header or prompt or str(index + 1)
            lines.append(f"- {label}: {answer}")
        return "\n".join(lines)

    def collect_ask_reply(
        self,
        record: HitlPendingRecord,
        text: str,
        *,
        locale: str | Locale,
    ) -> tuple[str | None, str | None]:
        """Collect one IM answer; return ``(resume_message, next_card)``."""
        lang = normalize_locale(str(locale))
        questions = extract_questions(record.action_requests)
        if not questions:
            return parse_ask_reply(text, questions, locale=lang), None

        current = min(record.ask_question_index, len(questions) - 1)
        answer = parse_ask_reply(text, [questions[current]], locale=lang)
        prefix = tr("ask.answered_prefix", lang)
        if answer.startswith(prefix):
            answer = answer[len(prefix) :].strip()
        updated = self._store.append_ask_answer(record.pending_id, answer)
        if updated is None:
            return None, None

        if updated.ask_question_index < len(questions):
            next_card = format_ask_card(
                questions,
                pending_id=record.pending_id,
                locale=lang,
                question_index=updated.ask_question_index,
            )
            return None, next_card

        return (
            self._collected_answer_message(
                questions,
                updated.ask_answers,
                locale=lang,
            ),
            None,
        )

    async def iter_answer_resolution(
        self,
        record: HitlPendingRecord,
        text: str,
        *,
        agent_manager: AgentManager,
        locale: str,
        usage_tracker: UsageTracker | None = None,
        history_tracker: Any | None = None,
        projection_state: Any | None = None,
        outcome: HitlAnswerOutcome | None = None,
        member_hitl: Callable[[str, list[dict[str, Any]]], bool] | None = None,
        chunk_observer: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
    ) -> AsyncIterator[MessageEvent]:
        """Collect one IM answer and resume only after the final question."""
        from octop.infra.gateway.process.stream_project import (
            StreamProjectionState,
            project_resume_stream,
        )

        lang = normalize_locale(locale)
        resume_message, next_card = self.collect_ask_reply(record, text, locale=lang)
        if next_card is not None:
            if outcome is not None:
                outcome.awaiting_more = True
            latest = self._store.get(record.pending_id) or record
            fallback_event = await self.present_pending(
                latest,
                locale=lang,
                next_card_text=next_card,
            )
            if fallback_event is not None:
                yield fallback_event
            return
        if resume_message is None:
            yield MessageEvent.error_event(tr("hitl.expired", lang))
            return

        yield MessageEvent.typing()
        decisions = self._answer_decisions(record, resume_message)
        handed = self.hand_member_pause(
            record,
            decisions,
            deliver=member_hitl,
            rejected=False,
        )
        if handed is not None:
            if handed:
                yield MessageEvent.text(tr("hitl.approved_ack", lang))
            else:
                yield MessageEvent.error_event(tr("hitl.expired", lang))
            return
        hitl_ctx = HitlStreamContext(
            thread_id=record.thread_id,
            agent_id=record.agent_id,
            user_id=record.user_id,
            session_key=record.session_key,
            channel_type=record.channel_type,
        )
        state = projection_state if projection_state is not None else StreamProjectionState()
        # Resolve before streaming: a follow-up question registered mid-stream
        # must not be clobbered by a late mark_resolved on the old record.
        self._store.mark_resolved(record.pending_id, "approved")
        if self.try_handoff(record.pending_id, decisions):
            yield MessageEvent.text(tr("hitl.approved_ack", lang))
            return
        resume_stream = project_resume_stream(
            agent_manager,
            record.agent_id,
            record.thread_id,
            decisions,
            usage_tracker=usage_tracker or UsageTracker(),
            history_tracker=history_tracker,
            locale=lang,
            projection_state=state,
            hitl_coordinator=self,
            hitl_ctx=hitl_ctx,
            chunk_observer=chunk_observer,
        )
        try:
            async for ev in resume_stream:
                yield ev
        except Exception as exc:
            from octop.infra.gateway.process.processor import discard_agent_file_changes

            discard_agent_file_changes(agent_manager, record.agent_id, record.thread_id)
            yield MessageEvent.error_event(tr("hitl.resume_failed", lang, error=str(exc)))
            return
        finally:
            await close_event_stream(resume_stream)
        if outcome is not None:
            outcome.completed_turn = True

    async def iter_slash_resolution(
        self,
        cmd: SlashCommand,
        ctx: SlashCtx,
        *,
        agent_manager: AgentManager,
        locale: str,
        usage_tracker: UsageTracker | None = None,
        outcome: HitlSlashOutcome | None = None,
        history_finalize: Any | None = None,
        member_hitl: Callable[[str, list[dict[str, Any]]], bool] | None = None,
        chunk_observer: Callable[[str, dict[str, Any]], Awaitable[None]] | None = None,
    ) -> AsyncIterator[MessageEvent]:
        lang = normalize_locale(locale)
        if cmd.name == "pending":
            async for ev in self._iter_pending_list(ctx, lang):
                yield ev
            return

        yield MessageEvent.typing()
        approve = cmd.name == "approve"
        pending_arg, sticky = (
            split_approve_command(cmd.args) if approve else (cmd.args.strip(), "once")
        )
        async for ev in self._iter_approval_decision(
            ctx,
            agent_manager=agent_manager,
            lang=lang,
            approve=approve,
            arg=pending_arg,
            sticky=sticky,
            usage_tracker=usage_tracker,
            outcome=outcome,
            history_finalize=history_finalize,
            member_hitl=member_hitl,
            chunk_observer=chunk_observer,
        ):
            yield ev

    async def iter_utterance_resolution(
        self,
        utterance: ApprovalUtterance,
        ctx: SlashCtx,
        *,
        agent_manager: AgentManager,
        locale: str,
        usage_tracker: UsageTracker | None = None,
        outcome: HitlSlashOutcome | None = None,
        history_finalize: Any | None = None,
        member_hitl: Callable[[str, list[dict[str, Any]]], bool] | None = None,
        chunk_observer: Callable[[str, dict[str, Any]], Awaitable[None]] | None = None,
    ) -> AsyncIterator[MessageEvent]:
        """Decide the latest pending tool approval from a whole-message phrase."""
        lang = normalize_locale(locale)
        sticky: ApprovalSticky
        if utterance.kind == "tool":
            sticky = "tool"
        elif utterance.kind == "all":
            sticky = "all"
        else:
            sticky = "once"
        yield MessageEvent.typing()
        async for ev in self._iter_approval_decision(
            ctx,
            agent_manager=agent_manager,
            lang=lang,
            approve=utterance.kind != "reject",
            arg="",
            sticky=sticky,
            usage_tracker=usage_tracker,
            outcome=outcome,
            history_finalize=history_finalize,
            member_hitl=member_hitl,
            chunk_observer=chunk_observer,
        ):
            yield ev

    async def _iter_approval_decision(
        self,
        ctx: SlashCtx,
        *,
        agent_manager: AgentManager,
        lang: Locale,
        approve: bool,
        arg: str,
        sticky: ApprovalSticky,
        usage_tracker: UsageTracker | None,
        outcome: HitlSlashOutcome | None,
        history_finalize: Any | None,
        member_hitl: Callable[[str, list[dict[str, Any]]], bool] | None,
        chunk_observer: Callable[[str, dict[str, Any]], Awaitable[None]] | None = None,
    ) -> AsyncIterator[MessageEvent]:
        record = self._resolve_slash_record(ctx, approve=approve, arg=arg, lang=lang)
        if isinstance(record, MessageEvent):
            yield record
            return

        reject_message = None if approve else (arg or None)
        thread_id = record.thread_id if record is not None else await ensure_thread_id(ctx)
        action_requests = record.action_requests if record is not None else []
        decisions = self.build_decisions(
            action_requests,
            approve=approve,
            message=reject_message,
        )
        effective = sticky
        stamps: list[_StickyStamp] = []
        if record is not None and approve and sticky != "once":
            effective, stamps = self._apply_sticky(record, sticky)
        if record is not None and self.try_handoff(record.pending_id, decisions):
            self._store.mark_resolved(record.pending_id, "approved" if approve else "rejected")
            yield MessageEvent.text(self._decision_ack(lang, approve=approve, sticky=effective))
            return
        if record is not None:
            handed = self.hand_member_pause(
                record,
                decisions,
                deliver=member_hitl,
                rejected=not approve,
            )
            if handed is not None:
                if handed:
                    yield MessageEvent.text(
                        self._decision_ack(lang, approve=approve, sticky=effective)
                    )
                else:
                    self._restore_sticky(stamps)
                    yield MessageEvent.error_event(tr("hitl.expired", lang))
                return
        hitl_ctx = HitlStreamContext(
            thread_id=thread_id,
            agent_id=ctx.agent_id,
            user_id=ctx.user_id,
            session_key=ctx.session_key,
            channel_type=ctx.channel_type,
        )

        from octop.infra.gateway.process.stream_project import (
            StreamProjectionState,
            project_resume_stream,
        )
        from octop.infra.history.projection import TurnHistoryTracker

        history_tracker = TurnHistoryTracker.from_request({}) if history_finalize else None
        tracker = usage_tracker or UsageTracker()
        projection_state = StreamProjectionState()
        history_completed = False
        had_output = False
        ack_sent = False
        resolved_status: Literal["approved", "rejected"] | None = (
            "approved" if approve else "rejected"
        )
        try:
            resume_stream = project_resume_stream(
                agent_manager,
                ctx.agent_id,
                thread_id,
                decisions,
                usage_tracker=tracker,
                history_tracker=history_tracker,
                locale=lang,
                projection_state=projection_state,
                hitl_coordinator=self,
                hitl_ctx=hitl_ctx,
                chunk_observer=(
                    (lambda chunk: chunk_observer(thread_id, chunk))
                    if chunk_observer is not None
                    else None
                ),
            )
            try:
                async for ev in resume_stream:
                    if record is not None and not ack_sent:
                        yield MessageEvent.text(
                            self._decision_ack(lang, approve=approve, sticky=effective)
                        )
                        ack_sent = True
                    had_output = True
                    yield ev
                history_completed = True
            finally:
                await close_event_stream(resume_stream)
        except Exception as exc:
            from octop.infra.gateway.process.processor import discard_agent_file_changes

            discard_agent_file_changes(agent_manager, ctx.agent_id, thread_id)
            self._restore_sticky(stamps)
            if record is None and not had_output:
                yield MessageEvent.text(tr("hitl.none_pending", lang))
            else:
                yield MessageEvent.error_event(tr("hitl.resume_failed", lang, error=str(exc)))
            return

        finally:
            if history_finalize and history_tracker is not None:
                await history_finalize(thread_id, history_tracker, completed=history_completed)

        if record is None and not had_output and not projection_state.hitl_paused:
            yield MessageEvent.text(tr("hitl.none_pending", lang))
            return

        if record is not None and not ack_sent:
            yield MessageEvent.text(self._decision_ack(lang, approve=approve, sticky=effective))

        if record is not None and resolved_status is not None:
            self._store.mark_resolved(record.pending_id, resolved_status)

        if projection_state.hitl_paused:
            yield MessageEvent.text(tr("hitl.followup_pending", lang))

        if outcome is not None and (had_output or projection_state.hitl_paused):
            outcome.completed_turn = True

    def clear_bypass(self, thread_ids: list[str]) -> None:
        for thread_id in thread_ids:
            self.session_policies.reset_bypass(thread_id)

    async def iter_reset_notice(self, *, locale: str, pending: bool) -> AsyncIterator[MessageEvent]:
        lang = normalize_locale(locale)
        key = "hitl.reset_pending_ack" if pending else "hitl.reset_ack"
        yield MessageEvent.text(tr(key, lang))

    def _restore_sticky(self, stamps: list[_StickyStamp]) -> None:
        for stamp in stamps:
            self.session_policies.compare_set(stamp.thread_id, stamp.previous, stamp.revision)

    def _sticky_thread_ids(self, record: HitlPendingRecord) -> list[str]:
        thread_ids: list[str] = []
        room_id = record.thread_id.strip() if isinstance(record.thread_id, str) else ""
        has_saved = getattr(self.session_policies, "has_saved_policy", None)
        for raw_thread_id in (record.thread_id, record.resume_thread_id):
            if not isinstance(raw_thread_id, str):
                continue
            thread_id = raw_thread_id.strip()
            if not thread_id or thread_id in thread_ids:
                continue
            # A member thread that only inherits the room policy must not get
            # a copied rollback target. Copying it would restore an explicit
            # ask after a failed delivery and split it from the room.
            room, sep, member = thread_id.partition("~")
            if (
                sep
                and member
                and room == room_id
                and callable(has_saved)
                and not has_saved(thread_id)
            ):
                continue
            thread_ids.append(thread_id)
        return thread_ids

    def _apply_sticky(
        self,
        record: HitlPendingRecord,
        sticky: ApprovalSticky,
    ) -> tuple[ApprovalSticky, list[_StickyStamp]]:
        """Remember a chat-scoped bypass before the graph resumes."""
        stamps: list[_StickyStamp] = []

        def write(thread_id: str, policy: object) -> None:
            previous = self.session_policies.get(thread_id)
            self.session_policies.set(thread_id, policy)
            stamps.append(
                _StickyStamp(thread_id, previous, self.session_policies.revision(thread_id))
            )

        if sticky == "once":
            return "once", stamps
        thread_ids = self._sticky_thread_ids(record)
        if sticky == "all":
            for thread_id in thread_ids:
                write(thread_id, {"mode": "allow_all"})
            return "all", stamps
        names: list[str] = []
        for action in record.action_requests:
            if not isinstance(action, dict):
                continue
            raw_name = action.get("name")
            if isinstance(raw_name, str) and raw_name.strip():
                names.append(raw_name)
        applied = False
        for thread_id in thread_ids:
            updated = self.session_policies.get(thread_id).with_tools(names)
            if updated.mode == "ask":
                continue
            write(thread_id, updated)
            applied = True
        return ("tool" if applied else "once"), stamps

    @staticmethod
    def _decision_ack(lang: Locale, *, approve: bool, sticky: ApprovalSticky) -> str:
        if not approve:
            return tr("hitl.rejected_ack", lang)
        if sticky == "tool":
            return tr("hitl.approved_tool_ack", lang)
        if sticky == "all":
            return tr("hitl.approved_all_ack", lang)
        return tr("hitl.approved_ack", lang)

    def _resolve_slash_record(
        self,
        ctx: SlashCtx,
        *,
        approve: bool,
        arg: str,
        lang: Locale,
    ) -> HitlPendingRecord | MessageEvent | None:
        if approve and arg:
            record = self._store.get_pending(
                arg,
                session_key=ctx.session_key,
                agent_id=ctx.agent_id,
            )
            if record is None:
                return MessageEvent.text(tr("hitl.invalid_pending_id", lang, pending_id=arg))
            return record

        record = self._store.resolve_for_session(
            ctx.session_key,
            None,
            agent_id=ctx.agent_id,
        )
        if record is not None and record.user_id != ctx.user_id:
            return MessageEvent.text(tr("hitl.not_owner", lang))
        if record is not None and record.status == "expired":
            return MessageEvent.text(tr("hitl.expired", lang))
        return record

    async def _iter_pending_list(self, ctx: SlashCtx, lang: Locale) -> AsyncIterator[MessageEvent]:
        rows = self._store.list_pending_for_session(ctx.session_key, agent_id=ctx.agent_id)
        if not rows:
            yield MessageEvent.text(tr("hitl.pending_empty", lang))
            return
        bullets = [
            tr(
                "hitl.pending_line",
                lang,
                pending_id=row.pending_id,
                count=len(row.action_requests),
            )
            for row in rows
        ]
        yield MessageEvent.text(markdown_bullets(tr("hitl.pending_title", lang), bullets))
