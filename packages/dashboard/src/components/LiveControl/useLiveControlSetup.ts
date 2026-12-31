import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  // A slow answer for the previous expert must not overwrite the new one's.
  const seqRef = useRef(0);

  // Switching experts invalidates in-flight checks and drops the old verdict,
  // so the panel waits instead of flashing the previous expert's state.
  useEffect(() => {
    seqRef.current += 1;
    setLoading(true);
    setNeed(null);
    setInstances([]);
    setError("");
    setOutdated(false);
  }, [agentId]);

  const refresh = useCallback(async () => {
    const seq = ++seqRef.current;
    setError("");
    setOutdated(false);
    try {
      const [status, rows] = await Promise.all([
        computerUseApi.status(agentId),
        connectorsApi.listInstances(agentId),
      ]);
      if (seq !== seqRef.current) return;
      setInstances(rows);
      setNeed(setupNeed(status, rows));
    } catch (err) {
      if (seq !== seqRef.current) return;
      setOutdated(
        err instanceof ApiResponseError &&
          err.apiError?.code === "BRIDGE_REMOTE_UNSUPPORTED",
      );
      setError(err instanceof Error ? err.message : t("liveControl.loadError"));
    }
    if (seq === seqRef.current) setLoading(false);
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
    const seq = seqRef.current;
    setBusy(true);
    setError("");
    try {
      if (need === "runtime") {
        const result = await connectorsApi.installCli(COMPUTER_USE_KIND);
        if (!result.installed) {
          if (seq === seqRef.current) {
            let message = t("liveControl.setup.runtimeFailed");
            if (result.error) message = result.error;
            setError(message);
          }
          setBusy(false);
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
      if (seq === seqRef.current) {
        setError(
          err instanceof Error ? err.message : t("liveControl.loadError"),
        );
      }
    }
    setBusy(false);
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
