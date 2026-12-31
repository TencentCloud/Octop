import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Form } from "@octop/ui";
import { message } from "@/utils/message";
import { request } from "@/api/request";
import { skillPackagesApi } from "@/api/modules/skillPackages";
import type { SkillPackage } from "@/api/types/skillPackage";
import { parseStoredColor } from "@/utils/expertColor";
import { DEFAULT_PALETTE } from "@/styles/themePalettes";
import { emptyAgentRuntimeFormValues } from "@/utils/agentRuntimeConfig";
import { useAgentFormResources } from "@/hooks/useAgentFormResources";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { pickLocale } from "@/utils/localizedText";
import {
  buildModelSelectOptions,
  MODEL_AUTO_VALUE,
} from "@/utils/modelOptions";
import { DEFAULT_CONVERSATION_MODE } from "../../Chat/utils/conversationMode";
import { groupExpertFiles } from "./expertFileGroups";
import {
  DEFAULT_BACKEND,
  defaultCreateBackendChoice,
  supportsHostSkillPackages,
  type PathMapping,
} from "@/utils/agentBackendForm";
import { useResourceVisibilityAvailable } from "@/components/ResourceVisibilityFields";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import { type WelcomeConfigRef } from "./WelcomeConfig";
import { normalizeQuickPrompts, type QuickPrompt } from "./welcomeManifest";
import {
  type PickedAgentSkill,
  type PickedHubSkill,
} from "./SkillSourcePickerModal";
import { type PickedCatalogSubagent } from "./SubagentSourcePickerModal";
import { ensurePromptFiles, upsertComposerFile } from "./composerFiles";
import { hasRuntimeSettingsErrors } from "./expertDrawer/runtimeSettingsFields";
import {
  buildOrderedConfigNames,
  buildSkillPreviewGroups,
  buildSubagentPreviewFiles,
  executeCreateFromExpert,
  sourceDefaults,
  sourceIcon,
  sourceQuickPrompts,
  sourceTitle,
  warnComposerPartial,
  type CreateFromExpertDrawerProps,
  type CreateFromExpertFormValues,
  type CreateFromTemplateSource,
  type ExpertDetail,
  type FileContent,
} from "./createFromExpertHelpers";

export {
  sourceTitle,
  sourceDefaults,
  warnComposerPartial,
  sourceQuickPrompts,
  sourceIcon,
};
export type {
  FileContent,
  ExpertDetail,
  CreateFromTemplateSource,
  CreateFromExpertDrawerProps,
};

export function useCreateFromExpertDrawer({
  open,
  source,
  lang,
  onClose,
  onCreated,
}: CreateFromExpertDrawerProps) {
  const [runtimeOpen, setRuntimeOpen] = useState(false);
  const { t } = useTranslation();
  const currentUser = useCurrentUser();
  const allowedBackendTypes = currentUser?.allowed_backend_types;
  const createBackendChoice = defaultCreateBackendChoice(
    allowedBackendTypes,
    currentUser?.default_backend_type,
  );
  const [form] = Form.useForm<CreateFromExpertFormValues>();
  const [submitting, setSubmitting] = useState(false);

  const { models, modelsLoading, backends, backendsLoading } =
    useAgentFormResources(open && !!source);

  const [pathMappings, setPathMappings] = useState<PathMapping[]>([]);

  const [fileContents, setFileContents] = useState<FileContent[]>([]);
  const [originalFileContents, setOriginalFileContents] = useState<
    FileContent[]
  >([]);
  const [pendingHubSkills, setPendingHubSkills] = useState<PickedHubSkill[]>(
    [],
  );
  const [pendingCopySkills, setPendingCopySkills] = useState<
    { agent_id: string; slug: string }[]
  >([]);
  const [skillPickerOpen, setSkillPickerOpen] = useState(false);
  const [subagentPickerOpen, setSubagentPickerOpen] = useState(false);
  const [localEditPath, setLocalEditPath] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [skillPackages, setSkillPackages] = useState<SkillPackage[]>([]);
  const [skillPackagesLoading, setSkillPackagesLoading] = useState(false);
  const [colorPalette, setColorPalette] = useState<string>("rose");
  const [expertVisibility, setExpertVisibility] =
    useState<ResourceVisibilityMode>("owner");

  const sharingAvailable = useResourceVisibilityAvailable({
    allowOwner: true,
    visibility: expertVisibility,
  });
  const [expertGroupIds, setExpertGroupIds] = useState<string[]>([]);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarPresetId, setAvatarPresetId] = useState<string | null>(null);
  const [avatarPresetTouched, setAvatarPresetTouched] = useState(false);
  const [detailPrompts, setDetailPrompts] = useState<QuickPrompt[] | null>(
    null,
  );
  const [promptsSourceKey, setPromptsSourceKey] = useState("");
  const welcomeConfigRef = useRef<WelcomeConfigRef>(null);

  const backendChoice =
    Form.useWatch("backend_choice", form) ?? DEFAULT_BACKEND;
  const watchedRootDir = Form.useWatch("root_dir", form);
  const skillPackagesSupported = supportsHostSkillPackages({
    backendChoice,
    rootDir: watchedRootDir,
  });

  useEffect(() => {
    if (skillPackagesSupported) return;
    form.setFieldsValue({ skill_package_ids: [] });
  }, [skillPackagesSupported, form]);

  const sourceKey = useMemo(() => {
    if (!source) return "";
    if (source.kind === "builtin") return `builtin:${source.expert.id}`;
    if (source.kind === "published") return `published:${source.expert.id}`;
    return `market:${source.expert.slug}`;
  }, [source]);
  const listPrompts = useMemo(
    () => (source ? sourceQuickPrompts(source) : []),
    [source],
  );
  if (promptsSourceKey !== sourceKey) {
    setPromptsSourceKey(sourceKey);
    setDetailPrompts(null);
  }
  const templatePrompts = detailPrompts ?? listPrompts;

  useEffect(() => {
    if (!open || !source) return;
    let cancelled = false;

    setPathMappings([]);
    setExpertVisibility("owner");
    setExpertGroupIds([]);
    const defaults = sourceDefaults(source, lang);
    setColorPalette(parseStoredColor(defaults.color) ?? DEFAULT_PALETTE);
    setAvatarFile(null);
    setAvatarPresetId(null);
    setAvatarPresetTouched(false);
    setAvatarPreview((prev) => {
      if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev);
      return null;
    });
    form.setFieldsValue({
      name: defaults.name,
      description: defaults.description,
      agent_id: undefined,
      welcome_message: defaults.welcome_message,
      default_model: MODEL_AUTO_VALUE,
      conversation_mode: DEFAULT_CONVERSATION_MODE,
      backend_choice: createBackendChoice,
      composite_default: DEFAULT_BACKEND,
      workspace_dir: "",
      workspace_dir_auto: "",
      skill_package_ids: [],
      knowledge_base_ids: [],
      mcp_servers: [],
      enable_trajectory: true,
      ...emptyAgentRuntimeFormValues(),
    });

    setPendingHubSkills([]);
    setPendingCopySkills([]);
    setLocalEditPath(null);
    setSubagentPickerOpen(false);
    setDetailPrompts(null);
    setFileContents([]);
    setOriginalFileContents([]);
    setDetailLoading(true);
    const templateDetail =
      source.kind === "market"
        ? Promise.resolve<ExpertDetail>({})
        : request<ExpertDetail>(
            source.kind === "builtin"
              ? `/experts/${encodeURIComponent(source.expert.id)}`
              : `/experts/published/${encodeURIComponent(source.expert.id)}`,
          );

    void Promise.allSettled([
      request<FileContent[]>("/experts/default-prompt-files"),
      templateDetail,
    ]).then(([defaults, detail]) => {
      if (cancelled) return;
      const data = detail.status === "fulfilled" ? detail.value : {};
      const files = new Map(
        (defaults.status === "fulfilled" ? defaults.value : []).map((file) => [
          file.name,
          file,
        ]),
      );
      for (const file of data.file_contents ?? []) files.set(file.name, file);
      const initialFiles = ensurePromptFiles([...files.values()]);
      setFileContents(initialFiles);
      setOriginalFileContents(initialFiles);
      if (data.quick_prompts)
        setDetailPrompts(normalizeQuickPrompts(data.quick_prompts));
      const welcomeText = pickLocale(data.welcome_message, lang);
      if (welcomeText) form.setFieldsValue({ welcome_message: welcomeText });
      if (detail.status === "rejected") {
        message.warning(t("experts.loadDetailFailed"));
      }
      setDetailLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [open, source, sourceKey, lang, form, createBackendChoice, t]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setSkillPackagesLoading(true);
    skillPackagesApi
      .list()
      .then((packages) => {
        if (!cancelled) setSkillPackages(packages);
      })
      .catch(() => {
        if (!cancelled) setSkillPackages([]);
      })
      .finally(() => {
        if (!cancelled) setSkillPackagesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleCreate = async () => {
    if (!source) return;
    const values = await form.validateFields().catch(() => {
      if (hasRuntimeSettingsErrors(form)) setRuntimeOpen(true);
      return undefined;
    });
    if (!values) return;
    const stored = form.getFieldsValue(true) as {
      welcome_message?: string;
    };
    const autoWorkspaceDir = form.getFieldValue("workspace_dir_auto");
    await executeCreateFromExpert({
      source,
      values,
      welcomeMessage: stored.welcome_message ?? "",
      autoWorkspaceDir,
      pathMappings,
      skillPackagesSupported,
      colorPalette,
      expertVisibility,
      expertGroupIds,
      originalFileContents,
      fileContents,
      pendingHubSkills,
      pendingCopySkills,
      welcomeConfigSnap: welcomeConfigRef.current?.getSnapshot(),
      avatarFile,
      avatarPresetTouched,
      avatarPresetId,
      setSubmitting,
      resetForm: () => form.resetFields(),
      onCreated,
      t,
    });
  };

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
      prev.map((m, i) => (i === index ? { ...m, [field]: value } : m)),
    );

  const hasNoModels = !modelsLoading && models.length === 0;
  const modelOptions = buildModelSelectOptions(
    models,
    t("experts.defaultModelAuto"),
  );
  const createBlocked = submitting || hasNoModels;

  const { configFiles, skillGroups, subagentFiles } = groupExpertFiles(
    ensurePromptFiles(fileContents),
  );
  const selectedSkillSlugs = useMemo(() => {
    const slugs = new Set(skillGroups.map((group) => group.name));
    for (const skill of pendingHubSkills) slugs.add(skill.skill_name);
    for (const skill of pendingCopySkills) slugs.add(skill.slug);
    return slugs;
  }, [pendingCopySkills, pendingHubSkills, skillGroups]);

  const localEditFile = localEditPath
    ? (fileContents.find((file) => file.name === localEditPath) ?? null)
    : null;

  const handlePickHubSkill = (skill: PickedHubSkill) => {
    setPendingHubSkills((prev) =>
      prev.some((item) => item.skill_name === skill.skill_name)
        ? prev
        : [...prev, skill],
    );
  };

  const handlePickAgentSkill = (skill: PickedAgentSkill) => {
    setPendingCopySkills((prev) =>
      prev.some((item) => item.slug === skill.slug)
        ? prev
        : [...prev, { agent_id: skill.agent_id, slug: skill.slug }],
    );
    setFileContents((prev) =>
      upsertComposerFile(prev, {
        name: `skills/${skill.slug}/SKILL.md`,
        content: skill.content,
      }),
    );
  };

  const handlePickCatalogSubagent = (subagent: PickedCatalogSubagent) => {
    setFileContents((prev) =>
      upsertComposerFile(prev, {
        name: `agents/${subagent.slug}.md`,
        content: subagent.content,
      }),
    );
  };

  const selectedSubagentSlugs = useMemo(
    () => new Set(subagentFiles.map((item) => item.slug)),
    [subagentFiles],
  );

  const title = source
    ? t("experts.createDrawerTitle", {
        name: sourceTitle(source, lang),
      })
    : "";

  const orderedConfigNames = buildOrderedConfigNames(configFiles);
  const skillPreviewGroups = buildSkillPreviewGroups(skillGroups, t);
  const subagentPreviewFiles = buildSubagentPreviewFiles(subagentFiles);

  return {
    open,
    source,
    lang,
    onClose,
    onCreated,
    runtimeOpen,
    setRuntimeOpen,
    t,
    currentUser,
    allowedBackendTypes,
    createBackendChoice,
    form,
    submitting,
    setSubmitting,
    models,
    modelsLoading,
    backends,
    backendsLoading,
    pathMappings,
    setPathMappings,
    fileContents,
    setFileContents,
    originalFileContents,
    setOriginalFileContents,
    pendingHubSkills,
    setPendingHubSkills,
    pendingCopySkills,
    setPendingCopySkills,
    skillPickerOpen,
    setSkillPickerOpen,
    subagentPickerOpen,
    setSubagentPickerOpen,
    localEditPath,
    setLocalEditPath,
    detailLoading,
    setDetailLoading,
    skillPackages,
    setSkillPackages,
    skillPackagesLoading,
    setSkillPackagesLoading,
    colorPalette,
    setColorPalette,
    expertVisibility,
    setExpertVisibility,
    sharingAvailable,
    expertGroupIds,
    setExpertGroupIds,
    avatarFile,
    setAvatarFile,
    avatarPreview,
    setAvatarPreview,
    avatarPresetId,
    setAvatarPresetId,
    avatarPresetTouched,
    setAvatarPresetTouched,
    detailPrompts,
    setDetailPrompts,
    promptsSourceKey,
    setPromptsSourceKey,
    welcomeConfigRef,
    backendChoice,
    watchedRootDir,
    skillPackagesSupported,
    sourceKey,
    listPrompts,
    templatePrompts,
    handleCreate,
    addPathMapping,
    removePathMapping,
    updatePathMapping,
    hasNoModels,
    modelOptions,
    createBlocked,
    configFiles,
    skillGroups,
    subagentFiles,
    selectedSkillSlugs,
    localEditFile,
    handlePickHubSkill,
    handlePickAgentSkill,
    handlePickCatalogSubagent,
    selectedSubagentSlugs,
    title,
    orderedConfigNames,
    skillPreviewGroups,
    subagentPreviewFiles,
  };
}

export type CreateFromExpertModel = ReturnType<
  typeof useCreateFromExpertDrawer
>;
