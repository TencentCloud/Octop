import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import {
  isOctopVersionCompatible,
  renderThemeErrorHtml,
  resolveActiveThemeRoot,
} from "./static-handler";

const HOME = resolve("/tmp/octop-home");
const BUILTIN = resolve("/tmp/octop-builtin");

test("resolveActiveThemeRoot defaults to builtin root", () => {
  const res = resolveActiveThemeRoot({
    octopHome: HOME,
    builtinRoot: BUILTIN,
    readText: () => null,
    exists: () => true,
  });
  assert.deepEqual(res, { ok: true, themeId: "default", root: BUILTIN });
});

test("resolveActiveThemeRoot loads valid custom theme from config.json", () => {
  const files = new Map<string, string>([
    [resolve(HOME, "config.json"), JSON.stringify({ theme: "aurora" })],
    [
      resolve(HOME, "themes", "aurora", "theme.json"),
      JSON.stringify({
        id: "aurora",
        name: "Aurora",
        version: "1.0.0",
        entry: "dist",
        min_octop_version: "0.1.0",
      }),
    ],
  ]);
  const existing = new Set<string>([
    resolve(HOME, "themes", "aurora", "dist", "index.html"),
  ]);
  const res = resolveActiveThemeRoot({
    octopHome: HOME,
    builtinRoot: BUILTIN,
    currentVersion: "0.2.0",
    readText: (p) => files.get(p) ?? null,
    exists: (p) => existing.has(p),
  });
  assert.deepEqual(res, {
    ok: true,
    themeId: "aurora",
    root: resolve(HOME, "themes", "aurora", "dist"),
  });
});

test("resolveActiveThemeRoot rejects incompatible version and does not fall back", () => {
  const files = new Map<string, string>([
    [resolve(HOME, "config.json"), JSON.stringify({ theme: "future" })],
    [
      resolve(HOME, "themes", "future", "theme.json"),
      JSON.stringify({
        id: "future",
        name: "Future",
        version: "1.0.0",
        entry: "dist",
        min_octop_version: "99.0.0",
      }),
    ],
  ]);
  const res = resolveActiveThemeRoot({
    octopHome: HOME,
    builtinRoot: BUILTIN,
    currentVersion: "1.0.0",
    readText: (p) => files.get(p) ?? null,
    exists: () => true,
  });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.match(res.error, /99\.0\.0/);
  }
});

test("resolveActiveThemeRoot envTheme overrides config.json", () => {
  const files = new Map<string, string>([
    [resolve(HOME, "config.json"), JSON.stringify({ theme: "broken" })],
  ]);
  const res = resolveActiveThemeRoot({
    octopHome: HOME,
    builtinRoot: BUILTIN,
    envTheme: "default",
    readText: (p) => files.get(p) ?? null,
    exists: () => true,
  });
  assert.deepEqual(res, { ok: true, themeId: "default", root: BUILTIN });
});

test("isOctopVersionCompatible and renderThemeErrorHtml", () => {
  assert.equal(isOctopVersionCompatible("0.1.0", "0.2.0"), true);
  assert.equal(isOctopVersionCompatible("2.0.0", "1.9.9"), false);
  const html = renderThemeErrorHtml("<bad>", "missing index.html", "/tmp/config.json");
  assert.equal(html.includes("<bad>"), false);
  assert.equal(html.includes("OCTOP_THEME=default"), true);
});
