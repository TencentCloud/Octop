import { useTranslation } from "react-i18next";
import { Loader, Shimmer } from "@octop/ui";
import { useElapsedSince } from "@/hooks/useElapsedSeconds";
import { useAgent } from "@/context/AgentContext";
import {
  isTeamAgent,
  isTeamHostSpeaker,
  resolveSpeakerFace,
} from "@/utils/teamAgent";
import { rewritePeerSpeakerId } from "@/utils/remoteExpert";
import { managedRunnerId } from "../../Experts/components/ManagedAvatarMark";
import { incomingShareProps } from "@/components/SharedResourceBadge";
import { ExpertMessageAvatar } from "./MessageSender";

interface GeneratingIndicatorProps {
  /** When set, appends elapsed seconds (useful while waiting for the first token). */
  startedAt?: number | null;
  showElapsed?: boolean;
  /**
   * Host turn already settled; only team members (or late peers) are still
   * producing — softer named copy.
   */
  membersOnly?: boolean;
  /** Named speakers still generating (e.g. ["临床助手"]). */
  speakerNames?: ReadonlyArray<string>;
  /** Expert whose reply has not drawn a row yet. Keeps the avatar from popping in later. */
  showAvatar?: boolean;
  agentId?: string | null;
}

/**
 * Bottom-left live status for the turn. Stop/cancel stays on the composer —
 * this row is status text only so it can remain visible the whole time.
 */
function GeneratingAvatar({ agentId }: { agentId?: string | null }) {
  const { t } = useTranslation();
  const { agents, activeAgent } = useAgent((state) => ({
    agents: state.agents,
    activeAgent: state.activeAgent,
  }));
  const isTeamRoom = isTeamAgent(activeAgent);
  const speakerId =
    rewritePeerSpeakerId(activeAgent?.agent_id, agentId) ||
    agentId ||
    activeAgent?.agent_id;
  const hostSpeaker = isTeamHostSpeaker(
    isTeamRoom,
    speakerId,
    activeAgent?.agent_id,
  );
  const expert =
    resolveSpeakerFace(agents, activeAgent?.members, speakerId) ||
    (!isTeamRoom || hostSpeaker ? activeAgent : undefined);
  const avatarProfileId = hostSpeaker
    ? activeAgent?.agent_id
    : speakerId || undefined;
  if (!expert && !avatarProfileId) return null;
  const avatarTooltip = hostSpeaker
    ? t("chat.teamHostHover", {
        name: activeAgent?.name || expert?.name || "",
      })
    : expert?.name || undefined;
  return (
    <div className="col-start-1 flex min-w-0 justify-center self-center">
      <ExpertMessageAvatar
        name={expert?.name || avatarProfileId}
        color={expert?.color}
        iconName={expert?.icon_name}
        iconUrl={expert?.icon_url}
        tooltip={avatarTooltip}
        profileAgentId={avatarProfileId}
        managedRunner={managedRunnerId(expert)}
        {...incomingShareProps(expert)}
      />
    </div>
  );
}

export default function GeneratingIndicator({
  startedAt = null,
  showElapsed = false,
  membersOnly = false,
  speakerNames = [],
  showAvatar = false,
  agentId = null,
}: GeneratingIndicatorProps) {
  const { t } = useTranslation();
  const elapsedAnchor =
    startedAt != null && startedAt > 0 ? startedAt : Date.now();
  const elapsed = useElapsedSince(elapsedAnchor);
  const showTimer = Boolean(
    !membersOnly && showElapsed && startedAt != null && startedAt > 0,
  );

  const named = speakerNames.filter((n) => n.trim());
  let label: string;
  if (membersOnly || named.length > 0) {
    if (named.length === 1) {
      label = t("chat.memberResponding", {
        name: named[0],
        defaultValue: "{{name}} 正在回答",
      });
    } else if (named.length > 1) {
      label = t("chat.membersRespondingNamed", {
        names: named.join(t("chat.nameJoin", { defaultValue: "、" })),
        defaultValue: "{{names}} 正在回答",
      });
    } else {
      label = t("chat.membersResponding", {
        defaultValue: "成员回答中",
      });
    }
  } else if (showTimer) {
    label = t("chat.generatingWithElapsed", {
      seconds: elapsed,
      defaultValue: "生成中 · {{seconds}}s",
    });
  } else {
    label = t("chat.generating", "生成中");
  }

  return (
    <div className="grid w-full max-w-full min-w-0 box-border justify-center grid-cols-[var(--chat-msg-avatar-slot,48px)_minmax(0,var(--chat-column-max,960px))_var(--chat-msg-avatar-slot,48px)] gap-x-(--chat-msg-gutter,0px) max-md:grid-cols-[var(--chat-msg-avatar-slot,44px)_minmax(0,1fr)] max-md:gap-x-(--chat-msg-gutter)">
      <div className="contents">
        {showAvatar ? <GeneratingAvatar agentId={agentId} /> : null}
        <div
          className="octop-blur-in col-start-2 box-border flex min-w-0 max-w-full items-center gap-1.5 px-0 py-1 max-md:col-[2/-1]"
          role="status"
          aria-live="polite"
        >
          <Loader size={13} />
          <Shimmer className="min-w-0 text-xs text-muted-foreground">
            {label}
          </Shimmer>
        </div>
      </div>
    </div>
  );
}
