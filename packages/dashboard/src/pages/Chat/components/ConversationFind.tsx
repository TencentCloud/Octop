import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  isGlobalSearchOpen,
  subscribeGlobalSearch,
} from "@/components/GlobalSearch/globalSearchSession";
import { CHAT_HISTORY_RAIL_ID } from "@/layouts/chatHistoryRail";
import { isMacPlatform } from "@/utils/railShortcuts";
import {
  useConversationMatches,
  type FindViewport,
} from "../hooks/useConversationMatches";
import ConversationFindBar from "./ConversationFindBar";

interface Props extends FindViewport {
  loading: boolean;
  historyError?: boolean;
  pageSize: number;
  paging: RefObject<boolean>;
  loadPage?: (limit: number) => unknown;
}

export default function ConversationFind(props: Props) {
  const { t } = useTranslation();
  const { wrapperRef, loading, historyError, loadPage, pageSize, paging } =
    props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  const phrase = open ? query.trim() : "";
  const fetchingHistory = Boolean(
    phrase && !historyError && (loading || loadPage),
  );
  const matches = useConversationMatches(phrase, props, fetchingHistory, open);

  // Only debounce the first request. Continue serially through the same
  // history with larger pages until the query clears or a read fails.
  useLayoutEffect(() => {
    if (!fetchingHistory) return;
    return () => {
      paging.current = false;
    };
  }, [fetchingHistory, paging]);
  useEffect(() => {
    if (!fetchingHistory || loading || !loadPage) return;
    const timer = window.setTimeout(
      () => {
        paging.current = true;
        void loadPage(pageSize);
      },
      paging.current ? 0 : 120,
    );
    return () => window.clearTimeout(timer);
  }, [
    phrase,
    fetchingHistory,
    loading,
    loadPage,
    pageSize,
    paging,
    props.groups.length,
  ]);

  function focus() {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }

  function start() {
    const selection = window.getSelection();
    if (
      selection &&
      wrapperRef.current?.contains(selection.anchorNode) &&
      wrapperRef.current.contains(selection.focusNode)
    ) {
      const text = selection.toString().trim();
      if (text) setQuery(text.slice(0, 100));
    }
    if (open) {
      focus();
      return;
    }
    restore.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setOpen(true);
  }
  function close() {
    setOpen(false);
    requestAnimationFrame(() => {
      const last = restore.current;
      (last?.isConnected && last !== document.body
        ? last
        : opener.current
      )?.focus({ preventScroll: true });
    });
  }
  useLayoutEffect(() => {
    if (open) focus();
  }, [open]);
  useEffect(
    () =>
      subscribeGlobalSearch(() => {
        if (isGlobalSearchOpen()) setOpen(false);
      }),
    [],
  );
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.altKey ||
        isGlobalSearchOpen()
      )
        return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const find = mod && key === "f" && !e.shiftKey;
      const step = open && mod && key === "g";
      const escape = open && e.key === "Escape";
      if (!find && !step && !escape) return;
      const target = e.target;
      const main = wrapperRef.current?.closest(".chat-main");
      // Selecting a conversation leaves focus on its row in the history rail.
      if (
        target instanceof Element &&
        target !== document.body &&
        target !== document.documentElement &&
        main &&
        !main.contains(target) &&
        !(
          find &&
          target.matches(
            `#${CHAT_HISTORY_RAIL_ID} :is(button, [role="button"])`,
          )
        )
      )
        return;
      if (
        document.querySelector(
          '[role="dialog"]:not([hidden]),[role="alertdialog"]:not([hidden]),[aria-modal="true"]',
        )
      )
        return;
      e.preventDefault();
      if (find) start();
      else if (step) matches.onStep(e.shiftKey ? -1 : 1);
      else close();
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  });
  if (!open) {
    const label = t("chat.findInConversation.placeholder", "在对话中查找");
    return (
      <button
        type="button"
        ref={opener}
        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground hover:bg-accent hover:text-foreground"
        title={label + "  " + (isMacPlatform() ? "⌘F" : "Ctrl+F")}
        aria-label={label}
        onClick={start}
      >
        <Search size={16} aria-hidden />
      </button>
    );
  }
  return (
    <ConversationFindBar
      {...matches}
      inputRef={inputRef}
      query={query}
      onQueryChange={setQuery}
      onClose={close}
      loading={fetchingHistory || matches.loadingText}
      incomplete={!!historyError || matches.textError}
    />
  );
}
