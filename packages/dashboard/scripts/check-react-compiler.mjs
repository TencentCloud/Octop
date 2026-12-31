// Ratchet: counts functions React Compiler skips (bailouts) per file and fails
// if any file gets worse than the committed baseline.
//   node scripts/check-react-compiler.mjs           # check
//   node scripts/check-react-compiler.mjs --update  # rewrite baseline (reviewed change only)
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { transformAsync } from "@babel/core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = join(root, "react-compiler-bailout-baseline.json");
const update = process.argv.includes("--update");

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (
      /\.(ts|tsx)$/.test(e.name) &&
      !/\.(test|spec|d)\.tsx?$/.test(e.name)
    )
      yield p;
  }
}

const current = {};
let totalOk = 0;
for (const file of walk(join(root, "src"))) {
  const code = readFileSync(file, "utf8");
  if (!/\buse[A-Z]|<[A-Za-z]/.test(code)) continue;
  const failed = new Set(); // one function can emit several error events
  let ok = 0;
  await transformAsync(code, {
    filename: file,
    configFile: false,
    babelrc: false,
    presets: [
      [
        "@babel/preset-typescript",
        { isTSX: file.endsWith("x"), allExtensions: true },
      ],
    ],
    plugins: [
      [
        "babel-plugin-react-compiler",
        {
          target: "19",
          logger: {
            logEvent(_f, ev) {
              if (ev.kind === "CompileSuccess") ok++;
              else if (ev.kind === "CompileError" || ev.kind === "CompileSkip")
                failed.add(ev.fnLoc?.start?.index ?? `${failed.size}`);
            },
          },
        },
      ],
    ],
  });
  totalOk += ok;
  if (failed.size) current[relative(root, file)] = failed.size;
}

if (update || !existsSync(baselinePath)) {
  writeFileSync(baselinePath, JSON.stringify(current, null, 2) + "\n");
  console.log(
    `Baseline written: ${Object.keys(current).length} files with bailouts, ${totalOk} functions compiled.`,
  );
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
const worse = Object.entries(current).filter(
  ([f, n]) => n > (baseline[f] ?? 0),
);
if (worse.length) {
  console.error(
    "React Compiler bailouts increased (fix the code, don't raise the baseline):",
  );
  for (const [f, n] of worse)
    console.error(`  ${f}: ${baseline[f] ?? 0} -> ${n}`);
  process.exit(1);
}
const total = Object.values(current).reduce((a, b) => a + b, 0);
console.log(
  `OK: ${totalOk} functions compiled, ${total} bailouts in ${Object.keys(current).length} files (baseline respected).`,
);
