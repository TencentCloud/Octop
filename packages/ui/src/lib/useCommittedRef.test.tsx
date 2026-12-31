import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useCommittedRef } from "./useCommittedRef";

describe("useCommittedRef", () => {
  it("keeps the same ref object identity and commits updates in layout phase", () => {
    const { result, rerender } = renderHook(
      ({ value }) => useCommittedRef(value),
      { initialProps: { value: "first" } },
    );

    const firstRef = result.current;
    expect(firstRef.current).toBe("first");

    rerender({ value: "second" });
    expect(result.current).toBe(firstRef);
    expect(result.current.current).toBe("second");
  });
});
