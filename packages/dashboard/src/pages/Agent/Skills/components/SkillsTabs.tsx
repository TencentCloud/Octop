/**
 * SkillsTabs — the full three-tab skills surface (已安装 / 内置 / 技能市场):
 *   1. Customized Skills  (workspace kind, editable + deletable)
 *   2. Built-in Skills    (builtin kind, toggle only)
 *   3. Skill Market       (SkillHub marketplace)
 *
 * Extracted from the Skills page so it can be embedded both on the dedicated
 * `/skills` route and inside drawers (e.g. the expert skill catalog). It takes
 * an explicit `agentId` so callers decide which agent's skills to show.
 */

import { useMemo, useState } from "react";
import { Empty, Tabs } from "@octop/ui";
import { useTranslation } from "react-i18next";
import InstalledSkillsTab from "./InstalledSkillsTab";
import SkillPackagesTab from "./SkillPackagesTab";
import SkillHubTab from "./SkillHubTab";
import { useSkills } from "../useSkills";
import { useCurrentUser } from "@/hooks/useCurrentUser";

const SKILLS_TABS_CLASS =
  "flex flex-1 min-h-0 flex-col **:data-[slot=tabs]:flex **:data-[slot=tabs]:flex-1 **:data-[slot=tabs]:min-h-0 **:data-[slot=tabs]:flex-col **:data-[slot=tabs-header]:shrink-0 **:data-[slot=tabs-content]:flex-1 **:data-[slot=tabs-content]:min-h-0 **:data-[slot=tabs-content]:overflow-auto **:data-[slot=tabs-content]:pr-3 max-md:**:data-[slot=tabs-content]:pr-0 [&_[data-slot=tabs-panel]:not([hidden])]:h-full";
import { userCan, userCanAny, PERM } from "@/utils/permissions";

type SkillsTab = "custom" | "builtin" | "skillhub" | "packages";

const SKILL_TABS: { key: SkillsTab; labelKey: string }[] = [
  { key: "custom", labelKey: "skills.customizedSkills" },
  { key: "builtin", labelKey: "skills.builtinSkills" },
  { key: "skillhub", labelKey: "skills.tencentSkillHub" },
  { key: "packages", labelKey: "skills.skillPackages" },
];

interface SkillsTabsProps {
  /** Agent whose skills are shown. */
  agentId: string | null;
}

export default function SkillsTabs({ agentId }: SkillsTabsProps) {
  const { t } = useTranslation();
  const currentUser = useCurrentUser();
  const canSkillPackages = userCanAny(currentUser, PERM.skillPackages);
  const canManagePackages = userCan(currentUser, "skill_packages");
  const canCustom = userCan(currentUser, "skills");
  const canBuiltin = userCan(currentUser, "skill_builtin");
  const canMarket = userCan(currentUser, "skill_market");
  const remoteAgent = Boolean(agentId?.startsWith("bridge:"));
  const [activeTab, setActiveTab] = useState<SkillsTab>("custom");
  const tabs = useMemo(
    () =>
      SKILL_TABS.filter((tab) => {
        if (tab.key === "custom") return canCustom;
        if (tab.key === "builtin") return canBuiltin;
        if (tab.key === "skillhub") return canMarket;
        return canSkillPackages && !remoteAgent;
      }),
    [canBuiltin, canCustom, canMarket, canSkillPackages, remoteAgent],
  );
  const resolvedTab = tabs.some((tab) => tab.key === activeTab)
    ? activeTab
    : (tabs[0]?.key ?? "custom");
  const onInstalledTab =
    resolvedTab === "custom" ||
    resolvedTab === "builtin" ||
    resolvedTab === "packages";
  const installedSkills = useSkills(agentId, { enabled: onInstalledTab });

  const noAgent = (
    <Empty
      description={t("skills.noAgentSelected")}
      style={{ marginTop: 64 }}
    />
  );

  const contentFor = (tab: SkillsTab) => {
    if (tab === "custom" || tab === "builtin") {
      return agentId ? (
        <InstalledSkillsTab
          key={agentId}
          agentId={agentId}
          kind={tab === "builtin" ? "builtin" : "custom"}
          canManagePackages={canManagePackages}
          {...installedSkills}
        />
      ) : (
        noAgent
      );
    }
    if (tab === "skillhub") {
      return agentId ? (
        <SkillHubTab key={agentId} target={{ type: "agent", agentId }} />
      ) : (
        noAgent
      );
    }
    return agentId && canSkillPackages ? (
      <SkillPackagesTab
        key={agentId}
        agentId={agentId}
        canManagePackages={canManagePackages}
        canManageSkills={canCustom}
        skills={installedSkills.skills}
        fetchSkills={installedSkills.fetchSkills}
        toggleEnabled={installedSkills.toggleEnabled}
      />
    ) : (
      noAgent
    );
  };

  return (
    <div className={SKILLS_TABS_CLASS}>
      <Tabs
        activeKey={resolvedTab}
        onChange={(k) => setActiveTab(k as SkillsTab)}
        items={tabs.map((tab) => ({
          key: tab.key,
          label: t(tab.labelKey),
          children: (
            <div className="pt-0 max-md:pr-0">{contentFor(tab.key)}</div>
          ),
        }))}
      />
    </div>
  );
}
