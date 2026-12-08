"""Enforce the import boundaries described in AGENTS.md §5.

Every ``import`` in ``src/octop`` (including lazy imports inside functions and
``TYPE_CHECKING`` blocks) is checked against per-layer rules. Existing
violations live in ``KNOWN_VIOLATIONS``; that list may only shrink — a listed
pair that no longer occurs fails the test so the entry gets removed.
"""

from __future__ import annotations

import ast
from dataclasses import dataclass
from pathlib import Path

SRC = Path(__file__).resolve().parents[2] / "src" / "octop"


@dataclass(frozen=True)
class Rule:
    """Files under ``scope`` may not import ``octop.*`` modules matched by the rule."""

    scope: str  # path relative to src/octop; a directory ends with "/"
    forbidden: tuple[str, ...] = ()  # module prefixes that are banned
    allowed_only: tuple[str, ...] | None = None  # if set, the only octop.* prefixes allowed
    why: str = ""


RULES: tuple[Rule, ...] = (
    Rule("config.py", forbidden=("octop.infra", "octop.api", "octop.cli", "octop.launch")),
    Rule("i18n/", allowed_only=("octop.i18n", "octop.infra.utils"), why="i18n is a leaf"),
    Rule("infra/", forbidden=("octop.api", "octop.cli", "octop.launch"), why="domain → transport"),
    Rule("infra/utils/", allowed_only=("octop.infra.utils",), why="utils is a leaf"),
    Rule(
        "infra/db/repos/",
        allowed_only=("octop.infra.db", "octop.infra.utils"),
        why="repos are SQL only",
    ),
    Rule("api/", forbidden=("octop.cli", "octop.launch")),
    Rule("api/", forbidden=("octop.infra.db.repos",), why="routers go through server.services"),
    Rule("cli/", forbidden=("octop.api",), why="use launch.py for `octop run`"),
)

# (file relative to src/octop, imported module). Shrink only — fix, then delete the entry.
KNOWN_VIOLATIONS: frozenset[tuple[str, str]] = frozenset(
    {
        # infra/utils → domain
        ("infra/utils/env_file.py", "octop.infra.desktop"),
        # infra/db/repos → domain constants / types
        ("infra/db/repos/agents.py", "octop.infra.users.groups"),
        ("infra/db/repos/bridge_connections.py", "octop.infra.users.groups"),
        ("infra/db/repos/connectors.py", "octop.infra.users.groups"),
        ("infra/db/repos/cron.py", "octop.infra.cron.task_type"),
        ("infra/db/repos/knowledge.py", "octop.infra.knowledge.relpath"),
        ("infra/db/repos/knowledge.py", "octop.infra.users.groups"),
        ("infra/db/repos/trajectory_events.py", "octop.infra.history.trajectory.types"),
        ("infra/db/repos/user_roles.py", "octop.infra.users.permissions"),
        # api → infra/db/repos
        ("api/common/usage_xlsx.py", "octop.infra.db.repos.usage"),
        ("api/routers/backup.py", "octop.infra.db.repos.audit"),
        ("api/routers/connectors.py", "octop.infra.db.repos.connectors"),
        ("api/routers/cron.py", "octop.infra.db.repos._base"),
        ("api/routers/invites.py", "octop.infra.db.repos.invites"),
        ("api/routers/invites.py", "octop.infra.db.repos.user_roles"),
        ("api/routers/memory_sharing.py", "octop.infra.db.repos.agents"),
        ("api/routers/proactive_care.py", "octop.infra.db.repos.proactive_care_config"),
        ("api/routers/security.py", "octop.infra.db.repos.audit"),
        ("api/routers/setup.py", "octop.infra.db.repos.user_roles"),
        ("api/routers/skill_packages.py", "octop.infra.db.repos.skill_packages"),
        ("api/routers/user_roles.py", "octop.infra.db.repos.user_roles"),
        ("api/routers/users.py", "octop.infra.db.repos.user_roles"),
    }
)


def _matches(module: str, prefix: str) -> bool:
    return module == prefix or module.startswith(prefix + ".")


def _in_scope(rel: str, scope: str) -> bool:
    return rel.startswith(scope) if scope.endswith("/") else rel == scope


def _is_module(name: str) -> bool:
    path = SRC.parent.joinpath(*name.split("."))
    return path.with_suffix(".py").is_file() or (path / "__init__.py").is_file()


def _imports(source: str, package: tuple[str, ...]) -> set[str]:
    """Absolute ``octop.*`` module names imported anywhere in ``source``."""
    found: set[str] = set()
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            found.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            if node.level:
                base = package[: len(package) - (node.level - 1)]
                module = ".".join((*base, node.module) if node.module else base)
            else:
                module = node.module or ""
            found.add(module)
            # `from octop.infra.db import repos` imports the submodule octop.infra.db.repos.
            found.update(
                f"{module}.{alias.name}"
                for alias in node.names
                if _is_module(f"{module}.{alias.name}")
            )
    return {m for m in found if _matches(m, "octop")}


def _violations() -> set[tuple[str, str, str]]:
    out: set[tuple[str, str, str]] = set()
    for path in SRC.rglob("*.py"):
        rel = path.relative_to(SRC).as_posix()
        if rel.startswith("dashboard/"):
            continue
        rules = [r for r in RULES if _in_scope(rel, r.scope)]
        if not rules:
            continue
        package = path.relative_to(SRC.parent).with_suffix("").parts[:-1]
        for module in _imports(path.read_text(encoding="utf-8"), package):
            for rule in rules:
                bad = any(_matches(module, p) for p in rule.forbidden)
                if rule.allowed_only is not None:
                    bad = bad or not any(_matches(module, p) for p in rule.allowed_only)
                if bad:
                    out.add((rel, module, f"{rule.scope}: {rule.why}".rstrip(": ")))
    return out


def test_every_import_form_resolves_to_the_same_module() -> None:
    package = ("octop", "api", "routers")
    forms = [
        "import octop.infra.db.repos",
        "from octop.infra.db import repos",
        "from octop.infra.db.repos import audit",
        "from ...infra.db import repos",
    ]
    for source in forms:
        assert any(_matches(m, "octop.infra.db.repos") for m in _imports(source, package)), source
    assert "octop.api" in _imports("from octop import api", ("octop", "infra"))
    # Names that are not submodules stay attribute imports.
    assert _imports("from octop.infra.db.repos.audit import ACTOR_ADMIN", package) == {
        "octop.infra.db.repos.audit"
    }


def test_no_new_import_boundary_violations() -> None:
    new = sorted(v for v in _violations() if (v[0], v[1]) not in KNOWN_VIOLATIONS)
    assert not new, "Import boundary violations (AGENTS.md §5):\n" + "\n".join(
        f"  src/octop/{f} imports {m}  [{rule}]" for f, m, rule in new
    )


def test_known_violations_are_still_real() -> None:
    current = {(f, m) for f, m, _ in _violations()}
    stale = sorted(KNOWN_VIOLATIONS - current)
    assert not stale, "Fixed — remove from KNOWN_VIOLATIONS:\n" + "\n".join(
        f"  {f} -> {m}" for f, m in stale
    )
