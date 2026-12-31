import { lazy, Suspense, useState } from "react";
import { Network } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OctopAgent } from "@/context/AgentContext";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import CatalogDrawer from "./CatalogDrawer";

const SwarmPanel = lazy(() => import("./SwarmPanel"));

export default function SwarmEntry({
  agent,
  className,
}: {
  agent: OctopAgent;
  className: string;
}) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const [open, setOpen] = useState(false);
  if (
    !user ||
    agent.bridge ||
    agent.is_owner === false ||
    agent.user_id !== user.id
  )
    return null;
  return (
    <>
      <button className={className} onClick={() => setOpen(true)} type="button">
        <Network size={14} aria-hidden />
        {t("swarm.open")}
      </button>
      {open && (
        <CatalogDrawer
          title={t("swarm.title", { name: agent.name })}
          open
          onClose={() => setOpen(false)}
          width="min(650px, 95vw)"
        >
          <Suspense fallback={<p className="py-5">{t("common.loading")}</p>}>
            <SwarmPanel
              key={agent.agent_id}
              teamId={agent.agent_id}
              userId={user.id}
            />
          </Suspense>
        </CatalogDrawer>
      )}
    </>
  );
}
