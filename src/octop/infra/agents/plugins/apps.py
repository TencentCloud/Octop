"""Parse and validate frontend ``apps`` declarations from ``plugin.yaml``."""

from __future__ import annotations

import logging
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

import yaml

logger = logging.getLogger(__name__)

PLUGIN_APP_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,47}$")
PLUGIN_APP_MODES = frozenset({"iframe", "esm"})
_MAX_APP_NAME_LEN = 64
_MAX_APP_DESC_LEN = 256
_MAX_APP_ICON_LEN = 256
_IMAGE_SUFFIXES = frozenset({".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif"})

PluginAppMode = Literal["iframe", "esm"]


@dataclass(frozen=True)
class PluginAppDef:
    """One frontend application entry contributed by an installed plugin."""

    plugin_id: str
    app_id: str
    name: str
    labels: Mapping[str, str] = field(default_factory=dict)
    description: str = ""
    icon: str = "blocks"
    mode: PluginAppMode = "iframe"
    entry: str = ""
    order: int = 100

    @property
    def nav_key(self) -> str:
        return f"app:{self.plugin_id}:{self.app_id}"

    @property
    def permission_key(self) -> str:
        return f"plugin_app:{self.plugin_id}:{self.app_id}"

    def localized_name(self, locale: str | None) -> str:
        if not self.labels:
            return self.name
        norm = (locale or "").strip()
        if not norm:
            return self.name
        if norm in self.labels:
            return self.labels[norm]
        lower = norm.lower()
        base = lower.split("-")[0].split("_")[0]
        for key, value in self.labels.items():
            if not value:
                continue
            kl = key.lower()
            if kl in (lower, base) or kl.split("-")[0].split("_")[0] == base:
                return value
        return self.name


def _is_safe_rel_path(rel: str) -> bool:
    cleaned = rel.strip().replace("\\", "/")
    if not cleaned or cleaned.startswith("/"):
        return False
    return ".." not in cleaned.split("/")


def _normalize_icon(plugin_dir: Path, raw: Any) -> str:
    if not isinstance(raw, str):
        return "blocks"
    icon = raw.strip()
    if not icon:
        return "blocks"
    icon = icon[:_MAX_APP_ICON_LEN]
    if "/" in icon or Path(icon).suffix.lower() in _IMAGE_SUFFIXES:
        if not _is_safe_rel_path(icon):
            return "blocks"
        candidate = (plugin_dir / icon).resolve()
        try:
            candidate.relative_to(plugin_dir.resolve())
        except ValueError:
            return "blocks"
        if not candidate.is_file():
            return "blocks"
        return icon.replace("\\", "/")
    return icon


def _resolve_entry_rel(plugin_dir: Path, raw_entry: Any) -> str | None:
    if not isinstance(raw_entry, str):
        return None
    cleaned = raw_entry.strip().replace("\\", "/").lstrip("/")
    if not _is_safe_rel_path(cleaned):
        return None
    target = (plugin_dir / cleaned).resolve()
    try:
        target.relative_to(plugin_dir.resolve())
    except ValueError:
        return None
    if not target.is_file():
        return None
    return cleaned


def parse_plugin_apps(plugin_dir: Path, plugin_id: str) -> list[PluginAppDef]:
    """Read and validate the optional ``apps`` list from ``plugin.yaml``."""
    manifest_path = plugin_dir / "plugin.yaml"
    if not manifest_path.is_file():
        return []
    try:
        raw_yaml = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    except Exception:
        return []
    if not isinstance(raw_yaml, dict):
        return []
    raw_apps = raw_yaml.get("apps")
    if not isinstance(raw_apps, list):
        return []

    out: list[PluginAppDef] = []
    seen_ids: set[str] = set()
    for item in raw_apps:
        if not isinstance(item, dict):
            continue
        app_id = str(item.get("id") or "").strip()
        if PLUGIN_APP_ID_RE.fullmatch(app_id) is None:
            logger.warning("plugin %s: invalid app id %r; skipped", plugin_id, item.get("id"))
            continue
        if app_id in seen_ids:
            logger.warning("plugin %s: duplicate app id %r; skipped", plugin_id, app_id)
            continue
        name = str(item.get("name") or "").strip()[:_MAX_APP_NAME_LEN]
        if not name:
            logger.warning("plugin %s: app %r missing name; skipped", plugin_id, app_id)
            continue
        raw_mode = str(item.get("mode") or "iframe").strip().lower()
        if raw_mode not in PLUGIN_APP_MODES:
            logger.warning(
                "plugin %s: app %r has unsupported mode %r; skipped", plugin_id, app_id, raw_mode
            )
            continue
        mode: PluginAppMode = "esm" if raw_mode == "esm" else "iframe"
        entry = _resolve_entry_rel(plugin_dir, item.get("entry"))
        if entry is None:
            logger.warning(
                "plugin %s: app %r entry %r missing or invalid; skipped",
                plugin_id,
                app_id,
                item.get("entry"),
            )
            continue

        labels: dict[str, str] = {}
        raw_labels = item.get("labels")
        if isinstance(raw_labels, Mapping):
            for loc, text in raw_labels.items():
                if not isinstance(loc, str) or not isinstance(text, str):
                    continue
                loc_clean = loc.strip()
                text_clean = text.strip()
                if loc_clean and text_clean:
                    labels[loc_clean] = text_clean[:_MAX_APP_NAME_LEN]

        desc = str(item.get("description") or "").strip()[:_MAX_APP_DESC_LEN]
        icon = _normalize_icon(plugin_dir, item.get("icon"))
        raw_order = item.get("order", 100)
        order = raw_order if isinstance(raw_order, int) and not isinstance(raw_order, bool) else 100

        seen_ids.add(app_id)
        out.append(
            PluginAppDef(
                plugin_id=plugin_id,
                app_id=app_id,
                name=name,
                labels=labels,
                description=desc,
                icon=icon,
                mode=mode,
                entry=entry,
                order=order,
            )
        )

    out.sort(key=lambda a: (a.order, a.plugin_id, a.app_id))
    return out


def plugin_app_entry_api_path(plugin_id: str, entry: str) -> str:
    """Map a plugin-root-relative ``entry`` to its ``/api/plugins/{id}/ui/...`` path."""
    cleaned = entry.lstrip("/")
    if cleaned.startswith("ui/"):
        cleaned = cleaned[3:]
    return f"/api/plugins/{plugin_id}/ui/{cleaned}"


def plugin_app_to_dict(app: PluginAppDef) -> dict[str, Any]:
    """Serialize one :class:`PluginAppDef` for JSON API responses."""
    return {
        "key": app.nav_key,
        "permission": app.permission_key,
        "plugin_id": app.plugin_id,
        "app_id": app.app_id,
        "name": app.name,
        "labels": dict(app.labels),
        "description": app.description,
        "icon": app.icon,
        "mode": app.mode,
        "entry": app.entry,
        "entry_url": plugin_app_entry_api_path(app.plugin_id, app.entry),
        "asset_base_url": f"/api/plugins/{app.plugin_id}/ui/",
        "order": app.order,
    }
