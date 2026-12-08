import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@octop/ui";
import { Spin } from "@/ui";
import { message } from "@/utils/message";

import { useTranslation } from "react-i18next";
import { getSubagentCatalogItem } from "../../../api/modules/subagents";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { apiErrorMessage } from "../../../utils/apiError";
import { normalizeUiLocale } from "../../../utils/locale";
import { pickLocale } from "../../../utils/localizedText";

interface SubagentPreviewDrawerProps {
  slug: string | null;
  title: string;
  open: boolean;
  onClose: () => void;
  agentId?: string | null;
}

export default function SubagentPreviewDrawer({
  slug,
  title,
  open,
  onClose,
  agentId,
}: SubagentPreviewDrawerProps) {
  const { t, i18n } = useTranslation();
  const isMobile = useIsMobile();
  const lang = normalizeUiLocale(i18n.language);
  const [loading, setLoading] = useState(false);
  const [content, setContent] = useState("");

  useEffect(() => {
    if (!open || !slug) {
      setContent("");
      return;
    }
    let cancelled = false;
    setLoading(true);
    void getSubagentCatalogItem(slug, agentId)
      .then((detail) => {
        if (!cancelled) setContent(pickLocale(detail.content, lang));
      })
      .catch((err) => {
        if (!cancelled) {
          setContent("");
          message.error(apiErrorMessage(err, t("subagents.previewFailed")));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, slug, lang, t, agentId]);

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
        style={{ width: isMobile ? "100%" : 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {title}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
          {loading ? (
            <div className="flex justify-center p-10">
              <Spin />
            </div>
          ) : (
            <pre className="m-0 [font-family:inherit] text-[13px] leading-[1.6] break-words whitespace-pre-wrap text-foreground">
              {content || t("workspace.emptyFile")}
            </pre>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
