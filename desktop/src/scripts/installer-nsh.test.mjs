import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const nsh = readFileSync(join(here, "../build/installer.nsh"), "utf8");
const main = readFileSync(join(here, "../main/index.ts"), "utf8");
const arch = readFileSync(join(here, "../../docs/DESKTOP_ARCHITECTURE.zh.md"), "utf8");

function scriptsFrom(source) {
  const out = [];
  let current = null;
  for (const line of source.split(/\r?\n/)) {
    const open = line.match(/Push "\$PLUGINSDIR\\(octop-[a-z]+\.ps1)"/);
    if (open) {
      current = { name: open[1], body: "" };
      out.push(current);
      continue;
    }
    const write = line.match(/FileWrite \$1 "(.*)"/);
    if (write && current) {
      current.body += write[1].replaceAll("$$", "$").replaceAll("$\\r$\\n", "\n");
    }
  }
  return out;
}

test("upgrade grace is 5 minutes on the installer page and in the shell", () => {
  assert.match(nsh, /!define OCTOP_UPDATE_GRACE_SECONDS 300\b/);
  assert.doesNotMatch(nsh, /IntCmp \$1 40\b/);
  assert.match(nsh, /Call octopShowGraceProgress/);
  assert.match(nsh, /Sleep 1000/);
  assert.match(main, /UPDATE_STOP_GRACE_MS = 5 \* 60 \* 1000/);
  assert.match(main, /supervisor\.stop\(UPDATE_STOP_GRACE_MS\)/);
  assert.match(arch, /最多等 5 分钟/);
  assert.match(arch, /最多 5 分钟/);
  assert.doesNotMatch(arch, /最多 10 秒/);
});

test("runtime extract and compile drive the instfiles progress bar", () => {
  assert.match(nsh, /Function octopSetOwnedPercent/);
  assert.match(nsh, /Function octopRunExtract/);
  assert.match(nsh, /Function octopRunCompile/);
  assert.match(nsh, /Call octopRunExtract/);
  assert.match(nsh, /Call octopRunCompile/);
  assert.match(nsh, /Push "100"\s+Call octopSetOwnedPercent/);
});

test("progress script keeps the fixed layout the installer parses", () => {
  const scripts = scriptsFrom(nsh);
  assert.deepEqual(
    scripts.map((script) => script.name),
    ["octop-extract.ps1", "octop-progress.ps1", "octop-compile.ps1"],
  );
  for (const script of scripts) {
    assert.equal(script.body.includes("$$"), false, script.name);
    assert.match(script.body, /\$env:OCTOP_/);
  }
  const progress = scripts[1].body;
  // "don 090 0": kind is 3 chars, percent is 3 digits at index 4, code at index 8.
  assert.match(progress, /Write-Output \('\{0\} \{1:d3\} \{2\}' -f \$state,\$pct,\$code\)/);
  assert.match(progress, /\$state='don'/);
  assert.match(scripts[0].body, /\$env:OCTOP_TAR_EXIT/);
  assert.match(scripts[2].body, /compileall/);
});
