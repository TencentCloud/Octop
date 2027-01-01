"""Explicit memory maintenance commands for authenticated local chat users."""

from __future__ import annotations

import time
from pathlib import Path
from typing import TYPE_CHECKING, Any

from octop_harness.slash import SlashCommand, SlashSink

from octop.i18n import tr as full_tr
from octop.i18n.domains.slash import tr
from octop.infra.gateway.slash.ctx import SlashCtx, lang_of
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.utils.locale import Locale

if TYPE_CHECKING:
    from octop.infra.gateway.slash.dispatcher import SlashDispatcher


def _status_line(state: dict[str, Any], locale: str) -> str:
    phase = state["phase"]
    if phase in {"queued", "skipped"}:
        label = full_tr(f"slash.memory.{phase}", locale)
    else:
        label = full_tr(f"memory_slim.{phase}", locale)
    line = f"[{state['agent_id']}] {label}"
    started = state.get("started_at")
    if started:
        end = state.get("updated_at", started) if phase in {"done", "failed"} else time.time()
        line += " " + full_tr("memory_slim.elapsed", locale, seconds=max(0, int(end - started)))
    if phase == "deduplicating" and "scanned" in state and "total" in state:
        line += " " + full_tr(
            "memory_slim.scanned", locale, scanned=state["scanned"], total=state["total"]
        )
    report = state.get("report")
    sweep = state.get("sweep")
    if phase == "done" and isinstance(sweep, dict):
        from octop.infra.agents.memory.thread_cleanup import describe_sweep  # noqa: PLC0415

        line += "\n" + describe_sweep(sweep, locale)
    if phase == "done" and report and report.get("backend") == "postgres":
        line += "\n" + full_tr(
            "memory_slim.postgres_result",
            locale,
            candidates=report["candidates_deleted"],
            journal=report["journal_deleted"],
        )
    elif phase == "done" and report and report.get("operation") == "restore":
        line += "\n" + full_tr(
            "memory_slim.restore_result", locale, backup=Path(report["backup_path"]).name
        )
    elif phase == "done" and report:
        line += "\n" + full_tr(
            "memory_slim.result",
            locale,
            before=f"{report['before']['file_bytes'] / 1048576:.2f}",
            after=f"{report['after']['file_bytes'] / 1048576:.2f}",
            backup=Path(report["backup_path"]).name,
        )
    if phase == "failed":
        line += " " + full_tr("slash.memory.failure_hint", locale)
    return line


def _format_bytes(size: int) -> str:
    if abs(size) < 1048576:
        return f"{size / 1024:.1f} KB"
    return f"{size / 1048576:.2f} MB"


def _compact_result(stats: Any, locale: Locale) -> str:
    before = getattr(stats, "bytes_before", None)
    after = getattr(stats, "bytes_after", None)
    if before is None or after is None:
        line = tr("memory.compact_done_tables", locale, count=getattr(stats, "tables_done", 0))
    else:
        saved = before - after
        key = "memory.compact_done_saved" if saved > 0 else "memory.compact_done_unchanged"
        line = tr(
            key,
            locale,
            before=_format_bytes(before),
            after=_format_bytes(after),
            saved=_format_bytes(saved),
        )
    skipped = getattr(stats, "tables_skipped", ())
    if skipped:
        line += "\n" + tr("memory.compact_skipped", locale, tables=", ".join(skipped))
    return line


async def cmd_memory(d: SlashDispatcher, cmd: SlashCommand, ctx: SlashCtx, sink: SlashSink) -> None:
    lang = lang_of(ctx)
    # External IM user_id is the agent owner's persistence identity, NOT proof
    # that the sender is the owner. Do not authorize maintenance with that id.
    if not ThreadRegistry.is_virtual_channel(ctx.channel_type):
        await sink.text(tr("memory.trusted_chat", lang))
        return
    user = ctx.user_repo.get(ctx.user_id) if ctx.user_repo is not None else None
    if user is None or user.disabled or ctx.user_id <= 0:
        await sink.text(full_tr("memory_slim.forbidden", lang))
        return
    args = cmd.args.lower().split()
    is_slim = bool(args) and args[0] == "slim"
    is_compact = bool(args) and args[0] == "compact"
    flags = args[1:]
    valid_slim = (
        is_slim
        and len(flags) == len(set(flags))
        and set(flags) <= {"--all", "--confirm", "--delete-dirs"}
    )
    valid_compact = is_compact and len(flags) == len(set(flags)) and set(flags) <= {"--confirm"}
    if not valid_slim and not valid_compact and args != ["status"]:
        await sink.text(tr("memory.usage", lang))
        return
    if ctx.agent_manager is None:
        await sink.text(full_tr("memory_slim.not_ready", lang))
        return
    coordinator = ctx.agent_manager.memory_slim
    try:
        ensure = getattr(ctx.agent_manager, "ensure_expert_runtime", None)
        if callable(ensure):
            await ensure(ctx.agent_id)
        if args[0] == "slim":
            all_agents = "--all" in flags
            if "--confirm" not in flags:
                targets = coordinator.preview_chat(
                    ctx.agent_id, ctx.user_id, all_agents=all_agents, locale=lang
                )
                command = "/memory slim" + (" --all" if all_agents else "") + " --confirm"
                await sink.text(tr("memory.preview", lang, count=len(targets)))
                for target in targets:
                    await sink.text(f"- {target['name']} [{target['agent_id']}]")
                directories = coordinator.orphan_directories()
                if directories:
                    delete_command = command + " --delete-dirs"
                    await sink.text(tr("memory.orphan_dirs", lang, command=delete_command))
                    for directory in directories:
                        await sink.text(f"- {directory}")
                else:
                    await sink.text(tr("memory.orphan_dirs_none", lang))
                await sink.text(tr("memory.confirm_hint", lang, command=command))
                return
            count = coordinator.start_chat(
                ctx.agent_id,
                ctx.user_id,
                all_agents=all_agents,
                locale=lang,
                remove_directories="--delete-dirs" in flags,
            )
            await sink.text(tr("memory.accepted", lang, count=count))
            return
        if args[0] == "compact":
            if "--confirm" not in flags:
                await sink.text(tr("memory.compact_preview", lang))
                await sink.text(
                    tr("memory.confirm_hint", lang, command="/memory compact --confirm")
                )
                return
            import asyncio

            from octop.infra.agents.memory.compact_store import compact_agent_store

            stats = await asyncio.to_thread(
                compact_agent_store, ctx.agent_manager, ctx.agent_id, locale=lang
            )
            await sink.text(_compact_result(stats, lang))
            return
        snapshot = coordinator.chat_status(ctx.agent_id, ctx.user_id, locale=lang)
        states = snapshot["agents"]
        if not states:
            await sink.text(tr("memory.idle", lang))
            return
        await sink.text(
            tr(
                "memory.summary",
                lang,
                completed=sum(s["phase"] == "done" for s in states),
                total=len(states),
            )
        )
        for state in states:
            await sink.text(_status_line(state, lang))
    except ValueError as exc:
        await sink.text(str(exc))
