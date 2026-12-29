import type { KnowledgeBasesPageModel } from "./useKnowledgeBasesPage";
import { KnowledgeBaseDetail } from "./KnowledgeBaseDetail";
import { KnowledgeBasesCatalog } from "./KnowledgeBasesCatalog";
import { DepsInstallButton } from "./KnowledgeFeatureSettings";
import { Plus, Settings } from "lucide-react";
import { Alert, Button } from "@octop/ui";
import StreamSetupGuide from "@/components/StreamSetupGuide/StreamSetupGuide";
import { userCan } from "@/utils/permissions";

function unavailableReason({
  capability,
  capabilityHealth: health,
  t,
}: KnowledgeBasesPageModel) {
  const model = capability?.selected_model;
  const provider = health?.provider_name || capability?.provider_id;
  switch (health?.code) {
    case "local_deps_missing":
      if (health.in_container) {
        // Use only the image tag from the server's English diagnostic.
        const image =
          health.full_image_hint.match(/[\w./:-]+-full\b/)?.[0] ??
          "ghcr.io/tencentcloud/octop:full";
        return t("knowledgeBases.health.docker", { image });
      }
      return t("knowledgeBases.health.localDeps");
    case "local_model_not_downloaded":
      return t("knowledgeBases.health.download", { model });
    case "remote_model_disabled":
      return t("knowledgeBases.health.modelDisabled", { model, provider });
    case "remote_provider_disabled":
      return t("knowledgeBases.health.providerDisabled", { provider });
    case "remote_provider_missing":
      return t("knowledgeBases.health.providerMissing");
    case "remote_model_missing":
      return t("knowledgeBases.health.modelMissing", { model, provider });
    case "model_unselected":
      return t("knowledgeBases.health.selectModel");
    default:
      return t("knowledgeBases.health.checkSettings");
  }
}

function UnavailableBanner({ kbPage }: { kbPage: KnowledgeBasesPageModel }) {
  const { canConfigureKb, capabilityHealth, navigate, openSettings, t, user } =
    kbPage;
  const manageModels =
    (capabilityHealth?.code === "remote_model_disabled" ||
      capabilityHealth?.code === "remote_provider_disabled") &&
    userCan(user, "providers");
  return (
    <Alert
      className="mb-3 shrink-0 wrap-anywhere max-sm:flex-col max-sm:[&>span]:hidden"
      type="warning"
      showIcon
      message={t("knowledgeBases.health.readOnly")}
      description={
        <span>
          {unavailableReason(kbPage)}
          {!manageModels && !canConfigureKb && (
            <> {t("knowledgeBases.health.contactAdmin")}</>
          )}
        </span>
      }
      action={
        manageModels ? (
          <Button size="small" onClick={() => navigate("/admin/models")}>
            {t("knowledgeBases.manageModels")}
          </Button>
        ) : canConfigureKb ? (
          <div className="flex flex-wrap gap-2">
            {capabilityHealth?.code === "local_deps_missing" &&
              !capabilityHealth.in_container && (
                <DepsInstallButton kbPage={kbPage} />
              )}
            <Button size="small" onClick={openSettings}>
              {t("knowledgeBases.settingsTitle")}
            </Button>
          </div>
        ) : undefined
      }
    />
  );
}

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
    showUnavailableBanner,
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
  ) : (
    <>
      {showUnavailableBanner && <UnavailableBanner kbPage={kbPage} />}
      {inBase ? (
        <KnowledgeBaseDetail kbPage={kbPage} />
      ) : (
        <KnowledgeBasesCatalog kbPage={kbPage} />
      )}
    </>
  );
}
