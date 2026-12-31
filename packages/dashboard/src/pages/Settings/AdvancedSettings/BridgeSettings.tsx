import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Form } from "@octop/ui";
import { message } from "@/utils/message";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";

import { type ResourceAudience } from "@/utils/resourceAudience";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import { useAgent } from "@/context/AgentContext";
import { useCardTableView } from "@/hooks/useCardTableView";
import { useIsMobile } from "@/hooks/useIsMobile";
import { apiErrorMessage } from "@/utils/apiError";
import {
  bridgeApi,
  type BridgeConnection,
  type BridgeProbeResult,
  type BridgeRemoteAgent,
} from "@/api/modules/bridge";
import { BridgeConnectionList } from "./BridgeConnectionList";
import { BridgeDrawers } from "./BridgeDrawers";
import {
  DEFAULT_BRIDGE_ICON,
  MAX_BRIDGE_CONNECTIONS,
  isInboundConnection,
  visibilityFields,
  visibilityFromRow,
  type BridgeScope,
} from "./bridgeWidgets";
import { type ConnectionActions } from "./bridgeConnectionCard";

export default function BridgeSettingsPanel({
  asPage = false,
  createOnly = false,
  onDismiss,
}: {
  asPage?: boolean;
  /** Chat nav: only the add drawer, no jump to the bridge page. */
  createOnly?: boolean;
  onDismiss?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const { refresh: refreshAgents } = useAgent((state) => ({
    refresh: state.refresh,
  }));
  const { viewMode, setViewMode, showCardView } = useCardTableView("card");
  const [audience, setAudience] = useState<ResourceAudience>("all");
  const [scope, setScope] = useState<BridgeScope>("all");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  const [rows, setRows] = useState<BridgeConnection[]>([]);
  const [agentsByConn, setAgentsByConn] = useState<
    Record<string, BridgeRemoteAgent[]>
  >({});
  const [createOpen, setCreateOpen] = useState(createOnly);
  const [creating, setCreating] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<BridgeProbeResult | null>(
    null,
  );
  const [form] = Form.useForm();
  const createIconName = Form.useWatch("icon_name", form);
  const createIconUrl = Form.useWatch("icon_url", form);
  const [pendingCreateAvatar, setPendingCreateAvatar] = useState<File | null>(
    null,
  );
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editProbing, setEditProbing] = useState(false);
  const [editProbeResult, setEditProbeResult] =
    useState<BridgeProbeResult | null>(null);
  const [editTarget, setEditTarget] = useState<BridgeConnection | null>(null);
  const [editForm] = Form.useForm();
  const editIconName = Form.useWatch("icon_name", editForm);
  const editIconUrl = Form.useWatch("icon_url", editForm);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [createVisibility, setCreateVisibility] =
    useState<ResourceVisibilityMode>("owner");
  const [createGroupIds, setCreateGroupIds] = useState<string[]>([]);
  const [editVisibility, setEditVisibility] =
    useState<ResourceVisibilityMode>("owner");
  const [editGroupIds, setEditGroupIds] = useState<string[]>([]);

  const createFromQuery = searchParams.get("create") === "1";
  const consumedCreateQuery = useRef(false);
  useEffect(() => {
    if (!createFromQuery || loading || consumedCreateQuery.current) return;
    consumedCreateQuery.current = true;
    if (rows.length >= MAX_BRIDGE_CONNECTIONS) {
      message.warning(
        t("advancedSettings.bridge.addDisabled", {
          limit: MAX_BRIDGE_CONNECTIONS,
        }),
      );
    } else {
      setCreateOpen(true);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    setSearchParams(next, { replace: true });
  }, [createFromQuery, loading, rows.length, searchParams, setSearchParams, t]);

  useEffect(() => {
    if (!createOnly || loading) return;
    if (rows.length < MAX_BRIDGE_CONNECTIONS) return;
    message.warning(
      t("advancedSettings.bridge.addDisabled", {
        limit: MAX_BRIDGE_CONNECTIONS,
      }),
    );
    onDismiss?.();
  }, [createOnly, loading, onDismiss, rows.length, t]);

  const closeCreateDrawer = () => {
    setCreateOpen(false);
    setProbeResult(null);
    setPendingCreateAvatar(null);
    setCreateVisibility("owner");
    setCreateGroupIds([]);
    form.resetFields();
    if (createOnly) onDismiss?.();
  };

  const openEditDrawer = useCallback(
    (row: BridgeConnection) => {
      setEditTarget(row);
      setEditProbeResult(null);
      const share = visibilityFromRow(row);
      setEditVisibility(share.visibility);
      setEditGroupIds(share.groupIds);
      editForm.setFieldsValue({
        display_name: row.display_name,
        notes:
          row.notes?.trim() ||
          (isInboundConnection(row)
            ? t("advancedSettings.bridge.inboundHint")
            : ""),
        icon_name: row.icon_name || DEFAULT_BRIDGE_ICON,
        icon_url: row.icon_url || "",
        peer_base_url: row.peer_base_url,
        peer_username: row.peer_username,
        password: "",
      });
      setEditOpen(true);
    },
    [editForm, t],
  );

  const closeEditDrawer = () => {
    setEditOpen(false);
    setEditTarget(null);
    setEditProbeResult(null);
    setEditVisibility("owner");
    setEditGroupIds([]);
    editForm.resetFields();
  };

  const reload = useCallback(
    async (opts?: { silent?: boolean }) => {
      const silent = Boolean(opts?.silent);
      if (!silent) setLoading(true);
      try {
        const list = (await bridgeApi.list()).filter((row) => !row.device_role);
        setRows(list);
        const next: Record<string, BridgeRemoteAgent[]> = {};
        await Promise.all(
          list
            .filter((c) => c.status === "connected")
            .map(async (c) => {
              try {
                next[c.connection_id] = await bridgeApi.listAgents(
                  c.connection_id,
                );
              } catch {
                next[c.connection_id] = [];
              }
            }),
        );
        setAgentsByConn(next);
      } catch (err) {
        if (!silent) {
          message.error(
            apiErrorMessage(err, t("advancedSettings.bridge.loadFailed"), t),
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void reload();
    const timer = window.setInterval(() => {
      void reload({ silent: true });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [reload]);

  const onSaveEdit = async () => {
    if (!editTarget) return;
    try {
      const inbound = isInboundConnection(editTarget);
      const values = inbound
        ? await editForm.validateFields(["display_name", "notes", "icon_name"])
        : await editForm.validateFields();
      if (editVisibility === "groups" && editGroupIds.length === 0) {
        message.error(t("resourceVisibility.needGroup"));
        return;
      }
      setEditing(true);
      const password = String(values.password || "").trim();
      const share = visibilityFields(editVisibility, editGroupIds);
      await bridgeApi.patch(
        editTarget.connection_id,
        inbound
          ? {
              display_name: values.display_name,
              notes: values.notes ?? "",
              icon_name: values.icon_name || DEFAULT_BRIDGE_ICON,
              ...share,
            }
          : {
              display_name: values.display_name,
              notes: values.notes ?? "",
              icon_name: values.icon_name || DEFAULT_BRIDGE_ICON,
              peer_base_url: values.peer_base_url,
              peer_username: values.peer_username,
              ...(password ? { password } : {}),
              ...share,
            },
      );
      message.success(t("advancedSettings.bridge.editSaved"));
      closeEditDrawer();
      await reload({ silent: true });
      await refreshAgents({ silent: true, force: true });
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(
        apiErrorMessage(err, t("advancedSettings.bridge.editFailed"), t),
      );
    } finally {
      setEditing(false);
    }
  };

  const onEditProbe = async () => {
    if (!editTarget) return;
    try {
      const values = await editForm.validateFields([
        "peer_base_url",
        "peer_username",
      ]);
      const password = String(editForm.getFieldValue("password") || "").trim();
      if (!password && !editTarget.has_password) {
        message.warning(t("advancedSettings.bridge.passwordRequired"));
        return;
      }
      setEditProbing(true);
      const result = await bridgeApi.probeConnection(editTarget.connection_id, {
        peer_base_url: values.peer_base_url,
        peer_username: values.peer_username,
        ...(password ? { password } : {}),
      });
      setEditProbeResult(result);
      message.success(
        t("advancedSettings.bridge.probeOk", { count: result.agent_count }),
      );
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      setEditProbeResult(null);
      message.error(
        apiErrorMessage(err, t("advancedSettings.bridge.probeFailed"), t),
      );
    } finally {
      setEditProbing(false);
    }
  };

  const onCreate = async () => {
    try {
      const values = await form.validateFields();
      if (createVisibility === "groups" && createGroupIds.length === 0) {
        message.error(t("resourceVisibility.needGroup"));
        return;
      }
      setCreating(true);
      const created = await bridgeApi.create({
        peer_base_url: values.peer_base_url,
        peer_username: values.peer_username,
        password: values.password,
        display_name: values.display_name,
        notes: values.notes || undefined,
        icon_name: values.icon_name || DEFAULT_BRIDGE_ICON,
        ...visibilityFields(createVisibility, createGroupIds),
        connect: true,
      });
      if (pendingCreateAvatar) {
        try {
          await bridgeApi.uploadAvatar(
            created.connection_id,
            pendingCreateAvatar,
          );
        } catch {
          message.warning(t("advancedSettings.bridge.avatarUploadLater"));
        }
      }
      message.success(t("advancedSettings.bridge.created"));
      closeCreateDrawer();
      await reload({ silent: true });
      await refreshAgents({ silent: true, force: true });
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(
        apiErrorMessage(err, t("advancedSettings.bridge.createFailed"), t),
      );
    } finally {
      setCreating(false);
    }
  };

  const onProbe = async () => {
    try {
      const values = await form.validateFields([
        "peer_base_url",
        "peer_username",
        "password",
      ]);
      setProbing(true);
      const result = await bridgeApi.probe({
        peer_base_url: values.peer_base_url,
        peer_username: values.peer_username,
        password: values.password,
      });
      setProbeResult(result);
      message.success(
        t("advancedSettings.bridge.probeOk", { count: result.agent_count }),
      );
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      setProbeResult(null);
      message.error(
        apiErrorMessage(err, t("advancedSettings.bridge.probeFailed"), t),
      );
    } finally {
      setProbing(false);
    }
  };

  const replaceRow = useCallback((updated: BridgeConnection) => {
    setRows((prev) =>
      prev.map((item) =>
        item.connection_id === updated.connection_id ? updated : item,
      ),
    );
  }, []);

  const syncConnectionAgents = useCallback(
    async (updated: BridgeConnection) => {
      if (updated.status !== "connected") {
        setAgentsByConn((prev) => {
          if (!(updated.connection_id in prev)) return prev;
          const next = { ...prev };
          delete next[updated.connection_id];
          return next;
        });
        return;
      }
      try {
        const agents = await bridgeApi.listAgents(updated.connection_id);
        setAgentsByConn((prev) => ({
          ...prev,
          [updated.connection_id]: agents,
        }));
      } catch {
        setAgentsByConn((prev) => ({
          ...prev,
          [updated.connection_id]: [],
        }));
      }
    },
    [],
  );

  const refreshRow = useCallback(
    async (connectionId: string) => {
      try {
        const updated = await bridgeApi.get(connectionId);
        replaceRow(updated);
        await syncConnectionAgents(updated);
      } catch {
        // The 5s poll reconciles if this single-row read fails.
      }
    },
    [replaceRow, syncConnectionAgents],
  );

  const runOnRow = useCallback(
    async (connectionId: string, task: () => Promise<void>) => {
      if (busyRef.current) return;
      busyRef.current = connectionId;
      setBusyId(connectionId);
      try {
        await task();
      } finally {
        busyRef.current = null;
        setBusyId(null);
      }
    },
    [],
  );

  const actions = useMemo<ConnectionActions>(
    () => ({
      busyId,
      onConnect: (row) =>
        runOnRow(row.connection_id, async () => {
          try {
            const updated = await bridgeApi.connect(row.connection_id);
            replaceRow(updated);
            await syncConnectionAgents(updated);
            await refreshAgents({ silent: true, force: true });
          } catch (err) {
            message.error(
              apiErrorMessage(
                err,
                t("advancedSettings.bridge.createFailed"),
                t,
              ),
            );
            await refreshRow(row.connection_id);
          }
        }),
      onDisconnect: (row) =>
        runOnRow(row.connection_id, async () => {
          try {
            const updated = await bridgeApi.disconnect(row.connection_id);
            replaceRow(updated);
            await syncConnectionAgents(updated);
            await refreshAgents({ silent: true, force: true });
          } catch (err) {
            message.error(
              apiErrorMessage(err, t("advancedSettings.bridge.loadFailed"), t),
            );
            await refreshRow(row.connection_id);
          }
        }),
      onDelete: (row) =>
        runOnRow(row.connection_id, async () => {
          try {
            await bridgeApi.remove(row.connection_id);
            setRows((prev) =>
              prev.filter((item) => item.connection_id !== row.connection_id),
            );
            setAgentsByConn((prev) => {
              if (!(row.connection_id in prev)) return prev;
              const next = { ...prev };
              delete next[row.connection_id];
              return next;
            });
            message.success(t("advancedSettings.bridge.deleted"));
            await refreshAgents({ silent: true, force: true });
          } catch (err) {
            message.error(
              apiErrorMessage(
                err,
                t("advancedSettings.bridge.deleteFailed"),
                t,
              ),
            );
          }
        }),
      onEdit: (row) => {
        openEditDrawer(row);
      },
      onToggleAutoReconnect: (row, enabled) =>
        runOnRow(row.connection_id, async () => {
          try {
            const updated = await bridgeApi.patch(row.connection_id, {
              auto_reconnect: enabled,
            });
            replaceRow(updated);
          } catch (err) {
            message.error(
              apiErrorMessage(err, t("advancedSettings.bridge.loadFailed"), t),
            );
          }
        }),
      onOpenAgent: (agentId) => {
        navigate(`/chat/${encodeURIComponent(agentId)}`);
      },
    }),
    [
      busyId,
      navigate,
      openEditDrawer,
      refreshAgents,
      refreshRow,
      replaceRow,
      runOnRow,
      syncConnectionAgents,
      t,
    ],
  );

  const atConnectionLimit = rows.length >= MAX_BRIDGE_CONNECTIONS;

  return (
    <>
      <BridgeConnectionList
        asPage={asPage}
        createOnly={createOnly}
        actions={actions}
        agentsByConn={agentsByConn}
        audience={audience}
        setAudience={setAudience}
        loading={loading}
        refreshing={refreshing}
        setRefreshing={setRefreshing}
        reload={reload}
        rows={rows}
        scope={scope}
        setScope={setScope}
        setCreateOpen={setCreateOpen}
        viewMode={viewMode}
        setViewMode={setViewMode}
        showCardView={showCardView}
      />
      <BridgeDrawers
        atConnectionLimit={atConnectionLimit}
        avatarBusy={avatarBusy}
        closeCreateDrawer={closeCreateDrawer}
        closeEditDrawer={closeEditDrawer}
        createGroupIds={createGroupIds}
        createIconName={createIconName}
        createIconUrl={createIconUrl}
        createOpen={createOpen}
        createVisibility={createVisibility}
        creating={creating}
        editForm={editForm}
        editGroupIds={editGroupIds}
        editIconName={editIconName}
        editIconUrl={editIconUrl}
        editOpen={editOpen}
        editProbeResult={editProbeResult}
        editProbing={editProbing}
        editTarget={editTarget}
        editVisibility={editVisibility}
        editing={editing}
        form={form}
        isMobile={isMobile}
        onCreate={onCreate}
        onEditProbe={onEditProbe}
        onProbe={onProbe}
        onSaveEdit={onSaveEdit}
        pendingCreateAvatar={pendingCreateAvatar}
        probeResult={probeResult}
        probing={probing}
        setAvatarBusy={setAvatarBusy}
        setCreateGroupIds={setCreateGroupIds}
        setCreateVisibility={setCreateVisibility}
        setEditGroupIds={setEditGroupIds}
        setEditTarget={setEditTarget}
        setEditVisibility={setEditVisibility}
        setPendingCreateAvatar={setPendingCreateAvatar}
      />
    </>
  );
}
