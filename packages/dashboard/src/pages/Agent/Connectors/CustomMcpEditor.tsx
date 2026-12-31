import { useTranslation } from "react-i18next";
import { Button, Checkbox, CodeBlock, Input, Segmented, cn } from "@octop/ui";
import { copyText } from "@/utils/copyText";
import { message } from "@/utils/message";
import { Globe, Plus, Terminal } from "lucide-react";

import type { CustomMcpTransport } from "@/api/modules/connectors";
import { CustomMcpServerCard } from "./CustomMcpServerCard";
import {
  EXAMPLE_JSON,
  type EditorMode,
  type ServerCardState,
} from "./customMcpUtils";
import {
  CUSTOM_MCP_JSON_AREA_CLASS,
  CUSTOM_MCP_JSON_EDITOR_CLASS,
  CUSTOM_MCP_JSON_ERROR_CLASS,
} from "./connectorStyles";

const PANEL_CLASS =
  "flex flex-col gap-4 rounded-lg border border-border bg-background p-4";
const ADD_BTN_CLASS =
  "flex min-h-13 cursor-pointer items-center justify-center gap-2.5 rounded-lg border-[1.5px] border-dashed border-border bg-transparent px-4 py-3 text-sm font-medium text-muted-foreground transition-[border-color,color,background-color] duration-150 hover:border-primary hover:bg-[color-mix(in_srgb,var(--primary)_4%,transparent)] hover:text-primary";

export function CustomMcpEditor({
  mode,
  handleModeChange,
  jsonText,
  setJsonText,
  setJsonError,
  jsonError,
  cards,
  handleAdd,
  updateCard,
  probingKey,
  authorizingKey,
  oauthAvailable,
  oauthClientRequired,
  probeResults,
  transportOptions,
  persistServerPatch,
  handleRemove,
  handleProbe,
  handleOAuth,
  showProbeSection,
  probeOnSave,
  setProbeOnSave,
  saving,
  handleSave,
}: {
  mode: EditorMode;
  handleModeChange: (nextMode: EditorMode) => void;
  jsonText: string;
  setJsonText: (value: string) => void;
  setJsonError: (value: string | null) => void;
  jsonError: string | null;
  cards: ServerCardState[];
  handleAdd: (transport: CustomMcpTransport) => void;
  updateCard: (key: string, patch: Partial<ServerCardState>) => void;
  probingKey: string | null;
  authorizingKey: string | null;
  oauthAvailable: Record<string, boolean>;
  oauthClientRequired: Record<string, boolean>;
  probeResults: Record<string, { name: string; description: string }[]>;
  transportOptions: { value: string; label: string }[];
  persistServerPatch: (
    card: ServerCardState,
    apiPatch: { enabled?: boolean; default_open?: boolean; shared?: boolean },
    localPatch: Partial<ServerCardState>,
  ) => Promise<void>;
  handleRemove: (key: string) => Promise<void>;
  handleProbe: (card: ServerCardState) => Promise<void>;
  handleOAuth: (card: ServerCardState) => Promise<void>;
  showProbeSection: boolean;
  probeOnSave: boolean;
  setProbeOnSave: (value: boolean) => void;
  saving: boolean;
  handleSave: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const saveFooter = (
    <div
      className={cn(
        "flex items-start justify-between gap-4 rounded-lg border border-border bg-background p-4",
        !showProbeSection && "justify-end",
      )}
    >
      {showProbeSection ? (
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Checkbox
            checked={probeOnSave}
            onChange={(e) => setProbeOnSave(e.target.checked)}
          >
            {t("connectors.customMcp.probeOnSave", "保存后自动探测连接")}
          </Checkbox>
          <p className="m-0 pl-6 text-xs leading-[1.45] text-muted-foreground">
            {t(
              "connectors.customMcp.probeOnSaveHint",
              "将向您填写的 MCP 地址发起请求以验证可用性；若需登录，会引导您完成 OAuth。",
            )}
          </p>
        </div>
      ) : null}
      <Button
        type="primary"
        className="shrink-0 self-center"
        loading={saving}
        onClick={() => void handleSave()}
      >
        {t("common.save")}
      </Button>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="text-[13px] leading-normal text-muted-foreground">
          {t(
            "connectors.customMcp.introTitle",
            "MCP 服务器配置（JSON 格式）。参考以下格式：",
          )}
        </div>
        <CodeBlock
          language="json"
          code={EXAMPLE_JSON}
          copyText={copyText}
          copyLabel={t("common.copy")}
          copiedLabel={t("common.copied")}
        />
      </div>

      <div className="flex justify-start">
        <Segmented
          value={mode}
          onChange={(value) => handleModeChange(value as EditorMode)}
          options={[
            {
              value: "visual",
              label: t("connectors.customMcp.modeVisual", "可视化"),
            },
            {
              value: "json",
              label: t("connectors.customMcp.modeJson", "</> JSON"),
            },
          ]}
        />
      </div>

      {mode === "json" ? (
        <>
          <div className={PANEL_CLASS}>
            <div className={CUSTOM_MCP_JSON_EDITOR_CLASS}>
              <Input.TextArea
                value={jsonText}
                onChange={(e) => {
                  setJsonText(e.target.value);
                  setJsonError(null);
                }}
                autoSize={{ minRows: 16, maxRows: 32 }}
                className={CUSTOM_MCP_JSON_AREA_CLASS}
                spellCheck={false}
              />
              {jsonError ? (
                <div className={CUSTOM_MCP_JSON_ERROR_CLASS}>{jsonError}</div>
              ) : null}
            </div>
          </div>
          {saveFooter}
        </>
      ) : (
        <>
          <div className={PANEL_CLASS}>
            <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              <button
                type="button"
                className={ADD_BTN_CLASS}
                onClick={() => handleAdd("streamable_http")}
              >
                <Globe size={18} />
                <span>
                  {t("connectors.customMcp.addHttp", "添加 HTTP Server")}
                </span>
                <Plus size={16} />
              </button>
              <button
                type="button"
                className={ADD_BTN_CLASS}
                onClick={() => handleAdd("stdio")}
              >
                <Terminal size={18} />
                <span>
                  {t("connectors.customMcp.addStdio", "添加 Stdio Server")}
                </span>
                <Plus size={16} />
              </button>
            </div>

            <div className="mt-1 flex flex-col gap-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                {t("connectors.customMcp.listTitle", "已添加的服务器")}
                {cards.length > 0 ? (
                  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-xs font-semibold text-muted-foreground">
                    {cards.length}
                  </span>
                ) : null}
              </div>

              {cards.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border bg-muted px-4 py-7 text-center text-[13px] text-muted-foreground">
                  {t(
                    "connectors.customMcp.emptyList",
                    "尚未添加自定义 MCP，点击上方按钮开始配置",
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-x-3 gap-y-3.5 *:min-w-0">
                  {cards.map((card) => (
                    <CustomMcpServerCard
                      key={card.key}
                      card={card}
                      probing={probingKey === card.key}
                      authorizing={authorizingKey === card.key}
                      oauthAvailable={oauthAvailable[card.key] === true}
                      oauthClientRequired={
                        oauthClientRequired[card.key] === true
                      }
                      probeTools={probeResults[card.key]}
                      transportOptions={transportOptions}
                      onUpdate={updateCard}
                      onToggleEnabled={(enabled) => {
                        if (
                          (oauthAvailable[card.key] ||
                            oauthClientRequired[card.key]) &&
                          !card.oauthConfigured &&
                          enabled
                        ) {
                          message.warning(
                            t(
                              "connectors.customMcp.oauthBeforeEnable",
                              "请先完成 OAuth 授权后再启用",
                            ),
                          );
                          return;
                        }
                        void persistServerPatch(
                          card,
                          {
                            enabled,
                            ...(enabled ? {} : { default_open: false }),
                          },
                          {
                            enabled,
                            ...(enabled ? {} : { defaultOpen: false }),
                          },
                        );
                      }}
                      onDefaultOpenChange={(defaultOpen) => {
                        void persistServerPatch(
                          card,
                          { default_open: defaultOpen },
                          { defaultOpen },
                        );
                      }}
                      onRemove={() => handleRemove(card.key)}
                      onProbe={() => void handleProbe(card)}
                      onAuthorize={() => void handleOAuth(card)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
          {saveFooter}
        </>
      )}
    </div>
  );
}
