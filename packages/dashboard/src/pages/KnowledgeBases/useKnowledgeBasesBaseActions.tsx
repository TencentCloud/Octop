import { message, Modal } from "@octop/ui";
import { useEffect } from "react";
import type { MenuProps } from "@octop/ui";
import { Lock, MessageSquarePlus, Pencil, Trash2 } from "lucide-react";
import {
  knowledgeBasesApi,
  type KnowledgeBase,
  type KnowledgeBaseConfig,
} from "@/api/modules/knowledgeBases";
import { apiErrorMessage } from "@/utils/apiError";
import { setPendingAttachKnowledgeBaseId } from "../Chat/utils/pendingAttachKnowledgeBase";
import {
  defaultKnowledgeBaseConfig,
  normalizeKnowledgeBaseConfig,
  validateKnowledgeBaseConfigClient,
} from "./KnowledgeBaseConfigFields";
import {
  type BaseFormValues,
  type BaseView,
  canManageKnowledgeBase,
  isKnowledgeOwner,
} from "./knowledgeBasesShared";
import type { KnowledgeBasesState } from "./useKnowledgeBasesState";
import type { KnowledgeBasesDerived } from "./useKnowledgeBasesDerived";
import type { KnowledgeBasesLoaders } from "./useKnowledgeBasesLoaders";

export function useKnowledgeBasesBaseActions(
  kbPage: KnowledgeBasesState & KnowledgeBasesDerived & KnowledgeBasesLoaders,
) {
  const {
    atBaseLimit,
    baseConfig,
    baseForm,
    baseGroupIds,
    baseVisibility,
    privateOnly,
    capability,
    defaultOpenChecked,
    detailRequestGate,
    editingBaseId,
    featureBackend,
    featureModel,
    limits,
    loadBases,
    loadCapability,
    loadDetail,
    navigate,
    pendingAvatarFile,
    clearDocumentFilters,
    resetBrowserCaches,
    selected,
    setBaseConfig,
    setBaseDrawerOpen,
    setBaseGroupIds,
    setBaseView,
    setBaseVisibility,
    setBases,
    setCurrentFolder,
    setDefaultOpenChecked,
    setDetailLoading,
    setDocuments,
    setEditingBaseId,
    setInBase,
    setOnnxProbe,
    setPendingAvatarFile,
    setRefreshing,
    setSelected,
    t,
    usable,
    user,
  } = kbPage;
  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        loadBases(),
        loadCapability(),
        selected ? loadDetail(selected.id) : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const openBase = (base: KnowledgeBase, view: BaseView) => {
    setInBase(true);
    setBaseView(view);
    if (base.id !== selected?.id) {
      resetBrowserCaches();
      setSelected(base);
      setDocuments([]);
      setCurrentFolder("");
      void loadDetail(base.id, { skipDocuments: view !== "docs" });
    }
  };

  const selectBase = (base: KnowledgeBase) => openBase(base, "docs");

  const openBaseGraph = (base: KnowledgeBase) => openBase(base, "graph");

  const leaveBase = () => {
    clearDocumentFilters();
    setInBase(false);
    setBaseView("docs");
    setCurrentFolder("");
  };

  const openCreate = () => {
    if (atBaseLimit) {
      message.warning(
        t("knowledgeBases.baseLimitReached", {
          count: limits.max_bases_per_owner,
        }),
      );
      return;
    }
    setPendingAvatarFile(null);
    baseForm.setFieldsValue({
      name: "",
      description: "",
      icon_name: "book-open",
      icon_url: "",
      max_documents: 100,
    });
    setDefaultOpenChecked(false);
    setBaseVisibility("owner");
    setBaseGroupIds([]);
    setBaseConfig(defaultKnowledgeBaseConfig());
    setEditingBaseId(null);
    setBaseDrawerOpen(true);
  };

  const openEdit = (base: KnowledgeBase) => {
    setPendingAvatarFile(null);
    baseForm.setFieldsValue({
      name: base.name,
      description: base.description,
      icon_name: base.icon_name || undefined,
      icon_url: base.icon_url || "",
      max_documents: base.max_documents,
    });
    setDefaultOpenChecked(base.default_open);
    setBaseVisibility(base.visibility ?? (base.shared ? "all" : "owner"));
    setBaseGroupIds(base.group_ids ?? []);
    setBaseConfig({
      ...defaultKnowledgeBaseConfig(),
      ...base.config,
      index: {
        ...defaultKnowledgeBaseConfig().index,
        ...base.config?.index,
      },
      query: {
        ...defaultKnowledgeBaseConfig().query,
        ...base.config?.query,
      },
    });
    setEditingBaseId(base.id);
    setBaseDrawerOpen(true);
  };

  const saveBase = async () => {
    const editingId = editingBaseId;
    let values: BaseFormValues;
    try {
      values = await baseForm.validateFields();
    } catch {
      return;
    }
    const visibility = privateOnly ? "owner" : baseVisibility;
    if (visibility === "groups" && baseGroupIds.length === 0) {
      message.error(t("resourceVisibility.needGroup"));
      return;
    }
    const configError = validateKnowledgeBaseConfigClient(
      baseConfig,
      capability ?? undefined,
    );
    if (configError === "overlap") {
      message.error(t("knowledgeBases.chunkOverlapLimit"));
      return;
    }
    if (configError === "candidateK") {
      message.error(t("knowledgeBases.rerankCandidateKLimit"));
      return;
    }
    const avatarFile = pendingAvatarFile;
    const payload = {
      ...values,
      // Blob previews are local-only; upload runs after create/update.
      icon_url: avatarFile
        ? ""
        : values.icon_url?.startsWith("blob:")
          ? ""
          : values.icon_url?.trim() || "",
      default_open: defaultOpenChecked,
      shared: visibility !== "owner",
      visibility,
      group_ids: privateOnly ? [] : baseGroupIds,
      config: normalizeKnowledgeBaseConfig(baseConfig),
    };
    try {
      let next = editingId
        ? await knowledgeBasesApi.update(editingId, payload)
        : await knowledgeBasesApi.create(payload);
      // Close before follow-up refresh so a later load error cannot leave the drawer open.
      setBaseDrawerOpen(false);
      setEditingBaseId(null);
      setPendingAvatarFile(null);
      if (avatarFile) {
        try {
          const uploaded = await knowledgeBasesApi.uploadAvatar(
            next.id,
            avatarFile,
          );
          next = { ...next, icon_url: uploaded.icon_url };
        } catch {
          message.warning(t("knowledgeBases.avatarUploadLater"));
        }
      }
      message.success(
        t(editingId ? "knowledgeBases.updated" : "knowledgeBases.created"),
      );
      await loadBases();
      if (editingId) {
        if (selected?.id === next.id) await loadDetail(next.id);
      } else {
        setInBase(true);
        setBaseView("docs");
        await loadDetail(next.id);
      }
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.saveFailed"), t));
    }
  };

  const deleteBase = async (base: KnowledgeBase) => {
    const deletedId = base.id;
    const deletingSelected = deletedId === selected?.id;
    if (deletingSelected) {
      detailRequestGate.current.begin();
      resetBrowserCaches();
      setSelected(null);
      setDocuments([]);
      setDetailLoading(false);
      setInBase(false);
      setBaseView("docs");
    }
    try {
      await knowledgeBasesApi.delete(deletedId);
      const rows = await knowledgeBasesApi.list();
      setBases(rows);
      message.success(t("knowledgeBases.deleted"));
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.deleteFailed"), t),
      );
    }
  };

  const confirmDeleteBase = (base: KnowledgeBase) => {
    Modal.confirm({
      title: t("knowledgeBases.deleteConfirm"),
      okText: t("common.delete"),
      cancelText: t("common.cancel"),
      okButtonProps: { danger: true },
      onOk: () => deleteBase(base),
    });
  };

  const canMakePrivate = (base: KnowledgeBase) =>
    usable && privateOnly && base.shared && isKnowledgeOwner(base, user);

  const canWriteBase = (base: KnowledgeBase) =>
    usable && canManageKnowledgeBase(base, user);

  const confirmMakePrivate = (base: KnowledgeBase) => {
    modal.confirm({
      title: t("knowledgeBases.makePrivateConfirm", { name: base.name }),
      okText: t("knowledgeBases.makePrivate"),
      cancelText: t("common.cancel"),
      onOk: async () => {
        try {
          const updated = await knowledgeBasesApi.update(base.id, {
            visibility: "owner",
          });
          setBases((rows) =>
            rows.map((row) => (row.id === updated.id ? updated : row)),
          );
          setSelected((current) =>
            current?.id === updated.id ? updated : current,
          );
        } catch (error) {
          message.error(
            apiErrorMessage(error, t("knowledgeBases.saveFailed"), t),
          );
        }
      },
    });
  };

  const addBaseToChat = (base: KnowledgeBase) => {
    setPendingAttachKnowledgeBaseId(base.id);
    navigate("/chat", { state: { attachKnowledgeBaseId: base.id } });
  };

  const baseMenuItems = (base: KnowledgeBase): MenuProps["items"] => {
    const items: MenuProps["items"] = [];
    if (usable) {
      items.push({
        key: "addToChat",
        icon: <MessageSquarePlus size={14} />,
        label: t("knowledgeBases.addToChat"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          addBaseToChat(base);
        },
      });
    }
    if (canMakePrivate(base)) {
      items.push({
        key: "makePrivate",
        icon: <Lock size={14} />,
        label: t("knowledgeBases.makePrivate"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          confirmMakePrivate(base);
        },
      });
    }
    if (canWriteBase(base)) {
      if (items.length > 0) {
        items.push({ type: "divider" });
      }
      items.push(
        {
          key: "edit",
          icon: <Pencil size={14} />,
          label: t("common.edit"),
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            openEdit(base);
          },
        },
        {
          key: "delete",
          icon: <Trash2 size={14} />,
          label: t("common.delete"),
          danger: true,
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            confirmDeleteBase(base);
          },
        },
      );
    }
    return items;
  };

  // A probe describes one model; drop it as soon as the draft points elsewhere.
  useEffect(() => {
    setOnnxProbe(null);
  }, [featureModel, featureBackend, setOnnxProbe]);

  const applyBaseConfig = async (
    baseId: string,
    config: KnowledgeBaseConfig,
  ) => {
    try {
      const updated = await knowledgeBasesApi.update(baseId, { config });
      setBases((prev) =>
        prev.map((row) => (row.id === updated.id ? updated : row)),
      );
      if (selected?.id === updated.id) {
        setSelected(updated);
      }
      message.success(t("knowledgeBases.hitTestApplySuccess"));
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.hitTestApplyFailed"), t),
      );
      throw error;
    }
  };

  return {
    applyBaseConfig,
    refresh,
    openBase,
    selectBase,
    openBaseGraph,
    leaveBase,
    openCreate,
    openEdit,
    saveBase,
    deleteBase,
    confirmDeleteBase,
    canMakePrivate,
    canWriteBase,
    confirmMakePrivate,
    addBaseToChat,
    baseMenuItems,
  };
}

export type KnowledgeBasesBaseActions = ReturnType<
  typeof useKnowledgeBasesBaseActions
>;
