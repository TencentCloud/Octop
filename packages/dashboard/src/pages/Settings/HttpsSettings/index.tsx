import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Input, Spin, Steps, Switch, Table } from "@/ui";
import { message } from "@/utils/message";

import { Lock, Power, RefreshCw, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  tlsApi,
  type PreflightCheck,
  type TlsStatus,
} from "../../../api/modules/tls";
import { updateApi } from "../../../api/modules/update";
import { useServiceRestartContext } from "../../../context/ServiceRestartContext";
import { TabPanelHeader } from "../AdvancedSettings/TabPanelHeader";
import {
  PANEL_BODY_CLASS,
  PANEL_SHELL_CLASS,
} from "../../../layouts/tabPanelLayout";

const RESTART_BLOCK_CLASS = "mt-1 flex flex-col gap-2.5 [&_p]:m-0";

const TASK_STEP_ORDER = [
  "idle",
  "preflight",
  "challenging",
  "issuing",
  "installing",
  "restart_required",
  "active",
] as const;

/** Map task state → Steps `current` index (items omit idle). */
function stepsCurrent(state: string): number {
  const idx = TASK_STEP_ORDER.indexOf(
    state as (typeof TASK_STEP_ORDER)[number],
  );
  if (idx <= 0) return 0;
  // active (last in order) should highlight final step
  return Math.min(idx - 1, 5);
}

function stepsStatus(state: string): "wait" | "process" | "finish" | "error" {
  if (state === "failed") return "error";
  if (state === "active") return "finish";
  if (["preflight", "challenging", "issuing", "installing"].includes(state)) {
    return "process";
  }
  return "wait";
}

export function HttpsSettingsPanel() {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<TlsStatus | null>(null);
  const [domain, setDomain] = useState("");
  const [staging, setStaging] = useState(false);
  const [checks, setChecks] = useState<PreflightCheck[]>([]);
  const [preflightOk, setPreflightOk] = useState(false);
  const [checking, setChecking] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [serviceMode, setServiceMode] = useState<string | null>(null);
  const [desktopShell, setDesktopShell] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const domainInitialized = useRef(false);
  const { restartPhase, requestRestart } = useServiceRestartContext();

  const fetchStatus = useCallback(async () => {
    try {
      const s = await tlsApi.getStatus();
      setStatus(s);
      if (!domainInitialized.current && s.tls.domains[0]) {
        setDomain(s.tls.domains[0]);
        domainInitialized.current = true;
      }
      return s;
    } catch (err) {
      message.error(t("tls.loadError"));
      console.error(err);
      return null;
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void fetchStatus();
    updateApi
      .getUpdateStatus()
      .then((s) => {
        setServiceMode(s.service_mode ?? null);
        setDesktopShell(s.updates_managed_by_shell === true);
      })
      .catch(() => {
        setServiceMode(null);
        setDesktopShell(false);
      });
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [fetchStatus]);

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const startPolling = () => {
    stopPolling();
    pollRef.current = setInterval(() => {
      void fetchStatus();
    }, 2000);
  };

  const handlePreflight = async () => {
    const d = domain.trim();
    if (!d) {
      message.warning(t("tls.domainRequired"));
      return;
    }
    setChecking(true);
    try {
      const result = await tlsApi.preflight(d);
      setChecks(result.checks);
      setPreflightOk(result.ok);
      if (result.ok) {
        message.success(t("tls.preflightOk"));
      } else {
        message.error(t("tls.preflightFailed"));
      }
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("tls.preflightFailed"),
      );
    } finally {
      setChecking(false);
    }
  };

  const handleIssue = async () => {
    const d = domain.trim();
    if (!d) {
      message.warning(t("tls.domainRequired"));
      return;
    }
    setIssuing(true);
    try {
      const result = await tlsApi.issue(d, staging);
      setChecks(result.checks);
      setPreflightOk(result.ok);
      if (!result.ok) {
        message.error(t("tls.preflightFailed"));
        return;
      }
      message.info(t("tls.issueStarted"));
      startPolling();
      await fetchStatus();
    } catch (err) {
      message.error(err instanceof Error ? err.message : t("tls.issueFailed"));
    } finally {
      setIssuing(false);
    }
  };

  useEffect(() => {
    const state = status?.task.state;
    if (
      state === "restart_required" ||
      state === "active" ||
      state === "failed" ||
      state === "idle"
    ) {
      stopPolling();
    }
  }, [status?.task.state]);

  const eligible = status?.eligible ?? false;
  const renewal = Boolean(status?.renewal);
  const taskState = status?.task.state ?? "idle";
  const tlsEnabled = status?.tls.enabled ?? false;
  const busy = ["preflight", "challenging", "issuing", "installing"].includes(
    taskState,
  );
  const formLocked = busy || (tlsEnabled && !renewal);

  const checkColumns = [
    {
      title: t("tls.checkItem"),
      dataIndex: "id",
      key: "id",
      width: 140,
    },
    {
      title: t("tls.checkResult"),
      key: "ok",
      width: 100,
      render: (_: unknown, row: PreflightCheck) =>
        row.ok ? (
          <span className="font-semibold text-[#16a34a]">{t("tls.pass")}</span>
        ) : (
          <span className="font-semibold text-[#dc2626]">{t("tls.fail")}</span>
        ),
    },
    {
      title: t("tls.checkMessage"),
      dataIndex: "message",
      key: "message",
    },
  ];

  return (
    <div className={PANEL_SHELL_CLASS}>
      <TabPanelHeader
        icon={<Lock size={22} />}
        title={t("tls.title")}
        description={t("tls.subtitle")}
      />

      <div className={PANEL_BODY_CLASS}>
        <div className="w-full max-w-[880px] min-w-0">
          {loading && !status ? (
            <div className="flex justify-center py-12">
              <Spin />
            </div>
          ) : (
            <>
              <div className="mb-5 flex flex-col gap-3">
                {tlsEnabled && status?.tls.expires_at && (
                  <Alert
                    type="success"
                    showIcon
                    icon={<ShieldCheck size={16} />}
                    message={t("tls.activeCert", {
                      expires: status.tls.expires_at,
                      httpPort: status.tls.http_port,
                    })}
                  />
                )}

                {taskState === "restart_required" && (
                  <Alert
                    type="warning"
                    showIcon
                    message={t("tls.restartRequired")}
                    description={
                      serviceMode ? (
                        <div className={RESTART_BLOCK_CLASS}>
                          <p>{t("tls.restartRequiredHint")}</p>
                          <span>
                            <Button
                              type="primary"
                              icon={<Power size={14} />}
                              onClick={requestRestart}
                              disabled={
                                restartPhase !== "idle" &&
                                restartPhase !== "timeout"
                              }
                            >
                              {t("advancedSettings.update.restartServiceBtn")}
                            </Button>
                          </span>
                        </div>
                      ) : (
                        <div className={RESTART_BLOCK_CLASS}>
                          <p>{t("tls.restartRequiredHint")}</p>
                          <div className="flex flex-wrap items-center gap-1.5 [&_code]:rounded [&_code]:bg-[color-mix(in_srgb,var(--foreground)_10%,transparent)] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-[var(--font-mono, 'SFMono-Regular', Consolas, monospace)] [&_code]:text-xs">
                            <code>octop service restart</code>
                            <span className="text-xs text-muted-foreground">
                              /
                            </span>
                            <code>octop run</code>
                          </div>
                        </div>
                      )
                    }
                  />
                )}

                {taskState === "failed" && status?.task.error && (
                  <Alert type="error" showIcon message={status.task.error} />
                )}

                {!eligible && !tlsEnabled && (
                  <Alert
                    type="info"
                    showIcon
                    message={
                      desktopShell
                        ? t("tls.notEligibleDesktop")
                        : t("tls.notEligible")
                    }
                  />
                )}

                {status?.tls.dual_listeners && (
                  <Alert
                    type="info"
                    showIcon
                    message={t("tls.dualPortActive", {
                      httpPort: status.tls.http_port,
                      httpsPort: status.tls.https_port ?? 443,
                    })}
                  />
                )}
              </div>

              <div className="min-w-0 rounded-xl border border-border bg-muted px-[22px] py-5">
                <Steps
                  className="mb-[22px] pb-1"
                  current={stepsCurrent(taskState)}
                  status={stepsStatus(taskState)}
                  size="small"
                  items={[
                    { title: t("tls.stepPreflight") },
                    { title: t("tls.stepChallenge") },
                    { title: t("tls.stepIssue") },
                    { title: t("tls.stepInstall") },
                    { title: t("tls.stepRestart") },
                    { title: t("tls.stepActive") },
                  ]}
                />

                <div className="mb-4 flex max-w-[520px] flex-col gap-2">
                  <p className="m-0 text-[13px] font-semibold text-foreground">
                    {t("tls.domainLabel")}
                  </p>
                  <Input
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    placeholder={t("tls.domainPlaceholder")}
                    disabled={formLocked}
                  />
                </div>

                <div className="mb-[18px] flex max-w-[640px] items-start gap-2.5">
                  <Switch
                    checked={staging}
                    onChange={setStaging}
                    disabled={formLocked}
                  />
                  <p className="m-0 text-[13px] leading-[1.5] text-muted-foreground">
                    {t("tls.stagingHint")}
                  </p>
                </div>

                <div className="mb-1 flex flex-wrap gap-2.5">
                  <Button
                    onClick={() => void handlePreflight()}
                    loading={checking}
                    disabled={formLocked}
                  >
                    {t("tls.runPreflight")}
                  </Button>
                  <Button
                    type="primary"
                    onClick={() => void handleIssue()}
                    loading={issuing || busy}
                    disabled={!eligible || (!preflightOk && checks.length > 0)}
                  >
                    {renewal ? t("tls.renewCert") : t("tls.startIssue")}
                  </Button>
                  <Button
                    icon={<RefreshCw size={14} />}
                    onClick={() => void fetchStatus()}
                  >
                    {t("tls.refresh")}
                  </Button>
                </div>

                {checks.length > 0 && (
                  <div className="mt-5 border-t border-border pt-[18px]">
                    <p className="mt-0 mb-3 text-[13px] font-semibold text-foreground">
                      {t("tls.checksTitle")}
                    </p>
                    <Table
                      size="small"
                      rowKey="id"
                      scroll={{ x: "max-content" }}
                      pagination={false}
                      columns={checkColumns}
                      dataSource={checks}
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
