import { Input, Typography } from "@octop/ui";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ServerCardState } from "./customMcpUtils";

const FIELD_CLASS =
  "flex flex-col gap-1.5 [&_label]:text-[13px] [&_label]:font-medium [&_label]:text-muted-foreground";
const FIELD_HINT_CLASS = "text-xs leading-[1.45] text-muted-foreground";
const REQUIRED_MARK_CLASS = "text-destructive";

export function CustomMcpTransportFields({
  card,
  isHttp,
  oauthCallbackUrl,
  onUpdate,
}: {
  card: ServerCardState;
  isHttp: boolean;
  oauthCallbackUrl: string;
  onUpdate: (key: string, patch: Partial<ServerCardState>) => void;
}) {
  const { t } = useTranslation();

  if (!isHttp) {
    return (
      <>
        <div className={FIELD_CLASS}>
          <label>
            Command <span className={REQUIRED_MARK_CLASS}>*</span>
          </label>
          <Input
            value={card.command}
            onChange={(e) => onUpdate(card.key, { command: e.target.value })}
            placeholder="npx / uvx / python"
          />
        </div>
        <div className={FIELD_CLASS}>
          <label>
            {t("connectors.customMcp.args", "Args（一行一个参数）")}
          </label>
          <Input.TextArea
            value={card.argsText}
            onChange={(e) => onUpdate(card.key, { argsText: e.target.value })}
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
            onChange={(e) => onUpdate(card.key, { envText: e.target.value })}
            autoSize={{ minRows: 2, maxRows: 6 }}
            placeholder={"API_KEY=..."}
          />
        </div>
      </>
    );
  }

  return (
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
          onChange={(e) => onUpdate(card.key, { headersText: e.target.value })}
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
          {t("connectors.customMcp.oauthClientTitle", "OAuth 应用凭证（可选）")}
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
                {t("connectors.customMcp.oauthTokenEndpoint", "令牌端点")}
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
  );
}
