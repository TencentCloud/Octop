"""On-demand install of the ``e2b`` SDK for E2B-compatible sandboxes."""

from __future__ import annotations

import importlib.util

from octop.infra.utils.runtime_packages import PackageInstallSpec, install_packages

_E2B_COMPAT_SPEC = PackageInstallSpec(packages=("e2b>=2.64,<3",))


def e2b_sdk_available() -> bool:
    return importlib.util.find_spec("e2b") is not None


def ensure_e2b_compat_deps(*, allow_install: bool = True) -> str:
    """Ensure the ``e2b`` SDK can be imported.

    Admin create / enable / probe / agent start pass ``allow_install=True``.
    Returns ``"ready"`` or ``"installed"``.
    """
    if e2b_sdk_available():
        return "ready"
    if not allow_install:
        raise RuntimeError(
            "E2B SDK is not installed. Enable or probe this backend to install it automatically."
        )
    outcome = install_packages(
        _E2B_COMPAT_SPEC,
        is_satisfied=e2b_sdk_available,
        import_modules=("e2b",),
    )
    if not e2b_sdk_available():
        raise RuntimeError(
            "E2B SDK was installed but could not be loaded. Restart the server and try again."
        )
    return outcome
