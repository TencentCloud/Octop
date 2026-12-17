import { useCallback, useEffect, useMemo, useState } from "react";
import type { KeyboardEvent } from "react";
import type { SlashCommandSpec } from "../../../api/modules/slash";
import { resolveSlashIcon } from "../../../utils/slashIcons";
import { groupSlashByCategory } from "../../../utils/slashCategories";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import type { ChatAgentOption } from "../components/ExpertAgentAvatar";
import type { AgentSubagentSummary } from "../../../api/modules/subagents";
import {
  buildMentionItems,
  firstFileMentionIndex,
  type MentionPick,
  type MentionAction,
  type MentionActionPick,
  type MentionCategory,
  type MentionCategoryPick,
} from "../components/MentionPickerMenu";
import { getMentionAtCursor } from "../utils/mentionAtCursor";
import { isSlashNamePrefix } from "../utils/slashText";
import {
  slashCommandNeedsInput,
  slashCommandPrefillText,
} from "../../../utils/quickInputPrefill";
import { replaceMentionQuery } from "../utils/expertMention";
import {
  isPathLikeMentionQuery,
  replaceFileMentionQuery,
} from "../utils/fileMention";
import {
  deleteSkillTokenAtCursor,
  skillComposerToken,
} from "../utils/skillSlash";
import { useWorkspaceFileMention } from "./useWorkspaceFileMention";

export type SlashMenuItem = {
  command: string;
  label: string;
  icon: ReturnType<typeof resolveSlashIcon>;
  tone: string;
  spec: SlashCommandSpec;
};

interface UseSlashMentionInputParams {
  text: string;
  setText: (value: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  slashCommands: SlashCommandSpec[];
  labelFor: (spec: SlashCommandSpec) => string;
  locale: string;
  availableSkills?: SkillSpec[];
  availableConnectors?: {
    mcp_server_name: string;
    label: string;
    kind: string;
    avatar_icon?: string | null;
    avatar_url?: string | null;
  }[];
  /**
   * Subset of experts the user can currently pick — already filtered by the
   * caller (only running experts). The hook itself doesn't filter further.
   */
  availableExperts: ChatAgentOption[];
  availableSubagents?: AgentSubagentSummary[];
  agentId?: string | null;
  mentionActions?: MentionActionPick[];
  mentionCategories?: MentionCategoryPick[];
  onMentionAction?: (action: MentionAction, cursor: number) => void;
  focusComposerAt?: (cursor: number) => void;
  onMentionFile?: (path: string) => void;
  selectedConnectors: string[];
  onConnectorsChange?: (names: string[]) => void;
  onSend: (text: string) => void;
  onNewChat: () => void;
  onCancel: () => void;
  isStreaming: boolean;
  onSubmitRef: React.MutableRefObject<() => void>;
  /** When false, Enter inserts a newline; send only via button (mobile). */
  enterToSend?: boolean;
  /** Managed experts keep typed slash text, but do not open the shortcut menu. */
  slashMenuEnabled?: boolean;
}

export function useSlashMentionInput({
  text,
  setText,
  textareaRef,
  slashCommands,
  labelFor,
  locale,
  availableSkills,
  availableConnectors,
  availableExperts,
  availableSubagents = [],
  agentId,
  mentionActions,
  mentionCategories,
  onMentionAction,
  focusComposerAt,
  onMentionFile,
  selectedConnectors,
  onConnectorsChange,
  onSend,
  onNewChat,
  onCancel,
  isStreaming: _isStreaming,
  onSubmitRef,
  enterToSend = true,
  slashMenuEnabled = true,
}: UseSlashMentionInputParams) {
  const skillDisplayName = useSkillDisplayName();
  const skillTokenRefs = useMemo(
    () =>
      (availableSkills ?? []).map((skill) => ({
        slug: skill.slug,
        label: skillDisplayName(skill),
        emoji: skill.emoji,
      })),
    [availableSkills, skillDisplayName],
  );
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const [slashMenuIndex, setSlashMenuIndex] = useState(0);
  const [mentionMenuOpen, setMentionMenuOpen] = useState(false);
  const [mentionMenuIndex, setMentionMenuIndex] = useState(0);
  const [mentionCategory, setMentionCategory] =
    useState<MentionCategory | null>(null);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionAtIndex, setMentionAtIndex] = useState(-1);

  const mentionAgents = useMemo(
    () => availableExperts.filter((a) => a.agent_id !== agentId),
    [availableExperts, agentId],
  );

  const {
    files: mentionFiles,
    loading: filesLoading,
    error: filesError,
    truncated: filesTruncated,
  } = useWorkspaceFileMention(
    agentId,
    mentionMenuOpen && (!mentionCategories || mentionCategory === "file"),
    mentionQuery,
    mentionCategory === "file",
  );

  const mentionItems = useMemo(() => {
    const showAll = !mentionCategories;
    const items = buildMentionItems(
      mentionQuery,
      !mentionCategory ? availableConnectors ?? [] : [],
      showAll || mentionCategory === "agent" ? mentionAgents : [],
      showAll ? availableSubagents : [],
      showAll || mentionCategory === "file" ? mentionFiles : [],
      {
        filesFirst: isPathLikeMentionQuery(mentionQuery),
        browseFiles: mentionCategory === "file",
        actions: mentionCategory ? undefined : mentionActions,
      },
    );
    if (!mentionCategories || mentionCategory) return items;
    const query = mentionQuery.trim().toLowerCase();
    const categories = mentionCategories.filter(
      (item) =>
        item.label.toLowerCase().includes(query) ||
        item.category.includes(query),
    );
    return [
      ...items.filter((item) => item.kind === "action"),
      ...categories,
      ...items.filter((item) => item.kind !== "action"),
    ];
  }, [
    mentionQuery,
    mentionActions,
    mentionCategories,
    mentionCategory,
    availableConnectors,
    mentionAgents,
    availableSubagents,
    mentionFiles,
  ]);

  useEffect(() => {
    setMentionMenuIndex((index) => {
      if (mentionItems.length === 0) return 0;
      const clamped = Math.min(index, mentionItems.length - 1);
      if (!isPathLikeMentionQuery(mentionQuery)) return clamped;
      const firstFile = firstFileMentionIndex(mentionItems);
      if (firstFile < 0) return clamped;
      return mentionItems[clamped]?.kind === "file" ? clamped : firstFile;
    });
  }, [mentionItems, mentionQuery]);

  const reservedSlashNames = useMemo(() => {
    const names = new Set<string>();
    for (const spec of slashCommands) {
      names.add(spec.name);
      for (const alias of spec.aliases) names.add(alias);
    }
    return names;
  }, [slashCommands]);

  const slashMenuItems = useMemo<SlashMenuItem[]>(() => {
    const commands = slashCommands.map((spec) => ({
      command: spec.usage || `/${spec.name}`,
      label: labelFor(spec),
      icon: resolveSlashIcon(spec.icon),
      tone: spec.tone,
      spec,
    }));
    const skills = (availableSkills ?? [])
      .filter((skill) => skill.enabled && !reservedSlashNames.has(skill.slug))
      .map((skill) => {
        const label = skillDisplayName(skill);
        const token = skillComposerToken({
          slug: skill.slug,
          label,
          emoji: skill.emoji,
        });
        return {
          // Composer + menu show emoji + friendly label; wire ``/slug`` on send.
          command: token,
          label,
          icon: resolveSlashIcon("Sparkles"),
          tone: "violet",
          spec: {
            name: skill.slug,
            command: token,
            aliases: [skill.slug],
            label_en: label,
            label_zh: label,
            description_en: skill.description || "",
            description_zh: skill.description || "",
            usage: `${token} <task>`,
            icon: "Sparkles",
            tone: "violet",
            category: "skills",
            origins: ["ui"],
            client_action: "none" as const,
          },
        };
      });
    return [...commands, ...skills];
  }, [
    slashCommands,
    labelFor,
    availableSkills,
    reservedSlashNames,
    skillDisplayName,
  ]);

  const filteredSlashCommands = useMemo(() => {
    if (!slashMenuOpen) return slashMenuItems;
    const query = text.slice(1).toLowerCase();
    if (!query) return slashMenuItems;
    return slashMenuItems.filter(
      (c) =>
        c.command.toLowerCase().includes(query) ||
        c.label.toLowerCase().includes(query) ||
        c.spec.name.includes(query),
    );
  }, [text, slashMenuOpen, slashMenuItems]);

  const slashMenuQuery = text.startsWith("/")
    ? text.slice(1).toLowerCase()
    : "";
  const slashMenuGrouped = slashMenuOpen && !slashMenuQuery;

  const slashMenuGroups = useMemo(
    () =>
      slashMenuGrouped
        ? groupSlashByCategory(filteredSlashCommands, locale)
        : null,
    [slashMenuGrouped, filteredSlashCommands, locale],
  );

  const slashMenuFlat = useMemo(
    () =>
      slashMenuGroups
        ? slashMenuGroups.flatMap((group) => group.items)
        : filteredSlashCommands,
    [slashMenuGroups, filteredSlashCommands],
  );

  const slashPickerGroups = useMemo(
    () =>
      groupSlashByCategory(
        // Skills have a dedicated picker; omit that group from shortcuts.
        slashMenuItems.filter((item) => item.spec.category !== "skills"),
        locale,
      ),
    [slashMenuItems, locale],
  );

  const focusTextareaEnd = useCallback(() => {
    setTimeout(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }, 0);
  }, [textareaRef]);

  const runSlashCommand = useCallback(
    (item: SlashMenuItem) => {
      setSlashMenuOpen(false);
      if (item.spec.client_action === "new_chat") {
        onNewChat();
        setText("");
      } else if (item.spec.client_action === "cancel_stream") {
        onCancel();
        setText("");
      } else if (slashCommandNeedsInput(item.spec)) {
        setText(slashCommandPrefillText(item.spec));
        focusTextareaEnd();
      } else {
        onSend(item.command);
        setText("");
      }
    },
    [onSend, onNewChat, onCancel, setText, focusTextareaEnd],
  );

  const matchSlashCommand = useCallback(
    (trimmed: string): SlashMenuItem | undefined =>
      slashMenuItems.find(
        (c) =>
          c.command === trimmed ||
          `/${c.spec.name}` === trimmed ||
          c.spec.aliases.some((a) => `/${a}` === trimmed),
      ),
    [slashMenuItems],
  );

  const focusAt = useCallback(
    (cursor: number) => {
      if (focusComposerAt) {
        focusComposerAt(cursor);
        return;
      }
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(cursor, cursor);
      });
    },
    [textareaRef, focusComposerAt],
  );

  const showMentionCategory = useCallback(
    (category: MentionCategory | null) => {
      const beforeQuery = mentionAtIndex + 1;
      setMentionCategory(category);
      setMentionQuery("");
      setMentionMenuIndex(0);
      setText(
        text.slice(0, beforeQuery) +
          text.slice(beforeQuery + mentionQuery.length),
      );
      focusAt(beforeQuery);
    },
    [focusAt, mentionAtIndex, mentionQuery, setText, text],
  );

  const handleMentionSelect = useCallback(
    (pick: MentionPick) => {
      if (pick.kind === "category") {
        showMentionCategory(pick.category);
        return;
      }
      setMentionMenuOpen(false);
      setMentionCategory(null);
      if (pick.kind === "action") {
        const remaining =
          text.slice(0, mentionAtIndex) +
          text.slice(mentionAtIndex + mentionQuery.length + 1);
        setText(remaining);
        onMentionAction?.(pick.action, mentionAtIndex);
        return;
      }
      if (pick.kind === "file") {
        onMentionFile?.(pick.path);
        const next = replaceFileMentionQuery(
          text,
          mentionAtIndex,
          mentionQuery,
          pick.path,
        );
        setText(next.text);
        focusAt(next.cursor);
        return;
      }
      if (pick.kind === "agent" || pick.kind === "subagent") {
        const tokenName = pick.kind === "subagent" ? pick.slug : pick.label;
        const next = replaceMentionQuery(
          text,
          mentionAtIndex,
          mentionQuery,
          tokenName,
        );
        setText(next.text);
        focusAt(next.cursor);
        return;
      }
      const before = text.slice(0, mentionAtIndex);
      const after = text.slice(mentionAtIndex + mentionQuery.length + 1);
      setText(`${before}${after}`.trimStart());
      if (pick.kind === "connector" && onConnectorsChange) {
        onConnectorsChange(
          selectedConnectors.includes(pick.name)
            ? selectedConnectors.filter((n) => n !== pick.name)
            : [...selectedConnectors, pick.name],
        );
      }
      textareaRef.current?.focus();
    },
    [
      text,
      mentionAtIndex,
      mentionQuery,
      onMentionAction,
      onMentionFile,
      showMentionCategory,
      setText,
      onConnectorsChange,
      selectedConnectors,
      textareaRef,
      focusAt,
    ],
  );

  const handleSlashSelect = useCallback(
    (command: string) => {
      const item = slashMenuItems.find((c) => c.command === command);
      if (item) runSlashCommand(item);
    },
    [slashMenuItems, runSlashCommand],
  );

  const handleTextChange = useCallback(
    (val: string, cursor = val.length) => {
      setText(val);
      if (isSlashNamePrefix(val)) {
        if (slashMenuEnabled) {
          setSlashMenuOpen(true);
          setSlashMenuIndex(0);
        } else {
          setSlashMenuOpen(false);
        }
        setMentionMenuOpen(false);
        setMentionCategory(null);
      } else {
        setSlashMenuOpen(false);
        const mention = getMentionAtCursor(val.slice(0, cursor));
        if (
          mention &&
          (mentionActions?.length ||
            availableConnectors ||
            mentionAgents.length > 0 ||
            availableSubagents.length > 0 ||
            agentId)
        ) {
          setMentionMenuOpen(true);
          setMentionQuery(mention.query);
          setMentionAtIndex(mention.atIndex);
          setMentionMenuIndex(0);
        } else {
          setMentionMenuOpen(false);
          setMentionCategory(null);
        }
      }
    },
    [
      setText,
      mentionActions,
      availableConnectors,
      mentionAgents.length,
      availableSubagents.length,
      agentId,
      slashMenuEnabled,
    ],
  );

  useEffect(() => {
    if (!slashMenuEnabled) setSlashMenuOpen(false);
  }, [slashMenuEnabled]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;

      if (
        mentionMenuOpen &&
        (mentionItems.length > 0 || filesLoading || mentionCategory)
      ) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          if (mentionItems.length === 0) return;
          setMentionMenuIndex((i) => (i + 1) % mentionItems.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          if (mentionItems.length === 0) return;
          setMentionMenuIndex(
            (i) => (i - 1 + mentionItems.length) % mentionItems.length,
          );
          return;
        }
        if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
          e.preventDefault();
          const selected = mentionItems[mentionMenuIndex];
          if (selected) handleMentionSelect(selected);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          if (mentionCategory) showMentionCategory(null);
          else setMentionMenuOpen(false);
          return;
        }
      }

      if (slashMenuOpen && slashMenuFlat.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSlashMenuIndex((i) => (i + 1) % slashMenuFlat.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSlashMenuIndex(
            (i) => (i - 1 + slashMenuFlat.length) % slashMenuFlat.length,
          );
          return;
        }
        if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
          e.preventDefault();
          const selected = slashMenuFlat[slashMenuIndex];
          if (selected) handleSlashSelect(selected.command);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setSlashMenuOpen(false);
          return;
        }
      }

      if (
        e.key === "Backspace" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !mentionMenuOpen &&
        !slashMenuOpen
      ) {
        const el = textareaRef.current;
        if (el && el.selectionStart === el.selectionEnd) {
          const deleted = deleteSkillTokenAtCursor(
            text,
            el.selectionStart,
            skillTokenRefs,
          );
          if (deleted) {
            e.preventDefault();
            setText(deleted.text);
            requestAnimationFrame(() => {
              const node = textareaRef.current;
              if (!node) return;
              node.setSelectionRange(deleted.cursor, deleted.cursor);
            });
            return;
          }
        }
      }

      if (enterToSend && e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        // During streaming, submit queues the message instead of sending.
        onSubmitRef.current();
      }
    },
    [
      enterToSend,
      onSubmitRef,
      mentionMenuOpen,
      mentionItems,
      mentionMenuIndex,
      filesLoading,
      mentionCategory,
      showMentionCategory,
      handleMentionSelect,
      slashMenuOpen,
      slashMenuFlat,
      slashMenuIndex,
      handleSlashSelect,
      text,
      setText,
      textareaRef,
      skillTokenRefs,
    ],
  );

  const closeShortcutPicker = useCallback(() => {
    setSlashMenuOpen(false);
  }, []);

  return {
    slashMenuOpen,
    slashMenuIndex,
    setSlashMenuIndex,
    mentionMenuOpen,
    mentionMenuIndex,
    setMentionMenuIndex,
    mentionQuery,
    mentionCategory,
    showMentionCategory,
    mentionAgents,
    slashMenuFlat,
    slashMenuGroups,
    slashPickerGroups,
    slashMenuItems,
    mentionItems,
    filesLoading,
    filesError,
    filesTruncated,
    runSlashCommand,
    matchSlashCommand,
    handleMentionSelect,
    handleSlashSelect,
    handleTextChange,
    handleKeyDown,
    closeShortcutPicker,
  };
}
