import { useInterval } from "ahooks";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { bridgeApi } from "@/api/modules/bridge";
import type { AgentState } from "@/stores/agentData";
import { parseBridgeAgentId } from "@/utils/remoteExpert";

/** How soon a cloud that dropped out, or came back, shows in the capsule. */
const CHECK_MS = 5000;

/** Follows the link to the cloud *agentId* lives on, if any, and dials it again. */
export function useCloudLink(
  agentId: string | null,
  active: boolean,
  refreshAgents: AgentState["refresh"],
) {
  const { t } = useTranslation();
  const connectionId = parseBridgeAgentId(agentId)?.connectionId;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setError("");
  }, [active, connectionId]);

  useInterval(
    () => {
      void refreshAgents({ silent: true });
    },
    connectionId && active ? CHECK_MS : undefined,
  );

  const reconnect = useCallback(async () => {
    if (!connectionId) return;
    setBusy(true);
    setError("");
    try {
      await bridgeApi.connect(connectionId);
      await refreshAgents({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("liveControl.loadError"));
    }
    setBusy(false);
  }, [connectionId, refreshAgents, t]);

  return { busy, error, reconnect };
}
