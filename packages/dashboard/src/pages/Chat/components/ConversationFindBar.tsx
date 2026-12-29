import { useState, type KeyboardEvent, type RefObject } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isImeComposing } from "@/utils/ime";
import styles from "./ConversationFindBar.module.less";

interface ConversationFindBarProps {
  query: string;
  onQueryChange: (query: string) => void;
  current: number;
  total: number;
  loading: boolean;
  incomplete: boolean;
  onStep: (direction: 1 | -1) => void;
  onClose: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}

export default function ConversationFindBar({
  query,
  onQueryChange,
  current,
  total,
  loading,
  incomplete,
  onStep,
  onClose,
  inputRef,
}: ConversationFindBarProps) {
  const { t } = useTranslation();
  // Keep the IME draft local so pinyin never triggers a history jump.
  const [draft, setDraft] = useState<string | null>(null);
  const label = t("chat.findInConversation.placeholder", "在对话中查找");
  const previous = t("chat.findInConversation.previous", "上一处");
  const next = t("chat.findInConversation.next", "下一处");
  const close = t("chat.findInConversation.close", "关闭查找");
  const hasQuery = Boolean(query.trim());
  const canStep = hasQuery && total > 0;
  const count = `${current} / ${total}`;
  let status = "";
  if (hasQuery) {
    if (loading) {
      status = total
        ? `${count} …`
        : t("chat.findInConversation.loading", "查找中");
    } else if (incomplete) {
      status = `${count} · ${t("chat.findInConversation.incomplete", "仅已加载")}`;
    } else {
      status = total ? count : t("chat.findInConversation.noMatches", "无匹配");
    }
  }

  function step(direction: 1 | -1) {
    if (!canStep) return;
    onStep(direction);
    inputRef.current?.focus({ preventScroll: true });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    if (draft !== null || isImeComposing(event)) {
      event.stopPropagation();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (
      event.target === inputRef.current &&
      (event.key === "Enter" ||
        event.key === "ArrowUp" ||
        event.key === "ArrowDown")
    ) {
      event.preventDefault();
      event.stopPropagation();
      step(
        event.key === "ArrowUp" || (event.key === "Enter" && event.shiftKey)
          ? -1
          : 1,
      );
    }
  }

  return (
    <div
      className={styles.bar}
      data-octop-no-drag=""
      role="search"
      aria-label={label}
      onKeyDown={handleKeyDown}
    >
      <Search size={16} aria-hidden />
      <input
        ref={inputRef}
        type="text"
        role="searchbox"
        aria-label={label}
        placeholder={label}
        autoComplete="off"
        spellCheck={false}
        maxLength={100}
        value={draft ?? query}
        onCompositionStart={(event) => setDraft(event.currentTarget.value)}
        onCompositionEnd={(event) => {
          setDraft(null);
          onQueryChange(event.currentTarget.value);
        }}
        onChange={(event) => {
          if (draft !== null) setDraft(event.currentTarget.value);
          else onQueryChange(event.currentTarget.value);
        }}
      />
      <span
        className={styles.status}
        role="status"
        aria-busy={hasQuery && loading}
        aria-atomic="true"
        title={status}
      >
        {status}
      </span>
      <button
        type="button"
        aria-label={previous}
        title={`${previous}  ⇧ Enter`}
        disabled={!canStep}
        onClick={() => step(-1)}
      >
        <ChevronUp size={17} aria-hidden />
      </button>
      <button
        type="button"
        aria-label={next}
        title={`${next}  Enter`}
        disabled={!canStep}
        onClick={() => step(1)}
      >
        <ChevronDown size={17} aria-hidden />
      </button>
      <button
        type="button"
        aria-label={close}
        title={`${close}  Esc`}
        onClick={onClose}
      >
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}
