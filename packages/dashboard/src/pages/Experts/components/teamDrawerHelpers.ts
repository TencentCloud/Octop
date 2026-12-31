import type { TFunction } from "i18next";
import { message } from "@/utils/message";
import { teamsApi, type TeamRecord } from "@/api/modules/teams";
import { octopAgentsApi } from "@/api/modules/octopAgents";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import type { OctopAgent } from "@/context/AgentContext";
import { apiErrorMessage } from "@/utils/apiError";
import { defaultModelFromForm } from "@/utils/modelOptions";
import { TEAM_AVATAR_URL, TEAM_ICON_NAME } from "@/utils/teamAgent";
import {
  buildBackendSpec,
  createWorkspaceSelection,
  DEFAULT_BACKEND,
  ensureBubblewrapAfterProbe,
  ensureBwrapMessage,
  ensureBwrapToastKind,
  parseBackendSpec,
  probeRootDir,
  rootDirProbeMessage,
  shouldProbeRootDir,
  shouldProbeWorkspaceDir,
  validatePathMappings,
  type PathMapping,
} from "@/utils/agentBackendForm";
import { request } from "@/api/request";
import { defaultModelToForm } from "@/utils/modelOptions";
import { selectedRosterIds, type TeamMemberOption } from "./TeamMemberPicker";

export interface TeamFormValues {
  name: string;
  description?: string;
  default_model: string;
  welcome_message?: string;
  member_ids: string[];
  backend_choice: string;
  composite_default?: string;
  root_dir?: string;
  workspace_dir?: string;
  workspace_dir_auto?: string;
}

export function audienceFromTeam(team: OctopAgent | null | undefined): {
  visibility: ResourceVisibilityMode;
  groupIds: string[];
} {
  const visibility: ResourceVisibilityMode =
    team?.visibility === "groups" ||
    team?.visibility === "all" ||
    team?.visibility === "owner"
      ? team.visibility
      : team?.is_shared
        ? "all"
        : "owner";
  return {
    visibility,
    groupIds: visibility === "groups" ? (team?.group_ids ?? []) : [],
  };
}

export function mapTeamRosterExtras(
  members: TeamRecord["members"],
  viewerId: number | string | undefined,
): TeamMemberOption[] {
  return members.map((member) => ({
    agent_id: member.agent_id,
    name: member.name,
    color: member.color,
    icon_name: member.icon_name,
    icon_url: member.icon_url,
    kind: member.kind || "expert",
    config:
      member.kind === "managed" && member.managed_runner
        ? { managed_runner: member.managed_runner }
        : null,
    is_shared: member.is_shared,
    user_id: member.user_id,
    is_owner:
      member.user_id != null && viewerId != null
        ? Number(member.user_id) === Number(viewerId)
        : undefined,
  }));
}

export function loadTeamForEdit({
  teamId,
  isCancelled,
  isIconTouched,
  getViewerId,
  setPathMappings,
  setIconUrl,
  setRoster,
  setRosterExtras,
  setFormValues,
  t,
}: {
  teamId: string;
  isCancelled: () => boolean;
  isIconTouched: () => boolean;
  getViewerId: () => number | string | undefined;
  setPathMappings: (value: PathMapping[]) => void;
  setIconUrl: (value: string | null) => void;
  setRoster: (value: { teamId: string; error?: string } | null) => void;
  setRosterExtras: (value: TeamMemberOption[]) => void;
  setFormValues: (values: Partial<TeamFormValues>) => void;
  t: TFunction;
}): void {
  void request<{
    config?: { backend?: unknown; workspace_dir?: unknown };
  }>(`/agents/${teamId}`)
    .then((detail) => {
      if (isCancelled()) return;
      const cfg = detail.config ?? {};
      const parsed = parseBackendSpec(cfg.backend);
      const workspace =
        typeof cfg.workspace_dir === "string" ? cfg.workspace_dir : "";
      setPathMappings(parsed.pathMappings);
      setFormValues({
        backend_choice: parsed.backendChoice,
        composite_default: parsed.compositeDefault,
        root_dir: parsed.rootDir,
        workspace_dir: workspace,
      });
    })
    .catch(() => {
      if (!isCancelled()) setPathMappings([]);
    });
  void teamsApi
    .get(teamId)
    .then((record) => {
      if (isCancelled()) return;
      if (record.roster_state === "unknown") {
        setRoster({
          teamId,
          error: t("experts.teams.membersUnavailable"),
        });
        return;
      }
      setFormValues({
        name: record.name,
        description: record.description ?? "",
        default_model: defaultModelToForm(record.default_model),
        welcome_message: record.welcome_message ?? "",
        member_ids: record.members.map((member) => member.agent_id),
      });
      if (!isIconTouched()) {
        setIconUrl(record.icon_url?.trim() || TEAM_AVATAR_URL);
      }
      setRosterExtras(mapTeamRosterExtras(record.members, getViewerId()));
      setRoster({ teamId });
    })
    .catch((error) => {
      if (isCancelled()) return;
      setRoster({
        teamId,
        error: apiErrorMessage(error, t("experts.teams.membersUnavailable"), t),
      });
    });
}

export async function submitTeamForm({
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
}: {
  mode: "create" | "edit";
  team?: OctopAgent | null;
  values: TeamFormValues;
  autoWorkspaceDir: string | undefined;
  pathMappings: PathMapping[];
  avatarFile: File | null;
  iconUrl: string | null;
  pickerExperts: TeamMemberOption[];
  visibility: ResourceVisibilityMode;
  groupIds: string[];
  setSubmitting: (value: boolean) => void;
  onSaved: (team: TeamRecord) => void;
  t: TFunction;
}): Promise<void> {
  if (mode === "create" && values.backend_choice === "composite") {
    const pathError = validatePathMappings(pathMappings, t);
    if (pathError) {
      message.error(pathError);
      return;
    }
  }
  if (
    mode === "create" &&
    shouldProbeRootDir(values.backend_choice, values.root_dir)
  ) {
    const probe = await probeRootDir(values.root_dir ?? "/");
    if (!probe.ok) {
      message.error(
        `${rootDirProbeMessage(probe, t)}\n${t("experts.rootDirProbe.guidance")}`,
      );
      return;
    }
  }
  const workspaceSelection =
    mode === "create"
      ? createWorkspaceSelection({
          backendChoice: values.backend_choice,
          rootDir: values.root_dir,
          workspaceDir: values.workspace_dir,
          autoWorkspaceDir,
        })
      : { workspaceDir: undefined, agentId: undefined };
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
  const body = {
    name: values.name.trim(),
    description: values.description?.trim() || null,
    default_model: defaultModelFromForm(values.default_model),
    icon_name: TEAM_ICON_NAME,
    icon_url: avatarFile ? TEAM_AVATAR_URL : iconUrl?.trim() || TEAM_AVATAR_URL,
    welcome_message: values.welcome_message?.trim() || null,
    member_ids: selectedRosterIds(values.member_ids, pickerExperts),
    visibility,
    group_ids: visibility === "groups" ? groupIds : [],
  };
  const backendSpec = buildBackendSpec(
    values.backend_choice,
    values.composite_default ?? DEFAULT_BACKEND,
    pathMappings,
    values.root_dir,
  );
  setSubmitting(true);
  let bwrapToast: { kind: "success" | "warning"; text: string } | null = null;
  try {
    if (
      mode === "create" &&
      shouldProbeRootDir(values.backend_choice, values.root_dir)
    ) {
      const bwrap = await ensureBubblewrapAfterProbe();
      const kind = ensureBwrapToastKind(bwrap.status);
      if (kind !== "none") {
        bwrapToast = { kind, text: ensureBwrapMessage(bwrap, t) };
      }
    }
    const saved =
      mode === "edit" && team
        ? await teamsApi.update(team.agent_id, body)
        : await teamsApi.create({
            ...body,
            name: body.name,
            member_ids: body.member_ids,
            ...(workspaceSelection.agentId
              ? { agent_id: workspaceSelection.agentId }
              : {}),
            config: {
              backend: backendSpec,
              ...(workspaceDir ? { workspace_dir: workspaceDir } : {}),
            },
          });
    if (avatarFile) {
      try {
        const result = await octopAgentsApi.uploadAvatar(
          saved.agent_id,
          avatarFile,
        );
        saved.icon_url = result.icon_url;
      } catch {
        message.warning(t("experts.teams.avatarUploadLater"));
      }
    }
    message.success(
      mode === "edit" ? t("experts.teams.updated") : t("experts.teams.created"),
    );
    if (bwrapToast?.kind === "success") {
      message.success(bwrapToast.text);
    } else if (bwrapToast?.kind === "warning") {
      message.warning(bwrapToast.text);
    }
    onSaved(saved);
  } catch (err: unknown) {
    message.error(apiErrorMessage(err, t("experts.createFailed"), t));
  }
  setSubmitting(false);
}
