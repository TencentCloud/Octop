import { useCallback, useEffect, useState } from "react";
import { Button, Form, Input, Select, Switch, Typography } from "@octop/ui";
import { message } from "@/utils/message";
import { showConfirmModal } from "@/utils/confirmModal";
import {
  EyeOff,
  FileSearch,
  FolderLock,
  ScrollText,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import PageShell from "@/layouts/PageShell";
import { PANEL_BODY_CLASS, PANEL_SHELL_CLASS } from "@/layouts/tabPanelLayout";
import { apiErrorMessage } from "@/utils/apiError";
import {
  securityApi,
  type FilesystemRule,
  type HitlToolCatalogItem,
  type SecurityPolicy,
} from "@/api/modules/security";
import { TabPanelHeader } from "../AdvancedSettings/TabPanelHeader";
import TabBar, { type TabBarItem } from "@/components/TabLabel/TabBar";
import AuditLogPanel from "./AuditLogPanel";
import HitlToolsPicker from "./HitlToolsPicker";
import ToolGuardRulesPanel from "./ToolGuardRulesPanel";
import ForbiddenPage from "@/components/ForbiddenPage";

const PANEL_CLASS = cn(PANEL_SHELL_CLASS, "w-full [[hidden]]:hidden!");
import { useGatedSearchTabs } from "@/hooks/useGatedSearchTabs";
import {
  SECURITY_TAB_PERMISSIONS,
  userCan,
  userCanAny,
} from "@/utils/permissions";

const { Text } = Typography;
const { TextArea } = Input;

type SecurityTabKey =
  | "hitl"
  | "filesystem"
  | "pii"
  | "tool_guard"
  | "skill_scan"
  | "audit";

const TABS: TabBarItem<SecurityTabKey>[] = [
  { key: "hitl", labelKey: "security.tabHitl" },
  { key: "filesystem", labelKey: "security.tabFilesystem" },
  { key: "pii", labelKey: "security.tabPii" },
  { key: "tool_guard", labelKey: "security.tabToolGuard" },
  { key: "skill_scan", labelKey: "security.tabSkillScan" },
  { key: "audit", labelKey: "security.tabAudit" },
];

function parseTab(raw: string | null): SecurityTabKey {
  if (
    raw === "filesystem" ||
    raw === "pii" ||
    raw === "tool_guard" ||
    raw === "skill_scan" ||
    raw === "audit"
  ) {
    return raw;
  }
  return "hitl";
}

function pathsToText(rules: FilesystemRule[]): string {
  const paths = rules.flatMap((r) => r.paths);
  return paths.join("\n");
}

function textToRules(text: string | undefined): FilesystemRule[] {
  const paths = (text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (paths.length === 0) return [];
  return [{ operations: ["read", "write"], paths, mode: "deny" }];
}

function PolicyFooter({
  saving,
  onSave,
}: {
  saving: boolean;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="mt-3 flex w-full flex-nowrap items-center gap-x-5 gap-y-3 border-t border-border pt-3.5 pb-0 max-md:flex-wrap">
      <Button type="primary" loading={saving} onClick={onSave}>
        {t("security.saveAll")}
      </Button>
      <Text type="secondary" className="min-w-0 flex-1 text-xs leading-normal">
        {t("security.saveAllHint")}
      </Text>
    </div>
  );
}

export default function SecuritySettingsPage() {
  const { t } = useTranslation();
  const { user, allowedTabs, activeTab, forbidden, selectTab } =
    useGatedSearchTabs({
      tabs: TABS,
      tabPermissions: SECURITY_TAB_PERMISSIONS,
      parseTab,
      querylessKey: "hitl",
    });
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [policy, setPolicy] = useState<SecurityPolicy | null>(null);
  const [hitlToolCatalog, setHitlToolCatalog] = useState<HitlToolCatalogItem[]>(
    [],
  );
  const [hitlDefaultTools, setHitlDefaultTools] = useState<string[]>([]);

  const fetchPolicy = useCallback(async () => {
    setLoading(true);
    try {
      const [cfg, defaults] = await Promise.all([
        securityApi.getPolicy(),
        securityApi.getDefaults(),
      ]);
      setPolicy(cfg);
      setHitlToolCatalog(defaults.hitl_tool_catalog);
      setHitlDefaultTools([...defaults.hitl_tools]);
      const tools =
        cfg.hitl.tools === "default"
          ? [...defaults.hitl_tools]
          : cfg.hitl.tools;
      form.setFieldsValue({
        hitl_enabled: cfg.hitl.enabled,
        hitl_tools: tools,
        fs_enabled: cfg.filesystem.enabled,
        fs_paths: pathsToText(cfg.filesystem.rules),
        pii_enabled: cfg.pii.enabled,
        pii_strategy: cfg.pii.strategy,
        ...(typeof cfg.pii.detect_personal_info === "boolean"
          ? { pii_detect_personal: cfg.pii.detect_personal_info }
          : {}),
        skill_scan_mode: cfg.skill_scan.mode,
        tool_guard_enabled: cfg.tool_guard?.enabled ?? true,
        tool_guard_mode: cfg.tool_guard?.mode ?? "warn",
      });
    } catch (err) {
      message.error(apiErrorMessage(err, t("security.loadError"), t));
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [form, t]);

  const canPolicy = userCanAny(user, [
    SECURITY_TAB_PERMISSIONS.hitl,
    SECURITY_TAB_PERMISSIONS.filesystem,
    SECURITY_TAB_PERMISSIONS.pii,
    SECURITY_TAB_PERMISSIONS.tool_guard,
    SECURITY_TAB_PERMISSIONS.skill_scan,
  ]);

  useEffect(() => {
    if (canPolicy) {
      void fetchPolicy();
      return;
    }
    setLoading(false);
  }, [canPolicy, fetchPolicy]);

  const supportsPersonalToggle =
    typeof policy?.pii.detect_personal_info === "boolean";

  const handleSave = async () => {
    try {
      await form.validateFields();
      const values = form.getFieldsValue(true);
      setSaving(true);
      const body: Partial<SecurityPolicy> = {};
      if (userCan(user, SECURITY_TAB_PERMISSIONS.hitl)) {
        body.hitl = {
          enabled: values.hitl_enabled ?? policy?.hitl.enabled ?? false,
          tools: (values.hitl_tools as string[] | undefined) ?? [],
          allowed_decisions: policy?.hitl.allowed_decisions ?? [
            "approve",
            "reject",
          ],
        };
      }
      if (userCan(user, SECURITY_TAB_PERMISSIONS.filesystem)) {
        body.filesystem = {
          enabled: values.fs_enabled ?? policy?.filesystem.enabled ?? true,
          rules: textToRules(values.fs_paths as string | undefined),
        };
      }
      if (userCan(user, SECURITY_TAB_PERMISSIONS.pii)) {
        body.pii = {
          enabled: values.pii_enabled ?? policy?.pii.enabled ?? true,
          strategy: values.pii_strategy ?? policy?.pii.strategy ?? "mask",
          surfaces: policy?.pii.surfaces ?? ["input", "output", "tool_results"],
          ...(supportsPersonalToggle
            ? {
                detect_personal_info:
                  values.pii_detect_personal ??
                  policy?.pii.detect_personal_info ??
                  true,
              }
            : {}),
        };
      }
      if (userCan(user, SECURITY_TAB_PERMISSIONS.skill_scan)) {
        body.skill_scan = {
          mode: values.skill_scan_mode ?? policy?.skill_scan.mode ?? "warn",
        };
      }
      if (userCan(user, SECURITY_TAB_PERMISSIONS.tool_guard)) {
        body.tool_guard = {
          enabled:
            values.tool_guard_enabled ?? policy?.tool_guard?.enabled ?? true,
          mode: values.tool_guard_mode ?? policy?.tool_guard?.mode ?? "warn",
        };
      }
      const saved = await securityApi.savePolicy(body);
      setPolicy(saved);
      message.success(t("security.saved"));
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(apiErrorMessage(err, t("security.saveFailed"), t));
      console.error(err);
    } finally {
      setSaving(false);
    }
  };

  const saveFooter = (
    <PolicyFooter saving={saving} onSave={() => void handleSave()} />
  );

  const renderPolicyTab = () => {
    switch (activeTab) {
      case "hitl":
        return (
          <>
            <TabPanelHeader
              icon={<UserCheck size={22} />}
              title={t("security.tabHitl")}
              description={t("security.hitlDesc")}
            />
            <div className={PANEL_BODY_CLASS}>
              <div className="max-w-140">
                <Form.Item
                  name="hitl_enabled"
                  label={t("security.hitlEnable")}
                  valuePropName="checked"
                  extra={t("security.hitlHint")}
                >
                  <Switch
                    onChange={(checked) => {
                      if (checked) {
                        showConfirmModal({
                          title: t("security.hitlEnable"),
                          content: t("security.hitlEnableWarning"),
                          okText: t("common.confirm"),
                          cancelText: t("common.cancel"),
                          onCancel: () => {
                            form.setFieldValue("hitl_enabled", false);
                          },
                        });
                      }
                    }}
                  />
                </Form.Item>
              </div>
              <div className="mt-1 w-full">
                <Form.Item name="hitl_tools" label={t("security.hitlTools")}>
                  <HitlToolsPicker
                    catalog={hitlToolCatalog}
                    defaultTools={hitlDefaultTools}
                  />
                </Form.Item>
              </div>
              {saveFooter}
            </div>
          </>
        );
      case "filesystem":
        return (
          <>
            <TabPanelHeader
              icon={<FolderLock size={22} />}
              title={t("security.tabFilesystem")}
              description={t("security.fsDesc")}
            />
            <div className={PANEL_BODY_CLASS}>
              <div className="max-w-180">
                <Form.Item
                  name="fs_enabled"
                  label={t("security.fsEnable")}
                  valuePropName="checked"
                >
                  <Switch />
                </Form.Item>
                <Form.Item
                  name="fs_paths"
                  label={t("security.fsPaths")}
                  extra={t("security.fsHint")}
                >
                  <TextArea
                    rows={10}
                    className="font-mono text-[13px] leading-[1.55]"
                    placeholder={"/etc/**\n/root/**"}
                  />
                </Form.Item>
              </div>
              {saveFooter}
            </div>
          </>
        );
      case "pii":
        return (
          <>
            <TabPanelHeader
              icon={<EyeOff size={22} />}
              title={t("security.tabPii")}
              description={t("security.piiDesc")}
            />
            <div className={PANEL_BODY_CLASS}>
              <div className="max-w-140">
                <Form.Item
                  name="pii_enabled"
                  label={t("security.piiEnable")}
                  valuePropName="checked"
                >
                  <Switch />
                </Form.Item>
                {supportsPersonalToggle ? (
                  <Form.Item
                    name="pii_detect_personal"
                    label={t("security.piiDetectPersonal")}
                    extra={t("security.piiDetectPersonalHint")}
                    valuePropName="checked"
                  >
                    <Switch />
                  </Form.Item>
                ) : null}
                <Form.Item
                  name="pii_strategy"
                  label={t("security.piiStrategy")}
                >
                  <Select
                    options={[
                      { value: "mask", label: t("security.piiMask") },
                      { value: "redact", label: t("security.piiRedact") },
                      { value: "block", label: t("security.piiBlock") },
                      { value: "hash", label: t("security.piiHash") },
                    ]}
                  />
                </Form.Item>
              </div>
              {saveFooter}
            </div>
          </>
        );
      case "tool_guard":
        return (
          <>
            <TabPanelHeader
              icon={<ShieldAlert size={22} />}
              title={t("security.tabToolGuard")}
              description={t("security.toolGuardDesc")}
            />
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden max-md:block max-md:overflow-visible">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pr-3 pb-3 max-md:block max-md:overflow-visible max-md:pr-0">
                <div className="flex max-w-180 shrink-0 flex-wrap items-start gap-x-7 gap-y-3">
                  <Form.Item
                    name="tool_guard_enabled"
                    label={t("security.toolGuardEnable")}
                    valuePropName="checked"
                    className="mb-1"
                  >
                    <Switch />
                  </Form.Item>
                  <Form.Item
                    name="tool_guard_mode"
                    label={t("security.toolGuardMode")}
                    extra={t("security.toolGuardHint")}
                    className="mb-1 min-w-60 flex-1"
                  >
                    <Select
                      options={[
                        {
                          value: "block",
                          label: t("security.toolGuardBlock"),
                        },
                        {
                          value: "require_approval",
                          label: t("security.toolGuardRequireApproval"),
                        },
                        { value: "warn", label: t("security.toolGuardWarn") },
                      ]}
                    />
                  </Form.Item>
                </div>
                <div className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden border-t border-border pt-3 max-md:block max-md:overflow-visible">
                  <h4 className="mt-0 mb-2 shrink-0 text-sm leading-[1.4] font-semibold text-foreground">
                    {t("security.rulesSection")}
                  </h4>
                  <ToolGuardRulesPanel />
                </div>
              </div>
              <div className="shrink-0 pr-3 pb-3 max-md:pr-0">{saveFooter}</div>
            </div>
          </>
        );
      case "skill_scan":
        return (
          <>
            <TabPanelHeader
              icon={<FileSearch size={22} />}
              title={t("security.tabSkillScan")}
              description={t("security.skillScanDesc")}
            />
            <div className={PANEL_BODY_CLASS}>
              <div className="max-w-140">
                <Form.Item
                  name="skill_scan_mode"
                  label={t("security.skillScanMode")}
                  extra={t("security.skillScanHint")}
                >
                  <Select
                    options={[
                      { value: "off", label: t("security.skillScanOff") },
                      { value: "warn", label: t("security.skillScanWarn") },
                      {
                        value: "block",
                        label: t("security.skillScanBlock"),
                      },
                    ]}
                  />
                </Form.Item>
              </div>
              {saveFooter}
            </div>
          </>
        );
      default:
        return null;
    }
  };

  if (forbidden) return <ForbiddenPage />;

  return (
    <PageShell.Tabbed
      pinBody
      title={t("pageShell.security.title")}
      subtitle={t("pageShell.security.subtitle")}
      tabBar={
        <TabBar
          plain
          tabs={allowedTabs}
          activeKey={activeTab}
          onChange={selectTab}
        />
      }
    >
      {activeTab === "audit" ? (
        <div className={PANEL_CLASS}>
          <TabPanelHeader
            icon={<ScrollText size={22} />}
            title={t("security.tabAudit")}
            description={t("security.auditDesc")}
          />
          <AuditLogPanel />
        </div>
      ) : null}
      {/* Keep Form mounted (visually hidden on audit) so policy values persist. */}
      <Form
        form={form}
        layout="vertical"
        disabled={loading}
        className={PANEL_CLASS}
        hidden={activeTab === "audit"}
        preserve
      >
        {activeTab !== "audit" ? renderPolicyTab() : null}
      </Form>
    </PageShell.Tabbed>
  );
}
