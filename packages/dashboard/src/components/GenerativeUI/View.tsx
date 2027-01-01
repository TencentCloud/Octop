import { useContext, useEffect, useRef } from "react";
import { GenerativeContext, OpenWorkspace } from "./Context";
import { useTranslation } from "react-i18next";
import { Artifact, Preview } from "./Artifact";
import { artifact } from "./artifactSource";
import { snapshot, surfaceHeading } from "./surface";
import { resolveRevision } from "./revisions";
import { SurfaceView } from "./SurfaceView";

export default function View({
  kind,
  data,
  partial = false,
  identity,
  fallback,
  messageId,
  streaming,
}: {
  kind: "artifact" | "a2ui";
  data: unknown;
  partial?: boolean;
  identity: string;
  fallback?: string;
  messageId?: string;
  streaming?: boolean;
}) {
  const { t } = useTranslation();
  const host = useContext(GenerativeContext);
  const open = useContext(OpenWorkspace);
  const resolved =
    kind === "a2ui"
      ? readSurface(data, partial, host?.messages, messageId)
      : undefined;
  const broken =
    kind === "a2ui"
      ? !resolved || resolved.surface?.degraded
      : !artifact.safeParse(data).success;
  const watched = useRef(false);
  const repair = t("genui.repairRequest");
  useEffect(() => {
    if (streaming) {
      watched.current = true;
      return;
    }
    if (!watched.current || !messageId || !host?.review || !host.messages)
      return;
    watched.current = false;
    if (!broken || partial || host.messages.at(-1)?.id !== messageId) return;
    const last = host.messages.findLast((m) => m.role === "user");
    if (!last || last.content === repair) return;
    const key = JSON.stringify([
      "octop.repair",
      host.agentId,
      host.threadId,
      last.id,
    ]);
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      return;
    }
    host.review(repair);
  }, [streaming, messageId, host, partial, broken, repair]);
  const waiting = (
    <div
      role="status"
      className="my-3 rounded-xl border p-4 text-muted-foreground"
    >
      {t("genui.building")}
      <div
        aria-hidden
        className="mt-3 h-2 w-2/3 motion-safe:animate-pulse rounded bg-muted"
      />
    </div>
  );
  const invalid = (
    <div className="my-3 rounded-xl border p-3 text-sm text-muted-foreground">
      {fallback || t("genui.unsupported")}
      {host?.review && (
        <button
          type="button"
          className="ml-2 font-medium text-primary"
          onClick={() => host.review?.(t("genui.repairRequest"))}
        >
          {t("genui.repair")}
        </button>
      )}
    </div>
  );
  if (kind === "artifact") {
    if (partial) {
      const pending = artifact.safeParse(data);
      if (!pending.success) return waiting;
      const { html, title } = pending.data;
      // Freeze the first complete main section while the script streams.
      // Preview still sanitizes this prefix and the iframe has no permissions.
      const end = /<\/main\s*>/i.exec(html);
      if (!end) return waiting;
      const first = html.slice(0, end.index + end[0].length);
      if (!/<main[\s>]/i.test(first) || /<script[\s>]/i.test(first))
        return waiting;
      return (
        <section className="my-3 overflow-hidden rounded-xl border bg-background">
          <div
            role="status"
            className="flex items-center gap-2 border-b px-3 py-2 text-sm"
          >
            <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
            <span className="text-xs text-muted-foreground">
              {t("genui.building")}
            </span>
          </div>
          <div inert>
            <Preview html={first} title={title} large={false} active={false} />
          </div>
        </section>
      );
    }
    const result = artifact.safeParse(data);
    return result.success ? (
      <Artifact identity={identity} {...result.data} />
    ) : (
      invalid
    );
  }
  const surface = resolved?.surface;
  if (surface === undefined) return partial ? waiting : invalid;
  if (!surface || !surface.nodes.has("root")) return partial ? waiting : null;
  if (resolved?.patch && open && !surface.degraded)
    return (
      <button
        type="button"
        className="my-2 flex w-full items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm hover:bg-muted"
        onClick={() =>
          open({
            title: surfaceHeading(surface) || surface.id,
            source: snapshot(surface, surface.model),
            kind: "a2ui",
          })
        }
      >
        <span className="truncate font-medium">
          {surfaceHeading(surface) || surface.id}
        </span>
        <span className="shrink-0 text-primary">{t("genui.showUpdate")} →</span>
      </button>
    );
  return (
    <>
      {!!resolved?.patches && (
        <div role="status" className="mt-3 text-xs text-muted-foreground">
          {t("genui.updated")}
        </div>
      )}
      <SurfaceView
        key={partial ? "partial" : JSON.stringify([messageId, data])}
        surface={surface}
        partial={partial}
      />
    </>
  );
}

function readSurface(...args: Parameters<typeof resolveRevision>) {
  try {
    return resolveRevision(...args);
  } catch {
    return undefined;
  }
}
