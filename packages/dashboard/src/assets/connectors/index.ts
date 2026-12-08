import tencentArdot from "./tencent-ardot.png";
import baiduMap from "./baidu-map.png";
import caldav from "./caldav.png";
import cnb from "./cnb.svg";
import ctripWendao from "./ctrip-wendao.png";
import didi from "./didi.svg";
import dingtalkCli from "./dingtalk-cli.png";
import dida365 from "./dida365.png";
import dify from "./dify.svg";
import eastmoneyMxds from "./eastmoney-mxds.svg";
import agentlyCli from "./agently-cli.png";
import feishuCli from "./feishu-cli.png";
import fliggy from "./fliggy.png";
import github from "./github.svg";
import gitea from "./gitea.svg";
import kdocs from "./kdocs.svg";
import meituanTravel from "./meituan-travel.png";
import notion from "./notion.png";
import obsidianCli from "./obsidian-cli.svg";
import openComputerUse from "./open-computer-use.png";
import openalex from "./openalex.svg";
import qcc from "./qcc.png";
import ragflow from "./ragflow.svg";
import qqMail from "./qq-mail.png";
import qqMusic from "./qq-music.png";
import tencentDocs from "./tencent-docs.png";
import tencentIma from "./tencent-ima.png";
import tencentMeeting from "./tencent-meeting.png";
import tencentNews from "./tencent-news.png";
import tencentLexiang from "./tencent-lexiang.png";
import tencentWeiyun from "./tencent-weiyun.png";
import wechatReading from "./wechat-reading.png";
import wecomCli from "./wecom-cli.png";
import weknora from "./weknora.svg";
import wpsKnowledgebase from "./wps-knowledgebase.svg";
import youdaoNote from "./youdao-note.png";
import yuandian from "./yuandian.png";
import yuqueMcp from "./yuque-mcp.png";

export const CONNECTOR_LOGOS: Record<string, string> = {
  "tencent-ardot": tencentArdot,
  "tencent-docs": tencentDocs,
  "baidu-map": baiduMap,
  "qq-mail": qqMail,
  caldav,
  "qq-music": qqMusic,
  fliggy,
  "ctrip-wendao": ctripWendao,
  didi,
  github,
  gitea,
  cnb,
  "meituan-travel": meituanTravel,
  yuandian,
  "tencent-ima": tencentIma,
  "agently-cli": agentlyCli,
  "feishu-cli": feishuCli,
  "wecom-cli": wecomCli,
  "dingtalk-cli": dingtalkCli,
  "tencent-lexiang": tencentLexiang,
  "tencent-meeting": tencentMeeting,
  notion,
  "obsidian-cli": obsidianCli,
  "open-computer-use": openComputerUse,
  openalex,
  qcc,
  ragflow,
  dida365: dida365,
  dify,
  "tencent-news": tencentNews,
  "wechat-reading": wechatReading,
  "youdao-note": youdaoNote,
  "tencent-weiyun": tencentWeiyun,
  weknora,
  "wps-knowledgebase": wpsKnowledgebase,
  "yuque-mcp": yuqueMcp,
  kdocs,
  "eastmoney-mxds": eastmoneyMxds,
};

export function getConnectorLogo(kind: string): string | undefined {
  if (!kind) return undefined;
  const direct = CONNECTOR_LOGOS[kind];
  if (direct) return direct;
  // Tolerate minor kind drift between a connector instance and the catalog
  // (e.g. a dev-era "baidu_map" persisted on an instance vs the finalized
  // "baidu-map" used as the logo key). Without this, the chat connector
  // picker (which renders instance.kind) falls back to a placeholder while
  // the catalog grid (entry.kind) still shows the logo.
  const normalized = kind.toLowerCase().replace(/[_\s]+/g, "-");
  if (normalized !== kind) {
    const fallback = CONNECTOR_LOGOS[normalized];
    if (fallback) return fallback;
  }
  return undefined;
}
