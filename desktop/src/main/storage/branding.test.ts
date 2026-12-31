import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { loadStartupBranding, syncStartupBranding } from "./branding";

test("starter reads only normalized local images and respects a version-only change", async () => {
  const home = await mkdtemp(join(tmpdir(), "octop-branding-"));
  try {
    const image = await readFile(new URL("../../resources/icon.png", import.meta.url));
    const fetchSlot = async () => new Response(image, { headers: { "content-type": "image/png" } });
    const first = await loadStartupBranding(home);
    assert.equal(first.showVersion, true);
    const hidden = { revision: "", show_version: false };
    await syncStartupBranding(home, Response.json(hidden), fetchSlot);
    assert.equal((await loadStartupBranding(home)).showVersion, false);
    const logo = { ...hidden, mark: true, revision: "a".repeat(20), dark: true };
    await syncStartupBranding(home, Response.json(logo), fetchSlot);
    const saved = await loadStartupBranding(home);
    assert.match(saved.mark!, /^data:image\/png;base64,/);
    assert.equal(saved.light, undefined);
    assert.equal(saved.mark, saved.dark);
    await assert.rejects(syncStartupBranding(
      home, Response.json({ ...logo, revision: "b".repeat(20) }), async () => new Response("invalid"),
    ));
    assert.deepEqual(await loadStartupBranding(home), saved);
    const onlyLight = { ...hidden, revision: "c".repeat(20), light: true };
    await syncStartupBranding(home, Response.json(onlyLight), (slot) => {
      assert.equal(slot, "light");
      return fetchSlot();
    });
    const wordmark = await loadStartupBranding(home);
    assert.equal(wordmark.light, saved.mark);
    assert.equal(wordmark.mark, undefined);
    assert.equal(wordmark.dark, undefined);
    await syncStartupBranding(home, Response.json({ ...logo, use_mark: true }), fetchSlot);
    assert.equal((await loadStartupBranding(home)).light, saved.mark);
    await syncStartupBranding(home, Response.json({ ...hidden, show_version: true }), fetchSlot);
    assert.deepEqual(await loadStartupBranding(home), first);
    await writeFile(join(home, "startup-branding.json"), JSON.stringify({ ...saved, mark: "file:///bad" }));
    assert.deepEqual(await loadStartupBranding(home), first);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
