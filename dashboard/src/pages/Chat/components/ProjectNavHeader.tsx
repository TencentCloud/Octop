import { Popover } from "antd";
import { Check, ListFilter, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ExpertSortMode } from "../utils/pinnedExpertsPrefs";
import { CHAT_NAV_SCOPES, type ChatNavScope } from "../utils/chatNavScope";
import styles from "../index.module.less";

const SCOPE_LABEL: Record<ChatNavScope, { key: string; fallback: string }> = {
  experts: { key: "chat.navScopeExperts", fallback: "专家" },
  teams: { key: "chat.navScopeTeams", fallback: "团队" },
  cloud: { key: "chat.navScopeCloud", fallback: "云端" },
  cron: { key: "chat.navScopeCron", fallback: "任务" },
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
  cron: { key: "chat.navScopeCron", fallback: "任务" },
};

function FilterMark({ on }: { on: boolean }) {
  return (
    <span className={styles.projectFilterMark} aria-hidden>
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
    <div className={styles.projectNavTitle}>
      <span className={styles.projectNavTitleLabel}>
        {t("chat.projectsTitle", "项目")}
      </span>
      <Popover
        trigger="click"
        placement="bottomRight"
        overlayClassName={styles.modelPopover}
        content={
          <div className={styles.projectFilterPanel}>
            <div className={styles.projectFilterSectionLabel}>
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
                  className={styles.projectFilterChoice}
                  onClick={() => onToggleScope(scope)}
                >
                  <FilterMark on={checked} />
                  {t(label.key, label.fallback)}
                </button>
              );
            })}
            <div className={styles.projectFilterDivider} />
            <div className={styles.projectFilterSectionLabel}>
              {t("chat.projectFilterSort", "排序")}
            </div>
            {SORT_OPTIONS.map((option) => (
              <button
                key={option.mode}
                type="button"
                className={styles.projectFilterChoice}
                aria-pressed={sortMode === option.mode}
                onClick={() => onSortChange(option.mode)}
              >
                <FilterMark on={sortMode === option.mode} />
                {t(option.key, option.fallback)}
              </button>
            ))}
            <div className={styles.projectFilterDivider} />
            <div className={styles.projectFilterSectionLabel}>
              {t("chat.projectFilterCreate", "新建")}
            </div>
            {CHAT_NAV_SCOPES.map((scope) => {
              const label = CREATE_LABEL[scope];
              return (
                <button
                  key={scope}
                  type="button"
                  className={styles.projectFilterChoice}
                  onClick={() => onCreate(scope)}
                >
                  <span className={styles.projectFilterMark} aria-hidden>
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
          className={`${styles.projectFilterBtn} ${
            narrowed ? styles.projectFilterBtnActive : ""
          }`}
          aria-label={t("chat.projectFilter", "筛选项目")}
          title={t("chat.projectFilter", "筛选项目")}
        >
          <ListFilter size={16} strokeWidth={1.75} />
          {narrowed ? <span className={styles.projectFilterDot} /> : null}
        </button>
      </Popover>
    </div>
  );
}
