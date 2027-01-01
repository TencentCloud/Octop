import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("Linux 窗口按钮是方的，关闭悬停变红", () => {
  const source = readFileSync(
    new URL("./linux-window-controls.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /rounded-none/);
  assert.match(source, /hover:bg-\[#e81123\]/);
  assert.doesNotMatch(source, /rounded-full|border-radius:\s*50%/);
  for (const page of ["splash", "error"]) {
    const pageSource = readFileSync(new URL(`./${page}.tsx`, import.meta.url), "utf8");
    assert.match(pageSource, /LinuxWindowControls/);
  }
});
