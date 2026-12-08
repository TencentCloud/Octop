import { Dropdown } from "@/ui";
import type { MenuProps } from "@/ui";
import {
  Bot,
  Brain,
  MoreHorizontal,
  Notebook,
  Puzzle,
  Sparkles,
  Waypoints,
  Wrench,
} from "lucide-react";
import { useTranslation } from "react-i18next";

interface AgentMoreActionsProps {
  buttonClassName: string;
  onSkills: () => void;
  onSubagents: () => void;
  onTools: () => void;
  onPlugins: () => void;
  onMbti: () => void;
  onMemory: () => void;
  onChannels: () => void;
  /** Managed experts omit MBTI. Tools and plugins stay. */
  managed?: boolean;
  /** Extra entries rendered at the top of the menu (edit / delete / …). */
  extraItems?: MenuProps["items"];
}

/** Overflow menu for expert catalog actions (skills / subagents / …). */
export default function AgentMoreActions({
  buttonClassName,
  onSkills,
  onSubagents,
  onTools,
  onPlugins,
  onMbti,
  onMemory,
  onChannels,
  managed = false,
  extraItems,
}: AgentMoreActionsProps) {
  const { t } = useTranslation();

  const nonDangerExtra = (extraItems ?? []).filter(
    (item) => !(item && "danger" in item && item.danger),
  );
  const dangerExtra = (extraItems ?? []).filter(
    (item) => Boolean(item && "danger" in item && item.danger),
  );

  const items: MenuProps["items"] = [
    ...(nonDangerExtra.length > 0
      ? [...nonDangerExtra, { type: "divider" as const }]
      : []),
    {
      key: "skills",
      icon: <Sparkles size={14} />,
      label: t("experts.skillsBtn"),
      onClick: onSkills,
    },
    {
      key: "subagents",
      icon: <Bot size={14} />,
      label: t("experts.subagentsBtn"),
      onClick: onSubagents,
    },
    {
      key: "tools",
      icon: <Wrench size={14} />,
      label: t("experts.toolsBtn"),
      onClick: onTools,
    },
    {
      key: "plugins",
      icon: <Puzzle size={14} />,
      label: t("experts.pluginsBtn"),
      onClick: onPlugins,
    },
    ...(managed
      ? []
      : [
          {
            key: "mbti",
            icon: <Brain size={14} />,
            label: t("experts.mbtiBtn"),
            onClick: onMbti,
          },
        ]),
    {
      key: "memory",
      icon: <Notebook size={14} />,
      label: t("experts.memoryBtn"),
      onClick: onMemory,
    },
    {
      key: "channels",
      icon: <Waypoints size={14} />,
      label: t("experts.channelsBtn"),
      onClick: onChannels,
    },
    ...(dangerExtra.length > 0
      ? [{ type: "divider" as const }, ...dangerExtra]
      : []),
  ];

  return (
    <Dropdown menu={{ items }} trigger={["click"]} placement="bottomRight">
      <button
        type="button"
        className={buttonClassName}
        aria-label={t("common.more")}
        title={t("common.more")}
      >
        <MoreHorizontal size={13} />
      </button>
    </Dropdown>
  );
}
