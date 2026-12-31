/** Docker / OpenSandbox / E2B structured fields ↔ JSON view helpers. */

import { cubeSandboxScope, parseConfigObject } from "./storageFormConfig";

export interface SandboxFormFields {
  kind?: string;
  endpoint?: string;
  secret_key?: string;
  bucket?: string;
  region?: string;
  sandbox_lifecycle?: string;
  sandbox_scope?: string;
  sandbox_prefix?: string;
  sandbox_id?: string;
  username?: string;
  tls_cert_path?: string;
  config_json?: string;
}

function dockerScope(raw: unknown): "agent" | "user" | "fixed" {
  return raw === "user" || raw === "fixed" ? raw : "agent";
}

function lifecycle(raw: unknown, fallback: "ephemeral" | "persistent") {
  return raw === "persistent" || raw === "ephemeral" ? raw : fallback;
}

function extraWithout(
  cfg: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const extra = { ...cfg };
  for (const key of keys) delete extra[key];
  return extra;
}

export function sandboxFormToJson(
  kind: string,
  fields: SandboxFormFields,
): Record<string, unknown> {
  const cfg = parseConfigObject(fields.config_json);
  if (kind === "docker") {
    const json: Record<string, unknown> = {
      ...cfg,
      image: fields.bucket?.trim() || "",
      sandbox_scope: dockerScope(fields.sandbox_scope ?? cfg.sandbox_scope),
      sandbox_prefix:
        fields.sandbox_prefix?.trim() ||
        (typeof cfg.sandbox_prefix === "string" ? cfg.sandbox_prefix : "") ||
        "octop_sandbox",
    };
    if (json.sandbox_scope === "fixed" && fields.sandbox_id?.trim()) {
      json.sandbox_id = fields.sandbox_id.trim();
    } else {
      delete json.sandbox_id;
    }
    if (json.sandbox_scope === "user" && fields.username?.trim()) {
      json.username = fields.username.trim();
    } else if (json.sandbox_scope !== "user") {
      delete json.username;
    }
    const dockerHost = fields.endpoint?.trim();
    if (dockerHost) json.base_url = dockerHost;
    else delete json.base_url;
    const tlsPath = fields.tls_cert_path?.trim();
    if (dockerHost && tlsPath) json.tls_cert_path = tlsPath;
    else delete json.tls_cert_path;
    return json;
  }
  if (kind === "opensandbox") {
    const life = lifecycle(
      fields.sandbox_lifecycle ?? cfg.lifecycle,
      "persistent",
    );
    const json: Record<string, unknown> = {
      ...cfg,
      image: fields.bucket?.trim() || "python:3.12",
      domain: fields.endpoint?.trim() || "localhost:8080",
      protocol: fields.region?.trim() || "http",
      lifecycle: life,
    };
    const apiKey = fields.secret_key?.trim();
    if (apiKey) json.api_key = apiKey;
    if (life === "persistent") {
      json.sandbox_scope = cubeSandboxScope(
        fields.sandbox_scope ?? cfg.sandbox_scope,
      );
    } else {
      delete json.sandbox_scope;
      delete json.octop_scope;
    }
    return json;
  }
  const life = lifecycle(
    fields.sandbox_lifecycle ?? cfg.lifecycle,
    "ephemeral",
  );
  const json: Record<string, unknown> = {
    ...cfg,
    lifecycle: life,
  };
  const apiUrl = fields.endpoint?.trim();
  const apiKey = fields.secret_key?.trim();
  const domain = fields.region?.trim();
  const template = fields.bucket?.trim();
  if (apiUrl) json.api_url = apiUrl;
  if (apiKey) json.api_key = apiKey;
  if (domain) json.domain = domain;
  if (template) json.template = template;
  if (life === "persistent") {
    json.sandbox_scope = cubeSandboxScope(
      fields.sandbox_scope ?? cfg.sandbox_scope,
    );
  } else {
    delete json.sandbox_scope;
    delete json.octop_scope;
  }
  return json;
}

export function sandboxFormToJsonText(
  kind: string,
  fields: SandboxFormFields,
): string {
  return `${JSON.stringify(sandboxFormToJson(kind, fields), null, 2)}\n`;
}

export function sandboxJsonToForm(
  kind: string,
  raw: string,
): SandboxFormFields {
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Sandbox JSON must be an object");
  }
  const cfg = parsed as Record<string, unknown>;
  if (kind === "docker") {
    const extra = extraWithout(cfg, [
      "image",
      "sandbox_scope",
      "sandbox_prefix",
      "sandbox_id",
      "username",
      "base_url",
      "docker_host",
      "tls_cert_path",
      "tls_verify",
    ]);
    const scope = dockerScope(cfg.sandbox_scope);
    extra.sandbox_scope = scope;
    if (typeof cfg.sandbox_prefix === "string" && cfg.sandbox_prefix.trim()) {
      extra.sandbox_prefix = cfg.sandbox_prefix.trim();
    }
    if (scope === "fixed" && typeof cfg.sandbox_id === "string") {
      extra.sandbox_id = cfg.sandbox_id.trim();
    }
    if (scope === "user" && typeof cfg.username === "string") {
      extra.username = cfg.username.trim();
    }
    return {
      bucket: typeof cfg.image === "string" ? cfg.image.trim() : "",
      endpoint:
        typeof cfg.base_url === "string"
          ? cfg.base_url.trim()
          : typeof cfg.docker_host === "string"
            ? cfg.docker_host.trim()
            : "",
      sandbox_scope: scope,
      sandbox_prefix:
        typeof cfg.sandbox_prefix === "string" && cfg.sandbox_prefix.trim()
          ? cfg.sandbox_prefix.trim()
          : "octop_sandbox",
      sandbox_id:
        typeof cfg.sandbox_id === "string" ? cfg.sandbox_id.trim() : "",
      username: typeof cfg.username === "string" ? cfg.username.trim() : "",
      tls_cert_path:
        typeof cfg.tls_cert_path === "string" ? cfg.tls_cert_path.trim() : "",
      config_json: JSON.stringify(extra),
    };
  }
  if (kind === "opensandbox") {
    const extra = extraWithout(cfg, [
      "image",
      "domain",
      "api_key",
      "protocol",
      "lifecycle",
      "sandbox_scope",
      "octop_scope",
    ]);
    const life = lifecycle(cfg.lifecycle, "persistent");
    extra.lifecycle = life;
    const scope = cubeSandboxScope(cfg.sandbox_scope ?? cfg.octop_scope);
    if (life === "persistent") {
      extra.sandbox_scope = scope;
      extra.octop_scope = scope;
    }
    return {
      bucket: typeof cfg.image === "string" ? cfg.image.trim() : "python:3.12",
      endpoint:
        typeof cfg.domain === "string" && cfg.domain.trim()
          ? cfg.domain.trim()
          : "localhost:8080",
      secret_key: typeof cfg.api_key === "string" ? cfg.api_key : "",
      region:
        typeof cfg.protocol === "string" && cfg.protocol.trim()
          ? cfg.protocol.trim()
          : "http",
      sandbox_lifecycle: life,
      sandbox_scope: scope,
      config_json: JSON.stringify(extra),
    };
  }
  const extra = extraWithout(cfg, [
    "api_url",
    "api_key",
    "domain",
    "template",
    "lifecycle",
    "sandbox_scope",
    "octop_scope",
    "lock_dsn",
  ]);
  const life = lifecycle(cfg.lifecycle, "ephemeral");
  extra.lifecycle = life;
  const scope = cubeSandboxScope(cfg.sandbox_scope ?? cfg.octop_scope);
  if (life === "persistent") {
    extra.sandbox_scope = scope;
    extra.octop_scope = scope;
  }
  return {
    endpoint: typeof cfg.api_url === "string" ? cfg.api_url.trim() : "",
    secret_key: typeof cfg.api_key === "string" ? cfg.api_key : "",
    region: typeof cfg.domain === "string" ? cfg.domain.trim() : "",
    bucket: typeof cfg.template === "string" ? cfg.template.trim() : "",
    sandbox_lifecycle: life,
    sandbox_scope: scope,
    config_json: JSON.stringify(extra),
  };
}

export function mergeSandboxConfigJson(
  kind: string,
  fields: SandboxFormFields,
): string {
  const cfg = parseConfigObject(fields.config_json);
  if (kind === "docker") {
    const scope = dockerScope(fields.sandbox_scope ?? cfg.sandbox_scope);
    cfg.sandbox_scope = scope;
    cfg.sandbox_prefix =
      (fields.sandbox_prefix || "octop_sandbox").trim() || "octop_sandbox";
    if (scope === "fixed" && fields.sandbox_id?.trim()) {
      cfg.sandbox_id = fields.sandbox_id.trim();
    } else {
      delete cfg.sandbox_id;
    }
    if (scope === "user" && fields.username?.trim()) {
      cfg.username = fields.username.trim();
    } else if (scope !== "user") {
      delete cfg.username;
    }
    const dockerHost = fields.endpoint?.trim();
    const tlsPath = fields.tls_cert_path?.trim();
    if (dockerHost && tlsPath) cfg.tls_cert_path = tlsPath;
    else delete cfg.tls_cert_path;
    delete cfg.image;
    delete cfg.base_url;
    delete cfg.docker_host;
    return JSON.stringify(cfg);
  }
  const fallback = kind === "opensandbox" ? "persistent" : "ephemeral";
  const life = lifecycle(fields.sandbox_lifecycle ?? cfg.lifecycle, fallback);
  cfg.lifecycle = life;
  if (life === "persistent") {
    const scope = cubeSandboxScope(fields.sandbox_scope ?? cfg.sandbox_scope);
    cfg.sandbox_scope = scope;
    cfg.octop_scope = scope;
  } else {
    delete cfg.sandbox_scope;
    delete cfg.octop_scope;
  }
  delete cfg.api_url;
  delete cfg.api_key;
  delete cfg.domain;
  delete cfg.template;
  delete cfg.image;
  delete cfg.protocol;
  delete cfg.lock_dsn;
  return JSON.stringify(cfg);
}
