"""Dashboard turn preparation (thread, MCP, skills, InboundMessage)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from octop_gateway.models import (
    ChannelSubject,
    ContentPart,
    FileContent,
    ImageContent,
    InboundMessage,
    TextContent,
)

from octop.api.common.agent import require_agent_row
from octop.api.common.project_workspace import (
    normalize_and_validate_host_dir,
    require_live_workspace_dir,
    validate_agent_for_workspace_dir,
)
from octop.api.common.validators import validate_chat_mcp_servers, validate_chat_skills
from octop.api.routers.chat.models import ChatTurnBody
from octop.infra.agents.middleware.expert_overlay import EXPERT_ID_KEY
from octop.infra.agents.middleware.project_workspace import WORKSPACE_CWD_KEY, WORKSPACE_ID_KEY
from octop.infra.agents.project_runtime import (
    is_project_runtime_id,
    is_ungrouped_runtime_id,
    require_ungrouped_runtime_access,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.media.attachment_hints import (
    inbound_attachments_from_parts,
    is_vision_attachment,
)
from octop.infra.gateway.media.inbound_store import inbound_rel_path
from octop.infra.gateway.process.message_keys import (
    COMPOSER_CTX_KEY,
    INBOUND_ATTACHMENTS_KEY,
    build_composer_context,
)
from octop.infra.gateway.process.usage_record import extract_usage_from_chunk
from octop.infra.gateway.threads import ThreadRegistry, thread_visible_to
from octop.infra.gateway.ws import WS_CHANNEL_ID

__all__ = [
    "COMPOSER_CTX_KEY",
    "INBOUND_ATTACHMENTS_KEY",
    "build_composer_context",
    "build_dashboard_inbound",
    "content_parts_from_dashboard_turn",
    "extract_usage_from_chunk",
    "prepare_dashboard_turn",
    "turn_has_content",
]


@dataclass
class PreparedDashboardTurn:
    thread_id: str
    session_key: str
    mcp_servers: list[str] | None
    skills: list[str] | None
    model_ref: str | None
    inbound_content: list[ContentPart]
    composer_context: dict[str, Any] | None
    inbound_attachments: list[dict[str, str]]
    workspace_id: str | None = None
    workspace_cwd: str | None = None
    expert_id: str | None = None


def _workspace_snapshot_json(
    path: str,
    *,
    storage_kind: str = "host_dir",
    storage_backend_name: str | None = None,
) -> str:
    import json  # noqa: PLC0415

    payload: dict[str, Any] = {"storage_kind": storage_kind, "path": path}
    if storage_backend_name:
        payload["storage_backend_name"] = storage_backend_name
    return json.dumps(payload, ensure_ascii=False)


async def _resolve_turn_workspace_binding(
    server: Any,
    *,
    agent_id: str,
    user: Any,
    thread_registry: Any,
    thread_id: str,
    requested_workspace_id: str | None,
    is_project_rt: bool = False,
    expert_id: str | None = None,
) -> tuple[str | None, str | None]:
    row = thread_registry.get_thread(thread_id)
    if row is not None and row.cwd:
        if is_project_rt and row.workspace_id:
            ws_repo = getattr(getattr(server, "services", None), "workspace_repo", None)
            ws_row = (
                ws_repo.get_for_user(row.workspace_id, user.id) if ws_repo is not None else None
            )
            kind = (getattr(ws_row, "storage_kind", None) or "host_dir").strip().lower()
            if kind in {"sandbox", "remote_storage"}:
                if expert_id is not None and expert_id != row.expert_id:
                    thread_repo = getattr(getattr(server, "services", None), "thread_repo", None)
                    if thread_repo is not None:
                        thread_repo.set_expert(thread_id, expert_id)
                return row.workspace_id, row.cwd
        live_dir = normalize_and_validate_host_dir(
            row.cwd,
            user_id=user.id,
            server=server,
            require_project_data_drive=is_project_rt,
        )
        if not is_project_rt:
            validate_agent_for_workspace_dir(agent_id, live_dir, user=user, server=server)
        if is_project_rt and expert_id is not None and expert_id != row.expert_id:
            thread_repo = getattr(getattr(server, "services", None), "thread_repo", None)
            if thread_repo is not None:
                thread_repo.set_expert(thread_id, expert_id)
        return row.workspace_id, str(live_dir)

    target_ws_id = requested_workspace_id or (
        agent_id if (is_project_rt and not is_ungrouped_runtime_id(agent_id)) else None
    )
    if target_ws_id:
        if is_project_rt:
            from octop.api.common.project_workspace import resolve_user_project_workspace

            resolved = resolve_user_project_workspace(
                target_ws_id, user_id=user.id, server=server, instantiate_backend=False
            )
            ws = resolved.row
            pinned_cwd = (
                str(resolved.local_dir)
                if resolved.local_dir is not None
                else (ws.location or ws.path)
            )
            snapshot = _workspace_snapshot_json(
                pinned_cwd,
                storage_kind=ws.storage_kind or "host_dir",
                storage_backend_name=ws.storage_backend_name,
            )
        else:
            ws, live_dir = require_live_workspace_dir(target_ws_id, user_id=user.id, server=server)
            validate_agent_for_workspace_dir(agent_id, live_dir, user=user, server=server)
            pinned_cwd = str(live_dir)
            snapshot = _workspace_snapshot_json(pinned_cwd)
        thread_repo = getattr(getattr(server, "services", None), "thread_repo", None)
        if thread_repo is not None:
            kwargs: dict[str, Any] = {
                "workspace_id": ws.workspace_id,
                "cwd": pinned_cwd,
                "workspace_snapshot_json": snapshot,
            }
            if expert_id is not None:
                kwargs["expert_id"] = expert_id
            thread_repo.set_workspace(thread_id, **kwargs)
        return ws.workspace_id, pinned_cwd
    return None, None


async def resolve_thread_id(
    *,
    agent_id: str,
    user_id: int,
    thread_registry: Any,
    thread_id: str | None,
    session_key: str | None,
    requested_workspace_id: str | None = None,
) -> tuple[str, str]:
    sk = session_key or ThreadRegistry.dashboard_key(agent_id=agent_id, user_id=user_id)
    if thread_id:
        row = thread_registry.get_thread(thread_id)
        if row is None or row.agent_id != agent_id:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"thread {thread_id!r} not found")
        if not thread_visible_to(row, user_id):
            raise OctopError(ErrorCode.FORBIDDEN, "thread not owned by user")
        if row.archived:
            thread_registry.unarchive_thread(thread_id)
        await thread_registry.rebind(
            session_key=sk,
            thread_id=thread_id,
            agent_id=agent_id,
            acting_user_id=user_id,
        )
        return thread_id, sk
    bound = thread_registry.get_bound_thread_id(sk)
    if bound:
        bound_row = thread_registry.get_thread(bound)
        if bound_row is None or bound_row.archived:
            tid = await thread_registry.reset(
                agent_id=agent_id,
                user_id=user_id,
                channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
                channel_subject_id=str(user_id),
            )
            return tid, sk
        if requested_workspace_id:
            # Never hijack an existing non-empty thread or a thread bound to another workspace.
            if bound_row.last_active == 0 and bound_row.workspace_id in (
                None,
                requested_workspace_id,
            ):
                return bound, sk
            tid = await thread_registry.reset(
                agent_id=agent_id,
                user_id=user_id,
                channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
                channel_subject_id=str(user_id),
            )
            return tid, sk
        return bound, sk
    tid = await thread_registry.get_or_create_by_key(
        session_key=sk,
        agent_id=agent_id,
        user_id=user_id,
        channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
    )
    return tid, sk


# Optimistic dashboard bubble ids (`Date.now()` plus a short base36 suffix).
_CLIENT_MESSAGE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")


def client_message_id_from_turn(turn: ChatTurnBody) -> str | None:
    """Id of the user bubble this turn should be stored as.

    The dashboard sends the id it already drew. Anything else is ignored so a
    channel turn keeps a server-assigned id.
    """
    for message in reversed(turn.messages):
        if not isinstance(message, dict):
            continue
        if str(message.get("role") or "user").lower() != "user":
            continue
        raw = message.get("id")
        if isinstance(raw, str) and _CLIENT_MESSAGE_ID_RE.fullmatch(raw.strip()):
            return raw.strip()
        return None
    return None


def _turn_plain_text(turn: ChatTurnBody) -> str:
    text = (turn.text or "").strip()
    if text:
        return text
    if not turn.messages:
        return ""
    last = turn.messages[-1]
    if not isinstance(last, dict) or str(last.get("role") or "").lower() != "user":
        return ""
    content = last.get("content")
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        for block in content:
            if isinstance(block, dict) and str(block.get("type") or "") == "text":
                t = str(block.get("text") or "").strip()
                if t:
                    return t
    return ""


def _message_content_nonempty(content: Any) -> bool:
    if isinstance(content, str):
        return bool(content.strip())
    if not isinstance(content, list):
        return False
    for block in content:
        if not isinstance(block, dict):
            continue
        btype = str(block.get("type") or "")
        if btype == "text" and str(block.get("text") or "").strip():
            return True
        if btype in ("image", "file", "image_url"):
            return True
    return False


def turn_has_content(turn: ChatTurnBody) -> bool:
    """True when the turn has user text or structured message blocks."""
    if _turn_plain_text(turn):
        return True
    for msg in reversed(turn.messages):
        if str(msg.get("role") or "").lower() != "user":
            continue
        return _message_content_nonempty(msg.get("content"))
    return False


def _mime_from_block(block: dict[str, Any]) -> str:
    source_raw = block.get("source")
    source: dict[str, Any] = source_raw if isinstance(source_raw, dict) else {}
    for key in ("media_type", "mime_type"):
        raw = source.get(key) if key in source else block.get(key)
        if isinstance(raw, str) and raw.strip():
            return raw.strip().split(";", 1)[0].lower()
    return "application/octet-stream"


def _workspace_path_from_block(block: dict[str, Any]) -> str | None:
    for key in ("workspace_path", "workspacePath"):
        raw = block.get(key)
        if isinstance(raw, str) and raw.strip():
            return inbound_rel_path(raw.strip())
    return None


_MAX_INLINE_CONTENT_BYTES = 256 * 1024
_MAX_FOLDER_SUMMARY_BYTES = 64 * 1024


def _clip_utf8(text: str, max_bytes: int) -> str:
    encoded = text.encode("utf-8")
    if len(encoded) <= max_bytes:
        return text
    return encoded[:max_bytes].decode("utf-8", errors="ignore")


def content_parts_from_dashboard_turn(turn: ChatTurnBody) -> list[ContentPart]:
    """Convert dashboard WS ``messages`` / ``text`` into gateway ContentParts.

    Attachments must already live under workspace ``inbound/`` (via upload),
    except inline folder summaries and inline pasted text blocks.
    Preview URLs are ignored — only ``workspace_path`` matters for file bytes.
    """
    parts: list[ContentPart] = []
    text = _turn_plain_text(turn)
    if text:
        parts.append(TextContent(text=text))

    user_content: Any = None
    for msg in reversed(turn.messages):
        if not isinstance(msg, dict):
            continue
        if str(msg.get("role") or "").lower() != "user":
            continue
        user_content = msg.get("content")
        break

    if not isinstance(user_content, list):
        return parts

    seen_text = bool(text)
    for block in user_content:
        if not isinstance(block, dict):
            continue
        btype = str(block.get("type") or "")
        if btype == "text":
            t = str(block.get("text") or "").strip()
            if t and not seen_text:
                parts.append(TextContent(text=t))
                seen_text = True
            continue

        if btype not in ("image", "file", "image_url"):
            continue

        block_kind = str(block.get("kind") or "").strip().lower()
        path = _workspace_path_from_block(block)
        media_type = _mime_from_block(block)
        filename = str(
            block.get("filename")
            or block.get("name")
            or (Path(path).name if path else "")
            or "attachment"
        )

        if btype == "file" and block_kind == "folder":
            folder_summary_raw = block.get("folder_summary")
            if isinstance(folder_summary_raw, str) and folder_summary_raw.strip():
                summary = _clip_utf8(folder_summary_raw.strip(), _MAX_FOLDER_SUMMARY_BYTES)
                parts.append(
                    TextContent(
                        text=f"[Attachment Folder: {filename}]\n{summary}\n[/Attachment Folder]"
                    )
                )
            elif path:
                parts.append(
                    FileContent(
                        local_path=path,
                        filename=filename,
                        mime_type="inode/directory",
                    )
                )
            continue

        inline_content_raw = block.get("inline_content") if btype == "file" else None
        inline_content = (
            _clip_utf8(inline_content_raw, _MAX_INLINE_CONTENT_BYTES)
            if isinstance(inline_content_raw, str) and inline_content_raw.strip()
            else ""
        )

        if btype == "file" and block_kind == "pasted_text" and inline_content and not path:
            parts.append(TextContent(text=inline_content))
            continue

        if not path:
            if inline_content:
                parts.append(
                    TextContent(
                        text=f"[Attachment Content: {filename}]\n{inline_content}\n[/Attachment Content]"
                    )
                )
            # Upload always returns workspace_path; ignore preview-only blocks.
            continue

        force_file_link = bool(btype == "file" and block.get("force_file_link"))
        use_vision = (
            False
            if force_file_link
            else is_vision_attachment(
                kind="image" if btype in ("image", "image_url") else btype,
                media_type=media_type,
                path=path,
            )
        )
        if use_vision:
            parts.append(
                ImageContent(
                    local_path=path,
                    mime_type=media_type if media_type.startswith("image/") else "image/png",
                    alt_text=filename,
                )
            )
        else:
            parts.append(
                FileContent(
                    local_path=path,
                    filename=filename,
                    mime_type=media_type or "application/octet-stream",
                )
            )
            if inline_content:
                parts.append(
                    TextContent(
                        text=f"[Attachment Content: {filename}]\n{inline_content}\n[/Attachment Content]"
                    )
                )
    return parts


def _folder_attachments_from_turn(turn: ChatTurnBody) -> list[dict[str, str]]:
    """Extract folder metadata rows so history UI can render folder cards."""
    rows: list[dict[str, str]] = []
    for msg in reversed(turn.messages):
        if not isinstance(msg, dict):
            continue
        if str(msg.get("role") or "").lower() != "user":
            continue
        content = msg.get("content")
        if not isinstance(content, list):
            break
        for block in content:
            if not isinstance(block, dict):
                continue
            if str(block.get("type") or "") != "file":
                continue
            if str(block.get("kind") or "").lower() != "folder":
                continue
            filename = str(block.get("filename") or block.get("name") or "folder")
            folder_path = str(
                block.get("folder_path")
                or block.get("workspace_path")
                or block.get("workspacePath")
                or filename
            )
            rows.append(
                {
                    "filename": filename,
                    "media_type": "inode/directory",
                    "kind": "folder",
                    "workspace_path": folder_path,
                }
            )
        break
    return rows


async def prepare_dashboard_turn(
    server: Any,
    *,
    agent_id: str,
    user: Any,
    turn: ChatTurnBody,
) -> PreparedDashboardTurn:
    """Validate MCP/skills, resolve thread, return data for gateway enqueue."""
    ws_repo = getattr(getattr(server, "services", None), "workspace_repo", None)
    is_ungrouped_rt = is_ungrouped_runtime_id(agent_id)
    is_project_rt = is_project_runtime_id(agent_id, ws_repo)
    row = None
    default_model: str | None = None
    requested_expert_id = (turn.expert_id or "").strip() or None
    if is_ungrouped_rt:
        require_ungrouped_runtime_access(agent_id, user_id=user.id)
        if requested_expert_id:
            raise OctopError(
                ErrorCode.WORKSPACE_OP_UNSUPPORTED,
                "Experts cannot be associated with project workspace sessions.",
            )
    elif is_project_rt:
        from octop.api.common.project_workspace import resolve_user_project_workspace

        resolve_user_project_workspace(
            agent_id, user_id=user.id, server=server, instantiate_backend=False
        )
        if requested_expert_id:
            raise OctopError(
                ErrorCode.WORKSPACE_OP_UNSUPPORTED,
                "Experts cannot be associated with project workspace sessions.",
            )
    else:
        row = require_agent_row(agent_id, user=user, as_user=None, server=server)
        default_model = (row.default_model or "").strip() or None

    mcp_servers = await validate_chat_mcp_servers(server, user_id=user.id, names=turn.mcp_servers)
    skills = (
        await validate_chat_skills(
            server,
            agent_id=agent_id,
            user=user,
            names=turn.skills,
        )
        if not is_project_rt
        else (list(turn.skills) if turn.skills is not None else None)
    )
    from octop.infra.agents.managed import is_managed_agent  # noqa: PLC0415

    if mcp_servers and (is_project_rt or not is_managed_agent(row)):
        failed = await server.app_runtime.agent_registry.prepare_chat_mcp(
            agent_id,
            mcp_servers,
            connector_user_id=user.id,
        )
        if failed:
            locale = getattr(user, "locale", None) or "zh"
            blocked = await server.app_runtime.agent_registry.connector_auth_blocked(
                user.id, failed
            )
            if blocked:
                names = ", ".join(str(item["display_name"]) for item in blocked)
                raise OctopError.localized(
                    ErrorCode.CONNECTOR_AUTH_REQUIRED,
                    locale,
                    details={"connectors": blocked, "servers": names},
                    servers=names,
                )
            raise OctopError.localized(
                ErrorCode.CONNECTOR_MCP_LOAD_FAILED,
                locale,
                servers=", ".join(failed),
            )

    requested_ws_id = (turn.workspace_id or "").strip() or (
        agent_id if (is_project_rt and not is_ungrouped_rt) else None
    )
    if requested_ws_id and not turn.thread_id and not is_project_rt:
        # Validate workspace and compatibility before creating/rebinding any thread.
        _ws, live_dir = require_live_workspace_dir(requested_ws_id, user_id=user.id, server=server)
        validate_agent_for_workspace_dir(agent_id, live_dir, user=user, server=server)

    thread_registry = server.app_runtime.gateway.thread_registry
    thread_id, session_key = await resolve_thread_id(
        agent_id=agent_id,
        user_id=user.id,
        thread_registry=thread_registry,
        thread_id=turn.thread_id,
        session_key=turn.session_key,
        requested_workspace_id=requested_ws_id if not is_project_rt else None,
    )
    bound_ws_id, bound_cwd = await _resolve_turn_workspace_binding(
        server,
        agent_id=agent_id,
        user=user,
        thread_registry=thread_registry,
        thread_id=thread_id,
        requested_workspace_id=requested_ws_id,
        is_project_rt=is_project_rt,
        expert_id=None,
    )
    effective_expert_id: str | None = None
    model_ref = (turn.default_model or "").strip() or None
    if (
        model_ref is not None
        and not server.app_runtime.agent_registry.providers.is_model_ref_usable(model_ref)
    ):
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            "default_model must reference an enabled model",
        )
    if model_ref is not None and not server.app_runtime.agent_registry.model_ref_allowed_for_user(
        user.id,
        model_ref,
    ):
        raise OctopError(ErrorCode.RESOURCE_NOT_ALLOWED, "resource is not visible to this user")
    composer_updates: dict[str, Any] = {}
    if model_ref is not None:
        composer_updates["model_ref"] = model_ref
    if turn.reasoning_mode is not None:
        composer_updates["reasoning_mode"] = turn.reasoning_mode
    if turn.reasoning_effort is not None:
        composer_updates["reasoning_effort"] = turn.reasoning_effort.strip().lower() or None
    if composer_updates:
        thread_registry.update_composer(thread_id, **composer_updates)
    target_ids = [str(x) for x in turn.target_agent_ids] if turn.target_agent_ids else None
    composer_ctx = build_composer_context(
        mcp_servers=mcp_servers,
        skills=skills,
        target_agent_ids=target_ids,
        model_ref=model_ref,
        default_model=default_model,
        knowledge_base_ids=list(turn.knowledge_base_ids)
        if isinstance(turn.knowledge_base_ids, list)
        else None,
    )
    inbound_content = content_parts_from_dashboard_turn(turn)
    inbound_attachments = inbound_attachments_from_parts(inbound_content)
    folder_attachments = _folder_attachments_from_turn(turn)
    if folder_attachments:
        existing_keys = {
            (row.get("kind"), row.get("workspace_path"), row.get("filename"))
            for row in inbound_attachments
        }
        for row in folder_attachments:
            key = (row.get("kind"), row.get("workspace_path"), row.get("filename"))
            if key not in existing_keys:
                inbound_attachments.append(row)
                existing_keys.add(key)
    return PreparedDashboardTurn(
        thread_id=thread_id,
        session_key=session_key,
        mcp_servers=mcp_servers,
        skills=skills,
        model_ref=model_ref,
        inbound_content=inbound_content,
        composer_context=composer_ctx,
        inbound_attachments=inbound_attachments,
        workspace_id=bound_ws_id,
        workspace_cwd=bound_cwd,
        expert_id=effective_expert_id if is_project_rt else None,
    )


def build_dashboard_inbound(
    *,
    agent_id: str,
    user_id: int,
    prepared: PreparedDashboardTurn,
    turn: ChatTurnBody,
    ws_connection_id: str,
    user_is_admin: bool = False,
) -> InboundMessage:
    metadata: dict[str, Any] = {
        "ws_connection_id": ws_connection_id,
        "session_key": prepared.session_key,
        "thread_id": prepared.thread_id,
        "user_is_admin": user_is_admin,
    }
    if prepared.mcp_servers is not None:
        # Including [] — Dashboard opt-out of default_open for this turn.
        metadata["mcp_servers"] = list(prepared.mcp_servers)
    if turn.knowledge_base_ids is not None:
        # Including [] — Dashboard opt-out of default_open knowledge bases for this turn.
        metadata["knowledge_base_ids"] = list(turn.knowledge_base_ids)
    if prepared.skills is not None:
        metadata["skills"] = prepared.skills
    if prepared.model_ref:
        metadata["model"] = prepared.model_ref
    if turn.reasoning_mode is not None:
        metadata["reasoning_mode"] = turn.reasoning_mode
    if turn.reasoning_effort:
        metadata["reasoning_effort"] = turn.reasoning_effort
    if turn.conversation_mode:
        metadata["conversation_mode"] = turn.conversation_mode
    if turn.session_mode:
        metadata["session_mode"] = turn.session_mode
    if turn.hitl_policy is not None:
        metadata["hitl_policy"] = turn.hitl_policy.model_dump()
    if turn.surface:
        metadata["surface"] = turn.surface
    if prepared.composer_context:
        metadata[COMPOSER_CTX_KEY] = prepared.composer_context
    if prepared.inbound_attachments:
        metadata[INBOUND_ATTACHMENTS_KEY] = prepared.inbound_attachments
    if prepared.workspace_id:
        metadata[WORKSPACE_ID_KEY] = prepared.workspace_id
    if prepared.workspace_cwd:
        metadata[WORKSPACE_CWD_KEY] = prepared.workspace_cwd
    if prepared.expert_id:
        metadata[EXPERT_ID_KEY] = prepared.expert_id
    client_message_id = client_message_id_from_turn(turn)
    if client_message_id:
        metadata["client_message_id"] = client_message_id
    merge_turn_target_agents(turn, metadata)

    return InboundMessage(
        channel_id=WS_CHANNEL_ID,
        channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
        tenant_id=agent_id,
        channel_subject=ChannelSubject(subject_id=str(user_id)),
        channel_session_id=prepared.session_key,
        content=list(prepared.inbound_content),
        metadata=metadata,
    )


def merge_turn_target_agents(turn: ChatTurnBody, metadata: dict[str, Any]) -> None:
    if turn.target_agent_ids:
        metadata["target_agent_ids"] = [str(x) for x in turn.target_agent_ids]
