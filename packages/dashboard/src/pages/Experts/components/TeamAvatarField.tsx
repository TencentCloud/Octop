import { Form } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import { teamsApi } from "@/api/modules/teams";
import { octopAgentsApi } from "@/api/modules/octopAgents";
import {
  expertPresetSrc,
  isUploadedAvatarUrl,
  ResourceAvatarPicker,
  TEAM_AVATAR_PRESETS,
} from "@/components/AvatarPicker";
import type { OctopAgent } from "@/context/AgentContext";
import { apiErrorMessage } from "@/utils/apiError";
import { TEAM_AVATAR_URL, TEAM_ICON_NAME } from "@/utils/teamAgent";
import ExpertAgentAvatar from "../../Chat/components/ExpertAgentAvatar";

function resolveAppliedAvatarUrl(
  raw: string | null | undefined,
  fallback: string,
): string {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : fallback;
}

export function TeamAvatarField({
  mode,
  team,
  imageUrl,
  presetId,
  iconUrl,
  avatarFile,
  disabled,
  onTouch,
  setAvatarFile,
  setIconUrl,
  setAvatarBusy,
  onIconUrlChange,
}: {
  mode: "create" | "edit";
  team?: OctopAgent | null;
  imageUrl: string | null;
  presetId: string | null;
  iconUrl: string | null;
  avatarFile: File | null;
  disabled: boolean;
  onTouch: () => void;
  setAvatarFile: (file: File | null) => void;
  setIconUrl: (url: string | null) => void;
  setAvatarBusy: (busy: boolean) => void;
  onIconUrlChange?: (agentId: string, iconUrl: string) => void;
}) {
  const { t } = useTranslation();

  const handlePick = (file: File) => {
    if (mode === "edit" && team) {
      void (async () => {
        onTouch();
        setAvatarBusy(true);
        try {
          const result = await octopAgentsApi.uploadAvatar(team.agent_id, file);
          setIconUrl(result.icon_url);
          setAvatarFile(null);
          if (onIconUrlChange) {
            onIconUrlChange(team.agent_id, result.icon_url);
          }
        } catch (err) {
          message.error(
            apiErrorMessage(err, t("experts.avatarUploadFailed"), t),
          );
          setAvatarBusy(false);
          throw err;
        }
        setAvatarBusy(false);
      })();
      return;
    }
    onTouch();
    setAvatarFile(file);
    setIconUrl(URL.createObjectURL(file));
  };

  const handleSelectPreset = (id: string | null) => {
    void (async () => {
      const nextUrl = id ? expertPresetSrc(id) : TEAM_AVATAR_URL;
      const previousUrl = iconUrl;
      onTouch();
      setAvatarFile(null);
      setIconUrl(nextUrl);
      if (!(mode === "edit" && team)) return;
      setAvatarBusy(true);
      const shouldDeleteOld = isUploadedAvatarUrl(previousUrl);
      try {
        if (shouldDeleteOld) {
          try {
            await octopAgentsApi.deleteAvatar(team.agent_id);
          } catch {
            // Preset path still wins when the portrait is saved.
          }
        }
        const saved = await teamsApi.update(team.agent_id, {
          icon_url: nextUrl,
        });
        const applied = resolveAppliedAvatarUrl(saved.icon_url, nextUrl);
        setIconUrl(applied);
        if (onIconUrlChange) {
          onIconUrlChange(team.agent_id, applied);
        }
      } catch (err) {
        setIconUrl(previousUrl);
        message.error(apiErrorMessage(err, t("experts.avatarUploadFailed"), t));
      }
      setAvatarBusy(false);
    })();
  };

  const handleRemove = () => {
    void (async () => {
      const previousUrl = iconUrl;
      onTouch();
      setAvatarFile(null);
      setIconUrl(TEAM_AVATAR_URL);
      if (!(mode === "edit" && team)) return;
      setAvatarBusy(true);
      const shouldDeleteOld = isUploadedAvatarUrl(previousUrl);
      try {
        if (shouldDeleteOld) {
          await octopAgentsApi.deleteAvatar(team.agent_id);
        } else {
          await teamsApi.update(team.agent_id, {
            icon_url: TEAM_AVATAR_URL,
          });
        }
        if (onIconUrlChange) {
          onIconUrlChange(team.agent_id, TEAM_AVATAR_URL);
        }
      } catch (err) {
        setIconUrl(previousUrl);
        message.error(apiErrorMessage(err, t("experts.avatarRemoveFailed"), t));
      }
      setAvatarBusy(false);
    })();
  };

  return (
    <Form.Item label={t("experts.avatar")} tooltip={t("experts.avatarHint")}>
      <ResourceAvatarPicker
        compact
        imageUrl={imageUrl}
        presetId={presetId === "team-1" ? null : presetId}
        presets={TEAM_AVATAR_PRESETS}
        disabled={disabled}
        onPick={handlePick}
        onSelectPreset={handleSelectPreset}
        onRemove={imageUrl || avatarFile ? handleRemove : undefined}
        renderPreview={({ displayUrl, presetId: selected, hasPhoto }) => (
          <ExpertAgentAvatar
            iconUrl={
              hasPhoto
                ? displayUrl
                : selected
                  ? expertPresetSrc(selected)
                  : iconUrl
            }
            iconName={TEAM_ICON_NAME}
            size={56}
          />
        )}
      />
    </Form.Item>
  );
}
