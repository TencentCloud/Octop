import { useEffect, useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { Button, Form, Input, Segmented, Spin } from "@/ui";
import { message } from "@/utils/message";
import type { FormInstance } from "@/ui";
import { useTranslation } from "react-i18next";
import ExpertColorPicker from "../../../components/ExpertColorPicker";
import EmojiPicker from "../../../components/EmojiPicker";
import { expertPaletteColor } from "../../../utils/expertColor";
import { splitMarkdownFrontmatter } from "../../../utils/markdown";
import {
  DEFAULT_PALETTE,
  isCuratedPalette,
} from "../../../styles/themePalettes";

const BODY_BLOCK_CLASS = "flex min-h-[220px] flex-auto flex-col gap-2";
const BODY_LABEL_CLASS = "text-sm font-medium text-foreground";
const BODY_REQUIRED_CLASS =
  "mr-1 text-destructive [font-family:SimSun,sans-serif]";
const BODY_TEXTAREA_CLASS =
  "m-0 min-h-[160px] w-full flex-auto resize-y rounded-md border border-input bg-background px-[11px] py-2 font-['SF_Mono','Menlo','Consolas',monospace] text-[13px] leading-[1.6] text-foreground outline-none transition-[border-color,box-shadow] duration-150 focus:border-ring focus:shadow-[0_0_0_2px_color-mix(in srgb, var(--ring) 25%, transparent)] disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground";

export interface SubagentFormValues {
  slug: string;
  name: string;
  description: string;
  emoji: string;
  color: string;
  body: string;
  content?: string;
}

export interface EditingSubagent {
  slug: string;
  path: string;
  content: string;
}

type EditorTab = "form" | "source";

export const SUBAGENT_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

/** Form-bound adapter: form stores hex; picker passes key or hex through. */
function SubagentColorField({
  value,
  onChange,
}: {
  value?: string;
  onChange?: (hex: string) => void;
}) {
  return (
    <ExpertColorPicker
      value={value ?? DEFAULT_PALETTE}
      onChange={(next) => {
        // Curated keys map to their swatch hex; custom hex passes through.
        const hex = isCuratedPalette(next) ? expertPaletteColor(next) : next;
        onChange?.(hex);
      }}
    />
  );
}

function yamlQuote(value: string): string {
  if (!value) return '""';
  if (/[:#\n"'{}[\],&*?|>!%@`]/.test(value) || value.trim() !== value) {
    return JSON.stringify(value);
  }
  return value;
}

function yamlTopLevel(block: string, key: string): string {
  const re = new RegExp(`^${key}:\\s*(.+?)\\s*$`, "m");
  const match = block.match(re);
  if (!match) return "";
  return (match[1] || "").trim().replace(/^["']|["']$/g, "");
}

export function buildSubagentMarkdown(values: SubagentFormValues): string {
  const lines = [
    "---",
    `name: ${yamlQuote(values.name.trim())}`,
    `description: ${yamlQuote(values.description.trim())}`,
  ];
  const emoji = values.emoji.trim();
  if (emoji) lines.push(`emoji: ${yamlQuote(emoji)}`);
  const color = values.color.trim();
  if (color) lines.push(`color: ${yamlQuote(color)}`);
  lines.push("---");
  const body = values.body.trim();
  return body ? `${lines.join("\n")}\n\n${body}\n` : `${lines.join("\n")}\n`;
}

export function parseSubagentForm(
  content: string,
  slugFallback = "",
): SubagentFormValues {
  const { raw, body } = splitMarkdownFrontmatter(content);
  const fm = raw ?? "";
  return {
    slug: slugFallback,
    name: yamlTopLevel(fm, "name") || slugFallback,
    description: yamlTopLevel(fm, "description"),
    emoji: yamlTopLevel(fm, "emoji") || "🤖",
    color: yamlTopLevel(fm, "color"),
    body,
    content,
  };
}

function applySourceToFormFields(
  form: FormInstance<SubagentFormValues>,
  content: string,
): void {
  const parsed = parseSubagentForm(
    content,
    String(form.getFieldValue("slug") || ""),
  );
  form.setFieldsValue({
    ...parsed,
    content,
  });
}

interface SubagentDrawerProps {
  open: boolean;
  editing: EditingSubagent | null;
  loading?: boolean;
  saving?: boolean;
  form: FormInstance<SubagentFormValues>;
  onClose: () => void;
  onSubmit: (values: SubagentFormValues) => void | Promise<void>;
}

export function SubagentDrawer({
  open,
  editing,
  loading = false,
  saving = false,
  form,
  onClose,
  onSubmit,
}: SubagentDrawerProps) {
  const { t } = useTranslation();
  const isCreate = !editing;
  const [editorTab, setEditorTab] = useState<EditorTab>("form");

  useEffect(() => {
    if (!open) {
      setEditorTab("form");
      return;
    }
    setEditorTab("form");
    if (editing) {
      form.setFieldsValue(parseSubagentForm(editing.content, editing.slug));
      return;
    }
    form.setFieldsValue({
      slug: "",
      name: "",
      description: "",
      emoji: "🤖",
      color: expertPaletteColor(DEFAULT_PALETTE),
      body: t("subagents.newBodyTemplate"),
      content: "",
    });
  }, [editing, form, open, t]);

  const syncFormToSource = () => {
    const values = form.getFieldsValue();
    form.setFieldValue("content", buildSubagentMarkdown(values));
  };

  const handleEditorTabChange = (next: EditorTab) => {
    if (next === editorTab) return;
    if (next === "source") {
      syncFormToSource();
    } else {
      const content = String(form.getFieldValue("content") || "");
      if (!content.trim()) {
        message.warning(t("subagents.sourceEmpty"));
        return;
      }
      applySourceToFormFields(form, content);
    }
    setEditorTab(next);
  };

  const handleSubmit = (values: SubagentFormValues) => {
    if (editorTab === "source") {
      const content = String(values.content || "").trim();
      if (!content) {
        message.warning(t("subagents.sourceEmpty"));
        return;
      }
      const { body } = splitMarkdownFrontmatter(content);
      const fm = splitMarkdownFrontmatter(content).raw ?? "";
      void onSubmit({
        ...values,
        name: yamlTopLevel(fm, "name") || values.name,
        description: yamlTopLevel(fm, "description") || values.description,
        emoji: yamlTopLevel(fm, "emoji") || values.emoji,
        color: yamlTopLevel(fm, "color") || values.color,
        body,
        content,
      });
      return;
    }
    void onSubmit({
      ...values,
      content: buildSubagentMarkdown(values),
    });
  };

  const drawerTitle = isCreate
    ? t("subagents.createSubagent")
    : t("subagents.editSubagent");

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: "min(860px, 92vw)", maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {drawerTitle}
          </SheetTitle>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden text-sm">
          {loading ? (
            <div className="flex h-full min-h-[240px] items-center justify-center">
              <Spin />
            </div>
          ) : (
            <Form
              form={form}
              layout="vertical"
              className="flex h-full min-h-0 flex-1 flex-col overflow-hidden"
              onFinish={handleSubmit}
            >
              <div className="flex h-full min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto px-4">
                <div className="flex shrink-0 justify-end">
                  <Segmented
                    size="small"
                    value={editorTab}
                    onChange={(value) =>
                      handleEditorTabChange(value as EditorTab)
                    }
                    options={[
                      { value: "form", label: t("subagents.editorForm") },
                      { value: "source", label: t("subagents.editorSource") },
                    ]}
                  />
                </div>

                {editorTab === "form" ? (
                  <>
                    <div className="min-w-0 shrink-0">
                      <Form.Item
                        name="slug"
                        label={t("subagents.slugLabel")}
                        extra={isCreate ? t("subagents.slugHint") : undefined}
                        rules={
                          isCreate
                            ? [
                                {
                                  required: true,
                                  message: t("subagents.pleaseInputSlug"),
                                },
                                {
                                  pattern: SUBAGENT_SLUG_PATTERN,
                                  message: t("subagents.slugPattern"),
                                },
                              ]
                            : undefined
                        }
                      >
                        <Input
                          placeholder={t("subagents.slugPlaceholder")}
                          disabled={!isCreate}
                        />
                      </Form.Item>
                      <Form.Item
                        name="name"
                        label={t("subagents.nameLabel")}
                        rules={[
                          {
                            required: true,
                            message: t("subagents.pleaseInputName"),
                          },
                        ]}
                      >
                        <Input placeholder={t("subagents.namePlaceholder")} />
                      </Form.Item>
                      <Form.Item
                        name="description"
                        label={t("subagents.descriptionLabel")}
                        rules={[
                          {
                            required: true,
                            message: t("subagents.pleaseInputDescription"),
                          },
                        ]}
                      >
                        <Input.TextArea
                          placeholder={t("subagents.descriptionPlaceholder")}
                          autoSize={{ minRows: 2, maxRows: 4 }}
                        />
                      </Form.Item>
                      <Form.Item
                        name="emoji"
                        label={t("subagents.emojiLabel")}
                        extra={t("subagents.emojiHint")}
                      >
                        <EmojiPicker />
                      </Form.Item>
                      <Form.Item
                        name="color"
                        label={t("subagents.colorLabel")}
                        extra={t("subagents.colorHint")}
                      >
                        <SubagentColorField />
                      </Form.Item>
                    </div>
                    <div className={BODY_BLOCK_CLASS}>
                      <div className={BODY_LABEL_CLASS}>
                        <span className={BODY_REQUIRED_CLASS}>*</span>
                        {t("subagents.bodyLabel")}
                      </div>
                      <Form.Item
                        name="body"
                        noStyle
                        rules={[
                          {
                            required: true,
                            message: t("subagents.pleaseInputBody"),
                          },
                        ]}
                      >
                        <textarea
                          className={BODY_TEXTAREA_CLASS}
                          placeholder={t("subagents.bodyPlaceholder")}
                        />
                      </Form.Item>
                    </div>
                  </>
                ) : (
                  <div className={BODY_BLOCK_CLASS}>
                    <div className={BODY_LABEL_CLASS}>
                      <span className={BODY_REQUIRED_CLASS}>*</span>
                      {t("subagents.fullSourceLabel")}
                    </div>
                    <Form.Item
                      name="content"
                      noStyle
                      rules={[
                        {
                          required: true,
                          message: t("subagents.sourceEmpty"),
                        },
                      ]}
                    >
                      <textarea
                        className={BODY_TEXTAREA_CLASS}
                        placeholder={t("subagents.fullSourcePlaceholder")}
                        spellCheck={false}
                      />
                    </Form.Item>
                  </div>
                )}
              </div>
            </Form>
          )}
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            type="primary"
            loading={saving}
            disabled={loading}
            onClick={() => form.submit()}
          >
            {isCreate ? t("common.create") : t("common.save")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
