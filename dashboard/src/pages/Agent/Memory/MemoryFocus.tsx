import { useCallback, useEffect, useId, useState } from "react";
import { Button, Input, Spin } from "antd";
import { ChevronDown, FolderTree, RefreshCw, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerDate } from "@/utils/formatMessageTime";
import {
  memoryDashboardApi as api,
  type AtomItem,
} from "../../../api/modules/memoryDashboard";
import { AtomDetailDrawer } from "./MemoryTree";
import styles from "./MemoryFocus.module.less";

const PAGE = 5;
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
  const timeZone = useServerTimezone();
  const zh = i18n.language?.startsWith("zh");
  return {
    language: i18n.language,
    timeZone,
    tr: (cn: string, en: string) => (zh ? cn : en),
    label: (name: string) => (zh ? labels[name] ?? name : name),
  };
}

type Page<T> = { items: T[]; total: number };
type Read<T> = (page: number) => Promise<Page<T>>;

// A changed search, page, or expert must never flash the previous response.
function usePage<T>(
  read: Read<T>,
  page: number,
  setPage: (page: number) => void,
  version: number,
) {
  const [attempt, retry] = useState(0);
  const [last, setLast] = useState<{
    read: Read<T>;
    page: number;
    version: number;
    attempt: number;
    data?: Page<T>;
  }>();
  useEffect(() => {
    let current = true;
    read(page)
      .then((data) => {
        if (!current) return;
        const end = Math.max(0, Math.ceil(data.total / PAGE) - 1);
        if (page > end) setPage(end);
        else setLast({ read, page, version, attempt, data });
      })
      .catch(() => {
        if (current) setLast({ read, page, version, attempt });
      });
    return () => {
      current = false;
    };
  }, [read, page, version, attempt, setPage]);
  const match =
    last?.read === read &&
    last.page === page &&
    last.version === version &&
    last.attempt === attempt;
  return {
    data: match ? last.data : undefined,
    failed: match && !last.data,
    retry: () => retry((n) => n + 1),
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

function Pager({
  total,
  page,
  change,
  name,
}: {
  total: number;
  page: number;
  change: (n: number) => void;
  name: string;
}) {
  const { tr } = useCopy();
  const pages = Math.ceil(total / PAGE);
  if (pages < 2) return null;
  return (
    <nav className={styles.pages} aria-label={name}>
      <Button
        size="small"
        disabled={page === 0}
        onClick={() => change(page - 1)}
      >
        {tr("上一页", "Previous")}
      </Button>
      <span>
        {page + 1} / {pages}
      </span>
      <Button
        size="small"
        disabled={page + 1 >= pages}
        onClick={() => change(page + 1)}
      >
        {tr("下一页", "Next")}
      </Button>
    </nav>
  );
}

type Context = {
  agentId: string;
  version: number;
  onOpen: (atom: AtomItem) => void;
};

function Memories({
  agentId,
  version,
  onOpen,
  entityId,
  query,
}: Context & { entityId?: string; query?: string }) {
  const { tr, label, language, timeZone } = useCopy();
  const [page, setPage] = useState(0);
  const read = useCallback(
    (index: number) =>
      api.listAtoms(agentId, {
        entity_id: entityId,
        query,
        limit: PAGE,
        offset: index * PAGE,
        order_by: "created_at",
        order: "desc",
      }),
    [agentId, entityId, query],
  );
  const { data, failed, retry } = usePage(read, page, setPage, version);
  if (!data) return <Status failed={failed} retry={retry} />;
  return (
    <>
      {query && (
        <h4>
          {tr("匹配的记忆", "Matching memories")} · {data.total}
        </h4>
      )}
      {data.items.length === 0 ? (
        <p className={styles.note}>
          {query
            ? tr("没有匹配的记忆。", "No matching memories.")
            : tr("该主题暂无记忆。", "No memories under this topic.")}
        </p>
      ) : (
        <ul className={styles.memories}>
          {data.items.map((atom) => {
            const meta = [
              atom.kind && label(atom.kind),
              formatServerDate(atom.created_at, timeZone, language),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={atom.id}>
                <button
                  type="button"
                  className={styles.memory}
                  onClick={() => onOpen(atom)}
                >
                  <span>{atom.assertion}</span>
                  {meta && <small>{meta}</small>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Pager
        total={data.total}
        page={page}
        change={setPage}
        name={tr("记忆分页", "Memory pages")}
      />
    </>
  );
}

function Topics({
  agentId,
  version,
  onOpen,
  group,
  query,
  page,
  setPage,
}: Context & {
  group?: string;
  query?: string;
  page: number;
  setPage: (page: number) => void;
}) {
  const { tr } = useCopy();
  const [open, setOpen] = useState<string | null>(null);
  const id = useId();
  const read = useCallback(
    (index: number) =>
      api.listEntities(agentId, {
        entity_type: group,
        query,
        limit: PAGE,
        offset: index * PAGE,
        order_by: "atom_count",
        order: "desc",
      }),
    [agentId, group, query],
  );
  const { data, failed, retry } = usePage(read, page, setPage, version);
  if (!data) return <Status failed={failed} retry={retry} />;
  return (
    <>
      {query && (
        <h4>
          {tr("匹配的主题", "Matching topics")} · {data.total}
        </h4>
      )}
      {data.items.length === 0 ? (
        <p className={styles.note}>
          {query
            ? tr("没有匹配的主题。", "No matching topics.")
            : group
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
                    <Memories
                      key={topic.id}
                      agentId={agentId}
                      version={version}
                      onOpen={onOpen}
                      entityId={topic.id}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Pager
        total={data.total}
        page={page}
        change={setPage}
        name={tr("主题分页", "Topic pages")}
      />
    </>
  );
}

export default function MemoryFocus({
  agentId,
  onManage,
}: {
  agentId: string;
  onManage?: () => void;
}) {
  const { tr, label } = useCopy();
  const [group, setGroup] = useState("");
  const [page, setPage] = useState(0);
  const [searchPage, setSearchPage] = useState(0);
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [version, setVersion] = useState(0);
  const [atom, setAtom] = useState<AtomItem | null>(null);
  const typed = text.trim();
  useEffect(() => {
    if (typed === term) return;
    const timer = window.setTimeout(() => {
      setSearchPage(0);
      setTerm(typed);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [typed, term]);
  const ctx = { agentId, version, onOpen: setAtom };
  return (
    <section className={styles.panel} aria-label={tr("记忆树", "Memory tree")}>
      <header className={styles.header}>
        <h3>
          <FolderTree size={20} aria-hidden />
          {tr("记忆树", "Memory tree")}
        </h3>
        <div className={styles.actions}>
          {onManage && (
            <Button size="small" onClick={onManage}>
              {tr("管理记忆", "Manage memories")}
            </Button>
          )}
          <Button
            size="small"
            icon={<RefreshCw size={14} />}
            aria-label={tr("刷新记忆树", "Refresh memory tree")}
            title={tr("刷新记忆树", "Refresh memory tree")}
            onClick={() => setVersion((n) => n + 1)}
          />
        </div>
      </header>
      <div className={styles.tools}>
        <Input
          type="search"
          prefix={<Search size={15} />}
          allowClear
          aria-label={tr("搜索主题或记忆正文", "Search topics or memories")}
          placeholder={tr("搜索主题或记忆正文", "Search topics or memories")}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {!typed && (
          <select
            aria-label={tr("筛选主题类型", "Filter topic type")}
            value={group}
            onChange={(e) => {
              setGroup(e.target.value);
              setPage(0);
            }}
          >
            <option value="">{tr("类型不限", "Any type")}</option>
            {types.map((t) => (
              <option value={t} key={t}>
                {label(t)}
              </option>
            ))}
          </select>
        )}
      </div>
      <div hidden={Boolean(typed || term)}>
        <Topics
          key={"browse-" + group}
          {...ctx}
          group={group || undefined}
          page={page}
          setPage={setPage}
        />
      </div>
      {typed !== term ? (
        <Status />
      ) : term ? (
        <div>
          <Topics
            key={"search-" + term}
            {...ctx}
            query={term}
            page={searchPage}
            setPage={setSearchPage}
          />
          <Memories key={"hits-" + term} {...ctx} query={term} />
        </div>
      ) : null}
      <AtomDetailDrawer
        open={!!atom}
        atom={atom}
        agentId={agentId}
        onClose={() => setAtom(null)}
        readOnly
      />
    </section>
  );
}
