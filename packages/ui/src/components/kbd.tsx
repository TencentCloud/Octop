"use client";

import { useSyncExternalStore, type ComponentPropsWithRef } from "react";

/*
 * Kbd – a single self-contained file, clean style (from affectUI: https://www.affectui.com/components/kbd).
 * A key chip for shortcuts in menus, tooltips and help lists: one key (Esc), or a combo in one chip (⌘K). The key
 * `mod` is ⌘ on a Mac and Ctrl everywhere else; screen readers hear the keys spelled out ("Command K").
 * The styles are injected below, so no extra files are needed.
 */

export type KbdPlatform = "mac" | "other";

export type KbdProps = ComponentPropsWithRef<"kbd"> & {
  /**
   * One key or a combo, e.g. "esc" or ["mod", "K"]. Named keys: mod, cmd, ctrl, alt (option), shift, enter, esc, tab,
   * space, backspace, delete, up, down, left, right, pageup, pagedown, home, end – anything else is shown as it is.
   * Leave it out to show the children as one plain key.
   */
  keys?: string | readonly string[];
  /** sm: 16px high, 10.5px text – in menus and hints · md: 20px high, 12px text – in lists and help */
  size?: "sm" | "md";
  /** Draw the keys for a Mac (⌘ ⌥ ⇧) or for Windows and Linux (Ctrl, Alt, Shift) – found out on its own when left out */
  platform?: KbdPlatform;
};

export function Kbd({
  keys,
  size = "sm",
  platform,
  className,
  children,
  ...rest
}: KbdProps) {
  const detected = usePlatform();
  const os = platform === "mac" || platform === "other" ? platform : detected;
  const list =
    keys == null
      ? []
      : (typeof keys === "string" ? [keys] : [...keys]).filter(
          (k) => typeof k === "string" && k.trim() !== "",
        );
  const parts = list.map((k) => describe(k, os));
  // Nothing to show – no keys, no children: no empty chip either
  if (
    !parts.length &&
    (children == null || children === false || children === "")
  )
    return null;

  return (
    <>
      {/* React 19 hoists this into <head> once, no matter how many chips render */}
      <style href="ui-kbd-clean" precedence="default">
        {css}
      </style>
      <kbd
        className={["ui-kbdc", className].filter(Boolean).join(" ")}
        data-size={size === "md" ? "md" : "sm"}
        data-os={os}
        {...rest}
      >
        {parts.length ? (
          <>
            {/* The glyphs are for the eye; the spelled-out names for screen readers ("Command Shift P") */}
            <span className="ui-kbdc__keys" aria-hidden="true">
              {parts.map((p, i) => (
                <span
                  key={i}
                  className="ui-kbdc__key"
                  data-glyph={p.glyph ? "" : undefined}
                >
                  {p.label}
                </span>
              ))}
            </span>
            <span className="ui-kbdc__sr">
              {parts.map((p) => p.spoken).join(" ")}
            </span>
          </>
        ) : (
          children
        )}
      </kbd>
    </>
  );
}

/* ---------- Keys ---------- */

type Named = {
  mac: string;
  other: string;
  spoken: [mac: string, other: string];
  glyph?: boolean;
};

const NAMED: Record<string, Named> = {
  mod: { mac: "⌘", other: "Ctrl", spoken: ["Command", "Control"], glyph: true },
  cmd: { mac: "⌘", other: "⌘", spoken: ["Command", "Command"], glyph: true },
  ctrl: {
    mac: "⌃",
    other: "Ctrl",
    spoken: ["Control", "Control"],
    glyph: true,
  },
  alt: { mac: "⌥", other: "Alt", spoken: ["Option", "Alt"], glyph: true },
  shift: { mac: "⇧", other: "Shift", spoken: ["Shift", "Shift"], glyph: true },
  enter: { mac: "↵", other: "Enter", spoken: ["Return", "Enter"], glyph: true },
  esc: { mac: "Esc", other: "Esc", spoken: ["Escape", "Escape"] },
  tab: { mac: "Tab", other: "Tab", spoken: ["Tab", "Tab"] },
  space: { mac: "Space", other: "Space", spoken: ["Space", "Space"] },
  backspace: {
    mac: "⌫",
    other: "Backspace",
    spoken: ["Delete", "Backspace"],
    glyph: true,
  },
  delete: {
    mac: "⌦",
    other: "Del",
    spoken: ["Forward delete", "Delete"],
    glyph: true,
  },
  up: { mac: "↑", other: "↑", spoken: ["Up arrow", "Up arrow"], glyph: true },
  down: {
    mac: "↓",
    other: "↓",
    spoken: ["Down arrow", "Down arrow"],
    glyph: true,
  },
  left: {
    mac: "←",
    other: "←",
    spoken: ["Left arrow", "Left arrow"],
    glyph: true,
  },
  right: {
    mac: "→",
    other: "→",
    spoken: ["Right arrow", "Right arrow"],
    glyph: true,
  },
  pageup: { mac: "PgUp", other: "PgUp", spoken: ["Page up", "Page up"] },
  pagedown: { mac: "PgDn", other: "PgDn", spoken: ["Page down", "Page down"] },
  home: { mac: "Home", other: "Home", spoken: ["Home", "Home"] },
  end: { mac: "End", other: "End", spoken: ["End", "End"] },
};

/** Other spellings people use for the same key */
const ALIAS: Record<string, string> = {
  command: "cmd",
  meta: "cmd",
  "⌘": "cmd",
  control: "ctrl",
  option: "alt",
  opt: "alt",
  return: "enter",
  escape: "esc",
  del: "delete",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
  pgup: "pageup",
  pgdn: "pagedown",
};

/** Spoken names for punctuation a screen reader might skip */
const SPOKEN: Record<string, string> = {
  ".": "Period",
  ",": "Comma",
  "/": "Slash",
  "\\": "Backslash",
  "?": "Question mark",
  "[": "Left bracket",
  "]": "Right bracket",
  "-": "Minus",
  "+": "Plus",
  "=": "Equals",
  ";": "Semicolon",
  "'": "Quote",
  "`": "Backtick",
};

const describe = (raw: string, os: KbdPlatform) => {
  const key = raw.trim();
  const id = ALIAS[key.toLowerCase()] ?? key.toLowerCase();
  const named = NAMED[id];
  if (named) {
    const mac = os === "mac";
    const label = mac ? named.mac : named.other;
    return {
      label,
      spoken: named.spoken[mac ? 0 : 1],
      glyph: !!named.glyph && label.length === 1,
    };
  }
  // A single letter reads as a capital, like on the key itself
  const label = key.length === 1 ? key.toUpperCase() : key;
  return { label, spoken: SPOKEN[key] ?? label, glyph: false };
};

/* ---------- Platform ---------- */

const noop = () => () => {};
const isMac = () => {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  return /mac|iphone|ipad|ipod/i.test(
    nav.userAgentData?.platform || nav.platform || nav.userAgent || "",
  );
};
/** "other" on the server and during hydration, then the real platform – no hydration mismatch */
const usePlatform = (): KbdPlatform =>
  useSyncExternalStore(noop, isMac, () => false) ? "mac" : "other";

/* ---------- Styles ---------- */

const css = /* css */ `
/* Colors as variables – override them on .ui-kbdc (see Theming in the docs). The chip takes its tint from the text
   around it, so it reads on white, in dark mode and on a dark button alike */
.ui-kbdc {
  --ui-kbdc-bg: color-mix(in srgb, currentColor 7%, transparent);
  --ui-kbdc-edge: color-mix(in srgb, currentColor 6%, transparent);
  --h: 16px;
  --pad: 4px;

  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-width: var(--h);
  height: var(--h);
  margin: 0;
  padding: 0 var(--pad);
  border-radius: calc(var(--aui-radius-sm, 5px) - 1px);
  background: var(--ui-kbdc-bg);
  box-shadow: inset 0 0 0 0.5px var(--ui-kbdc-edge);
  font-family: var(--aui-font, "Inter", "InterVariable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: 10.5px;
  font-weight: 500;
  font-style: normal;
  line-height: 1;
  letter-spacing: 0.02em;
  white-space: nowrap;
  vertical-align: middle;
  font-variant-numeric: tabular-nums;
  -webkit-font-smoothing: antialiased;
  user-select: none;
}
.ui-kbdc[data-size="md"] {
  --h: 20px;
  --pad: 5px;
  border-radius: var(--aui-radius-sm, 5px);
  font-size: 12px;
}

/* A combo sits in one chip: ⌘K close together, "Ctrl K" with a small space – left to right even in RTL text, like
   the keys are pressed */
.ui-kbdc__keys {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  direction: ltr;
  unicode-bidi: isolate;
}
.ui-kbdc[data-os="other"] .ui-kbdc__keys { gap: 3px; }
/* ⌘ ⇧ ⌥ and arrows look small next to letters in most fonts – a touch larger */
.ui-kbdc__key[data-glyph] { font-size: 1.1em; }

/* Read by screen readers, not drawn */
.ui-kbdc__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
.ui-kbdc:has(.ui-kbdc__sr) { position: relative; }

/* Windows high contrast: the tint is dropped, an edge keeps the chip visible */
@media (forced-colors: active) {
  .ui-kbdc { border: 1px solid CanvasText; }
}

/* Dark mode: follows a .dark class or data-theme="dark" on any ancestor, e.g. <html> – the tint follows the light text */
:where(.dark, [data-theme="dark"]) .ui-kbdc {
  --ui-kbdc-bg: color-mix(in srgb, currentColor 10%, transparent);
  --ui-kbdc-edge: color-mix(in srgb, currentColor 8%, transparent);
}
`;
