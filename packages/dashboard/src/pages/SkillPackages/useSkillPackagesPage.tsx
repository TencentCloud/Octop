import { useCallback, useEffect, useRef, useState } from "react";
import { Form, type MenuProps } from "@octop/ui";
import { message } from "@/utils/message";
import { Pencil, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { authApi, type OctopUser } from "@/api/modules/auth";
import { skillPackagesApi } from "@/api/modules/skillPackages";
import type {
  SkillPackage,
  SkillPackageDetail,
  SkillPackageSkillDetail,
} from "@/api/types/skillPackage";
import { useCardTableView } from "@/hooks/useCardTableView";
import { useHorizontalResize } from "@/hooks/useHorizontalResize";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useListPanelCollapsed } from "@/hooks/useListPanelCollapsed";
import {
  apiErrorMessage,
  isNotFoundApiError,
  parseApiError,
} from "@/utils/apiError";
import { type SkillFormValues } from "../Agent/Skills/components/SkillDrawer";
import { type ZipImportSummary } from "../Agent/Skills/components/SkillImportModal";
import type { ParsedZipSkill } from "../Agent/Skills/components/parseSkillZip";
import { showConfirmModal } from "@/utils/confirmModal";
import { saveBlobAsFile } from "@/utils/saveBlobAsFile";
import { userCan } from "@/utils/permissions";
import { createDetailRequestGate } from "@/utils/detailRequestGate";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";

export const EMPTY_LAYOUT_CLASS = "flex h-full min-h-0 flex-col overflow-auto";
export const CENTERED_CLASS =
  "flex h-full min-h-45 items-center justify-center";
export const RESIZE_HANDLE_CLASS =
  "absolute inset-0 z-1 cursor-col-resize after:absolute after:top-1/2 after:left-1/2 after:h-9 after:w-0.5 after:-translate-x-1/2 after:-translate-y-1/2 after:rounded-[2px] after:bg-(--border) after:opacity-55 after:transition-[opacity,background-color] after:duration-150 after:content-[''] hover:after:bg-(--muted-foreground) hover:after:opacity-100";
export const EDGE_TOGGLE_BASE_CLASS =
  "absolute top-1/2 z-3 inline-flex h-11 w-4.5 max-w-none -translate-y-1/2 cursor-pointer items-center justify-center rounded-[8px] border border-border bg-card p-0 text-muted-foreground shadow-[0_1px_4px_color-mix(in_srgb,var(--foreground)_8%,transparent)] transition-[left,transform,background-color,border-color,color] duration-200 ease-out hover:border-border hover:bg-muted hover:text-foreground";

export type PackageFormValues = {
  name: string;
  description?: string;
  icon_name?: string;
  icon_url?: string;
  shared?: boolean;
  copy_policy?: "snapshot" | "lock" | "deny";
  allow_download?: boolean;
  can_download?: boolean;
};

export const EMPTY_SKILL = "---\nname: \ndescription: \n---\n\n";
export const SKILL_URL_PREFIXES = [
  "https://skills.sh/",
  "https://clawhub.ai/",
  "https://skillsmp.com/",
  "https://github.com/",
];

export function canMutatePackage(
  item: Pick<SkillPackage, "created_by" | "can_write">,
  user: OctopUser | null,
): boolean {
  if (!userCan(user, "skill_packages")) return false;
  if (typeof item.can_write === "boolean") {
    return item.can_write;
  }
  return Boolean(
    user && (user.role === "admin" || item.created_by === String(user.id)),
  );
}

export function isPackageOwner(
  item: Pick<SkillPackage, "created_by">,
  user: OctopUser | null,
): boolean {
  return Boolean(user && item.created_by === String(user.id));
}

export function formatPackageCreator(
  item: Pick<
    SkillPackage,
    "creator_display_name" | "creator_username" | "created_by"
  >,
): string {
  const displayName = item.creator_display_name?.trim() || "";
  const username = item.creator_username?.trim() || "";
  return displayName || username || item.created_by;
}

export function useSkillPackagesPage() {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const { viewMode, setViewMode, showCardView } = useCardTableView("card");
  const [packages, setPackages] = useState<SkillPackage[]>([]);
  const [selected, setSelected] = useState<SkillPackageDetail | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<"list" | "detail">("list");
  const [user, setUser] = useState<OctopUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [packageDrawerOpen, setPackageDrawerOpen] = useState(false);
  const [packageVisibility, setPackageVisibility] =
    useState<ResourceVisibilityMode>("all");
  const [packageGroupIds, setPackageGroupIds] = useState<string[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [pageTab, setPageTab] = useState<"my" | "market">("my");
  const [importing, setImporting] = useState(false);
  const [editingPackageId, setEditingPackageId] = useState<string | null>(null);
  const [editingSkill, setEditingSkill] =
    useState<SkillPackageSkillDetail | null>(null);
  const [packageForm] = Form.useForm<PackageFormValues>();
  const [skillForm] = Form.useForm<SkillFormValues>();
  const iconName = Form.useWatch("icon_name", packageForm);
  const iconUrl = Form.useWatch("icon_url", packageForm);
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const detailRequestGate = useRef(createDetailRequestGate());
  const initialLoadDone = useRef(false);

  const {
    size: sidebarWidth,
    isResizing,
    onResizeStart,
  } = useHorizontalResize({
    min: 200,
    max: 480,
    defaultSize: 280,
    storageKey: "octop:skill-packages:sidebar-width",
  });
  const { collapsed: listPanelCollapsed, toggle: toggleListPanel } =
    useListPanelCollapsed("octop:skill-packages:list-collapsed");

  const loadPackages = useCallback(
    async (opts?: { silent?: boolean }) => {
      const silent = Boolean(opts?.silent || initialLoadDone.current);
      if (!silent) setLoading(true);
      try {
        const rows = await skillPackagesApi.list();
        setPackages(rows);
        setSelected((current) =>
          current && !rows.some((row) => row.id === current.id)
            ? null
            : current,
        );
        setSelectedId((currentId) =>
          currentId && !rows.some((row) => row.id === currentId)
            ? null
            : currentId,
        );
        initialLoadDone.current = true;
      } catch (error) {
        message.error(apiErrorMessage(error, t("skillPackages.loadFailed"), t));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [t],
  );

  const loadDetail = useCallback(
    async (packageId: string) => {
      const requestId = detailRequestGate.current.begin();
      setDetailLoading(true);
      try {
        const detail = await skillPackagesApi.get(packageId);
        if (detailRequestGate.current.isCurrent(requestId)) {
          setSelected(detail);
          setSelectedId(detail.id);
        }
      } catch (error) {
        if (!detailRequestGate.current.isCurrent(requestId)) {
          return;
        }
        if (isNotFoundApiError(error)) {
          setSelected(null);
          setSelectedId(null);
          return;
        }
        message.error(apiErrorMessage(error, t("skillPackages.loadFailed"), t));
      } finally {
        if (detailRequestGate.current.isCurrent(requestId)) {
          setDetailLoading(false);
        }
      }
    },
    [t],
  );

  useEffect(() => {
    void loadPackages();
    void authApi
      .me()
      .then(setUser)
      .catch(() => setUser(null));
  }, [loadPackages]);

  useEffect(() => {
    if (
      isMobile ||
      loading ||
      detailLoading ||
      selectedId ||
      packages.length === 0
    ) {
      return;
    }
    void loadDetail(packages[0].id);
  }, [isMobile, loading, detailLoading, selectedId, packages, loadDetail]);

  useEffect(() => {
    if (!isMobile) setMobilePane("list");
  }, [isMobile]);

  const canMutate = Boolean(selected && canMutatePackage(selected, user));

  const exportPackage = async () => {
    if (!selected || selected.skills.length === 0) return;
    try {
      const blob = await skillPackagesApi.exportPackage(selected.id);
      await saveBlobAsFile(blob, `${selected.name.trim() || selected.id}.zip`);
    } catch (error) {
      message.error(apiErrorMessage(error, t("skills.exportSkillFailed"), t));
    }
  };

  const selectPackage = (item: SkillPackage) => {
    if (item.id !== selectedId) {
      setSelectedId(item.id);
      void loadDetail(item.id);
    }
    if (isMobile) setMobilePane("detail");
  };

  const refreshSelected = async () => {
    if (!selectedId) {
      await loadPackages({ silent: true });
      return;
    }
    const packageId = selectedId;
    await Promise.all([loadDetail(packageId), loadPackages({ silent: true })]);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshSelected();
    } finally {
      setRefreshing(false);
    }
  };

  const openCreatePackage = () => {
    setEditingPackageId(null);
    setPendingAvatarFile(null);
    packageForm.setFieldsValue({
      name: "",
      description: "",
      icon_name: "package",
      icon_url: "",
      copy_policy: "snapshot",
      allow_download: true,
    });
    setPackageVisibility("owner");
    setPackageGroupIds([]);
    setPackageDrawerOpen(true);
  };

  const openEditPackage = (item: SkillPackage) => {
    setEditingPackageId(item.id);
    setPendingAvatarFile(null);
    packageForm.setFieldsValue({
      name: item.name,
      description: item.description,
      icon_name: item.icon_name,
      icon_url: item.icon_url,
      copy_policy: item.copy_policy ?? "snapshot",
      allow_download: item.allow_download !== false,
    });
    setPackageVisibility(
      !item.shared || item.visibility === "owner"
        ? "owner"
        : item.visibility === "groups"
          ? "groups"
          : "all",
    );
    setPackageGroupIds(
      item.shared && item.visibility === "groups" ? (item.group_ids ?? []) : [],
    );
    setPackageDrawerOpen(true);
  };

  const savePackage = async () => {
    const values = await packageForm.validateFields();
    if (packageVisibility === "groups" && packageGroupIds.length === 0) {
      message.error(t("resourceVisibility.needGroup"));
      return;
    }
    const payload = {
      ...values,
      // Blob previews are local-only; upload runs after create/update.
      icon_url: pendingAvatarFile
        ? ""
        : values.icon_url?.startsWith("blob:")
          ? ""
          : values.icon_url?.trim() || "",
      shared: packageVisibility !== "owner",
      visibility: packageVisibility,
      group_ids: packageVisibility === "groups" ? packageGroupIds : [],
    };
    try {
      let next = editingPackageId
        ? await skillPackagesApi.update(editingPackageId, payload)
        : await skillPackagesApi.create(payload);
      if (pendingAvatarFile) {
        try {
          const uploaded = await skillPackagesApi.uploadAvatar(
            next.id,
            pendingAvatarFile,
          );
          next = { ...next, icon_url: uploaded.icon_url };
        } catch {
          message.warning(t("skillPackages.avatarUploadLater"));
        }
      }
      setPackageDrawerOpen(false);
      setPendingAvatarFile(null);
      await loadPackages({ silent: true });
      setSelected(next);
      setSelectedId(next.id);
      if (isMobile) setMobilePane("detail");
      message.success(
        t(editingPackageId ? "skillPackages.updated" : "skillPackages.created"),
      );
    } catch (error) {
      message.error(apiErrorMessage(error, t("skillPackages.saveFailed"), t));
    }
  };

  const deletePackage = async (item: SkillPackage) => {
    const deletedId = item.id;
    const deletingSelected = deletedId === selectedId;
    if (deletingSelected) {
      detailRequestGate.current.begin();
      setSelected(null);
      setSelectedId(null);
      setDetailLoading(false);
    }
    try {
      await skillPackagesApi.delete(deletedId);
      const rows = await skillPackagesApi.list();
      setPackages(rows);
      initialLoadDone.current = true;
      if (deletingSelected) {
        if (isMobile) {
          setMobilePane("list");
        } else if (rows.length > 0) {
          await loadDetail(rows[0].id);
        }
      }
      message.success(t("skillPackages.deleted"));
    } catch (error) {
      message.error(apiErrorMessage(error, t("skillPackages.deleteFailed"), t));
    }
  };

  const confirmDeletePackage = (item: SkillPackage) => {
    showConfirmModal({
      title: t("skillPackages.deletePackageConfirm"),
      content: t("skillPackages.deletePackageMountedHint"),
      okText: t("common.delete"),
      cancelText: t("common.cancel"),
      okButtonProps: { danger: true },
      onOk: () => deletePackage(item),
    });
  };

  const packageMenuItems = (item: SkillPackage): MenuProps["items"] => [
    {
      key: "edit",
      icon: <Pencil size={14} />,
      label: t("common.edit"),
      onClick: ({ domEvent }) => {
        domEvent.stopPropagation();
        openEditPackage(item);
      },
    },
    {
      key: "delete",
      icon: <Trash2 size={14} />,
      label: t("common.delete"),
      danger: true,
      onClick: ({ domEvent }) => {
        domEvent.stopPropagation();
        confirmDeletePackage(item);
      },
    },
  ];

  const openCreateSkill = () => {
    setEditingSkill(null);
    skillForm.setFieldsValue({
      name: "",
      description: "",
      body: "",
      content: EMPTY_SKILL,
    });
    setDrawerOpen(true);
  };

  const openEditSkill = async (slug: string) => {
    if (!selected) return;
    try {
      const detail = await skillPackagesApi.getSkill(selected.id, slug);
      setEditingSkill(detail);
      skillForm.setFieldsValue({
        name: detail.slug,
        description: detail.description,
        body: detail.body,
        content: detail.raw,
      });
      setDrawerOpen(true);
    } catch (error) {
      message.error(apiErrorMessage(error, t("skillPackages.loadFailed"), t));
    }
  };

  const saveSkill = async (values: SkillFormValues) => {
    if (!selected) return;
    try {
      if (editingSkill) {
        await skillPackagesApi.updateSkill(selected.id, editingSkill.slug, {
          content: values.content,
        });
      } else {
        await skillPackagesApi.createSkill(selected.id, {
          name: values.name,
          content: values.content,
        });
      }
      setDrawerOpen(false);
      await refreshSelected();
      message.success(t("skillPackages.skillSaved"));
    } catch (error) {
      message.error(apiErrorMessage(error, t("skillPackages.saveFailed"), t));
    }
  };

  const deleteSkill = async (slug: string) => {
    if (!selected) return;
    try {
      await skillPackagesApi.deleteSkill(selected.id, slug);
      await refreshSelected();
      message.success(t("skillPackages.skillDeleted"));
    } catch (error) {
      message.error(apiErrorMessage(error, t("skillPackages.deleteFailed"), t));
    }
  };

  const confirmImport = async (
    bundleUrl: string,
    options?: { overwrite?: boolean },
  ): Promise<boolean> => {
    if (!selected || importing) return false;
    setImporting(true);
    try {
      await skillPackagesApi.importSkill(selected.id, {
        bundle_url: bundleUrl,
        overwrite: Boolean(options?.overwrite),
      });
      await refreshSelected();
      message.success(t("skills.importSuccess"));
      return true;
    } catch (error) {
      message.error(apiErrorMessage(error, t("skills.importFailed"), t));
      return false;
    } finally {
      setImporting(false);
    }
  };

  const confirmImportZip = async (
    skillsToImport: ParsedZipSkill[],
    options?: { overwrite?: boolean },
  ): Promise<ZipImportSummary | false> => {
    if (!selected || importing) return false;
    const overwrite = Boolean(options?.overwrite);
    let imported = 0;
    let skipped = 0;
    let failed = 0;
    setImporting(true);
    try {
      for (const skill of skillsToImport) {
        try {
          await skillPackagesApi.createSkill(selected.id, {
            name: skill.slug,
            files: skill.files.map((file) => ({
              path: file.path,
              content_base64: file.contentBase64,
            })),
            overwrite,
          });
          imported += 1;
        } catch (error) {
          const code = parseApiError(error)?.code;
          if (!overwrite && code === "SKILL_ALREADY_EXISTS") {
            skipped += 1;
            continue;
          }
          failed += 1;
        }
      }
      await refreshSelected();
      message.success(
        t("skills.zipImportSummary", { imported, skipped, failed }),
      );
      return { imported, skipped, failed };
    } finally {
      setImporting(false);
    }
  };

  return {
    t,
    isMobile,
    viewMode,
    setViewMode,
    showCardView,
    packages,
    setPackages,
    selected,
    setSelected,
    selectedId,
    setSelectedId,
    mobilePane,
    setMobilePane,
    user,
    setUser,
    loading,
    setLoading,
    detailLoading,
    setDetailLoading,
    refreshing,
    setRefreshing,
    packageDrawerOpen,
    setPackageDrawerOpen,
    packageVisibility,
    setPackageVisibility,
    packageGroupIds,
    setPackageGroupIds,
    drawerOpen,
    setDrawerOpen,
    importModalOpen,
    setImportModalOpen,
    hubOpen,
    setHubOpen,
    pageTab,
    setPageTab,
    importing,
    setImporting,
    editingPackageId,
    setEditingPackageId,
    editingSkill,
    setEditingSkill,
    packageForm,
    skillForm,
    iconName,
    iconUrl,
    pendingAvatarFile,
    setPendingAvatarFile,
    avatarBusy,
    setAvatarBusy,
    detailRequestGate,
    initialLoadDone,
    sidebarWidth,
    isResizing,
    onResizeStart,
    listPanelCollapsed,
    toggleListPanel,
    loadPackages,
    loadDetail,
    canManagePackages: userCan(user, "skill_packages"),
    canMutate,
    exportPackage,
    selectPackage,
    refreshSelected,
    handleRefresh,
    openCreatePackage,
    openEditPackage,
    savePackage,
    deletePackage,
    confirmDeletePackage,
    packageMenuItems,
    openCreateSkill,
    openEditSkill,
    saveSkill,
    deleteSkill,
    confirmImport,
    confirmImportZip,
  };
}

export type SkillPackagesPageModel = ReturnType<typeof useSkillPackagesPage>;
