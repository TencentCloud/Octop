import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const nsh = readFileSync(join(here, "../build/installer.nsh"), "utf8");
const main = readFileSync(join(here, "../main/update/shell-updater.ts"), "utf8");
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

test("embedded PowerShell scripts are pure ASCII without UTF-16 BOM and bypass ExecutionPolicy", () => {
  const openFn = nsh.match(/Function octopOpenPs1[\s\S]*?FunctionEnd/);
  assert.ok(openFn, "octopOpenPs1 function should exist");
  assert.doesNotMatch(openFn[0], /FileWriteByte\s+\$0\s+(254|255)\b/);

  const scripts = scriptsFrom(nsh);
  assert.equal(scripts.length, 3);
  for (const script of scripts) {
    assert.match(script.body, /^[\x00-\x7f]*$/, `${script.name} must be pure 7-bit ASCII`);
    assert.equal(script.body.includes("$$"), false, script.name);
    assert.match(script.body, /^param\(/, `${script.name} should declare param(...)`);
  }

  for (const line of nsh.split(/\r?\n/)) {
    if (line.includes("-File") && !line.trimStart().startsWith(";")) {
      assert.match(line, /-ExecutionPolicy(?:','|\s+)Bypass/, `missing -ExecutionPolicy Bypass: ${line}`);
    }
  }
});

test("extract and compile scripts quote args, use ProcessStartInfo, and flush exit markers in finally", () => {
  const [extract, progress, compile] = scriptsFrom(nsh);

  for (const script of [extract, compile]) {
    assert.match(script.body, /function Quote-Arg\(/);
    assert.match(script.body, /ProcessStartInfo/);
    assert.match(script.body, /UseShellExecute=\$false/);
    assert.match(script.body, /CreateNoWindow=\$true/);
    assert.match(script.body, /IsNullOrWhiteSpace\(\$ExitFile\)/);
    assert.match(script.body, /finally\s*\{[\s\S]*IsNullOrWhiteSpace\(\$ExitFile\)[\s\S]*WriteAllText\(\$ExitFile/);
  }
  assert.match(extract.body, /RedirectStandardError=\$true/);

  for (const state of ["don", "err", "ini", "run", "fin"]) {
    assert.match(progress.body, new RegExp(`\\$state='${state}'`));
  }
  assert.match(progress.body, /Test-PidAlive \$TarPidFile/);
  assert.match(progress.body, /Test-PidAlive \$WrapPidFile/);
  // Re-checks exit marker after probing PIDs to close the exit race window.
  assert.match(progress.body, /Test-PidAlive \$WrapPidFile[\s\S]*Read-Trim \$ExitFile/);
  assert.match(progress.body, /start_timeout/);
  // Falls back to elapsed time when disk delta is zero.
  assert.match(progress.body, /if \(\$d -gt 0\) \{ return \$d \}[\s\S]*return \$timePct/);
});

test("NSIS avoids octal IntOp on percentages, verifies launch, and stops both processes", () => {
  assert.match(nsh, /Function octopParsePct/);
  assert.doesNotMatch(nsh, /IntOp\s+\$4\s+\$4\s+\+\s+0/);
  assert.match(nsh, /IfFileExists "\$PLUGINSDIR\\octop-extract\.pid"/);
  assert.match(nsh, /IfFileExists "\$PLUGINSDIR\\octop-compile\.pid"/);
  assert.match(nsh, /OCTOP_PROBE_ERROR_LIMIT/);
  assert.match(nsh, /OCTOP_EXTRACT_FINISH_GRACE_SECONDS/);
  assert.match(nsh, /Push "\$PLUGINSDIR\\octop-tar\.pid"\s+Push \$0\s+Call octopStopByPidFile/);
  assert.match(nsh, /Push "\$PLUGINSDIR\\octop-extract\.pid"\s+Push \$0\s+Call octopStopByPidFile/);
  assert.match(nsh, /Push "\$PLUGINSDIR\\octop-pyc\.pid"\s+Push \$0\s+Call octopStopByPidFile/);
  assert.match(nsh, /Push "\$PLUGINSDIR\\octop-compile\.pid"\s+Push \$0\s+Call octopStopByPidFile/);
  assert.match(nsh, /!ifndef BUILD_UNINSTALLER[\s\S]*?Var OctopFailReason[\s\S]*?!endif/);
});

test("64-bit PowerShell launchers and tar path never depend on WOW64 Sysnative", () => {
  assert.match(
    nsh,
    /System::Call 'Kernel32::SetEnvironmentVariable\(t "OCTOP_PS", t "\$WINDIR\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe"\)'/,
  );
  assert.doesNotMatch(nsh, /SetEnvironmentVariable\(t "OCTOP_PS", t "\$0"\)/);
  const psHomeMatches = nsh.match(/Join-Path \$\$PSHOME 'powershell\.exe'/g) ?? [];
  assert.equal(psHomeMatches.length, 2, "both extract and compile launchers should resolve powershell.exe from $PSHOME");
  assert.doesNotMatch(nsh, /Start-Process -FilePath \$\$env:OCTOP_PS/);

  assert.match(nsh, /octop_rt_tar_native:[\s\S]*?StrCpy \$4 "\$WINDIR\\System32\\tar\.exe"/);
  const [extract] = scriptsFrom(nsh);
  assert.match(extract.body, /\\Sysnative\\.*\\System32\\/);
});
