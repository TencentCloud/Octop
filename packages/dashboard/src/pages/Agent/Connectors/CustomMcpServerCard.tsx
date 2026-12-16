import type { CSSProperties } from "react";
import { Alert, App, Button, Input, Select, Switch, Typography } from "@/ui";
import {
  Activity,
  Cable,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";

import type { CustomMcpTransport } from "../../../api/modules/connectors";
import {
  ResourceAvatar,
  ResourceAvatarPicker,
  CONNECTOR_AVATAR_PRESETS,
} from "../../../components/AvatarPicker";
import {
  ResourceVisibilityFields,
  ResourceVisibilityGate,
} from "../../../components/ResourceVisibilityFields";
import { SharedResourceBadge } from "../../../components/SharedResourceBadge";
import {
  accentForServerName,
  friendlyServerLabel,
  type ServerCardState,
} from "./customMcpUtils";
import {
  CUSTOM_MCP_AVATAR_MARK_CLASS,
  FORM_OPTIONS_CLASS,
  FORM_OPTION_COPY_CLASS,
  FORM_OPTION_COPY_NONE_CLASS,
  FORM_OPTION_HINT_CLASS,
  FORM_OPTION_ROW_CLASS,
  FORM_OPTION_ROW_VISIBILITY_CLASS,
  PROBE_RESULT_CLASS,
  PROBE_RESULT_HEADER_CLASS,
  PROBE_RESULT_ICON_CLASS,
  PROBE_RESULT_META_CLASS,
  PROBE_RESULT_SUBTITLE_CLASS,
  PROBE_RESULT_TITLE_CLASS,
  PROBE_TOOL_BODY_CLASS,
  PROBE_TOOL_DESC_CLASS,
  PROBE_TOOL_INDEX_CLASS,
  PROBE_TOOL_ITEM_CLASS,
  PROBE_TOOL_LIST_CLASS,
  PROBE_TOOL_NAME_CLASS,
  SWITCH_LABEL_CLASS,
} from "./connectorStyles";

const FIELD_CLASS =
  "flex flex-col gap-1.5 [&_label]:text-[13px] [&_label]:font-medium [&_label]:text-muted-foreground";
const FIELD_HINT_CLASS = "text-xs leading-[1.45] text-muted-foreground";
const REQUIRED_MARK_CLASS = "text-destructive";

interface CustomMcpServerCardProps {
  card: ServerCardState;
  probing: boolean;
  authorizing?: boolean;
  oauthAvailable?: boolean;
  /** Probe found an authorization server that needs a pre-registered client. */
  oauthClientRequired?: boolean;
  probeTools?: { name: string; description: string }[];
  transportOptions: { value: string; label: string }[];
  onUpdate: (key: string, patch: Partial<ServerCardState>) => void;
  onToggleEnabled: (enabled: boolean) => void;
  onRemove: () => void | Promise<void>;
  onProbe: () => void;
  onAuthorize?: () => void;
  onDefaultOpenChange?: (defaultOpen: boolean) => void;
  /** Drawer form: always expanded, no collapse or delete. */
  embedded?: boolean;
  /** Saved servers keep their technical id. */
  nameLocked?: boolean;
  avatarUrl?: string | null;
  onPickAvatar?: (file: File) => void | Promise<void>;
  onSelectAvatarPreset?: (presetId: string | null) => void | Promise<void>;
  onRemoveAvatar?: () => void | Promise<void>;
}

export function CustomMcpServerCard({
  card,
  probing,
  authorizing = false,
  oauthAvailable = false,
  oauthClientRequired = false,
  probeTools,
  transportOptions,
  onUpdate,
  onToggleEnabled,
  onRemove,
  onProbe,
  onAuthorize,
  onDefaultOpenChange,
  embedded = false,
  nameLocked = false,
  avatarUrl,
  onPickAvatar,
  onSelectAvatarPreset,
  onRemoveAvatar,
}: CustomMcpServerCardProps) {
  const { t } = useTranslation();
  const { modal } = App.useApp();
  const isHttp = card.transport === "streamable_http";
  const label = friendlyServerLabel(card);
  const accent = accentForServerName(card.name.trim() || label);
  const summary = isHttp
    ? card.url.trim() || "https://…"
    : [
        card.command.trim(),
        ...card.argsText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      ]
        .filter(Boolean)
        .join(" ") || "npx / uvx / python";

  const handleRemove = () => {
    modal.confirm({
      title: t("connectors.customMcp.deleteConfirm", {
        name: label,
        defaultValue: `确定删除 MCP 服务器「${label}」？`,
      }),
      content: t(
        "connectors.customMcp.deleteConfirmHint",
        "已保存的服务器将立即删除；尚未保存的配置只会从当前编辑中移除。",
      ),
      okText: t("common.delete"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: () => Promise.resolve(onRemove()),
    });
  };

  const clientPending =
    isHttp && oauthClientRequired && !oauthAvailable && !card.oauthConfigured;
  const authPending =
    isHttp && (oauthAvailable || clientPending) && !card.oauthConfigured;
  const oauthCallbackUrl = `${window.location.origin}/api/connectors/oauth/callback`;
  const effectiveEnabled = !authPending && card.enabled;
  const showOAuthConnectLink =
    isHttp && card.collapsed && authPending && onAuthorize;
  const connectLabel = t("connectors.clickToConnect", "点击连接");

  const handleConnectClick = () => {
    if (oauthAvailable && onAuthorize) {
      onAuthorize();
    }
  };

  return (
    <div
      className={cn(
        "[--mcp-accent:#0d9488] flex flex-col gap-0 overflow-hidden rounded-[12px] border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition-[border-color] duration-150 ease-in-out",
        !embedded &&
          "hover:border-[color-mix(in_srgb,var(--foreground)_22%,var(--border))]",
        !embedded &&
          !card.collapsed &&
          "col-span-full border-[var(--mcp-accent)] shadow-[0_4px_16px_color-mix(in_srgb,var(--mcp-accent)_14%,transparent)]",
        embedded &&
          "rounded-none border-0 bg-transparent shadow-none hover:border-transparent hover:shadow-none",
        !embedded && !(card.enabled && !authPending) && "opacity-[0.72]",
      )}
      style={
        {
          "--mcp-accent": accent,
        } as CSSProperties
      }
    >
      <div
        className={cn(
          "flex items-start justify-between gap-3 py-4",
          embedded ? "px-0 pt-0" : "px-4",
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="inline-flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-[6px] bg-transparent text-[var(--mcp-accent)]">
            {card.avatarIcon || avatarUrl ? (
              <ResourceAvatar
                url={avatarUrl}
                icon={card.avatarIcon || null}
                presets={CONNECTOR_AVATAR_PRESETS}
                className={CUSTOM_MCP_AVATAR_MARK_CLASS}
              />
            ) : (
              <Cable size={26} aria-hidden />
            )}
          </span>
          <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
            <span className="flex max-w-full min-w-0 items-center gap-1.5">
              <span
                className="min-w-0 truncate text-[15px] leading-[1.35] font-semibold text-foreground"
                title={label}
              >
                {label}
              </span>
              <SharedResourceBadge shared={card.shared} owned />
            </span>
            <span
              className={cn(
                "inline-flex h-5 items-center rounded-full px-2 text-xs font-semibold tracking-[0.02em]",
                isHttp
                  ? "bg-[color-mix(in_srgb,#0ea5e9_14%,transparent)] text-[#0369a1]"
                  : "bg-[color-mix(in_srgb,#eab308_16%,transparent)] text-[#a16207]",
              )}
            >
              {isHttp
                ? t("connectors.customMcp.transportHttp", "HTTP")
                : t("connectors.customMcp.transportStdio", "Stdio")}
            </span>
            <div
              className="max-w-full truncate font-mono text-xs leading-[1.4] text-muted-foreground"
              title={summary}
            >
              {card.displayName.trim() && card.name.trim()
                ? `${card.name.trim()} · ${summary}`
                : summary}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="mr-1 flex items-center gap-1.5">
            <span className="text-xs font-medium whitespace-nowrap text-muted-foreground">
              {t("connectors.customMcp.enable", "启用连接器")}
            </span>
            <Switch
              checked={authPending ? false : card.enabled}
              disabled={authPending}
              onChange={onToggleEnabled}
              size="small"
            />
          </div>
          {embedded ? null : (
            <>
              <Button
                type="text"
                size="small"
                icon={
                  card.collapsed ? (
                    <ChevronDown size={16} />
                  ) : (
                    <ChevronUp size={16} />
                  )
                }
                onClick={() =>
                  onUpdate(card.key, { collapsed: !card.collapsed })
                }
              />
              <Button
                type="text"
                size="small"
                danger
                icon={<Trash2 size={16} />}
                onClick={handleRemove}
              />
            </>
          )}
        </div>
      </div>

      {showOAuthConnectLink ? (
        <div
          className={cn(
            "-mt-1 flex items-center pb-3.5",
            embedded ? "px-0" : "px-4",
          )}
        >
          <button
            type="button"
            className="inline-flex h-[30px] cursor-pointer items-center justify-center rounded-md border border-border bg-card px-3 text-[13px] font-medium text-foreground transition-[border-color,box-shadow,background-color] duration-150 hover:enabled:border-[var(--mcp-accent)] hover:enabled:bg-muted hover:enabled:shadow-xs disabled:cursor-wait disabled:opacity-65"
            onClick={handleConnectClick}
            disabled={authorizing}
          >
            {authorizing
              ? t("connectors.customMcp.authorizing", "授权中…")
              : connectLabel}
          </button>
        </div>
      ) : null}

      {!card.collapsed || embedded ? (
        <div
          className={cn(
            "flex flex-col gap-3 border-t border-border pt-3.5 pb-4",
            embedded ? "px-0" : "px-4",
          )}
        >
          {embedded && onPickAvatar && onSelectAvatarPreset ? (
            <div className={FIELD_CLASS}>
              <label>{t("connectors.customMcp.avatar", "头像")}</label>
              <ResourceAvatarPicker
                imageUrl={avatarUrl}
                presetId={card.avatarIcon || null}
                presets={CONNECTOR_AVATAR_PRESETS}
                previewLarge
                renderPreview={({ displayUrl, presetId }) => (
                  <ResourceAvatar
                    url={displayUrl}
                    icon={presetId}
                    presets={CONNECTOR_AVATAR_PRESETS}
                    large
                  />
                )}
                onPick={onPickAvatar}
                onSelectPreset={onSelectAvatarPreset}
                onRemove={avatarUrl ? onRemoveAvatar : undefined}
              />
            </div>
          ) : null}
          <div className={FIELD_CLASS}>
            <label>{t("connectors.customMcp.displayName", "显示名称")}</label>
            <Input
              value={card.displayName}
              onChange={(e) =>
                onUpdate(card.key, { displayName: e.target.value })
              }
              placeholder={t(
                "connectors.customMcp.displayNamePlaceholder",
                "例如：我的知识库",
              )}
              maxLength={64}
            />
            <div className={FIELD_HINT_CLASS}>
              {t(
                "connectors.customMcp.displayNameHint",
                "在对话连接器选择中显示的名称，可使用中文。",
              )}
            </div>
          </div>
          <div className={FIELD_CLASS}>
            <label>
              {t("connectors.customMcp.serverId", "服务器 ID")}{" "}
              <span className={REQUIRED_MARK_CLASS}>*</span>
            </label>
            <Input
              value={card.name}
              disabled={nameLocked}
              onChange={(e) => onUpdate(card.key, { name: e.target.value })}
              placeholder={isHttp ? "http-server" : "stdio-server"}
            />
            <div className={FIELD_HINT_CLASS}>
              {nameLocked
                ? t(
                    "connectors.customMcp.serverIdLocked",
                    "已保存的服务器 ID 不能修改。",
                  )
                : t(
                    "connectors.customMcp.serverIdHint",
                    "技术标识，仅支持字母、数字、下划线与连字符。",
                  )}
            </div>
          </div>
          <div className={FIELD_CLASS}>
            <label>Transport</label>
            <Select
              value={card.transport}
              options={transportOptions}
              onChange={(value: CustomMcpTransport) =>
                onUpdate(card.key, { transport: value })
              }
              style={{ width: "100%" }}
            />
          </div>

          {isHttp ? (
            <>
              <div className={FIELD_CLASS}>
                <label>
                  URL <span className={REQUIRED_MARK_CLASS}>*</span>
                </label>
                <Input
                  value={card.url}
                  onChange={(e) => onUpdate(card.key, { url: e.target.value })}
                  placeholder="https://mcp.example.com/mcp"
                />
              </div>
              <div className={FIELD_CLASS}>
                <label>
                  {t(
                    "connectors.customMcp.headers",
                    "Headers（每行 Key: Value，可选 Bearer）",
                  )}
                </label>
                <Input.TextArea
                  value={card.headersText}
                  onChange={(e) =>
                    onUpdate(card.key, { headersText: e.target.value })
                  }
                  autoSize={{ minRows: 2, maxRows: 6 }}
                  placeholder={"Authorization: Bearer sk-..."}
                />
              </div>
              <div className={FIELD_CLASS}>
                <button
                  type="button"
                  className="inline-flex cursor-pointer items-center gap-1 self-start border-0 bg-transparent p-0 text-[13px] font-medium text-muted-foreground hover:text-foreground"
                  aria-expanded={card.oauthClientOpen}
                  onClick={() =>
                    onUpdate(card.key, {
                      oauthClientOpen: !card.oauthClientOpen,
                    })
                  }
                >
                  {card.oauthClientOpen ? (
                    <ChevronDown size={14} aria-hidden />
                  ) : (
                    <ChevronRight size={14} aria-hidden />
                  )}
                  {t(
                    "connectors.customMcp.oauthClientTitle",
                    "OAuth 应用凭证（可选）",
                  )}
                </button>
                {card.oauthClientOpen ? (
                  <div className="flex flex-col gap-3 rounded-[8px] border border-border p-3">
                    <div className={FIELD_HINT_CLASS}>
                      {t(
                        "connectors.customMcp.oauthClientHint",
                        "授权服务器不支持自动注册客户端时，填写你在对方平台创建的 OAuth 应用，并把下面的回调地址登记到该应用：",
                      )}{" "}
                      <Typography.Text code copyable>
                        {oauthCallbackUrl}
                      </Typography.Text>
                    </div>
                    <div className={FIELD_CLASS}>
                      <label>Client ID</label>
                      <Input
                        value={card.oauthClientId}
                        onChange={(e) =>
                          onUpdate(card.key, { oauthClientId: e.target.value })
                        }
                        autoComplete="off"
                      />
                    </div>
                    <div className={FIELD_CLASS}>
                      <label>Client Secret</label>
                      <Input.Password
                        value={card.oauthClientSecret}
                        onChange={(e) =>
                          onUpdate(card.key, {
                            oauthClientSecret: e.target.value,
                          })
                        }
                        autoComplete="new-password"
                        placeholder={
                          card.oauthClientSecretSaved
                            ? t(
                                "connectors.customMcp.oauthClientSecretSaved",
                                "已保存，留空则不修改",
                              )
                            : t(
                                "connectors.customMcp.oauthClientSecretPlaceholder",
                                "公开客户端可留空",
                              )
                        }
                      />
                    </div>
                    <div className={FIELD_CLASS}>
                      <label>Scope</label>
                      <Input
                        value={card.oauthScope}
                        onChange={(e) =>
                          onUpdate(card.key, { oauthScope: e.target.value })
                        }
                        placeholder={t(
                          "connectors.customMcp.oauthScopePlaceholder",
                          "留空则使用服务器声明的范围，多个用空格分隔",
                        )}
                      />
                    </div>
                    <div className={FIELD_CLASS}>
                      <label>
                        {t(
                          "connectors.customMcp.oauthAuthorizationEndpoint",
                          "授权端点",
                        )}
                      </label>
                      <Input
                        value={card.oauthAuthorizationEndpoint}
                        onChange={(e) =>
                          onUpdate(card.key, {
                            oauthAuthorizationEndpoint: e.target.value,
                          })
                        }
                        placeholder="https://auth.example.com/authorize"
                      />
                    </div>
                    <div className={FIELD_CLASS}>
                      <label>
                        {t(
                          "connectors.customMcp.oauthTokenEndpoint",
                          "令牌端点",
                        )}
                      </label>
                      <Input
                        value={card.oauthTokenEndpoint}
                        onChange={(e) =>
                          onUpdate(card.key, {
                            oauthTokenEndpoint: e.target.value,
                          })
                        }
                        placeholder="https://auth.example.com/token"
                      />
                      <div className={FIELD_HINT_CLASS}>
                        {t(
                          "connectors.customMcp.oauthEndpointsHint",
                          "两个端点都留空时从 MCP 地址自动发现；服务器不提供发现信息时再填写。",
                        )}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <div className={FIELD_CLASS}>
                <label>
                  Command <span className={REQUIRED_MARK_CLASS}>*</span>
                </label>
                <Input
                  value={card.command}
                  onChange={(e) =>
                    onUpdate(card.key, { command: e.target.value })
                  }
                  placeholder="npx / uvx / python"
                />
              </div>
              <div className={FIELD_CLASS}>
                <label>
                  {t("connectors.customMcp.args", "Args（一行一个参数）")}
                </label>
                <Input.TextArea
                  value={card.argsText}
                  onChange={(e) =>
                    onUpdate(card.key, { argsText: e.target.value })
                  }
                  autoSize={{ minRows: 3, maxRows: 8 }}
                  placeholder={"-y\nsome-mcp-package"}
                />
              </div>
              <div className={FIELD_CLASS}>
                <label>
                  {t("connectors.customMcp.env", "Env（每行 KEY=VALUE）")}
                </label>
                <Input.TextArea
                  value={card.envText}
                  onChange={(e) =>
                    onUpdate(card.key, { envText: e.target.value })
                  }
                  autoSize={{ minRows: 2, maxRows: 6 }}
                  placeholder={"API_KEY=..."}
                />
              </div>
            </>
          )}

          <div className={FORM_OPTIONS_CLASS}>
            <div className={FORM_OPTION_ROW_CLASS}>
              <div className={FORM_OPTION_COPY_CLASS}>
                <span className={SWITCH_LABEL_CLASS}>
                  {t("connectors.defaultEnabled", "是否默认开启")}
                </span>
                <span className={FORM_OPTION_HINT_CLASS}>
                  {effectiveEnabled
                    ? t(
                        "connectors.defaultOpenHint",
                        "关闭时需在对话中手动勾选才会注入工具。",
                      )
                    : t(
                        "connectors.customMcp.defaultOpenRequiresEnable",
                        "需先启用连接器。",
                      )}
                </span>
              </div>
              <Switch
                size="small"
                checked={card.defaultOpen}
                disabled={!effectiveEnabled}
                onChange={(checked) => {
                  if (onDefaultOpenChange) {
                    onDefaultOpenChange(checked);
                    return;
                  }
                  onUpdate(card.key, { defaultOpen: checked });
                }}
              />
            </div>
            <ResourceVisibilityGate allowOwner visibility={card.visibility}>
              <div className={FORM_OPTION_ROW_VISIBILITY_CLASS}>
                <div className={FORM_OPTION_COPY_NONE_CLASS}>
                  <span className={SWITCH_LABEL_CLASS}>
                    {t("resourceVisibility.label", "谁可以使用")}
                  </span>
                  <span className={FORM_OPTION_HINT_CLASS}>
                    {t("connectors.visibilityHint")}
                  </span>
                </div>
                <ResourceVisibilityFields
                  allowOwner
                  visibility={card.visibility}
                  groupIds={card.groupIds}
                  onChange={(next) =>
                    onUpdate(card.key, {
                      visibility: next.visibility,
                      groupIds:
                        next.visibility === "groups" ? next.groupIds : [],
                      shared: next.visibility !== "owner",
                    })
                  }
                />
              </div>
            </ResourceVisibilityGate>
          </div>
          {effectiveEnabled && card.defaultOpen ? (
            <Alert
              type="warning"
              showIcon
              message={t(
                "connectors.defaultOpenWarning",
                "开启后默认会在你的 Dashboard、IM 与 Cron（未特殊选连接器时）携带该工具（额外消耗 token）。Dashboard 可关本轮；Cron 若显式选择连接器则以选择为准。",
              )}
            />
          ) : null}

          {isHttp && card.oauthConfigured ? (
            <Alert
              type="success"
              showIcon
              message={t(
                "connectors.customMcp.oauthConfigured",
                "已完成 OAuth 授权",
              )}
            />
          ) : null}

          {isHttp && oauthAvailable && !card.oauthConfigured ? (
            <Alert
              type="warning"
              showIcon
              message={t(
                "connectors.customMcp.probeNeedsOAuth",
                "此 MCP 需要 OAuth 授权才能访问",
              )}
              description={t(
                "connectors.customMcp.oauthAuthorizeHint",
                "点击「一键授权」完成登录；完成后我们会自动再次验证连接。",
              )}
              action={
                onAuthorize ? (
                  <Button
                    size="small"
                    type="primary"
                    loading={authorizing}
                    onClick={onAuthorize}
                  >
                    {t("connectors.oneClickOAuth", "一键授权")}
                  </Button>
                ) : undefined
              }
            />
          ) : null}

          {clientPending ? (
            <Alert
              type="warning"
              showIcon
              message={t(
                "connectors.customMcp.probeNeedsOAuthClient",
                "此 MCP 的授权服务器不支持自动注册客户端",
              )}
              description={t(
                "connectors.customMcp.oauthClientRequiredHint",
                "请在「OAuth 应用凭证」中填写 Client ID，然后点击「保存并授权」。",
              )}
              action={
                onAuthorize ? (
                  <Button
                    size="small"
                    type="primary"
                    loading={authorizing}
                    disabled={!card.oauthClientId.trim()}
                    onClick={onAuthorize}
                  >
                    {t("connectors.customMcp.saveAndAuthorize", "保存并授权")}
                  </Button>
                ) : undefined
              }
            />
          ) : null}

          {isHttp && !embedded ? (
            <div className="flex justify-end">
              <Button
                icon={<Activity size={14} />}
                loading={probing}
                onClick={onProbe}
              >
                {t("connectors.probe", "探测")}
              </Button>
            </div>
          ) : null}

          {isHttp && probeTools !== undefined ? (
            <div className={cn(PROBE_RESULT_CLASS, "mt-1")}>
              <div className={PROBE_RESULT_HEADER_CLASS}>
                <CheckCircle2
                  size={18}
                  className={PROBE_RESULT_ICON_CLASS}
                  aria-hidden
                />
                <div className={PROBE_RESULT_META_CLASS}>
                  <div className={PROBE_RESULT_TITLE_CLASS}>
                    {t("connectors.probeToolsTitle", "探测成功")}
                  </div>
                  <div className={PROBE_RESULT_SUBTITLE_CLASS}>
                    {probeTools.length > 0
                      ? t("connectors.probeToolsHint", {
                          count: probeTools.length,
                          defaultValue: `连接正常，获取以下工具列表（共 ${probeTools.length} 个）`,
                        })
                      : t(
                          "connectors.probeToolsEmpty",
                          "连接正常，但未发现可用工具",
                        )}
                  </div>
                </div>
              </div>
              {probeTools.length > 0 ? (
                <ul className={PROBE_TOOL_LIST_CLASS}>
                  {probeTools.map((tool, index) => (
                    <li key={tool.name} className={PROBE_TOOL_ITEM_CLASS}>
                      <span className={PROBE_TOOL_INDEX_CLASS}>
                        {index + 1}
                      </span>
                      <div className={PROBE_TOOL_BODY_CLASS}>
                        <div className={PROBE_TOOL_NAME_CLASS}>{tool.name}</div>
                        {tool.description ? (
                          <div className={PROBE_TOOL_DESC_CLASS}>
                            {tool.description}
                          </div>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
