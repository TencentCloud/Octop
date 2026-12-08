import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import { cn } from "@octop/ui";
import { Tooltip } from "@/ui";
import { useTranslation } from "react-i18next";
import ExpertAgentAvatar from "./ExpertAgentAvatar";
import { useChatAgentProfile } from "../ChatAgentProfileContext";

const SENDER_BASE_CLASS = "shrink-0 pt-0.5 leading-none";
const AVATAR_PLAIN_CLASS =
  "flex items-center justify-center overflow-visible rounded-full leading-none";

/** Shared message-row avatar size. */
export const MESSAGE_AVATAR_SIZE = 36;

interface MessageSenderProps extends ComponentPropsWithoutRef<"div"> {
  name: string;
  avatar: ReactNode;
}

/** Plain message-row avatar with a DOM target for Ant Design Tooltip. */
const MessageSender = forwardRef<HTMLDivElement, MessageSenderProps>(
  function MessageSender({ name, avatar, className, ...props }, ref) {
    const label = name.trim();
    return (
      <div
        ref={ref}
        aria-label={label || undefined}
        {...props}
        className={cn(SENDER_BASE_CLASS, className)}
      >
        <span className={AVATAR_PLAIN_CLASS} aria-hidden>
          {avatar}
        </span>
      </div>
    );
  },
);

export default MessageSender;

interface ExpertMessageAvatarProps {
  name?: string | null;
  color?: string | null;
  iconName?: string | null;
  iconUrl?: string | null;
  /** Hover label; defaults to ``name``. */
  tooltip?: string | null;
  /** Open this agent in the profile drawer (member vs team host). */
  profileAgentId?: string | null;
  /** ACP runner shown at the avatar's bottom-right. */
  managedRunner?: string | null;
  shared?: boolean;
  owned?: boolean;
  ownerName?: string | null;
}

export function ExpertMessageAvatar({
  name,
  color,
  iconName,
  iconUrl,
  tooltip,
  profileAgentId,
  managedRunner,
  shared,
  owned,
  ownerName,
}: ExpertMessageAvatarProps) {
  const { t } = useTranslation();
  const profile = useChatAgentProfile();
  const label = (tooltip ?? name)?.trim() || "";
  const canOpen = Boolean(profile?.canOpen);
  const avatar = (
    <ExpertAgentAvatar
      iconName={iconName}
      iconUrl={iconUrl}
      color={color}
      size={MESSAGE_AVATAR_SIZE}
      managedRunner={managedRunner}
      shared={shared}
      owned={owned}
      ownerName={ownerName}
    />
  );

  const node = canOpen ? (
    <button
      type="button"
      className="m-0 inline-flex cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 leading-none hover:opacity-85 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
      onClick={() => profile?.openAgentProfile(profileAgentId ?? undefined)}
      aria-label={
        label ||
        t(
          profile?.isTeam
            ? "chat.agentProfile.openTeam"
            : "chat.agentProfile.open",
        )
      }
    >
      {avatar}
    </button>
  ) : (
    <div className={SENDER_BASE_CLASS} aria-label={label || undefined}>
      <span className={AVATAR_PLAIN_CLASS} aria-hidden>
        {avatar}
      </span>
    </div>
  );

  if (!label) return node;
  return (
    <Tooltip title={label} mouseEnterDelay={0.35}>
      {node}
    </Tooltip>
  );
}
