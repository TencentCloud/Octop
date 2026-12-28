import type { TFunction } from "i18next";
import { message } from "@/utils/message";
import { apiErrorMessage, probeErrorMessage } from "@/utils/apiError";
import { clearFormDraft, saveFormDraft } from "@/utils/formDraft";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import {
  connectorsApi,
  type ConnectorCatalogEntry,
  type ConnectorInstance,
  type ConnectorInstanceDetail,
} from "@/api/modules/connectors";
import { CALDAV_PROVIDERS, caldavProviderById } from "./caldavProviders";
import {
  buildCredentials,
  customCredentialConfigChanged,
  hasFreshCredentialInput,
  nextAvailableDisplayName,
  visibilityFields,
} from "./connectorConfigModel";

export interface BrowserLoginExtra {
  token: string;
  refresh_token?: string;
  expires_in?: number;
  oauth_client_id?: string;
}

interface MinimalFormLike {
  getFieldValue: (name: string) => unknown;
  getFieldsValue: (all?: boolean) => Record<string, unknown>;
  setFieldsValue: (values: Record<string, unknown>) => void;
  validateFields: () => Promise<unknown>;
}

export function buildCredentialsWithBrowserLogin(
  targetEntry: ConnectorCatalogEntry,
  values: Record<string, unknown>,
  extra: BrowserLoginExtra | null,
): Record<string, unknown> {
  const credentials = buildCredentials(targetEntry, values);
  if (
    targetEntry.kind === "cnb" &&
    extra &&
    extra.refresh_token &&
    credentials.token === extra.token
  ) {
    credentials.refresh_token = extra.refresh_token;
    if (extra.expires_in) credentials.expires_in = extra.expires_in;
    if (extra.oauth_client_id) {
      credentials.oauth_client_id = extra.oauth_client_id;
    }
  }
  return credentials;
}

export function syncCaldavDraftText({
  entry,
  instance,
  form,
  id,
  existingDisplayNames,
  t,
}: {
  entry: ConnectorCatalogEntry | null;
  instance: ConnectorInstance | null;
  form: MinimalFormLike;
  id: string;
  existingDisplayNames?: Set<string>;
  t: TFunction;
}): void {
  if (!entry || instance) return;
  const textFor = (providerId: string) =>
    providerId === "custom"
      ? { name: entry.name, description: entry.description }
      : {
          name: t(`connectors.caldavProviderNames.${providerId}`),
          description: t(`connectors.caldavProviderDescriptions.${providerId}`),
        };
  const unique = (name: string) =>
    nextAvailableDisplayName(name, existingDisplayNames);
  const generated = CALDAV_PROVIDERS.map((item) => textFor(item.id));
  const next = textFor(id);
  const name = String(form.getFieldValue("display_name") ?? "");
  const description = String(form.getFieldValue("description") ?? "");
  if (!name || generated.some((item) => unique(item.name) === name)) {
    form.setFieldsValue({ display_name: unique(next.name) });
  }
  if (
    !description ||
    generated.some((item) => item.description === description)
  ) {
    form.setFieldsValue({ description: next.description });
  }
}

export function applyCaldavProviderChoice({
  id,
  entry,
  instance,
  form,
  existingDisplayNames,
  draftScope,
  caldavProviderIdForUrl,
  t,
}: {
  id: string;
  entry: ConnectorCatalogEntry | null;
  instance: ConnectorInstance | null;
  form: MinimalFormLike;
  existingDisplayNames?: Set<string>;
  draftScope: string;
  caldavProviderIdForUrl: (url: string) => string;
  t: TFunction;
}): void {
  const { url } = caldavProviderById(id);
  const current = String(form.getFieldValue("url") ?? "");
  const typed = caldavProviderIdForUrl(current) === "custom";
  // Keep a hand-typed address when switching to a provider without a fixed one.
  if (url || !typed) form.setFieldsValue({ url });
  syncCaldavDraftText({ entry, instance, form, id, existingDisplayNames, t });
  if (draftScope) saveFormDraft(draftScope, form.getFieldsValue(true));
}

export async function runConnectorProbe({
  entry,
  instance,
  instanceDetail,
  hasStoredCredentials,
  form,
  browserLoginExtra,
  setProbing,
  setProbeResult,
  t,
}: {
  entry: ConnectorCatalogEntry;
  instance: ConnectorInstance | null;
  instanceDetail: ConnectorInstanceDetail | null;
  hasStoredCredentials: boolean;
  form: MinimalFormLike;
  browserLoginExtra: BrowserLoginExtra | null;
  setProbing: (value: boolean) => void;
  setProbeResult: (
    value: { name: string; description: string }[] | null,
  ) => void;
  t: TFunction;
}): Promise<void> {
  const values = form.getFieldsValue();
  const preview = instanceDetail?.credentials_preview ?? {};
  const freshSecret = hasFreshCredentialInput(entry, values);
  const feishuAppIdChanged =
    entry.kind === "feishu-cli" &&
    Boolean(preview.app_id) &&
    String(values.app_id ?? "").trim() !== String(preview.app_id ?? "").trim();
  const wecomBotIdChanged =
    entry.kind === "wecom-cli" &&
    Boolean(preview.bot_id) &&
    String(values.bot_id ?? "").trim() !== String(preview.bot_id ?? "").trim();
  const customConfigChanged = customCredentialConfigChanged(
    entry,
    values,
    preview,
  );
  const customHasStoredSecret = (entry.credential_fields ?? []).some(
    (field) => field.secret && preview[`${field.key}_configured`] === true,
  );
  const identityChanged =
    feishuAppIdChanged || wecomBotIdChanged || customConfigChanged;
  if (
    identityChanged &&
    !freshSecret &&
    (entry.auth_kind !== "custom_fields" || customHasStoredSecret)
  ) {
    message.warning(
      entry.kind === "feishu-cli"
        ? t(
            "connectors.probeNeedSecretAfterAppIdChange",
            "App ID 已修改，请填写 App Secret 后再探测",
          )
        : entry.kind === "wecom-cli"
          ? t(
              "connectors.probeNeedSecretAfterBotIdChange",
              "Bot ID 已修改，请填写 Secret 后再探测",
            )
          : t(
              "connectors.probeNeedSecretAfterConfigChange",
              "连接配置已修改，请重新填写密钥后再探测",
            ),
    );
    return;
  }
  const freshInput = freshSecret || identityChanged;
  // Only reuse saved creds when the form still matches the stored identity.
  const canUseStored = hasStoredCredentials && instance && !freshInput;

  if (!canUseStored) {
    try {
      await form.validateFields();
    } catch {
      message.warning(
        t("connectors.probeNeedConfig", "请先填写连接配置后再探测"),
      );
      return;
    }
  }

  setProbing(true);
  setProbeResult(null);
  try {
    const r = canUseStored
      ? await connectorsApi.testInstance(instance.instance_id)
      : await connectorsApi.testCredentials({
          kind: entry.kind,
          credentials: buildCredentialsWithBrowserLogin(
            entry,
            values,
            browserLoginExtra,
          ),
        });
    if (r.ok) {
      const tools = r.tools ?? [];
      setProbeResult(tools);
      if (canUseStored) {
        message.success(
          t(
            "connectors.probeUsedStoredCredentials",
            "探测通过（使用已保存的凭证）",
          ),
        );
      }
    } else {
      setProbeResult(null);
      message.error(
        probeErrorMessage(r, t("connectors.probeFailed", "探测失败"), t),
      );
    }
  } catch (e) {
    console.error(e);
    message.error(
      apiErrorMessage(e, t("connectors.probeFailed", "探测失败"), t),
    );
  }
  setProbing(false);
}

export async function runConnectorSubmit({
  entry,
  instance,
  hasStoredCredentials,
  connectorVisibility,
  connectorGroupIds,
  draftScope,
  form,
  browserLoginExtra,
  setSaving,
  onSaved,
  onClose,
  t,
}: {
  entry: ConnectorCatalogEntry;
  instance: ConnectorInstance | null;
  hasStoredCredentials: boolean;
  connectorVisibility: ResourceVisibilityMode;
  connectorGroupIds: string[];
  draftScope: string;
  form: MinimalFormLike;
  browserLoginExtra: BrowserLoginExtra | null;
  setSaving: (value: boolean) => void;
  onSaved: (created?: ConnectorInstance) => void;
  onClose: () => void;
  t: TFunction;
}): Promise<void> {
  try {
    await form.validateFields();
  } catch {
    return;
  }
  const values = form.getFieldsValue();
  if (entry.auth_kind === "oauth2") {
    const token = String(values.access_token ?? "").trim();
    const apiKey =
      entry.kind === "qcc" ? String(values.api_key ?? "").trim() : "";
    if (!hasStoredCredentials && !token && !apiKey) {
      message.warning(
        entry.kind === "qcc"
          ? t("connectors.qccNeedAuthOrKey", "请先完成一键授权，或填写 API Key")
          : t("connectors.oauthNeedToken", "请先完成授权或手动填写 Token"),
      );
      return;
    }
  }
  if (connectorVisibility === "groups" && connectorGroupIds.length === 0) {
    message.error(t("resourceVisibility.needGroup"));
    return;
  }
  setSaving(true);
  try {
    const payload = buildCredentialsWithBrowserLogin(
      entry,
      values,
      browserLoginExtra,
    );
    const share = visibilityFields(connectorVisibility, connectorGroupIds);
    if (instance) {
      await connectorsApi.patchInstance(instance.instance_id, {
        display_name: values.display_name as string,
        description: values.description as string,
        credentials: payload,
        default_open: values.default_open === true,
        ...share,
      });
    } else {
      const created = await connectorsApi.createInstance({
        kind: entry.kind,
        display_name: values.display_name as string,
        description: values.description as string,
        credentials: payload,
        default_open: values.default_open === true,
        ...share,
      });
      if (entry.kind === "agently-cli" || entry.kind === "dingtalk-cli") {
        clearFormDraft(draftScope);
        message.success(t("connectors.createSuccess", "连接器已创建"));
        onSaved(created);
        setSaving(false);
        return;
      }
    }
    message.success(
      instance
        ? t("connectors.saveSuccess", "连接器已保存")
        : t("connectors.createSuccess", "连接器已创建"),
    );
    clearFormDraft(draftScope);
    onSaved();
    onClose();
  } catch (e) {
    console.error(e);
    message.error(
      apiErrorMessage(e, t("connectors.createFailed", "创建失败"), t),
    );
  }
  setSaving(false);
}
