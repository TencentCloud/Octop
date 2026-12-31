import { Form, Switch, Select, cn } from "@octop/ui";

import { Monitor } from "lucide-react";
import { useTranslation } from "react-i18next";
import RootDirSelect from "../../Experts/components/RootDirSelect";
import { getStorageLogo } from "@/assets/storage";
import { backendPolicyTypeLabel } from "@/utils/agentBackendForm";
import {
  CREATE_SECTION_CLASS,
  CREATE_SECTION_TITLE_CLASS,
} from "./userFormStyles";
import {
  MaxAgentsInput,
  TokenPeriodSelect,
  TokenQuotaInput,
} from "./UserQuotaFields";
import { useServerTimezone } from "@/hooks/useServerTimezone";

export const BACKEND_POLICY_GROUPS: {
  labelKey: string;
  types: readonly string[];
}[] = [
  {
    labelKey: "storage.groupLocal",
    types: ["local_shell", "filesystem"],
  },
  {
    labelKey: "storage.groupObject",
    types: ["cos", "s3", "oss", "obs", "tos", "custom"],
  },
  {
    labelKey: "storage.groupSandbox",
    types: ["docker", "opensandbox", "cubesandbox", "e2b_compat"],
  },
  {
    labelKey: "storage.groupDatabase",
    types: ["postgres"],
  },
];

export function backendPolicyTypeLogo(type: string): string | undefined {
  return getStorageLogo(type === "local_shell" ? "shell" : type);
}

export function BackendTypeOptionLabel({
  type,
  text,
}: {
  type: string;
  text: string;
}) {
  const logo = backendPolicyTypeLogo(type);
  return (
    <span className="inline-flex min-w-0 items-center gap-2 leading-[1.4]">
      <span className="inline-flex size-4.5 flex-none items-center justify-center text-muted-foreground">
        {logo ? (
          <img
            src={logo}
            alt=""
            className="block size-4.5 rounded-[4px] object-cover"
            draggable={false}
          />
        ) : (
          <Monitor size={14} strokeWidth={1.75} />
        )}
      </span>
      <span>{text}</span>
    </span>
  );
}

export function ResourcePolicyFields({
  fsTreeRoots,
  workspaceRootAllowed,
}: {
  fsTreeRoots: string[];
  workspaceRootAllowed: boolean;
}) {
  const { t } = useTranslation();
  const timezone = useServerTimezone();
  return (
    <div
      data-create-section=""
      className={cn(
        CREATE_SECTION_CLASS,
        "mt-8 border-t border-border pt-7 [[data-create-section]+&]:mt-8 [[data-create-section]+&]:pt-7",
      )}
    >
      <div className={CREATE_SECTION_TITLE_CLASS}>
        {t("adminUsers.createSectionPolicy")}
      </div>
      <Form.Item
        label={t("adminUsers.policyAllowedBackendTypes")}
        extra={t("adminUsers.policyAllowedBackendTypesHint")}
      >
        <Form.Item
          name="limit_allowed_backend_types"
          valuePropName="checked"
          noStyle
        >
          <Switch />
        </Form.Item>
      </Form.Item>
      <Form.Item
        noStyle
        shouldUpdate={(prev, cur) =>
          prev.limit_allowed_backend_types !== cur.limit_allowed_backend_types
        }
      >
        {({ getFieldValue }) =>
          getFieldValue("limit_allowed_backend_types") ? (
            <Form.Item
              name="allowed_backend_types"
              rules={[
                {
                  validator: async (_, value) => {
                    if (!Array.isArray(value) || value.length === 0) {
                      throw new Error(
                        t("adminUsers.policyAllowedBackendTypesRequired"),
                      );
                    }
                  },
                },
              ]}
            >
              <Select
                mode="multiple"
                allowClear
                showSearch
                optionFilterProp="text"
                options={BACKEND_POLICY_GROUPS.map((group) => ({
                  label: t(group.labelKey),
                  options: group.types.map((type) => {
                    const text = backendPolicyTypeLabel(type, t);
                    return {
                      value: type,
                      text,
                      label: <BackendTypeOptionLabel type={type} text={text} />,
                    };
                  }),
                }))}
                placeholder={t("adminUsers.policyAllowedBackendTypesRequired")}
              />
            </Form.Item>
          ) : null
        }
      </Form.Item>
      <Form.Item
        noStyle
        shouldUpdate={(prev, cur) =>
          prev.limit_allowed_backend_types !==
            cur.limit_allowed_backend_types ||
          prev.allowed_backend_types !== cur.allowed_backend_types
        }
      >
        {({ getFieldValue }) => {
          const limited = Boolean(getFieldValue("limit_allowed_backend_types"));
          const allowed = new Set(
            (
              (getFieldValue("allowed_backend_types") as
                | string[]
                | undefined) ?? []
            ).map((type) => type),
          );
          return (
            <Form.Item
              name="default_backend_type"
              label={t("adminUsers.policyDefaultBackendType")}
              extra={t("adminUsers.policyDefaultBackendTypeHint")}
              rules={[
                {
                  validator: async (_, value) => {
                    if (!limited || typeof value !== "string" || !value) return;
                    if (!allowed.has(value)) {
                      throw new Error(
                        t("adminUsers.policyDefaultBackendTypeNotAllowed"),
                      );
                    }
                  },
                },
              ]}
            >
              <Select
                allowClear
                showSearch
                optionFilterProp="text"
                placeholder={t(
                  "adminUsers.policyDefaultBackendTypePlaceholder",
                )}
                options={BACKEND_POLICY_GROUPS.map((group) => ({
                  label: t(group.labelKey),
                  options: group.types
                    .filter((type) => !limited || allowed.has(type))
                    .map((type) => {
                      const text = backendPolicyTypeLabel(type, t);
                      return {
                        value: type,
                        text,
                        label: (
                          <BackendTypeOptionLabel type={type} text={text} />
                        ),
                      };
                    }),
                })).filter((group) => group.options.length > 0)}
              />
            </Form.Item>
          );
        }}
      </Form.Item>
      <Form.Item
        label={t("adminUsers.policyWorkspaceRoot")}
        extra={
          workspaceRootAllowed
            ? t("adminUsers.policyWorkspaceRootHint", {
                localShell: t("experts.backendModes.localShell"),
                filesystem: t("experts.backendModes.filesystem"),
              })
            : t("adminUsers.policyWorkspaceRootContainerHint")
        }
      >
        <Form.Item name="limit_workspace_root" valuePropName="checked" noStyle>
          <Switch disabled={!workspaceRootAllowed} />
        </Form.Item>
      </Form.Item>
      {workspaceRootAllowed ? (
        <Form.Item
          noStyle
          shouldUpdate={(prev, cur) =>
            prev.limit_workspace_root !== cur.limit_workspace_root
          }
        >
          {({ getFieldValue }) =>
            getFieldValue("limit_workspace_root") ? (
              <Form.Item
                name="workspace_root_dir"
                rules={[
                  {
                    required: true,
                    message: t("adminUsers.policyWorkspaceRootRequired"),
                  },
                ]}
              >
                <RootDirSelect treeRoots={fsTreeRoots} />
              </Form.Item>
            ) : null
          }
        </Form.Item>
      ) : null}
      <Form.Item
        label={t("adminUsers.policyTokenQuota")}
        extra={t("adminUsers.policyTokenQuotaHint", { timezone })}
      >
        <Form.Item name="limit_token_quota" valuePropName="checked" noStyle>
          <Switch />
        </Form.Item>
      </Form.Item>
      <Form.Item
        noStyle
        shouldUpdate={(prev, cur) =>
          prev.limit_token_quota !== cur.limit_token_quota
        }
      >
        {({ getFieldValue }) =>
          getFieldValue("limit_token_quota") ? (
            <>
              <Form.Item
                name="token_quota"
                rules={[
                  {
                    required: true,
                    message: t("adminUsers.policyTokenQuotaRequired"),
                  },
                ]}
              >
                <TokenQuotaInput />
              </Form.Item>
              <Form.Item
                name="token_period"
                label={t("adminUsers.tokenPeriodLabel")}
              >
                <TokenPeriodSelect />
              </Form.Item>
            </>
          ) : null
        }
      </Form.Item>
      <Form.Item
        label={t("adminUsers.policyMaxAgents")}
        extra={t("adminUsers.policyMaxAgentsHint")}
      >
        <Form.Item name="limit_max_agents" valuePropName="checked" noStyle>
          <Switch />
        </Form.Item>
      </Form.Item>
      <Form.Item
        noStyle
        shouldUpdate={(prev, cur) =>
          prev.limit_max_agents !== cur.limit_max_agents
        }
      >
        {({ getFieldValue }) =>
          getFieldValue("limit_max_agents") ? (
            <Form.Item
              name="max_agents"
              rules={[
                {
                  required: true,
                  message: t("adminUsers.policyMaxAgentsRequired"),
                },
              ]}
            >
              <MaxAgentsInput />
            </Form.Item>
          ) : null
        }
      </Form.Item>
    </div>
  );
}
