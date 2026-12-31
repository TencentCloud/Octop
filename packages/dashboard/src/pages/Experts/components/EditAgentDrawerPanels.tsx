import { Link } from "react-router-dom";
import {
  Alert,
  Form,
  Input,
  Modal,
  Select,
  Spin,
  Switch,
  message,
} from "@octop/ui";
import {
  acpSessionModeText,
  catalogOffersUnattendedMode,
} from "@/api/modules/acp";
import { request } from "@/api/request";
import { AgentAdvancedConfigFields } from "@/components/AgentAdvancedConfigFields";
import {
  expertPresetSrc,
  isUploadedAvatarUrl,
} from "@/components/AvatarPicker";
import ExpertColorPicker from "@/components/ExpertColorPicker";
import AgentTrajectoryField from "./AgentTrajectoryField";
import { apiErrorMessage } from "@/utils/apiError";
import { octopAgentsApi } from "@/api/modules/octopAgents";
import { CONVERSATION_MODES } from "../../Chat/utils/conversationMode";
import ExpertAvatarPicker from "./ExpertAvatarPicker";
import WorkspaceDrawer from "../../Agent/Workspace/components/WorkspaceDrawer";
import { buildModelSelectOptions } from "@/utils/modelOptions";
import { expertPaletteColor } from "@/utils/expertColor";
import { isCuratedPalette } from "@/styles/themePalettes";
import { metaForFile } from "@/components/iconForName";
import { DEFAULT_SKILL_EMOJI } from "../../Agent/Skills/skillMarkdown";
import FileEditModal from "./FileEditModal";
import WelcomeConfig from "./WelcomeConfig";
import AgentBackendFields from "./AgentBackendFields";
import ManagedRunnerPicker from "./ManagedRunnerPicker";
import RootDirSelect from "./RootDirSelect";
import ExpertComposerDefaultsFields from "@/components/ExpertComposerDefaultsFields";
import SkillCatalogDrawer from "./SkillCatalogDrawer";
import SubagentCatalogDrawer from "./SubagentCatalogDrawer";
import ExpertTextAssistField from "./expertDrawer/ExpertTextAssistField";
import ExpertDrawerSection from "./expertDrawer/ExpertDrawerSection";
import { runtimeSettingsFields } from "./expertDrawer/runtimeSettingsFields";
import ExpertSettingsDrawer from "./expertDrawer/ExpertSettingsDrawer";
import ExpertResourceRow from "./expertDrawer/ExpertResourceRow";
import ExpertFieldLabel from "./expertDrawer/ExpertFieldLabel";
import { SECTION_IDS } from "./expertDrawer/sectionIds";
import {
  ED_FORM_AREA_CLASS,
  ED_ROW_EMPTY_CLASS,
  ED_ROW_ICON_IMG_CLASS,
  ED_ROW_LIST_CLASS,
} from "./expertDrawer/expertDrawerStyles";
import {
  RUNNER_FIELD_LABEL_CLASS,
  RUNNER_MANAGE_LINK_CLASS,
} from "../expertStyles";
import { subagentFilePath } from "./editAgentDrawerShared";
import type { EditAgentDrawerState } from "./useEditAgentDrawerState";
import type { EditAgentDrawerActions } from "./useEditAgentDrawerActions";

export function EditAgentDrawerPanels({
  kbPage,
}: {
  kbPage: EditAgentDrawerState & EditAgentDrawerActions;
}) {
  const {
    addPathMapping,
    agent,
    agentSkills,
    agentSubagents,
    avatarBusy,
    backendChoice,
    backends,
    backendsLoading,
    chatReady,
    colorPalette,
    confirmDeleteConfigFile,
    confirmDeleteSkill,
    confirmDeleteSubagent,
    confirmListRename,
    displayName,
    editingFile,
    expertVisibilityField,
    fileModalOpen,
    filesLoading,
    form,
    i18n,
    iconUrl,
    installedSubagentSlugs,
    listRenameOpen,
    listRenameSaving,
    listRenameValue,
    loading,
    models,
    modelsLoading,
    openFileEditor,
    openListRename,
    pathMappings,
    refresh,
    reloadSkills,
    reloadSubagents,
    remote,
    removePathMapping,
    runnerChoices,
    runnersReady,
    runtimeOpen,
    saving,
    sessionModes,
    setAvatarBusy,
    setColorPalette,
    setFileModalOpen,
    setIconUrl,
    setListRenameOpen,
    setListRenameValue,
    setRuntimeOpen,
    setSkillCatalogOpen,
    setSubagentCatalogOpen,
    setWorkspaceDrawerOpen,
    setWorkspaceSettingsOpen,
    skillCatalogOpen,
    skillDisplayName,
    skillPackages,
    skillPackagesLoading,
    skillPackagesSupported,
    subagentCatalogOpen,
    t,
    updatePathMapping,
    welcomeConfigRef,
    workspaceDrawerOpen,
    workspaceFiles,
    workspaceSettingsOpen,
  } = kbPage;
  return (
    <>
      {loading ? (
        <div style={{ display: "flex", justifyContent: "center", padding: 40 }}>
          <Spin />
        </div>
      ) : (
        <>
          {remote ? (
            <Alert
              type="info"
              showIcon
              className="mx-4 mt-4"
              message={t("chat.remoteExpert.editBanner")}
              style={{ marginBottom: 16 }}
            />
          ) : null}
          <Form
            form={form}
            layout="vertical"
            size="middle"
            className={ED_FORM_AREA_CLASS}
          >
            {/* ── Identity ─────────────────────────────────────── */}
            <ExpertDrawerSection id={SECTION_IDS.identity}>
              <Form.Item
                label={t("experts.avatar")}
                tooltip={t("experts.avatarHint")}
              >
                <ExpertAvatarPicker
                  iconUrl={iconUrl}
                  iconName={agent.icon_name}
                  color={
                    isCuratedPalette(colorPalette)
                      ? expertPaletteColor(colorPalette)
                      : colorPalette
                  }
                  disabled={avatarBusy}
                  onPick={(file) => {
                    void (async () => {
                      setAvatarBusy(true);
                      try {
                        const result = await octopAgentsApi.uploadAvatar(
                          agent.agent_id,
                          file,
                        );
                        setIconUrl(result.icon_url);
                        await refresh({ silent: true, force: true });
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
                  }}
                  onSelectPreset={(presetId) => {
                    void (async () => {
                      setAvatarBusy(true);
                      try {
                        if (isUploadedAvatarUrl(iconUrl)) {
                          await octopAgentsApi.deleteAvatar(agent.agent_id);
                        }
                        const nextUrl = expertPresetSrc(presetId ?? "default");
                        await request(`/agents/${agent.agent_id}`, {
                          method: "PATCH",
                          body: JSON.stringify({ icon_url: nextUrl }),
                        });
                        setIconUrl(nextUrl);
                        await refresh({ silent: true, force: true });
                      } catch (err) {
                        message.error(
                          apiErrorMessage(
                            err,
                            t("experts.avatarUploadFailed"),
                            t,
                          ),
                        );
                      } finally {
                        setAvatarBusy(false);
                      }
                    })();
                  }}
                  onRemove={() => {
                    void (async () => {
                      setAvatarBusy(true);
                      try {
                        await octopAgentsApi.deleteAvatar(agent.agent_id);
                        setIconUrl(null);
                        await refresh({ silent: true, force: true });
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
                    })();
                  }}
                />
              </Form.Item>
              <Form.Item
                label={t("experts.color")}
                tooltip={t("experts.colorHint")}
              >
                <ExpertColorPicker
                  value={colorPalette}
                  onChange={setColorPalette}
                />
              </Form.Item>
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
                kind="expert.description"
              >
                <Input.TextArea autoSize={{ minRows: 2 }} />
              </ExpertTextAssistField>
              {agent.kind === "managed" ? null : (
                <>
                  <Form.Item
                    name="conversation_mode"
                    label={t("experts.defaultModeLabel")}
                    tooltip={t("experts.defaultModeHint")}
                  >
                    <Select
                      options={CONVERSATION_MODES.map((mode) => ({
                        value: mode,
                        label: t(`chat.conversationMode.${mode}`),
                      }))}
                    />
                  </Form.Item>
                  <Form.Item
                    name="default_model"
                    label={t("experts.defaultModelLabel")}
                  >
                    <Select
                      loading={modelsLoading}
                      placeholder={t("experts.defaultModelPlaceholder")}
                      options={buildModelSelectOptions(
                        models,
                        t("experts.defaultModelAuto"),
                      )}
                      showSearch
                      filterOption={(input, opt) =>
                        ((opt?.label as string) ?? "")
                          .toLowerCase()
                          .includes(input.toLowerCase())
                      }
                    />
                  </Form.Item>
                </>
              )}
              {expertVisibilityField}
            </ExpertDrawerSection>

            {/* ── Skills & resources ───────────────────────────── */}
            <ExpertDrawerSection id={SECTION_IDS.resources}>
              {agent.kind === "managed" ? (
                <>
                  <Form.Item
                    name="skill_package_ids"
                    label={t("experts.skillPackagesLabel")}
                    tooltip={t("experts.managedSkillPackagesHint")}
                  >
                    <Select
                      mode="multiple"
                      allowClear
                      loading={skillPackagesLoading}
                      options={skillPackages.map((pack) => ({
                        value: pack.id,
                        label: pack.name,
                      }))}
                      placeholder={t("experts.skillPackagesPlaceholder")}
                    />
                  </Form.Item>
                </>
              ) : (
                <>
                  <ExpertComposerDefaultsFields agentId={agent.agent_id} />
                  <Form.Item
                    name="skill_package_ids"
                    label={t("experts.skillPackagesLabel")}
                    tooltip={
                      skillPackagesSupported
                        ? t("experts.skillPackagesHint")
                        : t("experts.skillPackagesUnsupportedHint")
                    }
                  >
                    <Select
                      mode="multiple"
                      allowClear
                      disabled={!skillPackagesSupported}
                      loading={skillPackagesLoading}
                      options={skillPackages.map((pack) => ({
                        value: pack.id,
                        label: pack.name,
                      }))}
                      placeholder={t("experts.skillPackagesPlaceholder")}
                    />
                  </Form.Item>
                </>
              )}
            </ExpertDrawerSection>

            {agent.kind === "managed" ? (
              <ExpertDrawerSection id={SECTION_IDS.workspace}>
                {runnersReady && runnerChoices.length === 0 ? (
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 16 }}
                    message={t("experts.managed.noRunners")}
                  />
                ) : null}
                <Form.Item
                  name="runner"
                  colon={false}
                  label={
                    <span className={RUNNER_FIELD_LABEL_CLASS}>
                      <span>{t("experts.managed.runner")}</span>
                      <Link to="/acp" className={RUNNER_MANAGE_LINK_CLASS}>
                        {t("experts.managed.manageAcp")}
                      </Link>
                    </span>
                  }
                  rules={[
                    {
                      required: true,
                      message: t("experts.managed.runnerRequired"),
                    },
                  ]}
                >
                  <ManagedRunnerPicker runners={runnerChoices} />
                </Form.Item>
                {sessionModes.length > 0 ? (
                  <Form.Item
                    name="session_mode"
                    label={t("chat.conversationMode.picker")}
                    tooltip={t("experts.managed.sessionModeHint")}
                  >
                    <Select
                      options={sessionModes.map((mode) => ({
                        value: mode.id,
                        label: acpSessionModeText(mode, i18n.language, "name"),
                        title: acpSessionModeText(mode, i18n.language, "hint"),
                      }))}
                    />
                  </Form.Item>
                ) : null}
                {catalogOffersUnattendedMode(sessionModes) ? null : (
                  <Form.Item
                    name="permission_mode"
                    label={t("experts.managed.yolo")}
                    valuePropName="checked"
                    tooltip={t("experts.managed.yoloHint")}
                  >
                    <Switch size="small" />
                  </Form.Item>
                )}
              </ExpertDrawerSection>
            ) : null}

            <ExpertDrawerSection id={SECTION_IDS.advanced} compact>
              <Form.Item name="welcome_message" noStyle>
                <WelcomeConfig
                  key={agent.agent_id}
                  ref={welcomeConfigRef}
                  agentId={chatReady ? agent.agent_id : undefined}
                  showPrompts={chatReady}
                  editing
                  disabled={saving}
                />
              </Form.Item>
              <ExpertSettingsDrawer
                title={t("experts.expertFilesAccessTitle")}
                summary={t(
                  agent.kind === "managed"
                    ? "experts.managedWorkspaceAccessSummary"
                    : "experts.workspaceAccessSummary",
                )}
                open={workspaceSettingsOpen}
                onOpenChange={setWorkspaceSettingsOpen}
              >
                {chatReady && agent.kind !== "managed" ? (
                  <Form.Item
                    label={
                      <ExpertFieldLabel
                        label={t("experts.mdFilesTitle")}
                        tooltip={t("experts.promptFilesHint")}
                        action={t("experts.openWorkspace")}
                        onAction={() => {
                          setWorkspaceSettingsOpen(false);
                          setWorkspaceDrawerOpen(true);
                        }}
                      />
                    }
                  >
                    {filesLoading ? (
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "center",
                          padding: "16px 0",
                        }}
                      >
                        <Spin size="small" />
                      </div>
                    ) : workspaceFiles.length === 0 ? (
                      <div className={ED_ROW_EMPTY_CLASS}>
                        {t("experts.noWorkspaceFiles")}
                      </div>
                    ) : (
                      <div className={ED_ROW_LIST_CLASS}>
                        {workspaceFiles.map((file) => {
                          const basename = displayName(file);
                          const meta = metaForFile(basename, t);
                          return (
                            <ExpertResourceRow
                              key={file}
                              icon={meta.icon}
                              iconStyle={{
                                color: meta.color,
                                background: `${meta.color}1a`,
                              }}
                              label={meta.label}
                              secondary={basename}
                              hint={t("experts.editFile")}
                              onOpen={() => openFileEditor(file)}
                              menuItems={[
                                {
                                  key: "rename",
                                  label: t("workspace.rename"),
                                  onClick: () => openListRename(file, "config"),
                                },
                                {
                                  key: "delete",
                                  label: t("common.delete"),
                                  danger: true,
                                  onClick: () => confirmDeleteConfigFile(file),
                                },
                              ]}
                              menuLabel={t("common.more")}
                            />
                          );
                        })}
                      </div>
                    )}
                  </Form.Item>
                ) : null}
                {chatReady && agent.kind !== "managed" ? (
                  <>
                    <Form.Item
                      label={
                        <ExpertFieldLabel
                          label={t("experts.skillFilesTitle", {
                            count: agentSkills.length,
                          })}
                          action={t("experts.manageSkills")}
                          onAction={() => setSkillCatalogOpen(true)}
                        />
                      }
                    >
                      {agentSkills.length === 0 ? (
                        <div className={ED_ROW_EMPTY_CLASS}>
                          {t("experts.noSkillFiles")}
                        </div>
                      ) : (
                        <div className={ED_ROW_LIST_CLASS}>
                          {agentSkills.map((skill) => {
                            const iconUrl = skill.icon_url?.trim();
                            const label = skillDisplayName(skill);
                            return (
                              <ExpertResourceRow
                                key={skill.slug ?? skill.name}
                                icon={
                                  iconUrl ? (
                                    <img
                                      src={iconUrl}
                                      alt={label}
                                      className={ED_ROW_ICON_IMG_CLASS}
                                    />
                                  ) : (
                                    skill.emoji?.trim() || DEFAULT_SKILL_EMOJI
                                  )
                                }
                                iconStyle={{
                                  color: "#8B5CF6",
                                  background: iconUrl
                                    ? "transparent"
                                    : "#8B5CF61a",
                                }}
                                label={label}
                                secondary={skill.description || "SKILL.md"}
                                secondaryIsPath={false}
                                hint={t("experts.editFile")}
                                onOpen={() =>
                                  openFileEditor(
                                    `/skills/${skill.slug ?? skill.name}/SKILL.md`,
                                  )
                                }
                                menuItems={[
                                  {
                                    key: "delete",
                                    label: t("common.delete"),
                                    danger: true,
                                    onClick: () => confirmDeleteSkill(skill),
                                  },
                                ]}
                                menuLabel={t("common.more")}
                              />
                            );
                          })}
                        </div>
                      )}
                    </Form.Item>
                    <Form.Item
                      label={
                        <ExpertFieldLabel
                          label={t("experts.subagentFilesTitle", {
                            count: agentSubagents.length,
                          })}
                          action={t("experts.manageSubagents")}
                          onAction={() => setSubagentCatalogOpen(true)}
                        />
                      }
                    >
                      {agentSubagents.length === 0 ? (
                        <div className={ED_ROW_EMPTY_CLASS}>
                          {t("experts.noSubagentFiles")}
                        </div>
                      ) : (
                        <div className={ED_ROW_LIST_CLASS}>
                          {agentSubagents.map((subagent) => (
                            <ExpertResourceRow
                              key={subagent.slug}
                              icon={subagent.emoji ?? "🤖"}
                              iconStyle={{
                                color: "#6366f1",
                                background: "#6366f11a",
                              }}
                              label={subagent.name}
                              secondary={
                                subagent.description ||
                                subagent.path.replace(/^\//, "")
                              }
                              secondaryIsPath={!subagent.description}
                              hint={t("experts.editFile")}
                              onOpen={() =>
                                openFileEditor(subagentFilePath(subagent.path))
                              }
                              menuItems={[
                                {
                                  key: "rename",
                                  label: t("workspace.rename"),
                                  onClick: () =>
                                    openListRename(
                                      subagentFilePath(subagent.path),
                                      "subagent",
                                    ),
                                },
                                {
                                  key: "delete",
                                  label: t("common.delete"),
                                  danger: true,
                                  onClick: () =>
                                    confirmDeleteSubagent(subagent),
                                },
                              ]}
                              menuLabel={t("common.more")}
                            />
                          ))}
                        </div>
                      )}
                    </Form.Item>
                  </>
                ) : null}
                <AgentTrajectoryField />
                {agent.kind === "managed" ? (
                  <Form.Item
                    name="workspace_dir"
                    label={t("experts.workspaceDir")}
                    tooltip={t("experts.workspaceDirImmutableHint")}
                  >
                    <RootDirSelect disabled />
                  </Form.Item>
                ) : (
                  <AgentBackendFields
                    backends={backends}
                    backendsLoading={backendsLoading}
                    backendChoice={backendChoice}
                    pathMappings={pathMappings}
                    rootDirMode="edit"
                    disabled
                    skipHostFilesystem={remote}
                    onAddPathMapping={addPathMapping}
                    onRemovePathMapping={removePathMapping}
                    onUpdatePathMapping={updatePathMapping}
                  />
                )}
                <SubagentCatalogDrawer
                  agentId={agent.agent_id}
                  agentState={agent.state}
                  open={subagentCatalogOpen}
                  installedSlugs={installedSubagentSlugs}
                  onClose={() => setSubagentCatalogOpen(false)}
                  onInstalled={() => {
                    void reloadSubagents();
                  }}
                />
                <SkillCatalogDrawer
                  agentId={agent.agent_id}
                  open={skillCatalogOpen}
                  onClose={() => {
                    setSkillCatalogOpen(false);
                    void reloadSkills();
                  }}
                />
                <FileEditModal
                  open={fileModalOpen}
                  agentId={agent.agent_id}
                  filePath={editingFile}
                  onClose={() => setFileModalOpen(false)}
                  onSaved={() => {
                    /* file saved */
                  }}
                />
              </ExpertSettingsDrawer>
              {agent.kind === "managed" ? null : (
                <ExpertSettingsDrawer
                  title={t("experts.advancedOptions")}
                  summary={t("experts.runtimeSettingsSummary")}
                  fields={runtimeSettingsFields}
                  open={runtimeOpen}
                  onOpenChange={setRuntimeOpen}
                >
                  <AgentAdvancedConfigFields
                    grouped
                    models={models}
                    focusCompact={kbPage.focusCompact}
                  />
                </ExpertSettingsDrawer>
              )}
            </ExpertDrawerSection>
          </Form>
        </>
      )}
      <WorkspaceDrawer
        agentId={agent.agent_id}
        agent={agent}
        open={workspaceDrawerOpen}
        onClose={() => setWorkspaceDrawerOpen(false)}
      />
      <Modal
        title={t("workspace.rename")}
        open={listRenameOpen}
        onCancel={() => {
          if (!listRenameSaving) setListRenameOpen(false);
        }}
        onOk={() => void confirmListRename()}
        okText={t("common.save")}
        cancelText={t("common.cancel")}
        confirmLoading={listRenameSaving}
      >
        <Input
          value={listRenameValue}
          onChange={(e) => setListRenameValue(e.target.value)}
          onPressEnter={() => void confirmListRename()}
          autoFocus
        />
      </Modal>
    </>
  );
}
