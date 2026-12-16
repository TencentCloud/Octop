import {
  Square,
  Paperclip,
  FileUp,
  FolderUp,
  Zap,
  Link2,
  Sparkles,
  Wand2,
  CircleDot,
  Play,
  Loader2,
  Cpu,
  Brain,
  GraduationCap,
  BookOpen,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  Route,
  Info,
  Search,
  Star,
} from "lucide-react";
import { Tooltip, cn } from "@octop/ui";
import { message } from "@/utils/message";
import { acpSessionModeText } from "@/api/modules/acp";
import { modelOptionLabel, modelOptionValue } from "@/utils/modelOptions";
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

export function buildChatInputMenus(outer: Record<string, any>) {
  const reasoningMenu = outer.reasoningModelCapability ? (
    <div className="max-h-70 w-55 min-w-32 overflow-y-auto p-1 group-[]/flyout:max-h-none group-[]/flyout:w-full group-[]/flyout:min-w-0 group-[]/flyout:overflow-auto">
      <div className="flex min-h-8.5 items-center gap-1 overflow-hidden px-2 py-1.5 text-sm font-semibold text-foreground [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap">
        <button
          type="button"
          className="-ml-1.5 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-muted-foreground hover:bg-accent"
          onClick={() => outer.setReasoningModelRef(null)}
          aria-label={outer.t("common.back", "返回")}
        >
          <ChevronLeft size={16} />
        </button>
        <Tooltip
          title={
            outer.reasoningModel ? modelOptionLabel(outer.reasoningModel) : ""
          }
          mouseEnterDelay={0.4}
        >
          <span>
            {outer.reasoningModel ? modelOptionLabel(outer.reasoningModel) : ""}
          </span>
        </Tooltip>
      </div>
      {outer.reasoningModelCapability.adapter === "status_only" ? (
        <div className="flex w-full items-center justify-start gap-2 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left text-sm text-primary [&_span]:flex-1">
          <Brain size={16} />
          <span>{outer.t("chat.reasoningAlways", "始终推理")}</span>
          <Check size={16} />
        </div>
      ) : (
        <>
          <div className={outer.REASONING_SECTION_LABEL_CLASS}>
            {outer.t("chat.reasoningMode", "思考模式")}
          </div>
          {(outer.reasoningModelCapability.toggle
            ? (["auto", "enabled", "disabled"] as const)
            : (["auto", "enabled"] as const)
          ).map((mode) => (
            <button
              key={mode}
              type="button"
              className={cn(
                outer.REASONING_CHOICE_CLASS,
                outer.reasoningMode === mode &&
                  outer.REASONING_CHOICE_ACTIVE_CLASS,
              )}
              onClick={() =>
                outer.reasoningChange?.(mode, outer.reasoningEffort)
              }
            >
              <span>{outer.reasoningModeLabel(mode)}</span>
              {outer.reasoningMode === mode && <Check size={16} />}
            </button>
          ))}
          {outer.reasoningModelCapability.efforts.length > 0 && (
            <>
              <div className="mx-1 mt-1.25 mb-0 h-px bg-(--border)" />
              <div className={outer.REASONING_SECTION_LABEL_CLASS}>
                {outer.t("chat.reasoningEffort", "思考强度")}
              </div>
              {outer.reasoningModelCapability.efforts.map((effort: any) => (
                <button
                  key={effort}
                  type="button"
                  className={cn(
                    outer.REASONING_CHOICE_CLASS,
                    outer.reasoningEffort === effort &&
                      outer.REASONING_CHOICE_ACTIVE_CLASS,
                  )}
                  onClick={() =>
                    outer.reasoningChange?.(
                      outer.reasoningMode === "disabled"
                        ? "enabled"
                        : outer.reasoningMode,
                      effort,
                    )
                  }
                >
                  <span>{effort}</span>
                  {outer.reasoningEffort === effort && <Check size={16} />}
                </button>
              ))}
            </>
          )}
        </>
      )}
    </div>
  ) : null;

  const modelMenu = (
    <div className="flex max-w-[min(620px,calc(100vw-32px))] items-stretch p-1 group-[]/flyout:box-border group-[]/flyout:flex-col group-[]/flyout:min-w-[8rem] group-[]/flyout:max-w-[min(336px,calc(100vw-48px))] group-[]/flyout:p-0">
      {!reasoningMenu && (
        <div className="flex min-w-32 max-w-[min(336px,calc(100vw-32px))] flex-col group-[]/flyout:min-h-0 group-[]/flyout:min-w-0 group-[]/flyout:max-w-none">
          <div className="group/search relative mx-1.5 mt-1.5 mb-0.5 group-[]/flyout:shrink-0">
            <input
              type="search"
              className="box-border h-8 w-full rounded-lg border border-input bg-popover pr-2.5 pl-[30px] text-[13px] leading-[1.4] text-foreground transition-[border-color,box-shadow] duration-150 outline-none placeholder:text-muted-foreground hover:not-focus:border-(--border-strong) focus:border-primary/40 focus:ring-2 focus:ring-primary/12"
              placeholder={outer.t("chat.modelPickerSearch", "Search models")}
              value={outer.modelQuery}
              onChange={(event) => outer.setModelQuery(event.target.value)}
            />
            <Search
              size={14}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground transition-colors duration-150 group-focus-within/search:text-foreground/80"
              aria-hidden
            />
          </div>
          <div className="flex max-h-70 min-w-32 max-w-[min(336px,calc(100vw-32px))] flex-col gap-0.5 overflow-y-auto pt-1.5 pb-0.5 group-[]/flyout:min-h-0 group-[]/flyout:min-w-0 group-[]/flyout:max-w-none group-[]/flyout:max-h-none group-[]/flyout:flex-1">
            {outer.showAutoModel ? (
              <button
                type="button"
                className={cn(
                  "relative flex w-full cursor-pointer select-none flex-col items-start gap-0.5 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                  !outer.selectedModel &&
                    "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] text-primary hover:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]",
                )}
                onClick={() => {
                  outer.modelChange?.(null);
                  outer.closePlusMenu();
                }}
              >
                <span className="flex items-center gap-2">
                  <Route size={16} aria-hidden />
                  <span
                    className={cn(
                      "min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap font-medium text-foreground group-[]/flyout:[word-break:normal]",
                      !outer.selectedModel && "text-primary",
                    )}
                  >
                    {outer.autoLabel}
                  </span>
                </span>
                <span className="pl-6 text-[11px] text-muted-foreground">
                  {outer.autoHint}
                </span>
              </button>
            ) : null}
            {outer.filteredModels.map((model: any) => {
              const value = modelOptionValue(model);
              const active = outer.selectedModel === value;
              const capability = model.reasoning_config;
              const summary = outer.reasoningSummary(model, active);
              return (
                <div
                  key={value}
                  className={cn(
                    "flex w-full items-stretch rounded-lg transition-colors hover:bg-accent focus-within:bg-accent",
                    active &&
                      "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] text-primary hover:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]",
                  )}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent py-1.5 pr-1.5 pl-2 text-left text-sm outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    onClick={() => {
                      outer.modelChange?.(active ? null : value);
                      outer.closePlusMenu();
                    }}
                  >
                    <img
                      src={outer.resolveModelLogo(model)}
                      alt=""
                      className="size-4 shrink-0 rounded-[3px] object-contain"
                    />
                    <Tooltip
                      title={modelOptionLabel(model)}
                      mouseEnterDelay={0.4}
                      placement="top"
                    >
                      <span
                        className={cn(
                          "min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap font-medium text-foreground group-[]/flyout:[word-break:normal]",
                          active && "text-primary",
                        )}
                      >
                        {modelOptionLabel(model)}
                      </span>
                    </Tooltip>
                  </button>
                  <button
                    type="button"
                    className={cn(
                      "my-1 mr-1 inline-flex w-7 flex-none cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent text-muted-foreground hover:text-primary focus-visible:text-primary disabled:cursor-default disabled:opacity-60",
                      outer.preferredModelRef === value && "text-primary",
                    )}
                    aria-label={
                      outer.preferredModelRef === value
                        ? outer.t("models.clearPreferred")
                        : outer.t("models.setAsPreferred")
                    }
                    disabled={outer.preferredBusy}
                    onClick={() =>
                      void outer.togglePreferredModel(
                        value,
                        modelOptionLabel(model),
                      )
                    }
                  >
                    <Star
                      size={14}
                      fill={
                        outer.preferredModelRef === value
                          ? "currentColor"
                          : "none"
                      }
                    />
                  </button>
                  {capability && outer.onReasoningChange && (
                    <button
                      type="button"
                      className="inline-flex max-w-29 shrink-0 cursor-pointer items-center justify-end gap-1 border-0 bg-transparent py-2 pr-2 pl-1 text-[11px] text-muted-foreground hover:text-primary focus-visible:rounded-[6px] focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap"
                      onClick={() => outer.openModelReasoning(value)}
                      aria-label={`${modelOptionLabel(model)} ${outer.t(
                        "chat.reasoningMode",
                        "思考模式",
                      )}`}
                    >
                      <Brain size={14} />
                      {summary && <span>{summary}</span>}
                      {capability.adapter !== "status_only" && (
                        <ChevronRight size={15} />
                      )}
                    </button>
                  )}
                </div>
              );
            })}
            {!outer.showAutoModel && outer.filteredModels.length === 0 ? (
              <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">
                {outer.t("chat.modelPickerEmpty", "No matching models")}
              </div>
            ) : null}
          </div>
          <div className="my-1 h-px w-full bg-(--border) group-[]/flyout:shrink-0" />
          <button
            type="button"
            className={cn(
              "flex w-full cursor-pointer select-none items-center justify-center gap-1.5 rounded-lg border-0 bg-transparent px-2 py-1.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring group-[]/flyout:shrink-0",
              outer.remoteManaged &&
                "cursor-default text-muted-foreground hover:bg-transparent hover:text-muted-foreground",
            )}
            onClick={() => {
              if (outer.remoteManaged) {
                message.info(outer.t("chat.remoteExpert.manageToast"));
                return;
              }
              outer.closePlusMenu();
              outer.navigate("/admin/models");
            }}
          >
            {outer.remoteManaged ? (
              <Info size={15} aria-hidden />
            ) : (
              <Cpu size={15} aria-hidden />
            )}
            <span>
              {outer.remoteManaged
                ? outer.t("chat.remoteExpert.manageOnPeer")
                : outer.t("chat.modelPickerManage")}
            </span>
          </button>
        </div>
      )}
      {reasoningMenu}
    </div>
  );

  const shortcutMenu = (
    <div className="flex w-[min(420px,calc(100vw-32px))] flex-col overflow-hidden rounded-[12px] bg-card">
      <div className="max-h-75 overflow-y-auto px-2 py-1.5">
        <SlashCommandMenu
          groups={outer.slashPickerGroups}
          flatItems={outer.slashMenuItems}
          activeIndex={-1}
          disabled={outer.isStreaming || outer.disabled}
          variant="popover"
          itemsGridClassName="grid grid-cols-2 gap-x-1.5 gap-y-[3px] px-0.5 pt-0 pb-1 min-[520px]:grid-cols-3"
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

  const renderPlusMenu = () => (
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
            outer.onReplayBrowserRecording();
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
