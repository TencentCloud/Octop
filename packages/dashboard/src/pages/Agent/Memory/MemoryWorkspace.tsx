import { libraryStyles as ui } from "./memoryStyles";
import { useEffect, useRef, useState } from "react";
import { Button, Drawer, Empty, Input } from "@/ui";
import {
  ChevronRight,
  Inbox,
  MessagesSquare,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import cx from "classnames";
import { useTranslation } from "react-i18next";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { memoryFocusStyles as focusStyles } from "./memoryFocusStyles";
import memoryDashboardApi, {
  type GlobalMemoryDefaults,
} from "../../../api/modules/memoryDashboard";
import GlobalDefaultsDrawer from "../../Admin/Memory";
import RelatedRecords from "./shared/RelatedRecords";
import CandidatesReview from "./CandidatesReview";
import ConversationRecords from "./ConversationRecords";
import EpisodesList from "./EpisodesList";
import MemoryTree from "./MemoryTree";
import ProactiveConfig from "./ProactiveConfig";
import JournalList from "./JournalList";
import McpAccess from "./McpAccess";
import MemorySettings from "./MemorySettings";
import MemoryFocus from "./MemoryFocus";
import Overview from "./Overview";
import RawEventsList from "./RawEventsList";
import StrongMemory from "./StrongMemory";
import { memoryWorkspaceStyles as styles } from "./memoryWorkspaceStyles";

const tabStyles = {
  tabBarPlain: "",
  tabPlain:
    "relative inline-flex shrink-0 items-center px-0 pt-2 pb-2.5 text-[13px] leading-[22px] font-normal text-muted-foreground no-underline transition-colors hover:text-foreground",
  active:
    "font-medium text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-foreground after:content-['']",
};

import { Link, useLocation } from "react-router-dom";
import { memoryPaths, type MemoryArea } from "../../../routes/memoryPaths";

import type { Judgment, ProfilePage } from "./ProfileSummary";

type Panel =
  | { kind: "review"; status?: Judgment | "pending" }
  | { kind: "documents"; file: ProfilePage }
  | { kind: "topics"; entityId?: string };

interface Props {
  agentId: string | null;
  fill?: boolean;
  area: MemoryArea;
  canUseMemory: boolean;
  canManageDefaults: boolean;
  onNavigate: (area: MemoryArea, anchor?: string) => void;
}

export default function MemoryPanel({
  agentId,
  fill = true,
  area,
  canUseMemory,
  canManageDefaults,
  onNavigate,
}: Props) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const settingsStart = useRef<HTMLDivElement>(null);
  const previousArea = useRef(area);
  const care = useRef<HTMLElement>(null);
  const [careModelRevision, setCareModelRevision] = useState(0);
  const refreshCareModel = () => setCareModelRevision((n) => n + 1);
  const [savedDefaults, setSavedDefaults] = useState<GlobalMemoryDefaults>();
  const { search, hash } = useLocation();
  const navHash = [
    "#episodes",
    "#schedule",
    "#profile",
    "#list",
    "#all",
  ].includes(hash)
    ? ""
    : hash;
  const [panel, setPanel] = useState<Panel | null>(null);
  const drafts = useRef(new Map<string, string>());
  const [pending, setPending] = useState<number>();
  const [revision, setRevision] = useState(0);
  const [conversationsView, setConversationsView] = useState<"records" | "raw">(
    "records",
  );
  const [conversationSearchText, setConversationSearchText] = useState("");
  const [conversationSearchTerm, setConversationSearchTerm] = useState("");
  const libraryActive = canUseMemory && area === "library";
  const fitWorkspace = fill || (libraryActive && !!agentId);
  const refresh = () => setRevision((n) => n + 1);
  useEffect(() => setPanel(null), [area]);

  useEffect(() => {
    const trimmed = conversationSearchText.trim();
    if (trimmed === conversationSearchTerm) return;
    const timer = window.setTimeout(() => {
      setConversationSearchTerm(trimmed);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [conversationSearchText, conversationSearchTerm]);

  useEffect(() => {
    if (!libraryActive || !agentId) return;
    let cancelled = false;
    memoryDashboardApi.statsCounts(agentId).then(
      (counts) => {
        if (!cancelled) setPending(counts.candidates_pending);
      },
      () => {
        if (!cancelled) setPending(undefined);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [agentId, libraryActive, revision]);

  const noAgent = <Empty description={t("memory.noAgentSelected")} />;
  const inSettings = ["settings", "care", "global", "episodes"].includes(area);
  const activeTab =
    inSettings || area === "mcp"
      ? "settings"
      : libraryActive
      ? "library"
      : area;
  const globalLabel = t("memory.workspace.global", "全局默认");

  useEffect(() => {
    const from = previousArea.current;
    previousArea.current = area;
    if (!inSettings) {
      setSavedDefaults(undefined);
      return;
    }
    if (area === "settings" && (from === "care" || from === "mcp")) {
      settingsStart.current?.scrollIntoView?.({ block: "start" });
    }
    if (area === "care") {
      care.current?.focus({ preventScroll: true });
      care.current?.scrollIntoView?.({ block: "start" });
    }
  }, [area, hash, agentId, inSettings]);

  const mobileDefaultsEntry = isMobile && canManageDefaults && (
    <button
      type="button"
      className={styles.defaultsRow}
      aria-label={globalLabel}
      aria-haspopup="dialog"
      onClick={() => onNavigate("global")}
    >
      <SlidersHorizontal size={17} aria-hidden />
      <span>{globalLabel}</span>
      <small>{t("memory.workspace.globalScope", "提取模型与记忆规则")}</small>
      <ChevronRight size={16} aria-hidden />
    </button>
  );

  const settings = (
    <div ref={settingsStart} className={styles.settingsContent}>
      {(!agentId || !canUseMemory) && mobileDefaultsEntry}
      {canUseMemory &&
        (agentId ? (
          <MemorySettings
            agentId={agentId}
            savedDefaults={savedDefaults}
            onSaved={refreshCareModel}
            globalDefaultsEntry={mobileDefaultsEntry}
          >
            <section
              id="schedule"
              ref={care}
              tabIndex={-1}
              aria-label={t("memory.tabs.proactive")}
            >
              <ProactiveConfig
                agentId={agentId}
                modelRevision={careModelRevision}
                onOpenDiary={() => onNavigate("episodes")}
                showSchedule={area === "care" && hash === "#schedule"}
              />
            </section>
          </MemorySettings>
        ) : (
          noAgent
        ))}
      {!canUseMemory && canManageDefaults && (
        <p className={styles.defaultsHint}>{t("adminMemory.subtitle")}</p>
      )}
      {canManageDefaults && (
        <GlobalDefaultsDrawer
          open={area === "global"}
          onClose={() => onNavigate("settings")}
          onSaved={(defaults) => {
            setSavedDefaults(defaults);
            refreshCareModel();
          }}
        />
      )}
    </div>
  );
  const links = [
    {
      to: "overview",
      label: t("memory.overview.dashboardTitle", "记忆概览"),
    },
    {
      to: "library",
      label: t("memory.workspace.library", "记忆树"),
    },
    { to: "conversations", label: t("memory.conversationHistory", "对话记录") },
    { to: "settings", label: t("memory.tabs.settings", "设置") },
  ] as const;
  function activeContent() {
    if (inSettings) return settings;
    if (!canUseMemory) return null;
    if (area === "mcp") return <McpAccess />;
    if (!agentId) return noAgent;
    if (area === "overview")
      return (
        <Overview
          key={agentId}
          agentId={agentId}
          onOpenSettings={() => onNavigate("settings")}
          profileExpanded={hash === "#profile"}
          onProfileToggle={(expanded) =>
            onNavigate("overview", expanded ? "#profile" : "")
          }
          revision={revision}
          onReviewProfile={() => setPanel({ kind: "review" })}
          onProfilePage={(file) => setPanel({ kind: "documents", file })}
          onJudgment={(status) => setPanel({ kind: "review", status })}
          onViewAll={() => onNavigate("library", "#all")}
          onBrowseEntities={(entityId) =>
            setPanel({ kind: "topics", entityId })
          }
          onReviewCandidates={() =>
            setPanel({ kind: "review", status: "pending" })
          }
          onViewConversations={() => onNavigate("conversations")}
        />
      );
    if (area === "conversations") {
      const searchPlaceholder =
        conversationsView === "records"
          ? t("memory.conversationSearchPlaceholder", "搜索对话标题或会话 ID")
          : t("memory.raw.searchPlaceholder", "搜索素材内容");
      return (
        <section className={focusStyles.panel}>
          <header className={focusStyles.toolbar}>
            <Input
              className={focusStyles.search}
              type="search"
              prefix={<Search size={14} />}
              allowClear
              aria-label={searchPlaceholder}
              placeholder={searchPlaceholder}
              value={conversationSearchText}
              onChange={(e) => setConversationSearchText(e.target.value)}
            />
            <div className={focusStyles.views}>
              <div
                className={focusStyles.switcher}
                role="group"
                aria-label={t("memory.conversationHistory", "对话记录")}
              >
                <button
                  type="button"
                  aria-pressed={conversationsView === "records"}
                  onClick={() => setConversationsView("records")}
                >
                  <MessagesSquare size={14} aria-hidden />
                  {t("memory.conversationHistory", "对话记录")}
                </button>
                <button
                  type="button"
                  aria-pressed={conversationsView === "raw"}
                  onClick={() => setConversationsView("raw")}
                >
                  <Inbox size={14} aria-hidden />
                  {t("memory.library.viewRaw", "原始素材")}
                </button>
              </div>
            </div>
          </header>
          {conversationsView === "records" ? (
            <ConversationRecords
              agentId={agentId}
              searchQuery={conversationSearchTerm}
            />
          ) : (
            <RawEventsList
              agentId={agentId}
              embedded
              externalQuery={conversationSearchTerm}
            />
          )}
        </section>
      );
    }
    return (
      <div className={ui.workspace}>
        <MemoryFocus
          key={hash === "#all" ? "all" : "tree"}
          startWithAll={hash === "#all"}
          agentId={agentId}
          revision={revision}
          view={hash === "#list" || hash === "#all" ? "list" : "atlas"}
          onViewChange={(next) =>
            onNavigate("library", next === "list" ? "#list" : "")
          }
          onManage={() => setPanel({ kind: "review" })}
        />
      </div>
    );
  }

  return (
    <div
      className={styles.memoryWorkspace}
      style={fitWorkspace ? undefined : { height: "auto" }}
    >
      <div className={styles.memoryBar}>
        <nav
          className={cx(tabStyles.tabBarPlain, styles.memoryNav)}
          aria-label={t("personalization.tabs.memory")}
        >
          {links
            .filter(({ to }) => canUseMemory || to === "settings")
            .map(({ to, label }) => (
              <Link
                key={to}
                to={{ pathname: memoryPaths[to], search, hash: navHash }}
                className={cx(
                  tabStyles.tabPlain,
                  to === activeTab && tabStyles.active,
                )}
                aria-current={to === activeTab ? "page" : undefined}
              >
                {label}
              </Link>
            ))}
        </nav>
        {inSettings && canManageDefaults && !isMobile && (
          <Button
            icon={<SlidersHorizontal size={14} />}
            aria-haspopup="dialog"
            onClick={() => onNavigate("global")}
          >
            {globalLabel}
          </Button>
        )}
      </div>
      <div
        key={activeTab}
        className={fitWorkspace ? styles.memoryScroll : undefined}
      >
        {activeContent()}
      </div>
      {agentId && canUseMemory && (
        <>
          <Drawer
            title={t("memory.tabs.candidates", "记忆沉淀")}
            open={panel?.kind === "review"}
            extra={
              libraryActive &&
              !!pending &&
              t("memory.libraryNav.pending", "{{count}} 条待处理草稿", {
                count: pending,
              })
            }
            onClose={() => setPanel(null)}
            width="min(760px, 100vw)"
            rootClassName={ui.detailDrawer}
            destroyOnHidden
          >
            <CandidatesReview
              agentId={agentId}
              initialStatus={
                panel?.kind === "review" ? panel.status : undefined
              }
              onReviewed={refresh}
            />
            <RelatedRecords label={t("memory.tabs.journal", "整理记录")}>
              <JournalList agentId={agentId} embedded />
            </RelatedRecords>
          </Drawer>
          <Drawer
            title={t("memory.catalog.documents", "记忆文档")}
            open={panel?.kind === "documents"}
            onClose={() => setPanel(null)}
            width="min(720px, 100vw)"
            rootClassName={ui.detailDrawer}
            destroyOnHidden
          >
            {panel?.kind === "documents" && (
              <StrongMemory
                agentId={agentId}
                drafts={drafts.current}
                document={panel.file === "userFile" ? "user" : "strong"}
                onDocumentChange={(file) =>
                  setPanel({
                    kind: "documents",
                    file: file === "user" ? "userFile" : "strong",
                  })
                }
                onReviewCandidates={() =>
                  setPanel({ kind: "review", status: "pending" })
                }
              />
            )}
          </Drawer>
          <Drawer
            title={t("memory.tabs.episodes", "情绪日记")}
            open={area === "episodes"}
            onClose={() => onNavigate("care")}
            width="min(640px, 100vw)"
            rootClassName={ui.detailDrawer}
            destroyOnHidden
          >
            <EpisodesList agentId={agentId} />
          </Drawer>
          <Drawer
            title={t("memory.tabs.library", "记忆树")}
            open={panel?.kind === "topics"}
            onClose={() => setPanel(null)}
            width="min(680px, 100vw)"
            rootClassName={ui.detailDrawer}
            destroyOnHidden
          >
            {panel?.kind === "topics" && (
              <MemoryTree
                agentId={agentId}
                initialExpandEntityId={panel.entityId}
                embedded
                onChange={refresh}
              />
            )}
          </Drawer>
        </>
      )}
    </div>
  );
}
