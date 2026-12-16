import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Divider, Form, Input, Select, Switch, Typography } from "@/ui";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { message } from "@/utils/message";

import { Activity, Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHint,
  OctopCardIcon,
  OctopCardName,
  OctopCardNameRow,
  OctopCardOutlineBtn,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../components/OctopCard";
import {
  voiceApi,
  type VoicePreset,
  type VoiceProviderInput,
  type VoiceProviderRow,
} from "../../../api/modules/voice";
import { customProviderLogo, getProviderLogo } from "../../../assets/providers";
import { invalidateVoiceConfigCache } from "../../../hooks/useVoiceConfig";

const SECTION_CLASS = "mb-2";
const SECTION_TITLE_CLASS =
  "mt-0 mb-3.5 text-[15px] leading-[1.4] font-semibold text-foreground";
const GRID_CLASS =
  "mb-2 grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-x-3 gap-y-4 [&>*]:min-w-0 max-[640px]:grid-cols-[minmax(0,1fr)] max-[640px]:gap-3";
const DRAWER_HINT_CLASS =
  "mb-4 rounded-md bg-muted px-3 py-2.5 text-[13px] leading-[1.5] text-muted-foreground";

const { Text } = Typography;

function voiceLogoForKind(kind: string): string {
  return getProviderLogo(kind) ?? customProviderLogo;
}

interface ConfigureState {
  preset: VoicePreset;
  existing?: VoiceProviderRow;
}

/** Voice provider settings panel — embeddable in the Models page tab. */
export function VoiceSettingsPanel() {
  const { t } = useTranslation();
  const [presets, setPresets] = useState<VoicePreset[]>([]);
  const [providers, setProviders] = useState<VoiceProviderRow[]>([]);
  const [active, setActive] = useState({ stt: "browser", tts: "browser" });
  const [loading, setLoading] = useState(true);
  const [configure, setConfigure] = useState<ConfigureState | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [secretId, setSecretId] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [realtimeStt, setRealtimeStt] = useState(false);
  const [appId, setAppId] = useState("");
  const [mimoEndpoint, setMimoEndpoint] = useState<"payg" | "tokenplan">(
    "payg",
  );
  const [mimoVoiceId, setMimoVoiceId] = useState("冰糖");
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [presetList, rows, activeVoice] = await Promise.all([
        voiceApi.getPresets(),
        voiceApi.adminListProviders().catch(() => voiceApi.getProviders()),
        voiceApi.getActive(),
      ]);
      setPresets(presetList);
      setProviders(rows);
      setActive(activeVoice);
    } catch (err) {
      message.error(t("voice.loadError"));
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const sttPresets = useMemo(
    () =>
      presets.filter((p) => p.capability === "stt" || p.capability === "both"),
    [presets],
  );
  const ttsPresets = useMemo(
    () =>
      presets.filter((p) => p.capability === "tts" || p.capability === "both"),
    [presets],
  );

  const findConfigured = (preset: VoicePreset) =>
    providers.find((p) => p.name === preset.id || p.name === preset.name);

  const setActiveProvider = async (kind: "stt" | "tts", name: string) => {
    try {
      const next = await voiceApi.setActive(
        kind === "stt" ? { stt: name } : { tts: name },
      );
      setActive(next);
      invalidateVoiceConfigCache();
      message.success(t("voice.activeUpdated"));
    } catch {
      message.error(t("voice.activeUpdateFailed"));
    }
  };

  const openConfigure = (preset: VoicePreset) => {
    const existing = findConfigured(preset);
    setConfigure({ preset, existing });
    setApiKey(existing?.api_key ?? "");
    const extra = existing?.extra ?? {};
    setSecretId(String(extra.secret_id ?? ""));
    setSecretKey(String(extra.secret_key ?? ""));
    setRealtimeStt(extra.realtime_stt === true);
    setAppId(String(extra.app_id ?? ""));
    setMimoEndpoint(extra.endpoint_type === "tokenplan" ? "tokenplan" : "payg");
    setMimoVoiceId(String(extra.voice_id ?? "冰糖"));
  };

  const buildProviderPayload = (): VoiceProviderInput | null => {
    if (!configure) return null;
    const { preset } = configure;
    let extra: Record<string, unknown>;
    let baseUrl: string | null = null;
    if (preset.kind === "tencent") {
      extra = {
        secret_id: secretId,
        secret_key: secretKey,
        region: "ap-guangzhou",
        realtime_stt: realtimeStt,
        app_id: appId.trim() || undefined,
      };
    } else if (preset.kind === "edge") {
      extra = { voice_id: "zh-CN-XiaoxiaoNeural" };
    } else if (preset.kind === "mimo") {
      baseUrl =
        mimoEndpoint === "tokenplan"
          ? "https://token-plan-cn.xiaomimimo.com/v1"
          : "https://api.xiaomimimo.com/v1";
      extra = {
        endpoint_type: mimoEndpoint,
        voice_id: preset.capability === "tts" ? mimoVoiceId : undefined,
      };
    } else {
      extra = { model: preset.kind === "openai" ? "whisper-1" : undefined };
    }
    return {
      name: preset.id,
      kind: preset.kind,
      capability: preset.capability,
      base_url: baseUrl,
      api_key:
        preset.kind === "tencent"
          ? secretId && secretKey
            ? `${secretId}:${secretKey}`
            : null
          : apiKey || null,
      extra_json: JSON.stringify(extra),
    };
  };

  const validateCredentials = () => {
    if (!configure?.preset.requires_key) return true;
    const complete =
      configure.preset.kind === "tencent"
        ? Boolean(secretId.trim() && secretKey.trim())
        : Boolean(apiKey.trim());
    if (!complete) message.warning(t("voice.credentialsRequired"));
    if (complete && realtimeStt && !appId.trim()) {
      message.warning(t("voice.realtimeAppIdRequired"));
      return false;
    }
    return complete;
  };

  const handleProbe = async () => {
    const payload = buildProviderPayload();
    if (!payload || !validateCredentials() || !configure) return;
    const modes: ("stt" | "tts")[] =
      configure.preset.capability === "both"
        ? ["stt", "tts"]
        : [configure.preset.capability];
    setProbing(true);
    try {
      for (const mode of modes) {
        const result = await voiceApi.testConfiguration({ ...payload, mode });
        if (!result.ok) {
          message.error(result.error || t("voice.probeFailed"));
          return;
        }
      }
      message.success(t("voice.probeSuccess"));
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("voice.probeFailed"),
      );
    } finally {
      setProbing(false);
    }
  };

  const handleSaveProvider = async () => {
    const payload = buildProviderPayload();
    if (!configure || !payload || !validateCredentials()) return;
    setSaving(true);
    try {
      const { preset, existing } = configure;
      if (existing) {
        await voiceApi.patchProvider(existing.id, payload);
      } else {
        await voiceApi.createProvider(payload);
      }
      // The active payload carries `stt_realtime`, so drop the cache even when
      // the active provider itself does not change (e.g. the switch was toggled).
      invalidateVoiceConfigCache();
      if (
        preset.kind !== "browser" &&
        (preset.capability === "stt" || preset.capability === "both") &&
        active.stt === "browser"
      ) {
        const next = await voiceApi.setActive({ stt: preset.id });
        setActive(next);
      }
      if (
        preset.kind !== "browser" &&
        (preset.capability === "tts" || preset.capability === "both") &&
        active.tts === "browser"
      ) {
        const next = await voiceApi.setActive({ tts: preset.id });
        setActive(next);
      }
      message.success(t("voice.saved"));
      setConfigure(null);
      await fetchAll();
    } catch {
      message.error(t("common.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const renderPresetCard = (preset: VoicePreset, kind: "stt" | "tts") => {
    const configured = findConfigured(preset);
    const isActive = active[kind] === preset.id;
    const needsSetup =
      preset.requires_key && !configured && preset.kind !== "browser";
    const logo = voiceLogoForKind(preset.kind);
    const canEdit = Boolean(preset.requires_key && configured);
    const canOpen = needsSetup || canEdit;

    return (
      <OctopCard
        key={`${kind}-${preset.id}`}
        clickable={canOpen}
        onClick={canOpen ? () => openConfigure(preset) : undefined}
      >
        <OctopCardHeader>
          <OctopCardIcon style={{ background: "transparent" }}>
            <img
              src={logo}
              alt={preset.name}
              className="block size-full object-contain"
              draggable={false}
            />
          </OctopCardIcon>
          <OctopCardTitleBlock>
            <OctopCardNameRow>
              <OctopCardName>{preset.name}</OctopCardName>
              {isActive ? (
                <OctopCardState tone="success">
                  <Check size={12} />
                  {t("voice.active")}
                </OctopCardState>
              ) : null}
              {preset.free ? (
                <OctopCardState>{t("voice.free")}</OctopCardState>
              ) : null}
              {preset.limited_free ? (
                <OctopCardState>{t("voice.limitedFree")}</OctopCardState>
              ) : null}
              {needsSetup ? (
                <OctopCardState tone="warning">
                  {t("voice.notConfigured")}
                </OctopCardState>
              ) : null}
            </OctopCardNameRow>
            <div className="mt-0.5 truncate text-xs leading-[18px] text-muted-foreground">
              {preset.kind}
            </div>
          </OctopCardTitleBlock>
        </OctopCardHeader>
        <OctopCardDesc>{preset.description}</OctopCardDesc>
        <OctopCardFooter>
          <OctopCardFooterStart>
            {needsSetup ? (
              <OctopCardHint>{t("voice.clickToConfigure")}</OctopCardHint>
            ) : canEdit ? (
              <OctopCardHint>{t("voice.clickToEdit")}</OctopCardHint>
            ) : null}
          </OctopCardFooterStart>
          {!needsSetup ? (
            <OctopCardFooterRight>
              <OctopCardOutlineBtn
                disabled={isActive}
                onClick={(e) => {
                  e.stopPropagation();
                  void setActiveProvider(kind, preset.id);
                }}
              >
                {isActive ? t("voice.current") : t("voice.setActive")}
              </OctopCardOutlineBtn>
            </OctopCardFooterRight>
          ) : null}
        </OctopCardFooter>
      </OctopCard>
    );
  };

  return (
    <>
      <p className="mt-0 mb-4 text-sm leading-[1.6] text-muted-foreground">
        {t("voice.description")}
      </p>

      {loading ? (
        <Text type="secondary">{t("voice.loading")}</Text>
      ) : (
        <>
          <section className={SECTION_CLASS}>
            <h3 className={SECTION_TITLE_CLASS}>{t("voice.sttSection")}</h3>
            <div className={GRID_CLASS}>
              {sttPresets.map((p) => renderPresetCard(p, "stt"))}
            </div>
          </section>

          <Divider className="!mt-6 !mb-5 !border-[var(--border)]" />

          <section className={SECTION_CLASS}>
            <h3 className={SECTION_TITLE_CLASS}>{t("voice.ttsSection")}</h3>
            <div className={GRID_CLASS}>
              {ttsPresets.map((p) => renderPresetCard(p, "tts"))}
            </div>
          </section>
        </>
      )}

      <Sheet
        open={!!configure}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setConfigure(null);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("voice.configureTitle", {
                name: configure?.preset.name ?? "",
              })}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            <Form layout="vertical">
              {configure?.preset.kind === "tencent" && (
                <>
                  <div className={DRAWER_HINT_CLASS}>
                    {t("voice.tencentHint")}
                  </div>
                  <Form.Item label="SecretId" required>
                    <Input
                      placeholder="SecretId"
                      value={secretId}
                      onChange={(e) => setSecretId(e.target.value)}
                    />
                  </Form.Item>
                  <Form.Item label="SecretKey" required>
                    <Input.Password
                      placeholder="SecretKey"
                      value={secretKey}
                      onChange={(e) => setSecretKey(e.target.value)}
                    />
                  </Form.Item>
                  <Form.Item
                    label={t("voice.realtimeStt")}
                    style={{ marginBottom: 8 }}
                  >
                    <Switch checked={realtimeStt} onChange={setRealtimeStt} />
                  </Form.Item>
                  <Form.Item label="AppID" required={realtimeStt}>
                    <Input
                      placeholder="1300000000"
                      value={appId}
                      disabled={!realtimeStt}
                      inputMode="numeric"
                      onChange={(e) => setAppId(e.target.value)}
                    />
                  </Form.Item>
                  {realtimeStt && (
                    <div className={DRAWER_HINT_CLASS}>
                      {t("voice.realtimeSttHint")}
                    </div>
                  )}
                </>
              )}
              {configure?.preset.kind === "openai" && (
                <>
                  <div className={DRAWER_HINT_CLASS}>
                    {t("voice.openaiHint")}
                  </div>
                  <Form.Item label="API Key" required>
                    <Input.Password
                      placeholder="API Key"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                    />
                  </Form.Item>
                  <Form.Item label={t("voice.mimoEndpoint")}>
                    <Select
                      value="https://api.openai.com/v1"
                      disabled
                      options={[
                        {
                          value: "https://api.openai.com/v1",
                          label: "OpenAI API",
                        },
                      ]}
                    />
                  </Form.Item>
                </>
              )}
              {configure?.preset.kind === "mimo" && (
                <>
                  <div className={DRAWER_HINT_CLASS}>{t("voice.mimoHint")}</div>
                  <Form.Item label={t("voice.mimoEndpoint")} required>
                    <Select
                      value={mimoEndpoint}
                      onChange={(v) => setMimoEndpoint(v)}
                      options={[
                        {
                          value: "payg",
                          label: t("voice.mimoEndpointPayg"),
                        },
                        {
                          value: "tokenplan",
                          label: t("voice.mimoEndpointTokenplan"),
                        },
                      ]}
                    />
                  </Form.Item>
                  <Form.Item label="API Key" required>
                    <Input.Password
                      placeholder="API Key (sk-... / tp-...)"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                    />
                  </Form.Item>
                  {configure.preset.capability === "tts" && (
                    <Form.Item label={t("voice.mimoVoice")}>
                      <Select
                        value={mimoVoiceId}
                        onChange={(v) => setMimoVoiceId(v)}
                        options={[
                          { value: "冰糖", label: "冰糖 (中文·女)" },
                          { value: "茉莉", label: "茉莉 (中文·女)" },
                          { value: "苏打", label: "苏打 (中文·男)" },
                          { value: "白桦", label: "白桦 (中文·男)" },
                          { value: "Mia", label: "Mia (EN·Female)" },
                          { value: "Chloe", label: "Chloe (EN·Female)" },
                          { value: "Milo", label: "Milo (EN·Male)" },
                          { value: "Dean", label: "Dean (EN·Male)" },
                        ]}
                      />
                    </Form.Item>
                  )}
                </>
              )}
            </Form>
          </div>
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button onClick={() => setConfigure(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              icon={<Activity size={14} />}
              loading={probing}
              onClick={() => void handleProbe()}
            >
              {t("voice.probe")}
            </Button>
            <Button
              type="primary"
              loading={saving}
              onClick={() => void handleSaveProvider()}
            >
              {t("common.save")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}

export default VoiceSettingsPanel;
