"""Deterministic Octop expert with isolated task, workspace and approval state."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from ipaddress import ip_address
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization

from octop.infra.a2a.executor import ExpertExecutor
from octop.infra.agents.teams import TeamManager


class Gateway:
    def __init__(self):
        self.thread_registry = self.processor = self
        self.threads = {}
        self.messages = []
        self.hitl_coordinator = Mock()
        self.hitl_coordinator.owned_tool_approval.return_value = None
        self.workspace = AsyncMock()
        self.workspace.aexists.return_value = False
        self.workspace.adownload_bytes.return_value = b"output"
        self.agent_registry = SimpleNamespace(
            ensure_expert_runtime=AsyncMock(),
            get_agent=lambda _: SimpleNamespace(workspace=self.workspace),
            octop_config=SimpleNamespace(max_upload_bytes=1024),
        )
        self.cancel_agent_stream = Mock()
        self.started = asyncio.Event()
        self.release = asyncio.Event()

    async def get_or_create_by_key(self, **kwargs):
        return self.threads.setdefault(kwargs["session_key"], str(len(self.threads)))

    async def iter_turn_chunks(self, msg):
        self.messages.append(msg)
        if msg.text == "slow":
            self.started.set()
            await self.release.wait()
        if msg.text == "object":
            yield {"type": "token", "content": '{"answer":'}
            yield {"type": "token", "content": "42}"}
        elif msg.text == "files":
            for source in (
                {"data": "eA=="},
                {"url": "https://files.example/report"},
                {"preview_url": "/api/file?path=outbound%2Fresult.txt"},
            ):
                yield {
                    "type": "attachment",
                    "filename": "result.txt",
                    "mime_type": "text/plain",
                    **source,
                }
        elif msg.text == "traversal":
            yield {"type": "attachment", "path": "outbound/../secret"}
        elif msg.text == "fail":
            yield {"type": "error", "message": "internal detail"}
        elif msg.text in {"ask", "approve", "guard"}:
            if msg.text == "guard":
                self.hitl_coordinator.owned_tool_approval.return_value = object()
            action = {"name": "shell", "args": {"cmd": "private"}}
            if msg.text == "ask":
                action = {
                    "name": "ask_user_question",
                    "args": {"questions": [{"question": "Which?"}]},
                }
            yield {"type": "hitl_required", "request": {"action_requests": [action]}}
        else:
            yield {"type": "reasoning", "content": "internal detail"}
            yield {"type": "token", "content": "hello "}
            yield {"type": "delta", "text": msg.text}
        yield {"type": "done"}


def expert(owner_id=7, *, kind="expert"):
    gateway = Gateway()
    row = SimpleNamespace(enabled=True, kind=kind, user_id=owner_id)
    services = SimpleNamespace(
        agent_repo=SimpleNamespace(get=lambda _: row),
        user_repo=SimpleNamespace(get=lambda _: SimpleNamespace(disabled=False, locale="en")),
    )
    server = SimpleNamespace(
        services=services,
        app_runtime=SimpleNamespace(gateway=gateway, agent_registry=gateway.agent_registry),
    )
    if kind == "team":
        gateway.hitl_coordinator.store.bound_to_thread.return_value = []
        gateway.agent_registry.harness_manager = None
        gateway.agent_registry.cancel_stream = Mock()
        gateway.teams = TeamManager(
            agent_manager=gateway.agent_registry,
            thread_registry=gateway,
            user_repo=services.user_repo,
            hitl_coordinator=gateway.hitl_coordinator,
        )
    return ExpertExecutor(server, "local", owner_id, kind=kind), gateway, row


def certificate(key, start=-1, end=1):
    now = datetime.now(UTC)
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "fixture")])
    return (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now + timedelta(days=start))
        .not_valid_after(now + timedelta(days=end))
        .add_extension(
            x509.SubjectAlternativeName([x509.IPAddress(ip_address("127.0.0.1"))]), critical=False
        )
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .sign(key, hashes.SHA256())
        .public_bytes(serialization.Encoding.PEM)
    )


def private_pem(key):
    return key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    )
