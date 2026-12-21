import { Drawer } from "antd";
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
    <Drawer
      title={t("skillPackages.fromSkillHub")}
      open={open}
      onClose={onClose}
      width={720}
      styles={{ wrapper: { maxWidth: "100vw" } }}
      destroyOnHidden
    >
      {open ? (
        <SkillPackageMarketPanel
          onCreated={async (pkg) => {
            await onCreated(pkg);
            onClose();
          }}
        />
      ) : null}
    </Drawer>
  );
}
