import type { ReactNode } from "react";
import { Button, Input, Space, Tooltip, Typography } from "@/ui";
import { Check, Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import SsoProviderCard from "./SsoProviderCard";
import {
  SSO_ASIDE_CARD_CLASS,
  SSO_ASIDE_CLASS,
  SSO_ASIDE_TITLE_CLASS,
  SSO_GUIDE_CLASS,
  SSO_GUIDE_CURRENT_CLASS,
  SSO_GUIDE_DONE_CLASS,
  SSO_GUIDE_INDEX_CLASS,
  SSO_GUIDE_ITEM_CLASS,
  SSO_GUIDE_LIST_CLASS,
  SSO_KIND_BADGE_CLASS,
  SSO_LAYOUT_CLASS,
  SSO_PREVIEW_BTN_CLASS,
  SSO_PREVIEW_BTN_MUTED_CLASS,
  SSO_PREVIEW_HINT_CLASS,
  SSO_REDIRECT_CARD_CLASS,
  SSO_REDIRECT_DOCS_CLASS,
  SSO_REDIRECT_HEADER_CLASS,
  SSO_REDIRECT_INPUT_CLASS,
  SSO_REDIRECT_ROW_CLASS,
  SSO_SECTION_HINT_CLASS,
  SSO_SECTION_TITLE_CLASS,
  SSO_STANDALONE_CLASS,
  SSO_STANDALONE_META_CLASS,
  SSO_STANDALONE_TOOLBAR_CLASS,
} from "./userStyles";

const OAUTH_GUIDE_STEPS = [
  "adminSso.oauthGuideStep1",
  "adminSso.oauthGuideStep2",
  "adminSso.oauthGuideStep3",
  "adminSso.oauthGuideStep4",
  "adminSso.oauthGuideStep5",
] as const;

interface SsoAppProviderShellProps {
  kind: string;
  title: string;
  description: string;
  statusLabel: ReactNode;
  enableSwitch: ReactNode;
  redirectUri: string;
  redirectHint: string;
  redirectDocs?: string;
  /** Host-only domain for providers like WeCom (“授权回调域”). */
  callbackDomain?: string;
  callbackDomainHint?: string;
  copied: boolean;
  copiedDomain?: boolean;
  onCopyRedirect: () => void;
  onCopyDomain?: () => void;
  asideExtra?: ReactNode;
  defaultOpen?: boolean;
  /** When true, render as a full tab surface (no Collapse). */
  standalone?: boolean;
  /** Checklist progress 0–5 (same model as OIDC aside). */
  guideStep?: number;
  enabled?: boolean;
  previewName?: string;
  children: ReactNode;
}

/** Shared admin shell for App ID / App Secret OAuth providers (Feishu, WeCom, …). */
export default function SsoAppProviderShell({
  kind,
  title,
  description,
  statusLabel,
  enableSwitch,
  redirectUri,
  redirectHint,
  redirectDocs,
  callbackDomain,
  callbackDomainHint,
  copied,
  copiedDomain = false,
  onCopyRedirect,
  onCopyDomain,
  asideExtra,
  defaultOpen = false,
  standalone = false,
  guideStep = 0,
  enabled = false,
  previewName = "",
  children,
}: SsoAppProviderShellProps) {
  const { t } = useTranslation();
  const previewLabel = previewName.trim() || t("adminSso.statusUnnamed");

  const body = (
    <div className={SSO_LAYOUT_CLASS}>
      <aside className={SSO_ASIDE_CLASS}>
        <div className={SSO_GUIDE_CLASS}>
          <div className={SSO_ASIDE_TITLE_CLASS}>
            {t("adminSso.guideTitle")}
          </div>
          <ol className={SSO_GUIDE_LIST_CLASS}>
            {OAUTH_GUIDE_STEPS.map((key, index) => {
              const done = guideStep > index;
              const current = guideStep === index;
              return (
                <li
                  key={key}
                  data-guide-state={
                    done ? "done" : current ? "current" : undefined
                  }
                  className={cn(
                    SSO_GUIDE_ITEM_CLASS,
                    done && SSO_GUIDE_DONE_CLASS,
                    current && SSO_GUIDE_CURRENT_CLASS,
                  )}
                >
                  <span className={SSO_GUIDE_INDEX_CLASS} aria-hidden>
                    {done ? <Check size={12} /> : index + 1}
                  </span>
                  <span>{t(key)}</span>
                </li>
              );
            })}
          </ol>
        </div>

        <div className={SSO_ASIDE_CARD_CLASS}>
          <div className={SSO_ASIDE_TITLE_CLASS}>
            {t("adminSso.loginPreview")}
          </div>
          <div
            className={cn(
              SSO_PREVIEW_BTN_CLASS,
              !enabled && SSO_PREVIEW_BTN_MUTED_CLASS,
            )}
          >
            {t("login.oidcWith", { name: previewLabel })}
          </div>
          {!enabled && (
            <p className={SSO_PREVIEW_HINT_CLASS}>
              {t("adminSso.loginPreviewDisabled")}
            </p>
          )}
        </div>

        <section className={SSO_REDIRECT_CARD_CLASS}>
          <div className={SSO_REDIRECT_HEADER_CLASS}>
            <h4 className={SSO_SECTION_TITLE_CLASS}>
              {t("adminSso.redirectUri")}
            </h4>
            <p className={SSO_SECTION_HINT_CLASS}>{redirectHint}</p>
          </div>
          {callbackDomain ? (
            <>
              <p className={SSO_SECTION_HINT_CLASS}>
                {callbackDomainHint || t("adminSso.callbackDomainHint")}
              </p>
              <Space.Compact className={SSO_REDIRECT_ROW_CLASS}>
                <Tooltip title={callbackDomain}>
                  <Input
                    readOnly
                    value={callbackDomain}
                    className={SSO_REDIRECT_INPUT_CLASS}
                  />
                </Tooltip>
                <Button
                  type="primary"
                  icon={copiedDomain ? <Check size={15} /> : <Copy size={15} />}
                  onClick={onCopyDomain}
                  aria-label={t("adminSso.copyCallbackDomain")}
                >
                  {copiedDomain ? t("adminSso.copied") : t("adminSso.copy")}
                </Button>
              </Space.Compact>
              <p className={SSO_SECTION_HINT_CLASS}>
                {t("adminSso.callbackFullUriHint")}
              </p>
            </>
          ) : null}
          <Space.Compact className={SSO_REDIRECT_ROW_CLASS}>
            <Tooltip title={redirectUri || undefined}>
              <Input
                readOnly
                value={redirectUri}
                className={SSO_REDIRECT_INPUT_CLASS}
                placeholder={t("adminSso.redirectUriEmpty")}
              />
            </Tooltip>
            <Button
              type="primary"
              icon={copied ? <Check size={15} /> : <Copy size={15} />}
              onClick={onCopyRedirect}
              disabled={!redirectUri}
              aria-label={t("adminSso.copyRedirectUri")}
            >
              {copied ? t("adminSso.copied") : t("adminSso.copy")}
            </Button>
          </Space.Compact>
          {redirectDocs ? (
            <Typography.Paragraph
              type="secondary"
              className={SSO_REDIRECT_DOCS_CLASS}
            >
              {redirectDocs}
            </Typography.Paragraph>
          ) : null}
        </section>

        {asideExtra}
      </aside>

      <div>{children}</div>
    </div>
  );

  if (standalone) {
    return (
      <div className={SSO_STANDALONE_CLASS}>
        <div className={SSO_STANDALONE_TOOLBAR_CLASS}>
          <div className={SSO_STANDALONE_META_CLASS}>
            <span className={SSO_KIND_BADGE_CLASS}>{kind}</span>
            {statusLabel}
          </div>
          {enableSwitch}
        </div>
        {body}
      </div>
    );
  }

  return (
    <SsoProviderCard
      kind={kind}
      title={title}
      description={description}
      defaultOpen={defaultOpen}
      extra={
        <>
          {statusLabel}
          {enableSwitch}
        </>
      }
    >
      {body}
    </SsoProviderCard>
  );
}
