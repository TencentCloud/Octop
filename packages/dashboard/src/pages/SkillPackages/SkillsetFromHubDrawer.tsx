import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@octop/ui";
import { useTranslation } from "react-i18next";

import type { SkillPackageDetail } from "../../api/types/skillPackage";
import { SkillPackageMarketPanel } from "./SkillPackageMarketPanel";

interface SkillsetFromHubDrawerProps {
  open: boolean;
  onClose: () => void;
  onCreated: (pkg: SkillPackageDetail) => void;
}

/** Legacy drawer shell — Skill Packages page now uses the market tab. */
export function SkillsetFromHubDrawer({
  open,
  onClose,
  onCreated,
}: SkillsetFromHubDrawerProps) {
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
        style={{ width: 720, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {t("skillPackages.fromSkillHub")}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
          {open ? (
            <SkillPackageMarketPanel
              onCreated={async (pkg) => {
                await onCreated(pkg);
                onClose();
              }}
            />
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
