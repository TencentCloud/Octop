import { type CSSProperties } from "react";
import {
  Button,
  Dropdown,
  Empty,
  Segmented,
  Spin,
  Tooltip,
  cn,
} from "@octop/ui";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileDown,
  LayoutGrid,
  List as ListIcon,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Signpost,
  Store,
} from "lucide-react";
import { CardSkeleton } from "@/components/Skeleton";
import { CopyableResourceId } from "@/components/CopyableResourceId";
import { OctopEmptyMascot } from "@/components/EmptyState";
import StreamSetupGuide from "@/components/StreamSetupGuide/StreamSetupGuide";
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
import { PackageIcon } from "@/components/PackageIcon";
import {
  SharedAvatarMark,
  SharedResourceBadge,
} from "@/components/SharedResourceBadge";
import { PackageSkillCard } from "./PackageSkillCard";
import PackageSkillsTable from "./PackageSkillsTable";
import {
  EMPTY_LAYOUT_CLASS,
  CENTERED_CLASS,
  RESIZE_HANDLE_CLASS,
  EDGE_TOGGLE_BASE_CLASS,
  canMutatePackage,
  isPackageOwner,
  formatPackageCreator,
} from "./useSkillPackagesPage";
import type { SkillPackagesPageModel } from "./useSkillPackagesPage";

export function SkillPackagesBrowser({
  kbPage,
}: {
  kbPage: SkillPackagesPageModel;
}) {
  const {
    canManagePackages,
    canMutate,
    deleteSkill,
    detailLoading,
    exportPackage,
    handleRefresh,
    isMobile,
    isResizing,
    listPanelCollapsed,
    loading,
    mobilePane,
    onResizeStart,
    openCreatePackage,
    openCreateSkill,
    openEditSkill,
    packageMenuItems,
    packages,
    refreshing,
    selectPackage,
    selected,
    selectedId,
    setHubOpen,
    setImportModalOpen,
    setMobilePane,
    setPageTab,
    setViewMode,
    showCardView,
    sidebarWidth,
    t,
    toggleListPanel,
    user,
    viewMode,
  } = kbPage;
  const skills = selected?.skills ?? [];
  const skillsContent =
    detailLoading && !selected ? (
      <CardSkeleton count={6} />
    ) : skills.length === 0 && !canMutate ? (
      <Empty description={t("skillPackages.emptySkills")} />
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
  const showEmptyGuide = !loading && packages.length === 0;

  const myPackagesContent =
    loading && packages.length === 0 ? (
      <div className={EMPTY_LAYOUT_CLASS}>
        <div className={CENTERED_CLASS}>
          <Spin />
        </div>
      </div>
    ) : showEmptyGuide && !canManagePackages ? (
      <Empty
        className={CENTERED_CLASS}
        description={t("skillPackages.empty")}
      />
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
          "flex h-full min-h-0 flex-1 overflow-hidden rounded-[14px] border border-border bg-card shadow-(--shadow-surface)",
          isResizing && "cursor-col-resize select-none",
          isMobile && "rounded-none border-none bg-transparent shadow-none",
        )}
        style={
          {
            "--skill-packages-sidebar-width": `${sidebarWidth}px`,
          } as CSSProperties
        }
      >
        {showListPane ? (
          <aside
            aria-hidden={!isMobile && listPanelCollapsed}
            className={cn(
              "flex min-h-0 flex-col overflow-hidden",
              isMobile
                ? "w-full flex-1 gap-3 bg-transparent p-0"
                : cn(
                    "shrink-0 bg-muted/35",
                    !isResizing &&
                      "transition-[width,opacity] duration-200 ease-out",
                    listPanelCollapsed
                      ? "pointer-events-none w-0 opacity-0"
                      : "w-(--skill-packages-sidebar-width,288px) opacity-100",
                  ),
            )}
          >
            <div
              className={cn(
                "flex min-h-0 flex-1 flex-col gap-2.5",
                !isMobile && "w-(--skill-packages-sidebar-width,288px) p-3.5",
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
              {canManagePackages && (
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
              )}
              {loading && packages.length === 0 ? (
                <div className={CENTERED_CLASS}>
                  <Spin />
                </div>
              ) : packages.length === 0 ? (
                <div className="py-8 text-center">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={t("skillPackages.empty")}
                  />
                </div>
              ) : (
                <div
                  className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pb-2"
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
                            ? "border-border bg-card shadow-(--shadow-surface)"
                            : "border-transparent bg-transparent hover:border-border/60 hover:bg-card/70",
                        )}
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <SharedAvatarMark
                            shared={item.shared}
                            owned={isPackageOwner(item, user)}
                            ownerName={formatPackageCreator(item)}
                          >
                            <span className="relative inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-[9px] bg-muted/75 text-primary after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-black/[0.08] after:content-[''] dark:bg-white/[0.12] dark:after:border-white/[0.18] has-[[data-avatar-frame]]:bg-transparent! has-[[data-avatar-frame]]:after:hidden">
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
                                shared={
                                  item.shared && isPackageOwner(item, user)
                                }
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
                                className="max-w-full rounded px-0 py-0 font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[11px] leading-[1.35] tracking-[0.01em] text-muted-foreground hover:bg-accent hover:text-foreground"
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
                            <div className="mt-2 line-clamp-2 overflow-hidden text-xs leading-[1.5] wrap-break-word text-muted-foreground">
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
            </div>
          </aside>
        ) : null}

        {!isMobile ? (
          <div
            data-split-divider=""
            className={cn(
              "relative z-2 m-0 shrink-0 self-stretch",
              !isResizing && "transition-[width] duration-200 ease-out",
              listPanelCollapsed
                ? "w-0 bg-transparent"
                : "w-2.25 bg-[linear-gradient(to_right,var(--fn-bg-secondary,var(--muted))_50%,transparent_50%)] before:pointer-events-none before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-border before:content-['']",
            )}
          >
            {!listPanelCollapsed ? (
              <div
                className={cn(
                  RESIZE_HANDLE_CLASS,
                  isResizing &&
                    "after:bg-(--muted-foreground) after:opacity-100",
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
              <div className="pointer-events-none absolute inset-0 z-2 flex items-start justify-center bg-[color-mix(in_srgb,var(--card)_72%,transparent)] pt-12">
                <Spin />
              </div>
            ) : null}
            {!selected && !detailLoading && !canManagePackages ? (
              <Empty description={t("skillPackages.selectPackageTitle")} />
            ) : !selected && !detailLoading ? (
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
                    {canManagePackages && (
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
                    )}
                    {canMutate ? (
                      <>
                        <button
                          type="button"
                          className={TOOLBAR_BTN_CLASS}
                          data-responsive-icon-btn="true"
                          title={t("skills.tencentSkillHub")}
                          aria-label={t("skills.tencentSkillHub")}
                          onClick={() => setHubOpen(true)}
                        >
                          <Store size={14} />
                          <span className="octop-btn-label">
                            {t("skills.tencentSkillHub")}
                          </span>
                        </button>
                        <button
                          type="button"
                          className={TOOLBAR_BTN_CLASS}
                          data-responsive-icon-btn="true"
                          title={t("skills.importSkills")}
                          aria-label={t("skills.importSkills")}
                          onClick={() => setImportModalOpen(true)}
                        >
                          <Download size={14} />
                          <span className="octop-btn-label">
                            {t("skills.importSkills")}
                          </span>
                        </button>
                        <button
                          type="button"
                          className={TOOLBAR_BTN_PRIMARY_CLASS}
                          data-responsive-icon-btn="true"
                          title={t("skillPackages.createSkill")}
                          aria-label={t("skillPackages.createSkill")}
                          onClick={openCreateSkill}
                        >
                          <Plus size={14} />
                          <span className="octop-btn-label">
                            {t("skillPackages.createSkill")}
                          </span>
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

  return myPackagesContent;
}
