import { Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button, Modal } from "@octop/ui";
import { copyText } from "@/utils/copyText";
import { message as antMessage } from "@/utils/message";
import { formatAttachmentSize } from "../utils/attachmentRules";
import type { ChatAttachment } from "../hooks/sseHelpers";

interface PastedTextPreviewModalProps {
  attachment: ChatAttachment | null;
  open: boolean;
  onClose: () => void;
  onPasteAsText: (attachment: ChatAttachment) => void;
}

export function PastedTextPreviewModal({
  attachment,
  open,
  onClose,
  onPasteAsText,
}: PastedTextPreviewModalProps) {
  const { t } = useTranslation();
  const content = attachment?.pastedText ?? "";
  const lineCount = attachment?.lineCount ?? content.split(/\r?\n/).length;
  const sizeLabel = formatAttachmentSize(attachment?.size);

  const handleCopy = async () => {
    if (!content) return;
    const ok = await copyText(content);
    if (ok) antMessage.success(t("common.copied", "已复制"));
    else antMessage.error(t("common.copyFailed", "复制失败"));
  };

  return (
    <Modal
      open={open && Boolean(attachment)}
      onCancel={onClose}
      title={attachment?.filename || t("upload.pastedTextTitle", "粘贴的文本")}
      width={720}
      footer={
        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleCopy()}
            className="gap-1.5"
          >
            <Copy size={14} />
            {t("common.copy", "复制")}
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              {t("common.close", "关闭")}
            </Button>
            <Button
              type="button"
              size="sm"
              data-testid="paste-as-text-btn"
              onClick={() => {
                if (attachment) onPasteAsText(attachment);
                onClose();
              }}
            >
              {t("upload.pasteAsText", "作为文本粘贴")}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-2">
        <div className="text-xs text-muted-foreground">
          {t("upload.pastedTextMeta", "{{lines}} 行", { lines: lineCount })}
          {sizeLabel ? ` · ${sizeLabel}` : ""}
        </div>
        <pre className="max-h-[55vh] overflow-auto rounded-lg border border-border/60 bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground">
          {content}
        </pre>
      </div>
    </Modal>
  );
}
