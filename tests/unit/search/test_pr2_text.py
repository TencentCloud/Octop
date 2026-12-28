"""PR 2 tokenizer, extraction, windows, shards, and query guards."""

from __future__ import annotations

import pytest

from octop.infra.search.contracts import SEARCH_SHARD_MAX_TOKENS, SEARCH_STREAM_WINDOW_CHARS
from octop.infra.search.text import (
    QueryRejected,
    build_search_tokens,
    encode_search_token,
    extract_searchable_message_text,
    is_cjk_char,
    mapped_span,
    normalize_text,
    normalize_with_map,
    prepare_query_tokens,
    raw_tokens_from_normalized,
    stream_raw_tokens,
    stream_token_shards,
)

TOKEN_PROBES = [
    "灰度回滚",
    "HTTP_429",
    ".xlsx",
    "foo()",
    "a[]b",
    "a!=b",
    "中文，标点",
    r"x\y",
    "a*b",
    "C++",
    "🔥🚀",
    "abc",
    "->",
    "!=",
    "[]",
    "a'b",
    "()",
    r"变量\路径",
]


def test_normalize_nfkc_casefold_whitespace() -> None:
    assert normalize_text("  HTTP_429\t中文，标点  ") == "http_429 中文,标点"
    folded, mapping = normalize_with_map("  HTTP_429\t中文，标点  ")
    assert folded == "http_429 中文,标点"
    assert mapping[0] == 2
    assert len(mapping) == len(folded)


def test_normalize_with_map_fullwidth_and_ligature() -> None:
    folded, mapping = normalize_with_map("ＡＢ")
    assert folded == "ab"
    assert mapping == [0, 1]
    folded, mapping = normalize_with_map("ﬁ")
    assert folded == "fi"
    assert mapping == [0, 0]


@pytest.mark.parametrize(
    ("source", "expected", "match", "original"),
    [
        ("ｶﾞｲﾄﾞ", "ガイド", "ガ", "ｶﾞ"),
        ("ｶﾞﬁ", "ガfi", "ガ", "ｶﾞ"),
        ("한글", "한글", "한", "한"),
        ("Cafe\u0301!", "café!", "é", "e\u0301"),
        ("e\u0334\u0301!", "é\u0334!", "é", "e\u0334\u0301"),
        ("oﬃce", "office", "ff", "ﬃ"),
        ("Straße", "strasse", "ss", "ß"),
        ("  A\t \nＢ  ", "a b", " ", "\t \n"),
    ],
)
def test_index_recheck_and_display_span_agree(
    source: str, expected: str, match: str, original: str
) -> None:
    normalized, mapping = normalize_with_map(source)
    assert normalized == normalize_text(source) == expected
    assert build_search_tokens(source) == build_search_tokens(expected)
    offset = normalized.index(match)
    start, end = mapped_span(mapping, offset, offset + len(match), len(source))
    assert source[start:end] == original


def test_encode_matches_spec_hex() -> None:
    assert encode_search_token("灰度") == "xe781b0e5baa6"
    assert encode_search_token("!=") == "x213d"
    assert encode_search_token("x\\") == "x785c"
    assert encode_search_token("🔥🚀") == "xf09f94a5f09f9a80"


@pytest.mark.parametrize(
    ("text", "grams"),
    [
        ("灰度回滚", ["灰", "度", "回", "滚", "灰度", "度回", "回滚"]),
        ("HTTP_429", ["ht", "tt", "tp", "p_", "_4", "42", "29"]),
        (".xlsx", [".x", "xl", "ls", "sx"]),
        ("foo()", ["fo", "oo", "o(", "()"]),
        ("a[]b", ["a[", "[]", "]b"]),
        ("a!=b", ["a!", "!=", "=b"]),
        ("中文，标点", ["中", "文", "标", "点", "中文", "文,", ",标", "标点"]),
        (r"x\y", ["x\\", "\\y"]),
        ("a*b", ["a*", "*b"]),
        ("C++", ["c+", "++"]),
        ("🔥🚀", ["🔥🚀"]),
        ("abc", ["ab", "bc"]),
        ("->", ["->"]),
        ("!=", ["!="]),
        ("[]", ["[]"]),
        ("a'b", ["a'", "'b"]),
        ("()", ["()"]),
        (r"变量\路径", ["变", "量", "路", "径", "变量", "量\\", "\\路", "路径"]),
    ],
)
def test_eighteen_symbol_probes(text: str, grams: list[str]) -> None:
    raw = raw_tokens_from_normalized(normalize_text(text))
    assert raw == grams
    encoded = build_search_tokens(text)
    assert encoded == [encode_search_token(tok) for tok in grams]


def test_cjk_unigram_and_non_cjk_single_char() -> None:
    assert is_cjk_char("滚") is True
    assert raw_tokens_from_normalized(normalize_text("滚")) == ["滚"]
    assert raw_tokens_from_normalized(normalize_text("a")) == []
    assert raw_tokens_from_normalized(normalize_text("1")) == []


def test_query_length_guards() -> None:
    with pytest.raises(QueryRejected):
        prepare_query_tokens("汉" * 300)
    long_tokens = " ".join(f"tok{i:03d}xx" for i in range(80))
    with pytest.raises(QueryRejected):
        prepare_query_tokens(long_tokens)
    assert prepare_query_tokens("灰度回滚")


def test_extract_excludes_thinking_tools_system_and_attachments() -> None:
    visible = extract_searchable_message_text(
        {
            "type": "ai",
            "data": {
                "content": [
                    {"type": "thinking", "thinking": "secret-thought-xyz"},
                    {"type": "text", "text": "公开回答 HTTP_429"},
                    {"type": "tool_use", "name": "shell", "input": {"cmd": "secret-tool"}},
                ],
                "additional_kwargs": {"reasoning_content": "hidden-reason"},
            },
        }
    )
    assert "公开回答" in visible
    assert "secret-thought-xyz" not in visible
    assert "secret-tool" not in visible
    assert extract_searchable_message_text({"role": "system", "content": "sys-secret"}) == ""
    assert (
        extract_searchable_message_text(
            {"role": "tool", "content": [{"type": "tool_result", "output": "tool-secret"}]}
        )
        == ""
    )
    user = extract_searchable_message_text(
        {
            "role": "user",
            "content": [
                {"type": "text", "text": "看这张图\n\n[附件] inbound/photo.png"},
                {
                    "type": "image_url",
                    "image_url": {"url": "data:image/png;base64,AAAA"},
                    "workspace_path": "inbound/photo.png",
                },
            ],
        }
    )
    assert "看这张图" in user
    assert "inbound/photo.png" not in user
    assert "base64" not in user


def test_long_tail_and_cross_window_tokens() -> None:
    body = ("INFO worker heartbeat status=ok 处理完成\n" * 4000)[: 40 * 1024]
    body += "UNIQUE_TAIL_KEYWORD_ZX9"
    shards = stream_token_shards(body)
    assert len(shards) == 1
    assert encode_search_token("zx") in shards[0]
    left = "a" * (SEARCH_STREAM_WINDOW_CHARS - 2)
    crossed = left + "跨窗短语" + "b" * 50
    raw = stream_raw_tokens(crossed)
    assert "跨窗" in raw
    assert "窗短" in raw
    assert "短语" in raw


def test_overflow_splits_shards() -> None:
    overflow = "".join(chr(0x4E00 + i) for i in range(34000))
    shards = stream_token_shards(overflow)
    assert len(shards) > 1
    assert all(len(shard) <= SEARCH_SHARD_MAX_TOKENS for shard in shards)
