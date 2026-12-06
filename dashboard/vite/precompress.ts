import fs from "node:fs";
import path from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import type { Plugin } from "vite";

const COMPRESSIBLE_RE = /\.(js|mjs|css|html|svg|json|xml|txt|wasm)$/i;
const MIN_COMPRESS_BYTES = 1024;
const MAX_COMPRESSED_RATIO = 0.95;

export interface PrecompressOptions {
  disabled?: boolean;
}

function collectFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Emit ``.br`` and ``.gz`` sidecars for built static assets so the Python
 * backend can serve precompressed bytes without runtime CPU overhead.
 */
export function precompress(options: PrecompressOptions = {}): Plugin {
  let outDir = "";

  return {
    name: "octop-precompress",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      if (options.disabled || !outDir || !fs.existsSync(outDir)) return;

      for (const file of collectFiles(outDir)) {
        if (file.endsWith(".br") || file.endsWith(".gz")) continue;
        if (!COMPRESSIBLE_RE.test(file)) continue;

        const raw = fs.readFileSync(file);
        if (raw.length < MIN_COMPRESS_BYTES) continue;

        const maxBytes = Math.floor(raw.length * MAX_COMPRESSED_RATIO);
        const br = brotliCompressSync(raw, {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: 6,
            [constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
          },
        });
        if (br.length < maxBytes) {
          fs.writeFileSync(`${file}.br`, br);
        }

        const gz = gzipSync(raw, { level: 9 });
        if (gz.length < maxBytes) {
          fs.writeFileSync(`${file}.gz`, gz);
        }
      }
    },
  };
}
