import { useEffect, useState } from "react";
import {
  Button,
  Collapse,
  Form,
  InputNumber,
  Slider,
  Switch,
  Typography,
  message,
} from "@octop/ui";
import { useTranslation } from "react-i18next";
import { decisionApi, type DecisionSettings } from "@/api/modules/decision";
import { apiErrorMessage } from "@/utils/apiError";
import {
  defaultEndpoint,
  defaultModel,
  JEV_MODEL,
  OPENROUTER_DECISIONS,
  PRESETS,
  type PresetId,
} from "./decisionShared";
import {
  decisionConnectionFor,
  decisionDraftsFrom,
  inferDecisionPreset,
  savedEndpointsFrom,
  type ServiceDraft,
} from "./decisionSettingsHelpers";
import {
  DecisionEditorSheet,
  DecisionProviderCardGrid,
  DecisionScopeGrid,
} from "./DecisionProviderCardGrid";

const PANEL_CLASS = "w-full";
const INTRO_CLASS = "mt-0 mb-4 text-sm leading-[1.6] text-muted-foreground";
const HOST_CLOUD_CLASS =
  "text-primary bg-primary/10 border-[color-mix(in_srgb,var(--primary)_28%,transparent)]";
const HOST_LOCAL_CLASS =
  "text-[#047857] bg-success/10 border-[color-mix(in_srgb,#10b981_22%,transparent)]";
const HOST_OWN_CLASS = "text-muted-foreground bg-muted border-border";

const { Paragraph, Text } = Typography;

export function DecisionSettingsPanel({
  openRouterProviderId,
}: {
  openRouterProviderId?: number;
}) {
  const { t } = useTranslation();
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [preset, setPreset] = useState<PresetId>("jev");
  const [drafts, setDrafts] = useState<Record<PresetId, ServiceDraft>>(() =>
    decisionDraftsFrom({
      enabled: false,
      provider: "jev",
      endpoint: "",
      model: "",
      skills: true,
      tools: false,
      team: true,
      threshold: 0.6,
      tool_min_count: 8,
      api_key_set: false,
      active: false,
    }),
  );
  const [savedProvider, setSavedProvider] = useState<PresetId>("jev");
  const [savedEndpoints, setSavedEndpoints] = useState<
    Record<PresetId, string>
  >({
    jev: "",
    microsoft: "",
    laya: "",
    custom: "",
  });
  const [savedActive, setSavedActive] = useState(false);
  const [layaReady, setLayaReady] = useState(false);
  const [editing, setEditing] = useState<PresetId | null>(null);
  const enabled = Form.useWatch("enabled", form);
  const skills = Form.useWatch("skills", form);
  const tools = Form.useWatch("tools", form);
  const team = Form.useWatch("team", form);

  const applySaved = (saved: DecisionSettings) => {
    const next = inferDecisionPreset(saved);
    setPreset(next);
    setSavedProvider(next);
    setSavedEndpoints(savedEndpointsFrom(saved));
    setSavedActive(saved.active);
    setDrafts(decisionDraftsFrom(saved));
    form.setFieldsValue({ ...saved, provider: next, api_key: "" });
  };

  useEffect(() => {
    let cancelled = false;
    void decisionApi
      .get()
      .then((settings) => {
        if (cancelled) return;
        applySaved(settings);
      })
      .catch((error: unknown) => {
        if (!cancelled)
          message.error(
            apiErrorMessage(error, t("models.decisionLoadFailed"), t),
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // applySaved closes over the form instance, which is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, message, t]);

  useEffect(() => {
    void decisionApi
      .layaStatus()
      .then((status) => setLayaReady(status.running))
      .catch(() => setLayaReady(false));
  }, []);

  const patchDraft = (id: PresetId, patch: Partial<ServiceDraft>) => {
    setDrafts((current) => ({
      ...current,
      [id]: { ...current[id], ...patch },
    }));
  };

  const selectProvider = (id: PresetId) => {
    setPreset(id);
    form.setFieldValue("provider", id);
    setDrafts((current) => {
      const draft = current[id];
      if (draft.endpoint || draft.model) return current;
      return {
        ...current,
        [id]: {
          ...draft,
          endpoint: defaultEndpoint(id),
          model: defaultModel(id),
        },
      };
    });
  };

  const openEditor = (id: PresetId) => {
    setEditing(id);
    setDrafts((current) => {
      const draft = current[id];
      if (draft.endpoint || draft.model) return current;
      return {
        ...current,
        [id]: {
          ...draft,
          endpoint: defaultEndpoint(id),
          model: defaultModel(id),
        },
      };
    });
  };

  const persist = async (forceId?: PresetId) => {
    const values = form.getFieldsValue(true);
    const selected = decisionConnectionFor(
      preset,
      drafts[preset].endpoint,
      drafts[preset].model,
    );
    if (values.enabled && !/^https?:\/\//i.test(selected.endpoint)) {
      message.error(t("models.decisionNeedEndpoint"));
      return false;
    }
    if (
      values.enabled &&
      (preset === "jev" || preset === "microsoft") &&
      !selected.model
    ) {
      message.error(t("models.decisionNeedModel"));
      return false;
    }
    setSaving(true);
    try {
      const saved = await decisionApi.save({
        enabled: Boolean(values.enabled),
        provider: selected.provider,
        endpoint: selected.endpoint,
        model: selected.model,
        skills: Boolean(values.skills),
        tools: Boolean(values.tools),
        team: Boolean(values.team),
        threshold: Number(values.threshold),
        tool_min_count: Number(values.tool_min_count),
        services: PRESETS.map((id) => {
          const keep =
            id === preset ||
            id === forceId ||
            Boolean(savedEndpoints[id]) ||
            drafts[id].edited;
          const connection = keep
            ? decisionConnectionFor(id, drafts[id].endpoint, drafts[id].model)
            : { provider: id, endpoint: "", model: "" };
          return {
            provider: id,
            endpoint: connection.endpoint,
            model: connection.model,
            api_key: keep && drafts[id].apiKey ? drafts[id].apiKey : null,
            source_provider_id:
              keep && !drafts[id].apiKey ? drafts[id].sourceProviderId : null,
          };
        }),
      });
      applySaved(saved);
      message.success(t("models.decisionSaved"));
      return true;
    } catch (error) {
      message.error(apiErrorMessage(error, t("common.saveFailed"), t));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveEditor = async () => {
    if (!editing) return;
    const connection = decisionConnectionFor(
      editing,
      drafts[editing].endpoint,
      drafts[editing].model,
    );
    if (!/^https?:\/\//i.test(connection.endpoint)) {
      message.error(t("models.decisionNeedEndpoint"));
      return;
    }
    if ((editing === "jev" || editing === "microsoft") && !connection.model) {
      message.error(t("models.decisionNeedModel"));
      return;
    }
    if (await persist(editing)) setEditing(null);
  };

  const runTest = async (id: PresetId) => {
    const connection = decisionConnectionFor(
      id,
      drafts[id].endpoint,
      drafts[id].model,
    );
    if (!connection.endpoint.trim()) {
      message.error(t("models.decisionNeedEndpoint"));
      return;
    }
    setTestingId(id);
    try {
      const result = await decisionApi.test({
        endpoint: connection.endpoint,
        model: connection.model,
        provider: connection.provider,
        api_key: drafts[id].apiKey || undefined,
        source_provider_id: drafts[id].apiKey
          ? undefined
          : (drafts[id].sourceProviderId ?? undefined),
      });
      if (result.ok) {
        message.success(
          t("models.decisionTestOk", {
            probability: Number(result.probability).toFixed(2),
          }),
        );
      } else {
        message.error(result.error || t("models.decisionTestFailed"));
      }
    } catch (error) {
      message.error(apiErrorMessage(error, t("models.decisionTestFailed"), t));
    } finally {
      setTestingId(null);
    }
  };

  const choiceCopy: Record<
    PresetId,
    { name: string; host: string; blurb: string; hostTone: string }
  > = {
    jev: {
      name: t("models.decisionJevName"),
      host: t("models.decisionJevHost"),
      blurb: t("models.decisionJevBlurb"),
      hostTone: HOST_CLOUD_CLASS,
    },
    microsoft: {
      name: t("models.decisionMsName"),
      host: t("models.decisionMsHost"),
      blurb: t("models.decisionMsBlurb"),
      hostTone: HOST_CLOUD_CLASS,
    },
    laya: {
      name: t("models.decisionLayaName"),
      host: t("models.decisionLayaHost"),
      blurb: t("models.decisionLayaBlurb"),
      hostTone: HOST_LOCAL_CLASS,
    },
    custom: {
      name: t("models.decisionCustomName"),
      host: t("models.decisionCustomHost"),
      blurb: t("models.decisionCustomBlurb"),
      hostTone: HOST_OWN_CLASS,
    },
  };

  const taskChecked = { skills, tools, team } as const;

  return (
    <>
      <Form
        className={PANEL_CLASS}
        form={form}
        layout="vertical"
        disabled={loading}
        initialValues={{
          enabled: false,
          provider: "jev",
          endpoint: OPENROUTER_DECISIONS,
          model: JEV_MODEL,
          skills: true,
          tools: false,
          team: true,
          threshold: 0.6,
          tool_min_count: 8,
        }}
      >
        <p className={INTRO_CLASS}>{t("models.decisionIntro")}</p>
        <div className="mb-1 flex items-center gap-2.5">
          <Form.Item name="enabled" valuePropName="checked" noStyle>
            <Switch />
          </Form.Item>
          <span className="flex items-center gap-2 text-foreground">
            {t("models.decisionEnabled")}
          </span>
        </div>
        {enabled ? (
          <>
            <DecisionProviderCardGrid
              preset={preset}
              savedEndpoints={savedEndpoints}
              drafts={drafts}
              layaReady={layaReady}
              testingId={testingId}
              choiceCopy={choiceCopy}
              onSelectProvider={selectProvider}
              onOpenEditor={openEditor}
              onRunTest={(id) => void runTest(id)}
            />

            <DecisionScopeGrid
              taskChecked={taskChecked}
              onToggle={(name, checked) => form.setFieldValue(name, checked)}
            />
            <Form.Item name="skills" valuePropName="checked" hidden>
              <Switch />
            </Form.Item>
            <Form.Item name="tools" valuePropName="checked" hidden>
              <Switch />
            </Form.Item>
            <Form.Item name="team" valuePropName="checked" hidden>
              <Switch />
            </Form.Item>

            <Collapse
              className="mt-2 bg-transparent"
              ghost
              items={[
                {
                  key: "more",
                  label: t("models.decisionMore"),
                  children: (
                    <>
                      <Form.Item
                        name="threshold"
                        label={t("models.decisionThreshold")}
                        extra={t("models.decisionThresholdHint")}
                      >
                        <Slider
                          min={0.05}
                          max={0.95}
                          step={0.05}
                          marks={{
                            0.4: t("models.decisionLoose"),
                            0.6: t("models.decisionBalanced"),
                            0.8: t("models.decisionStrict"),
                          }}
                        />
                      </Form.Item>
                      <Form.Item
                        name="tool_min_count"
                        label={t("models.decisionToolMin")}
                        extra={t("models.decisionToolMinHint")}
                      >
                        <InputNumber min={1} max={100} step={1} />
                      </Form.Item>
                    </>
                  ),
                },
              ]}
            />
          </>
        ) : null}

        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button
            type="primary"
            loading={saving}
            onClick={() => void persist()}
          >
            {t("common.save")}
          </Button>
        </div>
        <Paragraph className="mt-3 mb-0 text-[13px] leading-normal text-muted-foreground">
          <Text type="secondary">
            {enabled
              ? t("models.decisionFallback")
              : t("models.decisionOffHint")}
          </Text>
        </Paragraph>
      </Form>
      <DecisionEditorSheet
        editing={editing}
        title={editing ? choiceCopy[editing].name : ""}
        draft={editing ? drafts[editing] : null}
        openRouterProviderId={openRouterProviderId}
        layaActive={savedActive && savedProvider === "laya"}
        testing={editing !== null && testingId === editing}
        saving={saving}
        onClose={() => setEditing(null)}
        onLayaStatus={setLayaReady}
        onPatchDraft={patchDraft}
        onUseSavedKey={(id) => {
          if (openRouterProviderId == null) return;
          patchDraft(id, {
            apiKey: "",
            filledSavedKey: true,
            sourceProviderId: openRouterProviderId,
            edited: true,
          });
        }}
        onTest={(id) => void runTest(id)}
        onSave={() => void saveEditor()}
      />
    </>
  );
}
