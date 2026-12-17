"""Install, load, and expose plugins under ``~/.octop/plugins/``."""

from __future__ import annotations

import asyncio
import concurrent.futures
import hashlib
import importlib
import json
import logging
import os
import re
import shutil
import sys
import tempfile
import threading
import urllib.error
import zipfile
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import yaml
from octop_harness.plugins import (
    LoadedPlugin,
    PluginManifest,
    PluginRegistry,
    discover_plugin_dirs,
    load_plugin_dir,
    unload_plugin,
)

from octop.infra.agents.plugins.apps import (
    PluginAppDef,
    parse_plugin_apps,
    plugin_app_to_dict,
)
from octop.infra.agents.plugins.installation import (
    MAX_ARCHIVE_BYTES,
    MAX_EXTRACTED_BYTES,
    download,
    install_dependencies,
)
from octop.infra.agents.plugins.legacy_imports import ensure_legacy_harness_agent_alias
from octop.infra.agents.plugins.seed import BUILTIN_INFRA_PLUGIN_IDS
from octop.infra.db.repos.control_files import ControlFileRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.errors import ErrorCode, OctopError, corrupt_config_error
from octop.infra.market import (
    PortalMarketError,
    get_market_plugin,
    is_market_archive_url,
    list_market_plugins,
    pick_localized,
)
from octop.infra.market.errors import local_network_error
from octop.infra.utils.json_file import (
    JsonFileCorruptError,
    read_json_object,
    write_json_atomic,
)

logger = logging.getLogger(__name__)

PLUGINS_ENABLED = "plugins.enabled"
PLUGINS_REVISION = "plugins.revision"

_MAX_PLUGIN_ARCHIVE_BYTES = 100 * 1024 * 1024
_MAX_PLUGIN_ZIP_ENTRIES = 2_000
_MAX_PLUGIN_UNCOMPRESSED_BYTES = MAX_EXTRACTED_BYTES
_MAX_PLUGIN_MEMBER_BYTES = 64 * 1024 * 1024
_MAX_PLUGIN_COMPRESSION_RATIO = 100.0
_DOWNLOAD_CHUNK = 64 * 1024

_GITHUB_BLOB_RE = re.compile(
    r"^https?://(?:www\.)?github\.com/"
    r"(?P<owner>[^/]+)/(?P<repo>[^/]+)/(?:blob|raw)/"
    r"(?P<ref>[^/]+)/(?P<path>.+)$",
    re.IGNORECASE,
)


_CHANNEL_FINGERPRINTS: dict[str, str] = {}


def _channel_fingerprint(directory: Path) -> str:
    digest = hashlib.sha256()
    for path in sorted(directory.rglob("*")):
        if not path.is_file() or any(
            part in {"__pycache__", ".git"} for part in path.relative_to(directory).parts
        ):
            continue
        digest.update(str(path.relative_to(directory)).encode())
        digest.update(path.read_bytes())
    return digest.hexdigest()


def normalize_plugin_download_url(url: str) -> str:
    """Rewrite GitHub ``/blob/`` (and ``/raw/``) page URLs to raw content URLs.

    ``https://github.com/org/repo/blob/main/plugin.zip`` returns HTML, not the
    archive — that is the common cause of ``BadZipFile`` during install.
    """
    cleaned = url.strip()
    match = _GITHUB_BLOB_RE.match(cleaned)
    if match is None:
        return cleaned
    owner = match.group("owner")
    repo = match.group("repo")
    ref = match.group("ref")
    path = match.group("path").lstrip("/")
    return f"https://raw.githubusercontent.com/{owner}/{repo}/{ref}/{path}"


def _purge_plugin_modules(plugin_id: str) -> None:
    """Evict cached plugin entry and submodule imports before reload or unload."""
    safe_id = plugin_id.replace("-", "_")
    module_name = f"harness_plugin_{safe_id}"
    sys.modules.pop(module_name, None)
    prefix = module_name + "."
    for key in list(sys.modules):
        if key.startswith(prefix):
            sys.modules.pop(key, None)
    importlib.invalidate_caches()


def _load_plugin_dir(
    plugin_dir: Path,
    *,
    install_deps: bool,
    plugin_id: str | None = None,
) -> LoadedPlugin:
    """Load one plugin, accepting the pre-rename ``harness_agent`` import."""
    ensure_legacy_harness_agent_alias()
    target_id = plugin_id
    if target_id is None:
        try:
            target_id = PluginManifest.load(plugin_dir / "plugin.yaml").id
        except Exception:
            target_id = None
    if target_id:
        _purge_plugin_modules(target_id)
    try:
        return load_plugin_dir(plugin_dir, install_deps=install_deps)
    except Exception:
        if target_id:
            _purge_plugin_modules(target_id)
        raise


def _read_global_plugins(config_path: Path) -> dict[str, bool]:
    if not config_path.is_file():
        return {}
    try:
        raw = json.loads(config_path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    plugins = raw.get("plugins")
    if not isinstance(plugins, dict):
        return {}
    out: dict[str, bool] = {}
    for plugin_id, entry in plugins.items():
        if isinstance(entry, dict):
            out[str(plugin_id)] = bool(entry.get("enabled", True))
        else:
            out[str(plugin_id)] = True
    return out


def _write_global_plugin_enabled(config_path: Path, plugin_id: str, enabled: bool) -> None:
    """Merge ``plugins.<id>.enabled`` into ``config.json`` without dropping other keys.

    A corrupt config.json raises instead of being treated as empty: merging into
    ``{}`` and writing back destroys every other setting, including the
    ``database`` section (issue #730).
    """
    try:
        data = read_json_object(config_path)
    except JsonFileCorruptError as exc:
        raise corrupt_config_error(exc.path, exc.detail) from exc
    if data is None:
        data = {}
    plugins = data.get("plugins")
    if not isinstance(plugins, dict):
        plugins = {}
        data["plugins"] = plugins
    entry = plugins.get(plugin_id)
    if not isinstance(entry, dict):
        entry = {}
    entry["enabled"] = bool(enabled)
    plugins[plugin_id] = entry
    write_json_atomic(config_path, data)


def _assert_http_url(url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise OctopError(
            ErrorCode.PLUGIN_INVALID_ARCHIVE,
            "plugin URL must be an http(s) address to a ZIP archive",
        )


def _assert_zip_magic(archive: Path) -> None:
    with archive.open("rb") as source:
        head = source.read(4)
    if len(head) < 2 or head[:2] != b"PK":
        raise OctopError(
            ErrorCode.PLUGIN_INVALID_ARCHIVE,
            "file is not a valid ZIP archive",
        )


def _archive_error(message: str) -> OctopError:
    return OctopError(ErrorCode.PLUGIN_INVALID_ARCHIVE, message)


def _validate_plugin_zip(zf: zipfile.ZipFile) -> list[zipfile.ZipInfo]:
    infos = zf.infolist()
    if len(infos) > _MAX_PLUGIN_ZIP_ENTRIES:
        raise _archive_error("plugin ZIP contains too many entries")

    total_uncompressed = 0
    for member in infos:
        if member.file_size < 0 or member.file_size > _MAX_PLUGIN_MEMBER_BYTES:
            raise _archive_error(f"plugin ZIP member is too large: {member.filename}")
        total_uncompressed += member.file_size
        if total_uncompressed > _MAX_PLUGIN_UNCOMPRESSED_BYTES:
            raise _archive_error("plugin ZIP expands beyond 64 MiB")
        compressed = member.compress_size or 0
        if (
            compressed > 0
            and member.file_size > 1024 * 1024
            and member.file_size / compressed > _MAX_PLUGIN_COMPRESSION_RATIO
        ):
            raise _archive_error(f"plugin ZIP compression ratio is too high: {member.filename}")
    return infos


def _read_plugin_yaml(plugin_dir: Path) -> dict[str, Any]:
    raw = yaml.safe_load((plugin_dir / "plugin.yaml").read_text(encoding="utf-8"))
    return raw if isinstance(raw, dict) else {}


def parse_plugin_ui_meta(plugin_dir: Path) -> dict[str, str] | None:
    """Return ``{entry, manifest}`` relative paths when ``plugin.yaml`` declares ``ui``.

    Missing entry file → ``None`` (treat as backend-only). Harness ignores the
    ``ui`` key; Octop surfaces it for Dashboard dynamic loading.
    """
    try:
        data = _read_plugin_yaml(plugin_dir)
    except Exception:
        return None
    ui = data.get("ui")
    if not isinstance(ui, dict):
        return None
    entry = str(ui.get("entry") or "ui/dist/index.js").strip()
    manifest = str(ui.get("manifest") or "ui/dist/manifest.json").strip()
    if not entry or ".." in entry.replace("\\", "/").split("/"):
        return None
    if ".." in manifest.replace("\\", "/").split("/"):
        return None
    if not (plugin_dir / entry).is_file():
        logger.warning(
            "plugin %s declares ui.entry=%s but file is missing",
            plugin_dir.name,
            entry,
        )
        return None
    return {"entry": entry, "manifest": manifest}


def plugin_skill_names(root: Path) -> list[str]:
    """Directory names that contain a ``SKILL.md``."""
    if not root.is_dir():
        return []
    names = [
        path.name for path in root.iterdir() if path.is_dir() and (path / "SKILL.md").is_file()
    ]
    names.sort()
    return names


def plugin_ui_window_count(plugin_dir: Path, ui_meta: dict[str, str] | None) -> int:
    """Chat UI surfaces declared by a plugin.

    A ``renderers`` list in the UI manifest wins. Otherwise a present ``ui``
    entry counts as one window.
    """
    if not ui_meta:
        return 0
    manifest_path = plugin_dir / ui_meta["manifest"]
    if manifest_path.is_file():
        try:
            parsed = json.loads(manifest_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            parsed = None
        if isinstance(parsed, dict):
            renderers = parsed.get("renderers")
            if isinstance(renderers, list):
                count = sum(
                    1
                    for item in renderers
                    if isinstance(item, dict) and str(item.get("id") or "").strip()
                )
                if count:
                    return count
    return 1


_ICON_FILE_SUFFIXES = {".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif"}

# Stable catalog slugs for Dashboard grouping. Unknown values still pass through.
PLUGIN_GROUPS: frozenset[str] = frozenset(
    {
        "lifestyle",
        "news",
        "finance",
        "media",
        "fun",
        "games",
        "tools",
        "ops",
    },
)


def parse_plugin_group(plugin_dir: Path) -> str | None:
    """Optional ``group`` slug from ``plugin.yaml`` (e.g. ``lifestyle``, ``games``)."""
    try:
        data = _read_plugin_yaml(plugin_dir)
    except Exception:
        return None
    raw = data.get("group")
    if raw is None:
        return None
    group = str(raw).strip().lower().replace("_", "-")
    if not group or len(group) > 64:
        return None
    if not all(ch.isalnum() or ch == "-" for ch in group):
        return None
    return group


def parse_plugin_author(plugin_dir: Path) -> str:
    """Optional ``author`` from ``plugin.yaml`` (empty means Octop official)."""
    try:
        data = _read_plugin_yaml(plugin_dir)
    except Exception:
        return ""
    raw = data.get("author")
    if not isinstance(raw, str):
        return ""
    author = raw.strip()
    if not author or len(author) > 128:
        return ""
    return author


def parse_plugin_icon(
    plugin_dir: Path,
    *,
    asset_prefix: str | None = None,
) -> str | None:
    """Optional ``icon`` from ``plugin.yaml`` for Dashboard cards.

    Accepts emoji text, absolute ``http(s)://`` / ``/api/...`` URLs, or a
    plugin-relative image path (e.g. ``icon.svg``) resolved to
    ``/api/plugins/{id}/ui/...`` (or ``asset_prefix`` when listing the market).
    """
    try:
        data = _read_plugin_yaml(plugin_dir)
    except Exception:
        return None
    raw = data.get("icon")
    if raw is None:
        return None
    icon = str(raw).strip()
    if not icon or len(icon) > 2048:
        return None
    if icon.startswith(("http://", "https://", "/api/", "data:image/")) or icon.startswith("//"):
        return icon
    # Relative image file shipped with the plugin package.
    cleaned = icon.lstrip("/").replace("\\", "/")
    if (
        cleaned
        and ".." not in cleaned.split("/")
        and Path(cleaned).suffix.lower() in _ICON_FILE_SUFFIXES
    ):
        target = (plugin_dir / cleaned).resolve()
        try:
            target.relative_to(plugin_dir.resolve())
        except ValueError:
            return icon
        if target.is_file():
            plugin_id = str(data.get("id") or plugin_dir.name).strip() or plugin_dir.name
            prefix = (asset_prefix or f"/api/plugins/{plugin_id}/ui").rstrip("/")
            return f"{prefix}/{cleaned}"
    return icon


def parse_plugin_requires(plugin_dir: Path) -> list[str]:
    try:
        data = _read_plugin_yaml(plugin_dir)
    except Exception:
        return []
    raw = data.get("requires") or []
    if not isinstance(raw, list):
        return []
    return [str(r).strip() for r in raw if str(r).strip()]


def _read_installed_version(plugin_dir: Path) -> str | None:
    try:
        data = _read_plugin_yaml(plugin_dir)
    except Exception:
        return None
    ver = data.get("version")
    if ver is None:
        return None
    text = str(ver).strip()
    return text or None


def _read_tree(root: Path) -> list[tuple[str, bytes]]:
    payloads: list[tuple[str, bytes]] = []
    if not root.is_dir():
        return payloads
    for dirpath, _dirnames, filenames in os.walk(root):
        current = Path(dirpath)
        for filename in filenames:
            path = current / filename
            try:
                if path.is_symlink() or not path.is_file():
                    continue
                payloads.append((path.relative_to(root).as_posix(), path.read_bytes()))
            except OSError:
                continue
    return payloads


def _version_tuple(version: str | None) -> tuple[int, ...]:
    ver = str(version or "0").strip() or "0"
    parts: list[int] = []
    for bit in ver.split("."):
        try:
            parts.append(int(bit))
        except ValueError:
            parts.append(0)
    return tuple(parts) or (0,)


_MARKET_ASSET_SUFFIXES = frozenset({".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif"})


class PluginManager:
    def __init__(self, *, plugins_dir: Path, config_path: Path) -> None:
        self._plugins_dir = plugins_dir
        self._config_path = config_path
        self._control_files: ControlFileRepo | None = None
        self._plugin_settings: SettingsRepo | None = None
        self._plugins_dir.mkdir(parents=True, exist_ok=True)
        # Last-known tool metadata so Admin / Experts can still list tools after
        # a global disable unloads the plugin from the process registry.
        self._tool_catalog: dict[str, list[dict[str, Any]]] = {}
        self._skill_catalog: dict[str, set[str]] = {}
        self._hook_catalog: dict[str, int] = {}
        self._install_locks: dict[str, threading.Lock] = {}
        self._install_guard = threading.Lock()
        self._install_context = threading.local()

    async def prepare_reload(self) -> None:
        def prepare() -> None:
            enabled = self.global_enabled_map()
            for directory in discover_plugin_dirs(self._plugins_dir):
                try:
                    manifest = PluginManifest.load(directory / "plugin.yaml")
                    if enabled.get(manifest.id, True):
                        install_dependencies(directory)
                except Exception as exc:
                    logger.error(
                        "failed to prepare plugin reload from %s: %s",
                        directory,
                        exc,
                        exc_info=True,
                    )

        await asyncio.get_running_loop().run_in_executor(None, prepare)

    async def install_async(self, method: str, *args: Any, **kwargs: Any) -> LoadedPlugin:
        """Prepare in a worker, register on the event loop, and drain on cancellation."""
        loop = asyncio.get_running_loop()

        def worker() -> LoadedPlugin:
            def on_loop(action: Callable[[], LoadedPlugin]) -> LoadedPlugin:
                result: concurrent.futures.Future[LoadedPlugin] = concurrent.futures.Future()

                def run() -> None:
                    try:
                        result.set_result(action())
                    except BaseException as exc:
                        result.set_exception(exc)

                loop.call_soon_threadsafe(run)
                return result.result()

            self._install_context.commit = on_loop
            try:
                return getattr(self, method)(*args, **kwargs)  # type: ignore[no-any-return]
            finally:
                del self._install_context.commit

        pending = loop.run_in_executor(None, worker)
        try:
            return await asyncio.shield(pending)
        except asyncio.CancelledError:
            # A cancelled HTTP request must not release the plugin lock while
            # its worker can still replace files or mutate the registry.
            while not pending.done():
                try:
                    await asyncio.shield(pending)
                except asyncio.CancelledError:
                    continue
                except Exception:
                    break
            if not pending.cancelled():
                pending.exception()
            raise

    @property
    def plugins_dir(self) -> Path:
        return self._plugins_dir

    def _stored_enabled_map(self) -> dict[str, bool]:
        """Flags exactly as persisted: shared settings when attached, else ``config.json``."""
        settings = self._plugin_settings
        if settings is not None:
            raw = settings.get(PLUGINS_ENABLED)
            if raw:
                try:
                    data = json.loads(raw)
                except json.JSONDecodeError:
                    data = None
                if isinstance(data, dict):
                    return {str(key): bool(value) for key, value in data.items()}
            return {}
        return _read_global_plugins(self._config_path)

    def global_enabled_map(self) -> dict[str, bool]:
        flags = self._stored_enabled_map()
        # Built-in infra plugins are opt-in. Settings written before such a
        # plugin shipped have no entry for it, and a missing entry reads as
        # enabled everywhere else, so default it to off here.
        for plugin_id in BUILTIN_INFRA_PLUGIN_IDS:
            flags.setdefault(plugin_id, False)
        return flags

    def attach_control_plane(self, files: ControlFileRepo, settings: SettingsRepo) -> None:
        """Use the shared file table as the plugin source of truth."""
        self._control_files = files
        self._plugin_settings = settings
        self._adopt_local_plugins()
        self._ensure_plugin_cache()

    def _adopt_local_plugins(self) -> None:
        """Copy this machine's plugin trees once, before the revision marker exists."""
        files = self._control_files
        settings = self._plugin_settings
        if files is None or settings is None:
            return
        if settings.get(PLUGINS_REVISION) is not None:
            return
        for child in self._plugins_dir.iterdir():
            if not child.is_dir() or child.name.startswith(".") or child.is_symlink():
                continue
            if not (child / "plugin.yaml").is_file():
                continue
            if files.has_owner(ControlFileRepo.PLUGIN, child.name):
                continue
            payloads = _read_tree(child)
            if payloads:
                files.replace_tree(ControlFileRepo.PLUGIN, child.name, payloads)
        if settings.get(PLUGINS_ENABLED) is None:
            flags = _read_global_plugins(self._config_path)
            settings.set(PLUGINS_ENABLED, json.dumps(flags, sort_keys=True))
        owners = files.owners(ControlFileRepo.PLUGIN)
        settings.set(PLUGINS_REVISION, "1" if owners else "0")

    def _set_enabled_flag(self, plugin_id: str, enabled: bool) -> None:
        settings = self._plugin_settings
        if settings is None:
            _write_global_plugin_enabled(self._config_path, plugin_id, enabled)
            return
        current = self._stored_enabled_map()
        current[plugin_id] = bool(enabled)
        settings.set(PLUGINS_ENABLED, json.dumps(current, sort_keys=True))

    def _revision_marker(self) -> Path:
        return self._plugins_dir / ".control-revision"

    def _ensure_plugin_cache(self) -> None:
        files = self._control_files
        settings = self._plugin_settings
        if files is None or settings is None:
            return
        revision = settings.get(PLUGINS_REVISION) or "0"
        marker = self._revision_marker()
        try:
            current = marker.read_text(encoding="utf-8") if marker.is_file() else None
        except OSError:
            current = None
        if current == revision:
            return
        self._plugins_dir.mkdir(parents=True, exist_ok=True)
        owners = set(files.owners(ControlFileRepo.PLUGIN))
        if not owners and revision == "0":
            marker.write_text(revision, encoding="utf-8")
            return
        for child in list(self._plugins_dir.iterdir()):
            if child.name == ".control-revision" or not child.is_dir():
                continue
            if child.name not in owners:
                shutil.rmtree(child, ignore_errors=True)
        for owner in owners:
            dest = self._plugins_dir / owner
            if dest.exists():
                shutil.rmtree(dest)
            dest.mkdir(parents=True)
            for relative, content in files.list_files(ControlFileRepo.PLUGIN, owner):
                target = dest / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(content)
        marker.write_text(revision, encoding="utf-8")

    def _bump_plugin_revision(self) -> None:
        settings = self._plugin_settings
        if settings is None:
            return
        raw = settings.get(PLUGINS_REVISION) or "0"
        try:
            revision = str(int(raw) + 1)
        except ValueError:
            revision = "1"
        settings.set(PLUGINS_REVISION, revision)
        try:
            self._revision_marker().write_text(revision, encoding="utf-8")
        except OSError:
            logger.warning("failed to record plugin cache revision")

    def _persist_plugin_tree(self, plugin_id: str) -> None:
        files = self._control_files
        if files is None:
            return
        files.replace_tree(
            ControlFileRepo.PLUGIN,
            plugin_id,
            _read_tree(self._plugins_dir / plugin_id),
        )
        self._bump_plugin_revision()

    def persist_plugin_tree(self, plugin_id: str) -> None:
        """Persist an installed plugin directory into the cluster control plane if enabled."""
        self._persist_plugin_tree(plugin_id)

    def seed_bundled(self) -> list[str]:
        """Seed built-in infra plugins and upgrade installed bundled copies."""
        from octop.infra.agents.plugins.bundled import default_bundled_plugins_root
        from octop.infra.agents.plugins.seed import seed_bundled_plugins

        copied = seed_bundled_plugins(
            bundled_root=default_bundled_plugins_root(),
            plugins_dir=self._plugins_dir,
            config_path=self._config_path,
        )
        for plugin_id in copied:
            self._persist_plugin_tree(plugin_id)
        return copied

    def market_root(self) -> Path:
        from octop.infra.agents.plugins.bundled import default_bundled_plugins_root

        return default_bundled_plugins_root()

    def market_plugin_dir(self, plugin_id: str) -> Path | None:
        """Return a catalog plugin directory when it exists under the market root."""
        cleaned = plugin_id.strip()
        if not cleaned or ".." in cleaned or "/" in cleaned or "\\" in cleaned:
            return None
        dest = self.market_root() / cleaned
        if dest.is_dir() and (dest / "plugin.yaml").is_file():
            return dest
        return None

    def list_market(self, language: str = "zh") -> list[dict[str, Any]]:
        """List marketplace plugins from the portal catalog."""
        try:
            remote = list_market_plugins()
        except PortalMarketError as exc:
            logger.warning("remote plugin market unavailable: %s", exc)
            network_error = local_network_error(exc)
            if network_error is not None:
                raise network_error from exc
            raise OctopError(
                ErrorCode.PLUGIN_MARKET_FAILED,
                "plugin market failed: upstream request failed",
                details={"reason": "upstream request failed"},
            ) from exc
        return [self._remote_plugin_row(item, language) for item in remote]

    def _remote_plugin_row(self, item: dict[str, Any], language: str) -> dict[str, Any]:
        plugin_id = str(item.get("id") or "").strip()
        version = str(item.get("version") or "")
        installed_dir = self.plugin_dir(plugin_id) if plugin_id else None
        installed_version = (
            None if installed_dir is None else _read_installed_version(installed_dir)
        )
        icon = item.get("icon")
        group = item.get("group")
        author = item.get("author")
        raw_requires = item.get("requires")
        requires = raw_requires if isinstance(raw_requires, list) else []
        return {
            "id": plugin_id,
            "version": version,
            "name": pick_localized(item.get("name"), language) or plugin_id,
            "kind": str(item.get("kind") or "tool"),
            "description": pick_localized(item.get("description"), language),
            "author": author.strip() if isinstance(author, str) and author.strip() else "",
            "icon": icon.strip() if isinstance(icon, str) and icon.strip() else None,
            "group": group.strip() if isinstance(group, str) and group.strip() else None,
            "requires": [
                str(item_name).strip() for item_name in requires if str(item_name).strip()
            ],
            "installed": installed_dir is not None,
            "installed_version": installed_version,
            "update_available": (
                installed_dir is not None
                and _version_tuple(version) > _version_tuple(installed_version)
            ),
        }

    def install_from_market(
        self,
        plugin_id: str,
        *,
        version: str | None = None,
        force: bool = False,
    ) -> LoadedPlugin:
        """Install one marketplace release from its CDN archive.

        ``version`` selects the catalog release. ``latest`` means the release
        currently listed for that id. A different release already on disk is
        replaced. ``force`` replaces the same release.
        """
        requested = version.strip() if version else None
        if requested == "latest":
            requested = None
        try:
            remote = get_market_plugin(plugin_id)
        except PortalMarketError as exc:
            logger.warning("remote plugin market unavailable: %s", exc)
            network_error = local_network_error(exc)
            if network_error is not None:
                raise network_error from exc
            raise OctopError(
                ErrorCode.PLUGIN_MARKET_FAILED,
                "plugin market failed: upstream request failed",
                details={"reason": "upstream request failed"},
            ) from exc
        if remote is None:
            raise OctopError(
                ErrorCode.NOT_FOUND,
                f"marketplace plugin {plugin_id!r} not found",
            )
        catalog_version = str(remote.get("version") or "")
        if requested and catalog_version != requested:
            raise OctopError(
                ErrorCode.NOT_FOUND,
                f"marketplace plugin {plugin_id!r} version {requested!r} not found",
            )
        url = remote.get("download_url")
        if not isinstance(url, str) or not is_market_archive_url(url):
            raise OctopError(
                ErrorCode.PLUGIN_INSTALL_FAILED,
                f"marketplace plugin {plugin_id!r} has no archive",
            )
        return self.install_url(
            url,
            force=self._replace_market_release(
                plugin_id,
                requested or catalog_version,
                force=force,
            ),
            expect_id=plugin_id,
            expect_version=catalog_version or None,
            persist_enabled=True,
        )

    def _replace_market_release(self, plugin_id: str, version: str, *, force: bool) -> bool:
        """Replace disk contents when installing a different catalog release."""
        if force:
            return True
        installed_dir = self.plugin_dir(plugin_id)
        if installed_dir is None or not version:
            return False
        return _read_installed_version(installed_dir) != version

    def resolve_market_ui_file(self, plugin_id: str, rel_path: str) -> Path:
        """Resolve a marketplace catalog asset (icons only)."""
        plugin_dir = self.market_plugin_dir(plugin_id)
        if plugin_dir is None:
            raise OctopError(
                ErrorCode.NOT_FOUND,
                f"marketplace plugin {plugin_id!r} not found",
            )
        cleaned = rel_path.strip().lstrip("/").replace("\\", "/")
        suffix = Path(cleaned).suffix.lower()
        if suffix not in _MARKET_ASSET_SUFFIXES:
            raise OctopError(ErrorCode.NOT_FOUND, "invalid marketplace asset path")
        return self._resolve_plugin_asset(plugin_dir, cleaned)

    def load_installed(self, *, install_deps: bool = True) -> list[LoadedPlugin]:
        self._ensure_plugin_cache()
        enabled = self.global_enabled_map()
        previous = {plugin.manifest.id: plugin for plugin in PluginRegistry().all_loaded()}
        PluginRegistry().clear()
        loaded: list[LoadedPlugin] = []
        for plugin_dir in discover_plugin_dirs(self._plugins_dir):
            try:
                manifest = PluginManifest.load(plugin_dir / "plugin.yaml")
            except Exception as exc:
                logger.error("skip plugin dir %s: %s", plugin_dir, exc)
                continue
            if enabled.get(manifest.id, True) is False:
                continue
            try:
                fingerprint = (
                    _channel_fingerprint(plugin_dir) if str(manifest.kind) == "channel" else ""
                )
                old = previous.get(manifest.id)
                if (
                    str(manifest.kind) == "channel"
                    and old is not None
                    and _CHANNEL_FINGERPRINTS.get(manifest.id) == fingerprint
                ):
                    PluginRegistry().register(old)
                    loaded.append(old)
                else:
                    loaded.append(
                        _load_plugin_dir(
                            plugin_dir,
                            install_deps=install_deps,
                            plugin_id=manifest.id,
                        )
                    )
                if str(manifest.kind) == "channel":
                    _CHANNEL_FINGERPRINTS[manifest.id] = fingerprint
            except Exception as exc:
                logger.error(
                    "failed to load plugin from %s: %s",
                    plugin_dir,
                    exc,
                    exc_info=True,
                )
        loaded_ids = {plugin.manifest.id for plugin in loaded}
        for plugin_id, is_on in enabled.items():
            if not is_on:
                unload_plugin(plugin_id)
                _purge_plugin_modules(plugin_id)
        for stale_id in previous:
            if stale_id not in loaded_ids:
                _purge_plugin_modules(stale_id)
        return [p for p in loaded if enabled.get(p.manifest.id, True) is not False]

    def load_missing(self, *, install_deps: bool = False) -> list[LoadedPlugin]:
        """Load any on-disk plugins that are not yet in the process registry.

        Used after CLI ``octop plugin install`` while ``octop run`` is already
        up — unlike ``load_installed``, this does not clear already-loaded
        plugins.
        """
        self._ensure_plugin_cache()
        enabled = self.global_enabled_map()
        newly: list[LoadedPlugin] = []
        for plugin_dir in discover_plugin_dirs(self._plugins_dir):
            try:
                manifest = PluginManifest.load(plugin_dir / "plugin.yaml")
            except Exception as exc:
                logger.error("skip plugin dir %s: %s", plugin_dir, exc)
                continue
            if enabled.get(manifest.id) is False:
                continue
            if PluginRegistry().get(manifest.id) is not None:
                continue
            try:
                newly.append(_load_plugin_dir(plugin_dir, install_deps=install_deps))
                logger.info(
                    "loaded missing plugin %s v%s",
                    manifest.id,
                    manifest.version,
                )
            except Exception as exc:
                logger.error(
                    "failed to load plugin from %s: %s",
                    plugin_dir,
                    exc,
                    exc_info=True,
                )
        return newly

    @staticmethod
    def _channel_registration_error(plugin_id: str) -> str | None:
        from octop.infra.gateway.plugin_channels import registration_errors

        return registration_errors().get(plugin_id)

    def list_installed(self) -> list[dict[str, Any]]:
        self._ensure_plugin_cache()
        out: list[dict[str, Any]] = []
        enabled_map = self.global_enabled_map()
        for plugin_dir in discover_plugin_dirs(self._plugins_dir):
            try:
                manifest = PluginManifest.load(plugin_dir / "plugin.yaml")
            except Exception as exc:
                out.append(
                    {
                        "id": plugin_dir.name,
                        "error": str(exc),
                        "path": str(plugin_dir),
                        "enabled": enabled_map.get(plugin_dir.name, True),
                    },
                )
                continue
            loaded = PluginRegistry().get(manifest.id)
            ui_meta = parse_plugin_ui_meta(plugin_dir)
            apps_meta = [plugin_app_to_dict(a) for a in parse_plugin_apps(plugin_dir, manifest.id)]
            if loaded is not None:
                tools_meta = [
                    {
                        "name": t.name,
                        "description": t.description,
                        "config_fields": t.config_fields,
                    }
                    for t in loaded.tools
                ]
                self._tool_catalog[manifest.id] = tools_meta
            else:
                tools_meta = list(self._tool_catalog.get(manifest.id) or [])
            if loaded is not None:
                if loaded.skills_dir is not None:
                    skill_names = plugin_skill_names(loaded.skills_dir)
                    self._skill_catalog[manifest.id] = set(skill_names)
                else:
                    skill_names = []
                    self._skill_catalog.pop(manifest.id, None)
            elif manifest.id in self._skill_catalog:
                skill_names = sorted(self._skill_catalog[manifest.id])
            else:
                skill_names = plugin_skill_names(plugin_dir / "skills")
            if loaded is not None:
                hook_count = len(loaded.middleware)
                self._hook_catalog[manifest.id] = hook_count
            else:
                hook_count = self._hook_catalog.get(manifest.id, 0)
            out.append(
                {
                    "id": manifest.id,
                    "version": manifest.version,
                    "name": manifest.name,
                    "kind": manifest.kind,
                    "description": manifest.description,
                    "author": parse_plugin_author(plugin_dir),
                    "icon": parse_plugin_icon(plugin_dir),
                    "group": parse_plugin_group(plugin_dir),
                    "requires": parse_plugin_requires(plugin_dir),
                    "path": str(plugin_dir),
                    "loaded": loaded is not None,
                    "registration_error": self._channel_registration_error(manifest.id),
                    "enabled": enabled_map.get(manifest.id, True),
                    "ui": ui_meta,
                    "apps": apps_meta,
                    "tools": tools_meta,
                    "skills": skill_names,
                    "hooks": hook_count,
                    "ui_windows": plugin_ui_window_count(plugin_dir, ui_meta),
                },
            )
        return out

    def list_enabled_apps(self) -> list[PluginAppDef]:
        """Return all valid frontend apps declared by globally enabled plugins."""
        self._ensure_plugin_cache()
        enabled_map = self.global_enabled_map()
        out: list[PluginAppDef] = []
        for plugin_dir in discover_plugin_dirs(self._plugins_dir):
            try:
                manifest = PluginManifest.load(plugin_dir / "plugin.yaml")
            except Exception:
                continue
            if enabled_map.get(manifest.id, True) is False:
                continue
            out.extend(parse_plugin_apps(plugin_dir, manifest.id))
        out.sort(key=lambda a: (a.order, a.plugin_id, a.app_id))
        return out

    def get_enabled_app(self, plugin_id: str, app_id: str) -> PluginAppDef | None:
        """Return one enabled plugin app by ``(plugin_id, app_id)``, or ``None``."""
        for app in self.list_enabled_apps():
            if app.plugin_id == plugin_id and app.app_id == app_id:
                return app
        return None

    def set_enabled(self, plugin_id: str, enabled: bool) -> dict[str, Any]:
        """Toggle global plugin enablement in ``config.json`` and load/unload registry."""
        plugin_dir = self.plugin_dir(plugin_id)
        if plugin_dir is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"plugin {plugin_id!r} not found")
        try:
            PluginManifest.load(plugin_dir / "plugin.yaml")
        except Exception as exc:
            raise OctopError(
                ErrorCode.PLUGIN_INVALID_ARCHIVE,
                f"invalid plugin manifest: {exc}",
            ) from exc

        self._set_enabled_flag(plugin_id, enabled)
        if enabled:
            if PluginRegistry().get(plugin_id) is None:
                try:
                    _load_plugin_dir(plugin_dir, install_deps=False)
                except Exception as exc:
                    raise OctopError(
                        ErrorCode.PLUGIN_INSTALL_FAILED,
                        f"failed to load plugin: {exc}",
                        details={"reason": str(exc)},
                    ) from exc
        else:
            loaded = PluginRegistry().get(plugin_id)
            if loaded is not None:
                self._tool_catalog[plugin_id] = [
                    {
                        "name": t.name,
                        "description": t.description,
                        "config_fields": t.config_fields,
                    }
                    for t in loaded.tools
                ]
                if loaded.skills_dir is not None:
                    self._skill_catalog[plugin_id] = {
                        path.name
                        for path in loaded.skills_dir.iterdir()
                        if path.is_dir() and (path / "SKILL.md").is_file()
                    }
                self._hook_catalog[plugin_id] = len(loaded.middleware)
            unload_plugin(plugin_id)

        for item in self.list_installed():
            if item.get("id") == plugin_id:
                return item
        return {"id": plugin_id, "enabled": enabled}

    def plugin_dir(self, plugin_id: str) -> Path | None:
        """Return the on-disk plugin directory when it exists."""
        self._ensure_plugin_cache()
        dest = self._plugins_dir / plugin_id
        if dest.is_dir() and (dest / "plugin.yaml").is_file():
            return dest
        return None

    def resolve_ui_file(self, plugin_id: str, rel_path: str) -> Path:
        """Resolve a UI asset under the plugin tree with path-traversal checks.

        ``rel_path`` is typically relative to ``<plugin>/ui/`` (e.g. ``dist/index.js``)
        as served by ``GET /api/plugins/{id}/ui/{path}``. Full paths from the
        plugin root (``ui/dist/index.js``) are also accepted.
        """
        plugin_dir = self.plugin_dir(plugin_id)
        if plugin_dir is None:
            raise OctopError(
                ErrorCode.NOT_FOUND,
                f"plugin {plugin_id!r} not found",
            )
        return self._resolve_plugin_asset(plugin_dir, rel_path)

    @staticmethod
    def _resolve_plugin_asset(plugin_dir: Path, rel_path: str) -> Path:
        cleaned = rel_path.strip().lstrip("/").replace("\\", "/")
        if not cleaned or any(part == ".." for part in cleaned.split("/")):
            raise OctopError(ErrorCode.NOT_FOUND, "invalid plugin UI path")
        candidates = [
            plugin_dir / "ui" / cleaned,
            plugin_dir / cleaned,
        ]
        if not cleaned.startswith("ui/") and not cleaned.startswith("dist/"):
            candidates.append(plugin_dir / "ui" / "dist" / cleaned)
        for target in candidates:
            resolved = target.resolve()
            try:
                resolved.relative_to(plugin_dir.resolve())
            except ValueError as exc:
                raise OctopError(ErrorCode.NOT_FOUND, "invalid plugin UI path") from exc
            if resolved.is_file():
                return resolved
        raise OctopError(
            ErrorCode.NOT_FOUND,
            f"plugin UI file not found: {cleaned}",
        )

    def install_path(
        self,
        source: Path,
        *,
        force: bool = False,
        expect_id: str | None = None,
        expect_version: str | None = None,
        persist_enabled: bool = False,
    ) -> LoadedPlugin:
        self._ensure_plugin_cache()
        source = source.resolve()
        if not source.is_dir():
            raise OctopError(
                ErrorCode.PLUGIN_INVALID_ARCHIVE,
                f"plugin directory not found: {source}",
            )
        try:
            manifest = PluginManifest.load(source / "plugin.yaml")
        except Exception as exc:
            raise OctopError(
                ErrorCode.PLUGIN_INVALID_ARCHIVE,
                f"invalid plugin manifest: {exc}",
            ) from exc
        if expect_id is not None and manifest.id != expect_id:
            raise OctopError(
                ErrorCode.PLUGIN_INVALID_ARCHIVE,
                f"plugin id {manifest.id!r} does not match {expect_id!r}",
            )
        if expect_version is not None and manifest.version != expect_version:
            raise OctopError(
                ErrorCode.PLUGIN_INVALID_ARCHIVE,
                f"plugin version {manifest.version!r} does not match {expect_version!r}",
            )

        with self._install_guard:
            lock = self._install_locks.setdefault(manifest.id, threading.Lock())
        if not lock.acquire(blocking=False):
            raise OctopError(ErrorCode.PLUGIN_ALREADY_EXISTS, "plugin installation in progress")
        try:
            dest = self._plugins_dir / manifest.id
            if dest.exists() and not force:
                raise OctopError(
                    ErrorCode.PLUGIN_ALREADY_EXISTS,
                    f"plugin already installed: {manifest.id}",
                    details={"id": manifest.id},
                )
            with tempfile.TemporaryDirectory(dir=self._plugins_dir.parent) as tmp:
                staged = Path(tmp) / "new"
                backup = Path(tmp) / "old"
                shutil.copytree(source, staged)
                install_dependencies(staged)

                def commit() -> LoadedPlugin:
                    old = PluginRegistry().get(manifest.id)
                    prefix = "harness_plugin_" + manifest.id.replace("-", "_")
                    modules = {
                        key: value
                        for key, value in sys.modules.copy().items()
                        if key == prefix or key.startswith(prefix + ".")
                    }
                    had_existing = dest.exists()
                    moved_old = False
                    moved_new = False
                    try:
                        if had_existing:
                            dest.rename(backup)
                            moved_old = True
                        staged.rename(dest)
                        moved_new = True
                        unload_plugin(manifest.id)
                        loaded = _load_plugin_dir(dest, install_deps=False)
                        enabled = self.global_enabled_map().get(manifest.id, True)
                        if not enabled:
                            unload_plugin(manifest.id)
                        self._persist_plugin_tree(manifest.id)
                        if persist_enabled:
                            self._set_enabled_flag(manifest.id, enabled)
                        return loaded
                    except Exception:
                        if moved_new:
                            unload_plugin(manifest.id)
                            dest.rename(staged)
                        if moved_old:
                            backup.rename(dest)
                        if self._control_files is not None and (moved_old or moved_new):
                            try:
                                if had_existing:
                                    self._persist_plugin_tree(manifest.id)
                                else:
                                    self._control_files.delete_owner(
                                        ControlFileRepo.PLUGIN, manifest.id
                                    )
                                    self._bump_plugin_revision()
                            except Exception:
                                logger.exception(
                                    "failed to restore plugin cache after install failure"
                                )
                        sys.modules.update(modules)
                        if old is not None:
                            PluginRegistry().register(old)
                        raise

                dispatch = getattr(self._install_context, "commit", None)
                return dispatch(commit) if dispatch else commit()
        except OctopError:
            raise
        except Exception as exc:
            raise OctopError(
                ErrorCode.PLUGIN_INSTALL_FAILED,
                f"failed to install plugin: {exc}",
                details={"reason": str(exc)},
            ) from exc
        finally:
            lock.release()

    def install_archive(
        self,
        archive: Path,
        *,
        force: bool = False,
        expect_id: str | None = None,
        expect_version: str | None = None,
        persist_enabled: bool = False,
    ) -> LoadedPlugin:
        """Install a plugin from a bounded local ZIP archive."""
        try:
            limit = min(MAX_ARCHIVE_BYTES, _MAX_PLUGIN_ARCHIVE_BYTES)
            if archive.stat().st_size > limit:
                raise _archive_error("plugin ZIP download exceeds the configured limit")
        except OSError as exc:
            raise _archive_error(f"cannot inspect plugin ZIP: {exc}") from exc
        _assert_zip_magic(archive)
        with tempfile.TemporaryDirectory() as tmp:
            extract_to = Path(tmp) / "extract"
            extract_to.mkdir()
            try:
                with zipfile.ZipFile(archive) as zf:
                    infos = _validate_plugin_zip(zf)
                    extract_root = extract_to.resolve()
                    for member in infos:
                        target = (extract_to / member.filename).resolve()
                        try:
                            target.relative_to(extract_root)
                        except ValueError as exc:
                            raise _archive_error("zip path traversal detected") from exc
                    total_written = 0
                    extract_limit = min(MAX_EXTRACTED_BYTES, _MAX_PLUGIN_UNCOMPRESSED_BYTES)
                    for member in infos:
                        target = (extract_to / member.filename).resolve()
                        if member.is_dir():
                            target.mkdir(parents=True, exist_ok=True)
                            continue
                        target.parent.mkdir(parents=True, exist_ok=True)
                        with zf.open(member) as source, target.open("wb") as destination:
                            while True:
                                chunk = source.read(64 * 1024)
                                if not chunk:
                                    break
                                total_written += len(chunk)
                                if total_written > extract_limit:
                                    raise _archive_error(
                                        "plugin ZIP expands beyond configured limits"
                                    )
                                destination.write(chunk)
            except OctopError:
                raise
            except zipfile.BadZipFile as exc:
                raise OctopError(
                    ErrorCode.PLUGIN_INVALID_ARCHIVE,
                    "file is not a valid ZIP archive",
                ) from exc

            candidates = [p for p in extract_to.iterdir() if (p / "plugin.yaml").is_file()]
            if not candidates and (extract_to / "plugin.yaml").is_file():
                candidates = [extract_to]
            if len(candidates) != 1:
                raise OctopError(
                    ErrorCode.PLUGIN_INVALID_ARCHIVE,
                    "zip must contain exactly one plugin directory with plugin.yaml",
                )
            return self.install_path(
                candidates[0],
                force=force,
                expect_id=expect_id,
                expect_version=expect_version,
                persist_enabled=persist_enabled,
            )

    def install_url(
        self,
        url: str,
        *,
        force: bool = False,
        expect_id: str | None = None,
        expect_version: str | None = None,
        persist_enabled: bool = False,
    ) -> LoadedPlugin:
        resolved = normalize_plugin_download_url(url)
        _assert_http_url(resolved)
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "plugin.zip"
            try:
                download(resolved, archive, max_bytes=_MAX_PLUGIN_ARCHIVE_BYTES)
            except urllib.error.HTTPError as exc:
                raise OctopError(
                    ErrorCode.PLUGIN_INSTALL_FAILED,
                    f"download failed with HTTP {exc.code}",
                    details={"reason": f"HTTP {exc.code}"},
                ) from exc
            except urllib.error.URLError as exc:
                reason = getattr(exc, "reason", None) or str(exc)
                raise OctopError(
                    ErrorCode.PLUGIN_INSTALL_FAILED,
                    f"download failed: {reason}",
                    details={"reason": str(reason)},
                ) from exc
            except (OSError, ValueError) as exc:
                raise OctopError(
                    ErrorCode.PLUGIN_INSTALL_FAILED,
                    f"download failed: {exc}",
                    details={"reason": str(exc)},
                ) from exc
            try:
                return self.install_archive(
                    archive,
                    force=force,
                    expect_id=expect_id,
                    expect_version=expect_version,
                    persist_enabled=persist_enabled,
                )
            except OctopError as exc:
                if exc.code is not ErrorCode.PLUGIN_INVALID_ARCHIVE:
                    raise
                raise OctopError(
                    ErrorCode.PLUGIN_INVALID_ARCHIVE,
                    f"{exc.message} (GitHub /blob/ pages return HTML — use a raw .zip URL)",
                    details=exc.details,
                ) from exc

    def uninstall(self, plugin_id: str) -> None:
        unload_plugin(plugin_id)
        self._tool_catalog.pop(plugin_id, None)
        self._skill_catalog.pop(plugin_id, None)
        self._hook_catalog.pop(plugin_id, None)
        dest = self._plugins_dir / plugin_id
        if dest.is_dir():
            shutil.rmtree(dest)
        if self._control_files is not None:
            self._control_files.delete_owner(ControlFileRepo.PLUGIN, plugin_id)
            self._bump_plugin_revision()
        if plugin_id in BUILTIN_INFRA_PLUGIN_IDS:
            # The next boot seeds it again; it must come back switched off.
            self._set_enabled_flag(plugin_id, False)

    def plugin_skill_names(self, plugin_id: str) -> set[str]:
        """Return skill directory names registered by one loaded plugin."""
        plugin = PluginRegistry().get(plugin_id)
        if plugin is None or plugin.skills_dir is None:
            return set(self._skill_catalog.get(plugin_id) or ())
        names = {
            path.name
            for path in plugin.skills_dir.iterdir()
            if path.is_dir() and (path / "SKILL.md").is_file()
        }
        self._skill_catalog[plugin_id] = names
        return set(names)

    def sync_skills_to_workspace(
        self,
        workspace: Any,
        *,
        agent_plugins: object = None,
    ) -> None:
        from octop_harness.backends.workspace import BackendWorkspace

        from octop.infra.agents.plugins.plugin_tool_defaults import agent_plugin_enabled

        if not isinstance(workspace, BackendWorkspace):
            return
        enabled = self.global_enabled_map()
        pairs: list[tuple[str, bytes]] = []
        for plugin in PluginRegistry().list_plugins():
            if enabled.get(plugin.manifest.id) is False:
                continue
            if not agent_plugin_enabled(agent_plugins, plugin.manifest.id):
                continue
            if plugin.skills_dir is None:
                continue
            for skill_dir in plugin.skills_dir.iterdir():
                if not skill_dir.is_dir():
                    continue
                if not (skill_dir / "SKILL.md").is_file():
                    continue
                dest = f"skills/{skill_dir.name}"
                if workspace.exists(f"{dest}/SKILL.md"):
                    continue
                for path in skill_dir.rglob("*"):
                    if not path.is_file():
                        continue
                    rel = path.relative_to(skill_dir).as_posix()
                    pairs.append((f"{dest}/{rel}", path.read_bytes()))
        if pairs:
            workspace.upload_many(pairs)
