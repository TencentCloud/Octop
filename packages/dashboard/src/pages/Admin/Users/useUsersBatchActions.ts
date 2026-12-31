import { useCallback, useMemo, useState } from "react";
import { Form } from "@octop/ui";
import type { TFunction } from "i18next";
import { showConfirmModal } from "@/utils/confirmModal";
import {
  type BatchAction,
  type BatchMaxAgentsFormValues,
  type BatchTokenFormValues,
  type UserRow,
} from "./userListModel";
import {
  reportUsersBatchResult,
  runUsersBatchRequest,
} from "./userListActions";

export function useUsersBatchActions({
  filteredRows,
  refreshUsers,
  t,
}: {
  filteredRows: UserRow[];
  refreshUsers: () => Promise<void>;
  t: TFunction;
}) {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [batchTokenOpen, setBatchTokenOpen] = useState(false);
  const [batchTokenForm] = Form.useForm<BatchTokenFormValues>();
  const [batchMaxAgentsOpen, setBatchMaxAgentsOpen] = useState(false);
  const [batchMaxAgentsForm] = Form.useForm<BatchMaxAgentsFormValues>();

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedVisibleCount = useMemo(
    () => filteredRows.filter((row) => selectedIdSet.has(row.id)).length,
    [filteredRows, selectedIdSet],
  );

  const clearSelection = useCallback(() => setSelectedIds([]), []);

  const toggleSelectOne = useCallback((id: number, checked: boolean) => {
    setSelectedIds((prev) => {
      if (checked) {
        return prev.includes(id) ? prev : [...prev, id];
      }
      return prev.filter((item) => item !== id);
    });
  }, []);

  const setSelectAllVisible = useCallback(
    (checked: boolean) => {
      const visibleIds = filteredRows.map((row) => row.id);
      setSelectedIds((prev) => {
        if (checked) {
          const next = new Set(prev);
          for (const id of visibleIds) next.add(id);
          return Array.from(next);
        }
        const drop = new Set(visibleIds);
        return prev.filter((id) => !drop.has(id));
      });
    },
    [filteredRows],
  );

  const reportBatchResult = useCallback(
    (body: Parameters<typeof reportUsersBatchResult>[0]) =>
      reportUsersBatchResult(body, t),
    [t],
  );

  const runBatch = useCallback(
    async (
      action: BatchAction,
      options?: {
        token_quota?: number | null;
        token_period?: string | null;
        max_agents?: number | null;
      },
    ) => {
      await runUsersBatchRequest({
        selectedIds,
        action,
        options,
        setBatchSubmitting,
        onSuccess: () => {
          clearSelection();
          setBatchTokenOpen(false);
          batchTokenForm.resetFields();
          setBatchMaxAgentsOpen(false);
          batchMaxAgentsForm.resetFields();
          void refreshUsers();
        },
        t,
      });
    },
    [
      selectedIds,
      clearSelection,
      batchTokenForm,
      batchMaxAgentsForm,
      refreshUsers,
      t,
    ],
  );

  const confirmBatchAction = (
    action: Extract<BatchAction, "enable" | "disable" | "delete">,
  ) => {
    if (selectedIds.length === 0) return;
    const titles = {
      enable: "adminUsers.batchEnableConfirm",
      disable: "adminUsers.batchDisableConfirm",
      delete: "adminUsers.batchDeleteConfirm",
    } as const;
    const hints = {
      enable: "adminUsers.batchEnableHint",
      disable: "adminUsers.batchDisableHint",
      delete: "adminUsers.batchDeleteHint",
    } as const;
    const okLabels = {
      enable: t("adminUsers.batchEnable"),
      disable: t("adminUsers.batchDisable"),
      delete: t("common.delete"),
    } as const;
    showConfirmModal({
      title: t(titles[action], { count: selectedIds.length }),
      content: t(hints[action]),
      okType: action === "delete" ? "danger" : "primary",
      okText: okLabels[action],
      cancelText: t("common.cancel"),
      onOk: () => runBatch(action),
    });
  };

  const openBatchToken = () => {
    batchTokenForm.setFieldsValue({
      limit_token_quota: true,
      token_quota: 10_000_000,
      token_period: "lifetime",
    });
    setBatchTokenOpen(true);
  };

  const submitBatchToken = async (values: BatchTokenFormValues) => {
    await runBatch("set_token_quota", {
      token_quota: values.limit_token_quota
        ? (values.token_quota ?? null)
        : null,
      token_period: values.limit_token_quota
        ? values.token_period === "daily" || values.token_period === "monthly"
          ? values.token_period
          : null
        : null,
    });
  };

  const openBatchMaxAgents = () => {
    batchMaxAgentsForm.setFieldsValue({
      limit_max_agents: true,
      max_agents: 5,
    });
    setBatchMaxAgentsOpen(true);
  };

  const submitBatchMaxAgents = async (values: BatchMaxAgentsFormValues) => {
    await runBatch("set_max_agents", {
      max_agents: values.limit_max_agents ? (values.max_agents ?? null) : null,
    });
  };

  return {
    selectedIds,
    setSelectedIds,
    batchSubmitting,
    setBatchSubmitting,
    batchTokenOpen,
    setBatchTokenOpen,
    batchTokenForm,
    batchMaxAgentsOpen,
    setBatchMaxAgentsOpen,
    batchMaxAgentsForm,
    selectedIdSet,
    selectedVisibleCount,
    clearSelection,
    toggleSelectOne,
    setSelectAllVisible,
    reportBatchResult,
    runBatch,
    confirmBatchAction,
    openBatchToken,
    submitBatchToken,
    openBatchMaxAgents,
    submitBatchMaxAgents,
  };
}
