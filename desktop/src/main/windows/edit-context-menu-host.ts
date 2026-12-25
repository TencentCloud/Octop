import {
  app,
  BrowserWindow,
  clipboard,
  Menu,
  shell,
  type MenuItemConstructorOptions,
  type WebContents,
} from "electron";

import { isExternalLink } from "../protocol/static-handler";
import { buildEditContextMenu, type EditContextAction } from "./edit-context-menu";

/**
 * Attach the edit menu to every page webContents. DevTools is a different
 * contents of the same window and already has its own menu, so it is left alone.
 */
export function installEditContextMenus(): void {
  app.on("web-contents-created", (_event, contents) => {
    contents.on("context-menu", (_event, params) => {
      const win = BrowserWindow.fromWebContents(contents);
      if (!win || win.isDestroyed() || win.webContents.id !== contents.id) return;
      const actions = buildEditContextMenu(
        {
          isEditable: params.isEditable,
          selectionText: params.selectionText,
          linkURL: params.linkURL,
          srcURL: params.srcURL,
          mediaType: params.mediaType,
          hasImageContents: params.hasImageContents,
          misspelledWord: params.misspelledWord,
          dictionarySuggestions: params.dictionarySuggestions,
          editFlags: params.editFlags,
        },
        app.getLocale(),
      );
      if (!actions) return;
      const point = { x: params.x, y: params.y };
      Menu.buildFromTemplate(actions.map((action) => menuItem(action, contents, point))).popup({
        window: win,
      });
    });
  });
}

function menuItem(
  action: EditContextAction,
  contents: WebContents,
  point: { x: number; y: number },
): MenuItemConstructorOptions {
  switch (action.kind) {
    case "separator":
      return { type: "separator" };
    case "role":
      return { role: action.role, label: action.label, enabled: action.enabled };
    case "replace-misspelling":
      return {
        label: action.label,
        click: () => {
          if (!contents.isDestroyed()) contents.replaceMisspelling(action.suggestion);
        },
      };
    case "add-to-dictionary":
      return {
        label: action.label,
        click: () => {
          if (!contents.isDestroyed()) {
            void contents.session.addWordToSpellCheckerDictionary(action.word);
          }
        },
      };
    case "copy-text":
      return { label: action.label, click: () => clipboard.writeText(action.text) };
    case "open-link":
      return {
        label: action.label,
        click: () => {
          if (isExternalLink(action.url)) void shell.openExternal(action.url);
        },
      };
    case "copy-image":
      return {
        label: action.label,
        click: () => {
          if (!contents.isDestroyed()) contents.copyImageAt(point.x, point.y);
        },
      };
    case "copy-image-address":
      return { label: action.label, click: () => clipboard.writeText(action.url) };
  }
}
