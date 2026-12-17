import { useEffect, useRef, useState } from "react";
import { ChevronRight, Wrench } from "lucide-react";

import type { HitlActionRequest } from "../../../../api/types/hitl";
import { cn } from "@octop/ui";

export const AI_MSG_CLASS =
  "max-w-full self-stretch bg-transparent px-0.5 py-0 text-xs leading-[1.65] wrap-break-word [&_ol]:mt-0 [&_ol]:mb-2 [&_ol]:pl-4.5 [&_p]:mt-0 [&_p]:mb-2 [&_p:last-child]:mb-0 [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_ul]:mt-0 [&_ul]:mb-2 [&_ul]:pl-4.5";
export const EXPERT_ERROR_CLASS =
  "flex flex-none flex-col gap-0.5 rounded-[8px] border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs leading-[1.45] text-destructive-foreground";
export const STATE_TAG_CLASS =
  "flex-none rounded-full px-1.5 py-0 text-[10px] leading-3.75 whitespace-nowrap data-[on='0']:bg-muted data-[on='0']:text-muted-foreground data-[on='1']:bg-success/15 data-[on='1']:text-success-foreground";
export const TOOL_STEP_CLASS =
  "flex flex-none items-baseline gap-1.5 rounded-[6px] bg-muted px-2 py-1 text-[11px] leading-normal text-muted-foreground group-[.tool-group-body]:rounded-[4px] group-[.tool-group-body]:bg-transparent group-[.tool-group-body]:px-1 group-[.tool-group-body]:py-0.5 group-[.tool-group-body]:hover:bg-muted [&>svg]:flex-none [&>svg]:self-center [&>svg]:opacity-55";

/** 对话里出现的工具审批 / 提问消息片段。 */
export type HitlSlice = {
  action_requests?: HitlActionRequest[];
  status?: "pending" | "approved" | "rejected";
  pending_id?: string;
};

/** 输入框上方的快捷气泡。文案要短，窄浮窗里一行放得下。 */
export const QUICK_ASKS = [
  {
    label: "诊断报告",
    prompt:
      "请对当前实例出具云服务器诊断报告。先取云监控，需要定位挂载点或进程时再用 TAT。按诊断报告格式输出，并生成可归档的 HTML。未采集的数字不要编造。",
  },
  {
    label: "健康巡检",
    prompt:
      "请对当前实例做一次健康巡检。先取云监控，需要操作系统证据时用 TAT 下发一次巡检采集。按正常、关注、异常分级，只展开需要处理的项。",
  },
  {
    label: "根因诊断",
    prompt:
      "请对当前实例做根因诊断。先看云监控的变化时刻，解释不了再经 TAT 采集操作系统证据。给出结论、依据和已排除项。未采集的数字不要编造。",
  },
  {
    label: "修复方案",
    prompt:
      "请根据当前实例的异常给出修复方案。先定位根因，再给出动作、影响面、回滚方式和验证命令。中、高风险操作先等我确认，不要直接执行。",
  },
] as const;

export type InstanceBrief = {
  name: string;
  instance_id: string;
  region: string;
  zone: string;
  state: string;
  os_name: string;
  cpu: number;
  memory_gb: number;
  public_ips: string[];
  private_ips: string[];
};

/** 云服务器实例状态 → 中文标签；未知状态原样返回。 */
export const STATE_LABEL: Record<string, string> = {
  RUNNING: "运行中",
  STOPPED: "已停止",
  STARTING: "启动中",
  STOPPING: "关机中",
  REBOOTING: "重启中",
  PENDING: "创建中",
  TERMINATED: "已销毁",
};

export function stateLabel(state: string): string {
  return STATE_LABEL[state] ?? state;
}

export type ParsedUserContext = {
  name?: string;
  id?: string;
  region?: string;
  zone?: string;
  state?: string;
  spec?: string;
};

/**
 * 用户消息里带着一段上下文头（`[当前云服务器]` + 名称/实例ID/地域...）。
 * 直接铺在气泡里是一大坨竖线文本，这里把它拆出来单独渲染成引用卡。
 * 同时兼容旧数据（`名称: x | 实例ID: y`）和新格式（每行一个字段）。
 */
export function splitUserContext(raw: string): {
  ctx: ParsedUserContext | null;
  body: string;
} {
  if (!raw.startsWith("[当前云服务器]")) return { ctx: null, body: raw };

  const sep = raw.indexOf("\n\n");
  const head = sep === -1 ? raw : raw.slice(0, sep);
  const body = sep === -1 ? "" : raw.slice(sep + 2).trim();

  const fields: Record<string, string> = {};
  head
    .replace("[当前云服务器]", "")
    .split(/[|\n]/)
    .forEach((segment) => {
      const matched = segment.trim().match(/^([^:：]{1,8})[:：]\s*(.+)$/);
      if (matched) fields[matched[1].trim()] = matched[2].trim();
    });

  const regionPair = (fields["地域"] ?? "").split("/");
  const ctx: ParsedUserContext = {
    name: fields["名称"],
    id: fields["实例ID"],
    region: regionPair[0]?.trim() || undefined,
    zone: regionPair[1]?.trim() || undefined,
    state: fields["状态"],
    spec: fields["规格"],
  };
  if (!ctx.name && !ctx.id) return { ctx: null, body: raw };
  return { ctx, body };
}

/**
 * 云服务器会话的标题是首条消息全文（形如 `[当前云服务器] | 名称: xxx | 实例ID: ...`），
 * 直接放进历史下拉会挤成一行乱码。这里只取实例名。
 */
export function threadLabel(thread: { title?: string | null }): string {
  const raw = (thread.title || "").trim();
  if (!raw) return "未命名对话";
  const named = raw.match(/名称[:：]\s*([^|\n]+)/);
  if (named?.[1]) {
    const name = named[1].trim();
    return name.length > 26 ? `${name.slice(0, 26)}…` : name;
  }
  const firstLine = raw.split("\n").find((line) => line.trim()) ?? raw;
  return firstLine.length > 30 ? `${firstLine.slice(0, 30)}…` : firstLine;
}

/** Tool step carried on an assistant/tool message (subset of ToolCallData). */
export type ToolStepSlice = {
  name?: string;
  displayName?: string;
  output?: string;
  errorCode?: string;
  returnCode?: number;
};

export function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return mins > 0
    ? `${mins} 分 ${String(secs).padStart(2, "0")} 秒`
    : `${secs} 秒`;
}

export function toolStepLabel(tool: ToolStepSlice): string {
  const raw = (tool.displayName || tool.name || "工具").trim();
  return raw.length > 28 ? `${raw.slice(0, 28)}…` : raw;
}

export function toolStepPreview(tool: ToolStepSlice): string {
  const failed =
    Boolean(tool.errorCode) ||
    (tool.returnCode != null && tool.returnCode !== 0);
  const body = (tool.errorCode || tool.output || "").split("\n")[0].trim();
  const text = body.length > 72 ? `${body.slice(0, 72)}…` : body;
  if (failed) return text ? `失败 · ${text}` : "失败";
  return text;
}

export function textOf(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) {
          return String((part as { text?: unknown }).text ?? "");
        }
        return "";
      })
      .join("");
  }
  return "";
}

/** 渲染项：单条消息 / 纯文本块 / 一轮内的工具组。 */
export type TurnItem =
  | { kind: "single"; message: unknown; index: number }
  | { kind: "text"; content: string; index: number }
  | { kind: "tools"; key: string; steps: ToolStepSlice[]; live: boolean };

/**
 * 按「一轮提问」聚合工具调用：同一轮里的所有工具步骤收进同一个折叠组。
 *
 * 之前按"连续工具消息"分组，一条 thinking / 空消息就把组劈成两半，结果一屏
 * 都是「已调用 2 次工具」的碎片。现在以 user 消息为界，一轮只留一个组。
 */
export function groupTurns(messages: unknown[]): TurnItem[] {
  const items: TurnItem[] = [];
  const lastIndex = messages.length - 1;
  let group: {
    kind: "tools";
    key: string;
    steps: ToolStepSlice[];
    live: boolean;
  } | null = null;

  messages.forEach((message, index) => {
    const row = message as { role?: string; toolData?: ToolStepSlice };
    const text = textOf(message);

    if ((row.role ?? "") === "user") {
      group = null;
      items.push({ kind: "single", message, index });
      return;
    }

    // 审批卡片的 content 是空的，只带 hitlData。按正文过滤会把它整条丢掉，
    // 主对话能看到批准，工作台这边却像没发生过。
    if ((message as { hitlData?: unknown }).hitlData) {
      group = null;
      items.push({ kind: "single", message, index });
      return;
    }

    if (row.toolData) {
      if (!group) {
        group = {
          kind: "tools",
          key: `tools-${index}`,
          steps: [],
          live: false,
        };
        items.push(group);
      }
      group.steps.push(row.toolData);
      group.live = index === lastIndex;
      // 工具消息里夹带的正文单独渲染，不重复画步骤行
      if (text && row.role !== "tool") {
        items.push({ kind: "text", content: text, index });
      }
      return;
    }

    if (text) items.push({ kind: "single", message, index });
  });

  return items;
}

export function stepFailed(step: ToolStepSlice): boolean {
  return (
    Boolean(step.errorCode) ||
    (step.returnCode != null && step.returnCode !== 0)
  );
}

export function ToolStepRow({ step }: { step: ToolStepSlice }) {
  const label = toolStepLabel(step);
  const preview = toolStepPreview(step);
  const failed = stepFailed(step);
  return (
    <div
      className={cn(
        TOOL_STEP_CLASS,
        failed &&
          "bg-[color-mix(in_srgb,#df5665_8%,transparent)] text-[#df5665]",
      )}
      title={step.output?.slice(0, 2000)}
    >
      <Wrench size={11} aria-hidden />
      <span
        className={cn(
          "max-w-[52%] flex-initial truncate font-semibold text-muted-foreground",
          failed && "text-[#df5665]",
        )}
      >
        {label}
      </span>
      {preview ? (
        <>
          <span className="flex-none opacity-35">·</span>
          <span className="min-w-0 flex-1 truncate [font-family:var(--font-mono, ui-monospace, monospace)] text-[10.5px] opacity-70">
            {preview}
          </span>
        </>
      ) : null}
    </div>
  );
}

/**
 * 一轮里的工具调用折叠条。
 * 执行中自动展开跟随进度，跑完自动收起（用户手动点过之后不再干预）。
 */
export function ToolStepGroup({
  steps,
  live,
}: {
  steps: ToolStepSlice[];
  live: boolean;
}) {
  const [open, setOpen] = useState(live);
  const manual = useRef(false);

  useEffect(() => {
    if (!manual.current) setOpen(live);
  }, [live]);

  const failedCount = steps.filter(stepFailed).length;

  return (
    <div className="my-px flex flex-col gap-1">
      <button
        type="button"
        className="flex min-h-6 w-full cursor-pointer items-center gap-1.5 rounded-[7px] border border-border bg-muted px-2 py-1.25 text-left font-[inherit] text-[11px] text-muted-foreground transition-[background] duration-120 ease-in-out hover:bg-accent"
        onClick={() => {
          manual.current = true;
          setOpen((value) => !value);
        }}
        aria-expanded={open}
      >
        <Wrench size={11} aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          已调用 {steps.length} 次工具
          {failedCount ? ` · ${failedCount} 次失败` : ""}
        </span>
        <ChevronRight
          size={13}
          className={cn(
            "flex-none opacity-55 transition-transform duration-150 ease-in-out",
            open && "rotate-90",
          )}
        />
      </button>
      {open ? (
        <div className="tool-group-body group ml-1.75 flex flex-col gap-0.75 border-l border-border py-px pr-0 pl-0.5">
          {steps.map((step, index) => (
            <ToolStepRow key={`${step.name ?? "tool"}-${index}`} step={step} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
