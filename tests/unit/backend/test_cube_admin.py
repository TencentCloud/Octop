"""Tests for CubeSandbox admin template listing and CA file browsing."""

from __future__ import annotations

import json
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.error import HTTPError

import pytest

from octop.infra.backend import cube_admin as cube_admin_mod
from octop.infra.backend.cube_admin import (
    cube_cert_start_path,
    list_cube_cert_entries,
    list_cube_templates,
)


class _FakeResponse:
    def __init__(self, payload: Any, status: int = 200) -> None:
        self.status = status
        self._payload = payload

    def read(self) -> bytes:
        if isinstance(self._payload, bytes):
            return self._payload
        return json.dumps(self._payload).encode("utf-8")

    def __enter__(self) -> _FakeResponse:
        return self

    def __exit__(self, *args: object) -> None:
        return None


def test_list_cube_cert_entries_shows_hidden_dirs_and_cert_files(tmp_path: Path) -> None:
    hidden = tmp_path / ".local" / "share" / "mkcert"
    hidden.mkdir(parents=True)
    cert = hidden / "rootCA.pem"
    cert.write_text("-----BEGIN CERTIFICATE-----\n", encoding="utf-8")
    (tmp_path / "notes.txt").write_text("skip", encoding="utf-8")
    (tmp_path / "visible").mkdir()

    listing = list_cube_cert_entries(str(tmp_path))
    dir_names = {item["name"] for item in listing["dirs"]}
    assert ".local" in dir_names
    assert "visible" in dir_names
    nested = list_cube_cert_entries(str(hidden))
    assert [item["name"] for item in nested["files"]] == ["rootCA.pem"]
    assert nested["files"][0]["path"] == cert.resolve().as_posix()


def test_list_cube_cert_entries_climbs_when_path_is_missing(tmp_path: Path) -> None:
    missing = tmp_path / ".local" / "share" / "mkcert" / "rootCA.pem"
    listing = list_cube_cert_entries(str(missing))
    assert listing["path"] == tmp_path.resolve().as_posix()


def test_list_cube_cert_entries_opens_parent_when_given_a_file(tmp_path: Path) -> None:
    cert = tmp_path / "rootCA.pem"
    cert.write_text("pem", encoding="utf-8")
    listing = list_cube_cert_entries(str(cert))
    assert listing["path"] == tmp_path.resolve().as_posix()
    assert listing["files"][0]["name"] == "rootCA.pem"


@pytest.mark.skipif(__import__("os").name != "posix", reason="POSIX kernel mounts")
def test_list_cube_cert_entries_rejects_proc() -> None:
    with pytest.raises(ValueError, match="not allowed"):
        list_cube_cert_entries("/proc")


def test_cube_cert_start_path_prefers_existing_file_parent(tmp_path: Path) -> None:
    cert = tmp_path / "ca.crt"
    cert.write_text("pem", encoding="utf-8")
    assert cube_cert_start_path(str(cert)) == tmp_path.resolve().as_posix()


def test_list_cube_templates_normalizes_ready_rows(monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict[str, Any] = {}

    def fake_urlopen(request: Any, timeout: float = 0) -> _FakeResponse:
        captured["url"] = request.full_url
        captured["key"] = request.get_header("X-api-key")
        captured["timeout"] = timeout
        return _FakeResponse(
            [
                {
                    "templateID": "tpl-ready",
                    "aliases": ["sandbox-code"],
                    "status": "READY",
                    "imageInfo": "sandbox-code:latest",
                },
                {"templateID": "snap-abc", "status": "READY"},
                {"template_id": "tpl-building", "status": "BUILDING"},
            ]
        )

    monkeypatch.setattr(cube_admin_mod.urllib.request, "urlopen", fake_urlopen)
    result = list_cube_templates(api_url="http://127.0.0.1:3000/", api_key="e2b_000000")
    assert result["ok"] is True
    assert captured["url"] == "http://127.0.0.1:3000/templates"
    assert captured["key"] == "e2b_000000"
    ids = [row["template_id"] for row in result["templates"]]
    assert ids == ["tpl-ready", "tpl-building"]
    assert result["templates"][0]["name"] == "sandbox-code"


def test_list_cube_templates_rejects_non_http_url() -> None:
    result = list_cube_templates(api_url="file:///tmp/cube", api_key="k")
    assert result["ok"] is False
    assert result["templates"] == []


def test_list_cube_templates_http_error(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_urlopen(request: Any, timeout: float = 0) -> _FakeResponse:
        raise HTTPError(
            request.full_url,
            401,
            "unauthorized",
            hdrs=None,  # type: ignore[arg-type]
            fp=BytesIO(b'{"message":"bad key"}'),
        )

    monkeypatch.setattr(cube_admin_mod.urllib.request, "urlopen", fake_urlopen)
    result = list_cube_templates(api_url="http://127.0.0.1:3000", api_key="bad")
    assert result["ok"] is False
    assert result["detail"] == "bad key"
