/**
 * ProfileOverview.tsx — user profile overview.
 *
 * Single-column dossier with real stats from statsCounts, grouped profile
 * sections, optional review action, and no fabricated backend-unsupported data.
 */
import { useCallback, useEffect, useState } from "react";
import { Button, Skeleton, Tooltip, cn } from "@octop/ui";
import {
  Crosshair,
  Loader2,
  MessageSquare,
  RefreshCw,
  User,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useServerTimezone } from "@/hooks/useServerTimezone";

import {
  memoryDashboardApi,
  type AtomItem,
  type EntityItem,
  type StatsCounts,
} from "@/api/modules/memoryDashboard";
import { MEMORY_COLOR_VARS } from "./memoryStyles";
import { atomToConceptItem } from "./profileOverviewHelpers";
import {
  EntityGroup,
  ProfileGroup,
  ProfileStat,
} from "./ProfileOverviewGroups";

interface Props {
  agentId: string;
  summaryIds?: ReadonlySet<string>;
  overviewCounts?: StatsCounts | null;
  /** Jump to the review tab when the profile-review action is clicked. */
  onReview?: () => void;
  /** Jump to the memory tree; entityId can auto-expand the corresponding topic. */
  onViewAll?: (entityId?: string) => void;
}

interface PageState {
  aboutMe: AtomItem[];
  focus: AtomItem[];
  toldMe: AtomItem[];
  entities: EntityItem[];
  counts: StatsCounts | null;
  firstLoading: boolean;
  refreshing: boolean;
}

const INITIAL_STATE: PageState = {
  aboutMe: [],
  focus: [],
  toldMe: [],
  entities: [],
  counts: null,
  firstLoading: true,
  refreshing: false,
};

/** Number of rows fetched per section. */
const SECTION_FETCH = 12;

export default function ProfileOverview({
  agentId,
  summaryIds,
  overviewCounts,
  onReview,
  onViewAll,
}: Props) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const [state, setState] = useState<PageState>(INITIAL_STATE);

  const embedded = summaryIds !== undefined;
  const loadAll = useCallback(async () => {
    if (!agentId) return;
    setState((s) => ({ ...s, refreshing: true }));

    const results = await Promise.allSettled([
      memoryDashboardApi.terminalAboutMe(agentId, SECTION_FETCH),
      memoryDashboardApi.terminalCurrentFocus(agentId, SECTION_FETCH),
      memoryDashboardApi.terminalThingsYouToldMe(agentId, SECTION_FETCH),
      memoryDashboardApi.terminalEntities(agentId, SECTION_FETCH),
      embedded
        ? Promise.resolve(null)
        : memoryDashboardApi.statsCounts(agentId),
    ]);

    const [aboutMe, focus, toldMe, entities, counts] = results;

    setState({
      aboutMe: aboutMe.status === "fulfilled" ? aboutMe.value.items : [],
      focus: focus.status === "fulfilled" ? focus.value.items : [],
      toldMe: toldMe.status === "fulfilled" ? toldMe.value.items : [],
      entities: entities.status === "fulfilled" ? entities.value.items : [],
      counts: counts.status === "fulfilled" ? counts.value : null,
      firstLoading: false,
      refreshing: false,
    });
  }, [agentId, embedded]);

  useEffect(() => {
    if (!agentId) return;
    void loadAll();
  }, [agentId, loadAll]);

  const { firstLoading, refreshing } = state;
  const counts = embedded ? overviewCounts : state.counts;
  function additional(atoms: AtomItem[]) {
    return atoms.filter((atom) => !summaryIds?.has(atom.id));
  }
  const pending = counts?.candidates_pending ?? 0;

  return (
    <section
      className={cn(
        MEMORY_COLOR_VARS,
        embedded ? "flex flex-col gap-0 p-0" : "flex flex-col gap-4 pt-1",
      )}
    >
      {/* Dossier header: avatar, title, actions, and stats */}
      {(!embedded || (onReview && pending > 0)) && (
        <header
          className={
            embedded
              ? "flex items-end border-0 bg-transparent p-0 pb-2.25"
              : "flex flex-col gap-3.5 rounded-xl border border-border bg-[linear-gradient(135deg,color-mix(in_srgb,var(--primary)_6%,transparent),transparent_46%)] px-4.5 py-4 dark:bg-[linear-gradient(135deg,rgba(240,139,154,0.1),transparent_46%)]"
          }
        >
          <div className="flex items-center gap-3.5 max-md:flex-wrap">
            {!summaryIds && (
              <>
                <div
                  className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[linear-gradient(135deg,var(--primary),color-mix(in srgb, var(--primary) 80%, var(--foreground)))] text-[22px] text-primary-foreground shadow-[0_4px_12px_color-mix(in_srgb,var(--primary)_28%,transparent)]"
                  aria-hidden
                >
                  <User size={16} />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-0.75">
                  <h2 className="m-0 text-[17px] font-semibold tracking-[-0.01em] text-foreground">
                    {t("memory.overview.heroTitle", "用户画像")}
                  </h2>
                  <div className="text-xs leading-normal text-muted-foreground">
                    {t(
                      "memory.overview.profileSubtitle",
                      "AI 当前对你的结构化理解，只展示高价值结论，并非完整记忆库。",
                    )}
                  </div>
                </div>
              </>
            )}
            <div className="inline-flex shrink-0 items-center gap-2">
              {onReview && pending > 0 ? (
                <Button size="small" onClick={onReview}>
                  {t("memory.overview.reviewAction", "整理画像")}
                  <span className="ml-1.5 rounded-full bg-primary px-1.5 text-[11px] leading-4 tabular-nums text-primary-foreground">
                    {pending}
                  </span>
                </Button>
              ) : null}
              {!embedded && (
                <Tooltip title={t("common.refresh", "刷新")}>
                  <Button
                    size="small"
                    icon={
                      refreshing ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <RefreshCw size={14} />
                      )
                    }
                    aria-label={t("common.refresh", "刷新")}
                    onClick={() => void loadAll()}
                    disabled={refreshing}
                  />
                </Tooltip>
              )}
            </div>
          </div>

          {!embedded && (
            <div className="flex items-stretch gap-0 rounded-[10px] border border-border bg-card px-3.5 py-2.5 shadow-[0_2px_8px_rgba(0,0,0,0.03)]">
              {firstLoading ? (
                <Skeleton.Input
                  active
                  size="small"
                  style={{ width: 300, height: 20, minHeight: 20 }}
                />
              ) : counts ? (
                <>
                  <ProfileStat
                    value={counts.atoms}
                    label={t("memory.overview.memories", "条记忆")}
                  />
                  <ProfileStat
                    value={counts.episodes}
                    label={t("memory.overview.episodesShort", "段对话片段")}
                  />
                  <ProfileStat
                    value={counts.entities}
                    label={t("memory.overview.entitiesShort", "个人物/事物")}
                  />
                  <ProfileStat
                    value={counts.atoms_delta_7d}
                    label={t(
                      "memory.overview.atomsDelta7dShort",
                      "条近7天新增",
                    )}
                  />
                </>
              ) : null}
            </div>
          )}
        </header>
      )}

      {/* Body: one white card with vertical internal groups */}
      <div
        className={
          embedded
            ? "block rounded-none border-0 bg-transparent"
            : "flex flex-col overflow-hidden rounded-xl border border-border bg-card"
        }
      >
        <ProfileGroup
          embedded={embedded}
          icon={<User size={14} />}
          title={
            embedded
              ? t("memory.summary.morePrefs", "已记录的偏好")
              : t("memory.terminal.aboutMe", "关于你")
          }
          subtitle={
            embedded
              ? t("memory.summary.topicPrefs", "来自各个记忆主题")
              : t("memory.terminal.aboutMeDesc", "长期稳定的偏好与事实")
          }
          loading={firstLoading}
          total={state.aboutMe.length}
          items={additional(state.aboutMe).map((a) =>
            atomToConceptItem(a, t, timeZone, embedded),
          )}
          emptyHint={t(
            "memory.terminal.emptyAboutMe",
            "Octop 还在了解你，多聊几次就会补上",
          )}
          onViewAll={onViewAll}
        />
        <ProfileGroup
          embedded={embedded}
          icon={<Crosshair size={14} />}
          title={t("memory.terminal.currentFocus", "当前重点")}
          subtitle={t(
            "memory.terminal.currentFocusDesc",
            "进行中的任务和最近的决定",
          )}
          loading={firstLoading}
          total={state.focus.length}
          items={additional(state.focus).map((a) =>
            atomToConceptItem(a, t, timeZone, embedded),
          )}
          emptyHint={t("memory.terminal.emptyFocus", "暂时没有进行中的任务")}
          onViewAll={onViewAll}
        />
        <ProfileGroup
          embedded={embedded}
          icon={<MessageSquare size={14} />}
          title={t("memory.terminal.toldMe", "你提到的事实")}
          subtitle={t(
            "memory.terminal.toldMeDesc",
            "最近被 Octop 记下的关键内容",
          )}
          loading={firstLoading}
          total={state.toldMe.length}
          items={additional(state.toldMe).map((a) =>
            atomToConceptItem(a, t, timeZone, embedded),
          )}
          emptyHint={t("memory.terminal.emptyToldMe", "还没有记下明确事实")}
          onViewAll={onViewAll}
        />
        <EntityGroup
          embedded={embedded}
          loading={firstLoading}
          entities={state.entities}
          t={t}
        />
      </div>
    </section>
  );
}
