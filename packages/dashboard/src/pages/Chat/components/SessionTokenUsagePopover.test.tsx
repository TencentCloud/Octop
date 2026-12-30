import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SessionTokenUsagePopover } from "./SessionTokenUsagePopover";

const LABELS: Record<string, string> = {
  "chatUsage.tokenUnit": "tok",
  "chatUsage.tokenUsageTitle": "Token 用量",
  "chatUsage.cacheHit": "缓存命中",
  "chatUsage.uncachedInput": "未缓存输入",
  "chatUsage.cacheRead": "缓存读取",
  "chatUsage.output": "输出",
  "chatUsage.decisionSaved": "决策节省",
};

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => LABELS[key] ?? fallback ?? key,
  }),
}));

describe("SessionTokenUsagePopover", () => {
  it("renders compact pill with cache hit and opens breakdown popover", async () => {
    render(
      <SessionTokenUsagePopover
        usage={{
          input_tokens: 4_003_664,
          uncached_input_tokens: 191_440,
          cache_read_tokens: 3_812_224,
          output_tokens: 11_655,
          total_tokens: 4_015_319,
          decision_saved: 4_200,
        }}
      />,
    );

    const trigger = screen.getByTestId("project-composer-token-usage");
    expect(trigger).toHaveTextContent("4M tok");
    expect(trigger).toHaveTextContent("缓存命中 95%");

    fireEvent.click(trigger);

    await waitFor(() => {
      expect(screen.getByText("Token 用量")).toBeInTheDocument();
    });
    expect(screen.getByText("4,015,319 tok")).toBeInTheDocument();
    expect(screen.getByText("缓存命中")).toBeInTheDocument();
    expect(screen.getByText("95%")).toBeInTheDocument();
    expect(screen.getByText("未缓存输入")).toBeInTheDocument();
    expect(screen.getByText("191,440 tok")).toBeInTheDocument();
    expect(screen.getByText("缓存读取")).toBeInTheDocument();
    expect(screen.getByText("3,812,224 tok")).toBeInTheDocument();
    expect(screen.getByText("输出")).toBeInTheDocument();
    expect(screen.getByText("11,655 tok")).toBeInTheDocument();
    expect(screen.getByText("决策节省")).toBeInTheDocument();
    expect(screen.getByText("4,200 tok")).toBeInTheDocument();
  });

  it("omits cache hit suffix on pill when cache read is zero", () => {
    render(
      <SessionTokenUsagePopover
        usage={{
          input_tokens: 13_389,
          output_tokens: 867,
          total_tokens: 14_256,
        }}
      />,
    );

    const trigger = screen.getByTestId("project-composer-token-usage");
    expect(trigger).toHaveTextContent("14.3K tok");
    expect(trigger).not.toHaveTextContent("缓存命中");
  });
});
