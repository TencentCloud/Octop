"""Build the Octop Bot theme from the Octop Bot web client.

The theme is the bot.lynxce.cn web client from
https://github.com/alison-xx/octop-bot, built with ``VITE_OCTOP_THEME=1`` so it
runs on a stock Octop server. The script fetches the pinned commit below, builds
its dashboard with Node.js and npm, and packs the result::

    uv run python examples/theme-octop-bot/build.py

The theme root is written to ``build/octop-bot/`` next to this file, and
``build/octop-bot-<version>.zip`` is ready for Application Settings → Themes.
Pass ``--source`` to build from an Octop Bot checkout you already have.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
OCTOP_BOT_REPO = "https://github.com/alison-xx/octop-bot.git"
# The Octop Bot commit this theme is built from. Bump it to pick up client changes.
OCTOP_BOT_REF = "7b1eb8c932aff45ebb9c59ddc2c60c10561f929d"


def run(cmd: list[str], cwd: Path, env: dict[str, str] | None = None) -> None:
    print("+ " + " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, env=env, check=True)


def tool(name: str) -> str:
    path = shutil.which(name)
    if path is None:
        raise FileNotFoundError(f"`{name}` not found on PATH")
    return path


def fetch_source(dest: Path, repo: str = OCTOP_BOT_REPO, ref: str = OCTOP_BOT_REF) -> Path:
    """Check out ``ref`` of the Octop Bot repository into ``dest``."""
    git = tool("git")
    dest.mkdir(parents=True, exist_ok=True)
    if not (dest / ".git").is_dir():
        run([git, "init", "--quiet"], dest)
    run([git, "fetch", "--quiet", "--depth", "1", repo, ref], dest)
    run([git, "checkout", "--quiet", "--force", "FETCH_HEAD"], dest)
    return dest


def build_client(source: Path, dist: Path, *, install: bool = True) -> None:
    """Build the web client of an Octop Bot checkout in theme mode into ``dist``."""
    dashboard = source / "dashboard"
    if not (dashboard / "package.json").is_file():
        raise FileNotFoundError(
            f"{dashboard / 'package.json'} not found: not an Octop Bot checkout"
        )
    npm = tool("npm")
    if install:
        run([npm, "ci", "--no-audit", "--no-fund"], dashboard)
    env = {**os.environ, "VITE_OCTOP_THEME": "1"}
    run(
        [npm, "exec", "--", "vite", "build", "--outDir", str(dist), "--emptyOutDir"], dashboard, env
    )


def package_theme(out: Path) -> Path:
    """Add theme.json and the preview to ``out`` (holding ``dist/``) and zip it."""
    if not (out / "dist" / "index.html").is_file():
        raise FileNotFoundError(f"{out / 'dist' / 'index.html'} not found: build the client first")
    manifest = json.loads((HERE / "theme.json").read_text(encoding="utf-8"))
    shutil.copy2(HERE / "theme.json", out / "theme.json")
    shutil.copy2(HERE / manifest["preview"], out / manifest["preview"])

    archive = out.parent / f"{manifest['id']}-{manifest['version']}.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(out.rglob("*")):
            if path.is_file():
                zf.write(path, path.relative_to(out).as_posix())
    return archive


def main() -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument(
        "--source",
        type=Path,
        help=f"an Octop Bot checkout to build (default: fetch {OCTOP_BOT_REF[:12]} into build/src)",
    )
    parser.add_argument(
        "--skip-install",
        action="store_true",
        help="reuse dashboard/node_modules instead of running npm ci",
    )
    args = parser.parse_args()
    build = HERE / "build"
    out = build / "octop-bot"
    try:
        source = args.source.resolve() if args.source else fetch_source(build / "src")
        if out.exists():
            shutil.rmtree(out)
        build_client(source, out / "dist", install=not args.skip_install)
        archive = package_theme(out)
    except (FileNotFoundError, subprocess.CalledProcessError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(f"Theme ZIP: {archive}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
