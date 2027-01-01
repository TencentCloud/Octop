import { useQuery } from "@tanstack/react-query";
import { acpApi, type AcpSessionMode } from "../api/modules/acp";
import { useAppQueryClient } from "../query/queryClient";
import { queryKeys } from "../query/queryKeys";

const EMPTY_MODES: AcpSessionMode[] = [];

/** Modes the selected underlying agent documents. Empty when it has no catalog. */
export function useAcpSessionModes(
  runner: string | null | undefined,
): AcpSessionMode[] {
  const qc = useAppQueryClient();
  const name = (runner ?? "").trim();
  const query = useQuery(
    {
      queryKey: queryKeys.agents.acpSessionModes(name),
      enabled: Boolean(name),
      queryFn: () =>
        acpApi
          .sessionModes(name)
          .then((data) => data.modes ?? EMPTY_MODES)
          .catch(() => EMPTY_MODES),
    },
    qc,
  );

  return name ? (query.data ?? EMPTY_MODES) : EMPTY_MODES;
}
