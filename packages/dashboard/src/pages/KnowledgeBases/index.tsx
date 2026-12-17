import { useKnowledgeBasesPage } from "./useKnowledgeBasesPage";
import { KnowledgeBasesMinePanel } from "./KnowledgeBasesMinePanel";
import { KnowledgePreviewModal } from "./KnowledgePreviewModal";
import { KnowledgeDocumentDialogs } from "./KnowledgeDocumentDialogs";
import { KnowledgeBaseSheet } from "./KnowledgeBaseSheet";
import { KnowledgeFeatureSettings } from "./KnowledgeFeatureSettings";
import { Button, Spin, Tabs } from "@/ui";
import { Settings } from "lucide-react";
import { cn } from "@octop/ui";
import TabLabel from "../../components/TabLabel";
import PageShell from "../../layouts/PageShell";
import { CENTERED_CLASS, KnowledgeMemoryTab } from "./knowledgeBasesShared";
import "./knowledgeBases.css";

export default function KnowledgeBasesPage() {
  const kbPage = useKnowledgeBasesPage();
  const {
    baseView,
    canConfigureKb,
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
      subtitle={t("knowledgeBases.subtitle")}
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
            "md:**:data-[slot=tabs-content]:flex md:**:data-[slot=tabs-content]:flex-col md:**:data-[slot=tabs-content]:overflow-hidden md:[&_[data-slot=tabs-panel][data-state=active]]:flex md:[&_[data-slot=tabs-panel][data-state=active]]:h-full md:[&_[data-slot=tabs-panel][data-state=active]]:min-h-0 md:[&_[data-slot=tabs-panel][data-state=active]]:flex-auto md:[&_[data-slot=tabs-panel][data-state=active]]:flex-col md:[&_[data-slot=tabs-panel][data-state=active]]:overflow-hidden",
            inBase &&
              baseView === "graph" &&
              "**:data-[slot=tabs-content]:overflow-visible! [&_[data-slot=tabs-panel][data-state=active]]:overflow-visible!",
          )}
          activeKey={pageTab}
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
              children: <KnowledgeMemoryTab />,
            },
          ]}
        />
      )}
      <KnowledgePreviewModal kbPage={kbPage} />
      <KnowledgeDocumentDialogs kbPage={kbPage} />
      <KnowledgeBaseSheet kbPage={kbPage} />
      <KnowledgeFeatureSettings kbPage={kbPage} />
    </PageShell.FillTabs>
  );
}
