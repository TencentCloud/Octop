/**
 * ProviderConfigModal — edit existing provider + manage models + Ollama support
 * (right-side drawer).
 *
 * Extends the original octop ProviderConfigModal with:
 *   - Embedded ModelListEditor for per-model enable/disable/add/delete
 *   - Ollama section (only shown when kind=openai and name/base_url suggests Ollama)
 *     with local model list, download, and delete UI
 */
import {
  Button,
  Divider,
  Form,
  Input,
  Modal,
  Progress,
  Select,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  type FormInstance,
} from "@octop/ui";

import { Download, Loader2, Trash2, X, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ProviderRow, ProviderModel } from "../../useProviders";
import { providerDisplayName } from "../../useProviders";
import { CodexOAuthConnect } from "../CodexOAuthConnect";
import { MagpieServerNotice } from "../MagpieServerNotice";
import { ModelListEditor } from "./ModelListEditor";
import { StreamUsageAdvanced } from "../StreamUsageAdvanced";
import { TestStreamHint } from "../TestStreamHint";
import {
  MODAL_FOOTER_CLASS,
  MODAL_FOOTER_LEFT_CLASS,
  MODAL_FOOTER_RIGHT_CLASS,
} from "../../modelStyles";

import type { Dispatch, ReactNode, SetStateAction } from "react";
import { useProviderLocalModels } from "./useProviderLocalModels";

function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

export function ProviderConfigSheet({
  apiPrefix,
  provider,
  open,
  onClose,
  onSaved,
  onOnnxDepsChange,
  form,
  draftModels,
  setDraftModels,
  isOllama,
  isOnnx,
  isMagpie,
  isCodexOAuth,
  needsOAuth,
  hasApiKey,
  downloadedIds,
  setDownloadedIds,
  downloadingIds,
  setDownloadingIds,
  onnxSizeById,
  setOnnxSizeById,
  downloadProgressOpen,
  setDownloadProgressOpen,
  downloadProgress,
  setDownloadProgress,
  downloadProgressLabel,
  setDownloadProgressLabel,
  downloadProgressModel,
  setDownloadProgressModel,
  setFormDirty,
  formDirty,
  saving,
  testing,
  fetchingModels,
  apiKeyExtra,
  apiKeyPlaceholder,
  defaultModelOptions,
  handleModelsChange,
  handleSubmit,
  handleRevoke,
  handleTest,
  handleFetchModels,
  setCodexReady,
}: {
  apiPrefix: string;
  provider: ProviderRow;
  open: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  onOnnxDepsChange?: (available: boolean) => void;
  form: FormInstance;
  draftModels: ProviderModel[];
  setDraftModels: Dispatch<SetStateAction<ProviderModel[]>>;
  isOllama: boolean;
  isOnnx: boolean;
  isMagpie: boolean;
  isCodexOAuth: boolean;
  needsOAuth: boolean;
  hasApiKey: boolean;
  downloadedIds: string[];
  setDownloadedIds: Dispatch<SetStateAction<string[]>>;
  downloadingIds: string[];
  setDownloadingIds: Dispatch<SetStateAction<string[]>>;
  onnxSizeById: Record<string, number>;
  setOnnxSizeById: Dispatch<SetStateAction<Record<string, number>>>;
  downloadProgressOpen: boolean;
  setDownloadProgressOpen: Dispatch<SetStateAction<boolean>>;
  downloadProgress: number;
  setDownloadProgress: Dispatch<SetStateAction<number>>;
  downloadProgressLabel: string;
  setDownloadProgressLabel: Dispatch<SetStateAction<string>>;
  downloadProgressModel: string;
  setDownloadProgressModel: Dispatch<SetStateAction<string>>;
  setFormDirty: Dispatch<SetStateAction<boolean>>;
  formDirty: boolean;
  saving: boolean;
  testing: boolean;
  fetchingModels: boolean;
  apiKeyExtra: ReactNode;
  apiKeyPlaceholder: string;
  defaultModelOptions: { value: string; label: string }[];
  handleModelsChange: (models: ProviderModel[]) => void;
  handleSubmit: () => void | Promise<void>;
  handleRevoke: () => void;
  handleTest: () => void | Promise<void>;
  handleFetchModels: () => void | Promise<void>;
  setCodexReady: Dispatch<SetStateAction<boolean>>;
}) {
  const { t } = useTranslation();
  const {
    dismissDownloadProgressToBackground,
    downloadForm,
    handleCancelOllamaDownload,
    handleLocalModelDownload,
    handleOllamaDelete,
    handleOllamaDownload,
    handleSaveOllamaModelsDir,
    loadingOllama,
    ollamaModels,
    ollamaModelsDir,
    ollamaServiceLoaded,
    ollamaTasks,
    ollamaUnavailable,
    savingModelsDir,
    setOllamaModelsDir,
  } = useProviderLocalModels({
    apiPrefix,
    downloadProgressModel,
    downloadProgressOpen,
    draftModels,
    form,
    isOllama,
    isOnnx,
    onOnnxDepsChange,
    onSaved,
    onnxSizeById,
    open,
    provider,
    setDownloadProgress,
    setDownloadProgressLabel,
    setDownloadProgressModel,
    setDownloadProgressOpen,
    setDownloadedIds,
    setDownloadingIds,
    setDraftModels,
    setFormDirty,
    setOnnxSizeById,
  });
  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 640, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {t("models.configureProviderTitle", {
              name: providerDisplayName(provider),
            })}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
          {isMagpie ? <MagpieServerNotice /> : null}
          {isCodexOAuth && open && (
            <div className="mb-4">
              <CodexOAuthConnect
                hasBinding={hasApiKey}
                onSuccess={onSaved}
                onReadyChange={setCodexReady}
              />
            </div>
          )}
          {/* ===== Provider connection form ===== */}
          <Form
            form={form}
            layout="vertical"
            onValuesChange={() => setFormDirty(true)}
          >
            <Form.Item
              name="display_name"
              label={t("models.displayNameLabel")}
              extra={t("models.displayNameHint", { name: provider.name })}
            >
              <Input placeholder={provider.name} maxLength={100} allowClear />
            </Form.Item>

            <Form.Item
              name="kind"
              label={t("models.kindLabel")}
              rules={[{ required: true }]}
            >
              <Input disabled style={{ color: "var(--muted-foreground)" }} />
            </Form.Item>

            {!isOnnx && !isCodexOAuth && (
              <>
                <Form.Item
                  name="base_url"
                  label="Base URL"
                  extra={
                    isMagpie
                      ? t("models.magpieAddressHint")
                      : t("models.baseUrlExtra")
                  }
                >
                  <Input placeholder="https://api.openai.com/v1" />
                </Form.Item>

                <Form.Item name="api_key" label="API Key" extra={apiKeyExtra}>
                  <Input.Password
                    placeholder={apiKeyPlaceholder}
                    visibilityToggle
                  />
                </Form.Item>
              </>
            )}

            {/* Default model — Select from the models list, or type freely */}
            <Form.Item
              name="model"
              label={t("models.defaultModelLabel")}
              extra={
                isOnnx
                  ? t("models.defaultModelDownloadedOnly")
                  : t(
                      "models.defaultModelExtra",
                      "测试连接时使用此模型；留空则使用第一个已启用的模型",
                    )
              }
            >
              {draftModels.length ? (
                <Select
                  showSearch
                  allowClear
                  placeholder={
                    isOllama || isOnnx
                      ? t("models.defaultModelDownloadedOnly")
                      : t("models.defaultModelPlaceholder")
                  }
                  options={defaultModelOptions}
                  notFoundContent={
                    isOllama || isOnnx
                      ? t("models.defaultModelNeedDownload")
                      : undefined
                  }
                />
              ) : (
                <Input placeholder={t("models.defaultModelPlaceholder")} />
              )}
            </Form.Item>

            <Form.Item name="note" label={t("models.noteLabel")}>
              <Input.TextArea
                rows={2}
                placeholder={t("models.notePlaceholder")}
              />
            </Form.Item>

            {!isOnnx && provider.kind === "openai" ? (
              <StreamUsageAdvanced />
            ) : null}
          </Form>

          <div style={{ marginBottom: 16 }}>
            <Button
              size="small"
              icon={<Zap size={12} />}
              loading={testing}
              disabled={needsOAuth || (isCodexOAuth && !draftModels.length)}
              onClick={handleTest}
            >
              {t("models.testConnection")}
            </Button>
            {!isCodexOAuth && (
              <Button
                size="small"
                icon={<Download size={12} />}
                loading={fetchingModels}
                onClick={() => void handleFetchModels()}
                style={{ marginLeft: 8 }}
              >
                {isMagpie ? t("models.magpieRefresh") : t("models.fetchModels")}
              </Button>
            )}
            {!isOnnx && provider.kind === "openai" ? <TestStreamHint /> : null}
          </div>

          {/* ===== Models section ===== */}
          <Divider orientation="left" style={{ fontSize: 13 }}>
            {t("models.manageModels")}
          </Divider>

          <ModelListEditor
            provider={provider}
            models={draftModels}
            onModelsChange={handleModelsChange}
            catalogManaged={isCodexOAuth}
            canTest={isCodexOAuth ? !needsOAuth : undefined}
            apiPrefix={apiPrefix}
            forcePurpose={
              provider.purpose === "embedding" || isOnnx
                ? "embedding"
                : undefined
            }
            localDownload={
              isOllama || isOnnx
                ? {
                    downloadedIds,
                    downloadingIds,
                    onDownload: (id) => void handleLocalModelDownload(id),
                    requireDownloadToEnable: true,
                  }
                : undefined
            }
          />

          <Modal
            open={downloadProgressOpen}
            title={t("models.localDownloadProgressTitle")}
            onCancel={dismissDownloadProgressToBackground}
            closable
            maskClosable
            destroyOnHidden={false}
            footer={
              <Button onClick={dismissDownloadProgressToBackground}>
                {t("models.localDownloadContinueBackground")}
              </Button>
            }
          >
            <div style={{ marginBottom: 8, fontSize: 13 }}>
              {downloadProgressLabel || downloadProgressModel}
            </div>
            <Progress percent={downloadProgress} status="active" />
            <div
              style={{
                marginTop: 8,
                fontSize: 12,
                color: "var(--muted-foreground)",
              }}
            >
              {t("models.localDownloadBackgroundHint")}
            </div>
          </Modal>

          {/* ===== Ollama local models section ===== */}
          {isOllama && (
            <>
              <Divider
                orientation="left"
                style={{ fontSize: 13, marginTop: 24 }}
              >
                {t("models.ollamaLocalModels")}
              </Divider>

              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 13, marginBottom: 6 }}>
                  {t("models.ollamaModelsDir")}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <Input
                    value={ollamaModelsDir}
                    onChange={(e) => setOllamaModelsDir(e.target.value)}
                    placeholder={t("models.ollamaModelsDirPlaceholder")}
                  />
                  <Button
                    loading={savingModelsDir || !ollamaServiceLoaded}
                    disabled={!ollamaServiceLoaded}
                    onClick={() => void handleSaveOllamaModelsDir()}
                  >
                    {t("models.ollamaModelsDirApply")}
                  </Button>
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--muted-foreground)",
                    marginTop: 4,
                  }}
                >
                  {t("models.ollamaModelsDirHint")}
                </div>
              </div>

              {ollamaUnavailable ? (
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--muted-foreground)",
                    padding: "8px 0",
                  }}
                >
                  {t("models.ollamaUnavailable")}
                </div>
              ) : loadingOllama ? (
                <div style={{ padding: "8px 0", fontSize: 12 }}>
                  <Loader2
                    size={12}
                    className="animate-spin"
                    style={{ marginRight: 6 }}
                  />
                  {t("models.loading")}
                </div>
              ) : (
                <>
                  {/* Local models list */}
                  {ollamaModels.length > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      {ollamaModels.map((m) => (
                        <div
                          key={m.name}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            padding: "6px 0",
                            borderBottom: "1px solid var(--border)",
                          }}
                        >
                          <div>
                            <span style={{ fontSize: 13, fontWeight: 500 }}>
                              {m.name}
                            </span>
                            {m.size > 0 && (
                              <span
                                style={{
                                  fontSize: 11,
                                  color: "var(--muted-foreground)",
                                  marginLeft: 8,
                                }}
                              >
                                {formatFileSize(m.size)}
                              </span>
                            )}
                          </div>
                          <Button
                            type="text"
                            size="small"
                            danger
                            icon={<Trash2 size={14} />}
                            onClick={() => handleOllamaDelete(m)}
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Active download tasks */}
                  {ollamaTasks.map((task) => (
                    <div
                      key={task.task_id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        padding: "6px 0",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      <Loader2 size={12} className="animate-spin" />
                      <span style={{ fontSize: 13, flex: 1 }}>
                        {t("models.localDownloading", { repo: task.name })}
                      </span>
                      <Button
                        type="text"
                        size="small"
                        danger
                        icon={<X size={14} />}
                        onClick={() => handleCancelOllamaDownload(task)}
                      />
                    </div>
                  ))}
                </>
              )}

              {/* Download form */}
              <Form
                form={downloadForm}
                layout="inline"
                style={{ marginTop: 12, gap: 8 }}
              >
                <Form.Item
                  name="name"
                  rules={[{ required: true }]}
                  style={{ flex: 1 }}
                >
                  <Input
                    placeholder={t("models.ollamaModelNamePlaceholder")}
                    style={{ width: "100%" }}
                  />
                </Form.Item>
                <Form.Item>
                  <Button
                    type="primary"
                    icon={<Download size={14} />}
                    onClick={handleOllamaDownload}
                  >
                    {t("models.localDownloadModel")}
                  </Button>
                </Form.Item>
              </Form>
            </>
          )}
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <div className={MODAL_FOOTER_CLASS}>
            <div className={MODAL_FOOTER_LEFT_CLASS}>
              {hasApiKey && !isOnnx && !needsOAuth && (
                <Button danger size="small" onClick={handleRevoke}>
                  {t("models.revokeAuthorization")}
                </Button>
              )}
            </div>
            <div className={MODAL_FOOTER_RIGHT_CLASS}>
              <Button onClick={onClose}>{t("common.cancel")}</Button>
              <Button
                type="primary"
                loading={saving}
                disabled={!formDirty}
                onClick={handleSubmit}
              >
                {t("common.save")}
              </Button>
            </div>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
