"""Tailscale binary download: version lookup, checksum check, extraction, cache."""

from __future__ import annotations

import hashlib
import io
import json
import tarfile
from pathlib import Path

import pytest

from octop.infra.errors import ErrorCode, OctopError
from octop.infra.tailscale import download
from octop.infra.tailscale.paths import TailscalePaths
from octop.infra.utils.paths import PathLayout

VERSION = "1.80.0"
TARBALL_URL = f"https://dl.tailscale.com/stable/tailscale_{VERSION}_arm64.tgz"


def _tarball(members: dict[str, bytes]) -> bytes:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
        for name, payload in members.items():
            info = tarfile.TarInfo(name)
            info.size = len(payload)
            info.mode = 0o755
            archive.addfile(info, io.BytesIO(payload))
    return buffer.getvalue()


RELEASE = _tarball(
    {
        f"tailscale_{VERSION}_arm64/tailscale": b"cli-binary",
        f"tailscale_{VERSION}_arm64/tailscaled": b"daemon-binary",
        f"tailscale_{VERSION}_arm64/systemd/tailscaled.service": b"[Unit]\n",
    }
)


class FakeCdn:
    """Serves the stable index, a checksum and a tarball; records every URL fetched."""

    def __init__(
        self,
        tarball: bytes = RELEASE,
        *,
        checksum: bytes | None = None,
        index: bytes | None = None,
    ) -> None:
        self.tarball = tarball
        digest = hashlib.sha256(tarball).hexdigest()
        self.checksum = f"{digest}  tailscale.tgz\n".encode() if checksum is None else checksum
        self.index = json.dumps({"TarballsVersion": VERSION}).encode() if index is None else index
        self.urls: list[str] = []

    def get(self, url: str, *, timeout: float = 60.0) -> bytes:
        del timeout
        self.urls.append(url)
        if url == download._STABLE_JSON:
            return self.index
        if url.endswith(".sha256"):
            return self.checksum
        return self.tarball


@pytest.fixture
def paths(tmp_path: Path) -> TailscalePaths:
    return TailscalePaths.from_layout(PathLayout(tmp_path))


@pytest.fixture(autouse=True)
def _arm64_linux(monkeypatch: pytest.MonkeyPatch) -> None:
    """Fix the target so the same assertions hold on every CI platform."""
    monkeypatch.setattr(download, "linux_arch", lambda: "arm64")
    monkeypatch.delenv("OCTOP_TAILSCALE_VERSION", raising=False)


def _serve(monkeypatch: pytest.MonkeyPatch, cdn: FakeCdn) -> FakeCdn:
    monkeypatch.setattr(download, "_http_get", cdn.get)
    return cdn


def test_download_verifies_checksum_and_installs_both_binaries(
    paths: TailscalePaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    cdn = _serve(monkeypatch, FakeCdn())

    result = download.ensure_binaries(paths)

    assert result == {
        "version": VERSION,
        "arch": "arm64",
        "sha256": hashlib.sha256(RELEASE).hexdigest(),
        "downloaded": True,
    }
    assert paths.tailscale.read_bytes() == b"cli-binary"
    assert paths.tailscaled.read_bytes() == b"daemon-binary"
    assert download.binaries_ready(paths, version=VERSION) is True
    assert cdn.urls == [download._STABLE_JSON, f"{TARBALL_URL}.sha256", TARBALL_URL]
    # Only the two binaries are kept; no temp files are left next to them.
    assert sorted(child.name for child in paths.bin_dir.iterdir()) == [
        "tailscale",
        "tailscaled",
        "version.json",
    ]


def test_matching_cached_version_is_not_downloaded_again(
    paths: TailscalePaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    cdn = _serve(monkeypatch, FakeCdn())
    download.ensure_binaries(paths)
    cdn.urls.clear()

    result = download.ensure_binaries(paths)

    assert result["downloaded"] is False
    assert result["sha256"] == hashlib.sha256(RELEASE).hexdigest()
    assert cdn.urls == [download._STABLE_JSON]


def test_checksum_mismatch_is_rejected_and_nothing_is_installed(
    paths: TailscalePaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    _serve(monkeypatch, FakeCdn(checksum=b"0" * 64 + b"\n"))

    with pytest.raises(OctopError) as raised:
        download.ensure_binaries(paths)

    assert raised.value.code is ErrorCode.TAILSCALE_DOWNLOAD_FAILED
    assert not paths.tailscale.exists()
    assert not paths.tailscaled.exists()
    assert download.binaries_ready(paths) is False


@pytest.mark.parametrize("payload", [b"", b"\n", b"not-a-digest\n", b"\xff\xfe\n"])
def test_unusable_checksum_payload_is_rejected_before_the_download(
    payload: bytes, paths: TailscalePaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    cdn = _serve(monkeypatch, FakeCdn(checksum=payload))

    with pytest.raises(OctopError) as raised:
        download.ensure_binaries(paths)

    assert raised.value.code is ErrorCode.TAILSCALE_DOWNLOAD_FAILED
    assert TARBALL_URL not in cdn.urls


def test_tarball_without_the_binaries_is_rejected(
    paths: TailscalePaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    _serve(monkeypatch, FakeCdn(_tarball({"tailscale_1.80.0_arm64/README": b"hi"})))

    with pytest.raises(OctopError) as raised:
        download.ensure_binaries(paths)

    assert raised.value.code is ErrorCode.TAILSCALE_DOWNLOAD_FAILED
    assert download.binaries_ready(paths) is False


def test_member_paths_cannot_escape_the_bin_directory(
    tmp_path: Path, paths: TailscalePaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    hostile = _tarball(
        {
            "../../escaped/tailscale": b"cli-binary",
            "../../escaped/tailscaled": b"daemon-binary",
        }
    )
    _serve(monkeypatch, FakeCdn(hostile))

    download.ensure_binaries(paths)

    assert paths.tailscale.read_bytes() == b"cli-binary"
    assert paths.tailscaled.read_bytes() == b"daemon-binary"
    assert not (tmp_path / "escaped").exists()
    assert not (tmp_path.parent / "escaped").exists()


def test_pinned_version_skips_the_stable_index(
    paths: TailscalePaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_TAILSCALE_VERSION", "1.70.0")
    cdn = _serve(monkeypatch, FakeCdn())

    result = download.ensure_binaries(paths)

    assert result["version"] == "1.70.0"
    assert download._STABLE_JSON not in cdn.urls
    assert cdn.urls[-1] == "https://dl.tailscale.com/stable/tailscale_1.70.0_arm64.tgz"


@pytest.mark.parametrize("index", [b"<html>busy</html>", b"[]", b"{}", b'{"TarballsVersion": ""}'])
def test_unusable_stable_index_is_reported(index: bytes, monkeypatch: pytest.MonkeyPatch) -> None:
    _serve(monkeypatch, FakeCdn(index=index))

    with pytest.raises(OctopError) as raised:
        download.resolve_stable_version()

    assert raised.value.code is ErrorCode.TAILSCALE_DOWNLOAD_FAILED


def test_unsupported_platform_is_refused_without_touching_the_network(
    paths: TailscalePaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(download, "linux_arch", lambda: None)
    cdn = _serve(monkeypatch, FakeCdn())

    with pytest.raises(OctopError) as raised:
        download.ensure_binaries(paths)

    assert raised.value.code is ErrorCode.TAILSCALE_UNSUPPORTED
    assert cdn.urls == []


def test_binaries_are_ready_only_with_both_files_and_a_readable_version(
    paths: TailscalePaths,
) -> None:
    paths.ensure()
    assert download.binaries_ready(paths) is False

    paths.tailscale.write_bytes(b"cli")
    paths.tailscaled.write_bytes(b"daemon")
    assert download.binaries_ready(paths) is False

    paths.version_file.write_text("{not json", encoding="utf-8")
    assert download.binaries_ready(paths) is False

    paths.version_file.write_text(json.dumps({"version": VERSION}), encoding="utf-8")
    assert download.binaries_ready(paths) is True
    assert download.binaries_ready(paths, version=VERSION) is True
    assert download.binaries_ready(paths, version="9.9.9") is False

    paths.tailscaled.unlink()
    assert download.binaries_ready(paths) is False
