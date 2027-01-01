import type { TFunction } from "i18next";
import { loadFormDraft } from "@/utils/formDraft";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import {
  connectorsApi,
  type ConnectorAuthInfo,
  type ConnectorCatalogEntry,
  type ConnectorCliInstallResult,
  type ConnectorInstance,
  type ConnectorInstanceDetail,
} from "@/api/modules/connectors";
import {
  HIDE_INLINE_FIELD_GUIDE_KINDS,
  INLINE_CREDENTIAL_GUIDE_KINDS,
} from "@/components/connectorDefs";
import { isGuidedConnector } from "./guidedConnectorUtils";
import { oauthCallbackSupported } from "./oauthCallback";
import {
  BROWSER_LOGIN_KINDS,
  isHostCliConnector,
  previewToFormValues,
  visibilityFromDetail,
} from "./connectorConfigModel";

export function readSanitizedConnectorDraft(
  draftScope: string,
  entry: ConnectorCatalogEntry | null,
): Record<string, unknown> | null {
  if (!draftScope) return null;
  const rawDraft = loadFormDraft(draftScope);
  if (!rawDraft) return null;
  const draft = { ...rawDraft };
  if (entry?.auth_kind === "custom_fields") {
    for (const field of entry.credential_fields ?? []) {
      if (field.field_type !== "url") continue;
      const val = String(draft[field.key] ?? "").trim();
      if (val && !/^https?:\/\//i.test(val)) {
        delete draft[field.key];
      }
    }
  }
  return draft;
}

export function deriveConnectorAuthMeta(
  entry: ConnectorCatalogEntry,
  authInfo: ConnectorAuthInfo | null,
  hasStoredCredentials: boolean,
  t: TFunction,
) {
  const hasOAuthPopup =
    entry.auth_kind === "oauth2" &&
    entry.oauth_ready &&
    oauthCallbackSupported();
  const isBrowserLoginKind = BROWSER_LOGIN_KINDS.has(entry.kind);
  const hasAuthorizeUrl = Boolean(authInfo?.authorize_url);
  const hasLoginUrl = Boolean(authInfo?.login_url);
  const guideUrl = authInfo?.guide_url ?? entry.guide_url ?? entry.doc_url;
  const manualUrl = authInfo?.manual_url ?? entry.manual_url ?? guideUrl;
  const catalogAuthHint = authInfo?.auth_hint ?? entry.auth_hint;
  const authHint =
    entry.kind === "qcc" && !hasOAuthPopup
      ? t(
          "connectors.qccApiKeyOnlyHint",
          "当前环境无法完成 OAuth 回调。请打开授权页获取 API Key，粘贴后探测并保存。",
        )
      : catalogAuthHint;
  const guidedKind = isGuidedConnector(entry.kind) ? entry.kind : null;
  const secretRequired = !hasStoredCredentials;
  const hideTopAuth = INLINE_CREDENTIAL_GUIDE_KINDS.has(entry.kind);
  const hideFieldGuide = HIDE_INLINE_FIELD_GUIDE_KINDS.has(entry.kind);
  const hideGuideLink =
    hideTopAuth ||
    Boolean(entry.quick_auth_url && guideUrl === entry.quick_auth_url);
  return {
    hasOAuthPopup,
    isBrowserLoginKind,
    hasAuthorizeUrl,
    hasLoginUrl,
    guideUrl,
    manualUrl,
    authHint,
    guidedKind,
    secretRequired,
    hideTopAuth,
    hideFieldGuide,
    hideGuideLink,
  };
}

interface DraftFormLike {
  setFieldsValue: (values: Record<string, unknown>) => void;
}

export function loadConnectorDrawerData({
  entry,
  instance,
  form,
  applyConnectorDraft,
  setAuthInfo,
  setCliInfo,
  setLoadingDetail,
  setInstanceDetail,
  setConnectorVisibility,
  setConnectorGroupIds,
  setShowManual,
  setFeishuAuthNeedsReauth,
  setFeishuUserReady,
  setFeishuRefreshExpiresAt,
}: {
  entry: ConnectorCatalogEntry;
  instance: ConnectorInstance | null;
  form: DraftFormLike;
  applyConnectorDraft: () => void;
  setAuthInfo: (value: ConnectorAuthInfo | null) => void;
  setCliInfo: (value: ConnectorCliInstallResult | null) => void;
  setLoadingDetail: (value: boolean) => void;
  setInstanceDetail: (value: ConnectorInstanceDetail | null) => void;
  setConnectorVisibility: (value: ResourceVisibilityMode) => void;
  setConnectorGroupIds: (value: string[]) => void;
  setShowManual: (value: boolean) => void;
  setFeishuAuthNeedsReauth: (value: boolean) => void;
  setFeishuUserReady: (value: boolean) => void;
  setFeishuRefreshExpiresAt: (value: string | null) => void;
}): void {
  void connectorsApi
    .authInfo(entry.kind)
    .then(setAuthInfo)
    .catch(() => {
      setAuthInfo({
        authorize_url: entry.quick_auth_url ?? null,
        login_url: entry.login_url ?? null,
        guide_url: entry.guide_url ?? entry.doc_url ?? null,
        manual_url:
          entry.manual_url ?? entry.guide_url ?? entry.doc_url ?? null,
        auth_hint: entry.auth_hint ?? null,
      });
    });

  if (isHostCliConnector(entry.kind)) {
    void connectorsApi
      .cliStatus(entry.kind)
      .then(setCliInfo)
      .catch(() => {
        setCliInfo(null);
      });
  }

  if (!instance) {
    applyConnectorDraft();
    return;
  }

  setLoadingDetail(true);
  void connectorsApi
    .getInstance(instance.instance_id)
    .then((detail) => {
      setInstanceDetail(detail);
      form.setFieldsValue(previewToFormValues(entry, detail));
      const next = visibilityFromDetail(detail);
      setConnectorVisibility(next.visibility);
      setConnectorGroupIds(next.groupIds);
      if (detail.credentials_preview?.oauth_configured) {
        setShowManual(false);
      }
      if (detail.credentials_preview?.user_auth_configured) {
        const needs =
          detail.credentials_preview.user_auth_needs_reauth === true ||
          detail.credentials_preview.user_auth_valid === false;
        setFeishuAuthNeedsReauth(needs);
        setFeishuUserReady(!needs);
        setFeishuRefreshExpiresAt(
          detail.credentials_preview.user_refresh_expires_at ?? null,
        );
      }
      applyConnectorDraft();
      setLoadingDetail(false);
    })
    .catch(() => {
      form.setFieldsValue({
        display_name: instance.display_name || entry.name,
        description: instance.description || entry.description,
        default_open: instance.default_open === true,
      });
      const next = visibilityFromDetail(instance);
      setConnectorVisibility(next.visibility);
      setConnectorGroupIds(next.groupIds);
      applyConnectorDraft();
      setLoadingDetail(false);
    });
}
