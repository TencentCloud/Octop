import { Button } from "@octop/ui";
import { useTranslation } from "react-i18next";
import {
  Bot,
  Building2,
  CircleDot,
  Globe2,
  Link2,
  MessageCircle,
  Send,
  Share2,
  ShieldCheck,
  Star,
  Users,
} from "lucide-react";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerYmd } from "@/utils/formatMessageTime";
import { ExpertIcon } from "@/components/iconForName";
import type { OctopAgent } from "@/context/AgentContext";
import type { Entry, Peer, Profile } from "@/api/modules/a2a";
import {
  OctopCard,
  OctopCardHeader,
  OctopCardIcon,
  OctopCardTitleBlock,
  OctopCardNameRow,
  OctopCardName,
  OctopCardState,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardHeaderActions,
  OctopCardOutlineBtn,
  OctopCardHint,
  octopCardStyles,
} from "@/components/OctopCard";

export function ConnectionState({ peer }: { peer: Peer }) {
  const { t } = useTranslation();
  const state = peer.enabled ? peer.status : "off";
  const tone =
    state === "online"
      ? "success"
      : state === "offline"
        ? "danger"
        : ["auth", "expired"].includes(state)
          ? "warning"
          : state === "public"
            ? "info"
            : "neutral";
  return (
    <OctopCardState tone={tone}>
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {t(peer.enabled ? "a2a.health." + state : "a2a.off")}
    </OctopCardState>
  );
}

export function PeerCard({
  peer: p,
  manage,
  chat,
  send,
  favorite,
  busy,
}: {
  peer: Peer;
  manage: () => void;
  chat: () => void;
  send?: () => void;
  favorite?: () => void;
  busy?: boolean;
}) {
  const { t } = useTranslation();
  const tz = useServerTimezone();
  const skills = p.skills
    .map((s) => s.name)
    .filter(Boolean)
    .join(" · ");
  const summary =
    [p.description, skills].filter(Boolean).join(" · ") ||
    (p.expires_at
      ? t("a2a.expires") + " · " + formatServerYmd(p.expires_at * 1000, tz)
      : "");
  return (
    <OctopCard>
      <OctopCardHeader>
        <OctopCardIcon className="bg-(--fn-color-brand-bg) text-(--fn-text-brand)">
          <Globe2 size={22} />
        </OctopCardIcon>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName title={p.name}>{p.name}</OctopCardName>
            <ConnectionState peer={p} />
          </OctopCardNameRow>
          <p
            className="m-0 truncate text-xs leading-5 text-muted-foreground"
            title={new URL(p.url).host}
          >
            {new URL(p.url).host}
            {p.latency_ms != null && " · " + p.latency_ms + " ms"}
          </p>
        </OctopCardTitleBlock>
        {favorite && (
          <OctopCardHeaderActions>
            <Button
              type="text"
              size="small"
              aria-pressed={!!p.favorite}
              disabled={busy}
              aria-label={t("a2a.source.favorite")}
              icon={
                <Star
                  size={16}
                  className={
                    p.favorite
                      ? "fill-current text-warning"
                      : "text-muted-foreground"
                  }
                />
              }
              onClick={favorite}
            />
          </OctopCardHeaderActions>
        )}
      </OctopCardHeader>
      {!!summary && (
        <OctopCardDesc compact title={summary} className="mb-0">
          {summary}
        </OctopCardDesc>
      )}
      <div className="mx-4.5 mt-2 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground max-md:mx-3.5">
        <span className="inline-flex items-center gap-1">
          <ShieldCheck size={14} />
          {p.policy ? t("a2a.modes." + p.policy.mode) : t("a2a.externalTerms")}
        </span>
        {!!p.policy?.price_per_million && (
          <span>{t("a2a.rate", { amount: p.policy.price_per_million })}</span>
        )}
        {!send && <span>{t("a2a.source." + p.source)}</span>}
      </div>
      <OctopCardFooter>
        {send && <OctopCardHint>{t("a2a.source." + p.source)}</OctopCardHint>}
        <OctopCardFooterRight>
          <OctopCardOutlineBtn onClick={manage}>
            {t("a2a.manage")}
          </OctopCardOutlineBtn>
          {send && (
            <OctopCardOutlineBtn disabled={!p.enabled} onClick={send}>
              <Send size={14} />
              {t("a2a.send")}
            </OctopCardOutlineBtn>
          )}
          <Button
            type="primary"
            size="small"
            disabled={!p.enabled}
            icon={<MessageCircle size={14} />}
            onClick={chat}
          >
            {t("a2a.chat")}
          </Button>
        </OctopCardFooterRight>
      </OctopCardFooter>
    </OctopCard>
  );
}

export function ShareCard({
  expert: e,
  agent,
  open,
}: {
  expert: Profile;
  agent?: OctopAgent;
  open: () => void;
}) {
  const { t } = useTranslation();
  const pending =
    (e.requests?.length ?? 0) + e.links.filter((l) => l.renewal).length;
  const Icon =
    e.kind === "team" ? Users : e.kind === "managed" ? Bot : CircleDot;
  return (
    <OctopCard>
      <OctopCardHeader>
        <OctopCardIcon className="text-(--fn-text-brand)">
          {agent?.icon_url || agent?.icon_name || e.kind === "expert" ? (
            <ExpertIcon
              iconName={agent?.icon_name}
              iconUrl={agent?.icon_url}
              size={agent?.icon_url ? 42 : 22}
              className={agent?.icon_url ? octopCardStyles.iconFill : undefined}
            />
          ) : (
            <Icon size={22} />
          )}
        </OctopCardIcon>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName title={e.name}>{e.name}</OctopCardName>
            {!e.enabled ? (
              <OctopCardState>{t("a2a.off")}</OctopCardState>
            ) : pending ? (
              <OctopCardState tone="warning">
                {t("a2a.pendingCount", { count: pending })}
              </OctopCardState>
            ) : e.listed ? (
              <OctopCardState tone="success">
                {t("a2a.inCatalog")}
              </OctopCardState>
            ) : null}
          </OctopCardNameRow>
          <p className="m-0 truncate text-xs leading-5 text-muted-foreground">
            {t("a2a.kind." + e.kind)}
          </p>
        </OctopCardTitleBlock>
      </OctopCardHeader>
      <OctopCardDesc>
        {e.summary ||
          agent?.description ||
          t(e.kind === "expert" ? "a2a.nativeShare" : "a2a.inheritShare")}
      </OctopCardDesc>
      <OctopCardFooter>
        <OctopCardHint className="inline-flex items-center gap-1.5">
          <Link2 size={14} />
          {t("a2a.links", { count: e.links.length })}
        </OctopCardHint>
        <OctopCardFooterRight>
          <OctopCardOutlineBtn onClick={open}>
            <Share2 size={14} />
            {t(e.links.length || pending ? "a2a.manageAccess" : "a2a.publish")}
          </OctopCardOutlineBtn>
        </OctopCardFooterRight>
      </OctopCardFooter>
    </OctopCard>
  );
}

export function OrganizationCard({
  entry: e,
  busy,
  ask,
}: {
  entry: Entry;
  busy: boolean;
  ask: () => void;
}) {
  const { t } = useTranslation();
  return (
    <OctopCard>
      <OctopCardHeader>
        <OctopCardIcon className="text-(--fn-text-brand)">
          <Building2 size={22} />
        </OctopCardIcon>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName title={e.name}>{e.name}</OctopCardName>
            <OctopCardState tone="info">
              {t("a2a.source.organization")}
            </OctopCardState>
          </OctopCardNameRow>
          <p className="m-0 truncate text-xs leading-5 text-muted-foreground">
            {e.owner}
          </p>
        </OctopCardTitleBlock>
      </OctopCardHeader>
      <OctopCardDesc>{e.description || t("a2a.requestHint")}</OctopCardDesc>
      <OctopCardFooter>
        <OctopCardFooterRight>
          <OctopCardOutlineBtn disabled={busy || e.requested} onClick={ask}>
            {t(e.requested ? "a2a.requested" : "a2a.request")}
          </OctopCardOutlineBtn>
        </OctopCardFooterRight>
      </OctopCardFooter>
    </OctopCard>
  );
}
