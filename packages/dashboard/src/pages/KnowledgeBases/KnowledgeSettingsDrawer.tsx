import type { ReactNode } from "react";
import { Tabs } from "@/ui";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { useTranslation } from "react-i18next";

export function KnowledgeSettingsDrawer({
  open,
  onClose,
  title,
  width = 520,
  placement = "right",
  zIndex,
  footer,
  tab,
  onTabChange,
  advanced,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  width?: number | string;
  placement?: "left" | "right" | "top" | "bottom";
  zIndex?: number;
  footer?: ReactNode;
  tab: string;
  onTabChange: (tab: string) => void;
  advanced: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side={placement}
        className="sm:max-w-none"
        style={{
          width,
          maxWidth: "100vw",
          ...(zIndex != null ? { zIndex } : {}),
        }}
        backdropStyle={zIndex != null ? { zIndex } : undefined}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {title}
          </SheetTitle>
        </SheetHeader>
        <div
          className={
            footer
              ? "min-h-0 flex-1 overflow-y-auto px-4 text-sm"
              : "min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm"
          }
        >
          <Tabs
            activeKey={tab}
            onChange={onTabChange}
            items={[
              {
                key: "general",
                label: t("knowledgeBases.generalSettingsTab"),
                children,
              },
              {
                key: "advanced",
                label: t("knowledgeBases.advancedSettings"),
                children: advanced,
              },
            ]}
          />
        </div>
        {footer ? (
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            {footer}
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
