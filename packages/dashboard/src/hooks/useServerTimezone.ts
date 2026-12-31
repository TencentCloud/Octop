import { useQuery } from "@tanstack/react-query";
import { octopSettingsApi } from "../api/modules/settings";
import { queryClient, useAppQueryClient } from "../query/queryClient";
import { queryKeys } from "../query/queryKeys";

export const DEFAULT_SERVER_TIMEZONE = "UTC";

/**
 * Map one `GET /api/settings/timezone` outcome onto the value to render and the
 * value to remember for the rest of the session.
 *
 * A failed fetch caches nothing, so the next mount retries instead of pinning
 * the fallback - the same contract as `applyUploadLimitFetchResult`.
 */
export function applyTimezoneFetchResult(
  result: { ok: true; timezone: unknown } | { ok: false },
): {
  cache: string | null;
  value: string;
} {
  if (!result.ok) {
    return { cache: null, value: DEFAULT_SERVER_TIMEZONE };
  }
  const timezone =
    typeof result.timezone === "string" ? result.timezone.trim() : "";
  const value = timezone || DEFAULT_SERVER_TIMEZONE;
  return { cache: value, value };
}

/** Remember a timezone that arrived with a public payload, before the settings fetch. */
export function primeServerTimezone(timezone: string): void {
  const value = timezone.trim();
  if (!value) return;
  const existing = queryClient.getQueryData<string>(
    queryKeys.server.timezone(),
  );
  if (existing) return;
  queryClient.setQueryData(queryKeys.server.timezone(), value);
}

/** Server timezone from config.json `default_timezone` (via GET /api/settings/timezone). */
export function useServerTimezone(): string {
  const qc = useAppQueryClient();
  const query = useQuery(
    {
      queryKey: queryKeys.server.timezone(),
      staleTime: Infinity,
      queryFn: async () => {
        const settings = await octopSettingsApi.timezone();
        const next = applyTimezoneFetchResult({
          ok: true,
          timezone: settings.timezone,
        });
        return next.value;
      },
      retry: false,
    },
    qc,
  );

  return query.data ?? DEFAULT_SERVER_TIMEZONE;
}
