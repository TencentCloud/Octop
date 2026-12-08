import { useTranslation } from "react-i18next";
import { Dropdown } from "@/ui";
import type { MenuProps } from "@/ui";
import {
  Eye,
  EyeOff,
  MessageSquarePlus,
  MoreVertical,
  Pencil,
  Pin,
  PinOff,
} from "lucide-react";

const CLASSIC_NAV_BTN_CLASS =
  "pointer-events-none m-0 inline-flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[4px] border-0 bg-transparent p-0 text-muted-foreground opacity-0 transition-[opacity,color,background] duration-150 hover:bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] hover:text-muted-foreground group-hover/agent-profile:pointer-events-auto group-hover/agent-profile:opacity-100 group-focus-within/agent-profile:pointer-events-auto group-focus-within/agent-profile:opacity-100 group-hover/agent-row:pointer-events-auto group-hover/agent-row:opacity-100 group-focus-within/agent-row:pointer-events-auto group-focus-within/agent-row:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100";

const MINIMAL_NAV_BTN_CLASS =
  "pointer-events-none mr-0 inline-flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[4px] border-0 bg-transparent p-0 text-muted-foreground opacity-0 hover:bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] hover:text-muted-foreground group-hover/minimal-header:pointer-events-auto group-hover/minimal-header:opacity-100 group-focus-within/minimal-header:pointer-events-auto group-focus-within/minimal-header:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100";

/** Small pin shown on a pinned expert row. The action itself stays in the menu. */
export function ExpertPinMark({ pinned }: { pinned: boolean }) {
  const { t } = useTranslation();
  if (!pinned) return null;
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center text-muted-foreground opacity-70"
      title={t("chat.expertPin")}
    >
      <Pin size={12} strokeWidth={2} aria-hidden />
    </span>
  );
}

/** New-chat button plus a more menu for pin and hide on an expert nav row. */
export default function ExpertNavActions({
  variant,
  pinned,
  onTogglePin,
  onNewChat,
  onEdit,
  editingTeam = false,
  onHide,
  onUnhide,
}: {
  variant: "classic" | "minimal";
  pinned: boolean;
  onTogglePin: () => void;
  onNewChat: () => void;
  onEdit?: () => void;
  /** Team hosts use the team editor; solo experts use the expert editor. */
  editingTeam?: boolean;
  onHide?: () => void;
  onUnhide?: () => void;
}) {
  const { t } = useTranslation();
  const btnClass =
    variant === "minimal" ? MINIMAL_NAV_BTN_CLASS : CLASSIC_NAV_BTN_CLASS;
  const items: NonNullable<MenuProps["items"]> = [
    {
      key: "pin",
      icon: pinned ? <PinOff size={14} /> : <Pin size={14} />,
      label: pinned ? t("chat.expertUnpin") : t("chat.expertPin"),
      onClick: ({ domEvent }) => {
        domEvent.stopPropagation();
        onTogglePin();
      },
    },
  ];
  if (onEdit) {
    items.push({
      key: "edit",
      icon: <Pencil size={14} />,
      label: editingTeam
        ? t("experts.teams.editTitle")
        : t("experts.editExpert", "编辑专家"),
      onClick: ({ domEvent }) => {
        domEvent.stopPropagation();
        onEdit();
      },
    });
  }
  if (onHide) {
    items.push({
      key: "hide",
      icon: <EyeOff size={14} />,
      label: t("chat.expertHide"),
      onClick: ({ domEvent }) => {
        domEvent.stopPropagation();
        onHide();
      },
    });
  }
  if (onUnhide) {
    items.push({
      key: "unhide",
      icon: <Eye size={14} />,
      label: t("chat.expertUnhide"),
      onClick: ({ domEvent }) => {
        domEvent.stopPropagation();
        onUnhide();
      },
    });
  }
  return (
    <span
      className="inline-flex shrink-0 items-center gap-px group-[]/minimal-header:mr-0.5"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={btnClass}
        aria-label={t("chatWelcome.newChat")}
        title={t("chatWelcome.newChat")}
        onClick={(e) => {
          e.stopPropagation();
          onNewChat();
        }}
      >
        <MessageSquarePlus size={14} strokeWidth={1.75} aria-hidden />
      </button>
      <Dropdown menu={{ items }} trigger={["click"]} placement="bottomRight">
        <button
          type="button"
          className={btnClass}
          aria-label={t("common.more")}
          aria-haspopup="menu"
          onClick={(e) => e.stopPropagation()}
        >
          <MoreVertical size={14} strokeWidth={2} aria-hidden />
        </button>
      </Dropdown>
    </span>
  );
}
