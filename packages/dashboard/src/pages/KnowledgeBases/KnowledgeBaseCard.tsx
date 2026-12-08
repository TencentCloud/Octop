import type { MenuProps } from "@/ui";
import { Dropdown, Tooltip } from "@/ui";
import { MoreHorizontal, Waypoints } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { KnowledgeBase } from "../../api/modules/knowledgeBases";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardId,
  OctopCardMoreBtn,
  OctopCardName,
  OctopCardNameRow,
  OctopCardOutlineBtn,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../components/OctopCard";
import {
  SharedAvatarMark,
  SharedResourceBadge,
} from "../../components/SharedResourceBadge";
import { KnowledgeBaseAvatar } from "./knowledgeIcons";

function formatKnowledgeOwner(
  base: Pick<
    KnowledgeBase,
    "owner_display_name" | "owner_username" | "owner_user_id"
  >,
): string {
  const displayName = base.owner_display_name?.trim() || "";
  const username = base.owner_username?.trim() || "";
  return displayName || username || String(base.owner_user_id);
}

interface KnowledgeBaseCardProps {
  base: KnowledgeBase;
  owned: boolean;
  usable: boolean;
  menuItems?: MenuProps["items"];
  onOpen: (base: KnowledgeBase) => void;
  onOpenGraph?: (base: KnowledgeBase) => void;
  onAddToChat: (base: KnowledgeBase) => void;
}

export function KnowledgeBaseCard({
  base,
  owned,
  usable,
  menuItems,
  onOpen,
  onOpenGraph,
  onAddToChat,
}: KnowledgeBaseCardProps) {
  const { t } = useTranslation();
  const ownerName = formatKnowledgeOwner(base);
  const hasPortrait = Boolean(base.icon_url?.trim());
  const hasMenu = Boolean(menuItems?.some((item) => item && "key" in item));

  return (
    <OctopCard
      clickable
      role="button"
      tabIndex={0}
      onClick={() => onOpen(base)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(base);
        }
      }}
    >
      <OctopCardHeader>
        <SharedAvatarMark
          shared={base.shared}
          owned={owned}
          ownerName={ownerName}
        >
          <OctopCardIcon
            style={{
              color: "var(--primary)",
              background: "transparent",
              boxShadow: "none",
            }}
          >
            <KnowledgeBaseAvatar
              iconUrl={base.icon_url}
              iconName={base.icon_name}
              size={hasPortrait ? 42 : 22}
            />
          </OctopCardIcon>
        </SharedAvatarMark>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName>{base.name}</OctopCardName>
            {base.default_open ? (
              <OctopCardState>
                {t("knowledgeBases.defaultOpenBadge")}
              </OctopCardState>
            ) : null}
            <SharedResourceBadge
              shared={base.shared && owned}
              owned
              ownerName={ownerName}
            />
          </OctopCardNameRow>
          <OctopCardId
            value={base.id}
            label={t("knowledgeBases.baseId")}
            copyTitle={t("knowledgeBases.copyBaseId")}
          />
        </OctopCardTitleBlock>
        {hasMenu ? (
          <OctopCardHeaderActions>
            <Dropdown
              menu={{ items: menuItems }}
              trigger={["click"]}
              placement="bottomRight"
            >
              <OctopCardMoreBtn
                aria-label={t("common.more")}
                onClick={(event) => event.stopPropagation()}
              >
                <MoreHorizontal size={15} />
              </OctopCardMoreBtn>
            </Dropdown>
          </OctopCardHeaderActions>
        ) : null}
      </OctopCardHeader>

      <OctopCardDesc
        title={base.description || t("knowledgeBases.noDescription")}
      >
        {base.description || t("knowledgeBases.noDescription")}
      </OctopCardDesc>

      <OctopCardFooter>
        <OctopCardFooterStart>
          <span className="min-w-0 overflow-hidden text-xs leading-5 text-ellipsis whitespace-nowrap text-muted-foreground">
            {t("knowledgeBases.documentCount", { count: base.doc_count })}
            {" · "}
            {t("knowledgeBases.createdBy", { name: ownerName })}
          </span>
        </OctopCardFooterStart>
        {usable || onOpenGraph ? (
          <OctopCardFooterRight>
            {onOpenGraph ? (
              <Tooltip title={t("knowledgeBases.graphView")}>
                <span>
                  <OctopCardIconBtn
                    aria-label={t("knowledgeBases.graphView")}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenGraph(base);
                    }}
                  >
                    <Waypoints size={16} />
                  </OctopCardIconBtn>
                </span>
              </Tooltip>
            ) : null}
            {usable ? (
              <OctopCardOutlineBtn
                onClick={(event) => {
                  event.stopPropagation();
                  onAddToChat(base);
                }}
              >
                {t("knowledgeBases.addToChat")}
              </OctopCardOutlineBtn>
            ) : null}
          </OctopCardFooterRight>
        ) : null}
      </OctopCardFooter>
    </OctopCard>
  );
}
