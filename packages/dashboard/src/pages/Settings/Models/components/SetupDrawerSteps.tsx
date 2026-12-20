/**
 * Lightweight step cue for create-provider drawers (embedding / presets).
 */
import { Steps } from "@octop/ui";
import { useTranslation } from "react-i18next";

interface SetupDrawerStepsProps {
  /** 0 = credentials, 1 = models, 2 = ready to test/create */
  current: number;
}

export function SetupDrawerSteps({ current }: SetupDrawerStepsProps) {
  const { t } = useTranslation();
  return (
    <div className="mt-1 mb-5 rounded-md border border-border bg-muted px-3.5 py-3">
      <Steps
        size="small"
        current={Math.min(Math.max(current, 0), 2)}
        items={[
          { title: t("models.setupStepCredentials") },
          { title: t("models.setupStepModels") },
          { title: t("models.setupStepReady") },
        ]}
      />
    </div>
  );
}
