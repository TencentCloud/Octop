import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Bot, FileText, Plug, Sparkles, Terminal } from "lucide-react";
import { cn } from "@octop/ui";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import type { SlashMenuGroup } from "@/utils/slashCategories";
import { incomingShareProps } from "@/components/SharedResourceBadge";
import type { SlashMenuItem } from "../hooks/useSlashMentionInput";
import {
  workspaceMentionHintState,
  type WorkspaceMentionHint,
} from "../utils/fileMention";
import {
  ConnectorFace,
  type ChatConnectorOption,
} from "./ConnectorPickerPopover";
import ExpertAgentAvatar, { type ChatAgentOption } from "./ExpertAgentAvatar";
import { mentionPickKey, type MentionPick } from "./MentionPickerMenu";

const PANEL_CLASS =
  "absolute right-0 bottom-[calc(100%+6px)] left-0 z-40 flex max-h-[min(320px,42vh)] flex-col overflow-hidden rounded-2xl border border-border/45 bg-popover/98 shadow-lg backdrop-blur-sm animate-[chatShortcutFadeIn_0.12s_ease] dark:border-white/8 dark:bg-zinc-900/98";

const SECTION_HEADER_CLASS =
  "px-2.5 pt-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground";

const ROW_BASE_CLASS =
  "flex h-8.5 w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 text-left text-[13px] text-foreground transition-colors disabled:cursor-not-allowed disabled:opacity-45";

const HINT_KEYS: Record<WorkspaceMentionHint, string> = {
  searching: "mention.searching",
  need_agent: "mention.filesNeedAgent",
  failed: "mention.filesFailed",
  typeToSearch: "mention.typeToSearch",
  typeMore: "mention.typeMore",
  filesEmpty: "mention.filesEmpty",
  filesTruncated: "mention.filesTruncated",
};

const HINT_FALLBACK: Record<WorkspaceMentionHint, string> = {
  searching: "正在搜索工作区文件…",
  need_agent: "请先打开项目以引用文件",
  failed: "搜索工作区文件失败",
  typeToSearch: "输入文件名搜索",
  typeMore: "继续输入以搜索文件",
  filesEmpty: "没有匹配的文件",
  filesTruncated: "工作区文件较多，仅展示部分匹配项",
};

interface ProjectComposerSuggestionMenuProps {
  mode: "slash" | "mention";
  activeIndex: number;
  disabled?: boolean;
  // Slash mode
  slashGroups?: SlashMenuGroup<SlashMenuItem>[] | null;
  slashFlatItems?: SlashMenuItem[];
  onSlashSelect: (command: string) => void;
  onSlashHover: (index: number) => void;
  // Mention mode
  mentionItems?: MentionPick[];
  mentionQuery?: string;
  connectors?: ChatConnectorOption[];
  agents?: ChatAgentOption[];
  subagents?: AgentSubagentSummary[];
  filesLoading?: boolean;
  filesError?: "need_agent" | "failed" | null;
  filesTruncated?: boolean;
  onMentionSelect: (pick: MentionPick) => void;
  onMentionHover: (index: number) => void;
}

function parentDirLabel(path: string): string | null {
  const idx = path.lastIndexOf("/");
  if (idx <= 0) return null;
  return path.slice(0, idx);
}

export function ProjectComposerSuggestionMenu({
  mode,
  activeIndex,
  disabled = false,
  slashGroups = null,
  slashFlatItems = [],
  onSlashSelect,
  onSlashHover,
  mentionItems = [],
  mentionQuery = "",
  connectors = [],
  agents = [],
  subagents = [],
  filesLoading = false,
  filesError = null,
  filesTruncated = false,
  onMentionSelect,
  onMentionHover,
}: ProjectComposerSuggestionMenuProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const active = container.querySelector('[aria-selected="true"]');
    if (
      active instanceof HTMLElement &&
      typeof active.scrollIntoView === "function"
    ) {
      active.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, mode, slashFlatItems.length, mentionItems.length]);

  const mentionSections = useMemo(() => {
    if (mode !== "mention") return [];
    const labels: Record<MentionPick["kind"], string> = {
      connector: t("mention.connectors", "连接器"),
      agent: t("mention.experts", "专家"),
      subagent: t("mention.subagents", "子代理"),
      file: t("mention.files", "文件"),
    };
    const grouped: Array<{
      key: string;
      label: string;
      items: Array<{ item: MentionPick; flatIndex: number }>;
    }> = [];
    mentionItems.forEach((item, flatIndex) => {
      const last = grouped[grouped.length - 1];
      if (!last || last.key !== item.kind) {
        grouped.push({
          key: item.kind,
          label: labels[item.kind],
          items: [{ item, flatIndex }],
        });
      } else {
        last.items.push({ item, flatIndex });
      }
    });
    return grouped;
  }, [mode, mentionItems, t]);

  const fileCount = useMemo(
    () => mentionItems.filter((item) => item.kind === "file").length,
    [mentionItems],
  );

  const mentionHint =
    mode === "mention"
      ? workspaceMentionHintState({
          query: mentionQuery,
          loading: filesLoading,
          error: filesError,
          fileCount,
          truncated: filesTruncated,
          minChars: 0,
        })
      : null;

  const renderSkeletonRows = () => (
    <div className="space-y-1 px-1.5 py-1.5" aria-hidden="true">
      {[0, 1, 2, 3].map((row) => (
        <div
          key={row}
          className="flex h-8.5 items-center gap-2 rounded-lg px-2.5"
        >
          <div className="size-4 shrink-0 animate-pulse rounded bg-muted/70" />
          <div
            className={cn(
              "h-3 animate-pulse rounded bg-muted/70",
              row % 2 === 0 ? "w-2/5" : "w-3/5",
            )}
          />
        </div>
      ))}
    </div>
  );

  const renderMentionIcon = (item: MentionPick): ReactNode => {
    if (item.kind === "file") {
      return (
        <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-sky-500/12 text-sky-600 dark:bg-sky-400/14 dark:text-sky-300">
          <FileText size={12} strokeWidth={2} />
        </span>
      );
    }
    if (item.kind === "connector") {
      const c = connectors.find((x) => x.mcp_server_name === item.name);
      return (
        <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-muted/80">
          {c ? (
            <ConnectorFace
              kind={c.kind}
              avatarIcon={c.avatar_icon}
              avatarUrl={c.avatar_url}
              size={14}
            />
          ) : (
            <Plug size={12} className="text-muted-foreground" />
          )}
        </span>
      );
    }
    if (item.kind === "subagent") {
      return (
        <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-teal-500/12 text-teal-600 dark:bg-teal-400/14 dark:text-teal-300">
          <Bot size={12} strokeWidth={2} />
        </span>
      );
    }
    const agent = agents.find((a) => a.agent_id === item.agent_id);
    return (
      <ExpertAgentAvatar
        iconName={agent?.icon_name}
        iconUrl={agent?.icon_url}
        color={agent?.color}
        size={20}
        iconSize={11}
        muted
        managedRunner={agent?.managed_runner}
        {...incomingShareProps(agent)}
      />
    );
  };

  const renderMentionDetail = (item: MentionPick): string | null => {
    if (item.kind === "file") return parentDirLabel(item.path);
    if (item.kind === "subagent") {
      const sub = subagents.find((s) => s.slug === item.slug);
      return sub?.description || `@${item.slug}`;
    }
    if (item.kind === "connector") return item.name;
    return null;
  };

  const renderSlashRow = (item: SlashMenuItem, flatIndex: number) => {
    const isSkill = item.spec.category === "skills";
    const Icon = item.icon;
    const isActive = flatIndex === activeIndex;
    return (
      <button
        key={item.command}
        type="button"
        role="option"
        aria-selected={isActive}
        disabled={disabled && !isSkill}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => onSlashHover(flatIndex)}
        onClick={() => onSlashSelect(item.command)}
        className={cn(
          ROW_BASE_CLASS,
          isActive ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
        )}
      >
        <span
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-md",
            isSkill
              ? "bg-violet-500/12 text-violet-600 dark:bg-violet-400/14 dark:text-violet-300"
              : "bg-blue-500/12 text-blue-600 dark:bg-blue-400/14 dark:text-blue-300",
          )}
        >
          {isSkill ? (
            <Sparkles size={12} strokeWidth={2} />
          ) : Icon ? (
            <Icon size={12} strokeWidth={2} />
          ) : (
            <Terminal size={12} strokeWidth={2} />
          )}
        </span>
        <span className="shrink-0 font-medium text-foreground">
          {item.label}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {item.spec.description_zh || item.spec.description_en || item.command}
        </span>
        <span className="shrink-0 rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
          {isSkill ? `/${item.spec.name}` : item.command}
        </span>
      </button>
    );
  };

  let slashCursor = 0;

  return (
    <div
      role="listbox"
      data-testid={
        mode === "slash"
          ? "project-slash-suggestion-menu"
          : "project-mention-suggestion-menu"
      }
      className={PANEL_CLASS}
    >
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1 scrollbar-thin"
      >
        {mode === "slash" ? (
          slashGroups && slashGroups.length > 0 ? (
            slashGroups.map((group) => (
              <div key={group.category}>
                <div className={SECTION_HEADER_CLASS}>{group.label}</div>
                {group.items.map((item) => {
                  const idx = slashCursor;
                  slashCursor += 1;
                  return renderSlashRow(item, idx);
                })}
              </div>
            ))
          ) : (
            slashFlatItems.map((item, idx) => renderSlashRow(item, idx))
          )
        ) : (
          <>
            {mentionSections.map((section) => (
              <div key={section.key}>
                <div className={SECTION_HEADER_CLASS}>{section.label}</div>
                {section.items.map(({ item, flatIndex }) => {
                  const isActive = flatIndex === activeIndex;
                  const detail = renderMentionDetail(item);
                  return (
                    <button
                      key={mentionPickKey(item)}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => onMentionHover(flatIndex)}
                      onClick={() => onMentionSelect(item)}
                      className={cn(
                        ROW_BASE_CLASS,
                        isActive
                          ? "bg-accent text-accent-foreground"
                          : "hover:bg-accent/60",
                      )}
                    >
                      {renderMentionIcon(item)}
                      <span className="shrink-0 font-medium text-foreground">
                        {item.label}
                      </span>
                      {detail ? (
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                          {detail}
                        </span>
                      ) : (
                        <span className="flex-1" />
                      )}
                      {item.kind === "file" ? (
                        <span className="shrink-0 rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-700 dark:bg-sky-400/12 dark:text-sky-300">
                          {t("mention.fileTag", "文件")}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))}
            {filesLoading && fileCount === 0 ? renderSkeletonRows() : null}
            {mentionHint && mentionHint !== "searching" ? (
              <div className="px-2.5 py-2 text-xs text-muted-foreground">
                {t(HINT_KEYS[mentionHint], HINT_FALLBACK[mentionHint])}
              </div>
            ) : null}
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between border-t border-border/35 px-3 py-1.5 text-[11px] text-muted-foreground dark:border-white/5">
        <span>
          {t(
            "projectComposer.menuHint",
            "↑↓ 选择 · Enter / Tab 确认 · Esc 关闭",
          )}
        </span>
      </div>
    </div>
  );
}
