import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiResponseError } from "@/api/responseError";
import { computerUseApi } from "@/api/modules/computerUse";
import {
  connectorsApi,
  type ConnectorInstance,
} from "@/api/modules/connectors";
import {
  COMPUTER_USE_KIND,
  setupNeed,
  turnConnectors,
  type LiveSetupNeed,
} from "./liveControlModel";

/** What still blocks computer use, and the one-click fix for it. */
export function useLiveControlSetup(agentId: string | null, active: boolean) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [need, setNeed] = useState<LiveSetupNeed | null>(null);
  const [instances, setInstances] = useState<ConnectorInstance[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [outdated, setOutdated] = useState(false);

  const refresh = useCallback(async () => {
    setError("");
    setOutdated(false);
    try {
      const [status, rows] = await Promise.all([
        computerUseApi.status(agentId),
        connectorsApi.listInstances(agentId),
      ]);
      setInstances(rows);
      setNeed(setupNeed(status, rows));
    } catch (err) {
      setOutdated(
        err instanceof ApiResponseError &&
          err.apiError?.code === "BRIDGE_REMOTE_UNSUPPORTED",
      );
      setError(err instanceof Error ? err.message : t("liveControl.loadError"));
    } finally {
      setLoading(false);
    }
  }, [agentId, t]);

  useEffect(() => {
    if (!active) return;
    void refresh();
  }, [active, refresh]);

  // Permissions are granted in another app: look again when the user is back.
  const blocked = need !== null || Boolean(error);
  useEffect(() => {
    if (!active || !blocked) return;
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active, blocked, refresh]);

  const fix = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      if (need === "runtime") {
        const result = await connectorsApi.installCli(COMPUTER_USE_KIND);
        if (!result.installed) {
          setError(result.error || t("liveControl.setup.runtimeFailed"));
          return;
        }
      } else if (need === "macPermissions") {
        await computerUseApi.requestPermissions();
      } else if (need === "connector") {
        await connectorsApi.createInstance({
          kind: COMPUTER_USE_KIND,
          display_name: t("computerUse.title"),
          credentials: {},
        });
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("liveControl.loadError"));
    } finally {
      setBusy(false);
    }
  }, [need, refresh, t]);

  const connectors = useMemo(() => turnConnectors(instances), [instances]);

  return {
    loading,
    need,
    connectors,
    busy,
    error,
    /** The cloud Octop is too old to report its desktop. */
    outdated,
    fix,
    refresh,
  };
}
