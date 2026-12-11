import { useMemo } from "react";
import type { ChatMessage } from "../hooks/useChat";
import type { AssistantTurnSplit } from "../utils/messageContent";
import { countProcessStats } from "../utils/messageContent";
import { partitionPinnedTools } from "../../../plugins/toolRenderers/isPinnedToolUi";
import { useToolRendererVersion } from "../../../plugins/toolRenderers";
import AssistantProcessSummary from "./AssistantProcessSummary";
import { ToolDetailsInline } from "./MessageBubble";
import { managedRunnerId } from "../../Experts/components/ManagedAvatarMark";
import { incomingShareProps } from "../../../components/SharedResourceBadge";
import { ExpertMessageAvatar } from "./MessageSender";
import { useAgent } from "../../../context/AgentContext";
import {
  isTeamAgent,
  isTeamHostSpeaker,
  resolveSpeakerFace,
} from "../../../utils/teamAgent";
import { rewritePeerSpeakerId } from "../../../utils/remoteExpert";
import { useTranslation } from "react-i18next";
import styles from "../index.module.less";

interface TurnProcessBlocksProps {
  split: AssistantTurnSplit;
  isStreaming: boolean;
  onAcpPermissionSelect?: (message: string) => void;
  hideToolMedia: boolean;
  agentId: string | null;
  /** One expert avatar per turn — only the first process row should show it. */
  showAvatar?: boolean;
}

function hasFoldContent(
  split: AssistantTurnSplit,
  opts?: { deferLoneDecision?: boolean },
): boolean {
  const { toolCount, thinkingCount } = countProcessStats(split);
  if (toolCount > 0 || thinkingCount > 0) return true;
  // Prose the answer bubble does not carry (text → tool → text) keeps the fold
  // alive even when every tool moved into a pinned rich UI (#3402).
  if (split.processSteps.some((step) => step.kind === "text")) return true;
  // A decision that arrives before tools would flash as its own row, then
  // jump into the tool fold. Hold it until the reply has tools or settles.
  if (opts?.deferLoneDecision) return false;
  return split.processSteps.some((step) => step.kind === "decision");
}

/** Process summary (fold) and rich tool UIs as **sibling** blocks — not nested. */
export function TurnProcessBlocks({
  split,
  isStreaming,
  onAcpPermissionSelect,
  hideToolMedia,
  agentId,
  showAvatar = false,
}: TurnProcessBlocksProps) {
  const { t } = useTranslation();
  const { agents, activeAgent } = useAgent();
  const isTeamRoom = isTeamAgent(activeAgent);
  const speakerId =
    rewritePeerSpeakerId(activeAgent?.agent_id, agentId) || agentId;
  const hostSpeaker = isTeamHostSpeaker(
    isTeamRoom,
    speakerId,
    activeAgent?.agent_id,
  );
  const expert =
    resolveSpeakerFace(agents, activeAgent?.members, speakerId) ||
    (!isTeamRoom || hostSpeaker ? activeAgent : undefined);
  const shareFace =
    split.answerMessage?.speakerFace ||
    split.tools.find((item) => item.speakerFace)?.speakerFace ||
    undefined;
  const faceName = expert?.name || shareFace?.name || undefined;
  const faceIconUrl = expert?.icon_url || shareFace?.iconUrl || undefined;
  const faceIconName = expert?.icon_name || shareFace?.iconName || undefined;
  const faceColor = expert?.color || shareFace?.color || undefined;
  const avatarTooltip = hostSpeaker
    ? t("chat.teamHostHover", {
        name: activeAgent?.name || faceName || "",
      })
    : faceName || undefined;
  const avatarProfileId = hostSpeaker
    ? activeAgent?.agent_id
    : speakerId || shareFace?.name || undefined;
  const rendererVersion = useToolRendererVersion();
  const { pinned, folded } = useMemo(
    () => partitionPinnedTools(split),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [split, rendererVersion],
  );
  const showFold = hasFoldContent(folded, {
    deferLoneDecision: isStreaming,
  });

  if (!showFold && pinned.length === 0) return null;

  return (
    <>
      {showFold ? (
        <div className={styles.processSummaryRow}>
          {showAvatar && (expert || shareFace || avatarProfileId) ? (
            <div className={styles.avatarCol}>
              <ExpertMessageAvatar
                name={faceName || avatarProfileId}
                color={faceColor}
                iconName={faceIconName}
                iconUrl={faceIconUrl}
                tooltip={avatarTooltip}
                profileAgentId={avatarProfileId}
                managedRunner={managedRunnerId(expert)}
                {...incomingShareProps(expert)}
              />
            </div>
          ) : null}
          <AssistantProcessSummary
            split={folded}
            statsSplit={split}
            isStreaming={isStreaming}
            isTeam={isTeamRoom}
            onAcpPermissionSelect={onAcpPermissionSelect}
            hideToolMedia={hideToolMedia}
            agentId={agentId}
          />
        </div>
      ) : null}
      {pinned.length > 0 ? (
        <div className={styles.turnInset}>
          <div className={styles.pinnedToolResults} data-octop-pinned-tools="">
            {pinned.map((message: ChatMessage) =>
              message.toolData ? (
                <div key={message.id} className={styles.pinnedToolResultItem}>
                  <ToolDetailsInline
                    toolData={message.toolData}
                    isStreaming={message.status === "streaming" && isStreaming}
                    onAcpPermissionSelect={onAcpPermissionSelect}
                    hideMediaPreview={hideToolMedia}
                    agentId={agentId}
                  />
                </div>
              ) : null,
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}

export function turnHasVisibleProcess(
  split: AssistantTurnSplit,
  opts?: { deferLoneDecision?: boolean },
): boolean {
  const { pinned, folded } = partitionPinnedTools(split);
  return hasFoldContent(folded, opts) || pinned.length > 0;
}

/** True when the foldable「已调用 N 次工具 / 深度思考」row will render. */
export function turnHasProcessSummary(
  split: AssistantTurnSplit,
  opts?: { deferLoneDecision?: boolean },
): boolean {
  return hasFoldContent(partitionPinnedTools(split).folded, opts);
}
