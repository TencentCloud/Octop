import type { CSSProperties, ReactNode } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@octop/ui";
import { Alert } from "@/ui";
import { useTranslation } from "react-i18next";
import { useIsMobile } from "../../../hooks/useIsMobile";

interface CatalogDrawerProps {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Desktop drawer width. Mobile is always full width. */
  width?: string;
  /** Mobile body padding (Subagents uses 0 for edge-to-edge). */
  mobileBodyPadding?: CSSProperties["padding"];
  /** When this is a Bridge shadow expert, show the remote-edit banner. */
  agentId?: string | null;
  /** Extra i18n key under ``chat.remoteExpert`` for surfaces that cannot fully tunnel. */
  remoteHintKey?: string;
}

/**
 * Shared Experts "catalog" Drawer chrome (skills / tools / memory / subagents / channels / MBTI).
 */
export default function CatalogDrawer({
  title,
  open,
  onClose,
  children,
  width = "min(1080px, 92vw)",
  mobileBodyPadding = "12px 14px 16px",
  agentId,
  remoteHintKey,
}: CatalogDrawerProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const remote = Boolean(agentId?.startsWith("bridge:"));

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
        style={{ width: isMobile ? "100%" : width, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {title}
          </SheetTitle>
        </SheetHeader>
        <div
          className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-4 text-sm"
          style={isMobile ? { padding: mobileBodyPadding } : undefined}
        >
          {remote ? (
            <Alert
              type="info"
              showIcon
              message={t("chat.remoteExpert.editBanner")}
              description={
                remoteHintKey
                  ? t(`chat.remoteExpert.${remoteHintKey}`)
                  : undefined
              }
              style={{ marginBottom: 12, flexShrink: 0 }}
            />
          ) : null}
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}
