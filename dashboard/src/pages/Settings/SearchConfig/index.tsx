import { useEffect, useState, useCallback } from "react";
import {
  App,
  Button,
  Drawer,
  Form,
  Input,
  Radio,
  Typography,
  Spin,
} from "antd";

import {
  Activity,
  Check,
  CheckCircle,
  Search,
  Settings2,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import { envsApi } from "../../../api/modules/env";
import api, { type KimiSearchRegion } from "../../../api";
import { customProviderLogo, getProviderLogo } from "../../../assets/providers";
import { apiErrorMessage } from "../../../utils/apiError";
import styles from "./index.module.less";

const { Text } = Typography;

const KIMI_REGION_FIELD = "region";
const KIMI_LEGACY_ENV_KEY = "MOONSHOT_SEARCH_REGION";
const KIMI_DOCS_URLS: Record<KimiSearchRegion, string> = {
  cn: "https://platform.moonshot.cn/",
  intl: "https://platform.moonshot.ai/",
};

function normalizeKimiRegion(raw?: string): KimiSearchRegion {
  return raw?.trim().toLowerCase() === "intl" ? "intl" : "cn";
}

interface SearchProvider {
  id: string;
  name: string;
  descriptionKey: string;
  docs_url?: string;
  required_keys: string[];
  configured: boolean;
}

const SEARCH_PROVIDERS: SearchProvider[] = [
  {
    id: "tavily",
    name: "Tavily",
    descriptionKey: "setupWizard.search.providers.tavily.desc",
    docs_url: "https://app.tavily.com/",
    required_keys: ["TAVILY_API_KEY"],
    configured: false,
  },
  {
    id: "brave",
    name: "Brave Search",
    descriptionKey: "setupWizard.search.providers.brave.desc",
    docs_url: "https://api.search.brave.com/",
    required_keys: ["BRAVE_API_KEY"],
    configured: false,
  },
  {
    id: "deepseek",
    name: "DeepSeek Search",
    descriptionKey: "setupWizard.search.providers.deepseek.desc",
    docs_url: "https://api-docs.deepseek.com/guides/search/",
    required_keys: ["DEEPSEEK_API_KEY"],
    configured: false,
  },
  {
    id: "google",
    name: "Google Search",
    descriptionKey: "setupWizard.search.providers.google.desc",
    docs_url: "https://programmablesearchengine.google.com/",
    required_keys: ["GOOGLE_API_KEY", "GOOGLE_CSE_ID"],
    configured: false,
  },
  {
    id: "kimi",
    name: "Kimi (Moonshot)",
    descriptionKey: "setupWizard.search.providers.kimi.desc",
    docs_url: KIMI_DOCS_URLS.cn,
    required_keys: ["MOONSHOT_API_KEY"],
    configured: false,
  },
  {
    id: "yuanbao",
    name: "元宝搜索",
    descriptionKey: "setupWizard.search.providers.yuanbao.desc",
    docs_url: "https://cloud.tencent.com/document/product/1806/130615",
    required_keys: ["TENCENTCLOUD_WSA_APIKEY"],
    configured: false,
  },
];

function searchProviderLogo(providerId: string): string {
  return getProviderLogo(providerId) ?? customProviderLogo;
}

interface ConfigureDrawerProps {
  provider: SearchProvider;
  envVars: Record<string, string>;
  kimiRegion: KimiSearchRegion;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

function ConfigureDrawer({
  provider,
  envVars,
  kimiRegion,
  open,
  onClose,
  onSaved,
}: ConfigureDrawerProps) {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const watchedKimiRegion = Form.useWatch(KIMI_REGION_FIELD, form) as
    | string
    | undefined;

  const activeDocsUrl =
    provider.id === "kimi"
      ? KIMI_DOCS_URLS[normalizeKimiRegion(watchedKimiRegion ?? kimiRegion)]
      : provider.docs_url;

  useEffect(() => {
    if (!open) return;
    const initialValues: Record<string, string> = {};
    provider.required_keys.forEach((key) => {
      if (envVars[key]) initialValues[key] = envVars[key];
    });
    if (provider.id === "kimi") {
      initialValues[KIMI_REGION_FIELD] = normalizeKimiRegion(kimiRegion);
    }
    form.setFieldsValue(initialValues);
  }, [envVars, kimiRegion, provider.id, provider.required_keys, form, open]);

  const collectProviderEnvs = (
    values: Record<string, string>,
  ): Record<string, string> => {
    const nextEnvs = { ...envVars };
    provider.required_keys.forEach((key) => {
      if (values[key]) nextEnvs[key] = values[key];
    });
    if (provider.id === "kimi") {
      delete nextEnvs[KIMI_LEGACY_ENV_KEY];
    }
    return nextEnvs;
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      const values = (await form.validateFields()) as Record<string, string>;
      const allEnvs = collectProviderEnvs(values);
      await envsApi.batchSaveEnvs(allEnvs);
      if (provider.id === "kimi") {
        await api.saveSearchSettings("kimi", {
          region: normalizeKimiRegion(values[KIMI_REGION_FIELD]),
        });
      }
      message.success(
        t("setupWizard.search.saveSuccess", { name: provider.name }),
      );
      onSaved();
      onClose();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(apiErrorMessage(err, t("setupWizard.search.saveFailed")));
    } finally {
      setSaving(false);
    }
  };

  const handleProbe = async () => {
    try {
      setTesting(true);
      const values = (await form.validateFields()) as Record<string, string>;
      const testEnvs = collectProviderEnvs(values);
      const probeSettings =
        provider.id === "kimi"
          ? { region: normalizeKimiRegion(values[KIMI_REGION_FIELD]) }
          : undefined;
      const result = await api.testSearch(provider.id, testEnvs, probeSettings);
      if (result.success) {
        message.success(
          t("setupWizard.search.testSuccess", { name: provider.name }),
        );
      } else {
        message.error(
          t("setupWizard.search.testFailed", {
            name: provider.name,
            error: result.error || result.error_type || "Unknown error",
          }),
        );
      }
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(
        t("setupWizard.search.testFailed", {
          name: provider.name,
          error: apiErrorMessage(err, String(err)),
        }),
      );
    } finally {
      setTesting(false);
    }
  };

  const handleRevoke = () => {
    modal.confirm({
      title: t("setupWizard.search.revokeTitle", { name: provider.name }),
      content: t("setupWizard.search.revokeConfirm", { name: provider.name }),
      okText: t("setupWizard.search.revoke"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: async () => {
        try {
          setRevoking(true);
          for (const key of provider.required_keys) {
            await envsApi.deleteEnv(key);
          }
          if (provider.id === "kimi") {
            if (KIMI_LEGACY_ENV_KEY in envVars) {
              await envsApi.deleteEnv(KIMI_LEGACY_ENV_KEY);
            }
            await api.deleteSearchSettings("kimi");
          }
          message.success(
            t("setupWizard.search.revokeSuccess", { name: provider.name }),
          );
          onSaved();
          onClose();
        } catch (err) {
          message.error(
            apiErrorMessage(err, t("setupWizard.search.revokeFailed")),
          );
        } finally {
          setRevoking(false);
        }
      },
    });
  };

  return (
    <Drawer
      title={t("advancedSettings.search.configureTitle", {
        name: provider.name,
      })}
      open={open}
      onClose={onClose}
      width={520}
      placement="right"
      destroyOnHidden
      footer={
        <div className={styles.drawerFooter}>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            icon={<Activity size={14} />}
            loading={testing}
            onClick={() => void handleProbe()}
          >
            {t("advancedSettings.search.probe")}
          </Button>
          <Button
            type="primary"
            loading={saving}
            onClick={() => void handleSave()}
          >
            {t("common.save")}
          </Button>
        </div>
      }
    >
      <div className={styles.drawerHint}>{t(provider.descriptionKey)}</div>
      <Form form={form} layout="vertical" requiredMark={false}>
        {provider.id === "kimi" ? (
          <Form.Item
            name={KIMI_REGION_FIELD}
            label={t("setupWizard.search.kimiRegionLabel")}
            initialValue="cn"
            extra={t("setupWizard.search.kimiRegionHint")}
          >
            <Radio.Group>
              <Radio value="cn">{t("setupWizard.search.kimiRegionCn")}</Radio>
              <Radio value="intl">
                {t("setupWizard.search.kimiRegionIntl")}
              </Radio>
            </Radio.Group>
          </Form.Item>
        ) : null}
        {provider.required_keys.map((key) => (
          <Form.Item
            key={key}
            name={key}
            label={key}
            rules={[
              {
                required: true,
                message: t("setupWizard.search.required", { key }),
              },
            ]}
            extra={
              key === "GOOGLE_CSE_ID" ? (
                <span>
                  {t("setupWizard.search.googleCseIdHint")}
                  {activeDocsUrl ? (
                    <>
                      {" · "}
                      <a
                        href={activeDocsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {t("setupWizard.search.getApiKey")}
                      </a>
                    </>
                  ) : null}
                </span>
              ) : activeDocsUrl && key === provider.required_keys[0] ? (
                <a
                  href={activeDocsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("setupWizard.search.getApiKey")}
                </a>
              ) : undefined
            }
          >
            <Input.Password
              placeholder={t("setupWizard.search.required", { key })}
              autoComplete="off"
            />
          </Form.Item>
        ))}
      </Form>
      {provider.configured ? (
        <Button
          danger
          icon={<Trash2 size={14} />}
          loading={revoking}
          onClick={handleRevoke}
        >
          {t("setupWizard.search.revoke")}
        </Button>
      ) : null}
    </Drawer>
  );
}

export default function SearchConfigPage() {
  const { t } = useTranslation();
  const [providers, setProviders] =
    useState<SearchProvider[]>(SEARCH_PROVIDERS);
  const [loading, setLoading] = useState(true);
  const [envVars, setEnvVars] = useState<Record<string, string>>({});
  const [kimiRegion, setKimiRegion] = useState<KimiSearchRegion>("cn");
  const [editing, setEditing] = useState<SearchProvider | null>(null);

  const fetchEnvVars = useCallback(async () => {
    try {
      setLoading(true);
      const [envs, kimiSettings] = await Promise.all([
        envsApi.listEnvs(),
        typeof api.getSearchSettings === "function"
          ? api
              .getSearchSettings("kimi")
              .catch(() => ({ region: "cn" as const }))
          : Promise.resolve({ region: "cn" as const }),
      ]);
      const envMap: Record<string, string> = {};
      envs.forEach((env) => {
        envMap[env.key] = env.value;
      });
      setEnvVars(envMap);
      setKimiRegion(normalizeKimiRegion(kimiSettings?.region));
      setProviders(
        SEARCH_PROVIDERS.map((p) => ({
          ...p,
          configured: p.required_keys.every((key) => !!envMap[key]),
        })),
      );
    } catch (err) {
      console.error("Failed to load env vars:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchEnvVars();
  }, [fetchEnvVars]);

  const sortedProviders = [...providers].sort((a, b) => {
    if (a.configured && !b.configured) return -1;
    if (!a.configured && b.configured) return 1;
    return 0;
  });

  const configuredProviders = providers.filter((p) => p.configured);
  const activeSource = configuredProviders[0];
  const configuredCount = configuredProviders.length;

  if (loading) {
    return (
      <div className={styles.loading}>
        <Spin />
      </div>
    );
  }

  return (
    <>
      <p className={styles.intro}>{t("advancedSettings.search.desc")}</p>

      <div className={cx(styles.status, activeSource && styles.statusOk)}>
        <span className={styles.statusIcon} aria-hidden="true">
          {activeSource ? <CheckCircle size={18} /> : <Search size={18} />}
        </span>
        <div className={styles.statusBody}>
          <p className={styles.statusTitle}>
            {activeSource
              ? t(
                  "advancedSettings.search.sourceConfiguredTitle",
                  "当前搜索源：{{name}}",
                  { name: activeSource.name },
                )
              : t(
                  "advancedSettings.search.sourceBuiltinTitle",
                  "当前搜索源：内置搜索",
                )}
          </p>
          <p className={styles.statusDesc}>
            {activeSource
              ? t(
                  "advancedSettings.search.sourceConfiguredDesc",
                  "已配置第三方搜索服务，内置搜索默认不再加载，避免多个搜索工具同时暴露给模型。",
                )
              : t(
                  "advancedSettings.search.sourceBuiltinDesc",
                  "未配置第三方搜索服务时，仍可使用产品内置搜索服务；该服务无需 API Key，但不保证稳定性和可用性。配置第三方服务后会自动切换。",
                )}
          </p>
        </div>
      </div>

      <div className={styles.grid}>
        {sortedProviders.map((provider) => {
          const isActive = activeSource?.id === provider.id;
          const needsSetup = !provider.configured;
          const logo = searchProviderLogo(provider.id);
          const cardClass = cx(
            styles.card,
            isActive && styles.cardActive,
            needsSetup && styles.cardSetup,
          );

          return (
            <div
              key={provider.id}
              className={cardClass}
              role={needsSetup ? "button" : undefined}
              tabIndex={needsSetup ? 0 : undefined}
              onClick={needsSetup ? () => setEditing(provider) : undefined}
              onKeyDown={
                needsSetup
                  ? (e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setEditing(provider);
                      }
                    }
                  : undefined
              }
            >
              <div className={styles.cardHeader}>
                <div className={styles.logoTile}>
                  <img
                    src={logo}
                    alt={provider.name}
                    className={styles.logo}
                    draggable={false}
                  />
                </div>
                <div className={styles.titleBlock}>
                  <div className={styles.nameRow}>
                    <span className={styles.name}>{provider.name}</span>
                  </div>
                </div>
                <div className={styles.badges}>
                  {isActive ? (
                    <span className={cx(styles.badge, styles.badgeActive)}>
                      <Check size={11} />
                      {t("setupWizard.search.configured")}
                    </span>
                  ) : provider.configured ? (
                    <span className={cx(styles.badge, styles.badgeOk)}>
                      {t("setupWizard.search.configured")}
                    </span>
                  ) : (
                    <span className={cx(styles.badge, styles.badgeSetup)}>
                      {t("setupWizard.search.unconfigured")}
                    </span>
                  )}
                </div>
              </div>

              <p className={styles.description}>{t(provider.descriptionKey)}</p>

              <div className={styles.actions}>
                <Button
                  size="small"
                  type={needsSetup ? "primary" : "default"}
                  icon={<Settings2 size={14} />}
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditing(provider);
                  }}
                >
                  {needsSetup
                    ? t("advancedSettings.search.configure")
                    : t("common.edit")}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <Text className={styles.footer}>
        {t("setupWizard.search.configuredCount", {
          count: configuredCount,
          total: providers.length,
        })}
      </Text>

      {editing ? (
        <ConfigureDrawer
          provider={editing}
          envVars={envVars}
          kimiRegion={kimiRegion}
          open
          onClose={() => setEditing(null)}
          onSaved={() => void fetchEnvVars()}
        />
      ) : null}
    </>
  );
}

export { SearchConfigPage as SearchSettingsPanel };
