import {
  BookOpen,
  Bot,
  ChevronLeft,
  Cpu,
  GraduationCap,
  Link2,
  Paperclip,
  Plus,
  Sparkles,
  Zap,
} from "lucide-react";
import {
  Menu,
  MenuContent,
  MenuTrigger,
  Popover,
  PromptInputFooter,
  PromptInputTools,
  Tooltip,
  cn,
} from "@octop/ui";
import { catalogOffersUnattendedMode } from "@/api/modules/acp";
import HitlPolicyPicker from "./HitlPolicyPicker";
import ManagedApprovalPicker from "./ManagedApprovalPicker";
import type { CompactPickerKey } from "./ChatInputActionsRow";
import type { ChatInputActionsBarProps } from "./chatInputTypes";
import { ChatInputDesktopPlusMenu } from "./ChatInputDesktopPlusMenu";
import { ChatInputPrimaryActions } from "./ChatInputPrimaryActions";

export function ChatInputActionsBar(outer: ChatInputActionsBarProps) {
  const renderCompactPickerContent = () =>
    outer.compactPicker ? outer.renderPickerBody(outer.compactPicker) : null;

  const renderSecondaryActions = () => {
    const plusButton = (
      <button
        className={cn(
          outer.SECONDARY_BTN_CLASS,
          outer.overflowBadgeCount > 0 && outer.SECONDARY_BTN_ACTIVE_CLASS,
        )}
        type="button"
        aria-label={outer.t("chat.composerMore", "更多工具")}
        data-testid="composer-plus"
      >
        <Plus size={16} strokeWidth={1.7} />
        {outer.overflowBadgeCount > 0 && (
          <span className="pointer-events-none absolute -top-0.75 -right-0.75 h-3.75 min-w-3.75 rounded-full bg-[#2563eb] px-1 py-0 text-center text-[10px] leading-3.75 font-semibold text-white shadow-[0_0_0_1.5px_var(--popover)]">
            {outer.overflowBadgeCount}
          </span>
        )}
      </button>
    );

    const overflowIcon = (key: CompactPickerKey) => {
      switch (key) {
        case "mode":
          return <outer.ModeIcon size={16} strokeWidth={1.7} />;
        case "model":
          return <Cpu size={16} strokeWidth={1.7} />;
        case "connector":
          return <Link2 size={16} strokeWidth={1.7} />;
        case "knowledge":
          return <BookOpen size={16} strokeWidth={1.7} />;
        case "skill":
          return <Sparkles size={16} strokeWidth={1.7} />;
        case "expert":
          return <GraduationCap size={16} strokeWidth={1.7} />;
        case "subagent":
          return <Bot size={16} strokeWidth={1.7} />;
        case "shortcut":
          return <Zap size={16} strokeWidth={1.7} />;
        case "upload":
          return <Paperclip size={16} strokeWidth={1.7} />;
      }
    };

    return (
      <>
        {outer.flattenOverflow &&
          outer.overflowKeys.map((key: CompactPickerKey) => (
            <Popover
              key={key}
              trigger="click"
              placement="topLeft"
              arrow={false}
              open={outer.inlinePicker === key}
              onOpenChange={(open) => outer.setInlinePicker(open ? key : null)}
              content={outer.renderPickerBody(key)}
            >
              <Tooltip
                title={outer.compactPickerTitle[key]}
                mouseEnterDelay={0.4}
              >
                <button
                  className={outer.SECONDARY_BTN_CLASS}
                  type="button"
                  aria-label={outer.compactPickerTitle[key]}
                >
                  {overflowIcon(key)}
                </button>
              </Tooltip>
            </Popover>
          ))}
        {outer.showOverflowMenu && !outer.isMobile && (
          <Menu
            open={outer.overflowPopoverOpen}
            onOpenChange={(open) => {
              outer.setOverflowPopoverOpen(open);
              if (!open) outer.closeCompactPicker();
            }}
          >
            <Tooltip
              title={outer.t("chat.composerMore", "更多工具")}
              mouseEnterDelay={0.4}
            >
              <MenuTrigger render={plusButton} />
            </Tooltip>
            <MenuContent
              side="top"
              align="start"
              sideOffset={6}
              className="flex w-max min-w-65 max-w-[min(320px,calc(100vw-32px))] flex-col gap-0.5 p-1.5"
            >
              <ChatInputDesktopPlusMenu outer={outer} />
            </MenuContent>
          </Menu>
        )}
        {outer.showOverflowMenu && outer.isMobile && (
          <Popover
            trigger="click"
            placement="topLeft"
            arrow={false}
            open={outer.overflowPopoverOpen}
            overlayPadding="none"
            overlayClassName={
              outer.compactPicker ? "overflow-hidden" : undefined
            }
            content={
              <div className="relative w-max min-w-65 max-w-[min(440px,calc(100vw-32px))]">
                {!outer.compactPicker ? (
                  <div className="h-fit w-max min-w-65 max-w-[min(320px,calc(100vw-32px))] overflow-hidden rounded-[inherit]">
                    {outer.renderPlusMenu()}
                  </div>
                ) : (
                  <div
                    className="group/flyout chat-plus-flyout-panel flex h-fit max-h-[min(72vh,560px,var(--available-height,calc(100vh-16px)))] w-full min-w-0 max-w-[min(calc(100vw-32px),var(--available-width,calc(100vw-32px)))] flex-col overflow-hidden rounded-[inherit]"
                    data-testid="composer-plus-panel"
                  >
                    <button
                      type="button"
                      className="flex min-h-10 w-full shrink-0 cursor-pointer items-center gap-2 border-0 border-b border-border bg-transparent px-3 py-2 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
                      onClick={outer.closeCompactPicker}
                    >
                      <ChevronLeft size={16} />
                      <span>
                        {outer.compactPickerTitle[outer.compactPicker]}
                      </span>
                    </button>
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden *:min-h-0 *:flex-1">
                      {renderCompactPickerContent()}
                    </div>
                  </div>
                )}
              </div>
            }
            onOpenChange={(open) => {
              outer.setOverflowPopoverOpen(open);
              if (!open) outer.closeCompactPicker();
            }}
          >
            <Tooltip
              title={outer.t("chat.composerMore", "更多工具")}
              mouseEnterDelay={0.4}
            >
              {plusButton}
            </Tooltip>
          </Popover>
        )}
        {outer.onHitlPolicyChange &&
        outer.managed &&
        !catalogOffersUnattendedMode(outer.sessionModes ?? []) ? (
          <ManagedApprovalPicker
            policy={outer.hitlPolicy ?? { mode: "ask" }}
            onChange={outer.hitlChange ?? outer.onHitlPolicyChange}
            disabled={outer.lockThreadSettings}
            disabledHint={outer.settingsLockedHint}
          />
        ) : null}
        {outer.onHitlPolicyChange && !outer.managed ? (
          <HitlPolicyPicker
            policy={outer.hitlPolicy ?? { mode: "ask" }}
            onChange={outer.hitlChange ?? outer.onHitlPolicyChange}
            disabled={outer.lockThreadSettings}
            disabledHint={outer.settingsLockedHint}
          />
        ) : null}
        {!outer.useCompactControls && !outer.managed && (
          <Popover
            trigger="click"
            placement="topLeft"
            open={outer.shortcutOpen}
            onOpenChange={outer.setShortcutOpen}
            overlayPadding="none"
            content={outer.shortcutMenu}
          >
            <Tooltip
              title={outer.t("shortcut.title", "快捷指令")}
              mouseEnterDelay={0.4}
            >
              <button
                className={outer.SECONDARY_BTN_CLASS}
                type="button"
                aria-label={outer.t("shortcut.title", "快捷指令")}
              >
                <Zap size={16} strokeWidth={1.7} />
              </button>
            </Tooltip>
          </Popover>
        )}
        {!outer.useCompactControls && (
          <Popover
            trigger="click"
            placement="topLeft"
            open={outer.uploadOpen}
            onOpenChange={outer.setUploadOpen}
            overlayPadding="none"
            content={outer.renderUploadMenu(() => outer.setUploadOpen(false))}
          >
            <Tooltip
              title={outer.t("upload.tooltip", "Upload")}
              mouseEnterDelay={0.4}
            >
              <button
                className={outer.SECONDARY_BTN_CLASS}
                type="button"
                disabled={outer.uploading}
                aria-label={outer.t("upload.tooltip", "Upload")}
                aria-haspopup="menu"
              >
                <Paperclip size={16} strokeWidth={1.7} />
              </button>
            </Tooltip>
          </Popover>
        )}
      </>
    );
  };

  return (
    <PromptInputFooter
      ref={outer.actionsRowRef}
      data-compact={outer.useCompactControls ? "true" : undefined}
      className={cn(
        "chat-actions-row group/actions-row mt-1.5 items-center justify-start overflow-visible border-t-0 px-0 pt-1 pb-0 max-md:mt-1 max-md:flex-wrap max-md:gap-1 max-md:pt-1",
        outer.useCompactControls && "flex-wrap gap-1",
      )}
    >
      <PromptInputTools className="chat-secondary-actions order-1 flex-none items-center gap-2 pr-0.5 max-md:flex-auto max-md:gap-1 max-md:overflow-x-auto max-md:overflow-y-visible max-md:scrollbar-none max-md:[&::-webkit-scrollbar]:hidden">
        {renderSecondaryActions()}
      </PromptInputTools>
      {outer.conversationMode !== "craft" && !outer.isCompact ? (
        <p
          className="chat-mode-hint pointer-events-none order-2 m-0 ml-4 inline-flex min-w-0 flex-[0_1_auto] items-center gap-1.5 overflow-hidden text-ellipsis whitespace-nowrap text-xs leading-tight text-muted-foreground select-none group-data-[compact=true]/actions-row:order-0 group-data-[compact=true]/actions-row:ml-0 group-data-[compact=true]/actions-row:flex-[1_0_100%] group-data-[compact=true]/actions-row:pt-0 group-data-[compact=true]/actions-row:pb-0.5 max-md:order-0 max-md:ml-0 max-md:flex-[1_0_100%] max-md:pt-0 max-md:pb-0.5 [&_span]:overflow-hidden [&_span]:text-ellipsis [&_svg]:shrink-0"
          data-testid="conversation-mode-hint"
        >
          <outer.ModeIcon size={14} aria-hidden />
          <span>
            {outer.t(`chat.conversationMode.${outer.conversationMode}Reminder`)}
          </span>
        </p>
      ) : null}
      <ChatInputPrimaryActions outer={outer} />
    </PromptInputFooter>
  );
}
