import { Button, Checkbox, Input, Select, Segmented, cn } from "@octop/ui";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { agentToolsApi } from "@/api/modules/agentTools";
import { a2a, type Policy, type Profile } from "@/api/modules/a2a";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { userCan } from "@/utils/permissions";
import type { Draft } from "./invite";
import {
  BookOpen,
  Check,
  Handshake,
  MessageCircle,
  SlidersHorizontal,
  Gauge,
  Wrench,
} from "lucide-react";
import { Section, useAction } from "./shared";

export function defaults(expert: Profile, draft?: Draft): Policy {
  return {
    mode: expert.kind === "expert" ? (draft?.mode ?? "chat") : "collaborate",
    days: draft?.days ?? 7,
    tools: [],
    daily_calls: 0,
    token_limit: 0,
    budget: 0,
    price_per_million: 0,
    recipient: "",
  };
}

export function Permissions({
  expert,
  value,
  change,
  pair,
  delivery,
}: {
  expert: Profile;
  value: Policy;
  change: (p: Policy) => void;
  pair: boolean;
  delivery: (flag: boolean) => void;
}) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const native = expert.kind === "expert";
  const modes = [
    ["chat", MessageCircle],
    ["skills", BookOpen],
    ["collaborate", Handshake],
    ["custom", SlidersHorizontal],
  ] as const;
  const canPick = value.mode === "custom" || value.mode === "skills";
  const tools = useQuery({
    queryKey: ["a2a", user?.id, "tools", expert.agent_id],
    queryFn: () => agentToolsApi.get(expert.agent_id),
    enabled: canPick && userCan(user, "tools"),
  });
  function limit(
    key: "daily_calls" | "token_limit" | "budget" | "price_per_million",
  ) {
    return (
      <label className="block space-y-1">
        <span>{t("a2a." + key)}</span>
        <Input
          type="number"
          min={0}
          step={key === "budget" || key === "price_per_million" ? "any" : 1}
          value={value[key] || ""}
          placeholder={t("a2a.unlimited")}
          onChange={(e) =>
            change({ ...value, [key]: Math.max(0, Number(e.target.value)) })
          }
        />
      </label>
    );
  }
  return (
    <div className="space-y-3">
      <fieldset className="m-0 min-w-0 space-y-2 border-0 p-0">
        <legend className="mb-2 p-0 font-medium">{t("a2a.template")}</legend>
        {native && (
          <div className="grid grid-cols-2 gap-2">
            {modes.map(([mode, Icon]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={value.mode === mode}
                className={cn(
                  "flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-(--focus-accent)",
                  value.mode === mode
                    ? "border-(--fn-text-brand) bg-(--fn-color-brand-bg) text-(--fn-text-brand)"
                    : "border-border bg-card hover:bg-muted",
                )}
                onClick={() => {
                  if (mode !== value.mode)
                    change({ ...value, mode, tools: [] });
                }}
              >
                <Icon size={16} className="shrink-0" />
                <span className="flex-1 wrap-break-word">
                  {t("a2a.modes." + mode)}
                </span>
                {value.mode === mode && (
                  <Check size={15} className="shrink-0" />
                )}
              </button>
            ))}
          </div>
        )}
        <p
          className="m-0 text-[13px] leading-relaxed text-muted-foreground"
          aria-live="polite"
        >
          {!native && <strong>{t("a2a.modes.collaborate")} · </strong>}
          {t("a2a.scope." + value.mode)}
        </p>
      </fieldset>
      {canPick && (
        <Section
          icon={Wrench}
          title={t("a2a.chooseTools", { count: value.tools.length })}
        >
          <div className="mt-2 flex max-h-48 flex-col gap-2 overflow-auto">
            {!tools.data && <p>{t("a2a.noTools")}</p>}
            {tools.data?.tools
              .filter((i) => i.enabled && i.available !== false)
              .map((i) => (
                <Checkbox
                  key={i.name}
                  checked={value.tools.includes(i.name)}
                  onChange={(e) =>
                    change({
                      ...value,
                      tools: e.target.checked
                        ? [...value.tools, i.name]
                        : value.tools.filter((name) => name !== i.name),
                    })
                  }
                >
                  {i.label}
                </Checkbox>
              ))}
          </div>
        </Section>
      )}
      <div className="space-y-2">
        <p className="font-medium">{t("a2a.duration")}</p>
        <Segmented
          block
          size="small"
          aria-label={t("a2a.duration")}
          value={value.days}
          options={[1, 7, 30, 0].map((days) => ({
            value: days,
            label: days ? t("a2a.days", { count: days }) : t("a2a.forever"),
            className: "max-sm:px-1",
          }))}
          onChange={(days) => change({ ...value, days })}
        />
      </div>
      <label className="grid gap-1.5">
        {t("a2a.delivery")}
        <Select
          value={pair ? "invite" : "key"}
          onChange={(v) => {
            delivery(v === "invite");
            change({ ...value, recipient: "" });
          }}
          options={["invite", "key"].map((v) => ({
            value: v,
            label: t("a2a.deliveryTypes." + v),
          }))}
        />
      </label>
      {pair && (
        <label className="block space-y-1">
          <span>{t("a2a.recipient")}</span>
          <Input
            maxLength={128}
            value={value.recipient}
            placeholder={t("a2a.anyone")}
            onChange={(e) => change({ ...value, recipient: e.target.value })}
          />
        </label>
      )}
      <Section icon={Gauge} title={t("a2a.limits")}>
        <div className="grid gap-3 sm:grid-cols-2">
          {limit("daily_calls")}
          {native && (
            <>
              {limit("token_limit")}
              {limit("budget")}
              {value.budget > 0 && limit("price_per_million")}
              <p className="text-xs text-muted-foreground sm:col-span-2">
                {t("a2a.estimates")}
              </p>
            </>
          )}
        </div>
      </Section>
    </div>
  );
}

export function Listing({
  expert,
  changed,
  grant,
}: {
  expert: Profile;
  changed: () => void;
  grant: (name: string) => void;
}) {
  const { t } = useTranslation();
  const { run, confirm, busy, notice } = useAction();
  const [text, setText] = useState(expert.summary ?? "");
  return (
    <div className="space-y-3">
      {expert.requests?.map((name) => (
        <div
          key={name}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3"
        >
          <span>{t("a2a.requestedBy", { name })}</span>
          <Button size="small" onClick={() => grant(name)}>
            {t("a2a.prepare")}
          </Button>
          <Button
            size="small"
            onClick={() =>
              run(async () => {
                await a2a.dismiss(expert.agent_id, name);
                changed();
              })
            }
          >
            {t("a2a.dismiss")}
          </Button>
        </div>
      ))}
      <div className="space-y-3">
        <h3 className="font-medium">
          {t(expert.listed ? "a2a.listed" : "a2a.list")}
        </h3>
        <p className="my-2 text-muted-foreground">{t("a2a.listHint")}</p>
        <Input.TextArea
          value={text}
          rows={2}
          maxLength={350}
          placeholder={t("a2a.intro")}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            loading={busy}
            disabled={!text.trim()}
            onClick={() =>
              confirm(t("a2a.list"), t("a2a.listHint"), async () => {
                await a2a.list(expert.agent_id, true, text);
                changed();
              })
            }
          >
            {t(expert.listed ? "a2a.saveListing" : "a2a.list")}
          </Button>
          {expert.listed && (
            <Button
              onClick={() =>
                run(async () => {
                  await a2a.list(expert.agent_id, false, text);
                  changed();
                })
              }
            >
              {t("a2a.unlist")}
            </Button>
          )}
        </div>
      </div>
      {notice}
    </div>
  );
}
