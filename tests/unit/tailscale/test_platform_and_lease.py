"""Unit tests for Tailscale platform helpers and settings lease."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.tailscale.daemon import summarize_status
from octop.infra.tailscale.hostname import DEFAULT_HOSTNAME, resolve_hostname
from octop.infra.tailscale.lease import (
    LeaseClaim,
    claim_tailscale_lease,
    is_desired,
    release_tailscale_lease,
    renew_tailscale_lease,
    set_desired,
)
from octop.infra.tailscale.paths import TailscalePaths
from octop.infra.tailscale.platform import is_linux, linux_arch, platform_supported
from octop.infra.tailscale.ssh_config import ensure_ssh_config, render_ssh_config
from octop.infra.utils.paths import PathLayout


def test_paths_layout(tmp_path: Path) -> None:
    layout = PathLayout(tmp_path)
    paths = TailscalePaths.from_layout(layout)
    paths.ensure()
    assert paths.bin_dir.is_dir()
    assert paths.state_dir.is_dir()
    assert paths.tailscaled == tmp_path / "tailscale" / "bin" / "tailscaled"
    assert paths.ssh_config == tmp_path / "tailscale" / "ssh_config"
    assert paths.agent_hint == tmp_path / "tailscale" / "AGENT.md"


def test_resolve_hostname_default_and_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("OCTOP_TAILSCALE_HOSTNAME", raising=False)
    assert resolve_hostname() == DEFAULT_HOSTNAME
    assert resolve_hostname("My-Lab") == "my-lab"
    monkeypatch.setenv("OCTOP_TAILSCALE_HOSTNAME", "octop-prod")
    assert resolve_hostname() == "octop-prod"
    assert resolve_hostname("!!!") == DEFAULT_HOSTNAME


def test_ensure_ssh_config_writes_hint(tmp_path: Path) -> None:
    paths = TailscalePaths.from_layout(PathLayout(tmp_path))
    paths.ensure()
    (paths.bin_dir / "tailscale").write_text("", encoding="utf-8")
    out = ensure_ssh_config(paths)
    assert out == paths.ssh_config
    body = paths.ssh_config.read_text(encoding="utf-8")
    assert "ProxyCommand" in body
    assert "tailscale" in body
    assert str(paths.socket_path) in body
    assert "Host *" in render_ssh_config(paths)
    hint = paths.agent_hint.read_text(encoding="utf-8")
    assert "do **not** apt-install" in hint
    assert str(paths.tailscale) in hint


def test_ssh_config_quotes_paths_with_spaces(tmp_path: Path) -> None:
    root = tmp_path / "octop home"
    paths = TailscalePaths.from_layout(PathLayout(root))
    paths.ensure()
    (paths.bin_dir / "tailscale").write_text("", encoding="utf-8")
    body = render_ssh_config(paths)
    assert (
        f'ProxyCommand "{paths.tailscale}"' in body or f"ProxyCommand '{paths.tailscale}'" in body
    )
    assert f'UserKnownHostsFile "{paths.root / "known_hosts"}"' in body


def test_summarize_status_running() -> None:
    raw = {
        "BackendState": "Running",
        "Version": "1.80.0",
        "MagicDNSSuffix": "tailnet.ts.net",
        "CurrentTailnet": {"Name": "alice@example.com", "MagicDNSSuffix": "tailnet.ts.net"},
        "Self": {
            "HostName": "octop",
            "DNSName": "octop.tailnet.ts.net.",
            "TailscaleIPs": ["100.64.0.1", "fd7a::1"],
            "OS": "linux",
            "Online": True,
        },
        "Peer": {
            "n1": {
                "HostName": "pi",
                "DNSName": "pi.tailnet.ts.net.",
                "TailscaleIPs": ["100.64.0.2"],
                "OS": "linux",
                "Online": True,
                "Relay": "sfo",
                "LastSeen": "0001-01-01T00:00:00Z",
            },
            "n2": {
                "HostName": "laptop",
                "DNSName": "laptop.tailnet.ts.net.",
                "TailscaleIPs": ["100.64.0.3"],
                "OS": "macOS",
                "Online": False,
                "LastSeen": "2026-01-02T03:04:05Z",
            },
        },
    }
    summary = summarize_status(raw)
    assert summary["online"] is True
    assert summary["dns_name"] == "octop.tailnet.ts.net"
    assert summary["ips"][0] == "100.64.0.1"
    assert summary["tailnet_name"] == "alice@example.com"
    assert summary["magic_dns_suffix"] == "tailnet.ts.net"
    assert summary["self"] is not None
    assert summary["self"]["hostname"] == "octop"
    assert len(summary["peers"]) == 2
    assert summary["peers"][0]["hostname"] == "pi"
    assert summary["peers"][0]["last_seen"] is None
    assert summary["peers"][1]["hostname"] == "laptop"
    assert summary["version"] == "1.80.0"


def test_lease_claim_renew_release(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    settings = SettingsRepo(pool)

    first = claim_tailscale_lease(settings, owner="a:1")
    assert first is not None
    assert claim_tailscale_lease(settings, owner="b:2") is None

    renewed = renew_tailscale_lease(settings, first)
    assert renewed is not None
    assert renewed.token == first.token

    release_tailscale_lease(settings, first)
    second = claim_tailscale_lease(settings, owner="b:2")
    assert second is not None

    set_desired(settings, True)
    assert is_desired(settings) is True
    set_desired(settings, False)
    assert is_desired(settings) is False


def test_lease_claim_is_exclusive_across_pools(tmp_path: Path) -> None:
    path = tmp_path / "octop.db"
    first = SqlitePool(path)
    run_migrations(first)
    second = SqlitePool(path)
    settings_a = SettingsRepo(first)
    settings_b = SettingsRepo(second)

    held = claim_tailscale_lease(settings_a, owner="instance-a")
    assert held is not None
    assert claim_tailscale_lease(settings_b, owner="instance-b") is None
    assert (
        renew_tailscale_lease(
            settings_b,
            LeaseClaim(owner="instance-b", token="other", until=held.until),
        )
        is None
    )

    with second.transaction() as conn:
        conn.execute("UPDATE tailscale_runtime SET lease_until = 1 WHERE singleton = 1")
    taken = claim_tailscale_lease(settings_b, owner="instance-b")
    assert taken is not None
    assert taken.owner == "instance-b"
    assert renew_tailscale_lease(settings_a, held) is None


def test_platform_helpers_are_consistent() -> None:
    if is_linux():
        assert (linux_arch() is None) == (not platform_supported())
    else:
        assert platform_supported() is False
        assert linux_arch() is None


def test_seed_installs_tailscale_disabled(tmp_path: Path) -> None:
    from octop.infra.agents.plugins.bundled import default_bundled_plugins_root
    from octop.infra.agents.plugins.seed import seed_bundled_plugins

    bundled = default_bundled_plugins_root()
    assert (bundled / "tailscale" / "plugin.yaml").is_file()

    plugins_dir = tmp_path / "plugins"
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")

    changed = seed_bundled_plugins(
        bundled_root=bundled,
        plugins_dir=plugins_dir,
        config_path=config_path,
    )
    assert "tailscale" in changed
    assert (plugins_dir / "tailscale" / "plugin.yaml").is_file()
    assert (plugins_dir / "tailscale" / "skills" / "tailscale-reachability" / "SKILL.md").is_file()

    import json

    cfg = json.loads(config_path.read_text(encoding="utf-8"))
    assert cfg["plugins"]["tailscale"]["enabled"] is False

    # Second seed is a no-op when versions match.
    again = seed_bundled_plugins(
        bundled_root=bundled,
        plugins_dir=plugins_dir,
        config_path=config_path,
    )
    assert again == []
