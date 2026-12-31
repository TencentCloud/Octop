import {
  AtSign,
  BookOpen,
  Bot,
  ChevronLeft,
  ChevronRight,
  FolderUp,
  GraduationCap,
  Link2,
  Package,
  Paperclip,
  Plus,
  Sparkles,
  Terminal,
} from "lucide-react";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Popover,
  Tooltip,
  cn,
} from "@octop/ui";
import { acpSessionModeText, type AcpSessionMode } from "@/api/modules/acp";
import type { TFunction } from "i18next";
import { useRef, type ReactNode } from "react";
import {
  MOBILE_OVERFLOW_ITEM_CLASS,
  MOBILE_OVERFLOW_ITEM_MAIN_CLASS,
  MOBILE_OVERFLOW_ITEM_META_CLASS,
  PlusMenuCount,
  type CompactPickerKey,
} from "./chatInputActionsStyles";
import {
  ComposerArtifactPicker,
  type SessionArtifactItem,
} from "./ComposerArtifactPicker";
import {
  ProjectConversationModeMenu,
  ProjectSessionModeMenu,
} from "./ProjectModeMenu";

const PLUS_BTN_CLASS =
  "relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2";

const FULL_ROW_CLASS =
  "flex min-h-8 w-full max-w-none cursor-pointer items-center gap-2 rounded-[10px] px-2 py-1.5 text-[13px] leading-5 text-foreground/80";

const MENU_ICON_CLASS =
  "inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground/75 [&>svg]:size-4";

const MENU_META_CLASS = "min-w-0 truncate text-xs text-muted-foreground/70";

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
  sessionModes?: AcpSessionMode[];
  activeSessionMode?: AcpSessionMode;
  sessionMode: string;
  conversationMode: "ask" | "plan" | "craft";
  onConversationModeChange?: (mode: "ask" | "plan" | "craft") => void;
  onSessionModeChange?: (modeId: string) => void;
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
  agentId?: string | null;
  sessionArtifacts?: SessionArtifactItem[];
  isRemoteOffline?: boolean;
  onImageSelect: () => void;
  onFileSelect: () => void;
  onFolderSelect: () => void;
  onSelectArtifact?: (path: string, filename: string, isDir?: boolean) => void;
  onTriggerMentionFile?: () => void;
  onTriggerCommand?: () => void;
}

export function ProjectComposerPlusMenu({
  t,
  language,
  isMobile,
  disabled,
  uploading,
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
  sessionModes,
  activeSessionMode,
  sessionMode,
  conversationMode,
  onConversationModeChange,
  onSessionModeChange,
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
  agentId,
  sessionArtifacts = [],
  isRemoteOffline = false,
  onFileSelect,
  onFolderSelect,
  onSelectArtifact,
  onTriggerMentionFile,
  onTriggerCommand,
}: ProjectComposerPlusMenuProps) {
  const plusButtonRef = useRef<HTMLButtonElement>(null);
  const getComposerAnchor = () => {
    const el = plusButtonRef.current;
    return (
      el?.closest<HTMLElement>('[data-testid="project-chat-composer"]') ?? el
    );
  };

  const plusButton = (
    <button
      ref={plusButtonRef}
      type="button"
      disabled={disabled && !showModePicker}
      aria-label={t("chat.composerMore", "添加文件、照片或文件夹")}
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
      meta: t("connectors.chatPickerDesc"),
      count: selectedConnectorCount,
    },
    {
      key: "knowledge",
      show: showKnowledgePicker,
      icon: <BookOpen size={16} />,
      label: t("chat.knowledgePicker"),
      meta: t("chat.knowledgePickerDesc"),
      count: selectedKnowledgeCount,
    },
    {
      key: "skill",
      show: showSkillPicker,
      icon: <Sparkles size={16} />,
      label: t("chat.skillPicker"),
      meta: t("chat.skillPickerDesc"),
      count: activeSkillCount,
    },
    {
      key: "expert",
      show: showExpertPicker,
      icon: <GraduationCap size={16} />,
      label: t("chat.expertPicker"),
      meta: t("chat.expertPickerDesc"),
      count: mentionedExpertCount,
      countClassName: "bg-[#d97706]",
    },
    {
      key: "subagent",
      show: showSubagentPicker,
      icon: <Bot size={16} />,
      label: t("chat.subagentPicker"),
      meta: t("chat.subagentPickerDesc"),
      count: mentionedSubagentCount,
      countClassName: "bg-[#0d9488]",
    },
  ];

  const primaryActions = [
    {
      key: "upload-file",
      icon: <Paperclip size={16} />,
      label: t("upload.addFilesOrPhotos", "添加文件或照片…"),
      desc: t("upload.addFilesOrPhotosDesc", "上传本地文件或图片"),
      shortcut: "⌘U",
      onClick: () => {
        setPlusOpen(false);
        closeCompactPicker();
        onFileSelect();
      },
      testId: "project-plus-upload-file",
      disabled: uploading,
      closeOnClick: true,
    },
    {
      key: "upload-folder",
      icon: <FolderUp size={16} />,
      label: t("upload.addFolder", "添加文件夹…"),
      desc: t("upload.addFolderDesc", "上传整个文件夹"),
      onClick: () => {
        setPlusOpen(false);
        closeCompactPicker();
        onFolderSelect();
      },
      testId: "project-plus-upload-folder",
      disabled: uploading,
      closeOnClick: true,
    },
    {
      key: "add-artifact",
      icon: <Package size={16} />,
      label: t("upload.addArtifact", "添加产物…"),
      desc: t("upload.addArtifactDesc", "引用会话生成的产物"),
      onClick: () => openCompactPicker("artifact"),
      testId: "project-plus-add-artifact",
      disabled: false,
      closeOnClick: false,
    },
  ];

  const quickEntryActions = [
    {
      key: "mention-file",
      icon: <AtSign size={16} />,
      label: t("upload.mentionFile", "提及文件"),
      desc: t("upload.mentionFileDesc", "引用工作区文件"),
      shortcut: "@",
      onClick: () => {
        setPlusOpen(false);
        closeCompactPicker();
        onTriggerMentionFile?.();
      },
      testId: "project-plus-mention-file",
    },
    {
      key: "command",
      icon: <Terminal size={16} />,
      label: t("upload.command", "命令"),
      desc: t("upload.commandDesc", "运行斜杠命令"),
      shortcut: "/",
      onClick: () => {
        setPlusOpen(false);
        closeCompactPicker();
        onTriggerCommand?.();
      },
      testId: "project-plus-command",
    },
  ];

  const visibleItems = items.filter((item) => item.show);

  const renderPanelContent = (pickerKey: CompactPickerKey) => {
    if (pickerKey === "artifact") {
      return (
        <ComposerArtifactPicker
          agentId={agentId}
          sessionArtifacts={sessionArtifacts}
          isRemoteOffline={isRemoteOffline}
          onSelectArtifact={(path, filename, isDir) => {
            onSelectArtifact?.(path, filename, isDir);
            setPlusOpen(false);
            closeCompactPicker();
          }}
        />
      );
    }
    if (pickerKey === "mode") {
      if (showManagedModes) {
        return (
          <ProjectSessionModeMenu
            modes={sessionModes ?? []}
            modeId={sessionMode}
            language={language}
            onChange={(modeId) => {
              onSessionModeChange?.(modeId);
              setPlusOpen(false);
              closeCompactPicker();
            }}
          />
        );
      }
      return (
        <ProjectConversationModeMenu
          conversationMode={conversationMode}
          onChange={(mode) => {
            onConversationModeChange?.(mode);
            setPlusOpen(false);
            closeCompactPicker();
          }}
        />
      );
    }
    return renderPickerBody(pickerKey);
  };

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
          title={t("chat.composerMore", "添加文件、照片或文件夹")}
          mouseEnterDelay={0.4}
        >
          <MenuTrigger render={plusButton} />
        </Tooltip>
        <MenuContent
          side="top"
          align="start"
          sideOffset={8}
          anchor={getComposerAnchor}
          data-testid="composer-plus-fullwidth"
          className={cn(
            "flex w-(--anchor-width) min-w-0 flex-col gap-0 rounded-2xl p-1.5",
            compactPicker && "overflow-hidden",
          )}
        >
          {!compactPicker ? (
            <>
              {primaryActions.map((action) => (
                <MenuItem
                  key={action.key}
                  disabled={action.disabled}
                  closeOnClick={action.closeOnClick}
                  data-testid={action.testId}
                  className={FULL_ROW_CLASS}
                  onClick={action.onClick}
                >
                  <span className={MENU_ICON_CLASS}>{action.icon}</span>
                  <span className="shrink-0 font-normal">{action.label}</span>
                  <span className={MENU_META_CLASS}>{action.desc}</span>
                  {action.shortcut ? (
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground/70">
                      {action.shortcut}
                    </span>
                  ) : null}
                </MenuItem>
              ))}

              <MenuSeparator className="my-1" />

              {quickEntryActions.map((action) => (
                <MenuItem
                  key={action.key}
                  data-testid={action.testId}
                  className={FULL_ROW_CLASS}
                  onClick={action.onClick}
                >
                  <span className={MENU_ICON_CLASS}>{action.icon}</span>
                  <span className="shrink-0 font-normal">{action.label}</span>
                  <span className={MENU_META_CLASS}>{action.desc}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground/70">
                    {action.shortcut}
                  </span>
                </MenuItem>
              ))}

              {visibleItems.length > 0 && (
                <>
                  <MenuSeparator className="my-1" />
                  {visibleItems.map((item) => (
                    <MenuItem
                      key={item.key}
                      closeOnClick={false}
                      disabled={item.itemDisabled}
                      title={item.title}
                      className={FULL_ROW_CLASS}
                      onClick={() => openCompactPicker(item.key)}
                    >
                      <span className={MENU_ICON_CLASS}>{item.icon}</span>
                      <span className="shrink-0 font-normal">{item.label}</span>
                      {item.count ? (
                        <PlusMenuCount
                          count={item.count}
                          className={item.countClassName}
                        />
                      ) : null}
                      {item.meta ? (
                        <span className={MENU_META_CLASS}>{item.meta}</span>
                      ) : null}
                    </MenuItem>
                  ))}
                </>
              )}
            </>
          ) : (
            <div
              className="group/flyout group/fullwidth chat-plus-flyout-panel -m-1.5 flex h-fit max-h-[min(480px,var(--available-height,calc(100vh-16px)))] w-auto min-w-0 flex-col overflow-hidden rounded-[inherit] [&_[data-picker-panel]]:w-full [&_[data-picker-panel]]:max-w-none [&_[data-picker-search]]:px-2 [&_[data-picker-search]]:pt-1.5 [&_[data-picker-search]>svg]:left-3.5 [&_[data-picker-list]]:gap-0 [&_[data-picker-list]]:px-1 [&_[data-picker-footer]]:py-1.5 [&_[data-picker-footer]]:text-xs"
              data-testid="composer-plus-panel"
            >
              <button
                type="button"
                className="flex min-h-8 w-full shrink-0 cursor-pointer items-center gap-1.5 border-0 border-b border-border bg-transparent px-2.5 py-1.5 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={closeCompactPicker}
              >
                <ChevronLeft size={16} />
                <span>{compactPickerTitle[compactPicker]}</span>
              </button>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden *:min-h-0 *:flex-1">
                {renderPanelContent(compactPicker)}
              </div>
            </div>
          )}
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
      overlayClassName={compactPicker ? "overflow-hidden" : undefined}
      onOpenChange={(open) => {
        setPlusOpen(open);
        if (!open) closeCompactPicker();
      }}
      content={
        <div className="relative w-max min-w-60 max-w-[min(440px,calc(100vw-32px))]">
          {!compactPicker ? (
            <div className="flex flex-col gap-0.5 p-1.5">
              {primaryActions.map((action) => (
                <button
                  key={action.key}
                  type="button"
                  disabled={action.disabled}
                  data-testid={action.testId}
                  className={MOBILE_OVERFLOW_ITEM_CLASS}
                  onClick={action.onClick}
                >
                  <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
                    {action.icon}
                    <span>{action.label}</span>
                  </span>
                  {action.shortcut ? (
                    <span className="text-xs text-muted-foreground">
                      {action.shortcut}
                    </span>
                  ) : null}
                </button>
              ))}
              <div className="my-1 h-px bg-border/45 dark:bg-white/6" />
              {quickEntryActions.map((action) => (
                <button
                  key={action.key}
                  type="button"
                  data-testid={action.testId}
                  className={MOBILE_OVERFLOW_ITEM_CLASS}
                  onClick={action.onClick}
                >
                  <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
                    {action.icon}
                    <span>{action.label}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {action.shortcut}
                  </span>
                </button>
              ))}
              {visibleItems.length > 0 && (
                <>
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
                </>
              )}
            </div>
          ) : (
            <div
              className="group/flyout chat-plus-flyout-panel flex h-fit max-h-[min(72vh,560px,var(--available-height,calc(100vh-16px)))] w-full min-w-0 max-w-[min(calc(100vw-32px),var(--available-width,calc(100vw-32px)))] flex-col overflow-hidden rounded-[inherit]"
              data-testid="composer-plus-panel"
            >
              <button
                type="button"
                className="flex min-h-8 w-full shrink-0 cursor-pointer items-center gap-1.5 border-0 border-b border-border bg-transparent px-2.5 py-1.5 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={closeCompactPicker}
              >
                <ChevronLeft size={16} />
                <span>{compactPickerTitle[compactPicker]}</span>
              </button>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden *:min-h-0 *:flex-1">
                {renderPanelContent(compactPicker)}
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
