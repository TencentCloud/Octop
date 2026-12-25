import openaiLogo from "./openai.png";
import anthropicLogo from "./anthropic.png";
import geminiLogo from "./gemini.png";
import deepseekLogo from "./deepseek.png";
import dashscopeLogo from "./dashscope.png";
import zhipuLogo from "./zhipu.png";
import moonshotLogo from "./moonshot.webp";
import siliconLogo from "./silicon.png";
import groqLogo from "./groq.png";
import modelscopeLogo from "./modelscope.png";
import ollamaLogo from "./ollama.png";
import onnxLogo from "./onnx.svg";
import tencentCodingPlanLogo from "./tencent-coding-plan.png";
import tencentTokenPlanLogo from "./tencent-token-plan.png";
import openrouterLogo from "./openrouter.png";
import mimoLogo from "./mimo.svg";
import minimaxLogo from "./minimax.png";
import volcesLogo from "./volces.svg";
import iflytekLogo from "./iflytek.svg";
import customProviderLogo from "./custom-provider.svg";
import opencodeLogo from "./opencode.svg";
import browserLogo from "./browser.svg";
import edgeLogo from "./edge.svg";
import tavilyLogo from "./tavily.svg";
import braveLogo from "./brave.svg";
import googleLogo from "./google.svg";
import yuanbaoLogo from "../channels/yuanbao.svg";
import iflytekLogo from "./iflytek.svg";
import magpieLogo from "./magpie.svg";

export const PROVIDER_LOGOS: Record<string, string> = {
  openai: openaiLogo,
  anthropic: anthropicLogo,
  gemini: geminiLogo,
  deepseek: deepseekLogo,
  dashscope: dashscopeLogo,
  zhipu: zhipuLogo,
  moonshot: moonshotLogo,
  silicon: siliconLogo,
  groq: groqLogo,
  modelscope: modelscopeLogo,
  ollama: ollamaLogo,
  onnx: onnxLogo,
  "tencent-coding-plan": tencentCodingPlanLogo,
  "tencent-token-plan": tencentTokenPlanLogo,
  "tencent-tokenhub": tencentTokenPlanLogo,
  "tencent-hai": tencentCodingPlanLogo,
  openrouter: openrouterLogo,
  mimo: mimoLogo,
  minimax: minimaxLogo,
  volces: volcesLogo,
  iflytek: iflytekLogo,
  opencode: opencodeLogo,
  browser: browserLogo,
  edge: edgeLogo,
  tavily: tavilyLogo,
  brave: braveLogo,
  google: googleLogo,
  iflytek: iflytekLogo,
  "iflytek-astron": iflytekLogo,
  magpie: magpieLogo,
  // Same mark as the Yuanbao channel: one product, search and IM.
  yuanbao: yuanbaoLogo,
};

export { customProviderLogo };

export function getProviderLogo(providerId: string): string | undefined {
  if (PROVIDER_LOGOS[providerId]) return PROVIDER_LOGOS[providerId];
  const base = providerId.split("-")[0];
  if (base !== providerId && PROVIDER_LOGOS[base]) return PROVIDER_LOGOS[base];
  const groupLogo: Record<string, string> = {
    kimi: moonshotLogo,
    minimax: minimaxLogo,
    zhipu: zhipuLogo,
    dashscope: dashscopeLogo,
    aliyun: dashscopeLogo,
    volcengine: volcesLogo,
    siliconflow: siliconLogo,
    tencent: tencentCodingPlanLogo,
    opencode: opencodeLogo,
    iflytek: iflytekLogo,
    magpie: magpieLogo,
  };
  return groupLogo[base];
}

/**
 * Documentation / API reference URLs for built-in providers.
 */
export const PROVIDER_DOCS: Record<string, string> = {
  ollama: "https://ollama.com/search",
  onnx: "https://onnx.ai/",
  openai: "https://platform.openai.com/docs",
  anthropic: "https://docs.anthropic.com",
  gemini: "https://ai.google.dev/gemini-api/docs",
  deepseek: "https://api-docs.deepseek.com/",
  dashscope: "https://help.aliyun.com/zh/model-studio/",
  zhipu: "https://docs.bigmodel.cn/",
  moonshot: "https://platform.moonshot.cn/docs/overview",
  silicon: "https://docs.siliconflow.cn/cn/userguide/introduction",
  groq: "https://groq.com/",
  modelscope: "https://modelscope.cn/docs/model-service/API-Inference/intro",
  "tencent-coding-plan": "https://hunyuan.cloud.tencent.com/#/app/subscription",
  "tencent-token-plan": "https://hunyuan.cloud.tencent.com/#/app/subscription",
  "tencent-tokenhub": "https://cloud.tencent.com/document/product/1823",
  "tencent-hai": "https://cloud.tencent.com/document/product/1721",
  iflytek: "https://xinghuo.xfyun.com/",
  "iflytek-astron": "https://xinghuo.xfyun.com/",
  "iflytek-astron-token-plan": "https://xinghuo.xfyun.com/",
  magpie: "http://127.0.0.1:3425",
  openrouter: "https://openrouter.ai/docs/quickstart",
  mimo: "https://platform.xiaomimimo.com/",
  minimax: "https://platform.minimaxi.com/",
  volces: "https://www.volcengine.com/docs/82379/1399008",
  "iflytek-astron-token-plan": "https://www.xfyun.cn/doc/spark/TokenPlan.html",
  opencode: "https://opencode.ai/docs/zh-cn/zen/",
  "opencode-zen-openai": "https://opencode.ai/docs/zh-cn/zen/",
  "opencode-zen-anthropic": "https://opencode.ai/docs/zh-cn/zen/",
  "opencode-zen-compatible": "https://opencode.ai/docs/zh-cn/zen/",
  "opencode-go-openai": "https://opencode.ai/docs/zh-cn/go/",
  "opencode-go-anthropic": "https://opencode.ai/docs/zh-cn/go/",
  "opencode-go-compatible": "https://opencode.ai/docs/zh-cn/go/",
};

const OPENCODE_ZEN_DOCS = "https://opencode.ai/docs/zh-cn/zen/";
const OPENCODE_GO_DOCS = "https://opencode.ai/docs/zh-cn/go/";

function normalizeProviderDocsKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[()]/g, "")
    .replace(/[\s·]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function opencodeDocsFallback(normalized: string): string | undefined {
  if (!normalized.startsWith("opencode")) return undefined;
  if (normalized.includes("-go-")) return OPENCODE_GO_DOCS;
  return OPENCODE_ZEN_DOCS;
}

export function getProviderDocs(providerId: string): string | undefined {
  const direct = PROVIDER_DOCS[providerId];
  if (direct) return direct;

  const normalized = normalizeProviderDocsKey(providerId);
  if (normalized !== providerId) {
    const fromNormalized = PROVIDER_DOCS[normalized];
    if (fromNormalized) return fromNormalized;
  }

  return opencodeDocsFallback(normalized);
}

/**
 * Get provider name from i18n, falling back to the API-returned name.
 */
export function getProviderName(
  providerId: string,
  fallbackName: string,
  t: (key: string) => string,
): string {
  const key = `providers.${providerId}`;
  const translated = t(key);
  return translated === key ? fallbackName : translated;
}
