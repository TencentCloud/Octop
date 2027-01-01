import { FileUp, FolderUp } from "lucide-react";
import { cn } from "@octop/ui";
import SkillPickerPopover from "./SkillPickerPopover";
import ExpertPickerPopover from "./ExpertPickerPopover";
import SubagentPickerPopover from "./SubagentPickerPopover";
import ConnectorPickerPopover from "./ConnectorPickerPopover";
import KnowledgePickerPopover from "./KnowledgePickerPopover";
import {
  ConversationModeMenu,
  conversationModeIcon,
} from "./ConversationModePicker";
import { SessionModeMenu, sessionModeIcon } from "./SessionModeMenu";
import SlashCommandMenu from "./SlashCommandMenu";
import { SHORTCUT_ICON_TONE_CLASS } from "../utils/slashShortcutStyles";
import type { CompactPickerKey } from "./ChatInputActionsRow";
import type { BuildChatInputMenusParams } from "./chatInputTypes";
import { buildChatModelMenu } from "./buildChatModelMenu";
import { renderCompactPlusMenu } from "./buildChatCompactPlusMenu";

export function buildChatInputMenus(outer: BuildChatInputMenusParams) {
  const modelMenu = buildChatModelMenu(outer);

  const shortcutMenu = (
    <div
      data-picker-panel=""
      className="flex w-[min(420px,calc(100vw-32px))] flex-col overflow-hidden rounded-[12px] bg-card group-[]/fullwidth:w-full group-[]/fullwidth:max-w-none group-[]/fullwidth:rounded-none group-[]/fullwidth:bg-transparent"
    >
      <div
        data-picker-list=""
        className="max-h-75 overflow-y-auto px-2 py-1.5 group-[]/fullwidth:max-h-none group-[]/fullwidth:px-2 group-[]/fullwidth:py-1.5"
      >
        <SlashCommandMenu
          groups={outer.slashPickerGroups}
          flatItems={outer.slashMenuItems}
          activeIndex={-1}
          disabled={outer.isStreaming || outer.disabled}
          variant="popover"
          itemsGridClassName="grid grid-cols-2 gap-x-1.5 gap-y-[3px] px-0.5 pt-0 pb-1 min-[520px]:grid-cols-3 group-[]/fullwidth:grid-cols-[repeat(auto-fill,minmax(180px,1fr))]"
          itemClassName="flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left outline-none transition-[background] duration-150 ease-[ease] hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-40"
          activeClassName=""
          categoryClassName="col-span-full px-1 pt-[5px] pb-[3px] text-[10px] font-semibold tracking-[0.04em] text-muted-foreground uppercase [&:not(:first-child)]:mt-0 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border [&:not(:first-child)]:pt-1.5"
          labelClassName="flex min-w-0 flex-1 flex-col gap-0.5"
          nameClassName="overflow-hidden text-ellipsis whitespace-nowrap text-[12px] leading-[1.3] font-medium text-foreground"
          cmdClassName="overflow-hidden text-ellipsis whitespace-nowrap text-[10px] leading-[1.25] text-muted-foreground"
          iconWrapClassName={(tone) =>
            cn(
              "inline-flex size-6.5 shrink-0 items-center justify-center rounded-[7px] leading-none",
              SHORTCUT_ICON_TONE_CLASS[tone] ?? SHORTCUT_ICON_TONE_CLASS.blue,
            )
          }
          onSelect={(command) => {
            outer.setShortcutOpen(false);
            outer.closePlusMenu();
            outer.onSlashShortcutSelect(command);
          }}
          onHover={() => undefined}
        />
      </div>
    </div>
  );

  const ModeIcon = outer.showManagedModes
    ? sessionModeIcon(outer.sessionMode)
    : conversationModeIcon(outer.conversationMode);

  const renderPlusMenu = () => renderCompactPlusMenu(outer, ModeIcon);

  const renderUploadMenu = (close: () => void) => (
    <div className="flex w-full flex-col gap-0.5 p-1.5" role="menu">
      <button
        type="button"
        role="menuitem"
        className={outer.MOBILE_OVERFLOW_ITEM_CLASS}
        onClick={() => {
          close();
          outer.onFileSelect();
        }}
      >
        <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
          <FileUp size={16} />
          <span>{outer.t("upload.files", "Files")}</span>
        </span>
      </button>
      <button
        type="button"
        role="menuitem"
        className={outer.MOBILE_OVERFLOW_ITEM_CLASS}
        onClick={() => {
          close();
          outer.onFolderSelect();
        }}
      >
        <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
          <FolderUp size={16} />
          <span>{outer.t("upload.folder", "Folder")}</span>
        </span>
      </button>
    </div>
  );

  const renderPickerBody = (key: CompactPickerKey) => {
    switch (key) {
      case "mode":
        return outer.showManagedModes ? (
          <SessionModeMenu
            modes={outer.sessionModes ?? []}
            modeId={outer.sessionMode}
            language={outer.i18n.language}
            onChange={(modeId) => {
              outer.onSessionModeChange?.(modeId);
              outer.closePlusMenu();
            }}
          />
        ) : (
          <ConversationModeMenu
            conversationMode={outer.conversationMode}
            onChange={(mode) => {
              outer.modeChange?.(mode);
              outer.closePlusMenu();
            }}
          />
        );
      case "model":
        return modelMenu;
      case "connector":
        return (
          <ConnectorPickerPopover
            connectors={outer.availableConnectors ?? []}
            selectedConnectors={outer.selectedConnectors}
            onConnectorsChange={outer.onConnectorsChange!}
            onNavigateAway={outer.closePlusMenu}
          />
        );
      case "knowledge":
        return (
          <KnowledgePickerPopover
            knowledgeBases={outer.availableKnowledgeBases ?? []}
            selectedKnowledgeBaseIds={outer.selectedKnowledgeBaseIds}
            onKnowledgeBaseIdsChange={outer.onKnowledgeBaseIdsChange!}
            onNavigateAway={outer.closePlusMenu}
            remoteManaged={outer.remoteManaged}
          />
        );
      case "skill":
        return (
          <SkillPickerPopover
            skills={outer.availableSkills ?? []}
            activeSlugs={outer.activeSkillSlugs}
            onSelectSkill={(slug) => {
              outer.onInsertSkillCommand?.(slug);
              outer.closePlusMenu();
            }}
            onNavigateAway={outer.closePlusMenu}
            remoteManaged={outer.remoteManaged}
          />
        );
      case "expert":
        return (
          <ExpertPickerPopover
            agents={outer.availableExperts ?? []}
            selectedAgentIds={outer.mentionedExperts}
            onSelect={outer.handleExpertSelect}
            onNavigateAway={outer.closePlusMenu}
            remoteManaged={outer.remoteManaged}
          />
        );
      case "subagent":
        return (
          <SubagentPickerPopover
            subagents={outer.availableSubagents ?? []}
            selectedSlugs={outer.mentionedSubagents}
            onSelect={outer.handleSubagentSelect}
            onNavigateAway={outer.closePlusMenu}
            remoteManaged={outer.remoteManaged}
          />
        );
      case "shortcut":
        return shortcutMenu;
      case "upload":
        return renderUploadMenu(outer.closePlusMenu);
      default:
        return null;
    }
  };
  return {
    ModeIcon,
    renderPickerBody,
    renderPlusMenu,
    renderUploadMenu,
    shortcutMenu,
  };
}
