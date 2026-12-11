/**
 * Admin storage and sandbox page — /admin/storage
 *
 * Tab A, my storage: configured storage backends in a card grid.
 * Tab B, supported types: preset backend type cards; click to configure.
 *
 * Mirrors the Experts page two-tab pattern.
 */
import { useCallback, useMemo, useState } from "react";
import { Spin, Tabs, Tooltip } from "antd";
import { HardDrive, LayoutGrid, Plus, RefreshCw } from "lucide-react";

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
import styles from "./storage.module.less";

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

  const handleAddCustomSandbox = useCallback(() => {
    setPresetKind("e2b_compat");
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
        <div className={styles.loadingState}>
          <Spin />
        </div>
      );
    }
    if (error) {
      return (
        <div className={styles.emptyState}>
          <HardDrive size={44} style={{ color: "var(--fn-text-tertiary)" }} />
          <div className={styles.emptyTitle}>{error}</div>
          <button
            className={styles.emptyAction}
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
          plain
          icon={<OctopEmptyMascot />}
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
          secondaryAction={{
            label: t("storage.addCustomSandbox"),
            onClick: handleAddCustomSandbox,
            type: "default",
            icon: <Plus size={14} />,
          }}
        />
      );
    }
    return (
      <>
        <div className={styles.gridToolbar}>
          <span className={styles.gridCount}>
            {t("storage.totalBackends", { count: backends.length })}
          </span>
          <div className={styles.toolbarActions}>
            <button
              type="button"
              className={styles.toolbarBtn}
              onClick={handleAddCustomSandbox}
            >
              {t("storage.addCustomSandbox")}
            </button>
            <button
              type="button"
              className={styles.toolbarBtn}
              onClick={() => setActiveTab("types")}
            >
              {t("storage.addFromTypes")}
            </button>
          </div>
        </div>
        <div className={styles.cardGrid}>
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
  }, [
    backends,
    loading,
    error,
    fetchAll,
    handleAddCustomSandbox,
    newBackendName,
    t,
  ]);

  // ── Tab: supported types ──────────────────────────────────────

  const typesContent = useMemo(
    () => (
      <>
        <div className={styles.gridToolbar}>
          <span className={styles.gridCount}>
            {t("storage.supportedTypeCount", {
              count: STORAGE_TYPE_DEFS.length,
            })}
          </span>
          <Tooltip title={t("common.refresh")}>
            <button
              type="button"
              className={styles.toolbarIconBtn}
              aria-label={t("common.refresh")}
              disabled={typeRefreshing}
              onClick={() => void refreshTypes()}
            >
              <RefreshCw
                size={14}
                className={typeRefreshing ? styles.spinning : undefined}
              />
            </button>
          </Tooltip>
        </div>
        <div className={styles.typeCardGrid}>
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
