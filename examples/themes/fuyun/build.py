"""Build the Fuyun theme from Octop's built dashboard.

Fuyun is a re-skin of the built-in dashboard: it keeps the shipped frontend
bundle and overrides the ``--fn-*`` design tokens in ``theme.css`` (light and
dark). The script copies a built dashboard, links ``theme.css`` into its
``index.html``, adds ``theme.json`` and ``preview.webp``, and writes an
installable theme directory plus ZIP::

    uv run python examples/themes/fuyun/build.py

The built dashboard defaults to ``src/octop/dashboard`` (run ``make build``
first); pass ``--dashboard`` to point at another build, for example the
``octop/dashboard`` directory of an installed package.

Output (next to this file)::

    build/fuyun/            theme root, copy it to ~/.octop/themes/fuyun/
    build/fuyun-1.0.0.zip   upload it from Application Settings → Themes
"""

from __future__ import annotations

import argparse
import json
import shutil
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[2]
DEFAULT_DASHBOARD = REPO_ROOT / "src" / "octop" / "dashboard"
BUILD_DIR = HERE / "build"
THEME_CSS = "theme.css"
# Precompressed sidecars are optional: Octop serves the plain file when a
# theme ships none, so the build drops them to keep the archive small.
SIDECAR_SUFFIXES = (".br", ".gz")


def _ignore_sidecars(_directory: str, names: list[str]) -> set[str]:
    return {name for name in names if name.endswith(SIDECAR_SUFFIXES)}


def copy_dashboard(dashboard: Path, out: Path) -> None:
    """Copy a built dashboard into the theme root ``out``."""
    if not (dashboard / "index.html").is_file():
        raise FileNotFoundError(
            f"{dashboard / 'index.html'} not found: run `make build` or pass --dashboard"
        )
    shutil.copytree(dashboard, out, ignore=_ignore_sidecars, dirs_exist_ok=True)


def link_theme_css(out: Path) -> None:
    """Add the ``theme.css`` stylesheet link to the copied ``index.html``."""
    index = out / "index.html"
    html = index.read_text(encoding="utf-8")
    if f'href="/{THEME_CSS}"' in html:
        return
    if "</head>" not in html:
        raise ValueError(f"{index} has no </head> to link {THEME_CSS} in")
    link = f'    <link rel="stylesheet" href="/{THEME_CSS}" />\n  </head>'
    index.write_text(html.replace("</head>", link, 1), encoding="utf-8")


def assemble(dashboard: Path, out: Path) -> Path:
    """Build the theme root in ``out`` from ``dashboard`` and the files here."""
    copy_dashboard(dashboard, out)
    link_theme_css(out)
    manifest = json.loads((HERE / "theme.json").read_text(encoding="utf-8"))
    shutil.copy2(HERE / "theme.json", out / "theme.json")
    shutil.copy2(HERE / THEME_CSS, out / THEME_CSS)
    preview = manifest.get("preview")
    if preview:
        shutil.copy2(HERE / preview, out / preview)
    return out


def package_theme(out: Path) -> Path:
    """Zip the theme root ``out`` next to itself."""
    if not (out / "theme.json").is_file() or not (out / "index.html").is_file():
        raise FileNotFoundError(f"{out} is not a built theme root; run assemble() first")
    manifest = json.loads((out / "theme.json").read_text(encoding="utf-8"))
    archive = out.parent / f"{manifest['id']}-{manifest['version']}.zip"
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(out.rglob("*")):
            if path.is_file():
                zf.write(path, path.relative_to(out).as_posix())
    return archive


def build(dashboard: Path = DEFAULT_DASHBOARD) -> Path:
    """Assemble and package the theme; returns the ZIP path."""
    out = BUILD_DIR / "fuyun"
    shutil.rmtree(out, ignore_errors=True)
    assemble(dashboard, out)
    return package_theme(out)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--dashboard",
        type=Path,
        default=DEFAULT_DASHBOARD,
        help="built dashboard directory (default: src/octop/dashboard)",
    )
    args = parser.parse_args()
    archive = build(args.dashboard)
    print(f"theme root: {archive.parent / 'fuyun'}")
    print(f"archive:    {archive}")


if __name__ == "__main__":
    main()
