"""IM ingress media → agent workspace ``inbound/`` via :class:`BackendWorkspace`."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from octop_gateway.media import MediaBackend
from octop_harness.backends.workspace import BackendWorkspace

from octop.infra.gateway.media.constants import OUTBOUND_DIR
from octop.infra.gateway.media.inbound_store import inbound_rel_path, validate_inbound_size


class AgentBackedMediaBackend(MediaBackend):
    """Gateway media adapter backed by ``agent.workspace``.

    Channels can be registered before lazy experts have a live harness. In
    that case, resolve the workspace on the first media operation instead of
    leaving the channel on the filesystem-root fallback.
    """

    def __init__(
        self,
        workspace: BackendWorkspace | None,
        *,
        max_bytes: int | None = None,
        agent_manager: Any = None,
        agent_id: str | None = None,
    ) -> None:
        self._workspace = workspace
        self._max_bytes = max_bytes
        self._agent_manager = agent_manager
        self._agent_id = agent_id

    async def _require_workspace(self) -> BackendWorkspace:
        if self._workspace is None and self._agent_manager is not None and self._agent_id:
            await self._agent_manager.ensure_expert_runtime(self._agent_id)
            self._workspace = self._agent_manager.get_agent(self._agent_id).workspace
        if self._workspace is None:
            raise RuntimeError(f"Agent workspace is unavailable for {self._agent_id!r}")
        return self._workspace

    async def save(self, data: bytes, key: str) -> None:
        validate_inbound_size(data, max_bytes=self._max_bytes)
        workspace = await self._require_workspace()
        await workspace.aupload_bytes(inbound_rel_path(key), data)

    async def read(self, key: str) -> bytes:
        rel = inbound_rel_path(key)
        workspace = await self._require_workspace()
        data = await workspace.adownload_bytes(rel)
        if data is None:
            raise FileNotFoundError(f"Backend download returned no data for {rel!r}")
        return data

    async def exists(self, key: str) -> bool:
        workspace = await self._require_workspace()
        return await workspace.aexists(inbound_rel_path(key))

    def get_local_path(self, key: str) -> Path | None:
        workspace = self._workspace
        if workspace is None and self._agent_manager is not None and self._agent_id:
            try:
                workspace = self._agent_manager.get_agent(self._agent_id).workspace
                self._workspace = workspace
            except Exception:
                return None
        if workspace is None:
            return None
        return workspace.materialize_local(inbound_rel_path(key))

    @property
    def outbound_dir(self) -> str:
        return f"/{OUTBOUND_DIR}"

    @property
    def inbound_dir(self) -> str:
        return "/inbound"

    @staticmethod
    def _inbound_fragment(key: str) -> str:
        """Backward-compatible alias used in tests."""
        return inbound_rel_path(key)
