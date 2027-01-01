import { Globe2 } from "lucide-react";
import type { NavigateFunction } from "react-router-dom";
import type { TFunction } from "i18next";
import type { OctopAgent } from "@/context/AgentContext";

export function collaborationItems(
  agent: OctopAgent,
  navigate: NavigateFunction,
  t: TFunction,
) {
  if (agent.is_owner === false || agent.bridge) return [];
  const remote = agent.config?.managed_runner === "octop-a2a";
  return [
    {
      key: "a2a",
      icon: <Globe2 size={14} />,
      label: t(remote ? "a2a.manageRemote" : "a2a.publish"),
      onClick: () =>
        navigate(
          "/experts?tab=a2a&view=" +
            (remote ? "peers" : "publish") +
            "&expert=" +
            encodeURIComponent(agent.agent_id),
        ),
    },
  ];
}
