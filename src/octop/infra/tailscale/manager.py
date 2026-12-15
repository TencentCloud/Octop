"""Orchestrate download, daemon, OAuth login, and owner lease."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from typing import TYPE_CHECKING, Any

from octop.infra.db.lease import RENEW_SECONDS
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.tailscale.daemon import TailscaleDaemon, summarize_status
from octop.infra.tailscale.download import binaries_ready, ensure_binaries
from octop.infra.tailscale.lease import (
    LeaseClaim,
    claim_tailscale_lease,
    is_desired,
    lease_snapshot,
    release_tailscale_lease,
    renew_tailscale_lease,
    set_desired,
)
from octop.infra.tailscale.paths import TailscalePaths
from octop.infra.tailscale.platform import platform_supported, unsupported_reason
from octop.infra.tailscale.ssh_config import ensure_ssh_config

if TYPE_CHECKING:
    from octop.infra.db.repos.settings import SettingsRepo
    from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)


class TailscaleManager:
    def __init__(
        self,
        *,
        paths: PathLayout,
        settings_repo: SettingsRepo | None = None,
        plugin_manager: Any | None = None,
    ) -> None:
        self._layout = paths
        self._ts_paths = TailscalePaths.from_layout(paths)
        self._settings = settings_repo
        self._plugin_manager = plugin_manager
        self._daemon = TailscaleDaemon(self._ts_paths)
        self._lease: LeaseClaim | None = None
        self._renew_task: asyncio.Task[None] | None = None
        self._watch_task: asyncio.Task[None] | None = None
        self._auth_url: str | None = None
        self._lock = asyncio.Lock()

    @property
    def plugin_enabled(self) -> bool:
        if self._plugin_manager is None:
            return False
        return self._plugin_manager.global_enabled_map().get("tailscale") is True

    def set_settings_repo(self, settings_repo: SettingsRepo | None) -> None:
        self._settings = settings_repo

    def attach_plugin_manager(self, plugin_manager: Any | None) -> None:
        self._plugin_manager = plugin_manager

    async def on_plugin_enabled_changed(self, enabled: bool) -> None:
        """Stop the daemon when the built-in plugin is disabled."""
        if enabled:
            return
        async with self._lock:
            self._auth_url = None
            self._cancel_login_watch()
            await asyncio.to_thread(self._daemon.stop)
            await self._release_lease()

    async def status(self) -> dict[str, Any]:
        supported = platform_supported()
        reason = unsupported_reason()
        ready = binaries_ready(self._ts_paths) if supported else False
        # ``tailscale status`` is a subprocess; keep it off the event loop.
        raw = await asyncio.to_thread(self._daemon.status_json)
        summary = summarize_status(raw)
        desired = is_desired(self._settings) if self._settings is not None else False
        lease = lease_snapshot(self._settings) if self._settings is not None else {"held": False}
        return {
            "supported": supported,
            "unsupported_reason": reason,
            "plugin_enabled": self.plugin_enabled,
            "binaries_ready": ready,
            "daemon_running": self._daemon.running,
            "desired": desired,
            "auth_url": self._auth_url,
            "lease": lease,
            **summary,
        }

    async def connect(self) -> dict[str, Any]:
        async with self._lock:
            if not platform_supported():
                raise OctopError(
                    ErrorCode.TAILSCALE_UNSUPPORTED,
                    unsupported_reason() or "unsupported platform",
                )
            if not self.plugin_enabled:
                raise OctopError(
                    ErrorCode.TAILSCALE_PLUGIN_DISABLED,
                    "enable the Tailscale plugin before connecting",
                )
            if self._settings is None:
                raise OctopError(
                    ErrorCode.TAILSCALE_DAEMON_FAILED,
                    "control-plane database is not ready",
                )

            claim = claim_tailscale_lease(self._settings)
            if claim is None:
                raise OctopError(
                    ErrorCode.TAILSCALE_NOT_OWNER,
                    "another Octop replica owns the Tailscale lease",
                )
            self._lease = claim
            self._ensure_renew_loop()

            try:
                await asyncio.to_thread(ensure_binaries, self._ts_paths)
                await asyncio.to_thread(self._daemon.start)
            except Exception:
                # With nothing running, do not keep other replicas locked out.
                if not self._daemon.running:
                    await self._release_lease()
                raise
            set_desired(self._settings, True)

            current = await asyncio.to_thread(self._daemon.status_json)
            if str(current.get("BackendState") or "") == "Running":
                self._auth_url = None
                await asyncio.to_thread(self._daemon.apply_stable_hostname)
                await asyncio.to_thread(ensure_ssh_config, self._ts_paths)
                return await self.status()

            # Reuse an in-flight OAuth session. Calling ``tailscale up`` again
            # regenerates the node key and invalidates the AuthURL the admin
            # may already be completing in the browser.
            if self._auth_url and self._daemon.login_pending:
                return await self.status()

            progress = await self._daemon.start_login()
            if progress.error:
                raise OctopError(ErrorCode.TAILSCALE_DAEMON_FAILED, progress.error)
            self._auth_url = progress.auth_url
            if progress.done:
                self._auth_url = None
                await asyncio.to_thread(self._daemon.apply_stable_hostname)
                await asyncio.to_thread(ensure_ssh_config, self._ts_paths)
            else:
                self._start_login_watch()
            return await self.status()

    def _start_login_watch(self) -> None:
        """Watch the pending login; keep the task referenced so it is not collected."""
        self._cancel_login_watch()
        self._watch_task = asyncio.create_task(
            self._watch_login_complete(),
            name="tailscale-watch-login",
        )

    def _cancel_login_watch(self) -> None:
        task = self._watch_task
        self._watch_task = None
        if task is not None and not task.done():
            task.cancel()

    async def _watch_login_complete(self) -> None:
        """Clear AuthURL once the pending ``tailscale up`` reaches Running."""
        try:
            await self._daemon.wait_until_running(timeout=900.0)
            self._auth_url = None
            await asyncio.to_thread(self._daemon.stop_login)
            await asyncio.to_thread(ensure_ssh_config, self._ts_paths)
            logger.info("Tailscale login completed; node is Running")
        except Exception:
            logger.exception("Tailscale login watch ended without Running")

    async def disconnect(self) -> dict[str, Any]:
        async with self._lock:
            if self._settings is not None:
                set_desired(self._settings, False)
            self._auth_url = None
            self._cancel_login_watch()
            if self._daemon.running:
                await asyncio.to_thread(self._daemon.logout)
            await asyncio.to_thread(self._daemon.stop)
            await self._release_lease()
            return await self.status()

    async def resume_if_needed(self) -> None:
        """Boot hook: start daemon when plugin enabled, desired, and we own the lease."""
        if not self.plugin_enabled or not platform_supported():
            return
        if self._settings is None or not is_desired(self._settings):
            return
        if not binaries_ready(self._ts_paths):
            logger.warning("tailscale desired but binaries missing; skip resume")
            return
        claim = claim_tailscale_lease(self._settings)
        if claim is None:
            logger.info("tailscale lease held by another replica; skip resume")
            return
        self._lease = claim
        self._ensure_renew_loop()
        try:
            await asyncio.to_thread(self._daemon.start)
            logger.info("resumed tailscaled under userspace networking")
            # After a restart the daemon can sit in NeedsLogin with no AuthURL
            # until Connect is clicked again — re-issue login so the admin UI
            # has something actionable immediately.
            current = await asyncio.to_thread(self._daemon.status_json)
            state = str(current.get("BackendState") or "")
            if state == "Running":
                self._auth_url = None
                await asyncio.to_thread(self._daemon.apply_stable_hostname)
                await asyncio.to_thread(ensure_ssh_config, self._ts_paths)
            elif state in {"NeedsLogin", "NoState", ""}:
                progress = await self._daemon.start_login()
                if progress.error:
                    logger.warning("resume login failed: %s", progress.error)
                else:
                    self._auth_url = None if progress.done else progress.auth_url
                    if not progress.done:
                        self._start_login_watch()
        except Exception:
            logger.exception("failed to resume tailscaled")
            # No lease without a daemon, and no daemon without a lease.
            await asyncio.to_thread(self._daemon.stop)
            await self._release_lease()

    async def shutdown(self) -> None:
        async with self._lock:
            self._cancel_login_watch()
            await asyncio.to_thread(self._daemon.stop)
            await self._release_lease()

    def _ensure_renew_loop(self) -> None:
        if self._renew_task is not None and not self._renew_task.done():
            return
        self._renew_task = asyncio.create_task(self._renew_loop(), name="tailscale-lease-renew")

    async def _renew_loop(self) -> None:
        try:
            while self._lease is not None and self._settings is not None:
                await asyncio.sleep(RENEW_SECONDS)
                if self._lease is None or self._settings is None:
                    return
                updated = renew_tailscale_lease(self._settings, self._lease)
                if updated is None:
                    logger.warning("lost Tailscale lease; stopping daemon")
                    await asyncio.to_thread(self._daemon.stop)
                    self._lease = None
                    return
                self._lease = updated
        except asyncio.CancelledError:
            return
        except Exception:
            logger.exception("tailscale lease renew failed")

    async def _release_lease(self) -> None:
        task = self._renew_task
        self._renew_task = None
        if task is not None:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task
        if self._lease is not None and self._settings is not None:
            release_tailscale_lease(self._settings, self._lease)
        self._lease = None
