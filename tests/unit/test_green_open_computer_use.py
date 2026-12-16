"""Tests for bundling the Open Computer Use runtime into green portable trees."""

from __future__ import annotations

import hashlib
import importlib.util
import io
import os
import tarfile
import zipfile
from pathlib import Path
from types import ModuleType

import pytest

_SCRIPT = Path(__file__).resolve().parents[2] / "desktop/portable/bundle_open_computer_use.py"


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("bundle_open_computer_use", _SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_every_portable_platform_is_pinned() -> None:
    bundle = _load()
    assert set(bundle.ASSETS) == {
        "darwin-arm64",
        "darwin-amd64",
        "linux-amd64",
        "linux-arm64",
        "windows-amd64",
        "windows-arm64",
    }
    for name, digest in bundle.ASSETS.values():
        assert bundle.OCU_VERSION in name
        assert len(digest) == 64 and int(digest, 16) >= 0


def test_windows_layout(tmp_path: Path) -> None:
    bundle = _load()
    archive = tmp_path / "ocu.zip"
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("open-computer-use.exe", b"MZ-fake")

    entry = bundle.install("windows-amd64", archive, tmp_path / "tools")

    assert entry == tmp_path / "tools" / "bin" / "open-computer-use.exe"
    assert entry.read_bytes() == b"MZ-fake"
    alias = (tmp_path / "tools" / "bin" / "ocu.cmd").read_bytes()
    assert alias == b'@"%~dp0open-computer-use.exe" %*\r\n'
    assert (tmp_path / "tools" / "open-computer-use.LICENSE").read_text().startswith("MIT License")


@pytest.mark.skipif(os.name != "posix", reason="POSIX exec bits")
def test_linux_layout(tmp_path: Path) -> None:
    bundle = _load()
    archive = tmp_path / "ocu.tar.gz"
    payload = b"\x7fELF-fake"
    with tarfile.open(archive, "w:gz") as tf:
        info = tarfile.TarInfo("open-computer-use")
        info.size = len(payload)
        tf.addfile(info, io.BytesIO(payload))

    entry = bundle.install("linux-arm64", archive, tmp_path / "tools")

    assert entry.read_bytes() == payload
    assert os.access(entry, os.X_OK)
    assert os.access(tmp_path / "tools" / "bin" / "ocu", os.X_OK)


def test_fetch_uses_verified_cache_and_rejects_stale_offline(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    bundle = _load()
    cached = tmp_path / "asset.zip"
    cached.write_bytes(b"payload")
    digest = hashlib.sha256(b"payload").hexdigest()
    monkeypatch.setenv("OCTOP_GREEN_OFFLINE", "1")

    assert bundle.fetch("asset.zip", digest, tmp_path) == cached
    with pytest.raises(SystemExit, match="missing or stale"):
        bundle.fetch("asset.zip", "0" * 64, tmp_path)


def test_script_output_encodes_on_windows_console() -> None:
    # Windows runners print through cp1252; a non-ASCII character in the
    # script's output crashed the windows-* desktop package jobs.
    _SCRIPT.read_text(encoding="utf-8").encode("cp1252")
