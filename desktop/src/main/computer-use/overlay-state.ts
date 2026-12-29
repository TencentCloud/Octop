/**
 * Computer use takeover overlay — the parts without Electron.
 *
 * The backend writes ``<OCTOP_HOME>/run/computer-use.json`` while an expert is
 * operating the desktop. The shell reads it, shows a glowing screen border and
 * a banner ("Octop is controlling your computer") with a Stop button, and
 * touches ``computer-use.stop`` when the user presses Stop.
 */

export const ACTIVITY_FILE = "computer-use.json";
export const STOP_FILE = "computer-use.stop";
/** The Stop link the banner navigates to; the main process intercepts it. */
// A reserved .invalid host: never resolves, and http(s) navigations always reach will-navigate.
export const STOP_URL = "https://computer-use.octop.invalid/stop";
/** A state older than this is left over from a crashed turn. */
export const STALE_AFTER_MS = 3 * 60_000;
/** Keep the overlay a moment after a turn ends so it does not flicker between turns. */
export const HIDE_DELAY_MS = 1_200;

export interface TakeoverState {
  active: boolean;
  agent: string;
  action: string;
  /** The Octop user's language; the overlay speaks it, not the OS language. */
  locale: string;
  updatedAt: number;
}

export function parseTakeoverState(raw: string): TakeoverState | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;
  const updated = Number(record.updated_at);
  return {
    active: record.active === true,
    agent: typeof record.agent === "string" ? record.agent : "",
    action: typeof record.action === "string" ? record.action : "",
    locale: typeof record.locale === "string" ? record.locale : "",
    updatedAt: Number.isFinite(updated) ? updated * 1000 : 0,
  };
}

export function isTakeoverLive(state: TakeoverState | null, now: number): boolean {
  return Boolean(state?.active) && now - (state?.updatedAt ?? 0) < STALE_AFTER_MS;
}

export interface OverlayCopy {
  title: string;
  stop: string;
  stopping: string;
  working: string;
}

export function overlayCopy(locale: string, product: string): OverlayCopy {
  if (locale.toLowerCase().startsWith("zh")) {
    return {
      title: `${product} 正在接管你的电脑`,
      stop: "停止",
      stopping: "正在停止…",
      working: "正在操作…",
    };
  }
  return {
    title: `${product} is controlling your computer`,
    stop: "Stop",
    stopping: "Stopping…",
    working: "Working…",
  };
}

export function subtitle(state: TakeoverState | null, copy: OverlayCopy): string {
  const parts = [state?.agent, state?.action || copy.working].filter(Boolean);
  return parts.join(" · ");
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

const PAGE_HEAD =
  '<!doctype html><html><head><meta charset="utf-8">' +
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\">";

/** Full-screen, click-through glow around the display edges. */
export function borderPage(): string {
  return `${PAGE_HEAD}<style>
html,body{margin:0;height:100%;overflow:hidden;background:transparent}
.glow{position:fixed;inset:0;border-radius:14px;pointer-events:none;
  box-shadow:inset 0 0 0 3px rgba(255,92,64,.95),inset 0 0 28px 6px rgba(255,92,64,.55),inset 0 0 90px 18px rgba(255,150,60,.22);
  animation:in .45s ease-out both,breathe 2.6s ease-in-out .45s infinite}
@keyframes in{from{opacity:0;transform:scale(1.015)}to{opacity:1;transform:none}}
@keyframes breathe{50%{box-shadow:inset 0 0 0 3px rgba(255,120,64,.75),inset 0 0 40px 10px rgba(255,92,64,.38),inset 0 0 130px 28px rgba(255,150,60,.14)}}
body.out .glow{animation:out .3s ease-in both}
@keyframes out{to{opacity:0}}
@media (prefers-reduced-motion:reduce){.glow{animation:none}}
</style></head><body><div class="glow"></div></body></html>`;
}

/** The banner at the top of the main display, with the Stop button. */
export function bannerPage(copy: OverlayCopy, sub: string): string {
  return `${PAGE_HEAD}<style>
html,body{margin:0;height:100%;overflow:hidden;background:transparent;
  font:13px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  -webkit-user-select:none;user-select:none;cursor:default}
.bar{position:absolute;left:28px;right:28px;top:10px;bottom:30px;display:flex;align-items:center;gap:12px;
  padding:0 8px 0 16px;border-radius:999px;color:#fff;background:rgba(24,24,28,.88);
  box-shadow:0 0 0 1px rgba(255,255,255,.08),0 8px 18px rgba(0,0,0,.28),0 0 14px rgba(255,92,64,.32);
  -webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);
  animation:drop .5s cubic-bezier(.2,.9,.3,1.2) both}
@keyframes drop{from{opacity:0;transform:translateY(-18px) scale(.96)}to{opacity:1;transform:none}}
.dot{position:relative;width:10px;height:10px;flex:none;border-radius:50%;background:#ff5c40}
.dot:after{content:"";position:absolute;inset:-5px;border-radius:50%;border:2px solid rgba(255,92,64,.6);animation:ping 1.6s ease-out infinite}
@keyframes ping{from{transform:scale(.5);opacity:1}to{transform:scale(1.6);opacity:0}}
.text{flex:1;min-width:0}
.title{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sub{margin-top:1px;font-size:12px;color:rgba(255,255,255,.66);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:opacity .2s}
.sub.swap{opacity:0}
a.stop{flex:none;padding:7px 16px;border-radius:999px;background:#ff5c40;color:#fff;font-weight:600;text-decoration:none;
  transition:background .15s,transform .1s}
a.stop:hover{background:#ff7259}
a.stop:active{transform:scale(.96)}
body.stopping a.stop{background:rgba(255,255,255,.16);pointer-events:none}
body.out .bar{animation:lift .28s ease-in both}
@keyframes lift{to{opacity:0;transform:translateY(-14px) scale(.97)}}
@media (prefers-reduced-motion:reduce){.bar,.dot:after{animation:none}}
</style></head><body>
<div class="bar" role="status" aria-live="polite">
  <span class="dot"></span>
  <div class="text"><div class="title">${escapeHtml(copy.title)}</div><div class="sub" id="sub">${escapeHtml(sub)}</div></div>
  <a class="stop" id="stop" href="${STOP_URL}">${escapeHtml(copy.stop)}</a>
</div></body></html>`;
}

/** Script run in the banner to change the subtitle with a short crossfade. */
export function updateSubtitleScript(sub: string): string {
  const value = JSON.stringify(sub);
  return `(() => { const el = document.getElementById("sub"); if (!el || el.textContent === ${value}) return;
el.classList.add("swap"); setTimeout(() => { el.textContent = ${value}; el.classList.remove("swap"); }, 160); })()`;
}

export function stoppingScript(label: string): string {
  return `(() => { document.body.classList.add("stopping"); const b = document.getElementById("stop"); if (b) b.textContent = ${JSON.stringify(label)}; })()`;
}

export const FADE_OUT_SCRIPT = `document.body.classList.add("out")`;
export const FADE_OUT_MS = 300;

/**
 * Banner window geometry: centered near the top of the work area. The window
 * is larger than the pill by the transparent margin its shadow fades out in.
 */
export function bannerBounds(workArea: { x: number; y: number; width: number }): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const pill = Math.min(520, Math.max(360, Math.round(workArea.width * 0.36)));
  const width = pill + 56;
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: workArea.y + 2,
    width,
    height: 96,
  };
}
