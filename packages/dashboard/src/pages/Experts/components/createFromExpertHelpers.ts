import type { TFunction } from "i18next";
import { message } from "@/utils/message";
import { request } from "@/api/request";
import { octopAgentsApi } from "@/api/modules/octopAgents";
import { expertMarketApi, type MarketExpert } from "@/api/modules/expertMarket";
import {
  publishedExpertsApi,
  type PublishedExpert,
} from "@/api/modules/publishedExperts";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import { expertPresetSrc } from "@/components/AvatarPicker";
import { metaForFile } from "@/components/iconForName";
import { apiErrorMessage } from "@/utils/apiError";
import { expertPaletteColor } from "@/utils/expertColor";
import { isCuratedPalette } from "@/styles/themePalettes";
import {
  buildAgentRuntimeRequest,
  type AgentRuntimeFormValues,
} from "@/utils/agentRuntimeConfig";
import { pickLocale } from "@/utils/localizedText";
import { defaultModelFromForm } from "@/utils/modelOptions";
import {
  buildBackendSpec,
  createWorkspaceSelection,
  DEFAULT_BACKEND,
  ensureBubblewrapAfterProbe,
  ensureBwrapMessage,
  ensureBwrapToastKind,
  probeRootDir,
  rootDirProbeMessage,
  shouldProbeRootDir,
  shouldProbeWorkspaceDir,
  validatePathMappings,
  type PathMapping,
} from "@/utils/agentBackendForm";
import type { ConversationMode } from "../../Chat/utils/conversationMode";
import type { ExpertSummary } from "./ExpertCard";
import {
  filterConfigMdFiles,
  groupExpertFiles,
  type NamedFileContent,
} from "./expertFileGroups";
import { type WelcomeConfigRef } from "./WelcomeConfig";
import {
  normalizeQuickPrompts,
  serializeQuickPrompts,
  shouldWriteWelcomeManifest,
  type QuickPrompt,
} from "./welcomeManifest";
import { type PickedHubSkill } from "./SkillSourcePickerModal";
import { diffComposerFiles } from "./composerFiles";

export type FileContent = NamedFileContent;

export interface ExpertDetail {
  file_contents?: FileContent[];
  welcome_message?: { zh?: string; en?: string };
  quick_prompts?: QuickPrompt[];
}

export type CreateFromTemplateSource =
  | { kind: "builtin"; expert: ExpertSummary }
  | { kind: "published"; expert: PublishedExpert }
  | { kind: "market"; expert: MarketExpert };

export interface CreateFromExpertDrawerProps {
  open: boolean;
  source: CreateFromTemplateSource | null;
  lang: "zh" | "en";
  onClose: () => void;
  onCreated: (agentId: string, agentName: string) => void;
}

export type CreateFromExpertFormValues = {
  name: string;
  description: string;
  agent_id?: string;
  welcome_message?: string;
  default_model: string;
  conversation_mode: ConversationMode;
  backend_choice: string;
  composite_default: string;
  root_dir?: string;
  workspace_dir?: string;
  workspace_dir_auto?: string;
  skill_package_ids?: string[];
  knowledge_base_ids?: string[];
  mcp_servers?: string[];
  enable_trajectory?: boolean;
} & AgentRuntimeFormValues;

export function sourceTitle(
  source: CreateFromTemplateSource,
  lang: "zh" | "en",
): string {
  if (source.kind === "builtin") {
    return pickLocale(source.expert.label, lang) || source.expert.id;
  }
  if (source.kind === "published") {
    return source.expert.name;
  }
  return pickLocale(source.expert.label, lang) || source.expert.slug;
}

export function sourceDefaults(
  source: CreateFromTemplateSource,
  lang: "zh" | "en",
): {
  name: string;
  description: string;
  color: string | null;
  welcome_message: string;
} {
  if (source.kind === "builtin") {
    return {
      name: pickLocale(source.expert.label, lang) || source.expert.id,
      description: pickLocale(source.expert.description, lang),
      color: source.expert.color ?? null,
      welcome_message: pickLocale(source.expert.welcome_message, lang),
    };
  }
  if (source.kind === "published") {
    return {
      name: source.expert.name,
      description: source.expert.description,
      color: source.expert.color ?? null,
      welcome_message: pickLocale(source.expert.welcome_message, lang),
    };
  }
  return {
    name: pickLocale(source.expert.label, lang) || source.expert.slug,
    description: pickLocale(source.expert.description, lang),
    color: source.expert.color ?? null,
    welcome_message: "",
  };
}

export function warnComposerPartial(
  body: { hub_skill_errors?: string[]; copy_skill_errors?: string[] },
  t: (key: string, opts?: Record<string, string>) => string,
) {
  if (body.hub_skill_errors?.length) {
    message.warning(
      t("experts.hubSkillsPartial", {
        names: body.hub_skill_errors.join(", "),
      }),
    );
  }
  if (body.copy_skill_errors?.length) {
    message.warning(
      t("experts.copySkillsPartial", {
        names: body.copy_skill_errors.join(", "),
      }),
    );
  }
}

export function sourceQuickPrompts(
  source: CreateFromTemplateSource,
): QuickPrompt[] {
  return normalizeQuickPrompts(source.expert.quick_prompts);
}

export function sourceIcon(source: CreateFromTemplateSource | null): {
  iconUrl: string | null;
  iconName: string | null;
} {
  if (!source) return { iconUrl: null, iconName: null };
  if (source.kind === "builtin") {
    return {
      iconUrl: source.expert.icon_url ?? null,
      iconName: source.expert.icon_name ?? null,
    };
  }
  if (source.kind === "published") {
    return {
      iconUrl: source.expert.icon_url ?? null,
      iconName: source.expert.icon_name,
    };
  }
  return {
    iconUrl: source.expert.icon_url ?? null,
    iconName: source.expert.icon_name ?? null,
  };
}

export function buildOrderedConfigNames(
  configFiles: FileContent[],
): Set<string> {
  return new Set([
    ...filterConfigMdFiles(configFiles.map(({ name }) => ({ path: name }))).map(
      (path) => path.slice(1),
    ),
    ...configFiles.map(({ name }) => name),
  ]);
}

export function buildSkillPreviewGroups(
  skillGroups: ReturnType<typeof groupExpertFiles>["skillGroups"],
  t: TFunction,
) {
  return skillGroups.map((group) => ({
    key: group.name,
    label: `${group.emoji ?? ""} ${group.displayName}`.trim(),
    path: `skills/${group.name}/`,
    description: group.description,
    files: group.files.map((f) => {
      const skillBasename = f.name.replace(`skills/${group.name}/`, "");
      return {
        key: f.name,
        label: metaForFile(skillBasename, t).label,
        path: skillBasename,
        content: f.content,
      };
    }),
  }));
}

export function buildSubagentPreviewFiles(
  subagentFiles: {
    slug: string;
    emoji?: string;
    name: string;
    description?: string;
    file: FileContent;
  }[],
) {
  return subagentFiles.map((subagent) => ({
    key: subagent.slug,
    label: `${subagent.emoji ?? ""} ${subagent.name}`.trim(),
    path: `agents/${subagent.slug}.md`,
    description: subagent.description,
    content: subagent.file.content,
  }));
}

export async function executeCreateFromExpert({
  source,
  values,
  welcomeMessage,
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
  welcomeConfigSnap,
  avatarFile,
  avatarPresetTouched,
  avatarPresetId,
  setSubmitting,
  resetForm,
  onCreated,
  t,
}: {
  source: CreateFromTemplateSource;
  values: CreateFromExpertFormValues;
  welcomeMessage: string;
  autoWorkspaceDir: string | undefined;
  pathMappings: PathMapping[];
  skillPackagesSupported: boolean;
  colorPalette: string;
  expertVisibility: ResourceVisibilityMode;
  expertGroupIds: string[];
  originalFileContents: FileContent[];
  fileContents: FileContent[];
  pendingHubSkills: PickedHubSkill[];
  pendingCopySkills: { agent_id: string; slug: string }[];
  welcomeConfigSnap: ReturnType<WelcomeConfigRef["getSnapshot"]> | undefined;
  avatarFile: File | null;
  avatarPresetTouched: boolean;
  avatarPresetId: string | null;
  setSubmitting: (value: boolean) => void;
  resetForm: () => void;
  onCreated: (agentId: string, agentName: string) => void;
  t: TFunction;
}): Promise<void> {
  if (values.backend_choice === "composite") {
    const pathError = validatePathMappings(pathMappings, t);
    if (pathError) {
      message.error(pathError);
      return;
    }
  }
  if (shouldProbeRootDir(values.backend_choice, values.root_dir)) {
    const probe = await probeRootDir(values.root_dir ?? "/");
    if (!probe.ok) {
      message.error(
        `${rootDirProbeMessage(probe, t)}\n${t("experts.rootDirProbe.guidance")}`,
      );
      return;
    }
  }
  const workspaceSelection = createWorkspaceSelection({
    backendChoice: values.backend_choice,
    rootDir: values.root_dir,
    workspaceDir: values.workspace_dir,
    autoWorkspaceDir,
    agentId: values.agent_id,
  });
  const workspaceDir = workspaceSelection.workspaceDir;
  if (
    workspaceDir &&
    shouldProbeWorkspaceDir(
      values.backend_choice,
      workspaceDir,
      autoWorkspaceDir,
    )
  ) {
    const probe = await probeRootDir(workspaceDir);
    if (!probe.ok) {
      message.error(
        `${rootDirProbeMessage(probe, t)}\n${t("experts.rootDirProbe.guidance")}`,
      );
      return;
    }
  }
  setSubmitting(true);
  let bwrapToast: { kind: "success" | "warning"; text: string } | null = null;
  try {
    if (shouldProbeRootDir(values.backend_choice, values.root_dir)) {
      const bwrap = await ensureBubblewrapAfterProbe();
      const kind = ensureBwrapToastKind(bwrap.status);
      if (kind !== "none") {
        bwrapToast = { kind, text: ensureBwrapMessage(bwrap, t) };
      }
    }

    const backendSpec = buildBackendSpec(
      values.backend_choice,
      values.composite_default ?? DEFAULT_BACKEND,
      pathMappings,
      values.root_dir,
    );

    const welcomeText = welcomeMessage.trim();
    const composerPatch = diffComposerFiles(originalFileContents, fileContents);
    const pageConfigPrompts =
      welcomeConfigSnap &&
      shouldWriteWelcomeManifest(
        welcomeConfigSnap.status,
        welcomeConfigSnap.dirty,
      )
        ? serializeQuickPrompts(welcomeConfigSnap.data.quick_prompts)
        : undefined;
    const payload = {
      name: values.name,
      description: values.description || undefined,
      agent_id: workspaceSelection.agentId,
      default_model: defaultModelFromForm(values.default_model) ?? undefined,
      backend: backendSpec,
      ...(workspaceDir ? { workspace_dir: workspaceDir } : {}),
      skill_package_ids: skillPackagesSupported
        ? (values.skill_package_ids ?? [])
        : [],
      knowledge_base_ids: values.knowledge_base_ids ?? [],
      mcp_servers: values.mcp_servers ?? [],
      color: isCuratedPalette(colorPalette)
        ? expertPaletteColor(colorPalette)
        : colorPalette,
      ...(welcomeText ? { welcome_message: welcomeText } : {}),
      ...buildAgentRuntimeRequest(values),
      enable_trajectory: values.enable_trajectory === true,
      conversation_mode: values.conversation_mode,
      visibility: expertVisibility,
      group_ids: expertVisibility === "groups" ? expertGroupIds : [],
      ...(composerPatch.file_overrides.length
        ? { file_overrides: composerPatch.file_overrides }
        : {}),
      ...(composerPatch.omit_files.length
        ? { omit_files: composerPatch.omit_files }
        : {}),
      ...(pendingHubSkills.length ? { hub_skills: pendingHubSkills } : {}),
      ...(pendingCopySkills.length ? { copy_skills: pendingCopySkills } : {}),
      ...(pageConfigPrompts !== undefined
        ? { quick_prompts: pageConfigPrompts }
        : {}),
    };

    let body: {
      agent_id: string;
      name: string;
      hub_skill_errors?: string[];
      copy_skill_errors?: string[];
    };
    if (source.kind === "builtin") {
      body = await request<{ agent_id: string; name: string }>(
        `/agents/from-expert/${encodeURIComponent(source.expert.id)}`,
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
    } else if (source.kind === "published") {
      body = await publishedExpertsApi.install(source.expert.id, payload);
    } else {
      const created = await expertMarketApi.install(
        source.expert.slug,
        payload,
      );
      body = {
        agent_id: created.agent_id,
        name: created.name,
        hub_skill_errors: created.hub_skill_errors,
        copy_skill_errors: created.copy_skill_errors,
      };
      const enrichment = created.market?.welcome_enrichment;
      if (enrichment === "pending") {
        message.success(
          t("experts.marketCreateSuccessEnriching", { name: body.name }),
        );
      } else {
        message.success(t("experts.marketCreateSuccess", { name: body.name }));
      }
    }

    if (source.kind !== "market") {
      message.success(t("experts.agentCreated", { name: body.name }));
    }
    warnComposerPartial(body, t);
    if (avatarFile) {
      try {
        await octopAgentsApi.uploadAvatar(body.agent_id, avatarFile);
      } catch {
        message.warning(t("experts.avatarUploadLater"));
      }
    } else if (avatarPresetTouched) {
      try {
        await request(`/agents/${body.agent_id}`, {
          method: "PATCH",
          body: JSON.stringify({
            icon_url: expertPresetSrc(avatarPresetId ?? "default"),
          }),
        });
      } catch {
        message.warning(t("experts.avatarUploadLater"));
      }
    }
    if (bwrapToast?.kind === "success") {
      message.success(bwrapToast.text);
    } else if (bwrapToast?.kind === "warning") {
      message.warning(bwrapToast.text);
    }
    resetForm();
    onCreated(body.agent_id, body.name);
  } catch (err) {
    message.error(apiErrorMessage(err, t("experts.createFailed"), t));
  }
  setSubmitting(false);
}
