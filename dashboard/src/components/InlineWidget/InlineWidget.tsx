import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ToolRenderStatus } from "../../plugins/toolRenderers/types";
import { buildWidgetDocument } from "./sandboxDoc";

interface WidgetPayload {
  kind?: "svg" | "html";
  title?: string;
  code?: string;
}

export function InlineWidget({
  data,
  status,
}: {
  data: unknown;
  status: ToolRenderStatus;
}) {
  const { t } = useTranslation();
  const frame = useRef<HTMLIFrameElement>(null);
  const reactId = useId();
  const instance = "widget-" + reactId.replace(/[^a-zA-Z0-9_-]/g, "");
  // Keep a useful fallback while the sandbox reports its final layout height.
  const [height, setHeight] = useState(640);
  const payload =
    data && typeof data === "object" ? (data as WidgetPayload) : {};
  const kind = payload.kind === "svg" ? "svg" : "html";
  const code = typeof payload.code === "string" ? payload.code : "";
  const document = useMemo(
    () => buildWidgetDocument(code, kind, instance),
    [code, kind, instance],
  );

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (!event.data || typeof event.data !== "object") return;
      const message = event.data as Record<string, unknown>;
      const detail =
        message.detail && typeof message.detail === "object"
          ? (message.detail as Record<string, unknown>)
          : undefined;
      const reportedHeight = detail?.height ?? message.height;
      if (
        message.channel !== "octop-inline-widget" ||
        message.id !== instance ||
        typeof reportedHeight !== "number" ||
        !Number.isFinite(reportedHeight)
      )
        return;
      setHeight(Math.max(80, Math.min(2000, Math.ceil(reportedHeight))));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [instance]);

  if (status === "running") {
    return (
      <div role="status" style={{ padding: 24 }}>
        {t("chat.inlineWidget.rendering")}
      </div>
    );
  }
  if (!code) return <div role="alert">{t("chat.inlineWidget.empty")}</div>;
  return (
    <section
      style={{
        border: "1px solid #e5e7eb",
        borderRadius: 8,
        overflow: "hidden",
      }}
    >
      <div style={{ padding: "8px 12px", fontWeight: 600 }}>
        {payload.title || t("chat.inlineWidget.title")}
      </div>
      <div style={{ position: "relative", width: "100%", height, overflow: "hidden" }}>
        <iframe
          ref={frame}
          title={payload.title || t("chat.inlineWidget.ariaLabel")}
          srcDoc={document}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          style={{ width: "100%", height: "100%", border: 0, display: "block" }}
        />
      </div>
    </section>
  );
}
