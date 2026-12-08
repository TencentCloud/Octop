import { useEffect, useState, useCallback } from "react";
import {
  App,
  Button,
  Form,
  Input,
  Radio,
  Typography,
  Spin,
} from "@/ui";

import { Activity, Check, CheckCircle, Search, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHint,
  OctopCardIcon,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../components/OctopCard";
import { envsApi } from "../../../api/modules/env";
import api, { type SearchProviderSettings } from "../../../api";
import { customProviderLogo, getProviderLogo } from "../../../assets/providers";
import { apiErrorMessage } from "../../../utils/apiError";

const { Text } = Typography;

type FieldStorage = "settings" | "env";

interface SearchFieldOption {
  value: string;
  labelKey: string;
  docsUrl?: string;
}

interface SearchRadioField {
  name: string;
  type: "radio";
  storage: FieldStorage;
  labelKey: string;
  hintKey?: string;
  defaultValue: string;
  options: SearchFieldOption[];
}

interface SearchSecretField {
  name: string;
  type: "secret";
  storage: FieldStorage;
  labelKey?: string;
  hintKey?: string;
  defaultValue?: string;
}

type SearchSettingsField = SearchRadioField | SearchSecretField;

interface SearchProvider {
  id: string;
  name: string;
  descriptionKey: string;
  docs_url?: string;
  settingsFields: SearchSettingsField[];
  configured: boolean;
}

const SEARCH_PROVIDERS: SearchProvider[] = [
  {
    id: "tavily",
    name: "Tavily",
    descriptionKey: "setupWizard.search.providers.tavily.desc",
    docs_url: "https://app.tavily.com/",
    settingsFields: [
      { name: "TAVILY_API_KEY", type: "secret", storage: "env" },
    ],
    configured: false,
  },
  {
    id: "brave",
    name: "Brave Search",
    descriptionKey: "setupWizard.search.providers.brave.desc",
    docs_url: "https://api.search.brave.com/",
    settingsFields: [{ name: "BRAVE_API_KEY", type: "secret", storage: "env" }],
    configured: false,
  },
  {
    id: "deepseek",
    name: "DeepSeek Search",
    descriptionKey: "setupWizard.search.providers.deepseek.desc",
    docs_url: "https://api-docs.deepseek.com/guides/search/",
    settingsFields: [
      { name: "DEEPSEEK_API_KEY", type: "secret", storage: "env" },
    ],
    configured: false,
  },
  {
    id: "google",
    name: "Google Search",
    descriptionKey: "setupWizard.search.providers.google.desc",
    docs_url: "https://programmablesearchengine.google.com/",
    settingsFields: [
      { name: "GOOGLE_API_KEY", type: "secret", storage: "env" },
      {
        name: "GOOGLE_CSE_ID",
        type: "secret",
        storage: "env",
        hintKey: "setupWizard.search.googleCseIdHint",
      },
    ],
    configured: false,
  },
  {
    id: "kimi",
    name: "Kimi (Moonshot)",
    descriptionKey: "setupWizard.search.providers.kimi.desc",
    settingsFields: [
      {
        name: "region",
        type: "radio",
        storage: "settings",
        labelKey: "setupWizard.search.kimiRegionLabel",
        hintKey: "setupWizard.search.kimiRegionHint",
        defaultValue: "cn",
        options: [
          {
            value: "cn",
            labelKey: "setupWizard.search.kimiRegionCn",
            docsUrl: "https://platform.moonshot.cn/",
          },
          {
            value: "intl",
            labelKey: "setupWizard.search.kimiRegionIntl",
            docsUrl: "https://platform.moonshot.ai/",
          },
        ],
      },
      {
        name: "MOONSHOT_API_KEY",
        type: "secret",
        storage: "env",
      },
    ],
    configured: false,
  },
  {
    id: "yuanbao",
    name: "元宝搜索",
    descriptionKey: "setupWizard.search.providers.yuanbao.desc",
    docs_url: "https://cloud.tencent.com/document/product/1806/130615",
    settingsFields: [
      { name: "TENCENTCLOUD_WSA_APIKEY", type: "secret", storage: "env" },
    ],
    configured: false,
  },
];

function envFieldsOf(provider: SearchProvider): SearchSettingsField[] {
  return provider.settingsFields.filter((field) => field.storage === "env");
}

function settingsFieldsOf(provider: SearchProvider): SearchSettingsField[] {
  return provider.settingsFields.filter(
    (field) => field.storage === "settings",
  );
}

function resolveFieldValue(
  field: SearchSettingsField,
  raw: unknown,
): string | undefined {
  const str = typeof raw === "string" ? raw.trim() : "";
  if (field.type === "radio") {
    const normalized = str.toLowerCase();
    const matched = field.options.find(
      (opt) => opt.value.toLowerCase() === normalized,
    );
    return matched ? matched.value : field.defaultValue;
  }
  return str || field.defaultValue;
}

function searchProviderLogo(providerId: string): string {
  return getProviderLogo(providerId) ?? customProviderLogo;
}

interface ConfigureDrawerProps {
  provider: SearchProvider;
  envVars: Record<string, string>;
  savedSettings: SearchProviderSettings;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

function ConfigureDrawer({
  provider,
  envVars,
  savedSettings,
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
  const watchedValues = (Form.useWatch([], form) ?? {}) as Record<
    string,
    unknown
  >;

  const envFields = envFieldsOf(provider);
  const settingsFields = settingsFieldsOf(provider);
  const firstSecretFieldName = provider.settingsFields.find(
    (field) => field.type === "secret",
  )?.name;

  const activeDocsUrl = (() => {
    for (const field of provider.settingsFields) {
      if (field.type !== "radio") continue;
      const currentValue = resolveFieldValue(
        field,
        watchedValues[field.name] ?? savedSettings[field.name],
      );
      const matched = field.options.find((opt) => opt.value === currentValue);
      if (matched?.docsUrl) return matched.docsUrl;
    }
    return provider.docs_url;
  })();

  useEffect(() => {
    if (!open) return;
    const initialValues: Record<string, string> = {};
    provider.settingsFields.forEach((field) => {
      if (field.storage === "env") {
        if (envVars[field.name]) {
          initialValues[field.name] = envVars[field.name];
        }
      } else {
        const resolved = resolveFieldValue(field, savedSettings[field.name]);
        if (resolved !== undefined) {
          initialValues[field.name] = resolved;
        }
      }
    });
    form.setFieldsValue(initialValues);
  }, [envVars, savedSettings, provider.settingsFields, form, open]);

  const collectProviderEnvs = (
    values: Record<string, string>,
  ): Record<string, string> => {
    const nextEnvs = { ...envVars };
    envFields.forEach((field) => {
      if (values[field.name]) nextEnvs[field.name] = values[field.name];
    });
    return nextEnvs;
  };

  const collectProviderSettings = (
    values: Record<string, string>,
  ): SearchProviderSettings | undefined => {
    if (settingsFields.length === 0) return undefined;
    const nextSettings: SearchProviderSettings = {};
    settingsFields.forEach((field) => {
      const resolved = resolveFieldValue(field, values[field.name]);
      if (resolved !== undefined) {
        nextSettings[field.name] = resolved;
      }
    });
    return nextSettings;
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      const values = (await form.validateFields()) as Record<string, string>;
      if (envFields.length > 0) {
        const allEnvs = collectProviderEnvs(values);
        await envsApi.batchSaveEnvs(allEnvs);
      }
      const nextSettings = collectProviderSettings(values);
      if (nextSettings) {
        await api.saveSearchSettings(provider.id, nextSettings);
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
      const probeSettings = collectProviderSettings(values);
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
          for (const field of envFields) {
            await envsApi.deleteEnv(field.name);
          }
          if (settingsFields.length > 0) {
            await api.deleteSearchSettings(provider.id);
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
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {t("advancedSettings.search.configureTitle", {
              name: provider.name,
            })}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
          <div className="mb-4 rounded-md bg-muted px-3 py-2.5 text-[13px] leading-[1.5] text-muted-foreground">
            {t(provider.descriptionKey)}
          </div>
      <Form form={form} layout="vertical" requiredMark={false}>
        {provider.settingsFields.map((field) => {
          if (field.type === "radio") {
            return (
              <Form.Item
                key={field.name}
                name={field.name}
                label={t(field.labelKey)}
                initialValue={field.defaultValue}
                extra={field.hintKey ? t(field.hintKey) : undefined}
              >
                <Radio.Group>
                  {field.options.map((option) => (
                    <Radio key={option.value} value={option.value}>
                      {t(option.labelKey)}
                    </Radio>
                  ))}
                </Radio.Group>
              </Form.Item>
            );
          }

          const fieldLabel = field.labelKey ? t(field.labelKey) : field.name;
          const docsLink = activeDocsUrl ? (
            <a href={activeDocsUrl} target="_blank" rel="noopener noreferrer">
              {t("setupWizard.search.getApiKey")}
            </a>
          ) : null;
          const extra = field.hintKey ? (
            <span>
              {t(field.hintKey)}
              {docsLink ? (
                <>
                  {" · "}
                  {docsLink}
                </>
              ) : null}
            </span>
          ) : field.name === firstSecretFieldName ? (
            docsLink ?? undefined
          ) : undefined;

          return (
            <Form.Item
              key={field.name}
              name={field.name}
              label={fieldLabel}
              rules={[
                {
                  required: true,
                  message: t("setupWizard.search.required", {
                    key: fieldLabel,
                  }),
                },
              ]}
              extra={extra}
            >
              <Input.Password
                placeholder={t("setupWizard.search.required", {
                  key: fieldLabel,
                })}
                autoComplete="off"
              />
            </Form.Item>
          );
        })}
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
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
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
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

export default function SearchConfigPage() {
  const { t } = useTranslation();
  const [providers, setProviders] =
    useState<SearchProvider[]>(SEARCH_PROVIDERS);
  const [loading, setLoading] = useState(true);
  const [envVars, setEnvVars] = useState<Record<string, string>>({});
  const [providerSettings, setProviderSettings] = useState<
    Record<string, SearchProviderSettings>
  >({});
  const [editing, setEditing] = useState<SearchProvider | null>(null);

  const fetchEnvVars = useCallback(async () => {
    try {
      setLoading(true);
      const providersWithSettings = SEARCH_PROVIDERS.filter(
        (p) => settingsFieldsOf(p).length > 0,
      );
      const [envs, ...loadedSettings] = await Promise.all([
        envsApi.listEnvs(),
        ...providersWithSettings.map((p) =>
          typeof api.getSearchSettings === "function"
            ? api
                .getSearchSettings(p.id)
                .catch(() => ({}) as SearchProviderSettings)
            : Promise.resolve({} as SearchProviderSettings),
        ),
      ]);
      const envMap: Record<string, string> = {};
      envs.forEach((env) => {
        envMap[env.key] = env.value;
      });
      setEnvVars(envMap);

      const settingsMap: Record<string, SearchProviderSettings> = {};
      providersWithSettings.forEach((p, idx) => {
        const rawSettings = loadedSettings[idx] ?? {};
        const normalized: SearchProviderSettings = {};
        settingsFieldsOf(p).forEach((field) => {
          const resolved = resolveFieldValue(field, rawSettings[field.name]);
          if (resolved !== undefined) {
            normalized[field.name] = resolved;
          }
        });
        settingsMap[p.id] = normalized;
      });
      setProviderSettings(settingsMap);

      setProviders(
        SEARCH_PROVIDERS.map((p) => ({
          ...p,
          configured: envFieldsOf(p).every((field) => !!envMap[field.name]),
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
      <div className="flex justify-center py-12">
        <Spin />
      </div>
    );
  }

  return (
    <>
      <p className="mt-0 mb-4 text-sm leading-[1.6] text-muted-foreground">
        {t("advancedSettings.search.desc")}
      </p>

      <div
        className={cn(
          "mb-5 flex items-start gap-3 rounded-lg border px-4 py-3.5",
          activeSource
            ? "border-[color-mix(in_srgb,#10b981_28%,var(--border))] bg-success/10"
            : "border-border bg-muted",
        )}
      >
        <span
          className={cn(
            "mt-px flex shrink-0",
            activeSource
              ? "text-[#047857]"
              : "text-muted-foreground",
          )}
          aria-hidden="true"
        >
          {activeSource ? <CheckCircle size={18} /> : <Search size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "mt-0 mb-1 text-sm leading-[1.4] font-semibold",
              activeSource
                ? "text-[#065f46]"
                : "text-foreground",
            )}
          >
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
          <p
            className={cn(
              "m-0 text-[13px] leading-[1.55]",
              activeSource
                ? "text-[color-mix(in_srgb,#065f46_78%,var(--muted-foreground))]"
                : "text-muted-foreground",
            )}
          >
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

      <div className="mb-4 grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-x-3 gap-y-4 [&>*]:min-w-0 max-[640px]:grid-cols-[minmax(0,1fr)] max-[640px]:gap-3">
        {sortedProviders.map((provider) => {
          const isActive = activeSource?.id === provider.id;
          const needsSetup = !provider.configured;
          const logo = searchProviderLogo(provider.id);
          const statusLabel = isActive
            ? t("setupWizard.search.configured")
            : provider.configured
            ? t("setupWizard.search.configured")
            : t("setupWizard.search.unconfigured");

          return (
            <OctopCard
              key={provider.id}
              clickable
              onClick={() => setEditing(provider)}
            >
              <OctopCardHeader centered>
                <OctopCardIcon style={{ background: "transparent" }}>
                  <img
                    src={logo}
                    alt={provider.name}
                    className="block size-full object-contain"
                    draggable={false}
                  />
                </OctopCardIcon>
                <OctopCardTitleBlock>
                  <OctopCardNameRow>
                    <OctopCardName>{provider.name}</OctopCardName>
                    <OctopCardState
                      style={
                        needsSetup
                          ? {
                              color: "#fa8c16",
                              background: "rgba(250, 140, 22, 0.12)",
                            }
                          : {
                              color: "#52c41a",
                              background: "rgba(82, 196, 26, 0.12)",
                            }
                      }
                    >
                      {isActive ? (
                        <Check size={11} style={{ marginRight: 4 }} />
                      ) : null}
                      {statusLabel}
                    </OctopCardState>
                  </OctopCardNameRow>
                </OctopCardTitleBlock>
              </OctopCardHeader>
              <OctopCardDesc>{t(provider.descriptionKey)}</OctopCardDesc>
              <OctopCardFooter>
                <OctopCardFooterStart>
                  <OctopCardHint>
                    {needsSetup
                      ? t("advancedSettings.search.clickToConfigure")
                      : t("advancedSettings.search.clickToEdit")}
                  </OctopCardHint>
                </OctopCardFooterStart>
              </OctopCardFooter>
            </OctopCard>
          );
        })}
      </div>

      <Text className="text-xs leading-[1.5] text-muted-foreground">
        {t("setupWizard.search.configuredCount", {
          count: configuredCount,
          total: providers.length,
        })}
      </Text>

      {editing ? (
        <ConfigureDrawer
          provider={editing}
          envVars={envVars}
          savedSettings={providerSettings[editing.id] ?? {}}
          open
          onClose={() => setEditing(null)}
          onSaved={() => void fetchEnvVars()}
        />
      ) : null}
    </>
  );
}

export { SearchConfigPage as SearchSettingsPanel };
