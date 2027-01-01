import type { TFunction } from "i18next";
import { message as antMessage } from "@/utils/message";
import { browserApi } from "../api/modules/browser";
import { request } from "../api/request";
import * as chatStore from "../pages/Chat/hooks/chatStore";
import type { AssistantPlacement } from "./AssistantFrame/AssistantFrame";

export interface BrowserAiTabContext {
  id: number | string;
  url: string;
  title: string;
  active: boolean;
}

export interface BrowserAiPanelProps {
  tabs: BrowserAiTabContext[];
  currentUrl: string;
  profileId?: string | null;
  onClose: () => void;
  placement: AssistantPlacement;
  placementLocked?: boolean;
  onPlacementChange: (placement: AssistantPlacement) => void;
  /** 工作台切走时收起窗口，会话仍留在这个面板里。 */
  hidden?: boolean;
  /** Skill recording state from parent (RemoteBrowserPage) */
  browserRecording?: boolean;
  browserRecordingId?: string | null;
  browserLastRecordingId?: string | null;
  setBrowserRecording?: (v: boolean) => void;
  setBrowserRecordingId?: (v: string | null) => void;
  setBrowserLastRecordingId?: (v: string | null) => void;
  /** Skill name (task objective) — used as the trigger keyword */
  skillName?: string;
  /** Callback in parent to persist the skill name when user sets it in chat */
  onSkillNameSet?: (name: string) => void;
  /** Whether a browser session is currently active */
  browserSessionActive?: boolean;
  /** Whether a browser session is currently being started */
  browserStarting?: boolean;
  /** Callback to start a browser session */
  onStartBrowser?: () => void;
}

export type RecordingPhase =
  | "idle"
  | "awaitObjective"
  | "awaitDescription"
  | "recording";

export const BROWSER_AI_AGENT_KEY = "octop:remote-browser:ai-agent";

// Keywords that trigger "stop recording and generate skill"
export const END_KEYWORDS = ["结束", "end", "stop recording", "结束录制"];

// Keywords that trigger "confirm and apply skill"
export const CONFIRM_KEYWORDS = ["确认", "confirm", "ok", "确认应用", "apply"];

export function readBrowserAgentId(): string | null {
  try {
    return localStorage.getItem(BROWSER_AI_AGENT_KEY);
  } catch {
    return null;
  }
}

export function saveBrowserAgentId(id: string): void {
  try {
    localStorage.setItem(BROWSER_AI_AGENT_KEY, id);
  } catch {
    /* 忽略写入失败 */
  }
}

export function getBrowserAiPlaceholder({
  recordingPhase,
  browserRecording,
  pendingSkillContent,
  savedSkillNames,
  t,
}: {
  recordingPhase: RecordingPhase;
  browserRecording: boolean;
  pendingSkillContent: string | null;
  savedSkillNames: string[];
  t: TFunction;
}): string {
  if (recordingPhase === "awaitObjective") {
    return t(
      "remoteBrowser.ai.objectivePlaceholder",
      "请输入任务目标（将作为技能名称和触发关键词）",
    );
  }
  if (recordingPhase === "awaitDescription") {
    return t(
      "remoteBrowser.ai.descriptionPlaceholder",
      "请描述你想让AI在浏览器中执行的操作...",
    );
  }
  if (browserRecording) {
    return t(
      "remoteBrowser.ai.recordingPlaceholder",
      '录制进行中...输入"结束"停止录制',
    );
  }
  if (pendingSkillContent) {
    return t(
      "remoteBrowser.ai.confirmPlaceholder",
      '输入"确认"应用技能，或继续对话',
    );
  }
  if (savedSkillNames.length > 0) {
    return t(
      "remoteBrowser.ai.placeholderWithSkills",
      "输入技能名触发回放，或继续对话",
    );
  }
  return t(
    "remoteBrowser.ai.inputPlaceholder",
    "问问当前网页或让 AI 继续操作浏览器...",
  );
}

export async function runEndRecordingWorkflow({
  browserRecordingId,
  skillName,
  pendingSkillName,
  setBrowserRecording,
  setBrowserRecordingId,
  setBrowserLastRecordingId,
  setPendingSkillContent,
  setPendingSkillName,
  setPendingSkillRecordingId,
  t,
}: {
  browserRecordingId: string | null;
  skillName: string;
  pendingSkillName: string | null;
  setBrowserRecording?: (v: boolean) => void;
  setBrowserRecordingId?: (v: string | null) => void;
  setBrowserLastRecordingId?: (v: string | null) => void;
  setPendingSkillContent: (v: string | null) => void;
  setPendingSkillName: (v: string | null) => void;
  setPendingSkillRecordingId: (v: string | null) => void;
  t: TFunction;
}): Promise<void> {
  try {
    const effectiveSkillName = skillName || pendingSkillName || "browser-skill";
    const data = await browserApi.stopAndGenerateSkill({
      recordingId: browserRecordingId,
      name: effectiveSkillName,
      generateSteps: true,
    });
    const recordingId = data.recordingId ?? browserRecordingId;
    if (setBrowserRecording) setBrowserRecording(false);
    if (setBrowserRecordingId) setBrowserRecordingId(null);
    if (recordingId && setBrowserLastRecordingId) {
      setBrowserLastRecordingId(recordingId);
    }

    if (data.skillContent) {
      setPendingSkillContent(data.skillContent);
      setPendingSkillName(effectiveSkillName);
      setPendingSkillRecordingId(recordingId ?? null);

      const previewLines = data.skillContent.split("\n").slice(0, 20);
      const previewText = previewLines.join("\n");
      const truncationNotice =
        data.skillContent.split("\n").length > 20
          ? t("skillRecord.previewTruncation", {
              lines: data.skillContent.split("\n").length,
            })
          : "";
      chatStore.appendPushMessage(
        t("remoteBrowser.ai.previewMessage", {
          steps: data.steps ?? 0,
          name: effectiveSkillName,
          preview: previewText,
          truncation: truncationNotice,
        }),
      );
    } else {
      chatStore.appendPushMessage(
        t("remoteBrowser.ai.previewNoScript", { steps: data.steps ?? 0 }),
      );
    }
    antMessage.success(
      t("skillRecord.recordingStopped", { steps: data.steps ?? 0 }),
    );
  } catch (err) {
    antMessage.error(
      err instanceof Error
        ? err.message
        : t("skillRecord.stopFailed", "停止录制失败"),
    );
  }
}

export async function runConfirmSkillWorkflow({
  pendingSkillContent,
  pendingSkillName,
  agentId,
  setPendingSkillContent,
  setPendingSkillName,
  setPendingSkillRecordingId,
  setSavedSkillNames,
  t,
}: {
  pendingSkillContent: string;
  pendingSkillName: string;
  agentId: string;
  setPendingSkillContent: (v: string | null) => void;
  setPendingSkillName: (v: string | null) => void;
  setPendingSkillRecordingId: (v: string | null) => void;
  setSavedSkillNames: (updater: (prev: string[]) => string[]) => void;
  t: TFunction;
}): Promise<void> {
  try {
    const result = await request<{
      slug: string;
      name: string;
      enabled: boolean;
    }>(`/agents/${agentId}/skills`, {
      method: "POST",
      body: JSON.stringify({
        name: pendingSkillName,
        content: pendingSkillContent,
      }),
    });
    const finalName = result.slug || result.name || pendingSkillName;
    setPendingSkillContent(null);
    setPendingSkillName(null);
    setPendingSkillRecordingId(null);
    setSavedSkillNames((prev) =>
      prev.includes(finalName) ? prev : [...prev, finalName],
    );
    chatStore.appendPushMessage(
      t("remoteBrowser.ai.skillAppliedMessage", { name: finalName }),
    );
    antMessage.success(t("skillRecord.skillApplied", { name: finalName }));
  } catch (err) {
    antMessage.error(
      err instanceof Error
        ? err.message
        : t("skillRecord.applyFailed", "应用技能失败"),
    );
  }
}

export async function runSkillReplayWorkflow({
  agentId,
  skillKeyword,
  browserLastRecordingId,
  profileId,
  t,
}: {
  agentId: string | null;
  skillKeyword: string;
  browserLastRecordingId: string | null;
  profileId?: string | null;
  t: TFunction;
}): Promise<void> {
  try {
    const skillDetail = await request<{ body: string; raw: string }>(
      `/agents/${agentId}/skills/${encodeURIComponent(skillKeyword)}`,
    );
    const rawContent = skillDetail.raw || skillDetail.body || "";
    const recordingIdMatch = rawContent.match(
      /recording[_\s-]*id[:\s]*`?([a-zA-Z0-9_-]+)`?/i,
    );
    const recordingId = recordingIdMatch?.[1] ?? browserLastRecordingId;
    if (!recordingId) {
      chatStore.appendPushMessage(
        t("remoteBrowser.ai.noRecordingFound", { name: skillKeyword }),
      );
      antMessage.error(
        t("remoteBrowser.ai.recordingNotFound", "找不到录制记录"),
      );
      return;
    }
    const data = await browserApi.replayRecording({
      recordingId,
      profile: `${profileId || "default"}-replay`,
    });
    if (data.status === "passed") {
      antMessage.success(t("browser.recordReplay.replayPassed", "回放完成"));
      chatStore.appendPushMessage(
        t("remoteBrowser.ai.replayDone", { name: skillKeyword }),
      );
    } else {
      const globalError = data.error || "";
      const failedSteps = (data.steps || [])
        .filter((s) => s.status === "failed")
        .map((s) =>
          t("remoteBrowser.ai.stepLine", {
            id: s.id,
            kind: s.kind,
            error: s.error || t("remoteBrowser.ai.stepFailed", "执行失败"),
          }),
        );
      const detailMsg =
        globalError ||
        (failedSteps.length > 0 ? failedSteps.join("\n") : "") ||
        t("browser.recordReplay.replayFailed", "回放失败");
      antMessage.error(detailMsg);
      chatStore.appendPushMessage(
        t("remoteBrowser.ai.replayFailedDetail", {
          name: skillKeyword,
          detail: detailMsg,
        }),
      );
    }
  } catch (err) {
    const errText =
      err instanceof Error
        ? err.message
        : t("browser.recordReplay.replayFailed", "回放失败");
    antMessage.error(errText);
    const unknownText =
      err instanceof Error
        ? err.message
        : t("remoteBrowser.ai.unknownError", "未知错误");
    chatStore.appendPushMessage(
      t("remoteBrowser.ai.replayError", { error: unknownText }),
    );
  }
}

export async function runLastRecordingReplay({
  browserLastRecordingId,
  profileId,
  t,
}: {
  browserLastRecordingId: string;
  profileId?: string | null;
  t: TFunction;
}): Promise<void> {
  try {
    const data = await browserApi.replayRecording({
      recordingId: browserLastRecordingId,
      profile: `${profileId || "default"}-replay`,
    });
    if (data.status === "passed") {
      antMessage.success(t("browser.recordReplay.replayPassed", "回放完成"));
      chatStore.appendPushMessage(t("remoteBrowser.ai.replayComplete"));
    } else {
      antMessage.error(
        data.error || t("browser.recordReplay.replayFailed", "回放失败"),
      );
      chatStore.appendPushMessage(
        t("remoteBrowser.ai.replayFailedSimple", {
          error: data.error || t("remoteBrowser.ai.unknownError", "未知错误"),
        }),
      );
    }
  } catch (err) {
    antMessage.error(
      err instanceof Error
        ? err.message
        : t("browser.recordReplay.replayFailed", "回放失败"),
    );
  }
}
