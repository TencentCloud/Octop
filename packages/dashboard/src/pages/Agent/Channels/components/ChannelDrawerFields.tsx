import { useEffect } from "react";
import {
  Alert,
  Form,
  Input,
  InputNumber,
  Segmented,
  Select,
  Switch,
  Tooltip,
} from "@/ui";
import type { FormInstance, Rule } from "@/ui";
import { CircleHelp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import {
  DEFAULT_CHANNEL_DISPLAY_CONFIG,
  normalizeChannelFieldValue,
  normalizeQqGroupContextConfig,
  type ChannelField,
  type ChannelKey,
  type QqGroupActivation,
  type QqGroupContextConfig,
  type QqGroupVisibility,
} from "./constants";

const QQ_POLICY_DESC_CLASS =
  "mt-0.75 text-xs leading-normal text-muted-foreground";

export interface ChannelFormValues {
  kind: ChannelKey;
  name?: string;
  enabled?: boolean;
  response_mode?: "invoke" | "stream";
  show_thinking?: boolean;
  show_tool_hints?: boolean;
  group_context?: QqGroupContextConfig;
  [k: string]: string | boolean | QqGroupContextConfig | undefined;
  __raw_config?: string;
}

export function FormItemForField({
  field,
  disabled = false,
  editing = false,
  secretKept = false,
  helpInTooltip = false,
}: {
  field: ChannelField;
  editing?: boolean;
  disabled?: boolean;
  /** Stored secret stays on the server; an empty field means keep it. */
  secretKept?: boolean;
  /** Slack and WhatsApp show field help on the label question mark. */
  helpInTooltip?: boolean;
}) {
  const { t } = useTranslation();
  const label = field.label.startsWith("channels.")
    ? t(field.label)
    : field.label;
  const isBuiltinHelp = Boolean(field.helpKey?.startsWith("channels."));
  const help = field.helpKey ? t(field.helpKey) : undefined;
  const helpInQuestion = Boolean(help) && (helpInTooltip || !isBuiltinHelp);
  const extra = help && !helpInQuestion ? help : undefined;
  const fieldLabel = helpInQuestion ? (
    <span>
      {label}{" "}
      <Tooltip title={help}>
        <span
          role="img"
          aria-label={`${label}: ?`}
          tabIndex={0}
          className="inline-flex align-middle text-muted-foreground"
        >
          <CircleHelp size={14} />
        </span>
      </Tooltip>
    </span>
  ) : (
    label
  );
  const initialValue = editing ? field.legacyDefaultValue : field.defaultValue;
  if (field.type === "select") {
    const optionPrefix = field.optionLabelPrefix ?? "channels.telegram_option_";
    return (
      <Form.Item
        name={field.name}
        label={fieldLabel}
        initialValue={initialValue}
        extra={extra}
      >
        <Select
          disabled={disabled}
          options={field.options?.map((value) => ({
            value,
            label: t(`${optionPrefix}${value}`),
          }))}
        />
      </Form.Item>
    );
  }
  if (field.type === "switch") {
    return (
      <Form.Item
        name={field.name}
        label={fieldLabel}
        initialValue={initialValue}
        valuePropName="checked"
        extra={extra}
      >
        <Switch disabled={disabled} />
      </Form.Item>
    );
  }
  const Input1 =
    field.type === "password"
      ? Input.Password
      : field.type === "textarea" || field.type === "json"
        ? Input.TextArea
        : Input;
  const rules: Rule[] =
    field.required && !(secretKept && field.type === "password")
      ? [
          {
            required: true,
            message: t("channels.fieldRequired", { label }),
          },
        ]
      : [];
  if (field.type === "json") {
    rules.push({
      validator: async (_: unknown, value: unknown) => {
        if (!value) return;
        try {
          normalizeChannelFieldValue(field.name, value);
        } catch {
          throw new Error(
            t("channels.fieldMustBeJsonObject", { label: field.label }),
          );
        }
      },
    });
  }
  if (
    field.name === "allowed_channel_ids" ||
    field.name === "allowed_user_ids" ||
    field.name === "allowed_chat_ids"
  ) {
    rules.push({
      validator: async (_: unknown, value: unknown) => {
        try {
          normalizeChannelFieldValue(field.name, value);
        } catch {
          throw new Error(
            t(
              field.name === "allowed_chat_ids"
                ? "channels.telegramInvalidChatIds"
                : "channels.discordInvalidIds",
            ),
          );
        }
      },
    });
  }
  return (
    <Form.Item name={field.name} label={fieldLabel} rules={rules} extra={extra}>
      <Input1
        disabled={disabled}
        placeholder={
          secretKept && field.type === "password"
            ? t("common.unchanged")
            : field.placeholder
        }
        {...(field.type === "textarea" || field.type === "json"
          ? { rows: 5 }
          : {})}
      />
    </Form.Item>
  );
}

interface PolicyTagOption<T extends string> {
  label: string;
  value: T;
  disabled?: boolean;
}

function PolicyTagGroup<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value?: T;
  options: PolicyTagOption<T>[];
  onChange?: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      className="flex min-w-0 flex-wrap gap-2"
      role="radiogroup"
      aria-label={ariaLabel}
    >
      {options.map((option) => {
        const checked = value === option.value;
        return (
          <button
            key={option.value}
            className={cn(
              "m-0 inline-flex min-h-8 cursor-pointer appearance-none items-center rounded-[9px] border border-border bg-background px-3 py-1.25 text-[13px] leading-5 whitespace-nowrap text-muted-foreground transition-[color,background-color,border-color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              !option.disabled &&
                "hover:border-primary/35 hover:bg-primary/10 hover:text-foreground",
              checked &&
                "border-primary/35 bg-primary/10 text-primary shadow-[0_1px_2px_rgba(15,23,42,0.06)]",
              option.disabled &&
                "cursor-not-allowed border-transparent bg-muted text-muted-foreground opacity-[0.62]",
            )}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={option.disabled}
            tabIndex={option.disabled ? -1 : 0}
            onClick={() => {
              if (!checked && !option.disabled) {
                onChange?.(option.value);
              }
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function QqGroupContextPolicyFields({
  form,
}: {
  form: FormInstance<ChannelFormValues>;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    form.setFieldValue(
      "group_context",
      normalizeQqGroupContextConfig(form.getFieldValue("group_context")),
    );
  }, [form]);
  const watchedEnabled = Form.useWatch(["group_context", "enabled"], form);
  const watchedVisibility = Form.useWatch(
    ["group_context", "visibility"],
    form,
  );
  const watchedActivation = Form.useWatch(
    ["group_context", "activation"],
    form,
  );
  const watchedOwnerCommandsOnly = Form.useWatch(
    ["group_context", "owner_commands_only"],
    form,
  );
  const watchedOwnerToolsOnly = Form.useWatch(
    ["group_context", "owner_tools_only"],
    form,
  );
  const policy = normalizeQqGroupContextConfig(
    form.getFieldValue("group_context"),
  );
  const enabled =
    typeof watchedEnabled === "boolean" ? watchedEnabled : policy.enabled;
  const visibility = (watchedVisibility ??
    policy.visibility) as QqGroupVisibility;
  const activation = (watchedActivation ??
    policy.activation) as QqGroupActivation;
  const ownerCommandsOnly =
    typeof watchedOwnerCommandsOnly === "boolean"
      ? watchedOwnerCommandsOnly
      : policy.owner_commands_only;
  const ownerToolsOnly =
    typeof watchedOwnerToolsOnly === "boolean"
      ? watchedOwnerToolsOnly
      : policy.owner_tools_only;

  const updatePolicy = (patch: Partial<QqGroupContextConfig>) => {
    form.setFieldValue("group_context", {
      ...normalizeQqGroupContextConfig(form.getFieldValue("group_context")),
      ...patch,
    });
  };

  const handleVisibilityChange = (value: string | number) => {
    const nextVisibility = value as QqGroupVisibility;
    updatePolicy({
      visibility: nextVisibility,
      activation: nextVisibility === "all" ? activation : "mention",
      history: nextVisibility === "mention_only" ? "none" : "recent",
    });
  };

  return (
    <div className="mb-4 rounded-lg border border-border bg-muted p-4">
      <div
        className={cn(
          "flex items-start justify-between gap-4",
          enabled ? "mb-4" : "mb-0",
        )}
      >
        <div>
          <div className="text-sm font-semibold text-foreground">
            {t("channels.qqGroupPolicyTitle")}
          </div>
          <div className={QQ_POLICY_DESC_CLASS}>
            {t("channels.qqGroupPolicyDescription")}
          </div>
        </div>
        <Form.Item
          name={["group_context", "enabled"]}
          valuePropName="checked"
          noStyle
        >
          <Switch aria-label={t("channels.qqGroupContextEnabled")} />
        </Form.Item>
      </div>

      {enabled && (
        <>
          <Form.Item
            name={["group_context", "visibility"]}
            label={t("channels.qqGroupVisibility")}
          >
            <PolicyTagGroup<QqGroupVisibility>
              ariaLabel={t("channels.qqGroupVisibility")}
              onChange={handleVisibilityChange}
              options={[
                {
                  label: t("channels.qqGroupVisibilityAuto"),
                  value: "auto",
                },
                {
                  label: t("channels.qqGroupVisibilityMentionOnly"),
                  value: "mention_only",
                },
                {
                  label: t("channels.qqGroupVisibilityMentionRecent"),
                  value: "mention_recent",
                },
                {
                  label: t("channels.qqGroupVisibilityAll"),
                  value: "all",
                },
              ]}
            />
          </Form.Item>

          <div className="grid grid-cols-[minmax(0,1fr)_minmax(140px,0.55fr)] gap-3 max-[560px]:grid-cols-1 max-[560px]:gap-0">
            <Form.Item
              name={["group_context", "activation"]}
              label={t("channels.qqGroupActivation")}
            >
              <PolicyTagGroup<QqGroupActivation>
                ariaLabel={t("channels.qqGroupActivation")}
                options={[
                  {
                    label: t("channels.qqGroupActivationMention"),
                    value: "mention",
                  },
                  {
                    label: t("channels.qqGroupActivationAlways"),
                    value: "always",
                    disabled: visibility !== "all",
                  },
                ]}
              />
            </Form.Item>
            <Form.Item
              name={["group_context", "history_limit"]}
              label={t("channels.qqGroupHistoryLimit")}
              rules={[{ type: "number", min: 0, max: 50 }]}
            >
              <InputNumber
                min={0}
                max={50}
                precision={0}
                disabled={visibility === "mention_only"}
                style={{ width: "100%" }}
              />
            </Form.Item>
          </div>

          <Form.Item
            name={["group_context", "owner_commands_only"]}
            label={t("channels.qqGroupOwnerCommandsOnly")}
            tooltip={t("channels.qqGroupOwnerCommandsOnlyDesc")}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
          <Form.Item
            name={["group_context", "owner_tools_only"]}
            label={t("channels.qqGroupOwnerToolsOnly")}
            tooltip={t("channels.qqGroupOwnerToolsOnlyDesc")}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
          <Form.Item
            name={["group_context", "owner_ids"]}
            label={t("channels.qqGroupOwnerIds")}
            extra={
              <div className={QQ_POLICY_DESC_CLASS}>
                {t("channels.qqGroupOwnerIdsHelp")}
              </div>
            }
          >
            <Select
              mode="tags"
              open={false}
              suffixIcon={null}
              disabled={!ownerCommandsOnly && !ownerToolsOnly}
              tokenSeparators={[",", "，", " ", "\n"]}
              placeholder={t("channels.qqGroupOwnerIdsPlaceholder")}
            />
          </Form.Item>
          <Form.Item
            name={["group_context", "clear_after_reply"]}
            label={t("channels.qqGroupClearAfterReply")}
            className="mb-0"
            tooltip={t("channels.qqGroupClearAfterReplyDesc")}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>

          {activation === "always" && (
            <Alert
              showIcon
              type="warning"
              message={t("channels.qqGroupAlwaysWarning")}
            />
          )}
        </>
      )}
    </div>
  );
}

export function DisplaySettingsFields() {
  const { t } = useTranslation();
  const kind = Form.useWatch("kind");
  const isQq = kind === "qq";
  const responseMode =
    Form.useWatch("response_mode") ??
    DEFAULT_CHANNEL_DISPLAY_CONFIG.response_mode;
  const disableStreamToggles = !isQq && responseMode === "invoke";
  return (
    <div className="mt-5 border-t border-border pt-4">
      <div className="mb-2 text-sm font-semibold text-muted-foreground">
        {t("channels.channelSettings")}
      </div>
      <Form.Item
        name="enabled"
        label={t("channels.enableChannel")}
        tooltip={t("channels.enableChannelDesc")}
        valuePropName="checked"
      >
        <Switch />
      </Form.Item>
      {!isQq && (
        <Form.Item
          name="response_mode"
          label={t("channels.responseMode")}
          tooltip={t("channels.responseModeDesc")}
        >
          <Segmented
            options={[
              {
                label: t("channels.responseModeInvoke"),
                value: "invoke",
              },
              {
                label: t("channels.responseModeStream"),
                value: "stream",
              },
            ]}
          />
        </Form.Item>
      )}
      <Form.Item
        name="show_thinking"
        label={t("channels.showThinking")}
        tooltip={t("channels.showThinkingDesc")}
        valuePropName="checked"
      >
        <Switch disabled={disableStreamToggles} />
      </Form.Item>
      <Form.Item
        name="show_tool_hints"
        label={t("channels.showToolHints")}
        tooltip={t(
          isQq ? "channels.showToolHintsQqDesc" : "channels.showToolHintsDesc",
        )}
        valuePropName="checked"
      >
        <Switch disabled={disableStreamToggles} />
      </Form.Item>
    </div>
  );
}
