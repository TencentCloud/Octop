import { useCallback, useEffect, useState } from "react";
import { Form, Input, Button, Segmented, Tooltip } from "@/ui";
import { message } from "@/utils/message";

import { MinusCircle, PanelLeftOpen, Plus, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { FormInstance } from "@/ui";
import { cn, Sheet, SheetContent, SheetHeader, SheetTitle } from "@octop/ui";
import EmojiPicker from "../../../../components/EmojiPicker";
import Markdown from "../../../../components/Markdown/LazyMarkdown";
import { TextAssistBar } from "../../../../components/TextAssistBar";
import { request } from "../../../../api/request";
import { splitMarkdownFrontmatter } from "../../../../utils/markdown";
import { withFromWorkspace } from "../../../../utils/fromWorkspace";
import { useListPanelCollapsed } from "../../../../hooks/useListPanelCollapsed";
import type { SkillDetail } from "../useSkills";
import {
  isSkillManifestPath,
  skillDirectoryPath,
  skillManifestPath,
  DEFAULT_SKILL_EMOJI,
} from "../skillMarkdown";
import FileViewer from "../../Workspace/components/FileViewer";
import { getDocKind } from "../../Workspace/utils/docKind";
import { getMediaKind } from "../../Workspace/utils/mediaKind";
import { getModelKind } from "../../Workspace/utils/modelKind";
import { packageSkillRelativePath, SkillFileTree } from "./SkillFileTree";

const TEXT_ASSIST_FIELD_CLASS = "!mb-1";
const BODY_BLOCK_CLASS = "flex min-h-[220px] flex-[1_1_auto] flex-col gap-2";
const BODY_LABEL_CLASS = "text-sm font-medium text-foreground";
const BODY_REQUIRED_CLASS =
  "mr-1 [font-family:SimSun,sans-serif] text-destructive";
const BODY_TEXTAREA_CLASS =
  'm-0 min-h-[160px] w-full flex-[1_1_auto] resize-y rounded-md border border-input bg-background px-[11px] py-2 [font-family:"SF_Mono","Menlo","Consolas",monospace] text-[13px] leading-[1.6] text-foreground outline-none transition-[border-color,box-shadow] duration-150 focus:border-ring focus:shadow-[0_0_0_2px_color-mix(in srgb, var(--ring) 25%, transparent)] disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground';
const CONTENT_VIEW_BLOCK_CLASS = "mt-1 flex flex-col gap-3";
const CONTENT_VIEW_HEADER_CLASS = "flex items-center justify-between gap-3";
const CONTENT_VIEW_LABEL_CLASS = "text-sm font-medium text-foreground";
const VIEW_SCROLL_CLASS = "h-full min-h-0 overflow-y-auto px-6 py-5";
const SIBLING_EMPTY_CLASS =
  "min-h-[200px] p-3 text-[13px] text-muted-foreground";

export interface MetadataEntry {
  key: string;
  value: string;
}

/** Form fields for creating or viewing a skill. */
export interface SkillFormValues {
  name: string;
  description: string;
  labelZh?: string;
  labelEn?: string;
  summaryZh?: string;
  summaryEn?: string;
  /** Surfaced as ``metadata.octop.emoji`` in SKILL.md. */
  emoji: string;
  metadata: MetadataEntry[];
  body: string;
  content?: string;
  source?: string;
  path?: string;
}

export const OCTOP_EMOJI_META_KEY = "octop.emoji";
const OCTOP_LABEL_ZH_META_KEY = "octop.label.zh";
const OCTOP_LABEL_EN_META_KEY = "octop.label.en";
const OCTOP_SUMMARY_ZH_META_KEY = "octop.summary.zh";
const OCTOP_SUMMARY_EN_META_KEY = "octop.summary.en";
const PRESENTATION_META_KEYS = new Set([
  OCTOP_LABEL_ZH_META_KEY,
  OCTOP_LABEL_EN_META_KEY,
  OCTOP_SUMMARY_ZH_META_KEY,
  OCTOP_SUMMARY_EN_META_KEY,
]);

/**
 * The skill name doubles as the workspace directory slug, so only
 * filesystem-hostile characters are rejected - CJK and other Unicode
 * letters are allowed.
 */
const SKILL_NAME_PATTERN = /^(?!\.)[^\\/:*?"<>|]{1,64}$/;

export function isValidSkillName(name: string): boolean {
  const trimmed = name.trim();
  return (
    SKILL_NAME_PATTERN.test(trimmed) &&
    !Array.from(trimmed).some((char) => char.charCodeAt(0) <= 0x1f)
  );
}

function yamlQuote(value: string): string {
  if (!value) return '""';
  if (/[:#\n"'{}[\],&*?|>!%@`]/.test(value) || value.trim() !== value) {
    return JSON.stringify(value);
  }
  return value;
}

function setNested(
  obj: Record<string, unknown>,
  path: string,
  value: string,
): void {
  const parts = path.split(".").filter(Boolean);
  if (parts.length === 0) return;
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    const next = cur[part];
    if (!next || typeof next !== "object" || Array.isArray(next)) {
      cur[part] = {};
    }
    cur = cur[part] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]!] = value;
}

function metadataToYamlLines(
  meta: Record<string, unknown>,
  indent = 0,
): string[] {
  const pad = "  ".repeat(indent);
  const lines: string[] = [];
  for (const [key, value] of Object.entries(meta)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      lines.push(`${pad}${key}:`);
      lines.push(
        ...metadataToYamlLines(value as Record<string, unknown>, indent + 1),
      );
    } else {
      lines.push(`${pad}${key}: ${yamlQuote(String(value ?? ""))}`);
    }
  }
  return lines;
}

/** Split ``octop.emoji`` out of flattened metadata for the dedicated picker. */
export function parseSkillEmojiAndMetadata(
  pairs: MetadataEntry[] | undefined,
  fallback = DEFAULT_SKILL_EMOJI,
): { emoji: string; metadata: MetadataEntry[] } {
  let emoji = fallback;
  const metadata: MetadataEntry[] = [];
  for (const row of pairs ?? []) {
    if (row.key.trim() === OCTOP_EMOJI_META_KEY) {
      const value = row.value.trim();
      if (value) emoji = value;
      continue;
    }
    metadata.push(row);
  }
  return { emoji, metadata };
}

function withEmojiMetadata(
  pairs: MetadataEntry[] | undefined,
  emoji: string,
): MetadataEntry[] {
  const rest = (pairs ?? []).filter(
    (row) => row.key.trim() !== OCTOP_EMOJI_META_KEY,
  );
  const value = emoji.trim();
  if (!value) return rest;
  return [{ key: OCTOP_EMOJI_META_KEY, value }, ...rest];
}

function withPresentationMetadata(
  pairs: MetadataEntry[] | undefined,
  values: SkillFormValues,
): MetadataEntry[] {
  const rest = (pairs ?? []).filter(
    (row) => !PRESENTATION_META_KEYS.has(row.key.trim()),
  );
  const presentation = [
    [OCTOP_LABEL_ZH_META_KEY, values.labelZh],
    [OCTOP_LABEL_EN_META_KEY, values.labelEn],
    [OCTOP_SUMMARY_ZH_META_KEY, values.summaryZh],
    [OCTOP_SUMMARY_EN_META_KEY, values.summaryEn],
  ]
    .filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()))
    .map(([key, value]) => ({ key, value: value.trim() }));
  return [...presentation, ...rest];
}

function buildMetadataObject(
  pairs: MetadataEntry[] | undefined,
): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const row of pairs ?? []) {
    const key = row.key.trim();
    if (!key) continue;
    setNested(root, key, row.value.trim());
  }
  return root;
}

export function buildSkillMarkdown(values: SkillFormValues): string {
  const lines = [
    "---",
    `name: ${yamlQuote(values.name.trim())}`,
    `description: ${yamlQuote(values.description.trim())}`,
  ];
  const meta = buildMetadataObject(
    withEmojiMetadata(
      withPresentationMetadata(values.metadata, values),
      values.emoji ?? "",
    ),
  );
  if (Object.keys(meta).length > 0) {
    lines.push("metadata:");
    lines.push(...metadataToYamlLines(meta, 1));
  }
  lines.push("---");
  const body = values.body.trim();
  return body ? `${lines.join("\n")}\n\n${body}\n` : `${lines.join("\n")}\n`;
}

function flattenMetadata(obj: unknown, prefix = ""): MetadataEntry[] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  const out: MetadataEntry[] = [];
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      out.push(...flattenMetadata(value, path));
    } else {
      out.push({ key: path, value: String(value ?? "") });
    }
  }
  return out;
}

function yamlTopLevel(block: string, key: string): string {
  const re = new RegExp(`^${key}:\\s*(.+?)\\s*$`, "m");
  const match = block.match(re);
  if (!match) return "";
  return (match[1] || "").trim().replace(/^["']|["']$/g, "");
}

/** Apply full SKILL.md source back into structured form fields. */
function applySourceToFormFields(
  form: FormInstance<SkillFormValues>,
  content: string,
): void {
  const { raw, body } = splitMarkdownFrontmatter(content);
  const fm = raw ?? "";
  form.setFieldsValue({
    content,
    name: yamlTopLevel(fm, "name") || form.getFieldValue("name") || "",
    description:
      yamlTopLevel(fm, "description") ||
      form.getFieldValue("description") ||
      "",
    body,
  });
}

function parseSkillFormFromDetail(detail: SkillDetail): SkillFormValues {
  const fm = detail.frontmatter ?? {};
  const displayName =
    typeof fm.name === "string" && fm.name.trim() ? fm.name : detail.slug;
  const description =
    typeof fm.description === "string" ? fm.description : detail.description;
  const { emoji, metadata } = parseSkillEmojiAndMetadata(
    flattenMetadata(fm.metadata),
    detail.emoji?.trim() || DEFAULT_SKILL_EMOJI,
  );
  const presentationValue = (key: string) =>
    metadata.find((entry) => entry.key === key)?.value ?? "";
  return {
    name: displayName,
    description,
    labelZh: presentationValue(OCTOP_LABEL_ZH_META_KEY),
    labelEn: presentationValue(OCTOP_LABEL_EN_META_KEY),
    summaryZh: presentationValue(OCTOP_SUMMARY_ZH_META_KEY),
    summaryEn: presentationValue(OCTOP_SUMMARY_EN_META_KEY),
    emoji,
    metadata: metadata.filter(
      (entry) => !PRESENTATION_META_KEYS.has(entry.key),
    ),
    body: detail.body || "",
    content: detail.raw,
    source:
      detail.kind === "builtin"
        ? "builtin"
        : detail.kind === "package"
        ? "package"
        : "workspace",
    path:
      detail.kind === "builtin"
        ? `/_builtin_skills/${detail.slug}/SKILL.md`
        : `/skills/${detail.slug}/SKILL.md`,
  };
}

type ViewTab = "preview" | "source";
type EditorTab = "form" | "source";

const FILE_TREE_COLLAPSED_KEY = "octop:skill-drawer-tree-collapsed";

interface SkillDrawerProps {
  open: boolean;
  editingSkill: SkillDetail | null;
  form: FormInstance<SkillFormValues>;
  onClose: () => void;
  onSubmit: (values: SkillFormValues) => void;
  /** When set, show skill directory file tree (workspace / built-in skills). */
  agentId?: string | null;
  /** Agent harness must be running for workspace file/tree APIs. */
  workspaceReady?: boolean;
  /** When set, show skill directory file tree for a global skill package. */
  packageId?: string | null;
  onPushToPackage?: (skill: SkillDetail) => void;
  /** Hide edit/push actions (e.g. viewing another user's skill package). */
  readOnly?: boolean;
}

export function SkillDrawer({
  open,
  editingSkill,
  form,
  onClose,
  onSubmit,
  agentId,
  workspaceReady = false,
  packageId,
  onPushToPackage,
  readOnly = false,
}: SkillDrawerProps) {
  const { t, i18n } = useTranslation();
  const isCreate = !editingSkill;
  const [localEditMode, setLocalEditMode] = useState(false);
  const [viewTab, setViewTab] = useState<ViewTab>("preview");
  const [editorTab, setEditorTab] = useState<EditorTab>("form");
  const [presentationLocale, setPresentationLocale] = useState<"zh" | "en">(
    () => (i18n.language?.startsWith("zh") ? "zh" : "en"),
  );
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [siblingContent, setSiblingContent] = useState("");
  const [siblingLoading, setSiblingLoading] = useState(false);
  const [siblingViewTab, setSiblingViewTab] = useState<ViewTab>("preview");
  const { collapsed: fileTreeCollapsed, toggle: toggleFileTreeCollapsed } =
    useListPanelCollapsed(FILE_TREE_COLLAPSED_KEY, { defaultCollapsed: true });

  const skillRoot = editingSkill ? skillDirectoryPath(editingSkill) : null;
  const showFileTree = Boolean(
    editingSkill && skillRoot && (agentId || packageId),
  );
  const filesReady = Boolean(packageId) || workspaceReady;
  const canEditSkill =
    !readOnly &&
    !!editingSkill &&
    (editingSkill.kind === "workspace" ||
      editingSkill.kind === "package" ||
      Boolean(packageId));
  const isEdit = !!editingSkill && localEditMode && !readOnly;

  const handleSelectFilePath = useCallback(
    (path: string) => {
      if (isEdit && !isSkillManifestPath(path)) {
        message.warning(t("skills.finishEditBeforeSwitchFile"));
        return;
      }
      setSelectedFilePath(path);
    },
    [isEdit, t],
  );

  const viewingSkillMd =
    !selectedFilePath || isSkillManifestPath(selectedFilePath);

  const fieldsEditable = !readOnly && (isCreate || isEdit);

  useEffect(() => {
    if (!open) {
      setLocalEditMode(false);
      setViewTab("preview");
      setEditorTab("form");
      setSelectedFilePath(null);
      setSiblingContent("");
      setSiblingViewTab("preview");
      return;
    }
    setLocalEditMode(false);
    setViewTab("preview");
    setEditorTab("form");
    setSiblingViewTab("preview");
    setPresentationLocale(i18n.language?.startsWith("zh") ? "zh" : "en");
    if (editingSkill) {
      setSelectedFilePath(skillManifestPath(editingSkill));
      const parsed = parseSkillFormFromDetail(editingSkill);
      form.setFieldsValue({
        ...parsed,
        source:
          editingSkill.kind === "builtin"
            ? t("skills.kindBuiltin")
            : editingSkill.kind === "package" || packageId
            ? t("skills.kindPackage")
            : t("skills.kindWorkspace"),
      });
      return;
    }
    setSelectedFilePath(null);
    form.setFieldsValue({
      name: "",
      description: "",
      emoji: DEFAULT_SKILL_EMOJI,
      metadata: [],
      body: t("skills.newSkillBodyTemplate"),
      content: "",
    });
  }, [editingSkill, form, i18n.language, open, packageId, t]);

  const loadSiblingFile = useCallback(
    async (path: string) => {
      if (isSkillManifestPath(path)) return;
      setSiblingLoading(true);
      try {
        if (packageId && editingSkill) {
          const relative = packageSkillRelativePath(
            path,
            skillDirectoryPath(editingSkill),
          );
          const data = await request<{ content: string }>(
            `/skill-packages/${encodeURIComponent(
              packageId,
            )}/skills/${encodeURIComponent(
              editingSkill.slug,
            )}/file?path=${encodeURIComponent(relative)}`,
          );
          setSiblingContent(data.content ?? "");
          return;
        }
        if (!agentId) return;
        const data = await request<{ content: string }>(
          withFromWorkspace(
            `/agents/${agentId}/workspace/file?path=${encodeURIComponent(
              path,
            )}`,
          ),
        );
        setSiblingContent(data.content ?? "");
      } catch {
        setSiblingContent("");
      } finally {
        setSiblingLoading(false);
      }
    },
    [agentId, editingSkill, packageId],
  );

  useEffect(() => {
    if (!open || !selectedFilePath || viewingSkillMd || !filesReady) {
      return;
    }
    if (!agentId && !packageId) return;
    if (
      getMediaKind(selectedFilePath) ||
      getDocKind(selectedFilePath) ||
      getModelKind(selectedFilePath)
    ) {
      setSiblingContent("");
      setSiblingLoading(false);
      return;
    }
    void loadSiblingFile(selectedFilePath);
  }, [
    agentId,
    filesReady,
    loadSiblingFile,
    open,
    packageId,
    selectedFilePath,
    viewingSkillMd,
  ]);

  const resetToViewForm = () => {
    if (!editingSkill) return;
    const parsed = parseSkillFormFromDetail(editingSkill);
    form.setFieldsValue({
      ...parsed,
      source:
        editingSkill.kind === "builtin"
          ? t("skills.kindBuiltin")
          : editingSkill.kind === "package" || packageId
          ? t("skills.kindPackage")
          : t("skills.kindWorkspace"),
    });
    setLocalEditMode(false);
    setEditorTab("form");
    setViewTab("preview");
  };

  const syncFormToSource = () => {
    const values = form.getFieldsValue();
    form.setFieldValue("content", buildSkillMarkdown(values));
  };

  const handleEditorTabChange = (next: EditorTab) => {
    if (next === editorTab) return;
    if (next === "source") {
      syncFormToSource();
    } else {
      const content = String(form.getFieldValue("content") || "");
      if (!content.trim()) {
        message.warning(t("skills.sourceEmpty"));
        return;
      }
      applySourceToFormFields(form, content);
    }
    setEditorTab(next);
  };

  const handleSubmit = (values: SkillFormValues) => {
    if (!isCreate && !isEdit) return;
    if (editorTab === "source") {
      const content = String(values.content || "").trim();
      if (!content) {
        message.warning(t("skills.sourceEmpty"));
        return;
      }
      const { body } = splitMarkdownFrontmatter(content);
      const fm = splitMarkdownFrontmatter(content).raw ?? "";
      const name = yamlTopLevel(fm, "name") || values.name;
      // Edits keep the existing slug (updateSkill ignores the name), so only
      // creation needs the slug check - legacy skills with odd names stay editable.
      if (isCreate && !isValidSkillName(name)) {
        message.warning(t("skills.namePattern"));
        return;
      }
      onSubmit({
        ...values,
        name,
        description: yamlTopLevel(fm, "description") || values.description,
        body,
        content,
      });
      return;
    }
    onSubmit({
      ...values,
      content: buildSkillMarkdown(values),
    });
  };

  const drawerTitle = isCreate
    ? t("skills.createSkill")
    : localEditMode
    ? t("skills.editSkill")
    : t("skills.viewSkill");

  const skillAssistName = () => {
    const name = String(form.getFieldValue("name") ?? "").trim();
    const labelZh = String(form.getFieldValue("labelZh") ?? "").trim();
    const labelEn = String(form.getFieldValue("labelEn") ?? "").trim();
    return name || labelZh || labelEn;
  };

  const nameField = (
    <Form.Item
      name="name"
      label={t("skills.nameLabel")}
      rules={
        isCreate && editorTab === "form"
          ? [
              { required: true, message: t("skills.pleaseInputName") },
              {
                validator: (_: unknown, value: string) => {
                  // Empty is reported by the required rule above.
                  if (!String(value ?? "").trim()) return Promise.resolve();
                  return isValidSkillName(String(value))
                    ? Promise.resolve()
                    : Promise.reject(new Error(t("skills.namePattern")));
                },
              },
            ]
          : undefined
      }
    >
      <Input
        placeholder={t("skills.skillNamePlaceholder")}
        disabled={!isCreate}
      />
    </Form.Item>
  );

  const descriptionField = (
    <>
      <Form.Item
        name="description"
        label={t("skills.skillDescription")}
        className={fieldsEditable ? TEXT_ASSIST_FIELD_CLASS : undefined}
        rules={
          fieldsEditable && editorTab === "form"
            ? [{ required: true, message: t("skills.pleaseInputDescription") }]
            : undefined
        }
      >
        <Input.TextArea
          placeholder={t("skills.descriptionPlaceholder")}
          autoSize={{ minRows: 2, maxRows: fieldsEditable ? 4 : 6 }}
          disabled={!fieldsEditable}
        />
      </Form.Item>
      {fieldsEditable ? (
        <TextAssistBar
          kind="skill.description"
          getName={skillAssistName}
          getText={() => String(form.getFieldValue("description") ?? "")}
          onApply={(text) => form.setFieldsValue({ description: text })}
        />
      ) : null}
    </>
  );

  const presentationFields = (
    <div className="mb-4 flex flex-col gap-1 rounded-[12px] border border-border/80 bg-muted/30 px-4 py-3.5">
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[13px] font-semibold text-foreground">
            {t("skills.presentationSection")}
          </span>
          <span className="text-xs leading-[1.45] text-muted-foreground">
            {t("skills.presentationHint")}
          </span>
        </div>
        <Segmented
          size="small"
          value={presentationLocale}
          onChange={(value) => setPresentationLocale(value as "zh" | "en")}
          options={[
            { value: "zh", label: t("skills.presentationTabZh") },
            { value: "en", label: t("skills.presentationTabEn") },
          ]}
        />
      </div>
      <div className={presentationLocale === "zh" ? undefined : "hidden"}>
        <Form.Item
          name="labelZh"
          label={t("skills.presentationDisplayName")}
          className={fieldsEditable ? TEXT_ASSIST_FIELD_CLASS : undefined}
        >
          <Input
            placeholder={t("skills.displayNameZhPlaceholder")}
            disabled={!fieldsEditable}
          />
        </Form.Item>
        {fieldsEditable ? (
          <TextAssistBar
            kind="skill.label_zh"
            getName={skillAssistName}
            getText={() => String(form.getFieldValue("labelZh") ?? "")}
            onApply={(text) => form.setFieldsValue({ labelZh: text })}
          />
        ) : null}
        <Form.Item
          name="summaryZh"
          label={t("skills.presentationSummary")}
          className={fieldsEditable ? TEXT_ASSIST_FIELD_CLASS : undefined}
        >
          <Input.TextArea
            placeholder={t("skills.displaySummaryZhPlaceholder")}
            autoSize={{ minRows: 2, maxRows: 3 }}
            disabled={!fieldsEditable}
          />
        </Form.Item>
        {fieldsEditable ? (
          <TextAssistBar
            kind="skill.summary_zh"
            getName={skillAssistName}
            getText={() => String(form.getFieldValue("summaryZh") ?? "")}
            onApply={(text) => form.setFieldsValue({ summaryZh: text })}
          />
        ) : null}
      </div>
      <div className={presentationLocale === "en" ? undefined : "hidden"}>
        <Form.Item
          name="labelEn"
          label={t("skills.presentationDisplayName")}
          className={fieldsEditable ? TEXT_ASSIST_FIELD_CLASS : undefined}
        >
          <Input
            placeholder={t("skills.displayNameEnPlaceholder")}
            disabled={!fieldsEditable}
          />
        </Form.Item>
        {fieldsEditable ? (
          <TextAssistBar
            kind="skill.label_en"
            getName={skillAssistName}
            getText={() => String(form.getFieldValue("labelEn") ?? "")}
            onApply={(text) => form.setFieldsValue({ labelEn: text })}
          />
        ) : null}
        <Form.Item
          name="summaryEn"
          label={t("skills.presentationSummary")}
          className={fieldsEditable ? TEXT_ASSIST_FIELD_CLASS : undefined}
        >
          <Input.TextArea
            placeholder={t("skills.displaySummaryEnPlaceholder")}
            autoSize={{ minRows: 2, maxRows: 3 }}
            disabled={!fieldsEditable}
          />
        </Form.Item>
        {fieldsEditable ? (
          <TextAssistBar
            kind="skill.summary_en"
            getName={skillAssistName}
            getText={() => String(form.getFieldValue("summaryEn") ?? "")}
            onApply={(text) => form.setFieldsValue({ summaryEn: text })}
          />
        ) : null}
      </div>
    </div>
  );

  const emojiField = (
    <Form.Item
      name="emoji"
      label={t("skills.emojiLabel")}
      extra={fieldsEditable ? t("skills.emojiHint") : undefined}
    >
      {fieldsEditable ? (
        <EmojiPicker fallback={DEFAULT_SKILL_EMOJI} />
      ) : (
        <Input disabled />
      )}
    </Form.Item>
  );

  const metadataFields = (
    <div className="mb-1 min-w-0">
      <Form.List name="metadata">
        {(fields, { add, remove }) => (
          <>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-foreground">
                {t("skills.metadataLabel")}
              </span>
              {fieldsEditable ? (
                <Button
                  type="dashed"
                  size="small"
                  icon={<Plus size={14} />}
                  onClick={() => add({ key: "", value: "" })}
                >
                  {t("skills.addMetadata")}
                </Button>
              ) : null}
            </div>
            {fields.map((field) => (
              <div
                className="mb-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_32px] items-center gap-2 last:mb-0"
                key={field.key}
              >
                <Form.Item name={[field.name, "key"]}>
                  <Input
                    placeholder={t("skills.metadataKey")}
                    disabled={!fieldsEditable}
                  />
                </Form.Item>
                <Form.Item name={[field.name, "value"]}>
                  <Input
                    placeholder={t("skills.metadataValue")}
                    disabled={!fieldsEditable}
                  />
                </Form.Item>
                {fieldsEditable ? (
                  <Button
                    type="text"
                    danger
                    icon={<MinusCircle size={14} />}
                    onClick={() => remove(field.name)}
                    aria-label={t("common.delete")}
                  />
                ) : (
                  <span />
                )}
              </div>
            ))}
          </>
        )}
      </Form.List>
    </div>
  );

  const bodyEditBlock = (
    <div className={BODY_BLOCK_CLASS}>
      <div className={BODY_LABEL_CLASS}>
        <span className={BODY_REQUIRED_CLASS}>*</span>
        {t("skills.bodyLabel")}
      </div>
      <Form.Item
        name="body"
        noStyle
        rules={
          editorTab === "form"
            ? [{ required: true, message: t("skills.pleaseInputBody") }]
            : undefined
        }
      >
        <textarea
          className={BODY_TEXTAREA_CLASS}
          placeholder={t("skills.bodyPlaceholder")}
        />
      </Form.Item>
      <TextAssistBar
        kind="skill.body"
        getName={skillAssistName}
        getText={() => String(form.getFieldValue("body") ?? "")}
        onApply={(text) => form.setFieldsValue({ body: text })}
      />
    </div>
  );

  const sourceEditBlock = (
    <div className={BODY_BLOCK_CLASS}>
      <div className={BODY_LABEL_CLASS}>
        <span className={BODY_REQUIRED_CLASS}>*</span>
        {t("skills.fullSourceLabel")}
      </div>
      <Form.Item
        name="content"
        noStyle
        rules={
          editorTab === "source"
            ? [{ required: true, message: t("skills.sourceEmpty") }]
            : undefined
        }
      >
        <textarea
          className={BODY_TEXTAREA_CLASS}
          placeholder={t("skills.fullSourcePlaceholder")}
          spellCheck={false}
        />
      </Form.Item>
    </div>
  );

  /** Preview must never dump YAML frontmatter as markdown. */
  const previewMarkdown =
    editingSkill?.body ||
    (editingSkill?.raw ? splitMarkdownFrontmatter(editingSkill.raw).body : "");

  const viewContentBlock = (
    <div className={CONTENT_VIEW_BLOCK_CLASS}>
      <div className={CONTENT_VIEW_HEADER_CLASS}>
        <span className={CONTENT_VIEW_LABEL_CLASS}>
          {t("skills.bodyLabel")}
        </span>
        <Segmented
          size="small"
          value={viewTab}
          onChange={(value) => setViewTab(value as ViewTab)}
          options={[
            { value: "preview", label: t("skills.viewPreview") },
            { value: "source", label: t("skills.viewSource") },
          ]}
        />
      </div>
      {viewTab === "preview" ? (
        <div className="min-h-[200px] overflow-y-auto rounded-[10px] border border-border/80 bg-muted/35 p-4">
          {previewMarkdown ? (
            <Markdown content={previewMarkdown} />
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </div>
      ) : (
        <pre className='m-0 min-h-[200px] max-h-[min(480px,50vh)] overflow-y-auto rounded-[10px] border border-border/80 bg-muted/35 p-4 [font-family:"SF_Mono","Menlo","Consolas",monospace] text-[13px] leading-[1.6] break-words whitespace-pre-wrap'>
          {editingSkill?.raw || "—"}
        </pre>
      )}
    </div>
  );

  const editorModeToggle = (
    <div className="flex shrink-0 justify-end">
      <Segmented
        size="small"
        value={editorTab}
        onChange={(value) => handleEditorTabChange(value as EditorTab)}
        options={[
          { value: "form", label: t("skills.editorForm") },
          { value: "source", label: t("skills.editorSource") },
        ]}
      />
    </div>
  );

  const siblingFileName =
    selectedFilePath?.split("/").filter(Boolean).pop() ?? "";
  const siblingUsesRichPreview = Boolean(
    selectedFilePath &&
      (getMediaKind(selectedFilePath) ||
        getDocKind(selectedFilePath) ||
        getModelKind(selectedFilePath)),
  );
  const packageSiblingFetchUrl =
    packageId && editingSkill && selectedFilePath
      ? `/skill-packages/${encodeURIComponent(
          packageId,
        )}/skills/${encodeURIComponent(
          editingSkill.slug,
        )}/download?path=${encodeURIComponent(
          packageSkillRelativePath(
            selectedFilePath,
            skillDirectoryPath(editingSkill),
          ),
        )}`
      : undefined;

  const siblingFileBlock = (
    <div className={CONTENT_VIEW_BLOCK_CLASS}>
      <div className={CONTENT_VIEW_HEADER_CLASS}>
        <span className={CONTENT_VIEW_LABEL_CLASS}>{siblingFileName}</span>
        {!siblingUsesRichPreview ? (
          <Segmented
            size="small"
            value={siblingViewTab}
            onChange={(value) => setSiblingViewTab(value as ViewTab)}
            options={[
              { value: "preview", label: t("skills.viewPreview") },
              { value: "source", label: t("skills.viewSource") },
            ]}
          />
        ) : null}
      </div>
      {!filesReady ? (
        <div className={SIBLING_EMPTY_CLASS}>
          {t("skills.fileTreeAgentNotReady")}
        </div>
      ) : selectedFilePath && (agentId || packageId) ? (
        <div className="min-h-[200px] flex-1 overflow-auto">
          <FileViewer
            agentId={agentId ?? undefined}
            path={selectedFilePath}
            fromWorkspace={!packageId}
            fetchUrl={packageSiblingFetchUrl}
            editMode={false}
            value={siblingContent}
            onChange={() => {}}
            fileLoading={siblingLoading}
            previewMode={siblingViewTab === "preview"}
          />
        </div>
      ) : (
        <div className={SIBLING_EMPTY_CLASS}>—</div>
      )}
    </div>
  );

  const mainPanel = (
    <Form
      form={form}
      layout="vertical"
      className={
        isCreate || isEdit
          ? "h-full min-h-0 overflow-hidden"
          : "flex h-full min-h-0 flex-col overflow-hidden"
      }
      onFinish={handleSubmit}
    >
      {viewingSkillMd ? (
        isCreate || isEdit ? (
          <div className="flex h-full min-h-0 flex-col gap-4 overflow-x-hidden overflow-y-auto p-6">
            {editorModeToggle}
            {editorTab === "form" ? (
              <>
                <div className="min-w-0 shrink-0">
                  {nameField}
                  {descriptionField}
                  {presentationFields}
                  {emojiField}
                  {metadataFields}
                </div>
                {bodyEditBlock}
              </>
            ) : (
              sourceEditBlock
            )}
          </div>
        ) : (
          <div className={VIEW_SCROLL_CLASS}>
            {nameField}
            {descriptionField}
            {presentationFields}
            {emojiField}
            <Form.Item name="source" label={t("skills.sourceLabel")}>
              <Input disabled />
            </Form.Item>
            <Form.Item name="path" label={t("skills.pathLabel")}>
              <Input disabled />
            </Form.Item>
            {viewContentBlock}
          </div>
        )
      ) : (
        <div className={VIEW_SCROLL_CLASS}>{siblingFileBlock}</div>
      )}
    </Form>
  );

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        keepMounted
        className="sm:max-w-none"
        style={{
          width:
            showFileTree && !fileTreeCollapsed
              ? "min(1060px, 95vw)"
              : "min(860px, 92vw)",
          maxWidth: "100vw",
        }}
      >
        <SheetHeader className="shrink-0 border-b border-border px-6 py-3.5 pr-12">
          <SheetTitle className="min-w-0 truncate text-[15px] leading-snug font-semibold">
            {drawerTitle}
          </SheetTitle>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-0 text-sm">
          <div className="grid h-full min-h-0 grid-rows-[minmax(0,1fr)_auto]">
            <div
              className={
                showFileTree
                  ? "flex min-h-0 overflow-hidden"
                  : "flex min-h-0 flex-col overflow-hidden"
              }
            >
              {showFileTree && skillRoot && !fileTreeCollapsed ? (
                <SkillFileTree
                  source={
                    packageId && editingSkill
                      ? {
                          type: "package",
                          packageId,
                          slug: editingSkill.slug,
                          skillRoot,
                        }
                      : {
                          type: "workspace",
                          agentId: agentId ?? "",
                          skillRoot,
                          workspaceReady,
                        }
                  }
                  selectedPath={selectedFilePath}
                  onSelectPath={handleSelectFilePath}
                  onCollapse={toggleFileTreeCollapsed}
                  selectionDisabled={isEdit}
                />
              ) : null}
              <div
                className={cn(
                  "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
                  showFileTree && fileTreeCollapsed && "pl-[52px]",
                )}
              >
                {showFileTree && fileTreeCollapsed ? (
                  <Tooltip title={t("skills.fileTreeShow")}>
                    <button
                      type="button"
                      className="absolute top-4 left-3 z-[1] inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-background p-0 text-muted-foreground shadow-sm transition-[background-color,color,border-color] duration-150 ease-in-out hover:border-border hover:bg-accent hover:text-foreground"
                      onClick={toggleFileTreeCollapsed}
                      aria-label={t("skills.fileTreeShow")}
                    >
                      <PanelLeftOpen size={16} strokeWidth={1.8} />
                    </button>
                  </Tooltip>
                ) : null}
                {mainPanel}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-border bg-card px-6 py-3">
              {isCreate ? (
                <>
                  <Button onClick={onClose}>{t("common.cancel")}</Button>
                  <Button type="primary" onClick={() => form.submit()}>
                    {t("common.create")}
                  </Button>
                </>
              ) : isEdit ? (
                <>
                  <Button onClick={resetToViewForm}>
                    {t("common.cancel")}
                  </Button>
                  <Button type="primary" onClick={() => form.submit()}>
                    {t("skills.saveSkill")}
                  </Button>
                </>
              ) : (
                <>
                  <Button onClick={onClose}>{t("common.close")}</Button>
                  {canEditSkill && viewingSkillMd ? (
                    <>
                      {onPushToPackage && editingSkill.kind === "workspace" ? (
                        <Button
                          icon={<Upload size={14} />}
                          onClick={() => onPushToPackage(editingSkill)}
                        >
                          {t("skills.pushToSkillPackage")}
                        </Button>
                      ) : null}
                      <Button
                        type="primary"
                        onClick={() => {
                          if (editingSkill) {
                            setSelectedFilePath(
                              skillManifestPath(editingSkill),
                            );
                          }
                          setEditorTab("form");
                          setLocalEditMode(true);
                        }}
                      >
                        {t("skills.editSkill")}
                      </Button>
                    </>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
