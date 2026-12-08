import { Button } from "@/ui";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { OctopEmptyMascot } from "../../../components/EmptyState";

interface ModelConfigEmptyProps {
  canConfigure: boolean;
}

export default function ModelConfigEmpty({
  canConfigure,
}: ModelConfigEmptyProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-background px-5 py-8 animate-[octop-fade-in_0.35s_ease_both]">
      <div className="flex max-w-[520px] flex-col items-center gap-3 text-center">
        <div className="leading-none">
          <OctopEmptyMascot className="block size-[160px] object-contain select-none [-webkit-user-drag:none]" />
        </div>
        <h1 className="mt-2 mb-0 text-[22px] leading-[1.4] font-semibold text-foreground">
          {t("modelConfig.promptTitle")}
        </h1>
        <p className="mt-0 mb-2 text-[14px] leading-[1.6] text-muted-foreground">
          {canConfigure
            ? t("modelConfig.promptMessage")
            : t("modelConfig.promptMessageNoPermission")}
        </p>
        {canConfigure ? (
          <Button
            type="primary"
            size="large"
            onClick={() => navigate("/admin/models")}
          >
            {t("modelConfig.configureButton")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
