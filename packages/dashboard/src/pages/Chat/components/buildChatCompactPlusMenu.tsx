import type { ComponentType } from "react";
import {
  BookOpen,
  Bot,
  ChevronRight,
  CircleDot,
  Cpu,
  GraduationCap,
  Link2,
  Loader2,
  Paperclip,
  Play,
  Sparkles,
  Square,
  Wand2,
  Zap,
} from "lucide-react";
import { Tooltip, cn } from "@octop/ui";
import { acpSessionModeText } from "@/api/modules/acp";
import type { BuildChatInputMenusParams } from "./chatInputTypes";

export function renderCompactPlusMenu(
  outer: BuildChatInputMenusParams,
  ModeIcon: ComponentType<{ size?: number }>,
) {
  return (
    <div className="flex w-full flex-col gap-0.5 p-1.5">
      {outer.showModePicker && (
        <button
          type="button"
          className={cn(
            outer.MOBILE_OVERFLOW_ITEM_CLASS,
            outer.compactPicker === "mode" &&
              outer.MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          title={outer.settingsLockedHint}
          onClick={() => {
            if (outer.lockThreadSettings) return;
            outer.openCompactPicker("mode");
          }}
        >
          <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <ModeIcon size={16} />
            <span>{outer.t("chat.conversationMode.picker")}</span>
          </span>
          <span className={outer.MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <span className="max-w-22 overflow-hidden text-ellipsis whitespace-nowrap">
              {outer.showManagedModes
                ? outer.activeSessionMode
                  ? acpSessionModeText(
                      outer.activeSessionMode,
                      outer.i18n.language,
                      "name",
                    )
                  : outer.sessionMode
                : outer.t(`chat.conversationMode.${outer.conversationMode}`)}
            </span>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {outer.showModelPicker && (
        <button
          type="button"
          className={cn(
            outer.MOBILE_OVERFLOW_ITEM_CLASS,
            outer.compactPicker === "model" &&
              outer.MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          title={outer.settingsLockedHint}
          onClick={() => {
            if (outer.lockThreadSettings) return;
            outer.openCompactPicker("model");
          }}
        >
          <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Cpu size={16} />
            <span>{outer.t("chat.selectModel", "Model")}</span>
          </span>
          <span className={outer.MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <Tooltip
              title={outer.selectedModelTriggerLabel}
              mouseEnterDelay={0.4}
            >
              <span className="max-w-22 overflow-hidden text-ellipsis whitespace-nowrap">
                {outer.selectedModelTriggerLabel}
              </span>
            </Tooltip>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {outer.showConnectorPicker && (
        <button
          type="button"
          className={cn(
            outer.MOBILE_OVERFLOW_ITEM_CLASS,
            outer.compactPicker === "connector" &&
              outer.MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => outer.openCompactPicker("connector")}
        >
          <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Link2 size={16} />
            <span>{outer.t("connectors.chatPicker")}</span>
            <outer.PlusMenuCount count={outer.selectedConnectors.length} />
          </span>
          <span className={outer.MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {outer.showKnowledgePicker && (
        <button
          type="button"
          className={cn(
            outer.MOBILE_OVERFLOW_ITEM_CLASS,
            outer.compactPicker === "knowledge" &&
              outer.MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => outer.openCompactPicker("knowledge")}
        >
          <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <BookOpen size={16} />
            <span>{outer.t("chat.knowledgePicker")}</span>
            <outer.PlusMenuCount
              count={outer.selectedKnowledgeBaseIds.length}
            />
          </span>
          <span className={outer.MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {outer.showSkillPicker && (
        <button
          type="button"
          className={cn(
            outer.MOBILE_OVERFLOW_ITEM_CLASS,
            outer.compactPicker === "skill" &&
              outer.MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => outer.openCompactPicker("skill")}
        >
          <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Sparkles size={16} />
            <span>{outer.t("chat.skillPicker")}</span>
            <outer.PlusMenuCount count={outer.activeSkillSlugs.length} />
          </span>
          <span className={outer.MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {outer.showExpertPicker && (
        <button
          type="button"
          className={cn(
            outer.MOBILE_OVERFLOW_ITEM_CLASS,
            outer.compactPicker === "expert" &&
              outer.MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => outer.openCompactPicker("expert")}
        >
          <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <GraduationCap size={16} />
            <span>{outer.t("chat.expertPicker")}</span>
            <outer.PlusMenuCount
              count={outer.mentionedExperts.length}
              className="bg-[#d97706]"
            />
          </span>
          <span className={outer.MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {outer.showSubagentPicker && (
        <button
          type="button"
          className={cn(
            outer.MOBILE_OVERFLOW_ITEM_CLASS,
            outer.compactPicker === "subagent" &&
              outer.MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => outer.openCompactPicker("subagent")}
        >
          <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Bot size={16} />
            <span>{outer.t("chat.subagentPicker")}</span>
            <outer.PlusMenuCount
              count={outer.mentionedSubagents.length}
              className="bg-[#0d9488]"
            />
          </span>
          <span className={outer.MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {outer.useCompactControls && !outer.managed && (
        <button
          type="button"
          className={cn(
            outer.MOBILE_OVERFLOW_ITEM_CLASS,
            outer.compactPicker === "shortcut" &&
              outer.MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => outer.openCompactPicker("shortcut")}
        >
          <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Zap size={16} />
            <span>{outer.t("shortcut.title", "快捷指令")}</span>
          </span>
          <span className={outer.MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {outer.useCompactControls && (
        <button
          type="button"
          className={cn(
            outer.MOBILE_OVERFLOW_ITEM_CLASS,
            outer.compactPicker === "upload" &&
              outer.MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => outer.openCompactPicker("upload")}
        >
          <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Paperclip size={16} />
            <span>{outer.t("upload.action", "Upload")}</span>
          </span>
          <span className={outer.MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {outer.useCompactControls && (
        <button
          type="button"
          className={outer.MOBILE_OVERFLOW_ITEM_CLASS}
          disabled={outer.polishDisabled}
          onClick={() => {
            outer.onPolish();
            outer.closePlusMenu();
          }}
        >
          <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Wand2
              size={16}
              className={outer.polishing ? outer.SPIN_ICON_CLASS : undefined}
            />
            <span>{outer.t("chat.polish.tooltip")}</span>
          </span>
        </button>
      )}
      {outer.useCompactControls &&
        (outer.onStartBrowserRecording || outer.onStopBrowserRecording) && (
          <button
            type="button"
            className={outer.MOBILE_OVERFLOW_ITEM_CLASS}
            disabled={outer.disabled || outer.browserReplayBusy}
            onClick={() => {
              if (outer.browserRecording) outer.onStopBrowserRecording?.();
              else outer.onStartBrowserRecording?.();
              outer.closePlusMenu();
            }}
          >
            <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
              {outer.browserRecording ? (
                <Square size={16} />
              ) : (
                <CircleDot size={16} />
              )}
              <span>
                {outer.browserRecording
                  ? outer.t("browser.recordReplay.stop", "停止浏览器录制")
                  : outer.t("browser.recordReplay.start", "开始浏览器录制")}
              </span>
            </span>
          </button>
        )}
      {outer.useCompactControls && outer.onReplayBrowserRecording && (
        <button
          type="button"
          className={outer.MOBILE_OVERFLOW_ITEM_CLASS}
          disabled={
            outer.disabled ||
            outer.browserRecording ||
            outer.browserReplayBusy ||
            !outer.browserLastRecordingId
          }
          onClick={() => {
            outer.onReplayBrowserRecording?.();
            outer.closePlusMenu();
          }}
        >
          <span className={outer.MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            {outer.browserReplayBusy ? (
              <Loader2 size={16} className={outer.SPIN_ICON_CLASS} />
            ) : (
              <Play size={16} />
            )}
            <span>
              {outer.browserLastRecordingId
                ? outer.t(
                    "browser.recordReplay.replay",
                    "回放最近一次浏览器录制",
                  )
                : outer.t(
                    "browser.recordReplay.noRecording",
                    "请先完成一次浏览器录制",
                  )}
            </span>
          </span>
        </button>
      )}
    </div>
  );
}
