"""tests/unit/api/test_browser_stream_normalize_nav.py"""

from __future__ import annotations

from octop.api.routers.browser.stream import _normalize_nav_url


def test_empty_and_blank() -> None:
    assert _normalize_nav_url("") == ""
    assert _normalize_nav_url("   ") == ""


def test_bare_host_is_prefixed() -> None:
    assert _normalize_nav_url("baidu.com") == "https://baidu.com"
    assert _normalize_nav_url("example.com/path?q=1") == "https://example.com/path?q=1"


def test_http_schemes_are_preserved() -> None:
    assert _normalize_nav_url("http://x.com/") == "http://x.com/"
    assert _normalize_nav_url("https://x.com/") == "https://x.com/"


def test_uppercase_scheme_is_not_double_prefixed() -> None:
    """A user-typed HTTPS:// URL must not become https://HTTPS://..."""
    assert _normalize_nav_url("HTTPS://x.com/") == "HTTPS://x.com/"
    assert _normalize_nav_url("HTTP://x.com/") == "HTTP://x.com/"


def test_internal_browser_schemes_are_preserved() -> None:
    assert _normalize_nav_url("about:blank") == "about:blank"
    assert _normalize_nav_url("ABOUT:BLANK") == "ABOUT:BLANK"
    assert _normalize_nav_url("chrome://newtab") == "chrome://newtab"
    assert _normalize_nav_url("chrome://newtab/") == "chrome://newtab/"
    assert _normalize_nav_url("chrome://settings") == "chrome://settings"
    assert _normalize_nav_url("edge://settings") == "edge://settings"
    assert (
        _normalize_nav_url("devtools://devtools/bundled/inspector.html")
        == "devtools://devtools/bundled/inspector.html"
    )
    assert _normalize_nav_url("chrome-extension://abc/index.html") == (
        "chrome-extension://abc/index.html"
    )
    assert _normalize_nav_url("view-source:https://example.com") == (
        "view-source:https://example.com"
    )


def test_host_with_port_still_gets_https_prefix() -> None:
    assert _normalize_nav_url("localhost:8080") == "https://localhost:8080"
    assert _normalize_nav_url("example.com:8080/path") == "https://example.com:8080/path"


def test_unsafe_schemes_are_not_passed_through() -> None:
    assert _normalize_nav_url("javascript:alert(1)").startswith("https://")
    assert _normalize_nav_url("file:///etc/passwd").startswith("https://")
    assert _normalize_nav_url("data:text/html,hi").startswith("https://")


async def test_run_browser_stream_session_skips_navigate_for_about_blank(
    monkeypatch,
) -> None:
    import json
    from unittest.mock import AsyncMock, MagicMock

    from octop.api.routers.browser import stream as stream_mod

    sess = MagicMock()
    sess.navigate = AsyncMock()
    sess._internal = MagicMock()
    sess._internal.client = MagicMock()
    sess._internal.client.send = AsyncMock(return_value={})

    async def _fake_resolve(_profile: str) -> object:
        return sess

    async def _fake_stream_loop(*_args: object, **_kwargs: object) -> None:
        return None

    async def _fake_receive() -> str:
        return json.dumps({"type": "stop"})

    monkeypatch.setattr(stream_mod, "resolve_harness_session", _fake_resolve)
    monkeypatch.setattr(stream_mod, "_stream_loop", _fake_stream_loop)

    sent: list[dict[str, object]] = []

    async def _send_json(payload: dict[str, object]) -> None:
        sent.append(payload)

    await stream_mod.run_browser_stream_session(
        send_json=_send_json,
        is_connected=lambda: True,
        receive_text=_fake_receive,
        user_id=1,
        start_msg={"type": "start", "url": "about:blank"},
    )
    sess.navigate.assert_not_awaited()
