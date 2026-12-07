"""Cache-Control for dashboard SPA shell vs hashed Vite assets."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.api.app import (
    _dashboard_response,
    accepted_content_encodings,
    dashboard_cache_control,
    is_dashboard_asset_path,
    is_precompressed_sidecar,
    negotiated_dashboard_file,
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


def test_brotli_wins_when_quality_ties() -> None:
    assert accepted_content_encodings("gzip, deflate, br") == ["br", "gzip"]


def test_refused_brotli_falls_back_to_gzip() -> None:
    assert accepted_content_encodings("br;q=0, gzip;q=0.8") == ["gzip"]
    assert accepted_content_encodings("zstd, identity") == []


def test_precompressed_sidecars_are_not_urls() -> None:
    assert is_precompressed_sidecar("assets/index.abc.js.br") is True
    assert is_precompressed_sidecar("monaco/vs/loader.js.gz") is True
    assert is_precompressed_sidecar("assets/index.abc.js") is False
    assert is_precompressed_sidecar("backup.tar.gz") is False


def test_negotiation_picks_the_accepted_sibling(tmp_path: Path) -> None:
    original = tmp_path / "app.js"
    original.write_bytes(b"var a = 1;")
    brotli = tmp_path / "app.js.br"
    gzip = tmp_path / "app.js.gz"
    brotli.write_bytes(b"br")
    gzip.write_bytes(b"gz")

    chosen, encoding = negotiated_dashboard_file(original, "gzip, br")
    assert chosen == brotli
    assert encoding == "br"

    chosen, encoding = negotiated_dashboard_file(original, "br;q=0, gzip")
    assert chosen == gzip
    assert encoding == "gzip"

    png = tmp_path / "logo.png"
    png.write_bytes(b"\x89PNG")
    (tmp_path / "logo.png.br").write_bytes(b"br")
    chosen, encoding = negotiated_dashboard_file(png, "br")
    assert chosen == png
    assert encoding is None


def test_encoded_response_keeps_script_type_and_cache(tmp_path: Path) -> None:
    original = tmp_path / "index.abc.js"
    original.write_bytes(b"console.log(1)\n")
    (tmp_path / "index.abc.js.br").write_bytes(b"compressed")

    encoded = _dashboard_response(original, "assets/index.abc.js", "br, gzip")
    assert encoded.headers["content-encoding"] == "br"
    assert encoded.headers["vary"] == "Accept-Encoding"
    assert encoded.headers["accept-ranges"] == "none"
    assert encoded.headers["cache-control"] == "public, max-age=31536000, immutable"
    assert encoded.media_type == "text/javascript"
    assert Path(encoded.path).name == "index.abc.js.br"


def test_script_media_type_ignores_the_os_mime_map(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    original = tmp_path / "index.abc.js"
    original.write_bytes(b"console.log(1)\n")
    (tmp_path / "index.abc.js.br").write_bytes(b"compressed")

    def windows_js_map(name: str, strict: bool = True) -> tuple[str | None, str | None]:
        del name, strict
        return "application/javascript", None

    monkeypatch.setattr("octop.api.app.mimetypes.guess_type", windows_js_map)
    encoded = _dashboard_response(original, "assets/index.abc.js", "br")
    assert encoded.media_type == "text/javascript"

    plain = _dashboard_response(original, "assets/index.abc.js", "identity")
    assert "content-encoding" not in plain.headers
    assert plain.headers["vary"] == "Accept-Encoding"
    assert Path(plain.path).name == "index.abc.js"

    bare = tmp_path / "solo.js"
    bare.write_bytes(b"var b = 2;")
    untouched = _dashboard_response(bare, "assets/solo.js", "br, gzip")
    assert "content-encoding" not in untouched.headers
    assert "vary" not in untouched.headers


def test_encoding_header_is_case_insensitive_and_rejects_bad_quality() -> None:
    assert accepted_content_encodings("BR, gzip") == ["br", "gzip"]
    assert accepted_content_encodings("br;q=invalid") == []
    assert accepted_content_encodings("") == []


def test_negotiation_uses_gzip_until_brotli_exists(tmp_path: Path) -> None:
    raw = tmp_path / "app.js"
    raw.write_bytes(b"console.log(1);")
    assert negotiated_dashboard_file(raw, "br, gzip") == (raw, None)

    gz = tmp_path / "app.js.gz"
    gz.write_bytes(b"gz")
    assert negotiated_dashboard_file(raw, "br, gzip") == (gz, "gzip")

    (tmp_path / "app.js.br").write_bytes(b"br")
    assert negotiated_dashboard_file(raw, "gzip") == (gz, "gzip")
    chosen, encoding = negotiated_dashboard_file(raw, "identity")
    assert chosen == raw
    assert encoding is None
