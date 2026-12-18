import { type CSSProperties } from "react";
import { Button, Dropdown, Empty, Segmented, Spin, Tag, Tooltip } from "@/ui";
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
import { cn } from "@octop/ui";
import { CardSkeleton } from "../../components/Skeleton";
import { CopyableResourceId } from "../../components/CopyableResourceId";
import { OctopEmptyMascot } from "../../components/EmptyState";
import StreamSetupGuide from "../../components/StreamSetupGuide/StreamSetupGuide";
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
import { PackageIcon } from "./PackageIcon";
import {
  SharedAvatarMark,
  SharedResourceBadge,
} from "../../components/SharedResourceBadge";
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
          "flex h-full min-h-0 overflow-hidden rounded-lg border border-border bg-background",
          isResizing && "cursor-col-resize select-none",
          isMobile && "rounded-none border-none bg-transparent",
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
                    "shrink-0 bg-(--fn-bg-secondary,var(--muted))",
                    !isResizing &&
                      "transition-[width,opacity] duration-200 ease-out",
                    listPanelCollapsed
                      ? "pointer-events-none w-0 opacity-0"
                      : "w-(--skill-packages-sidebar-width,280px) opacity-100",
                  ),
            )}
          >
            <div
              className={cn(
                "flex min-h-0 flex-1 flex-col gap-3",
                !isMobile && "w-(--skill-packages-sidebar-width,280px) p-4",
              )}
            >
              <div className="flex shrink-0 items-center justify-between gap-2">
                <span className="min-w-0 overflow-hidden text-[13px] font-semibold text-ellipsis whitespace-nowrap text-foreground">
                  {t("skillPackages.title")}
                </span>
              </div>
              <div className="flex gap-2 [&>:first-child]:flex-1">
                <Button
                  type="primary"
                  icon={<Plus size={15} />}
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
                <div className="py-8 text-center">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={t("skillPackages.empty")}
                  />
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-1">
                  {packages.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => selectPackage(item)}
                      className={cn(
                        "flex! w-full box-border cursor-pointer flex-col rounded-md border! border-transparent! bg-transparent p-3! transition-[background-color] duration-150 ease-in-out",
                        item.id === selectedId
                          ? "bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)] shadow-none"
                          : "hover:bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)]",
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground">
                        <SharedAvatarMark
                          shared={item.shared}
                          owned={isPackageOwner(item, user)}
                          ownerName={formatPackageCreator(item)}
                        >
                          <span className="inline-flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-transparent text-primary">
                            <PackageIcon
                              iconUrl={item.icon_url}
                              iconName={item.icon_name}
                              size={item.icon_url ? 28 : 22}
                              imageClassName={
                                item.icon_url
                                  ? "block size-full object-cover"
                                  : undefined
                              }
                            />
                          </span>
                        </SharedAvatarMark>
                        <Tooltip title={item.name} placement="topLeft">
                          <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                            {item.name}
                          </span>
                        </Tooltip>
                        <SharedResourceBadge
                          shared={item.shared && isPackageOwner(item, user)}
                          owned
                          ownerName={formatPackageCreator(item)}
                        />
                        <div
                          className="ml-auto flex min-w-0 max-w-[46%] flex-[0_1_auto] items-center"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <CopyableResourceId
                            inline
                            valueOnly
                            className="max-w-full rounded px-0.5 py-0 font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[11px] tracking-[0.02em] hover:bg-accent"
                            label={t("skillPackages.packageId")}
                            value={item.id}
                            copyTitle={t("skillPackages.copyPackageId")}
                          />
                        </div>
                        {canMutatePackage(item, user) ? (
                          <Dropdown
                            menu={{ items: packageMenuItems(item) }}
                            trigger={["click"]}
                            placement="bottomRight"
                          >
                            <button
                              type="button"
                              className="ml-auto inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground transition-[background-color,color] duration-150 ease-in-out hover:bg-accent hover:text-foreground"
                              aria-label={t("common.more")}
                              onClick={(event) => event.stopPropagation()}
                            >
                              <MoreHorizontal size={15} />
                            </button>
                          </Dropdown>
                        ) : null}
                      </div>
                      <Tooltip
                        title={item.description || "—"}
                        placement="topLeft"
                      >
                        <div className="mt-1.5 mb-2.5 line-clamp-2 min-h-8.5 overflow-hidden text-xs leading-[1.45] wrap-break-word text-muted-foreground">
                          {item.description || "—"}
                        </div>
                      </Tooltip>
                      <div className="mt-auto flex min-w-0 items-center justify-between gap-2">
                        <span
                          className="min-w-0 flex-1 overflow-hidden text-xs leading-5 text-ellipsis whitespace-nowrap text-muted-foreground"
                          title={t("skillPackages.createdBy", {
                            name: formatPackageCreator(item),
                          })}
                        >
                          {t("skillPackages.createdBy", {
                            name: formatPackageCreator(item),
                          })}
                        </span>
                        <Tag className="me-0 border-transparent bg-background text-muted-foreground">
                          {t("skillPackages.skillCount", {
                            count: item.skill_count,
                          })}
                        </Tag>
                      </div>
                    </div>
                  ))}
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
              "relative flex min-w-0 flex-1 flex-col overflow-hidden",
              isMobile
                ? "min-h-0 rounded-lg border border-border bg-background p-0"
                : "pt-4 pr-5 pb-0 pl-10",
            )}
          >
            {detailLoading ? (
              <div className="pointer-events-none absolute inset-0 z-2 flex items-start justify-center bg-[color-mix(in_srgb,var(--card)_72%,transparent)] pt-12">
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
                <div className={cn(GRID_TOOLBAR_CLASS, "m-0 mb-4")}>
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
                      className="inline-flex min-w-0 flex-[0_1_auto] items-center overflow-hidden font-mono text-xs text-foreground"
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

  return myPackagesContent;
}
