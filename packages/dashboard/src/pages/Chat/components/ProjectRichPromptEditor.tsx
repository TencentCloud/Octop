import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { cn } from "@octop/ui";
import {
  PROJECT_CHIP_BASE_CLASS,
  PROJECT_CHIP_VARIANT_CLASS,
  chipTooltip,
  parseProjectRichText,
  type ProjectRichChipKind,
  type ProjectRichChipSegment,
  type ProjectRichTextLookups,
} from "./projectRichText";

export interface ProjectRichEditorHandle {
  focus: () => void;
  focusEnd: () => void;
  setCursorOffset: (offset: number) => void;
  getCursorOffset: () => number;
  getElement: () => HTMLDivElement | null;
}

interface ProjectRichPromptEditorProps {
  value: string;
  onChange: (value: string, cursorOffset: number) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  onPaste?: (e: ClipboardEvent<HTMLDivElement>) => void;
  onOpenFileChip?: (path: string) => void;
  lookups: ProjectRichTextLookups;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  enterKeyHint?:
    | "enter"
    | "done"
    | "go"
    | "next"
    | "previous"
    | "search"
    | "send";
}

const CHIP_SVG_PATHS: Record<Exclude<ProjectRichChipKind, "skill">, string> = {
  command:
    '<path d="m7 11 2-2-2-2"/><path d="M11 13h4"/><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  subagent:
    '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  expert:
    '<path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>',
};

const CHIP_SELECTED_CLASS = "ring-1 ring-current/45";

function createChipElement(segment: ProjectRichChipSegment): HTMLSpanElement {
  const el = document.createElement("span");
  el.setAttribute("contenteditable", "false");
  el.setAttribute("data-project-chip", "1");
  el.setAttribute("data-chip-kind", segment.chipKind);
  el.setAttribute("data-chip-raw", segment.raw);
  el.setAttribute("data-chip-value", segment.value);
  el.setAttribute("title", chipTooltip(segment));
  el.className = cn(
    PROJECT_CHIP_BASE_CLASS,
    PROJECT_CHIP_VARIANT_CLASS[segment.chipKind],
    "text-[0.93em] align-baseline",
    segment.chipKind === "file" && "cursor-pointer",
  );
  if (segment.chipKind === "file") {
    el.setAttribute("data-chip-clickable", "1");
  }

  if (segment.chipKind === "skill") {
    const icon = document.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    icon.className = "shrink-0 text-[0.9em] leading-none";
    icon.textContent = segment.emoji || "✦";
    el.appendChild(icon);
  } else {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "size-3 shrink-0 opacity-85");
    svg.innerHTML = CHIP_SVG_PATHS[segment.chipKind];
    el.appendChild(svg);
  }

  const label = document.createElement("span");
  label.className = "truncate max-w-60";
  label.textContent = segment.label;
  el.appendChild(label);

  return el;
}

function normalizeTextNodeValue(raw: string): string {
  return raw.replace(/\u00a0/g, " ");
}

function isChipElement(node: Node | null): node is HTMLElement {
  return (
    node instanceof HTMLElement &&
    node.getAttribute("data-project-chip") === "1"
  );
}

/** Serialize the live contentEditable DOM back to canonical prompt text. */
export function serializeEditorDom(root: Node): string {
  const parts: string[] = [];
  let hasChip = false;

  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        parts.push(normalizeTextNodeValue(child.nodeValue ?? ""));
        continue;
      }
      if (isChipElement(child)) {
        hasChip = true;
        parts.push(
          child.getAttribute("data-chip-raw") ?? child.textContent ?? "",
        );
        continue;
      }
      if (child instanceof HTMLElement) {
        const tag = child.tagName;
        if (tag === "BR") {
          parts.push("\n");
          continue;
        }
        if (tag === "DIV" || tag === "P") {
          const prev = parts[parts.length - 1] ?? "";
          if (parts.length > 0 && !prev.endsWith("\n")) {
            parts.push("\n");
          }
          walk(child);
          continue;
        }
        walk(child);
      }
    }
  };

  walk(root);
  const result = parts.join("");
  // Browsers leave a stray <br> (or <div><br></div>) after deleting all content.
  if (!hasChip && /^\n*$/.test(result)) {
    return "";
  }
  return result;
}

function hydrateEditorDom(
  root: HTMLElement,
  text: string,
  lookups: ProjectRichTextLookups,
): void {
  const segments = parseProjectRichText(text, lookups);
  const frag = document.createDocumentFragment();

  for (const seg of segments) {
    if (seg.kind === "chip") {
      frag.appendChild(createChipElement(seg));
      continue;
    }
    const lines = seg.text.split("\n");
    lines.forEach((line, idx) => {
      if (idx > 0) frag.appendChild(document.createElement("br"));
      if (line.length > 0) frag.appendChild(document.createTextNode(line));
    });
  }

  root.replaceChildren(frag);
}

function getCursorOffsetInEditor(root: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return serializeEditorDom(root).length;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.endContainer)) {
    return serializeEditorDom(root).length;
  }

  let offset = 0;
  let found = false;

  const walk = (node: Node) => {
    if (found) return;
    if (node === range.endContainer && node.nodeType === Node.TEXT_NODE) {
      offset += range.endOffset;
      found = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      offset += normalizeTextNodeValue(node.nodeValue ?? "").length;
      return;
    }
    if (isChipElement(node)) {
      if (node.contains(range.endContainer)) {
        offset += (node.getAttribute("data-chip-raw") ?? "").length;
        found = true;
        return;
      }
      offset += (node.getAttribute("data-chip-raw") ?? "").length;
      return;
    }
    if (node instanceof HTMLElement && node.tagName === "BR") {
      offset += 1;
      return;
    }
    const children = Array.from(node.childNodes);
    for (let idx = 0; idx < children.length; idx++) {
      if (node === range.endContainer && idx === range.endOffset) {
        found = true;
        return;
      }
      walk(children[idx]);
      if (found) return;
    }
    if (node === range.endContainer && range.endOffset >= children.length) {
      found = true;
    }
  };

  walk(root);
  return offset;
}

function setCursorOffsetInEditor(root: HTMLElement, target: number): void {
  const sel = window.getSelection();
  if (!sel) return;
  const clamped = Math.max(0, target);
  let remaining = clamped;
  let placed = false;

  const range = document.createRange();

  const walk = (node: Node) => {
    if (placed) return;
    const children = Array.from(node.childNodes);
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.nodeType === Node.TEXT_NODE) {
        const len = (child.nodeValue ?? "").length;
        if (remaining <= len) {
          range.setStart(child, remaining);
          range.collapse(true);
          placed = true;
          return;
        }
        remaining -= len;
      } else if (isChipElement(child)) {
        const len = (child.getAttribute("data-chip-raw") ?? "").length;
        if (remaining <= 0) {
          range.setStart(node, i);
          range.collapse(true);
          placed = true;
          return;
        }
        if (remaining <= len) {
          range.setStart(node, i + 1);
          range.collapse(true);
          placed = true;
          return;
        }
        remaining -= len;
      } else if (child instanceof HTMLElement && child.tagName === "BR") {
        if (remaining <= 0) {
          range.setStart(node, i);
          range.collapse(true);
          placed = true;
          return;
        }
        remaining -= 1;
      } else {
        walk(child);
        if (placed) return;
      }
    }
  };

  walk(root);
  if (!placed) {
    range.selectNodeContents(root);
    range.collapse(false);
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

function clearSelectedChips(root: HTMLElement): void {
  for (const el of Array.from(
    root.querySelectorAll('[data-selected="true"]'),
  )) {
    el.removeAttribute("data-selected");
    el.classList.remove(...CHIP_SELECTED_CLASS.split(" "));
  }
}

function selectChip(root: HTMLElement, chip: HTMLElement): void {
  clearSelectedChips(root);
  chip.setAttribute("data-selected", "true");
  chip.classList.add(...CHIP_SELECTED_CLASS.split(" "));
}

function findSelectedChip(root: HTMLElement): HTMLElement | null {
  const found = root.querySelector(
    '[data-project-chip="1"][data-selected="true"]',
  );
  return found instanceof HTMLElement ? found : null;
}

function findAdjacentChip(
  root: HTMLElement,
  direction: "backward" | "forward",
): HTMLElement | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!range.collapsed || !root.contains(range.startContainer)) return null;

  const container = range.startContainer;
  const offset = range.startOffset;

  if (direction === "backward") {
    if (container.nodeType === Node.TEXT_NODE) {
      if (offset > 0) return null;
      const prev = container.previousSibling;
      return isChipElement(prev) ? prev : null;
    }
    if (offset > 0) {
      const prev = container.childNodes[offset - 1] ?? null;
      return isChipElement(prev) ? prev : null;
    }
    return null;
  }

  if (container.nodeType === Node.TEXT_NODE) {
    const len = (container.nodeValue ?? "").length;
    if (offset < len) return null;
    const next = container.nextSibling;
    return isChipElement(next) ? next : null;
  }
  const next = container.childNodes[offset] ?? null;
  return isChipElement(next) ? next : null;
}

function insertPlainTextAtSelection(root: HTMLElement, text: string): void {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) {
    root.appendChild(document.createTextNode(text));
    return;
  }
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) {
    range.selectNodeContents(root);
    range.collapse(false);
  }
  range.deleteContents();
  const frag = document.createDocumentFragment();
  const lines = text.split("\n");
  let lastNode: Node | null = null;
  lines.forEach((line, idx) => {
    if (idx > 0) {
      const br = document.createElement("br");
      frag.appendChild(br);
      lastNode = br;
    }
    if (line.length > 0) {
      const tn = document.createTextNode(line);
      frag.appendChild(tn);
      lastNode = tn;
    }
  });
  range.insertNode(frag);
  if (lastNode) {
    range.setStartAfter(lastNode);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

export const ProjectRichPromptEditor = forwardRef<
  ProjectRichEditorHandle,
  ProjectRichPromptEditorProps
>(function ProjectRichPromptEditor(
  {
    value,
    onChange,
    onKeyDown,
    onPaste,
    onOpenFileChip,
    lookups,
    placeholder,
    disabled = false,
    className,
    enterKeyHint,
  },
  ref,
) {
  const editorRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const [isComposing, setIsComposing] = useState(false);
  const lastSyncedRef = useRef<string | null>(null);
  const pendingCursorRef = useRef<number | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        const el = editorRef.current;
        if (!el || disabled) return;
        el.focus({ preventScroll: true });
      },
      focusEnd: () => {
        const el = editorRef.current;
        if (!el || disabled) return;
        el.focus({ preventScroll: true });
        setCursorOffsetInEditor(el, serializeEditorDom(el).length);
      },
      setCursorOffset: (offset: number) => {
        const el = editorRef.current;
        if (!el) {
          pendingCursorRef.current = offset;
          return;
        }
        el.focus();
        setCursorOffsetInEditor(el, offset);
      },
      getCursorOffset: () => {
        const el = editorRef.current;
        return el ? getCursorOffsetInEditor(el) : 0;
      },
      getElement: () => editorRef.current,
    }),
    [disabled],
  );

  // Hydrate when value changes externally (menu pick, prefill, clear, draft restore).
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (composingRef.current) return;
    if (lastSyncedRef.current === value) return;
    hydrateEditorDom(el, value, lookups);
    lastSyncedRef.current = value;
    if (pendingCursorRef.current !== null) {
      const target = pendingCursorRef.current;
      pendingCursorRef.current = null;
      setCursorOffsetInEditor(el, target);
    }
  }, [value, lookups]);

  const emitChange = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const serialized = serializeEditorDom(el);
    if (serialized === "" && el.childNodes.length > 0) {
      el.replaceChildren();
    }
    lastSyncedRef.current = serialized;
    const cursor = serialized === "" ? 0 : getCursorOffsetInEditor(el);
    onChange(serialized, cursor);
  }, [onChange]);

  const handleInput = useCallback(() => {
    if (composingRef.current) return;
    const el = editorRef.current;
    if (el) clearSelectedChips(el);
    emitChange();
  }, [emitChange]);

  const handleCompositionStart = useCallback(() => {
    composingRef.current = true;
    setIsComposing(true);
  }, []);

  const handleCompositionEnd = useCallback(() => {
    composingRef.current = false;
    setIsComposing(false);
    emitChange();
  }, [emitChange]);

  const handleEditorKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      const el = editorRef.current;

      if (el && (e.key === "Backspace" || e.key === "Delete")) {
        const alreadySelected = findSelectedChip(el);
        if (alreadySelected) {
          e.preventDefault();
          const beforeLen = getCursorOffsetInEditor(el);
          const chipRawLen = (
            alreadySelected.getAttribute("data-chip-raw") ?? ""
          ).length;
          alreadySelected.remove();
          const nextText = serializeEditorDom(el);
          lastSyncedRef.current = nextText;
          const nextCursor = Math.max(
            0,
            Math.min(
              e.key === "Backspace" ? beforeLen - chipRawLen : beforeLen,
              nextText.length,
            ),
          );
          setCursorOffsetInEditor(el, nextCursor);
          onChange(nextText, nextCursor);
          return;
        }
        const direction = e.key === "Backspace" ? "backward" : "forward";
        const adjacent = findAdjacentChip(el, direction);
        if (adjacent) {
          e.preventDefault();
          selectChip(el, adjacent);
          return;
        }
      } else if (el) {
        clearSelectedChips(el);
      }

      onKeyDown?.(e);
    },
    [onChange, onKeyDown],
  );

  const handleEditorPaste = useCallback(
    (e: ClipboardEvent<HTMLDivElement>) => {
      onPaste?.(e);
      if (e.defaultPrevented) return;
      const plain = e.clipboardData?.getData("text/plain");
      if (plain === undefined) return;
      e.preventDefault();
      const el = editorRef.current;
      if (!el) return;
      clearSelectedChips(el);
      insertPlainTextAtSelection(el, plain);
      emitChange();
    },
    [emitChange, onPaste],
  );

  const handleMouseDown = useCallback((e: MouseEvent<HTMLDivElement>) => {
    const el = editorRef.current;
    if (!el) return;
    const target = e.target;
    if (
      !(target instanceof HTMLElement) ||
      !target.closest('[data-project-chip="1"]')
    ) {
      clearSelectedChips(el);
    }
  }, []);

  const handleClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      const chip = target.closest(
        '[data-project-chip="1"][data-chip-clickable="1"]',
      );
      if (chip instanceof HTMLElement && onOpenFileChip) {
        const path = chip.getAttribute("data-chip-value");
        if (path) {
          e.preventDefault();
          onOpenFileChip(path);
        }
      }
    },
    [onOpenFileChip],
  );

  const isEmpty = value.length === 0 && !isComposing;

  return (
    <div className="relative flex min-w-0 flex-1">
      {isEmpty && placeholder ? (
        <span
          aria-hidden="true"
          data-testid="project-rich-editor-placeholder"
          className="pointer-events-none absolute inset-x-0 top-0 select-none overflow-hidden text-ellipsis whitespace-nowrap px-1.5 pt-2 pb-1 text-base leading-relaxed text-muted-foreground/60 md:text-[15px]"
        >
          {placeholder}
        </span>
      ) : null}
      <div
        ref={editorRef}
        role="textbox"
        aria-multiline="true"
        aria-disabled={disabled || undefined}
        contentEditable={!disabled}
        suppressContentEditableWarning
        data-testid="project-rich-editor"
        data-empty={isEmpty ? "true" : undefined}
        data-placeholder={placeholder}
        enterKeyHint={enterKeyHint}
        onInput={handleInput}
        onCompositionStart={handleCompositionStart}
        onCompositionEnd={handleCompositionEnd}
        onKeyDown={handleEditorKeyDown}
        onPaste={handleEditorPaste}
        onMouseDown={handleMouseDown}
        onClick={handleClick}
        className={cn(
          "chat-user-text relative min-h-11 max-h-40 w-full flex-1 overflow-y-auto whitespace-pre-wrap wrap-break-word bg-transparent px-1.5 pt-2 pb-1 text-base leading-relaxed text-foreground outline-none md:text-[15px] max-md:min-h-10",
          disabled && "cursor-not-allowed opacity-60",
          className,
        )}
      />
    </div>
  );
});
