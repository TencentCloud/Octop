"""Persist OpenSSH ProxyCommand for userspace Tailscale dialing."""

from __future__ import annotations

import shlex
from pathlib import Path

from octop.infra.tailscale.paths import TailscalePaths


def render_ssh_config(paths: TailscalePaths) -> str:
    """Return an OpenSSH fragment that dials peers via ``tailscale nc``."""
    known = paths.root / "known_hosts"
    proxy = (
        f"{shlex.quote(str(paths.tailscale))} "
        f"--socket={shlex.quote(str(paths.socket_path))} nc %h %p"
    )
    return (
        "# Managed by Octop Tailscale plugin — do not edit by hand.\n"
        "# userspace-networking has no kernel TUN; OpenSSH must dial through\n"
        "# the LocalAPI via ``tailscale nc``. Use with ``ssh -F <this file>``.\n"
        "Host *\n"
        f"  ProxyCommand {proxy}\n"
        "  StrictHostKeyChecking accept-new\n"
        f'  UserKnownHostsFile "{known}"\n'
    )


def write_agent_hint(paths: TailscalePaths) -> Path:
    """Write a short reachability note agents can discover under OCTOP_HOME."""
    paths.ensure()
    text = (
        "# Octop instance Tailscale\n"
        "\n"
        "This Octop install already joins one admin-chosen Tailscale tailnet.\n"
        "Experts inherit that mesh — do **not** apt-install Tailscale, do not\n"
        "start a second `tailscaled`, and do not ask the user for a new OAuth URL.\n"
        "\n"
        "## Paths\n"
        "\n"
        f"- CLI: `{paths.tailscale}`\n"
        f"- Socket: `{paths.socket_path}`\n"
        f"- State (node identity): `{paths.state_dir}`\n"
        f"- OpenSSH config: `{paths.ssh_config}`\n"
        "\n"
        "## Status\n"
        "\n"
        "```sh\n"
        f"{paths.tailscale} --socket={paths.socket_path} status\n"
        "```\n"
        "\n"
        "## SSH to a MagicDNS / 100.x host\n"
        "\n"
        "Userspace networking needs ProxyCommand; pass the managed config:\n"
        "\n"
        "```sh\n"
        f"ssh -F {paths.ssh_config} user@hostname 'uname -a'\n"
        "```\n"
        "\n"
        "If Connect has not completed, status will not be Running — tell the\n"
        "admin to finish Admin → Tailscale → Connect. Do not reinvent the VPN.\n"
    )
    path = paths.agent_hint
    path.write_text(text, encoding="utf-8")
    return path


def ensure_ssh_config(paths: TailscalePaths) -> Path:
    """Write the OpenSSH fragment and agent hint under ``$OCTOP_HOME/tailscale``.

    Confined to Octop's own data dir on purpose. A system-wide
    ``/etc/ssh/ssh_config.d`` drop-in would reroute every outbound SSH
    connection on the host through ``tailscale nc`` and break all of them
    whenever the daemon is stopped; callers opt in with ``ssh -F`` instead.
    """
    paths.ensure()
    target = paths.ssh_config
    target.write_text(render_ssh_config(paths), encoding="utf-8")
    write_agent_hint(paths)
    return target
