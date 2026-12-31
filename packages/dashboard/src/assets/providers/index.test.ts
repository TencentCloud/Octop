import { describe, expect, it } from "vitest";
import yuanbaoIcon from "../channels/yuanbao.svg";
import dashscopeIcon from "./dashscope.png";
import iflytekIcon from "./iflytek.svg";
import magpieIcon from "./magpie.svg";
import mimoIcon from "./mimo.svg";
import volcesIcon from "./volces.svg";
import { getProviderLogo } from "./index";

describe("getProviderLogo", () => {
  it("uses the Yuanbao product mark shared with the channel", () => {
    expect(getProviderLogo("yuanbao")).toBe(yuanbaoIcon);
    expect(getProviderLogo("yuanbao-search")).toBe(yuanbaoIcon);
  });

  it("resolves logos for iflytek and magpie", () => {
    expect(getProviderLogo("iflytek")).toBe(iflytekIcon);
    expect(getProviderLogo("iflytek-astron")).toBe(iflytekIcon);
    expect(getProviderLogo("iflytek-astron-token-plan")).toBe(iflytekIcon);
    expect(getProviderLogo("magpie")).toBe(magpieIcon);
  });

  it("resolves logos for Volcano Engine, Alibaba, and Xiaomi name slugs", () => {
    expect(getProviderLogo("volcano-engine-coding-plan")).toBe(volcesIcon);
    expect(getProviderLogo("volcano-engine")).toBe(volcesIcon);
    expect(getProviderLogo("alibaba-cloud-dashscope")).toBe(dashscopeIcon);
    expect(getProviderLogo("xiaomi-mimo")).toBe(mimoIcon);
  });
});
