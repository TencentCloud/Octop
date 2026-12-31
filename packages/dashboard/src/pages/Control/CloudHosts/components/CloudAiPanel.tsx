import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Dropdown, Input, Spin, Typography, cn } from "@octop/ui";
import { History, Plus, Send, Server, Square, Wrench } from "lucide-react";

import AssistantFrame, {
  readAssistantPlacement,
  type AssistantPlacement,
} from "@/components/AssistantFrame/AssistantFrame";

import { extractAskQuestions, isAskHitl } from "@/api/types/hitl";
import LazyMarkdown from "@/components/Markdown/LazyMarkdown";
import { useAgent } from "@/context/AgentContext";
import { useAgentThreadChat } from "@/hooks/useAgentThreadChat";
import { findCvmOpsAgent } from "@/hooks/useCvmOpsExpert";
import AskQuestionCard from "@/components/hitl/AskQuestionCard";
import HitlApprovalCard from "@/components/hitl/HitlApprovalCard";

import {
  AI_MSG_CLASS,
  QUICK_ASKS,
  ToolStepGroup,
  formatElapsed,
  groupTurns,
  splitUserContext,
  stateLabel,
  textOf,
  threadLabel,
  type InstanceBrief,
  type ToolStepSlice,
} from "./cloudAiTranscript";
import {
  EXPERT_ERROR_CLASS,
  HitlSlice,
  STATE_TAG_CLASS,
  TOOL_STEP_CLASS,
  toolStepLabel,
  toolStepPreview,
} from "./cloudAiTranscript";
export type { InstanceBrief };

const CLOUD_ASSISTANT_PLACEMENT = "octop:cloud-ai-placement-v2";

export default function CloudAiPanel({
  instance,
  onClose,
  preferredAgentId = null,
  expertError = null,
  hidden = false,
}: {
  instance: InstanceBrief | null;
  onClose: () => void;
  /** 页面级已就绪的运维专家 id（由 useCvmOpsExpert 提供）。 */
  preferredAgentId?: string | null;
  /** 页面级正在创建专家，用于面板占位提示。 */
  expertEnsuring?: boolean;
  /** 专家初始化失败原因，展示在面板顶部。 */
  expertError?: string | null;
  /** 工作台切到其他页签时收起窗口，不卸载这段会话。 */
  hidden?: boolean;
}) {
  const { agents } = useAgent((state) => ({ agents: state.agents }));
  const [agentId, setAgentId] = useState<string | null>(
    () => preferredAgentId ?? findCvmOpsAgent(agents)?.agent_id ?? null,
  );
  const {
    threadId,
    messages,
    isStreaming,
    send,
    cancelStream,
    historyHasMore,
    loadMoreHistory,
    booting,
    bootError,
    creatingThread,
    createThreadError,
    threads,
    startNewThread,
    selectThread,
    reload,
    resolveHitl,
  } = useAgentThreadChat(agentId, {
    hitlMode: "ask",
    pinKey: "octop:cloud-ai-thread",
  });

  // 页面级专家创建是异步的，就绪后同步进面板
  useEffect(() => {
    if (preferredAgentId) setAgentId(preferredAgentId);
  }, [preferredAgentId]);
  const [draft, setDraft] = useState("");
  // 只有「最后一条消息」上的待处理审批才应该锁住输入框：
  // 历史里早已失效的 pending 记录不该把整段会话永久卡死；
  // 没有 pending_id 的卡片服务端已经无法恢复，继续禁用输入等于死锁。
  const pendingPause = useMemo(() => {
    const last = messages[messages.length - 1] as
      | { hitlData?: HitlSlice }
      | undefined;
    const hitl = last?.hitlData;
    if (!hitl || (hitl.status ?? "pending") !== "pending") return false;
    if (hitl.pending_id) return true;
    // 提问类卡片即使没有 pending_id 也仍是「等人回答」，其余情况放行
    return isAskHitl(hitl.action_requests ?? []);
  }, [messages]);
  // 流式期间显示已用时：长工具链一轮要几分钟，没有计时会让人以为卡死
  const [elapsed, setElapsed] = useState(0);
  const turnStartedAt = useRef<number | null>(null);
  useEffect(() => {
    if (!isStreaming) {
      turnStartedAt.current = null;
      setElapsed(0);
      return;
    }
    turnStartedAt.current = turnStartedAt.current ?? Date.now();
    const tick = () => {
      const started = turnStartedAt.current;
      if (started != null)
        setElapsed(Math.floor((Date.now() - started) / 1000));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [isStreaming]);
  // 历史下拉只列出真正有消息的会话：空壳会话点进去就是一片空白
  const historyThreads = useMemo(
    () => threads.filter((thread) => thread.has_messages !== false),
    [threads],
  );
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages]);

  /**
   * 历史默认只取最近一页（25 条）。一轮运维常常调十几次工具，工具消息就能
   * 把一页占满，用户往上滑也看不到自己的提问。这里在打开会话时向前翻页，
   * 直到窗口顶部落在一条 user 消息（= 本轮起点）或没有更多历史。
   */
  const alignAttempts = useRef(0);
  useEffect(() => {
    alignAttempts.current = 0;
  }, [threadId]);

  useEffect(() => {
    if (booting || isStreaming || !messages.length) return;
    if (!historyHasMore) return;
    if (alignAttempts.current >= 8) return;
    const first = messages[0] as { role?: string } | undefined;
    if ((first?.role ?? "") === "user") return;
    alignAttempts.current += 1;
    void loadMoreHistory();
  }, [messages, booting, isStreaming, historyHasMore, loadMoreHistory]);

  const contextLine = useMemo(() => {
    if (!instance) return "";
    return [
      "[当前云服务器]",
      `名称: ${instance.name}`,
      `实例ID: ${instance.instance_id}`,
      `地域: ${instance.region}/${instance.zone}`,
      `状态: ${instance.state}`,
      `规格: ${instance.cpu} 核 / ${instance.memory_gb} GB`,
      `系统: ${instance.os_name}`,
      `公网IP: ${instance.public_ips[0] ?? "-"}`,
    ].join("\n");
  }, [instance]);

  const waitingForThread = booting || creatingThread || !threadId;
  const submit = () => {
    const text = draft.trim();
    if (!text || isStreaming || waitingForThread) return;
    if (send(contextLine ? `${contextLine}\n\n${text}` : text)) setDraft("");
  };

  const ask = (prompt: string) => {
    if (isStreaming || pendingPause || waitingForThread) return;
    send(contextLine ? `${contextLine}\n\n${prompt}` : prompt);
  };

  const [placement, setPlacement] = useState<AssistantPlacement>(() =>
    readAssistantPlacement(CLOUD_ASSISTANT_PLACEMENT, "right"),
  );

  return (
    <AssistantFrame
      placement={placement}
      onPlacementChange={setPlacement}
      placementKey={CLOUD_ASSISTANT_PLACEMENT}
      storageKey="octop:cloud-ai"
      dock="inline"
      defaultDockWidth={400}
      hidden={hidden}
      title="腾讯云运维专家"
      bodyClassName="box-border gap-2.5 px-4 pt-3 pb-4"
      onClose={onClose}
      headerExtra={
        <>
          <Button
            size="small"
            type="text"
            title="新建对话"
            aria-label="新建对话"
            icon={<Plus size={14} />}
            disabled={!agentId || booting || creatingThread}
            onClick={() => void startNewThread()}
          />
          <Dropdown
            disabled={creatingThread}
            trigger={["click"]}
            menu={{
              items: historyThreads.length
                ? historyThreads.slice(0, 20).map((thread) => ({
                    key: thread.thread_id,
                    label: threadLabel(thread),
                  }))
                : [{ key: "__empty", label: "暂无历史对话", disabled: true }],
              onClick: ({ key }) => {
                if (key !== "__empty") void selectThread(key);
              },
            }}
          >
            <Button
              size="small"
              type="text"
              title="历史对话"
              aria-label="历史对话"
              icon={<History size={14} />}
              disabled={!agentId || creatingThread}
            />
          </Dropdown>
        </>
      }
    >
      {expertError ? (
        <div className={EXPERT_ERROR_CLASS} role="alert">
          <span className="font-semibold text-[#df5665]">运维专家未就绪</span>
          <span className="opacity-72">{expertError}</span>
        </div>
      ) : null}

      {/* 启动/加载失败以前是静默的：面板会停在一个空会话上，只能看到「没有历史」 */}
      {bootError || createThreadError ? (
        <div className={EXPERT_ERROR_CLASS} role="alert">
          <span className="font-semibold text-[#df5665]">
            {createThreadError ? "创建会话失败" : "会话加载失败"}
          </span>
          <span className="opacity-72">{createThreadError ?? bootError}</span>
          <Button
            size="small"
            type="link"
            onClick={createThreadError ? () => void startNewThread() : reload}
          >
            重试
          </Button>
        </div>
      ) : null}

      <div className="flex-none rounded-[10px] bg-muted px-2.5 pt-2.25 pb-2.5">
        {instance ? (
          <>
            <div className="mb-1.25 text-[10px] font-semibold tracking-[0.06em] opacity-45">
              已关联当前实例
            </div>
            <div className="flex items-start gap-2 rounded-[8px] border border-border bg-background px-2.5 py-2">
              <span
                className={
                  instance.state === "RUNNING"
                    ? "mt-1.5 h-1.5 w-1.5 flex-none rounded-full bg-[#34c759] shadow-[0_0_0_3px_rgba(52,199,89,0.13)]"
                    : "mt-1.5 h-1.5 w-1.5 flex-none rounded-full bg-[#b9c2cc]"
                }
              />
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="min-w-0 truncate text-xs font-semibold"
                    title={instance.name}
                  >
                    {instance.name}
                  </span>
                  <span
                    className={STATE_TAG_CLASS}
                    data-on={instance.state === "RUNNING" ? "1" : "0"}
                  >
                    {stateLabel(instance.state)}
                  </span>
                  <span className="ml-auto flex-none [font-family:var(--sc-mono)] text-[10px] opacity-45">
                    {instance.cpu}C · {instance.memory_gb}G
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-0 truncate text-[11px] opacity-55">
                  <span className="[font-family:var(--sc-mono)]">
                    {instance.instance_id}
                  </span>
                  <span className="mx-1 my-0">·</span>
                  <span>
                    {instance.region} / {instance.zone}
                  </span>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="text-xs leading-normal break-all opacity-75">
            在左侧选择一台实例，提问时会自动带上它的信息。
          </div>
        )}
      </div>

      <div
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-0.5"
        ref={listRef}
      >
        {booting || creatingThread ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
            <Spin size="small" />
            <span>{creatingThread ? "正在创建会话…" : "正在载入会话…"}</span>
          </div>
        ) : messages.length ? (
          groupTurns(messages).map((item) => {
            if (item.kind === "tools") {
              return (
                <ToolStepGroup
                  key={item.key}
                  steps={item.steps}
                  live={isStreaming && item.live}
                />
              );
            }
            if (item.kind === "text") {
              return (
                <div key={`text-${item.index}`} className={AI_MSG_CLASS}>
                  <LazyMarkdown
                    content={item.content}
                    isStreaming={
                      isStreaming && item.index === messages.length - 1
                    }
                  />
                </div>
              );
            }
            const { message, index } = item;
            const row = message as {
              role?: string;
              hitlData?: HitlSlice;
              toolData?: ToolStepSlice;
            };
            const role = row.role ?? "assistant";
            const text = textOf(message);

            // 工具调用步骤：运维一轮里往往十几次调用，只渲染文本会让界面
            // 静默几分钟，看起来就像卡死。这里把每一步显式打出来。
            if (row.toolData) {
              const label = toolStepLabel(row.toolData);
              const preview = toolStepPreview(row.toolData);
              const failed =
                Boolean(row.toolData.errorCode) ||
                (row.toolData.returnCode != null &&
                  row.toolData.returnCode !== 0);
              const step = (
                <div
                  className={cn(
                    TOOL_STEP_CLASS,
                    failed &&
                      "bg-[color-mix(in_srgb,#df5665_8%,transparent)] text-[#df5665]",
                  )}
                  title={row.toolData.output?.slice(0, 2000)}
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
                    <span className="min-w-0 flex-1 truncate [font-family:var(--font-mono, ui-monospace, monospace)] text-[10.5px] opacity-70">
                      {preview}
                    </span>
                  ) : null}
                </div>
              );
              // 纯工具消息只显示一行进度；带正文的助手消息保留正文
              if (!text || role === "tool") {
                return <div key={`tool-${index}`}>{step}</div>;
              }
              return (
                <div key={`tool-${index}`} className={AI_MSG_CLASS}>
                  {step}
                  <LazyMarkdown
                    content={text}
                    isStreaming={isStreaming && index === messages.length - 1}
                  />
                </div>
              );
            }

            // 工具执行前的审批 / 待回答的提问，直接渲染成卡片而不是文本
            if (row.hitlData) {
              const actions = row.hitlData.action_requests ?? [];
              const hitlStatus = row.hitlData.status ?? "pending";

              if (isAskHitl(actions)) {
                const questions = extractAskQuestions(actions);
                const pendingId = row.hitlData.pending_id;
                // pending 时渲染成可交互的选项卡（选项 / 确认并提交 / 关闭），
                // 提交后走 respond 决策让专家继续，不再把卡片藏起来。
                const canAnswer =
                  hitlStatus === "pending" && Boolean(pendingId);
                return (
                  <div key={`hitl-${index}`} className={AI_MSG_CLASS}>
                    <AskQuestionCard
                      questions={questions}
                      status={hitlStatus}
                      onSubmit={
                        canAnswer
                          ? (answer) =>
                              resolveHitl(
                                [{ type: "respond", message: answer }],
                                pendingId,
                              )
                          : undefined
                      }
                      onDismiss={
                        canAnswer
                          ? () =>
                              resolveHitl(
                                [
                                  {
                                    type: "respond",
                                    message:
                                      "用户关闭了提问，请按已有信息继续，不要再追问。",
                                  },
                                ],
                                pendingId,
                              )
                          : undefined
                      }
                    />
                  </div>
                );
              }

              return (
                <div key={`hitl-${index}`} className={AI_MSG_CLASS}>
                  <HitlApprovalCard
                    actions={actions}
                    status={hitlStatus}
                    pendingId={row.hitlData.pending_id}
                    onDecision={(decisions, _policy, pendingId) =>
                      resolveHitl(decisions, pendingId)
                    }
                  />
                </div>
              );
            }

            if (!text) return null;
            if (role === "user") {
              const { ctx, body } = splitUserContext(text);
              return (
                <div
                  key={`${role}-${index}`}
                  className="max-w-[92%] self-end rounded-[10px] bg-accent px-2.75 py-2.25 text-xs leading-[1.65] wrap-break-word whitespace-pre-wrap"
                >
                  {ctx ? (
                    <div className="mb-1.5 flex flex-col gap-px rounded-[6px] border-l-[3px] border-border bg-[rgba(0,0,0,0.035)] px-2 py-1.5">
                      <div className="flex min-w-0 items-center gap-1.25 text-[11px] font-semibold opacity-80">
                        <Server size={11} aria-hidden />
                        <span className="truncate">{ctx.name}</span>
                        {ctx.state ? (
                          <span
                            className={STATE_TAG_CLASS}
                            data-on={ctx.state === "RUNNING" ? "1" : "0"}
                          >
                            {stateLabel(ctx.state)}
                          </span>
                        ) : null}
                      </div>
                      <div className="[font-family:var(--sc-mono)] text-[10.5px] leading-normal break-all opacity-50">
                        {[
                          ctx.id,
                          [ctx.region, ctx.zone].filter(Boolean).join("/"),
                          ctx.spec,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </div>
                  ) : null}
                  {body ? <span className="block">{body}</span> : null}
                </div>
              );
            }
            return (
              <div key={`${role}-${index}`} className={AI_MSG_CLASS}>
                <LazyMarkdown
                  content={text}
                  isStreaming={isStreaming && index === messages.length - 1}
                />
              </div>
            );
          })
        ) : (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            可以问我：这台机器负载是否正常？最近有没有异常？要不要重启？
          </Typography.Text>
        )}
        {isStreaming ? (
          <div className="flex flex-none items-center gap-1.5 px-0.5 py-1 text-[11px] text-muted-foreground">
            <Spin size="small" />
            <span>
              {elapsed >= 20
                ? `执行中，已用时 ${formatElapsed(elapsed)} · 可点“停止”中断`
                : `正在执行… ${formatElapsed(elapsed)}`}
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-none flex-col gap-1.5 border-t border-border pt-2.5">
        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-label="快捷询问"
        >
          {QUICK_ASKS.map((item) => (
            <button
              key={item.label}
              type="button"
              className="h-6.5 cursor-pointer rounded-full border border-border bg-background px-2.5 py-0 text-xs leading-6 whitespace-nowrap text-muted-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:enabled:border-[#0052d9] hover:enabled:text-[#0052d9] disabled:cursor-not-allowed disabled:opacity-45"
              disabled={isStreaming || pendingPause || waitingForThread}
              onClick={() => ask(item.prompt)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <Input.TextArea
          autoSize={{ minRows: 2, maxRows: 5 }}
          value={draft}
          disabled={pendingPause}
          placeholder={
            pendingPause
              ? "请先处理上面的提问或审批，再继续对话"
              : instance
                ? `询问关于 ${instance.name} 的问题…`
                : "询问云服务器相关问题…"
          }
          onChange={(event) => setDraft(event.target.value)}
          onPressEnter={(event) => {
            if (!event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] opacity-50">
            {pendingPause ? "等待你在上方做出选择 · " : ""}Enter 发送 /
            Shift+Enter 换行
          </span>
          {isStreaming ? (
            <Button
              size="small"
              danger
              icon={<Square size={13} />}
              onClick={() => cancelStream()}
            >
              停止
            </Button>
          ) : pendingPause ? (
            // 等待审批时输入框是禁用的，这里必须留一个出口：
            // 审批卡片失联（换标签页 / 刷新）时用户否则只能干等。
            <Button
              size="small"
              onClick={() => {
                cancelStream();
                setDraft("");
              }}
            >
              取消本轮
            </Button>
          ) : (
            <Button
              size="small"
              type="primary"
              icon={<Send size={13} />}
              disabled={!draft.trim() || waitingForThread}
              onClick={submit}
            >
              发送
            </Button>
          )}
        </div>
      </div>
    </AssistantFrame>
  );
}
