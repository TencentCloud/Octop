import { useId, useRef, useState } from "react";
import type {
  KnowledgeGraphOptions,
  KnowledgeOnnxModel,
  KnowledgeRerankOptions,
} from "@/api/modules/knowledgeBases";

export function useKnowledgeFeatureDraftState() {
  const [catalog, setCatalog] = useState<KnowledgeOnnxModel[]>([]);
  const [onnxDownloading, setOnnxDownloading] = useState(false);
  const [downloadProgressOpen, setDownloadProgressOpen] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadProgressLabel, setDownloadProgressLabel] = useState("");
  const [downloadProgressModel, setDownloadProgressModel] = useState("");
  const onnxDownloadTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [remoteProviders, setRemoteProviders] = useState<
    {
      provider_id: string;
      provider_name: string;
      provider_display_name?: string | null;
      models: { id: string; name: string }[];
    }[]
  >([]);
  const [featureModalOpen, setFeatureModalOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState("general");
  const [advancedSettingsSaving, setAdvancedSettingsSaving] = useState(false);
  const advancedSettingsFormId = useId();
  const [onnxProbe, setOnnxProbe] = useState<{
    ok: boolean;
    latency_ms?: number | null;
    dim?: number | null;
    error?: string | null;
  } | null>(null);
  const [onnxProbing, setOnnxProbing] = useState(false);
  const [featureEnabledDraft, setFeatureEnabledDraft] = useState(false);
  const [featureSaving, setFeatureSaving] = useState(false);
  const [featureModel, setFeatureModel] = useState<string>();
  const [featureBackend, setFeatureBackend] = useState<"onnx" | "remote">(
    "onnx",
  );
  const [featureProviderId, setFeatureProviderId] = useState<string>();
  const [featureOptionsLoading, setFeatureOptionsLoading] = useState(false);
  const [ocrEnabledDraft, setOcrEnabledDraft] = useState(false);
  const [ocrBackend, setOcrBackend] = useState<"onnx" | "remote">("onnx");
  const [ocrModel, setOcrModel] = useState<string>();
  const [ocrProviderId, setOcrProviderId] = useState<string>();
  const [graphEnabledDraft, setGraphEnabledDraft] = useState(false);
  const [graphProviderId, setGraphProviderId] = useState<string>();
  const [graphModel, setGraphModel] = useState<string>();
  const [graphProviders, setGraphProviders] = useState<
    KnowledgeGraphOptions["remote"]
  >([]);
  const [ocrRemoteProviders, setOcrRemoteProviders] = useState<
    {
      provider_id: string;
      provider_name: string;
      provider_display_name?: string | null;
      models: { id: string; name: string }[];
    }[]
  >([]);
  const [rerankEnabledDraft, setRerankEnabledDraft] = useState(false);
  const [rerankProviderId, setRerankProviderId] = useState<string>();
  const [rerankModel, setRerankModel] = useState<string>();
  const [rerankProviders, setRerankProviders] = useState<
    KnowledgeRerankOptions["providers"]
  >([]);
  const [onnxExpanded, setOnnxExpanded] = useState(false);
  const [onnxExpanding, setOnnxExpanding] = useState(false);
  const onnxExpandedRef = useRef(false);

  return {
    catalog,
    setCatalog,
    onnxDownloading,
    setOnnxDownloading,
    downloadProgressOpen,
    setDownloadProgressOpen,
    downloadProgress,
    setDownloadProgress,
    downloadProgressLabel,
    setDownloadProgressLabel,
    downloadProgressModel,
    setDownloadProgressModel,
    onnxDownloadTimer,
    remoteProviders,
    setRemoteProviders,
    featureModalOpen,
    setFeatureModalOpen,
    settingsTab,
    setSettingsTab,
    advancedSettingsSaving,
    setAdvancedSettingsSaving,
    advancedSettingsFormId,
    onnxProbe,
    setOnnxProbe,
    onnxProbing,
    setOnnxProbing,
    featureEnabledDraft,
    setFeatureEnabledDraft,
    featureSaving,
    setFeatureSaving,
    featureModel,
    setFeatureModel,
    featureBackend,
    setFeatureBackend,
    featureProviderId,
    setFeatureProviderId,
    featureOptionsLoading,
    setFeatureOptionsLoading,
    ocrEnabledDraft,
    setOcrEnabledDraft,
    ocrBackend,
    setOcrBackend,
    ocrModel,
    setOcrModel,
    ocrProviderId,
    setOcrProviderId,
    graphEnabledDraft,
    setGraphEnabledDraft,
    graphProviderId,
    setGraphProviderId,
    graphModel,
    setGraphModel,
    graphProviders,
    setGraphProviders,
    ocrRemoteProviders,
    setOcrRemoteProviders,
    rerankEnabledDraft,
    setRerankEnabledDraft,
    rerankProviderId,
    setRerankProviderId,
    rerankModel,
    setRerankModel,
    rerankProviders,
    setRerankProviders,
    onnxExpanded,
    setOnnxExpanded,
    onnxExpanding,
    setOnnxExpanding,
    onnxExpandedRef,
  };
}
