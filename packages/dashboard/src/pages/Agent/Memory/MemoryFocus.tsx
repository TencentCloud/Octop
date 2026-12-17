import { useEffect, useMemo, useState } from "react";
import { Button, Input, Spin } from "@/ui";
import { Plus, RefreshCw, Search, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  type AtomItem,
  type EntityItem,
} from "../../../api/modules/memoryDashboard";
import { message } from "@/utils/message";
import CreateAtomModal from "./shared/createAtom";
import { useMemoryRequestGate } from "./shared/useMemoryRequestGate";
import { readMemoryTopics } from "./memoryTopicDirectory";
import AtomsList, { type MemoryTopic } from "./AtomsList";
import { AtomDetailDrawer } from "./MemoryTree";
import { memoryFocusStyles as styles } from "./memoryFocusStyles";
import TopicDirectory from "./TopicDirectory";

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
    label: (name: string) => (zh ? (labels[name] ?? name) : name),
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

export default function MemoryFocus({
  agentId,
  onManage,
  revision = 0,
  startWithAll = false,
  view,
  onViewChange,
}: {
  agentId: string;
  view: TreeView;
  onViewChange: (view: TreeView) => void;
  onManage: () => void;
  revision?: number;
  startWithAll?: boolean;
}) {
  const { tr, label } = useCopy();
  const [group, setGroup] = useState("");
  const [atlasTopic, setAtlasTopic] = useState<MemoryTopic | null>(null);
  // undefined follows the default topic, null explicitly selects all memories.
  const [selectedId, setSelectedId] = useState<string | null | undefined>(
    startWithAll ? null : undefined,
  );
  const [searchPick, setSearchPick] = useState<{
    term: string;
    id: string;
  }>();
  const [directory, setDirectory] = useState<{
    agent: string;
    items?: EntityItem[];
    failed?: boolean;
  }>();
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
  useEffect(() => {
    if (view !== "list" || !agentId) return;
    let active = true;
    void readMemoryTopics(agentId, () => active).then(
      (items) => {
        if (active) setDirectory({ agent: agentId, items });
      },
      () => {
        if (active) setDirectory({ agent: agentId, failed: true });
      },
    );
    return () => {
      active = false;
    };
  }, [agentId, view, version]);
  const entities = directory?.agent === agentId ? directory.items : undefined;
  const matches = useMemo(() => {
    const needle = term.toLocaleLowerCase();
    const eligible = (entities ?? []).filter(
      (item) => !group || item.entity_type === group,
    );
    if (!needle) return eligible;
    const named = eligible.filter((item) =>
      [item.canonical_name, ...(item.aliases ?? [])].some((name) =>
        name.toLocaleLowerCase().includes(needle),
      ),
    );
    // Body-only searches use all memories, or a topic within the chosen type.
    return !named.length && group ? eligible : named;
  }, [entities, group, term]);
  const requestedId = term
    ? searchPick?.term === term
      ? searchPick.id
      : selectedId === null
        ? null
        : undefined
    : selectedId;
  const selected =
    requestedId === null
      ? undefined
      : (matches.find((item) => item.id === requestedId) ?? matches[0]);
  const topic =
    view === "atlas"
      ? atlasTopic
      : selected
        ? {
            id: selected.id,
            name: selected.canonical_name,
            aliases: selected.aliases,
          }
        : null;
  function pickTopic(id: string) {
    if (term) setSearchPick({ term, id });
    else setSelectedId(id);
  }
  async function openCreate() {
    const current = createGate.begin();
    if (!current) return;
    setLoadingTopics(true);
    try {
      const choices = topic
        ? []
        : (view === "list" && entities) ||
          (await readMemoryTopics(agentId, current));
      if (current()) setCreate({ entities: choices, topicId: topic?.id });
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
  const refresh = () => setVersion((n) => n + 1);
  const typeFilter = (
    <select
      className={styles.typeFilter}
      aria-label={tr("筛选主题类型", "Filter topic type")}
      value={group}
      onChange={(e) => {
        setGroup(e.target.value);
        setAtlasTopic(null);
        setSelectedId(undefined);
        setSearchPick(undefined);
      }}
    >
      <option value="">{tr("类型不限", "Any type")}</option>
      {(view === "list"
        ? [
            ...new Set([
              ...(entities ?? []).map((item) => item.entity_type),
              ...types,
            ]),
          ]
        : types
      ).map((t) => (
        <option value={t} key={t}>
          {label(t)}
        </option>
      ))}
    </select>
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
              if (next === "atlas") setAtlasTopic(null);
              else if (atlasTopic) pickTopic(atlasTopic.id);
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
          onFocusTopic={setAtlasTopic}
          query={term}
          type={typed ? "" : group}
          topicFilter={!typed && typeFilter}
        />
      ) : !entities ? (
        <Status
          failed={directory?.agent === agentId && directory.failed}
          retry={refresh}
        />
      ) : (
        <div className={styles.browser}>
          <TopicDirectory
            topics={matches}
            selectedId={selected?.id}
            onSelect={pickTopic}
            filter={typeFilter}
          />
          <div
            className={styles.detail}
            key={JSON.stringify([agentId, selected?.id])}
          >
            {!selected && group ? (
              <p className={styles.note}>
                {tr("没有符合条件的主题", "No matching topics")}
              </p>
            ) : (
              <AtomsList
                agentId={agentId}
                version={version}
                topic={topic}
                directory={entities}
                query={term}
                listLayout={
                  <h3 className={styles.detailTitle}>
                    {topic?.name ?? tr("全部记忆", "All memories")}
                  </h3>
                }
                showCreate={false}
                onChange={refresh}
              />
            )}
          </div>
        </div>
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
