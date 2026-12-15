import { message } from "antd";
import { act } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("static antd message", () => {
  it("does not schedule an auto-close timer that outlives the test", async () => {
    const scheduled: number[] = [];
    const original = globalThis.setTimeout;
    globalThis.setTimeout = ((
      fn: TimerHandler,
      ms?: number,
      ...args: unknown[]
    ) => {
      scheduled.push(ms ?? 0);
      return original(fn as () => void, ms, ...(args as []));
    }) as typeof setTimeout;

    try {
      await act(async () => {
        message.success("saved");
        await Promise.resolve();
        await Promise.resolve();
      });
    } finally {
      globalThis.setTimeout = original;
    }

    expect(scheduled.filter((ms) => ms >= 1000)).toEqual([]);
    expect(document.querySelector(".ant-message")).toBeTruthy();
  });
});
