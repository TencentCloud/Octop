import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { SHELL_ERROR_PARAM } from "../../shared/shell-error";

test("splash.html 与 error.html 保持严格 CSP 且挂载到 #root", () => {
  for (const [file, entry] of [
    ["../splash.html", "./src/splash.tsx"],
    ["../error.html", "./src/error.tsx"],
  ] as const) {
    const html = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.match(html, /Content-Security-Policy/);
    assert.match(html, /default-src 'none'/);
    assert.match(html, /<div id="root"><\/div>/);
    assert.ok(html.includes(`<script type="module" src="${entry}"></script>`));
  }
});

test("error.tsx 读取与 shell-error 一致的查询参数并保留退化复制与 Esc 关闭能力", () => {
  const source = readFileSync(new URL("./error.tsx", import.meta.url), "utf8");
  assert.ok(
    source.includes(`const PAYLOAD_PARAM = "${SHELL_ERROR_PARAM}";`),
    "error.tsx payload param must match SHELL_ERROR_PARAM",
  );
  assert.match(source, /navigator\.clipboard\.writeText/);
  assert.match(source, /document\.execCommand\("copy"\)/);
  assert.match(source, /event\.key === "Escape"/);
  assert.match(source, /typeof window\.octopShell\?\.restart === "function"/);
});

test("splash.tsx 使用无障碍状态区域并在有 version 参数时展示版本号", () => {
  const source = readFileSync(new URL("./splash.tsx", import.meta.url), "utf8");
  assert.match(source, /role="status"/);
  assert.match(source, /aria-live="polite"/);
  assert.match(source, /new URLSearchParams\(window\.location\.search\)\.get\("version"\)/);
});

test("mount.tsx 在缺少 #root 容器时显式抛错", () => {
  const source = readFileSync(new URL("./mount.tsx", import.meta.url), "utf8");
  assert.match(source, /document\.getElementById\("root"\)/);
  assert.match(source, /throw new Error\("renderer host element #root is missing"\)/);
});
