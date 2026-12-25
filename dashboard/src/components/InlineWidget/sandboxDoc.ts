export type WidgetKind = "svg" | "html";

const CSP = [
  "default-src 'none'",
  "img-src data: blob:",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline'",
  "font-src data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

function escapeScriptEnd(code: string): string {
  return code.replace(/<\/script/gi, "<\\/script");
}

export function buildWidgetDocument(
  code: string,
  kind: WidgetKind,
  instance: string,
): string {
  const body =
    kind === "svg" ? '<div class="widget-svg">' + code + "</div>" : code;
  const bridge =
    "<script>(function () {" +
    "var id = " +
    JSON.stringify(instance) +
    ";" +
    "function report() { var root = document.documentElement; var body = document.body;" +
    "var height = Math.max(root ? root.scrollHeight : 0, body ? body.scrollHeight : 0," +
    "root ? root.getBoundingClientRect().height : 0, body ? body.getBoundingClientRect().height : 0);" +
    "height = Math.max(80, Math.min(height, 2000));" +
    "parent.postMessage({ channel: 'octop-inline-widget', id: id, type: 'resize', detail: { height: height } }, '*'); }" +
    "addEventListener('load', report);" +
    "if (typeof ResizeObserver !== 'undefined') { var observer = new ResizeObserver(report);" +
    "observer.observe(document.documentElement); if (document.body) observer.observe(document.body); }" +
    "setTimeout(report, 50); setTimeout(report, 200); })();</script>";
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="referrer" content="no-referrer">' +
    '<meta http-equiv="Content-Security-Policy" content="' +
    CSP +
    '">' +
    "<style>html,body{margin:0;padding:0;background:#fff;color:#171717;font-family:system-ui,sans-serif}" +
    "body{padding:12px;overflow-x:hidden}.widget-svg{display:flex;justify-content:center}" +
    "svg,img,canvas{max-width:100%;height:auto}</style></head><body>" +
    escapeScriptEnd(body) +
    bridge +
    "</body></html>"
  );
}
