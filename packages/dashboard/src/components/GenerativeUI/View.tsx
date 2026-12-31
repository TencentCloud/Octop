import { useContext } from "react";
import { GenerativeContext } from "./Context";
import { useTranslation } from "react-i18next";
import { Artifact, Preview } from "./Artifact";
import { artifact } from "./artifactSource";
import { decodeSurface } from "./surface";
import { SurfaceView } from "./SurfaceView";

export default function View({
  kind,
  data,
  partial = false,
  identity,
  fallback,
}: {
  kind: "artifact" | "a2ui";
  data: unknown;
  partial?: boolean;
  identity: string;
  fallback?: string;
}) {
  const { t } = useTranslation();
  const host = useContext(GenerativeContext);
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
  const surface = readSurface(data, partial);
  if (surface === undefined) return partial ? waiting : invalid;
  if (!surface || !surface.nodes.has("root")) return partial ? waiting : null;
  return (
    <SurfaceView
      key={partial ? "partial" : JSON.stringify(data)}
      surface={surface}
      partial={partial}
    />
  );
}

function readSurface(data: unknown, partial: boolean) {
  try {
    return decodeSurface(data, partial, true);
  } catch {
    return undefined;
  }
}
