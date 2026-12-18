/**
 * ToolsTabs — three-tab tools surface for Personalization:
 *   1. Built-in tools
 *   2. Plugin tools
 *   3. ACP tools (admin only)
 */

import { useMemo, useState } from "react";
import cx from "classnames";
import TabBar, { type TabBarItem } from "../../../components/TabLabel/TabBar";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { canAccessKeys, userCan } from "../../../utils/permissions";
import { ACPPanel } from "../ACP";
import ComputerUseCard from "./ComputerUseCard";
import ToolsPanel from "./ToolsPanel";
import styles from "./ToolsTabs.module.less";

type ToolsTab = "builtin" | "plugin" | "acp";

const TOOL_TABS: TabBarItem<ToolsTab>[] = [
  { key: "builtin", labelKey: "toolSettings.tabs.builtin" },
  { key: "plugin", labelKey: "toolSettings.tabs.plugin" },
  { key: "acp", labelKey: "toolSettings.tabs.acp" },
];

interface ToolsTabsProps {
  agentId: string | null;
  /** Managed experts only list tools Octop can attach, plus plugin tools. */
  managed?: boolean;
}

export default function ToolsTabs({
  agentId,
  managed = false,
}: ToolsTabsProps) {
  const user = useCurrentUser();
  const canAcp = canAccessKeys(user, "admin") && !managed;
  // Computer use drives the host desktop: same gate as the remote desktop.
  const canComputerUse = userCan(user, "desktop") && !managed;
  const [activeTab, setActiveTab] = useState<ToolsTab>("builtin");

  const tabs = useMemo(
    () => TOOL_TABS.filter((tab) => tab.key !== "acp" || canAcp),
    [canAcp],
  );

  const resolvedTab = activeTab === "acp" && !canAcp ? "builtin" : activeTab;

  return (
    <div className={styles.toolsTabs}>
      <TabBar
        plain
        tabs={tabs}
        activeKey={resolvedTab}
        onChange={setActiveTab}
      />

      <div
        className={cx(
          styles.toolsTabsContent,
          resolvedTab === "acp" && styles.toolsTabsContentPadded,
        )}
      >
        {resolvedTab === "builtin" ? (
          <ToolsPanel
            agentId={agentId}
            source="builtin"
            managed={managed}
            header={
              agentId && canComputerUse ? (
                <ComputerUseCard agentId={agentId} />
              ) : null
            }
          />
        ) : resolvedTab === "plugin" ? (
          <ToolsPanel agentId={agentId} source="plugin" />
        ) : (
          <ACPPanel agentId={agentId} />
        )}
      </div>
    </div>
  );
}
