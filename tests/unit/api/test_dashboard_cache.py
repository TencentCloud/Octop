"""Cache-Control for dashboard SPA shell vs hashed Vite assets."""

from __future__ import annotations

from pathlib import Path

from octop.api.app import (
    _accepts_encoding,
    _negotiate_precompressed,
    dashboard_cache_control,
    is_dashboard_asset_path,
)


def test_shell_files_are_revalidated() -> None:
    assert dashboard_cache_control("") == "no-cache"
    assert dashboard_cache_control("index.html") == "no-cache"
    assert dashboard_cache_control("sw.js") == "no-cache"
    assert dashboard_cache_control("manifest.json") == "no-cache"


def test_hashed_assets_are_immutable() -> None:
    assert (
        dashboard_cache_control("assets/index.abc123.js") == "public, max-age=31536000, immutable"
    )
    assert (
        dashboard_cache_control("assets/vendor-utils.Xyz.css")
        == "public, max-age=31536000, immutable"
    )


def test_other_static_files_leave_cache_unset() -> None:
    assert dashboard_cache_control("logo_vertical_dark.svg") is None
    assert dashboard_cache_control("offline.html") is None


def test_vendored_monaco_is_revalidated() -> None:
    assert dashboard_cache_control("monaco/vs/loader.js") == "no-cache"
    assert dashboard_cache_control("monaco/vs/assets/editor.worker.js") == "no-cache"


def test_only_hashed_assets_skip_the_spa_fallback() -> None:
    assert is_dashboard_asset_path("assets/index.abc123.js") is True
    assert is_dashboard_asset_path("monaco/vs/loader.js") is True
    assert is_dashboard_asset_path("chat") is False
    assert is_dashboard_asset_path("") is False


def test_avatars_and_fonts_are_cached() -> None:
    assert dashboard_cache_control("experts/avatars/default.svg") == "public, max-age=86400"
    assert dashboard_cache_control("fonts/sample.woff2") == "public, max-age=86400"


def test_accepts_encoding_parses_quality_and_case() -> None:
    assert _accepts_encoding("gzip, deflate, br", "br") is True
    assert _accepts_encoding("BR, gzip", "br") is True
    assert _accepts_encoding("br;q=0, gzip;q=1", "br") is False
    assert _accepts_encoding("br;q=0, gzip;q=0.5", "gzip") is True
    assert _accepts_encoding("br;q=invalid", "br") is False
    assert _accepts_encoding("", "gzip") is False


def test_negotiate_precompressed_prefers_br_then_gzip(tmp_path: Path) -> None:
    raw = tmp_path / "app.js"
    raw.write_bytes(b"console.log(1);")
    assert _negotiate_precompressed(raw, "br, gzip") == (raw, None, False)

    gz = tmp_path / "app.js.gz"
    gz.write_bytes(b"gz")
    assert _negotiate_precompressed(raw, "br, gzip") == (gz, "gzip", True)

    br = tmp_path / "app.js.br"
    br.write_bytes(b"br")
    assert _negotiate_precompressed(raw, "gzip, br") == (br, "br", True)
    assert _negotiate_precompressed(raw, "gzip") == (gz, "gzip", True)
    assert _negotiate_precompressed(raw, "identity") == (raw, None, True)
