import { useTranslation } from "react-i18next";
import { AutoComplete, Button, Form, Input, Radio } from "@/ui";
import type { LayaStatus } from "../../../../api/modules/decision";
import { LayaLocalInstall } from "./LayaLocalInstall";
import {
  defaultEndpoint,
  defaultModel,
  JEV_MODEL,
  JEV_MODELS,
  LAYA_AUTO,
  LAYA_ENDPOINT,
  MICROSOFT_MODELS,
  OPENROUTER_DECISIONS,
  type PresetId,
} from "./decisionShared";

export function DrawerFields({
  preset,
  endpoint,
  model,
  apiKey,
  apiKeySet,
  filledSavedKey,
  openRouterProviderId,
  onEndpoint,
  onModel,
  onApiKey,
  onUseSavedKey,
  layaActive,
  onLayaStatus,
}: {
  preset: PresetId;
  endpoint: string;
  model: string;
  apiKey: string;
  apiKeySet: boolean;
  filledSavedKey: boolean;
  openRouterProviderId?: number;
  onEndpoint: (value: string) => void;
  onModel: (value: string) => void;
  onApiKey: (value: string) => void;
  onUseSavedKey: () => void;
  layaActive: boolean;
  onLayaStatus: (status: LayaStatus) => void;
}) {
  const { t } = useTranslation();
  const cloud = preset === "jev" || preset === "microsoft";
  const modelRequired = cloud;
  const keyRequired =
    endpoint.includes("openrouter.ai") && !apiKeySet && !filledSavedKey;
  const label = (text: string, required: boolean) => (
    <span>
      {text}
      {required ? (
        <>
          {" "}
          <span className="text-destructive">*</span>
        </>
      ) : null}
    </span>
  );
  const layaModels = [
    { value: LAYA_AUTO, label: t("models.decisionLayaModelAuto") },
    { value: "multilingual", label: t("models.decisionLayaModelMulti") },
    { value: "english", label: t("models.decisionLayaModelEn") },
    { value: "typed-decisions", label: t("models.decisionLayaModelTyped") },
  ];
  const modelOptions =
    preset === "laya"
      ? layaModels
      : (preset === "microsoft" ? MICROSOFT_MODELS : JEV_MODELS).map(
          (value) => ({
            value,
            label: value,
          }),
        );
  const showSavedKey =
    cloud && openRouterProviderId != null && endpoint.includes("openrouter.ai");
  return (
    <div className="flex flex-col">
      <div className="mt-0 mb-4 rounded-md bg-muted px-3 py-2.5 text-[13px] leading-normal text-muted-foreground">
        {t(
          preset === "jev"
            ? "models.decisionJevDetail"
            : preset === "microsoft"
              ? "models.decisionMsDetail"
              : preset === "laya"
                ? "models.decisionLayaDetail"
                : "models.decisionCustomDetail",
        )}
      </div>
      {preset === "laya" ? (
        <LayaLocalInstall
          active={layaActive}
          onStatusChange={onLayaStatus}
          onReady={() => {
            onEndpoint(LAYA_ENDPOINT);
            onModel(LAYA_AUTO);
          }}
        />
      ) : null}
      <div className="mb-3 text-[13px] font-semibold text-foreground">
        {t("models.decisionConnection")}
      </div>
      <Form
        className="[&_.octop-form-item]:mb-5.5 [&_.octop-form-item-extra]:mt-1 [&_.octop-form-item-extra]:text-xs [&_.octop-form-item-extra]:leading-normal [&_.octop-form-item-extra]:text-muted-foreground"
        layout="vertical"
        requiredMark={false}
      >
        <Form.Item label={label(t("models.decisionEndpoint"), true)}>
          <Input
            value={endpoint}
            placeholder={defaultEndpoint(preset) || OPENROUTER_DECISIONS}
            spellCheck={false}
            onChange={(event) => onEndpoint(event.target.value)}
          />
        </Form.Item>
        <Form.Item
          label={label(t("models.decisionModel"), modelRequired)}
          extra={
            preset === "laya"
              ? undefined
              : preset === "custom"
                ? t("models.decisionCustomModelHint")
                : t("models.decisionModelPick")
          }
        >
          {preset === "laya" ? (
            <>
              <Radio.Group
                className="m-0 flex w-full flex-col gap-2.5 rounded-md bg-muted p-3 [&_.octop-radio-wrapper]:me-0 [&_.octop-radio-wrapper]:leading-normal"
                value={model || LAYA_AUTO}
                onChange={(event) => onModel(event.target.value)}
              >
                {layaModels.map((item) => (
                  <Radio key={item.value} value={item.value}>
                    {item.label}
                  </Radio>
                ))}
              </Radio.Group>
              <p className="mt-3 mb-0 text-xs leading-[1.6] text-muted-foreground">
                {t("models.decisionModelOptional")}
              </p>
            </>
          ) : (
            <AutoComplete
              value={model}
              options={preset === "custom" ? [] : modelOptions}
              filterOption={(input, option) => {
                const haystack = `${option?.value ?? ""} ${option?.label ?? ""}`;
                return haystack
                  .toLowerCase()
                  .includes(input.trim().toLowerCase());
              }}
              onChange={onModel}
            >
              <Input
                spellCheck={false}
                placeholder={defaultModel(preset) || JEV_MODEL}
              />
            </AutoComplete>
          )}
        </Form.Item>
        <Form.Item
          label={label(t("models.decisionApiKey"), keyRequired)}
          extra={
            filledSavedKey
              ? t("models.decisionSavedKeyReady")
              : apiKeySet
                ? t("models.decisionApiKeyKeep")
                : preset === "laya"
                  ? t("models.decisionLayaKeyHint")
                  : t("models.decisionApiKeyHint")
          }
        >
          <Input.Password
            value={apiKey}
            autoComplete="new-password"
            onChange={(event) => onApiKey(event.target.value)}
          />
        </Form.Item>
        {showSavedKey || endpoint.includes("openrouter.ai") ? (
          <div className="mt-1 flex flex-wrap items-center gap-3 text-[13px] [&_.octop-btn-link]:h-auto [&_.octop-btn-link]:p-0">
            {showSavedKey ? (
              <Button type="link" size="small" onClick={onUseSavedKey}>
                {t("models.decisionUseSavedKey")}
              </Button>
            ) : null}
            {endpoint.includes("openrouter.ai") ? (
              <a
                href="https://openrouter.ai/keys"
                target="_blank"
                rel="noreferrer"
              >
                {t("models.decisionCreateKey")}
              </a>
            ) : null}
          </div>
        ) : null}
      </Form>
    </div>
  );
}
