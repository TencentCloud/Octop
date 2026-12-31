"""Unit tests for Tencent Cloud STS/CAM verification, credential modes, and tccli bridge."""

from __future__ import annotations

import json
import time
from pathlib import Path

import pytest

from octop.infra.cloud import auth as cloud_auth
from octop.infra.cloud import sts_cam
from octop.infra.cloud.auth import (
    CloudCredential,
    CloudCredentialStore,
    credential_from_cam,
    credential_from_tccli,
    mirror_to_tccli,
    refresh_credential,
    remove_tccli_mirror,
    require_credential,
    status_payload_for,
)
from octop.infra.cloud.sts_cam import (
    CallerIdentity,
    CloudError,
    build_presigned_caller_identity_proof,
    mask_secret_id,
    validate_role_arn,
)
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.secrets import SecretRepo


def test_caller_identity_sso_subject_stability_and_isolation() -> None:
    root = CallerIdentity(
        account_id="100012345678",
        user_id="100012345678",
        principal_id="100012345678",
        arn="qcs::cam::uin/100012345678:root",
        identity_type="Root",
    )
    sub_a = CallerIdentity(
        account_id="100012345678",
        user_id="100099990001",
        principal_id="100099990001",
        arn="qcs::cam::uin/100012345678:uin/100099990001",
        identity_type="CAMSubUser",
    )
    sub_b = CallerIdentity(
        account_id="100012345678",
        user_id="100099990002",
        principal_id="100099990002",
        arn="qcs::cam::uin/100012345678:uin/100099990002",
        identity_type="CAMSubUser",
    )
    role_s1 = CallerIdentity(
        account_id="100012345678",
        user_id="100012345678",
        principal_id="4611686018427387904:sess-1",
        arn="qcs::sts::uin/100012345678:assumed-role/octop-ops/sess-1",
        identity_type="CAMRole",
    )
    role_s2 = CallerIdentity(
        account_id="100012345678",
        user_id="100012345678",
        principal_id="4611686018427387904:sess-2",
        arn="qcs::sts::uin/100012345678:assumed-role/octop-ops/sess-2",
        identity_type="CAMRole",
    )

    assert root.sso_subject() == "uin:100012345678"
    assert sub_a.sso_subject() == "uin:100012345678:sub:100099990001"
    assert sub_b.sso_subject() == "uin:100012345678:sub:100099990002"
    assert sub_a.sso_subject() != sub_b.sso_subject()
    assert role_s1.sso_subject() == "uin:100012345678:role:octop-ops"
    assert role_s1.sso_subject() == role_s2.sso_subject()


def test_validate_role_arn_and_mask() -> None:
    arn = "qcs::cam::uin/100012345678:roleName/octop-cvm-claim"
    assert validate_role_arn(f"  {arn}  ") == arn
    with pytest.raises(CloudError):
        validate_role_arn("arn:aws:iam::123:role/foo")
    with pytest.raises(CloudError):
        validate_role_arn("")
    assert mask_secret_id("AKID1234567890abcd") == "AKID****abcd"
    assert mask_secret_id("short") == "sh****"


def test_presigned_identity_proof_never_exposes_secret_key() -> None:
    proof = build_presigned_caller_identity_proof(
        "AKIDexample123456",
        "super-secret-key-must-not-leak",
        "temp-sts-token",
    )
    serialized = json.dumps(proof)
    assert "super-secret-key-must-not-leak" not in serialized
    assert proof["url"] == "https://sts.tencentcloudapi.com/"
    assert proof["headers"]["X-TC-Action"] == "GetCallerIdentity"
    assert proof["headers"]["X-TC-Token"] == "temp-sts-token"
    assert proof["headers"]["Authorization"].startswith("TC3-HMAC-SHA256 ")


def test_cam_modes_and_refresh(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_sub = CallerIdentity(
        account_id="100012345678",
        user_id="100087654321",
        principal_id="100087654321",
        arn="qcs::cam::uin/100012345678:uin/100087654321",
        identity_type="CAMSubUser",
    )
    fake_role = CallerIdentity(
        account_id="100012345678",
        user_id="100012345678",
        principal_id="role-id:octop-session",
        arn="qcs::sts::uin/100012345678:assumed-role/octop-ops/octop-session",
        identity_type="CAMRole",
    )

    monkeypatch.setattr(
        cloud_auth,
        "verify_caller_identity",
        lambda sid, skey, tok="": fake_role if tok == "role-tok" else fake_sub,
    )
    assume_calls = 0

    def _fake_assume(*args, **kwargs):
        nonlocal assume_calls
        assume_calls += 1
        return {
            "secret_id": f"TMPID{assume_calls}",
            "secret_key": f"TMPKEY{assume_calls}",
            "token": "role-tok",
            "expires_at": time.time() + 3600,
            "role_arn": kwargs["role_arn"],
            "role_session_name": "octop-session",
            "duration_seconds": 3600,
        }

    monkeypatch.setattr(cloud_auth, "assume_role", _fake_assume)

    aksk = credential_from_cam(mode="cam_aksk", secret_id="AKID11112222", secret_key="SKEY")
    assert aksk.auth_mode == "cam_aksk"
    assert not aksk.has_expiry()
    assert aksk.is_valid()
    payload = status_payload_for(aksk)
    assert payload["authorized"] is True
    assert payload["expires_at"] is None
    assert payload["identity"]["account_id"] == "100012345678"

    with pytest.raises(CloudError):
        credential_from_cam(mode="cam_sts", secret_id="AKID1111", secret_key="SKEY", token="")

    role_cred = credential_from_cam(
        mode="cam_role",
        secret_id="BASEID11112222",
        secret_key="BASEKEY",
        role_arn="qcs::cam::uin/100012345678:roleName/octop-ops",
        duration_seconds=3600,
    )
    assert role_cred.auth_mode == "cam_role"
    assert role_cred.can_refresh() is True
    assert role_cred.secret_id == "TMPID1"

    refreshed = refresh_credential(role_cred)
    assert refreshed.secret_id == "TMPID2"
    assert assume_calls == 2


def test_shared_store_multi_replica_fernet_and_login_state(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from cryptography.fernet import Fernet

    pool = SqlitePool(tmp_path / "shared.db")
    run_migrations(pool)
    secrets = SecretRepo(pool)
    key_file = tmp_path / "shared-cloud.key"
    key_file.write_bytes(Fernet.generate_key())
    monkeypatch.setenv("OCTOP_CLOUD_KEY_FILE", str(key_file))

    # Replica A writes with its own root dir; Replica B has a completely separate
    # root dir (no local cloud.key) and decrypts via the mounted OCTOP_CLOUD_KEY_FILE.
    replica_a = CloudCredentialStore(tmp_path / "node-a", secrets)
    replica_b = CloudCredentialStore(tmp_path / "node-b", secrets)

    cred = CloudCredential(
        secret_id="AKIDreplica0001",
        secret_key="replica-secret",
        token="tok",
        expires_at=time.time() + 3600,
        auth_mode="cam_sts",
    )
    replica_a.save(11, cred)
    assert secrets.get("cloud.cred.11") is not None
    assert not (tmp_path / "node-a" / "secrets" / "cloud.key").exists()

    loaded = replica_b.load(11)
    assert loaded is not None
    assert loaded.secret_id == "AKIDreplica0001"
    assert loaded.auth_mode == "cam_sts"

    # Anonymous login states are single-use across replicas.
    state = replica_a.new_login_state()
    assert replica_b.consume_login_state(state) is True
    assert replica_b.consume_login_state(state) is False


def test_tccli_mirror_aksk_opt_in_and_secretid_import(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(cloud_auth.Path, "home", lambda: tmp_path)
    tccli_dir = tmp_path / ".tccli"
    tccli_dir.mkdir()

    aksk_default = CloudCredential(
        secret_id="AKIDlonglived",
        secret_key="long-secret",
        token="",
        expires_at=0.0,
        auth_mode="cam_aksk",
        mirror_tccli=False,
    )
    assert mirror_to_tccli(aksk_default, uid=5) == "skipped"
    assert not (tccli_dir / "octop-5.credential").exists()

    aksk_opt_in = CloudCredential(
        secret_id="AKIDlonglived",
        secret_key="long-secret",
        token="",
        expires_at=0.0,
        auth_mode="cam_aksk",
        mirror_tccli=True,
    )
    assert mirror_to_tccli(aksk_opt_in, uid=5) == "ok"
    cred_file = tccli_dir / "octop-5.credential"
    assert cred_file.is_file()

    imported = credential_from_tccli(cred_file)
    assert imported.auth_mode == "cam_aksk"
    assert imported.secret_id == "AKIDlonglived"

    assert remove_tccli_mirror(uid=5) is True
    assert not cred_file.exists()


def test_require_credential_refreshes_expired_role(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = CloudCredentialStore(tmp_path)
    expired_role = CloudCredential(
        secret_id="OLD_TMP",
        secret_key="OLD_KEY",
        token="OLD_TOK",
        expires_at=time.time() - 10,
        auth_mode="cam_role",
        role_arn="qcs::cam::uin/100012345678:roleName/octop-ops",
        base_secret_id="BASE_ID",
        base_secret_key="BASE_KEY",
        identity=CallerIdentity(
            account_id="100012345678",
            user_id="100012345678",
            principal_id="p",
            arn="qcs::sts::uin/100012345678:assumed-role/octop-ops/s",
            identity_type="CAMRole",
        ),
    )
    store.save(9, expired_role)
    monkeypatch.setattr(
        cloud_auth,
        "assume_role",
        lambda *a, **kw: {
            "secret_id": "NEW_TMP",
            "secret_key": "NEW_KEY",
            "token": "NEW_TOK",
            "expires_at": time.time() + 7200,
            "role_arn": expired_role.role_arn,
            "role_session_name": "octop-session",
            "duration_seconds": 7200,
        },
    )
    fresh = require_credential(store, 9)
    assert fresh.secret_id == "NEW_TMP"
    assert store.load(9) is not None
    assert store.load(9).secret_id == "NEW_TMP"  # type: ignore[union-attr]
    assert sts_cam.CAM_POLICY_HINTS["cvm"]["preset_policy"] == "QcloudCVMFullAccess"
