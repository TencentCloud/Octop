import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  Radio,
  Button,
  Dropdown,
  Empty,
  Form,
  Input,
  Segmented,
  Spin,
  Switch,
  Tooltip,
  Typography,
  Tabs,
} from "@/ui";
import type { MenuProps } from "@/ui";
import { message } from "@/utils/message";

import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileDown,
  LayoutGrid,
  List as ListIcon,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Signpost,
  Store,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";

import { authApi, type OctopUser } from "../../api/modules/auth";
import { skillPackagesApi } from "../../api/modules/skillPackages";
import type {
  SkillPackage,
  SkillPackageDetail,
  SkillPackageSkillDetail,
} from "../../api/types/skillPackage";
import {
  isUploadedAvatarUrl,
  ResourceAvatarPicker,
  avatarPickerStyles,
  SKILL_PACKAGE_AVATAR_PRESETS,
} from "../../components/AvatarPicker";
import { CardSkeleton } from "../../components/Skeleton";
import { CopyableResourceId } from "../../components/CopyableResourceId";
import { OctopEmptyMascot } from "../../components/EmptyState";
import StreamSetupGuide from "../../components/StreamSetupGuide/StreamSetupGuide";
import { TextAssistBar } from "../../components/TextAssistBar";
import { useCardTableView } from "../../hooks/useCardTableView";
import { useHorizontalResize } from "../../hooks/useHorizontalResize";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useListPanelCollapsed } from "../../hooks/useListPanelCollapsed";
import PageShell from "../../layouts/PageShell";
import {
  apiErrorMessage,
  isNotFoundApiError,
  parseApiError,
} from "../../utils/apiError";
import {
  SkillDrawer,
  type SkillFormValues,
} from "../Agent/Skills/components/SkillDrawer";
import {
  SkillImportModal,
  type ZipImportSummary,
} from "../Agent/Skills/components/SkillImportModal";
import SkillHubTab from "../Agent/Skills/components/SkillHubTab";
import {
  CHANNEL_WIDTH_GRID_CLASS,
  GRID_COUNT_CLASS,
  GRID_TOOLBAR_CLASS,
  GRID_TOOLBAR_RIGHT_CLASS,
  SKILLS_LIST_AREA_CLASS,
  SPINNING_CLASS,
  TOOLBAR_BTN_CLASS,
  TOOLBAR_BTN_PRIMARY_CLASS,
  TOOLBAR_ICON_BTN_CLASS,
  VIEW_MODE_LABEL_CLASS,
} from "../Agent/Skills/skillStyles";
import type { ParsedZipSkill } from "../Agent/Skills/components/parseSkillZip";
import { showConfirmModal } from "../../utils/confirmModal";
import { saveBlobAsFile } from "../../utils/saveBlobAsFile";
import { createDetailRequestGate } from "../../utils/detailRequestGate";
import { PackageIcon } from "./PackageIcon";
import {
  ResourceVisibilityFields,
  ResourceVisibilityGate,
} from "../../components/ResourceVisibilityFields";
import {
  SharedAvatarMark,
  SharedResourceBadge,
} from "../../components/SharedResourceBadge";
import type { ResourceVisibilityMode } from "../../api/modules/userGroups";
import { PackageSkillCard } from "./PackageSkillCard";
import PackageSkillsTable from "./PackageSkillsTable";
import { SkillPackageMarketPanel } from "./SkillPackageMarketPanel";
import TabLabel from "../../components/TabLabel";

const EMPTY_LAYOUT_CLASS = "flex h-full min-h-0 flex-col overflow-auto";
const CENTERED_CLASS = "flex h-full min-h-[180px] items-center justify-center";
const RESIZE_HANDLE_CLASS =
  "absolute inset-0 z-[1] cursor-col-resize after:absolute after:top-1/2 after:left-1/2 after:h-9 after:w-0.5 after:-translate-x-1/2 after:-translate-y-1/2 after:rounded-[2px] after:bg-[var(--border)] after:opacity-55 after:transition-[opacity,background-color] after:duration-150 after:content-[''] hover:after:bg-[var(--muted-foreground)] hover:after:opacity-100";
const EDGE_TOGGLE_BASE_CLASS =
  "absolute top-1/2 z-[3] inline-flex h-11 w-[18px] -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg border border-border bg-card p-0 text-muted-foreground shadow-[0_1px_4px_color-mix(in_srgb,var(--foreground)_8%,transparent)] hover:border-border hover:bg-muted hover:text-foreground";

type PackageFormValues = {
  name: string;
  description?: string;
  icon_name?: string;
  icon_url?: string;
  shared?: boolean;
  copy_policy?: "snapshot" | "lock" | "deny";
  allow_download?: boolean;
  can_download?: boolean;
};

const EMPTY_SKILL = "---\nname: \ndescription: \n---\n\n";
const SKILL_URL_PREFIXES = [
  "https://skills.sh/",
  "https://clawhub.ai/",
  "https://skillsmp.com/",
  "https://github.com/",
];

function canMutatePackage(
  item: Pick<SkillPackage, "created_by" | "can_write">,
  user: OctopUser | null,
): boolean {
  if (typeof item.can_write === "boolean") {
    return item.can_write;
  }
  return Boolean(
    user && (user.role === "admin" || item.created_by === String(user.id)),
  );
}

function isPackageOwner(
  item: Pick<SkillPackage, "created_by">,
  user: OctopUser | null,
): boolean {
  return Boolean(user && item.created_by === String(user.id));
}

function formatPackageCreator(
  item: Pick<
    SkillPackage,
    "creator_display_name" | "creator_username" | "created_by"
  >,
): string {
  const displayName = item.creator_display_name?.trim() || "";
  const username = item.creator_username?.trim() || "";
  return displayName || username || item.created_by;
}

export default function SkillPackagesPage() {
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
      item.shared && item.visibility === "groups" ? item.group_ids ?? [] : [],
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

  const skills = selected?.skills ?? [];
  const skillsContent =
    detailLoading && !selected ? (
      <CardSkeleton count={6} />
    ) : skills.length === 0 ? (
      <StreamSetupGuide
        className="flex-1"
        wide
        plain
        icon={<OctopEmptyMascot />}
        title={t("skillPackages.emptySkillsTitle")}
        description={t("skillPackages.emptySkillsDesc")}
        steps={[
          {
            label: t("skillPackages.emptySkillsStepAdd"),
            detail: t("skillPackages.emptySkillsStepAddDetail"),
          },
          {
            label: t("skillPackages.emptySkillsStepMarket"),
            detail: t("skillPackages.emptySkillsStepMarketDetail"),
          },
          {
            label: t("skillPackages.emptySkillsStepMount"),
            detail: t("skillPackages.emptySkillsStepMountDetail"),
          },
        ]}
        primaryAction={
          canMutate
            ? {
                label: t("skillPackages.createSkill"),
                onClick: openCreateSkill,
                icon: <Plus size={14} />,
              }
            : undefined
        }
        secondaryAction={
          canMutate
            ? {
                label: t("skills.tencentSkillHub"),
                onClick: () => setHubOpen(true),
                icon: <Store size={14} />,
                type: "default",
              }
            : undefined
        }
      />
    ) : showCardView ? (
      <div className={CHANNEL_WIDTH_GRID_CLASS}>
        {skills.map((skill) => (
          <PackageSkillCard
            key={skill.slug}
            skill={skill}
            canMutate={canMutate}
            onClick={() => void openEditSkill(skill.slug)}
            onDelete={
              canMutate ? () => void deleteSkill(skill.slug) : undefined
            }
          />
        ))}
      </div>
    ) : (
      <PackageSkillsTable
        skills={skills}
        canMutate={canMutate}
        onView={(skill) => void openEditSkill(skill.slug)}
        onDelete={
          canMutate ? (skill) => void deleteSkill(skill.slug) : undefined
        }
      />
    );

  const showListPane = !isMobile || mobilePane === "list";
  const showDetailPane = !isMobile || mobilePane === "detail";
  const showListPanel = showListPane && (isMobile || !listPanelCollapsed);
  const showEmptyGuide = !loading && packages.length === 0;

  const myPackagesContent =
    loading && packages.length === 0 ? (
      <div className={EMPTY_LAYOUT_CLASS}>
        <div className={CENTERED_CLASS}>
          <Spin />
        </div>
      </div>
    ) : showEmptyGuide ? (
      <div className={EMPTY_LAYOUT_CLASS}>
        <StreamSetupGuide
          className="flex-1"
          wide
          plain
          icon={<OctopEmptyMascot />}
          title={t("skillPackages.emptyGuideTitle")}
          description={t("skillPackages.emptyGuideDesc")}
          steps={[
            {
              label: t("skillPackages.emptyGuideStepWhat"),
              detail: t("skillPackages.emptyGuideStepWhatDetail"),
            },
            {
              label: t("skillPackages.emptyGuideStepHow"),
              detail: t("skillPackages.emptyGuideStepHowDetail"),
            },
            {
              label: t("skillPackages.emptyGuideStepShare"),
              detail: t("skillPackages.emptyGuideStepShareDetail"),
            },
          ]}
          primaryAction={{
            label: t("skillPackages.createPackage"),
            onClick: openCreatePackage,
            icon: <Plus size={14} />,
          }}
          secondaryAction={{
            label: t("skillPackages.marketTab"),
            onClick: () => setPageTab("market"),
            type: "default",
          }}
        />
      </div>
    ) : (
      <div
        className={cn(
          "flex h-full min-h-0 flex-1 overflow-hidden rounded-[14px] border border-border bg-card shadow-[var(--shadow-surface)]",
          isResizing && "cursor-col-resize select-none",
          isMobile && "rounded-none border-none bg-transparent shadow-none",
        )}
        style={
          {
            "--skill-packages-sidebar-width": `${sidebarWidth}px`,
          } as CSSProperties
        }
      >
        {showListPanel ? (
          <aside
            className={cn(
              "flex min-h-0 flex-col gap-2.5",
              isMobile
                ? "w-full flex-1 bg-transparent p-0"
                : "w-[var(--skill-packages-sidebar-width,288px)] shrink-0 bg-muted/35 p-3.5",
            )}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 px-0.5">
              <span className="min-w-0 overflow-hidden text-[13px] font-semibold text-ellipsis whitespace-nowrap text-foreground">
                {t("skillPackages.title")}
              </span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {packages.length}
              </span>
            </div>
            <div className="flex shrink-0 gap-2 [&>:first-child]:flex-1">
              <Button
                type="primary"
                className="h-8 text-[13px]"
                icon={<Plus size={14} />}
                onClick={openCreatePackage}
              >
                {t("skillPackages.createPackage")}
              </Button>
            </div>
            {loading && packages.length === 0 ? (
              <div className={CENTERED_CLASS}>
                <Spin />
              </div>
            ) : packages.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("skillPackages.empty")}
              />
            ) : (
              <div
                className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-1 pb-2 [scrollbar-gutter:stable]"
                role="list"
              >
                {packages.map((item) => {
                  const isActive = item.id === selectedId;
                  return (
                    <div
                      key={item.id}
                      role="listitem"
                      tabIndex={0}
                      onClick={() => selectPackage(item)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          selectPackage(item);
                        }
                      }}
                      className={cn(
                        "group flex w-full box-border cursor-pointer flex-col rounded-[10px] border p-3 transition-[background-color,border-color,box-shadow] duration-150 ease-in-out focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                        isActive
                          ? "border-border bg-card shadow-[var(--shadow-surface)]"
                          : "border-transparent bg-transparent hover:border-border/60 hover:bg-card/70",
                      )}
                    >
                      <div className="flex min-w-0 items-start gap-2.5">
                        <SharedAvatarMark
                          shared={item.shared}
                          owned={isPackageOwner(item, user)}
                          ownerName={formatPackageCreator(item)}
                        >
                          <span className="relative inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-[9px] bg-muted/75 text-primary after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-black/[0.08] after:content-[''] dark:bg-white/[0.12] dark:after:border-white/[0.18] has-[[data-avatar-frame]]:!bg-transparent has-[[data-avatar-frame]]:after:hidden">
                            <PackageIcon
                              iconUrl={item.icon_url}
                              iconName={item.icon_name}
                              size={item.icon_url ? 32 : 18}
                              imageClassName={
                                item.icon_url
                                  ? "block size-full rounded-[inherit] object-cover"
                                  : undefined
                              }
                            />
                          </span>
                        </SharedAvatarMark>
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <Tooltip title={item.name} placement="topLeft">
                              <span className="min-w-0 flex-1 truncate text-[13px] leading-[1.35] font-semibold text-foreground">
                                {item.name}
                              </span>
                            </Tooltip>
                            <SharedResourceBadge
                              shared={item.shared && isPackageOwner(item, user)}
                              owned
                              ownerName={formatPackageCreator(item)}
                            />
                          </div>
                          <div
                            className="mt-0.5 flex min-w-0 items-center"
                            onClick={(event) => event.stopPropagation()}
                          >
                            <CopyableResourceId
                              inline
                              valueOnly
                              className="max-w-full rounded px-0 py-0 [font-family:ui-monospace,SFMono-Regular,Menlo,monospace] text-[11px] leading-[1.35] tracking-[0.01em] text-muted-foreground hover:bg-accent hover:text-foreground"
                              label={t("skillPackages.packageId")}
                              value={item.id}
                              copyTitle={t("skillPackages.copyPackageId")}
                            />
                          </div>
                        </div>
                        {canMutatePackage(item, user) ? (
                          <Dropdown
                            menu={{ items: packageMenuItems(item) }}
                            trigger={["click"]}
                            placement="bottomRight"
                          >
                            <button
                              type="button"
                              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground transition-[background-color,color] duration-150 ease-in-out hover:bg-accent hover:text-foreground"
                              aria-label={t("common.more")}
                              onClick={(event) => event.stopPropagation()}
                            >
                              <MoreHorizontal size={14} />
                            </button>
                          </Dropdown>
                        ) : null}
                      </div>
                      {item.description ? (
                        <Tooltip title={item.description} placement="topLeft">
                          <div className="mt-2 line-clamp-2 overflow-hidden text-xs leading-[1.5] break-words text-muted-foreground">
                            {item.description}
                          </div>
                        </Tooltip>
                      ) : null}
                      <div className="mt-2.5 flex min-w-0 items-center justify-between gap-2 border-t border-border/50 pt-2">
                        <span
                          className="min-w-0 flex-1 truncate text-[11px] leading-4 text-muted-foreground"
                          title={t("skillPackages.createdBy", {
                            name: formatPackageCreator(item),
                          })}
                        >
                          {t("skillPackages.createdBy", {
                            name: formatPackageCreator(item),
                          })}
                        </span>
                        <span className="inline-flex h-5 shrink-0 items-center rounded-md bg-secondary px-1.5 text-[11px] font-medium whitespace-nowrap text-secondary-foreground">
                          {t("skillPackages.skillCount", {
                            count: item.skill_count,
                          })}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
        ) : null}

        {!isMobile ? (
          <div
            data-split-divider=""
            className={cn(
              "relative z-[2] m-0 shrink-0 self-stretch bg-transparent",
              listPanelCollapsed ? "w-0" : "w-[9px] border-l border-border",
            )}
          >
            {!listPanelCollapsed ? (
              <div
                className={cn(
                  RESIZE_HANDLE_CLASS,
                  isResizing &&
                    "after:bg-[var(--muted-foreground)] after:opacity-100",
                )}
                role="separator"
                aria-orientation="vertical"
                aria-label={t("skillPackages.resizeSidebar")}
                onPointerDown={onResizeStart}
              />
            ) : null}
            <Tooltip
              title={
                listPanelCollapsed
                  ? t("skillPackages.expandListPanel")
                  : t("skillPackages.collapseListPanel")
              }
            >
              <button
                type="button"
                className={cn(
                  EDGE_TOGGLE_BASE_CLASS,
                  listPanelCollapsed
                    ? "left-2 translate-x-0"
                    : "left-1/2 -translate-x-1/2",
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  toggleListPanel();
                }}
                onMouseDown={(event) => event.stopPropagation()}
                aria-label={
                  listPanelCollapsed
                    ? t("skillPackages.expandListPanel")
                    : t("skillPackages.collapseListPanel")
                }
              >
                {listPanelCollapsed ? (
                  <ChevronRight size={14} strokeWidth={2} />
                ) : (
                  <ChevronLeft size={14} strokeWidth={2} />
                )}
              </button>
            </Tooltip>
          </div>
        ) : null}

        {showDetailPane ? (
          <section
            className={cn(
              "relative flex min-w-0 flex-1 flex-col overflow-hidden bg-card",
              isMobile
                ? "min-h-0 rounded-[14px] border border-border p-3"
                : listPanelCollapsed
                ? "pt-4 pr-5 pb-0 pl-8"
                : "pt-4 pr-5 pb-0 pl-6",
            )}
          >
            {detailLoading ? (
              <div className="pointer-events-none absolute inset-0 z-[2] flex items-start justify-center bg-[color-mix(in_srgb,var(--card)_72%,transparent)] pt-12">
                <Spin />
              </div>
            ) : null}
            {!selected && !detailLoading ? (
              <div className="flex h-full min-h-0 flex-1 flex-col overflow-auto">
                <StreamSetupGuide
                  className="flex-1"
                  wide
                  plain
                  icon={<OctopEmptyMascot />}
                  title={t("skillPackages.selectPackageTitle")}
                  description={t("skillPackages.selectPackageDesc")}
                  steps={[
                    {
                      label: t("skillPackages.selectPackageStepPick"),
                      detail: t("skillPackages.selectPackageStepPickDetail"),
                    },
                    {
                      label: t("skillPackages.selectPackageStepAdd"),
                      detail: t("skillPackages.selectPackageStepAddDetail"),
                    },
                    {
                      label: t("skillPackages.emptySkillsStepMount"),
                      detail: t("skillPackages.emptySkillsStepMountDetail"),
                    },
                  ]}
                />
              </div>
            ) : !selected ? null : (
              <div
                className={cn(
                  "flex min-h-0 flex-1 flex-col overflow-auto",
                  isMobile ? "px-1 py-0" : "pr-3",
                )}
              >
                <div className={cn(GRID_TOOLBAR_CLASS, "m-0 mb-3")}>
                  <div className="inline-flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
                    {isMobile ? (
                      <button
                        type="button"
                        className="m-0 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 text-muted-foreground hover:bg-accent hover:text-foreground"
                        onClick={() => setMobilePane("list")}
                        aria-label={t("skillPackages.backToList")}
                      >
                        <ChevronLeft size={18} />
                      </button>
                    ) : null}
                    <span
                      className="inline-flex min-w-0 flex-[0_1_auto] items-center overflow-hidden text-sm font-semibold text-foreground"
                      aria-label={t("skillPackages.packageNav")}
                    >
                      <Signpost
                        size={14}
                        className="mr-1.5 inline-flex shrink-0 items-center text-muted-foreground"
                        aria-hidden
                      />
                      <span
                        className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"
                        title={selected.name}
                      >
                        {selected.name}
                      </span>
                    </span>
                    <span className={cn(GRID_COUNT_CLASS, "shrink-0")}>
                      {t("skills.totalCount", { count: skills.length })}
                    </span>
                  </div>
                  <div className={GRID_TOOLBAR_RIGHT_CLASS}>
                    <Segmented
                      size="small"
                      value={viewMode}
                      onChange={(value) =>
                        setViewMode(value === "table" ? "table" : "card")
                      }
                      options={[
                        {
                          value: "card",
                          label: (
                            <span className={VIEW_MODE_LABEL_CLASS}>
                              <LayoutGrid size={14} />
                              {t("experts.viewCard")}
                            </span>
                          ),
                        },
                        {
                          value: "table",
                          label: (
                            <span className={VIEW_MODE_LABEL_CLASS}>
                              <ListIcon size={14} />
                              {t("experts.viewTable")}
                            </span>
                          ),
                        },
                      ]}
                    />
                    <Tooltip title={t("common.refresh")}>
                      <button
                        type="button"
                        className={TOOLBAR_ICON_BTN_CLASS}
                        onClick={() => void handleRefresh()}
                        disabled={refreshing || detailLoading}
                      >
                        <RefreshCw
                          size={14}
                          className={refreshing ? SPINNING_CLASS : undefined}
                        />
                      </button>
                    </Tooltip>
                    <button
                      type="button"
                      className={TOOLBAR_BTN_CLASS}
                      disabled={
                        !selected ||
                        selected.skills.length === 0 ||
                        selected.can_download === false
                      }
                      onClick={() => void exportPackage()}
                    >
                      <FileDown size={14} />
                      {t("skills.exportSkill")}
                    </button>
                    {canMutate ? (
                      <>
                        <button
                          type="button"
                          className={TOOLBAR_BTN_CLASS}
                          onClick={() => setHubOpen(true)}
                        >
                          <Store size={14} />
                          {t("skills.tencentSkillHub")}
                        </button>
                        <button
                          type="button"
                          className={TOOLBAR_BTN_CLASS}
                          onClick={() => setImportModalOpen(true)}
                        >
                          <Download size={14} />
                          {t("skills.importSkills")}
                        </button>
                        <button
                          type="button"
                          className={TOOLBAR_BTN_PRIMARY_CLASS}
                          onClick={openCreateSkill}
                        >
                          <Plus size={14} />
                          {t("skillPackages.createSkill")}
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
                <div
                  className={cn(
                    SKILLS_LIST_AREA_CLASS,
                    skills.length === 0 && "flex min-h-0 flex-1 flex-col pt-2",
                  )}
                >
                  {skillsContent}
                </div>
              </div>
            )}
          </section>
        ) : null}
      </div>
    );

  return (
    <PageShell.FillTabs
      title={t("skillPackages.title")}
      subtitle={isMobile ? undefined : t("skillPackages.subtitle")}
    >
      <Tabs
        className={cn(
          pageTab === "my" &&
            "md:[&_[data-slot=tabs-content]]:flex md:[&_[data-slot=tabs-content]]:flex-col md:[&_[data-slot=tabs-content]]:overflow-hidden md:[&_[data-slot=tabs-content]]:!pr-0 md:[&_[data-slot=tabs-panel]:not([hidden])]:flex md:[&_[data-slot=tabs-panel]:not([hidden])]:h-full md:[&_[data-slot=tabs-panel]:not([hidden])]:min-h-0 md:[&_[data-slot=tabs-panel]:not([hidden])]:flex-1 md:[&_[data-slot=tabs-panel]:not([hidden])]:flex-col md:[&_[data-slot=tabs-panel]:not([hidden])]:overflow-hidden",
        )}
        activeKey={pageTab}
        onChange={(key) => setPageTab(key as "my" | "market")}
        items={[
          {
            key: "my",
            label: <TabLabel>{t("skillPackages.myTab")}</TabLabel>,
            children: myPackagesContent,
          },
          {
            key: "market",
            label: <TabLabel>{t("skillPackages.marketTab")}</TabLabel>,
            children: (
              <SkillPackageMarketPanel
                onCreated={async (pkg) => {
                  await loadPackages({ silent: true });
                  setSelected(pkg);
                  setSelectedId(pkg.id);
                  if (isMobile) setMobilePane("detail");
                  setPageTab("my");
                  message.success(t("skillPackages.created"));
                  if (pkg.skipped_skills && pkg.skipped_skills.length > 0) {
                    message.warning(
                      t("skillPackages.importedWithSkipped", {
                        count: pkg.skipped_skills.length,
                        skills: pkg.skipped_skills.join(", "),
                      }),
                    );
                  }
                }}
              />
            ),
          },
        ]}
      />

      <Sheet
        open={packageDrawerOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPackageDrawerOpen(false);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: isMobile ? "100%" : 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t(
                editingPackageId
                  ? "skillPackages.editPackage"
                  : "skillPackages.createPackage",
              )}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            {!editingPackageId ? (
              <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
                {t("skillPackages.createPackageHint")}
              </Typography.Paragraph>
            ) : null}
            <Form
              form={packageForm}
              layout="vertical"
              requiredMark={false}
              onValuesChange={(changed) => {
                if (!("copy_policy" in changed)) return;
                packageForm.setFieldValue(
                  "allow_download",
                  changed.copy_policy === "snapshot",
                );
              }}
            >
              <Form.Item name="icon_name" hidden>
                <Input />
              </Form.Item>
              <Form.Item name="icon_url" hidden>
                <Input />
              </Form.Item>
              <Form.Item
                label={t("skillPackages.iconName")}
                className={avatarPickerStyles.formItem}
              >
                <ResourceAvatarPicker
                  imageUrl={
                    iconUrl?.trim() &&
                    (isUploadedAvatarUrl(iconUrl) ||
                      Boolean(pendingAvatarFile) ||
                      iconUrl.startsWith("blob:") ||
                      /^https?:\/\//i.test(iconUrl))
                      ? iconUrl
                      : null
                  }
                  presetId={iconName || null}
                  presets={SKILL_PACKAGE_AVATAR_PRESETS}
                  disabled={avatarBusy}
                  onPick={(file) => {
                    if (editingPackageId) {
                      void (async () => {
                        setAvatarBusy(true);
                        try {
                          const result = await skillPackagesApi.uploadAvatar(
                            editingPackageId,
                            file,
                          );
                          packageForm.setFieldsValue({
                            icon_url: result.icon_url,
                          });
                          setPendingAvatarFile(null);
                        } catch (err) {
                          message.error(
                            apiErrorMessage(
                              err,
                              t("experts.avatarUploadFailed"),
                              t,
                            ),
                          );
                          throw err;
                        } finally {
                          setAvatarBusy(false);
                        }
                      })();
                      return;
                    }
                    setPendingAvatarFile(file);
                    packageForm.setFieldsValue({
                      icon_url: URL.createObjectURL(file),
                    });
                  }}
                  onSelectPreset={(presetId) => {
                    void (async () => {
                      setPendingAvatarFile(null);
                      const nextName = presetId ?? "package";
                      if (editingPackageId && isUploadedAvatarUrl(iconUrl)) {
                        setAvatarBusy(true);
                        try {
                          await skillPackagesApi.deleteAvatar(editingPackageId);
                        } catch {
                          // Preset still applied locally / on save.
                        } finally {
                          setAvatarBusy(false);
                        }
                      }
                      packageForm.setFieldsValue({
                        icon_name: nextName,
                        icon_url: "",
                      });
                    })();
                  }}
                  onRemove={
                    iconUrl || pendingAvatarFile
                      ? () => {
                          void (async () => {
                            setPendingAvatarFile(null);
                            if (
                              editingPackageId &&
                              isUploadedAvatarUrl(iconUrl)
                            ) {
                              setAvatarBusy(true);
                              try {
                                await skillPackagesApi.deleteAvatar(
                                  editingPackageId,
                                );
                              } catch (err) {
                                message.error(
                                  apiErrorMessage(
                                    err,
                                    t("experts.avatarRemoveFailed"),
                                    t,
                                  ),
                                );
                              } finally {
                                setAvatarBusy(false);
                              }
                            }
                            packageForm.setFieldsValue({ icon_url: "" });
                          })();
                        }
                      : undefined
                  }
                />
              </Form.Item>
              <Form.Item
                name="name"
                label={t("skillPackages.packageName")}
                rules={[
                  {
                    required: true,
                    whitespace: true,
                    message: t("skillPackages.packageNameRequired"),
                  },
                ]}
              >
                <Input
                  autoFocus
                  placeholder={t("skillPackages.packageNamePlaceholder")}
                />
              </Form.Item>
              <Form.Item
                name="description"
                label={t("skillPackages.packageDescription")}
                className="!mb-1"
              >
                <Input.TextArea
                  autoSize={{ minRows: 2, maxRows: 5 }}
                  placeholder={t("skillPackages.packageDescriptionPlaceholder")}
                />
              </Form.Item>
              <TextAssistBar
                kind="skill_package.description"
                getName={() => String(packageForm.getFieldValue("name") ?? "")}
                getText={() =>
                  String(packageForm.getFieldValue("description") ?? "")
                }
                onApply={(text) =>
                  packageForm.setFieldsValue({ description: text })
                }
              />
              <Form.Item
                name="copy_policy"
                label={t("skillPackages.copyPolicy")}
                tooltip={t("skillPackages.copyPolicyHint")}
              >
                <Radio.Group
                  options={[
                    {
                      value: "snapshot",
                      label: t("skillPackages.copyPolicySnapshot"),
                    },
                    { value: "lock", label: t("skillPackages.copyPolicyLock") },
                    { value: "deny", label: t("skillPackages.copyPolicyDeny") },
                  ]}
                />
              </Form.Item>
              <Form.Item
                name="allow_download"
                label={t("skillPackages.allowDownload")}
                tooltip={t("skillPackages.allowDownloadHint")}
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
              <ResourceVisibilityGate allowOwner visibility={packageVisibility}>
                <div className="mt-1 flex flex-col gap-0 overflow-hidden rounded-md border border-border">
                  <div className="flex flex-col items-stretch gap-2.5 bg-background px-3.5 py-3">
                    <div className="flex min-w-0 flex-none flex-col gap-1">
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                        {t("resourceVisibility.label")}
                      </span>
                      <span className="text-xs leading-[1.5] text-muted-foreground">
                        {t("skillPackages.visibilityHint")}
                      </span>
                    </div>
                    <ResourceVisibilityFields
                      allowOwner
                      visibility={packageVisibility}
                      groupIds={packageGroupIds}
                      onChange={(next) => {
                        setPackageVisibility(next.visibility);
                        setPackageGroupIds(
                          next.visibility === "groups" ? next.groupIds : [],
                        );
                      }}
                    />
                  </div>
                </div>
              </ResourceVisibilityGate>
            </Form>
          </div>
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button onClick={() => setPackageDrawerOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="primary" onClick={() => void savePackage()}>
              {t(editingPackageId ? "common.save" : "common.create")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <SkillImportModal
        open={importModalOpen}
        importing={importing}
        onClose={() => setImportModalOpen(false)}
        onImportUrl={confirmImport}
        onImportZip={confirmImportZip}
        urlPrefixes={SKILL_URL_PREFIXES}
      />

      <SkillDrawer
        open={drawerOpen}
        editingSkill={
          editingSkill
            ? {
                slug: editingSkill.slug,
                name: editingSkill.name,
                description: editingSkill.description,
                enabled: true,
                kind: "package",
                frontmatter: editingSkill.frontmatter,
                body: editingSkill.body,
                raw: editingSkill.raw,
              }
            : null
        }
        form={skillForm}
        packageId={selected?.id}
        onClose={() => setDrawerOpen(false)}
        onSubmit={(values) => void saveSkill(values)}
        readOnly={!canMutate}
      />

      <Sheet
        open={hubOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setHubOpen(false);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 860, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("skills.tencentSkillHub")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            {selected ? (
              <SkillHubTab
                target={{ type: "package", packageId: selected.id }}
                onInstalled={() => void refreshSelected()}
              />
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </PageShell.FillTabs>
  );
}
