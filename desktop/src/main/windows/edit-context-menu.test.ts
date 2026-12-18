import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildEditContextMenu,
  type EditContextAction,
  type EditContextTarget,
  type EditFlags,
} from "./edit-context-menu";

function flags(overrides: Partial<EditFlags> = {}): EditFlags {
  return {
    canUndo: false,
    canRedo: false,
    canCut: false,
    canCopy: false,
    canPaste: false,
    canDelete: false,
    canSelectAll: false,
    canEditRichly: false,
    ...overrides,
  };
}

function target(overrides: Partial<EditContextTarget> = {}): EditContextTarget {
  return {
    isEditable: false,
    selectionText: "",
    linkURL: "",
    srcURL: "",
    mediaType: "none",
    hasImageContents: false,
    misspelledWord: "",
    dictionarySuggestions: [],
    editFlags: flags(),
    ...overrides,
  };
}

function roles(menu: EditContextAction[] | null): string[] {
  assert.ok(menu);
  return menu.flatMap((item) => (item.kind === "role" ? [item.role] : []));
}

test("输入框给出撤销到全选，空操作保持禁用", () => {
  const menu = buildEditContextMenu(
    target({
      isEditable: true,
      editFlags: flags({ canPaste: true, canSelectAll: true }),
    }),
    "zh-CN",
  );
  assert.deepEqual(menu, [
    { kind: "role", role: "undo", label: "撤销", enabled: false },
    { kind: "role", role: "redo", label: "重做", enabled: false },
    { kind: "separator" },
    { kind: "role", role: "cut", label: "剪切", enabled: false },
    { kind: "role", role: "copy", label: "复制", enabled: false },
    { kind: "role", role: "paste", label: "粘贴", enabled: true },
    { kind: "role", role: "delete", label: "删除", enabled: false },
    { kind: "separator" },
    { kind: "role", role: "selectAll", label: "全选", enabled: true },
  ]);
});

test("富文本多一项粘贴并匹配样式，英文标签跟随语言", () => {
  const menu = buildEditContextMenu(
    target({
      isEditable: true,
      editFlags: flags({ canPaste: true, canEditRichly: true }),
    }),
    "en-US",
  );
  assert.ok(menu);
  assert.deepEqual(roles(menu), [
    "undo",
    "redo",
    "cut",
    "copy",
    "paste",
    "pasteAndMatchStyle",
    "delete",
    "selectAll",
  ]);
  const pasteStyle = menu.find((item) => item.kind === "role" && item.role === "pasteAndMatchStyle");
  assert.equal(pasteStyle?.kind === "role" && pasteStyle.label, "Paste and Match Style");
  assert.equal(pasteStyle?.kind === "role" && pasteStyle.enabled, true);
});

test("拼写建议放在编辑命令前面", () => {
  const menu = buildEditContextMenu(
    target({
      isEditable: true,
      misspelledWord: "recieve",
      dictionarySuggestions: ["receive", ""],
      editFlags: flags({ canCut: true, canCopy: true, canPaste: true, canSelectAll: true }),
    }),
    "zh-CN",
  );
  assert.equal(menu?.[0]?.kind === "replace-misspelling" && menu[0].suggestion, "receive");
  assert.equal(menu?.[1]?.kind === "add-to-dictionary" && menu[1].word, "recieve");
  assert.equal(menu?.[1]?.kind === "add-to-dictionary" && menu[1].label, "添加到词典");
  assert.equal(menu?.[2]?.kind, "separator");
  assert.equal(menu?.[3]?.kind === "role" && menu[3].role, "undo");
});

test("选中的普通文字只有复制", () => {
  const menu = buildEditContextMenu(target({ selectionText: "hello" }), "en-US");
  assert.deepEqual(menu, [{ kind: "role", role: "copy", label: "Copy", enabled: true }]);
});

test("空白处不弹出菜单", () => {
  assert.equal(buildEditContextMenu(target(), "zh-CN"), null);
});

test("画布不弹出菜单，即使别处仍有选区", () => {
  assert.equal(
    buildEditContextMenu(
      target({ mediaType: "canvas", selectionText: "hello", isEditable: true }),
      "zh-CN",
    ),
    null,
  );
});

test("外链可以复制并在浏览器打开，回环地址只复制", () => {
  const external = buildEditContextMenu(
    target({ linkURL: "https://octop.cloud/docs" }),
    "zh-CN",
  );
  assert.deepEqual(external, [
    { kind: "copy-text", label: "复制链接", text: "https://octop.cloud/docs" },
    { kind: "open-link", label: "在浏览器中打开", url: "https://octop.cloud/docs" },
  ]);
  const loopback = buildEditContextMenu(target({ linkURL: "http://127.0.0.1:9/api" }), "zh-CN");
  assert.deepEqual(loopback, [
    { kind: "copy-text", label: "复制链接", text: "http://127.0.0.1:9/api" },
  ]);
  assert.equal(buildEditContextMenu(target({ linkURL: "javascript:alert(1)" }), "zh-CN"), null);
});

test("图片可以复制，http 地址可以复制，data URL 不放进菜单", () => {
  const menu = buildEditContextMenu(
    target({
      mediaType: "image",
      hasImageContents: true,
      srcURL: "https://octop.cloud/a.png",
      linkURL: "https://octop.cloud/a",
    }),
    "en-US",
  );
  assert.deepEqual(menu, [
    { kind: "copy-text", label: "Copy Link", text: "https://octop.cloud/a" },
    { kind: "open-link", label: "Open in Browser", url: "https://octop.cloud/a" },
    { kind: "separator" },
    { kind: "copy-image", label: "Copy Image" },
    { kind: "copy-image-address", label: "Copy Image Address", url: "https://octop.cloud/a.png" },
  ]);
  const dataImage = buildEditContextMenu(
    target({ mediaType: "image", hasImageContents: true, srcURL: "data:image/png;base64,aaaa" }),
    "zh-CN",
  );
  assert.deepEqual(dataImage, [{ kind: "copy-image", label: "复制图片" }]);
});
