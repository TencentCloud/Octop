"""Dashboard chat over WebSocket — routes turns through Gateway / GlobalProcessor."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import uuid
from typing import Any

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from pydantic import ValidationError
from starlette.websockets import WebSocketState

from octop.api.common.agent import assert_agent_access
from octop.api.deps import resolve_user_from_token
from octop.api.routers.chat.models import UserTurnWsFrame
from octop.api.routers.chat.sse import dumps_ws_frame
from octop.api.routers.chat.turn import (
    build_dashboard_inbound,
    prepare_dashboard_turn,
    turn_has_content,
)
from octop.infra.agents.middleware.live_control import MODEL_CALLS
from octop.infra.agents.teams import is_team_agent
from octop.infra.agents.teams.team_manager import subscribe_with_member_catchup
from octop.infra.bridge.ids import parse_bridge_agent_id
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.steer import SteerAdmitOk, SteerAdmitReject, SteerCoordinator
from octop.infra.gateway.steer.types import preview_text
from octop.infra.gateway.threads import thread_visible_to
from octop.infra.gateway.ws import WS_CHANNEL_ID
from octop.infra.utils.locale import resolve_request_locale

logger = logging.getLogger(__name__)

router = APIRouter()


def _ws_thread_visible(row: Any, agent_id: str, user_id: int) -> bool:
    return row is not None and row.agent_id == agent_id and thread_visible_to(row, user_id)


def _prepare_error_frame(exc: OctopError) -> dict[str, Any]:
    """Error frame for a turn rejected before it started.

    The code lets the chat offer a fix; for connectors waiting for
    authorization the details say which ones.
    """
    frame: dict[str, Any] = {"type": "error", "message": str(exc), "error_code": exc.code.value}
    if exc.code == ErrorCode.CONNECTOR_AUTH_REQUIRED:
        frame["error_details"] = exc.details
    return frame


@router.websocket("/workspaces/{workspace_id}/chat/ws")
async def workspace_chat_ws(
    websocket: WebSocket,
    workspace_id: str,
    token: str | None = Query(default=None),
) -> None:
    """Bidirectional decoupled project chat WebSocket (optional expert overlay)."""
    await dashboard_chat_ws(websocket, agent_id=workspace_id, token=token)


@router.websocket("/agents/{agent_id}/chat/ws")
async def dashboard_chat_ws(
    websocket: WebSocket,
    agent_id: str,
    token: str | None = Query(default=None),
) -> None:
    """Bidirectional Dashboard chat. Wire protocol mirrors harness stream chunks."""
    server = websocket.app.state.octop_server
    if not token:
        await websocket.close(code=4001, reason="missing token")
        return

    try:
        user = resolve_user_from_token(server, token)
    except OctopError as exc:
        await websocket.close(code=4001, reason=f"auth: {exc.code.value}")
        return

    bridge_ref = parse_bridge_agent_id(agent_id)
    if bridge_ref is not None:
        await _bridge_chat_ws(websocket, server=server, user=user, ref=bridge_ref)
        return

    assert server.app_runtime is not None  # noqa: S101
    gateway = server.app_runtime.gateway
    hub = gateway.ws_hub
    channel_manager = gateway.channel_manager
    if channel_manager is None:
        await websocket.close(code=1011, reason="gateway not ready")
        return

    try:
        from octop.api.common.project_workspace import require_user_workspace  # noqa: PLC0415
        from octop.infra.agents.project_runtime import is_project_runtime_id  # noqa: PLC0415

        ws_repo = getattr(getattr(server, "services", None), "workspace_repo", None)
        project = is_project_runtime_id(agent_id, ws_repo)
        if project:
            require_user_workspace(agent_id, user_id=user.id, server=server)
        else:
            assert_agent_access(server, agent_id, user)
    except OctopError as exc:
        code = 4003 if exc.code == ErrorCode.FORBIDDEN else 4404
        await websocket.close(code=code, reason=str(exc.code.value))
        return

    connection_id = uuid.uuid4().hex
    await websocket.accept()

    async def send_frame(frame: dict[str, Any]) -> None:
        if websocket.application_state != WebSocketState.CONNECTED:
            return
        payload = await dumps_ws_frame(frame)
        if websocket.application_state != WebSocketState.CONNECTED:
            return
        await websocket.send_text(payload)

    hub.register(connection_id, send_frame)

    try:
        while websocket.application_state == WebSocketState.CONNECTED:
            raw = await websocket.receive_text()
            try:
                payload = json.loads(raw)
            except json.JSONDecodeError:
                payload = {"type": "user_turn", "text": raw}

            if not isinstance(payload, dict):
                continue

            msg_type = str(payload.get("type") or "user_turn")
            if msg_type == "ping":
                await send_frame({"type": "pong"})
                continue

            if msg_type == "subscribe":
                thread_id = str(payload.get("thread_id") or "").strip()
                if not thread_id:
                    await send_frame({"type": "error", "message": "subscribe requires thread_id"})
                    continue
                row = gateway.thread_registry.get_thread(thread_id)
                if not _ws_thread_visible(row, agent_id, user.id):
                    await send_frame(
                        {"type": "error", "message": f"thread {thread_id!r} not found"},
                    )
                    continue

                def _subscribe(tid: str = thread_id, cid: str = connection_id) -> None:
                    hub.subscribe(tid, cid)

                await subscribe_with_member_catchup(
                    gateway,
                    thread_id,
                    subscribe=_subscribe,
                    send=send_frame,
                )
                await send_frame(
                    {
                        "type": "turn_status",
                        "thread_id": thread_id,
                        "active": hub.is_streaming_turn(thread_id),
                    },
                )
                expired = gateway.steer.sweep_expired(thread_id)
                if expired is not None:
                    await send_frame(
                        {
                            "type": "steer.discarded",
                            "seq": expired.seq,
                            "client_pending_ids": expired.client_pending_ids,
                            "pending_ids": expired.pending_ids,
                            "turn_id": expired.turn_id,
                            "reason": expired.reason,
                            "thread_id": thread_id,
                        }
                    )
                for frame in gateway.steer.snapshot_frames(thread_id):
                    await send_frame({**frame, "thread_id": thread_id})
                continue

            if msg_type == "cancel":
                thread_id = str(payload.get("thread_id") or "").strip()
                if not thread_id:
                    await send_frame({"type": "error", "message": "cancel requires thread_id"})
                    continue
                row = gateway.thread_registry.get_thread(thread_id)
                if not _ws_thread_visible(row, agent_id, user.id):
                    await send_frame(
                        {"type": "error", "message": f"thread {thread_id!r} not found"},
                    )
                    continue
                discarded = gateway.cancel_thread_turn(agent_id, thread_id)
                if discarded is not None:
                    await hub.push_to_thread(
                        thread_id,
                        {
                            "type": "steer.discarded",
                            "seq": discarded.seq,
                            "client_pending_ids": discarded.client_pending_ids,
                            "pending_ids": discarded.pending_ids,
                            "turn_id": discarded.turn_id,
                            "reason": discarded.reason,
                            "thread_id": thread_id,
                        },
                    )
                continue

            if msg_type == "steer_remove":
                await _handle_steer_remove(
                    payload,
                    gateway=gateway,
                    hub=hub,
                    send_frame=send_frame,
                    agent_id=agent_id,
                    user_id=user.id,
                )
                continue

            resume_of = ""
            if msg_type == "resume_turn":
                thread_id = str(payload.get("thread_id") or "")
                resume_of = str(payload.get("expected_turn_id") or "")
                previous = gateway.thread_registry.get_thread(thread_id)
                saved = json.loads(getattr(previous, "last_turn_json", None) or "{}")
                if (
                    not resume_of
                    or not previous
                    or previous.agent_id != agent_id
                    or previous.user_id != user.id
                    or saved.get("_owner") != user.id
                    or saved.get("id") != resume_of
                    or not saved.get("can_resume")
                    or hub.is_turn_active(thread_id)
                    or _thread_hitl_paused(gateway, thread_id, agent_id)
                ):
                    await send_frame({"type": "resume.rejected", "thread_id": thread_id})
                    continue
                payload = {**saved.get("_options", {}), "thread_id": thread_id}
                msg_type = "user_turn"
            if msg_type != "user_turn":
                await send_frame({"type": "error", "message": f"unknown message type: {msg_type}"})
                continue

            try:
                frame = UserTurnWsFrame.model_validate({**payload, "type": "user_turn"})
            except ValidationError as exc:
                await send_frame({"type": "error", "message": str(exc)})
                await send_frame({"type": "done"})
                continue

            turn = frame.to_turn_body()
            # Resolve thread early so busy routing can run before prepare.
            try:
                device_meta: dict[str, Any] = {}
                if frame.device_id:
                    if (
                        project
                        or frame.workspace_id
                        or frame.expert_id
                        or frame.target_agent_ids
                        or frame.surface
                        or payload.get("local_directory")
                        or is_team_agent(server.app_runtime.agent_registry.get_row(agent_id))
                    ):
                        raise OctopError(ErrorCode.FORBIDDEN, "unsupported device context")
                    manager = server.app_runtime.bridge_manager
                    if manager is None:
                        raise OctopError(ErrorCode.BRIDGE_NOT_CONNECTED, "device offline")
                    device_meta = manager.devices.turn_metadata(frame.device_id, user.id)
                prepared_early = await prepare_dashboard_turn(
                    server,
                    agent_id=agent_id,
                    user=user,
                    turn=turn,
                )
                if device_meta and (prepared_early.workspace_id or prepared_early.workspace_cwd):
                    raise OctopError(ErrorCode.FORBIDDEN, "device conflicts with project workspace")
            except OctopError as exc:
                await send_frame(_prepare_error_frame(exc))
                await send_frame({"type": "done"})
                continue

            # Subscribe before any further await: steer admission (and any
            # concurrently running turn on this thread) pushes frames the
            # moment control yields, and push_to_thread drops frames for
            # connections that are not subscribed yet.
            hub.subscribe(prepared_early.thread_id, connection_id)

            thread_row = gateway.thread_registry.get_thread(prepared_early.thread_id)
            if gateway.steer.blocks_other_sender(prepared_early.thread_id, user.id) and bool(
                getattr(thread_row, "contributed", False)
            ):
                await send_frame(_busy_frame(gateway, prepared_early.thread_id, frame))
                continue

            # A running resume owns its park, but Live Control can unpark to
            # accept corrections. Let steer.admit check the current turn phase.
            hitl_paused = _has_pending_hitl(gateway, prepared_early.thread_id, agent_id)
            if not hitl_paused and not _dashboard_resume_active(gateway, prepared_early.thread_id):
                # A turn parked at an HITL interrupt leaves ``phase='hitl_paused'``
                # behind so follow-ups queue behind the approval. If the approval
                # was resolved elsewhere (another tab / reload) or never reached
                # this client, every new message would be rejected as a steer and
                # the chat deadlocks. No pending request → drop the stale park so
                # this message starts a fresh turn instead.
                _clear_stale_hitl_park(gateway, prepared_early.thread_id)

            steered = await _maybe_admit_steer(
                text=(turn.text or "").strip() or _plain_text_from_turn(turn),
                thread_id=prepared_early.thread_id,
                delivery=turn.delivery or "auto",
                client_pending_id=turn.client_pending_id,
                expected_turn_id=turn.expected_turn_id,
                steer=gateway.steer,
                hub=hub,
                send_frame=send_frame,
                hitl_paused=hitl_paused,
                content_blocks=_steer_blocks_from_turn(turn),
            )
            if steered:
                continue
            # A restored card may have no in-memory park, or the sweep above
            # may have removed it. Do not enqueue over a running resume.
            if _dashboard_resume_active(gateway, prepared_early.thread_id):
                await send_frame(_busy_frame(gateway, prepared_early.thread_id, frame))
                continue

            if not resume_of and not turn_has_content(turn):
                await send_frame({"type": "error", "message": "empty message"})
                await send_frame({"type": "done"})
                continue

            inbound = build_dashboard_inbound(
                agent_id=agent_id,
                user_id=user.id,
                prepared=prepared_early,
                turn=turn,
                ws_connection_id=connection_id,
                user_is_admin=bool(getattr(user, "is_admin", False)),
            )
            if device_meta:
                inbound.metadata = {**(inbound.metadata or {}), **device_meta}
            if resume_of:
                inbound.metadata = {**(inbound.metadata or {}), "_resume_of": resume_of}
            channel_manager.enqueue(WS_CHANNEL_ID, inbound)

    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("dashboard chat ws error agent=%s", agent_id)
        if websocket.application_state == WebSocketState.CONNECTED:
            with contextlib.suppress(Exception):
                await send_frame({"type": "error", "message": "internal error"})
    finally:
        # Disconnect must not cancel an in-flight turn — clients may reconnect and
        # subscribe to continue receiving subsequent chunks (weak stream resume).
        hub.unregister(connection_id)
        if websocket.application_state == WebSocketState.CONNECTED:
            with contextlib.suppress(Exception):
                await websocket.close()


async def _bridge_chat_ws(
    websocket: WebSocket,
    *,
    server: Any,
    user: Any,
    ref: Any,
) -> None:
    """Relay dashboard chat frames to a remote agent over Bridge WS."""
    rt = server.app_runtime
    mgr = getattr(rt, "bridge_manager", None) if rt is not None else None
    if mgr is None:
        await websocket.close(code=1011, reason="bridge not ready")
        return
    try:
        mgr.get_usable(ref.connection_id, user.id)
        mgr.require_session(ref.connection_id)
    except OctopError as exc:
        await websocket.close(code=1011, reason=str(exc.code.value))
        return

    await websocket.accept()
    locale = resolve_request_locale(websocket)

    async def send_frame(frame: dict[str, Any]) -> None:
        if websocket.application_state != WebSocketState.CONNECTED:
            return
        payload = await dumps_ws_frame(frame)
        if websocket.application_state != WebSocketState.CONNECTED:
            return
        await websocket.send_text(payload)

    listen_task: asyncio.Task[None] | None = None
    listen_thread_id = ""
    turn_tasks: set[asyncio.Task[None]] = set()
    host_turn_task: asyncio.Task[None] | None = None
    host_turn_ended = False
    last_thread_id = ""

    async def close_if_link_lost(exc: OctopError) -> None:
        """Nothing arrives on this socket any more once the bridge is gone.

        Left open it still looks subscribed, so the page would not attach again
        when the bridge is back, while the turn over there goes on.
        """
        if exc.code != ErrorCode.BRIDGE_NOT_CONNECTED:
            return
        if websocket.application_state == WebSocketState.CONNECTED:
            with contextlib.suppress(Exception):
                await websocket.close(code=1011, reason=str(exc.code.value))

    async def stop_listen() -> None:
        nonlocal listen_task
        task = listen_task
        listen_task = None
        if task is None or task.done():
            return
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task

    def start_listen(thread_id: str) -> None:
        nonlocal listen_task, listen_thread_id
        tid = (thread_id or "").strip()
        if not tid:
            return
        prev = listen_task
        if prev is not None and not prev.done():
            prev.cancel()

        async def _run() -> None:
            try:
                await mgr.relay_user_listen(
                    connection_id=ref.connection_id,
                    owner_user_id=user.id,
                    remote_agent_id=ref.remote_agent_id,
                    thread_id=tid,
                    on_frame=send_frame,
                )
            except asyncio.CancelledError:
                raise
            except OctopError as exc:
                logger.warning("bridge chat listen ended: %s", exc)
                await close_if_link_lost(exc)
            except Exception:
                logger.exception("bridge chat listen failed")

        listen_thread_id = tid
        listen_task = asyncio.create_task(_run(), name=f"bridge-listen-{tid}")
        if prev is not None and not prev.done():

            async def _await_prev() -> None:
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await prev

            asyncio.create_task(_await_prev(), name="bridge-listen-cancel")

    def ensure_listen(thread_id: str) -> None:
        tid = (thread_id or "").strip()
        if not tid:
            return
        if listen_task is not None and not listen_task.done() and listen_thread_id == tid:
            return
        start_listen(tid)

    async def run_turn(turn_payload: dict[str, Any], *, is_host: bool) -> None:
        nonlocal last_thread_id, host_turn_ended
        resolved_thread_id = str(turn_payload.get("thread_id") or "").strip()

        async def capture(frame: dict[str, Any]) -> None:
            nonlocal resolved_thread_id, host_turn_ended
            kind = str(frame.get("type") or "")
            if kind == "thread":
                tid = str(frame.get("thread_id") or "").strip()
                if tid:
                    resolved_thread_id = tid
            if is_host and kind == "turn.ended":
                host_turn_ended = True
            # Keep forwarding after host ``turn.ended``. Member tokens use
            # this same subscriber; handing the room to a second listen
            # drops them.
            await send_frame(frame)

        try:
            await mgr.relay_user_turn(
                connection_id=ref.connection_id,
                owner_user_id=user.id,
                remote_agent_id=ref.remote_agent_id,
                turn_payload=turn_payload,
                on_frame=capture,
            )
        except asyncio.CancelledError:
            raise
        except OctopError as exc:
            # Once the turn finished only the idle room subscriber goes down with
            # the link, and there is nothing to report as failed.
            if not (is_host and host_turn_ended):
                await send_frame({"type": "error", "message": exc.localized_message(locale)})
                await send_frame({"type": "done"})
            await close_if_link_lost(exc)
        except Exception:
            logger.exception("bridge chat relay failed")
            await send_frame({"type": "error", "message": "bridge turn failed"})
            await send_frame({"type": "done"})
        else:
            # Peer closed the turn (older peer). Re-attach so a late member
            # flush still has a room socket.
            if is_host:
                ensure_listen(resolved_thread_id or last_thread_id)
        finally:
            if resolved_thread_id:
                last_thread_id = resolved_thread_id

    def spawn_turn(turn_payload: dict[str, Any], *, is_host: bool) -> asyncio.Task[None]:
        task = asyncio.create_task(
            run_turn(turn_payload, is_host=is_host),
            name="bridge-chat-turn",
        )
        turn_tasks.add(task)

        def _cleanup(done: asyncio.Task[None]) -> None:
            turn_tasks.discard(done)
            with contextlib.suppress(asyncio.CancelledError, Exception):
                done.exception()

        task.add_done_callback(_cleanup)
        return task

    async def release_held_host() -> None:
        nonlocal host_turn_task
        task = host_turn_task
        if task is None or task.done() or not host_turn_ended:
            return
        host_turn_task = None
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task

    try:
        while websocket.application_state == WebSocketState.CONNECTED:
            raw = await websocket.receive_text()
            try:
                payload = json.loads(raw)
            except json.JSONDecodeError:
                payload = {"type": "user_turn", "text": raw}
            if not isinstance(payload, dict):
                continue
            msg_type = str(payload.get("type") or "user_turn")
            if msg_type == "ping":
                await send_frame({"type": "pong"})
                continue
            if msg_type == "subscribe":
                thread_id = str(payload.get("thread_id") or "").strip()
                last_thread_id = thread_id or last_thread_id
                if host_turn_task is not None and not host_turn_task.done() and not host_turn_ended:
                    continue
                await release_held_host()
                await stop_listen()
                start_listen(thread_id)
                continue
            if msg_type == "cancel":
                thread_id = str(payload.get("thread_id") or last_thread_id).strip()
                if not thread_id:
                    await send_frame({"type": "error", "message": "cancel requires thread_id"})
                    continue
                try:
                    await mgr.relay_turn_cancel(
                        connection_id=ref.connection_id,
                        owner_user_id=user.id,
                        remote_agent_id=ref.remote_agent_id,
                        thread_id=thread_id,
                        on_frame=send_frame,
                    )
                except OctopError as exc:
                    await send_frame({"type": "error", "message": str(exc)})
                except Exception:
                    logger.exception("bridge chat cancel failed")
                    await send_frame({"type": "error", "message": "bridge cancel failed"})
                continue
            if msg_type == "steer_remove":
                try:
                    await mgr.relay_turn_steer_remove(
                        connection_id=ref.connection_id,
                        owner_user_id=user.id,
                        remote_agent_id=ref.remote_agent_id,
                        payload=payload,
                        on_frame=send_frame,
                    )
                except OctopError as exc:
                    await send_frame({"type": "error", "message": str(exc)})
                except Exception:
                    logger.exception("bridge chat steer_remove failed")
                    await send_frame({"type": "error", "message": "bridge steer_remove failed"})
                continue
            if msg_type != "user_turn":
                await send_frame({"type": "error", "message": f"unknown message type: {msg_type}"})
                continue
            try:
                frame = UserTurnWsFrame.model_validate({**payload, "type": "user_turn"})
            except ValidationError as exc:
                await send_frame({"type": "error", "message": str(exc)})
                await send_frame({"type": "done"})
                continue
            turn = frame.to_turn_body()
            if frame.device_id:
                await send_frame(
                    _prepare_error_frame(
                        OctopError(ErrorCode.FORBIDDEN, "unsupported device context")
                    )
                )
                await send_frame({"type": "done"})
                continue
            if not turn_has_content(turn):
                await send_frame({"type": "error", "message": "empty message"})
                await send_frame({"type": "done"})
                continue
            turn_payload = frame.model_dump(exclude_none=True)
            turn_payload.pop("type", None)
            local_directory = payload.get("local_directory")
            if isinstance(local_directory, str) and local_directory.strip():
                turn_payload["local_directory"] = local_directory.strip()
            last_thread_id = str(turn.thread_id or last_thread_id).strip()
            if host_turn_task is not None and not host_turn_task.done():
                if host_turn_ended:
                    await release_held_host()
                else:
                    spawn_turn(turn_payload, is_host=False)
                    continue
            # One room pipe: the turn subscriber stays up after host
            # ``turn.ended`` and forwards member frames. A second listen
            # would duplicate the host stream.
            await stop_listen()
            host_turn_ended = False
            host_turn_task = spawn_turn(turn_payload, is_host=True)
    except WebSocketDisconnect:
        pass
    finally:
        await stop_listen()
        pending = list(turn_tasks)
        for task in pending:
            task.cancel()
        for task in pending:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task
        if websocket.application_state == WebSocketState.CONNECTED:
            with contextlib.suppress(Exception):
                await websocket.close()


def _steer_blocks_from_turn(turn: Any) -> list[dict[str, Any]]:
    """Image/file blocks already uploaded under workspace ``inbound/``."""
    messages = getattr(turn, "messages", None) or []
    content: Any = None
    for message in reversed(messages):
        if not isinstance(message, dict):
            continue
        if str(message.get("role") or "").lower() != "user":
            continue
        content = message.get("content")
        break
    if not isinstance(content, list):
        return []
    blocks: list[dict[str, Any]] = []
    for block in content:
        if not isinstance(block, dict):
            continue
        kind = str(block.get("type") or "")
        if kind not in ("image", "file", "image_url"):
            continue
        path = block.get("workspace_path") or block.get("workspacePath")
        if not isinstance(path, str) or not path.strip():
            continue
        source_raw = block.get("source")
        source: dict[str, Any] = source_raw if isinstance(source_raw, dict) else {}
        media = block.get("media_type") or block.get("mime_type") or source.get("media_type")
        filename = block.get("filename") or block.get("name") or ""
        blocks.append(
            {
                "type": "image" if kind in ("image", "image_url") else "file",
                "workspace_path": path.strip(),
                "filename": str(filename).strip(),
                "media_type": str(media).strip() if isinstance(media, str) else "",
            }
        )
    return blocks


def _plain_text_from_turn(turn: Any) -> str:
    text = (getattr(turn, "text", None) or "").strip()
    if text:
        return text
    messages = getattr(turn, "messages", None) or []
    if not messages:
        return ""
    last = messages[-1]
    if not isinstance(last, dict):
        return ""
    content = last.get("content")
    if isinstance(content, str):
        return content.strip()
    return ""


def _clear_stale_hitl_park(gateway: Any, thread_id: str) -> None:
    """Drop a leftover ``hitl_paused`` steer park when no approval is pending.

    Kept separate from ``_thread_hitl_paused`` so the probe stays read-only and
    the mutation is obvious at the call site.
    """
    steer = getattr(gateway, "steer", None)
    get_state = getattr(steer, "get_state", None)
    if steer is None or not callable(get_state):
        return
    try:
        state = get_state(thread_id)
    except Exception:
        logger.exception("hitl park probe failed thread=%s", thread_id)
        return
    if state is None or getattr(state, "phase", None) != "hitl_paused":
        return
    try:
        steer.discard(thread_id, reason="hitl_paused")
        logger.info("cleared stale hitl park thread=%s", thread_id)
    except Exception:
        logger.exception("failed to clear stale hitl park thread=%s", thread_id)


def _ws_client_message_id(frame: UserTurnWsFrame) -> str | None:
    for item in frame.messages or []:
        raw = item.get("id") if isinstance(item, dict) else None
        if isinstance(raw, str) and raw.strip():
            return raw.strip()
    return None


def _busy_frame(gateway: Any, thread_id: str, frame: UserTurnWsFrame) -> dict[str, Any]:
    active = gateway.steer.get_state(thread_id)
    return {
        "type": "turn.busy",
        "thread_id": thread_id,
        "reason": "shared_turn_busy",
        "message_id": _ws_client_message_id(frame),
        "client_pending_id": frame.client_pending_id,
        "active_turn_id": active.turn_id if active is not None else None,
    }


def _dashboard_resume_active(gateway: Any, thread_id: str) -> bool:
    processor = getattr(gateway, "processor", None)
    hitl = getattr(processor, "hitl_coordinator", None) if processor is not None else None
    # The card is resolved before the graph resumes. Preserve its steer park
    # until the processor has finished or registered a follow-up approval.
    active = getattr(hitl, "dashboard_resume_active", None)
    return callable(active) and active(thread_id) is True


def _thread_hitl_paused(gateway: Any, thread_id: str, agent_id: str) -> bool:
    return _dashboard_resume_active(gateway, thread_id) or _has_pending_hitl(
        gateway, thread_id, agent_id
    )


def _has_pending_hitl(gateway: Any, thread_id: str, agent_id: str) -> bool:
    processor = getattr(gateway, "processor", None)
    hitl = getattr(processor, "hitl_coordinator", None) if processor is not None else None
    store = getattr(hitl, "store", None) if hitl is not None else None
    resolve = getattr(store, "resolve_pending_for_thread", None)
    if resolve is None:
        return False
    try:
        return resolve(thread_id, agent_id=agent_id) is not None
    except Exception:
        logger.exception("hitl pause probe failed thread=%s", thread_id)
        return False


async def _maybe_admit_steer(
    *,
    text: str,
    thread_id: str,
    delivery: str,
    client_pending_id: str | None,
    expected_turn_id: str | None,
    steer: SteerCoordinator,
    hub: Any,
    send_frame: Any,
    hitl_paused: bool,
    content_blocks: list[dict[str, Any]] | None = None,
) -> bool:
    """Return True when the frame was handled as a steer (queued/rejected/idle-bypass False)."""
    if delivery not in ("auto", "steer", "follow_up"):
        delivery = "auto"
    expired = steer.sweep_expired(thread_id)
    if expired is not None:
        await hub.push_to_thread(
            thread_id,
            {
                "type": "steer.discarded",
                "seq": expired.seq,
                "client_pending_ids": expired.client_pending_ids,
                "pending_ids": expired.pending_ids,
                "turn_id": expired.turn_id,
                "reason": expired.reason,
                "thread_id": thread_id,
            },
        )
    if not steer.is_active(thread_id) and delivery != "steer" and delivery != "follow_up":
        return False
    if not steer.is_active(thread_id) and delivery == "follow_up":
        return False

    result = steer.admit(
        thread_id,
        text=text,
        client_pending_id=client_pending_id,
        expected_turn_id=expected_turn_id,
        delivery=delivery,  # type: ignore[arg-type]
        hitl_paused=hitl_paused,
        content_blocks=content_blocks,
    )
    if result is None:
        return False

    if isinstance(result, SteerAdmitReject):
        # Never emit type=error here — that frame lands on the live turn
        # socket and the Dashboard treats it as a stream failure bubble
        # (``client_pending_id_required`` / expected_turn_id_*).
        await hub.push_to_thread(
            thread_id,
            {
                "type": "steer.rejected",
                "seq": result.seq,
                "client_pending_id": result.client_pending_id,
                "reason": result.reason,
                "active_turn_id": result.turn_id,
                "thread_id": thread_id,
                "gateway_class": bool(
                    result.gateway_class or SteerCoordinator.is_gateway_reason(result.reason)
                ),
            },
        )
        await send_frame(
            {
                "type": "steer.ack",
                "status": "rejected",
                "reason": result.reason,
                "client_pending_id": result.client_pending_id,
                "turn_id": result.turn_id,
                "thread_id": thread_id,
            }
        )
        return True

    if not isinstance(result, SteerAdmitOk):  # pragma: no cover - defensive
        raise TypeError(f"unexpected steer admit result: {result!r}")
    await send_frame(
        {
            "type": "steer.ack",
            "status": result.status,
            "turn_id": result.turn_id,
            "pending_id": result.pending_id,
            "client_pending_id": result.client_pending_id,
            "message_id": result.message_id,
            "thread_id": thread_id,
        }
    )
    if result.emit_queued and result.seq is not None:
        MODEL_CALLS.poke(thread_id)
        await hub.push_to_thread(
            thread_id,
            {
                "type": "steer.queued",
                "seq": result.seq,
                "client_pending_id": result.client_pending_id,
                "pending_id": result.pending_id,
                "turn_id": result.turn_id,
                "queue_length": result.queue_length,
                "preview": preview_text(text),
                "thread_id": thread_id,
            },
        )
    return True


async def _handle_steer_remove(
    payload: dict[str, Any],
    *,
    gateway: Any,
    hub: Any,
    send_frame: Any,
    agent_id: str,
    user_id: int,
) -> None:
    thread_id = str(payload.get("thread_id") or "").strip()
    turn_id = str(payload.get("turn_id") or "").strip()
    client_pending_id = str(payload.get("client_pending_id") or "").strip()
    pending_id = str(payload.get("pending_id") or "").strip()
    if not thread_id or not turn_id:
        await send_frame(
            {
                "type": "steer.ack",
                "status": "rejected",
                "reason": "turn_id_required",
                "client_pending_id": client_pending_id or None,
                "thread_id": thread_id or None,
            }
        )
        return
    row = gateway.thread_registry.get_thread(thread_id)
    if not _ws_thread_visible(row, agent_id, user_id):
        await send_frame(
            {
                "type": "steer.ack",
                "status": "rejected",
                "reason": "forbidden",
                "client_pending_id": client_pending_id or None,
                "thread_id": thread_id,
            }
        )
        return
    if not client_pending_id or not pending_id:
        await send_frame(
            {
                "type": "steer.ack",
                "status": "rejected",
                "reason": "client_pending_id_required",
                "client_pending_id": client_pending_id or None,
                "thread_id": thread_id,
            }
        )
        return
    result = gateway.steer.remove(
        thread_id,
        turn_id=turn_id,
        client_pending_id=client_pending_id,
        pending_id=pending_id,
    )
    await send_frame(
        {
            "type": "steer.ack",
            "status": "removed",
            "turn_id": result.turn_id,
            "pending_id": result.pending_id,
            "client_pending_id": result.client_pending_id,
            "already_drained": result.already_drained or None,
            "already_gone": result.already_gone or None,
            "thread_id": thread_id,
        }
    )
    if result.emit_removed and result.seq is not None:
        await hub.push_to_thread(
            thread_id,
            {
                "type": "steer.removed",
                "seq": result.seq,
                "client_pending_id": result.client_pending_id,
                "pending_id": result.pending_id,
                "turn_id": result.turn_id,
                "already_drained": result.already_drained or None,
                "already_gone": result.already_gone or None,
                "thread_id": thread_id,
            },
        )
