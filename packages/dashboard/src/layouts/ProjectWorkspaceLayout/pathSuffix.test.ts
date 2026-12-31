import { describe, expect, it } from "vitest";
import { computeDistinguishingSuffixes, pathBasename } from "./pathSuffix";

describe("pathSuffix", () => {
  it("extracts basenames safely across POSIX and Windows slashes", () => {
    expect(pathBasename("/Users/ada/work/api/")).toBe("api");
    expect(pathBasename("C:\\repo\\frontend")).toBe("frontend");
    expect(pathBasename("/")).toBe("/");
  });

  it("leaves unique basenames without suffixes", () => {
    const suffixes = computeDistinguishingSuffixes([
      "/Users/ada/work/api",
      "/Users/ada/work/web",
    ]);
    expect(suffixes.get("/Users/ada/work/api")).toBe("");
    expect(suffixes.get("/Users/ada/work/web")).toBe("");
  });

  it("computes the shortest parent suffix when basenames collide", () => {
    const suffixes = computeDistinguishingSuffixes([
      "/Users/ada/work/api",
      "/Users/ada/personal/api",
      "/Users/ada/clients/acme/service/api",
      "/Users/ada/clients/beta/service/api",
    ]);
    expect(suffixes.get("/Users/ada/work/api")).toBe("work");
    expect(suffixes.get("/Users/ada/personal/api")).toBe("personal");
    expect(suffixes.get("/Users/ada/clients/acme/service/api")).toBe(
      "acme/service",
    );
    expect(suffixes.get("/Users/ada/clients/beta/service/api")).toBe(
      "beta/service",
    );
  });
});
