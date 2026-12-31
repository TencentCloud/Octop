import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { Bot, FileText, Plug, Sparkles, Terminal } from "lucide-react";
import { Popover, PopoverContent, cn } from "@octop/ui";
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
  "flex max-h-[min(480px,var(--available-height,calc(100vh-16px)))] w-(--anchor-width) min-w-0 flex-col gap-0 overflow-hidden rounded-2xl p-1.5";

const SECTION_HEADER_CLASS =
  "px-2 pt-1.5 pb-1 text-[11px] font-medium text-muted-foreground/70";

const ROW_BASE_CLASS =
  "flex min-h-8 w-full max-w-none cursor-pointer items-center gap-2 rounded-[10px] border-0 bg-transparent px-2 py-1.5 text-left text-[13px] leading-5 text-foreground/80 transition-colors disabled:cursor-not-allowed disabled:opacity-50";

const MENU_ICON_CLASS =
  "inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground/75 [&>svg]:size-4";

const MENU_META_CLASS =
  "min-w-0 flex-1 truncate text-xs text-muted-foreground/70";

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
  open: boolean;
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
  onClose?: () => void;
}

function parentDirLabel(path: string): string | null {
  const idx = path.lastIndexOf("/");
  if (idx <= 0) return null;
  return path.slice(0, idx);
}

export function ProjectComposerSuggestionMenu(
  props: ProjectComposerSuggestionMenuProps,
) {
  const { open, onClose } = props;
  const [lastOpenProps, setLastOpenProps] =
    useState<ProjectComposerSuggestionMenuProps>(props);
  if (open && lastOpenProps !== props) {
    setLastOpenProps(props);
  }
  const activeProps = open ? props : lastOpenProps;

  const {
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
  } = activeProps;
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const anchorProbeRef = useRef<HTMLSpanElement>(null);
  const getAnchor = useCallback(() => {
    const probe = anchorProbeRef.current;
    if (!probe) return null;
    if (mode === "slash") {
      return (
        probe
          .closest<HTMLElement>('[data-testid="project-composer-main-box"]')
          ?.querySelector<HTMLElement>("[data-composer-editor-row]") ??
        probe.closest<HTMLElement>('[data-testid="project-chat-composer"]')
      );
    }
    return probe.closest<HTMLElement>('[data-testid="project-chat-composer"]');
  }, [mode]);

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
        <span className={MENU_ICON_CLASS}>
          <FileText size={16} />
        </span>
      );
    }
    if (item.kind === "connector") {
      const c = connectors.find((x) => x.mcp_server_name === item.name);
      return (
        <span className={MENU_ICON_CLASS}>
          {c ? (
            <ConnectorFace
              kind={c.kind}
              avatarIcon={c.avatar_icon}
              avatarUrl={c.avatar_url}
              size={14}
            />
          ) : (
            <Plug size={16} />
          )}
        </span>
      );
    }
    if (item.kind === "subagent") {
      return (
        <span className={MENU_ICON_CLASS}>
          <Bot size={16} />
        </span>
      );
    }
    const agent = agents.find((a) => a.agent_id === item.agent_id);
    return (
      <span className="inline-flex size-4 shrink-0 items-center justify-center">
        <ExpertAgentAvatar
          iconName={agent?.icon_name}
          iconUrl={agent?.icon_url}
          color={agent?.color}
          size={16}
          iconSize={10}
          muted
          managedRunner={agent?.managed_runner}
          {...incomingShareProps(agent)}
        />
      </span>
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
          isActive
            ? "bg-accent text-accent-foreground"
            : "hover:bg-accent hover:text-accent-foreground",
        )}
      >
        <span className={MENU_ICON_CLASS}>
          {isSkill ? (
            <Sparkles size={16} />
          ) : Icon ? (
            <Icon size={16} />
          ) : (
            <Terminal size={16} />
          )}
        </span>
        <span className="shrink-0 font-normal">{item.label}</span>
        <span className={MENU_META_CLASS}>
          {item.spec.description_zh || item.spec.description_en || item.command}
        </span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground/70">
          {isSkill ? `/${item.spec.name}` : item.command}
        </span>
      </button>
    );
  };

  let slashCursor = 0;

  return (
    <>
      <span ref={anchorProbeRef} className="hidden" aria-hidden="true" />
      <Popover
        open={open}
        modal={false}
        onOpenChange={(nextOpen, eventDetails) => {
          if (nextOpen || !onClose) return;
          const target = eventDetails?.event?.target;
          const editorRow = anchorProbeRef.current
            ?.closest<HTMLElement>('[data-testid="project-composer-main-box"]')
            ?.querySelector<HTMLElement>("[data-composer-editor-row]");
          if (
            target instanceof Node &&
            editorRow &&
            editorRow.contains(target)
          ) {
            return;
          }
          onClose();
        }}
      >
        <PopoverContent
          side={mode === "slash" ? "bottom" : "top"}
          align="start"
          sideOffset={mode === "slash" ? 4 : 8}
          anchor={getAnchor}
          initialFocus={false}
          finalFocus={false}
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
            className="min-h-0 flex-1 overflow-y-auto scrollbar-thin"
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
                              : "hover:bg-accent hover:text-accent-foreground",
                          )}
                        >
                          {renderMentionIcon(item)}
                          <span className="shrink-0 font-normal">
                            {item.label}
                          </span>
                          {detail ? (
                            <span className={MENU_META_CLASS}>{detail}</span>
                          ) : (
                            <span className="flex-1" />
                          )}
                          {item.kind === "file" ? (
                            <span className="ml-auto shrink-0 text-xs text-muted-foreground/70">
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
                  <div className="px-2 py-1.5 text-xs text-muted-foreground/70">
                    {t(HINT_KEYS[mentionHint], HINT_FALLBACK[mentionHint])}
                  </div>
                ) : null}
              </>
            )}
          </div>

          <div className="-mx-1.5 mt-1 -mb-1.5 flex shrink-0 items-center justify-between border-t border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground/70">
            <span>
              {t(
                "projectComposer.menuHint",
                "↑↓ 选择 · Enter / Tab 确认 · Esc 关闭",
              )}
            </span>
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}
