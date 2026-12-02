"""Unit tests for the expert model allowlist."""

from __future__ import annotations

from octop.infra.agents.providers.model_allowlist import (
    apply_model_allowlist,
    normalize_model_allowlist,
)


def test_normalize_drops_invalid_and_duplicates() -> None:
    assert normalize_model_allowlist(["a/b", " a/b ", "", "bad", "a/", "/b", 3]) == ["a/b"]


def test_missing_or_empty_list_is_removed() -> None:
    assert apply_model_allowlist({"models": "a/b"}, "a/b") == ({}, "a/b")
    assert apply_model_allowlist({"models": []}, "a/b") == ({}, "a/b")


def test_default_outside_list_falls_back_to_auto() -> None:
    config, default = apply_model_allowlist({"models": ["a/b"]}, "a/c")
    assert config["models"] == ["a/b"]
    assert default is None


def test_default_inside_list_is_kept() -> None:
    _config, default = apply_model_allowlist({"models": ["a/b", "a/c"]}, "a/c")
    assert default == "a/c"


def test_no_list_keeps_default() -> None:
    assert apply_model_allowlist({}, "a/c") == ({}, "a/c")
