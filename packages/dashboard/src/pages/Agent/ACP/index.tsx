import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, App, Button, Empty, Form, Switch } from "@octop/ui";

import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import PageShell from "@/layouts/PageShell";
import { CardSkeleton } from "@/components/Skeleton";
import PeerOnlyRemoteAlert from "@/components/PeerOnlyRemoteAlert";
import { acpApi, type AcpHostStatus } from "@/api/modules/acp";
import {
  ACP_DEFAULT_STDIO_BUFFER_LIMIT_BYTES,
  type ACPRunnerConfig,
} from "@/api/types/acp";
import { useAgent } from "@/context/AgentContext";
import { blocksAcpOutboundFromConfig } from "@/utils/agentBackendForm";
import { OctopCardGrid } from "@/components/OctopCard";
import { ACPCard } from "./components/ACPCard";
import {
  ACPDrawer,
  formValuesToRunner,
  runnerToFormValues,
} from "./components/ACPDrawer";
import { BUILTIN_RUNNER_ORDER, isBuiltinRunner } from "./constants";

const EMPTY_RUNNERS: Record<string, ACPRunnerConfig> = {};
const SCOPE_HINT_CLASS = "m-0 text-xs leading-[1.5] text-muted-foreground";

function probeFailureText(t: TFunction, status: AcpHostStatus): string {
  const statusText = t(`acp.host.status.${status.status}`, {
    defaultValue: t("acp.host.status.degraded"),
  });
  const detail = status.detail?.trim() ?? "";
  if (!detail || detail === statusText) {
    return t("acp.saveNeedsInstall", { status: statusText });
  }
  return t("acp.saveNeedsInstallDetail", { status: statusText, detail });
}

async function runnerIsInstalled(
  runnerKey: string,
  runner: ACPRunnerConfig,
): Promise<AcpHostStatus> {
  return acpApi.probeHost({
    runner: runnerKey,
    command: runner.command.trim(),
    args: runner.args,
    env: runner.env,
  });
}

interface ACPPanelProps {
  /** When set (Experts tools drawer), use this agent instead of the chat selection. */
  agentId?: string | null;
}

/** ACP runners manager — shared by `/acp` and Personalization → Tools. */
export function ACPPanel({ agentId: agentIdProp }: ACPPanelProps = {}) {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
  const { activeAgentId: contextAgentId, agents } = useAgent((state) => ({
    activeAgentId: state.activeAgentId,
    agents: state.agents,
  }));
  const activeAgentId =
    agentIdProp !== undefined ? agentIdProp : contextAgentId;
  /** Only the Experts tools drawer should tunnel account-global ACP runners. */
  const runnersScopeId = agentIdProp;
  const [runners, setRunners] =
    useState<Record<string, ACPRunnerConfig>>(EMPTY_RUNNERS);
  const [toolEnabled, setToolEnabled] = useState(false);
  const [runnersLoading, setRunnersLoading] = useState(true);
  const [toolLoading, setToolLoading] = useState(false);
  const [toolToggleLoading, setToolToggleLoading] = useState(false);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [toggleLoadingKey, setToggleLoadingKey] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isCreateMode, setIsCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const activeAgentIdRef = useRef(activeAgentId);

  const activeAgent = useMemo(
    () => agents.find((row) => row.agent_id === activeAgentId) ?? null,
    [agents, activeAgentId],
  );
  const outboundBlocked = blocksAcpOutboundFromConfig(
    activeAgent?.config ?? null,
  );
  // Under directory sandbox: lock runner enable/edit only. The per-agent
  // acp_runner tool toggle stays available (host-spawned runners may already
  // be enabled for other agents on this account).

  useEffect(() => {
    activeAgentIdRef.current = activeAgentId;
  }, [activeAgentId]);

  useEffect(() => {
    let cancelled = false;
    setRunnersLoading(true);
    void (async () => {
      try {
        const data = await acpApi.getGlobalRunners(runnersScopeId);
        if (!cancelled) {
          setRunners(data.runners || EMPTY_RUNNERS);
        }
      } catch {
        if (!cancelled) {
          message.error(t("acp.loadFailed"));
        }
      } finally {
        if (!cancelled) {
          setRunnersLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [t, runnersScopeId]);

  useEffect(() => {
    if (!activeAgentId) {
      setToolEnabled(false);
      setToolLoading(false);
      return;
    }

    const agentId = activeAgentId;
    setToolLoading(true);

    let cancelled = false;
    void (async () => {
      try {
        const data = await acpApi.getConfig(agentId);
        if (!cancelled && activeAgentIdRef.current === agentId) {
          setToolEnabled(data.tool_enabled);
        }
      } catch {
        if (!cancelled && activeAgentIdRef.current === agentId) {
          message.error(t("acp.loadFailed"));
        }
      } finally {
        if (!cancelled && activeAgentIdRef.current === agentId) {
          setToolLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeAgentId, t]);

  const orderedKeys = useMemo(() => {
    const keys = Object.keys(runners || {});
    return [
      ...BUILTIN_RUNNER_ORDER.filter((k) => keys.includes(k)),
      ...keys.filter((k) => !isBuiltinRunner(k)).sort(),
    ];
  }, [runners]);

  const cards = useMemo(() => {
    const enabled: { key: string; cfg: ACPRunnerConfig }[] = [];
    const disabled: { key: string; cfg: ACPRunnerConfig }[] = [];
    for (const key of orderedKeys) {
      const cfg = runners[key];
      if (!cfg) continue;
      (cfg.enabled ? enabled : disabled).push({ key, cfg });
    }
    return [...enabled, ...disabled];
  }, [runners, orderedKeys]);

  const persistRunners = useCallback(
    async (next: Record<string, ACPRunnerConfig>) => {
      const saved = await acpApi.updateGlobalRunners(next, runnersScopeId);
      setRunners(saved.runners || EMPTY_RUNNERS);
      return saved.runners;
    },
    [runnersScopeId],
  );

  const persistToolEnabled = useCallback(
    async (agentId: string, checked: boolean) => {
      const saved = await acpApi.updateToolEnabled(agentId, checked);
      if (activeAgentIdRef.current === agentId) {
        setToolEnabled(saved.tool_enabled);
      }
      return saved.tool_enabled;
    },
    [],
  );

  const handleToolToggle = async (checked: boolean) => {
    const agentId = activeAgentIdRef.current;
    if (!agentId || toolLoading) return;
    setToolToggleLoading(true);
    try {
      await persistToolEnabled(agentId, checked);
      message.success(t("acp.configSaved"));
    } catch {
      message.error(t("acp.configFailed"));
    } finally {
      setToolToggleLoading(false);
    }
  };

  const handleToggleEnabled = async (runnerKey: string, checked: boolean) => {
    // Runners are account-global; only block *enabling* under sandbox.
    if (runnersLoading || (outboundBlocked && checked)) return;
    const runner = runners[runnerKey];
    if (!runner) return;
    if (!runner.command?.trim() && checked) {
      message.warning(t("acp.commandRequired"));
      return;
    }
    setToggleLoadingKey(runnerKey);
    try {
      if (checked) {
        const probe = await runnerIsInstalled(runnerKey, runner);
        if (probe.status !== "ready" && probe.status !== "installed") {
          message.error(probeFailureText(t, probe));
          return;
        }
      }
      const nextRunners = {
        ...runners,
        [runnerKey]: { ...runner, enabled: checked },
      };
      await persistRunners(nextRunners);
      message.success(t("acp.configSaved"));
    } catch {
      message.error(t("acp.configFailed"));
    } finally {
      setToggleLoadingKey(null);
    }
  };

  const openEdit = (key: string) => {
    if (outboundBlocked) return;
    const cfg = runners[key];
    setIsCreateMode(false);
    setActiveKey(key);
    setDrawerOpen(true);
    form.setFieldsValue(runnerToFormValues(key, cfg));
  };

  const openCreate = () => {
    setIsCreateMode(true);
    setActiveKey(null);
    setDrawerOpen(true);
    form.resetFields();
    form.setFieldsValue({
      runnerKey: "",
      enabled: true,
      command: "",
      argsText: "",
      envText: "",
      trusted: true,
      tool_parse_mode: "update_detail",
      stdio_buffer_limit_bytes: ACP_DEFAULT_STDIO_BUFFER_LIMIT_BYTES,
    });
  };

  const handleSubmit = async (values: Record<string, unknown>) => {
    const targetKey = String(values.runnerKey || activeKey || "").trim();
    if (!targetKey) return;
    const existing = runners[targetKey];
    const renaming =
      !isCreateMode && activeKey !== null && targetKey !== activeKey;
    if ((isCreateMode || renaming) && existing?.enabled) {
      message.error(t("acp.runnerKeyExists"));
      return;
    }
    const reenable = Boolean(
      (isCreateMode || renaming) && existing && !existing.enabled,
    );
    const runner = formValuesToRunner(values);
    setSaving(true);
    try {
      if (runner.enabled) {
        const probe = await runnerIsInstalled(targetKey, runner);
        if (probe.status !== "ready" && probe.status !== "installed") {
          message.error(probeFailureText(t, probe));
          return;
        }
      }
      const nextRunners = { ...runners };
      if (!isCreateMode && activeKey && activeKey !== targetKey) {
        delete nextRunners[activeKey];
      }
      nextRunners[targetKey] = runner;
      await persistRunners(nextRunners);
      setDrawerOpen(false);
      message.success(
        reenable && runner.enabled
          ? t("acp.runnerReenabled")
          : isCreateMode
            ? t("acp.createSuccess")
            : t("acp.configSaved"),
      );
    } catch {
      message.error(t("acp.configFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => {
    if (!activeKey || isBuiltinRunner(activeKey)) return;
    modal.confirm({
      title: t("acp.deleteTitle", { name: activeKey }),
      content: t("acp.deleteConfirm"),
      okText: t("common.delete"),
      cancelText: t("common.cancel"),
      okButtonProps: { danger: true },
      onOk: async () => {
        const nextRunners = { ...runners };
        delete nextRunners[activeKey];
        await persistRunners(nextRunners);
        setDrawerOpen(false);
        message.success(t("acp.deleteSuccess"));
      },
    });
  };

  const toolToggleDisabled = !activeAgentId || toolLoading;

  const toolSwitch = (
    <Switch
      key={activeAgentId ?? "none"}
      checked={toolEnabled}
      loading={toolLoading || toolToggleLoading}
      disabled={toolToggleDisabled}
      onChange={handleToolToggle}
    />
  );

  return (
    <>
      {agentIdProp === undefined ? (
        <PeerOnlyRemoteAlert hintKey="peerOnlyAcp" />
      ) : null}
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0 [&>p:last-child]:mb-0">
          <div className="mb-1 text-[13px] leading-[1.55] text-foreground/85">
            {t("acp.description")}
          </div>
          <p className={SCOPE_HINT_CLASS}>{t("acp.globalRunnersHint")}</p>
        </div>
        <Button type="primary" onClick={openCreate}>
          {t("acp.create")}
        </Button>
      </div>

      {activeAgentId && outboundBlocked ? (
        <Alert
          type="info"
          showIcon
          className="m-0 mb-4"
          message={t("acp.outboundBlockedHint")}
        />
      ) : null}

      {runnersLoading && cards.length === 0 ? (
        <CardSkeleton count={4} />
      ) : (
        <OctopCardGrid className="grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4 pt-1 pb-5 *:min-w-0 max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-3">
          {cards.map(({ key, cfg }) => (
            <ACPCard
              key={key}
              runnerKey={key}
              config={cfg}
              isHover={hoverKey === key}
              toggleLoading={toggleLoadingKey === key}
              interactionDisabled={outboundBlocked}
              onClick={() => openEdit(key)}
              onMouseEnter={() => setHoverKey(key)}
              onMouseLeave={() => setHoverKey(null)}
              onToggleEnabled={handleToggleEnabled}
            />
          ))}
        </OctopCardGrid>
      )}

      <div className="mt-0 border-t border-border pt-4">
        <p className="m-0 mb-2.5 text-xs leading-5 text-muted-foreground">
          {t("acp.toolEnabledHint")}
        </p>
        {!activeAgentId ? (
          <Empty
            description={t("mbtiPage.pickAgent")}
            image={Empty.PRESENTED_IMAGE_SIMPLE}
          />
        ) : (
          <div className="flex items-center gap-2.5 text-[13px] leading-5 text-foreground/85">
            <span>{t("acp.toolEnabled")}</span>
            {toolSwitch}
          </div>
        )}
      </div>

      <ACPDrawer
        open={drawerOpen}
        activeKey={activeKey}
        isCreateMode={isCreateMode}
        form={form}
        saving={saving}
        canEditKey={
          isCreateMode || (activeKey ? !isBuiltinRunner(activeKey) : false)
        }
        canDelete={
          !isCreateMode && activeKey !== null && !isBuiltinRunner(activeKey)
        }
        onClose={() => setDrawerOpen(false)}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
    </>
  );
}

/** Standalone ACP page (sidebar Control entry). */
export default function ACPPage() {
  const { t } = useTranslation();
  return (
    <PageShell
      title={t("pageShell.acp.title")}
      subtitle={t("pageShell.acp.subtitle")}
      agentScoped
    >
      <ACPPanel />
    </PageShell>
  );
}
