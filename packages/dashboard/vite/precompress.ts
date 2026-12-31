import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import type { Plugin } from "vite";

const gzipAsync = promisify(gzip);
const brotliAsync = promisify(brotliCompress);

const COMPRESSIBLE = new Set([".js", ".mjs", ".css", ".html", ".svg", ".json"]);

// Skip tiny files: the extra stat on each request costs more than the bytes.
const MIN_BYTES = 1024;

// Quality 6 is close to the default 11 on minified JS and much faster.
// `make all` builds the dashboard on every commit.
const BROTLI_QUALITY = 6;
const GZIP_LEVEL = 6;
const POOL = 4;

function walk(dir: string, out: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
}

async function writeIfSmaller(
  file: string,
  body: Buffer,
  suffix: string,
): Promise<number> {
  if (body.length >= fs.statSync(file).size) return 0;
  await fs.promises.writeFile(file + suffix, body);
  return fs.statSync(file).size - body.length;
}

async function compressFile(file: string): Promise<number> {
  const ext = path.extname(file).toLowerCase();
  if (!COMPRESSIBLE.has(ext)) return 0;
  const size = fs.statSync(file).size;
  if (size < MIN_BYTES) return 0;
  const raw = await fs.promises.readFile(file);
  const [gz, br] = await Promise.all([
    gzipAsync(raw, { level: GZIP_LEVEL }),
    brotliAsync(raw, {
      params: {
        [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
        [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
      },
    }),
  ]);
  await writeIfSmaller(file, gz, ".gz");
  // Browsers prefer brotli. Report that saving; gzip is the fallback copy.
  return writeIfSmaller(file, br, ".br");
}

async function runPool(files: string[]): Promise<number> {
  let cursor = 0;
  async function worker(): Promise<number> {
    let saved = 0;
    for (;;) {
      const current = cursor;
      cursor += 1;
      if (current >= files.length) return saved;
      saved += await compressFile(files[current]);
    }
  }
  const workers = Math.min(POOL, Math.max(files.length, 1));
  if (files.length === 0) return 0;
  const parts = await Promise.all(
    Array.from({ length: workers }, () => worker()),
  );
  return parts.reduce((sum, part) => sum + part, 0);
}

/**
 * Write ``.br`` and ``.gz`` next to emitted text assets.
 *
 * The Python server picks one from ``Accept-Encoding`` and does not compress
 * on the request path. ``BUILD_FAST=1`` skips this step.
 */
export function precompressAssets(): Plugin {
  let outDir = "";
  return {
    name: "octop-precompress-assets",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    async closeBundle() {
      if (process.env.BUILD_FAST === "1") return;
      if (!outDir || !fs.existsSync(outDir)) return;
      const files: string[] = [];
      walk(outDir, files);
      const saved = await runPool(files);
      const kib = Math.round(saved / 1024);
      console.log(
        `[precompress] brotli siblings are ${kib} KiB smaller than the plain files`,
      );
    },
  };
}
