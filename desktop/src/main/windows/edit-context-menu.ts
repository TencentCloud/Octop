import { isExternalLink } from "../protocol/static-handler";

/**
 * Edit context menu for the Dashboard window.
 *
 * Electron never paints the system cut / copy / paste menu. The page's inputs,
 * selected text, links, and images get one here. A canvas owns its own
 * right-click (remote desktop, the browser view, the terminal), so a click
 * there stays with the page even if some other text is still selected.
 */

export interface EditFlags {
  canUndo: boolean;
  canRedo: boolean;
  canCut: boolean;
  canCopy: boolean;
  canPaste: boolean;
  canDelete: boolean;
  canSelectAll: boolean;
  canEditRichly: boolean;
}

export interface EditContextTarget {
  isEditable: boolean;
  selectionText: string;
  linkURL: string;
  srcURL: string;
  mediaType: string;
  hasImageContents: boolean;
  misspelledWord: string;
  dictionarySuggestions: readonly string[];
  editFlags: EditFlags;
}

const EDIT_ROLES = [
  "undo",
  "redo",
  "cut",
  "copy",
  "paste",
  "pasteAndMatchStyle",
  "delete",
  "selectAll",
] as const;

export type EditRole = (typeof EDIT_ROLES)[number];

export type EditContextAction =
  | { kind: "separator" }
  | { kind: "role"; role: EditRole; label: string; enabled: boolean }
  | { kind: "replace-misspelling"; label: string; suggestion: string }
  | { kind: "add-to-dictionary"; label: string; word: string }
  | { kind: "copy-text"; label: string; text: string }
  | { kind: "open-link"; label: string; url: string }
  | { kind: "copy-image"; label: string }
  | { kind: "copy-image-address"; label: string; url: string };

/** Right-click on these is a gesture for the page, not an edit menu. */
const PAGE_OWNED_MEDIA = new Set(["canvas"]);

function label(locale: string, zh: string, en: string): string {
  return locale.toLowerCase().startsWith("zh") ? zh : en;
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function role(
  roleName: EditRole,
  text: string,
  enabled: boolean,
): EditContextAction {
  return { kind: "role", role: roleName, label: text, enabled };
}

function pushSection(items: EditContextAction[], section: EditContextAction[]): void {
  if (section.length === 0) return;
  if (items.length > 0) items.push({ kind: "separator" });
  items.push(...section);
}

function spellingSection(target: EditContextTarget, locale: string): EditContextAction[] {
  if (!target.isEditable) return [];
  const section: EditContextAction[] = [];
  for (const suggestion of target.dictionarySuggestions) {
    if (!suggestion) continue;
    section.push({ kind: "replace-misspelling", label: suggestion, suggestion });
  }
  if (target.misspelledWord) {
    section.push({
      kind: "add-to-dictionary",
      label: label(locale, "添加到词典", "Add to Dictionary"),
      word: target.misspelledWord,
    });
  }
  return section;
}

function editSection(target: EditContextTarget, locale: string): EditContextAction[] {
  const flags = target.editFlags;
  const text = (zh: string, en: string) => label(locale, zh, en);
  const items: EditContextAction[] = [
    role("undo", text("撤销", "Undo"), flags.canUndo),
    role("redo", text("重做", "Redo"), flags.canRedo),
    { kind: "separator" },
    role("cut", text("剪切", "Cut"), flags.canCut),
    role("copy", text("复制", "Copy"), flags.canCopy),
    role("paste", text("粘贴", "Paste"), flags.canPaste),
  ];
  if (flags.canEditRichly) {
    items.push(
      role("pasteAndMatchStyle", text("粘贴并匹配样式", "Paste and Match Style"), flags.canPaste),
    );
  }
  items.push(
    role("delete", text("删除", "Delete"), flags.canDelete),
    { kind: "separator" },
    role("selectAll", text("全选", "Select All"), flags.canSelectAll),
  );
  return items;
}

function linkSection(target: EditContextTarget, locale: string): EditContextAction[] {
  if (!isHttpUrl(target.linkURL)) return [];
  const text = (zh: string, en: string) => label(locale, zh, en);
  const section: EditContextAction[] = [
    { kind: "copy-text", label: text("复制链接", "Copy Link"), text: target.linkURL },
  ];
  if (isExternalLink(target.linkURL)) {
    section.push({
      kind: "open-link",
      label: text("在浏览器中打开", "Open in Browser"),
      url: target.linkURL,
    });
  }
  return section;
}

function imageSection(target: EditContextTarget, locale: string): EditContextAction[] {
  if (target.mediaType !== "image") return [];
  const text = (zh: string, en: string) => label(locale, zh, en);
  const section: EditContextAction[] = [];
  if (target.hasImageContents) {
    section.push({ kind: "copy-image", label: text("复制图片", "Copy Image") });
  }
  if (isHttpUrl(target.srcURL)) {
    section.push({
      kind: "copy-image-address",
      label: text("复制图片地址", "Copy Image Address"),
      url: target.srcURL,
    });
  }
  return section;
}

function selectionSection(target: EditContextTarget, locale: string): EditContextAction[] {
  if (!target.selectionText) return [];
  // Role copy reads the real selection. selectionText itself is truncated.
  return [role("copy", label(locale, "复制", "Copy"), true)];
}

/** Items to show, or null when this right-click should not open a menu. */
export function buildEditContextMenu(
  target: EditContextTarget,
  locale: string,
): EditContextAction[] | null {
  if (PAGE_OWNED_MEDIA.has(target.mediaType)) return null;
  const items: EditContextAction[] = [];
  pushSection(items, spellingSection(target, locale));
  if (target.isEditable) {
    pushSection(items, editSection(target, locale));
  } else {
    pushSection(items, selectionSection(target, locale));
  }
  pushSection(items, linkSection(target, locale));
  pushSection(items, imageSection(target, locale));
  return items.length > 0 ? items : null;
}
