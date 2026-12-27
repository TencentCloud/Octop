import { message, Modal } from "@octop/ui";
import {
  knowledgeBasesApi,
  type KnowledgeAdvancedSettings,
} from "@/api/modules/knowledgeBases";
import { apiErrorMessage } from "@/utils/apiError";
import { formatSizeGb } from "@/utils/embeddingDownload";
import type { KnowledgeBasesState } from "./useKnowledgeBasesState";
import type { KnowledgeBasesDerived } from "./useKnowledgeBasesDerived";
import type { KnowledgeBasesLoaders } from "./useKnowledgeBasesLoaders";
import { useKnowledgeDepsInstall } from "./useKnowledgeDepsInstall";

export function useKnowledgeFeatureActions(
  kbPage: KnowledgeBasesState & KnowledgeBasesDerived & KnowledgeBasesLoaders,
) {
  const depsInstall = useKnowledgeDepsInstall(kbPage);
  const {
    applyOnnxDownloadProgress,
    capability,
    catalog,
    featureBackend,
    featureEnabled,
    featureEnabledDraft,
    featureModel,
    featureProviderId,
    graphEnabledDraft,
    graphModel,
    graphProviderId,
    loadEmbeddingOptions,
    loadGraphOptions,
    loadOcrOptions,
    loadRerankOptions,
    ocrBackend,
    ocrEnabledDraft,
    ocrModel,
    ocrProviderId,
    onnxExpandedRef,
    rerankEnabledDraft,
    rerankModel,
    rerankProviderId,
    setAdvancedSettingsSaving,
    setCapability,
    setDownloadProgress,
    setDownloadProgressLabel,
    setDownloadProgressModel,
    setDownloadProgressOpen,
    setFeatureBackend,
    setFeatureEnabledDraft,
    setFeatureModalOpen,
    setFeatureModel,
    setFeatureProviderId,
    setFeatureSaving,
    setGraphEnabledDraft,
    setGraphModel,
    setGraphProviderId,
    setOcrBackend,
    setOcrEnabledDraft,
    setOcrModel,
    setOcrProviderId,
    setOnnxDownloading,
    setOnnxExpanded,
    setOnnxProbe,
    setOnnxProbing,
    setRerankEnabledDraft,
    setRerankModel,
    setRerankProviderId,
    setSettingsTab,
    t,
    watchOnnxDownloadStatus,
  } = kbPage;
  const runOnnxProbe = async () => {
    if (!featureModel) return;
    setOnnxProbing(true);
    try {
      setOnnxProbe(await knowledgeBasesApi.testOnnx(featureModel));
    } catch (error) {
      setOnnxProbe({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setOnnxProbing(false);
    }
  };

  const saveFeature = async (confirmed = false) => {
    if (!featureEnabledDraft) {
      setFeatureSaving(true);
      try {
        setCapability(await knowledgeBasesApi.setFeature({ enabled: false }));
        message.success(t("knowledgeBases.featureDisabled"));
      } catch (error) {
        message.error(
          apiErrorMessage(error, t("knowledgeBases.featureSaveFailed"), t),
        );
      } finally {
        setFeatureSaving(false);
      }
      return;
    }
    if (!featureModel || (featureBackend === "remote" && !featureProviderId)) {
      return;
    }
    if (
      ocrEnabledDraft &&
      ocrBackend === "remote" &&
      (!ocrProviderId || !ocrModel)
    ) {
      return;
    }
    if (rerankEnabledDraft && (!rerankProviderId || !rerankModel)) {
      return;
    }
    if (graphEnabledDraft && (!graphProviderId || !graphModel)) {
      return;
    }
    if (
      featureBackend === "onnx" &&
      !catalog.find((model) => model.id === featureModel)?.downloaded
    ) {
      message.warning(t("knowledgeBases.downloadNeedModel"));
      return;
    }
    if (
      !confirmed &&
      capability?.feature_enabled &&
      (capability.backend !== featureBackend ||
        capability.selected_model !== featureModel ||
        capability.provider_id !==
          (featureBackend === "remote" ? featureProviderId : "") ||
        capability.ocr?.enabled !== ocrEnabledDraft ||
        capability.ocr?.backend !== ocrBackend ||
        (ocrEnabledDraft &&
          ocrBackend === "remote" &&
          (capability.ocr?.model !== ocrModel ||
            capability.ocr?.provider_id !== ocrProviderId)))
    ) {
      Modal.confirm({
        title: t("knowledgeBases.rebuildConfirmTitle"),
        content: t("knowledgeBases.rebuildConfirmDescription"),
        okText: t("common.confirm"),
        cancelText: t("common.cancel"),
        onOk: () => void saveFeature(true),
      });
      return;
    }
    setFeatureSaving(true);
    try {
      const next = await knowledgeBasesApi.setFeature({
        enabled: true,
        backend: featureBackend,
        model: featureModel,
        provider_id: featureBackend === "remote" ? featureProviderId : "",
        ocr_enabled: ocrEnabledDraft,
        ocr_backend: ocrBackend,
        ocr_model: ocrBackend === "remote" ? ocrModel : "rapidocr",
        ocr_provider_id: ocrBackend === "remote" ? ocrProviderId : "",
        rerank_enabled: rerankEnabledDraft,
        rerank_provider_id: rerankProviderId ?? "",
        rerank_model: rerankModel ?? "",
        graph_enabled: graphEnabledDraft,
        graph_provider_id: graphProviderId ?? "",
        graph_model: graphModel ?? "",
      });
      setCapability(next);
      message.success(t("knowledgeBases.featureEnabled"));
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.featureSaveFailed"), t),
      );
    } finally {
      setFeatureSaving(false);
    }
  };

  const saveAdvancedSettings = async (settings: KnowledgeAdvancedSettings) => {
    setAdvancedSettingsSaving(true);
    try {
      const saved = await knowledgeBasesApi.setAdvancedSettings(settings);
      setCapability((current) =>
        current ? { ...current, ...saved } : current,
      );
      message.success(t("knowledgeBases.advancedSettingsSaved"));
    } catch (error) {
      message.error(
        apiErrorMessage(
          error,
          t("knowledgeBases.advancedSettingsSaveFailed"),
          t,
        ),
      );
    } finally {
      setAdvancedSettingsSaving(false);
    }
  };

  const openSettings = () => {
    setSettingsTab("general");
    const selectedModel = capability?.selected_model || undefined;
    const selectedBackend = capability?.backend ?? "onnx";
    onnxExpandedRef.current = false;
    setOnnxExpanded(false);
    setFeatureEnabledDraft(featureEnabled);
    setFeatureBackend(selectedBackend);
    setFeatureModel(selectedModel);
    setFeatureProviderId(capability?.provider_id || undefined);
    setOcrEnabledDraft(Boolean(capability?.ocr?.enabled));
    setOcrBackend(capability?.ocr?.backend ?? "onnx");
    setOcrModel(capability?.ocr?.model || "rapidocr");
    setOcrProviderId(capability?.ocr?.provider_id || undefined);
    setRerankEnabledDraft(Boolean(capability?.rerank?.enabled));
    setRerankProviderId(capability?.rerank?.provider_id || undefined);
    setRerankModel(capability?.rerank?.model || undefined);
    setGraphEnabledDraft(Boolean(capability?.graph?.enabled));
    setGraphProviderId(capability?.graph?.provider_id || undefined);
    setGraphModel(capability?.graph?.model || undefined);
    setFeatureModalOpen(true);
    // Refresh dependency checks without resetting edits or replacing a newer save.
    void knowledgeBasesApi
      .getCapability(undefined, true)
      .then((next) =>
        setCapability((current) => (current === capability ? next : current)),
      )
      .catch((error) =>
        message.error(
          apiErrorMessage(error, t("knowledgeBases.loadFailed"), t),
        ),
      );
    void (async () => {
      const options = await loadEmbeddingOptions(false);
      const selectedInCatalog = Boolean(
        selectedModel &&
        options?.onnx.some((model) => model.id === selectedModel),
      );
      if (selectedBackend === "onnx" && selectedModel && !selectedInCatalog) {
        await loadEmbeddingOptions(true);
      }
    })();
    void loadOcrOptions();
    void loadRerankOptions();
    void loadGraphOptions();
    void knowledgeBasesApi.getOnnxDownloadStatus().then((state) => {
      if (state.status === "downloading" || state.status === "loading") {
        const modelId = state.model_name;
        setOnnxDownloading(true);
        setDownloadProgressModel(modelId);
        setDownloadProgressOpen(true);
        applyOnnxDownloadProgress(modelId, state.status, state.progress);
        watchOnnxDownloadStatus(modelId);
      }
    });
  };

  const startOnnxDownload = async (modelId: string) => {
    const selected = catalog.find((model) => model.id === modelId);
    const size = formatSizeGb(selected?.size_gb);
    Modal.confirm({
      title: t("models.localDownloadConfirmTitle"),
      content: t("models.localDownloadConfirmOnnx", {
        name: modelId,
        size: size || t("knowledgeBases.sizeUnknown"),
      }),
      okText: t("knowledgeBases.downloadModel"),
      cancelText: t("common.cancel"),
      // Return void so antd closes this confirm immediately. An async onOk
      // stays open (OK button loading) until downloadOnnx settles, and
      // Modal.confirm is pinned at z-index 2000, above the progress dialog.
      onOk: () => {
        setOnnxDownloading(true);
        setDownloadProgressModel(modelId);
        setDownloadProgress(0);
        setDownloadProgressLabel(t("models.localDownloadPreparing"));
        setDownloadProgressOpen(true);
        void knowledgeBasesApi.downloadOnnx(modelId).then(
          () => {
            watchOnnxDownloadStatus(modelId);
          },
          (error: unknown) => {
            setOnnxDownloading(false);
            setDownloadProgressOpen(false);
            message.error(
              apiErrorMessage(error, t("models.onnxDownloadFailed"), t),
            );
          },
        );
      },
    });
  };

  const dismissDownloadProgressToBackground = () => {
    setDownloadProgressOpen(false);
    message.info(t("models.localDownloadBackground"));
  };

  return {
    ...depsInstall,
    runOnnxProbe,
    saveFeature,
    saveAdvancedSettings,
    openSettings,
    startOnnxDownload,
    dismissDownloadProgressToBackground,
  };
}

export type KnowledgeBasesFeatureActions = ReturnType<
  typeof useKnowledgeFeatureActions
>;
