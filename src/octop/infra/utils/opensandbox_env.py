"""Detect OpenSandbox and return install guidance for the admin drawer.

Mirrors :mod:`octop.infra.utils.cube_env`: never raise for a missing service;
return status plus install script / agent prompt. Auto-install needs Docker
and ``uv`` / ``uvx``; otherwise the drawer shows the official commands.
"""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

_PROBE_TIMEOUT_SEC = 3
_INSTALL_TIMEOUT_SEC = 180
_START_WAIT_SEC = 20
_DOCS_URL = "https://github.com/opensandbox-group/OpenSandbox/blob/main/docs/getting-started/installation.md"
_HOME_URL = "https://open-sandbox.ai"
_DEFAULT_DOMAIN = "localhost:8080"
_DEFAULT_HEALTH = "http://127.0.0.1:8080/health"
_SERVER_VERSION = "1.3.1"


def _platform_key() -> str:
    if sys.platform.startswith("linux"):
        return "linux"
    if sys.platform == "darwin":
        return "darwin"
    if sys.platform.startswith("win"):
        return "win32"
    return sys.platform


def _docker_ok() -> bool:
    docker = shutil.which("docker")
    if docker is None:
        return False
    try:
        result = subprocess.run(
            [docker, "info"],
            check=False,
            capture_output=True,
            timeout=8,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def _uvx() -> str | None:
    return shutil.which("uvx") or shutil.which("uv")


def _server_cli() -> str | None:
    return shutil.which("opensandbox-server")


def _health_ok(url: str = _DEFAULT_HEALTH) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=_PROBE_TIMEOUT_SEC) as response:
            return 200 <= int(response.status) < 300
    except urllib.error.HTTPError as exc:
        return 200 <= int(exc.code) < 300
    except (OSError, urllib.error.URLError, TimeoutError, ValueError):
        return False


def install_script(*, status: str = "missing") -> str:
    if status in {"ready", "installed"}:
        return f"# OpenSandbox server is reachable.\ncurl -sS {_DEFAULT_HEALTH}\n"
    if status == "docker_missing":
        return (
            "# OpenSandbox local runtime needs Docker first.\n"
            "# https://docs.docker.com/engine/install/\n"
            "docker version\n"
        )
    return (
        "# Install and start the OpenSandbox lifecycle server.\n"
        f"# {_DOCS_URL}\n"
        f"uvx opensandbox-server@{_SERVER_VERSION} init-config ~/.sandbox.toml --example docker\n"
        "\n"
        "# Local demo without an API key. For shared hosts, set server.api_key instead.\n"
        f"OPENSANDBOX_INSECURE_SERVER=YES uvx opensandbox-server@{_SERVER_VERSION}\n"
        "\n"
        f"curl -sS {_DEFAULT_HEALTH}\n"
        "\n"
        "# Point Octop at the local server:\n"
        f"# domain = {_DEFAULT_DOMAIN}\n"
        "# protocol = http\n"
    )


def agent_prompt(*, status: str = "missing") -> str:
    if status in {"ready", "installed"}:
        return (
            "本机 OpenSandbox 服务已可访问。请帮我确认 "
            f"`curl -sS {_DEFAULT_HEALTH}` 返回 healthy，"
            f"并把域名 `{_DEFAULT_DOMAIN}`、协议 http 填回 Octop 的 OpenSandbox 配置。"
        )
    if status == "docker_missing":
        return (
            "请帮我先在这台机器上安装并启动 Docker，再部署 OpenSandbox。"
            f"文档：{_DOCS_URL}。"
            "Docker 就绪后，用 uvx 安装 opensandbox-server，生成 docker 示例配置并启动服务，"
            f"确认 `{_DEFAULT_HEALTH}` 可访问后，把域名和 API Key 填回 Octop。"
        )
    return (
        "请帮我按 OpenSandbox 官方安装文档部署本机沙箱服务，并接到 Octop。"
        f"主页：{_HOME_URL}。文档：{_DOCS_URL}。"
        "步骤：确认 Docker 可用；安装 uv；"
        f"执行 `uvx opensandbox-server@{_SERVER_VERSION} init-config ~/.sandbox.toml --example docker`；"
        "启动服务并确认健康检查通过；"
        f"把域名 `{_DEFAULT_DOMAIN}`、协议和 API Key 填回 Octop 存储后端。"
        "共享环境请配置 server.api_key，不要把密钥写进命令历史。"
    )


def _try_auto_install() -> tuple[bool, str]:
    if not _docker_ok():
        return False, "docker_missing"
    uvx = _uvx()
    server = _server_cli()
    if uvx is None and server is None:
        return False, "uv_missing"
    config_path = Path.home() / ".sandbox.toml"
    init_argv: list[str]
    start_argv: list[str]
    if server is not None:
        init_argv = [server, "init-config", str(config_path), "--example", "docker"]
        start_argv = [server]
    elif uvx is not None and Path(uvx).name == "uvx":
        init_argv = [
            uvx,
            f"opensandbox-server@{_SERVER_VERSION}",
            "init-config",
            str(config_path),
            "--example",
            "docker",
        ]
        start_argv = [uvx, f"opensandbox-server@{_SERVER_VERSION}"]
    else:
        init_argv = [
            uvx or "uv",
            "tool",
            "run",
            f"opensandbox-server@{_SERVER_VERSION}",
            "init-config",
            str(config_path),
            "--example",
            "docker",
        ]
        start_argv = [uvx or "uv", "tool", "run", f"opensandbox-server@{_SERVER_VERSION}"]
    try:
        if not config_path.is_file():
            init = subprocess.run(
                init_argv,
                check=False,
                capture_output=True,
                text=True,
                timeout=_INSTALL_TIMEOUT_SEC,
            )
            if init.returncode != 0:
                logger.warning("OpenSandbox init-config failed: %s", (init.stderr or "")[:500])
                return False, "install_failed"
        env = os.environ.copy()
        env["OPENSANDBOX_INSECURE_SERVER"] = "YES"
        log_path = Path.home() / ".opensandbox-server.log"
        log_file = log_path.open("ab")
        subprocess.Popen(  # noqa: S603
            start_argv,
            stdout=log_file,
            stderr=subprocess.STDOUT,
            env=env,
            start_new_session=True,
        )
    except subprocess.TimeoutExpired:
        logger.warning("OpenSandbox install timed out")
        return False, "install_timeout"
    except OSError as exc:
        logger.warning("OpenSandbox install failed to start: %s", exc)
        return False, "install_failed"
    deadline = time.monotonic() + _START_WAIT_SEC
    while time.monotonic() < deadline:
        if _health_ok():
            return True, "started"
        time.sleep(0.5)
    return False, "api_unreachable"


def opensandbox_status(*, attempt_install: bool = False) -> dict[str, Any]:
    """Return OpenSandbox environment status (+ optional best-effort start)."""
    plat = _platform_key()
    docker = _docker_ok()
    cli = bool(_server_cli() or _uvx())
    api = _health_ok()

    if api:
        status = "ready"
        reason = "already_present"
        detail = ""
    elif not docker:
        status = "docker_missing"
        reason = "docker_missing"
        detail = "OpenSandbox local runtime needs a running Docker daemon"
    elif not attempt_install:
        status = "missing"
        reason = "not_installed"
        detail = "OpenSandbox health check failed on http://127.0.0.1:8080/health"
    else:
        ok, install_reason = _try_auto_install()
        api = _health_ok()
        cli = bool(_server_cli() or _uvx())
        if ok and api:
            status = "installed"
            reason = "install_ok"
            detail = f"started via {install_reason}"
        else:
            status = "degraded"
            reason = install_reason
            detail = f"could not auto-start OpenSandbox ({install_reason})"

    can_auto = docker and cli and status not in {"ready", "installed"}
    return {
        "platform": plat,
        "cli": cli,
        "docker": docker,
        "api": api,
        "docs_url": _DOCS_URL,
        "home_url": _HOME_URL,
        "install_script": install_script(status=status),
        "agent_prompt": agent_prompt(status=status),
        "can_auto_install": can_auto,
        "default_domain": _DEFAULT_DOMAIN,
        "default_protocol": "http",
        "status": status,
        "reason": reason,
        "detail": detail,
    }


def ensure_opensandbox() -> dict[str, Any]:
    """Best-effort ensure the local OpenSandbox server is usable."""
    return opensandbox_status(attempt_install=True)


__all__ = [
    "agent_prompt",
    "ensure_opensandbox",
    "install_script",
    "opensandbox_status",
]
