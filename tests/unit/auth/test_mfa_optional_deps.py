"""A broken optional py_webauthn stack must not stop the server from booting (issue #3379)."""

from __future__ import annotations

import importlib
import sys
from collections.abc import Iterator

import pytest

from octop.infra.auth.mfa import webauthn as webauthn_mod
from octop.infra.errors import ErrorCode, OctopError


@pytest.fixture()
def broken_passkey_stack() -> Iterator[object]:
    """Reload the passkey module as if ``import webauthn`` raised ImportError."""
    saved = {
        name: module
        for name, module in list(sys.modules.items())
        if name == "webauthn" or name.startswith("webauthn.")
    }
    for name in saved:
        del sys.modules[name]
    # CPython raises ImportError for a ``None`` entry in ``sys.modules``.
    sys.modules["webauthn"] = None  # type: ignore[assignment]
    try:
        yield importlib.reload(webauthn_mod)
    finally:
        sys.modules.pop("webauthn", None)
        sys.modules.update(saved)
        importlib.reload(webauthn_mod)


class _CountingRepo:
    def __init__(self) -> None:
        self.pruned = 0

    def prune_expired(self) -> None:
        self.pruned += 1

    def prune_expired_pending(self) -> None:
        self.pruned += 1


class _BootServices:
    def __init__(self) -> None:
        self.auth_challenge_repo = _CountingRepo()
        self.user_totp_repo = _CountingRepo()


def test_mfa_package_imports_without_passkey_stack(
    broken_passkey_stack: object,
) -> None:
    """server.py imports ``MfaService`` during boot; that must not need py_webauthn."""
    module = broken_passkey_stack
    assert getattr(module, "_PASSKEY_STACK_ERROR", None) is not None

    package = importlib.reload(importlib.import_module("octop.infra.auth.mfa"))
    services = _BootServices()
    package.MfaService(services).prune()  # type: ignore[arg-type]

    assert services.auth_challenge_repo.pruned == 1
    assert services.user_totp_repo.pruned == 1


def test_passkey_endpoint_reports_missing_dependency(
    broken_passkey_stack: object,
) -> None:
    module = broken_passkey_stack
    with pytest.raises(OctopError) as excinfo:
        module.passwordless_options(  # type: ignore[attr-defined]
            settings_repo=None, challenge_repo=None, origin="https://octop.example.com"
        )

    assert excinfo.value.code is ErrorCode.WEBAUTHN_LIB_UNAVAILABLE
    assert excinfo.value.status == 503


def test_passkey_module_recovers_when_dependency_returns() -> None:
    saved = {
        name: module
        for name, module in list(sys.modules.items())
        if name == "webauthn" or name.startswith("webauthn.")
    }
    for name in saved:
        del sys.modules[name]
    sys.modules["webauthn"] = None  # type: ignore[assignment]
    try:
        assert importlib.reload(webauthn_mod)._PASSKEY_STACK_ERROR is not None
    finally:
        sys.modules.pop("webauthn", None)
        sys.modules.update(saved)

    assert importlib.reload(webauthn_mod)._PASSKEY_STACK_ERROR is None


def test_passkey_unavailable_error_is_localized() -> None:
    err = OctopError(ErrorCode.WEBAUTHN_LIB_UNAVAILABLE, "passkey support is unavailable")

    assert err.status == 503
    envelope = err.to_envelope(locale="zh")
    assert envelope["error"]["code"] == "WEBAUTHN_LIB_UNAVAILABLE"
    assert "通行密钥" in envelope["error"]["message"]
    assert "py_webauthn" in OctopError.localized(ErrorCode.WEBAUTHN_LIB_UNAVAILABLE, "en").message
