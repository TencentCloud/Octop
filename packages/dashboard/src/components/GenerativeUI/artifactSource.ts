import DOMPurify from "dompurify";
import { z } from "zod";
import { maxSource } from "./surface";

export const artifact = z.object({
  title: z.string().trim().min(1).max(120),
  html: z.string().trim().min(1).max(maxSource),
});

export function previewDocument(
  html: string,
  active: boolean,
  emptyHint?: string,
): string {
  // Parse into inert template contents. Strip elements that could navigate the
  // frame before inserting any of the supplied markup into the preview.
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content
    .querySelectorAll("meta,base,link,iframe,frame,object,embed,template")
    .forEach((el) => el.remove());
  template.content.querySelectorAll("a,area").forEach((el) => {
    el.removeAttribute("href");
    el.removeAttribute("xlink:href");
    el.removeAttribute("ping");
  });
  let body = active
    ? template.innerHTML
    : DOMPurify.sanitize(template.innerHTML, {
        FORCE_BODY: true,
        USE_PROFILES: { html: true, svg: true, svgFilters: true },
        FORBID_TAGS: ["form", "foreignObject", "animate", "set"],
        FORBID_ATTR: ["href", "xlink:href", "srcset", "action", "formaction"],
      });
  if (!active && emptyHint) {
    template.innerHTML = body;
    template.content
      .querySelectorAll("style,title")
      .forEach((el) => el.remove());
    if (
      !template.content.textContent?.trim() &&
      !template.content.querySelector("img,svg,video,input,select,textarea")
    ) {
      const hint = document.createElement("p");
      hint.textContent = emptyHint;
      body = hint.outerHTML;
    }
  }
  const policy = [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "connect-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "img-src data: blob:",
    "media-src data: blob:",
    "font-src data:",
    "style-src 'unsafe-inline'",
    active ? "script-src 'unsafe-inline'" : "script-src 'none'",
  ].join("; ");
  return (
    '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    "<style>html{font:15px/1.5 system-ui;color-scheme:light dark;color:CanvasText;background:Canvas;overflow-wrap:break-word}body{margin:clamp(10px,3vw,18px)}img,svg,video,canvas,input,select,textarea{max-width:100%;box-sizing:border-box}pre,table{overflow:auto}</style></head><body>" +
    body +
    "</body></html>"
  );
}

const revisions = z.object({
  original: z.string(),
  versions: z.array(z.string().max(maxSource)).max(10),
});
export function readRevisions(key: string | null, original: string): string[] {
  if (key)
    try {
      const saved = revisions.parse(
        JSON.parse(localStorage.getItem(key) ?? "null"),
      );
      if (saved.original === original) return [original, ...saved.versions];
    } catch {
      /* Corrupt or unavailable browser storage leaves the original intact. */
    }
  return [original];
}

export function saveRevision(key: string, history: string[], next: string) {
  const versions = [...history.slice(1), next].slice(-10);
  localStorage.setItem(key, JSON.stringify({ original: history[0], versions }));
  return [history[0], ...versions];
}

export function exportSource(title: string, html: string) {
  const link = document.createElement("a");
  link.download = title.replace(/[^\p{L}\p{N} _-]+/gu, "_") + ".html";
  const url = URL.createObjectURL(
    new Blob([html], { type: "text/html;charset=utf-8" }),
  );
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
