"""octop-browser media paths aligned with IM ``outbound/`` layout."""

from __future__ import annotations

import contextlib
import logging
import os
import secrets
import shutil
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)

OUTBOUND_SCREENSHOTS_REL = "outbound/screenshots"
BROWSER_PROFILES_REL = "browser-profiles"


def parse_octop_user_id(raw: object) -> int | None:
    """Return a positive Octop ``users.id``, or ``None`` if *raw* is unusable."""
    if isinstance(raw, bool) or not isinstance(raw, (int, str)):
        return None
    try:
        user_id = int(raw)
    except (TypeError, ValueError):
        return None
    if user_id <= 0:
        return None
    return user_id


def user_browser_profile(user_id: int) -> str:
    """Stable octop-browser profile name for one Octop user.

    Dashboard and CLI turns use the logged-in user. IM turns use the agent
    owner (the same id already stored on the thread). A leftover on-disk
    ``default`` directory is not migrated and must not be reused.
    """
    return f"user-{user_id}"


def agent_outbound_screenshots_dir(workspace_dir: Path) -> Path:
    """``{workspace_dir}/outbound/screenshots`` — same convention as IM ``outbound/``."""
    dest = Path(workspace_dir) / OUTBOUND_SCREENSHOTS_REL
    dest.mkdir(parents=True, exist_ok=True)
    return dest


def legacy_harness_profiles_dir() -> Path:
    """Pre-Octop default: ``~/.harness-browser/profiles``."""
    return Path.home() / ".harness-browser" / "profiles"


def _profile_dir_is_empty(directory: Path) -> bool:
    if not directory.is_dir():
        return True
    for child in directory.iterdir():
        if child.name.startswith("."):
            continue
        return False
    return True


def _maybe_migrate_legacy_profiles(dest: Path) -> None:
    """One-shot move from ``~/.harness-browser/profiles`` when *dest* is empty."""
    legacy = legacy_harness_profiles_dir()
    if not _profile_dir_is_empty(dest):
        return
    if not legacy.is_dir() or _profile_dir_is_empty(legacy):
        return
    logger.info("Migrating browser profiles %s → %s", legacy, dest)
    try:
        for child in legacy.iterdir():
            target = dest / child.name
            if target.exists():
                continue
            shutil.move(str(child), str(target))
    except OSError as exc:
        logger.warning("Legacy browser profile migration skipped: %s", exc)


def octop_browser_profiles_dir(paths: PathLayout | None = None) -> Path:
    """Shared Chrome profiles root: ``~/.octop/browser-profiles``.

    Profiles live under one Octop-owned root and are named ``user-<id>``.
    A pre-isolation ``default`` directory, if present, is left untouched.
    Prefer this directory over ``~/.harness-browser/profiles`` or system
    ``/tmp``.

    When the Octop dir is empty and a legacy ``~/.harness-browser`` profiles tree
    exists, contents are moved once so login cookies survive the cutover.
    """
    if paths is None:
        from octop.infra.utils.paths import PathLayout  # noqa: PLC0415

        paths = PathLayout.from_env()
    dest = paths.root / BROWSER_PROFILES_REL
    dest.mkdir(parents=True, exist_ok=True)
    _maybe_migrate_legacy_profiles(dest)
    return dest


def _default_screenshot_filename(directory: Path) -> Path:
    """Generate a unique timestamped screenshot filename inside *directory*."""
    ts_ms = int(time.time() * 1000)
    candidate = directory / f"octop-{ts_ms}.png"
    if candidate.exists():
        return directory / f"octop-{ts_ms}-{secrets.token_hex(3)}.png"
    return candidate


def resolve_agent_screenshot_path(
    workspace_dir: Path,
    raw_path: str | Path | None = None,
) -> Path:
    """Resolve a browser screenshot output path strictly within *workspace_dir*."""
    ws = Path(workspace_dir).resolve()
    shots_dir = agent_outbound_screenshots_dir(ws).resolve()

    cleaned = "" if raw_path is None else str(raw_path).strip()
    if "\x00" in cleaned:
        raise ValueError("screenshot path must not contain null bytes")
    if not cleaned:
        return _default_screenshot_filename(shots_dir)

    slash_norm = cleaned.replace("\\", "/")
    if ".." in Path(slash_norm).parts:
        raise ValueError("screenshot path must not contain '..'")

    if slash_norm.startswith(("~", "/")) or Path(cleaned).is_absolute():
        expanded = Path(cleaned).expanduser()
        resolved_expanded = expanded.resolve()
        if resolved_expanded.is_relative_to(ws):
            candidate = resolved_expanded
            if candidate in (ws, shots_dir) or candidate.is_dir():
                target_dir = candidate if candidate.is_relative_to(shots_dir) else shots_dir
                candidate = _default_screenshot_filename(target_dir)
        else:
            name = Path(slash_norm.rstrip("/")).name
            if not name or name in {".", ".."} or slash_norm.endswith("/"):
                candidate = _default_screenshot_filename(shots_dir)
            else:
                candidate = shots_dir / name
    else:
        rel = slash_norm
        while rel.startswith("./"):
            rel = rel[2:]
        if rel in {"", ".", OUTBOUND_SCREENSHOTS_REL, f"{OUTBOUND_SCREENSHOTS_REL}/"}:
            candidate = _default_screenshot_filename(shots_dir)
        elif rel.startswith(f"{OUTBOUND_SCREENSHOTS_REL}/"):
            sub = rel[len(OUTBOUND_SCREENSHOTS_REL) + 1 :]
            if sub.endswith("/") or not sub:
                target_dir = (shots_dir / sub.rstrip("/")) if sub.rstrip("/") else shots_dir
                candidate = _default_screenshot_filename(target_dir)
            else:
                candidate = shots_dir / sub
        elif rel.startswith("outbound/"):
            if rel.endswith("/"):
                candidate = _default_screenshot_filename(ws / rel.rstrip("/"))
            else:
                candidate = ws / rel
        elif rel.endswith("/"):
            candidate = _default_screenshot_filename(shots_dir / rel.rstrip("/"))
        else:
            candidate = shots_dir / rel

    resolved = candidate.resolve()
    if not resolved.is_relative_to(ws) or resolved in (ws, shots_dir):
        raise ValueError("screenshot path must stay within the agent workspace")
    if not resolved.parent.resolve().is_relative_to(ws):
        raise ValueError("screenshot path must stay within the agent workspace")
    resolved.parent.mkdir(parents=True, exist_ok=True)
    return resolved


def configure_browser_screenshots_dir(screenshots_dir: Path) -> None:
    """Point octop-browser screenshot actions at an agent workspace directory."""
    resolved = screenshots_dir.resolve()
    resolved.mkdir(parents=True, exist_ok=True)
    os.environ["BROWSER_USE_SCREENSHOTS_DIR"] = str(resolved)
    with contextlib.suppress(Exception):
        from octop_browser.settings import settings as hb_settings  # noqa: PLC0415

        hb_settings.screenshots_dir = resolved
    logger.debug("BROWSER_USE_SCREENSHOTS_DIR=%s", resolved)


def configure_browser_profiles_dir(profiles_dir: Path | None = None) -> Path:
    """Point octop-browser at a profiles directory; return the resolved root.

    When *profiles_dir* is omitted, uses :func:`octop_browser_profiles_dir`
    (including legacy migration). Also updates ``BROWSER_USE_PROFILES_DIR``
    and in-process octop-browser settings.
    """
    root = Path(profiles_dir) if profiles_dir is not None else octop_browser_profiles_dir()
    root.mkdir(parents=True, exist_ok=True)
    resolved = root.resolve()
    os.environ["BROWSER_USE_PROFILES_DIR"] = str(resolved)
    with contextlib.suppress(Exception):
        from octop_browser.settings import settings as hb_settings  # noqa: PLC0415

        hb_settings.profiles_dir = resolved
    logger.debug("BROWSER_USE_PROFILES_DIR=%s", resolved)
    return resolved


def configure_browser_idle_timeout(timeout_minutes: int) -> None:
    """Apply Octop's browser idle policy to octop-browser."""
    timeout = max(int(timeout_minutes), 0)
    os.environ["BROWSER_USE_IDLE_TIMEOUT_MINUTES"] = str(timeout)
    with contextlib.suppress(Exception):
        from octop_browser.settings import settings as hb_settings  # noqa: PLC0415

        runtime_settings: Any = hb_settings
        runtime_settings.idle_timeout_minutes = float(timeout)
    logger.debug("BROWSER_USE_IDLE_TIMEOUT_MINUTES=%s", timeout)


def harness_settings_for_screenshots_dir(screenshots_dir: Path) -> Any | None:
    """Build :class:`OctopSettings` when octop-browser is installed."""
    try:
        from octop_browser.settings import OctopSettings
    except ImportError:
        return None
    return OctopSettings(screenshots_dir=screenshots_dir.resolve())


def legacy_harness_screenshots_dir() -> Path:
    return Path.home() / ".harness-browser" / "screenshots"
