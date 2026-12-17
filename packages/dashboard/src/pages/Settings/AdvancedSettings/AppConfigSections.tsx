import type { Dispatch, SetStateAction } from "react";
import { Form, Input, InputNumber, Select, Switch } from "@/ui";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";

export const SECTION_CLASS =
  "mb-4 rounded-lg border border-border bg-background px-4.5 py-4";
export const SECTION_TITLE_CLASS =
  "m-0 text-sm leading-[1.4] font-semibold text-foreground";
export const SECTION_HINT_CLASS =
  "mt-1 mb-0 text-xs leading-normal text-muted-foreground";
export const FIELD_GRID_CLASS =
  "grid grid-cols-1 gap-x-4 gap-y-0 min-[720px]:grid-cols-2";
export const SWITCHES_CLASS = "mb-4 flex flex-col gap-3.5";

export function joinLines(value: string[] | undefined): string {
  return (value ?? []).join("\n");
}

export function splitLines(value: string): string[] {
  return String(value ?? "").split(/\r?\n/);
}

export function cleanLines(value: string[] | undefined): string[] {
  return (value ?? []).map((item) => item.trim()).filter(Boolean);
}

export function SwitchRow({
  name,
  label,
  hint,
}: {
  name: string | (string | number)[];
  label: string;
  hint: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4 max-sm:flex-col max-sm:items-stretch">
      <div className="min-w-0 flex-1">
        <div className={SECTION_TITLE_CLASS}>{label}</div>
        {hint ? <p className={SECTION_HINT_CLASS}>{hint}</p> : null}
      </div>
      <Form.Item name={name} valuePropName="checked" className="m-0! shrink-0">
        <Switch />
      </Form.Item>
    </div>
  );
}

export function AppConfigDatabaseSection({
  fileOpen,
  envExtra,
  driver,
  urlSet,
  hasPassword,
  clearPassword,
  setClearPassword,
  setFormDirty,
}: {
  fileOpen: boolean;
  envExtra: (hint: string, ...names: string[]) => string;
  driver: string;
  urlSet: boolean;
  hasPassword: boolean;
  clearPassword: boolean;
  setClearPassword: Dispatch<SetStateAction<boolean>>;
  setFormDirty: Dispatch<SetStateAction<boolean>>;
}) {
  const { t } = useTranslation();
  return (
    <section className={cn(SECTION_CLASS, !fileOpen && "mb-0")}>
      <div className="mb-3.5">
        <h4 className={SECTION_TITLE_CLASS}>
          {t("adminAppConfig.sectionDatabase")}
        </h4>
        <p className={SECTION_HINT_CLASS}>
          {t("adminAppConfig.sectionDatabaseHint")}
        </p>
      </div>
      <Form.Item
        name={["database", "driver"]}
        label={t("adminAppConfig.driver")}
      >
        <Select
          options={[
            {
              value: "sqlite",
              label: t("adminAppConfig.driverSqlite"),
            },
            {
              value: "postgresql",
              label: t("adminAppConfig.driverPostgres"),
            },
          ]}
        />
      </Form.Item>
      {driver === "sqlite" ? (
        <Form.Item
          name={["database", "sqlite_path"]}
          label={t("adminAppConfig.sqlitePath")}
          extra={envExtra(
            t("adminAppConfig.sqlitePathHint"),
            "OCTOP_DATABASE_SQLITE_PATH",
          )}
          rules={[{ required: true, message: t("adminAppConfig.required") }]}
        >
          <Input autoComplete="off" />
        </Form.Item>
      ) : (
        <>
          <div className={FIELD_GRID_CLASS}>
            <Form.Item
              name={["database", "host"]}
              label={t("adminAppConfig.dbHost")}
              extra={envExtra("", "OCTOP_DATABASE_HOST") || undefined}
              rules={[
                {
                  required: !urlSet,
                  message: t("adminAppConfig.required"),
                },
              ]}
            >
              <Input autoComplete="off" disabled={urlSet} />
            </Form.Item>
            <Form.Item
              name={["database", "port"]}
              label={t("adminAppConfig.dbPort")}
              extra={envExtra("", "OCTOP_DATABASE_PORT") || undefined}
              rules={[
                {
                  required: !urlSet,
                  message: t("adminAppConfig.required"),
                },
              ]}
            >
              <InputNumber
                min={1}
                max={65535}
                precision={0}
                style={{ width: "100%" }}
                disabled={urlSet}
              />
            </Form.Item>
            <Form.Item
              name={["database", "database"]}
              label={t("adminAppConfig.dbName")}
              extra={envExtra("", "OCTOP_DATABASE_NAME") || undefined}
              rules={[
                {
                  required: !urlSet,
                  message: t("adminAppConfig.required"),
                },
              ]}
            >
              <Input autoComplete="off" disabled={urlSet} />
            </Form.Item>
            <Form.Item
              name={["database", "user"]}
              label={t("adminAppConfig.dbUser")}
              extra={envExtra("", "OCTOP_DATABASE_USER") || undefined}
              rules={[
                {
                  required: !urlSet,
                  message: t("adminAppConfig.required"),
                },
              ]}
            >
              <Input autoComplete="off" disabled={urlSet} />
            </Form.Item>
          </div>
          <Form.Item
            name={["database", "password"]}
            label={t("adminAppConfig.dbPassword")}
            extra={
              urlSet
                ? t("adminAppConfig.dbUrlPasswordHint")
                : hasPassword
                  ? envExtra(
                      t("adminAppConfig.dbPasswordKeep"),
                      "OCTOP_DATABASE_PASSWORD",
                    )
                  : envExtra(
                      t("adminAppConfig.dbPasswordEmpty"),
                      "OCTOP_DATABASE_PASSWORD",
                    )
            }
          >
            <Input.Password
              autoComplete="new-password"
              disabled={urlSet || clearPassword}
            />
          </Form.Item>
          {hasPassword && !urlSet ? (
            <label className="-mt-1 mb-4 inline-flex cursor-pointer items-center gap-2 text-[13px] text-muted-foreground">
              <input
                type="checkbox"
                checked={clearPassword}
                onChange={(event) => {
                  setClearPassword(event.target.checked);
                  setFormDirty(true);
                }}
              />
              {t("adminAppConfig.dbPasswordClear")}
            </label>
          ) : null}
          <Form.Item
            name={["database", "url"]}
            label={t("adminAppConfig.dbUrl")}
            extra={envExtra(
              t("adminAppConfig.dbUrlHint"),
              "OCTOP_DATABASE_URL",
            )}
          >
            <Input.TextArea
              autoSize={{ minRows: 2, maxRows: 4 }}
              autoComplete="off"
            />
          </Form.Item>
        </>
      )}
    </section>
  );
}

export function AppConfigTlsSection({ fileOpen }: { fileOpen: boolean }) {
  const { t } = useTranslation();
  return (
    <section className={cn(SECTION_CLASS, !fileOpen && "mb-0")}>
      <div className="mb-3.5">
        <h4 className={SECTION_TITLE_CLASS}>
          {t("adminAppConfig.sectionTls")}
        </h4>
        <p className={SECTION_HINT_CLASS}>
          {t("adminAppConfig.sectionTlsHint")}
        </p>
      </div>
      <div className={SWITCHES_CLASS}>
        <SwitchRow
          name={["tls", "enabled"]}
          label={t("adminAppConfig.tlsEnabled")}
          hint={t("adminAppConfig.tlsEnabledHint")}
        />
        <SwitchRow
          name={["tls", "acme_staging"]}
          label={t("adminAppConfig.tlsStaging")}
          hint={t("adminAppConfig.tlsStagingHint")}
        />
      </div>
      <div className={FIELD_GRID_CLASS}>
        <Form.Item name={["tls", "mode"]} label={t("adminAppConfig.tlsMode")}>
          <Input autoComplete="off" />
        </Form.Item>
        <Form.Item
          name={["tls", "http_port"]}
          label={t("adminAppConfig.tlsHttpPort")}
          rules={[{ required: true, message: t("adminAppConfig.required") }]}
        >
          <InputNumber
            min={1}
            max={65535}
            precision={0}
            style={{ width: "100%" }}
          />
        </Form.Item>
        <Form.Item
          name={["tls", "cert_file"]}
          label={t("adminAppConfig.tlsCert")}
        >
          <Input autoComplete="off" />
        </Form.Item>
        <Form.Item
          name={["tls", "key_file"]}
          label={t("adminAppConfig.tlsKey")}
        >
          <Input autoComplete="off" />
        </Form.Item>
        <Form.Item
          name={["tls", "issued_at"]}
          label={t("adminAppConfig.tlsIssued")}
        >
          <Input readOnly />
        </Form.Item>
        <Form.Item
          name={["tls", "expires_at"]}
          label={t("adminAppConfig.tlsExpires")}
        >
          <Input readOnly />
        </Form.Item>
      </div>
      <Form.Item
        name={["tls", "domains"]}
        label={t("adminAppConfig.tlsDomains")}
        extra={t("adminAppConfig.tlsDomainsHint")}
        getValueProps={(value: string[] | undefined) => ({
          value: joinLines(value),
        })}
        normalize={splitLines}
      >
        <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} />
      </Form.Item>
    </section>
  );
}
