import { useEffect, useState } from "react";
import { memoryDashboardApi as api } from "../../../api/modules/memoryDashboard";
import { readAtlasPages, type AtlasScope } from "./memoryAtlasLayout";

export function useAtlasSearch(
  agentId: string,
  query: string,
  scope: AtlasScope,
) {
  const term = query.trim();
  const memory = scope !== "candidate" && scope !== "conflict";
  const drafts = scope !== "memory";
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([agentId, term, memory, drafts, attempt]);
  const [result, setResult] = useState<{ key: string; ids?: Set<string> }>();
  useEffect(() => {
    if (!term) return;
    let active = true;
    const current = () => active;
    Promise.all([
      memory
        ? readAtlasPages(
            (offset) =>
              api.atlasAtoms(agentId, { query: term, offset, limit: 200 }),
            current,
          )
        : [],
      drafts
        ? readAtlasPages(
            (offset) =>
              api.atlasDrafts(agentId, { query: term, offset, limit: 200 }),
            current,
          )
        : [],
    ]).then(
      ([atoms, candidates]) => {
        if (active)
          setResult({
            key,
            ids: new Set([
              ...atoms.map((a) => "atom:" + a.id),
              ...candidates.map((c) => "candidate:" + c.id),
            ]),
          });
      },
      () => {
        if (active) setResult({ key });
      },
    );
    return () => {
      active = false;
    };
  }, [key, agentId, term, memory, drafts]);
  return {
    matches: term && result?.key === key ? result.ids : undefined,
    loading: Boolean(term && result?.key !== key),
    failed: Boolean(term && result?.key === key && !result.ids),
    retry: () => setAttempt((n) => n + 1),
  };
}
