import { Alert, Button, cn } from "@octop/ui";
import { Activity, CheckCircle2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ServerCardState } from "./customMcpUtils";
import {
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
} from "./connectorStyles";

export function CustomMcpProbeSection({
  card,
  isHttp,
  embedded,
  probing,
  authorizing,
  oauthAvailable,
  clientPending,
  probeTools,
  onProbe,
  onAuthorize,
}: {
  card: ServerCardState;
  isHttp: boolean;
  embedded: boolean;
  probing: boolean;
  authorizing: boolean;
  oauthAvailable: boolean;
  clientPending: boolean;
  probeTools?: { name: string; description: string }[];
  onProbe: () => void;
  onAuthorize?: () => void;
}) {
  const { t } = useTranslation();

  if (!isHttp) return null;

  return (
    <>
      {card.oauthConfigured ? (
        <Alert
          type="success"
          showIcon
          message={t(
            "connectors.customMcp.oauthConfigured",
            "已完成 OAuth 授权",
          )}
        />
      ) : null}

      {oauthAvailable && !card.oauthConfigured ? (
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

      {!embedded ? (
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

      {probeTools !== undefined ? (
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
                  <span className={PROBE_TOOL_INDEX_CLASS}>{index + 1}</span>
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
    </>
  );
}
