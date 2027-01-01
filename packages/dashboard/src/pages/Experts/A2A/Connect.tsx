import { useState } from "react";
import { invitation } from "./invite";
import { Status } from "./Network";
import { Alert, Button, Input, Select } from "@octop/ui";
import { useTranslation } from "react-i18next";
import {
  a2a,
  type Peer,
  type RemoteCard,
  type Source,
} from "@/api/modules/a2a";
import {
  CircleCheck,
  Globe2,
  Link2,
  MessageCircle,
  Search,
} from "lucide-react";
import { OctopCardState } from "@/components/OctopCard";
import { Panel, useAction } from "./shared";

export function Connect({
  peer,
  existingNames,
  connections = [],
  initial,
  changed,
  close,
  saved,
}: {
  peer?: Peer;
  existingNames: string[];
  connections?: Pick<Peer, "agent_id" | "name" | "url">[];
  initial?: string;
  changed?: () => void;
  close: () => void;
  saved: (peer?: Peer, chat?: boolean) => void;
}) {
  const { t } = useTranslation();
  const [url, setUrl] = useState(peer?.url ?? initial ?? "");
  const [token, setToken] = useState("");
  const [card, setCard] = useState<RemoteCard>();
  const [name, setName] = useState("");
  const { run, busy, notice, confirm } = useAction();
  const [source, setSource] = useState<Source>(peer?.source ?? "third_party");
  const invite = invitation(url);
  const updating =
    peer ?? (invite && connections.find((item) => item.url === invite.url));
  const duplicate = !updating && existingNames.includes(name.trim());
  const credentials = invite ?? {
    url: url.trim(),
    token: token.trim() || undefined,
  };
  const save = (chat: boolean) =>
    run(
      async () => {
        const connected = await a2a.connect({
          ...credentials,
          ...(source === "third_party" || source === "organization"
            ? {}
            : { source }),
          name: updating?.name ?? name.trim(),
          agent_id: updating?.agent_id,
        });
        saved(connected, chat);
      },
      invite ? "a2a.invalidInvite" : "a2a.unreachable",
    );
  return (
    <Panel
      icon={Link2}
      footer={
        card ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="primary"
              disabled={duplicate || !name.trim()}
              loading={busy}
              onClick={() => save(false)}
            >
              {t(updating ? "a2a.save" : "a2a.add")}
            </Button>
            {!updating && (
              <Button
                disabled={busy || duplicate || !name.trim()}
                icon={<MessageCircle size={15} />}
                onClick={() => save(true)}
              >
                {t("a2a.addChat")}
              </Button>
            )}
          </div>
        ) : (
          <Button
            type="primary"
            icon={<Search size={15} />}
            disabled={!url.trim() || (!!peer && credentials.url !== peer.url)}
            loading={busy}
            onClick={() =>
              run(
                async () => {
                  const found = await a2a.discover(credentials);
                  setCard(found);
                  setName(updating?.name ?? found.name.slice(0, 64));
                },
                invite ? "a2a.invalidInvite" : "a2a.unreachable",
              )
            }
          >
            {t("a2a.probe")}
          </Button>
        )
      }
      title={t(peer ? "a2a.reconnect" : "a2a.connect")}
      close={() => {
        if (!busy) close();
      }}
    >
      {peer && changed && <Status peer={peer} changed={changed} />}
      <p className="text-[13px] leading-relaxed text-muted-foreground">
        {t("a2a.connectHint")}
      </p>
      <label className="block space-y-2">
        <span>{t("a2a.address")}</span>
        <Input
          value={url}
          autoComplete="off"
          disabled={busy}
          type={invite ? "password" : "text"}
          placeholder="https://…"
          onChange={(e) => {
            setUrl(e.target.value);
            setToken("");
            setCard(undefined);
          }}
        />
      </label>
      {invite ? (
        <Alert
          type="info"
          showIcon
          role="status"
          description={t("a2a.invitedBy", { host: new URL(invite.url).host })}
        />
      ) : (
        <label className="block space-y-2">
          <span>{t("a2a.optionalKey")}</span>
          <Input
            type="password"
            autoComplete="new-password"
            disabled={busy}
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              setCard(undefined);
            }}
          />
        </label>
      )}
      {(!updating || (peer && peer.source !== "organization")) && (
        <label className="grid gap-1">
          {t("a2a.sourceLabel")}
          <Select
            value={source}
            onChange={(v) => {
              setSource(v);
              if (peer)
                void run(async () => {
                  await a2a.preferences(peer.agent_id, { source: v });
                  changed?.();
                });
            }}
            options={["friend", "partner", "third_party"].map((k) => ({
              label: t("a2a.source." + k),
              value: k,
            }))}
          />
        </label>
      )}
      {card ? (
        <div className="space-y-3 rounded-lg border border-border p-4 wrap-break-word">
          <div className="flex items-center gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-[10px] bg-(--fn-color-brand-bg) text-(--fn-text-brand)">
              <Globe2 size={22} />
            </span>
            <div className="min-w-0 space-y-1">
              <strong className="block">{card.name}</strong>
              {card.verified ? (
                <OctopCardState tone="success">
                  <CircleCheck size={13} />
                  {t("a2a.verified")}
                </OctopCardState>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t("a2a.preview")}
                </p>
              )}
            </div>
          </div>
          {card.policy && (
            <p>
              {t("a2a.modes." + card.policy.mode)} ·{" "}
              {card.policy.days
                ? t("a2a.days", { count: card.policy.days })
                : t("a2a.forever")}
            </p>
          )}
          {card.description !== card.name && (
            <p className="text-muted-foreground">{card.description}</p>
          )}
          {!!card.skills.length && (
            <p>{card.skills.map((s) => s.name || s.id).join(" · ")}</p>
          )}
          {!updating && (
            <label className="block space-y-2">
              <span>{t("a2a.nickname")}</span>
              <Input
                value={name}
                maxLength={64}
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          {updating && (
            <p role="status">
              {t("a2a.updateExisting", { name: updating.name })}
            </p>
          )}
          <p className="border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground">
            {t("a2a.remoteData")}
          </p>
        </div>
      ) : null}
      {duplicate && (
        <p role="alert" className="text-destructive">
          {t("a2a.duplicate")}
        </p>
      )}
      {peer && credentials.url !== peer.url && (
        <p role="alert">{t("a2a.sameAddress")}</p>
      )}
      {notice}
      {peer && (
        <div className="border-t border-border pt-4">
          <Button
            danger
            disabled={busy}
            onClick={() =>
              confirm(
                t("a2a.disconnect"),
                t("a2a.disconnectHint", { name: peer.name }),
                async () => {
                  await a2a.disconnect(peer.agent_id);
                  saved();
                },
              )
            }
          >
            {t("a2a.disconnect")}
          </Button>
        </div>
      )}
    </Panel>
  );
}
