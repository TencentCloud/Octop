"""Supervise a userspace ``tailscaled`` child process."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import subprocess
from dataclasses import dataclass
from typing import Any

from octop.infra.errors import ErrorCode, OctopError
from octop.infra.tailscale.hostname import resolve_hostname
from octop.infra.tailscale.paths import TailscalePaths
from octop.infra.tailscale.ssh_config import ensure_ssh_config

logger = logging.getLogger(__name__)

# How long ``start_login`` waits for ``tailscale up`` to print an AuthURL.
_AUTH_URL_TIMEOUT_SECONDS = 120.0


@dataclass
class UpProgress:
    auth_url: str | None = None
    backend_state: str | None = None
    error: str | None = None
    done: bool = False


class TailscaleDaemon:
    """Owns one ``tailscaled`` process and CLI helpers bound to its socket."""

    def __init__(self, paths: TailscalePaths, *, hostname: str | None = None) -> None:
        self._paths = paths
        self._hostname = resolve_hostname(hostname)
        self._proc: subprocess.Popen[bytes] | None = None
        self._up_proc: subprocess.Popen[str] | None = None
        self._up_drain_task: asyncio.Task[None] | None = None
        self._log_fh: Any = None

    @property
    def running(self) -> bool:
        proc = self._proc
        return proc is not None and proc.poll() is None

    @property
    def login_pending(self) -> bool:
        """True while a ``tailscale up`` child is still waiting on OAuth."""
        up = self._up_proc
        return up is not None and up.poll() is None

    def start(self) -> None:
        if self.running:
            return
        if not self._paths.tailscaled.is_file():
            raise OctopError(
                ErrorCode.TAILSCALE_NOT_INSTALLED,
                "tailscaled binary missing; connect once to download it",
            )
        self._paths.ensure()
        sock = self._paths.socket_path
        with contextlib.suppress(OSError):
            if sock.exists():
                sock.unlink()

        self._log_fh = self._paths.log_path.open("ab")
        cmd = [
            str(self._paths.tailscaled),
            f"--statedir={self._paths.state_dir}",
            f"--socket={sock}",
            "--tun=userspace-networking",
        ]
        logger.info(
            "starting tailscaled userspace socket=%s hostname=%s",
            sock,
            self._hostname,
        )
        self._proc = subprocess.Popen(  # noqa: S603
            cmd,
            stdout=self._log_fh,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            start_new_session=True,
        )
        with contextlib.suppress(OSError):
            ensure_ssh_config(self._paths)

    def _cancel_up_drain(self) -> None:
        task = self._up_drain_task
        self._up_drain_task = None
        if task is not None and not task.done():
            task.cancel()

    def stop_login(self) -> None:
        """Stop a pending ``tailscale up`` waiter without stopping the daemon."""
        self._cancel_up_drain()
        up = self._up_proc
        self._up_proc = None
        if up is None:
            return
        if up.poll() is None:
            with contextlib.suppress(ProcessLookupError, OSError):
                up.terminate()
            try:
                up.wait(timeout=5)
            except subprocess.TimeoutExpired:
                with contextlib.suppress(ProcessLookupError, OSError):
                    up.kill()
                with contextlib.suppress(subprocess.TimeoutExpired):
                    up.wait(timeout=3)
        if up.stdout is not None:
            with contextlib.suppress(OSError):
                up.stdout.close()

    def stop(self) -> None:
        self.stop_login()
        proc = self._proc
        self._proc = None
        if proc is not None and proc.poll() is None:
            with contextlib.suppress(ProcessLookupError, OSError):
                proc.terminate()
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                with contextlib.suppress(ProcessLookupError, OSError):
                    proc.kill()
                with contextlib.suppress(subprocess.TimeoutExpired):
                    proc.wait(timeout=3)
        if self._log_fh is not None:
            with contextlib.suppress(OSError):
                self._log_fh.close()
            self._log_fh = None
        with contextlib.suppress(OSError):
            if self._paths.socket_path.exists():
                self._paths.socket_path.unlink()

    def _cli_base(self) -> list[str]:
        if not self._paths.tailscale.is_file():
            raise OctopError(
                ErrorCode.TAILSCALE_NOT_INSTALLED,
                "tailscale CLI missing; connect once to download it",
            )
        return [
            str(self._paths.tailscale),
            f"--socket={self._paths.socket_path}",
        ]

    def run_cli(self, *args: str, timeout: float = 30.0) -> subprocess.CompletedProcess[str]:
        cmd = [*self._cli_base(), *args]
        return subprocess.run(  # noqa: S603
            cmd,
            check=False,
            capture_output=True,
            text=True,
            timeout=timeout,
        )

    def status_json(self) -> dict[str, Any]:
        if not self.running:
            return {"BackendState": "Stopped"}
        try:
            proc = self.run_cli("status", "--json", timeout=10.0)
        except subprocess.TimeoutExpired as exc:
            raise OctopError(
                ErrorCode.TAILSCALE_DAEMON_FAILED, "tailscale status timed out"
            ) from exc
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or "").strip()
            return {"BackendState": "Unknown", "Error": err or f"exit {proc.returncode}"}
        try:
            data = json.loads(proc.stdout or "{}")
        except json.JSONDecodeError:
            return {"BackendState": "Unknown", "Error": "invalid status JSON"}
        return data if isinstance(data, dict) else {"BackendState": "Unknown"}

    def logout(self) -> None:
        if not self.running:
            return
        with contextlib.suppress(subprocess.TimeoutExpired, OctopError):
            self.run_cli("logout", timeout=20.0)

    async def start_login(self) -> UpProgress:
        """Start interactive login; return as soon as AuthURL is known.

        Keep ``tailscale up`` running until auth completes (or ``stop_login`` /
        ``stop``). Killing it early cancels the pending OAuth session.
        """
        if not self.running:
            raise OctopError(ErrorCode.TAILSCALE_DAEMON_FAILED, "tailscaled is not running")

        # ``stop_login`` waits on a child process; keep it off the event loop.
        await asyncio.to_thread(self.stop_login)
        # Stable HostName so Docker recreate / re-auth does not mint a new-looking node.
        cmd = [
            *self._cli_base(),
            "up",
            "--json",
            "--timeout=15m",
            f"--hostname={self._hostname}",
        ]
        proc = await asyncio.to_thread(
            subprocess.Popen,  # noqa: S603
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            text=True,
            bufsize=1,
        )
        self._up_proc = proc
        progress = UpProgress()
        buffer = ""
        loop = asyncio.get_running_loop()
        deadline = loop.time() + _AUTH_URL_TIMEOUT_SECONDS
        assert proc.stdout is not None
        try:
            while True:
                remaining = deadline - loop.time()
                if remaining <= 0:
                    break
                # ``readline`` blocks while ``tailscale up`` is silent (control
                # plane unreachable), so bound the wait instead of the loop.
                try:
                    line = await asyncio.wait_for(
                        asyncio.to_thread(proc.stdout.readline),
                        timeout=remaining,
                    )
                except TimeoutError:
                    break
                if line == "" and proc.poll() is not None:
                    break
                if not line:
                    await asyncio.sleep(0.05)
                    continue
                buffer += line
                while True:
                    start = buffer.find("{")
                    if start < 0:
                        buffer = ""
                        break
                    try:
                        obj, idx = json.JSONDecoder().raw_decode(buffer, start)
                    except json.JSONDecodeError:
                        buffer = buffer[start:]
                        break
                    buffer = buffer[idx:]
                    if not isinstance(obj, dict):
                        continue
                    if obj.get("AuthURL"):
                        progress.auth_url = str(obj["AuthURL"])
                    if obj.get("BackendState"):
                        progress.backend_state = str(obj["BackendState"])
                    if obj.get("Error"):
                        progress.error = str(obj["Error"])
                    if progress.backend_state == "Running":
                        progress.done = True
                        await asyncio.to_thread(self.stop_login)
                        return progress
                    if progress.error:
                        await asyncio.to_thread(self.stop_login)
                        return progress
                    if progress.auth_url:
                        # Leave ``up`` running so browser OAuth can finish,
                        # but keep draining stdout so the pipe cannot fill.
                        self._start_up_drain(proc, buffer)
                        return progress
        except Exception:
            await asyncio.to_thread(self.stop_login)
            raise
        if progress.error:
            return progress
        if progress.auth_url or progress.done:
            if progress.auth_url and not progress.done:
                self._start_up_drain(proc, buffer)
            return progress
        # Read the state before ``stop_login`` terminates the child.
        timed_out = proc.poll() is None
        await asyncio.to_thread(self.stop_login)
        if timed_out:
            raise OctopError(
                ErrorCode.TAILSCALE_AUTH_TIMEOUT,
                "timed out waiting for Tailscale AuthURL",
            )
        raise OctopError(
            ErrorCode.TAILSCALE_DAEMON_FAILED,
            "tailscale up exited without AuthURL",
        )

    def _start_up_drain(self, proc: subprocess.Popen[str], _leftover: str) -> None:
        """Read remaining ``tailscale up`` stdout so PIPE cannot block the child."""
        self._cancel_up_drain()

        async def _drain() -> None:
            assert proc.stdout is not None
            try:
                while True:
                    line = await asyncio.to_thread(proc.stdout.readline)
                    if line == "":
                        return
            except asyncio.CancelledError:
                return
            except Exception:
                logger.debug("tailscale up stdout drain ended", exc_info=True)

        self._up_drain_task = asyncio.create_task(_drain(), name="tailscale-up-drain")

    def apply_stable_hostname(self) -> None:
        """Best-effort rename for an already-joined node (no re-auth)."""
        if not self.running:
            return
        with contextlib.suppress(subprocess.TimeoutExpired, OctopError):
            self.run_cli("set", f"--hostname={self._hostname}", timeout=20.0)

    async def wait_until_running(self, *, timeout: float = 300.0) -> dict[str, Any]:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout
        while loop.time() < deadline:
            status = await asyncio.to_thread(self.status_json)
            state = str(status.get("BackendState") or "")
            if state == "Running":
                await asyncio.to_thread(self.apply_stable_hostname)
                with contextlib.suppress(OSError):
                    ensure_ssh_config(self._paths)
                return status
            if state in {"Stopped"}:
                raise OctopError(
                    ErrorCode.TAILSCALE_DAEMON_FAILED, "tailscaled stopped during login"
                )
            await asyncio.sleep(1.5)
        raise OctopError(ErrorCode.TAILSCALE_AUTH_TIMEOUT, "timed out waiting for Tailscale login")


def _node_ips(node: dict[str, Any]) -> list[str]:
    ips: list[str] = []
    for key in ("TailscaleIPs", "Addresses"):
        val = node.get(key)
        if isinstance(val, list):
            ips.extend(str(x) for x in val if x)
    # Prefer IPv4 first for compact UI.
    v4 = [ip for ip in ips if ":" not in ip]
    v6 = [ip for ip in ips if ":" in ip]
    return [*v4, *v6]


def _summarize_node(node: dict[str, Any]) -> dict[str, Any]:
    last_seen = node.get("LastSeen")
    last_seen_s = str(last_seen) if last_seen not in (None, "") else None
    if last_seen_s and last_seen_s.startswith("0001-01-01"):
        last_seen_s = None
    return {
        "hostname": str(node.get("HostName") or "") or None,
        "dns_name": str(node.get("DNSName") or "").rstrip(".") or None,
        "os": str(node.get("OS") or "") or None,
        "online": bool(node.get("Online")),
        "active": bool(node.get("Active")),
        "relay": str(node.get("Relay") or "") or None,
        "ips": _node_ips(node),
        "last_seen": last_seen_s,
        "rx_bytes": int(node.get("RxBytes") or 0),
        "tx_bytes": int(node.get("TxBytes") or 0),
    }


def summarize_status(raw: dict[str, Any]) -> dict[str, Any]:
    backend = str(raw.get("BackendState") or "Unknown")
    self_raw = raw.get("Self")
    self_node: dict[str, Any] = self_raw if isinstance(self_raw, dict) else {}
    self_summary = _summarize_node(self_node) if self_node else None
    dns_name = (self_summary or {}).get("dns_name")
    ips = list((self_summary or {}).get("ips") or [])
    if not ips:
        top = raw.get("TailscaleIPs")
        if isinstance(top, list):
            ips = [str(x) for x in top if x]

    peer_raw = raw.get("Peer")
    peers_raw: dict[str, Any] = peer_raw if isinstance(peer_raw, dict) else {}
    peers = [_summarize_node(p) for p in peers_raw.values() if isinstance(p, dict)]
    peers.sort(
        key=lambda p: (
            0 if p.get("online") else 1,
            str(p.get("hostname") or p.get("dns_name") or "").lower(),
        )
    )

    tailnet_raw = raw.get("CurrentTailnet")
    tailnet: dict[str, Any] = tailnet_raw if isinstance(tailnet_raw, dict) else {}
    magic = str(raw.get("MagicDNSSuffix") or tailnet.get("MagicDNSSuffix") or "").rstrip(".")
    health = (
        [str(h) for h in (raw.get("Health") or []) if h]
        if isinstance(raw.get("Health"), list)
        else []
    )

    return {
        "backend_state": backend,
        "dns_name": dns_name or None,
        "ips": ips,
        "online": backend == "Running",
        "tailnet_name": str(tailnet.get("Name") or "") or None,
        "magic_dns_suffix": magic or None,
        "self": self_summary,
        "peers": peers,
        "health": health,
        "version": str(raw.get("Version") or "") or None,
    }
