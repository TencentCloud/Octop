#!/usr/bin/env python3
"""Bundle the upstream Open Computer Use runtime into a green portable tree.

Fetches the pinned GitHub release asset for one platform, checks its SHA-256,
and lays it out as:

  Octop-<plat>/tools/
    bin/open-computer-use[.exe]   (macOS: shell shim into the .app)
    bin/ocu[.cmd]                 short alias, like the upstream npm package
    Open Computer Use.app/        macOS only; notarized upstream bundle, kept intact
                                  (run in-process, so permissions belong to the client)
    open-computer-use.LICENSE

``templates/launch.py`` prepends ``tools/bin`` to PATH, so agent shells and the
``open-computer-use`` stdio connector resolve it without Node or npm.

Usage:
  python desktop/portable/bundle_open_computer_use.py <plat> <staging-dir> <cache-dir>

``OCTOP_GREEN_OFFLINE=1`` requires the asset to be cached already;
``OCU_BASE_URL`` overrides the download host (a mirror of the release assets).
"""

from __future__ import annotations

import hashlib
import os
import shutil
import stat
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

OCU_VERSION = "1.1.7"
OCU_BASE_URL = f"https://github.com/iFurySt/open-computer-use/releases/download/v{OCU_VERSION}"
MAC_APP = "Open Computer Use.app"

# From the release's SHA256SUMS / release-assets-manifest.json (git 375f19f).
ASSETS: dict[str, tuple[str, str]] = {
    "darwin-arm64": (
        f"Open-Computer-Use-{OCU_VERSION}-macOS-universal.app.zip",
        "2a1fb4b2741dec27922f7df4b72aa84c14d8c0173fcd84497177e2d842288cbb",
    ),
    "darwin-amd64": (
        f"Open-Computer-Use-{OCU_VERSION}-macOS-universal.app.zip",
        "2a1fb4b2741dec27922f7df4b72aa84c14d8c0173fcd84497177e2d842288cbb",
    ),
    "windows-amd64": (
        f"open-computer-use-cli-{OCU_VERSION}-windows-amd64.zip",
        "859ff90351a7b3b63f4d999121311f8bc1022ece61fdd989ad3a7514865a3cf0",
    ),
    "windows-arm64": (
        f"open-computer-use-cli-{OCU_VERSION}-windows-arm64.zip",
        "c5644d63456648c7e3702e22c4ace943cdae0853c956f6995570fb5735b8b2db",
    ),
    "linux-amd64": (
        f"open-computer-use-cli-{OCU_VERSION}-linux-amd64.tar.gz",
        "532d53f4b3ceec243b6d516282a538457d7047b965d8833027ec8e64a9a8955b",
    ),
    "linux-arm64": (
        f"open-computer-use-cli-{OCU_VERSION}-linux-arm64.tar.gz",
        "353ba42cd603e53b4ec6043834b87a3f6a5566f7666e305231cbce6ef92c93cb",
    ),
}

REPO_ROOT = Path(__file__).resolve().parents[2]
LICENSE_SRC = REPO_ROOT / "src/octop/infra/agents/builtin_skills/open-computer-use/LICENSE"

# In-process (no LaunchServices app agent): macOS then grants Accessibility and
# Screen Recording to the desktop client that runs Octop, not to "Open Computer Use".
_MAC_SHIM = f"""#!/bin/sh
OPEN_COMPUTER_USE_DISABLE_APP_AGENT_PROXY=1
export OPEN_COMPUTER_USE_DISABLE_APP_AGENT_PROXY
exec "$(cd "$(dirname "$0")/.." && pwd)/{MAC_APP}/Contents/MacOS/OpenComputerUse" "$@"
"""
_POSIX_ALIAS = """#!/bin/sh
exec "$(dirname "$0")/open-computer-use" "$@"
"""
_WINDOWS_ALIAS = '@"%~dp0open-computer-use.exe" %*\r\n'


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def fetch(name: str, expected: str, cache_dir: Path) -> Path:
    cache_dir.mkdir(parents=True, exist_ok=True)
    target = cache_dir / name
    if target.is_file() and sha256(target) == expected:
        return target
    if os.environ.get("OCTOP_GREEN_OFFLINE") == "1":
        raise SystemExit(f"[ocu] OCTOP_GREEN_OFFLINE=1 but {target} is missing or stale")
    base = os.environ.get("OCU_BASE_URL", OCU_BASE_URL).rstrip("/")
    partial = target.with_name(target.name + ".part")
    print(f"[ocu] downloading {base}/{name}", file=sys.stderr)
    with urllib.request.urlopen(f"{base}/{name}", timeout=120) as resp, partial.open("wb") as out:
        shutil.copyfileobj(resp, out)
    actual = sha256(partial)
    if actual != expected:
        partial.unlink(missing_ok=True)
        raise SystemExit(f"[ocu] checksum mismatch for {name}: {actual} != {expected}")
    partial.replace(target)
    return target


def _write(path: Path, text: str, *, executable: bool) -> None:
    path.write_bytes(text.encode("utf-8"))
    if executable:
        path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def install(plat: str, archive: Path, tools: Path) -> Path:
    """Extract *archive* under *tools*; return the ``open-computer-use`` entry point."""
    bin_dir = tools / "bin"
    shutil.rmtree(bin_dir, ignore_errors=True)
    bin_dir.mkdir(parents=True)
    if plat.startswith("darwin-"):
        if sys.platform != "darwin":
            raise SystemExit("[ocu] assemble darwin zips on macOS (ditto keeps the code signature)")
        shutil.rmtree(tools / MAC_APP, ignore_errors=True)
        # ditto preserves the notarized bundle's modes, symlinks and signature.
        subprocess.run(["ditto", "-x", "-k", str(archive), str(tools)], check=True)
        if not (tools / MAC_APP / "Contents/MacOS/OpenComputerUse").is_file():
            raise SystemExit(f"[ocu] {archive.name} did not contain {MAC_APP}")
        entry = bin_dir / "open-computer-use"
        _write(entry, _MAC_SHIM, executable=True)
        _write(bin_dir / "ocu", _POSIX_ALIAS, executable=True)
    elif plat.startswith("windows-"):
        with zipfile.ZipFile(archive) as zf:
            data = zf.read("open-computer-use.exe")
        entry = bin_dir / "open-computer-use.exe"
        entry.write_bytes(data)
        _write(bin_dir / "ocu.cmd", _WINDOWS_ALIAS, executable=False)
    else:
        with tarfile.open(archive) as tf:
            member = tf.extractfile("open-computer-use")
            if member is None:
                raise SystemExit(f"[ocu] {archive.name} did not contain open-computer-use")
            data = member.read()
        entry = bin_dir / "open-computer-use"
        entry.write_bytes(data)
        entry.chmod(0o755)
        _write(bin_dir / "ocu", _POSIX_ALIAS, executable=True)
    shutil.copyfile(LICENSE_SRC, tools / "open-computer-use.LICENSE")
    return entry


def main(argv: list[str]) -> int:
    if len(argv) != 3 or argv[0] not in ASSETS:
        print(__doc__, file=sys.stderr)
        return 2
    plat, staging, cache_dir = argv[0], Path(argv[1]), Path(argv[2])
    name, expected = ASSETS[plat]
    archive = fetch(name, expected, cache_dir)
    entry = install(plat, archive, staging / "tools")
    print(f"[ocu] {plat}: Open Computer Use {OCU_VERSION} -> {entry.relative_to(staging)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
