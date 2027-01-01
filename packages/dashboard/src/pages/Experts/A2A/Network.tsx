import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Input, Select, Spin } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { Search, Plus, RefreshCw } from "lucide-react";
import { OctopCardGrid } from "@/components/OctopCard";
import { EmptyState } from "@/components/EmptyState";
import { ConnectionState, PeerCard, OrganizationCard } from "./Cards";
import { a2a, type Peer } from "@/api/modules/a2a";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerDateTime } from "@/utils/formatMessageTime";
import { message } from "@/utils/message";
import { useAction } from "./shared";

export function Status({ peer, changed }: { peer: Peer; changed: () => void }) {
  const { t } = useTranslation();
  const tz = useServerTimezone();
  const { run, busy, notice } = useAction();
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <ConnectionState peer={peer} />{" "}
      {peer.latency_ms != null && <span>{peer.latency_ms} ms</span>}
      <div className="text-xs text-muted-foreground">
        {peer.last_check > 0 && (
          <>
            {t("a2a.checked")} {formatServerDateTime(peer.last_check, tz)}
          </>
        )}
      </div>
      <p>{t("a2a.diagnose." + peer.status)}</p>
      {peer.expires_at ? (
        <p>
          {t("a2a.expires")} {formatServerDateTime(peer.expires_at, tz)}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="small"
          icon={<RefreshCw size={14} />}
          loading={busy}
          onClick={() =>
            run(async () => {
              await a2a.probe(peer.agent_id);
              changed();
            })
          }
        >
          {t("a2a.check")}
        </Button>
        {(peer.watch || peer.status === "offline") && (
          <Button
            size="small"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await a2a.preferences(peer.agent_id, { watch: !peer.watch });
                changed();
              })
            }
          >
            {t(peer.watch ? "a2a.stopWatch" : "a2a.watch")}
          </Button>
        )}
        {peer.url.includes("/a2a/") && (
          <Button
            size="small"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await a2a.renew(peer.agent_id);
                message.success(t("a2a.requested"));
              })
            }
          >
            {t("a2a.renew")}
          </Button>
        )}
      </div>
      {notice}
    </div>
  );
}

export function Network({
  peers,
  changed,
  manage,
  connect,
  chat,
}: {
  peers: Peer[];
  changed: () => void;
  manage: (id: string) => void;
  connect: () => void;
  chat: (id: string) => void;
}) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const { run, busy, notice } = useAction();
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("all");
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["a2a", user?.id, "catalog"],
    queryFn: a2a.catalog,
  });
  const match = (...text: string[]) =>
    text.join(" ").toLowerCase().includes(search.trim().toLowerCase());
  const mine = peers
    .filter(
      (p) =>
        match(p.name, p.description, ...p.skills.map((s) => s.name)) &&
        (source === "all" ||
          source === p.source ||
          (source === "favorite" && p.favorite) ||
          (source === "recent" && p.last_used > 0)),
    )
    .sort((a, b) =>
      source === "recent"
        ? b.last_used - a.last_used
        : Number(b.favorite) - Number(a.favorite) || b.last_used - a.last_used,
    );
  const local = (data ?? []).filter(
    (e) =>
      ["all", "organization"].includes(source) &&
      match(e.name, e.description, e.owner),
  );
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 md:grid-cols-[minmax(0,1fr)_10rem_auto]">
        <div className="min-w-0 max-md:col-span-2">
          <Input
            prefix={<Search size={15} className="text-muted-foreground" />}
            allowClear
            aria-label={t("a2a.search")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("a2a.search")}
          />
        </div>
        <Select
          aria-label={t("a2a.sourceLabel")}
          value={source}
          onChange={setSource}
          options={[
            "all",
            "favorite",
            "recent",
            "organization",
            "friend",
            "partner",
            "third_party",
          ].map((key) => ({ value: key, label: t("a2a.source." + key) }))}
        />
        <Button type="primary" icon={<Plus size={15} />} onClick={connect}>
          {t("a2a.connect")}
        </Button>
      </div>
      <p className="text-muted-foreground">{t("a2a.catalogHint")}</p>
      {notice}
      {isLoading ? (
        <Spin />
      ) : isError ? (
        <EmptyState
          variant="error"
          title={t("a2a.failed")}
          actionLabel={t("a2a.refresh")}
          onAction={() => void refetch()}
        />
      ) : !mine.length && !local.length ? (
        <EmptyState variant="mascot" title={t("a2a.noMatch")} />
      ) : null}
      <OctopCardGrid>
        {mine.map((p) => (
          <PeerCard
            key={p.agent_id}
            peer={p}
            busy={busy}
            manage={() => manage(p.agent_id)}
            chat={() => chat(p.agent_id)}
            favorite={() =>
              void run(async () => {
                await a2a.preferences(p.agent_id, { favorite: !p.favorite });
                changed();
              })
            }
          />
        ))}
        {local.map((e) => (
          <OrganizationCard
            key={e.agent_id}
            entry={e}
            busy={busy}
            ask={() =>
              void run(async () => {
                await a2a.ask(e.agent_id);
                await refetch();
              })
            }
          />
        ))}
      </OctopCardGrid>
    </div>
  );
}
