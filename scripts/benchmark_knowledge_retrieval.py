"""Offline knowledge retrieval comparison. Run from the repository root.

HF_HUB_OFFLINE=1 uv run python scripts/benchmark_knowledge_retrieval.py
Set BENCH_MODEL to use another locally installed model. Requires fastembed and the pinned Git objects. No user
documents, graph expansion, reranker, LLM calls or production index writes.
"""

from __future__ import annotations

import os
import subprocess
import tempfile

from octop.infra.agents.providers.onnx_service import _local_model_snapshot, embed_texts
from octop.infra.knowledge.index import KnowledgeIndex

REVISION = "16c0ec839eaef1bbe807407c6e927c5b71b66679"
MODEL = os.environ.get("BENCH_MODEL", "BAAI/bge-small-zh-v1.5")
# Five questions per file. A hit needs the answer span in the specified source,
# after whitespace normalization. These are diagnostic labels, not human judgments.
CASES = {
    "README.md": [
        ("Where are bootstrap credentials written inside Docker?", "/data/.octop/credential.txt"),
        (
            "What are the minimum password requirements?",
            "at least 8 characters with letters and digits",
        ),
        ("Octop 的 Web 服务用什么框架？", "FastAPI + uvicorn"),
        ("Which remote object stores can hold expert files?", "COS/S3"),
        ("What routes Web, IM and cron turns without a message broker?", "HarnessProcessor"),
    ],
    "docs/configuration.md": [
        ("What is the systemd service memory ceiling by default?", "MemoryMax=75%"),
        ("Where is the signing secret saved on first startup?", "~/.octop/secrets/jwt_secret"),
        ("How can I relocate the application data directory?", "OCTOP_HOME` (absolute path)"),
        ("PostgreSQL 端口的环境变量是什么？", "OCTOP_DATABASE_PORT"),
        ("Where does the service install its resource limit override?", "15-resource-limits.conf"),
    ],
    "docs/architecture.md": [
        ("What team component handles ask_agent delegation?", "TeamManager"),
        ("Which browser chat transport replaced streaming SSE?", "Streaming chat is now WebSocket"),
        ("Where does locale resolution read browser language preferences?", "Accept-Language"),
        ("Which package owns agent memory DDL?", "Agent memory DDL is owned by octop-memory"),
        ("专家文件在本地的工作区目录在哪里？", "~/.octop/agents/<agent_id>/"),
    ],
    "docs/cli.md": [
        (
            "How do I launch a scheduled task immediately?",
            "run-now     Trigger a cron job immediately",
        ),
        ("What file persists command line selection state?", "~/.octop/cli_state.json"),
        ("Which CLI command restores the default login captcha?", "Clear stored captcha settings"),
        ("怎么离线轮换 JWT 签名密钥？", "rotate-jwt-secret"),
        ("Which switch prevents writes when previewing an operation?", "--dry-run"),
    ],
    "docs/user-guide.md": [
        ("本地模型换硬盘后如何让 Octop 识别已下载的模型？", "OLLAMA_MODELS"),
        ("运行一键安装脚本前需要准备 Python 环境吗？", "无需** 预先安装 Python"),
        ("模型测试连接失败时除了密钥还应该排查什么？", "账户是否有配额"),
        ("忘记管理员密码时通过什么方式恢复？", "可通过 CLI 重置"),
        ("如何用命令行查看所有用户？", "octop user list"),
    ],
    "docs/api.md": [
        ("Which endpoint reports the file size limit in bytes?", "max_upload_bytes"),
        (
            "What is the default agent MCP gateway token lifetime?",
            "default token lifetime is 24 hours",
        ),
        ("Which endpoint creates an expiring download for an in-app browser?", "/downloads/link"),
        ("How can I query server health without logging in?", '/health` | public | `{status: "ok"'),
        ("如何查询当前激活的模型和供应商？", "/models/active"),
    ],
}


def normalize(text: str) -> str:
    return " ".join(text.split()).casefold()


def documents() -> dict[str, str]:
    result = {}
    for path, cases in CASES.items():
        content = subprocess.check_output(["git", "show", f"{REVISION}:{path}"]).decode()
        for _, span in cases:
            if normalize(span) not in normalize(content):
                raise ValueError(f"missing answer in {path}: {span}")
        result[path] = content.strip()
    return result


def baseline_windows(text: str, *, size: int = 800, overlap: int = 120) -> list[str]:
    """Reproduce the fixed windows from a46413ab for the same corpus."""
    if size <= 0:
        raise ValueError("size must be positive")
    if overlap < 0 or overlap >= size:
        raise ValueError("overlap must be non-negative and smaller than size")
    content = text.strip()
    step = size - overlap
    chunks = []
    for start in range(0, len(content), step):
        chunks.append(content[start : start + size])
        if start + size >= len(content):
            break
    return chunks


def run() -> None:
    from types import SimpleNamespace
    from unittest.mock import patch

    from octop.infra.knowledge.chunk import units
    from octop.infra.knowledge.citations import strip_citations_marker
    from octop.infra.knowledge.retrieve import _format_context
    from octop.infra.knowledge.segments import group_metadata

    if _local_model_snapshot(MODEL) is None:
        raise SystemExit(f"Install {MODEL} locally before running the benchmark")
    corpus = documents()
    labels = [(path, q, normalize(a)) for path, cases in CASES.items() for q, a in cases]
    queries = embed_texts(MODEL, [q for _, q, _ in labels])
    base = SimpleNamespace(id="benchmark", name="Docs")
    results = {}
    contexts = {}
    with tempfile.TemporaryDirectory() as home:
        for mode in ("windows", "shared"):
            with patch.dict(os.environ, OCTOP_HOME=home):
                index = KnowledgeIndex(mode)
            count = chars = 0
            for path, content in corpus.items():
                parts = units(content, size=800, overlap=120) if mode == "shared" else []
                chunks = [part.text for part in parts] if parts else baseline_windows(content)
                unique = list(dict.fromkeys(chunks))
                count += len(unique)
                chars += sum(map(len, unique))
                vectors = dict(zip(unique, embed_texts(MODEL, unique), strict=True))
                embeddings = [vectors[text] for text in chunks]
                metadata = group_metadata(content, parts, embeddings, MODEL) if parts else None
                index.replace_doc_chunks(path, chunks, embeddings, metadata=metadata)
            if mode == "shared":
                print(mode, "passages", sum(index.graph_passage_counts().values()))

            ranks = []
            contexts[mode] = []
            for (path, _, answer), vector in zip(labels, queries, strict=True):
                hits = index.search(vector, k=8, doc_ids=corpus.keys())
                ranks.append(
                    next(
                        (
                            i
                            for i, h in enumerate(hits[:5], 1)
                            if h.doc_id == path and answer in normalize(h.text)
                        ),
                        0,
                    )
                )
                ranked = [
                    (base, h, SimpleNamespace(id=h.doc_id, filename=h.doc_id, path=h.doc_id))
                    for h in hits
                ]
                context = _format_context(ranked, char_budget=6000, locale="en")
                contexts[mode].append(answer in normalize(strip_citations_marker(context)))
            results[mode] = ranks
            print(
                mode,
                "inputs",
                count,
                "characters",
                chars,
                "Hit@1",
                ranks.count(1),
                "Hit@5",
                sum(bool(x) for x in ranks),
                "MRR@5",
                round(sum(1 / r for r in ranks if r) / len(ranks), 4),
                "answer in context",
                sum(contexts[mode]),
                "of",
                len(labels),
                flush=True,
            )
    print("Rank within top 5 (0 = miss), then evidence in budget (1 = yes)", *results, *contexts)
    for i, (path, q, _) in enumerate(labels):
        print(
            *(ranks[i] for ranks in results.values()),
            *(int(flags[i]) for flags in contexts.values()),
            path,
            q,
        )


if __name__ == "__main__":
    run()
