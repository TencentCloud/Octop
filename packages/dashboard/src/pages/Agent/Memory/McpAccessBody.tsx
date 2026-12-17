import type { Dispatch, SetStateAction } from "react";
import {
  Alert,
  Button,
  Empty,
  Popconfirm,
  Select,
  Input,
  Skeleton,
  Space,
  Table,
  Tag,
  Typography,
} from "@/ui";
import type { TableColumnsType } from "@/ui";
import { KeyRound, Plus, Terminal, Trash2, UserRoundCog } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { SharingBinding, SharingSession, SharingSpace } from "../../../api/modules/memorySharing";
import type { MemoryMcpToken } from "../../../api/modules/memoryMcp";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import { formatServerIsoDateTime } from "../../../utils/formatMessageTime";
import { MCP_SETUP_DOCS_URL } from "./mcpAccessLinks";
import SectionIcon from "./shared/SectionIcon";
import { memorySettingsStyles as styles } from "./memorySettingsStyles";

const ACTION_TEXT_STYLE = { paddingInline: 4, height: 24 } as const;

export function McpAccessBody({
  tokens,
  sharingSession,
  canCreate,
  openCreate,
  statusFailed,
  setStatusAttempt,
  changingAuthorization,
  connecting,
  connectCode,
  handleConnect,
  setConnectCode,
  scopedSpace,
  setChangingAuthorization,
  handleDisconnect,
  spaceId,
  spaces,
  spacesError,
  savingBinding,
  setSpaceChoice,
  currentExpertId,
  currentBinding,
  updateBinding,
  expertNames,
  setSpacesAttempt,
  bindingError,
  canListTokens,
  loadError,
  load,
  loading,
  tokenList,
  copySetupCommand,
  buildClientConfig,
  setCommandTarget,
  setCodexTarget,
  openSwitchExpert,
  handleRevoke,
  revokingId,
}: {
  tokens: MemoryMcpToken[];
  sharingSession: SharingSession | null;
  canCreate: boolean;
  openCreate: () => void;
  statusFailed: boolean;
  setStatusAttempt: Dispatch<SetStateAction<number>>;
  changingAuthorization: boolean;
  connecting: boolean;
  connectCode: string;
  handleConnect: () => Promise<void>;
  setConnectCode: Dispatch<SetStateAction<string>>;
  scopedSpace: string | undefined;
  setChangingAuthorization: Dispatch<SetStateAction<boolean>>;
  handleDisconnect: () => Promise<void>;
  spaceId: string | null;
  spaces: SharingSpace[] | null;
  spacesError: boolean;
  savingBinding: boolean;
  setSpaceChoice: Dispatch<SetStateAction<string | undefined>>;
  currentExpertId: string | undefined;
  currentBinding: SharingBinding | undefined;
  updateBinding: (target: string | null) => Promise<void>;
  expertNames: Map<string, string>;
  setSpacesAttempt: Dispatch<SetStateAction<number>>;
  bindingError: string | null;
  canListTokens: boolean;
  loadError: { detail?: string } | null;
  load: () => void;
  loading: boolean;
  tokenList: { spaceId: string | null; tokens: MemoryMcpToken[] } | null;
  copySetupCommand: (command: string) => Promise<void>;
  buildClientConfig: (mcpUrl?: string) => string;
  setCommandTarget: Dispatch<SetStateAction<MemoryMcpToken | null>>;
  setCodexTarget: Dispatch<
    SetStateAction<{ token: MemoryMcpToken; view: "model" | "setup" } | null>
  >;
  openSwitchExpert: (token: MemoryMcpToken) => void;
  handleRevoke: (token: MemoryMcpToken) => Promise<void>;
  revokingId: string | null;
}) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const endpoint =
    tokens[0]?.mcp_url ||
    (sharingSession?.base_url && `${sharingSession.base_url}/mcp/`);
  const columns: TableColumnsType<MemoryMcpToken> = [
    {
      title: t("memory.mcp.columnName", "名称"),
      dataIndex: "name",
      key: "name",
      render: (name: string) => (
        <Typography.Text strong>{name}</Typography.Text>
      ),
    },
    {
      title: t("memory.mcp.columnHint", "Token 提示"),
      dataIndex: "token_hint",
      key: "token_hint",
      render: (hint: string) => <Typography.Text code>{hint}</Typography.Text>,
    },
    {
      title: t("memory.mcp.columnExperts", "上报专家"),
      dataIndex: "expert_ids",
      key: "expert_ids",
      render: (_: unknown, token) => {
        const ids = token.expert_ids ?? [];
        if (ids.length === 0) {
          return <Tag>{t("memory.mcp.allExperts", "不限")}</Tag>;
        }
        if (ids.length === 1) {
          const id = ids[0];
          return <Tag title={id}>{expertNames.get(id) ?? id}</Tag>;
        }
        // Historical tokens may still carry several experts; keep them legible
        // without pretending there is a single binding.
        return (
          <Space size={[4, 4]} wrap>
            <Typography.Text type="secondary">
              {t("memory.mcp.expertCount", "{{count}} 个专家", {
                count: ids.length,
              })}
            </Typography.Text>
            {ids.map((id: string) => (
              <Tag key={id} title={id}>
                {expertNames.get(id) ?? id}
              </Tag>
            ))}
          </Space>
        );
      },
    },
    {
      title: t("memory.sharing.scopes", "权限"),
      key: "scopes",
      render: (_: unknown, token) =>
        token.scopes?.length ? (
          <Space size={4} wrap>
            <Tag>
              {token.scopes.includes("write")
                ? t("memory.sharing.readWrite", "读写")
                : t("memory.readOnly", "只读")}
            </Tag>
            {token.scopes.includes("review") && (
              <Tag>{t("memory.sharing.review", "审核")}</Tag>
            )}
          </Space>
        ) : (
          <Typography.Text type="secondary">-</Typography.Text>
        ),
    },
    {
      title: t("memory.mcp.columnCreatedAt", "创建时间"),
      dataIndex: "created_at",
      key: "created_at",
      render: (value: string) => (
        <span>{formatServerIsoDateTime(value, timeZone)}</span>
      ),
    },
    {
      title: t("memory.mcp.columnLastUsedAt", "最近使用"),
      dataIndex: "last_used_at",
      key: "last_used_at",
      render: (value: string | null) =>
        value ? (
          <span>{formatServerIsoDateTime(value, timeZone)}</span>
        ) : (
          <Typography.Text type="secondary">
            {t("memory.mcp.neverUsed", "从未使用")}
          </Typography.Text>
        ),
    },
    {
      title: t("memory.mcp.columnStatus", "状态"),
      dataIndex: "revoked_at",
      key: "status",
      render: (revokedAt: string | null) =>
        revokedAt ? (
          <Tag>{t("memory.mcp.statusRevoked", "已撤销")}</Tag>
        ) : (
          <Tag color="success">{t("memory.mcp.statusActive", "有效")}</Tag>
        ),
    },
    {
      title: t("memory.mcp.columnActions", "操作"),
      key: "actions",
      width: 276,
      render: (_: unknown, token) => (
        <Space size={4} wrap>
          <Button
            type="link"
            size="small"
            aria-label={t("memory.mcp.command", "接入配置")}
            icon={<Terminal size={14} />}
            disabled={!!token.revoked_at}
            onClick={() =>
              void copySetupCommand(buildClientConfig(token.mcp_url))
            }
            style={ACTION_TEXT_STYLE}
          >
            {t("memory.mcp.command", "接入配置")}
          </Button>
          <Button
            type="link"
            size="small"
            danger
            disabled={!!token.revoked_at}
            onClick={() => setCommandTarget(token)}
            style={ACTION_TEXT_STYLE}
          >
            {t("memory.mcp.rotateToken", "轮换 Token")}
          </Button>
          {token.scopes?.includes("write") &&
            token.space_id &&
            !token.revoked_at && (
              <Button
                type="link"
                size="small"
                style={ACTION_TEXT_STYLE}
                onClick={() => setCodexTarget({ token, view: "model" })}
              >
                {t("memory.mcp.codexModelSetup", "Codex 提取模型")}
              </Button>
            )}
          {!spaceId && (
            <Button
              type="link"
              size="small"
              aria-label={t("memory.mcp.switchExpert", "切换专家")}
              icon={<UserRoundCog size={14} />}
              disabled={!!token.revoked_at}
              onClick={() => openSwitchExpert(token)}
              style={ACTION_TEXT_STYLE}
            >
              {t("memory.mcp.switchExpert", "切换专家")}
            </Button>
          )}
          <Popconfirm
            title={t("memory.mcp.revokeConfirmTitle", "撤销这个 Token？")}
            description={t(
              "memory.mcp.revokeConfirmDesc",
              "撤销后，使用该 Token 的外部 Agent 将立即无法访问记忆，且不可恢复。",
            )}
            okText={t("memory.mcp.revoke", "撤销")}
            cancelText={t("common.cancel", "取消")}
            okButtonProps={{ danger: true }}
            disabled={!!token.revoked_at}
            onConfirm={() => void handleRevoke(token)}
          >
            <Button
              danger
              type="link"
              size="small"
              aria-label={t("memory.mcp.revoke", "撤销")}
              icon={<Trash2 size={14} />}
              loading={revokingId === token.token_id}
              disabled={!!token.revoked_at}
              style={ACTION_TEXT_STYLE}
            >
              {t("memory.mcp.revoke", "撤销")}
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];
  return (
    <>
      <div className={styles.overrideHeader}>
        <div className={styles.settingIdentity}>
          <SectionIcon icon={KeyRound} />
          <div>
            <h3 className={styles.settingTitle}>
              {t("memory.sharing.title", "共享记忆")}
            </h3>
            <div className={styles.settingDescription}>
              {sharingSession?.connected && endpoint
                ? t(
                    "memory.mcp.description",
                    "外部 Agent（Claude Code / Codex / Cursor / Kiro / DSH）使用这里的 Token 访问 {{endpoint}}。Token 只显示一次，丢失后请重建。",
                    { endpoint },
                  )
                : t(
                    "memory.sharing.intro",
                    "管理外部客户端访问记忆空间的 Token。",
                  )}
              <Typography.Link
                type="secondary"
                href={MCP_SETUP_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                style={{ marginLeft: 8, fontSize: 12 }}
              >
                {t("memory.mcp.docsLink", "接入说明")}
              </Typography.Link>
            </div>
          </div>
        </div>
        {sharingSession?.connected && (
          <Button
            type="primary"
            icon={<Plus size={15} />}
            disabled={!canCreate}
            onClick={openCreate}
          >
            {t("memory.mcp.create", "创建 Token")}
          </Button>
        )}
      </div>

      {statusFailed && (
        <Alert
          type="error"
          showIcon
          message={t(
            "memory.sharing.statusFailed",
            "无法读取记忆空间的连接状态，请重试。",
          )}
          action={
            <Button
              size="small"
              onClick={() => setStatusAttempt((attempt) => attempt + 1)}
            >
              {t("common.retry", "重试")}
            </Button>
          }
        />
      )}
      {sharingSession?.connected === false || changingAuthorization ? (
        <form
          className={styles.connectionForm}
          onSubmit={(event) => {
            event.preventDefault();
            if (!connecting && connectCode.trim()) void handleConnect();
          }}
        >
          <h4>
            {changingAuthorization
              ? t("memory.sharing.changeAuthorization", "更换授权")
              : t("memory.sharing.clientAccess", "连接后查看客户端 Token")}
          </h4>
          <p>
            {changingAuthorization
              ? t(
                  "memory.sharing.replaceHint",
                  "输入新空间的一次性授权码，切换此账号的管理授权。",
                )
              : t(
                  "memory.sharing.authorizationHint",
                  "当前账号未连接记忆空间，或管理授权已到期。连接原空间后，即可查看已有 Token 或创建新的 Token。",
                )}
          </p>
          <label htmlFor="memory-sharing-code">
            {t("memory.sharing.codeLabel", "一次性授权码")}
          </label>
          <div className={styles.connectionInput}>
            <Input
              id="memory-sharing-code"
              value={connectCode}
              onChange={(event) => setConnectCode(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="mcode_…"
            />
            <Button
              type="primary"
              htmlType="submit"
              loading={connecting}
              disabled={!connectCode.trim()}
            >
              {t("memory.mcp.connect", "连接")}
            </Button>
          </div>
          <details className={styles.timingHelp}>
            <summary>
              {t("memory.sharing.codeHelp", "如何获取一次性授权码？")}
            </summary>
            <p>
              {t(
                "memory.sharing.commandHint",
                "在运行 octop-memory 的机器上查看空间，再用实际空间 ID 替换 SPACE_ID，生成一次性授权码。",
              )}
            </p>
            <code>octop-memory space list</code>
            <code>octop-memory auth code --space SPACE_ID</code>
            <p>
              {t(
                "memory.sharing.spaceHint",
                "将返回的 mcode_ 开头的授权码填入上方。已有多空间管理授权时，也可使用对应的授权码。",
              )}
            </p>
          </details>
        </form>
      ) : null}

      {sharingSession?.connected && (
        <Space direction="vertical" style={{ width: "100%" }}>
          <Space wrap>
            <Tag color="success">
              {t("memory.sharing.serviceConnected", "记忆服务已连接")}
            </Tag>
            {scopedSpace && (
              <Typography.Text type="secondary">
                {t("memory.sharing.connectedTo", "当前空间：{{space}}", {
                  space: scopedSpace,
                })}
              </Typography.Text>
            )}
            <Button
              size="small"
              disabled={connecting}
              aria-expanded={changingAuthorization}
              onClick={() => setChangingAuthorization((value) => !value)}
            >
              {t("memory.sharing.changeAuthorization", "更换授权")}
            </Button>
            <Button
              size="small"
              loading={connecting}
              onClick={() => void handleDisconnect()}
            >
              {t("memory.sharing.disconnectSession", "断开管理会话")}
            </Button>
          </Space>
          <Space wrap align="end">
            <Space direction="vertical" size={4}>
              <label htmlFor="shared-memory-space">
                {t("memory.sharing.spaceLabel", "管理空间")}
              </label>
              <Select
                id="shared-memory-space"
                value={spaceId || (!scopedSpace && spaces ? "" : undefined)}
                options={[
                  ...(!scopedSpace
                    ? [
                        {
                          value: "",
                          label: t(
                            "memory.sharing.defaultSpace",
                            "专家默认空间",
                          ),
                        },
                      ]
                    : []),
                  ...(spaces ?? []).map((space) => ({
                    value: space.space_id,
                    label:
                      space.display_name &&
                      space.display_name !== space.space_id
                        ? `${space.display_name} · ${space.space_id}`
                        : space.space_id,
                  })),
                ]}
                loading={!spaces && !spacesError}
                disabled={!spaces || savingBinding}
                placeholder={t("memory.sharing.spaceLabel", "管理空间")}
                onChange={setSpaceChoice}
                style={{ width: 260 }}
              />
            </Space>
            {currentExpertId && currentBinding?.can_manage !== false && (
              <Button
                loading={savingBinding}
                disabled={!spaceId || !currentBinding}
                onClick={() => {
                  if (spaceId) void updateBinding(spaceId);
                }}
              >
                {spaceId && currentBinding?.space_id === spaceId
                  ? t("memory.sharing.reauthorize", "重新授权当前专家")
                  : t("memory.sharing.bind", "绑定当前专家")}
              </Button>
            )}
            {currentExpertId &&
              currentBinding?.space_id &&
              currentBinding.can_manage !== false && (
                <Popconfirm
                  title={t(
                    "memory.sharing.unbindConfirm",
                    "解除当前专家的共享空间绑定？",
                  )}
                  onConfirm={() => updateBinding(null)}
                >
                  <Button disabled={savingBinding}>
                    {t("memory.sharing.unbind", "解除绑定")}
                  </Button>
                </Popconfirm>
              )}
          </Space>
          {currentExpertId && (
            <Typography.Text type="secondary">
              {t("memory.sharing.currentExpert", "当前专家：{{expert}}", {
                expert: expertNames.get(currentExpertId) ?? currentExpertId,
              })}
              {" · "}
              {currentBinding?.space_id
                ? t("memory.sharing.currentBinding", "已绑定 {{space}}", {
                    space: currentBinding.space_id,
                  })
                : t("memory.sharing.unbound", "当前专家尚未绑定空间")}
            </Typography.Text>
          )}
          {currentBinding?.space_id &&
            currentBinding.has_credential === false && (
              <Alert
                type="warning"
                showIcon
                message={t(
                  "memory.sharing.expertCredentialMissing",
                  "专家尚无共享空间凭据。选择该空间并重新绑定以签发专家凭据。",
                )}
              />
            )}
          {spacesError && (
            <Alert
              type="error"
              showIcon
              message={t(
                "memory.sharing.spacesFailed",
                "暂时无法加载可管理的记忆空间。",
              )}
              action={
                <Button
                  size="small"
                  onClick={() => setSpacesAttempt((n) => n + 1)}
                >
                  {t("common.retry", "重试")}
                </Button>
              }
            />
          )}
          {scopedSpace && spaces && !spaceId && (
            <Alert
              type="warning"
              showIcon
              message={t(
                "memory.sharing.spaceUnavailable",
                "当前授权的空间已不可用，请检查空间或更换授权。",
              )}
            />
          )}
          {bindingError === currentExpertId && (
            <Alert
              type="error"
              showIcon
              message={t(
                "memory.sharing.bindingFailed",
                "专家空间绑定加载失败。",
              )}
            />
          )}
        </Space>
      )}

      {canListTokens && loadError ? (
        <Alert
          type="error"
          showIcon
          message={
            loadError.detail ?? t("memory.mcp.loadFailed", "Token 列表加载失败")
          }
          action={
            <Button size="small" onClick={load}>
              {t("common.retry", "重试")}
            </Button>
          }
        />
      ) : null}

      {(!sharingSession && !statusFailed) ||
      (sharingSession?.connected && !spaces && !spacesError) ||
      (canListTokens && loading && tokens.length === 0) ? (
        <Skeleton active paragraph={{ rows: 5 }} />
      ) : canListTokens && !loadError && tokenList?.spaceId === spaceId ? (
        <Table<MemoryMcpToken>
          rowKey="token_id"
          size="middle"
          loading={loading}
          columns={columns}
          dataSource={tokens}
          pagination={false}
          scroll={{ x: 1120 }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  <Space direction="vertical" size={2}>
                    <Typography.Text>
                      {t("memory.mcp.empty", "还没有 MCP Token")}
                    </Typography.Text>
                    <Typography.Text type="secondary">
                      {t(
                        "memory.mcp.emptyHint",
                        "创建后即可在外部 Agent 中接入你的记忆。",
                      )}
                    </Typography.Text>
                  </Space>
                }
              >
                <Button
                  type="primary"
                  disabled={!canCreate}
                  onClick={openCreate}
                >
                  {t("memory.mcp.create", "创建 Token")}
                </Button>
              </Empty>
            ),
          }}
        />
      ) : null}
    </>
  );
}
