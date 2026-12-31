"""Detect CubeSandbox and return install guidance for the admin drawer.

Mirrors :mod:`octop.infra.utils.docker_env`: never raise for a missing service;
return status plus install script / agent prompt. Full Cube install needs KVM,
root, and often a reboot, so auto-install only runs the official one-click
script when those host conditions are already met.
"""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

_PROBE_TIMEOUT_SEC = 3
_INSTALL_TIMEOUT_SEC = 900
_DOCS_URL = "https://cubesandbox.com/zh/guide/quickstart"
_ONE_CLICK = (
    "curl -sL https://cnb.cool/CubeSandbox/CubeSandbox/-/git/raw/master/"
    "deploy/one-click/online-install.sh | CUBE_PVM_ENABLE=1 MIRROR=cn bash"
)
_TEMPLATE_CMD = (
    "cubemastercli tpl create-from-image \\\n"
    "  --image cube-sandbox-cn.tencentcloudcr.com/cube-sandbox/sandbox-code:latest \\\n"
    "  --writable-layer-size 1G \\\n"
    "  --expose-port 49999 \\\n"
    "  --expose-port 49983 \\\n"
    "  --probe 49999"
)
_DEFAULT_API_URL = "http://127.0.0.1:3000"


def _platform_key() -> str:
    if sys.platform.startswith("linux"):
        return "linux"
    if sys.platform == "darwin":
        return "darwin"
    if sys.platform.startswith("win"):
        return "win32"
    return sys.platform


def default_ssl_cert_file() -> str:
    """Return a readable mkcert CA path, or empty when none is usable."""
    candidates = [
        Path("/root/.local/share/mkcert/rootCA.pem"),
        Path.home() / ".local/share/mkcert/rootCA.pem",
    ]
    for path in candidates:
        try:
            if path.is_file() and os.access(path, os.R_OK):
                return str(path)
        except OSError:
            continue
    return ""


def _kvm_ready() -> bool:
    kvm = Path("/dev/kvm")
    try:
        return kvm.exists()
    except OSError:
        return False


def _cli_present() -> bool:
    return shutil.which("cubemastercli") is not None


def _api_ok(api_url: str = _DEFAULT_API_URL) -> bool:
    url = api_url.rstrip("/") + "/"
    try:
        with urllib.request.urlopen(url, timeout=_PROBE_TIMEOUT_SEC) as response:
            return 200 <= int(response.status) < 500
    except urllib.error.HTTPError as exc:
        return 400 <= int(exc.code) < 500
    except (OSError, urllib.error.URLError, TimeoutError, ValueError):
        return False


def _can_install_without_password() -> bool:
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        return True
    sudo = shutil.which("sudo")
    if sudo is None:
        return False
    try:
        result = subprocess.run(
            [sudo, "-n", "true"],
            check=False,
            capture_output=True,
            timeout=5,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def install_script(*, status: str = "missing") -> str:
    if status in {"ready", "installed"}:
        return (
            "# CubeSandbox API is reachable.\n"
            f"curl -sS {_DEFAULT_API_URL}/\n"
            "cubemastercli tpl list\n"
        )
    if status == "kvm_missing":
        return (
            "# CubeSandbox needs KVM. On a cloud VM, install the PVM host kernel first:\n"
            f"# {_DOCS_URL}\n"
            "uname -r\n"
            "ls -l /dev/kvm\n"
        )
    return (
        "# Run as root on a Linux host with KVM. See:\n"
        f"# {_DOCS_URL}\n"
        f"{_ONE_CLICK}\n"
        "\n"
        "# After install, create a READY template and copy template_id:\n"
        f"{_TEMPLATE_CMD}\n"
        "cubemastercli tpl watch --job-id <job_id>\n"
        "\n"
        "# Point Octop at the local Cube API:\n"
        f"export E2B_API_URL={_DEFAULT_API_URL}\n"
        'export E2B_API_KEY="e2b_000000"\n'
        'export CUBE_TEMPLATE_ID="<template_id>"\n'
        + (
            f'export SSL_CERT_FILE="{default_ssl_cert_file()}"\n'
            if default_ssl_cert_file()
            else "# Optional: export SSL_CERT_FILE=/path/to/mkcert/rootCA.pem\n"
        )
    )


def agent_prompt(*, status: str = "missing") -> str:
    docs = _DOCS_URL
    if status in {"ready", "installed"}:
        return (
            "本机 CubeSandbox API 已可访问。请帮我确认 "
            f"`curl -sS {_DEFAULT_API_URL}/` 成功，并用 `cubemastercli tpl list` "
            "找出状态为 READY 的模板 ID，填回 Octop 的 CubeSandbox 配置。"
        )
    if status == "kvm_missing":
        return (
            "请帮我在这台 Linux 机器上准备 CubeSandbox 所需的 KVM。"
            f"当前没有 /dev/kvm。请按 {docs} 安装 PVM 宿主机内核并重启，"
            "确认 `ls /dev/kvm` 存在后，再执行官方 one-click 安装、制作模板，"
            "并把 API URL、API Key、模板 ID 和 SSL_CERT_FILE 填回 Octop。"
            "需要 sudo 密码时请提示我手动输入。"
        )
    return (
        "请帮我按 CubeSandbox 快速开始部署本机沙箱，并接到 Octop。"
        f"文档：{docs}。"
        "步骤：确认 Linux + KVM + root；执行官方 one-click 安装；"
        "用 cubemastercli 制作 sandbox-code 模板并等到 READY；"
        f"确认 API `{_DEFAULT_API_URL}` 可访问；"
        "把 E2B_API_URL、E2B_API_KEY、模板 ID、mkcert 的 SSL_CERT_FILE 填回 Octop 存储后端。"
        "需要 sudo 密码或重启时请提示我，不要把密钥写进命令历史。"
    )


def _try_auto_install() -> tuple[bool, str]:
    if _platform_key() != "linux":
        return False, "manual_install_required"
    if not _kvm_ready():
        return False, "kvm_missing"
    if not _can_install_without_password():
        return False, "no_privilege"
    use_sudo = not (hasattr(os, "geteuid") and os.geteuid() == 0)
    argv: list[str]
    if use_sudo:
        sudo = shutil.which("sudo")
        if sudo is None:
            return False, "no_privilege"
        argv = [sudo, "-n", "bash", "-lc", _ONE_CLICK]
    else:
        argv = ["bash", "-lc", _ONE_CLICK]
    try:
        result = subprocess.run(
            argv,
            check=False,
            capture_output=True,
            text=True,
            timeout=_INSTALL_TIMEOUT_SEC,
        )
    except subprocess.TimeoutExpired:
        logger.warning("CubeSandbox install timed out")
        return False, "install_timeout"
    except OSError as exc:
        logger.warning("CubeSandbox install failed to start: %s", exc)
        return False, "install_failed"
    if result.returncode != 0:
        stderr = (result.stderr or "").strip()
        logger.warning(
            "CubeSandbox install exited %s: %s",
            result.returncode,
            stderr[:500] if stderr else "(no stderr)",
        )
        return False, "install_failed"
    return True, "one_click"


def cube_status(*, attempt_install: bool = False) -> dict[str, Any]:
    """Return CubeSandbox environment status (+ optional best-effort install)."""
    plat = _platform_key()
    cli = _cli_present()
    kvm = _kvm_ready() if plat == "linux" else False
    api = _api_ok()
    ssl_cert_file = default_ssl_cert_file()

    if api:
        status = "ready"
        reason = "already_present"
        detail = ""
    elif plat != "linux":
        status = "skipped"
        reason = "manual_install_required"
        detail = f"CubeSandbox install is Linux-only; see {_DOCS_URL}"
    elif not kvm:
        status = "kvm_missing"
        reason = "kvm_missing"
        detail = "CubeSandbox needs /dev/kvm (install the PVM host kernel on cloud VMs)"
    elif not attempt_install:
        status = "missing"
        reason = "not_installed"
        detail = "CubeSandbox API is not reachable on http://127.0.0.1:3000"
    else:
        ok, install_reason = _try_auto_install()
        cli = _cli_present()
        api = _api_ok()
        if ok and api:
            status = "installed"
            reason = "install_ok"
            detail = f"installed via {install_reason}"
        elif not ok:
            status = "degraded" if install_reason != "kvm_missing" else "kvm_missing"
            reason = install_reason
            detail = f"could not auto-install CubeSandbox ({install_reason})"
        else:
            status = "degraded"
            reason = "api_unreachable"
            detail = "install finished but Cube API is still unreachable; a reboot may be required"

    can_auto = (
        plat == "linux"
        and kvm
        and _can_install_without_password()
        and status not in {"ready", "installed"}
    )
    return {
        "platform": plat,
        "cli": cli,
        "kvm": kvm,
        "api": api,
        "docs_url": _DOCS_URL,
        "install_script": install_script(status=status),
        "agent_prompt": agent_prompt(status=status),
        "can_auto_install": can_auto,
        "default_api_url": _DEFAULT_API_URL,
        "default_api_key": "e2b_000000",
        "default_ssl_cert_file": ssl_cert_file,
        "status": status,
        "reason": reason,
        "detail": detail,
    }


def ensure_cube() -> dict[str, Any]:
    """Best-effort ensure CubeSandbox is usable (detect + optional Linux install)."""
    return cube_status(attempt_install=True)


__all__ = [
    "agent_prompt",
    "cube_status",
    "default_ssl_cert_file",
    "ensure_cube",
    "install_script",
]
