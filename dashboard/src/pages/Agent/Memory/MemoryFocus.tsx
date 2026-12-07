import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button, Input, Spin } from "antd";
import {
  ChevronDown,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  memoryDashboardApi as api,
  type AtomItem,
  type EntityItem,
} from "../../../api/modules/memoryDashboard";
import { message } from "@/utils/antdMessage";
import CreateAtomModal from "./shared/createAtom";
import { useMemoryRequestGate } from "./shared/useMemoryRequestGate";
import { readMemoryTopics } from "./memoryTopicDirectory";
import AtomsList, { type MemoryTopic } from "./AtomsList";
import { AtomDetailDrawer } from "./MemoryTree";
import styles from "./MemoryFocus.module.less";
import ui from "./LibraryPage.module.less";

import { MEMORY_PAGE_SIZE as PAGE, useMemoryPage } from "./useMemoryPage";
import Pager from "./MemoryPager";
import MemoryAtlas from "./MemoryAtlas";
import { GraphViewSwitch, type TreeView } from "./GraphViewSwitch";
const types = ["Project", "User", "Person", "Task", "Decision", "Fact"];
const labels: Record<string, string> = {
  Project: "项目",
  User: "用户",
  Person: "人物",
  Task: "任务",
  Decision: "决定",
  Fact: "事实",
  Preference: "偏好",
  ConflictCandidate: "可能冲突",
  Tool: "工具",
  Concept: "概念",
};

function useCopy() {
  const { i18n } = useTranslation();
  const zh = i18n.language?.startsWith("zh");
  return {
    language: i18n.language,
    tr: (cn: string, en: string) => (zh ? cn : en),
    label: (name: string) => (zh ? labels[name] ?? name : name),
  };
}

function Status({ failed, retry }: { failed?: boolean; retry?: () => void }) {
  const { tr } = useCopy();
  if (failed)
    return (
      <div role="alert" className={styles.note}>
        {tr("记忆加载失败。", "Unable to load memories.")}{" "}
        <Button size="small" onClick={retry}>
          {tr("重试", "Retry")}
        </Button>
      </div>
    );
  return (
    <div className={styles.note} role="status">
      <Spin size="small" /> {tr("加载中…", "Loading…")}
    </div>
  );
}

function Topics({
  agentId,
  version,
  group,
  onChange,
}: {
  agentId: string;
  version: number;
  group: string;
  onChange: () => void;
}) {
  const [page, setPage] = useState(0);
  const { tr } = useCopy();
  const [open, setOpen] = useState<string | null>(null);
  const id = useId();
  const read = useCallback(
    (index: number) =>
      api.listEntities(agentId, {
        entity_type: group,
        limit: PAGE,
        offset: index * PAGE,
        order_by: "atom_count",
        order: "desc",
      }),
    [agentId, group],
  );
  const { data, failed, retry } = useMemoryPage(read, page, setPage, version);
  if (!data) return <Status failed={failed} retry={retry} />;
  const topicPager = (
    <Pager
      total={data.total}
      page={page}
      change={setPage}
      name={tr("主题分页", "Topic pages")}
    />
  );
  return (
    <>
      {data.items.length === 0 ? (
        <p className={styles.note}>
          {group
            ? tr("该类型暂无主题。", "No topics of this type.")
            : tr("暂无记忆主题。", "No memory topics yet.")}
        </p>
      ) : (
        <ul className={styles.topics}>
          {data.items.map((topic) => {
            const expanded = open === topic.id;
            const region = id + "-" + topic.id;
            return (
              <li key={topic.id} className={styles.topic}>
                <button
                  type="button"
                  className={styles.topicButton}
                  id={region + "-label"}
                  aria-expanded={expanded}
                  aria-controls={expanded ? region : undefined}
                  onClick={() => setOpen(expanded ? null : topic.id)}
                >
                  <span className={styles.name}>{topic.canonical_name}</span>
                  <small>
                    {topic.atom_count}
                    {tr(" 条记忆", " memories")}
                  </small>
                  <ChevronDown size={16} aria-hidden />
                </button>
                {expanded && (
                  <div
                    role="group"
                    id={region}
                    aria-labelledby={region + "-label"}
                    className={styles.children}
                  >
                    <AtomsList
                      agentId={agentId}
                      topic={{ id: topic.id, name: topic.canonical_name }}
                      onChange={onChange}
                      version={version}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {topicPager}
    </>
  );
}

export default function MemoryFocus({
  agentId,
  onManage,
  revision = 0,
  view,
  onViewChange,
}: {
  agentId: string;
  view: TreeView;
  onViewChange: (view: TreeView) => void;
  onManage: () => void;
  revision?: number;
}) {
  const { tr, label } = useCopy();
  const [group, setGroup] = useState("");
  const [grouped, setGrouped] = useState(false);
  const refocusLayout = useRef(false);
  const [topic, setTopic] = useState<MemoryTopic | null>(null);
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [localVersion, setVersion] = useState(0);
  const version = localVersion + revision;
  const [atom, setAtom] = useState<AtomItem | null>(null);
  const manageLabel = tr("管理记忆", "Manage memories");
  const createLabel = tr("新建记忆", "New memory");
  const createGate = useMemoryRequestGate(agentId);
  const [loadingTopics, setLoadingTopics] = useState(false);
  const [create, setCreate] = useState<{
    entities: EntityItem[];
    topicId?: string;
  } | null>(null);
  async function openCreate() {
    const current = createGate.begin();
    if (!current) return;
    setLoadingTopics(true);
    try {
      const entities = topic ? [] : await readMemoryTopics(agentId, current);
      if (current()) setCreate({ entities, topicId: topic?.id });
    } catch {
      if (current())
        message.error(
          tr("主题加载失败，请重试。", "Unable to load topics. Please retry."),
        );
    } finally {
      if (current()) setLoadingTopics(false);
    }
  }
  const typed = text.trim();
  useEffect(() => {
    if (typed === term) return;
    const timer = window.setTimeout(() => {
      setTerm(typed);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [typed, term]);
  const browseTopics = grouped && !typed && !topic;
  const refresh = () => setVersion((n) => n + 1);
  const typeFilter = (
    <select
      className={styles.typeFilter}
      aria-label={tr("筛选主题类型", "Filter topic type")}
      value={group}
      onChange={(e) => {
        setGroup(e.target.value);
        setTopic(null);
      }}
    >
      <option value="">{tr("类型不限", "Any type")}</option>
      {types.map((t) => (
        <option value={t} key={t}>
          {label(t)}
        </option>
      ))}
    </select>
  );
  const listLayout = !typed && !topic && (
    <span className={styles.listLayout}>
      <select
        aria-label={tr("列表显示方式", "List layout")}
        value={grouped ? "topic" : "time"}
        ref={(node) => {
          if (node && refocusLayout.current) {
            node.focus({ preventScroll: true });
            refocusLayout.current = false;
          }
        }}
        onChange={(event) => {
          refocusLayout.current = true;
          setGrouped(event.target.value === "topic");
        }}
      >
        <option value="time">{tr("按时间", "By time")}</option>
        <option value="topic">{tr("按主题", "By topic")}</option>
      </select>
      <ChevronDown size={13} aria-hidden />
    </span>
  );
  return (
    <section
      className={styles.panel}
      data-view={view}
      aria-label={tr("记忆树", "Memory tree")}
    >
      <header className={styles.toolbar}>
        <Input
          className={styles.search}
          type="search"
          prefix={<Search size={15} />}
          allowClear
          aria-label={tr("搜索主题或记忆正文", "Search topics or memories")}
          placeholder={tr("搜索主题或记忆正文", "Search topics or memories")}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className={styles.views}>
          <GraphViewSwitch
            view={view}
            onChange={(next) => {
              if (next === "atlas") setTopic(null);
              onViewChange(next);
            }}
          />
        </div>
        <Button
          className={styles.createAction}
          icon={<Plus size={15} aria-hidden />}
          aria-haspopup="dialog"
          aria-label={createLabel}
          title={createLabel}
          loading={loadingTopics}
          onClick={() => void openCreate()}
        >
          <span className={styles.createLabel}>{createLabel}</span>
        </Button>
        <Button
          className={styles.manageAction}
          icon={<Settings2 size={15} aria-hidden />}
          aria-haspopup="dialog"
          onClick={() => {
            createGate.begin();
            setLoadingTopics(false);
            onManage();
          }}
        >
          {manageLabel}
        </Button>
        <Button
          className={styles.refreshAction}
          type="text"
          icon={<RefreshCw size={14} />}
          aria-label={tr("刷新记忆树", "Refresh memory tree")}
          title={tr("刷新记忆树", "Refresh memory tree")}
          onClick={refresh}
        />
      </header>
      {view === "atlas" ? (
        <MemoryAtlas
          agentId={agentId}
          version={version}
          onOpen={setAtom}
          onFocusTopic={setTopic}
          query={term}
          type={typed ? "" : group}
          topicFilter={!typed && typeFilter}
        />
      ) : browseTopics ? (
        <section
          className={ui.page}
          aria-label={tr("按主题浏览", "Browse by topic")}
        >
          <div className={styles.topicHeader}>
            {listLayout}
            {typeFilter}
          </div>
          <Topics
            key={group}
            agentId={agentId}
            version={version}
            group={group}
            onChange={refresh}
          />
        </section>
      ) : (
        <>
          {topic && (
            <button
              type="button"
              className={styles.topicScope}
              onClick={() => setTopic(null)}
              aria-label={
                tr("清除主题范围", "Clear topic filter") + " · " + topic.name
              }
            >
              {topic.name}
              <X size={13} aria-hidden />
            </button>
          )}
          <AtomsList
            key={topic?.id ?? ""}
            agentId={agentId}
            version={version}
            topic={topic}
            query={term}
            listLayout={listLayout}
            showCreate={false}
            onPickTopic={setTopic}
          />
        </>
      )}
      <AtomDetailDrawer
        open={!!atom}
        atom={atom}
        agentId={agentId}
        onClose={() => setAtom(null)}
        readOnly
      />
      {create && (
        <CreateAtomModal
          open
          agentId={agentId}
          entities={create.entities}
          presetEntityId={create.topicId}
          isActive={createGate.isActive}
          onClose={() => setCreate(null)}
          onSuccess={refresh}
        />
      )}
    </section>
  );
}
