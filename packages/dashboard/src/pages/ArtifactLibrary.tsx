import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  Star,
  Trash2,
  Layers,
  FileCode2,
  MessageSquareText,
} from "lucide-react";
import { Button, Modal } from "@octop/ui";
import TabBar from "@/components/TabLabel/TabBar";
import { queryKeys } from "@/query/queryKeys";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { library, type ArtifactSummary } from "@/api/modules/uiArtifacts";
import Panel from "@/components/GenerativeUI/Panel";
import { confirmDiscard } from "@/components/GenerativeUI/confirmDiscard";

const tabs = [
  { key: "all", labelKey: "genui.all" },
  { key: "favorites", labelKey: "genui.favorites" },
  { key: "archived", labelKey: "genui.archived" },
] as const;

export default function ArtifactLibrary() {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<(typeof tabs)[number]["key"]>("all");
  const [search, setSearch] = useState("");
  const [id, setId] = useState("");
  const [dirty, setDirty] = useState(false);
  const [full, setFull] = useState(false);
  const listKey = queryKeys.artifacts.list(user?.id);
  const list = useQuery({
    queryKey: listKey,
    queryFn: library.list,
  });
  const mutation = useMutation({
    mutationFn: async ({
      entry,
      action,
    }: {
      entry: ArtifactSummary;
      action: "favorite" | "archived" | "delete";
    }) =>
      action === "delete"
        ? library.remove(entry)
        : library.edit(entry, { [action]: !entry[action] }),
    onSuccess: (result, { entry }) => {
      const key = queryKeys.artifacts.detail(user?.id, entry.artifact_id);
      if (result) queryClient.setQueryData(key, result);
      else queryClient.removeQueries({ queryKey: key });
      return queryClient.invalidateQueries({ queryKey: listKey });
    },
  });
  const entries =
    list.data?.filter(
      (e) =>
        e.archived === (filter === "archived") &&
        (filter !== "favorites" || e.favorite) &&
        e.title.toLowerCase().includes(search.trim().toLowerCase()),
    ) ?? [];
  function change(key: string) {
    if (id === key) return;
    confirmDiscard(dirty, t, () => {
      setDirty(false);
      setId(key);
      setFull(false);
    });
  }
  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1 space-y-5 overflow-auto p-5">
        <h1 className="text-xl font-semibold">{t("genui.library")}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <TabBar plain tabs={tabs} activeKey={filter} onChange={setFilter} />
          <input
            type="search"
            className="ml-auto min-w-0 rounded-lg border bg-background px-3 py-2 text-sm"
            value={search}
            aria-label={t("genui.search")}
            placeholder={t("genui.search")}
            onChange={(e) => setSearch(e.target.value)}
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
            const chatPath =
              "/chat/" +
              encodeURIComponent(e.agent_id) +
              "/" +
              encodeURIComponent(e.thread_id);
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
                  to={chatPath}
                  aria-label={t("genui.chat")}
                  title={t("genui.chat")}
                  onClick={(event) => {
                    if (
                      !dirty ||
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey ||
                      event.button !== 0
                    )
                      return;
                    event.preventDefault();
                    confirmDiscard(dirty, t, () => void navigate(chatPath));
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
                      mutation.mutate({ entry: e, action: "favorite" })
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
                      mutation.mutate({ entry: e, action: "archived" })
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
                        Modal.confirm({
                          title: t("genui.confirmDelete", { title: e.title }),
                          okText: t("genui.delete"),
                          cancelText: t("genui.cancel"),
                          okType: "danger",
                          onOk: () =>
                            mutation.mutate({ entry: e, action: "delete" }),
                        });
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
            maximize={setFull}
            close={() => change("")}
            mark={setDirty}
            remember={setId}
          />
        </aside>
      )}
    </div>
  );
}
