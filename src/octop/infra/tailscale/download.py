"""Download and cache Tailscale static Linux binaries under OCTOP_HOME."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import tarfile
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from octop.infra.errors import ErrorCode, OctopError
from octop.infra.tailscale.paths import TailscalePaths
from octop.infra.tailscale.platform import linux_arch

logger = logging.getLogger(__name__)

_STABLE_JSON = "https://pkgs.tailscale.com/stable/?mode=json"
_STABLE_TGZ = "https://dl.tailscale.com/stable/{name}"
_DEFAULT_UA = "octop-tailscale/1.0"


def _env_version() -> str | None:
    raw = os.environ.get("OCTOP_TAILSCALE_VERSION", "").strip()
    return raw or None


def _http_get(url: str, *, timeout: float = 60.0) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": _DEFAULT_UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310
            body: bytes = resp.read()
            return body
    except urllib.error.HTTPError as exc:
        raise OctopError(
            ErrorCode.TAILSCALE_DOWNLOAD_FAILED,
            f"HTTP {exc.code} fetching {url}",
        ) from exc
    except urllib.error.URLError as exc:
        raise OctopError(
            ErrorCode.TAILSCALE_DOWNLOAD_FAILED,
            f"network error fetching {url}: {exc.reason}",
        ) from exc


def resolve_stable_version() -> str:
    pinned = _env_version()
    if pinned:
        return pinned
    raw = _http_get(_STABLE_JSON, timeout=30.0)
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise OctopError(
            ErrorCode.TAILSCALE_DOWNLOAD_FAILED,
            "Tailscale stable index is not valid JSON",
        ) from exc
    version = str(data.get("TarballsVersion") or "").strip() if isinstance(data, dict) else ""
    if not version:
        raise OctopError(
            ErrorCode.TAILSCALE_DOWNLOAD_FAILED,
            "Tailscale stable index missing TarballsVersion",
        )
    return version


def _tarball_name(version: str, arch: str) -> str:
    return f"tailscale_{version}_{arch}.tgz"


def _read_cached_version(paths: TailscalePaths) -> dict[str, Any] | None:
    path = paths.version_file
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return data if isinstance(data, dict) else None


def binaries_ready(paths: TailscalePaths, *, version: str | None = None) -> bool:
    if not paths.tailscaled.is_file() or not paths.tailscale.is_file():
        return False
    cached = _read_cached_version(paths)
    if cached is None:
        return False
    return version is None or str(cached.get("version") or "") == version


def _extract_binaries(tgz_path: Path, dest_bin: Path) -> None:
    with tarfile.open(tgz_path, "r:gz") as tar:
        members = [m for m in tar.getmembers() if m.isfile()]
        tailscaled_member = None
        tailscale_member = None
        for member in members:
            name = Path(member.name).name
            if name == "tailscaled":
                tailscaled_member = member
            elif name == "tailscale":
                tailscale_member = member
        if tailscaled_member is None or tailscale_member is None:
            raise OctopError(
                ErrorCode.TAILSCALE_DOWNLOAD_FAILED,
                "tarball missing tailscale/tailscaled binaries",
            )
        dest_bin.mkdir(parents=True, exist_ok=True)
        for member, out_name in (
            (tailscaled_member, "tailscaled"),
            (tailscale_member, "tailscale"),
        ):
            extracted = tar.extractfile(member)
            if extracted is None:
                raise OctopError(
                    ErrorCode.TAILSCALE_DOWNLOAD_FAILED,
                    f"cannot extract {out_name} from tarball",
                )
            out_path = dest_bin / out_name
            with out_path.open("wb") as fh:
                shutil.copyfileobj(extracted, fh)
            out_path.chmod(0o755)


def ensure_binaries(paths: TailscalePaths) -> dict[str, Any]:
    """Download the matching Linux static build when missing or version-mismatched."""
    arch = linux_arch()
    if arch is None:
        from octop.infra.tailscale.platform import unsupported_reason  # noqa: PLC0415

        raise OctopError(
            ErrorCode.TAILSCALE_UNSUPPORTED,
            unsupported_reason() or "unsupported platform",
        )

    paths.ensure()
    version = resolve_stable_version()
    if binaries_ready(paths, version=version):
        cached = _read_cached_version(paths) or {}
        return {
            "version": version,
            "arch": arch,
            "downloaded": False,
            "sha256": str(cached.get("sha256") or ""),
        }

    name = _tarball_name(version, arch)
    url = _STABLE_TGZ.format(name=name)
    sha_url = f"{url}.sha256"
    logger.info("downloading Tailscale %s (%s) from %s", version, arch, url)

    # ``<hex digest>`` or ``<hex digest>  <file name>``; an empty body must not crash.
    sha_fields = _http_get(sha_url, timeout=30.0).decode("utf-8", errors="replace").split()
    expected_sha = sha_fields[0].lower() if sha_fields else ""
    if len(expected_sha) != 64:
        raise OctopError(
            ErrorCode.TAILSCALE_DOWNLOAD_FAILED,
            "unexpected sha256 payload from Tailscale CDN",
        )

    raw = _http_get(url, timeout=300.0)
    digest = hashlib.sha256(raw).hexdigest()
    if digest != expected_sha:
        raise OctopError(
            ErrorCode.TAILSCALE_DOWNLOAD_FAILED,
            "Tailscale tarball sha256 mismatch",
        )

    with tempfile.TemporaryDirectory(prefix="octop-tailscale-") as tmp:
        tgz_path = Path(tmp) / name
        tgz_path.write_bytes(raw)
        staging = Path(tmp) / "bin"
        _extract_binaries(tgz_path, staging)
        # Replace bin dir atomically-ish: write into staging then move files.
        paths.bin_dir.mkdir(parents=True, exist_ok=True)
        for binary in ("tailscaled", "tailscale"):
            src = staging / binary
            dest = paths.bin_dir / binary
            tmp_dest = paths.bin_dir / f".{binary}.new"
            shutil.copy2(src, tmp_dest)
            tmp_dest.chmod(0o755)
            tmp_dest.replace(dest)

    meta = {"version": version, "arch": arch, "sha256": digest}
    paths.version_file.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    logger.info("Tailscale binaries ready version=%s arch=%s", version, arch)
    return {**meta, "downloaded": True}
