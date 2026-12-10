"""tests/unit/users/test_resource_policy.py"""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.usage import UsageRepo
from octop.infra.db.repos.user_policies import UserPolicyRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.resource_policy import (
    POLICY_ALLOWED_BACKEND_TYPES,
    POLICY_DEFAULT_BACKEND_TYPE,
    POLICY_MAX_AGENTS,
    POLICY_TOKEN_QUOTA,
    POLICY_WORKSPACE_ROOT_DIR,
    TOKEN_QUOTA_PERIOD_DAILY,
    TOKEN_QUOTA_PERIOD_MONTHLY,
    TokenQuotaPeriod,
    TokenQuotaRule,
    apply_default_backend_type,
    apply_workspace_root_to_config,
    assert_agent_quota_available,
    assert_backend_within_user_root,
    assert_default_backend_allowed,
    assert_token_quota_available,
    clamp_backend_to_workspace_root,
    effective_default_backend_type,
    format_token_quota,
    normalize_allowed_backend_types,
    normalize_default_backend_type,
    normalize_token_period,
    normalize_workspace_root_dir,
    parse_token_quota,
    period_start_ts,
    persisted_workspace_within_root,
    public_policy_fields,
    raise_if_backend_types_disallowed,
    token_period_of,
    token_quota_of,
    token_quota_rule_of,
)


@pytest.fixture
def db(tmp_path: Path) -> SqlitePool:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    return pool


def test_normalize_workspace_root_dir_unlimited(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    assert normalize_workspace_root_dir(None) is None
    assert normalize_workspace_root_dir("  ") is None


def test_normalize_workspace_root_dir_must_be_directory(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    root = tmp_path / "jail"
    root.mkdir()
    assert normalize_workspace_root_dir(str(root)) == root.resolve().as_posix()
    file_path = tmp_path / "not-a-dir"
    file_path.write_text("x", encoding="utf-8")
    with pytest.raises(OctopError) as exc:
        normalize_workspace_root_dir(str(file_path))
    assert exc.value.code is ErrorCode.WORKSPACE_ROOT_RESTRICTED


def test_normalize_workspace_root_dir_rejected_in_container(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.infra.users.resource_policy import effective_workspace_root_dir

    root = tmp_path / "jail"
    root.mkdir()
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "1")
    assert normalize_workspace_root_dir(None) is None
    with pytest.raises(OctopError) as exc:
        normalize_workspace_root_dir(str(root))
    assert exc.value.code is ErrorCode.WORKSPACE_ROOT_CONTAINER_UNSUPPORTED
    assert effective_workspace_root_dir(str(root)) is None


def test_assert_backend_within_user_root(tmp_path: Path) -> None:
    jail = tmp_path / "jail"
    nested = jail / "proj"
    outside = tmp_path / "other"
    jail.mkdir()
    nested.mkdir()
    outside.mkdir()
    allowed = jail.resolve().as_posix()
    assert_backend_within_user_root(
        {"type": "local_shell", "root_dir": nested.as_posix(), "virtual_mode": True},
        allowed,
    )
    with pytest.raises(ValueError, match="path outside allowed workspace root"):
        assert_backend_within_user_root(
            {"type": "local_shell", "root_dir": outside.as_posix(), "virtual_mode": True},
            allowed,
        )
    assert_backend_within_user_root(
        {"type": "docker"},
        allowed,
    )
    assert_backend_within_user_root(
        {"type": "local_shell", "root_dir": "/", "virtual_mode": True},
        allowed,
    )
    assert_backend_within_user_root(
        {"type": "filesystem", "virtual_mode": True},
        allowed,
    )
    with pytest.raises(ValueError, match="path outside allowed workspace root"):
        assert_backend_within_user_root(
            {"type": "local_shell", "root_dir": "/", "virtual_mode": True},
            allowed,
            reject_host_root=True,
        )


class _PolicyRepo:
    def __init__(self, value: str | None) -> None:
        self.value = value

    def get(self, user_id: int, name: str) -> str | None:
        assert user_id == 7
        assert name == POLICY_WORKSPACE_ROOT_DIR
        return self.value


def test_missing_backend_uses_workspace_root(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    jail = (tmp_path / "jail").resolve().as_posix()
    (tmp_path / "jail").mkdir()
    config: dict[str, object] = {}
    apply_workspace_root_to_config(_PolicyRepo(jail), 7, config, fill_missing=True)
    assert config["backend"] == {
        "type": "local_shell",
        "root_dir": jail,
        "virtual_mode": True,
    }


def test_host_root_snaps_for_filesystem_and_composite(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    jail_path = tmp_path / "jail"
    nested = jail_path / "proj"
    jail_path.mkdir()
    nested.mkdir()
    jail = jail_path.resolve().as_posix()
    inside = nested.resolve().as_posix()
    docker = {"type": "docker", "image": "sandbox"}
    spec = {
        "type": "composite",
        "default": {"type": "filesystem", "virtual_mode": True, "root_dir": "/"},
        "routes": {
            "/data": {"type": "local_shell", "virtual_mode": False},
            "/keep": {"type": "filesystem", "root_dir": inside, "virtual_mode": True},
            "/remote": docker,
        },
    }
    clamped = clamp_backend_to_workspace_root(spec, jail)
    assert clamped["default"] == {
        "type": "filesystem",
        "virtual_mode": True,
        "root_dir": jail,
    }
    assert clamped["routes"]["/data"] == {
        "type": "local_shell",
        "virtual_mode": False,
        "root_dir": jail,
    }
    assert clamped["routes"]["/keep"]["root_dir"] == inside
    assert clamped["routes"]["/remote"] is docker


def test_explicit_root_outside_workspace_root_is_rejected(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    jail = tmp_path / "jail"
    outside = tmp_path / "other"
    jail.mkdir()
    outside.mkdir()
    config: dict[str, object] = {
        "backend": {
            "type": "filesystem",
            "root_dir": outside.resolve().as_posix(),
            "virtual_mode": True,
        }
    }
    with pytest.raises(OctopError) as exc:
        apply_workspace_root_to_config(
            _PolicyRepo(jail.resolve().as_posix()),
            7,
            config,
            fill_missing=True,
        )
    assert exc.value.code is ErrorCode.WORKSPACE_ROOT_RESTRICTED


def test_missing_backend_leaves_unrestricted_users_alone(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    config: dict[str, object] = {}
    apply_workspace_root_to_config(_PolicyRepo(None), 7, config, fill_missing=True)
    assert config == {}


def test_update_does_not_invent_a_backend(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    jail = tmp_path / "jail"
    jail.mkdir()
    config: dict[str, object] = {"persona": "INTJ"}
    apply_workspace_root_to_config(
        _PolicyRepo(jail.resolve().as_posix()),
        7,
        config,
        fill_missing=False,
    )
    assert config == {"persona": "INTJ"}


def test_explicit_backend_is_not_replaced(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    jail = tmp_path / "jail"
    jail.mkdir()
    backend = {"type": "docker"}
    config: dict[str, object] = {"backend": backend}
    apply_workspace_root_to_config(
        _PolicyRepo(jail.as_posix()),
        7,
        config,
        fill_missing=True,
    )
    assert config["backend"] is backend


def test_persisted_workspace_within_root(tmp_path: Path) -> None:
    jail = tmp_path / "jail"
    jail.mkdir()
    allowed = jail.resolve().as_posix()
    inside = {
        "workspace_dir": "/.octop/workspaces/A1",
        "backend": {"type": "local_shell", "root_dir": allowed, "virtual_mode": True},
    }
    outside = {"workspace_dir": (tmp_path / "agents" / "A1").as_posix()}
    assert persisted_workspace_within_root(inside, allowed) is True
    assert persisted_workspace_within_root(outside, allowed) is False
    assert persisted_workspace_within_root(inside, None) is False


def test_missing_backend_ignored_in_container(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "1")
    jail = tmp_path / "jail"
    jail.mkdir()
    config: dict[str, object] = {}
    apply_workspace_root_to_config(
        _PolicyRepo(jail.as_posix()),
        7,
        config,
        fill_missing=True,
    )
    assert config == {}


def test_assert_token_quota_available(db: SqlitePool) -> None:
    users = UserRepo(db)
    policies = UserPolicyRepo(db)
    usage = UsageRepo(db)
    uid = users.create(username="alice", password_hash="h", role="user")
    AgentRepo(db).create(agent_id="a1", user_id=uid, name="a")
    assert_token_quota_available(policies, usage, uid)
    policies.set(uid, POLICY_TOKEN_QUOTA, "10")
    usage.record(
        agent_id="a1",
        user_id=uid,
        input_tokens=6,
        output_tokens=4,
        model="m",
        thread_id="t1",
    )
    with pytest.raises(OctopError) as exc:
        assert_token_quota_available(policies, usage, uid)
    assert exc.value.code is ErrorCode.TOKEN_QUOTA_EXCEEDED
    assert exc.value.details["used"] == 10
    assert exc.value.details["quota"] == 10
    policies.set(uid, POLICY_TOKEN_QUOTA, "11")
    assert_token_quota_available(policies, usage, uid)


def test_assert_agent_quota_available(db: SqlitePool) -> None:
    users = UserRepo(db)
    policies = UserPolicyRepo(db)
    agents = AgentRepo(db)
    uid = users.create(username="alice", password_hash="h", role="user")
    assert_agent_quota_available(policies, agents, uid)

    policies.set(uid, POLICY_MAX_AGENTS, "1")
    agents.create(agent_id="a1", user_id=uid, name="a", kind="expert")
    with pytest.raises(OctopError) as exc:
        assert_agent_quota_available(policies, agents, uid)
    assert exc.value.code is ErrorCode.AGENT_QUOTA_EXCEEDED
    assert exc.value.details == {"used": 1, "quota": 1}

    # Teams do not count toward the expert quota.
    agents.create(agent_id="t1", user_id=uid, name="team", kind="team")
    with pytest.raises(OctopError) as exc2:
        assert_agent_quota_available(policies, agents, uid)
    assert exc2.value.details["used"] == 1

    policies.set(uid, POLICY_MAX_AGENTS, "2")
    assert_agent_quota_available(policies, agents, uid)


def test_user_policy_repo_named_rows(db: SqlitePool, tmp_path: Path) -> None:
    users = UserRepo(db)
    policies = UserPolicyRepo(db)
    uid = users.create(username="alice", password_hash="h", role="user")
    jail = tmp_path / "jail"
    jail.mkdir()

    assert policies.list_for_user(uid) == []
    policies.merge(
        uid,
        {POLICY_WORKSPACE_ROOT_DIR: str(jail), POLICY_TOKEN_QUOTA: "42"},
    )
    kv = policies.enabled_values(uid)
    assert kv[POLICY_WORKSPACE_ROOT_DIR] == str(jail)
    assert kv[POLICY_TOKEN_QUOTA] == "42"
    assert public_policy_fields(policies.list_for_user(uid)) == {
        "workspace_root_dir": str(jail),
        "token_quota": 42,
        "token_period": None,
        "max_agents": None,
        "allowed_backend_types": None,
        "default_backend_type": None,
    }
    root = policies.get(uid, POLICY_WORKSPACE_ROOT_DIR)
    assert root is not None
    assert root.policy_id
    assert root.enabled is True

    with db.connect() as conn:
        user_columns = {row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()}
        policy_columns = {
            row["name"] for row in conn.execute("PRAGMA table_info(user_policies)").fetchall()
        }
    assert "workspace_root_dir" not in user_columns
    assert "token_quota" not in user_columns
    assert policy_columns == {
        "id",
        "policy_id",
        "user_id",
        "name",
        "enabled",
        "value",
        "created_at",
        "updated_at",
    }

    policies.set(uid, "future_flag", "1")
    policies.merge(uid, {POLICY_WORKSPACE_ROOT_DIR: None, POLICY_TOKEN_QUOTA: None})
    assert policies.enabled_values(uid) == {"future_flag": "1"}
    disabled = {row.name: row.enabled for row in policies.list_for_user(uid)}
    assert disabled[POLICY_WORKSPACE_ROOT_DIR] is False
    assert disabled[POLICY_TOKEN_QUOTA] is False
    assert disabled["future_flag"] is True

    other = users.create(username="bob", password_hash="h", role="user")
    policies.merge(other, {POLICY_WORKSPACE_ROOT_DIR: str(jail), POLICY_TOKEN_QUOTA: "7"})
    mapped = policies.enabled_values_by_user_ids([uid, other, uid + 99])
    assert mapped[uid] == {"future_flag": "1"}
    assert mapped[other][POLICY_TOKEN_QUOTA] == "7"
    assert uid + 99 not in mapped


def test_migration_moves_legacy_user_columns_to_policy_table(tmp_path: Path) -> None:
    db = SqlitePool(tmp_path / "legacy.db")
    run_migrations(db)
    users = UserRepo(db)
    uid = users.create(username="alice", password_hash="h", role="user")
    with db.connect() as conn:
        conn.execute("ALTER TABLE users ADD COLUMN workspace_root_dir TEXT")
        conn.execute("ALTER TABLE users ADD COLUMN token_quota INTEGER")
        conn.execute(
            "UPDATE users SET workspace_root_dir = ?, token_quota = ? WHERE id = ?",
            (tmp_path.as_posix(), 99, uid),
        )

    run_migrations(db)

    kv = UserPolicyRepo(db).enabled_values(uid)
    assert kv[POLICY_WORKSPACE_ROOT_DIR] == tmp_path.as_posix()
    assert kv[POLICY_TOKEN_QUOTA] == "99"
    with db.connect() as conn:
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(users)")}
        tables = {
            row["name"] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
    assert "workspace_root_dir" not in columns
    assert "token_quota" not in columns
    assert "user_policies" in tables
    assert "user_resource_policies" not in tables


def test_migration_moves_wide_resource_policy_table(tmp_path: Path) -> None:
    db = SqlitePool(tmp_path / "wide.db")
    run_migrations(db)
    users = UserRepo(db)
    uid = users.create(username="alice", password_hash="h", role="user")
    with db.connect() as conn:
        conn.execute("DROP TABLE user_policies")
        conn.execute(
            """
            CREATE TABLE user_resource_policies (
              user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
              workspace_root_dir TEXT,
              token_quota INTEGER
            )
            """
        )
        conn.execute(
            "INSERT INTO user_resource_policies(user_id, workspace_root_dir, token_quota) "
            "VALUES (?, ?, ?)",
            (uid, tmp_path.as_posix(), 12),
        )

    run_migrations(db)

    kv = UserPolicyRepo(db).enabled_values(uid)
    assert kv[POLICY_WORKSPACE_ROOT_DIR] == tmp_path.as_posix()
    assert kv[POLICY_TOKEN_QUOTA] == "12"
    with db.connect() as conn:
        tables = {
            row["name"] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        cols = {row["name"] for row in conn.execute("PRAGMA table_info(user_policies)")}
    assert "user_policies" in tables
    assert "user_resource_policies" not in tables
    assert "policy_id" in cols


def test_migration_rebuilds_legacy_kv_table(tmp_path: Path) -> None:
    db = SqlitePool(tmp_path / "kv.db")
    run_migrations(db)
    users = UserRepo(db)
    uid = users.create(username="alice", password_hash="h", role="user")
    with db.connect() as conn:
        conn.execute("DROP TABLE user_policies")
        conn.execute(
            """
            CREATE TABLE user_policies (
              user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              key TEXT NOT NULL,
              value TEXT NOT NULL,
              PRIMARY KEY (user_id, key)
            )
            """
        )
        conn.execute(
            "INSERT INTO user_policies(user_id, key, value) VALUES (?, ?, ?)",
            (uid, POLICY_TOKEN_QUOTA, "8"),
        )

    run_migrations(db)

    row = UserPolicyRepo(db).get(uid, POLICY_TOKEN_QUOTA)
    assert row is not None
    assert row.enabled is True
    assert row.value == "8"
    assert row.policy_id
    with db.connect() as conn:
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(user_policies)")}
    assert "key" not in cols
    assert "policy_id" in cols


def test_normalize_allowed_backend_types_orders_and_rejects_unknown() -> None:
    assert normalize_allowed_backend_types(None) is None
    assert normalize_allowed_backend_types("") is None
    assert normalize_allowed_backend_types([]) is None
    assert (
        normalize_allowed_backend_types(["docker", "opensandbox", "filesystem", "docker"])
        == "filesystem,docker,opensandbox"
    )
    assert normalize_allowed_backend_types(["shell", "docker"]) == "local_shell,docker"
    assert normalize_allowed_backend_types(["local_shell", "shell"]) == "local_shell"
    with pytest.raises(OctopError) as exc:
        normalize_allowed_backend_types(["docker", "nope"])
    assert exc.value.code is ErrorCode.FORBIDDEN


def test_raise_if_backend_types_disallowed_walks_named_and_composite(db: SqlitePool) -> None:
    users = UserRepo(db)
    policies = UserPolicyRepo(db)
    uid = users.create(username="alice", password_hash="h", role="user")
    kinds = {"box": "docker", "disk": "filesystem", "host": "shell"}

    def named_kind(name: str) -> str | None:
        return kinds.get(name)

    raise_if_backend_types_disallowed(
        policies,
        uid,
        {"type": "local_shell"},
        named_kind=named_kind,
    )
    policies.set(uid, POLICY_ALLOWED_BACKEND_TYPES, "docker,opensandbox")
    spec = {
        "type": "composite",
        "default": {"type": "named", "name": "box"},
        "routes": {"/data": {"type": "named", "name": "disk"}},
    }
    with pytest.raises(OctopError) as exc:
        raise_if_backend_types_disallowed(policies, uid, spec, named_kind=named_kind)
    assert exc.value.code is ErrorCode.BACKEND_TYPE_NOT_ALLOWED
    assert exc.value.details["types"] == "filesystem"
    raise_if_backend_types_disallowed(
        policies,
        uid,
        {"type": "named", "name": "box"},
        named_kind=named_kind,
        require_present=True,
    )
    with pytest.raises(OctopError) as missing:
        raise_if_backend_types_disallowed(
            policies,
            uid,
            None,
            named_kind=named_kind,
            require_present=True,
        )
    assert missing.value.details["types"] == "local_shell"
    # A stored filesystem route can stay; a new shell route cannot.
    raise_if_backend_types_disallowed(
        policies,
        uid,
        spec,
        named_kind=named_kind,
        previous=spec,
    )
    with pytest.raises(OctopError) as shell_blocked:
        raise_if_backend_types_disallowed(
            policies,
            uid,
            {"type": "named", "name": "host"},
            named_kind=named_kind,
            previous=spec,
        )
    assert shell_blocked.value.details["types"] == "local_shell"
    policies.set(uid, POLICY_ALLOWED_BACKEND_TYPES, "local_shell")
    raise_if_backend_types_disallowed(
        policies,
        uid,
        {"type": "named", "name": "host"},
        named_kind=named_kind,
    )
    raise_if_backend_types_disallowed(
        policies,
        uid,
        {"type": "local_shell"},
        named_kind=named_kind,
    )


def test_default_backend_type_must_stay_inside_the_allow_list() -> None:
    assert normalize_default_backend_type(None) is None
    assert normalize_default_backend_type("") is None
    assert normalize_default_backend_type("shell") == "local_shell"
    assert normalize_default_backend_type("docker") == "docker"
    with pytest.raises(OctopError) as unknown:
        normalize_default_backend_type("nope")
    assert unknown.value.code is ErrorCode.FORBIDDEN

    assert effective_default_backend_type(None, None) == "local_shell"
    assert effective_default_backend_type("docker", None) == "docker"
    assert effective_default_backend_type("docker", ["filesystem", "docker"]) == "docker"
    assert effective_default_backend_type("docker", ["filesystem"]) == "local_shell"
    assert effective_default_backend_type(None, ["filesystem", "docker"]) == "local_shell"

    assert_default_backend_allowed("docker", "filesystem,docker")
    assert_default_backend_allowed(None, "filesystem")
    assert_default_backend_allowed("docker", None)
    with pytest.raises(OctopError) as blocked:
        assert_default_backend_allowed("docker", "filesystem")
    assert blocked.value.code is ErrorCode.FORBIDDEN
    assert blocked.value.details == {"type": "docker"}


def test_apply_default_backend_type_fills_only_a_missing_backend(db: SqlitePool) -> None:
    users = UserRepo(db)
    policies = UserPolicyRepo(db)
    uid = users.create(username="alice", password_hash="h", role="user")
    policies.set(uid, POLICY_DEFAULT_BACKEND_TYPE, "filesystem")
    config: dict[str, object] = {}
    apply_default_backend_type(policies, uid, config)
    assert config["backend"] == {"type": "filesystem", "root_dir": "/", "virtual_mode": True}

    explicit = {"backend": {"type": "docker"}}
    apply_default_backend_type(policies, uid, explicit)
    assert explicit["backend"] == {"type": "docker"}

    policies.set(uid, POLICY_ALLOWED_BACKEND_TYPES, "docker")
    policies.set(uid, POLICY_DEFAULT_BACKEND_TYPE, "docker")
    remote: dict[str, object] = {}
    apply_default_backend_type(policies, uid, remote)
    assert remote["backend"] == {"type": "docker"}


# ---------------------------------------------------------------------------
# Token quota rule: parse / format / normalize (Task 2)
# ---------------------------------------------------------------------------


def test_parse_token_quota_int() -> None:
    assert parse_token_quota(1000000) == TokenQuotaRule(limit=1000000, period=None)


def test_parse_token_quota_lifetime_string() -> None:
    assert parse_token_quota("1000000") == TokenQuotaRule(limit=1000000, period=None)


def test_parse_token_quota_daily() -> None:
    assert parse_token_quota("1000000:daily") == TokenQuotaRule(limit=1000000, period="daily")


def test_parse_token_quota_monthly() -> None:
    assert parse_token_quota("1000000:monthly") == TokenQuotaRule(limit=1000000, period="monthly")


def test_parse_token_quota_invalid_returns_none() -> None:
    assert parse_token_quota("abc") is None
    assert parse_token_quota(None) is None
    assert parse_token_quota("") is None
    assert parse_token_quota("1000000:weekly") is None


def test_format_token_quota_lifetime() -> None:
    assert format_token_quota(1000000, None) == "1000000"


def test_format_token_quota_daily() -> None:
    assert format_token_quota(1000000, "daily") == "1000000:daily"


def test_format_token_quota_none_clears() -> None:
    assert format_token_quota(None, "daily") is None


def test_normalize_token_period_valid() -> None:
    assert normalize_token_period("daily") == "daily"
    assert normalize_token_period("monthly") == "monthly"
    assert normalize_token_period(None) is None
    assert normalize_token_period("") is None


def test_normalize_token_period_invalid_raises() -> None:
    with pytest.raises(OctopError):
        normalize_token_period("weekly")


# ---------------------------------------------------------------------------
# Token quota rule: token_quota_of / token_quota_rule_of / token_period_of
# ---------------------------------------------------------------------------


def test_token_quota_of_pure_number() -> None:
    assert token_quota_of("1000000") == 1000000


def test_token_quota_of_daily_returns_limit_only() -> None:
    # Review Focus 1: stored "1000000:daily" read by token_quota_of → 1000000
    assert token_quota_of("1000000:daily") == 1000000


def test_token_quota_of_invalid_returns_none() -> None:
    assert token_quota_of("abc") is None


def test_token_quota_rule_of_daily() -> None:
    assert token_quota_rule_of("1000000:daily") == TokenQuotaRule(limit=1000000, period="daily")


def test_token_period_of_daily() -> None:
    assert token_period_of("1000000:daily") == "daily"


def test_token_period_of_lifetime() -> None:
    assert token_period_of("1000000") is None


def test_token_period_of_invalid() -> None:
    # Review Focus 4: dirty data returns None instead of raising
    assert token_period_of("abc") is None


# ---------------------------------------------------------------------------
# period_start_ts
# ---------------------------------------------------------------------------


def test_period_start_ts_daily() -> None:
    from datetime import datetime
    from zoneinfo import ZoneInfo

    tz = "Asia/Shanghai"
    now = int(datetime(2026, 12, 10, 14, 30, tzinfo=ZoneInfo(tz)).timestamp())
    expected = int(datetime(2026, 12, 10, 0, 0, tzinfo=ZoneInfo(tz)).timestamp())
    assert period_start_ts("daily", tz, now=now) == expected


def test_period_start_ts_monthly() -> None:
    from datetime import datetime
    from zoneinfo import ZoneInfo

    tz = "Asia/Shanghai"
    now = int(datetime(2026, 12, 10, 14, 30, tzinfo=ZoneInfo(tz)).timestamp())
    expected = int(datetime(2026, 12, 1, 0, 0, tzinfo=ZoneInfo(tz)).timestamp())
    assert period_start_ts("monthly", tz, now=now) == expected


def test_period_start_ts_monthly_january() -> None:
    from datetime import datetime
    from zoneinfo import ZoneInfo

    tz = "UTC"
    now = int(datetime(2026, 1, 15, 3, 0, tzinfo=ZoneInfo(tz)).timestamp())
    expected = int(datetime(2026, 1, 1, 0, 0, tzinfo=ZoneInfo(tz)).timestamp())
    assert period_start_ts("monthly", tz, now=now) == expected


def test_token_quota_period_constants() -> None:
    assert TOKEN_QUOTA_PERIOD_DAILY == "daily"
    assert TOKEN_QUOTA_PERIOD_MONTHLY == "monthly"


def test_token_quota_period_literal_alias() -> None:
    # TokenQuotaPeriod is Literal["daily", "monthly"]; ensure the alias exists
    # and accepts the constant values.
    period: TokenQuotaPeriod = TOKEN_QUOTA_PERIOD_DAILY  # type: ignore[assignment]
    assert period == "daily"
    period = TOKEN_QUOTA_PERIOD_MONTHLY  # type: ignore[assignment]
    assert period == "monthly"


# ---------------------------------------------------------------------------
# Backward compat: token_quota_of with legacy input shapes
# ---------------------------------------------------------------------------


def test_token_quota_of_accepts_bare_int() -> None:
    """Old code had ``isinstance(raw, int)`` shortcut — must still work."""
    assert token_quota_of(1000) == 1000


def test_token_quota_of_accepts_disabled_policy_row() -> None:
    """A policy row dict with value/enabled keys is handled by active_policy_value."""
    assert token_quota_of({"value": "500", "enabled": True}) == 500
    assert token_quota_of({"value": "500", "enabled": False}) is None


def test_token_quota_of_accepts_daily_formatted_value() -> None:
    assert token_quota_of("8000:daily") == 8000


# ---------------------------------------------------------------------------
# End-to-end: daily/monthly quota enforcement with since= filter
# ---------------------------------------------------------------------------


def test_assert_token_quota_available_daily_filters_by_period(db: SqlitePool) -> None:
    """Review Focus #2: usage_log rows from before today must not count."""
    users = UserRepo(db)
    policies = UserPolicyRepo(db)
    usage = UsageRepo(db)
    uid = users.create(username="daily_user", password_hash="h", role="user")
    AgentRepo(db).create(agent_id="d1", user_id=uid, name="d")
    policies.set(uid, POLICY_TOKEN_QUOTA, "100:daily")

    # Insert a row from yesterday — should NOT count toward today's quota.
    usage.record(
        agent_id="d1",
        user_id=uid,
        input_tokens=90,
        output_tokens=0,
        model="m",
        thread_id="old",
    )
    # Backdate the row to yesterday.
    with db.connect() as conn:
        conn.execute(
            "UPDATE usage_log SET ts = ? WHERE thread_id = ?",
            (period_start_ts("daily", "UTC") - 3600, "old"),
        )
    assert_token_quota_available(policies, usage, uid, timezone="UTC")

    # Insert a row from now — should count and exhaust the quota.
    usage.record(
        agent_id="d1",
        user_id=uid,
        input_tokens=100,
        output_tokens=0,
        model="m",
        thread_id="new",
    )
    with pytest.raises(OctopError) as exc:
        assert_token_quota_available(policies, usage, uid, timezone="UTC")
    assert exc.value.code is ErrorCode.TOKEN_QUOTA_EXCEEDED
    assert exc.value.details["used"] == 100
    assert exc.value.details["quota"] == 100
    assert exc.value.details["period"] == "daily"
    assert exc.value.details["timezone"] == "UTC"


def test_assert_token_quota_available_monthly_filters_by_period(db: SqlitePool) -> None:
    """Usage from last month must not count toward this month's quota."""
    users = UserRepo(db)
    policies = UserPolicyRepo(db)
    usage = UsageRepo(db)
    uid = users.create(username="monthly_user", password_hash="h", role="user")
    AgentRepo(db).create(agent_id="m1", user_id=uid, name="m")
    policies.set(uid, POLICY_TOKEN_QUOTA, "50:monthly")

    # Backdated row from last month — should not count.
    usage.record(
        agent_id="m1",
        user_id=uid,
        input_tokens=40,
        output_tokens=0,
        model="m",
        thread_id="last_month",
    )
    with db.connect() as conn:
        conn.execute(
            "UPDATE usage_log SET ts = ? WHERE thread_id = ?",
            (period_start_ts("monthly", "UTC") - 86400, "last_month"),
        )
    assert_token_quota_available(policies, usage, uid, timezone="UTC")

    # This month's usage exhausts the quota.
    usage.record(
        agent_id="m1",
        user_id=uid,
        input_tokens=50,
        output_tokens=0,
        model="m",
        thread_id="this_month",
    )
    with pytest.raises(OctopError) as exc:
        assert_token_quota_available(policies, usage, uid, timezone="UTC")
    assert exc.value.details["used"] == 50
    assert exc.value.details["period"] == "monthly"


def test_assert_token_quota_available_lifetime_ignores_since(db: SqlitePool) -> None:
    """Lifetime quota (no period) must sum ALL rows regardless of ts."""
    users = UserRepo(db)
    policies = UserPolicyRepo(db)
    usage = UsageRepo(db)
    uid = users.create(username="life_user", password_hash="h", role="user")
    AgentRepo(db).create(agent_id="l1", user_id=uid, name="l")
    policies.set(uid, POLICY_TOKEN_QUOTA, "10")

    usage.record(
        agent_id="l1", user_id=uid, input_tokens=5, output_tokens=5, model="m", thread_id="t"
    )
    with db.connect() as conn:
        conn.execute("UPDATE usage_log SET ts = 0 WHERE thread_id = ?", ("t",))
    with pytest.raises(OctopError) as exc:
        assert_token_quota_available(policies, usage, uid, timezone="UTC")
    assert exc.value.details["used"] == 10
    assert exc.value.details["period"] is None
