import type { KnowledgeBasesPageModel } from "./useKnowledgeBasesPage";
import { KnowledgeBaseDetail } from "./KnowledgeBaseDetail";
import { KnowledgeBasesCatalog } from "./KnowledgeBasesCatalog";
import { Plus, Settings } from "lucide-react";
import StreamSetupGuide from "@/components/StreamSetupGuide/StreamSetupGuide";

export function KnowledgeBasesMinePanel({
  kbPage,
}: {
  kbPage: KnowledgeBasesPageModel;
}) {
  const {
    atBaseLimit,
    canConfigureKb,
    privateOnly,
    emptyLayoutClassName,
    inBase,
    openCreate,
    openSettings,
    setupMascot,
    showEmptyGuide,
    showEnableGuide,
    t,
  } = kbPage;
  return showEnableGuide ? (
    <div className={emptyLayoutClassName}>
      <StreamSetupGuide
        className="flex-1"
        wide
        plain
        icon={setupMascot}
        title={
          canConfigureKb
            ? t("knowledgeBases.enableGuideTitle")
            : t("knowledgeBases.unavailableTitle")
        }
        description={
          canConfigureKb
            ? t("knowledgeBases.enableGuideDesc")
            : t("knowledgeBases.unavailableDescriptionNonAdmin")
        }
        steps={
          canConfigureKb
            ? [
                {
                  label: t("knowledgeBases.enableGuideStepOpen"),
                  detail: t("knowledgeBases.enableGuideStepOpenDetail"),
                },
                {
                  label: t("knowledgeBases.enableGuideStepToggle"),
                  detail: t("knowledgeBases.enableGuideStepToggleDetail"),
                },
                {
                  label: t("knowledgeBases.enableGuideStepModel"),
                  detail: t("knowledgeBases.enableGuideStepModelDetail"),
                },
              ]
            : []
        }
        primaryAction={
          canConfigureKb
            ? {
                label: t("knowledgeBases.settingsTitle"),
                onClick: openSettings,
                icon: <Settings size={14} />,
              }
            : undefined
        }
      />
    </div>
  ) : showEmptyGuide ? (
    <div className={emptyLayoutClassName}>
      <StreamSetupGuide
        className="flex-1"
        wide
        plain
        icon={setupMascot}
        title={t("knowledgeBases.emptyGuideTitle")}
        description={t(
          privateOnly
            ? "knowledgeBases.privateSubtitle"
            : "knowledgeBases.emptyGuideDesc",
        )}
        steps={[
          {
            label: t("knowledgeBases.emptyGuideStepWhat"),
            detail: t("knowledgeBases.emptyGuideStepWhatDetail"),
          },
          {
            label: t("knowledgeBases.emptyGuideStepHow"),
            detail: t("knowledgeBases.emptyGuideStepHowDetail"),
          },
          ...(privateOnly
            ? []
            : [
                {
                  label: t("knowledgeBases.emptyGuideStepShare"),
                  detail: t("knowledgeBases.emptyGuideStepShareDetail"),
                },
              ]),
        ]}
        primaryAction={{
          label: t("knowledgeBases.create"),
          onClick: openCreate,
          icon: <Plus size={14} />,
          disabled: atBaseLimit,
        }}
      />
    </div>
  ) : inBase ? (
    <KnowledgeBaseDetail kbPage={kbPage} />
  ) : (
    <KnowledgeBasesCatalog kbPage={kbPage} />
  );
}
