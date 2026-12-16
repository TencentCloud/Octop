import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Bot, Info } from "lucide-react";
import { cn } from "@octop/ui";
import SearchablePickerPanel, {
  pickerStyles,
} from "../../../components/ChatPicker/SearchablePickerPanel";
import { message } from "@/utils/message";
import type { AgentSubagentSummary } from "../../../api/modules/subagents";

interface SubagentPickerPopoverProps {
  subagents: AgentSubagentSummary[];
  selectedSlugs: string[];
  onSelect: (subagent: AgentSubagentSummary) => void;
  onNavigateAway?: () => void;
  remoteManaged?: boolean;
}

export default function SubagentPickerPopover({
  subagents,
  selectedSlugs,
  onSelect,
  onNavigateAway,
  remoteManaged = false,
}: SubagentPickerPopoverProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const filterFn = useCallback(
    (subagent: AgentSubagentSummary, query: string) =>
      subagent.name.toLowerCase().includes(query) ||
      subagent.slug.toLowerCase().includes(query) ||
      (subagent.description || "").toLowerCase().includes(query),
    [],
  );

  return (
    <SearchablePickerPanel
      items={subagents}
      filterFn={filterFn}
      searchPlaceholder={t("chat.subagentPickerSearch")}
      emptyMessage={t("chat.subagentPickerEmpty")}
      width="compact"
      footerIcon={
        remoteManaged ? (
          <Info size={15} aria-hidden />
        ) : (
          <Bot size={15} aria-hidden />
        )
      }
      footerLabel={
        remoteManaged
          ? t("chat.remoteExpert.manageOnPeer")
          : t("chat.subagentPickerManage")
      }
      footerMuted={remoteManaged}
      onFooterClick={() => {
        if (remoteManaged) {
          message.info(t("chat.remoteExpert.manageToast"));
          return;
        }
        onNavigateAway?.();
        navigate("/personalization/subagents");
      }}
      renderItem={(subagent) => {
        const active = selectedSlugs.includes(subagent.slug);
        return (
          <button
            key={subagent.slug}
            type="button"
            className={cn(
              "flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
              active &&
                "bg-[rgba(13,148,136,0.1)] hover:bg-[rgba(13,148,136,0.14)]",
            )}
            onClick={() => onSelect(subagent)}
          >
            <span
              className="inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-[13px] leading-none font-semibold text-muted-foreground"
              aria-hidden
            >
              {subagent.emoji || "🤖"}
            </span>
            <span className={pickerStyles.itemText}>
              <span className={pickerStyles.itemName}>{subagent.name}</span>
              {subagent.description ? (
                <span className={pickerStyles.itemDesc}>
                  {subagent.description}
                </span>
              ) : (
                <span className={pickerStyles.itemDesc}>{subagent.slug}</span>
              )}
            </span>
          </button>
        );
      }}
    />
  );
}
