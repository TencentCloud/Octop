import ui from "./LibraryPage.module.less";
import { useEffect, useId, useRef, useState } from "react";
import { Empty, Segmented } from "antd";
import cx from "classnames";
import { useTranslation } from "react-i18next";
import tabStyles from "../../../components/TabLabel/index.module.less";
import memoryDashboardApi from "../../../api/modules/memoryDashboard";
import GlobalMemorySettings from "../../Admin/Memory";
import AtomsList from "./AtomsList";
import CandidatesReview from "./CandidatesReview";
import ConversationRecords from "./ConversationRecords";
import CareAndJournal from "./CareAndJournal";
import JournalList from "./JournalList";
import McpAccess from "./McpAccess";
import MemorySettings from "./MemorySettings";
import MemoryTree from "./MemoryTree";
import MemoryFocus from "./MemoryFocus";
import Overview from "./Overview";
import RawEventsList from "./RawEventsList";
import StrongMemory from "./StrongMemory";
import styles from "./index.module.less";

import { Link, useLocation } from "react-router-dom";
import { memoryPaths, type MemoryArea } from "../../../routes/memoryPaths";

import LibraryNav, { type LibraryView } from "./LibraryNav";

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
  const scopeLabelId = useId();
  const { search, hash } = useLocation();
  const navHash = ["#episodes", "#schedule", "#profile"].includes(hash)
    ? ""
    : hash;
  const [view, setView] = useState<LibraryView>("tree");
  const drafts = useRef(new Map<string, string>());
  const [entity, setEntity] = useState<string>();
  const [pending, setPending] = useState<number>();
  const [revision, setRevision] = useState(0);
  const libraryActive = canUseMemory && area === "library";
  const fitWorkspace = fill || (libraryActive && view === "tree" && !!agentId);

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
  }, [agentId, libraryActive, view, revision]);

  function content(id: string) {
    switch (view) {
      case "tree":
        return (
          <MemoryFocus
            key={id}
            agentId={id}
            onManage={() => {
              setEntity(undefined);
              setView("treeManage");
            }}
          />
        );
      case "treeManage":
        return (
          <>
            <button
              className={ui.back}
              type="button"
              onClick={() => setView("tree")}
            >
              {t("memory.catalog.browse", "返回浏览记忆树")}
            </button>
            <MemoryTree agentId={id} initialExpandEntityId={entity} />
          </>
        );
      case "atoms":
        return <AtomsList agentId={id} />;
      case "raw":
        return <RawEventsList agentId={id} />;
      case "candidates":
      case "needs_review":
      case "conflict":
      case "pending":
        return (
          <CandidatesReview
            key={view}
            initialStatus={view === "candidates" ? undefined : view}
            agentId={id}
            onReviewed={() => setRevision((n) => n + 1)}
          />
        );
      case "strong":
      case "userFile":
        return (
          <StrongMemory
            agentId={id}
            drafts={drafts.current}
            onDocumentChange={(file) =>
              setView(file === "user" ? "userFile" : "strong")
            }
            document={view === "userFile" ? "user" : undefined}
            onReviewCandidates={() => setView("pending")}
          />
        );
      case "journal":
        return <JournalList agentId={id} />;
      case "conversations":
        return <ConversationRecords agentId={id} />;
    }
  }
  const noAgent = <Empty description={t("memory.noAgentSelected")} />;
  function library(id: string) {
    return (
      <div className={ui.workspace}>
        <LibraryNav view={view} pending={pending} onSelect={setView} />
        {content(id)}
      </div>
    );
  }
  const scopeOptions: { value: MemoryArea; label: string }[] = [];
  if (canUseMemory)
    scopeOptions.push({
      value: "settings",
      label: t("memory.workspace.expert", "当前专家"),
    });
  if (canManageDefaults)
    scopeOptions.push({
      value: "global",
      label: t("memory.workspace.global", "全局默认"),
    });
  if (canUseMemory)
    scopeOptions.push({
      value: "mcp",
      label: t("memory.workspace.sharing", "共享与接入"),
    });
  const inSettings = area === "settings" || area === "global" || area === "mcp";
  const settings = (
    <>
      {scopeOptions.length > 1 && (
        <div className={styles.settingsScope}>
          <span id={scopeLabelId}>
            {t("memory.workspace.scopeLabel", "设置范围")}
          </span>
          <Segmented<MemoryArea>
            aria-labelledby={scopeLabelId}
            name={scopeLabelId}
            size="small"
            options={scopeOptions}
            value={area}
            onChange={onNavigate}
          />
        </div>
      )}
      {area === "mcp" && canUseMemory ? (
        <McpAccess />
      ) : area === "global" && canManageDefaults ? (
        <GlobalMemorySettings />
      ) : agentId && canUseMemory ? (
        <MemorySettings agentId={agentId} />
      ) : (
        noAgent
      )}
    </>
  );
  const settingsArea =
    canManageDefaults && (!canUseMemory || !agentId || area === "global")
      ? "global"
      : "settings";
  const activeTab = area === "settings" || area === "mcp" ? settingsArea : area;
  const links = [
    {
      to: "overview",
      label: t("memory.overview.dashboardTitle", "记忆概览"),
    },
    {
      to: "library",
      label: t("memory.workspace.library", "记忆库"),
    },
    { to: "care", label: t("memory.tabs.proactive", "主动关心") },
    {
      to: settingsArea,
      label: t("memory.settings.advancedTitle", "高级设置").replace(
        "记忆高级设置",
        "高级设置",
      ),
    },
  ] as const;
  function openLibrary(destination: LibraryView) {
    setView(destination);
    onNavigate("library");
  }

  function activeContent() {
    if (inSettings) return settings;
    if (!canUseMemory) return null;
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
          onReviewProfile={() => openLibrary("candidates")}
          onProfilePage={openLibrary}
          onJudgment={openLibrary}
          onViewAll={() => openLibrary("atoms")}
          onOpenTree={(id, manage) => {
            setEntity(id);
            openLibrary(id || manage ? "treeManage" : "tree");
          }}
          onReviewCandidates={() => openLibrary("pending")}
          onViewConversations={() => openLibrary("conversations")}
        />
      );
    if (area === "care")
      return <CareAndJournal agentId={agentId} anchor={hash} />;
    return library(agentId);
  }

  return (
    <div
      className={styles.memoryWorkspace}
      style={fitWorkspace ? undefined : { height: "auto" }}
    >
      <nav
        className={cx(tabStyles.tabBarPlain, styles.memoryNav)}
        aria-label={t("personalization.tabs.memory")}
      >
        {links
          .filter(({ to }) => canUseMemory || to === "global")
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
      <div
        key={inSettings ? "settings" : area}
        className={fitWorkspace ? styles.memoryScroll : undefined}
      >
        {activeContent()}
      </div>
    </div>
  );
}
