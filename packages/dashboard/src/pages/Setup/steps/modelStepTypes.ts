import type { PresetGroup } from "../../Settings/Models/presetUtils";
import type { ProviderDraft } from "../wizardClient";

export interface ProviderPresetModel {
  id: string;
  name: string;
  max_input_tokens?: number | null;
  context_window?: number | null;
  max_tokens?: number | null;
  input?: string[];
  reasoning?: boolean | null;
  description?: string | null;
}

export interface ProviderPreset {
  id: string;
  name: string;
  base_url: string;
  protocol: string;
  api_key_prefix: string;
  models: ProviderPresetModel[];
  provider_group?: string;
  provider_group_name?: string;
  provider_variant?: string;
  logo_id?: string;
}

export type PresetDisplayItem =
  | { kind: "single"; preset: ProviderPreset }
  | { kind: "group"; group: PresetGroup };

export interface PresetFormValues {
  name: string;
  api_key?: string;
  base_url?: string;
  selectedModels: string[];
}

export interface CustomFormValues {
  name: string;
  kind: string;
  api_key?: string;
  base_url?: string;
}

export interface CustomModelEntry {
  id: string;
  name: string;
  input: string[];
  context_window?: number;
  max_tokens?: number;
  reasoning?: boolean;
}

export interface Props {
  onBack: () => void;
  onSkip: () => void;
  onContinue: (draft: ProviderDraft) => void;
}

export type SetupMode = "preset" | "custom";
