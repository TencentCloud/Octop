/**
 * MCP 接入 — user-level tokens for the memory MCP server.
 *
 * Embedded in the main memory page. External agents authenticate against the
 * Memory MCP endpoint with a plaintext token shown once at creation or rotation.
 */

import { useEffect, useMemo, useState } from "react";
import { Card, Form } from "@octop/ui";
import { useTranslation } from "react-i18next";

import {
  memorySharingApi,
  type SharingBinding,
  type SharingSession,
  type SharingSpace,
} from "@/api/modules/memorySharing";
import {
  memoryMcpApi,
  type CreateMemoryMcpTokenBody,
  type MemoryMcpToken,
  type MemoryMcpTokenCreated,
} from "@/api/modules/memoryMcp";
import { useAgent } from "@/context/AgentContext";
import { message } from "@/utils/message";
import { copyText } from "@/utils/copyText";
import { McpAccessBody } from "./McpAccessBody";
import {
  McpAccessModals,
  type CreateFormValues,
  type SwitchExpertFormValues,
} from "./McpAccessModals";
import {
  CODEX_HARNESS_REF,
  MCP_INSTALL_BASE_URL,
  MCP_SETUP_DOCS_URL,
} from "./mcpAccessLinks";
import { memorySettingsStyles as styles } from "./memorySettingsStyles";

export default function McpAccess() {
  const { t } = useTranslation();
  const { agents, activeAgentId } = useAgent((state) => ({
    agents: state.agents,
    activeAgentId: state.activeAgentId,
  }));

  const [tokenList, setTokenList] = useState<{
    spaceId: string | null;
    tokens: MemoryMcpToken[];
  } | null>(null);
  const [tokenReload, setTokenReload] = useState(0);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ detail?: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createExpertDefault, setCreateExpertDefault] = useState<string>("");
  const [createSpaceId, setCreateSpaceId] = useState<string | null>(null);
  const [created, setCreated] = useState<MemoryMcpTokenCreated | null>(null);
  const [codexTarget, setCodexTarget] = useState<{
    token: MemoryMcpToken;
    view: "model" | "setup";
  } | null>(null);
  const [commandTarget, setCommandTarget] = useState<MemoryMcpToken | null>(
    null,
  );
  const [rotating, setRotating] = useState(false);
  const [rotatedPlaintext, setRotatedPlaintext] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [switchTarget, setSwitchTarget] = useState<MemoryMcpToken | null>(null);
  const [switching, setSwitching] = useState(false);
  const [sharingSession, setSharingSession] = useState<SharingSession | null>(
    null,
  );
  const [statusFailed, setStatusFailed] = useState(false);
  const [statusAttempt, setStatusAttempt] = useState(0);
  const [spacesAttempt, setSpacesAttempt] = useState(0);
  const [connectCode, setConnectCode] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [changingAuthorization, setChangingAuthorization] = useState(false);
  const [spaces, setSpaces] = useState<SharingSpace[] | null>(null);
  const [spacesError, setSpacesError] = useState(false);
  const [spaceChoice, setSpaceChoice] = useState<string | undefined>();
  const [bindings, setBindings] = useState<Record<string, SharingBinding>>({});
  const [bindingError, setBindingError] = useState<string | null>(null);
  const [savingBinding, setSavingBinding] = useState(false);
  const [form] = Form.useForm<CreateFormValues>();
  const [switchForm] = Form.useForm<SwitchExpertFormValues>();

  const currentExpertId = agents.find(
    (agent) => agent.agent_id === activeAgentId && !agent.bridge,
  )?.agent_id;
  const currentBinding = currentExpertId
    ? bindings[currentExpertId]
    : undefined;
  const scopedSpace =
    sharingSession?.space_id && sharingSession.space_id !== "*"
      ? sharingSession.space_id
      : undefined;
  const suggestedSpace = spaces?.some(
    (space) => space.space_id === currentBinding?.space_id,
  )
    ? currentBinding?.space_id
    : scopedSpace;
  const requestedSpace = spaceChoice ?? suggestedSpace;
  const spaceId = spaces?.some((space) => space.space_id === requestedSpace)
    ? (requestedSpace ?? null)
    : null;
  const canListTokens = Boolean(
    sharingSession?.connected &&
    spaces &&
    (!currentExpertId || currentBinding || bindingError === currentExpertId) &&
    (spaceId || !scopedSpace),
  );
  const tokens =
    canListTokens && tokenList?.spaceId === spaceId ? tokenList.tokens : [];
  const load = () => setTokenReload((value) => value + 1);

  useEffect(() => {
    let current = true;
    setStatusFailed(false);
    void memorySharingApi.status().then(
      (session) => {
        if (current) setSharingSession(session);
      },
      () => {
        if (current) setStatusFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [statusAttempt]);

  useEffect(() => {
    if (!sharingSession?.connected) return;
    let cancelled = false;
    setSpacesError(false);
    void memorySharingApi
      .spaces()
      .then(({ spaces }) => {
        if (!cancelled) setSpaces(spaces);
      })
      .catch(() => {
        if (!cancelled) setSpacesError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [sharingSession, spacesAttempt]);

  useEffect(() => {
    if (!currentExpertId) return;
    let cancelled = false;
    void memorySharingApi
      .binding(currentExpertId)
      .then((binding) => {
        if (!cancelled)
          setBindings((value) => ({ ...value, [currentExpertId]: binding }));
      })
      .catch(() => {
        if (!cancelled) setBindingError(currentExpertId);
      });
    return () => {
      cancelled = true;
    };
  }, [currentExpertId]);

  useEffect(() => {
    if (!canListTokens) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    const list = spaceId ? memoryMcpApi.list(spaceId) : memoryMcpApi.list();
    void list
      .then((tokens) => {
        if (!cancelled) setTokenList({ spaceId, tokens });
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setLoadError({ detail: e instanceof Error ? e.message : undefined });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canListTokens, spaceId, tokenReload]);

  const replaceSession = (session: SharingSession) => {
    setSpaces(null);
    setSpacesError(false);
    setSpaceChoice(undefined);
    setTokenList(null);
    setCodexTarget(null);
    setCreated(null);
    setCommandTarget(null);
    setRotatedPlaintext(null);
    setSharingSession(session);
  };

  const handleConnect = async () => {
    setConnecting(true);
    try {
      replaceSession(await memorySharingApi.connect(connectCode.trim()));
      setConnectCode("");
      setChangingAuthorization(false);
    } catch (e) {
      message.error(e instanceof Error ? e.message : "连接失败");
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setConnecting(true);
    try {
      replaceSession(await memorySharingApi.disconnect());
    } catch (e) {
      message.error(
        e instanceof Error ? e.message : t("memory.sharing.failed"),
      );
    } finally {
      setConnecting(false);
    }
  };

  const updateBinding = async (target: string | null) => {
    if (!currentExpertId) return;
    setSavingBinding(true);
    try {
      const updated = await memorySharingApi.bind(currentExpertId, target);
      setBindings((value) => ({ ...value, [currentExpertId]: updated }));
      load();
      if (updated.previous_token_revoked === false) {
        message.warning(
          t(
            "memory.sharing.revokePreviousFailed",
            "绑定已更新，但旧专家凭据仍可能有效。请在 Memory 管理端撤销。",
          ),
        );
      }
    } catch (e) {
      message.error(
        e instanceof Error ? e.message : t("memory.sharing.failed"),
      );
    } finally {
      setSavingBinding(false);
    }
  };

  // Token expert_ids are agent ids, so the picker reuses the loaded agent list
  // instead of introducing another endpoint. Bridge shadows are excluded: they
  // are remote placeholders that cannot own a local memory store.
  const expertOptions = useMemo(
    () =>
      agents
        .filter((agent) => !agent.bridge)
        .map((agent) => ({
          value: agent.agent_id,
          label: `${agent.name} · ${agent.agent_id}`,
        })),
    [agents],
  );

  const expertNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const agent of agents) map.set(agent.agent_id, agent.name);
    return map;
  }, [agents]);

  /** Default for a new token: the expert the user is looking at right now. */
  const defaultExpertId = useMemo(() => {
    if (expertOptions.some((option) => option.value === activeAgentId)) {
      return activeAgentId as string;
    }
    return expertOptions[0]?.value ?? "";
  }, [expertOptions, activeAgentId]);
  const canCreate = canListTokens && Boolean(spaceId || defaultExpertId);

  const openCreate = () => {
    setCreateExpertDefault(defaultExpertId);
    setCreateSpaceId(spaceId);
    setCreateOpen(true);
  };

  // The create modal is destroyed on close, so the default expert can only be
  // written once its Form is mounted (same commit as ``createOpen``).
  useEffect(() => {
    if (!createOpen) return;
    form.setFieldsValue({ expert_id: createExpertDefault, access: "write" });
  }, [createOpen, createExpertDefault, form]);

  const openSwitchExpert = (token: MemoryMcpToken) => {
    setSwitchTarget(token);
  };

  useEffect(() => {
    if (!switchTarget) return;
    const ids = switchTarget.expert_ids ?? [];
    switchForm.setFieldsValue({
      expert_id: ids.length === 1 ? ids[0] : undefined,
    });
  }, [switchTarget, switchForm]);

  const mcpEndpoint = (mcpUrl?: string) =>
    mcpUrl || `${sharingSession?.base_url?.replace(/\/+$/, "") || origin}/mcp/`;

  const buildClientConfig = (mcpUrl?: string) =>
    JSON.stringify(
      {
        mcpServers: {
          "octop-memory": {
            type: "http",
            url: mcpEndpoint(mcpUrl),
            headers: { Authorization: "Bearer <TOKEN>" },
          },
        },
      },
      null,
      2,
    );

  const buildInstallScript = (mcpUrl?: string) => {
    const endpoint = mcpEndpoint(mcpUrl).replaceAll("'", "'\\''");
    return `bash -c 'set -e; installer=$(curl -fsSL "$1"); IFS= read -rs -p "Token: " OCTOP_MEMORY_TOKEN </dev/tty; printf "\\n" >/dev/tty; export OCTOP_MEMORY_TOKEN OCTOP_MEMORY_REF="$2"; exec sh -c "$installer" sh --url "$3"' octop '${MCP_INSTALL_BASE_URL}/install.sh' '${CODEX_HARNESS_REF}' '${endpoint}'`;
  };

  const buildAiPrompt = (mcpUrl?: string) =>
    [
      MCP_SETUP_DOCS_URL,
      `OCTOP_URL=${mcpEndpoint(mcpUrl)}`,
      t(
        "memory.sharing.localTokenHint",
        "请让我在本机输入 Token，并避免在对话中粘贴凭据。",
      ),
      "安装后按文档里的验证步骤检查召回与上报，并把结果告诉我。",
    ].join("\n");

  const syncWheel = import.meta.env.VITE_CODEX_HARNESS_WHEEL as
    | string
    | undefined;
  const buildCodexPrompt = (token: MemoryMcpToken) =>
    [
      t(
        "memory.mcp.codexPromptIntro",
        "请帮我在本机为 Codex 接入 Octop Memory，使用 MCP 地址 {{endpoint}}。",
        { endpoint: mcpEndpoint(token.mcp_url) },
      ),
      syncWheel
        ? t(
            "memory.mcp.codexSyncInstaller",
            "在临时 Python 环境安装此实例提供的安装包 {{wheel}}。运行 octop-memory-harness install --url {{endpoint}} --terminals codex，沿用当前安装范围。",
            {
              wheel: new URL(syncWheel, origin).href,
              endpoint: mcpEndpoint(token.mcp_url),
            },
          )
        : t(
            "memory.mcp.codexPromptInstall",
            "下载并检查官方安装脚本后执行安装。macOS / Linux 使用 {{shellInstaller}}，传入 --url 和 --terminals codex。Windows PowerShell 使用 {{windowsInstaller}}，传入 -Url 和 -Terminals codex。",
            {
              shellInstaller: `${MCP_INSTALL_BASE_URL}/install.sh`,
              windowsInstaller: `${MCP_INSTALL_BASE_URL}/install.ps1`,
            },
          ),
      !syncWheel &&
        t(
          "memory.mcp.codexInstallerRef",
          "运行安装器时设置 OCTOP_MEMORY_REF={{ref}}。",
          {
            ref: CODEX_HARNESS_REF,
          },
        ),
      t(
        "memory.mcp.codexPromptToken",
        "请让我在本机终端以隐藏输入的方式提供本次 Token，通过 OCTOP_MEMORY_TOKEN 传给安装器。仅在我确认接入同一个记忆空间时，才复用同一地址已有的本机凭据。请将 Token 明文留在本机，避免写入对话、命令文本或日志。",
      ),
      token.scopes?.includes("write")
        ? [
            t(
              "memory.mcp.enablePanelSync",
              "启用面板同步：安装前设置 OCTOP_CODEX_PANEL_SYNC=1 和 OCTOP_CODEX_REVIEW_URL={{url}}。升级时沿用本机当前提取方式。首次安装才设置 OCTOP_CODEX_EXTRACTION=codex。检查 codexPanelSync 已开启，之后用面板的「应用到终端」发布选择。",
              {
                url: origin + "/api/memory-mcp/codex-review",
              },
            ),
            t(
              "memory.mcp.codexPromptReadWrite",
              "这个 Token 有读写权限。请核对自动召回和会话上报 hooks 已配置，确认 Codex 能发现 memory_get 和 memory_save。用只读操作验证连接，避免写入测试记忆。",
            ),
          ]
            .filter(Boolean)
            .join("\n")
        : t(
            "memory.mcp.codexPromptReadOnly",
            "这个 Token 只有读取权限。请在运行安装器前设置 OCTOP_CODEX_READ_ONLY=1，核对自动召回已配置，并验证 Codex 能使用 memory_get。",
          ),
      t(
        "memory.mcp.codexPromptResult",
        "完成后请报告验证结果，以及还需我在 Codex 界面完成的重启或 hook 信任操作。",
      ),
    ]
      .filter(Boolean)
      .join("\n\n");

  const buildInstallPowerShell = (mcpUrl?: string) => {
    const endpoint = mcpEndpoint(mcpUrl).replaceAll("'", "''");
    return [
      "& {",
      "  $file = Join-Path ([IO.Path]::GetTempPath()) (([guid]::NewGuid()).ToString() + '.ps1')",
      "  $oldRef = $env:OCTOP_MEMORY_REF; $oldToken = $env:OCTOP_MEMORY_TOKEN",
      "  try {",
      `    Invoke-WebRequest '${MCP_INSTALL_BASE_URL}/install.ps1' -OutFile $file -ErrorAction Stop`,
      "    $secret = Read-Host 'Token' -AsSecureString",
      "    $env:OCTOP_MEMORY_TOKEN = ([Net.NetworkCredential]::new('', $secret)).Password",
      `    $env:OCTOP_MEMORY_REF = '${CODEX_HARNESS_REF}'`,
      `    & $file -Url '${endpoint}'`,
      "  } finally {",
      "    $env:OCTOP_MEMORY_TOKEN = $oldToken; $env:OCTOP_MEMORY_REF = $oldRef",
      "    Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue",
      "  }",
      "}",
    ].join("\n");
  };

  const handleCreate = async () => {
    let values: CreateFormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setCreating(true);
    try {
      const body: CreateMemoryMcpTokenBody = {
        name: values.name.trim(),
        scopes: values.access === "read" ? ["read"] : ["read", "write"],
      };
      if (createSpaceId) body.space_id = createSpaceId;
      else if (values.expert_id) body.expert_ids = [values.expert_id];
      else return;
      const result = await memoryMcpApi.create(body);
      setCreateOpen(false);
      form.resetFields();
      setCreated(result);
      load();
    } catch (e) {
      message.error(
        e instanceof Error
          ? e.message
          : t("memory.mcp.createFailed", "创建失败，请重试"),
      );
    } finally {
      setCreating(false);
    }
  };

  const handleSwitchExpert = async () => {
    if (!switchTarget) return;
    let values: SwitchExpertFormValues;
    try {
      values = await switchForm.validateFields();
    } catch {
      return;
    }
    const expertId = values.expert_id;
    if (!expertId) return;
    setSwitching(true);
    try {
      await memoryMcpApi.update(switchTarget.token_id, {
        expert_ids: [expertId],
      });
      message.success(t("memory.mcp.switchExpertSuccess", "已切换上报专家"));
      setSwitchTarget(null);
      switchForm.resetFields();
      load();
    } catch (e) {
      message.error(
        e instanceof Error
          ? e.message
          : t("memory.mcp.switchExpertFailed", "切换失败，请重试"),
      );
    } finally {
      setSwitching(false);
    }
  };

  const handleCopy = async () => {
    if (!created) return;
    const ok = await copyText(created.plaintext);
    if (ok) {
      message.success(t("memory.mcp.copied", "已复制"));
    } else {
      message.error(t("memory.mcp.copyFailed", "复制失败，请手动选中后复制"));
    }
  };

  const copySetupCommand = async (command: string) => {
    const ok = await copyText(command);
    if (ok) {
      message.success(t("memory.mcp.copied", "已复制"));
    } else {
      message.error(t("memory.mcp.copyFailed", "复制失败，请手动选中后复制"));
    }
  };

  const handleRegenerateCommand = async () => {
    if (!commandTarget || rotating || rotatedPlaintext) return;
    setRotating(true);
    try {
      const targetSpace = commandTarget.space_id ?? spaceId;
      const result = targetSpace
        ? await memoryMcpApi.rotate(commandTarget.token_id, targetSpace)
        : await memoryMcpApi.rotate(commandTarget.token_id);
      setRotatedPlaintext(result.plaintext);
    } catch (e) {
      message.error(
        e instanceof Error
          ? e.message
          : t("memory.mcp.rotateFailed", "重新生成失败，请重试"),
      );
    } finally {
      setRotating(false);
    }
  };

  const closeCommandModal = () => {
    if (rotating) return;
    const rotated = rotatedPlaintext !== null;
    setCommandTarget(null);
    setRotatedPlaintext(null);
    // Refresh the hint after rotation.
    if (rotated) load();
  };

  const handleRevoke = async (token: MemoryMcpToken) => {
    setRevokingId(token.token_id);
    try {
      await memoryMcpApi.revoke(token.token_id);
      message.success(t("memory.mcp.revoked", "Token 已撤销"));
      load();
    } catch (e) {
      message.error(
        e instanceof Error
          ? e.message
          : t("memory.mcp.revokeFailed", "撤销失败，请重试"),
      );
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <Card
      className={styles.settingCard}
      classNames={{ body: styles.sharingBody }}
    >
      <McpAccessBody
        tokens={tokens}
        sharingSession={sharingSession}
        canCreate={canCreate}
        openCreate={openCreate}
        statusFailed={statusFailed}
        setStatusAttempt={setStatusAttempt}
        changingAuthorization={changingAuthorization}
        connecting={connecting}
        connectCode={connectCode}
        handleConnect={handleConnect}
        setConnectCode={setConnectCode}
        scopedSpace={scopedSpace}
        setChangingAuthorization={setChangingAuthorization}
        handleDisconnect={handleDisconnect}
        spaceId={spaceId}
        spaces={spaces}
        spacesError={spacesError}
        savingBinding={savingBinding}
        setSpaceChoice={setSpaceChoice}
        currentExpertId={currentExpertId}
        currentBinding={currentBinding}
        updateBinding={updateBinding}
        expertNames={expertNames}
        setSpacesAttempt={setSpacesAttempt}
        bindingError={bindingError}
        canListTokens={canListTokens}
        loadError={loadError}
        load={load}
        loading={loading}
        tokenList={tokenList}
        copySetupCommand={copySetupCommand}
        buildClientConfig={buildClientConfig}
        setCommandTarget={setCommandTarget}
        setCodexTarget={setCodexTarget}
        openSwitchExpert={openSwitchExpert}
        handleRevoke={handleRevoke}
        revokingId={revokingId}
      />
      <McpAccessModals
        createOpen={createOpen}
        creating={creating}
        handleCreate={handleCreate}
        setCreateOpen={setCreateOpen}
        form={form}
        createSpaceId={createSpaceId}
        expertOptions={expertOptions}
        switchTarget={switchTarget}
        switching={switching}
        handleSwitchExpert={handleSwitchExpert}
        setSwitchTarget={setSwitchTarget}
        switchForm={switchForm}
        codexTarget={codexTarget}
        setCodexTarget={setCodexTarget}
        buildCodexPrompt={buildCodexPrompt}
        copySetupCommand={copySetupCommand}
        created={created}
        setCreated={setCreated}
        buildInstallScript={buildInstallScript}
        handleCopy={handleCopy}
        buildInstallPowerShell={buildInstallPowerShell}
        buildAiPrompt={buildAiPrompt}
        buildClientConfig={buildClientConfig}
        commandTarget={commandTarget}
        rotating={rotating}
        handleRegenerateCommand={handleRegenerateCommand}
        closeCommandModal={closeCommandModal}
        rotatedPlaintext={rotatedPlaintext}
      />
    </Card>
  );
}
