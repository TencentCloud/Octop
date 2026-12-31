import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Alert,
  Button,
  Form,
  Input,
  Select,
  Spin,
} from "@octop/ui";
import {
  teamsApi,
  type TeamRecord,
  type TeamTemplateFile,
} from "@/api/modules/teams";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import { splitExpertAvatarUrl } from "@/components/AvatarPicker";
import {
  ResourceVisibilityFormItem,
  useResourceVisibilityAvailable,
} from "@/components/ResourceVisibilityFields";
import type { OctopAgent } from "@/context/AgentContext";
import { useAgentFormResources } from "@/hooks/useAgentFormResources";
import { useCurrentUser, useCurrentUserStore } from "@/hooks/useCurrentUser";
import {
  buildModelSelectOptions,
  defaultModelToForm,
  MODEL_AUTO_VALUE,
} from "@/utils/modelOptions";
import { TEAM_AVATAR_URL } from "@/utils/teamAgent";
import {
  DEFAULT_BACKEND,
  defaultCreateBackendChoice,
  type PathMapping,
} from "@/utils/agentBackendForm";
import AgentBackendFields from "./AgentBackendFields";
import { metaForFile } from "@/components/iconForName";
import TeamMemberPicker, {
  mergeTeamPickerExperts,
  selectedRosterIds,
  type TeamMemberOption,
} from "./TeamMemberPicker";
import { TeamAvatarField } from "./TeamAvatarField";
import {
  audienceFromTeam,
  loadTeamForEdit,
  submitTeamForm,
  type TeamFormValues,
} from "./teamDrawerHelpers";
import ExpertSettingsDrawer from "./expertDrawer/ExpertSettingsDrawer";
import { expertDrawerWidth } from "./expertDrawer/expertDrawerWidth";
import ExpertTextAssistField from "./expertDrawer/ExpertTextAssistField";
import ExpertDrawerSection from "./expertDrawer/ExpertDrawerSection";
import ExpertFilePreviewList from "./expertDrawer/ExpertFilePreviewList";
import { SECTION_IDS } from "./expertDrawer/sectionIds";
import {
  ED_DRAWER_CLASS,
  ED_FORM_AREA_CLASS,
} from "./expertDrawer/expertDrawerStyles";

interface TeamDrawerProps {
  open: boolean;
  mode: "create" | "edit";
  team?: OctopAgent | null;
  experts: OctopAgent[];
  onClose: () => void;
  onSaved: (team: TeamRecord) => void;
  /** Edit mode: sample icon / upload already persisted; refresh the team card. */
  onIconUrlChange?: (agentId: string, iconUrl: string) => void;
}

export default function TeamDrawer({
  open,
  mode,
  team,
  experts,
  onClose,
  onSaved,
  onIconUrlChange,
}: TeamDrawerProps) {
  const { t } = useTranslation();
  const currentUser = useCurrentUser();
  const currentUserStore = useCurrentUserStore();
  const allowedBackendTypes = currentUser?.allowed_backend_types;
  const createBackendChoice = defaultCreateBackendChoice(
    allowedBackendTypes,
    currentUser?.default_backend_type,
  );
  const [form] = Form.useForm<TeamFormValues>();
  const { models, modelsLoading, backends, backendsLoading } =
    useAgentFormResources(open);
  const [submitting, setSubmitting] = useState(false);
  const [pathMappings, setPathMappings] = useState<PathMapping[]>([]);
  const [templateFiles, setTemplateFiles] = useState<TeamTemplateFile[]>([]);
  const [templateLoading, setTemplateLoading] = useState(false);
  // A list snapshot is for display only. PATCH replaces the entire roster.
  const [roster, setRoster] = useState<{
    teamId: string;
    error?: string;
  } | null>(null);
  const rosterReady =
    mode === "create" ||
    (roster !== null &&
      roster.teamId === team?.agent_id &&
      roster.error === undefined);
  const [rosterExtras, setRosterExtras] = useState<TeamMemberOption[]>([]);
  const [visibility, setVisibility] = useState<ResourceVisibilityMode>("owner");
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const sharingAvailable = useResourceVisibilityAvailable({
    allowOwner: true,
    visibility,
  });
  const [iconUrl, setIconUrl] = useState<string | null>(TEAM_AVATAR_URL);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const iconTouchedRef = useRef(false);
  const pickerExperts = useMemo(
    () => mergeTeamPickerExperts(experts, rosterExtras),
    [experts, rosterExtras],
  );
  const backendChoice =
    Form.useWatch("backend_choice", form) ?? DEFAULT_BACKEND;

  useEffect(() => {
    setRoster(null);
    setRosterExtras([]);
    if (!open) {
      iconTouchedRef.current = false;
      setPathMappings([]);
      setVisibility("owner");
      setGroupIds([]);
      return;
    }
    iconTouchedRef.current = false;
    const audience =
      mode === "edit" ? audienceFromTeam(team) : audienceFromTeam(null);
    setVisibility(audience.visibility);
    setGroupIds(audience.groupIds);
    if (mode === "edit" && team) {
      form.setFieldsValue({
        name: team.name,
        description: team.description ?? "",
        default_model: defaultModelToForm(team.default_model),
        welcome_message: team.welcome_message ?? "",
        member_ids: [],
        backend_choice: DEFAULT_BACKEND,
        composite_default: DEFAULT_BACKEND,
        root_dir: undefined,
        workspace_dir: "",
      });
      setPathMappings([]);
      setIconUrl(team.icon_url?.trim() || TEAM_AVATAR_URL);
      setAvatarFile(null);
      let cancelled = false;
      loadTeamForEdit({
        teamId: team.agent_id,
        isCancelled: () => cancelled,
        isIconTouched: () => iconTouchedRef.current,
        getViewerId: () => currentUserStore.getState().user?.id,
        setPathMappings,
        setIconUrl,
        setRoster,
        setRosterExtras,
        setFormValues: (values) => form.setFieldsValue(values),
        t,
      });
      return () => {
        cancelled = true;
      };
    }
    form.setFieldsValue({
      name: "",
      description: "",
      default_model: MODEL_AUTO_VALUE,
      welcome_message: t("experts.teams.welcomeDefault"),
      member_ids: [],
      backend_choice: createBackendChoice,
      composite_default: DEFAULT_BACKEND,
      root_dir: undefined,
      workspace_dir: "",
      workspace_dir_auto: "",
    });
    setPathMappings([]);
    setIconUrl(TEAM_AVATAR_URL);
    setAvatarFile(null);
  }, [createBackendChoice, currentUserStore, form, mode, open, t, team]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setTemplateLoading(true);
    teamsApi
      .templateFiles()
      .then((files) => {
        if (!cancelled) setTemplateFiles(files);
      })
      .catch(() => {
        if (!cancelled) setTemplateFiles([]);
      })
      .finally(() => {
        if (!cancelled) setTemplateLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const hasNoModels = !modelsLoading && models.length === 0;
  const { imageUrl, presetId } = splitExpertAvatarUrl(iconUrl);

  const addPathMapping = () =>
    setPathMappings((prev) => [...prev, { path: "", backend: "" }]);
  const removePathMapping = (index: number) =>
    setPathMappings((prev) => prev.filter((_, i) => i !== index));
  const updatePathMapping = (
    index: number,
    field: keyof PathMapping,
    value: string,
  ) =>
    setPathMappings((prev) =>
      prev.map((mapping, i) =>
        i === index ? { ...mapping, [field]: value } : mapping,
      ),
    );

  const handleSubmit = async () => {
    if (!rosterReady) return;
    const values = await form.validateFields().catch(() => undefined);
    if (!values) return;
    const autoWorkspaceDir =
      mode === "create" ? form.getFieldValue("workspace_dir_auto") : undefined;
    await submitTeamForm({
      mode,
      team,
      values,
      autoWorkspaceDir,
      pathMappings,
      avatarFile,
      iconUrl,
      pickerExperts,
      visibility,
      groupIds,
      setSubmitting,
      onSaved,
      t,
    });
  };

  const templatePreviewFiles = templateFiles.map((file) => ({
    key: file.name,
    label: metaForFile(file.name, t).label,
    path: file.name,
    content: file.content,
  }));

  const backendFields = (
    <AgentBackendFields
      backends={backends}
      backendsLoading={backendsLoading}
      backendChoice={backendChoice}
      pathMappings={pathMappings}
      rootDirMode={mode === "edit" ? "edit" : "create"}
      disabled={mode === "edit"}
      onAddPathMapping={addPathMapping}
      onRemovePathMapping={removePathMapping}
      onUpdatePathMapping={updatePathMapping}
    />
  );

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className={`${ED_DRAWER_CLASS} sm:max-w-none`}
        style={{ width: expertDrawerWidth, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {mode === "edit"
              ? t("experts.teams.editTitle")
              : t("experts.teams.createTitle")}
          </SheetTitle>
        </SheetHeader>
        <div className="octop-drawer-body min-h-0 flex-1 overflow-y-auto text-sm">
          {hasNoModels && (
            <Alert
              type="warning"
              showIcon
              className="mx-4 mt-4"
              message={t("experts.noModelsWarning")}
              action={
                <a href="/admin/models" style={{ whiteSpace: "nowrap" }}>
                  {t("experts.goToAdmin")}
                </a>
              }
              style={{ marginBottom: 16 }}
            />
          )}

          <Form
            form={form}
            layout="vertical"
            size="middle"
            className={ED_FORM_AREA_CLASS}
          >
            {/* ── Identity (teams have no color) ─────────────────── */}
            <ExpertDrawerSection id={SECTION_IDS.identity}>
              <TeamAvatarField
                mode={mode}
                team={team}
                imageUrl={imageUrl}
                presetId={presetId}
                iconUrl={iconUrl}
                avatarFile={avatarFile}
                disabled={submitting || avatarBusy}
                onTouch={() => {
                  iconTouchedRef.current = true;
                }}
                setAvatarFile={setAvatarFile}
                setIconUrl={setIconUrl}
                setAvatarBusy={setAvatarBusy}
                onIconUrlChange={onIconUrlChange}
              />
              <Form.Item
                name="name"
                label={t("experts.agentName")}
                rules={[
                  { required: true, message: t("experts.pleaseEnterName") },
                ]}
              >
                <Input />
              </Form.Item>
              <ExpertTextAssistField
                name="description"
                label={t("experts.agentDescription")}
                kind="team.description"
              >
                <Input.TextArea autoSize={{ minRows: 2 }} />
              </ExpertTextAssistField>
              {mode === "create" ? backendFields : null}
              <Form.Item
                name="default_model"
                label={t("experts.defaultModelLabel")}
              >
                <Select
                  loading={modelsLoading}
                  options={buildModelSelectOptions(
                    models,
                    t("experts.defaultModelAuto"),
                  )}
                  placeholder={t("experts.defaultModelPlaceholder")}
                  showSearch
                  optionFilterProp="label"
                />
              </Form.Item>
            </ExpertDrawerSection>

            {/* ── Skills & resources (members are the team's capability) ── */}
            <ExpertDrawerSection id={SECTION_IDS.resources}>
              {rosterReady ? (
                <Form.Item
                  name="member_ids"
                  label={t("experts.teams.members")}
                  tooltip={t("experts.teams.membersHint")}
                  rules={[
                    {
                      required: true,
                      message: t("experts.teams.membersMin"),
                      validator: async (_, value: string[]) => {
                        if (
                          selectedRosterIds(value, pickerExperts).length < 2
                        ) {
                          throw new Error(t("experts.teams.membersMin"));
                        }
                      },
                    },
                  ]}
                >
                  <TeamMemberPicker experts={pickerExperts} />
                </Form.Item>
              ) : roster?.error ? (
                <Alert type="error" showIcon message={roster.error} />
              ) : (
                <Spin size="small" />
              )}
              {sharingAvailable ? (
                <ResourceVisibilityFormItem
                  allowOwner
                  visibility={visibility}
                  groupIds={groupIds}
                  tooltip={t("experts.teams.visibilityHint")}
                  onChange={(next) => {
                    setVisibility(next.visibility);
                    setGroupIds(
                      next.visibility === "groups" ? next.groupIds : [],
                    );
                  }}
                />
              ) : null}
            </ExpertDrawerSection>

            <ExpertDrawerSection id={SECTION_IDS.advanced}>
              <ExpertTextAssistField
                name="welcome_message"
                label={t("experts.pageConfigTitle")}
                tooltip={t(
                  mode === "edit"
                    ? "experts.editWelcomeHint"
                    : "experts.createWelcomeHint",
                )}
                kind="team.welcome_message"
              >
                <Input.TextArea
                  autoSize={{ minRows: 2 }}
                  disabled={submitting}
                  placeholder={t("experts.welcomeMessagePlaceholder")}
                />
              </ExpertTextAssistField>
              <ExpertSettingsDrawer
                title={t("experts.teamFilesTitle")}
                summary={t(
                  mode === "edit"
                    ? "experts.teamFilesSummary"
                    : "experts.teamTemplateFilesSummary",
                )}
              >
                <Form.Item
                  label={t("experts.mdFilesTitle")}
                  tooltip={t("experts.teams.mdFilesHint")}
                >
                  {templateLoading ? (
                    <div style={{ textAlign: "center", padding: "16px 0" }}>
                      <Spin size="small" />
                    </div>
                  ) : (
                    <ExpertFilePreviewList files={templatePreviewFiles} />
                  )}
                </Form.Item>
                {mode === "edit" ? backendFields : null}
              </ExpertSettingsDrawer>
            </ExpertDrawerSection>
          </Form>
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            type="primary"
            loading={submitting}
            disabled={hasNoModels || !rosterReady}
            title={hasNoModels ? t("experts.noModelsWarning") : undefined}
            onClick={() => void handleSubmit()}
          >
            {submitting
              ? mode === "edit"
                ? t("experts.savingInProgress")
                : t("experts.creating")
              : mode === "edit"
                ? t("common.save")
                : t("common.create")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
