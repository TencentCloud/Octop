"""Tests for OpenSandbox environment detect / ensure helpers."""

from __future__ import annotations

import pytest

from octop.infra.utils import opensandbox_env as osb_mod
from octop.infra.utils.opensandbox_env import install_script, opensandbox_status


def test_install_script_includes_server_and_health() -> None:
    script = install_script(status="missing")
    assert "opensandbox-server" in script
    assert "127.0.0.1:8080/health" in script
    assert "localhost:8080" in script


def test_status_ready(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(osb_mod, "_platform_key", lambda: "linux")
    monkeypatch.setattr(osb_mod, "_docker_ok", lambda: True)
    monkeypatch.setattr(osb_mod, "_uvx", lambda: "/usr/bin/uvx")
    monkeypatch.setattr(osb_mod, "_server_cli", lambda: None)
    monkeypatch.setattr(osb_mod, "_health_ok", lambda url="http://127.0.0.1:8080/health": True)
    result = opensandbox_status(attempt_install=False)
    assert result["status"] == "ready"
    assert result["api"] is True
    assert result["default_domain"] == "localhost:8080"


def test_status_docker_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(osb_mod, "_docker_ok", lambda: False)
    monkeypatch.setattr(osb_mod, "_health_ok", lambda url="http://127.0.0.1:8080/health": False)
    result = opensandbox_status(attempt_install=False)
    assert result["status"] == "docker_missing"
    assert result["can_auto_install"] is False
