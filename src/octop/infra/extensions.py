"""Server extensions: packages built on Octop plug in without patching it.

An installed distribution declares an entry point in the ``octop.extensions``
group that points at an object (module, instance, or class instance)::

    [project.entry-points."octop.extensions"]
    my_product = "my_product.extension:extension"

Every hook is optional; Octop calls only the ones the object defines:

``on_startup(server)`` (async)
    After the runtime is up (database, agents, gateway, cron). Start background
    work here.
``on_shutdown(server)`` (async)
    First thing in ``OctopServer.stop``, while the database is still open.
``configure_app(app, server)``
    At the end of ``build_app``: include routers, add exception handlers.
``public_paths()``
    A :class:`PublicPaths` of API paths that skip JWT (the route must
    authenticate on its own) and that stay open before the first user exists.
``nav_items(server, user)`` (sync or async)
    An iterable of :class:`ExtensionNavItem` entries to expose in the dashboard
    sidebar via ``GET /api/extensions/nav``. Items with ``permission`` set are
    filtered per caller.

Harness-level tools, skills, and channels keep using ``octop_harness.plugins``;
this group is for what lives in the Octop server itself.
"""

from __future__ import annotations

import inspect
import logging
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from functools import cache
from importlib.metadata import entry_points
from typing import Any

from octop.infra.users.permissions import user_has_permission

logger = logging.getLogger(__name__)

EXTENSION_GROUP = "octop.extensions"
EXTENSION_NAV_KEY_RE = re.compile(r"^ext:[a-z0-9][a-z0-9_-]{0,47}$")
EXTENSION_NAV_GROUPS = frozenset({"top", "settings", "control", "admin"})
_MAX_NAV_LABEL_LEN = 64
_MAX_NAV_ICON_LEN = 32
_MAX_NAV_BADGE_LEN = 16


@dataclass(frozen=True)
class ExtensionNavItem:
    """Sidebar navigation entry contributed by a server extension."""

    key: str
    path: str
    label: str
    labels: Mapping[str, str] = field(default_factory=dict)
    icon: str = "blocks"
    group: str = "top"
    full_page: bool = False
    permission: str | None = None
    order: int = 100
    badge: str | None = None


@dataclass(frozen=True)
class PublicPaths:
    """API paths an extension serves without the Octop JWT."""

    exact: tuple[str, ...] = ()
    prefixes: tuple[str, ...] = ()
    # Also reachable before setup creates the first user.
    setup_exact: tuple[str, ...] = ()
    setup_prefixes: tuple[str, ...] = ()


@dataclass(frozen=True)
class LoadedExtension:
    name: str
    obj: Any = field(repr=False)


@cache
def load_extensions() -> tuple[LoadedExtension, ...]:
    """Load every ``octop.extensions`` entry point once per process, sorted by name.

    A broken extension is logged and skipped so it cannot take the server down.
    """
    loaded: list[LoadedExtension] = []
    for ep in sorted(entry_points(group=EXTENSION_GROUP), key=lambda e: e.name):
        try:
            loaded.append(LoadedExtension(name=ep.name, obj=ep.load()))
        except Exception:
            logger.exception("octop extension %r failed to load; skipped", ep.name)
    if loaded:
        logger.info("octop extensions: %s", ", ".join(e.name for e in loaded))
    return tuple(loaded)


def extension_hooks(name: str) -> list[tuple[str, Any]]:
    """``(extension name, bound hook)`` for every loaded extension that defines ``name``."""
    out: list[tuple[str, Any]] = []
    for ext in load_extensions():
        hook = getattr(ext.obj, name, None)
        if callable(hook):
            out.append((ext.name, hook))
    return out


@cache
def extension_public_paths() -> PublicPaths:
    """Union of every extension's :class:`PublicPaths`."""
    exact: list[str] = []
    prefixes: list[str] = []
    setup_exact: list[str] = []
    setup_prefixes: list[str] = []
    for ext_name, hook in extension_hooks("public_paths"):
        paths = hook()
        if not isinstance(paths, PublicPaths):
            logger.error("octop extension %r: public_paths() must return PublicPaths", ext_name)
            continue
        for value in (*paths.exact, *paths.prefixes, *paths.setup_exact, *paths.setup_prefixes):
            if not value.startswith("/api/"):
                raise ValueError(
                    f"extension {ext_name!r}: public path {value!r} is not under /api/"
                )
        exact.extend(paths.exact)
        prefixes.extend(paths.prefixes)
        setup_exact.extend(paths.setup_exact)
        setup_prefixes.extend(paths.setup_prefixes)
    return PublicPaths(
        exact=tuple(exact),
        prefixes=tuple(prefixes),
        setup_exact=tuple(setup_exact),
        setup_prefixes=tuple(setup_prefixes),
    )


async def run_startup_hooks(server: Any) -> tuple[str, ...]:
    """Start extensions in load order; return the names that started.

    An extension without ``on_startup`` counts as started, so its
    ``on_shutdown`` still runs at stop. If one raises, the extensions that
    already started are shut down in reverse order and the error propagates.
    """
    started: list[str] = []
    for ext in load_extensions():
        hook = getattr(ext.obj, "on_startup", None)
        if callable(hook):
            logger.info("octop extension %r: starting", ext.name)
            try:
                await hook(server)
            except Exception:
                logger.exception("octop extension %r: on_startup failed", ext.name)
                await run_shutdown_hooks(server, started)
                raise
        started.append(ext.name)
    return tuple(started)


async def run_shutdown_hooks(server: Any, started: Sequence[str]) -> None:
    """Shut down ``started`` extensions in reverse order; one failure does not stop the rest."""
    hooks = dict(extension_hooks("on_shutdown"))
    for ext_name in reversed(started):
        hook = hooks.get(ext_name)
        if hook is None:
            continue
        try:
            await hook(server)
        except Exception:
            logger.exception("octop extension %r: on_shutdown failed", ext_name)


def _is_safe_nav_path(path: str) -> bool:
    if not path or any(ch.isspace() or ord(ch) < 32 for ch in path):
        return False
    if path.startswith("/"):
        return not path.startswith("//")
    return path.startswith(("http://", "https://"))


def _normalize_nav_item(ext_name: str, raw: Any, user: Any) -> ExtensionNavItem | None:
    if not isinstance(raw, ExtensionNavItem):
        logger.error("octop extension %r: nav_items() entries must be ExtensionNavItem", ext_name)
        return None
    key = raw.key.strip() if isinstance(raw.key, str) else ""
    if EXTENSION_NAV_KEY_RE.fullmatch(key) is None:
        logger.error("octop extension %r: invalid nav item key %r", ext_name, raw.key)
        return None
    path = raw.path.strip() if isinstance(raw.path, str) else ""
    if not _is_safe_nav_path(path):
        logger.error("octop extension %r: invalid nav item path %r", ext_name, raw.path)
        return None
    label = raw.label.strip() if isinstance(raw.label, str) else ""
    if not label:
        logger.error("octop extension %r: nav item %r requires non-empty label", ext_name, key)
        return None
    label = label[:_MAX_NAV_LABEL_LEN]
    if raw.permission and (
        not isinstance(raw.permission, str) or not user_has_permission(user, raw.permission)
    ):
        return None
    labels: dict[str, str] = {}
    if isinstance(raw.labels, Mapping):
        for loc, text in raw.labels.items():
            if not isinstance(loc, str) or not isinstance(text, str):
                continue
            loc_clean = loc.strip()
            text_clean = text.strip()
            if loc_clean and text_clean:
                labels[loc_clean] = text_clean[:_MAX_NAV_LABEL_LEN]
    group = raw.group.strip() if isinstance(raw.group, str) else "top"
    if group not in EXTENSION_NAV_GROUPS:
        group = "top"
    icon = raw.icon.strip()[:_MAX_NAV_ICON_LEN] if isinstance(raw.icon, str) else ""
    badge: str | None = None
    if isinstance(raw.badge, str) and raw.badge.strip():
        badge = raw.badge.strip()[:_MAX_NAV_BADGE_LEN]
    order = raw.order if isinstance(raw.order, int) and not isinstance(raw.order, bool) else 100
    return ExtensionNavItem(
        key=key,
        path=path,
        label=label,
        labels=labels,
        icon=icon or "blocks",
        group=group,
        full_page=bool(raw.full_page),
        permission=raw.permission if isinstance(raw.permission, str) else None,
        order=order,
        badge=badge,
    )


async def extension_nav_items(server: Any, user: Any) -> list[ExtensionNavItem]:
    """Collect validated sidebar nav items from loaded extensions for ``user``."""
    collected: list[ExtensionNavItem] = []
    seen_keys: set[str] = set()
    for ext_name, hook in extension_hooks("nav_items"):
        try:
            result = hook(server, user)
            if inspect.isawaitable(result):
                result = await result
        except Exception:
            logger.exception("octop extension %r: nav_items() failed; skipped", ext_name)
            continue
        if result is None:
            continue
        if not isinstance(result, Iterable) or isinstance(result, (str, bytes, Mapping)):
            logger.error(
                "octop extension %r: nav_items() must return an iterable of ExtensionNavItem",
                ext_name,
            )
            continue
        for raw in result:
            item = _normalize_nav_item(ext_name, raw, user)
            if item is None:
                continue
            if item.key in seen_keys:
                logger.warning(
                    "octop extension %r: duplicate nav item key %r ignored", ext_name, item.key
                )
                continue
            seen_keys.add(item.key)
            collected.append(item)
    collected.sort(key=lambda item: (item.order, item.key))
    return collected
