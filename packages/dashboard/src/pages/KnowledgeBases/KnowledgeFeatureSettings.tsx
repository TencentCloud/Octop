import type { KnowledgeBasesPageModel } from "./useKnowledgeBasesPage";
import {
  Alert,
  Button,
  Modal,
  Progress,
  Radio,
  Select,
  Spin,
  Switch,
  Typography,
  cn,
} from "@octop/ui";
import { Download, LoaderCircle } from "lucide-react";
import { formatSizeGb } from "@/utils/embeddingDownload";
import { KnowledgeAdvancedSettingsForm } from "./KnowledgeAdvancedSettingsForm";
import { KnowledgeSettingsDrawer } from "./KnowledgeSettingsDrawer";
import {
  DRAWER_FOOTER_CLASS,
  FEATURE_BACKEND_CLASS,
  FEATURE_FIELDS_CLASS,
  FORM_OPTIONS_CLASS,
  FORM_OPTION_COPY_CLASS,
  FORM_OPTION_HINT_CLASS,
  FORM_OPTION_ROW_CLASS,
  MissingProviderNotice,
  OCR_SETTINGS_CLASS,
  ONNX_MODEL_INFO_CLASS,
  ONNX_MODEL_ITEM_ACTIVE_CLASS,
  ONNX_MODEL_ITEM_CLASS,
  ONNX_MODEL_LIST_CLASS,
  ONNX_MODEL_META_CLASS,
  ONNX_MODEL_NAME_CLASS,
  ReadinessRow,
  SETTINGS_FIELD_LABEL_CLASS,
  SETTINGS_HINT_CLASS,
  SWITCH_LABEL_CLASS,
  withMissingProviderOption,
} from "./knowledgeBasesShared";

export function DepsInstallButton({
  kbPage,
  compact = false,
}: {
  kbPage: KnowledgeBasesPageModel;
  compact?: boolean;
}) {
  const { depsInstalling, openDepsProgress, startOnnxDepsInstall, t } = kbPage;
  return (
    <Button
      type={compact ? "link" : "primary"}
      size="small"
      icon={
        depsInstalling ? (
          <LoaderCircle size={14} className="animate-spin" />
        ) : undefined
      }
      onClick={depsInstalling ? openDepsProgress : startOnnxDepsInstall}
    >
      {depsInstalling
        ? t("knowledgeBases.depsInstall.progress")
        : compact
          ? t("knowledgeBases.depsInstall.install")
          : t("knowledgeBases.depsInstall.action")}
    </Button>
  );
}

export function KnowledgeFeatureSettings({
  kbPage,
}: {
  kbPage: KnowledgeBasesPageModel;
}) {
  const {
    advancedSettingsFormId,
    advancedSettingsSaving,
    canConfigureKb,
    capability,
    catalog,
    depsDetail,
    depsInstalling,
    depsProgress,
    depsProgressOpen,
    depsStage,
    dismissDepsProgressToBackground,
    dismissDownloadProgressToBackground,
    downloadProgress,
    downloadProgressLabel,
    downloadProgressModel,
    downloadProgressOpen,
    featureBackend,
    featureEnabledDraft,
    featureModalOpen,
    featureModel,
    featureOptionsLoading,
    featureProviderId,
    featureSaving,
    graphEnabledDraft,
    graphModel,
    graphProviderId,
    graphProviders,
    isMobile,
    loadEmbeddingOptions,
    navigate,
    ocrBackend,
    ocrEnabledDraft,
    ocrModel,
    ocrProviderId,
    ocrRemoteProviders,
    onnxDownloading,
    onnxExpanded,
    onnxExpanding,
    onnxProbe,
    onnxProbing,
    remoteProviders,
    rerankEnabledDraft,
    rerankModel,
    rerankProviderId,
    rerankProviders,
    runOnnxProbe,
    saveAdvancedSettings,
    saveFeature,
    setFeatureBackend,
    setFeatureEnabledDraft,
    setFeatureModalOpen,
    setFeatureModel,
    setFeatureProviderId,
    setGraphEnabledDraft,
    setGraphModel,
    setGraphProviderId,
    setOcrBackend,
    setOcrEnabledDraft,
    setOcrModel,
    setOcrProviderId,
    setRerankEnabledDraft,
    setRerankModel,
    setRerankProviderId,
    setSettingsTab,
    settingsTab,
    startOnnxDownload,
    t,
  } = kbPage;
  return (
    <>
      <KnowledgeSettingsDrawer
        title={t("knowledgeBases.settingsTitle")}
        placement="right"
        width={isMobile ? "100%" : 520}
        // Below antd's default dialog layer (1000) so confirm/progress modals
        // opened from inside this drawer always stack above it.
        zIndex={990}
        open={featureModalOpen}
        onClose={() => setFeatureModalOpen(false)}
        footer={
          <div className={DRAWER_FOOTER_CLASS}>
            <Button onClick={() => setFeatureModalOpen(false)}>
              {t("common.cancel")}
            </Button>
            {settingsTab === "advanced" ? (
              <Button
                type="primary"
                htmlType="submit"
                form={advancedSettingsFormId}
                loading={advancedSettingsSaving}
                disabled={!capability}
              >
                {t("common.save")}
              </Button>
            ) : (
              <Button
                type="primary"
                loading={featureSaving}
                disabled={
                  featureEnabledDraft
                    ? !featureModel ||
                      (featureBackend === "onnx" && depsInstalling) ||
                      (featureBackend === "remote" && !featureProviderId) ||
                      (ocrEnabledDraft &&
                        ocrBackend === "remote" &&
                        (!ocrProviderId || !ocrModel)) ||
                      (rerankEnabledDraft &&
                        (!rerankProviderId || !rerankModel)) ||
                      (graphEnabledDraft &&
                        (!graphProviderId || !graphModel)) ||
                      (featureBackend === "onnx" &&
                        !catalog.find((model) => model.id === featureModel)
                          ?.downloaded) ||
                      featureOptionsLoading ||
                      onnxDownloading
                    : false
                }
                onClick={() => void saveFeature()}
              >
                {t("common.save")}
              </Button>
            )}
          </div>
        }
        tab={settingsTab}
        onTabChange={(key) => {
          if (!featureSaving && !advancedSettingsSaving) setSettingsTab(key);
        }}
        advanced={
          capability ? (
            <KnowledgeAdvancedSettingsForm
              id={advancedSettingsFormId}
              initialValues={capability}
              saving={advancedSettingsSaving}
              onSave={saveAdvancedSettings}
            />
          ) : (
            <Spin />
          )
        }
      >
        <div className={FORM_OPTIONS_CLASS}>
          <div className={FORM_OPTION_ROW_CLASS}>
            <div className={FORM_OPTION_COPY_CLASS}>
              <span className={SWITCH_LABEL_CLASS}>
                {t("knowledgeBases.settingsOpen")}
              </span>
              <span className={FORM_OPTION_HINT_CLASS}>
                {t("knowledgeBases.settingsLead")}
              </span>
            </div>
            <Switch
              size="small"
              checked={featureEnabledDraft}
              onChange={setFeatureEnabledDraft}
            />
          </div>
        </div>

        {featureEnabledDraft ? (
          <Spin spinning={featureOptionsLoading}>
            <div className="mt-4 flex flex-col gap-2">
              <div className={SETTINGS_FIELD_LABEL_CLASS}>
                {t("knowledgeBases.selectModel")}
              </div>
              <Radio.Group
                className={FEATURE_BACKEND_CLASS}
                value={featureBackend}
                onChange={(event) => {
                  setFeatureBackend(event.target.value);
                  setFeatureModel(undefined);
                }}
              >
                <Radio value="onnx">{t("knowledgeBases.localOnnx")}</Radio>
                <Radio value="remote">
                  {t("knowledgeBases.remoteEmbedding")}
                </Radio>
              </Radio.Group>
              {featureBackend === "remote" ? (
                <div className={FEATURE_FIELDS_CLASS}>
                  <MissingProviderNotice
                    stale={capability?.stale_reason}
                    storedId={capability?.provider_id}
                    draftId={featureProviderId}
                    model={capability?.selected_model || ""}
                    hintKey="providerMissingEmbedding"
                  />
                  <Select
                    value={featureProviderId}
                    onChange={(id) => {
                      setFeatureProviderId(id);
                      setFeatureModel(undefined);
                    }}
                    placeholder={t("knowledgeBases.selectProvider")}
                    options={withMissingProviderOption(
                      remoteProviders.map((provider) => ({
                        value: provider.provider_id,
                        label:
                          provider.provider_display_name?.trim() ||
                          provider.provider_name,
                      })),
                      capability?.stale_reason,
                      capability?.provider_id,
                      featureProviderId,
                      t("knowledgeBases.providerMissingOption", {
                        id: capability?.provider_id || "",
                      }),
                    )}
                    notFoundContent={t("knowledgeBases.noProviders")}
                  />
                  <div className={ONNX_MODEL_LIST_CLASS}>
                    {(
                      remoteProviders.find(
                        (provider) =>
                          provider.provider_id === featureProviderId,
                      )?.models ?? []
                    ).map((model) => {
                      const selected = featureModel === model.id;
                      return (
                        <button
                          key={model.id}
                          type="button"
                          className={cn(
                            ONNX_MODEL_ITEM_CLASS,
                            selected && ONNX_MODEL_ITEM_ACTIVE_CLASS,
                          )}
                          onClick={() => setFeatureModel(model.id)}
                        >
                          <span className={ONNX_MODEL_NAME_CLASS}>
                            {model.name}
                          </span>
                        </button>
                      );
                    })}
                    {featureProviderId &&
                    !(
                      capability?.stale_reason === "provider_not_found" &&
                      featureProviderId === capability.provider_id
                    ) &&
                    (remoteProviders.find(
                      (provider) => provider.provider_id === featureProviderId,
                    )?.models.length ?? 0) === 0 ? (
                      <span className={SETTINGS_HINT_CLASS}>
                        {t("knowledgeBases.noModels")}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className={ONNX_MODEL_LIST_CLASS}>
                  {catalog.map((model) => {
                    const selected = featureModel === model.id;
                    const size = formatSizeGb(model.size_gb);
                    const downloading =
                      onnxDownloading && downloadProgressModel === model.id;
                    return (
                      <div
                        key={model.id}
                        className={cn(
                          ONNX_MODEL_ITEM_CLASS,
                          selected && ONNX_MODEL_ITEM_ACTIVE_CLASS,
                        )}
                        onClick={() => setFeatureModel(model.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setFeatureModel(model.id);
                          }
                        }}
                        role="button"
                        tabIndex={0}
                      >
                        <div className={ONNX_MODEL_INFO_CLASS}>
                          <span className={ONNX_MODEL_NAME_CLASS}>
                            {model.name}
                          </span>
                          <span className={ONNX_MODEL_META_CLASS}>
                            {model.recommended
                              ? t("knowledgeBases.recommended")
                              : null}
                            {model.recommended ? " · " : null}
                            {size
                              ? t("knowledgeBases.approxSize", { size })
                              : t("knowledgeBases.sizeUnknown")}
                            {model.downloaded
                              ? null
                              : ` · ${t("knowledgeBases.notDownloaded")}`}
                          </span>
                        </div>
                        {model.downloaded ? null : (
                          <Button
                            size="small"
                            icon={<Download size={14} />}
                            loading={downloading}
                            disabled={
                              depsInstalling ||
                              (onnxDownloading && !downloading)
                            }
                            onClick={(event) => {
                              event.stopPropagation();
                              setFeatureModel(model.id);
                              void startOnnxDownload(model.id);
                            }}
                          >
                            {t("knowledgeBases.downloadModel")}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                  {catalog.length === 0 ? (
                    <span className={SETTINGS_HINT_CLASS}>
                      {t("knowledgeBases.noModels")}
                    </span>
                  ) : null}
                  {catalog.length > 0 && !onnxExpanded ? (
                    <Button
                      type="link"
                      loading={onnxExpanding}
                      className="h-9 p-0 text-muted-foreground"
                      onClick={() => void loadEmbeddingOptions(true)}
                    >
                      {t("knowledgeBases.showMoreOnnx")}
                    </Button>
                  ) : null}
                </div>
              )}
              {featureBackend === "onnx" && featureModel ? (
                <div className="mt-3 flex flex-col gap-1 rounded-md border border-border bg-background px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-x-1.5">
                    <ReadinessRow
                      label={t("knowledgeBases.checkRuntime")}
                      ok={Boolean(capability?.checks.deps_available)}
                      okText={t("knowledgeBases.checkInstalled")}
                      failText={t("knowledgeBases.checkRuntimeMissing")}
                    />
                    {canConfigureKb &&
                      capability &&
                      !capability.checks.deps_available &&
                      !capability.health?.in_container && (
                        <DepsInstallButton kbPage={kbPage} compact />
                      )}
                  </div>
                  <ReadinessRow
                    label={t("knowledgeBases.checkWeights")}
                    ok={Boolean(
                      catalog.find((model) => model.id === featureModel)
                        ?.downloaded,
                    )}
                    okText={t("knowledgeBases.checkDownloaded")}
                    failText={t("knowledgeBases.notDownloaded")}
                  />
                  <div className="flex items-center gap-1.5 text-xs leading-[1.6]">
                    <span className="min-w-18 flex-none text-muted-foreground">
                      {t("knowledgeBases.checkEncode")}
                    </span>
                    {onnxProbe ? (
                      <Typography.Text
                        type={onnxProbe.ok ? "success" : "danger"}
                      >
                        {onnxProbe.ok
                          ? t("knowledgeBases.probeOk", {
                              dim: onnxProbe.dim ?? "?",
                              ms: Math.round(onnxProbe.latency_ms ?? 0),
                            })
                          : (onnxProbe.error ??
                            t("knowledgeBases.probeFailed"))}
                      </Typography.Text>
                    ) : (
                      <Typography.Text type="secondary">
                        {t("knowledgeBases.probeIdle")}
                      </Typography.Text>
                    )}
                    <Button
                      type="link"
                      size="small"
                      loading={onnxProbing}
                      disabled={depsInstalling}
                      onClick={() => void runOnnxProbe()}
                    >
                      {t("knowledgeBases.probeRun")}
                    </Button>
                  </div>
                </div>
              ) : null}
              <span className={SETTINGS_HINT_CLASS}>
                {t("knowledgeBases.enableDescription")}
              </span>
              <Typography.Link onClick={() => navigate("/admin/models")}>
                {t("knowledgeBases.manageModels")}
              </Typography.Link>
              <div className={OCR_SETTINGS_CLASS}>
                <div className={FORM_OPTIONS_CLASS}>
                  <div className={FORM_OPTION_ROW_CLASS}>
                    <div className={FORM_OPTION_COPY_CLASS}>
                      <span className={SWITCH_LABEL_CLASS}>
                        {t("knowledgeBases.ocrTitle")}
                      </span>
                      <span className={FORM_OPTION_HINT_CLASS}>
                        {t("knowledgeBases.ocrDescription")}
                      </span>
                    </div>
                    <Switch
                      size="small"
                      checked={ocrEnabledDraft}
                      onChange={setOcrEnabledDraft}
                    />
                  </div>
                </div>
                {ocrEnabledDraft ? (
                  <div className={FEATURE_FIELDS_CLASS}>
                    <Radio.Group
                      className={FEATURE_BACKEND_CLASS}
                      value={ocrBackend}
                      onChange={(event) => {
                        const backend = event.target.value as "onnx" | "remote";
                        setOcrBackend(backend);
                        setOcrModel(
                          backend === "onnx" ? "rapidocr" : undefined,
                        );
                        setOcrProviderId(undefined);
                      }}
                    >
                      <Radio value="onnx">{t("knowledgeBases.ocrLocal")}</Radio>
                      <Radio value="remote">
                        {t("knowledgeBases.ocrRemote")}
                      </Radio>
                    </Radio.Group>
                    {ocrBackend === "onnx" ? (
                      <div
                        className={cn(
                          ONNX_MODEL_ITEM_CLASS,
                          ONNX_MODEL_ITEM_ACTIVE_CLASS,
                        )}
                      >
                        <div className={ONNX_MODEL_INFO_CLASS}>
                          <span className={ONNX_MODEL_NAME_CLASS}>
                            RapidOCR (ONNX)
                          </span>
                          <span className={ONNX_MODEL_META_CLASS}>
                            {t("knowledgeBases.ocrLocalHint")}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <>
                        <Alert
                          type="warning"
                          showIcon
                          message={t("knowledgeBases.ocrRemotePrivacy")}
                        />
                        <MissingProviderNotice
                          stale={capability?.ocr.stale_reason}
                          storedId={capability?.ocr.provider_id}
                          draftId={ocrProviderId}
                          model={capability?.ocr.model || ""}
                          hintKey="providerMissingOcr"
                        />
                        <Select
                          value={ocrProviderId}
                          onChange={(id) => {
                            setOcrProviderId(id);
                            setOcrModel(undefined);
                          }}
                          placeholder={t("knowledgeBases.selectProvider")}
                          options={withMissingProviderOption(
                            ocrRemoteProviders.map((provider) => ({
                              value: provider.provider_id,
                              label:
                                provider.provider_display_name?.trim() ||
                                provider.provider_name,
                            })),
                            capability?.ocr.stale_reason,
                            capability?.ocr.provider_id,
                            ocrProviderId,
                            t("knowledgeBases.providerMissingOption", {
                              id: capability?.ocr.provider_id || "",
                            }),
                          )}
                          notFoundContent={t("knowledgeBases.ocrNoProviders")}
                        />
                        <Select
                          value={ocrModel}
                          onChange={setOcrModel}
                          placeholder={t("knowledgeBases.ocrSelectModel")}
                          options={(
                            ocrRemoteProviders.find(
                              (provider) =>
                                provider.provider_id === ocrProviderId,
                            )?.models ?? []
                          ).map((model) => ({
                            value: model.id,
                            label: model.name,
                          }))}
                          disabled={!ocrProviderId}
                          notFoundContent={t("knowledgeBases.ocrNoModels")}
                        />
                      </>
                    )}
                  </div>
                ) : null}
              </div>
              <div className={OCR_SETTINGS_CLASS}>
                <div className={FORM_OPTIONS_CLASS}>
                  <div className={FORM_OPTION_ROW_CLASS}>
                    <div className={FORM_OPTION_COPY_CLASS}>
                      <span className={SWITCH_LABEL_CLASS}>
                        {t("knowledgeBases.rerankTitle")}
                      </span>
                      <span className={FORM_OPTION_HINT_CLASS}>
                        {t("knowledgeBases.rerankDescription")}
                      </span>
                    </div>
                    <Switch
                      size="small"
                      checked={rerankEnabledDraft}
                      onChange={setRerankEnabledDraft}
                    />
                  </div>
                </div>
                {rerankEnabledDraft ? (
                  <div className={FEATURE_FIELDS_CLASS}>
                    <MissingProviderNotice
                      stale={capability?.rerank?.stale_reason}
                      storedId={capability?.rerank?.provider_id}
                      draftId={rerankProviderId}
                      model={capability?.rerank?.model || ""}
                      hintKey="providerMissingRerank"
                    />
                    <Select
                      value={rerankProviderId}
                      onChange={(id) => {
                        setRerankProviderId(id);
                        setRerankModel(undefined);
                      }}
                      placeholder={t("knowledgeBases.selectProvider")}
                      options={withMissingProviderOption(
                        rerankProviders.map((provider) => ({
                          value: provider.provider_id,
                          label:
                            provider.provider_display_name?.trim() ||
                            provider.provider_name,
                        })),
                        capability?.rerank?.stale_reason,
                        capability?.rerank?.provider_id,
                        rerankProviderId,
                        t("knowledgeBases.providerMissingOption", {
                          id: capability?.rerank?.provider_id || "",
                        }),
                      )}
                      notFoundContent={t("knowledgeBases.rerankNoProviders")}
                    />
                    <Select
                      value={rerankModel}
                      onChange={setRerankModel}
                      placeholder={t("knowledgeBases.rerankSelectModel")}
                      options={(
                        rerankProviders.find(
                          (provider) =>
                            provider.provider_id === rerankProviderId,
                        )?.models ?? []
                      ).map((model) => ({
                        value: model.id,
                        label: model.name,
                      }))}
                      disabled={!rerankProviderId}
                    />
                    <span className={FORM_OPTION_HINT_CLASS}>
                      {t("knowledgeBases.rerankFallbackHint")}
                    </span>
                  </div>
                ) : null}
              </div>
              <div className={OCR_SETTINGS_CLASS}>
                <div className={FORM_OPTIONS_CLASS}>
                  <div className={FORM_OPTION_ROW_CLASS}>
                    <div className={FORM_OPTION_COPY_CLASS}>
                      <span className={SWITCH_LABEL_CLASS}>
                        {t("knowledgeBases.graphSettingsTitle")}
                      </span>
                      <span className={FORM_OPTION_HINT_CLASS}>
                        {t("knowledgeBases.graphSettingsDescription")}
                      </span>
                    </div>
                    <Switch
                      size="small"
                      checked={graphEnabledDraft}
                      onChange={setGraphEnabledDraft}
                    />
                  </div>
                </div>
                {graphEnabledDraft ? (
                  <div className={FEATURE_FIELDS_CLASS}>
                    <div className={SETTINGS_FIELD_LABEL_CLASS}>
                      {t("knowledgeBases.graphModelLabel")}
                    </div>
                    <MissingProviderNotice
                      stale={capability?.graph?.stale_reason}
                      storedId={capability?.graph?.provider_id}
                      draftId={graphProviderId}
                      model={capability?.graph?.model || ""}
                      hintKey="providerMissingGraph"
                    />
                    <Select
                      value={graphProviderId}
                      onChange={(id) => {
                        setGraphProviderId(id);
                        setGraphModel(undefined);
                      }}
                      placeholder={t("knowledgeBases.selectProvider")}
                      options={withMissingProviderOption(
                        graphProviders.map((provider) => ({
                          value: provider.provider_id,
                          label:
                            provider.provider_display_name?.trim() ||
                            provider.provider_name,
                        })),
                        capability?.graph?.stale_reason,
                        capability?.graph?.provider_id,
                        graphProviderId,
                        t("knowledgeBases.providerMissingOption", {
                          id: capability?.graph?.provider_id || "",
                        }),
                      )}
                      notFoundContent={t("knowledgeBases.graphNoProviders")}
                    />
                    <div className={ONNX_MODEL_LIST_CLASS}>
                      {(
                        graphProviders.find(
                          (provider) =>
                            provider.provider_id === graphProviderId,
                        )?.models ?? []
                      ).map((model) => (
                        <button
                          key={model.id}
                          type="button"
                          className={cn(
                            ONNX_MODEL_ITEM_CLASS,
                            graphModel === model.id &&
                              ONNX_MODEL_ITEM_ACTIVE_CLASS,
                          )}
                          aria-pressed={graphModel === model.id}
                          onClick={() => setGraphModel(model.id)}
                        >
                          <span className={ONNX_MODEL_NAME_CLASS}>
                            {model.name}
                          </span>
                        </button>
                      ))}
                      {graphProviderId &&
                      !(
                        capability?.graph?.stale_reason ===
                          "provider_not_found" &&
                        graphProviderId === capability.graph.provider_id
                      ) &&
                      (graphProviders.find(
                        (provider) => provider.provider_id === graphProviderId,
                      )?.models.length ?? 0) === 0 ? (
                        <span className={SETTINGS_HINT_CLASS}>
                          {t("knowledgeBases.graphNoModels")}
                        </span>
                      ) : null}
                    </div>
                    <Alert
                      type="warning"
                      showIcon
                      message={t("knowledgeBases.graphSettingsPrivacy")}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </Spin>
        ) : null}
      </KnowledgeSettingsDrawer>
      <Modal
        open={depsProgressOpen}
        title={t(`knowledgeBases.depsInstall.${depsStage}`)}
        onCancel={dismissDepsProgressToBackground}
        zIndex={2100}
        footer={
          <Button onClick={dismissDepsProgressToBackground}>
            {t("knowledgeBases.depsInstall.background")}
          </Button>
        }
      >
        {depsDetail && (
          <div className="mb-2 text-[13px] text-muted-foreground">
            {t(`knowledgeBases.depsInstall.detail.${depsDetail}`)}
          </div>
        )}
        <Progress percent={depsProgress} status="active" />
      </Modal>
      <Modal
        open={downloadProgressOpen}
        title={t("models.localDownloadProgressTitle")}
        onCancel={dismissDownloadProgressToBackground}
        closable
        maskClosable
        destroyOnHidden={false}
        // Above modal.confirm (zIndexPopupBase + CONTAINER_MAX_OFFSET = 2000)
        // so this dialog is not covered while the confirm is closing.
        zIndex={2100}
        footer={
          <Button onClick={dismissDownloadProgressToBackground}>
            {t("models.localDownloadContinueBackground")}
          </Button>
        }
      >
        <div className="mb-2 text-[13px]">
          {downloadProgressLabel || downloadProgressModel}
        </div>
        <Progress percent={downloadProgress} status="active" />
        <span className={SETTINGS_HINT_CLASS}>
          {t("models.localDownloadBackgroundHint")}
        </span>
      </Modal>
    </>
  );
}
