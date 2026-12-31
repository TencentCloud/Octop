import { useQuery } from "@tanstack/react-query";
import { octopSettingsApi } from "../api/modules/settings";
import { useAppQueryClient } from "../query/queryClient";
import { queryKeys } from "../query/queryKeys";

export const DEFAULT_MAX_UPLOAD_MB = 100;
export const DEFAULT_MAX_UPLOAD_BYTES = DEFAULT_MAX_UPLOAD_MB * 1024 * 1024;

export function applyUploadLimitFetchResult(
  result: { ok: true; bytes: unknown } | { ok: false },
): {
  cache: number | null;
  value: number;
} {
  if (!result.ok) {
    return { cache: null, value: DEFAULT_MAX_UPLOAD_BYTES };
  }
  const bytes = Number(result.bytes);
  const value =
    Number.isFinite(bytes) && bytes > 0 ? bytes : DEFAULT_MAX_UPLOAD_BYTES;
  return { cache: value, value };
}

/** Upload size limit from config.json `max_upload_mb` (via GET /api/settings/upload). */
export function useServerUploadLimit(): {
  maxUploadBytes: number;
  maxUploadMb: number;
} {
  const qc = useAppQueryClient();
  const query = useQuery(
    {
      queryKey: queryKeys.server.uploadLimit(),
      staleTime: Infinity,
      queryFn: async () => {
        const settings = await octopSettingsApi.upload();
        const next = applyUploadLimitFetchResult({
          ok: true,
          bytes: settings.max_upload_bytes,
        });
        return next.value;
      },
      retry: false,
    },
    qc,
  );

  const maxUploadBytes = query.data ?? DEFAULT_MAX_UPLOAD_BYTES;
  return {
    maxUploadBytes,
    maxUploadMb: Math.max(1, Math.round(maxUploadBytes / (1024 * 1024))),
  };
}
