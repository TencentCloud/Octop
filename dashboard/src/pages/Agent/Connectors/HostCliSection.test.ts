import { describe, expect, it } from "vitest";
import ComputerUseHostPanel from "./ComputerUseHostPanel";
import { getHostCliConfig, isHostCliConnector } from "./HostCliSection";

describe("HostCliSection registry", () => {
  it("registers host CLI connectors with fallback commands and extra panels", () => {
    expect(isHostCliConnector("open-computer-use")).toBe(true);
    expect(getHostCliConfig("open-computer-use")).toMatchObject({
      fallbackInstallCommand: "npm install -g open-computer-use",
      ExtraPanel: ComputerUseHostPanel,
    });
    expect(getHostCliConfig("feishu-cli")?.fallbackInstallCommand).toBe(
      "npm install -g @larksuite/cli",
    );
    expect(getHostCliConfig("obsidian-cli")?.ExtraPanel).toBeDefined();
    expect(isHostCliConnector("unknown")).toBe(false);
    expect(getHostCliConfig(undefined)).toBeNull();
  });
});
