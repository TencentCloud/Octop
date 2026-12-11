import { describe, expect, it } from "vitest";
import {
  CUSTOM_STORAGE_TYPE_DEFS,
  STORAGE_KINDS,
  STORAGE_TYPE_DEFS,
  findStorageTypeDef,
  isAgentResolvableStorageKind,
  storageKindGroup,
} from "./useStorageBackends";

describe("useStorageBackends custom sandbox catalog separation", () => {
  it("keeps e2b_compat out of preset STORAGE_TYPE_DEFS and STORAGE_KINDS", () => {
    expect(STORAGE_TYPE_DEFS.some((d) => d.kind === "e2b_compat")).toBe(false);
    expect(STORAGE_KINDS.some((k) => k.value === "e2b_compat")).toBe(false);
  });

  it("exposes e2b_compat in custom defs, lookup, sandbox group, and agent-resolvable kinds", () => {
    expect(CUSTOM_STORAGE_TYPE_DEFS.some((d) => d.kind === "e2b_compat")).toBe(
      true,
    );
    expect(findStorageTypeDef("e2b_compat")?.kind).toBe("e2b_compat");
    expect(isAgentResolvableStorageKind("e2b_compat")).toBe(true);
    expect(storageKindGroup("e2b_compat")?.id).toBe("sandbox");
  });
});
