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
  store.save({ liveControlShortcut: "" });
  assert.equal(store.load().liveControlShortcut, "");
});
