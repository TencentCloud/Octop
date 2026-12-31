import { useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@octop/ui";
import { Maximize2, Minimize2, X, Download } from "lucide-react";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { queryKeys } from "@/query/queryKeys";
import { library, type SavedArtifact } from "@/api/modules/uiArtifacts";
import { GenerativeContext, type Draft } from "./Context";
import { Preview } from "./Artifact";
import { exportSource } from "./artifactSource";
import { decodeSurface, maxSource } from "./surface";
import { SurfaceView } from "./SurfaceView";
import { splitViews } from "./blocks";
import { confirmDiscard } from "./confirmDiscard";
import type { Message } from "./Workspace";

type Props = {
  id?: string;
  draft?: Draft;
  full: boolean;
  maximize: (full: boolean) => void;
  close: () => void;
  mark: (dirty: boolean) => void;
  remember: (id: string) => void;
  messages?: Message[];
  streaming?: boolean;
};
export default function Panel(props: Props) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const query = useQuery({
    queryKey: queryKeys.artifacts.detail(user?.id, props.id),
    queryFn: () => library.get(props.id!),
    enabled: !!props.id,
    retry: false,
    refetchOnWindowFocus: false,
  });
  // The editor takes its initial draft once. Wait for a stale entry to refresh
  // on reopen, but never replace a draft during a background refresh.
  if (
    !props.draft &&
    (!query.data || (query.isFetching && !query.isFetchedAfterMount))
  )
    return (
      <div role="status" className="p-4">
        {t(query.isError ? "genui.loadError" : "genui.building")}
        <Button variant="ghost" onClick={props.close}>
          {t("genui.close")}
        </Button>
      </div>
    );
  return <Editor key={user?.id} {...props} initial={query.data} />;
}

function surfaceFor(draft: Draft) {
  if (draft.kind === "artifact") return null;
  try {
    return decodeSurface(draft.source, false, true);
  } catch {
    return null;
  }
}
function readable(value: string, kind: Draft["kind"]) {
  if (kind === "artifact") return value;
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}

function Editor({
  initial,
  draft,
  full,
  maximize,
  close,
  mark,
  remember,
  messages,
  streaming,
}: Props & { initial?: SavedArtifact }) {
  const { t } = useTranslation();
  const host = useContext(GenerativeContext);
  const user = useCurrentUser();
  const queryClient = useQueryClient();
  const [saved, update] = useState(initial);
  const [base, setBase] = useState<Draft>(
    () =>
      draft ?? {
        title: initial!.title,
        kind: initial!.kind,
        source: initial!.versions.at(-1)!,
      },
  );
  const [title, rename] = useState(base.title);
  const [source, edit] = useState(base.source);
  const [form, fill] = useState<string>();
  const [mode, show] = useState<"preview" | "source" | "compare">("preview");
  const [run, activate] = useState(false);
  const [instruction, ask] = useState("");
  const [request, setRequest] = useState<string>();
  const [before, track] = useState<string[]>();
  const dirty = title !== base.title || (form ?? source) !== base.source;
  const current = form ?? source;
  const surface = surfaceFor({ title, kind: base.kind, source });
  const valid =
    title.trim() &&
    current.trim() &&
    current.length <= maxSource &&
    (base.kind === "artifact" || (surface && !surface.degraded));
  const versions = saved?.versions ?? [base.source];
  const agent = saved?.agent_id ?? host?.agentId;
  const thread = saved?.thread_id ?? host?.threadId;
  const response =
    before && !streaming
      ? messages?.find(
          (m) =>
            m.role === "assistant" &&
            !before.includes(m.id) &&
            m.content
              .toLowerCase()
              .includes(base.kind === "artifact" ? "octop-artifact" : "a2ui"),
        )
      : undefined;
  const proposed = response
    ? splitViews(response.content, false).find((b) => b.kind === base.kind)
        ?.source
    : undefined;
  const {
    mutate,
    isPending: busy,
    error,
  } = useMutation({
    mutationFn: ({
      copy,
      agentId,
      threadId,
    }: {
      copy: boolean;
      agentId: string;
      threadId: string;
    }) =>
      saved && !copy
        ? library.edit(saved, { source: current, title })
        : library.save({
            agent_id: agentId,
            thread_id: threadId,
            title: copy
              ? t("genui.copyName", { title: title.slice(0, 100) })
              : title,
            kind: base.kind,
            source: current,
          }),
    onSuccess: (result) => {
      queryClient.setQueryData(
        queryKeys.artifacts.detail(user?.id, result.artifact_id),
        result,
      );
      void queryClient.invalidateQueries({
        queryKey: queryKeys.artifacts.list(user?.id),
      });
    },
    onError: (_, { copy }) => {
      if (!saved || copy) return;
      void queryClient.invalidateQueries({
        queryKey: queryKeys.artifacts.detail(user?.id, saved.artifact_id),
        refetchType: "none",
      });
    },
  });
  useEffect(() => {
    mark(dirty || busy);
  }, [mark, dirty, busy]);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (
        !busy &&
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !document.querySelector('[role="dialog"][aria-modal="true"]') &&
        !e.isComposing
      ) {
        if (full) maximize(false);
        else close();
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [full, maximize, close, busy]);
  useEffect(() => {
    if (!dirty && !busy) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);
  function replace(value: string) {
    edit(value);
    fill(undefined);
    activate(false);
    setRequest(undefined);
  }
  function modeTo(next: typeof mode) {
    if (form) replace(form);
    activate(false);
    show(next);
  }
  function save(copy: boolean) {
    if (!thread || !agent || !valid || busy) return;
    mutate(
      { copy, agentId: agent, threadId: thread },
      {
        onSuccess: (result) => {
          update(result);
          remember(result.artifact_id);
          const value = result.versions.at(-1)!;
          setBase({ kind: result.kind, title: result.title, source: value });
          rename(result.title);
          replace(value);
          show("preview");
        },
      },
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col text-sm text-foreground">
      <div className="flex items-center gap-1 border-b p-2">
        <input
          className="min-w-0 flex-1 rounded border border-transparent bg-transparent p-2 font-semibold focus:border-border hover:bg-muted"
          aria-label={t("genui.title")}
          value={title}
          maxLength={120}
          disabled={busy}
          onChange={(e) => rename(e.target.value)}
        />
        {dirty && (
          <span
            title={t("genui.changed")}
            className="size-2 rounded-full bg-primary"
          />
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-label={t(full ? "genui.shrink" : "genui.full")}
          onClick={() => maximize(!full)}
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          aria-label={t("genui.close")}
          onClick={close}
        >
          <X />
        </Button>
      </div>
      <fieldset
        disabled={busy}
        className="m-0 flex min-h-0 min-w-0 flex-1 flex-col border-0 p-0"
      >
        <div className="flex flex-wrap items-center gap-1 border-b bg-muted/30 p-2">
          {(["preview", "source", "compare"] as const).map((tab) => (
            <Button
              key={tab}
              size="sm"
              variant={mode === tab ? "secondary" : "ghost"}
              aria-pressed={mode === tab}
              onClick={() => modeTo(tab)}
            >
              {t("genui." + tab)}
            </Button>
          ))}
          {versions.length > 1 && (
            <select
              className="max-w-32 rounded border bg-background p-1 text-xs"
              value={versions.lastIndexOf(current)}
              aria-label={t("genui.version")}
              onChange={(e) => {
                const selected = versions[Number(e.target.value)];
                confirmDiscard(dirty, t, () => {
                  replace(selected);
                  show("compare");
                });
              }}
            >
              <option disabled value="-1">
                {t("genui.changed")}
              </option>
              {versions.map((_, i) => (
                <option key={i} value={i}>
                  {i ? t("genui.revision", { number: i }) : t("genui.original")}
                </option>
              ))}
            </select>
          )}
          {dirty && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                rename(base.title);
                replace(base.source);
              }}
            >
              {t("genui.discard")}
            </Button>
          )}
          {base.kind === "artifact" && (
            <>
              {mode === "preview" && (
                <Button
                  className="ml-auto"
                  size="sm"
                  onClick={() => activate(!run)}
                  disabled={!source.trim()}
                >
                  {t(run ? "genui.stop" : "genui.run")}
                </Button>
              )}
              <Button
                size="sm"
                aria-label={t("genui.download")}
                variant="ghost"
                onClick={() => exportSource(title, current)}
              >
                <Download />
              </Button>
            </>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          {mode === "source" ? (
            <textarea
              aria-label={t("genui.source")}
              className="h-full min-h-48 w-full resize-none bg-background p-4 font-mono text-xs leading-5"
              value={source}
              spellCheck={false}
              maxLength={maxSource}
              onChange={(e) => replace(e.target.value)}
            />
          ) : mode === "compare" ? (
            <div className="grid grid-cols-2 divide-x">
              {[base.source, current].map((v, i) => (
                <div key={i} className="min-w-0">
                  <div className="sticky top-0 bg-muted p-2 font-medium">
                    {t(i ? "genui.draft" : "genui.latest")}
                  </div>
                  <pre className="p-3 text-xs whitespace-pre-wrap break-all">
                    {readable(v, base.kind)}
                  </pre>
                </div>
              ))}
            </div>
          ) : base.kind === "artifact" ? (
            <Preview html={source} title={title} large active={run} />
          ) : surface ? (
            <div className="px-3">
              <SurfaceView
                key={source}
                surface={surface}
                partial={false}
                onDraft={(value) => {
                  fill(value);
                  setRequest(undefined);
                }}
              />
            </div>
          ) : (
            <div role="alert" className="p-4">
              {t("genui.unsupported")}
            </div>
          )}
        </div>
        <div className="space-y-2 border-t p-3">
          {error && (
            <p role="alert" className="text-destructive">
              {error.message || t("genui.loadError")}
            </p>
          )}
          {proposed ? (
            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="sm"
                onClick={() => {
                  confirmDiscard(dirty, t, () => {
                    replace(proposed);
                    show("compare");
                    track(undefined);
                  });
                }}
              >
                {t("genui.proposal")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => track(undefined)}
              >
                {t("genui.cancel")}
              </Button>
            </div>
          ) : (
            host && (
              <div className="flex gap-2">
                <input
                  className="min-w-0 flex-1 rounded-md border bg-background px-3 py-1"
                  value={instruction}
                  maxLength={2000}
                  placeholder={t("genui.modify")}
                  aria-label={t("genui.modify")}
                  onChange={(e) => {
                    ask(e.target.value);
                    setRequest(undefined);
                  }}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!host.review || !instruction.trim() || !valid}
                  onClick={() =>
                    setRequest(
                      t("genui.editRequest", {
                        instruction,
                        kind:
                          base.kind === "artifact" ? "octop-artifact" : "a2ui",
                      }) +
                        "\n" +
                        current,
                    )
                  }
                >
                  {t("genui.reviewEdit")}
                </Button>
              </div>
            )
          )}
          {request && (
            <div className="space-y-1">
              <div>{t("genui.review")}</div>
              <pre className="max-h-28 overflow-auto text-xs whitespace-pre-wrap break-all">
                {request}
              </pre>
              {request.length > 16000 && (
                <p role="alert">{t("genui.tooLarge")}</p>
              )}
              <Button
                size="sm"
                disabled={!host?.review || request.length > 16000}
                onClick={() => {
                  track(messages?.map((m) => m.id));
                  host?.review?.(request);
                  ask("");
                  setRequest(undefined);
                }}
              >
                {t("genui.send")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setRequest(undefined)}
              >
                {t("genui.cancel")}
              </Button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="min-w-32 flex-1 text-xs text-muted-foreground"
              role="status"
            >
              {t(
                run
                  ? "genui.running"
                  : saved && !dirty
                    ? "genui.saved"
                    : "genui.private",
              )}
            </span>
            {saved && (
              <Button
                size="sm"
                variant="outline"
                disabled={!valid}
                onClick={() => save(true)}
              >
                {t("genui.branch")}
              </Button>
            )}
            <Button
              size="sm"
              disabled={!valid || !thread || !agent || (!!saved && !dirty)}
              onClick={() => save(false)}
            >
              {t(saved ? "genui.save" : "genui.saveLibrary")}
            </Button>
          </div>
        </div>
      </fieldset>
    </div>
  );
}
