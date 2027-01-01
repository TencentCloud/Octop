import { lazy, Suspense, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Markdown from "@/components/Markdown/LazyMarkdown";
import type { MarkdownProps } from "@/components/Markdown";
import type { ToolRenderProps } from "@/plugins/toolRenderers/types";
import { splitViews } from "./blocks";

const View = lazy(() => import("./View"));
const FormReply = lazy(() => import("./FormSummary"));

export type FormReceipt = { card: ReactNode; text: string };
export type UserContentProps = {
  id: string;
  content: string;
  children: (receipt?: FormReceipt) => ReactNode;
};

export function UserContent(props: UserContentProps) {
  const { content, children } = props;
  if (
    !content.startsWith('{"version":"1.0","action":') ||
    content.length > 16000
  )
    return children();
  return (
    <Suspense fallback={null}>
      <FormReply {...props} />
    </Suspense>
  );
}
function Waiting() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="my-3 rounded-xl border bg-muted/40 p-4 text-sm text-muted-foreground"
    >
      {t("genui.building")}
    </div>
  );
}

export function AssistantContent(props: MarkdownProps) {
  if (!/octop-artifact|a2ui/i.test(props.content))
    return <Markdown {...props} />;
  // Keep a truncated, explicitly labelled view out of the Markdown renderer.
  // Only the chat renderer does this. The library must never accept partial edits.
  const blocks = splitViews(props.content, true);
  return (
    <>
      {blocks.map((b, i) => {
        if (b.kind === "markdown")
          return (
            <Markdown
              key={i}
              {...props}
              content={b.source}
              isStreaming={props.isStreaming && i === blocks.length - 1}
            />
          );
        return (
          <Suspense key={i} fallback={<Waiting />}>
            <View
              kind={b.kind}
              messageId={props.streamId}
              streaming={props.isStreaming}
              data={
                b.partial && !props.isStreaming
                  ? undefined
                  : b.kind === "artifact"
                    ? { title: b.title || "HTML", html: b.source }
                    : b.source
              }
              partial={!!b.partial && !!props.isStreaming}
              identity={
                "answer:" +
                blocks.slice(0, i).filter((block) => block.kind === "artifact")
                  .length
              }
            />
          </Suspense>
        );
      })}
    </>
  );
}

export function GeneratedTool({
  kind,
  data,
  textFallback,
  callId,
  status,
}: { kind: "artifact" | "a2ui" } & ToolRenderProps) {
  if (status !== "done") return <span>{textFallback}</span>;
  return (
    <Suspense fallback={<Waiting />}>
      <View
        data={data}
        kind={kind}
        identity={callId ? "tool:" + callId : ""}
        fallback={textFallback}
      />
    </Suspense>
  );
}
export function ArtifactTool(props: ToolRenderProps) {
  return <GeneratedTool kind="artifact" {...props} />;
}
export function SurfaceTool(props: ToolRenderProps) {
  return <GeneratedTool kind="a2ui" {...props} />;
}
