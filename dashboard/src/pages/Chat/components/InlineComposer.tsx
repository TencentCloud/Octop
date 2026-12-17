import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import type { InlineReference } from "../utils/composerReferences";
import chipStyles from "./ComposerReferenceChip.module.less";
import styles from "./InlineComposer.module.less";

export interface InlineComposerHandle {
  focus: (cursor?: number) => void;
  selection: () => [start: number, end: number];
}

interface Props {
  value: string;
  references: InlineReference[];
  disabled?: boolean;
  placeholder: string;
  onInput: (value: string, cursor: number) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onPasteAttachment: (event: ClipboardEvent<HTMLDivElement>) => void;
  onRemove: (reference: InlineReference) => void;
}

function read(node: Node): string {
  if (node instanceof HTMLElement) {
    if (node.dataset.reference !== undefined) return node.dataset.reference;
    if (node.tagName === "BR") return "\n";
  }
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  return Array.from(node.childNodes).map(read).join("");
}

function readSelection(element: HTMLElement): [number, number] {
  const selection = window.getSelection();
  if (!selection?.rangeCount) {
    const end = read(element).length;
    return [end, end];
  }
  const range = selection.getRangeAt(0);
  if (
    !element.contains(range.startContainer) ||
    !element.contains(range.endContainer)
  ) {
    const end = read(element).length;
    return [end, end];
  }
  const offset = (node: Node, index: number) => {
    const prefix = document.createRange();
    prefix.selectNodeContents(element);
    prefix.setEnd(node, index);
    return read(prefix.cloneContents()).length;
  };
  return [
    offset(range.startContainer, range.startOffset),
    offset(range.endContainer, range.endOffset),
  ];
}

function focusAt(element: HTMLElement, offset: number) {
  element.focus();
  const range = document.createRange();
  let remaining = offset;
  for (const child of element.childNodes) {
    const length = read(child).length;
    if (remaining <= length) {
      if (child.nodeType === Node.TEXT_NODE) range.setStart(child, remaining);
      else if (remaining === 0) range.setStartBefore(child);
      else range.setStartAfter(child);
      break;
    }
    remaining -= length;
  }
  if (!element.contains(range.startContainer)) {
    range.selectNodeContents(element);
    range.collapse(false);
  }
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

const InlineComposer = forwardRef<InlineComposerHandle, Props>(
  function InlineComposer(
    {
      value,
      references,
      disabled,
      placeholder,
      onInput,
      onKeyDown,
      onPasteAttachment,
      onRemove,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const elementRef = useRef<HTMLDivElement>(null);
    const composing = useRef(false);
    const lastReferences = useRef("");
    const pendingCaret = useRef<number | null>(null);
    useImperativeHandle(
      ref,
      () => ({
        focus: (cursor) => {
          if (elementRef.current)
            focusAt(elementRef.current, cursor ?? value.length);
        },
        selection: () =>
          elementRef.current
            ? readSelection(elementRef.current)
            : [value.length, value.length],
      }),
      [value.length],
    );

    useLayoutEffect(() => {
      const element = elementRef.current;
      if (!element || composing.current) return;
      const keys = references
        .map(({ raw, title, start }) => `${start}:${raw}:${title}`)
        .join("\0");
      if (read(element) !== value || lastReferences.current !== keys) {
        const cursor = pendingCaret.current ?? readSelection(element)[0];
        const active = document.activeElement === element;
        const fragment = document.createDocumentFragment();
        let from = 0;
        for (const reference of references) {
          fragment.append(
            document.createTextNode(value.slice(from, reference.start)),
          );
          const chip = document.createElement("span");
          chip.className = `${chipStyles.chip} ${chipStyles[reference.kind]} ${
            styles.inlineChip
          }`;
          chip.contentEditable = "false";
          chip.dataset.reference = reference.raw;
          chip.title = reference.tooltip ?? reference.title;
          if (!reference.title) chip.hidden = true;
          const icon = document.createElement("span");
          icon.className = `${styles.icon} ${styles[reference.kind]}`;
          icon.setAttribute("aria-hidden", "true");
          const title = document.createElement("span");
          title.className = chipStyles.title;
          title.textContent = reference.title;
          const remove = document.createElement("button");
          remove.type = "button";
          remove.className = chipStyles.remove;
          remove.dataset.removeAt = String(reference.start);
          remove.setAttribute(
            "aria-label",
            `${t("common.delete")} ${reference.title}`,
          );
          remove.textContent = "×";
          chip.append(icon, title, remove);
          fragment.append(chip);
          from = reference.start + reference.raw.length;
        }
        fragment.append(document.createTextNode(value.slice(from)));
        element.replaceChildren(fragment);
        if (active || pendingCaret.current !== null) focusAt(element, cursor);
        lastReferences.current = keys;
      }
      pendingCaret.current = null;
    }, [value, references, t]);

    function insert(element: HTMLDivElement, text: string) {
      const [start, end] = readSelection(element);
      const next = value.slice(0, start) + text + value.slice(end);
      pendingCaret.current = start + text.length;
      onInput(next, pendingCaret.current);
    }

    return (
      <div
        ref={elementRef}
        className={styles.editor}
        role="textbox"
        aria-multiline
        aria-label={placeholder}
        aria-disabled={disabled}
        contentEditable={!disabled}
        data-placeholder={placeholder}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          onInput(
            read(event.currentTarget),
            readSelection(event.currentTarget)[1],
          );
        }}
        onInput={(event) => {
          if (!composing.current)
            onInput(
              read(event.currentTarget),
              readSelection(event.currentTarget)[1],
            );
        }}
        onKeyDown={(event) => {
          onKeyDown(event);
          if (
            event.key === "Enter" &&
            !event.defaultPrevented &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            insert(event.currentTarget, "\n");
          }
        }}
        onPaste={(event) => {
          onPasteAttachment(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          insert(
            event.currentTarget,
            event.clipboardData.getData("text/plain"),
          );
        }}
        onMouseDown={(event) => {
          if ((event.target as HTMLElement).closest("button[data-remove-at]"))
            event.preventDefault();
        }}
        onClick={(event) => {
          const button = (
            event.target as HTMLElement
          ).closest<HTMLButtonElement>("button[data-remove-at]");
          if (!button) return;
          const reference = references.find(
            ({ start }) => start === Number(button.dataset.removeAt),
          );
          if (!reference) return;
          pendingCaret.current = reference.start;
          onRemove(reference);
        }}
      />
    );
  },
);
export default InlineComposer;
