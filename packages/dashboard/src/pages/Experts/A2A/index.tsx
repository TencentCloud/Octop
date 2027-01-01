import { Network } from "./Network";
import type { Draft } from "./invite";
import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Spin, Segmented, Select } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams, useLocation } from "react-router-dom";
import { Globe2, Plus } from "lucide-react";
import { a2a, type Job } from "@/api/modules/a2a";
import { useAgent } from "@/context/AgentContext";
import StreamSetupGuide from "@/components/StreamSetupGuide/StreamSetupGuide";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { userCan } from "@/utils/permissions";
import { message } from "@/utils/message";
import { OctopCardGrid } from "@/components/OctopCard";
import { EmptyState } from "@/components/EmptyState";
import { useIsMobile } from "@/hooks/useIsMobile";
import { PeerCard, ShareCard } from "./Cards";
import { Connect } from "./Connect";
import { Publish } from "./Publish";
import { Tasks, Activity, SendTask } from "./Tasks";

export default function Collaboration() {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const agents = useAgent((s) => s.agents);
  const mobile = useIsMobile();
  const refresh = useAgent((s) => s.refresh);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [draft, setDraft] = useState<Draft | undefined>(
    () =>
      location.state?.collaboration ??
      (location.hash.startsWith("#invite=")
        ? {
            address:
              new URLSearchParams(location.hash.slice(1)).get("invite") ?? "",
          }
        : undefined),
  );
  useEffect(() => {
    if (location.hash.startsWith("#invite=") || location.state?.collaboration)
      navigate(location.pathname + location.search, {
        replace: true,
        state: null,
      });
  }, [location, navigate]);
  const [initial, setInitial] = useState<Job>();
  const canConnect = userCan(user, "connector_custom");
  const views = canConnect
    ? ["peers", "publish", "tasks", "activity", "catalog"]
    : ["publish", "tasks", "activity"];
  const view = views.find((v) => v === params.get("view")) ?? views[0];
  const selected = params.get("expert");
  const action = params.get("action");
  const q = useQuery({
    queryKey: ["a2a", user?.id, "directory"],
    queryFn: a2a.directory,
  });
  const experts = q.data?.experts ?? [];
  const peers = q.data?.peers ?? [];
  const expert = experts.find((e) => e.agent_id === selected);
  const peer = peers.find((e) => e.agent_id === selected);
  function open(view: string, expert?: string, action?: string, job?: Job) {
    setInitial(job);
    setDraft(undefined);
    setParams(
      {
        tab: "a2a",
        view,
        ...(expert ? { expert } : {}),
        ...(action ? { action } : {}),
      },
      { replace: true },
    );
  }
  const close = () => open(view);
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-auto pb-5 text-sm">
      {mobile ? (
        <Select
          className="w-full"
          aria-label={t("a2a.title")}
          value={view}
          onChange={(v) => open(v)}
          options={views.map((value) => ({ value, label: t("a2a." + value) }))}
        />
      ) : (
        <div className="overflow-x-auto pb-0.5">
          <Segmented
            aria-label={t("a2a.title")}
            value={view}
            onChange={(v) => open(v)}
            options={views.map((value) => ({
              value,
              label: t("a2a." + value),
            }))}
          />
        </div>
      )}
      {q.isLoading ? (
        <Spin />
      ) : q.isError ? (
        <EmptyState
          variant="error"
          title={t("a2a.failed")}
          actionLabel={t("a2a.refresh")}
          onAction={() => void q.refetch()}
        />
      ) : (
        <>
          {view === "catalog" && (
            <Network
              peers={peers}
              manage={(id) => open("peers", id)}
              connect={() => open("peers", undefined, "add")}
              chat={(id) => navigate("/chat/" + id)}
              changed={() => void q.refetch()}
            />
          )}
          {view === "peers" && (
            <>
              {!peers.length ? (
                <StreamSetupGuide
                  plain
                  wide
                  icon={<Globe2 size={32} />}
                  title={t("a2a.connect")}
                  description={t("a2a.start")}
                  steps={[
                    {
                      label: t("a2a.stepAddress"),
                      detail: t("a2a.connectHint"),
                    },
                    { label: t("a2a.probe"), detail: t("a2a.stepPreview") },
                    { label: t("a2a.add"), detail: t("a2a.ready") },
                  ]}
                  primaryAction={{
                    label: t("a2a.connect"),
                    icon: <Plus size={15} />,
                    onClick: () => open(view, undefined, "add"),
                  }}
                  secondaryAction={{
                    label: t("a2a.publish"),
                    onClick: () => open("publish"),
                  }}
                />
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-muted-foreground">{t("a2a.ready")}</p>
                  <Button
                    type="primary"
                    icon={<Plus size={15} />}
                    onClick={() => open(view, undefined, "add")}
                  >
                    {t("a2a.connect")}
                  </Button>
                </div>
              )}
              <OctopCardGrid>
                {peers.map((p) => (
                  <PeerCard
                    key={p.agent_id}
                    peer={p}
                    manage={() => open(view, p.agent_id)}
                    send={() => open(view, p.agent_id, "send")}
                    chat={() => navigate("/chat/" + p.agent_id)}
                  />
                ))}
              </OctopCardGrid>
              {peer && action === "send" ? (
                <SendTask
                  peer={peer}
                  close={close}
                  sent={(job) => open("tasks", undefined, undefined, job)}
                />
              ) : (
                (peer || action === "add") && (
                  <Connect
                    initial={draft?.address}
                    changed={() => void q.refetch()}
                    connections={peers}
                    existingNames={[...experts, ...peers].map((e) => e.name)}
                    peer={peer}
                    close={close}
                    saved={(connected, chat) => {
                      close();
                      void refresh({ silent: true, force: true }).then(() => {
                        if (chat && connected)
                          navigate("/chat/" + connected.agent_id);
                      });
                      void q.refetch();
                      message.success(
                        t(connected ? "a2a.connected" : "a2a.removed"),
                      );
                    }}
                  />
                )
              )}
            </>
          )}
          {view === "publish" && (
            <>
              <p className="text-muted-foreground">{t("a2a.publishHint")}</p>
              {!experts.length && (
                <EmptyState variant="mascot" title={t("a2a.noExperts")} />
              )}
              <OctopCardGrid>
                {experts.map((e) => (
                  <ShareCard
                    key={e.agent_id}
                    expert={e}
                    agent={agents.find((a) => a.agent_id === e.agent_id)}
                    open={() => open(view, e.agent_id)}
                  />
                ))}
              </OctopCardGrid>
              {expert && (
                <Publish
                  key={expert.agent_id}
                  expert={expert}
                  draft={draft}
                  close={close}
                  changed={() => void q.refetch()}
                />
              )}
            </>
          )}
          {view === "tasks" && (
            <Tasks
              key={params.get("task")}
              initial={initial}
              focused={params.get("task")}
              peers={peers}
            />
          )}
          {view === "activity" && (
            <Activity
              names={
                new Map([...experts, ...peers].map((e) => [e.agent_id, e.name]))
              }
            />
          )}
        </>
      )}
    </div>
  );
}
