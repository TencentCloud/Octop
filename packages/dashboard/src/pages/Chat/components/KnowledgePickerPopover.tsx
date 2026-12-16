import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Switch } from "@/ui";
import { Info, Settings2 } from "lucide-react";
import { cn } from "@octop/ui";
import SearchablePickerPanel, {
  pickerStyles,
} from "../../../components/ChatPicker/SearchablePickerPanel";
import { message } from "@/utils/message";
import type { KnowledgeBase } from "../../../api/modules/knowledgeBases";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { KnowledgeBaseAvatar } from "../../KnowledgeBases/knowledgeIcons";

interface KnowledgePickerPopoverProps {
  knowledgeBases: KnowledgeBase[];
  selectedKnowledgeBaseIds: string[];
  onKnowledgeBaseIdsChange: (ids: string[]) => void;
  onNavigateAway?: () => void;
  remoteManaged?: boolean;
}

export default function KnowledgePickerPopover({
  knowledgeBases,
  selectedKnowledgeBaseIds,
  onKnowledgeBaseIdsChange,
  onNavigateAway,
  remoteManaged = false,
}: KnowledgePickerPopoverProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const currentUserId = useCurrentUser()?.id ?? null;

  const filterFn = useCallback(
    (knowledgeBase: KnowledgeBase, query: string) =>
      knowledgeBase.name.toLowerCase().includes(query) ||
      knowledgeBase.description.toLowerCase().includes(query),
    [],
  );

  return (
    <SearchablePickerPanel
      items={knowledgeBases}
      filterFn={filterFn}
      searchPlaceholder={t("chat.knowledgePickerSearch")}
      emptyMessage={t("chat.knowledgePickerEmpty")}
      width="narrow"
      footerIcon={
        remoteManaged ? (
          <Info size={15} aria-hidden />
        ) : (
          <Settings2 size={15} aria-hidden />
        )
      }
      footerLabel={
        remoteManaged
          ? t("chat.remoteExpert.manageOnPeer")
          : t("chat.manageKnowledgeBases")
      }
      footerMuted={remoteManaged}
      onFooterClick={() => {
        if (remoteManaged) {
          message.info(t("chat.remoteExpert.manageToast"));
          return;
        }
        onNavigateAway?.();
        navigate("/knowledge-bases");
      }}
      renderItem={(knowledgeBase) => {
        const active = selectedKnowledgeBaseIds.includes(knowledgeBase.id);
        return (
          <div
            key={knowledgeBase.id}
            className={cn(
              "box-border flex w-full items-center gap-2 rounded-lg bg-transparent px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent focus-within:bg-accent",
              active &&
                "bg-[rgba(37,99,235,0.08)] hover:bg-[rgba(37,99,235,0.12)]",
            )}
          >
            <span className="inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[rgba(14,165,233,0.12)] text-[#0284c7]">
              <KnowledgeBaseAvatar
                iconUrl={knowledgeBase.icon_url}
                iconName={knowledgeBase.icon_name}
                size={knowledgeBase.icon_url?.trim() ? 32 : 16}
              />
            </span>
            <span className={pickerStyles.itemText}>
              <span className={pickerStyles.itemName}>
                {knowledgeBase.name}
              </span>
              {knowledgeBase.default_open &&
              currentUserId != null &&
              knowledgeBase.owner_user_id === currentUserId ? (
                <span className={pickerStyles.itemDesc}>
                  {t("knowledgeBases.defaultOpenBadge")}
                </span>
              ) : knowledgeBase.description ? (
                <span className={pickerStyles.itemDesc}>
                  {knowledgeBase.description}
                </span>
              ) : null}
            </span>
            <Switch
              size="small"
              className="ml-auto shrink-0"
              checked={active}
              onChange={(checked) => {
                const next = checked
                  ? [...selectedKnowledgeBaseIds, knowledgeBase.id]
                  : selectedKnowledgeBaseIds.filter(
                      (id) => id !== knowledgeBase.id,
                    );
                onKnowledgeBaseIdsChange(next);
              }}
            />
          </div>
        );
      }}
    />
  );
}
