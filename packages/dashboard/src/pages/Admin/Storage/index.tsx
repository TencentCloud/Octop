/**
 * Admin storage and sandbox page — /admin/storage
 *
 * Tab A, my storage: configured storage backends in a card grid.
 * Tab B, supported types: preset backend type cards; click to configure.
 *
 * Mirrors the Experts page two-tab pattern.
 */
import { useCallback, useMemo, useState } from "react";
import { Spin, Tabs, Tooltip } from "@/ui";
import { HardDrive, LayoutGrid, RefreshCw } from "lucide-react";

import { useTranslation } from "react-i18next";
import PageShell from "../../../layouts/PageShell";
import { OctopEmptyMascot } from "../../../components/EmptyState";
import StreamSetupGuide from "../../../components/StreamSetupGuide/StreamSetupGuide";
import {
  useStorageBackends,
  STORAGE_TYPE_DEFS,
  type StorageTypeDef,
} from "./useStorageBackends";
import { StorageBackendCard } from "./StorageBackendCard";
import { StorageTypeCard } from "./StorageTypeCard";
import { StorageBackendDrawer } from "./StorageBackendModal";
import "./storage.css";

const GRID_TOOLBAR_CLASS = "flex items-center justify-between pt-1";
const GRID_COUNT_CLASS = "text-[13px] text-muted-foreground";

type TabKey = "my" | "types";

export default function AdminStoragePage() {
  const { t } = useTranslation();
  const { backends, loading, error, fetchAll } = useStorageBackends();

  const [activeTab, setActiveTab] = useState<TabKey>("my");
  const [newBackendName, setNewBackendName] = useState<string | null>(null);
  const [typeRefreshing, setTypeRefreshing] = useState(false);

  // Create modal state
  const [addOpen, setAddOpen] = useState(false);
  const [presetKind, setPresetKind] = useState<string | undefined>(undefined);

  const handleTypeCardClick = useCallback((typeDef: StorageTypeDef) => {
    setPresetKind(typeDef.kind);
    setAddOpen(true);
  }, []);

  const refreshTypes = useCallback(async () => {
    setTypeRefreshing(true);
    try {
      await fetchAll({ silent: true });
    } finally {
      setTypeRefreshing(false);
    }
  }, [fetchAll]);

  const handleCreated = async (name?: string) => {
    await fetchAll();
    setActiveTab("my");
    if (name) {
      setNewBackendName(name);
      setTimeout(() => setNewBackendName(null), 1000);
    }
  };

  // Set of configured kinds for the configured badge on type cards.
  const configuredKinds = useMemo(
    () => new Set(backends.map((b) => b.kind)),
    [backends],
  );

  // ── Tab: my storage ───────────────────────────────────────────

  const myStorageContent = useMemo(() => {
    if (loading) {
      return (
        <div className="flex items-center justify-center p-[60px]">
          <Spin />
        </div>
      );
    }
    if (error) {
      return (
        <div className="flex flex-col items-center justify-center gap-2.5 px-5 py-[60px] text-center text-muted-foreground">
          <HardDrive size={44} style={{ color: "var(--muted-foreground)" }} />
          <div className="mt-1 mr-0 mb-0 ml-0 text-[15px] font-semibold text-muted-foreground">
            {error}
          </div>
          <button
            className="mt-1 cursor-pointer rounded-md border-0 bg-primary px-5 py-[7px] text-[13px] font-medium text-white transition-opacity duration-150 hover:opacity-[0.88]"
            onClick={() => void fetchAll()}
          >
            {t("common.retry")}
          </button>
        </div>
      );
    }
    if (backends.length === 0) {
      return (
        <StreamSetupGuide
          wide
          icon={
            <OctopEmptyMascot
              size={120}
              className="block size-[120px] object-contain select-none [-webkit-user-drag:none]"
            />
          }
          title={t("storage.emptyGuideTitle")}
          description={t("storage.emptyGuideDesc")}
          steps={[
            {
              label: t("storage.emptyGuideStepWhat"),
              detail: t("storage.emptyGuideStepWhatDetail"),
            },
            {
              label: t("storage.emptyGuideStepHow"),
              detail: t("storage.emptyGuideStepHowDetail"),
            },
            {
              label: t("storage.emptyGuideStepUse"),
              detail: t("storage.emptyGuideStepUseDetail"),
            },
          ]}
          primaryAction={{
            label: t("storage.goToTypes"),
            onClick: () => setActiveTab("types"),
            icon: <LayoutGrid size={14} />,
          }}
        />
      );
    }
    return (
      <>
        <div className={GRID_TOOLBAR_CLASS}>
          <span className={GRID_COUNT_CLASS}>
            {t("storage.totalBackends", { count: backends.length })}
          </span>
          <button
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-primary bg-transparent px-3.5 py-1.5 text-[13px] font-medium text-primary transition-colors duration-150 hover:bg-primary/10"
            onClick={() => setActiveTab("types")}
          >
            {t("storage.addFromTypes")}
          </button>
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-x-3 gap-y-4 pt-2 pb-10 max-md:grid-cols-1 max-md:gap-3">
          {backends.map((b) => (
            <StorageBackendCard
              key={b.id}
              backend={b}
              onSaved={fetchAll}
              isNew={newBackendName === b.name}
            />
          ))}
        </div>
      </>
    );
  }, [backends, loading, error, fetchAll, newBackendName, t]);

  // ── Tab: supported types ──────────────────────────────────────

  const typesContent = useMemo(
    () => (
      <>
        <div className={GRID_TOOLBAR_CLASS}>
          <span className={GRID_COUNT_CLASS}>
            {t("storage.supportedTypeCount", {
              count: STORAGE_TYPE_DEFS.length,
            })}
          </span>
          <Tooltip title={t("common.refresh")}>
            <button
              type="button"
              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-[9px] border border-input bg-card p-0 text-muted-foreground shadow-[var(--shadow-surface)] transition-[color,background-color,border-color] duration-150 hover:not-disabled:border-[var(--border-strong)] hover:not-disabled:bg-[var(--chip)] hover:not-disabled:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
              aria-label={t("common.refresh")}
              disabled={typeRefreshing}
              onClick={() => void refreshTypes()}
            >
              <RefreshCw
                size={14}
                className={
                  typeRefreshing
                    ? "animate-[spin_0.9s_linear_infinite]"
                    : undefined
                }
              />
            </button>
          </Tooltip>
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-x-3 gap-y-4 pt-2 pb-10 [&>*]:min-w-0 max-[640px]:grid-cols-[minmax(0,1fr)] max-[640px]:gap-3">
          {STORAGE_TYPE_DEFS.map((typeDef) => (
            <StorageTypeCard
              key={typeDef.kind}
              typeDef={typeDef}
              isConfigured={configuredKinds.has(typeDef.kind)}
              onClick={handleTypeCardClick}
            />
          ))}
        </div>
      </>
    ),
    [configuredKinds, handleTypeCardClick, refreshTypes, t, typeRefreshing],
  );

  return (
    <PageShell.FillTabs
      title={t("storage.pageTitle")}
      subtitle={t("storage.pageSubtitle")}
    >
      <Tabs
        activeKey={activeTab}
        onChange={(k) => setActiveTab(k as TabKey)}
        items={[
          {
            key: "my",
            label: t("storage.myStorage"),
            children: myStorageContent,
          },
          {
            key: "types",
            label: t("storage.supportedTypes"),
            children: typesContent,
          },
        ]}
      />

      <StorageBackendDrawer
        open={addOpen}
        onClose={() => {
          setAddOpen(false);
          setPresetKind(undefined);
        }}
        onSaved={handleCreated}
        presetKind={presetKind}
      />
    </PageShell.FillTabs>
  );
}
