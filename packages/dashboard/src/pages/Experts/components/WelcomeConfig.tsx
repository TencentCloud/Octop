import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Form,
  Input,
  Typography,
  cn,
  type InputRef,
} from "@octop/ui";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, ChevronDown, Plus, Trash2 } from "lucide-react";
import { agentChatApi } from "@/api/modules/agentChat";
import { pickLocale } from "@/utils/localizedText";
import { pastelIconBackground } from "@/utils/pastelIconBackground";
import { iconForName } from "@/components/iconForName";
import ExpertConfigDrawer from "./expertDrawer/ExpertConfigDrawer";
import ExpertTextAssistField from "./expertDrawer/ExpertTextAssistField";

const QUICK_PROMPT_FIELD_CLASS =
  "flex min-w-[min(100%,160px)] flex-1 flex-col gap-1.5 [&_label]:text-xs [&_label]:font-medium [&_label]:text-muted-foreground";
const QUICK_PROMPT_FIELD_FULL_CLASS =
  "flex min-w-full flex-[1_1_100%] flex-col gap-1.5 [&_label]:text-xs [&_label]:font-medium [&_label]:text-muted-foreground";
const COLOR_OPTION_CLASS =
  "grid size-8 min-w-0 flex-[0_1_32px] cursor-pointer place-items-center rounded-[8px] border border-border p-0 text-[#253247] hover:border-primary";
const COLOR_OPTION_ACTIVE_CLASS =
  "border-primary outline-1 outline-offset-1 outline-ring";
const ICON_OPTION_CLASS =
  "grid h-9 min-w-0 cursor-pointer place-items-center rounded-[6px] border border-border bg-background text-muted-foreground hover:border-primary hover:bg-accent";
const ICON_OPTION_ACTIVE_CLASS = "border-primary bg-primary/10 text-primary";
import {
  filterQuickPrompts,
  normalizeQuickPrompts,
  type QuickPrompt,
  type WelcomeManifestSnapshot,
  type WelcomeManifestStatus,
} from "./welcomeManifest";

interface WelcomeConfigProps {
  agentId?: string;
  initialPrompts?: QuickPrompt[];
  templateStatus?: WelcomeManifestStatus;
  showPrompts?: boolean;
  disabled?: boolean;
  editing?: boolean;
  kind?: "expert.welcome_message" | "team.welcome_message";
  value?: string;
  onChange?: (value: string) => void;
}

export interface WelcomeConfigRef {
  getSnapshot: () => WelcomeManifestSnapshot;
}

interface WelcomeDraft {
  welcome_message?: string;
}

const emptyPrompts: QuickPrompt[] = [];

const defaultQuickPrompt: QuickPrompt = {
  title: { zh: "", en: "" },
  description: { zh: "", en: "" },
  prompt: { zh: "", en: "" },
  color: "#e8f4ff",
  icon_name: null,
};

const presetColors = [
  "#e8f4ff",
  "#eef2ff",
  "#f0fdf4",
  "#fff7ed",
  "#fef3c7",
  "#fdf2f8",
  "#faf5ff",
];

// 图标名必须来自 iconForName 的 iconMap，否则会全部回退成默认图标造成重复。
// 以下 16 个名字在 iconMap 中均存在且互不相同。
const presetIcons = [
  "file-text",
  "message-square",
  "globe",
  "sparkles",
  "pen-tool",
  "book-open",
  "zap",
  "bar-chart-3",
  "list-todo",
  "mail",
  "hard-drive",
  "palette",
  "activity",
  "video",
  "terminal",
  "wrench",
];

interface WelcomeEditorProps {
  formId: string;
  value?: string;
  getName: () => string;
  editing: boolean;
  kind: NonNullable<WelcomeConfigProps["kind"]>;
  status: WelcomeManifestStatus;
  showPrompts: boolean;
  prompts: QuickPrompt[];
  onApply: (
    title: string | undefined,
    prompts: QuickPrompt[] | undefined,
  ) => void;
}

function WelcomeEditor({
  formId,
  value,
  getName,
  editing,
  kind,
  status,
  showPrompts,
  prompts,
  onApply,
}: WelcomeEditorProps) {
  const { t, i18n } = useTranslation();
  const [initialTitle] = useState(value);
  const [draftPrompts, setDraftPrompts] = useState<QuickPrompt[]>();
  const reduceMotion = useReducedMotion();
  const [expanded, setExpanded] = useState<number | null>(null);
  const quickPrompts = draftPrompts ?? prompts;
  const currentLang = i18n.language.startsWith("zh") ? "zh" : "en";
  const promptId = useId();
  const focusNewPrompt = useRef(false);
  const focusTitle = useCallback((input: InputRef | null) => {
    if (!input || !focusNewPrompt.current) return;
    focusNewPrompt.current = false;
    input.focus();
  }, []);

  const addQuickPrompt = () => {
    focusNewPrompt.current = true;
    setDraftPrompts([...quickPrompts, { ...defaultQuickPrompt }]);
    setExpanded(quickPrompts.length);
  };

  const removeQuickPrompt = (index: number) => {
    setDraftPrompts(quickPrompts.filter((_, i) => i !== index));
    if (expanded === index) setExpanded(null);
    else if (expanded !== null && expanded > index) setExpanded(expanded - 1);
  };

  const updateQuickPrompt = (index: number, patch: Partial<QuickPrompt>) => {
    setDraftPrompts(
      quickPrompts.map((prompt, i) =>
        i === index ? { ...prompt, ...patch } : prompt,
      ),
    );
  };

  const updateLocalizedField = (
    index: number,
    field: "title" | "description" | "prompt",
    value: string,
  ) => {
    updateQuickPrompt(index, {
      [field]: { ...quickPrompts[index][field], [currentLang]: value },
    });
  };

  return (
    <Form<WelcomeDraft>
      id={formId}
      name={formId}
      layout="vertical"
      initialValues={{ welcome_message: initialTitle }}
      onFinish={({ welcome_message }) =>
        onApply(
          welcome_message === initialTitle
            ? undefined
            : (welcome_message ?? ""),
          draftPrompts,
        )
      }
    >
      <ExpertTextAssistField
        name="welcome_message"
        label={t("experts.welcomeMessageTitle")}
        tooltip={t(
          editing ? "experts.editWelcomeHint" : "experts.createWelcomeHint",
        )}
        kind={kind}
        getName={getName}
      >
        <Input.TextArea
          autoSize={{ minRows: 3 }}
          placeholder={t("experts.welcomeMessagePlaceholder")}
        />
      </ExpertTextAssistField>
      {showPrompts && (
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h4 className="m-0 text-[13px] font-semibold text-muted-foreground">
              {t("experts.quickPromptsTitle")}
            </h4>
            <Button
              icon={<Plus />}
              disabled={status !== "ready"}
              onClick={addQuickPrompt}
            >
              {t("experts.addQuickPrompt")}
            </Button>
          </div>
          {status === "loading" ? (
            <div className="p-6 text-center text-muted-foreground">
              {t("common.loading")}
            </div>
          ) : status === "error" ? (
            <Alert
              type="warning"
              showIcon
              message={t("experts.quickPromptsLoadFailed")}
            />
          ) : quickPrompts.length === 0 ? (
            <div className="rounded-md border border-dashed border-border p-4 text-center text-[13px] text-muted-foreground">
              {t("experts.noQuickPrompts")}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {quickPrompts.map((prompt, index) => {
                const isExpanded = expanded === index;
                const title =
                  pickLocale(prompt.title, currentLang).trim() ||
                  t("experts.untitledQuickPrompt");
                const description = pickLocale(
                  prompt.description,
                  currentLang,
                ).trim();
                const detailsId = `${promptId}-${index}`;
                return (
                  <div
                    key={index}
                    className="rounded-md border border-border bg-background px-3 has-aria-expanded:border-border"
                  >
                    <div className="flex min-h-13 items-center gap-2">
                      <button
                        type="button"
                        className="group/qp flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 self-stretch border-0 bg-transparent px-0 py-2 text-start text-muted-foreground hover:text-primary"
                        aria-expanded={isExpanded}
                        aria-controls={detailsId}
                        onClick={() => setExpanded(isExpanded ? null : index)}
                      >
                        <span
                          aria-hidden
                          className="grid h-8 flex-[0_0_32px] place-items-center rounded-sm text-[#334155]"
                          style={{
                            background: pastelIconBackground(
                              prompt.color,
                              index,
                            ),
                          }}
                        >
                          {iconForName(prompt.icon_name, 16)}
                        </span>
                        <span className="grid min-w-0 flex-1 font-semibold">
                          <Typography.Text ellipsis title={title}>
                            {title}
                          </Typography.Text>
                          {description && (
                            <span className="truncate text-xs font-normal text-muted-foreground">
                              {description}
                            </span>
                          )}
                        </span>
                        <ChevronDown
                          size={14}
                          aria-hidden
                          className="shrink-0 transition-transform duration-200 ease-out group-aria-expanded/qp:rotate-180 motion-reduce:transition-none"
                        />
                      </button>
                      <Button
                        type="text"
                        className="text-muted-foreground hover:[&_svg]:text-destructive focus-visible:[&_svg]:text-destructive"
                        icon={<Trash2 />}
                        aria-label={t("experts.deleteQuickPrompt", { title })}
                        onClick={() => removeQuickPrompt(index)}
                      />
                    </div>
                    <div
                      id={detailsId}
                      aria-hidden={!isExpanded}
                      ref={(panel) => {
                        panel?.toggleAttribute("inert", !isExpanded);
                      }}
                    >
                      <AnimatePresence initial={false}>
                        {isExpanded && (
                          <motion.div
                            key="editor"
                            className="overflow-hidden"
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{
                              duration: reduceMotion ? 0 : 0.2,
                              ease: "easeOut",
                            }}
                          >
                            <div className="flex flex-col gap-3 border-t border-border px-0 py-3">
                              <div className="flex flex-wrap gap-3">
                                <div className={QUICK_PROMPT_FIELD_CLASS}>
                                  <label htmlFor={`${detailsId}-title`}>
                                    {t("experts.quickPromptTitle")}
                                  </label>
                                  <Input
                                    id={`${detailsId}-title`}
                                    ref={focusTitle}
                                    value={prompt.title[currentLang]}
                                    onChange={(e) =>
                                      updateLocalizedField(
                                        index,
                                        "title",
                                        e.target.value,
                                      )
                                    }
                                    placeholder={t(
                                      "experts.quickPromptTitlePlaceholder",
                                    )}
                                  />
                                </div>
                                <div className={QUICK_PROMPT_FIELD_CLASS}>
                                  <label htmlFor={`${detailsId}-description`}>
                                    {t("experts.quickPromptDescription")}
                                  </label>
                                  <Input
                                    id={`${detailsId}-description`}
                                    value={prompt.description[currentLang]}
                                    onChange={(e) =>
                                      updateLocalizedField(
                                        index,
                                        "description",
                                        e.target.value,
                                      )
                                    }
                                    placeholder={t(
                                      "experts.quickPromptDescriptionPlaceholder",
                                    )}
                                  />
                                </div>
                              </div>

                              <div className="flex flex-wrap gap-3">
                                <div className={QUICK_PROMPT_FIELD_FULL_CLASS}>
                                  <label htmlFor={`${detailsId}-content`}>
                                    {t("experts.quickPromptContent")}
                                  </label>
                                  <Input.TextArea
                                    id={`${detailsId}-content`}
                                    value={prompt.prompt[currentLang]}
                                    onChange={(e) =>
                                      updateLocalizedField(
                                        index,
                                        "prompt",
                                        e.target.value,
                                      )
                                    }
                                    placeholder={t(
                                      "experts.quickPromptContentPlaceholder",
                                    )}
                                    autoSize={{ minRows: 2 }}
                                  />
                                </div>
                              </div>

                              <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-3">
                                <div className={QUICK_PROMPT_FIELD_CLASS}>
                                  <label id={`${detailsId}-color`}>
                                    {t("experts.quickPromptColor")}
                                  </label>
                                  <div
                                    className="flex flex-nowrap gap-1.5 p-0.5"
                                    role="group"
                                    aria-labelledby={`${detailsId}-color`}
                                  >
                                    {presetColors.map((color) => (
                                      <button
                                        key={color}
                                        aria-label={color}
                                        aria-pressed={prompt.color === color}
                                        type="button"
                                        className={cn(
                                          COLOR_OPTION_CLASS,
                                          prompt.color === color &&
                                            COLOR_OPTION_ACTIVE_CLASS,
                                        )}
                                        style={{ backgroundColor: color }}
                                        onClick={() =>
                                          updateQuickPrompt(index, { color })
                                        }
                                      >
                                        {prompt.color === color && (
                                          <Check size={15} aria-hidden />
                                        )}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <div className={QUICK_PROMPT_FIELD_CLASS}>
                                  <label id={`${detailsId}-icon`}>
                                    {t("experts.quickPromptIcon")}
                                  </label>
                                  <div
                                    className="grid grid-cols-[repeat(auto-fill,minmax(36px,1fr))] gap-1.5"
                                    role="group"
                                    aria-labelledby={`${detailsId}-icon`}
                                  >
                                    <button
                                      type="button"
                                      aria-pressed={!prompt.icon_name}
                                      aria-label={t(
                                        "experts.defaultQuickPromptIcon",
                                      )}
                                      title={t(
                                        "experts.defaultQuickPromptIcon",
                                      )}
                                      className={cn(
                                        ICON_OPTION_CLASS,
                                        !prompt.icon_name &&
                                          ICON_OPTION_ACTIVE_CLASS,
                                      )}
                                      onClick={() =>
                                        updateQuickPrompt(index, {
                                          icon_name: null,
                                        })
                                      }
                                    >
                                      {iconForName(null, 16)}
                                    </button>
                                    {presetIcons.map((icon) => (
                                      <button
                                        key={icon}
                                        aria-label={t(
                                          `experts.iconLabels.${icon}`,
                                          {
                                            defaultValue: icon,
                                          },
                                        )}
                                        aria-pressed={prompt.icon_name === icon}
                                        type="button"
                                        className={cn(
                                          ICON_OPTION_CLASS,
                                          prompt.icon_name === icon &&
                                            ICON_OPTION_ACTIVE_CLASS,
                                        )}
                                        onClick={() =>
                                          updateQuickPrompt(index, {
                                            icon_name: icon,
                                          })
                                        }
                                      >
                                        {iconForName(icon, 16)}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>

                              <div className="flex flex-col gap-2 border-t border-border pt-2">
                                <div className="text-[11px] font-semibold tracking-[0.04em] uppercase text-muted-foreground">
                                  {t("experts.quickPromptPreview")}
                                </div>
                                <div className="flex items-start gap-2.5 rounded-md border border-border bg-background px-3 py-2.5">
                                  <div
                                    className="flex size-8 shrink-0 items-center justify-center rounded-sm text-[16px]"
                                    style={{
                                      background: pastelIconBackground(
                                        prompt.color,
                                        index,
                                      ),
                                      color: "rgba(15,23,42,0.55)",
                                    }}
                                  >
                                    {iconForName(prompt.icon_name, 18)}
                                  </div>
                                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                    <span className="truncate text-[13px] font-semibold text-foreground">
                                      {prompt.title[currentLang] ||
                                        t(
                                          "experts.quickPromptTitlePlaceholder",
                                        )}
                                    </span>
                                    <span className="truncate text-xs text-muted-foreground">
                                      {prompt.description[currentLang] ||
                                        t(
                                          "experts.quickPromptDescriptionPlaceholder",
                                        )}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </Form>
  );
}

const WelcomeConfig = forwardRef<WelcomeConfigRef, WelcomeConfigProps>(
  (
    {
      agentId,
      initialPrompts,
      templateStatus = "ready",
      showPrompts = true,
      disabled = false,
      editing = false,
      kind = "expert.welcome_message",
      value,
      onChange,
    },
    ref,
  ) => {
    const { t } = useTranslation();
    const parentForm = Form.useFormInstance();
    const formId = useId();
    const [open, setOpen] = useState(false);
    const [loaded, setLoaded] = useState<{
      agentId: string;
      status: WelcomeManifestStatus;
      prompts: QuickPrompt[];
    }>();
    const [appliedPrompts, setAppliedPrompts] = useState<QuickPrompt[]>();
    const currentLoad = loaded?.agentId === agentId ? loaded : undefined;
    const status = agentId
      ? (currentLoad?.status ?? "loading")
      : templateStatus;
    const prompts =
      appliedPrompts ??
      (agentId ? currentLoad?.prompts : initialPrompts) ??
      emptyPrompts;

    useEffect(() => {
      if (!agentId) return;
      let ignore = false;
      agentChatApi.welcome(agentId).then(
        (data) => {
          if (!ignore)
            setLoaded({
              agentId,
              status: "ready",
              prompts: normalizeQuickPrompts(data.quick_prompts),
            });
        },
        () => {
          if (!ignore) setLoaded({ agentId, status: "error", prompts: [] });
        },
      );
      return () => {
        ignore = true;
      };
    }, [agentId]);

    useImperativeHandle(
      ref,
      () => ({
        getSnapshot: () => ({
          status,
          dirty: appliedPrompts !== undefined,
          data: { quick_prompts: prompts },
        }),
      }),
      [status, appliedPrompts, prompts],
    );

    const summary = showPrompts
      ? status === "ready"
        ? t("experts.quickPromptsCount", {
            count: filterQuickPrompts(prompts).length,
          })
        : t(
            status === "loading"
              ? "common.loading"
              : "experts.quickPromptsLoadFailed",
          )
      : value?.trim() || t("experts.noWelcomeTitle");

    return (
      <ExpertConfigDrawer
        title={t("experts.pageConfigTitle")}
        summary={summary}
        open={open}
        disabled={disabled}
        onOpen={() => setOpen(true)}
        onClose={() => setOpen(false)}
        formId={formId}
      >
        {open && (
          <WelcomeEditor
            formId={formId}
            value={value}
            getName={() => String(parentForm.getFieldValue("name") ?? "")}
            editing={editing}
            kind={kind}
            status={status}
            showPrompts={showPrompts}
            prompts={prompts}
            onApply={(title, nextPrompts) => {
              if (title !== undefined) onChange?.(title);
              if (nextPrompts !== undefined) setAppliedPrompts(nextPrompts);
              setOpen(false);
            }}
          />
        )}
      </ExpertConfigDrawer>
    );
  },
);

WelcomeConfig.displayName = "WelcomeConfig";
export default WelcomeConfig;
