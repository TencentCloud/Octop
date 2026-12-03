import ui from "./LibraryPage.module.less";
import { useEffect, useRef, useState } from "react";
import { ConfigProvider, Empty, Segmented } from "antd";
import { useTheme } from "../../../context/ThemeContext";
import { BookOpen, Heart, LayoutDashboard, Settings } from "lucide-react";
import { useTranslation } from "react-i18next";
import TabLabel from "../../../components/TabLabel";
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
  const { isDark } = useTheme();
  const action = isDark ? "#ffb5ca" : "#a33359";
  const hover = isDark ? "#ffc9d8" : "#922a4f";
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
  const settings = (
    <>
      {scopeOptions.length > 1 && (
        <div className={styles.librarySwitchRow}>
          <Segmented<MemoryArea>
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
  const links = [
    {
      to: "overview",
      label: t("memory.overview.dashboardTitle", "记忆概览"),
      icon: LayoutDashboard,
    },
    {
      to: "library",
      label: t("memory.workspace.library", "记忆库"),
      icon: BookOpen,
    },
    { to: "care", label: t("memory.tabs.proactive", "主动关心"), icon: Heart },
    {
      to: settingsArea,
      label: t("memory.settings.advancedTitle", "高级设置").replace(
        "记忆高级设置",
        "高级设置",
      ),
      icon: Settings,
    },
  ] as const;
  function openLibrary(destination: LibraryView) {
    setView(destination);
    onNavigate("library");
  }

  function activeContent() {
    if (area === "global" || area === "settings" || area === "mcp")
      return settings;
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
      style={fill ? undefined : { height: "auto" }}
    >
      <nav
        className={styles.memoryNav}
        aria-label={t("personalization.tabs.memory")}
      >
        {links
          .filter(({ to }) => canUseMemory || to === "global")
          .map(({ to, icon, label }) => (
            <Link
              key={to}
              to={{ pathname: memoryPaths[to], search, hash: navHash }}
              aria-current={
                area === to ||
                (to === settingsArea && (area === "settings" || area === "mcp"))
                  ? "page"
                  : undefined
              }
            >
              <TabLabel icon={icon}>{label}</TabLabel>
            </Link>
          ))}
      </nav>
      <div key={area} className={fill ? styles.memoryScroll : undefined}>
        <ConfigProvider
          theme={{
            components: {
              Button: {
                colorPrimary: action,
                colorPrimaryHover: hover,
                colorPrimaryActive: hover,
                primaryColor: isDark ? "#36252b" : "#ffffff",
                primaryShadow: "none",
              },
              Radio: {
                colorPrimary: isDark ? "#f18fac" : "#ce5178",
                colorPrimaryHover: action,
                colorTextLightSolid: isDark ? "#36252b" : "#ffffff",
              },
            },
          }}
        >
          {activeContent()}
        </ConfigProvider>
      </div>
    </div>
  );
}
