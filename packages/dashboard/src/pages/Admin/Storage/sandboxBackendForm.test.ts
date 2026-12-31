import { describe, expect, it } from "vitest";
import {
  mergeSandboxConfigJson,
  sandboxFormToJson,
  sandboxJsonToForm,
} from "./sandboxBackendForm";

describe("sandboxBackendForm", () => {
  it("round-trips OpenSandbox fields through JSON", () => {
    const json = sandboxFormToJson("opensandbox", {
      bucket: "python:3.12",
      endpoint: "localhost:8080",
      secret_key: "sk-test",
      region: "http",
      sandbox_lifecycle: "persistent",
      sandbox_scope: "user",
    });
    expect(json).toMatchObject({
      image: "python:3.12",
      domain: "localhost:8080",
      api_key: "sk-test",
      protocol: "http",
      lifecycle: "persistent",
      sandbox_scope: "user",
    });
    expect(
      sandboxJsonToForm("opensandbox", JSON.stringify(json)),
    ).toMatchObject({
      bucket: "python:3.12",
      endpoint: "localhost:8080",
      secret_key: "sk-test",
      region: "http",
      sandbox_lifecycle: "persistent",
      sandbox_scope: "user",
    });
  });

  it("keeps docker extras and drops connection keys from e2b config_json", () => {
    const docker = JSON.parse(
      mergeSandboxConfigJson("docker", {
        sandbox_scope: "agent",
        sandbox_prefix: "octop_sandbox",
        config_json: '{"allow_network": true, "image": "should-drop"}',
      }),
    ) as Record<string, unknown>;
    expect(docker.allow_network).toBe(true);
    expect(docker.sandbox_scope).toBe("agent");
    expect(docker.image).toBeUndefined();
    expect(docker.base_url).toBeUndefined();

    const dockerLocalTls = JSON.parse(
      mergeSandboxConfigJson("docker", {
        tls_cert_path: "/etc/docker/certs",
        sandbox_scope: "agent",
        sandbox_prefix: "octop_sandbox",
      }),
    ) as Record<string, unknown>;
    expect(dockerLocalTls.tls_cert_path).toBeUndefined();

    const dockerRemote = JSON.parse(
      mergeSandboxConfigJson("docker", {
        endpoint: "tcp://10.0.0.8:2376",
        tls_cert_path: "/etc/docker/certs",
        sandbox_scope: "agent",
        sandbox_prefix: "octop_sandbox",
      }),
    ) as Record<string, unknown>;
    expect(dockerRemote.tls_cert_path).toBe("/etc/docker/certs");
    expect(dockerRemote.base_url).toBeUndefined();

    const e2b = JSON.parse(
      mergeSandboxConfigJson("e2b_compat", {
        sandbox_lifecycle: "persistent",
        sandbox_scope: "agent",
        config_json: '{"timeout": 120, "api_key": "should-drop"}',
      }),
    ) as Record<string, unknown>;
    expect(e2b.timeout).toBe(120);
    expect(e2b.lifecycle).toBe("persistent");
    expect(e2b.api_key).toBeUndefined();
  });
});
