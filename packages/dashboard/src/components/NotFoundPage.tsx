import { Button } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { OctopEmptyMascot } from "./EmptyState";

/** Catch-all placeholder for dashboard paths that do not match any route. */
export default function NotFoundPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="flex max-w-105 flex-col items-center gap-2 text-center">
        <OctopEmptyMascot size={140} className="mx-auto my-0 block" />
        <h1 className="mt-2 mb-0 text-[22px] leading-[1.4] font-semibold text-foreground">
          {t("common.notFound")}
        </h1>
        <p className="mt-0 mb-2 text-sm leading-[1.6] text-foreground/80">
          {t("common.notFoundHint")}
        </p>
        <Button type="primary" onClick={() => navigate("/chat")}>
          {t("common.backToChat")}
        </Button>
      </div>
    </div>
  );
}
