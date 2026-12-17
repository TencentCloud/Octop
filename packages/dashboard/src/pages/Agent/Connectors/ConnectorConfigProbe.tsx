import { CheckCircle2 } from "lucide-react";
import { useTranslation } from "react-i18next";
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

export function ConnectorConfigProbe({
  probeResult,
}: {
  probeResult: { name: string; description: string }[] | null;
}) {
  const { t } = useTranslation();
  if (probeResult === null) return null;
  return (
              <div className={PROBE_RESULT_CLASS}>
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
                      {probeResult.length > 0
                        ? t("connectors.probeToolsHint", {
                            count: probeResult.length,
                            defaultValue: `连接正常，获取以下工具列表（共 ${probeResult.length} 个）`,
                          })
                        : t(
                            "connectors.probeToolsEmpty",
                            "连接正常，但未发现可用工具",
                          )}
                    </div>
                  </div>
                </div>
                {probeResult.length > 0 && (
                  <ul className={PROBE_TOOL_LIST_CLASS}>
                    {probeResult.map((tool, index) => (
                      <li key={tool.name} className={PROBE_TOOL_ITEM_CLASS}>
                        <span className={PROBE_TOOL_INDEX_CLASS}>
                          {index + 1}
                        </span>
                        <div className={PROBE_TOOL_BODY_CLASS}>
                          <div className={PROBE_TOOL_NAME_CLASS}>
                            {tool.name}
                          </div>
                          {tool.description ? (
                            <div className={PROBE_TOOL_DESC_CLASS}>
                              {tool.description}
                            </div>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
  );
}
