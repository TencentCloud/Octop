"""Seed built-in infra plugins and upgrade installed copies from the in-tree catalog.

The in-tree catalog holds only the built-in infra plugins listed in
``BUILTIN_INFRA_PLUGIN_IDS``. They are copied whenever they are missing and stay
disabled until an admin opts in. Every other plugin installs from the remote
market ZIP; seed only refreshes a local copy when the catalog version is newer.
"""

from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any

import yaml

from octop.infra.errors import corrupt_config_error
from octop.infra.utils.json_file import (
    JsonFileCorruptError,
    read_json_object,
    write_json_atomic,
)


def _read_config(config_path: Path) -> dict[str, Any]:
    """Load ``config.json`` for merging; ``{}`` when absent.

    A corrupt file raises instead of reading as empty: ``seed_bundled_plugins``
    always writes back, so merging into ``{}`` would destroy every other setting
    (issue #730).
    """
    try:
        data = read_json_object(config_path)
    except JsonFileCorruptError as exc:
        raise corrupt_config_error(exc.path, exc.detail) from exc
    return data if data is not None else {}


def _write_config(config_path: Path, data: dict[str, Any]) -> None:
    write_json_atomic(config_path, data)


def _plugin_version(plugin_dir: Path) -> tuple[int, ...]:
    path = plugin_dir / "plugin.yaml"
    if not path.is_file():
        return (0,)
    try:
        raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    except Exception:
        return (0,)
    ver = str((raw or {}).get("version") or "0") if isinstance(raw, dict) else "0"
    parts: list[int] = []
    for bit in ver.split("."):
        try:
            parts.append(int(bit))
        except ValueError:
            parts.append(0)
    return tuple(parts) or (0,)


# Built-in infra plugins always seeded into ``plugins_dir`` (disabled by default).
BUILTIN_INFRA_PLUGIN_IDS = frozenset({"tailscale"})


def seed_bundled_plugins(
    *,
    bundled_root: Path,
    plugins_dir: Path,
    config_path: Path,
) -> list[str]:
    """Seed built-in infra plugins and upgrade already-installed bundled copies.

    Marketplace plugins are **not** auto-copied. Built-in infra plugins listed in
    ``BUILTIN_INFRA_PLUGIN_IDS`` are copied when missing and left **disabled**
    until an admin opts in.

    Existing dest dirs are overwritten only when the bundled ``plugin.yaml``
    version is newer (enabled flag is preserved). Does not write config when
    nothing changed.
    """
    if not bundled_root.is_dir():
        return []
    data = _read_config(config_path)
    plugins_cfg = data.get("plugins")
    if not isinstance(plugins_cfg, dict):
        plugins_cfg = {}
        data["plugins"] = plugins_cfg

    changed: list[str] = []
    plugins_dir.mkdir(parents=True, exist_ok=True)
    for child in sorted(bundled_root.iterdir(), key=lambda p: p.name):
        if not child.is_dir() or child.name.startswith("_"):
            continue
        if not (child / "plugin.yaml").is_file():
            continue
        plugin_id = child.name
        dest = plugins_dir / plugin_id
        is_builtin = plugin_id in BUILTIN_INFRA_PLUGIN_IDS

        if not dest.exists():
            if not is_builtin:
                continue
            shutil.copytree(child, dest)
            changed.append(plugin_id)
            entry = plugins_cfg.get(plugin_id)
            if not isinstance(entry, dict):
                entry = {}
            # Opt-in: first seed must not enable infra plugins by default.
            entry["enabled"] = False
            plugins_cfg[plugin_id] = entry
            continue

        if _plugin_version(child) <= _plugin_version(dest):
            continue
        enabled_entry = plugins_cfg.get(plugin_id)
        shutil.rmtree(dest)
        shutil.copytree(child, dest)
        changed.append(plugin_id)
        if isinstance(enabled_entry, dict):
            plugins_cfg[plugin_id] = dict(enabled_entry)
        elif is_builtin:
            plugins_cfg[plugin_id] = {"enabled": False}

    if not changed:
        return []
    data["plugins"] = plugins_cfg
    _write_config(config_path, data)
    return changed
