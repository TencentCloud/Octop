/** CubeSandbox structured fields ↔ JSON view helpers. */

import { cubeSandboxScope, parseConfigObject } from "./storageFormConfig";

export const DEFAULT_CUBE_API_URL = "http://127.0.0.1:3000";
export const DEFAULT_CUBE_API_KEY = "e2b_000000";

export interface CubeFormFields {
  endpoint?: string;
  secret_key?: string;
  bucket?: string;
  sandbox_scope?: string;
  ssl_cert_file?: string;
  config_json?: string;
}

export interface CubeJsonConfig {
  api_url?: string;
  api_key?: string;
  template?: string;
  ssl_cert_file?: string;
  sandbox_scope?: string;
  timeout?: number;
  command_timeout?: number;
  [key: string]: unknown;
}

function optionalPositiveInt(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isInteger(raw) && raw > 0
    ? raw
    : undefined;
}

/** Build the JSON view object from the current Cube form values. */
export function cubeFormToJson(fields: CubeFormFields): CubeJsonConfig {
  const cfg = parseConfigObject(fields.config_json);
  const json: CubeJsonConfig = {
    api_url: fields.endpoint?.trim() || DEFAULT_CUBE_API_URL,
    template: fields.bucket?.trim() || "",
    sandbox_scope: cubeSandboxScope(fields.sandbox_scope ?? cfg.sandbox_scope),
  };
  const apiKey = fields.secret_key?.trim();
  if (apiKey) json.api_key = apiKey;
  const ssl =
    fields.ssl_cert_file?.trim() ||
    (typeof cfg.ssl_cert_file === "string" ? cfg.ssl_cert_file.trim() : "");
  if (ssl) json.ssl_cert_file = ssl;
  const timeout = optionalPositiveInt(cfg.timeout);
  const commandTimeout = optionalPositiveInt(cfg.command_timeout);
  if (timeout) json.timeout = timeout;
  if (commandTimeout) json.command_timeout = commandTimeout;
  return json;
}

export function cubeFormToJsonText(fields: CubeFormFields): string {
  return `${JSON.stringify(cubeFormToJson(fields), null, 2)}\n`;
}

/** Parse JSON view text back into Cube form fields. Throws on invalid JSON. */
export function cubeJsonToForm(raw: string): CubeFormFields {
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Cube JSON must be an object");
  }
  const cfg = parsed as Record<string, unknown>;
  const extra: Record<string, unknown> = { ...cfg };
  delete extra.api_url;
  delete extra.api_key;
  delete extra.template;
  delete extra.ssl_cert_file;
  delete extra.lock_dsn;
  delete extra.sandbox_scope;
  delete extra.octop_scope;
  const scope = cubeSandboxScope(cfg.sandbox_scope ?? cfg.octop_scope);
  extra.sandbox_scope = scope;
  extra.octop_scope = scope;
  if (typeof cfg.ssl_cert_file === "string" && cfg.ssl_cert_file.trim()) {
    extra.ssl_cert_file = cfg.ssl_cert_file.trim();
  }
  return {
    endpoint:
      typeof cfg.api_url === "string" && cfg.api_url.trim()
        ? cfg.api_url.trim()
        : DEFAULT_CUBE_API_URL,
    secret_key: typeof cfg.api_key === "string" ? cfg.api_key : "",
    bucket: typeof cfg.template === "string" ? cfg.template.trim() : "",
    sandbox_scope: scope,
    ssl_cert_file:
      typeof cfg.ssl_cert_file === "string" ? cfg.ssl_cert_file.trim() : "",
    config_json: JSON.stringify(extra),
  };
}

/** Merge Cube structured fields into config_json for persistence. */
export function mergeCubeConfigJson(fields: CubeFormFields): string {
  const cfg = parseConfigObject(fields.config_json);
  const scope = cubeSandboxScope(fields.sandbox_scope ?? cfg.sandbox_scope);
  cfg.sandbox_scope = scope;
  cfg.octop_scope = scope;
  delete cfg.sandbox_prefix;
  delete cfg.sandbox_id;
  delete cfg.username;
  delete cfg.api_url;
  delete cfg.api_key;
  delete cfg.template;
  const ssl = fields.ssl_cert_file?.trim();
  if (ssl) cfg.ssl_cert_file = ssl;
  else delete cfg.ssl_cert_file;
  delete cfg.lock_dsn;
  return JSON.stringify(cfg);
}
