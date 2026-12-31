"""Process-level configuration (config.json + env overrides)."""

from __future__ import annotations

import json
import logging
import os
import re
from dataclasses import asdict, dataclass, field, replace
from functools import cache
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote, urlparse
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

logger = logging.getLogger(__name__)

DEFAULT_MAX_UPLOAD_MB = 100
MIN_MAX_UPLOAD_MB = 1
MAX_MAX_UPLOAD_MB = 1024
DEFAULT_BROWSER_IDLE_TIMEOUT_MINUTES = 30
DEFAULT_THEME = "default"
_THEME_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")


def normalize_theme_id(value: object) -> str:
    """Return a validated theme id, defaulting empty/None to ``default``."""
    if value is None:
        return DEFAULT_THEME
    if not isinstance(value, str):
        raise ValueError("theme must be a string")
    text = value.strip()
    if not text:
        return DEFAULT_THEME
    if not _THEME_ID_RE.match(text):
        raise ValueError("theme must be 1-64 characters of letters, digits, '.', '_', or '-'")
    return text


_VALID_DRIVERS = frozenset({"sqlite", "postgresql"})

_DATABASE_ENV_KEYS = (
    "OCTOP_DATABASE_URL",
    "OCTOP_DATABASE_DRIVER",
    "OCTOP_DATABASE_SQLITE_PATH",
    "OCTOP_DATABASE_HOST",
    "OCTOP_DATABASE_PORT",
    "OCTOP_DATABASE_NAME",
    "OCTOP_DATABASE_USER",
    "OCTOP_DATABASE_PASSWORD",
    "OCTOP_DATABASE_POOL_MAX_SIZE",
)


def database_env_configured() -> bool:
    """True when any ``OCTOP_DATABASE_*`` env var is set."""
    return any(os.environ.get(k) for k in _DATABASE_ENV_KEYS)


@dataclass(frozen=True)
class DatabaseConfig:
    """Database connection settings (SQLite or PostgreSQL)."""

    driver: str = "sqlite"
    sqlite_path: str = "octop.db"
    host: str = "127.0.0.1"
    port: int = 5432
    database: str = "octop"
    user: str = "octop"
    password: str | None = None
    url: str | None = None  # verbatim OCTOP_DATABASE_URL when set
    pool_max_size: int = 8

    @property
    def is_sqlite(self) -> bool:
        return self.driver == "sqlite"

    @property
    def is_postgresql(self) -> bool:
        return self.driver == "postgresql"

    def resolve_sqlite_path(self, octop_root: Path) -> Path:
        """Absolute path to the SQLite file (relative paths are under ``octop_root``)."""
        p = Path(self.sqlite_path)
        return p if p.is_absolute() else octop_root / p

    def postgresql_conninfo(self) -> str:
        """Return a libpq/psycopg conninfo URL for PostgreSQL."""
        if self.driver != "postgresql":
            raise ValueError("postgresql_conninfo() requires driver=postgresql")
        if self.url:
            return self.url
        user = quote(self.user, safe="")
        auth = user if not self.password else f"{user}:{quote(self.password, safe='')}"
        return f"postgresql://{auth}@{self.host}:{self.port}/{self.database}"


@dataclass(frozen=True)
class TlsConfig:
    """TLS / Let's Encrypt settings persisted in config.json."""

    enabled: bool = False
    mode: str = ""
    domains: list[str] = field(default_factory=list)
    cert_file: str = ""
    key_file: str = ""
    issued_at: str = ""
    expires_at: str = ""
    acme_staging: bool = False
    http_port: int = 80


@dataclass(frozen=True)
class BackupConfig:
    """Automatic system backup settings persisted in config.json."""

    auto_enabled: bool = False
    schedule: str = "cron:0 4 * * *"
    retention_count: int = 7
    include_config: bool = True
    include_workspaces: bool = True
    include_skill_packages: bool = True
    include_plugins: bool = True
    include_knowledge: bool = True
    include_chats: bool = False
    remote_enabled: bool = False
    remote_backend_id: int | None = None


_VALID_MOBILE_BACKENDS = frozenset({"physical", "redroid", "emulator", "none"})


@dataclass(frozen=True)
class MobileCapabilities:
    """Install-time host capability for Remote Android (``capabilities.mobile``)."""

    enabled: bool = False
    backend: str = "none"
    probed_at: str = ""
    reason: str = ""


@dataclass(frozen=True)
class CapabilitiesConfig:
    mobile: MobileCapabilities = field(default_factory=MobileCapabilities)


@dataclass(frozen=True)
class OctopConfig:
    bind_host: str = "127.0.0.1"
    port: int = 8088
    log_level: str = "info"
    access_token_ttl_seconds: int = 86400
    login_max_attempts: int = 5
    login_lockout_seconds: int = 900
    cors_origins: list[str] = field(default_factory=list)
    default_timezone: str = "Asia/Shanghai"
    inject_current_time: bool = True
    # Optional explicit git executable for self-hosted installs whose service
    # PATH does not include it (Homebrew / Git for Windows / NixOS).
    git_binary: str = ""
    enable_dashboard: bool = True
    theme: str = DEFAULT_THEME
    enable_api_docs: bool = False
    require_setup_password: bool = True
    database: DatabaseConfig = field(default_factory=DatabaseConfig)
    # False when config.json omits ``database`` (use PathLayout.db unless env overrides).
    database_in_file: bool = False
    tls: TlsConfig = field(default_factory=TlsConfig)
    backup: BackupConfig = field(default_factory=BackupConfig)
    capabilities: CapabilitiesConfig = field(default_factory=CapabilitiesConfig)
    max_upload_mb: int = DEFAULT_MAX_UPLOAD_MB
    browser_idle_timeout_minutes: int = DEFAULT_BROWSER_IDLE_TIMEOUT_MINUTES
    # External origin when a TLS-terminating proxy omits X-Forwarded-Proto.
    # Empty means "use the request". No path, query, or fragment.
    public_base_url: str = ""

    @property
    def max_upload_bytes(self) -> int:
        return upload_mb_to_bytes(self.max_upload_mb)


def _defaults_for_file() -> dict[str, Any]:
    data = asdict(OctopConfig())
    data.pop("database_in_file", None)
    db = dict(data["database"])
    db.pop("password", None)
    db.pop("url", None)
    data["database"] = db
    return data


def _parse_tls_section(raw: object) -> TlsConfig:
    if raw is None:
        return TlsConfig()
    if not isinstance(raw, dict):
        msg = f"config.tls must be an object, got {type(raw).__name__}"
        raise ValueError(msg)
    domains_raw = raw.get("domains") or []
    if not isinstance(domains_raw, list):
        msg = "config.tls.domains must be a list"
        raise ValueError(msg)
    return TlsConfig(
        enabled=bool(raw.get("enabled", False)),
        mode=str(raw.get("mode", "")),
        domains=[str(d).strip() for d in domains_raw if str(d).strip()],
        cert_file=str(raw.get("cert_file", "")),
        key_file=str(raw.get("key_file", "")),
        issued_at=str(raw.get("issued_at", "")),
        expires_at=str(raw.get("expires_at", "")),
        acme_staging=bool(raw.get("acme_staging", False)),
        http_port=int(raw.get("http_port", 80)),
    )


def _parse_mobile_capabilities(raw: object) -> MobileCapabilities:
    if raw is None:
        return MobileCapabilities()
    if not isinstance(raw, dict):
        raise ValueError("config.capabilities.mobile must be an object")
    backend = str(raw.get("backend", "none")).strip().lower() or "none"
    if backend not in _VALID_MOBILE_BACKENDS:
        allowed = ", ".join(sorted(_VALID_MOBILE_BACKENDS))
        msg = f"capabilities.mobile.backend must be one of {allowed}, got {backend!r}"
        raise ValueError(msg)
    return MobileCapabilities(
        enabled=bool(raw.get("enabled", False)),
        backend=backend,
        probed_at=str(raw.get("probed_at", "")),
        reason=str(raw.get("reason", "")),
    )


def _parse_capabilities_section(raw: object) -> CapabilitiesConfig:
    if raw is None:
        return CapabilitiesConfig()
    if not isinstance(raw, dict):
        raise ValueError("config.capabilities must be an object")
    mobile_raw = raw.get("mobile")
    return CapabilitiesConfig(mobile=_parse_mobile_capabilities(mobile_raw))


def _parse_backup_section(raw: object) -> BackupConfig:
    if raw is None:
        return BackupConfig()
    if not isinstance(raw, dict):
        raise ValueError("config.backup must be an object")
    defaults = BackupConfig()
    schedule = str(raw.get("schedule", defaults.schedule)).strip() or defaults.schedule
    try:
        retention = int(raw.get("retention_count", defaults.retention_count))
    except (TypeError, ValueError) as exc:
        raise ValueError("config.backup.retention_count must be an integer") from exc
    if retention < 1:
        raise ValueError("config.backup.retention_count must be >= 1")
    remote_backend_id = parse_optional_int(
        raw.get("remote_backend_id", defaults.remote_backend_id),
        field="config.backup.remote_backend_id",
    )
    if remote_backend_id is not None and remote_backend_id < 1:
        raise ValueError("config.backup.remote_backend_id must be >= 1 when set")
    remote_enabled = bool(raw.get("remote_enabled", defaults.remote_enabled))
    if remote_enabled and remote_backend_id is None:
        raise ValueError("config.backup.remote_enabled requires remote_backend_id to be set")
    return BackupConfig(
        auto_enabled=bool(raw.get("auto_enabled", defaults.auto_enabled)),
        schedule=schedule,
        retention_count=retention,
        include_config=bool(raw.get("include_config", defaults.include_config)),
        include_workspaces=bool(raw.get("include_workspaces", defaults.include_workspaces)),
        include_skill_packages=bool(
            raw.get("include_skill_packages", defaults.include_skill_packages)
        ),
        include_plugins=bool(raw.get("include_plugins", defaults.include_plugins)),
        include_knowledge=bool(raw.get("include_knowledge", defaults.include_knowledge)),
        include_chats=bool(raw.get("include_chats", defaults.include_chats)),
        remote_enabled=remote_enabled,
        remote_backend_id=remote_backend_id,
    )


def upload_mb_to_bytes(mb: int) -> int:
    return int(mb) * 1024 * 1024


def parse_max_upload_mb(raw: object, *, default: int = DEFAULT_MAX_UPLOAD_MB) -> int:
    """Coerce a config/env value to a sane megabyte limit."""
    mb: int
    if isinstance(raw, bool) or raw is None:
        logger.warning("max_upload_mb is not int; using %s", default)
        return default
    if isinstance(raw, int):
        mb = raw
    elif isinstance(raw, str):
        try:
            mb = int(raw.strip())
        except ValueError:
            logger.warning("max_upload_mb is not int; using %s", default)
            return default
    else:
        logger.warning("max_upload_mb is not int; using %s", default)
        return default
    if mb < MIN_MAX_UPLOAD_MB:
        logger.warning("max_upload_mb %s is < %s; using %s", mb, MIN_MAX_UPLOAD_MB, default)
        return default
    if mb > MAX_MAX_UPLOAD_MB:
        logger.warning(
            "max_upload_mb %s exceeds %s; clamping",
            mb,
            MAX_MAX_UPLOAD_MB,
        )
        return MAX_MAX_UPLOAD_MB
    return mb


def _coerce_int(name: str, value: str, default: int) -> int:
    try:
        return int(value)
    except ValueError:
        # Do not log the raw env value — names like OCTOP_*_PASSWORD can flow here.
        logger.warning("env %s is not int; using %s", name, default)
        return default


def _coerce_bool(name: str, value: str, default: bool) -> bool:
    normalized = value.strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    # Do not log the raw env value — OCTOP_REQUIRE_SETUP_PASSWORD is classified as
    # sensitive by CodeQL (py/clear-text-logging-sensitive-data).
    logger.warning("env %s is not bool; using %s", name, default)
    return default


def parse_optional_int(raw: object, *, field: str) -> int | None:
    """Parse an optional JSON integer; empty string / null → None."""
    if raw is None:
        return None
    if isinstance(raw, bool):
        raise ValueError(f"{field} must be an integer or null")
    if isinstance(raw, int):
        return raw
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return None
        try:
            return int(text)
        except ValueError as exc:
            raise ValueError(f"{field} must be an integer or null") from exc
    raise ValueError(f"{field} must be an integer or null")


def _parse_database_url(url: str) -> dict[str, Any]:
    parsed = urlparse(url)
    if parsed.scheme not in ("postgresql", "postgres"):
        msg = f"OCTOP_DATABASE_URL scheme must be postgresql, got {parsed.scheme!r}"
        raise ValueError(msg)
    if not parsed.hostname:
        raise ValueError("OCTOP_DATABASE_URL missing host")
    if not parsed.path or parsed.path == "/":
        raise ValueError("OCTOP_DATABASE_URL missing database name in path")
    out: dict[str, Any] = {
        "driver": "postgresql",
        "host": parsed.hostname,
        "port": parsed.port or 5432,
        "database": parsed.path.lstrip("/"),
        "url": url,
    }
    if parsed.username:
        out["user"] = unquote(parsed.username)
    if parsed.password:
        out["password"] = unquote(parsed.password)
    return out


def _parse_database_section(raw: object) -> dict[str, Any]:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        msg = f"config.database must be an object, got {type(raw).__name__}"
        raise ValueError(msg)
    return raw


def _parse_pool_max_size(raw: object) -> int:
    if raw is None or raw == "":
        return 8
    if isinstance(raw, bool) or not isinstance(raw, int | str):
        raise ValueError("database.pool_max_size must be an integer >= 1")
    try:
        value = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError("database.pool_max_size must be an integer >= 1") from exc
    if value < 1:
        raise ValueError("database.pool_max_size must be an integer >= 1")
    return value


def parse_database_config(merged: dict[str, Any]) -> DatabaseConfig:
    """Validate and build ``DatabaseConfig`` from a merged dict (file + env)."""
    driver = str(merged.get("driver", "sqlite")).strip().lower()
    if driver not in _VALID_DRIVERS:
        allowed = ", ".join(sorted(_VALID_DRIVERS))
        msg = f"database.driver must be one of {allowed}, got {driver!r}"
        raise ValueError(msg)

    pool_max_size = _parse_pool_max_size(merged.get("pool_max_size", 8))

    if driver == "sqlite":
        sqlite_path = str(merged.get("sqlite_path", "octop.db")).strip()
        if not sqlite_path:
            raise ValueError("database.sqlite_path must not be empty")
        return DatabaseConfig(driver=driver, sqlite_path=sqlite_path, pool_max_size=pool_max_size)

    host = str(merged.get("host", "")).strip()
    database = str(merged.get("database", "")).strip()
    user = str(merged.get("user", ""))
    port = int(merged.get("port", 5432))
    if not host:
        raise ValueError("database.host is required for postgresql")
    if not database:
        raise ValueError("database.database is required for postgresql")
    if not user:
        raise ValueError("database.user is required for postgresql")
    if not (1 <= port <= 65535):
        raise ValueError(f"database.port must be 1-65535, got {port}")

    password = merged.get("password")
    if password is not None:
        password = str(password)
        if not password:
            password = None

    raw_url = merged.get("url")
    url = str(raw_url).strip() if raw_url is not None and str(raw_url).strip() else None

    return DatabaseConfig(
        driver=driver,
        host=host,
        port=port,
        database=database,
        user=user,
        password=password,
        url=url,
        pool_max_size=pool_max_size,
    )


def _apply_database_env(merged_db: dict[str, Any]) -> dict[str, Any]:
    out = dict(merged_db)
    if v := os.environ.get("OCTOP_DATABASE_URL"):
        out.update(_parse_database_url(v))
    if v := os.environ.get("OCTOP_DATABASE_DRIVER"):
        out["driver"] = v.strip().lower()
    if v := os.environ.get("OCTOP_DATABASE_SQLITE_PATH"):
        out["sqlite_path"] = v
    if v := os.environ.get("OCTOP_DATABASE_HOST"):
        out["host"] = v
    if v := os.environ.get("OCTOP_DATABASE_PORT"):
        out["port"] = _coerce_int("OCTOP_DATABASE_PORT", v, int(out.get("port", 5432)))
    if v := os.environ.get("OCTOP_DATABASE_NAME"):
        out["database"] = v
    if v := os.environ.get("OCTOP_DATABASE_USER"):
        out["user"] = v
    if v := os.environ.get("OCTOP_DATABASE_PASSWORD"):
        out["password"] = v
    if v := os.environ.get("OCTOP_DATABASE_POOL_MAX_SIZE"):
        out["pool_max_size"] = _coerce_int("OCTOP_DATABASE_POOL_MAX_SIZE", v, 8)
    return out


def env_bind_overrides() -> tuple[str | None, int | None]:
    """``OCTOP_BIND_HOST`` / ``OCTOP_PORT`` overrides shared by config and CLI.

    An invalid ``OCTOP_PORT`` logs a warning and yields no override, so the
    file/default value wins — same fallback semantics as ``load_config``.
    """
    host = os.environ.get("OCTOP_BIND_HOST") or None
    port: int | None = None
    if v := os.environ.get("OCTOP_PORT"):
        try:
            port = int(v)
        except ValueError:
            # Do not log the raw env value.
            logger.warning("env %s is not int; ignoring override", "OCTOP_PORT")
        # ``resolve_bind`` reads port 0 as "let the OS pick a free port", so the
        # bindable range here is 0-65535. Anything outside it outranks a valid
        # config.json port and kills startup inside ``socket.bind`` with a bare
        # ``OverflowError``, which names neither the key nor the value.
        if port is not None and not 0 <= port <= 65535:
            logger.warning("env %s is out of range; ignoring override", "OCTOP_PORT")
            port = None
    return host, port


_LOG_LEVELS = frozenset({"debug", "info", "warning", "error"})


def _optional_int(raw: dict[str, Any], key: str) -> int | None:
    """Return an int field without echoing the raw value in errors."""
    if key not in raw or raw[key] is None:
        return None
    value = raw[key]
    if isinstance(value, bool):
        raise ValueError(f"{key} must be an integer")
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        try:
            return int(value.strip())
        except ValueError:
            raise ValueError(f"{key} must be an integer") from None
    raise ValueError(f"{key} must be an integer")


def _optional_bool(raw: dict[str, Any], key: str) -> None:
    if key not in raw or raw[key] is None:
        return
    if not isinstance(raw[key], bool):
        raise ValueError(f"{key} must be a boolean")


def _optional_str(raw: dict[str, Any], key: str) -> str | None:
    if key not in raw or raw[key] is None:
        return None
    value = raw[key]
    if not isinstance(value, str):
        raise ValueError(f"{key} must be a string")
    return value


def normalize_public_base_url(raw: object) -> str:
    """Return an ``http(s)`` origin, or ``""`` when unset.

    Raises ``ValueError`` for a non-string or a URL that is not just an origin.
    """
    if raw is None:
        return ""
    if not isinstance(raw, str):
        raise ValueError("public_base_url must be a string")
    text = raw.strip()
    if not text:
        return ""
    parts = urlparse(text)
    if parts.scheme not in {"http", "https"} or not parts.netloc:
        raise ValueError("public_base_url must be an absolute http(s) origin")
    if parts.path not in {"", "/"} or parts.query or parts.fragment or parts.params:
        raise ValueError("public_base_url must be an origin without a path")
    return f"{parts.scheme}://{parts.netloc}"


def validate_persisted_config(raw: dict[str, Any]) -> None:
    """Raise ``ValueError`` when ``raw`` cannot be stored as ``config.json``.

    Checks the on-disk document only. Environment overrides are not applied.
    Messages name the field, never secret values.
    """
    if not isinstance(raw, dict):
        raise ValueError("config must be a JSON object")

    bind_host = _optional_str(raw, "bind_host")
    if bind_host is not None and not bind_host.strip():
        raise ValueError("bind_host must not be empty")
    port = _optional_int(raw, "port")
    if port is not None and not 0 <= port <= 65535:
        raise ValueError("port must be 0-65535")
    level = _optional_str(raw, "log_level")
    if level is not None and level.strip().lower() not in _LOG_LEVELS:
        raise ValueError("log_level must be one of debug, info, warning, error")
    ttl = _optional_int(raw, "access_token_ttl_seconds")
    if ttl is not None and ttl < 1:
        raise ValueError("access_token_ttl_seconds must be >= 1")
    attempts = _optional_int(raw, "login_max_attempts")
    if attempts is not None and attempts < 1:
        raise ValueError("login_max_attempts must be >= 1")
    lockout = _optional_int(raw, "login_lockout_seconds")
    if lockout is not None and lockout < 0:
        raise ValueError("login_lockout_seconds must be >= 0")
    if "cors_origins" in raw and raw["cors_origins"] is not None:
        origins = raw["cors_origins"]
        if not isinstance(origins, list) or any(not isinstance(item, str) for item in origins):
            raise ValueError("cors_origins must be a list of strings")
    timezone = _optional_str(raw, "default_timezone")
    if timezone is not None:
        tz = timezone.strip()
        if not tz:
            raise ValueError("default_timezone must not be empty")
        try:
            ZoneInfo(tz)
        except ZoneInfoNotFoundError:
            raise ValueError("default_timezone must be an IANA timezone name") from None
    _optional_str(raw, "git_binary")
    if "theme" in raw:
        normalize_theme_id(raw.get("theme"))
    for key in (
        "enable_dashboard",
        "enable_api_docs",
        "require_setup_password",
        "inject_current_time",
    ):
        _optional_bool(raw, key)
    upload = _optional_int(raw, "max_upload_mb")
    if upload is not None and not MIN_MAX_UPLOAD_MB <= upload <= MAX_MAX_UPLOAD_MB:
        raise ValueError(f"max_upload_mb must be {MIN_MAX_UPLOAD_MB}-{MAX_MAX_UPLOAD_MB}")
    idle = _optional_int(raw, "browser_idle_timeout_minutes")
    if idle is not None and idle < 0:
        raise ValueError("browser_idle_timeout_minutes must be >= 0")
    if "public_base_url" in raw:
        normalize_public_base_url(raw.get("public_base_url"))

    if "database" in raw:
        section = _parse_database_section(raw.get("database"))
        driver = str(section.get("driver", "sqlite")).strip().lower()
        if driver == "postgresql":
            db_port = _optional_int(section, "port")
            if "port" in section and (db_port is None or not 1 <= db_port <= 65535):
                raise ValueError("database.port must be 1-65535")
        defaults = _defaults_for_file()["database"]
        parse_database_config({**defaults, **section})

    if "tls" in raw and raw.get("tls") is not None:
        tls_raw = raw["tls"]
        if not isinstance(tls_raw, dict):
            raise ValueError("tls must be an object")
        if "http_port" in tls_raw:
            http_port = _optional_int(tls_raw, "http_port")
            if http_port is None or not 1 <= http_port <= 65535:
                raise ValueError("tls.http_port must be 1-65535")
        _parse_tls_section(tls_raw)
    if "backup" in raw:
        _parse_backup_section(raw.get("backup"))
    if "capabilities" in raw:
        _parse_capabilities_section(raw.get("capabilities"))


@cache
def _warn_retired_history_config() -> None:
    logger.warning("history_v2_enabled and OCTOP_HISTORY_V2_ENABLED are retired and ignored")


def load_config(path: Path, *, warn_retired_history: bool = True) -> OctopConfig:
    """Load ``config.json``; write defaults if absent. Apply env overrides.

    A corrupt file raises with the path and parser position named, and is never
    treated as empty: this is the same policy as ``infra/utils/json_file.py``,
    duplicated here because ``octop.config`` must stay free of ``infra`` imports
    (docs/dev/backend-architecture.md). The message never echoes file contents — they hold database
    credentials.
    """
    file_defaults = _defaults_for_file()
    if path.exists():
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            raise ValueError(
                f"{path} is not valid JSON (line {exc.lineno}, column {exc.colno});"
                " fix it and retry — no settings were changed"
            ) from exc
        if not isinstance(raw, dict):
            raise ValueError(
                f"{path} must contain a JSON object, got {type(raw).__name__};"
                " fix it and retry — no settings were changed"
            )
        database_in_file = "database" in raw
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(file_defaults, indent=2), encoding="utf-8")
        raw = {}
        database_in_file = False

    if warn_retired_history and (
        "history_v2_enabled" in raw or "OCTOP_HISTORY_V2_ENABLED" in os.environ
    ):
        _warn_retired_history_config()
    merged = {**file_defaults, **raw}
    # Legacy key: prefer default_timezone when both are present in the file.
    if "default_timezone" not in raw and "cron_timezone" in raw:
        merged["default_timezone"] = raw["cron_timezone"]
    merged.pop("cron_timezone", None)

    merged_db = {
        **file_defaults["database"],
        **_parse_database_section(raw.get("database")),
    }
    merged_db = _apply_database_env(merged_db)

    env_host, env_port = env_bind_overrides()
    if env_host is not None:
        merged["bind_host"] = env_host
    if env_port is not None:
        merged["port"] = env_port
    if v := os.environ.get("OCTOP_LOG_LEVEL"):
        merged["log_level"] = v
    if v := os.environ.get("OCTOP_ACCESS_TOKEN_TTL"):
        merged["access_token_ttl_seconds"] = _coerce_int(
            "OCTOP_ACCESS_TOKEN_TTL", v, merged["access_token_ttl_seconds"]
        )
    if v := os.environ.get("OCTOP_LOGIN_MAX_ATTEMPTS"):
        merged["login_max_attempts"] = _coerce_int(
            "OCTOP_LOGIN_MAX_ATTEMPTS", v, merged.get("login_max_attempts", 5)
        )
    if v := os.environ.get("OCTOP_LOGIN_LOCKOUT_SECONDS"):
        merged["login_lockout_seconds"] = _coerce_int(
            "OCTOP_LOGIN_LOCKOUT_SECONDS", v, merged.get("login_lockout_seconds", 900)
        )
    if (v := os.environ.get("OCTOP_DEFAULT_TIMEZONE")) or (
        v := os.environ.get("OCTOP_CRON_TIMEZONE")
    ):
        merged["default_timezone"] = v
    _optional_bool(raw, "inject_current_time")
    inject_current_time = raw.get("inject_current_time") is not False
    if v := os.environ.get("OCTOP_INJECT_CURRENT_TIME"):
        inject_current_time = _coerce_bool("OCTOP_INJECT_CURRENT_TIME", v, inject_current_time)
    if v := os.environ.get("OCTOP_CORS_ORIGINS"):
        merged["cors_origins"] = [s.strip() for s in v.split(",") if s.strip()]
    if v := os.environ.get("OCTOP_ENABLE_DASHBOARD"):
        merged["enable_dashboard"] = _coerce_bool(
            "OCTOP_ENABLE_DASHBOARD", v, bool(merged["enable_dashboard"])
        )
    theme = normalize_theme_id(merged.get("theme", DEFAULT_THEME))
    if v := os.environ.get("OCTOP_THEME"):
        theme = normalize_theme_id(v)
    if v := os.environ.get("OCTOP_ENABLE_API_DOCS"):
        merged["enable_api_docs"] = _coerce_bool(
            "OCTOP_ENABLE_API_DOCS", v, bool(merged["enable_api_docs"])
        )
    if v := os.environ.get("OCTOP_REQUIRE_SETUP_PASSWORD"):
        merged["require_setup_password"] = _coerce_bool(
            "OCTOP_REQUIRE_SETUP_PASSWORD", v, bool(merged["require_setup_password"])
        )
    if v := os.environ.get("OCTOP_MAX_UPLOAD_MB"):
        merged["max_upload_mb"] = parse_max_upload_mb(
            v, default=int(merged.get("max_upload_mb", DEFAULT_MAX_UPLOAD_MB))
        )
    else:
        merged["max_upload_mb"] = parse_max_upload_mb(
            merged.get("max_upload_mb", DEFAULT_MAX_UPLOAD_MB)
        )
    public_base_url = normalize_public_base_url(merged.get("public_base_url", ""))
    if "OCTOP_PUBLIC_BASE_URL" in os.environ:
        public_base_url = normalize_public_base_url(os.environ["OCTOP_PUBLIC_BASE_URL"])

    if v := os.environ.get("OCTOP_BROWSER_IDLE_TIMEOUT_MINUTES"):
        merged["browser_idle_timeout_minutes"] = _coerce_int(
            "OCTOP_BROWSER_IDLE_TIMEOUT_MINUTES",
            v,
            int(
                merged.get(
                    "browser_idle_timeout_minutes",
                    DEFAULT_BROWSER_IDLE_TIMEOUT_MINUTES,
                )
            ),
        )

    capabilities = _parse_capabilities_section(raw.get("capabilities"))
    if v := os.environ.get("OCTOP_ENABLE_MOBILE"):
        forced = _coerce_bool("OCTOP_ENABLE_MOBILE", v, capabilities.mobile.enabled)
        capabilities = CapabilitiesConfig(
            mobile=MobileCapabilities(
                enabled=forced,
                backend=capabilities.mobile.backend,
                probed_at=capabilities.mobile.probed_at,
                reason=capabilities.mobile.reason,
            )
        )

    capabilities = _parse_capabilities_section(raw.get("capabilities"))
    if v := os.environ.get("OCTOP_ENABLE_MOBILE"):
        forced = _coerce_bool("OCTOP_ENABLE_MOBILE", v, capabilities.mobile.enabled)
        capabilities = CapabilitiesConfig(
            mobile=MobileCapabilities(
                enabled=forced,
                backend=capabilities.mobile.backend,
                probed_at=capabilities.mobile.probed_at,
                reason=capabilities.mobile.reason,
            )
        )

    backup = _parse_backup_section(raw.get("backup"))
    if v := os.environ.get("OCTOP_BACKUP_AUTO_ENABLED"):
        backup = replace(
            backup,
            auto_enabled=_coerce_bool("OCTOP_BACKUP_AUTO_ENABLED", v, backup.auto_enabled),
        )
    if v := os.environ.get("OCTOP_BACKUP_SCHEDULE"):
        schedule = v.strip() or backup.schedule
        backup = replace(backup, schedule=schedule)
    if v := os.environ.get("OCTOP_BACKUP_RETENTION_COUNT"):
        retention = _coerce_int("OCTOP_BACKUP_RETENTION_COUNT", v, backup.retention_count)
        if retention < 1:
            logger.warning(
                "env OCTOP_BACKUP_RETENTION_COUNT is < 1; using %s",
                backup.retention_count,
            )
            retention = backup.retention_count
        backup = replace(backup, retention_count=retention)
    if v := os.environ.get("OCTOP_BACKUP_INCLUDE_CONFIG"):
        backup = replace(
            backup,
            include_config=_coerce_bool("OCTOP_BACKUP_INCLUDE_CONFIG", v, backup.include_config),
        )
    if v := os.environ.get("OCTOP_BACKUP_INCLUDE_WORKSPACES"):
        backup = replace(
            backup,
            include_workspaces=_coerce_bool(
                "OCTOP_BACKUP_INCLUDE_WORKSPACES", v, backup.include_workspaces
            ),
        )
    if v := os.environ.get("OCTOP_BACKUP_INCLUDE_SKILL_PACKAGES"):
        backup = replace(
            backup,
            include_skill_packages=_coerce_bool(
                "OCTOP_BACKUP_INCLUDE_SKILL_PACKAGES",
                v,
                backup.include_skill_packages,
            ),
        )
    if v := os.environ.get("OCTOP_BACKUP_INCLUDE_PLUGINS"):
        backup = replace(
            backup,
            include_plugins=_coerce_bool("OCTOP_BACKUP_INCLUDE_PLUGINS", v, backup.include_plugins),
        )
    if v := os.environ.get("OCTOP_BACKUP_INCLUDE_KNOWLEDGE"):
        backup = replace(
            backup,
            include_knowledge=_coerce_bool(
                "OCTOP_BACKUP_INCLUDE_KNOWLEDGE", v, backup.include_knowledge
            ),
        )
    if v := os.environ.get("OCTOP_BACKUP_INCLUDE_CHATS"):
        backup = replace(
            backup,
            include_chats=_coerce_bool("OCTOP_BACKUP_INCLUDE_CHATS", v, backup.include_chats),
        )
    if v := os.environ.get("OCTOP_BACKUP_REMOTE_ENABLED"):
        backup = replace(
            backup,
            remote_enabled=_coerce_bool("OCTOP_BACKUP_REMOTE_ENABLED", v, backup.remote_enabled),
        )
    if v := os.environ.get("OCTOP_BACKUP_REMOTE_BACKEND_ID"):
        text = v.strip()
        if not text:
            backup = replace(backup, remote_backend_id=None)
        else:
            try:
                parsed = int(text)
            except ValueError as exc:
                raise ValueError(
                    "OCTOP_BACKUP_REMOTE_BACKEND_ID must be an integer or empty"
                ) from exc
            if parsed < 1:
                raise ValueError("OCTOP_BACKUP_REMOTE_BACKEND_ID must be >= 1 when set")
            backup = replace(backup, remote_backend_id=parsed)
    if backup.remote_enabled and backup.remote_backend_id is None:
        raise ValueError("config.backup.remote_enabled requires remote_backend_id to be set")

    return OctopConfig(
        bind_host=merged["bind_host"],
        port=int(merged["port"]),
        log_level=merged["log_level"],
        access_token_ttl_seconds=int(merged["access_token_ttl_seconds"]),
        login_max_attempts=int(merged.get("login_max_attempts", 5)),
        login_lockout_seconds=int(merged.get("login_lockout_seconds", 900)),
        cors_origins=list(merged.get("cors_origins") or []),
        default_timezone=str(merged.get("default_timezone") or "Asia/Shanghai"),
        inject_current_time=inject_current_time,
        git_binary=str(merged.get("git_binary") or "").strip(),
        enable_dashboard=bool(merged["enable_dashboard"]),
        theme=theme,
        enable_api_docs=bool(merged["enable_api_docs"]),
        require_setup_password=bool(merged["require_setup_password"]),
        database=parse_database_config(merged_db),
        database_in_file=database_in_file,
        tls=_parse_tls_section(raw.get("tls")),
        backup=backup,
        capabilities=capabilities,
        max_upload_mb=int(merged.get("max_upload_mb", DEFAULT_MAX_UPLOAD_MB)),
        browser_idle_timeout_minutes=max(
            0,
            int(
                merged.get(
                    "browser_idle_timeout_minutes",
                    DEFAULT_BROWSER_IDLE_TIMEOUT_MINUTES,
                )
            ),
        ),
        public_base_url=public_base_url,
    )
