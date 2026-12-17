import "../experts.css";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { Alert, Button, Form, Input, Select, Spin } from "@/ui";
import { AgentAdvancedConfigFields } from "../../../components/AgentAdvancedConfigFields";
import { expertPresetSrc } from "../../../components/AvatarPicker";
import ExpertColorPicker from "../../../components/ExpertColorPicker";
import AgentTrajectoryField from "./AgentTrajectoryField";
import { expertPaletteColor } from "../../../utils/expertColor";
import { isCuratedPalette } from "../../../styles/themePalettes";
import { MODEL_AUTO_VALUE } from "../../../utils/modelOptions";
import {
  CONVERSATION_MODES,
  DEFAULT_CONVERSATION_MODE,
} from "../../Chat/utils/conversationMode";
import { metaForFile } from "./iconForName";
import AgentBackendFields from "./AgentBackendFields";
import ExpertAvatarPicker from "./ExpertAvatarPicker";
import { ResourceVisibilityFormItem } from "../../../components/ResourceVisibilityFields";
import ExpertComposerDefaultsFields from "./ExpertComposerDefaultsFields";
import WelcomeConfig from "./WelcomeConfig";
import FileEditModal from "./FileEditModal";
import SkillSourcePickerModal from "./SkillSourcePickerModal";
import SubagentSourcePickerModal from "./SubagentSourcePickerModal";
import {
  removeComposerSkill,
  removeComposerSubagent,
  upsertComposerFile,
} from "./composerFiles";
import ExpertTextAssistField from "./expertDrawer/ExpertTextAssistField";
import ExpertDrawerSection from "./expertDrawer/ExpertDrawerSection";
import { runtimeSettingsFields } from "./expertDrawer/runtimeSettingsFields";
import ExpertSettingsDrawer from "./expertDrawer/ExpertSettingsDrawer";
import { expertDrawerWidth } from "./expertDrawer/expertDrawerWidth";
import ExpertResourceRow from "./expertDrawer/ExpertResourceRow";
import ExpertFilePreviewList from "./expertDrawer/ExpertFilePreviewList";
import ExpertFieldLabel from "./expertDrawer/ExpertFieldLabel";
import { SECTION_IDS } from "./expertDrawer/sectionIds";
import {
  ED_DRAWER_CLASS,
  ED_FORM_AREA_CLASS,
  ED_HINT_CLASS,
  ED_ROW_CLASS,
  ED_ROW_EMPTY_CLASS,
  ED_ROW_LABEL_CLASS,
  ED_ROW_LIST_CLASS,
  ED_ROW_MAIN_CLASS,
  ED_ROW_META_CLASS,
  ED_ROW_PATH_CLASS,
  ED_SUBGROUP_TITLE_CLASS,
} from "./expertDrawer/expertDrawerStyles";
import { sourceIcon } from "./useCreateFromExpertDrawer";
import type { CreateFromExpertModel } from "./useCreateFromExpertDrawer";

export function CreateFromExpertDrawerForm({
  kbPage,
}: {
  kbPage: CreateFromExpertModel;
}) {
  const {
    addPathMapping,
    avatarFile,
    avatarPresetId,
    avatarPresetTouched,
    avatarPreview,
    backendChoice,
    backends,
    backendsLoading,
    colorPalette,
    createBlocked,
    detailLoading,
    expertGroupIds,
    expertVisibility,
    form,
    handleCreate,
    handlePickAgentSkill,
    handlePickCatalogSubagent,
    handlePickHubSkill,
    hasNoModels,
    localEditFile,
    localEditPath,
    modelOptions,
    modelsLoading,
    onClose,
    open,
    orderedConfigNames,
    pathMappings,
    pendingHubSkills,
    removePathMapping,
    runtimeOpen,
    selectedSkillSlugs,
    selectedSubagentSlugs,
    setAvatarFile,
    setAvatarPresetId,
    setAvatarPresetTouched,
    setAvatarPreview,
    setColorPalette,
    setExpertGroupIds,
    setExpertVisibility,
    setFileContents,
    setLocalEditPath,
    setPendingCopySkills,
    setPendingHubSkills,
    setRuntimeOpen,
    setSkillPickerOpen,
    setSubagentPickerOpen,
    sharingAvailable,
    skillGroups,
    skillPackages,
    skillPackagesLoading,
    skillPackagesSupported,
    skillPickerOpen,
    skillPreviewGroups,
    source,
    sourceKey,
    subagentFiles,
    subagentPickerOpen,
    subagentPreviewFiles,
    submitting,
    t,
    templatePrompts,
    title,
    updatePathMapping,
    welcomeConfigRef,
  } = kbPage;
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
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {title}
          </SheetTitle>
        </SheetHeader>
        <div className="octop-drawer-body min-h-0 flex-1 overflow-y-auto text-sm">
          {hasNoModels && (
            <Alert
              type="warning"
              showIcon
              className="mx-6"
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
            {/* ── Identity ─────────────────────────────────────── */}
            <ExpertDrawerSection id={SECTION_IDS.identity}>
              <Form.Item
                label={t("experts.avatar")}
                tooltip={t("experts.avatarHint")}
              >
                <ExpertAvatarPicker
                  iconUrl={
                    avatarPreview ??
                    (avatarPresetTouched
                      ? expertPresetSrc(avatarPresetId ?? "default")
                      : sourceIcon(source).iconUrl)
                  }
                  iconName={sourceIcon(source).iconName}
                  color={
                    isCuratedPalette(colorPalette)
                      ? expertPaletteColor(colorPalette)
                      : colorPalette
                  }
                  disabled={submitting}
                  onPick={(file) => {
                    setAvatarFile(file);
                    setAvatarPresetId(null);
                    setAvatarPresetTouched(false);
                    setAvatarPreview((prev) => {
                      if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev);
                      return URL.createObjectURL(file);
                    });
                  }}
                  onSelectPreset={(presetId) => {
                    setAvatarFile(null);
                    setAvatarPresetId(presetId);
                    setAvatarPresetTouched(true);
                    setAvatarPreview((prev) => {
                      if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev);
                      return null;
                    });
                  }}
                  onRemove={
                    avatarFile || avatarPreview
                      ? () => {
                          setAvatarFile(null);
                          setAvatarPreview((prev) => {
                            if (prev?.startsWith("blob:"))
                              URL.revokeObjectURL(prev);
                            return null;
                          });
                        }
                      : undefined
                  }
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
              <Form.Item
                name="agent_id"
                label={t("experts.customIdLabel")}
                tooltip={t("experts.customIdHint")}
                rules={[
                  {
                    validator: (_: unknown, value: string | undefined) => {
                      const v = value?.trim() ?? "";
                      if (!v) return Promise.resolve();
                      if (
                        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,62}[a-zA-Z0-9]$/.test(v)
                      ) {
                        return Promise.reject(
                          new Error(t("experts.customIdInvalid")),
                        );
                      }
                      if (
                        ["api", "admin", "agents", "experts"].includes(
                          v.toLowerCase(),
                        )
                      ) {
                        return Promise.reject(
                          new Error(t("experts.customIdReserved", { id: v })),
                        );
                      }
                      return Promise.resolve();
                    },
                  },
                ]}
              >
                <Input
                  placeholder={t("experts.customIdPlaceholder")}
                  allowClear
                />
              </Form.Item>

              <ExpertTextAssistField
                name="description"
                label={t("experts.agentDescription")}
                kind="expert.description"
              >
                <Input.TextArea autoSize={{ minRows: 2 }} />
              </ExpertTextAssistField>
              <AgentBackendFields
                backends={backends}
                backendsLoading={backendsLoading}
                backendChoice={backendChoice}
                pathMappings={pathMappings}
                rootDirMode="create"
                onAddPathMapping={addPathMapping}
                onRemovePathMapping={removePathMapping}
                onUpdatePathMapping={updatePathMapping}
              />
              <Form.Item
                name="conversation_mode"
                label={t("experts.defaultModeLabel")}
                tooltip={t("experts.defaultModeHint")}
                initialValue={DEFAULT_CONVERSATION_MODE}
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
                initialValue={MODEL_AUTO_VALUE}
              >
                <Select
                  loading={modelsLoading}
                  options={modelOptions}
                  placeholder={t("experts.defaultModelPlaceholder")}
                  showSearch
                  filterOption={(input, opt) =>
                    ((opt?.label as string) ?? "")
                      .toLowerCase()
                      .includes(input.toLowerCase())
                  }
                />
              </Form.Item>
              {sharingAvailable ? (
                <ResourceVisibilityFormItem
                  allowOwner
                  visibility={expertVisibility}
                  groupIds={expertGroupIds}
                  tooltip={t("experts.visibilityHint")}
                  onChange={(next) => {
                    setExpertVisibility(next.visibility);
                    setExpertGroupIds(
                      next.visibility === "groups" ? next.groupIds : [],
                    );
                  }}
                />
              ) : null}
            </ExpertDrawerSection>

            {/* ── Skills & resources ───────────────────────────── */}
            <ExpertDrawerSection id={SECTION_IDS.resources}>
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
              <ExpertComposerDefaultsFields />
            </ExpertDrawerSection>

            <ExpertDrawerSection id={SECTION_IDS.advanced} compact>
              <Form.Item name="welcome_message" noStyle>
                <WelcomeConfig
                  key={sourceKey}
                  ref={welcomeConfigRef}
                  initialPrompts={templatePrompts}
                  templateStatus={detailLoading ? "loading" : "ready"}
                  disabled={detailLoading || submitting}
                />
              </Form.Item>
              <ExpertSettingsDrawer
                title={t("experts.expertFilesAccessTitle")}
                summary={t("experts.expertFilesAccessSummary")}
              >
                <Form.Item
                  label={
                    <ExpertFieldLabel
                      label={t("experts.mdFilesTitle")}
                      tooltip={t("experts.promptFilesHint")}
                    />
                  }
                >
                  {detailLoading ? (
                    <div style={{ textAlign: "center", padding: "16px 0" }}>
                      <Spin size="small" />
                    </div>
                  ) : (
                    <div className={ED_ROW_LIST_CLASS}>
                      {[...orderedConfigNames].map((name) => {
                        const meta = metaForFile(name, t);
                        return (
                          <ExpertResourceRow
                            key={name}
                            icon={meta.icon}
                            iconStyle={{
                              color: meta.color,
                              background: `${meta.color}1a`,
                            }}
                            label={meta.label}
                            secondary={name}
                            hint={t("experts.editFile")}
                            onOpen={() => setLocalEditPath(name)}
                            menuLabel={t("common.more")}
                          />
                        );
                      })}
                    </div>
                  )}
                </Form.Item>
                {/* Skills list (template preview + pending installs), inline previews kept */}
                <Form.Item
                  tooltip={t("experts.skillFilesEditHint")}
                  label={
                    <ExpertFieldLabel
                      label={t("experts.skillFilesTitle", {
                        count: skillGroups.length + pendingHubSkills.length,
                      })}
                      action={t("experts.addSkill")}
                      onAction={() => setSkillPickerOpen(true)}
                    />
                  }
                >
                  {detailLoading ? (
                    <div style={{ textAlign: "center", padding: "16px 0" }}>
                      <Spin size="small" />
                    </div>
                  ) : skillGroups.length === 0 &&
                    pendingHubSkills.length === 0 ? (
                    <div className={ED_ROW_EMPTY_CLASS}>
                      {t("experts.noSkillFiles")}
                    </div>
                  ) : (
                    <>
                      {skillPreviewGroups.map((group) => (
                        <div key={group.key} style={{ marginBottom: 12 }}>
                          <div className={ED_SUBGROUP_TITLE_CLASS}>
                            {group.label}
                            <Button
                              type="link"
                              size="small"
                              danger
                              style={{
                                padding: 0,
                                height: "auto",
                                marginLeft: 8,
                              }}
                              onClick={() => {
                                setFileContents((prev) =>
                                  removeComposerSkill(prev, group.key),
                                );
                                setPendingCopySkills((prev) =>
                                  prev.filter(
                                    (item) => item.slug !== group.key,
                                  ),
                                );
                              }}
                            >
                              {t("common.delete")}
                            </Button>
                          </div>
                          {group.description ? (
                            <p className={ED_HINT_CLASS}>{group.description}</p>
                          ) : null}
                          <ExpertFilePreviewList
                            files={group.files}
                            onEdit={(key) => setLocalEditPath(key)}
                            editLabel={t("experts.editFile")}
                          />
                        </div>
                      ))}
                      {pendingHubSkills.length > 0 ? (
                        <div className={ED_ROW_LIST_CLASS}>
                          {pendingHubSkills.map((skill) => (
                            <div
                              key={skill.skill_name}
                              className={ED_ROW_CLASS}
                            >
                              <div className={ED_ROW_MAIN_CLASS}>
                                <div className={ED_ROW_META_CLASS}>
                                  <div className={ED_ROW_LABEL_CLASS}>
                                    {skill.display_name || skill.skill_name}
                                  </div>
                                  <div className={ED_ROW_PATH_CLASS}>
                                    {t("experts.hubSkillPending")}
                                  </div>
                                </div>
                              </div>
                              <Button
                                type="link"
                                size="small"
                                danger
                                onClick={() =>
                                  setPendingHubSkills((prev) =>
                                    prev.filter(
                                      (item) =>
                                        item.skill_name !== skill.skill_name,
                                    ),
                                  )
                                }
                              >
                                {t("common.delete")}
                              </Button>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </>
                  )}
                </Form.Item>

                {/* Subagents list (template preview), inline previews kept */}
                <Form.Item
                  tooltip={t("experts.subagentFilesEditHint")}
                  label={
                    <ExpertFieldLabel
                      label={t("experts.subagentFilesTitle", {
                        count: subagentFiles.length,
                      })}
                      action={t("experts.addSubagent")}
                      onAction={() => setSubagentPickerOpen(true)}
                    />
                  }
                >
                  {subagentFiles.length === 0 ? (
                    <div className={ED_ROW_EMPTY_CLASS}>
                      {t("experts.noSubagentFiles")}
                    </div>
                  ) : (
                    subagentPreviewFiles.map((subagent) => (
                      <div key={subagent.key} style={{ marginBottom: 12 }}>
                        <div className={ED_SUBGROUP_TITLE_CLASS}>
                          {subagent.label}
                          <span style={{ marginLeft: 8 }}>
                            <Button
                              type="link"
                              size="small"
                              style={{ padding: 0, height: "auto" }}
                              onClick={() =>
                                setLocalEditPath(
                                  subagentFiles.find(
                                    (item) => item.slug === subagent.key,
                                  )?.file.name ?? subagent.key,
                                )
                              }
                            >
                              {t("experts.editFile")}
                            </Button>
                            <Button
                              type="link"
                              size="small"
                              danger
                              style={{ padding: 0, height: "auto" }}
                              onClick={() =>
                                setFileContents((prev) =>
                                  removeComposerSubagent(prev, subagent.key),
                                )
                              }
                            >
                              {t("common.delete")}
                            </Button>
                          </span>
                        </div>
                        {subagent.description ? (
                          <p className={ED_HINT_CLASS}>
                            {subagent.description}
                          </p>
                        ) : null}
                        <ExpertFilePreviewList files={[subagent]} />
                      </div>
                    ))
                  )}
                </Form.Item>
                <AgentTrajectoryField />
                <SkillSourcePickerModal
                  open={skillPickerOpen}
                  excludeSlugs={selectedSkillSlugs}
                  onClose={() => setSkillPickerOpen(false)}
                  onPickHub={handlePickHubSkill}
                  onPickAgentSkill={handlePickAgentSkill}
                />
                <SubagentSourcePickerModal
                  open={subagentPickerOpen}
                  excludeSlugs={selectedSubagentSlugs}
                  onClose={() => setSubagentPickerOpen(false)}
                  onPick={handlePickCatalogSubagent}
                />
                <FileEditModal
                  open={!!localEditPath}
                  filePath={localEditPath}
                  localValue={localEditFile?.content ?? ""}
                  onClose={() => {
                    setLocalEditPath(null);
                  }}
                  onSaved={() => undefined}
                  onLocalSave={(content) => {
                    if (!localEditPath) return;
                    setFileContents((prev) =>
                      upsertComposerFile(prev, {
                        name: localEditPath,
                        content,
                      }),
                    );
                  }}
                />
              </ExpertSettingsDrawer>
              <ExpertSettingsDrawer
                title={t("experts.advancedOptions")}
                summary={t("experts.runtimeSettingsSummary")}
                fields={runtimeSettingsFields}
                open={runtimeOpen}
                onOpenChange={setRuntimeOpen}
              >
                <AgentAdvancedConfigFields grouped />
              </ExpertSettingsDrawer>
            </ExpertDrawerSection>
          </Form>
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            type="primary"
            loading={submitting}
            disabled={createBlocked}
            title={hasNoModels ? t("experts.noModelsWarning") : undefined}
            onClick={() => void handleCreate()}
          >
            {submitting ? t("experts.creating") : t("common.create")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
