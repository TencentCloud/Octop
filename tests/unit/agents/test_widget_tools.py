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
        {
            "kind": "svg",
            "code": "<svg></svg>",
            "title": "chart",
            "loading": ["Rendering", "Almost ready"],
        }
    )
    payload = json.loads(result)
    assert payload["octop_ui"] == {"renderer": "inline_widget", "version": 1}
    assert payload["data"]["title"] == "chart"
    assert payload["data"]["loading"] == ["Rendering", "Almost ready"]
    assert payload["text"] == "Rendered inline widget: chart"


def test_validate_widget_code_rejects_stylesheet_and_script_exfiltration() -> None:
    assert validate_widget_code("<svg><link href='https://evil.example/x.css'/></svg>")
    assert validate_widget_code("<svg><style>@import url(https://evil.example/x.css)</style></svg>")
    assert validate_widget_code("<svg><script src='https://evil.example/x.js'></script></svg>")


def test_validate_widget_code_explains_document_wrapper_rejection() -> None:
    error = validate_widget_code("<!doctype html><html><head><meta charset='utf-8'></head></html>")

    assert error is not None
    assert "<meta>" in error
    assert "document wrappers" not in error


def test_tool_description_prefers_inline_cards_over_files() -> None:
    description = build_show_widget_tool().description or ""

    assert "interactive calculators" in description
    assert "saved or downloadable file" in description
