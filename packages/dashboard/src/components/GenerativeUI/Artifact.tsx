import { useContext, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import {
  Code2,
  Download,
  FoldVertical,
  Play,
  Square,
  PanelRightOpen,
  FileCode2,
  UnfoldVertical,
} from "lucide-react";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { GenerativeContext, OpenWorkspace } from "./Context";
import {
  previewDocument,
  readRevisions,
  saveRevision,
  exportSource,
} from "./artifactSource";
import { maxSource } from "./surface";

export function Preview({
  html,
  active,
  title,
  large,
  tall = false,
}: {
  html: string;
  active: boolean;
  title: string;
  large: boolean;
  tall?: boolean;
}) {
  const { t } = useTranslation();
  const hint = t("genui.scriptOnly");
  const doc = useMemo(
    () => previewDocument(html, active, hint),
    [html, active, hint],
  );
  return (
    <iframe
      key={active ? "run" : "static"}
      title={title}
      className={
        large
          ? "block h-full min-h-60 w-full border-0"
          : tall
            ? "block h-[calc(100dvh-10rem)] min-h-128 w-full border-0"
            : "block h-[clamp(18rem,48dvh,32rem)] w-full border-0"
      }
      referrerPolicy="no-referrer"
      sandbox={active ? "allow-scripts" : ""}
      allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'; fullscreen 'none'"
      srcDoc={doc}
    />
  );
}

// Message IDs can change on replay. Match the original source as well as
// the position of the view. readRevisions checks the complete original.
function sourceSlot(source: string) {
  let slot = 0;
  for (let i = 0; i < source.length; i++)
    slot = (Math.imul(31, slot) + source.charCodeAt(i)) | 0;
  return slot;
}

export function Artifact({
  title,
  html,
  identity,
}: {
  title: string;
  html: string;
  identity: string;
}) {
  const scope = useContext(GenerativeContext);
  const userId = useCurrentUser()?.id;
  const key =
    identity && userId && scope?.threadId && scope.agentId
      ? JSON.stringify([
          "octop.artifact",
          userId,
          scope.agentId,
          scope.threadId,
          identity,
          title,
          sourceSlot(html),
        ])
      : null;
  return (
    <Editor
      key={JSON.stringify([key, html])}
      storageKey={key}
      title={title}
      original={html}
    />
  );
}

function Editor({
  title,
  original,
  storageKey,
}: {
  title: string;
  original: string;
  storageKey: string | null;
}) {
  const { t } = useTranslation();
  const open = useContext(OpenWorkspace);
  const [history, setHistory] = useState(() =>
    readRevisions(storageKey, original),
  );
  const [index, setIndex] = useState(history.length - 1);
  const [draft, setDraft] = useState(history[index]);
  const [large, expand] = useState(false);
  const [tall, setTall] = useState(false);
  const heightLabel = t(tall ? "genui.collapsePreview" : "genui.growPreview");
  const [editing, edit] = useState(false);
  const [active, run] = useState(false);
  const [error, setError] = useState(false);
  const changed = draft !== history[index];
  function switchMode(next: boolean) {
    run(false);
    edit(next);
  }
  function save() {
    if (!storageKey || !changed || !draft.trim()) return;
    try {
      const next = saveRevision(storageKey, history, draft);
      setHistory(next);
      setIndex(next.length - 1);
      setError(false);
      switchMode(false);
    } catch {
      setError(true);
    }
  }
  const header = (
    <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
      <FileCode2 className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate">{title}</span>
    </div>
  );
  const content = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b bg-muted/30 p-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => switchMode(!editing)}
        >
          <Code2 className="size-4" />
          {t(editing ? "genui.preview" : "genui.source")}
          {changed ? " *" : ""}
        </Button>
        {history.length > 1 && (
          <select
            className="max-w-32 rounded border bg-background p-1 text-xs"
            disabled={changed}
            aria-label={t("genui.version")}
            value={index}
            onChange={(e) => {
              const i = Number(e.target.value);
              setDraft(history[i]);
              setIndex(i);
              run(false);
            }}
          >
            {history.map((_, i) => (
              <option key={i} value={i}>
                {i === 0
                  ? t("genui.original")
                  : t("genui.revision", { number: i })}
              </option>
            ))}
          </select>
        )}
        {changed && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              run(false);
              setDraft(history[index]);
            }}
          >
            {t("genui.discard")}
          </Button>
        )}
        {changed && storageKey && (
          <Button
            type="button"
            size="sm"
            disabled={!draft.trim()}
            onClick={save}
          >
            {t("genui.save")}
          </Button>
        )}
        <div className="ml-auto flex gap-1">
          {!editing && (
            <Button
              type="button"
              size="sm"
              variant={active ? "outline" : "default"}
              disabled={!draft.trim()}
              onClick={() => run(!active)}
            >
              {active ? (
                <Square className="size-3" />
              ) : (
                <Play className="size-3" />
              )}
              {t(active ? "genui.stop" : "genui.run")}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("genui.download")}
            title={t("genui.download")}
            onClick={() => exportSource(title, draft)}
          >
            <Download className="size-4" />
          </Button>
          {!large && !editing && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title={heightLabel}
              aria-label={heightLabel}
              aria-expanded={tall}
              onClick={() => setTall(!tall)}
            >
              {tall ? (
                <FoldVertical className="size-4" />
              ) : (
                <UnfoldVertical className="size-4" />
              )}
            </Button>
          )}
          {!large && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title={t("genui.expand")}
              aria-label={t("genui.expand")}
              onClick={() => {
                run(false);
                if (open) open({ kind: "artifact", title, source: draft });
                else expand(true);
              }}
            >
              <PanelRightOpen className="size-4" />
            </Button>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {editing ? (
          <textarea
            aria-label={t("genui.source")}
            spellCheck={false}
            maxLength={maxSource}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="block h-full min-h-80 w-full resize-none bg-background p-3 font-mono text-xs leading-5 -outline-offset-2"
          />
        ) : (
          <Preview
            title={title}
            active={active}
            html={draft}
            large={large}
            tall={tall}
          />
        )}
      </div>
      <div
        role="status"
        className="border-t px-3 py-2 text-xs leading-relaxed text-muted-foreground"
      >
        {t(
          error
            ? "genui.storageError"
            : editing
              ? storageKey
                ? "genui.local"
                : "genui.unsaved"
              : active
                ? "genui.running"
                : "genui.static",
        )}
      </div>
    </div>
  );
  return (
    <section className="my-3 overflow-hidden rounded-xl border bg-background text-foreground shadow-xs">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2.5">
        {header}
        <span className="text-xs text-muted-foreground">HTML</span>
      </div>
      {large && (
        <div className="p-3 text-sm text-muted-foreground">
          {t("genui.expanded")}
        </div>
      )}
      {large ? (
        <Sheet
          open
          onOpenChange={(open) => {
            run(false);
            expand(open);
          }}
        >
          <SheetContent
            side="right"
            className="flex w-full flex-col gap-0 sm:max-w-none"
            style={{ width: "min(960px, 100vw)" }}
          >
            <SheetHeader className="border-b pr-12">
              <SheetTitle className="truncate">{title}</SheetTitle>
            </SheetHeader>
            {content}
          </SheetContent>
        </Sheet>
      ) : (
        content
      )}
    </section>
  );
}
