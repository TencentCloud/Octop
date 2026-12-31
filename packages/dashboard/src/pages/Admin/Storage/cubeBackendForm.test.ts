import { describe, expect, it } from "vitest";
import {
  cubeFormToJson,
  cubeJsonToForm,
  mergeCubeConfigJson,
} from "./cubeBackendForm";

describe("cubeBackendForm", () => {
  it("round-trips structured Cube fields through JSON", () => {
    const json = cubeFormToJson({
      endpoint: "http://127.0.0.1:3000",
      secret_key: "e2b_000000",
      bucket: "tpl-ready",
      sandbox_scope: "user",
      ssl_cert_file: "/root/.local/share/mkcert/rootCA.pem",
    });
    expect(json).toMatchObject({
      api_url: "http://127.0.0.1:3000",
      api_key: "e2b_000000",
      template: "tpl-ready",
      sandbox_scope: "user",
      ssl_cert_file: "/root/.local/share/mkcert/rootCA.pem",
    });
    expect(cubeJsonToForm(JSON.stringify(json))).toMatchObject({
      endpoint: "http://127.0.0.1:3000",
      secret_key: "e2b_000000",
      bucket: "tpl-ready",
      sandbox_scope: "user",
      ssl_cert_file: "/root/.local/share/mkcert/rootCA.pem",
    });
  });

  it("keeps timeout extras in config_json when saving", () => {
    const merged = JSON.parse(
      mergeCubeConfigJson({
        sandbox_scope: "agent",
        ssl_cert_file: "/etc/cube/rootCA.pem",
        config_json: '{"timeout": 120, "api_key": "should-drop"}',
      }),
    ) as Record<string, unknown>;
    expect(merged.timeout).toBe(120);
    expect(merged.ssl_cert_file).toBe("/etc/cube/rootCA.pem");
    expect(merged.sandbox_scope).toBe("agent");
    expect(merged.api_key).toBeUndefined();
  });
});
