import { InlineWidget } from "../../../components/InlineWidget/InlineWidget";
import type { ToolRenderProps } from "../types";

interface WidgetData {
  kind?: "svg" | "html";
  title?: string;
  code?: string;
}

export function InlineWidgetRenderer({ data, status, textFallback }: ToolRenderProps) {
  if (!data || typeof data !== "object") {
    return <div role="alert">{textFallback || "Invalid widget output."}</div>;
  }
  return <InlineWidget data={data as WidgetData} status={status} />;
}
