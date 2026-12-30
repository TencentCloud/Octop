"""On-demand install and lifecycle checks for the optional OpenSandbox SDK."""

from __future__ import annotations

import asyncio
import importlib.util
import logging

from octop_harness.backends.opensandbox_sandbox import OpenSandbox

from octop.infra.utils.runtime_packages import PackageInstallSpec, install_packages

_OPENSANDBOX_SPEC = PackageInstallSpec(packages=("opensandbox>=0.1.16,<0.2",))
logger = logging.getLogger(__name__)


async def opensandbox_expired(backend: OpenSandbox) -> bool:
    """Check the sandbox ID with the control plane, not the old proxy port."""
    # The harness owns the SDK client. Closing its backend destroys the sandbox,
    # so a temporary network failure alone must never trigger replacement.
    try:
        info = await asyncio.wait_for(asyncio.to_thread(backend._sandbox.get_info), timeout=2)
    except Exception as exc:
        if getattr(exc, "status_code", None) in (404, 410):
            return True
        logger.debug("Could not check OpenSandbox %s", backend.id, exc_info=True)
        return False
    return info.status.state in {"Stopping", "Stopped", "Terminated", "Failed", "Expired"}


def opensandbox_sdk_available() -> bool:
    return importlib.util.find_spec("opensandbox") is not None


def ensure_opensandbox_deps(*, allow_install: bool = True) -> str:
    """Ensure the OpenSandbox SDK can be imported.

    Admin enable / probe / agent start pass ``allow_install=True``. Returns
    ``\"ready\"`` or ``\"installed\"``. Also installs filesystem helpers when the
    pinned harness build does not provide them.
    """
    from octop.infra.backend.opensandbox_mkdir import install_opensandbox_fs

    install_opensandbox_fs()
    if opensandbox_sdk_available():
        return "ready"
    if not allow_install:
        raise RuntimeError(
            "OpenSandbox SDK is not installed. Enable this backend to install it automatically."
        )
    outcome = install_packages(
        _OPENSANDBOX_SPEC,
        is_satisfied=opensandbox_sdk_available,
        import_modules=("opensandbox",),
    )
    if not opensandbox_sdk_available():
        raise RuntimeError(
            "OpenSandbox SDK was installed but could not be loaded. Restart the server and try again."
        )
    return outcome
