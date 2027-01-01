import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Eye, EyeOff, GraduationCap, Info } from "lucide-react";
import { cn } from "@octop/ui";
import SearchablePickerPanel, {
  pickerStyles,
} from "@/components/ChatPicker/SearchablePickerPanel";
import { message } from "@/utils/message";
import ExpertAgentAvatar, { type ChatAgentOption } from "./ExpertAgentAvatar";
import { incomingShareProps } from "@/components/SharedResourceBadge";
import RemoteExpertHint from "./RemoteExpertHint";
import { SharedResourceBadge } from "@/components/SharedResourceBadge";
import { groupExpertsByConnection } from "@/utils/remoteExpert";
import { useHiddenSharedExperts } from "../hooks/useHiddenSharedExperts";

export type { ChatAgentOption };

interface ExpertPickerPopoverProps {
  agents: ChatAgentOption[];
  selectedAgentIds: string[];
  onSelect: (agent: ChatAgentOption) => void;
  onNavigateAway?: () => void;
  remoteManaged?: boolean;
}

export default function ExpertPickerPopover({
  agents,
  selectedAgentIds,
  onSelect,
  onNavigateAway,
  remoteManaged = false,
}: ExpertPickerPopoverProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [showingHidden, setShowingHidden] = useState(false);
  const { filterVisible, pickHidden, hide, unhide, canHide } =
    useHiddenSharedExperts();

  const hiddenAgents = useMemo(() => pickHidden(agents), [agents, pickHidden]);
  const visibleAgents = useMemo(
    () =>
      filterVisible(agents, {
        keepAgentIds: selectedAgentIds,
      }),
    [agents, filterVisible, selectedAgentIds],
  );

  // Leave the hidden-only view once nothing remains hidden.
  const viewingHidden = showingHidden && hiddenAgents.length > 0;
  const listAgents = viewingHidden ? hiddenAgents : visibleAgents;
  const grouped = useMemo(
    () => groupExpertsByConnection(listAgents, t("agentSelector.localGroup")),
    [listAgents, t],
  );
  const showGroups = grouped.length > 1;
  const pickerItems = useMemo(
    () => (showGroups ? grouped.flatMap((group) => group.agents) : listAgents),
    [grouped, listAgents, showGroups],
  );

  const filterFn = useCallback(
    (agent: ChatAgentOption, query: string) =>
      agent.name.toLowerCase().includes(query) ||
      agent.agent_id.toLowerCase().includes(query),
    [],
  );

  return (
    <SearchablePickerPanel
      items={pickerItems}
      filterFn={filterFn}
      searchPlaceholder={
        viewingHidden
          ? t("chat.expertPickerHiddenSearch")
          : t("chat.expertPickerSearch")
      }
      emptyMessage={
        viewingHidden
          ? t("chat.expertPickerHiddenEmpty")
          : t("chat.expertPickerEmpty")
      }
      width="compact"
      getGroupKey={
        showGroups
          ? (agent) =>
              agent.bridge
                ? (agent.bridge_connection_id ??
                  agent.bridge_connection_name ??
                  "_")
                : "local"
          : undefined
      }
      renderGroupHeader={
        showGroups
          ? (key, first) => (
              <div className="px-3 pt-2 pb-1 text-[11px] font-medium tracking-[0.02em] text-muted-foreground">
                {first.bridge
                  ? `${first.bridge_connection_name || key}${
                      first.bridge_disconnected
                        ? ` · ${t("agentSelector.disconnected")}`
                        : ""
                    }`
                  : t("agentSelector.localGroup")}
              </div>
            )
          : undefined
      }
      footerIcon={
        remoteManaged ? (
          <Info size={15} aria-hidden />
        ) : (
          <GraduationCap size={15} aria-hidden />
        )
      }
      footerLabel={
        remoteManaged
          ? t("chat.remoteExpert.manageOnPeer")
          : t("chat.expertPickerManage")
      }
      footerMuted={remoteManaged}
      onFooterClick={() => {
        if (remoteManaged) {
          message.info(t("chat.remoteExpert.manageToast"));
          return;
        }
        onNavigateAway?.();
        navigate("/experts");
      }}
      beforeFooter={
        hiddenAgents.length > 0 ? (
          <button
            type="button"
            className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-sm border-0 bg-transparent px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            onClick={() => setShowingHidden((v) => !v)}
          >
            {viewingHidden
              ? t("chat.expertPickerShowVisible")
              : t("chat.expertPickerHidden", { count: hiddenAgents.length })}
          </button>
        ) : null
      }
      renderItem={(agent) => {
        const active = selectedAgentIds.includes(agent.agent_id);
        const hideable = canHide(agent);
        return (
          <div
            key={agent.agent_id}
            className={cn(
              "group/expert-row relative flex w-full cursor-pointer items-center gap-0 rounded-lg border-0 bg-transparent p-0 text-left text-sm transition-colors hover:bg-accent focus-within:bg-accent",
              active &&
                "bg-[rgba(245,158,11,0.1)] hover:bg-[rgba(245,158,11,0.14)]",
            )}
          >
            <button
              type="button"
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent py-1.5 pr-1 pl-2 text-left text-inherit outline-none after:absolute after:inset-0 after:rounded-lg after:content-[''] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              onClick={() => onSelect(agent)}
            >
              <ExpertAgentAvatar
                iconName={agent.icon_name}
                iconUrl={agent.icon_url}
                color={agent.color}
                size={32}
                iconSize={18}
                managedRunner={agent.managed_runner}
                {...incomingShareProps(agent)}
              />
              <span className="flex min-w-0 flex-1 flex-row items-center gap-1.5">
                <span className={pickerStyles.itemName}>{agent.name}</span>
                <SharedResourceBadge
                  shared={agent.is_shared}
                  owned={agent.is_owner !== false}
                  ownerName={agent.owner_username}
                />
                <RemoteExpertHint agent={agent} />
              </span>
            </button>
            {hideable ? (
              <button
                type="button"
                className="relative z-1 mr-1.5 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent text-muted-foreground opacity-0 transition-[background,color,opacity] duration-150 ease-[ease] hover:bg-accent hover:text-foreground group-hover/expert-row:opacity-100 group-focus-within/expert-row:opacity-100"
                title={
                  viewingHidden ? t("chat.expertUnhide") : t("chat.expertHide")
                }
                aria-label={
                  viewingHidden ? t("chat.expertUnhide") : t("chat.expertHide")
                }
                onClick={(e) => {
                  e.stopPropagation();
                  if (viewingHidden) unhide(agent.agent_id);
                  else hide(agent.agent_id);
                }}
              >
                {viewingHidden ? <Eye size={15} /> : <EyeOff size={15} />}
              </button>
            ) : null}
          </div>
        );
      }}
    />
  );
}
