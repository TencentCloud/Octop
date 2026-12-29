import { useState } from "react";
import {
  Button,
  Form,
  Input,
  InputNumber,
  Select,
  Spin,
  Switch,
  Tooltip,
  cn,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  type FormInstance,
} from "@octop/ui";
import { MessageSquare } from "lucide-react";
import { useTranslation } from "react-i18next";
import { acpApi } from "@/api/modules/acp";
import type { ACPToolParseMode, ACPRunnerConfig } from "@/api/types/acp";
import {
  parseArgsText,
  parseEnvText,
  stringifyArgs,
  stringifyEnv,
} from "@/api/types/acp";
import {
  isBuiltinRunner,
  runnerIcon,
  runnerIntroKey,
  runnerLabelKey,
} from "../constants";
import { AcpHostPanel } from "./AcpHostPanel";
import { AcpSectionToggle } from "./AcpSectionToggle";

const PARSE_MODES: { value: ACPToolParseMode; label: string }[] = [
  { value: "call_title", label: "call_title" },
  { value: "update_detail", label: "update_detail" },
  { value: "call_detail", label: "call_detail" },
];

interface ACPDrawerProps {
  open: boolean;
  activeKey: string | null;
  isCreateMode?: boolean;
  form: FormInstance;
  saving: boolean;
  canEditKey?: boolean;
  canDelete?: boolean;
  onClose: () => void;
  onSubmit: (values: Record<string, unknown>) => void;
  onDelete?: () => void;
}

export function ACPDrawer({
  open,
  activeKey,
  isCreateMode = false,
  form,
  saving,
  canEditKey = false,
  canDelete = false,
  onClose,
  onSubmit,
  onDelete,
}: ACPDrawerProps) {
  const { t } = useTranslation();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [askText, setAskText] = useState("");
  const [askError, setAskError] = useState("");
  const watchedCommand = Form.useWatch("command", form);
  const watchedArgs = Form.useWatch("argsText", form);
  const watchedEnv = Form.useWatch("envText", form);
  const titleName =
    !isCreateMode && activeKey
      ? isBuiltinRunner(activeKey)
        ? t(runnerLabelKey(activeKey))
        : activeKey
      : "";
  const intro =
    !isCreateMode && activeKey && isBuiltinRunner(activeKey)
      ? t(runnerIntroKey(activeKey))
      : "";

  const runAsk = async () => {
    setAsking(true);
    setAskText("");
    setAskError("");
    try {
      const result = await acpApi.askHost({
        runner: activeKey ?? String(form.getFieldValue("runnerKey") || ""),
        command: String(form.getFieldValue("command") || "").trim(),
        args: parseArgsText(form.getFieldValue("argsText")),
        env: parseEnvText(form.getFieldValue("envText")),
      });
      if (result.ok) {
        setAskText(result.text);
      } else {
        setAskError(
          result.detail ||
            t(`acp.host.reason.${result.reason}`, {
              defaultValue: t("acp.askFailed"),
            }),
        );
      }
    } catch (err) {
      setAskError(err instanceof Error ? err.message : String(err));
    } finally {
      setAsking(false);
    }
  };

  const runnerKeyField = (
    <Form.Item
      name="runnerKey"
      label={t("acp.runnerKey")}
      rules={[
        { required: true, message: t("acp.runnerKeyRequired") },
        { pattern: /^[A-Za-z0-9_-]+$/, message: t("acp.runnerKeyInvalid") },
      ]}
    >
      <Input placeholder="my_custom_runner" disabled={!canEditKey} />
    </Form.Item>
  );

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      onOpenChangeComplete={(next) => {
        if (!next) return;
        setAdvancedOpen(false);
        setAsking(false);
        setAskText("");
        setAskError("");
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 560, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {isCreateMode ? (
              t("acp.createTitle")
            ) : (
              <span className="inline-flex min-w-0 items-center gap-2">
                {activeKey ? (
                  <img
                    src={runnerIcon(activeKey)}
                    alt=""
                    className={cn(
                      "size-5.5 flex-none object-contain",
                      activeKey === "pi" && "dark:invert",
                    )}
                  />
                ) : null}
                <span>
                  {titleName
                    ? `${t("acp.editTitle")}: ${titleName}`
                    : t("acp.editTitle")}
                </span>
              </span>
            )}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
          <Form
            form={form}
            layout="vertical"
            className="flex flex-col gap-3"
            onFinish={onSubmit}
          >
            {intro ? (
              <p className="m-0 text-xs leading-5 text-muted-foreground">
                {intro}
              </p>
            ) : null}
            {isCreateMode ? (
              <p className="m-0 rounded-[10px] border border-border bg-muted/40 px-3 py-2.5 text-xs leading-5 text-muted-foreground">
                {t("acp.docsHint")}
              </p>
            ) : (
              <AcpHostPanel
                open={open}
                runner={activeKey ?? ""}
                command={String(watchedCommand ?? "")}
                argsText={String(watchedArgs ?? "")}
                envText={String(watchedEnv ?? "")}
              />
            )}

            <div className="flex items-center justify-between gap-4 rounded-[10px] border border-border bg-card px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] leading-5 font-medium text-foreground">
                  {t("common.enabled")}
                </div>
                {!isCreateMode ? (
                  <div className="mt-0.5 text-xs leading-normal text-muted-foreground">
                    {t("acp.disableKeepsRunner")}
                  </div>
                ) : null}
              </div>
              <Form.Item name="enabled" valuePropName="checked" noStyle>
                <Switch />
              </Form.Item>
            </div>

            {runnerKeyField}

            <AcpSectionToggle
              label={t("acp.advanced")}
              open={advancedOpen}
              onToggle={() => setAdvancedOpen((current) => !current)}
            >
              <Form.Item
                name="command"
                label={t("acp.command")}
                rules={[{ required: true, message: t("acp.commandRequired") }]}
              >
                <Input placeholder="opencode" />
              </Form.Item>
              <Form.Item
                name="argsText"
                label={t("acp.args")}
                tooltip={t("acp.argsHelp")}
              >
                <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} />
              </Form.Item>
              <Form.Item
                name="envText"
                label={t("acp.env")}
                tooltip={t("acp.envHelp")}
              >
                <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} />
              </Form.Item>
              <Form.Item
                name="trusted"
                label={t("acp.trusted")}
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
              <Form.Item name="tool_parse_mode" label={t("acp.toolParseMode")}>
                <Select options={PARSE_MODES} />
              </Form.Item>
              <Form.Item
                name="stdio_buffer_limit_bytes"
                label={t("acp.stdioBufferLimit")}
              >
                <InputNumber style={{ width: "100%" }} min={1} step={1024} />
              </Form.Item>
            </AcpSectionToggle>
          </Form>
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <div className="flex w-full flex-col gap-2.5">
            {asking || askText || askError ? (
              <div className="flex flex-col items-start gap-1.5 border-b border-border pb-3">
                <div className="text-xs leading-[1.4] text-muted-foreground">
                  {t("acp.askResult")}
                </div>
                {asking && !askText ? <Spin size="small" /> : null}
                {askText ? (
                  <pre className="m-0 max-h-40 overflow-auto rounded-[6px] bg-muted px-2.5 py-2 text-xs leading-normal whitespace-pre-wrap wrap-break-word text-foreground">
                    {askText}
                  </pre>
                ) : null}
                {askError ? (
                  <p className="m-0 text-xs leading-normal whitespace-pre-wrap wrap-break-word text-[#d48806]">
                    {askError}
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="flex justify-between gap-3">
              <div>
                {canDelete ? (
                  <Button danger onClick={onDelete}>
                    {t("common.delete")}
                  </Button>
                ) : null}
              </div>
              <div className="flex gap-2">
                <Tooltip title={t("acp.askHint")}>
                  <Button
                    icon={<MessageSquare size={14} />}
                    loading={asking}
                    onClick={() => void runAsk()}
                  >
                    {t("acp.askProbe")}
                  </Button>
                </Tooltip>
                <Button onClick={onClose}>{t("common.cancel")}</Button>
                <Button
                  type="primary"
                  loading={saving}
                  onClick={() => form.submit()}
                >
                  {t("common.save")}
                </Button>
              </div>
            </div>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

export function formValuesToRunner(
  values: Record<string, unknown>,
): ACPRunnerConfig {
  return {
    enabled: Boolean(values.enabled),
    command: String(values.command || ""),
    args: parseArgsText(values.argsText),
    env: parseEnvText(values.envText),
    trusted: Boolean(values.trusted),
    tool_parse_mode:
      (values.tool_parse_mode as ACPToolParseMode) || "update_detail",
    stdio_buffer_limit_bytes:
      Number(values.stdio_buffer_limit_bytes) || 50 * 1024 * 1024,
  };
}

export function runnerToFormValues(
  key: string,
  config: ACPRunnerConfig,
): Record<string, unknown> {
  return {
    runnerKey: key,
    ...config,
    argsText: stringifyArgs(config.args),
    envText: stringifyEnv(config.env),
  };
}
