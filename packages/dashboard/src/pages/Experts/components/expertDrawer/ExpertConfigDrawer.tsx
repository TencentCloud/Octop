import type { AriaAttributes, ReactNode } from "react";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { Button } from "@/ui";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { expertDrawerWidth } from "./expertDrawerWidth";
import { ED_DRAWER_CLASS } from "./expertDrawerStyles";
import "../../experts.css";

interface ExpertConfigDrawerProps extends AriaAttributes {
  id?: string;
  title: string;
  summary?: string;
  keepMounted?: boolean;
  onCancel?: () => void;
  open: boolean;
  disabled?: boolean;
  applyDisabled?: boolean;
  onOpen: () => void;
  onClose: () => void;
  onApply?: () => void;
  formId?: string;
  children: ReactNode;
}

export default function ExpertConfigDrawer({
  id,
  title,
  summary,
  keepMounted = false,
  onCancel,
  open,
  disabled,
  applyDisabled,
  onOpen,
  onClose,
  onApply,
  formId,
  children,
  ...aria
}: ExpertConfigDrawerProps) {
  const { t } = useTranslation();

  return (
    <>
      <button
        {...aria}
        id={id}
        type="button"
        className="flex w-full cursor-pointer items-center justify-between gap-3 border-0 bg-transparent px-0 py-2 text-start text-muted-foreground hover:enabled:text-primary disabled:cursor-not-allowed disabled:opacity-50 [&>svg]:shrink-0"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={onOpen}
      >
        <span className="grid min-w-0 gap-0.5">
          <span className="text-[length:var(--ed-fs-body,14px)] font-semibold text-foreground">
            {title}
          </span>
          <span className="truncate text-[length:var(--ed-fs-aux,12px)]">
            {summary}
          </span>
        </span>
        <ChevronRight size={16} aria-hidden />
      </button>
      <Sheet
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) (onCancel ?? onClose)();
        }}
      >
        <SheetContent
          side="right"
          keepMounted={keepMounted}
          className={`${ED_DRAWER_CLASS} sm:max-w-none`}
          style={{ width: expertDrawerWidth, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {title}
            </SheetTitle>
          </SheetHeader>
          <div className="octop-drawer-body min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            <div className="px-6 pt-5 pb-6">{children}</div>
          </div>
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            {(!keepMounted || onCancel) && (
              <Button onClick={onCancel ?? onClose}>
                {t("common.cancel")}
              </Button>
            )}
            <Button
              type="primary"
              htmlType={formId ? "submit" : "button"}
              form={formId}
              onClick={onApply ?? (formId ? undefined : onClose)}
              disabled={applyDisabled}
            >
              {t("experts.configDone")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
