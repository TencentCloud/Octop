import { useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Spin,
  Segmented,
  Select,
} from "@octop/ui";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { a2a, type Issued, type Profile } from "@/api/modules/a2a";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { QRCodeSVG } from "qrcode.react";
import { Permissions, defaults, Listing } from "./Permissions";
import { inviteUrl, type Draft } from "./invite";
import { formatServerDateTime } from "@/utils/formatMessageTime";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import {
  BookOpen,
  CircleCheck,
  KeyRound,
  Share2,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import { OctopCardState } from "@/components/OctopCard";
import { EmptyState } from "@/components/EmptyState";
import { CopyValue, Panel, Section, useAction } from "./shared";

export function Publish({
  expert,
  draft,
  close,
  changed,
}: {
  expert: Profile;
  draft?: Draft;
  close: () => void;
  changed: () => void;
}) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const { run, confirm, notice, busy } = useAction();
  const [tab, setTab] = useState<string>(
    draft?.instructions
      ? "invite"
      : expert.requests?.length
        ? "organization"
        : expert.links.length
          ? "access"
          : "invite",
  );
  const [label, setLabel] = useState(draft?.label ?? "");
  const [policy, setPolicy] = useState(() => defaults(expert, draft));
  const incompatible = !!draft?.mode && expert.kind !== "expert";
  const [pair, setPair] = useState(true);
  const [delivery, setDelivery] = useState<Record<string, "invite" | "key">>(
    {},
  );
  const tz = useServerTimezone();
  const [allowed, setAllowed] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [issued, setIssued] = useState<Issued>();
  const id = expert.agent_id;
  const skills = useQuery({
    queryKey: ["a2a", user?.id, "skills", id],
    queryFn: () => a2a.skills(id),
    enabled: expert.kind === "expert" && expert.enabled,
  });
  function showKey(result: Issued) {
    setIssued(result);
    setDelivery({});
    setLabel("");
    setPolicy(defaults(expert));
    setPair(true);
    setAllowed(false);
    setSelected([]);
    changed();
  }
  return (
    <Panel
      icon={Share2}
      footer={
        issued ? (
          <Button
            type="primary"
            icon={<CircleCheck size={16} />}
            onClick={() => setIssued(undefined)}
          >
            {t("a2a.copiedDone")}
          </Button>
        ) : tab === "invite" && expert.enabled ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <Checkbox
              checked={allowed}
              onChange={(e) => setAllowed(e.target.checked)}
            >
              {t("a2a.trust")}
            </Checkbox>
            <Button
              type="primary"
              className="max-sm:w-full"
              icon={<UserPlus size={16} />}
              disabled={
                incompatible ||
                !label.trim() ||
                !allowed ||
                (policy.mode === "skills" && !selected.length) ||
                (policy.budget > 0 && !policy.price_per_million)
              }
              loading={busy}
              onClick={() =>
                run(async () =>
                  showKey(
                    await a2a.publish(id, label.trim(), selected, policy, pair),
                  ),
                )
              }
            >
              {t("a2a.issue")}
            </Button>
          </div>
        ) : null
      }
      title={t("a2a.publish") + " · " + expert.name}
      close={() => {
        if (!busy) close();
      }}
    >
      {issued ? (
        <>
          {issued.code ? (
            <div className="space-y-4">
              <Alert
                showIcon
                type="success"
                message={t("a2a.inviteReady")}
                description={t("a2a.singleUse", {
                  name: issued.label,
                  until: formatServerDateTime(issued.claim_until ?? 0, tz),
                })}
              />
              <div className="mx-auto w-fit rounded-xl border border-border bg-white p-3">
                <QRCodeSVG
                  value={inviteUrl(issued.url, issued.code)}
                  size={190}
                  marginSize={4}
                />
              </div>
              <CopyValue
                title={t("a2a.inviteLink")}
                value={inviteUrl(issued.url, issued.code)}
              />
            </div>
          ) : (
            <>
              <p>{t("a2a.copyHint", { name: issued.label })}</p>
              <CopyValue title={t("a2a.address")} value={issued.url} />
              <CopyValue title={t("a2a.key")} value={issued.token ?? ""} />
            </>
          )}
          {(!issued.url.startsWith("https:") ||
            ["localhost", "127.0.0.1", "[::1]"].includes(
              new URL(issued.url).hostname,
            )) && (
            <Alert type="warning" showIcon description={t("a2a.local")} />
          )}
        </>
      ) : (
        <>
          <Segmented
            block
            aria-label={t("a2a.publish")}
            value={tab}
            onChange={(next) => {
              setAllowed(false);
              setTab(next);
            }}
            options={[
              { value: "invite", label: t("a2a.newInvite") },
              {
                value: "access",
                label: t("a2a.grants", { count: expert.links.length }),
              },
              {
                value: "organization",
                label:
                  t("a2a.directoryTab") +
                  (expert.requests?.length
                    ? " (" + expert.requests.length + ")"
                    : ""),
              },
            ].map((o) => ({ ...o, className: "max-sm:px-1 max-sm:text-xs" }))}
          />
          {tab === "organization" && (
            <Listing
              expert={expert}
              changed={changed}
              grant={(name) => {
                setTab("invite");
                setSelected([]);
                setLabel(name);
                setPolicy({ ...defaults(expert), recipient: name });
                setAllowed(false);
                setPair(true);
              }}
            />
          )}
          {tab === "invite" && (
            <>
              {draft?.instructions && (
                <p className="rounded-lg bg-muted p-3 wrap-break-word">
                  {t("a2a.reviewDraft")} {draft.instructions}
                </p>
              )}
              {expert.enabled ? (
                <div className="space-y-4">
                  <label className="block space-y-2">
                    <span>{t("a2a.label")}</span>
                    <Input
                      value={label}
                      maxLength={80}
                      placeholder={t("a2a.labelExample")}
                      onChange={(e) => {
                        setAllowed(false);
                        setLabel(e.target.value);
                      }}
                    />
                  </label>
                  {incompatible && <p role="alert">{t("a2a.scopeConflict")}</p>}
                  <Permissions
                    expert={expert}
                    value={policy}
                    pair={pair}
                    delivery={setPair}
                    change={(next) => {
                      setAllowed(false);
                      setPolicy(next);
                      if (next.mode !== policy.mode) setSelected([]);
                    }}
                  />
                  {skills.isLoading && <Spin />}
                  {skills.isError && <p role="alert">{t("a2a.noSkills")}</p>}
                  {policy.mode === "skills" &&
                    !skills.isLoading &&
                    !skills.data?.length && (
                      <p role="alert">{t("a2a.emptySkills")}</p>
                    )}
                  {policy.mode !== "chat" && !!skills.data?.length && (
                    <Section
                      key={policy.mode}
                      icon={BookOpen}
                      expanded={policy.mode === "skills"}
                      title={t("a2a.skills", { count: selected.length })}
                    >
                      <p className="my-2 text-muted-foreground">
                        {t("a2a.skillHint")}
                      </p>
                      <div className="flex max-h-48 flex-col gap-2 overflow-auto">
                        {skills.data.map((s) => (
                          <Checkbox
                            key={s.id}
                            checked={selected.includes(s.id)}
                            onChange={(e) => (
                              setAllowed(false),
                              setSelected((prev) =>
                                e.target.checked
                                  ? [...prev, s.id]
                                  : prev.filter((i) => i !== s.id),
                              )
                            )}
                          >
                            {s.name}
                          </Checkbox>
                        ))}
                      </div>
                    </Section>
                  )}
                  <div className="flex items-start gap-2.5 rounded-lg bg-muted/60 p-3 text-[13px] leading-relaxed text-muted-foreground">
                    <ShieldCheck
                      size={17}
                      className="mt-0.5 shrink-0 text-(--fn-text-brand)"
                    />
                    <p className="m-0">{t("a2a.permissions")}</p>
                  </div>
                </div>
              ) : (
                <p>{t("a2a.disabled")}</p>
              )}
            </>
          )}
          {notice}
          {tab === "access" && !expert.links.length && (
            <EmptyState
              title={t("a2a.noAccess")}
              actionLabel={t("a2a.newInvite")}
              onAction={() => setTab("invite")}
            />
          )}
          {tab === "access" && !!expert.links.length && (
            <div className="space-y-3">
              <strong>{t("a2a.granted")}</strong>
              {expert.links.map((link) => (
                <Section
                  key={link.id}
                  icon={KeyRound}
                  expanded={!!link.renewal}
                  title={
                    <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 truncate">{link.label}</span>
                      <OctopCardState
                        tone={
                          link.renewal
                            ? "warning"
                            : link.claim_until
                              ? "info"
                              : "neutral"
                        }
                      >
                        {t(
                          link.renewal
                            ? "a2a.renewalPending"
                            : link.claim_until
                              ? "a2a.unclaimed"
                              : "a2a.modes." +
                                (link.policy?.mode ?? "collaborate"),
                        )}
                      </OctopCardState>
                    </span>
                  }
                >
                  <div className="space-y-3 wrap-break-word text-[13px]">
                    {!!link.claim_until && (
                      <Alert
                        showIcon
                        type="info"
                        role="status"
                        description={t("a2a.claimBy", {
                          until: formatServerDateTime(link.claim_until, tz),
                        })}
                      />
                    )}
                    {link.policy?.recipient && (
                      <div>
                        {t("a2a.namedFor", { name: link.policy.recipient })}
                      </div>
                    )}
                    <div>
                      {t("a2a.modes." + (link.policy?.mode ?? "collaborate"))} ·{" "}
                      {link.expires_at
                        ? formatServerDateTime(link.expires_at, tz)
                        : t("a2a.forever")}
                    </div>
                    <div>
                      {t("a2a.counts", {
                        count: link.usage?.calls ?? 0,
                        limit: link.policy?.daily_calls || "∞",
                      })}
                    </div>
                    {link.usage?.unmeasured && (
                      <p role="alert">{t("a2a.unmeasured")}</p>
                    )}
                    {link.usage?.tokens != null && (
                      <div>
                        {t("a2a.spend", {
                          tokens: link.usage.tokens,
                          cost: (link.usage.cost ?? 0).toFixed(4),
                        })}
                      </div>
                    )}
                    {link.renewal && <p>{t("a2a.renewalPending")}</p>}
                    {!!link.expires_at && (
                      <Button
                        size="small"
                        disabled={busy}
                        onClick={() =>
                          confirm(
                            t("a2a.extend"),
                            t("a2a.extendHint", {
                              count: link.policy?.days || 7,
                            }),
                            async () => {
                              await a2a.extend(id, link.id);
                              changed();
                            },
                          )
                        }
                      >
                        {t("a2a.extend")}
                      </Button>
                    )}
                    {!!link.skills.length && (
                      <p className="text-muted-foreground">
                        {link.skills.join(" · ")}
                      </p>
                    )}
                    <CopyValue title={t("a2a.address")} value={link.url} />
                    <label className="grid gap-1.5 border-t border-border pt-3">
                      {t("a2a.resetDelivery")}
                      <Select
                        value={
                          link.policy?.recipient
                            ? "invite"
                            : (delivery[link.id] ?? "invite")
                        }
                        disabled={!!link.policy?.recipient || busy}
                        onChange={(value) =>
                          setDelivery((prev) => ({ ...prev, [link.id]: value }))
                        }
                        options={["invite", "key"].map((value) => ({
                          value,
                          label: t("a2a.deliveryTypes." + value),
                        }))}
                      />
                    </label>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        disabled={!expert.enabled || busy}
                        onClick={() =>
                          confirm(
                            t("a2a.rotate"),
                            t("a2a.rotateHint", { name: link.label }),
                            async () =>
                              showKey(
                                await a2a.rotate(
                                  id,
                                  link.id,
                                  !!link.policy?.recipient ||
                                    delivery[link.id] !== "key",
                                ),
                              ),
                          )
                        }
                      >
                        {t("a2a.rotate")}
                      </Button>
                      <Button
                        danger
                        disabled={busy}
                        onClick={() =>
                          confirm(
                            t("a2a.revoke"),
                            t("a2a.revokeHint", { name: link.label }),
                            async () => {
                              await a2a.revoke(id, link.id);
                              changed();
                            },
                          )
                        }
                      >
                        {t("a2a.revoke")}
                      </Button>
                    </div>
                  </div>
                </Section>
              ))}
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
