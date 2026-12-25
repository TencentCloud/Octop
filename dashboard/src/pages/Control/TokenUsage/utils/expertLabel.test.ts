import { describe, expect, it } from "vitest";
import { formatExpertLabel, formatExpertOwner } from "./expertLabel";

describe("formatExpertLabel", () => {
  it("appends the expert id after the name", () => {
    expect(formatExpertLabel("通用专家", "cA1B2C")).toBe("通用专家@cA1B2C");
  });

  it("does not duplicate the id when the name is the id", () => {
    expect(formatExpertLabel("cA1B2C", "cA1B2C")).toBe("cA1B2C");
  });

  it("falls back to the part that exists", () => {
    expect(formatExpertLabel("", "cA1B2C")).toBe("cA1B2C");
    expect(formatExpertLabel("通用专家", "")).toBe("通用专家");
    expect(formatExpertLabel(null, null)).toBe("");
  });
});

describe("formatExpertOwner", () => {
  it("joins display name and username", () => {
    expect(
      formatExpertOwner({ display_name: "张三", username: "zhangsan" }),
    ).toBe("张三@zhangsan");
  });

  it("avoids repeating identical display name and username", () => {
    expect(
      formatExpertOwner({ display_name: "zhangsan", username: "zhangsan" }),
    ).toBe("zhangsan");
  });

  it("falls back to username, display name, then user id", () => {
    expect(formatExpertOwner({ username: "zhangsan" })).toBe("zhangsan");
    expect(formatExpertOwner({ display_name: "张三" })).toBe("张三");
    expect(formatExpertOwner({ user_id: 7 })).toBe("7");
    expect(formatExpertOwner(null)).toBe("");
  });
});
