"""Pluggable frontend theme discovery, validation, installation, and resolution."""

from __future__ import annotations

import html
import io
import json
import os
import re
import shutil
import tempfile
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from octop import __version__ as OCTOP_VERSION
from octop.config import DEFAULT_THEME, normalize_theme_id
from octop.infra.utils.json_file import read_json_object, write_json_atomic
from octop.infra.utils.paths import is_single_path_segment

THEME_MANIFEST_FILENAME = "theme.json"
SERVICE_WORKER_RESET_JS = """\
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
    await self.registration.unregister();
  })());
});
"""
MAX_THEME_ZIP_BYTES = 100 * 1024 * 1024
MAX_THEME_ZIP_ENTRIES = 5000
MAX_THEME_UNCOMPRESSED_BYTES = 250 * 1024 * 1024

_VERSION_PART_RE = re.compile(r"\d+")
_PREVIEW_SUFFIXES = frozenset({".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"})
_PREVIEW_MEDIA_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
}
_PREVIEW_NAMES = (
    "preview.png",
    "preview.jpg",
    "preview.jpeg",
    "preview.webp",
    "preview.svg",
    "screenshot.png",
)
_MAX_PREVIEW_BYTES = 8 * 1024 * 1024


@dataclass(frozen=True)
class ThemeManifest:
    id: str
    name: str
    version: str
    entry: str
    author: str = ""
    description: str = ""
    min_octop_version: str = ""
    preview: str = ""


@dataclass(frozen=True)
class ThemeInfo:
    id: str
    name: str
    version: str
    entry: str
    builtin: bool
    valid: bool
    error: str | None = None
    author: str = ""
    description: str = ""
    min_octop_version: str = ""
    preview: str = ""
    path: str = ""
    has_preview: bool = False


@dataclass(frozen=True)
class ActiveThemeResolution:
    theme_id: str
    valid: bool
    dashboard_dir: Path | None = None
    error: str | None = None
    manifest: ThemeManifest | None = None


def _parse_version_tuple(version: str) -> tuple[int, ...] | None:
    parts = _VERSION_PART_RE.findall(version.strip())
    if not parts:
        return None
    return tuple(int(p) for p in parts[:4])


def is_octop_version_compatible(
    min_octop_version: str,
    current_version: str = OCTOP_VERSION,
) -> bool:
    """True when *current_version* satisfies *min_octop_version*."""
    req = min_octop_version.strip()
    if not req:
        return True
    req_tuple = _parse_version_tuple(req)
    cur_tuple = _parse_version_tuple(current_version)
    if req_tuple is None or cur_tuple is None:
        return False
    max_len = max(len(req_tuple), len(cur_tuple))
    req_padded = req_tuple + (0,) * (max_len - len(req_tuple))
    cur_padded = cur_tuple + (0,) * (max_len - len(cur_tuple))
    return cur_padded >= req_padded


def _resolve_entry_dir(theme_dir: Path, entry: str) -> Path:
    text = entry.strip()
    if not text:
        raise ValueError("theme.json 'entry' must not be empty")
    raw = Path(text)
    if raw.is_absolute() or ".." in raw.parts:
        raise ValueError("theme.json 'entry' must be a relative path inside the theme directory")
    resolved_root = theme_dir.resolve()
    candidate = (resolved_root / raw).resolve()
    try:
        candidate.relative_to(resolved_root)
    except ValueError as exc:
        raise ValueError("theme.json 'entry' escapes the theme directory") from exc
    if not candidate.is_dir():
        raise ValueError(f"theme entry directory '{text}' does not exist")
    if not (candidate / "index.html").is_file():
        raise ValueError(f"theme entry directory '{text}' is missing index.html")
    return candidate


def _require_non_empty_str(data: dict[str, Any], key: str) -> str:
    value = data.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"theme.json missing required string field '{key}'")
    return value.strip()


def _optional_str(data: dict[str, Any], key: str) -> str:
    value = data.get(key)
    if value is None:
        return ""
    if not isinstance(value, str):
        raise ValueError(f"theme.json field '{key}' must be a string")
    return value.strip()


def parse_theme_dir(
    theme_dir: Path,
    *,
    expected_id: str | None = None,
    current_version: str = OCTOP_VERSION,
) -> tuple[ThemeManifest, Path]:
    """Validate *theme_dir* and return ``(manifest, entry_dir)``."""
    manifest_path = theme_dir / THEME_MANIFEST_FILENAME
    if not manifest_path.is_file():
        raise ValueError(f"missing required {THEME_MANIFEST_FILENAME}")
    try:
        raw = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError(f"invalid {THEME_MANIFEST_FILENAME}: {exc}") from exc
    if not isinstance(raw, dict):
        raise ValueError(f"{THEME_MANIFEST_FILENAME} must contain a JSON object")

    raw_id = _require_non_empty_str(raw, "id")
    theme_id = normalize_theme_id(raw_id)
    if theme_id == DEFAULT_THEME:
        raise ValueError("theme id 'default' is reserved for the built-in theme")
    if expected_id is not None and theme_id != expected_id:
        raise ValueError(
            f"theme.json id '{theme_id}' does not match directory name '{expected_id}'"
        )

    name = _require_non_empty_str(raw, "name")
    version = _require_non_empty_str(raw, "version")
    entry = _require_non_empty_str(raw, "entry")
    author = _optional_str(raw, "author")
    description = _optional_str(raw, "description")
    min_octop_version = _optional_str(raw, "min_octop_version")
    preview = _optional_str(raw, "preview")

    if min_octop_version and not is_octop_version_compatible(
        min_octop_version, current_version=current_version
    ):
        raise ValueError(
            f"theme requires Octop >= {min_octop_version} (current: {current_version})"
        )

    entry_dir = _resolve_entry_dir(theme_dir, entry)
    manifest = ThemeManifest(
        id=theme_id,
        name=name,
        version=version,
        entry=entry,
        author=author,
        description=description,
        min_octop_version=min_octop_version,
        preview=preview,
    )
    return manifest, entry_dir


def _safe_preview_file(theme_dir: Path, relative: str) -> Path | None:
    text = relative.strip()
    if not text:
        return None
    raw = Path(text)
    if raw.is_absolute() or ".." in raw.parts:
        return None
    if raw.suffix.lower() not in _PREVIEW_SUFFIXES:
        return None
    root = theme_dir.resolve()
    candidate = (root / raw).resolve()
    try:
        candidate.relative_to(root)
    except ValueError:
        return None
    if not candidate.is_file():
        return None
    try:
        if candidate.stat().st_size > _MAX_PREVIEW_BYTES:
            return None
    except OSError:
        return None
    return candidate


def _declared_preview(theme_dir: Path) -> str:
    manifest_path = theme_dir / THEME_MANIFEST_FILENAME
    if not manifest_path.is_file():
        return ""
    try:
        raw = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        return ""
    if not isinstance(raw, dict):
        return ""
    preview = raw.get("preview")
    return preview.strip() if isinstance(preview, str) else ""


def find_theme_preview(theme_dir: Path) -> Path | None:
    """Return a screenshot inside *theme_dir*, or ``None`` when the theme has none."""
    declared = _safe_preview_file(theme_dir, _declared_preview(theme_dir))
    if declared is not None:
        return declared
    for name in _PREVIEW_NAMES:
        found = _safe_preview_file(theme_dir, name)
        if found is not None:
            return found
    return None


def preview_media_type(path: Path) -> str:
    return _PREVIEW_MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream")


def render_theme_preview_svg(name: str, theme_id: str) -> str:
    """Fallback card shown when a theme does not ship a screenshot."""
    safe_name = html.escape(name or theme_id or "Theme")
    safe_id = html.escape(theme_id or "")
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400" role="img">
  <rect width="640" height="400" fill="#0f172a"/>
  <rect x="28" y="28" width="584" height="344" rx="16" fill="#1e293b" stroke="#334155"/>
  <rect x="52" y="52" width="160" height="296" rx="10" fill="#0f172a"/>
  <rect x="232" y="52" width="356" height="36" rx="8" fill="#38bdf8" opacity="0.85"/>
  <rect x="232" y="108" width="356" height="88" rx="8" fill="#334155"/>
  <rect x="232" y="212" width="168" height="136" rx="8" fill="#1d4ed8" opacity="0.55"/>
  <rect x="416" y="212" width="172" height="136" rx="8" fill="#0f766e" opacity="0.55"/>
  <text x="320" y="250" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-size="28">{safe_name}</text>
  <text x="320" y="286" text-anchor="middle" fill="#94a3b8" font-family="sans-serif" font-size="16">{safe_id}</text>
</svg>
"""


def bundled_default_theme_preview() -> Path:
    """Schematic preview with official Octop logo and mascot for the built-in theme."""
    return Path(__file__).resolve().parent / "default_theme_preview.png"


def render_default_theme_preview_svg() -> str:
    """Built-in schematic preview graphic for the default Octop dashboard theme."""
    return """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400" role="img">
  <rect width="640" height="400" fill="#ffffff"/>
  <!-- Left navigation sidebar -->
  <rect x="0" y="0" width="112" height="400" fill="#f7f8fa"/>
  <line x1="112" y1="0" x2="112" y2="400" stroke="#eceef2"/>
  <!-- Window dots -->
  <circle cx="14" cy="14" r="3" fill="#ff5f57"/>
  <circle cx="24" cy="14" r="3" fill="#febc2e"/>
  <circle cx="34" cy="14" r="3" fill="#28c840"/>
  <!-- Brand logo -->
  <circle cx="18" cy="34" r="6" fill="#e11d48"/>
  <rect x="29" y="30" width="36" height="8" rx="4" fill="#1e293b"/>
  <rect x="70" y="30" width="24" height="8" rx="4" fill="#e5e7eb"/>
  <!-- Active nav item -->
  <rect x="8" y="52" width="96" height="22" rx="6" fill="#eaecef"/>
  <rect x="16" y="59" width="8" height="8" rx="2" fill="#64748b"/>
  <rect x="30" y="60" width="38" height="6" rx="3" fill="#334155"/>
  <!-- Other nav items -->
  <rect x="16" y="84" width="8" height="8" rx="2" fill="#94a3b8"/>
  <rect x="30" y="85" width="34" height="6" rx="3" fill="#94a3b8"/>
  <rect x="16" y="106" width="8" height="8" rx="2" fill="#94a3b8"/>
  <rect x="30" y="107" width="42" height="6" rx="3" fill="#94a3b8"/>
  <rect x="16" y="128" width="8" height="8" rx="2" fill="#94a3b8"/>
  <rect x="30" y="129" width="48" height="6" rx="3" fill="#94a3b8"/>
  <rect x="16" y="156" width="24" height="5" rx="2.5" fill="#cbd5e1"/>
  <rect x="16" y="172" width="8" height="8" rx="2" fill="#94a3b8"/>
  <rect x="30" y="173" width="40" height="6" rx="3" fill="#94a3b8"/>
  <rect x="16" y="194" width="8" height="8" rx="2" fill="#94a3b8"/>
  <rect x="30" y="195" width="30" height="6" rx="3" fill="#94a3b8"/>
  <rect x="16" y="216" width="8" height="8" rx="2" fill="#94a3b8"/>
  <rect x="30" y="217" width="38" height="6" rx="3" fill="#94a3b8"/>
  <rect x="16" y="238" width="8" height="8" rx="2" fill="#94a3b8"/>
  <rect x="30" y="239" width="46" height="6" rx="3" fill="#94a3b8"/>
  <!-- Bottom user profile -->
  <line x1="12" y1="364" x2="100" y2="364" stroke="#e5e7eb"/>
  <circle cx="22" cy="382" r="8" fill="#cbd5e1"/>
  <rect x="36" y="379" width="44" height="6" rx="3" fill="#94a3b8"/>

  <!-- Middle expert/session list -->
  <rect x="112" y="0" width="128" height="400" fill="#fbfbfc"/>
  <line x1="240" y1="0" x2="240" y2="400" stroke="#eceef2"/>
  <!-- Search & tabs -->
  <rect x="122" y="10" width="108" height="18" rx="6" fill="#ffffff" stroke="#e5e7eb"/>
  <rect x="122" y="36" width="32" height="14" rx="5" fill="#ffffff" stroke="#e5e7eb"/>
  <rect x="162" y="39" width="24" height="7" rx="3.5" fill="#cbd5e1"/>
  <rect x="196" y="39" width="24" height="7" rx="3.5" fill="#cbd5e1"/>
  <rect x="122" y="58" width="72" height="16" rx="5" fill="#f1f5f9"/>
  <rect x="200" y="58" width="14" height="16" rx="5" fill="#f1f5f9"/>
  <rect x="218" y="58" width="12" height="16" rx="5" fill="#f1f5f9"/>
  <!-- Expert rows -->
  <circle cx="132" cy="96" r="8" fill="#cbd5e1"/>
  <rect x="146" y="90" width="54" height="6" rx="3" fill="#475569"/>
  <rect x="146" y="100" width="74" height="4" rx="2" fill="#cbd5e1"/>

  <circle cx="132" cy="130" r="8" fill="#cbd5e1"/>
  <rect x="146" y="124" width="46" height="6" rx="3" fill="#475569"/>
  <rect x="146" y="134" width="68" height="4" rx="2" fill="#cbd5e1"/>

  <circle cx="132" cy="164" r="8" fill="#cbd5e1"/>
  <rect x="146" y="158" width="60" height="6" rx="3" fill="#475569"/>
  <rect x="146" y="168" width="72" height="4" rx="2" fill="#cbd5e1"/>

  <circle cx="132" cy="198" r="8" fill="#cbd5e1"/>
  <rect x="146" y="192" width="52" height="6" rx="3" fill="#475569"/>
  <rect x="146" y="202" width="66" height="4" rx="2" fill="#cbd5e1"/>

  <circle cx="132" cy="232" r="8" fill="#cbd5e1"/>
  <rect x="146" y="226" width="58" height="6" rx="3" fill="#475569"/>
  <rect x="146" y="236" width="70" height="4" rx="2" fill="#cbd5e1"/>

  <circle cx="132" cy="266" r="8" fill="#cbd5e1"/>
  <rect x="146" y="260" width="48" height="6" rx="3" fill="#475569"/>
  <rect x="146" y="270" width="64" height="4" rx="2" fill="#cbd5e1"/>

  <!-- Selected expert card -->
  <rect x="120" y="330" width="112" height="36" rx="8" fill="#eef0f3"/>
  <circle cx="134" cy="348" r="8" fill="#94a3b8"/>
  <rect x="148" y="342" width="56" height="6" rx="3" fill="#1e293b"/>
  <rect x="148" y="352" width="70" height="4" rx="2" fill="#94a3b8"/>

  <!-- Main right canvas -->
  <!-- Mascot silhouette -->
  <ellipse cx="440" cy="110" rx="26" ry="22" fill="#fb7185"/>
  <ellipse cx="412" cy="116" rx="10" ry="6" fill="#fda4af"/>
  <ellipse cx="468" cy="116" rx="10" ry="6" fill="#fda4af"/>
  <circle cx="432" cy="110" r="3.5" fill="#1e293b"/>
  <circle cx="448" cy="110" r="3.5" fill="#1e293b"/>
  <circle cx="433" cy="109" r="1.2" fill="#ffffff"/>
  <circle cx="449" cy="109" r="1.2" fill="#ffffff"/>
  <!-- Greeting headline bars -->
  <rect x="372" y="144" width="136" height="12" rx="6" fill="#1e293b"/>
  <rect x="352" y="164" width="176" height="7" rx="3.5" fill="#cbd5e1"/>

  <!-- Quick start 3x2 cards -->
  <rect x="266" y="198" width="108" height="34" rx="8" fill="#ffffff" stroke="#e5e7eb"/>
  <rect x="276" y="207" width="16" height="16" rx="5" fill="#e0e7ff"/>
  <rect x="298" y="209" width="46" height="5" rx="2.5" fill="#475569"/>
  <rect x="298" y="218" width="64" height="4" rx="2" fill="#cbd5e1"/>

  <rect x="386" y="198" width="108" height="34" rx="8" fill="#ffffff" stroke="#e5e7eb"/>
  <rect x="396" y="207" width="16" height="16" rx="5" fill="#dcfce7"/>
  <rect x="418" y="209" width="46" height="5" rx="2.5" fill="#475569"/>
  <rect x="418" y="218" width="64" height="4" rx="2" fill="#cbd5e1"/>

  <rect x="506" y="198" width="108" height="34" rx="8" fill="#ffffff" stroke="#e5e7eb"/>
  <rect x="516" y="207" width="16" height="16" rx="5" fill="#fef9c3"/>
  <rect x="538" y="209" width="46" height="5" rx="2.5" fill="#475569"/>
  <rect x="538" y="218" width="64" height="4" rx="2" fill="#cbd5e1"/>

  <rect x="266" y="242" width="108" height="34" rx="8" fill="#ffffff" stroke="#e5e7eb"/>
  <rect x="276" y="251" width="16" height="16" rx="5" fill="#e0e7ff"/>
  <rect x="298" y="253" width="46" height="5" rx="2.5" fill="#475569"/>
  <rect x="298" y="262" width="64" height="4" rx="2" fill="#cbd5e1"/>

  <rect x="386" y="242" width="108" height="34" rx="8" fill="#ffffff" stroke="#e5e7eb"/>
  <rect x="396" y="251" width="16" height="16" rx="5" fill="#f3e8ff"/>
  <rect x="418" y="253" width="46" height="5" rx="2.5" fill="#475569"/>
  <rect x="418" y="262" width="64" height="4" rx="2" fill="#cbd5e1"/>

  <rect x="506" y="242" width="108" height="34" rx="8" fill="#ffffff" stroke="#e5e7eb"/>
  <rect x="516" y="251" width="16" height="16" rx="5" fill="#ffe4e6"/>
  <rect x="538" y="253" width="46" height="5" rx="2.5" fill="#475569"/>
  <rect x="538" y="262" width="64" height="4" rx="2" fill="#cbd5e1"/>

  <!-- Bottom composer box -->
  <rect x="258" y="308" width="364" height="68" rx="12" fill="#ffffff" stroke="#dfe3ea"/>
  <rect x="272" y="322" width="110" height="7" rx="3.5" fill="#cbd5e1"/>
  <circle cx="278" cy="358" r="8" fill="#eff6ff" stroke="#93c5fd"/>
  <circle cx="300" cy="358" r="6" fill="#f1f5f9"/>
  <circle cx="318" cy="358" r="6" fill="#f1f5f9"/>
  <circle cx="584" cy="358" r="6" fill="#f1f5f9"/>
  <circle cx="604" cy="358" r="8" fill="#e2e8f0"/>
</svg>
"""


def build_theme_template_zip() -> bytes:
    """Build a ready-to-edit starter theme ZIP archive.

    Prefers the bundled ``examples/themes/theme-starter/`` directory so the
    downloaded template always matches the repository starter theme, falling
    back to a minimal inline template when the examples directory is absent.
    """
    from octop.infra.examples_seed import resolve_examples_dir  # noqa: PLC0415

    examples_dir = resolve_examples_dir()
    starter_dir = (examples_dir / "themes" / "theme-starter") if examples_dir else None
    if starter_dir is not None and (starter_dir / "theme.json").is_file():
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for file_path in sorted(starter_dir.rglob("*")):
                if not file_path.is_file():
                    continue
                rel = file_path.relative_to(starter_dir).as_posix()
                zf.write(file_path, arcname=f"theme-starter/{rel}")
        return buf.getvalue()

    manifest = {
        "id": "theme-starter",
        "name": "Octop Theme Starter",
        "version": "1.0.0",
        "entry": "dist",
        "author": "Octop",
        "description": "Minimal starter theme template for Octop.",
        "min_octop_version": "0.1.0",
        "preview": "preview.svg",
    }
    preview_svg = render_theme_preview_svg("Octop Theme Starter", "theme-starter")
    index_html = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Octop Theme Starter</title>
  <style>
    body { margin: 0; padding: 32px 16px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0b1020; color: #e2e8f0; }
    .card { max-width: 680px; margin: 24px auto; padding: 20px 24px; background: #131b33; border: 1px solid #263253; border-radius: 12px; }
    pre { padding: 12px; background: #070b16; border-radius: 8px; overflow: auto; color: #bae6fd; }
  </style>
</head>
<body>
  <main class="card">
    <h1>Octop Theme Starter</h1>
    <p>Edit <code>theme.json</code> and <code>dist/index.html</code>, then zip and upload in Settings.</p>
    <pre id="health">Loading /api/health ...</pre>
  </main>
  <script>
    fetch("/api/health").then(r => r.json()).then(d => {
      document.getElementById("health").textContent = JSON.stringify(d, null, 2);
    }).catch(e => {
      document.getElementById("health").textContent = String(e);
    });
  </script>
</body>
</html>
"""
    readme = (
        "# Octop Theme Starter\n\n"
        "1. Update `id`, `name`, `version`, and `description` in `theme.json`.\n"
        "2. Replace `preview.svg` (or `preview.png`) with your own screenshot.\n"
        "3. Build your frontend into `dist/` (must contain `index.html`).\n"
        "4. Zip this folder and upload it in Octop Settings -> Themes.\n"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("theme-starter/theme.json", json.dumps(manifest, indent=2) + "\n")
        zf.writestr("theme-starter/preview.svg", preview_svg)
        zf.writestr("theme-starter/dist/index.html", index_html)
        zf.writestr("theme-starter/README.md", readme)
    return buf.getvalue()


def builtin_theme_info(builtin_dashboard_dir: Path) -> ThemeInfo:
    """Metadata for the built-in default dashboard."""
    has_index = (builtin_dashboard_dir / "index.html").is_file()
    return ThemeInfo(
        id=DEFAULT_THEME,
        name="Octop Default",
        version=OCTOP_VERSION,
        entry=".",
        builtin=True,
        valid=has_index,
        error=None if has_index else "built-in dashboard index.html not found",
        author="Octop",
        description="Built-in Octop web dashboard.",
        path=str(builtin_dashboard_dir),
        has_preview=True,
    )


def list_themes(
    themes_dir: Path,
    builtin_dashboard_dir: Path,
    *,
    current_version: str = OCTOP_VERSION,
) -> list[ThemeInfo]:
    """Return the built-in theme followed by all discovered custom themes."""
    items: list[ThemeInfo] = [builtin_theme_info(builtin_dashboard_dir)]
    if not themes_dir.is_dir():
        return items

    for child in sorted(themes_dir.iterdir(), key=lambda p: p.name.lower()):
        if not child.is_dir() or child.name.startswith("."):
            continue
        if child.name == DEFAULT_THEME:
            continue
        try:
            manifest, _entry_dir = parse_theme_dir(
                child,
                expected_id=child.name,
                current_version=current_version,
            )
            items.append(
                ThemeInfo(
                    id=manifest.id,
                    name=manifest.name,
                    version=manifest.version,
                    entry=manifest.entry,
                    builtin=False,
                    valid=True,
                    author=manifest.author,
                    description=manifest.description,
                    min_octop_version=manifest.min_octop_version,
                    preview=manifest.preview,
                    path=str(child),
                    has_preview=find_theme_preview(child) is not None,
                )
            )
        except ValueError as exc:
            items.append(
                ThemeInfo(
                    id=child.name,
                    name=child.name,
                    version="",
                    entry="",
                    builtin=False,
                    valid=False,
                    error=str(exc),
                    path=str(child),
                    has_preview=find_theme_preview(child) is not None,
                )
            )
    return items


def resolve_active_theme(
    theme_id: str,
    themes_dir: Path,
    builtin_dashboard_dir: Path,
    *,
    current_version: str = OCTOP_VERSION,
) -> ActiveThemeResolution:
    """Resolve *theme_id* to its static root without falling back on error."""
    try:
        normalized = normalize_theme_id(theme_id)
    except ValueError as exc:
        return ActiveThemeResolution(theme_id=str(theme_id), valid=False, error=str(exc))

    if normalized == DEFAULT_THEME:
        if (builtin_dashboard_dir / "index.html").is_file():
            return ActiveThemeResolution(
                theme_id=DEFAULT_THEME,
                valid=True,
                dashboard_dir=builtin_dashboard_dir,
            )
        return ActiveThemeResolution(
            theme_id=DEFAULT_THEME,
            valid=False,
            error="built-in dashboard index.html not found",
        )

    if not is_single_path_segment(normalized):
        return ActiveThemeResolution(
            theme_id=normalized,
            valid=False,
            error="invalid theme id",
        )

    theme_dir = themes_dir / normalized
    if not theme_dir.is_dir():
        return ActiveThemeResolution(
            theme_id=normalized,
            valid=False,
            error=f"theme directory '{theme_dir}' does not exist",
        )
    try:
        manifest, entry_dir = parse_theme_dir(
            theme_dir,
            expected_id=normalized,
            current_version=current_version,
        )
    except ValueError as exc:
        return ActiveThemeResolution(
            theme_id=normalized,
            valid=False,
            error=str(exc),
        )
    return ActiveThemeResolution(
        theme_id=normalized,
        valid=True,
        dashboard_dir=entry_dir,
        manifest=manifest,
    )


def ensure_theme_usable(
    theme_id: str,
    themes_dir: Path,
    builtin_dashboard_dir: Path,
) -> str:
    """Return the normalized id when the theme can be served, else raise ``ValueError``."""
    resolution = resolve_active_theme(theme_id, themes_dir, builtin_dashboard_dir)
    if not resolution.valid or resolution.dashboard_dir is None:
        raise ValueError(resolution.error or "theme is not usable")
    return resolution.theme_id


def render_theme_error_html(theme_id: str, reason: str, config_path: Path) -> str:
    """Self-contained error page shown when the configured theme is unusable."""
    safe_id = html.escape(theme_id or "(empty)")
    safe_reason = html.escape(reason or "Unknown theme error")
    safe_cfg = html.escape(str(config_path))
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Octop Theme Error</title>
  <style>
    body {{
      margin: 0;
      padding: 32px 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0f172a;
      color: #e2e8f0;
      line-height: 1.6;
    }}
    .card {{
      max-width: 680px;
      margin: 48px auto;
      padding: 28px 32px;
      background: #1e293b;
      border: 1px solid #334155;
      border-radius: 12px;
    }}
    h1 {{ margin: 0 0 12px; font-size: 22px; color: #f8fafc; }}
    .meta {{ color: #94a3b8; font-size: 14px; margin-bottom: 16px; }}
    .reason {{
      padding: 12px 14px;
      background: rgba(239, 68, 68, 0.12);
      border: 1px solid rgba(239, 68, 68, 0.35);
      border-radius: 8px;
      color: #fecaca;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13px;
      word-break: break-word;
    }}
    h2 {{ margin: 22px 0 8px; font-size: 16px; color: #f8fafc; }}
    code {{
      background: #0f172a;
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 13px;
      color: #93c5fd;
    }}
    ul {{ padding-left: 20px; margin: 8px 0 0; }}
    li {{ margin: 6px 0; }}
  </style>
</head>
<body>
  <main class="card">
    <h1>Configured theme could not be loaded</h1>
    <p class="meta">Active theme: <code>{safe_id}</code></p>
    <div class="reason">{safe_reason}</div>
    <h2>How to recover</h2>
    <ul>
      <li>Fix the theme files (ensure <code>theme.json</code> and its <code>entry/index.html</code> exist and match this Octop version).</li>
      <li>Or edit <code>{safe_cfg}</code> and set <code>"theme": "default"</code>, then reload or restart Octop.</li>
      <li>Or start Octop with the environment variable <code>OCTOP_THEME=default</code>.</li>
    </ul>
  </main>
</body>
</html>
"""


def read_persisted_theme(config_path: Path, *, fallback: str = DEFAULT_THEME) -> str:
    """Read ``theme`` from ``config.json``, returning *fallback* if absent or unreadable."""
    try:
        data = read_json_object(config_path)
    except Exception:
        return fallback
    if not data or "theme" not in data:
        return fallback
    try:
        return normalize_theme_id(data.get("theme"))
    except ValueError:
        return fallback


def set_persisted_theme(config_path: Path, theme_id: str) -> str:
    """Persist ``theme`` in ``config.json`` while preserving all other keys."""
    normalized = normalize_theme_id(theme_id)
    existing = read_json_object(config_path) or {}
    existing["theme"] = normalized
    write_json_atomic(config_path, existing)
    return normalized


def active_theme_env_override() -> str | None:
    """Return the active ``OCTOP_THEME`` override, or ``None`` if unset."""
    raw = os.environ.get("OCTOP_THEME")
    if raw is None or not raw.strip():
        return None
    return normalize_theme_id(raw)


def _locate_extracted_theme_root(extract_dir: Path) -> Path:
    if (extract_dir / THEME_MANIFEST_FILENAME).is_file():
        return extract_dir
    children = [p for p in extract_dir.iterdir() if p.name != "__MACOSX"]
    if (
        len(children) == 1
        and children[0].is_dir()
        and (children[0] / THEME_MANIFEST_FILENAME).is_file()
    ):
        return children[0]
    raise ValueError(
        f"archive must contain {THEME_MANIFEST_FILENAME} at the root or inside a single top-level directory"
    )


def install_theme_zip(
    themes_dir: Path,
    payload: bytes,
    *,
    current_version: str = OCTOP_VERSION,
) -> ThemeInfo:
    """Validate and install a theme from a ZIP archive into *themes_dir*."""
    if len(payload) > MAX_THEME_ZIP_BYTES:
        raise ValueError(
            f"theme archive exceeds maximum size of {MAX_THEME_ZIP_BYTES // (1024 * 1024)} MiB"
        )

    themes_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="octop-theme-", dir=str(themes_dir)) as tmp:
        extract_dir = Path(tmp) / "extracted"
        extract_dir.mkdir(parents=True, exist_ok=True)

        try:
            with zipfile.ZipFile(io.BytesIO(payload)) as zf:
                infos = zf.infolist()
                if len(infos) > MAX_THEME_ZIP_ENTRIES:
                    raise ValueError("theme archive contains too many files")
                total_uncompressed = 0
                resolved_extract = extract_dir.resolve()
                for info in infos:
                    if info.is_dir():
                        continue
                    # Reject symlinks (Unix mode 0o120000 in external_attr upper 16 bits).
                    if ((info.external_attr >> 16) & 0o170000) == 0o120000:
                        raise ValueError("theme archive must not contain symbolic links")
                    rel = Path(info.filename)
                    if rel.is_absolute() or ".." in rel.parts:
                        raise ValueError(f"unsafe path in theme archive: {info.filename}")
                    dest = (resolved_extract / rel).resolve()
                    try:
                        dest.relative_to(resolved_extract)
                    except ValueError as exc:
                        raise ValueError(f"unsafe path in theme archive: {info.filename}") from exc
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    with zf.open(info, "r") as src, dest.open("wb") as out:
                        while True:
                            chunk = src.read(65536)
                            if not chunk:
                                break
                            total_uncompressed += len(chunk)
                            if total_uncompressed > MAX_THEME_UNCOMPRESSED_BYTES:
                                raise ValueError(
                                    "theme archive uncompressed size exceeds safety limit"
                                )
                            out.write(chunk)
        except zipfile.BadZipFile as exc:
            raise ValueError("uploaded file is not a valid ZIP archive") from exc

        source_root = _locate_extracted_theme_root(extract_dir)
        manifest, _entry_dir = parse_theme_dir(source_root, current_version=current_version)
        target_dir = themes_dir / manifest.id
        backup_dir = Path(tmp) / "previous"
        if target_dir.exists():
            shutil.move(str(target_dir), str(backup_dir))
        try:
            shutil.move(str(source_root), str(target_dir))
        except Exception:
            if backup_dir.exists() and not target_dir.exists():
                shutil.move(str(backup_dir), str(target_dir))
            raise

    return ThemeInfo(
        id=manifest.id,
        name=manifest.name,
        version=manifest.version,
        entry=manifest.entry,
        builtin=False,
        valid=True,
        author=manifest.author,
        description=manifest.description,
        min_octop_version=manifest.min_octop_version,
        preview=manifest.preview,
        path=str(target_dir),
        has_preview=find_theme_preview(target_dir) is not None,
    )


def delete_theme(themes_dir: Path, theme_id: str, *, active_theme: str) -> None:
    """Delete an installed custom theme."""
    normalized = normalize_theme_id(theme_id)
    if normalized == DEFAULT_THEME:
        raise ValueError("built-in default theme cannot be deleted")
    if normalized == active_theme:
        raise ValueError("cannot delete the currently active theme")
    if not is_single_path_segment(normalized):
        raise ValueError("invalid theme id")
    target = themes_dir / normalized
    if not target.is_dir():
        raise ValueError(f"theme '{normalized}' does not exist")
    shutil.rmtree(target)
