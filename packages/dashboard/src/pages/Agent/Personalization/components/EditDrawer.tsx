import { Button, Input, Switch, Spin } from "@/ui";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@octop/ui";
import { Copy, Eye, Pencil, Save, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import Markdown from "../../../../components/Markdown/LazyMarkdown";
import { stripFrontmatter } from "../../../../utils/markdown";
import type { FileEditorState } from "../hooks/useFileEditor";

const BANNER_CLASS =
  "mb-2 flex items-center gap-1.5 text-xs text-muted-foreground";

/** Actions the drawer needs — a subset of FileEditorActions with save simplified */
export interface DrawerActions {
  toggleMarkdown: (show?: boolean) => void;
  copyToClipboard: () => Promise<void>;
  setContent: (value: string) => void;
  reset: () => void;
  save: () => void;
}

interface EditDrawerProps {
  open: boolean;
  title: React.ReactNode;
  state: FileEditorState;
  actions: DrawerActions;
  readOnly?: boolean;
  onClose: () => void;
}

export default function EditDrawer({
  open,
  title,
  state,
  actions,
  readOnly = false,
  onClose,
}: EditDrawerProps) {
  const { t } = useTranslation();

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
        style={{ width: 560, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {title}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
          <div className="flex flex-col gap-3">
            {/* Toolbar */}
            <div className="flex items-center justify-between gap-2">
              <div>{t("common.content")}</div>
              <div className="flex items-center gap-2">
                {!readOnly && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">
                      {t("common.preview")}
                    </span>
                    <Switch
                      checked={state.showMarkdown}
                      onChange={(v) => actions.toggleMarkdown(v)}
                      size="small"
                    />
                  </div>
                )}
                <Button
                  icon={<Copy size={16} />}
                  type="text"
                  onClick={actions.copyToClipboard}
                  aria-label="Copy"
                />
              </div>
            </div>

            {/* Content area */}
            {state.loading ? (
              <div className="flex justify-center py-12">
                <Spin />
              </div>
            ) : readOnly ? (
              /* Read-only mode */
              <div>
                <div className={BANNER_CLASS}>
                  <Eye size={14} />
                  <span>{t("scenes.readOnlyHint")}</span>
                </div>
                <Markdown content={stripFrontmatter(state.content)} />
              </div>
            ) : state.showMarkdown ? (
              /* Markdown preview (click to edit) */
              <div
                className="cursor-pointer"
                onClick={() => actions.toggleMarkdown(false)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    actions.toggleMarkdown(false);
                  }
                }}
              >
                <div className={BANNER_CLASS}>
                  <Pencil size={14} />
                  <span>{t("personalization.clickToEditContent")}</span>
                </div>
                <Markdown content={stripFrontmatter(state.content)} />
              </div>
            ) : (
              /* Edit mode */
              <Input.TextArea
                value={state.content}
                onChange={(e) => actions.setContent(e.target.value)}
                className="font-mono text-[13px]"
                placeholder={t("common.contentPlaceholder")}
                autoSize={{ minRows: 20 }}
                autoFocus
              />
            )}

            {/* Bottom actions (only for editable mode) */}
            {!readOnly && (
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  onClick={actions.reset}
                  disabled={!state.hasChanges}
                  icon={<Undo2 size={14} />}
                >
                  {t("common.reset")}
                </Button>
                <Button
                  type="primary"
                  onClick={actions.save}
                  disabled={!state.hasChanges}
                  loading={state.saving}
                  icon={<Save size={14} />}
                >
                  {t("common.save")}
                </Button>
              </div>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
