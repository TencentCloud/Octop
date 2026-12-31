"""OctopServer — process-level orchestrator."""

from __future__ import annotations

import asyncio
import gzip
import logging
import os
import re
import shutil
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import suppress
from dataclasses import dataclass
from logging.handlers import TimedRotatingFileHandler
from pathlib import Path
from typing import TYPE_CHECKING, Any

from octop_harness.plugins.registry import PluginRegistry

from octop.config import OctopConfig, load_config
from octop.infra.agents.experts.catalog import ExpertCatalog, default_library_root
from octop.infra.agents.manager import AgentManager
from octop.infra.agents.plugins.manager import PluginManager
from octop.infra.agents.providers.store import sync_provider_preset_models
from octop.infra.agents.subagents.catalog import SubagentCatalog, default_package_root
from octop.infra.control.mobile.config_probe import ensure_mobile_capabilities_probed
from octop.infra.cron.manager import CronManager
from octop.infra.db.factory import open_database, should_defer_control_plane_db
from octop.infra.db.lease import RECONCILE_SECONDS
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import ReadinessProbe
from octop.infra.db.services import SharedServices, build_shared_services
from octop.infra.gateway.gateway import Gateway
from octop.infra.proactive.scheduler import ProactiveCareScheduler
from octop.infra.proactive.service import ProactiveCareService
from octop.infra.setup import password_file as _wizard_pw
from octop.infra.setup.wizard_tokens import WizardTokenStore
from octop.infra.users.manager import UserManager
from octop.infra.utils.paths import PathLayout
from octop.infra.utils.process_resources import ensure_nofile_limit

if TYPE_CHECKING:
    from octop.infra.auth.ldap.service import LdapAuthService
    from octop.infra.auth.ldap.throttle import LdapBindThrottle
    from octop.infra.auth.sso.service import SsoService
    from octop.infra.auth.tencent_cloud.service import TencentCloudAuthService
    from octop.infra.db.services import SharedServices
    from octop.infra.history.trajectory.service import TrajectoryService
    from octop.infra.tailscale import TailscaleManager

logger = logging.getLogger(__name__)


def _project_search_legacy(registry: Any, worker: Any, agent_id: str, thread_id: str) -> Any:
    from octop.infra.search.worker import project_legacy_thread

    bind_id = worker._bind_id
    services = worker.services
    db = services.db
    token = worker._lease_token

    def _guard() -> bool:
        return (
            worker._bind_id == bind_id
            and worker.services is services
            and services.db is db
            and worker._lease_token == token
            and worker._lease_alive()
        )

    def _publish(*args: Any, **kwargs: Any) -> Any:
        worker._begin_write()
        try:
            return services.thread_message_repo.replace_all(*args, **kwargs)
        finally:
            worker._end_write()

    return project_legacy_thread(
        registry, services, agent_id, thread_id, guard=_guard, publish=_publish
    )


def _maybe_build_search_service(services: SharedServices, worker: Any) -> Any | None:
    """Mount GlobalSearchService when PR 3 is present; ignore only a missing module."""
    try:
        from octop.infra.search.service import GlobalSearchService
    except ModuleNotFoundError as exc:
        missing = exc.name or ""
        if missing in {"octop.infra.search.service", "octop.infra.search"}:
            return None
        raise
    return GlobalSearchService(services=services, worker=worker)


# Default 100 MiB per active log file before size-triggered rollover (in addition to daily).
DEFAULT_LOG_MAX_BYTES = 100 * 1024 * 1024
DEFAULT_LOG_RETENTION_DAYS = 14
_READINESS_TIMEOUT_SECONDS = 2.0


class SizeTimedRotatingFileHandler(TimedRotatingFileHandler):
    """Daily rotation with an optional per-file byte cap (whichever triggers first)."""

    def __init__(
        self,
        filename: str | os.PathLike[str],
        *,
        max_bytes: int = 0,
        compress_rotated: bool = True,
        **kwargs: object,
    ) -> None:
        super().__init__(filename, **kwargs)  # type: ignore[arg-type]
        self.max_bytes = max(0, max_bytes)
        self.compress_rotated = compress_rotated

    def shouldRollover(self, record: logging.LogRecord) -> bool:
        if super().shouldRollover(record):
            return True
        if self.max_bytes <= 0:
            return False
        if self.stream is None:
            self.stream = self._open()
        self.stream.flush()
        return self.stream.tell() >= self.max_bytes

    def rotate(self, source: str, dest: str) -> None:
        super().rotate(source, dest)
        if self.compress_rotated:
            # logrotate delaycompress: leave this cycle's dest plain; gzip prior plains.
            delaycompress_rotated_logs(Path(dest).parent, enabled=True, keep=Path(dest))

    def rotation_filename(self, default_name: str) -> str:
        """Place the date before ``.log``, and avoid clobbering an existing backup.

        A second size-triggered roll the same day becomes ``octop.YYYY-MM-DD.log.001``.
        """
        named = super().rotation_filename(default_name)
        if not os.path.exists(named) and not os.path.exists(f"{named}.gz"):
            return named
        index = 1
        while True:
            candidate = f"{named}.{index:03d}"
            if not os.path.exists(candidate) and not os.path.exists(f"{candidate}.gz"):
                return candidate
            index += 1


def _dated_log_namer(default_name: str) -> str:
    """Turn ``octop.log.2026-10-16`` into ``octop.2026-10-16.log``."""
    directory, filename = os.path.split(default_name)
    if "." not in filename:
        return default_name
    base, date = filename.rsplit(".", 1)
    stem, ext = os.path.splitext(base)
    if not ext or not date:
        return default_name
    renamed = f"{stem}.{date}{ext}"
    return os.path.join(directory, renamed) if directory else renamed


# ``octop.log.2026-10-16``, ``octop.log.2026-10-16-001``, and their ``.gz`` forms.
_LEGACY_ROTATED_LOG = re.compile(r"^octop\.log\.(\d{4}-\d{2}-\d{2})(?:-(\d+))?(\.gz)?$")
# New names plus any legacy file a rename could not move.
_ROTATED_LOG_NAME = re.compile(
    r"^octop\.(?:"
    r"\d{4}-\d{2}-\d{2}\.log(?:\.\d+)?"
    r"|"
    r"log\.\d{4}-\d{2}-\d{2}(?:-\d+)?"
    r")(?:\.gz)?$"
)


def _migrate_legacy_rotated_logs(log_dir: Path) -> None:
    """Rename ``octop.log.YYYY-MM-DD`` to ``octop.YYYY-MM-DD.log``."""
    if not log_dir.is_dir():
        return
    for entry in list(log_dir.iterdir()):
        match = _LEGACY_ROTATED_LOG.fullmatch(entry.name)
        if match is None or not entry.is_file():
            continue
        date, index, gz = match.group(1), match.group(2), match.group(3) or ""
        index_part = f".{index}" if index else ""
        dest = log_dir / f"octop.{date}.log{index_part}{gz}"
        if dest.exists():
            continue
        with suppress(OSError):
            entry.rename(dest)


def _iter_rotated_logs(log_dir: Path) -> Iterator[Path]:
    if not log_dir.is_dir():
        return
    for entry in log_dir.iterdir():
        if entry.is_file() and _ROTATED_LOG_NAME.fullmatch(entry.name):
            yield entry


def gzip_rotated_log(path: Path) -> None:
    """Compress a rotated log file to ``{name}.gz`` and remove the plain file."""
    if not path.is_file() or path.suffix == ".gz":
        return
    gz_path = path.with_name(f"{path.name}.gz")
    if gz_path.exists():
        return
    try:
        with path.open("rb") as src, gzip.open(gz_path, "wb", compresslevel=6) as dst:
            shutil.copyfileobj(src, dst)
        path.unlink()
    except OSError:
        with suppress(OSError):
            if gz_path.exists():
                gz_path.unlink()


def _parse_log_compress() -> bool:
    raw = (os.environ.get("OCTOP_LOG_COMPRESS", "1") or "1").strip().lower()
    return raw not in ("0", "false", "no", "off")


def delaycompress_rotated_logs(
    log_dir: Path,
    *,
    enabled: bool,
    keep: Path | None = None,
) -> None:
    """Gzip older rotated plains; leave ``keep`` (or the newest) uncompressed.

    Matches logrotate ``compress`` + ``delaycompress``: postpone compression of the
    previous log file until the next rotation cycle
    (https://github.com/logrotate/logrotate).
    """
    if not enabled or not log_dir.is_dir():
        return
    plains = [entry for entry in _iter_rotated_logs(log_dir) if not entry.name.endswith(".gz")]
    if not plains:
        return
    keep_path = max(plains, key=lambda p: p.stat().st_mtime) if keep is None else keep
    keep_resolved = keep_path.resolve()
    for entry in plains:
        if entry.resolve() == keep_resolved:
            continue
        gzip_rotated_log(entry)


def _parse_log_retention_days() -> int:
    raw = os.environ.get("OCTOP_LOG_RETENTION_DAYS", str(DEFAULT_LOG_RETENTION_DAYS)) or str(
        DEFAULT_LOG_RETENTION_DAYS
    )
    try:
        return int(raw)
    except ValueError:
        return DEFAULT_LOG_RETENTION_DAYS


def _parse_log_max_bytes() -> int:
    raw = os.environ.get("OCTOP_LOG_MAX_BYTES", str(DEFAULT_LOG_MAX_BYTES)) or str(
        DEFAULT_LOG_MAX_BYTES
    )
    try:
        return max(0, int(raw))
    except ValueError:
        return DEFAULT_LOG_MAX_BYTES


class _OctopLogFormatter(logging.Formatter):
    """Process log line, with the active harness agent id when one is in scope."""

    def format(self, record: logging.LogRecord) -> str:
        text = super().format(record)
        agent = getattr(record, "agent", None)
        if not agent:
            from octop_harness.observability.logging import current_log_agent_id

            agent = current_log_agent_id()
        if not agent:
            return text
        return f"{text} [agent={agent}]"


def _build_log_handler(
    log_path: Path,
    retention_days: int,
    *,
    max_bytes: int = DEFAULT_LOG_MAX_BYTES,
    compress_rotated: bool = True,
) -> SizeTimedRotatingFileHandler:
    """Create a daily + size-capped rotating file handler with retention."""
    handler = SizeTimedRotatingFileHandler(
        log_path,
        when="midnight",
        interval=1,
        backupCount=retention_days,
        encoding="utf-8",
        max_bytes=max_bytes,
        compress_rotated=compress_rotated,
    )
    # Rotated files are ``octop.YYYY-MM-DD.log`` (date before the extension).
    handler.suffix = "%Y-%m-%d"
    handler.namer = _dated_log_namer
    handler.setFormatter(_OctopLogFormatter("%(asctime)s %(levelname)-5s %(name)s — %(message)s"))
    return handler


def _purge_stale_logs(log_dir: Path, retention_days: int) -> None:
    """Delete rotated octop log files older than ``retention_days`` (mtime based).

    ``TimedRotatingFileHandler`` only trims by count at rollover time, so a service
    that is offline for a long stretch can accumulate stale files. This purges them
    on startup as a safety net.
    """
    if retention_days <= 0:
        return
    cutoff = time.time() - retention_days * 86400
    for entry in _iter_rotated_logs(log_dir):
        if entry.stat().st_mtime < cutoff:
            with suppress(OSError):
                entry.unlink()


_SENSITIVE_QUERY_RE = re.compile(
    r"(?i)([?&](?:token|access_token|refresh_token|api_key|apikey|secret|corpsecret|client_secret|password)=)([^&\s\"'<>#]+)"
)
_BEARER_TOKEN_RE = re.compile(r"(?i)(Bearer\s+)([A-Za-z0-9\-._~+/]+=*)")


def redact_log_secrets(text: str) -> str:
    """Mask query-string tokens/secrets and Bearer credentials in log text."""
    redacted = _SENSITIVE_QUERY_RE.sub(r"\1[REDACTED]", text)
    return _BEARER_TOKEN_RE.sub(r"\1[REDACTED]", redacted)


class _SensitiveLogRedactionFilter(logging.Filter):
    """Redact credential query parameters and Bearer tokens from log records."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = redact_log_secrets(record.msg)
        if isinstance(record.args, tuple):
            record.args = tuple(
                redact_log_secrets(arg) if isinstance(arg, str) else arg for arg in record.args
            )
        elif isinstance(record.args, dict):
            record.args = {
                k: redact_log_secrets(v) if isinstance(v, str) else v
                for k, v in record.args.items()
            }
        return True


def _attach_redaction_filter(target: logging.Logger | logging.Handler) -> None:
    """Attach the log-redaction filter to ``target`` at most once."""
    if not any(isinstance(f, _SensitiveLogRedactionFilter) for f in target.filters):
        target.addFilter(_SensitiveLogRedactionFilter())


def _attach_log_handler(target: logging.Logger, handler: TimedRotatingFileHandler) -> None:
    """Add ``handler`` to ``target`` only if an equivalent one is not present yet."""
    if not any(
        isinstance(h, TimedRotatingFileHandler) and h.baseFilename == handler.baseFilename
        for h in target.handlers
    ):
        target.addHandler(handler)


@dataclass
class AppRuntime:
    """Live singletons — constructed after boot."""

    agent_registry: AgentManager
    gateway: Gateway
    cron_manager: CronManager
    user_manager: UserManager
    proactive_scheduler: ProactiveCareScheduler
    trajectory_service: TrajectoryService | None = None
    bridge_manager: Any | None = None
    search_worker: Any | None = None
    search_service: Any | None = None

    def replace_services(self, services: SharedServices, config: OctopConfig) -> None:
        """Retarget all runtime singletons onto a new SharedServices / config.

        Used when the setup wizard hot-swaps the control-plane DB while empty.
        """
        self.user_manager.replace_services(services)
        self.agent_registry.replace_persistence(services.repos, config)
        self.gateway.replace_repos(services.repos)
        self.cron_manager.replace_repos(services.repos)
        self.proactive_scheduler.replace_persistence(
            config_repo=services.repos.proactive_care_config_repo,
            session_repo=services.repos.session_repo,
            care_push_repo=services.repos.care_push_repo,
            thread_repo=services.repos.thread_repo,
            thread_message_repo=services.repos.thread_message_repo,
        )
        if self.trajectory_service is not None:
            from octop.infra.history.trajectory.store import TrajectoryStore  # noqa: PLC0415

            self.trajectory_service.replace_store(TrajectoryStore(services.trajectory_event_repo))
        if self.search_worker is not None:
            self.search_worker.rebind(services)
        if self.search_service is not None:
            rebind = getattr(self.search_service, "rebind", None)
            if callable(rebind):
                rebind(services, worker=self.search_worker)
            else:
                self.search_service = _maybe_build_search_service(services, self.search_worker)


class OctopServer:
    def __init__(self, home: Path | None = None) -> None:
        self._home = home or PathLayout.from_env().root
        self.paths = PathLayout(self._home)
        self.config: OctopConfig | None = None
        self.services: SharedServices | None = None
        self.app_runtime: AppRuntime | None = None
        self.expert_catalog: ExpertCatalog | None = None
        self.subagent_catalog: SubagentCatalog | None = None
        self.plugin_manager: PluginManager | None = None
        self.tailscale_manager: TailscaleManager | None = None
        self.wizard_tokens = WizardTokenStore(ttl_seconds=300)
        self._started = False
        self._started_at: int | None = None
        self.draining = False
        self._readiness_check: asyncio.Task[bool] | None = None
        self.instance_id = uuid.uuid4().hex
        self._serve_background = True
        self._boot_agent_ids: frozenset[str] | None = None
        self._started_extensions: tuple[str, ...] = ()
        self._bridge_binder: Callable[[Any], None] | None = None
        self.cluster_active_theme: str | None = None
        self._theme_sync_task: asyncio.Task[None] | None = None
        self._knowledge_reconcile_task: asyncio.Task[None] | None = None
        self._sso_service: SsoService | None = None
        self._ldap_service: LdapAuthService | None = None
        self._tencent_cloud_auth_service: TencentCloudAuthService | None = None
        self._ldap_bind_throttle: LdapBindThrottle | None = None
        self._ldap_bind_throttle_services: SharedServices | None = None

    def on_bridge_manager(self, bind: Callable[[Any], None]) -> None:
        """Run *bind* on the current Bridge manager and on every later one."""
        self._bridge_binder = bind
        if self.app_runtime is not None and self.app_runtime.bridge_manager is not None:
            bind(self.app_runtime.bridge_manager)

    # Backward compat: expose user_manager directly
    @property
    def user_manager(self) -> UserManager | None:
        return self.app_runtime.user_manager if self.app_runtime else None

    @property
    def sso_service(self) -> SsoService:
        """Process-level SSO service so discovery/JWKS cache survives across requests."""
        from octop.infra.auth.sso.service import SsoService as SsoServiceCls  # noqa: PLC0415

        if self.services is None or self.user_manager is None:
            raise RuntimeError("SSO service requires a started server with user manager")
        if (
            self._sso_service is None
            or getattr(self._sso_service, "_services", None) is not self.services
            or getattr(self._sso_service, "_user_manager", None) is not self.user_manager
        ):
            self._sso_service = SsoServiceCls(self.services, self.user_manager)
        return self._sso_service

    @property
    def ldap_service(self) -> LdapAuthService:
        """Process-level LDAP service, rebound whenever services are swapped."""
        from octop.infra.auth.ldap.service import (
            LdapAuthService as LdapAuthServiceCls,  # noqa: PLC0415
        )

        if self.services is None or self.user_manager is None:
            raise RuntimeError("LDAP service requires a started server with user manager")
        if (
            self._ldap_service is None
            or getattr(self._ldap_service, "_services", None) is not self.services
            or getattr(self._ldap_service, "_user_manager", None) is not self.user_manager
        ):
            self._ldap_service = LdapAuthServiceCls(self.services, self.user_manager)
        return self._ldap_service

    @property
    def tencent_cloud_auth_service(self) -> TencentCloudAuthService:
        """Process-level unified Tencent Cloud & CAM auth/credential service."""
        from octop.infra.auth.tencent_cloud.service import (
            TencentCloudAuthService as TencentCloudAuthServiceCls,  # noqa: PLC0415
        )

        if self.services is None or self.user_manager is None:
            raise RuntimeError(
                "Tencent Cloud auth service requires a started server with user manager"
            )
        if (
            self._tencent_cloud_auth_service is None
            or getattr(self._tencent_cloud_auth_service, "_services", None) is not self.services
            or getattr(self._tencent_cloud_auth_service, "_user_manager", None)
            is not self.user_manager
        ):
            self._tencent_cloud_auth_service = TencentCloudAuthServiceCls(
                self.services,
                self.user_manager,
                root=self.paths.root,
                config=self.config,
            )
        return self._tencent_cloud_auth_service

    @property
    def ldap_bind_throttle(self) -> LdapBindThrottle:
        """Process-level brute-force backoff for directory binds."""
        from octop.infra.auth.ldap.throttle import LdapBindThrottle as ThrottleCls  # noqa: PLC0415

        if self.services is None:
            raise RuntimeError("LDAP throttle requires a started server")
        if (
            self._ldap_bind_throttle is None
            or self._ldap_bind_throttle_services is not self.services
        ):
            config = self.services.config
            self._ldap_bind_throttle = ThrottleCls(
                max_attempts=config.login_max_attempts,
                window_seconds=60,
                block_seconds=config.login_lockout_seconds,
            )
            self._ldap_bind_throttle_services = self.services
        return self._ldap_bind_throttle

    @property
    def database_bound(self) -> bool:
        return self.services is not None and self.app_runtime is not None

    async def is_ready(self) -> bool:
        """Accept traffic only while the active control-plane pool responds."""
        if not self._started or self.draining or not self.database_bound:
            return False
        # A caller timing out cannot stop a blocking driver call. Share one
        # worker until it finishes, even when every HTTP waiter has left.
        if self._readiness_check is None or self._readiness_check.done():
            assert self.services is not None
            self._readiness_check = asyncio.create_task(self._probe_database(self.services))
        try:
            ready = await asyncio.wait_for(
                asyncio.shield(self._readiness_check), timeout=_READINESS_TIMEOUT_SECONDS
            )
        except TimeoutError:
            return False
        return ready and self._started and not self.draining and self.database_bound

    async def _probe_database(self, services: SharedServices) -> bool:
        try:
            db = services.db
            if not isinstance(db, ReadinessProbe):
                return False
            ready = await asyncio.to_thread(db.check_ready)
        except Exception:
            return False
        return ready and self.services is services

    async def start(
        self,
        *,
        serve_background: bool = True,
        boot_agent_ids: frozenset[str] | None = None,
    ) -> None:
        """Boot the control plane and agents.

        ``boot_agent_ids`` limits which agents start. ``octop acp`` uses this
        so an IDE handshake is not blocked while every local agent boots, and
        skips plugin dependency installs and other background services.
        """

        if self._started:
            return
        self.draining = False
        self._serve_background = serve_background
        self._boot_agent_ids = boot_agent_ids
        lean = boot_agent_ids is not None
        self.paths.ensure_root()
        # fnOS/容器内非 root 用户场景：把用户级 npm 全局 bin 目录（~/.npm-global）
        # 纳入进程 PATH，保证连接器 CLI（wecom-cli / lark-cli）可被检测与调用。
        from octop.infra.connectors.gateway.cli_install import ensure_cli_path  # noqa: PLC0415

        ensure_cli_path()
        from octop.infra.utils.env_file import apply_env_file, env_file_path  # noqa: PLC0415

        apply_env_file(env_file_path(self.paths.root))
        self._setup_logging()
        ensure_nofile_limit()
        from octop.infra.backend.grep_safety import install_safe_grep_fallback  # noqa: PLC0415
        from octop.infra.backend.shell_output import install_shell_output_decoding  # noqa: PLC0415

        install_safe_grep_fallback()
        install_shell_output_decoding()
        config = ensure_mobile_capabilities_probed(self.paths.config)
        self.config = config

        self.expert_catalog = ExpertCatalog(
            default_library_root(),
            extra_roots=[self.paths.expert_market_dir],
        )
        self.expert_catalog.refresh()
        self.subagent_catalog = SubagentCatalog(default_package_root())
        self.subagent_catalog.refresh()

        self.plugin_manager = PluginManager(
            plugins_dir=self.paths.plugins_dir,
            config_path=self.paths.config,
        )
        self.plugin_manager.seed_bundled()
        self.plugin_manager.load_installed(install_deps=not lean)
        self._apply_plugin_channels()
        self._init_tailscale_manager()

        import time  # noqa: PLC0415

        self._started_at = int(time.time())

        if should_defer_control_plane_db(config, self.paths):
            from octop.infra.history.retire_v2 import has_history_v2  # noqa: PLC0415

            if has_history_v2(self.paths):
                raise ValueError(
                    "Cannot migrate history v2 without its original control-plane database"
                )
            self._started = True
            self._emit_wizard_password(user_count=0)
            logger.info("control-plane database deferred until setup wizard chooses a backend")
            return

        await self._open_control_plane(config)
        self._started = True
        assert self.user_manager is not None
        self._emit_wizard_password(user_count=self.user_manager.count())

    async def bind_control_plane(self) -> None:
        """Open the configured control-plane DB and boot runtime (first-run wizard).

        Idempotent when already bound: no-op. Call after persisting ``database``
        into ``config.json``. Does not rebind an existing live pool — use
        ``rebind_control_plane`` only when swapping while ``user_count == 0``.
        """
        if self.database_bound:
            return
        config = load_config(self.paths.config)
        self.config = config
        await self._open_control_plane(config)
        logger.info(
            "control-plane database bound driver=%s",
            config.database.driver,
        )

    async def _open_control_plane(self, config: OctopConfig) -> None:
        """Open the DB and boot the runtime; on failure, undo it so a retry starts clean."""
        db = open_database(config, self.paths)
        try:
            run_migrations(db)
            self.services = build_shared_services(db=db, paths=self.paths, config=config)
            from octop.infra.agents.settings.search import sync_search_settings_env  # noqa: PLC0415
            from octop.infra.auth.captcha import boot_from_services  # noqa: PLC0415

            boot_from_services(self.services.settings_repo, self.services.secret_repo)
            sync_search_settings_env(self.services.settings_repo)
            self._ensure_jwt_secret()
            await self._boot_runtime(config)
        except Exception:
            if self.services is None:
                db.close()
            else:
                try:
                    await self._teardown_runtime()
                except Exception:
                    logger.exception("cleanup after a failed control-plane boot failed")
            raise

    async def _boot_runtime(self, config: OctopConfig) -> None:
        assert self.services is not None
        assert self.expert_catalog is not None
        assert self.plugin_manager is not None

        added = await asyncio.get_running_loop().run_in_executor(
            None, sync_provider_preset_models, self.services.provider_repo
        )
        if added:
            logger.info("Added %d newly bundled provider models", added)

        from octop.infra.agents.experts.snapshot_store import (  # noqa: PLC0415
            adopt_local_snapshots,
        )
        from octop.infra.users.profile_avatar import adopt_local_avatars  # noqa: PLC0415

        adopt_local_avatars(
            self.services.profile_avatar_repo,
            self.services.settings_repo,
            self.paths,
        )
        adopt_local_snapshots(
            self.services.control_file_repo,
            self.services.settings_repo,
            self.paths.published_experts_dir,
        )
        self.plugin_manager.attach_control_plane(
            self.services.control_file_repo,
            self.services.settings_repo,
        )
        lean = self._boot_agent_ids is not None
        self.plugin_manager.seed_bundled()
        self.plugin_manager.load_installed(install_deps=not lean)
        if self.tailscale_manager is not None:
            self.tailscale_manager.set_settings_repo(self.services.settings_repo)
            self.tailscale_manager.attach_plugin_manager(self.plugin_manager)

        from octop.infra.utils.browser_media import (  # noqa: PLC0415
            configure_browser_idle_timeout,
        )

        configure_browser_idle_timeout(config.browser_idle_timeout_minutes)

        registry = AgentManager(
            repos=self.services.repos,
            paths=self.paths,
            config=config,
            expert_catalog=self.expert_catalog,
            plugin_manager=self.plugin_manager,
        )

        from octop.infra.history.retire_v2 import migrate_history_v2  # noqa: PLC0415

        try:
            await asyncio.to_thread(migrate_history_v2, self.paths, self.services.db, registry)
        except Exception:
            self.services.db.close()
            self.services = None
            raise

        from octop.infra.history.trajectory.live import TrajectoryLiveBus  # noqa: PLC0415
        from octop.infra.history.trajectory.service import TrajectoryService  # noqa: PLC0415
        from octop.infra.history.trajectory.store import TrajectoryStore  # noqa: PLC0415

        trajectory_service = TrajectoryService(
            TrajectoryStore(self.services.trajectory_event_repo),
            TrajectoryLiveBus(),
        )

        gateway = Gateway(
            agent_manager=registry,
            repos=self.services.repos,
            trajectory_service=trajectory_service,
            instance_id=self.instance_id,
        )
        await gateway.boot(
            serve_background=self._serve_background,
            register_im_channels=not lean,
        )

        from octop import __version__  # noqa: PLC0415

        started_at = self._started_at
        if started_at is None:
            import time  # noqa: PLC0415

            started_at = int(time.time())
        gateway.set_slash_meta(version=__version__, started_at=started_at)
        self._started_at = started_at

        from octop.infra.cron.delivery import CronDeliveryService  # noqa: PLC0415

        cron_delivery = CronDeliveryService(
            gateway=gateway,
            agent_manager=registry,
            repos=self.services.repos,
        )
        cron_mgr = CronManager(
            gateway=gateway,
            delivery_service=cron_delivery,
            repos=self.services.repos,
            timezone=config.default_timezone,
            instance_id=self.instance_id,
        )
        await cron_mgr.boot(serve_background=self._serve_background and not lean)

        if self._serve_background:
            from octop.infra.setup.tls.renewal import install_auto_renewal_job

            install_auto_renewal_job(cron_mgr, paths=self.paths)

            from octop.infra.backup.auto import install_auto_backup_job

            install_auto_backup_job(cron_mgr, server=self)

        registry.set_cron_manager(cron_mgr)
        registry.set_on_agent_started(gateway.retry_install_welcomes)
        registry.set_team_processor(gateway.processor.teams)
        hitl_session_store = gateway.processor.hitl_coordinator.session_policies
        hitl_session_store.replace_repo(self.services.repos.thread_repo)
        registry.set_hitl_session_store(hitl_session_store)

        care_service = ProactiveCareService(
            gateway=gateway,
            care_push_repo=self.services.repos.care_push_repo,
            agent_manager=registry,
            thread_message_repo=self.services.repos.thread_message_repo,
            usage_repo=self.services.repos.usage_repo,
            timezone=config.default_timezone,
        )
        proactive_scheduler = ProactiveCareScheduler(
            care_service=care_service,
            config_repo=self.services.repos.proactive_care_config_repo,
            session_repo=self.services.repos.session_repo,
            agent_repo=self.services.repos.agent_repo,
            user_repo=self.services.repos.user_repo,
            thread_repo=self.services.repos.thread_repo,
            thread_message_repo=self.services.repos.thread_message_repo,
            care_push_repo=self.services.repos.care_push_repo,
            is_agent_busy=registry.is_agent_active,
            has_pending_hitl=gateway.processor.hitl_coordinator.store.has_pending_for_agent,
            default_timezone=config.default_timezone,
        )
        registry.set_proactive_scheduler(proactive_scheduler)

        await registry.boot(agent_ids=self._boot_agent_ids)
        if not lean:
            registry.schedule_idle_reclaim_sweep()
        if not lean:
            await gateway.refresh_media_backends()

        user_mgr = UserManager(self.services)
        await user_mgr.boot()
        if not lean:
            await proactive_scheduler.start_all()

        from octop.infra.auth.mfa import MfaService

        MfaService(self.services).prune()

        from octop.infra.auth.tokens import PURPOSE_ACCESS, sign_token
        from octop.infra.bridge.manager import BridgeManager, public_base_url_from_config

        services = self.services
        if services is None:
            raise RuntimeError("shared services not ready for bridge")

        def _sign_user_token(user: Any) -> str:
            secret = services.secret_repo.get("jwt")
            if secret is None:
                raise RuntimeError("jwt secret missing")
            ttl = services.config.access_token_ttl_seconds
            row = services.user_repo.get(int(user.id))
            mfa_version = int(row.mfa_version) if row is not None else 0
            password_version = int(row.password_version) if row is not None else 0
            return sign_token(
                secret,
                sub=int(user.id),
                uname=str(user.username),
                role=str(user.role),
                purpose=PURPOSE_ACCESS,
                ttl_seconds=ttl,
                mfa_version=mfa_version,
                password_version=password_version,
            )

        advertise = public_base_url_from_config(config.bind_host, config.port)
        bridge_mgr = BridgeManager(
            bridge_repo=services.bridge_connection_repo,
            secret_repo=services.secret_repo,
            user_repo=services.user_repo,
            advertise_base_url=advertise,
            token_signer=_sign_user_token,
        )
        if self._bridge_binder is not None:
            self._bridge_binder(bridge_mgr)

        from octop.infra.search.worker import SearchIndexWorker

        search_worker = SearchIndexWorker(
            services,
            serve_background=self._serve_background,
            instance_id=self.instance_id,
            is_agent_active=registry.is_agent_active,
            history_backfill_jobs=lambda: gateway.history_backfill.active_jobs,
            project_legacy=lambda agent_id, thread_id: _project_search_legacy(
                registry, search_worker, agent_id, thread_id
            ),
        )
        search_service = _maybe_build_search_service(services, search_worker)
        await search_worker.start()

        self.app_runtime = AppRuntime(
            agent_registry=registry,
            gateway=gateway,
            cron_manager=cron_mgr,
            user_manager=user_mgr,
            proactive_scheduler=proactive_scheduler,
            trajectory_service=trajectory_service,
            bridge_manager=bridge_mgr,
            search_worker=search_worker,
            search_service=search_service,
        )
        from octop.infra.knowledge.gate import (  # noqa: PLC0415
            warn_if_local_embedding_deps_missing,
        )
        from octop.infra.knowledge.graph import resume_pending_graph_jobs  # noqa: PLC0415
        from octop.infra.knowledge.jobs import resume_pending_index_jobs  # noqa: PLC0415
        from octop.infra.knowledge.ocr import warn_if_local_ocr_deps_missing  # noqa: PLC0415

        if not lean:
            warn_if_local_embedding_deps_missing(
                self.services.settings_repo.get,
                self.services.provider_repo,
            )
            warn_if_local_ocr_deps_missing(
                self.services.settings_repo.get,
                self.services.provider_repo,
            )
            resume_pending_index_jobs(self.services)
            resume_pending_graph_jobs(self.services)
            self._start_knowledge_reconcile_loop()

            # Resume Bridge links that opted into auto-reconnect (best-effort).
            async def _resume_bridges() -> None:
                with suppress(Exception):
                    await bridge_mgr.resume_auto_connections()

            asyncio.create_task(_resume_bridges(), name="bridge-auto-resume")

        from octop.infra.setup.completion import seal_setup_wizard_if_installed  # noqa: PLC0415

        seal_setup_wizard_if_installed(self)

        from octop.infra.extensions import run_startup_hooks  # noqa: PLC0415

        self._started_extensions = await run_startup_hooks(self)
        from octop.infra.examples_seed import seed_examples_once  # noqa: PLC0415

        with suppress(Exception):
            seed_examples_once(self)
        if not lean:
            self._start_theme_sync_loop()
            await self._resume_tailscale()

    def _start_knowledge_reconcile_loop(self) -> None:
        from octop.infra.knowledge.jobs import reconcile_expired_knowledge_jobs

        if not self._serve_background or self.services is None:
            return
        if self._knowledge_reconcile_task is not None and not self._knowledge_reconcile_task.done():
            return

        async def _loop() -> None:
            while True:
                await asyncio.sleep(RECONCILE_SECONDS)
                if self.services is None:
                    return
                try:
                    await reconcile_expired_knowledge_jobs(self.services)
                except Exception:
                    logger.warning("could not recover expired knowledge jobs", exc_info=True)

        self._knowledge_reconcile_task = asyncio.create_task(_loop(), name="knowledge-reconcile")

    def _start_theme_sync_loop(self) -> None:
        from octop.infra.theme_sync import (  # noqa: PLC0415
            SYNC_INTERVAL_SECONDS,
            is_cluster_theme_sync_enabled,
            sync_themes_from_db,
        )

        if not is_cluster_theme_sync_enabled(self) or self.services is None:
            return
        services = self.services
        with suppress(Exception):
            synced = sync_themes_from_db(
                services.repos.control_file_repo,
                services.settings_repo,
                self.paths.themes_dir,
                self.paths.config,
            )
            if synced is not None:
                self.cluster_active_theme = synced
        if not self._serve_background:
            return

        async def _loop() -> None:
            while True:
                await asyncio.sleep(SYNC_INTERVAL_SECONDS)
                if self.services is None:
                    return
                with suppress(Exception):
                    synced = await asyncio.to_thread(
                        sync_themes_from_db,
                        self.services.repos.control_file_repo,
                        self.services.settings_repo,
                        self.paths.themes_dir,
                        self.paths.config,
                    )
                    if synced is not None:
                        self.cluster_active_theme = synced

        prev = getattr(self, "_theme_sync_task", None)
        if prev is not None and not prev.done():
            prev.cancel()
        self._theme_sync_task = asyncio.create_task(_loop(), name="cluster-theme-sync")

    async def refresh_plugin_channels(self) -> None:
        """Reconcile only changed kinds and report registration failures to callers."""
        from octop.infra.errors import ErrorCode, OctopError
        from octop.infra.gateway.plugin_channels import (
            changed_plugin_channel_kinds,
            current_registration_errors,
        )

        changed = changed_plugin_channel_kinds(PluginRegistry())
        if self.app_runtime is not None:
            await self.app_runtime.gateway.reload_plugin_channels(
                self._apply_plugin_channels, kinds=changed
            )
        else:
            self._apply_plugin_channels()
        errors = current_registration_errors()
        if errors:
            raise OctopError(
                ErrorCode.PLUGIN_INSTALL_FAILED,
                "plugin channel registration failed",
                details={"registration_errors": errors},
            )

    def _init_tailscale_manager(self) -> None:
        """Create the instance Tailscale manager (daemon starts only when opted in)."""
        from octop.infra.tailscale import TailscaleManager  # noqa: PLC0415

        self.tailscale_manager = TailscaleManager(
            paths=self.paths,
            settings_repo=self.services.settings_repo if self.services is not None else None,
            plugin_manager=self.plugin_manager,
        )

    async def _resume_tailscale(self) -> None:
        if self.tailscale_manager is None:
            return
        # NeedsLogin can wait up to AuthURL timeout; do not block control-plane boot.
        self.tailscale_manager.schedule_resume()

    def _apply_plugin_channels(self) -> None:
        """Register plugin-contributed channel kinds with the gateway.

        Called after every plugin load/reload so channel kinds are always in
        sync with the plugin registry. Best-effort: a failure in one plugin's
        registration never blocks boot (already handled inside
        ``apply_plugin_channels``).
        """
        if self.plugin_manager is None:
            return
        try:
            from octop.infra.gateway.plugin_channels import apply_plugin_channels  # noqa: PLC0415

            apply_plugin_channels(registry=PluginRegistry())
        except Exception:
            logger.exception("applying plugin channel kinds failed")

    def _emit_wizard_password(self, *, user_count: int) -> None:
        config = self.config
        if config is None:
            return
        wizard_home = self.paths.root
        if config.require_setup_password:
            try:
                has_wizard_secret = (
                    _wizard_pw.boot_self_heal(
                        wizard_home,
                        user_count=user_count,
                        legacy_home=Path.home(),
                    )
                    is not None
                )
            except OSError as err:
                logger.warning("wizard self-heal failed: %s", err)
                has_wizard_secret = False
        else:
            has_wizard_secret = False
        if has_wizard_secret:
            file_path = _wizard_pw.resolve_password_path(wizard_home, legacy_home=Path.home())
            try:
                rel = file_path.relative_to(Path.home())
                display_file = f"~/{rel.as_posix()}"
            except ValueError:
                display_file = str(file_path)
            file_label = f"File: {display_file}"
            if len(file_label) > 54:
                file_label = f"File: ...{str(file_path)[-(54 - 9) :]}"
            banner = (
                "\n\033[33m"
                "╔══════════════════════════════════════════════════════════╗\n"
                "║  Octop first-run wizard password (one-time use):          ║\n"
                "║  Saved to the local password file (not printed to logs). ║\n"
                "║  Open the dashboard and paste it into the setup wizard.  ║\n"
                f"║  {file_label:<54}  ║\n"
                "╚══════════════════════════════════════════════════════════╝"
                "\033[0m\n"
            )
            print(banner, flush=True)
            logger.info(
                "wizard password generated; file=%s",
                file_path,
            )

    async def stop(self) -> None:
        self.draining = True
        if not self._started:
            return
        try:
            await self._teardown_runtime()
        finally:
            self._started = False
            logger.info("octop server stopped")

    async def _teardown_runtime(self) -> None:
        """Stop extensions and the runtime, close the DB, and clear both handles."""
        try:
            theme_task = getattr(self, "_theme_sync_task", None)
            if theme_task is not None and not theme_task.done():
                theme_task.cancel()
            self._theme_sync_task = None
            task, self._knowledge_reconcile_task = self._knowledge_reconcile_task, None
            if task is not None:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
            started, self._started_extensions = self._started_extensions, ()
            if started:
                from octop.infra.extensions import run_shutdown_hooks  # noqa: PLC0415

                await run_shutdown_hooks(self, started)
            from octop.infra.connectors.gateway import agently_auth

            await agently_auth.close()
            if self.app_runtime is not None:
                rt = self.app_runtime
                if rt.search_worker is not None:
                    await rt.search_worker.shutdown()
                await rt.proactive_scheduler.shutdown()
                await rt.cron_manager.shutdown()
                await rt.gateway.shutdown()
                await rt.agent_registry.shutdown()
                await rt.user_manager.shutdown_all()
            if self.tailscale_manager is not None:
                with suppress(Exception):
                    await self.tailscale_manager.shutdown()
            from octop.infra.backend.browse import dispose_all_browse_sessions

            dispose_all_browse_sessions()
            from octop.infra.control import computer_use_session  # noqa: PLC0415

            await computer_use_session.close_all()
        finally:
            if self.services is not None:
                self.services.db.close()
            self.services = None
            self.app_runtime = None

    # ----- helpers -----

    def _setup_logging(self) -> None:
        log_dir = self.paths.logs_dir
        log_dir.mkdir(parents=True, exist_ok=True)
        log_path = self.paths.log

        # Migrate the legacy single-file log (~/.octop/octop.log) into the new logs dir.
        legacy = self.paths.root / "octop.log"
        if legacy.exists() and not log_path.exists():
            with suppress(OSError):
                legacy.replace(log_path)

        retention_days = _parse_log_retention_days()
        max_bytes = _parse_log_max_bytes()
        compress_rotated = _parse_log_compress()
        _migrate_legacy_rotated_logs(log_dir)
        handler = _build_log_handler(
            log_path,
            retention_days,
            max_bytes=max_bytes,
            compress_rotated=compress_rotated,
        )
        _purge_stale_logs(log_dir, retention_days)
        # Catch up: gzip older plains, leave the newest rotated file plain (delaycompress).
        delaycompress_rotated_logs(log_dir, enabled=compress_rotated)

        _attach_redaction_filter(handler)

        root = logging.getLogger()
        _attach_log_handler(root, handler)
        _attach_redaction_filter(root)
        # Persist framework (uvicorn) request/error logs into the same file too,
        # and filter query-string tokens (e.g. WS ?token=...) before console or file output.
        for name in ("uvicorn", "uvicorn.access", "uvicorn.error"):
            uv_logger = logging.getLogger(name)
            _attach_log_handler(uv_logger, handler)
            _attach_redaction_filter(uv_logger)

        level = os.environ.get("OCTOP_LOG_LEVEL", "info").upper()
        root.setLevel(getattr(logging, level, logging.INFO))
        if root.level > logging.DEBUG:
            # httpx logs full request URLs at INFO, leaking query-string
            # secrets (OAuth access_token, corpsecret) into the log file.
            logging.getLogger("httpx").setLevel(logging.WARNING)
            logging.getLogger("httpcore").setLevel(logging.WARNING)

    def _ensure_jwt_secret(self) -> None:
        assert self.services is not None
        self.services.secret_repo.get_or_create("jwt", lambda: os.urandom(32))
