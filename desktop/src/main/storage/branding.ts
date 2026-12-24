import { promises as fs } from "node:fs";
import { join } from "node:path";

export interface StartupBranding {
  revision: string;
  showVersion: boolean;
  mark?: string;
  light?: string;
  dark?: string;
}

const defaults: StartupBranding = { revision: "", showVersion: true };
const name = "startup-branding.json";

function validPng(value: unknown): value is string {
  return typeof value === "string" && value.length < 720000 &&
    /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(value);
}

/** The sidecar is not running when the first window opens. Only use cached
 * PNGs, never renderer-supplied paths, markup or arbitrary remote URLs. */
export async function loadStartupBranding(home: string): Promise<StartupBranding> {
  try {
    const file = join(home, name);
    if ((await fs.stat(file)).size > 1800000) return defaults;
    const data: StartupBranding = JSON.parse(await fs.readFile(file, "utf8"));
    if (!/^(?:[a-f0-9]{20})?$/.test(data.revision) || typeof data.showVersion !== "boolean") return defaults;
    if (data.revision && ![data.mark, data.light, data.dark].some(validPng)) return defaults;
    if (data.mark !== undefined && !validPng(data.mark)) return defaults;
    return {
      revision: data.revision, showVersion: data.showVersion,
      mark: validPng(data.mark) ? data.mark : undefined,
      light: validPng(data.light) ? data.light : undefined,
      dark: validPng(data.dark) ? data.dark : undefined,
    };
  } catch {
    return defaults;
  }
}

/** Only the main process reads successful sidecar responses. Refresh the
 * per-home snapshot atomically, without granting the renderer filesystem IPC. */
export async function syncStartupBranding(
  home: string,
  response: Response,
  fetchSlot: (slot: string) => Promise<Response>,
): Promise<StartupBranding> {
  const view = await response.json() as { revision: string; show_version: boolean; mark: boolean; light: boolean; dark: boolean; use_mark: boolean };
  if (!/^(?:[a-f0-9]{20})?$/.test(view.revision) || typeof view.show_version !== "boolean") {
    throw new Error("Invalid branding response");
  }
  const file = join(home, name);
  if (!view.revision && view.show_version) {
    await fs.rm(file, { force: true });
    return defaults;
  }
  const previous = await loadStartupBranding(home);
  if (previous.revision === view.revision && previous.showVersion === view.show_version) return previous;
  const next: StartupBranding = { revision: view.revision, showVersion: view.show_version };
  if (view.revision) {
    for (const slot of ["mark", "light", "dark"] as const) {
      if (!view[slot]) continue;
      const image = await fetchSlot(slot);
      if (!image.ok || image.headers.get("content-type") !== "image/png") throw new Error("Missing logo");
      const url = "data:image/png;base64," + Buffer.from(await image.arrayBuffer()).toString("base64");
      if (!validPng(url)) throw new Error("Invalid logo");
      next[slot] = url;
    }
    if (view.use_mark && next.mark) {
      next.light ??= next.mark;
      next.dark ??= next.mark;
    }
  }
  await fs.writeFile(file + ".tmp", JSON.stringify(next), { mode: 0o600 });
  await fs.rename(file + ".tmp", file);
  return next;
}
