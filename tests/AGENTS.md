# Test Rules (`tests/`)

Scoped rules for Python tests. Supplements root [AGENTS.md](../AGENTS.md).

## Running Tests

Always use `uv run pytest`, never bare `pytest`:

```bash
uv run pytest -m "not live"            # full test suite (no LLM calls)
uv run pytest tests/unit -x -q         # unit tests, stop on first fail
uv run pytest tests/integration -x -q  # integration tests, stop on first fail
uv run pytest tests/unit/i18n -q       # backend/frontend i18n key parity
```

## Layout & Helpers

- `tests/unit/{db,cron,gateway,agents,api,cli,i18n,…}/` — fast isolated unit tests.
- `tests/integration/` — integration tests (`conftest.py`).
- `tests/support/` — shared helpers: `fakes`, `auth`, `http`, `scenarios`, `app`.
- When bumping DB migrations, update the schema version assertion in `tests/unit/db/test_db_pool.py` (currently `v == 29`).

## Cross-Platform CI (Linux & Windows)

CI runs on **both Linux and Windows**. Never assume POSIX paths (`/`, `/proc`, `/usr/bin/…`), `chmod` mode bits, or `~/.octop/...` strings in tests that run everywhere. Use `tmp_path` / `pathlib.Path`, `tests.support.fakes.fake_bin_path("tool")`, `monkeypatch.setenv("OCTOP_HOME", str(tmp_path))`, and `posix_only` guards where needed.

Full checklist: [cross-platform-tests.md](../docs/dev/cross-platform-tests.md).
