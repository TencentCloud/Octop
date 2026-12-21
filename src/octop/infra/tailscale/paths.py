"""Filesystem layout for the Octop-managed Tailscale node."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from octop.infra.utils.paths import PathLayout


@dataclass(frozen=True)
class TailscalePaths:
    root: Path

    @classmethod
    def from_layout(cls, layout: PathLayout) -> TailscalePaths:
        return cls(layout.root / "tailscale")

    @property
    def bin_dir(self) -> Path:
        return self.root / "bin"

    @property
    def state_dir(self) -> Path:
        return self.root / "state"

    @property
    def socket_path(self) -> Path:
        return self.root / "tailscaled.sock"

    @property
    def log_path(self) -> Path:
        return self.root / "tailscaled.log"

    @property
    def version_file(self) -> Path:
        return self.bin_dir / "version.json"

    @property
    def tailscaled(self) -> Path:
        return self.bin_dir / "tailscaled"

    @property
    def tailscale(self) -> Path:
        return self.bin_dir / "tailscale"

    @property
    def ssh_config(self) -> Path:
        """OpenSSH fragment (ProxyCommand via ``tailscale nc``)."""
        return self.root / "ssh_config"

    @property
    def agent_hint(self) -> Path:
        """Short reachability note for experts under OCTOP_HOME."""
        return self.root / "AGENT.md"

    def ensure(self) -> None:
        self.bin_dir.mkdir(parents=True, exist_ok=True)
        self.state_dir.mkdir(parents=True, exist_ok=True)
