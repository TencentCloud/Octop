import { useEffect, useState } from "react";
import { Button, Form, Input, Segmented, Select } from "@/ui";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { Eye, Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";

import DocumentPreviewLoading from "../../components/DocumentPreviewLoading";
import Markdown from "../../components/Markdown";

// Re-export preview helpers so existing page imports keep working.
export {
  canDownloadKnowledgeOriginal,
  canPreviewKnowledgeDocument,
  canRichPreviewKnowledgeDocument,
  isEditableKnowledgeDocument,
  isKnowledgeMarkdownDocument,
  isRichPreviewFilename,
} from "../../utils/knowledgeDocPreview";

export type TextDocumentFormat = "md" | "txt";

export type TextDocumentEditorMode = "create" | "edit";

type MdViewMode = "edit" | "preview";

export interface TextDocumentEditorValues {
  name: string;
  format: TextDocumentFormat;
  content: string;
}

interface TextDocumentEditorModalProps {
  open: boolean;
  mode: TextDocumentEditorMode;
  loading?: boolean;
  saving?: boolean;
  initialName?: string;
  initialFormat?: TextDocumentFormat;
  initialContent?: string;
  onCancel: () => void;
  onSubmit: (values: TextDocumentEditorValues) => void | Promise<void>;
}

export default function TextDocumentEditorModal({
  open,
  mode,
  loading = false,
  saving = false,
  initialName = "",
  initialFormat = "md",
  initialContent = "",
  onCancel,
  onSubmit,
}: TextDocumentEditorModalProps) {
  const { t } = useTranslation();
  const [form] = Form.useForm<TextDocumentEditorValues>();
  const format = Form.useWatch("format", form) ?? initialFormat;
  const content = Form.useWatch("content", form) ?? "";
  const [mdView, setMdView] = useState<MdViewMode>("edit");

  useEffect(() => {
    if (!open) return;
    setMdView("edit");
    form.setFieldsValue({
      name: initialName,
      format: initialFormat,
      content: initialContent,
    });
  }, [open, initialName, initialFormat, initialContent, form]);

  useEffect(() => {
    if (format !== "md") setMdView("edit");
  }, [format]);

  const [submitting, setSubmitting] = useState(false);
  const busy = saving || submitting;

  const handleOk = async () => {
    try {
      const values = await form.validateFields();
      const name = String(values.name ?? initialName ?? "").trim();
      const format = values.format ?? initialFormat;
      const nextContent = values.content ?? "";

      // Edit mode: unchanged content → just close; skip API / reindex.
      if (mode === "edit" && nextContent === initialContent) {
        onCancel();
        return;
      }

      setSubmitting(true);
      await onSubmit({
        // Edit mode does not mount name/format fields, so validateFields() may
        // omit them — fall back to the props used to open the drawer.
        name,
        format,
        content: nextContent,
      });
    } catch (error) {
      // Ant Design validation rejects with `{ errorFields }`; keep those silent.
      // Real submit failures are handled inside `onSubmit` (toast) and must not
      // be mistaken for a no-op click.
      if (
        error &&
        typeof error === "object" &&
        "errorFields" in error &&
        Array.isArray((error as { errorFields?: unknown }).errorFields)
      ) {
        return;
      }
    } finally {
      setSubmitting(false);
    }
  };

  const drawerWidth = Math.min(
    880,
    typeof window !== "undefined" ? window.innerWidth - 16 : 880,
  );

  const title =
    mode === "create"
      ? t("knowledgeBases.createFile")
      : t("knowledgeBases.editDocument");

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onCancel();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: drawerWidth, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {title}
          </SheetTitle>
          {mode === "edit" && initialName ? (
            <span
              className="overflow-hidden font-mono text-xs font-normal text-ellipsis whitespace-nowrap text-muted-foreground"
              title={initialName}
            >
              {initialName}
            </span>
          ) : null}
        </SheetHeader>
        <div className="flex min-h-0 flex-1 overflow-hidden text-sm">
          {loading ? (
            <div className="flex min-h-0 flex-1 items-center justify-center">
              <DocumentPreviewLoading phase="file" />
            </div>
          ) : (
            <Form
              form={form}
              layout="vertical"
              requiredMark={false}
              className="flex h-full min-h-0 flex-1 flex-col"
              initialValues={{
                name: initialName,
                format: initialFormat,
                content: initialContent,
              }}
            >
              {mode === "create" ? (
                <div className="flex flex-none items-start gap-3 px-5 pt-4 pb-0 max-[768px]:flex-col max-[768px]:gap-0">
                  <Form.Item
                    name="name"
                    label={t("knowledgeBases.filename")}
                    rules={[
                      {
                        required: true,
                        message: t("knowledgeBases.filenameRequired"),
                      },
                    ]}
                    className="mb-3 min-w-0 flex-1"
                  >
                    <Input
                      size="large"
                      placeholder={t("knowledgeBases.filenamePlaceholder")}
                    />
                  </Form.Item>
                  <Form.Item
                    name="format"
                    label={t("knowledgeBases.fileFormat")}
                    rules={[{ required: true }]}
                    className="mb-3 flex-[0_0_200px] max-[768px]:w-full max-[768px]:flex-none"
                  >
                    <Select
                      size="large"
                      options={[
                        { value: "md", label: "Markdown (.md)" },
                        { value: "txt", label: "Text (.txt)" },
                      ]}
                    />
                  </Form.Item>
                </div>
              ) : null}

              <div className="mx-5 mt-0 mb-4 flex min-h-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-border bg-background max-[768px]:mx-3 max-[768px]:mt-0 max-[768px]:mb-3">
                <div className="flex flex-none items-center justify-between gap-3 border-b border-border bg-muted px-3.5 py-2.5">
                  <span className="text-[13px] font-medium text-muted-foreground">
                    {t("knowledgeBases.fileContent")}
                  </span>
                  {format === "md" ? (
                    <Segmented
                      size="small"
                      value={mdView}
                      onChange={(value) => setMdView(value as MdViewMode)}
                      options={[
                        {
                          value: "edit",
                          icon: <Pencil size={12} />,
                          label: t("common.edit"),
                        },
                        {
                          value: "preview",
                          icon: <Eye size={12} />,
                          label: t("common.preview"),
                        },
                      ]}
                    />
                  ) : null}
                </div>

                <div className="relative min-h-0 flex-1">
                  <div
                    className="absolute inset-0 [&[hidden]]:!hidden"
                    hidden={format === "md" && mdView === "preview"}
                  >
                    <Form.Item name="content" noStyle>
                      <Input.TextArea
                        className="!absolute !inset-0 !h-full !max-h-none !min-h-0 !w-full !resize-none !rounded-none !border-0 !bg-transparent !px-[18px] !py-4 font-mono text-[13.5px] leading-[1.65] !shadow-none hover:!border-0 hover:!shadow-none focus:!border-0 focus:!shadow-none"
                        placeholder={t("knowledgeBases.fileContentPlaceholder")}
                      />
                    </Form.Item>
                  </div>
                  {format === "md" && mdView === "preview" ? (
                    <div className="absolute inset-0 overflow-auto px-[22px] pt-[18px] pb-7">
                      {content.trim() ? (
                        <Markdown content={content} />
                      ) : (
                        <span className="block pt-2 text-[13px] text-muted-foreground">
                          {t("knowledgeBases.previewEmpty")}
                        </span>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            </Form>
          )}
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <Button onClick={onCancel} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button
            type="primary"
            loading={busy}
            disabled={loading}
            onClick={() => void handleOk()}
          >
            {t("common.save")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
