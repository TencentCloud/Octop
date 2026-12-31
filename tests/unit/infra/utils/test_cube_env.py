"""Tests for CubeSandbox environment detect / ensure helpers."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from octop.infra.utils import cube_env as cube_mod
from octop.infra.utils.cube_env import cube_status, default_ssl_cert_file, install_script


def test_install_script_includes_one_click_and_template() -> None:
    script = install_script(status="missing")
    assert "online-install.sh" in script
    assert "cubemastercli tpl create-from-image" in script
    assert "E2B_API_URL" in script
    assert "SSL_CERT_FILE" in script


def test_default_ssl_cert_file_is_readable_or_empty() -> None:
    path = default_ssl_cert_file()
    if not path:
        assert path == ""
        return
    cert = Path(path)
    assert cert.is_file()
    assert os.access(cert, os.R_OK)


def test_status_ready(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cube_mod, "_platform_key", lambda: "linux")
    monkeypatch.setattr(cube_mod, "_cli_present", lambda: True)
    monkeypatch.setattr(cube_mod, "_kvm_ready", lambda: True)
    monkeypatch.setattr(cube_mod, "_api_ok", lambda api_url="http://127.0.0.1:3000": True)
    result = cube_status(attempt_install=False)
    assert result["status"] == "ready"
    assert result["api"] is True
    assert "install_script" in result
    assert "agent_prompt" in result
    assert result["docs_url"].startswith("https://cubesandbox.com/")


def test_status_kvm_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cube_mod, "_platform_key", lambda: "linux")
    monkeypatch.setattr(cube_mod, "_cli_present", lambda: False)
    monkeypatch.setattr(cube_mod, "_kvm_ready", lambda: False)
    monkeypatch.setattr(cube_mod, "_api_ok", lambda api_url="http://127.0.0.1:3000": False)
    result = cube_status(attempt_install=False)
    assert result["status"] == "kvm_missing"
    assert "PVM" in result["agent_prompt"]
    assert result["can_auto_install"] is False
