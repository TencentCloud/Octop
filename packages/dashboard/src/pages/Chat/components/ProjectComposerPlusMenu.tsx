import {
  BookOpen,
  Bot,
  ChevronLeft,
  ChevronRight,
  FolderUp,
  GraduationCap,
  ImagePlus,
  Link2,
  Paperclip,
  Plus,
  Sparkles,
  Zap,
} from "lucide-react";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
  Popover,
  Tooltip,
  cn,
} from "@octop/ui";
import { acpSessionModeText, type AcpSessionMode } from "@/api/modules/acp";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import {
  MOBILE_OVERFLOW_ITEM_CLASS,
  MOBILE_OVERFLOW_ITEM_MAIN_CLASS,
  MOBILE_OVERFLOW_ITEM_META_CLASS,
  PLUS_MENU_SUBTRIGGER_CLASS,
  PLUS_MENU_SUBTRIGGER_MAIN_CLASS,
  PlusMenuCount,
  type CompactPickerKey,
} from "./chatInputActionsStyles";

const PLUS_BTN_CLASS =
  "relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2";

interface ProjectComposerPlusMenuProps {
  t: TFunction;
  language: string;
  isMobile: boolean;
  disabled: boolean;
  uploading: boolean;
  managed: boolean;
  lockThreadSettings: boolean;
  settingsLockedHint?: string;
  plusOpen: boolean;
  setPlusOpen: (open: boolean) => void;
  compactPicker: CompactPickerKey | null;
  openCompactPicker: (key: CompactPickerKey) => void;
  closeCompactPicker: () => void;
  compactPickerTitle: Record<CompactPickerKey, string>;
  renderPickerBody: (key: CompactPickerKey) => ReactNode;
  ModeIcon: (props: { size?: number }) => ReactNode;
  showModePicker: boolean;
  showManagedModes: boolean;
  activeSessionMode?: AcpSessionMode;
  sessionMode: string;
  conversationMode: "ask" | "plan" | "craft";
  showConnectorPicker: boolean;
  selectedConnectorCount: number;
  showKnowledgePicker: boolean;
  selectedKnowledgeCount: number;
  showSkillPicker: boolean;
  activeSkillCount: number;
  showExpertPicker: boolean;
  mentionedExpertCount: number;
  showSubagentPicker: boolean;
  mentionedSubagentCount: number;
  badgeCount: number;
  onImageSelect: () => void;
  onFileSelect: () => void;
  onFolderSelect: () => void;
}

export function ProjectComposerPlusMenu({
  t,
  language,
  isMobile,
  disabled,
  uploading,
  managed,
  lockThreadSettings,
  settingsLockedHint,
  plusOpen,
  setPlusOpen,
  compactPicker,
  openCompactPicker,
  closeCompactPicker,
  compactPickerTitle,
  renderPickerBody,
  ModeIcon,
  showModePicker,
  showManagedModes,
  activeSessionMode,
  sessionMode,
  conversationMode,
  showConnectorPicker,
  selectedConnectorCount,
  showKnowledgePicker,
  selectedKnowledgeCount,
  showSkillPicker,
  activeSkillCount,
  showExpertPicker,
  mentionedExpertCount,
  showSubagentPicker,
  mentionedSubagentCount,
  badgeCount,
  onImageSelect,
  onFileSelect,
  onFolderSelect,
}: ProjectComposerPlusMenuProps) {
  const renderDesktopSubContent = (key: CompactPickerKey) => (
    <MenuSubContent
      className="group/flyout chat-plus-flyout-panel flex h-fit max-h-[min(400px,calc(100vh-16px))] w-max min-w-0 max-w-[calc(100vw-48px)] flex-col overflow-hidden"
      data-testid="composer-plus-panel"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden *:min-h-0 *:flex-1">
        {renderPickerBody(key)}
      </div>
    </MenuSubContent>
  );

  const plusButton = (
    <button
      type="button"
      disabled={disabled && !showModePicker}
      aria-label={t("chat.composerMore", "更多工具")}
      data-testid="composer-plus"
      className={cn(
        PLUS_BTN_CLASS,
        badgeCount > 0 && "bg-(--info-surface) text-info-foreground",
      )}
    >
      <Plus size={16} strokeWidth={1.8} />
      {badgeCount > 0 && (
        <span className="pointer-events-none absolute -top-0.75 -right-0.75 h-3.75 min-w-3.75 rounded-full bg-primary px-1 py-0 text-center text-[10px] leading-3.75 font-semibold text-primary-foreground shadow-[0_0_0_1.5px_var(--popover)]">
          {badgeCount}
        </span>
      )}
    </button>
  );

  const items: {
    key: CompactPickerKey;
    show: boolean;
    icon: ReactNode;
    label: string;
    count?: number;
    countClassName?: string;
    meta?: string;
    itemDisabled?: boolean;
    title?: string;
  }[] = [
    {
      key: "mode",
      show: showModePicker,
      icon: <ModeIcon size={16} />,
      label: t("chat.conversationMode.picker"),
      meta: showManagedModes
        ? activeSessionMode
          ? acpSessionModeText(activeSessionMode, language, "name")
          : sessionMode
        : t(`chat.conversationMode.${conversationMode}`),
      itemDisabled: lockThreadSettings,
      title: settingsLockedHint,
    },
    {
      key: "connector",
      show: showConnectorPicker,
      icon: <Link2 size={16} />,
      label: t("connectors.chatPicker"),
      count: selectedConnectorCount,
    },
    {
      key: "knowledge",
      show: showKnowledgePicker,
      icon: <BookOpen size={16} />,
      label: t("chat.knowledgePicker"),
      count: selectedKnowledgeCount,
    },
    {
      key: "skill",
      show: showSkillPicker,
      icon: <Sparkles size={16} />,
      label: t("chat.skillPicker"),
      count: activeSkillCount,
    },
    {
      key: "expert",
      show: showExpertPicker,
      icon: <GraduationCap size={16} />,
      label: t("chat.expertPicker"),
      count: mentionedExpertCount,
      countClassName: "bg-[#d97706]",
    },
    {
      key: "subagent",
      show: showSubagentPicker,
      icon: <Bot size={16} />,
      label: t("chat.subagentPicker"),
      count: mentionedSubagentCount,
      countClassName: "bg-[#0d9488]",
    },
    {
      key: "shortcut",
      show: !managed,
      icon: <Zap size={16} />,
      label: t("shortcut.title", "快捷指令"),
    },
  ];

  const uploadActions = [
    {
      key: "upload-image",
      icon: <ImagePlus size={16} />,
      label: t("upload.image", "上传图片"),
      onClick: onImageSelect,
      testId: "project-plus-upload-image",
    },
    {
      key: "upload-file",
      icon: <Paperclip size={16} />,
      label: t("upload.file", "上传文件"),
      onClick: onFileSelect,
      testId: "project-plus-upload-file",
    },
    {
      key: "upload-folder",
      icon: <FolderUp size={16} />,
      label: t("upload.folder", "上传文件夹"),
      onClick: onFolderSelect,
      testId: "project-plus-upload-folder",
    },
  ];

  const visibleItems = items.filter((item) => item.show);

  if (!isMobile) {
    return (
      <Menu
        open={plusOpen}
        onOpenChange={(open) => {
          setPlusOpen(open);
          if (!open) closeCompactPicker();
        }}
      >
        <Tooltip
          title={t("chat.composerMore", "更多工具")}
          mouseEnterDelay={0.4}
        >
          <MenuTrigger render={plusButton} />
        </Tooltip>
        <MenuContent
          side="top"
          align="start"
          sideOffset={6}
          className="flex w-max min-w-60 max-w-[min(320px,calc(100vw-32px))] flex-col gap-0.5 p-1.5"
        >
          {uploadActions.map((action) => (
            <MenuItem
              key={action.key}
              disabled={uploading}
              data-testid={action.testId}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-[13px] text-foreground"
              onClick={() => {
                setPlusOpen(false);
                closeCompactPicker();
                action.onClick();
              }}
            >
              {action.icon}
              <span>{action.label}</span>
            </MenuItem>
          ))}
          <MenuSeparator className="my-1" />
          {visibleItems.map((item) => (
            <MenuSub key={item.key}>
              <MenuSubTrigger
                className={PLUS_MENU_SUBTRIGGER_CLASS}
                disabled={item.itemDisabled}
                title={item.title}
              >
                <span className={PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
                  {item.icon}
                  <span>{item.label}</span>
                  {item.count ? (
                    <PlusMenuCount
                      count={item.count}
                      className={item.countClassName}
                    />
                  ) : null}
                </span>
                {item.meta ? (
                  <span className="max-w-22 shrink-0 overflow-hidden text-right text-xs text-ellipsis whitespace-nowrap text-muted-foreground">
                    {item.meta}
                  </span>
                ) : null}
              </MenuSubTrigger>
              {renderDesktopSubContent(item.key)}
            </MenuSub>
          ))}
        </MenuContent>
      </Menu>
    );
  }

  return (
    <Popover
      trigger="click"
      placement="topLeft"
      arrow={false}
      open={plusOpen}
      overlayPadding="none"
      overlayClassName="overflow-hidden"
      onOpenChange={(open) => {
        setPlusOpen(open);
        if (!open) closeCompactPicker();
      }}
      content={
        <div className="relative w-max min-w-60 max-w-[min(440px,calc(100vw-32px))]">
          {!compactPicker ? (
            <div className="flex flex-col gap-0.5 p-1.5">
              {uploadActions.map((action) => (
                <button
                  key={action.key}
                  type="button"
                  disabled={uploading}
                  data-testid={action.testId}
                  className={MOBILE_OVERFLOW_ITEM_CLASS}
                  onClick={() => {
                    setPlusOpen(false);
                    closeCompactPicker();
                    action.onClick();
                  }}
                >
                  <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
                    {action.icon}
                    <span>{action.label}</span>
                  </span>
                </button>
              ))}
              <div className="my-1 h-px bg-border/45 dark:bg-white/6" />
              {visibleItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  disabled={item.itemDisabled}
                  className={MOBILE_OVERFLOW_ITEM_CLASS}
                  onClick={() => openCompactPicker(item.key)}
                >
                  <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
                    {item.icon}
                    <span>{item.label}</span>
                    {item.count ? (
                      <PlusMenuCount
                        count={item.count}
                        className={item.countClassName}
                      />
                    ) : null}
                  </span>
                  <span className={MOBILE_OVERFLOW_ITEM_META_CLASS}>
                    <ChevronRight size={14} />
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div
              className="group/flyout chat-plus-flyout-panel flex h-fit max-h-[min(72vh,560px)] w-full min-w-0 max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-[inherit]"
              data-testid="composer-plus-panel"
            >
              <button
                type="button"
                className="flex min-h-10 w-full cursor-pointer items-center gap-2 border-0 border-b border-border bg-transparent px-3 py-2 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={closeCompactPicker}
              >
                <ChevronLeft size={16} />
                <span>{compactPickerTitle[compactPicker]}</span>
              </button>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden *:min-h-0 *:flex-1">
                {renderPickerBody(compactPicker)}
              </div>
            </div>
          )}
        </div>
      }
    >
      {plusButton}
    </Popover>
  );
}
