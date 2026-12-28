import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Modal,
  Spin,
  Switch,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { Copy, Info, Plus } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { message } from "@/utils/message";
import { useTranslation } from "react-i18next";
import { skillPackagesApi } from "@/api/modules/skillPackages";
import type {
  SkillPackage,
  SkillPackageDetail,
  SkillPackageSkill,
} from "@/api/types/skillPackage";
import { useAgent } from "@/context/AgentContext";
import { PackageIcon } from "@/components/PackageIcon";
import { OctopEmptyMascot } from "@/components/EmptyState";
import StreamSetupGuide from "@/components/StreamSetupGuide/StreamSetupGuide";
import {
  OctopCard,
  OctopCardChip,
  OctopCardDesc,
  OctopCardEnabled,
  OctopCardFlag,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardIcon,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardOutlineBtn,
  OctopCardTitleBlock,
} from "@/components/OctopCard";
import { showApiError } from "@/utils/showApiToast";
import { createDetailRequestGate } from "@/utils/detailRequestGate";
import { supportsHostSkillPackagesFromConfig } from "@/utils/agentBackendForm";
import { resolveFigurativeSkillIcon } from "../builtinSkillIcon";
import type { SkillSpec } from "../useSkills";
import {
  CHANNEL_WIDTH_GRID_CLASS,
  SHRINK_CARD_CLASS,
  SKILL_PACKAGES_LOADING_CLASS,
  SKILL_TRANSFER_ALERT_CLASS,
} from "../skillStyles";

const PACKAGE_SKILL_ROW_EMOJI_CLASS = "text-base leading-none";

interface SkillPackagesTabProps {
  canManagePackages: boolean;
  canManageSkills: boolean;
  agentId: string;
  skills: SkillSpec[];
  fetchSkills: () => Promise<void>;
  toggleEnabled: (skill: SkillSpec) => Promise<boolean>;
}

function resolvePackageSkillIcon(
  packageSkill: SkillPackageSkill,
  installed: SkillSpec | undefined,
): { iconUrl?: string; emoji?: string } {
  const iconUrl = packageSkill.icon_url || installed?.iconUrl || undefined;
  const emoji = packageSkill.emoji || installed?.emoji;
  return { iconUrl, emoji };
}

function PackageSkillIcon({
  iconUrl,
  emoji,
  slug,
  name,
}: {
  iconUrl?: string;
  emoji?: string;
  slug?: string;
  name?: string;
}) {
  if (iconUrl) {
    return (
      <img src={iconUrl} alt="" className="size-8 rounded-sm object-cover" />
    );
  }
  const figurative = resolveFigurativeSkillIcon(slug ?? "", emoji, name, 32);
  if (figurative) {
    return figurative.node;
  }
  if (emoji) {
    return <span className={PACKAGE_SKILL_ROW_EMOJI_CLASS}>{emoji}</span>;
  }
  return <span className={PACKAGE_SKILL_ROW_EMOJI_CLASS}>⚡</span>;
}

export default function SkillPackagesTab({
  agentId,
  canManagePackages,
  canManageSkills,
  skills,
  fetchSkills,
  toggleEnabled,
}: SkillPackagesTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { agents } = useAgent((state) => ({ agents: state.agents }));
  const agent = useMemo(
    () => agents.find((row) => row.agent_id === agentId) ?? null,
    [agents, agentId],
  );
  const packagesSupported = supportsHostSkillPackagesFromConfig(
    agent?.config ?? null,
  );
  const [catalog, setCatalog] = useState<SkillPackage[]>([]);
  const [mountedIds, setMountedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [mountingId, setMountingId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailPackage, setDetailPackage] = useState<SkillPackageDetail | null>(
    null,
  );
  const [detailLoading, setDetailLoading] = useState(false);
  const [copyPackage, setCopyPackage] = useState<SkillPackageDetail | null>(
    null,
  );
  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const [copyLoading, setCopyLoading] = useState(false);
  const [copying, setCopying] = useState(false);
  const [selectedCopySlugs, setSelectedCopySlugs] = useState<string[]>([]);
  const [copyOverwrite, setCopyOverwrite] = useState(false);
  // The drawer and the copy modal fetch the same endpoint for different surfaces,
  // so each keeps its own gate: one opening must not invalidate the other.
  const detailRequestGate = useRef(createDetailRequestGate());
  const copyRequestGate = useRef(createDetailRequestGate());

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      skillPackagesApi.list(),
      skillPackagesApi.listMounted(agentId),
    ])
      .then(([packages, mounted]) => {
        if (cancelled) return;
        setCatalog(packages);
        setMountedIds(mounted.package_ids);
      })
      .catch((error) => {
        if (!cancelled) {
          showApiError(error, t("skills.packagesLoadFailed"), t);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, t]);

  const skillsBySlug = useMemo(
    () => new Map(skills.map((skill) => [skill.slug, skill])),
    [skills],
  );
  const workspaceSlugs = useMemo(
    () =>
      new Set(
        skills
          .filter((skill) => skill.kind === "workspace")
          .map((skill) => skill.slug),
      ),
    [skills],
  );
  const mountedSet = useMemo(() => new Set(mountedIds), [mountedIds]);

  const updateMounts = async (packageIds: string[], touchedId: string) => {
    setMountingId(touchedId);
    try {
      const result = await skillPackagesApi.replaceMounted(agentId, packageIds);
      setMountedIds(result.package_ids);
      await fetchSkills();
    } catch (error) {
      showApiError(error, t("skills.packagesUpdateFailed"), t);
    } finally {
      setMountingId(null);
    }
  };

  const handleToggleMount = (pack: SkillPackage, enabled: boolean) => {
    if (enabled && !packagesSupported) return;
    const next = enabled
      ? [...mountedIds, pack.id]
      : mountedIds.filter((id) => id !== pack.id);
    void updateMounts(next, pack.id);
  };

  const openDetail = async (pack: SkillPackage) => {
    const requestId = detailRequestGate.current.begin();
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailPackage(null);
    try {
      const detail = await skillPackagesApi.get(pack.id);
      if (!detailRequestGate.current.isCurrent(requestId)) return;
      setDetailPackage(detail);
    } catch (error) {
      if (!detailRequestGate.current.isCurrent(requestId)) return;
      showApiError(error, t("skills.packagesLoadFailed"), t);
      setDetailOpen(false);
    } finally {
      if (detailRequestGate.current.isCurrent(requestId)) {
        setDetailLoading(false);
      }
    }
  };

  const openCopyModal = async (pack: SkillPackage) => {
    const requestId = copyRequestGate.current.begin();
    setCopyModalOpen(true);
    setCopyLoading(true);
    setCopyPackage(null);
    setSelectedCopySlugs([]);
    setCopyOverwrite(false);
    try {
      const detail = await skillPackagesApi.get(pack.id);
      if (!copyRequestGate.current.isCurrent(requestId)) return;
      setCopyPackage(detail);
      setSelectedCopySlugs(detail.skills.map((skill) => skill.slug));
    } catch (error) {
      if (!copyRequestGate.current.isCurrent(requestId)) return;
      showApiError(error, t("skills.packagesLoadFailed"), t);
      setCopyModalOpen(false);
    } finally {
      if (copyRequestGate.current.isCurrent(requestId)) {
        setCopyLoading(false);
      }
    }
  };

  const handleCopySkills = async () => {
    if (!copyPackage || selectedCopySlugs.length === 0) {
      message.warning(t("skills.selectAtLeastOneSkill"));
      return;
    }
    setCopying(true);
    try {
      const result = await skillPackagesApi.copyToWorkspace(
        agentId,
        copyPackage.id,
        {
          skill_slugs: selectedCopySlugs,
          overwrite: copyOverwrite,
        },
      );
      await fetchSkills();
      message.success(
        t("skills.copySkillsSuccess", { count: result.copied.length }),
      );
      setCopyModalOpen(false);
    } catch (error) {
      showApiError(error, t("skills.copySkillsFailed"), t);
    } finally {
      setCopying(false);
    }
  };

  if (loading) {
    return <Spin className={SKILL_PACKAGES_LOADING_CLASS} />;
  }

  if (catalog.length === 0 && mountedIds.length === 0) {
    if (!canManagePackages)
      return <Empty description={t("skills.packagesEmptyTitle")} />;
    return (
      <StreamSetupGuide
        wide
        plain
        icon={<OctopEmptyMascot />}
        title={t("skills.packagesEmptyTitle")}
        description={t("skills.packagesEmptyDesc")}
        steps={[
          {
            label: t("skills.packagesEmptyStepCreate"),
            detail: t("skills.packagesEmptyStepCreateDetail"),
          },
          {
            label: t("skills.packagesEmptyStepAdd"),
            detail: t("skills.packagesEmptyStepAddDetail"),
          },
          {
            label: t("skills.packagesEmptyStepMount"),
            detail: t("skills.packagesEmptyStepMountDetail"),
          },
        ]}
        primaryAction={{
          label: t("skills.openSkillPackages"),
          onClick: () => navigate("/skill-packages"),
          icon: <Plus size={14} />,
        }}
      />
    );
  }

  const catalogIds = new Set(catalog.map((pack) => pack.id));
  const lostIds = mountedIds.filter((id) => !catalogIds.has(id));

  const detailMounted =
    detailPackage != null && mountedSet.has(detailPackage.id);

  return (
    <>
      {lostIds.length > 0 ? (
        <Alert
          type="warning"
          showIcon
          className="m-0 mb-4"
          message={t("skills.packagesLostAccess", { ids: lostIds.join(", ") })}
          action={
            <Button
              size="small"
              disabled={mountingId !== null}
              onClick={() =>
                void updateMounts(
                  mountedIds.filter((id) => catalogIds.has(id)),
                  lostIds[0],
                )
              }
            >
              {t("skills.unmountUnavailable")}
            </Button>
          }
        />
      ) : null}
      {packagesSupported ? (
        <p className="m-0 mb-3 text-[13px] leading-normal text-muted-foreground">
          {t("skills.mountBackendHint")}
        </p>
      ) : (
        <Alert
          type="info"
          showIcon
          className="m-0 mb-4"
          message={t("skills.skillPackagesUnsupportedHint")}
        />
      )}
      <div className={CHANNEL_WIDTH_GRID_CLASS}>
        {catalog.map((pack) => {
          const mounted = mountedSet.has(pack.id);
          return (
            <OctopCard
              key={pack.id}
              className={SHRINK_CARD_CLASS}
              clickable
              onClick={() => void openDetail(pack)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === "Enter" && void openDetail(pack)}
            >
              <OctopCardHeader>
                <OctopCardIcon
                  style={{
                    color: "var(--primary)",
                    backgroundColor: "transparent",
                  }}
                >
                  <PackageIcon
                    iconUrl={pack.icon_url}
                    iconName={pack.icon_name}
                    size={pack.icon_url ? 44 : 26}
                    imageClassName={
                      pack.icon_url
                        ? "size-full rounded-[inherit] object-cover"
                        : undefined
                    }
                  />
                </OctopCardIcon>
                <OctopCardTitleBlock>
                  <OctopCardNameRow>
                    <OctopCardName>{pack.name}</OctopCardName>
                    <OctopCardFlag>
                      {t("skillPackages.skillCount", {
                        count: pack.skill_count,
                      })}
                    </OctopCardFlag>
                  </OctopCardNameRow>
                  <OctopCardId
                    value={pack.id}
                    label={t("skills.idLabel")}
                    copyTitle={t("skills.copyId")}
                  />
                </OctopCardTitleBlock>
                <OctopCardHeaderActions onClick={(e) => e.stopPropagation()}>
                  <Switch
                    size="small"
                    checked={mounted}
                    disabled={
                      mountingId !== null ||
                      lostIds.length > 0 ||
                      (!packagesSupported && !mounted)
                    }
                    loading={mountingId === pack.id}
                    onChange={(checked) => handleToggleMount(pack, checked)}
                    aria-label={
                      mounted
                        ? t("skills.unmountPackage")
                        : t("skills.mountPackage")
                    }
                  />
                </OctopCardHeaderActions>
              </OctopCardHeader>

              <OctopCardDesc title={pack.description || undefined}>
                {pack.description || t("skills.noDescription")}
              </OctopCardDesc>

              <OctopCardFooter>
                <OctopCardFooterStart>
                  <OctopCardChip
                    onClick={(e) => {
                      e.stopPropagation();
                      void openDetail(pack);
                    }}
                  >
                    <Info size={12} />
                    {t("common.viewDetail")}
                  </OctopCardChip>
                  {mounted ? <OctopCardEnabled /> : null}
                </OctopCardFooterStart>
                {canManagePackages && (
                  <OctopCardFooterRight onClick={(e) => e.stopPropagation()}>
                    <OctopCardOutlineBtn
                      disabled={pack.can_copy === false}
                      title={
                        pack.can_copy === false
                          ? t("skills.copyDenied")
                          : undefined
                      }
                      onClick={() => void openCopyModal(pack)}
                    >
                      <Copy size={13} />
                      {t("skills.copySkills")}
                    </OctopCardOutlineBtn>
                  </OctopCardFooterRight>
                )}
              </OctopCardFooter>
            </OctopCard>
          );
        })}
      </div>

      <Sheet
        open={detailOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setDetailOpen(false);
            setDetailPackage(null);
          }
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {detailPackage?.name ?? t("skills.skillPackages")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            {detailLoading ? (
              <Spin className={SKILL_PACKAGES_LOADING_CLASS} />
            ) : !detailPackage ? null : (
              <>
                {detailPackage.description ? (
                  <p className="m-0 mb-3 text-muted-foreground">
                    {detailPackage.description}
                  </p>
                ) : null}
                {canManageSkills && !detailMounted ? (
                  <p className="m-0 mb-4 text-muted-foreground">
                    {t("skills.mountPackageToToggleSkills")}
                  </p>
                ) : null}
                {detailPackage.skills.length === 0 && !canManagePackages ? (
                  <Empty description={t("skillPackages.emptySkills")} />
                ) : detailPackage.skills.length === 0 ? (
                  <StreamSetupGuide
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
                    primaryAction={{
                      label: t("skills.openSkillPackages"),
                      onClick: () => navigate("/skill-packages"),
                      icon: <Plus size={14} />,
                    }}
                  />
                ) : (
                  <div className="flex flex-col gap-2">
                    {detailPackage.skills.map((packageSkill) => {
                      const installed = skillsBySlug.get(packageSkill.slug);
                      const { iconUrl, emoji } = resolvePackageSkillIcon(
                        packageSkill,
                        installed,
                      );
                      const displayName =
                        packageSkill.name || packageSkill.slug;
                      const figurative = resolveFigurativeSkillIcon(
                        packageSkill.slug,
                        emoji,
                        displayName,
                        32,
                      );
                      const displayDesc =
                        packageSkill.description || t("skills.noDescription");
                      const shadows = workspaceSlugs.has(packageSkill.slug);
                      const canToggle =
                        detailMounted && !!installed && !shadows;

                      return (
                        <div key={packageSkill.slug}>
                          <div className="flex w-full items-stretch overflow-hidden rounded-md border border-border bg-background transition-[border-color,box-shadow] duration-150 hover:border-primary hover:shadow-sm">
                            <div className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5">
                              <div
                                className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-sm"
                                style={{
                                  color: "#059669",
                                  background:
                                    iconUrl || figurative
                                      ? "transparent"
                                      : "#0596691a",
                                }}
                              >
                                <PackageSkillIcon
                                  iconUrl={iconUrl}
                                  emoji={emoji}
                                  slug={packageSkill.slug}
                                  name={displayName}
                                />
                              </div>
                              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                <div className="overflow-hidden text-[13px] font-semibold text-ellipsis whitespace-nowrap text-foreground">
                                  {displayName}
                                </div>
                                <div
                                  className="overflow-hidden text-xs text-ellipsis whitespace-nowrap text-muted-foreground"
                                  title={displayDesc}
                                >
                                  {displayDesc}
                                </div>
                              </div>
                            </div>
                            {canManageSkills && (
                              <div className="inline-flex shrink-0 items-center justify-center border-l border-border px-3">
                                <Switch
                                  size="small"
                                  checked={installed?.enabled ?? true}
                                  disabled={!canToggle}
                                  onChange={() => {
                                    if (canToggle && installed) {
                                      void toggleEnabled(installed);
                                    }
                                  }}
                                />
                              </div>
                            )}
                          </div>
                          {shadows ? (
                            <small className="my-1.5 mb-3 block text-warning">
                              {t("skills.packageConflictHint", {
                                slug: packageSkill.slug,
                              })}
                            </small>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <Modal
        title={t("skills.copyPackageSkillsTitle", {
          name: copyPackage?.name ?? "",
        })}
        open={copyModalOpen}
        onCancel={() => setCopyModalOpen(false)}
        onOk={() => void handleCopySkills()}
        okText={t("skills.copySkills")}
        confirmLoading={copying}
        okButtonProps={{
          disabled: copyLoading || selectedCopySlugs.length === 0,
        }}
        destroyOnHidden
      >
        <Alert
          type="info"
          showIcon
          className={SKILL_TRANSFER_ALERT_CLASS}
          message={t("skills.copySnapshotWarning")}
        />
        {copyLoading ? (
          <Spin className={SKILL_PACKAGES_LOADING_CLASS} />
        ) : copyPackage?.skills.length ? (
          <Checkbox.Group
            value={selectedCopySlugs}
            onChange={(values) =>
              setSelectedCopySlugs(values.map((value) => String(value)))
            }
            className="mb-4 flex max-h-70 flex-col gap-2.5 overflow-y-auto"
          >
            {copyPackage.skills.map((skill) => (
              <Checkbox key={skill.slug} value={skill.slug}>
                <span className="block leading-[1.4] text-foreground">
                  {skill.name || skill.slug}
                </span>
                <span className="block text-xs leading-[1.4] text-muted-foreground">
                  {skill.slug}
                </span>
              </Checkbox>
            ))}
          </Checkbox.Group>
        ) : (
          <Empty description={t("skillPackages.emptySkills")} />
        )}
        {!copyLoading && copyPackage?.skills.length ? (
          <Checkbox
            checked={copyOverwrite}
            onChange={(event) => setCopyOverwrite(event.target.checked)}
          >
            {t("skills.overwriteExisting")}
          </Checkbox>
        ) : null}
      </Modal>
    </>
  );
}
