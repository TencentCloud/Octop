import { describe, expect, it } from "vitest";
import { getStorageLogo } from "@/assets/storage";
import {
  STORAGE_KINDS,
  STORAGE_TYPE_DEFS,
  findStorageTypeDef,
  isAgentResolvableStorageKind,
  storageKindGroup,
} from "./useStorageBackends";

describe("useStorageBackends custom sandbox type card", () => {
  it("registers e2b_compat as a type card alongside custom S3", () => {
    expect(STORAGE_TYPE_DEFS.some((d) => d.kind === "e2b_compat")).toBe(true);
    expect(STORAGE_KINDS.some((k) => k.value === "e2b_compat")).toBe(true);
    expect(getStorageLogo("e2b_compat")).toBeTruthy();
  });

  it("exposes e2b_compat in lookup, sandbox group, and agent-resolvable kinds", () => {
    const def = findStorageTypeDef("e2b_compat");
    expect(def?.kind).toBe("e2b_compat");
    expect(def?.fields.map((f) => f.key)).toEqual([
      "endpoint",
      "secret_key",
      "bucket",
      "region",
    ]);
    expect(isAgentResolvableStorageKind("e2b_compat")).toBe(true);
    expect(storageKindGroup("e2b_compat")?.id).toBe("sandbox");
  });
});
