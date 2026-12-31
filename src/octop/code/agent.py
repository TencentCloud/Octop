"""Build the in-process coding agent behind ``octop code``.

It borrows an expert's providers, persona and skills, but its tools work in the
project directory. The expert's own files are mounted separately, so sessions and
checkpoints never land in the project.
"""

from __future__ import annotations

import inspect
from importlib.resources import files
from pathlib import Path
from typing import Any, cast

from octop_harness import HarnessAgent, HarnessAgentConfig
from octop_harness.subagents.loader import parse_agent_markdown

from octop.code.paths import ProjectPaths
from octop.code.shell import ProjectShell
from octop.infra.agents.builtin_skills import effective_skills_disabled
from octop.infra.agents.memory.backend import memory_backend_from_agent_config
from octop.infra.agents.memory.thread_cleanup import runtime_memory_namespace_for
from octop.infra.agents.middleware.project_workspace import iter_project_instructions
from octop.infra.agents.providers.store import ProviderStore
from octop.infra.agents.settings.profile import parse_config_json
from octop.infra.agents.workspace.dir import (
    system_files_path_from_config,
    workspace_dir_from_config_json,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.locale import resolve_user_locale

# Every tool that changes the machine or sends data off it asks first.
APPROVAL_TOOLS = (
    "write_file",
    "edit_file",
    "delete",
    "execute",
    "web_fetch",
    "tavily_search",
    "brave_search",
    "deepseek_search",
    "google_search",
    "kimi_search",
    "yuanbao_search",
    "searchfree_search",
    "you_search",
)

# Not part of a coding session.
DISABLED_TOOLS = frozenset(
    {
        "browser_use",
        "desktop_screenshot",
        "send_file_to_user",
        "read_env_file",
        "write_env_file",
    }
)

_PROMPT = """Active project instructions for this coding session override the workspace defaults.
You are a coding agent working in the user's project directory: {project}
File tools see that directory as "/": write /src/app.py, never the full host path.
In shell commands the working directory is the project; use relative paths there,
because "/name" means the host root.

This is a terminal session: you read, edit and run things yourself with your
tools, and the user approves each change. The expert files below give you a name,
a voice and domain knowledge. They may have been written for a web chat, so this
paragraph wins over them: ignore instructions to only print commands, to point at
buttons such as "Run in terminal", or about [Terminal context] and [AUTOPILOT].
Never finish by asking the user to run or paste a command: run it yourself."""

_PROJECT_GUIDE_CHARS = 32_000
# Later entries win a name clash. Project skills sit after the expert's own.
_PROJECT_SKILL_DIRS = (".agents/skills", ".octop/skills")


def _system_prompt(project: Path, *, trusted: bool = True, extra: tuple[Path, ...] = ()) -> str:
    prompt = _PROMPT.format(project=project)
    if extra:
        listed = ", ".join(str(path) for path in extra)
        prompt += (
            "\nAdded directories are available by their host paths: "
            f"{listed}. Use those host paths in file tools."
        )
    if not trusted:
        return prompt
    # Allow up to four UTF-8 bytes per character while keeping the CLI's character cap.
    for name, text in iter_project_instructions(project, max_bytes=4 * _PROJECT_GUIDE_CHARS):
        prompt += (
            f"\n\nThe project's own instructions, from {name}:\n\n{text[:_PROJECT_GUIDE_CHARS]}"
        )
    return prompt


def project_skill_dirs(project: Path) -> list[str]:
    """Skill roots that belong to this project, in override order."""
    found: list[str] = []
    for relative in _PROJECT_SKILL_DIRS:
        path = project / relative
        root = project / relative.split("/")[0]
        if path.is_dir() and not path.is_symlink() and not root.is_symlink():
            found.append(f"/{relative}")
    return found


def _memory_namespace(services: Any, agent_id: str) -> str:
    """Same memory namespace the expert uses in web and IM chat."""
    listing = getattr(services.agent_repo, "list_all", None)
    rows = listing(include_disabled=True) if callable(listing) else []
    if not isinstance(rows, list):
        rows = []
    return runtime_memory_namespace_for(agent_id, rows)


def _memory_kwargs(services: Any, cfg: dict[str, Any], home: Path) -> dict[str, Any]:
    """Use this expert's memory settings. Missing keys keep the harness defaults."""
    raw = cfg.get("memory")
    mem = raw if isinstance(raw, dict) else {}
    out: dict[str, Any] = {}
    for key in ("memory_enabled", "memory_capture_enabled", "memory_recall_inject_enabled"):
        if isinstance(mem.get(key), bool):
            out[key] = mem[key]
    if isinstance(mem.get("extract_on_session_end"), bool):
        out["memory_extract_on_session_end"] = mem["extract_on_session_end"]
    if isinstance(mem.get("extract_max_tokens"), int) and not isinstance(
        mem.get("extract_max_tokens"), bool
    ):
        out["memory_extract_max_tokens"] = mem["extract_max_tokens"]
    if mem.get("extract_thinking") in ("auto", "off", "on"):
        out["memory_aux_thinking"] = mem["extract_thinking"]
    config = getattr(services, "config", None)
    if config is not None and hasattr(config, "database"):
        out.update(memory_backend_from_agent_config(cfg, octop_config=config, workspace_dir=home))
    return out


def _expert_has_subagents(home: Path, system_files: str) -> bool:
    """Whether this expert already defines subagent markdown."""
    roots = [home / "agents"]
    if system_files:
        roots.append(home / system_files / "agents")
    for root in roots:
        if not root.is_dir() or root.is_symlink():
            continue
        for path in root.rglob("*.md"):
            if path.name.lower() != "readme.md" and not path.is_symlink():
                return True
    return False


def _fallback_subagent(language: str) -> dict[str, Any]:
    """The packaged general-purpose subagent, used when the expert defines none.

    deepagents would otherwise add its own general-purpose subagent, and that
    default does not go through the harness tool filter.
    """
    lang = "zh" if language.lower().startswith("zh") else "en"
    path = files("octop_harness").joinpath("builtin", "agents", lang, "general-purpose.md")
    text = path.read_text(encoding="utf-8")
    spec = parse_agent_markdown(text, path_fragment="agents/general-purpose.md")
    if spec is None:
        return {
            "name": "general-purpose",
            "description": "General-purpose subagent for an isolated multi-step task.",
            "system_prompt": "Complete the assigned task and return a short summary.",
        }
    return dict(spec)


def project_backend(
    project: Path,
    home: Path,
    shell: ProjectShell | None = None,
    extra: tuple[Path, ...] | list[Path] = (),
) -> ProjectPaths:
    """Project files at virtual ``/``, expert files on their host path."""
    return ProjectPaths(project, home, shell, extra=extra)


def _mcp_setup(services: Any, row: Any, user_id: int) -> tuple[dict[str, Any], list[str] | None]:
    """Expert MCP servers the coding turn may use. Missing connector repos mean none."""
    repo = getattr(services, "connector_repo", None)
    secrets = getattr(services, "secret_repo", None)
    settings = getattr(services, "settings_repo", None)
    config = getattr(services, "config", None)
    paths = getattr(services, "paths", None)
    if repo is None or secrets is None or settings is None or config is None or paths is None:
        return {}, None
    if not hasattr(config, "database"):
        return {}, None

    from octop.infra.agents.settings.profile import id_list_from_row
    from octop.infra.connectors.builder import build_mcp_server_configs_for_user
    from octop.infra.connectors.service import ConnectorService
    from octop.infra.utils.env_file import env_file_path, load_env_file, overlay_stdio_mcp_configs

    svc = ConnectorService(repo=repo, secret_repo=secrets, settings_repo=settings, config=config)
    configs = build_mcp_server_configs_for_user(
        svc=svc,
        connector_repo=repo,
        user_id=user_id,
        agent_id=row.agent_id,
        agent_user_id=row.user_id,
        config=config,
        log=False,
    )
    custom = svc.custom_harness_configs(user_id)
    for name, spec in custom.items():
        if isinstance(spec, dict) and spec.get("transport"):
            configs[name] = spec
    configs = overlay_stdio_mcp_configs(configs, load_env_file(env_file_path(paths.root)))
    usable = {
        name: spec
        for name, spec in configs.items()
        if isinstance(spec, dict) and spec.get("transport")
    }
    picked = svc.merge_turn_mcp_servers(
        user_id,
        None,
        extra_defaults=id_list_from_row(row, "mcp_servers"),
        agent_owner_id=row.user_id,
    )
    defaults = [name for name in (picked or []) if name in usable]
    return usable, defaults or None


def supports_project_sessions() -> bool:
    """Resume needs both the per-turn directory and nested approval events."""
    return {"configurable", "subgraphs"} <= inspect.signature(
        HarnessAgent.resume_hitl
    ).parameters.keys()


def build_coding_agent(
    services: Any,
    *,
    agent_id: str,
    user_id: int,
    project: Path,
    shell: ProjectShell | None = None,
    trust_project: bool = True,
    extra_dirs: list[Path] | tuple[Path, ...] = (),
) -> HarnessAgent:
    """Return a harness agent for *project*. The caller owns it and must ``aclose`` it."""
    row = services.agent_repo.get(agent_id)
    user = services.user_repo.get(user_id)
    if row is None or user is None or (row.user_id != user_id and user.role != "admin"):
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    if row.kind != "expert":
        raise OctopError(
            ErrorCode.WORKSPACE_OP_UNSUPPORTED, f"{row.kind} experts cannot run octop code"
        )

    language = resolve_user_locale(user_repo=services.user_repo, user_id=user_id)
    if not supports_project_sessions():
        from octop.i18n import tr

        raise OctopError(ErrorCode.AGENT_FAILED, tr("code_cli.harness_required", language))

    project = project.resolve()
    home = workspace_dir_from_config_json(
        row.config_json, paths=services.paths, agent_id=agent_id, ensure=False
    ).resolve()
    if not home.is_dir():
        raise OctopError(ErrorCode.NOT_FOUND, f"expert directory {home} does not exist")

    store = ProviderStore(provider_repo=services.provider_repo, paths=services.paths)
    providers = store.build_harness_configs()
    if not providers:
        raise OctopError(ErrorCode.AGENT_FAILED, "no usable model provider is configured")

    cfg = parse_config_json(row.config_json)
    # Same order as chat: the expert's pinned model, the active model, the first usable one.
    active = "/".join(part or "" for part in services.settings_repo.get_active_model())
    model = (
        store.resolve_explicit_default_model(row, cfg)
        or (active if store.is_model_ref_usable(active) else None)
        or store.resolve_first_model_ref()
    )

    extra = tuple(path.resolve() for path in extra_dirs)
    backend = project_backend(project, home, shell, extra=extra)
    if shell is not None:
        shell.set_writable([project, *extra])
    approval = {"allowed_decisions": ["approve", "reject"]}
    mcp_configs, mcp_defaults = _mcp_setup(services, row, user_id)
    system_files = system_files_path_from_config(cfg)
    # An expert with its own agents keeps them. Otherwise pin the packaged
    # general-purpose subagent so the harness tool filter still applies.
    subagents = (
        None if _expert_has_subagents(home, system_files) else [_fallback_subagent(language)]
    )
    from octop.code.lsp import lsp_tools
    from octop.code.plugins import coding_plugins
    from octop.infra.agents.middleware.reasoning import ReasoningRequestMiddleware

    plugin_tools, plugin_middleware = coding_plugins(services, cfg)
    tools = [*lsp_tools(project), *plugin_tools]
    interrupt = dict.fromkeys(APPROVAL_TOOLS, approval)
    for tool in plugin_tools:
        name = str(getattr(tool, "name", "") or "")
        if name:
            interrupt[name] = approval
    from octop.code.hooks import HookMiddleware, HookRunner
    from octop.code.settings import bind_agent, harness_mcp_spec, load_settings
    from octop.infra.utils.json_file import JsonFileCorruptError

    try:
        code_settings = load_settings(services.paths.root, project, trusted=trust_project)
    except JsonFileCorruptError as exc:
        raise OctopError(
            ErrorCode.AGENT_FAILED, f"settings file is not valid JSON: {exc.path}"
        ) from exc
    for name, spec in code_settings.mcp_servers.items():
        converted = harness_mcp_spec(spec)
        if converted is not None:
            mcp_configs[name] = converted
    settings_defaults = [name for name in code_settings.mcp_servers if name in mcp_configs]
    if settings_defaults:
        mcp_defaults = list(dict.fromkeys([*(mcp_defaults or []), *settings_defaults]))
    hooks = HookRunner(
        code_settings.hooks,
        project=project,
        disabled=code_settings.disable_all_hooks,
    )
    middleware = [ReasoningRequestMiddleware(), *plugin_middleware, HookMiddleware(hooks)]
    agent = HarnessAgent(
        HarnessAgentConfig(
            name=f"code-{agent_id}",
            workspace_dir=home,
            system_files_path=system_files,
            providers=providers,
            default_model=model,
            language=language,
            default_timezone=services.config.default_timezone,
            backend=backend,
            system_prompt=(
                _system_prompt(project, trusted=trust_project, extra=extra)
                + "\n\nImages the user attaches are copied to "
                + f"{home}/code-attachments/. The message names that path. "
                + "Read it with read_file when you need the pixels again. "
                + "The original clipboard path is outside the project and cannot be read."
                + "\nLanguage-server tools are lsp_diagnostics, lsp_hover, "
                + "lsp_definition and lsp_references. Use them when a compiler "
                + "error or a symbol lookup would help."
            ),
            # Harness drops ``interrupt_on`` until an expert is bootstrapped.
            bootstrap_enabled=False,
            interrupt_on=interrupt,
            tools=tools,
            middleware=middleware,
            tools_disabled=DISABLED_TOOLS,
            subagents_auto_load=True,
            subagents=cast(Any, subagents),
            skills_disabled=frozenset(effective_skills_disabled(cfg)),
            skills_dir=(project_skill_dirs(project) or None) if trust_project else None,
            memory_namespace=_memory_namespace(services, agent_id),
            mcp_server_configs=mcp_configs,
            mcp_default_servers=mcp_defaults,
            **_memory_kwargs(services, cfg, home),
        )
    )
    bind_agent(agent, code_settings, hooks)
    return agent
