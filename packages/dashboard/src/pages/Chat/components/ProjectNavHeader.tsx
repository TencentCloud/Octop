import { Popover } from "@/ui";
import { cn } from "@octop/ui";
import { Check, ListFilter, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ExpertSortMode } from "../utils/pinnedExpertsPrefs";
import { CHAT_NAV_SCOPES, type ChatNavScope } from "../utils/chatNavScope";

const SCOPE_LABEL: Record<ChatNavScope, { key: string; fallback: string }> = {
  experts: { key: "chat.navScopeExperts", fallback: "专家" },
  teams: { key: "chat.navScopeTeams", fallback: "团队" },
  cloud: { key: "chat.navScopeCloud", fallback: "云端" },
};

const SORT_OPTIONS: {
  mode: ExpertSortMode;
  key: string;
  fallback: string;
}[] = [
  { mode: "recent", key: "chat.expertSortRecent", fallback: "最近对话" },
  { mode: "newest", key: "chat.expertSortNewest", fallback: "最近创建" },
  { mode: "oldest", key: "chat.expertSortOldest", fallback: "最早创建" },
];

const CREATE_LABEL: Record<ChatNavScope, { key: string; fallback: string }> = {
  experts: { key: "chat.navCreateExpert", fallback: "创建专家" },
  teams: { key: "chat.navCreateTeam", fallback: "创建团队" },
  cloud: { key: "chat.navCreateCloud", fallback: "添加云端" },
};

const FILTER_CHOICE_CLASS =
  "flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-[13px] text-foreground hover:bg-accent";

function FilterMark({ on }: { on: boolean }) {
  return (
    <span
      className="inline-flex size-4 shrink-0 items-center justify-center text-primary"
      aria-hidden
    >
      {on ? <Check size={14} strokeWidth={2.25} /> : null}
    </span>
  );
}

/** Project title with a filter for kind and sort. */
export default function ProjectNavHeader({
  scopes,
  onToggleScope,
  sortMode,
  onSortChange,
  onCreate,
}: {
  scopes: readonly ChatNavScope[];
  onToggleScope: (scope: ChatNavScope) => void;
  sortMode: ExpertSortMode;
  onSortChange: (mode: ExpertSortMode) => void;
  onCreate: (scope: ChatNavScope) => void;
}) {
  const { t } = useTranslation();
  const narrowed =
    scopes.length !== CHAT_NAV_SCOPES.length || sortMode !== "recent";
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-sm font-medium text-foreground">
        {t("chat.projectsTitle", "项目")}
      </span>
      <Popover
        trigger="click"
        placement="bottomRight"
        content={
          <div className="flex min-w-[180px] flex-col gap-0.5">
            <div className="px-2 pt-1 pb-0.5 text-[11px] font-medium text-muted-foreground">
              {t("chat.projectFilterShow", "显示")}
            </div>
            {CHAT_NAV_SCOPES.map((scope) => {
              const label = SCOPE_LABEL[scope];
              const checked = scopes.includes(scope);
              return (
                <button
                  key={scope}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  className={FILTER_CHOICE_CLASS}
                  onClick={() => onToggleScope(scope)}
                >
                  <FilterMark on={checked} />
                  {t(label.key, label.fallback)}
                </button>
              );
            })}
            <div className="my-1 h-px bg-border" />
            <div className="px-2 pt-1 pb-0.5 text-[11px] font-medium text-muted-foreground">
              {t("chat.projectFilterSort", "排序")}
            </div>
            {SORT_OPTIONS.map((option) => (
              <button
                key={option.mode}
                type="button"
                className={FILTER_CHOICE_CLASS}
                aria-pressed={sortMode === option.mode}
                onClick={() => onSortChange(option.mode)}
              >
                <FilterMark on={sortMode === option.mode} />
                {t(option.key, option.fallback)}
              </button>
            ))}
            <div className="my-1 h-px bg-border" />
            <div className="px-2 pt-1 pb-0.5 text-[11px] font-medium text-muted-foreground">
              {t("chat.projectFilterCreate", "新建")}
            </div>
            {CHAT_NAV_SCOPES.map((scope) => {
              const label = CREATE_LABEL[scope];
              return (
                <button
                  key={scope}
                  type="button"
                  className={FILTER_CHOICE_CLASS}
                  onClick={() => onCreate(scope)}
                >
                  <span
                    className="inline-flex size-4 shrink-0 items-center justify-center text-primary"
                    aria-hidden
                  >
                    <Plus size={14} strokeWidth={2} />
                  </span>
                  {t(label.key, label.fallback)}
                </button>
              );
            })}
          </div>
        }
      >
        <button
          type="button"
          className={cn(
            "relative inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[9px] border border-input bg-card p-0 text-muted-foreground shadow-[var(--shadow-surface)] transition-[background-color,border-color,color] duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--chip)] hover:text-foreground",
            narrowed && "border-primary text-primary",
          )}
          aria-label={t("chat.projectFilter", "筛选项目")}
          title={t("chat.projectFilter", "筛选项目")}
        >
          <ListFilter size={16} strokeWidth={1.75} />
          {narrowed ? (
            <span className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />
          ) : null}
        </button>
      </Popover>
    </div>
  );
}
