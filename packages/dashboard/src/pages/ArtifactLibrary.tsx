import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  Star,
  Trash2,
  Layers,
  FileCode2,
  MessageSquareText,
} from "lucide-react";
import { Button } from "@octop/ui";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { library } from "@/api/modules/uiArtifacts";
import Panel from "@/components/GenerativeUI/Panel";

export default function ArtifactLibrary() {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const [filter, select] = useState("all");
  const [search, query] = useState("");
  const [id, open] = useState("");
  const [dirty, mark] = useState(false);
  const [full, maximize] = useState(false);
  const list = useQuery({
    queryKey: ["ui-artifacts", user?.id],
    queryFn: library.list,
    gcTime: 0,
  });
  const mutation = useMutation({
    mutationFn: (action: () => Promise<unknown>) => action(),
    onSuccess: () => list.refetch(),
  });
  const entries =
    list.data?.filter(
      (e) =>
        e.archived === (filter === "archived") &&
        (filter !== "favorites" || e.favorite) &&
        e.title.toLowerCase().includes(search.trim().toLowerCase()),
    ) ?? [];
  function change(key: string) {
    if (dirty && !window.confirm(t("genui.leave"))) return;
    mark(false);
    open(key);
    maximize(false);
    void list.refetch();
  }
  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1 space-y-5 overflow-auto p-5">
        <h1 className="text-xl font-semibold">{t("genui.library")}</h1>
        <div className="flex flex-wrap items-center gap-3 border-b pb-3">
          {["all", "favorites", "archived"].map((key) => (
            <button
              type="button"
              key={key}
              className={
                key === filter
                  ? "font-semibold text-primary"
                  : "text-muted-foreground"
              }
              aria-pressed={filter === key}
              onClick={() => select(key)}
            >
              {t("genui." + key)}
            </button>
          ))}
          <input
            type="search"
            className="ml-auto min-w-0 rounded-lg border bg-background px-3 py-2 text-sm"
            value={search}
            aria-label={t("genui.search")}
            placeholder={t("genui.search")}
            onChange={(e) => query(e.target.value)}
          />
        </div>
        {list.isLoading ? (
          <p role="status">{t("genui.building")}</p>
        ) : list.error || mutation.error ? (
          <p role="alert">
            {(list.error ?? mutation.error)?.message}{" "}
            <Button
              variant="outline"
              onClick={() => {
                mutation.reset();
                void list.refetch();
              }}
            >
              {t("genui.retry")}
            </Button>
          </p>
        ) : (
          !entries.length && (
            <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
              {t(
                search || filter !== "all"
                  ? "genui.emptySearch"
                  : "genui.empty",
              )}
            </p>
          )
        )}
        <div className="divide-y rounded-xl border bg-card empty:hidden">
          {entries.map((e) => {
            const Icon = e.kind === "artifact" ? FileCode2 : Layers;
            return (
              <div
                key={e.artifact_id}
                className="flex flex-wrap items-center gap-1 p-3 hover:bg-muted/30"
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  onClick={() => change(e.artifact_id)}
                >
                  <span className="rounded-xl bg-muted p-2.5">
                    <Icon size={20} />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">
                      {e.title}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {e.kind === "artifact" ? "HTML" : "A2UI"}
                    </span>
                  </span>
                </button>
                <Link
                  className="rounded-md p-2 hover:bg-muted"
                  to={
                    "/chat/" +
                    encodeURIComponent(e.agent_id) +
                    "/" +
                    encodeURIComponent(e.thread_id)
                  }
                  aria-label={t("genui.chat")}
                  title={t("genui.chat")}
                  onClick={(event) => {
                    if (dirty && !window.confirm(t("genui.leave")))
                      event.preventDefault();
                  }}
                >
                  <MessageSquareText size={16} />
                </Link>
                <fieldset
                  className="m-0 flex border-0 p-0"
                  disabled={mutation.isPending || id === e.artifact_id}
                >
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-pressed={e.favorite}
                    aria-label={t("genui.star")}
                    onClick={() =>
                      mutation.mutate(() =>
                        library.edit(e, { favorite: !e.favorite }),
                      )
                    }
                  >
                    <Star
                      className={e.favorite ? "fill-primary text-primary" : ""}
                    />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t(
                      e.archived ? "genui.restore" : "genui.archive",
                    )}
                    onClick={() =>
                      mutation.mutate(() =>
                        library.edit(e, { archived: !e.archived }),
                      )
                    }
                  >
                    {e.archived ? <ArchiveRestore /> : <Archive />}
                  </Button>
                  {e.archived && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t("genui.delete")}
                      onClick={() => {
                        if (
                          window.confirm(
                            t("genui.confirmDelete", { title: e.title }),
                          )
                        )
                          mutation.mutate(() => library.remove(e));
                      }}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </fieldset>
              </div>
            );
          })}
        </div>
      </div>
      {id && (
        <aside
          className={
            full
              ? "fixed inset-0 z-50 bg-background"
              : "w-3/5 min-w-0 border-l bg-background max-md:fixed max-md:inset-0 max-md:z-50 max-md:w-full!"
          }
        >
          <Panel
            key={id}
            id={id}
            full={full}
            maximize={maximize}
            close={() => change("")}
            mark={mark}
            remember={(key) => {
              open(key);
              void list.refetch();
            }}
          />
        </aside>
      )}
    </div>
  );
}
