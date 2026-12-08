import { Collapse, Button, Tooltip, theme } from "@/ui";

import { useTextOverflow } from "./useTextOverflow";

const PREVIEW_LABEL_TEXT_CLASS =
  "truncate text-[length:var(--ed-fs-body,14px)] font-medium";
const PREVIEW_LABEL_PATH_CLASS =
  "truncate font-['SF_Mono',Menlo,Consolas,monospace] text-[length:var(--ed-fs-aux,12px)] text-muted-foreground";

export interface ExpertPreviewFile {
  /** Stable key. */
  key: string;
  /** Primary label (localized meta label or display name). */
  label: string;
  /** Secondary monospace path/name. */
  path: string;
  /** File content shown in the preview body. */
  content: string;
}

function PreviewLabelText({
  text,
  className,
}: {
  text: string;
  className: string;
}) {
  const { ref, tooltip } = useTextOverflow<HTMLSpanElement>(text, className);

  return (
    <Tooltip title={tooltip} trigger={["hover", "focus"]}>
      <span ref={ref} className={className} tabIndex={tooltip ? 0 : undefined}>
        {text}
      </span>
    </Tooltip>
  );
}

/**
 * Inline file preview list shared by the create / managed / team drawers
 * (decision: keep inline previews, only compress nesting and unify font
 * sizes). One level of antd Collapse (size="small"); every row offers an
 * inline "edit" action via `onEdit`.
 */
export default function ExpertFilePreviewList({
  files,
  onEdit,
  editLabel,
  defaultActiveKeys,
}: {
  files: ExpertPreviewFile[];
  /** Called with the file key when the inline edit action is clicked. */
  onEdit?: (key: string) => void;
  /** Label for the edit action (e.g. t("experts.editFile")). */
  editLabel?: string;
  /** Keys expanded by default; defaults to all (single-level preview). */
  defaultActiveKeys?: string[];
}) {
  const { token } = theme.useToken();
  if (files.length === 0) return null;

  return (
    <Collapse
      className="[&_.octop-collapse-header-text]:min-w-0"
      size="small"
      defaultActiveKey={
        defaultActiveKeys ? defaultActiveKeys : files.map((file) => file.key)
      }
      items={files.map((file) => ({
        key: file.key,
        styles: {
          body: {
            paddingBlock: 6,
            // Small Collapse positions its leading arrow at paddingSM.
            paddingInlineStart: token.paddingSM,
            paddingInlineEnd: token.paddingXS,
          },
        },
        label: (
          <span className="inline-flex max-w-full min-w-0 items-baseline gap-2">
            <PreviewLabelText
              text={file.label}
              className={PREVIEW_LABEL_TEXT_CLASS}
            />
            <PreviewLabelText
              text={file.path}
              className={PREVIEW_LABEL_PATH_CLASS}
            />
          </span>
        ),
        extra: onEdit ? (
          <Button
            type="link"
            size="small"
            onClick={(event) => {
              event.stopPropagation();
              onEdit(file.key);
            }}
          >
            {editLabel}
          </Button>
        ) : undefined,
        children: (
          <pre className="m-0 max-h-[200px] overflow-y-auto text-[length:var(--ed-fs-aux,12px)] break-words whitespace-pre-wrap">
            {file.content}
          </pre>
        ),
      }))}
    />
  );
}
