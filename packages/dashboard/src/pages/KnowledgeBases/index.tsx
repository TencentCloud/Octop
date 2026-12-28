import { lazy, Suspense } from "react";
import { useKnowledgeBasesPage } from "./useKnowledgeBasesPage";
import { KnowledgeBasesMinePanel } from "./KnowledgeBasesMinePanel";
import { KnowledgeDocumentDialogs } from "./KnowledgeDocumentDialogs";
import { KnowledgeBaseSheet } from "./KnowledgeBaseSheet";
import { KnowledgeFeatureSettings } from "./KnowledgeFeatureSettings";
import { Button, Spin, Tabs, cn } from "@octop/ui";
import { Settings } from "lucide-react";
import TabLabel from "@/components/TabLabel";
import PageShell from "@/layouts/PageShell";
import { CENTERED_CLASS, KnowledgeMemoryTab } from "./knowledgeBasesShared";

const KnowledgePreviewModal = lazy(() =>
  import("./KnowledgePreviewModal").then(({ KnowledgePreviewModal }) => ({
    default: KnowledgePreviewModal,
  })),
);

export default function KnowledgeBasesPage() {
  const kbPage = useKnowledgeBasesPage();
  const {
    baseView,
    canConfigureKb,
    canViewMemory,
    privateOnly,
    emptyLayoutClassName,
    inBase,
    loading,
    openSettings,
    pageTab,
    setPageTab,
    t,
  } = kbPage;
  return (
    <PageShell.FillTabs
      title={t("knowledgeBases.title")}
      subtitle={t(
        privateOnly
          ? "knowledgeBases.privateSubtitle"
          : "knowledgeBases.subtitle",
      )}
      actions={
        canConfigureKb ? (
          <Button icon={<Settings size={15} />} onClick={openSettings}>
            {t("knowledgeBases.settingsTitle")}
          </Button>
        ) : undefined
      }
    >
      {loading ? (
        <div className={emptyLayoutClassName}>
          <div className={CENTERED_CLASS}>
            <Spin />
          </div>
        </div>
      ) : (
        <Tabs
          className={cn(
            "md:**:data-[slot=tabs-content]:flex md:**:data-[slot=tabs-content]:flex-col md:**:data-[slot=tabs-content]:overflow-hidden md:[&_[data-slot=tabs-panel]:not([hidden])]:flex md:[&_[data-slot=tabs-panel]:not([hidden])]:h-full md:[&_[data-slot=tabs-panel]:not([hidden])]:min-h-0 md:[&_[data-slot=tabs-panel]:not([hidden])]:flex-1 md:[&_[data-slot=tabs-panel]:not([hidden])]:flex-col md:[&_[data-slot=tabs-panel]:not([hidden])]:overflow-hidden",
            inBase &&
              baseView === "graph" &&
              "**:data-[slot=tabs-content]:overflow-visible! [&_[data-slot=tabs-panel]:not([hidden])]:overflow-visible!",
          )}
          activeKey={canViewMemory ? pageTab : "mine"}
          onChange={(key) => setPageTab(key as "mine" | "memory")}
          items={[
            {
              key: "mine",
              label: <TabLabel>{t("knowledgeBases.myBases")}</TabLabel>,
              children: <KnowledgeBasesMinePanel kbPage={kbPage} />,
            },
            {
              key: "memory",
              label: <TabLabel>{t("knowledgeBases.myMemory")}</TabLabel>,
              children: pageTab === "memory" && (
                <Suspense
                  fallback={
                    <div className={CENTERED_CLASS}>
                      <Spin />
                    </div>
                  }
                >
                  <KnowledgeMemoryTab />
                </Suspense>
              ),
            },
          ].filter((tab) => canViewMemory || tab.key === "mine")}
        />
      )}
      {kbPage.previewOpen && (
        <Suspense fallback={<Spin />}>
          <KnowledgePreviewModal kbPage={kbPage} />
        </Suspense>
      )}
      <KnowledgeDocumentDialogs kbPage={kbPage} />
      <KnowledgeBaseSheet kbPage={kbPage} />
      <KnowledgeFeatureSettings kbPage={kbPage} />
    </PageShell.FillTabs>
  );
}
