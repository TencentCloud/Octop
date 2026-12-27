/**
 * Per-agent channels hook.
 *
 * Drives octop's ``/agents/{aid}/channels`` CRUD + ``/test`` endpoints with
 * finnie-style state management (loading flag, in-place optimistic updates,
 * antd ``message`` toasts). Drop-in replacement for finnie's flat-config
 * ``useChannels`` — the page-level component need only swap the data shape
 * (a list of ``ChannelRow`` per agent, keyed by id, instead of a
 * ``ChannelKind → SingleChannelConfig`` map).
 */
import { useCallback, useMemo, type SetStateAction, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { request } from "@/api/request";
import { useAppQueryClient } from "@/query/queryClient";
import { queryKeys } from "@/query/queryKeys";
import { apiErrorMessage } from "@/utils/apiError";
import { showApiError } from "@/utils/showApiToast";

import { message } from "@/utils/message";

export interface ChannelManagedConnector {
  instance_id: string;
  kind: string;
  mcp_server_name: string;
  display_name: string;
  status:
    | "ready"
    | "installing_cli"
    | "awaiting_auth"
    | "cli_missing"
    | "failed";
  auto_attached: boolean;
  cli_installed: boolean;
  cli_installing: boolean;
  install_command: string;
  error?: string | null;
}

export interface ChannelRow {
  id: string;
  agent_id: string;
  kind: string;
  name: string;
  enabled: boolean;
  managed_connector?: ChannelManagedConnector | null;
  runtime?: {
    connected: boolean;
    error?: string | null;
    updated_at?: number;
    last_inbound_at?: number | null;
    last_outbound_at?: number | null;
    reconnect_count?: number;
    last_reconnect_at?: number | null;
    dropped_duplicate?: number;
    dropped_stale?: number;
  };
}

/** Full channel row including its ``config`` blob — populated by GET /channels/{id}. */
export interface ChannelDetail extends ChannelRow {
  config?: Record<string, unknown>;
  /** Secret field names that are stored but omitted from ``config``. */
  secrets_set?: string[];
}

export interface ChannelCreateBody {
  kind: string;
  name: string;
  config?: Record<string, unknown>;
}

export interface ChannelPatchBody {
  kind?: string;
  name?: string;
  config?: Record<string, unknown>;
  enabled?: boolean;
}

const EMPTY_CHANNELS: ChannelRow[] = [];

export function useChannels(agentId: string | null) {
  const { t } = useTranslation();
  const qc = useAppQueryClient();
  const queryKey = useMemo(() => queryKeys.channels.list(agentId), [agentId]);

  const query = useQuery(
    {
      queryKey,
      enabled: Boolean(agentId),
      queryFn: async () => {
        try {
          const data = await request<ChannelRow[]>(
            `/agents/${agentId}/channels`,
          );
          return data ?? [];
        } catch (error) {
          console.error("[Channels]", error);
          message.error(apiErrorMessage(error, t("channels.loadFailed"), t));
          throw error;
        }
      },
    },
    qc,
  );

  const channels = query.data ?? EMPTY_CHANNELS;
  const loading = Boolean(agentId) && query.isFetching;

  const fetchChannels = useCallback(async () => {
    if (!agentId) return;
    await qc.invalidateQueries({ queryKey });
  }, [agentId, qc, queryKey]);

  const setChannels = useCallback(
    (updater: SetStateAction<ChannelRow[]>) => {
      qc.setQueryData<ChannelRow[]>(queryKey, (prev) => {
        const current = prev ?? [];
        return typeof updater === "function" ? updater(current) : updater;
      });
    },
    [qc, queryKey],
  );

  const getChannel = useCallback(
    async (channelId: string): Promise<ChannelDetail | null> => {
      if (!agentId) return null;
      try {
        return await request<ChannelDetail>(
          `/agents/${agentId}/channels/${channelId}`,
        );
      } catch (error) {
        console.error("[Channels] Failed to fetch channel:", error);
        showApiError(error, t("channels.loadDetailFailed"), t);
        return null;
      }
    },
    [agentId, t],
  );

  const createChannel = useCallback(
    async (body: ChannelCreateBody): Promise<ChannelRow | null> => {
      if (!agentId) return null;
      try {
        const created = await request<ChannelRow>(
          `/agents/${agentId}/channels`,
          {
            method: "POST",
            body: JSON.stringify(body),
          },
        );
        setChannels((prev) => [...prev, created]);
        return created;
      } catch (error) {
        console.error("[Channels] Failed to create channel:", error);
        showApiError(error, t("channels.createFailed"), t);
        return null;
      }
    },
    [agentId, setChannels, t],
  );

  const updateChannel = useCallback(
    async (
      channelId: string,
      body: ChannelPatchBody,
    ): Promise<ChannelRow | null> => {
      if (!agentId) return null;
      try {
        const updated = await request<ChannelRow>(
          `/agents/${agentId}/channels/${channelId}`,
          {
            method: "PATCH",
            body: JSON.stringify(body),
          },
        );
        setChannels((prev) =>
          prev.map((c) => (c.id === channelId ? updated : c)),
        );
        return updated;
      } catch (error) {
        console.error("[Channels] Failed to update channel:", error);
        showApiError(error, t("channels.updateFailed"), t);
        return null;
      }
    },
    [agentId, setChannels, t],
  );

  const deleteChannel = useCallback(
    async (channelId: string): Promise<boolean> => {
      if (!agentId) return false;
      // Optimistic remove; restore from server fetch on failure.
      const previous = channels;
      setChannels((prev) => prev.filter((c) => c.id !== channelId));
      try {
        await request(`/agents/${agentId}/channels/${channelId}`, {
          method: "DELETE",
        });
        message.success(t("channels.deletedSuccess"));
        return true;
      } catch (error) {
        console.error("[Channels] Failed to delete channel:", error);
        setChannels(previous);
        showApiError(error, t("channels.deleteFailed"), t);
        return false;
      }
    },
    [agentId, channels, setChannels, t],
  );

  /** Probe a channel by starting/stopping it. Returns ``ok`` / ``error``. */
  const testChannel = useCallback(
    async (channelId: string): Promise<{ ok: boolean; error?: string }> => {
      if (!agentId) return { ok: false, error: "no agent" };
      try {
        return await request<{ ok: boolean; error?: string }>(
          `/agents/${agentId}/channels/${channelId}/test`,
          { method: "POST" },
        );
      } catch (error) {
        console.error("[Channels] Failed to probe channel:", error);
        return {
          ok: false,
          error: error instanceof Error ? error.message : "test failed",
        };
      }
    },
    [agentId],
  );

  /** Probe draft credentials without saving the channel row. */
  const probeChannelConfig = useCallback(
    async (
      kind: string,
      config: Record<string, unknown>,
      channelId?: string,
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!agentId) return { ok: false, error: "no agent" };
      try {
        return await request<{ ok: boolean; error?: string }>(
          `/agents/${agentId}/channels/probe`,
          {
            method: "POST",
            body: JSON.stringify({
              kind,
              config,
              ...(channelId ? { channel_id: channelId } : {}),
            }),
          },
        );
      } catch (error) {
        console.error("[Channels] Failed to probe channel config:", error);
        return {
          ok: false,
          error: error instanceof Error ? error.message : "probe failed",
        };
      }
    },
    [agentId],
  );

  const hasInstallingCli = channels.some(
    (c) => c.managed_connector?.status === "installing_cli",
  );

  useEffect(() => {
    if (!agentId || !hasInstallingCli) return;
    const timer = window.setInterval(() => {
      void fetchChannels();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [agentId, hasInstallingCli, fetchChannels]);

  return {
    channels,
    loading,
    fetchChannels,
    getChannel,
    createChannel,
    updateChannel,
    deleteChannel,
    testChannel,
    probeChannelConfig,
  };
}
