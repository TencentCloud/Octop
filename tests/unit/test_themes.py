"""Tests for pluggable frontend theme discovery, validation, ZIP install, and config."""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

import pytest

from octop.config import DEFAULT_THEME, load_config, normalize_theme_id, validate_persisted_config
from octop.infra.app_config import read_app_config, save_structured_config
from octop.infra.themes import (
    SERVICE_WORKER_RESET_JS,
    delete_theme,
    ensure_theme_usable,
    find_theme_preview,
    install_theme_zip,
    is_octop_version_compatible,
    list_themes,
    parse_theme_dir,
    render_theme_error_html,
    resolve_active_theme,
    set_persisted_theme,
)


def _make_theme(
    root: Path,
    theme_id: str,
    *,
    entry: str = "dist",
    min_octop_version: str = "",
    write_index: bool = True,
) -> Path:
    theme_dir = root / theme_id
    theme_dir.mkdir(parents=True, exist_ok=True)
    manifest = {
        "id": theme_id,
        "name": f"Theme {theme_id}",
        "version": "1.0.0",
        "entry": entry,
        "author": "Tester",
        "description": "Custom theme",
    }
    if min_octop_version:
        manifest["min_octop_version"] = min_octop_version
    (theme_dir / "theme.json").write_text(json.dumps(manifest), encoding="utf-8")
    if write_index:
        entry_dir = theme_dir / entry
        entry_dir.mkdir(parents=True, exist_ok=True)
        (entry_dir / "index.html").write_text(f"<h1>{theme_id}</h1>", encoding="utf-8")
    return theme_dir


def _make_zip(files: dict[str, str | bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, content in files.items():
            zf.writestr(name, content)
    return buf.getvalue()


def test_normalize_and_config_theme(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    assert normalize_theme_id(None) == DEFAULT_THEME
    assert normalize_theme_id("  ") == DEFAULT_THEME
    assert normalize_theme_id("minimal-ui_1.0") == "minimal-ui_1.0"
    with pytest.raises(ValueError):
        normalize_theme_id("../escape")

    cfg_path = tmp_path / "config.json"
    cfg_path.write_text(json.dumps({"theme": "custom-dark"}), encoding="utf-8")
    validate_persisted_config({"theme": "custom-dark"})
    assert load_config(cfg_path).theme == "custom-dark"

    monkeypatch.setenv("OCTOP_THEME", "env-override")
    assert load_config(cfg_path).theme == "env-override"


def test_app_config_roundtrip_theme(tmp_path: Path) -> None:
    cfg_path = tmp_path / "config.json"
    snap = read_app_config(cfg_path)
    assert snap.config is not None
    assert snap.config["theme"] == DEFAULT_THEME

    updated = dict(snap.config)
    updated["theme"] = "aurora"
    save_structured_config(cfg_path, updated)

    snap2 = read_app_config(cfg_path)
    assert snap2.config is not None
    assert snap2.config["theme"] == "aurora"

    set_persisted_theme(cfg_path, "default")
    assert json.loads(cfg_path.read_text(encoding="utf-8"))["theme"] == "default"


def test_parse_list_and_resolve_themes(tmp_path: Path) -> None:
    themes_dir = tmp_path / "themes"
    builtin_dir = tmp_path / "builtin"
    builtin_dir.mkdir()
    (builtin_dir / "index.html").write_text("<h1>Default</h1>", encoding="utf-8")

    _make_theme(themes_dir, "aurora")
    # Broken theme: missing theme.json
    (themes_dir / "broken").mkdir(parents=True)
    # Incompatible theme
    _make_theme(themes_dir, "future", min_octop_version="99.0.0")

    items = list_themes(themes_dir, builtin_dir, current_version="1.2.0")
    by_id = {item.id: item for item in items}
    assert by_id["default"].builtin is True
    assert by_id["default"].valid is True
    assert by_id["aurora"].valid is True
    assert by_id["broken"].valid is False
    assert "theme.json" in (by_id["broken"].error or "")
    assert by_id["future"].valid is False
    assert "99.0.0" in (by_id["future"].error or "")

    ok = resolve_active_theme("aurora", themes_dir, builtin_dir, current_version="1.2.0")
    assert ok.valid is True
    assert ok.dashboard_dir == (themes_dir / "aurora" / "dist").resolve()

    # Broken/missing theme does NOT silently fall back to default.
    missing = resolve_active_theme("nonexistent", themes_dir, builtin_dir, current_version="1.2.0")
    assert missing.valid is False
    assert missing.dashboard_dir is None

    incompat = resolve_active_theme("future", themes_dir, builtin_dir, current_version="1.2.0")
    assert incompat.valid is False
    assert incompat.dashboard_dir is None


def test_parse_theme_rejects_escape_entry(tmp_path: Path) -> None:
    themes_dir = tmp_path / "themes"
    theme_dir = _make_theme(themes_dir, "evil", entry="../outside", write_index=False)
    with pytest.raises(ValueError, match="relative path"):
        parse_theme_dir(theme_dir, expected_id="evil")


@pytest.mark.parametrize(
    ("min_version", "current_version", "expected"),
    [
        ("", "0.1.0", True),
        ("0.1.0", "0.1.0", True),
        ("0.1.0", "0.2.0", True),
        ("2.0.0", "1.9.9", False),
        ("1.0.3b12", "1.0.3", True),
        ("1.0.3b12", "1.0.3rc1", True),
        ("1.0.3rc1", "1.0.3", True),
        ("1.0.3b12", "1.0.3b11", False),
        ("1.0.3b12", "1.0.3b12", True),
        ("1.0.3", "1.0.3.post1", True),
        ("1.0.3a1", "1.0.3.dev1", False),
        ("1.0.3", "1.0.3.dev1", False),
        ("1.0.3.post1", "1.0.3", False),
        ("1.0.3", "v1.0.3", True),
        ("not-a-version", "1.0.3", False),
        ("1.0.3", "not-a-version", False),
    ],
)
def test_version_compatibility(min_version: str, current_version: str, expected: bool) -> None:
    assert is_octop_version_compatible(min_version, current_version) is expected


def test_final_release_loads_theme_requiring_beta(tmp_path: Path) -> None:
    themes_dir = tmp_path / "themes"
    builtin_dir = tmp_path / "builtin"
    builtin_dir.mkdir()
    (builtin_dir / "index.html").write_text("<h1>Default</h1>", encoding="utf-8")
    _make_theme(themes_dir, "lite", min_octop_version="1.0.3b12")

    resolved = resolve_active_theme("lite", themes_dir, builtin_dir, current_version="1.0.3")
    assert resolved.valid is True
    assert resolved.dashboard_dir == (themes_dir / "lite" / "dist").resolve()


def test_install_zip_and_delete_theme(tmp_path: Path) -> None:
    themes_dir = tmp_path / "themes"
    payload = _make_zip(
        {
            "my-theme/theme.json": json.dumps(
                {
                    "id": "my-theme",
                    "name": "My Theme",
                    "version": "1.0.0",
                    "entry": "dist",
                }
            ),
            "my-theme/dist/index.html": "<html><body>Hello</body></html>",
        }
    )
    installed = install_theme_zip(themes_dir, payload)
    assert installed.id == "my-theme"
    assert (themes_dir / "my-theme" / "dist" / "index.html").is_file()

    # Reject zip slip
    evil_zip = _make_zip({"../escape.txt": "bad"})
    with pytest.raises(ValueError, match="unsafe path"):
        install_theme_zip(themes_dir, evil_zip)

    # Cannot delete active theme or default
    with pytest.raises(ValueError, match="currently active"):
        delete_theme(themes_dir, "my-theme", active_theme="my-theme")
    with pytest.raises(ValueError, match="default"):
        delete_theme(themes_dir, "default", active_theme="my-theme")

    # Deleting inactive theme succeeds
    delete_theme(themes_dir, "my-theme", active_theme="default")
    assert not (themes_dir / "my-theme").exists()


def test_find_theme_preview_stays_inside_theme(tmp_path: Path) -> None:
    theme_dir = _make_theme(tmp_path / "themes", "aurora")
    (theme_dir / "preview.svg").write_text("<svg></svg>", encoding="utf-8")
    assert find_theme_preview(theme_dir) == (theme_dir / "preview.svg").resolve()

    outside = tmp_path / "secret.svg"
    outside.write_text("<svg></svg>", encoding="utf-8")
    manifest = json.loads((theme_dir / "theme.json").read_text(encoding="utf-8"))
    manifest["preview"] = "../secret.svg"
    (theme_dir / "theme.json").write_text(json.dumps(manifest), encoding="utf-8")
    (theme_dir / "preview.svg").unlink()
    assert find_theme_preview(theme_dir) is None


def test_ensure_theme_usable_rejects_missing_theme(tmp_path: Path) -> None:
    builtin = tmp_path / "builtin"
    builtin.mkdir()
    (builtin / "index.html").write_text("<h1>Default</h1>", encoding="utf-8")
    themes_dir = tmp_path / "themes"
    assert ensure_theme_usable("default", themes_dir, builtin) == "default"
    with pytest.raises(ValueError, match="does not exist"):
        ensure_theme_usable("missing-theme", themes_dir, builtin)
    assert "unregister" in SERVICE_WORKER_RESET_JS


def test_render_theme_error_html_escapes_content(tmp_path: Path) -> None:
    html_text = render_theme_error_html(
        "<script>alert(1)</script>",
        "missing <b>index.html</b>",
        tmp_path / "config.json",
    )
    assert "<script>" not in html_text
    assert "OCTOP_THEME=default" in html_text


def test_themes_permission_is_distinct_from_app_config() -> None:
    from types import SimpleNamespace

    from octop.api.routers import themes as themes_router
    from octop.infra.users.permissions import PERMISSIONS, user_has_permission

    assert "themes" in PERMISSIONS
    assert PERMISSIONS["themes"].page == "plugins"

    app_config_only = SimpleNamespace(is_admin=False, role="user", permissions=["app_config"])
    themes_holder = SimpleNamespace(is_admin=False, role="user", permissions=["themes"])
    assert user_has_permission(app_config_only, "themes") is False
    assert user_has_permission(themes_holder, "themes") is True

    # Every route in admin/themes must be gated by a permission dependency.
    assert len(themes_router.router.routes) >= 5
    for route in themes_router.router.routes:
        dependant = getattr(route, "dependant", None)
        assert dependant is not None
        assert len(dependant.dependencies) >= 1
