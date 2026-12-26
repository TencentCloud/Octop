"""The Fuyun example theme assembles into a ZIP that Octop installs."""

from __future__ import annotations

import importlib.util
import json
import zipfile
from pathlib import Path
from types import ModuleType

import pytest

from octop.infra.themes import install_theme_zip, parse_theme_dir

THEME_DIR = Path(__file__).resolve().parents[2] / "examples" / "themes" / "fuyun"


def _load_build() -> ModuleType:
    spec = importlib.util.spec_from_file_location("fuyun_theme_build", THEME_DIR / "build.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _make_dashboard(root: Path) -> Path:
    dashboard = root / "dashboard"
    (dashboard / "assets").mkdir(parents=True)
    (dashboard / "index.html").write_text(
        "<html><head><title>Octop</title></head><body></body></html>", encoding="utf-8"
    )
    (dashboard / "assets" / "app.js").write_text("// app", encoding="utf-8")
    (dashboard / "assets" / "app.js.br").write_text("brotli", encoding="utf-8")
    return dashboard


def test_assemble_links_the_theme_stylesheet(tmp_path: Path) -> None:
    build = _load_build()
    out = tmp_path / "fuyun"

    build.assemble(_make_dashboard(tmp_path), out)

    html = (out / "index.html").read_text(encoding="utf-8")
    assert html.count('href="/theme.css"') == 1
    assert html.index("theme.css") < html.index("</head>")
    assert (out / "theme.css").read_text(encoding="utf-8") == (
        THEME_DIR / "theme.css"
    ).read_text(encoding="utf-8")
    assert not (out / "assets" / "app.js.br").exists()


def test_assemble_is_idempotent(tmp_path: Path) -> None:
    build = _load_build()
    out = tmp_path / "fuyun"
    dashboard = _make_dashboard(tmp_path)

    build.assemble(dashboard, out)
    build.link_theme_css(out)

    html = (out / "index.html").read_text(encoding="utf-8")
    assert html.count('href="/theme.css"') == 1


def test_packages_an_installable_theme(tmp_path: Path) -> None:
    build = _load_build()
    out = tmp_path / "build" / "fuyun"
    build.assemble(_make_dashboard(tmp_path), out)

    archive = build.package_theme(out)

    assert archive == tmp_path / "build" / "fuyun-1.0.0.zip"
    manifest, entry = parse_theme_dir(out, expected_id="fuyun", current_version="1.0.3")
    assert manifest.name == "浮云"
    assert "视疲劳" in manifest.description
    assert entry == out.resolve()
    with zipfile.ZipFile(archive) as zf:
        assert {"theme.json", "preview.webp", "theme.css", "index.html"} <= set(zf.namelist())
    install_theme_zip(tmp_path / "themes", archive.read_bytes())
    installed = json.loads((tmp_path / "themes" / "fuyun" / "theme.json").read_text(encoding="utf-8"))
    assert installed["id"] == "fuyun"


def test_rejects_a_directory_that_is_not_a_dashboard(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match="index.html"):
        _load_build().assemble(tmp_path, tmp_path / "fuyun")
