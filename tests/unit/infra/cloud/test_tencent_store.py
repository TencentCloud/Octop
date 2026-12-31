"""Cloud login storage: local files on SQLite, shared rows when a secret repo is bound."""

from __future__ import annotations

import json
from contextlib import closing
from dataclasses import replace
from pathlib import Path

import pytest
from cryptography.fernet import Fernet

from octop.config import DatabaseConfig, OctopConfig
from octop.infra.cloud.tencent import (
    CloudCredential,
    CloudCredentialStore,
    open_cloud_credential_store,
    require_credential,
)
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.errors import ErrorCode, OctopError


@pytest.fixture(autouse=True)
def _isolate_cloud_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("OCTOP_CLOUD_KEY_FILE", raising=False)


def _credential(secret_id: str = "AKIDtest000000000000") -> CloudCredential:
    return CloudCredential(
        secret_id=secret_id,
        secret_key="secret-key-value",
        token="sts-token",
        expires_at=1793076962.0,
        access_token="access-token-value",
        access_expires_at=1793076958.0,
        refresh_token="refresh-token-value",
        open_id="open-id-value",
        site="cn",
    )


def test_file_store_roundtrip(tmp_path: Path) -> None:
    store = CloudCredentialStore(tmp_path)
    store.save(3, _credential())
    loaded = store.load(3)
    assert loaded is not None
    assert loaded.secret_id == "AKIDtest000000000000"
    assert (tmp_path / "secrets" / "cloud" / "tencent-3.enc").is_file()
    assert store.clear(3) is True
    assert store.load(3) is None


def test_shared_store_adopts_local_file_without_overwriting(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "x.db")
    run_migrations(pool)
    secrets = SecretRepo(pool)
    root = tmp_path / "home"
    CloudCredentialStore(root).save(7, _credential("AKID-from-disk"))

    shared = CloudCredentialStore(root, secrets)
    assert shared.adopt_local() == 1
    loaded = shared.load(7)
    assert loaded is not None
    assert loaded.refresh_token == "refresh-token-value"
    assert not (root / "secrets" / "cloud" / "tencent-7.enc").exists()

    CloudCredentialStore(root).save(7, _credential("AKID-stale-disk"))
    assert shared.adopt_local() == 0
    again = shared.load(7)
    assert again is not None
    assert again.secret_id == "AKID-from-disk"
    assert not (root / "secrets" / "cloud" / "tencent-7.enc").exists()

    state = shared.new_state(7)
    assert shared.consume_state(7, "wrong") is False
    assert shared.consume_state(7, state) is True
    assert shared.consume_state(7, state) is None

    assert shared.clear(7) is True
    assert shared.load(7) is None


def test_shared_store_seals_credential_and_reads_legacy_plaintext(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "x.db")
    run_migrations(pool)
    secrets = SecretRepo(pool)
    root = tmp_path / "home"
    shared = CloudCredentialStore(root, secrets)
    shared.save(4, _credential("AKID-sealed"))
    blob = secrets.get("cloud.cred.4")
    assert blob is not None
    assert b"secret-key-value" not in blob
    loaded = shared.load(4)
    assert loaded is not None
    assert loaded.secret_id == "AKID-sealed"

    secrets.put("cloud.cred.5", json.dumps(_credential("AKID-legacy").to_dict()).encode())
    legacy = shared.load(5)
    assert legacy is not None
    assert legacy.secret_id == "AKID-legacy"


def test_open_uses_files_unless_postgresql(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "x.db")
    run_migrations(pool)
    secrets = SecretRepo(pool)

    class _Database:
        is_postgresql = False

    class _Config:
        database = _Database()

    file_store = open_cloud_credential_store(tmp_path / "sqlite", _Config(), secrets)
    assert file_store.shared is False

    _Database.is_postgresql = True
    shared = open_cloud_credential_store(tmp_path / "pg", _Config(), secrets)
    assert shared.shared is True


def test_shared_store_across_replicas(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config = OctopConfig(database=DatabaseConfig(driver="postgresql"))
    first, second = tmp_path / "pod-a", tmp_path / "pod-b"
    key = Fernet.generate_key()
    db = tmp_path / "db.sqlite"
    with closing(SqlitePool(db)) as pool_a, closing(SqlitePool(db)) as pool_b:
        run_migrations(pool_a)
        for root in (first, second):
            root.mkdir()
            (root / "mounted.key").write_bytes(key + b"\n")
        monkeypatch.setenv("OCTOP_CLOUD_KEY_FILE", str(first / "mounted.key"))
        a = open_cloud_credential_store(first, config, SecretRepo(pool_a))
        login = replace(_credential(), expires_at=4102444800)
        a.save(7, login)
        monkeypatch.setenv("OCTOP_CLOUD_KEY_FILE", str(second / "mounted.key"))
        b = open_cloud_credential_store(second, config, SecretRepo(pool_b))
        assert require_credential(b, 7) == login
        assert b.load(8) is None
        renewed = replace(login, access_token="renewed")
        b.save(7, renewed)
        assert a.load(7) == renewed
        with pool_a.connect() as conn:
            rows = conn.execute("SELECT k, v FROM secrets").fetchall()
            assert [r["k"] for r in rows] == ["cloud.cred.7"]
            assert b"renewed" not in rows[0]["v"]
            assert json.loads(Fernet(key).decrypt(rows[0]["v"])) == renewed.to_dict()
        assert b.clear(7)
        assert a.load(7) is None
        for root in (first, second):
            assert not (root / "secrets" / "cloud.key").exists()
            assert (root / "mounted.key").read_bytes() == key + b"\n"


def test_shared_reads_never_create_a_key(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    with closing(SqlitePool(tmp_path / "db.sqlite")) as pool:
        run_migrations(pool)
        repo = SecretRepo(pool)
        CloudCredentialStore(tmp_path / "a", repo).save(7, _credential())
        before = repo.get("cloud.cred.7")
        other = CloudCredentialStore(tmp_path / "b", repo)
        assert other.load(7) is None
        assert "OCTOP_CLOUD_KEY_FILE" in caplog.text
        assert "secret-key-value" not in caplog.text
        assert repo.get("cloud.cred.7") == before
        repo.put("cloud.cred.8", json.dumps(_credential().to_dict()).encode())
        assert other.load(8) == _credential()
        assert not (tmp_path / "b" / "secrets" / "cloud.key").exists()


def test_adopt_local_reseals_under_mounted_key(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    key = tmp_path / "mounted.key"
    key.write_bytes(Fernet.generate_key())
    monkeypatch.setenv("OCTOP_CLOUD_KEY_FILE", str(key))
    with closing(SqlitePool(tmp_path / "db.sqlite")) as pool:
        run_migrations(pool)
        repo = SecretRepo(pool)
        local = CloudCredentialStore(tmp_path)
        local.save(7, _credential())
        assert (tmp_path / "secrets" / "cloud.key").read_bytes() != key.read_bytes()
        shared = CloudCredentialStore(tmp_path, repo)
        assert shared.adopt_local() == 1
        assert CloudCredentialStore(tmp_path / "b", repo).load(7) == _credential()
        assert local.load(7) is None
        # An unreadable shared row cannot justify deleting a valid local copy.
        local.save(7, _credential("local-copy"))
        directory = tmp_path / "secrets" / "cloud"
        encrypted = (directory / "tencent-7.enc").read_bytes()
        before = repo.get("cloud.cred.7")
        key.write_bytes(Fernet.generate_key())
        mismatch = CloudCredentialStore(tmp_path, repo)
        assert mismatch.adopt_local() == 0
        assert mismatch.load(7) is None
        assert repo.get("cloud.cred.7") == before
        assert next(directory.glob("tencent-7.enc.*.bak")).read_bytes() == encrypted
        assert shared.clear(7)
        assert mismatch.adopt_local() == 0
        assert mismatch.load(7) is None


@pytest.mark.parametrize("missing", [True, False])
def test_invalid_shared_key_fails_closed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, missing: bool
) -> None:
    key = tmp_path / "mounted.key"
    if not missing:
        key.write_bytes(b"malformed-key")
    monkeypatch.setenv("OCTOP_CLOUD_KEY_FILE", str(key))
    with closing(SqlitePool(tmp_path / "db.sqlite")) as pool:
        run_migrations(pool)
        repo = SecretRepo(pool)
        local = CloudCredentialStore(tmp_path)
        local.save(3, _credential())
        with pytest.raises(OctopError) as caught:
            CloudCredentialStore(tmp_path, repo)
        assert caught.value.code == ErrorCode.APP_CONFIG_INVALID
        assert caught.value.status == 503
        assert "malformed-key" not in str(caught.value)
        assert local.load(3) == _credential()
        assert repo.get("cloud.cred.3") is None
        assert key.exists() is not missing
