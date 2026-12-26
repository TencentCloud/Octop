"""Short-lived SDK media, scoped to a single channel lease until an IM turn starts."""

from __future__ import annotations

import asyncio
import re
import tempfile
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import IO, Any

from octop_gateway.channel import BaseChannel
from octop_gateway.manager import ChannelManager
from octop_gateway.media import MediaBackend
from octop_gateway.models import ContentPart, InboundMessage, TextContent

from octop.infra.gateway.media.inbound_store import validate_inbound_size


def _unique_name(resolve: Callable[..., str], inbound: ContextVar[bool]) -> Callable[..., str]:
    def filename(*args: Any, **kwargs: Any) -> str:
        name = resolve(*args, **kwargs)
        return f"octop-{uuid.uuid4().hex}-{name}" if inbound.get() else name

    return filename


class StagingChannelManager(ChannelManager):
    async def _register_channel(self, channel: BaseChannel) -> str:
        # The SDK stamps its own key onto the message after save() and ignores
        # the return value. Disambiguate before start(), on this instance only.
        # Slack and WhatsApp also call the filename resolver for outgoing
        # attachments. Only tag inbound files, even during concurrent sends.
        inbound = ContextVar("preparing_inbound", default=False)
        prepare = channel._prepare_inbound

        async def prepare_inbound(*args: Any, **kwargs: Any) -> Any:
            token = inbound.set(True)
            try:
                return await prepare(*args, **kwargs)
            finally:
                inbound.reset(token)

        channel._prepare_inbound = prepare_inbound  # type: ignore[method-assign]
        # Weixin decrypts and names files before the shared persistence path.
        names = ["_resolve_media_filename"]
        if channel.channel_type == "weixin":
            names.append("_inbound_filename")
        for name in names:
            resolve = getattr(channel, name, None)
            if callable(resolve):
                setattr(channel, name, _unique_name(resolve, inbound))
        return await super()._register_channel(channel)


@dataclass
class _Pending:
    file: IO[bytes]
    size: int
    expiry: asyncio.TimerHandle
    destination: str


def _write_private(data: bytes) -> IO[bytes]:
    # Anonymous where supported, otherwise an exclusive random file deleted on close.
    file = tempfile.TemporaryFile()  # noqa: SIM115 - owned by _Pending until expiry
    try:
        file.write(data)
        file.flush()
    except BaseException:
        file.close()
        raise
    return file


def _read(file: IO[bytes]) -> bytes:
    file.seek(0)
    return file.read()


class MediaStaging(MediaBackend):
    """Default backend used while ChannelManager.add_channel starts each adapter.

    The SDK installs its default *before* awaiting start(). Bind that call and its
    workers to the same lease-specific backend that will take over after startup.
    Never infer the owner from a key, particularly for kind/_outbound/... keys.
    """

    def __init__(self) -> None:
        self.starting: ContextVar[ChannelMedia] = ContextVar("starting_channel_media")
        self.size = 0
        self.count = 0

    @contextmanager
    def during_start(self, media: ChannelMedia) -> Iterator[None]:
        token = self.starting.set(media)
        try:
            yield
        finally:
            self.starting.reset(token)

    async def save(self, data: bytes, key: str) -> None:
        await self.starting.get().save(data, key)

    async def read(self, key: str) -> bytes:
        return await self.starting.get().read(key)

    async def exists(self, key: str) -> bool:
        return await self.starting.get().exists(key)


class ChannelMedia(MediaBackend):
    """Buffer only. In particular, passive group traffic must never load an agent."""

    TTL_SECONDS = 600

    def __init__(
        self, staging: MediaStaging, kind: str, channel_id: str, *, max_bytes: int
    ) -> None:
        self._staging = staging
        self._kind = kind
        self._channel_id = channel_id
        self._max_bytes = max_bytes
        self._pending: dict[str, _Pending] = {}
        self._lock = asyncio.Lock()
        self._closed = False

    def _validate(self, key: str, *, inbound: bool = False) -> None:
        parts = key.split("/")
        if (
            self._closed
            or len(parts) != 3
            or parts[0] != self._kind
            or parts[1] not in (self._channel_id, "_outbound")
            or (inbound and parts[1] == "_outbound")
            or any(not part.strip(" .") or part != part.strip() for part in parts)
            or any(char in key for char in ("\\", ":", "\x00"))
        ):
            raise ValueError("Invalid or stale channel media key")

    async def save(self, data: bytes, key: str) -> None:
        validate_inbound_size(data, max_bytes=self._max_bytes)
        async with self._lock:
            self._validate(key)
            prefix, _, filename = key.rpartition("/")
            # Keep the per-upload prefix out of the durable basename. Weixin
            # prepends the Unix timestamp after its filename hook.
            filename = re.sub(r"^(\d+_)?octop-[0-9a-f]{32}-", r"\1", filename)
            self._validate(f"{prefix}/{filename}")
            existing = self._pending.get(key)
            if existing is not None:
                if (
                    existing.size != len(data)
                    or await asyncio.to_thread(_read, existing.file) != data
                ):
                    raise FileExistsError("Conflicting channel media key")
                return

            # Reserve before yielding. Bound both disk usage and open descriptors
            # even when many channels receive small files concurrently.
            staging = self._staging
            if staging.count >= 256 or staging.size + len(data) > 4 * self._max_bytes:
                raise OSError("Channel media staging full")
            staging.count += 1
            staging.size += len(data)
            try:
                file = await asyncio.to_thread(_write_private, data)
                if self._closed:
                    file.close()
                    raise ValueError("Channel media lease ended")
            except BaseException:
                staging.size -= len(data)
                staging.count -= 1
                raise
            expiry = asyncio.get_running_loop().call_later(self.TTL_SECONDS, self._discard, key)
            # SDK names can repeat in the same second. Give each accepted upload
            # its own durable path, kept unchanged for retries and group reuse.
            destination = f"{prefix}/{uuid.uuid4().hex}/{filename}"
            self._pending[key] = _Pending(file, len(data), expiry, destination)

    async def read(self, key: str) -> bytes:
        async with self._lock:
            self._validate(key)
            item = self._pending.get(key)
            if item is None:
                raise FileNotFoundError("Channel attachment expired")
            return await asyncio.to_thread(_read, item.file)

    async def exists(self, key: str) -> bool:
        return key in self._pending

    def _discard(self, key: str) -> None:
        item = self._pending.pop(key, None)
        if item is not None:
            item.expiry.cancel()
            item.file.close()
            self._staging.count -= 1
            self._staging.size -= item.size

    def close(self) -> None:
        self._closed = True
        for key in list(self._pending):
            self._discard(key)

    def _select(self, part: ContentPart, keys: dict[str, _Pending]) -> bool:
        if isinstance(part, TextContent):
            return True
        key = part.local_path
        if not key:
            # Preserve inline data and URL-only adapters. A failed SDK save on
            # Feishu can leave an authenticated resource URL on the part.
            return bool(part.data) or not (
                self._kind == "feishu"
                and "/im/v1/messages/" in part.url
                and "/resources/" in part.url
            )
        self._validate(key, inbound=True)
        pending = self._pending.get(key)
        if pending is None:
            return False
        keys[key] = pending
        return True

    async def promote(
        self, msg: InboundMessage, target: MediaBackend | None, *, current: Callable[[], bool]
    ) -> None:
        """Copy the SDK's accepted turn into the current workspace before model assembly."""
        keys: dict[str, _Pending] = {}
        if not all(self._select(part, keys) for part in msg.content):
            raise FileNotFoundError("Channel attachment expired or unavailable")
        direct = set(keys)
        parts = list(msg.content)
        if msg.group_context:
            # The SDK may reuse its buffered objects on a later activation.
            # Drop expired background attachments without blocking the current turn.
            msg.group_context = msg.group_context.model_copy(deep=True)
            for item in msg.group_context.messages:
                item.content = [part for part in item.content if self._select(part, keys)]
                parts.extend(item.content)
        if not keys:
            return
        if target is None:
            raise FileNotFoundError("Channel workspace unavailable")
        for key, pending in keys.items():
            data = await self.read(key)
            if self._pending.get(key) is not pending or not current():
                raise ValueError("Channel or workspace changed during media transfer")
            await target.save(data, pending.destination)
        if not current():
            raise ValueError("Channel or workspace changed during media transfer")

        for part in parts:
            if not isinstance(part, TextContent) and part.local_path:
                part.local_path = keys[part.local_path].destination
        for key in direct:
            if self._pending.get(key) is keys[key]:
                self._discard(key)
