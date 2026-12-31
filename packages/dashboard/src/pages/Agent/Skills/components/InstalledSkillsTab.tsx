import { useMemo, useState, useCallback, useEffect } from "react";
import { Checkbox, Form, Segmented, Tooltip } from "@octop/ui";
import {
  Download,
  FileDown,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAgent } from "@/context/AgentContext";
import { isAgentChatReady } from "@/utils/agentError";
import { CardSkeleton } from "@/components/Skeleton";
import { useCardTableView } from "@/hooks/useCardTableView";
import { OctopEmptyMascot } from "@/components/EmptyState";
import StreamSetupGuide from "@/components/StreamSetupGuide/StreamSetupGuide";
import { SkillCard } from "./SkillCard";
import { SkillDrawer, type SkillFormValues } from "./SkillDrawer";
import { SkillImportModal } from "./SkillImportModal";
import { PushSkillToPackageModal } from "./PushSkillToPackageModal";
import SkillsTable from "./SkillsTable";
import type { SkillDetail, SkillSpec } from "../useSkills";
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
} from "../skillStyles";

interface InstalledSkillsTabProps {
  canManagePackages: boolean;
  kind: "custom" | "builtin";
  agentId: string;
  skills: SkillSpec[];
  loading: boolean;
  fetchSkills: () => Promise<void>;
  getDetail: (slug: string) => Promise<SkillDetail | null>;
  createSkill: (name: string, content: string) => Promise<boolean>;
  updateSkill: (slug: string, content: string) => Promise<boolean>;
  importFromUrl: (
    bundleUrl: string,
    options?: { overwrite?: boolean },
  ) => Promise<boolean>;
  importFromZip: (
    skills: Array<{
      slug: string;
      files: Array<{ path: string; contentBase64: string }>;
    }>,
    options?: { overwrite?: boolean },
  ) => Promise<
    | false
    | {
        imported: number;
        skipped: number;
        failed: number;
      }
  >;
  importing: boolean;
  toggleEnabled: (skill: SkillSpec) => Promise<boolean>;
  deleteSkill: (skill: SkillSpec) => Promise<boolean>;
  exportSkills: (slugs: string[]) => Promise<boolean>;
}

export default function InstalledSkillsTab({
  canManagePackages,
  kind,
  agentId,
  skills,
  loading,
  fetchSkills,
  getDetail,
  createSkill,
  updateSkill,
  importFromUrl,
  importFromZip,
  importing,
  toggleEnabled,
  deleteSkill,
  exportSkills,
}: InstalledSkillsTabProps) {
  const { t } = useTranslation();
  const canPushToPackage = kind === "custom" && canManagePackages;
  const { agents } = useAgent((state) => ({ agents: state.agents }));
  const workspaceReady = useMemo(
    () =>
      isAgentChatReady(
        agents.find((agent) => agent.agent_id === agentId)?.state,
      ),
    [agentId, agents],
  );

  const { viewMode, setViewMode, showCardView } = useCardTableView("card");
  const [refreshing, setRefreshing] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [editingSkill, setEditingSkill] = useState<SkillDetail | null>(null);
  const [pushSkill, setPushSkill] = useState<SkillDetail | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [form] = Form.useForm<SkillFormValues>();
  const [selectedSlugs, setSelectedSlugs] = useState<Set<string>>(
    () => new Set(),
  );

  const filteredSkills = useMemo(
    () =>
      skills
        .filter((s) =>
          kind === "builtin" ? s.kind === "builtin" : s.kind === "workspace",
        )
        .slice()
        .sort((a, b) => {
          if (a.enabled && !b.enabled) return -1;
          if (!a.enabled && b.enabled) return 1;
          return a.slug.localeCompare(b.slug);
        }),
    [skills, kind],
  );

  useEffect(() => {
    const live = new Set(filteredSkills.map((skill) => skill.slug));
    setSelectedSlugs((current) => {
      const next = new Set([...current].filter((slug) => live.has(slug)));
      return next.size === current.size ? current : next;
    });
  }, [filteredSkills]);

  const selectedSkills = useMemo(
    () => filteredSkills.filter((skill) => selectedSlugs.has(skill.slug)),
    [filteredSkills, selectedSlugs],
  );
  const allSelected =
    filteredSkills.length > 0 &&
    selectedSkills.length === filteredSkills.length;

  const toggleSelected = (slug: string) => {
    setSelectedSlugs((current) => {
      const next = new Set(current);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedSlugs(
      allSelected
        ? new Set()
        : new Set(filteredSkills.map((skill) => skill.slug)),
    );
  };

  const onViewChange = (value: string | number) => {
    setViewMode(value === "table" ? "table" : "card");
  };

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchSkills();
    } finally {
      setRefreshing(false);
    }
  }, [fetchSkills]);

  const handleCreate = () => {
    setEditingSkill(null);
    form.resetFields();
    setDrawerOpen(true);
  };

  const handleEdit = async (skill: SkillSpec) => {
    const detail = await getDetail(skill.slug);
    if (detail) {
      setEditingSkill(detail);
      setDrawerOpen(true);
    }
  };

  const handleToggleEnabled = async (
    skill: SkillSpec,
    e?: React.MouseEvent,
  ) => {
    e?.stopPropagation();
    await toggleEnabled(skill);
  };

  const handleDelete = async (skill: SkillSpec, e?: React.MouseEvent) => {
    e?.stopPropagation();
    await deleteSkill(skill);
  };

  const handleDrawerClose = () => {
    setDrawerOpen(false);
    setEditingSkill(null);
  };

  const handleSubmit = async (values: SkillFormValues) => {
    const content = values.content ?? "";
    const ok = editingSkill
      ? await updateSkill(editingSkill.slug, content)
      : await createSkill(values.name, content);
    if (ok) setDrawerOpen(false);
  };

  const listContent =
    loading && skills.length === 0 ? (
      <CardSkeleton count={6} />
    ) : filteredSkills.length === 0 ? (
      kind === "builtin" ? (
        <StreamSetupGuide
          wide
          plain
          icon={<OctopEmptyMascot />}
          title={t("skills.builtinEmptyTitle")}
          description={t("skills.builtinEmptyDesc")}
          steps={[
            {
              label: t("skills.builtinEmptyStepReady"),
              detail: t("skills.builtinEmptyStepReadyDetail"),
            },
            {
              label: t("skills.builtinEmptyStepUse"),
              detail: t("skills.builtinEmptyStepUseDetail"),
            },
          ]}
        />
      ) : (
        <StreamSetupGuide
          wide
          plain
          icon={<OctopEmptyMascot />}
          title={t("skills.customEmptyTitle")}
          description={t("skills.customEmptyDesc")}
          steps={[
            {
              label: t("skills.customEmptyStepCreate"),
              detail: t("skills.customEmptyStepCreateDetail"),
            },
            {
              label: t("skills.customEmptyStepImport"),
              detail: t("skills.customEmptyStepImportDetail"),
            },
            {
              label: t("skills.customEmptyStepUse"),
              detail: t("skills.customEmptyStepUseDetail"),
            },
          ]}
          primaryAction={{
            label: t("skills.createSkill"),
            onClick: handleCreate,
            icon: <Plus size={14} />,
          }}
          secondaryAction={{
            label: t("skills.importSkills"),
            onClick: () => setImportModalOpen(true),
            icon: <Download size={14} />,
            type: "default",
          }}
        />
      )
    ) : showCardView ? (
      <div className={CHANNEL_WIDTH_GRID_CLASS}>
        {filteredSkills.map((skill) => (
          <SkillCard
            key={`${skill.kind}-${skill.slug}`}
            skill={skill}
            isHover={hoverKey === skill.slug}
            onClick={() => void handleEdit(skill)}
            onMouseEnter={() => setHoverKey(skill.slug)}
            onMouseLeave={() => setHoverKey(null)}
            onToggleEnabled={(e) => void handleToggleEnabled(skill, e)}
            onDelete={
              kind === "custom" ? (e) => void handleDelete(skill, e) : undefined
            }
            selected={kind === "custom" && selectedSlugs.has(skill.slug)}
            onToggleSelected={
              kind === "custom" ? () => toggleSelected(skill.slug) : undefined
            }
          />
        ))}
      </div>
    ) : (
      <SkillsTable
        skills={filteredSkills}
        kind={kind}
        onView={(skill) => void handleEdit(skill)}
        onToggleEnabled={(skill) => void handleToggleEnabled(skill)}
        onDelete={
          kind === "custom" ? (skill) => void handleDelete(skill) : undefined
        }
        selectedSlugs={kind === "custom" ? selectedSlugs : undefined}
        onSelectedSlugsChange={
          kind === "custom"
            ? (slugs) => setSelectedSlugs(new Set(slugs))
            : undefined
        }
      />
    );

  return (
    <>
      <div className={GRID_TOOLBAR_CLASS}>
        <span className={GRID_COUNT_CLASS}>
          {kind === "custom" && showCardView && filteredSkills.length > 0 ? (
            <Checkbox
              checked={allSelected}
              indeterminate={selectedSkills.length > 0 && !allSelected}
              onChange={toggleSelectAll}
            >
              {t("skills.totalCount", { count: filteredSkills.length })}
            </Checkbox>
          ) : (
            t("skills.totalCount", { count: filteredSkills.length })
          )}
        </span>
        <div className={GRID_TOOLBAR_RIGHT_CLASS}>
          <Segmented
            size="small"
            value={viewMode}
            onChange={onViewChange}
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
                    <List size={14} />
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
              disabled={refreshing || loading}
            >
              <RefreshCw
                size={14}
                className={refreshing ? SPINNING_CLASS : undefined}
              />
            </button>
          </Tooltip>
          {kind === "custom" ? (
            <>
              <button
                type="button"
                className={TOOLBAR_BTN_CLASS}
                disabled={selectedSkills.length === 0}
                onClick={() =>
                  void exportSkills(selectedSkills.map((skill) => skill.slug))
                }
                data-responsive-icon-btn="true"
                title={t("skills.exportSelected", {
                  count: selectedSkills.length,
                })}
                aria-label={t("skills.exportSelected", {
                  count: selectedSkills.length,
                })}
              >
                <FileDown size={14} />
                <span className="octop-btn-label">
                  {t("skills.exportSelected", { count: selectedSkills.length })}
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
                title={t("skills.createSkill")}
                aria-label={t("skills.createSkill")}
                onClick={handleCreate}
              >
                <Plus size={14} />
                <span className="octop-btn-label">
                  {t("skills.createSkill")}
                </span>
              </button>
            </>
          ) : null}
        </div>
      </div>

      {kind === "custom" ? (
        <SkillImportModal
          open={importModalOpen}
          importing={importing}
          onClose={() => setImportModalOpen(false)}
          onImportUrl={importFromUrl}
          onImportZip={importFromZip}
        />
      ) : null}

      <div className={SKILLS_LIST_AREA_CLASS}>{listContent}</div>

      <SkillDrawer
        open={drawerOpen}
        editingSkill={editingSkill}
        form={form}
        agentId={agentId}
        workspaceReady={workspaceReady}
        onClose={handleDrawerClose}
        onSubmit={handleSubmit}
        onPushToPackage={
          canPushToPackage ? (skill) => setPushSkill(skill) : undefined
        }
      />
      {canPushToPackage ? (
        <PushSkillToPackageModal
          open={pushSkill != null}
          agentId={agentId}
          skill={pushSkill}
          onClose={() => setPushSkill(null)}
        />
      ) : null}
    </>
  );
}
