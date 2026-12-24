"""Unit tests for the standalone PR 0 thread-search benchmark harness."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPT_PATH = REPO_ROOT / "scripts" / "bench_thread_search.py"


def _load_bench():
    spec = importlib.util.spec_from_file_location("bench_thread_search", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


bench = _load_bench()


def test_normalize_text_nfkc_casefold_and_whitespace() -> None:
    assert bench.normalize_text("  HTTP_429\t中文，标点  ") == "http_429 中文,标点"
    assert bench.normalize_text("C++") == "c++"


def test_encode_search_token_matches_probe_hex() -> None:
    assert bench.encode_search_token("灰度") == "xe781b0e5baa6"
    assert bench.encode_search_token("!=") == "x213d"
    assert bench.encode_search_token("x\\") == "x785c"
    assert bench.encode_search_token("🔥🚀") == "xf09f94a5f09f9a80"


@pytest.mark.parametrize(
    ("ch", "expected"),
    [
        ("滚", True),
        ("薄", True),
        ("的", True),
        ("a", False),
        ("1", False),
        ("!", False),
        ("🔥", False),
    ],
)
def test_is_cjk_char(ch: str, expected: bool) -> None:
    assert bench.is_cjk_char(ch) is expected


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
def test_token_probes_raw_grams(text: str, grams: list[str]) -> None:
    raw = bench.raw_tokens_from_normalized(bench.normalize_text(text))
    assert raw == grams
    encoded = [bench.encode_search_token(tok) for tok in raw]
    assert all(tok.startswith("x") and tok[1:] == tok[1:].lower() for tok in encoded)
    shards = bench.stream_token_shards(text)
    assert shards == [encoded]


def test_non_cjk_single_char_does_not_emit_unigram() -> None:
    assert bench.raw_tokens_from_normalized(bench.normalize_text("a")) == []
    assert bench.raw_tokens_from_normalized(bench.normalize_text("1")) == []
    assert bench.is_single_char_title_only(bench.normalize_text("a")) is True
    assert bench.is_single_char_title_only(bench.normalize_text("滚")) is False


def test_query_length_guards() -> None:
    with pytest.raises(bench.QueryRejected):
        bench.prepare_query("汉" * 300)
    long_tokens = " ".join(f"tok{i:03d}xx" for i in range(80))
    with pytest.raises(bench.QueryRejected):
        bench.prepare_query(long_tokens)
    plan = bench.prepare_query("灰度回滚")
    assert plan["tokens"]
    assert plan["single_char_title_only"] is False


def test_long_repetitive_message_stays_in_one_shard() -> None:
    line = "INFO worker heartbeat status=ok 处理完成\n"
    body = (line * 4000)[: 40 * 1024] + "UNIQUE_TAIL_KEYWORD_ZX9"
    shards = bench.stream_token_shards(body)
    assert len(shards) == 1
    encoded_tail = bench.encode_search_token("zx")
    assert encoded_tail in shards[0]


def test_window_boundary_phrase_is_tokenized() -> None:
    left = "a" * (bench.WINDOW_CHARS - 2)
    body = left + "跨窗短语" + "b" * 50
    raw = bench.stream_raw_tokens(body)
    assert "跨窗" in raw
    assert "窗短" in raw
    assert "短语" in raw
    shards = bench.stream_token_shards(body)
    assert len(shards) == 1


def test_overflow_message_splits_into_multiple_shards() -> None:
    overflow = "".join(chr(0x4E00 + i) for i in range(34000))
    shards = bench.stream_token_shards(overflow)
    assert len(shards) > 1
    assert all(len(shard) <= bench.MAX_TOKENS_PER_SHARD for shard in shards)


def test_scattered_bigrams_are_rejected_by_verifier() -> None:
    plan = bench.prepare_query("灰度回滚")
    assert bench.verify_text(bench.normalize_text("灰度 xx 度回 yy 回滚"), plan) is False
    assert bench.verify_text(bench.normalize_text("please 灰度回滚 now"), plan) is True


def test_sqlite_correctness_suite_matches_naive_oracle(tmp_path: Path) -> None:
    report = bench.run_correctness_sqlite(tmp_path, "fallback")
    assert report["ok"] is True, report["failures"]
    assert report["passed"] == report["total"]
    assert report["total"] >= 50


def test_files_keyset_scan_skips_empty_artifacts(tmp_path: Path) -> None:
    store = bench.PrimaryStore(tmp_path / "octop.db")
    threads = [
        bench.ThreadRec("t000003", "agent01", 1, 0, 30, "c", ["keep/c.txt"]),
        bench.ThreadRec("t000002", "agent01", 1, 0, 20, "b", []),
        bench.ThreadRec("t000001", "agent01", 1, 0, 10, "a", ["keep/a.txt"]),
    ]
    store.load_corpus(threads, [])
    rows = list(store.iter_artifact_rows(batch_size=1))
    store.close()
    assert [str(r["thread_id"]) for r in rows] == ["t000003", "t000001"]


def test_sqlite_sharded_join_finds_split_tokens(tmp_path: Path) -> None:
    overflow = "".join(chr(0x4E00 + i) for i in range(34000))
    text = "STARTWORD " + overflow[:20000] + " 边界短语 " + overflow[20000:] + " ENDWORD"
    shards = bench.stream_token_shards(text)
    assert len(shards) > 1
    thread = bench.ThreadRec("t000001", "agent01", 1, 0, 10, "overflow")
    docs = bench._docs_from_threads([thread], {"t000001": [text]})
    index = bench.SqliteSearchIndex(tmp_path / "octop.db.search.db", fts_mode="fallback")
    try:
        index.index_docs(docs)
        assert index.has_sharded_rows() is True
        tokens = bench.prepare_query("STARTWORD ENDWORD")["tokens"]
        found = index.token_hits_for_sharded(tokens)
        assert found
        assert all(set(tokens) <= hit_toks for hit_toks in found.values())
        rows = index.sharded_candidate_rows(tokens)
        assert len(rows) == 1
        assert int(rows[0]["chunk_no"]) == 0
    finally:
        index.close()


def test_pg_exact_lexeme_rejects_substring() -> None:
    tsv = "'x616263' 'x9999'"
    assert bench.pg_tsvector_has_lexeme(tsv, "x616263") is True
    assert bench.pg_tsvector_has_lexeme(tsv, "x6162") is False
    assert "x6162" in tsv


def test_cli_correctness_sqlite_smoke(tmp_path: Path) -> None:
    rc = bench.main(
        [
            "--mode",
            "correctness",
            "--db",
            "sqlite",
            "--fts-mode",
            "fallback",
            "--workdir",
            str(tmp_path),
        ]
    )
    assert rc == 0
