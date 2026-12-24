import json

from octop.infra.agents.widget_tools import (
    MAX_WIDGET_BYTES,
    build_show_widget_tool,
    validate_widget_code,
)


def test_validate_widget_code_accepts_self_contained_svg() -> None:
    assert validate_widget_code("<svg><circle cx='4' cy='4' r='4'/></svg>") is None


def test_validate_widget_code_rejects_network_and_oversized_content() -> None:
    assert validate_widget_code("<img src='https://example.com/a.png'>") is not None
    assert validate_widget_code("x" * (MAX_WIDGET_BYTES + 1)) is not None


def test_show_widget_returns_renderer_envelope() -> None:
    result = build_show_widget_tool().invoke(
        {"kind": "svg", "code": "<svg></svg>", "title": "chart"}
    )
    payload = json.loads(result)
    assert payload["octop_ui"] == {"renderer": "inline_widget", "version": 1}
    assert payload["data"]["title"] == "chart"
