import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  isPlaceholderToolName,
  preferToolName,
  useToolDisplayNames,
} from "@/hooks/useToolDisplayNames";

describe("preferToolName", () => {
  it("keeps the original name when a later update has no title", () => {
    expect(preferToolName("unknown", "Web Search")).toBe("Web Search");
    expect(preferToolName("  ", "Web Search")).toBe("Web Search");
  });

  it("uses a real incoming name", () => {
    expect(preferToolName("Web Search", "unknown")).toBe("Web Search");
  });

  it("keeps write_file when a later ACP title reuses the call", () => {
    expect(
      preferToolName(
        "Write /home/wally/GWN3MS/random_7f3a9c.txt",
        "write_file",
      ),
    ).toBe("write_file");
    expect(preferToolName("edit_file", "Write notes.md")).toBe("edit_file");
  });

  it("treats only a blank or unknown name as a placeholder", () => {
    expect(isPlaceholderToolName("unknown")).toBe(true);
    expect(isPlaceholderToolName("Web Search")).toBe(false);
  });
});

const LABELS: Record<string, string> = {
  "tools.read_file": "读取文件",
  "tools.computer_use_get_app_state": "查看应用界面",
  "tools.computer_use_type_text": "输入文字",
};

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => LABELS[key] ?? key,
    i18n: { exists: (key: string) => key in LABELS },
  }),
}));

describe("useToolDisplayNames", () => {
  it("names computer use tools by their action", () => {
    const { result } = renderHook(() => useToolDisplayNames());
    expect(
      result.current(
        "open-computer-use__01M9KYE4Y1EFRQW0MDRWKEBSZK_get_app_state",
      ),
    ).toBe("查看应用界面");
    expect(result.current("open-computer-use__01ABC_type_text")).toBe(
      "输入文字",
    );
    expect(result.current("open-computer-use__01ABC_future_tool")).toBe(
      "open-computer-use__01ABC_future_tool",
    );
    expect(result.current("read_file")).toBe("读取文件");
  });
});
