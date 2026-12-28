import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { ClientSettingsStore } from "./client-settings";

test("the Live Control shortcut can be changed and turned off", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "octop-settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "settings.json");
  // A file written before the setting existed gets the default.
  writeFileSync(file, JSON.stringify({ stableOnly: false }));
  const store = new ClientSettingsStore(file);
  const fallback = store.load().liveControlShortcut;
  assert.ok(fallback);

  assert.equal(store.save({ liveControlShortcut: "Control+K" }).liveControlShortcut, "Control+K");
  assert.equal(store.save({ stableOnly: true }).liveControlShortcut, "Control+K");
  assert.equal(store.save({ liveControlShortcut: "Control+\n;" }).liveControlShortcut, fallback);
  for (const typing of ["A", "Space", "Shift+A"]) {
    assert.equal(store.save({ liveControlShortcut: typing }).liveControlShortcut, fallback);
    writeFileSync(file, JSON.stringify({ liveControlShortcut: typing }));
    assert.equal(store.load().liveControlShortcut, fallback);
  }
  for (const allowed of ["F9", "Shift+F12", "Shift+Alt+K", "Alt+Shift+Space"]) {
    assert.equal(store.save({ liveControlShortcut: allowed }).liveControlShortcut, allowed);
  }
  store.save({ liveControlShortcut: "" });
  assert.equal(store.load().liveControlShortcut, "");
});
