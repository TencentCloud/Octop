import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronDown,
  CloudCog,
  Folder,
  MonitorCog,
  Plus,
  X,
} from "lucide-react";
import { Popover, cn } from "@octop/ui";
import RootDirSelect from "../../Experts/components/RootDirSelect";
import { fetchFilesystemDefaults } from "@/utils/agentBackendForm";
import { HOST_FS_ROOT } from "../../Experts/components/rootDirTree";
import {
  isDraftExecutionThread,
  pathTail,
  readLocalExecution,
  writeLocalExecution,
  type LocalExecutionChoice,
} from "../localExecution";

const EXECUTION_STATUS_CLASS =
  "inline-flex h-7 max-w-[min(520px,50vw)] cursor-default items-center gap-1 rounded-lg px-2 py-0 text-[13px] leading-none text-muted-foreground [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap [&_svg]:shrink-0";
const EXECUTION_CHIP_CLASS =
  "inline-flex h-7 max-w-60 cursor-pointer items-center gap-1 rounded-lg border-0 bg-transparent px-2 py-0 text-[13px] leading-none text-muted-foreground hover:bg-accent hover:text-muted-foreground [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap [&_svg]:shrink-0";
const COMPACT_STATUS_CLASS =
  "inline-flex h-6 min-w-6 max-w-44 shrink cursor-default items-center gap-1 rounded-md px-1.5 py-0 text-xs leading-none text-muted-foreground [&_svg]:shrink-0";
const COMPACT_CHIP_CLASS =
  "inline-flex h-6 min-w-6 max-w-44 shrink cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-1.5 py-0 text-xs leading-none text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground [&_svg]:shrink-0";
const MODE_MENU_ITEM_CLASS =
  "group/mode-item flex w-full cursor-pointer flex-col items-stretch gap-1 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left transition-[background] duration-150 hover:bg-accent";
const MODE_MENU_ITEM_ACTIVE_CLASS =
  "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)]";
const MODE_MENU_TITLE_CLASS =
  "flex items-center gap-2 text-[13px] leading-[1.3] font-normal text-[color-mix(in_srgb,var(--foreground)_35%,var(--muted-foreground))]";
const WORKSPACE_ITEM_CLASS =
  "flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-1.75 text-left text-[13px] leading-[1.3] text-muted-foreground hover:enabled:bg-accent disabled:cursor-default disabled:opacity-45";

interface LocalExecutionBarProps {
  agentId: string;
  threadId?: string | null;
  compact?: boolean;
}

function samePath(left: string, right: string): boolean {
  const norm = (value: string) =>
    value.trim().replace(/\\/g, "/").replace(/\/+$/, "") || "/";
  return norm(left) === norm(right);
}

export default function LocalExecutionBar({
  agentId,
  threadId = null,
  compact = false,
}: LocalExecutionBarProps) {
  const { t } = useTranslation();
  const locked = !isDraftExecutionThread(threadId);
  const [choice, setChoice] = useState<LocalExecutionChoice>(() =>
    readLocalExecution(agentId, threadId),
  );
  useEffect(() => {
    setChoice(readLocalExecution(agentId, threadId));
  }, [agentId, threadId]);
  const [modeOpen, setModeOpen] = useState(false);
  const [dirOpen, setDirOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  /** Tree dropdown is portaled to ``document.body``, so it sits outside the popover. */
  const directoryTreeOpen = useRef(false);
  const fetchedBrowseAgent = useRef<string | null>(null);
  const [browse, setBrowse] = useState<{
    agentId: string;
    roots: string[];
    home: string | null;
  } | null>(null);

  const update = (next: LocalExecutionChoice) => {
    setChoice(next);
    writeLocalExecution(agentId, null, next);
  };

  const local = choice.mode === "local";
  const home = browse?.home ?? null;

  useEffect(() => {
    if (locked || !local || fetchedBrowseAgent.current === agentId) return;
    let cancelled = false;
    fetchFilesystemDefaults(agentId)
      .then((defaults) => {
        if (cancelled) return;
        fetchedBrowseAgent.current = agentId;
        const next = defaults.browse_roots?.length
          ? defaults.browse_roots
          : [defaults.tree_root || HOST_FS_ROOT];
        setBrowse({
          agentId,
          roots: next,
          home: defaults.default_agent_workspace?.trim() || null,
        });
      })
      .catch(() => {
        if (cancelled) return;
        fetchedBrowseAgent.current = agentId;
        setBrowse({ agentId, roots: [HOST_FS_ROOT], home: null });
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, local, locked]);

  useEffect(() => {
    if (locked || !local || !home) return;
    setChoice((current) => {
      if (current.mode !== "local" || current.directory.trim()) return current;
      const next = { ...current, directory: home };
      writeLocalExecution(agentId, null, next);
      return next;
    });
  }, [agentId, local, home, locked]);

  const usingDefault =
    !choice.directory.trim() ||
    (home != null && samePath(choice.directory, home));
  const extraWorkspaces = choice.workspaces.filter(
    (path) => home == null || !samePath(path, home),
  );

  const selectDirectory = (path: string) => {
    update({ mode: "local", directory: path, workspaces: choice.workspaces });
    setAdding(false);
    setDirOpen(false);
  };

  const removeWorkspace = (path: string) => {
    const workspaces = choice.workspaces.filter(
      (item) => !samePath(item, path),
    );
    const directory = samePath(choice.directory, path)
      ? (home ?? "")
      : choice.directory;
    update({ mode: "local", directory, workspaces });
  };

  const modeLabel = local
    ? t("chat.remoteExpert.executionLocal")
    : t("chat.remoteExpert.executionCloud");
  const fullDirectory = choice.directory.trim() || home || "";
  const dirLabel =
    pathTail(fullDirectory) || t("chat.remoteExpert.defaultWorkspace");

  if (locked) {
    const location = local
      ? choice.directory.trim()
      : t("chat.remoteExpert.executionPeerWorkspace");
    return (
      <div
        className={cn(
          "flex min-w-0 items-center gap-1",
          compact && "flex-nowrap overflow-hidden",
        )}
        aria-label={`${t("chat.remoteExpert.executionLabel")}: ${modeLabel}`}
      >
        <span
          className={
            compact
              ? cn(
                  COMPACT_STATUS_CLASS,
                  "@max-[400px]/composer-footer:shrink-0 @max-[400px]/composer-footer:gap-0",
                )
              : EXECUTION_STATUS_CLASS
          }
          title={compact ? modeLabel : undefined}
        >
          {local ? (
            <MonitorCog size={compact ? 14 : 15} />
          ) : (
            <CloudCog size={compact ? 14 : 15} />
          )}
          <span
            className={
              compact
                ? "truncate @max-[400px]/composer-footer:hidden"
                : undefined
            }
          >
            {modeLabel}
          </span>
        </span>
        <span
          className={
            compact
              ? cn(
                  COMPACT_STATUS_CLASS,
                  "@max-[300px]/composer-footer:shrink-0 @max-[300px]/composer-footer:gap-0",
                )
              : EXECUTION_STATUS_CLASS
          }
          title={location}
        >
          {local ? (
            <Folder size={compact ? 14 : 15} />
          ) : (
            <CloudCog size={compact ? 14 : 15} />
          )}
          <span
            className={
              compact
                ? "truncate @max-[300px]/composer-footer:hidden"
                : undefined
            }
          >
            {location}
          </span>
        </span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-1",
        compact && "flex-nowrap overflow-hidden",
      )}
    >
      <Popover
        trigger="click"
        placement="topLeft"
        open={modeOpen}
        onOpenChange={setModeOpen}
        content={
          <div className="flex max-w-[320px] min-w-65 flex-col gap-0.5">
            <button
              type="button"
              className={cn(
                MODE_MENU_ITEM_CLASS,
                !local && MODE_MENU_ITEM_ACTIVE_CLASS,
              )}
              onClick={() => {
                update({ ...choice, mode: "cloud" });
                setModeOpen(false);
              }}
            >
              <span
                className={cn(MODE_MENU_TITLE_CLASS, !local && "text-primary")}
              >
                <CloudCog size={16} />
                {t("chat.remoteExpert.executionCloud")}
              </span>
              <span className="pl-6 text-[12px] leading-[1.45] text-muted-foreground">
                {t("chat.remoteExpert.executionCloudHint")}
              </span>
            </button>
            <button
              type="button"
              className={cn(
                MODE_MENU_ITEM_CLASS,
                local && MODE_MENU_ITEM_ACTIVE_CLASS,
              )}
              onClick={() => {
                update({
                  ...choice,
                  mode: "local",
                  directory: choice.directory || home || "",
                });
                setModeOpen(false);
              }}
            >
              <span
                className={cn(MODE_MENU_TITLE_CLASS, local && "text-primary")}
              >
                <MonitorCog size={16} />
                {t("chat.remoteExpert.executionLocal")}
              </span>
              <span className="pl-6 text-[12px] leading-[1.45] text-muted-foreground">
                {t("chat.remoteExpert.executionLocalHint")}
              </span>
            </button>
          </div>
        }
      >
        <button
          type="button"
          className={
            compact
              ? cn(
                  COMPACT_CHIP_CLASS,
                  "@max-[400px]/composer-footer:shrink-0 @max-[400px]/composer-footer:gap-0",
                )
              : EXECUTION_CHIP_CLASS
          }
          aria-label={`${t("chat.remoteExpert.executionLabel")}: ${modeLabel}`}
          title={compact ? modeLabel : undefined}
        >
          {local ? (
            <MonitorCog size={compact ? 14 : 15} />
          ) : (
            <CloudCog size={compact ? 14 : 15} />
          )}
          <span
            className={
              compact
                ? "truncate @max-[400px]/composer-footer:hidden"
                : undefined
            }
          >
            {modeLabel}
          </span>
          <ChevronDown
            size={compact ? 12 : 14}
            className={
              compact ? "@max-[400px]/composer-footer:hidden" : undefined
            }
          />
        </button>
      </Popover>
      {local ? (
        <Popover
          trigger="click"
          placement="topLeft"
          open={dirOpen}
          onOpenChange={(next) => {
            // The tree popup lives on document.body. A click inside it is
            // outside this popover; closing here unmounts the tree mid-align
            // and the two popups chase each other until the tab freezes.
            if (!next && directoryTreeOpen.current) return;
            setDirOpen(next);
            if (!next) setAdding(false);
          }}
          content={
            adding && browse ? (
              <div className="w-[320px]">
                <RootDirSelect
                  manage
                  treeRoots={browse.roots}
                  placeholder={t("chat.remoteExpert.executionDirectory")}
                  getPopupContainer={() => document.body}
                  onDropdownOpenChange={(next) => {
                    directoryTreeOpen.current = next;
                  }}
                  onChange={(path) => {
                    if (home && samePath(path, home)) {
                      selectDirectory(home);
                      return;
                    }
                    const workspaces = extraWorkspaces.some((item) =>
                      samePath(item, path),
                    )
                      ? choice.workspaces
                      : [...choice.workspaces, path];
                    update({ mode: "local", directory: path, workspaces });
                    setAdding(false);
                    setDirOpen(false);
                  }}
                />
              </div>
            ) : (
              <div className="flex min-w-55 flex-col gap-0.5">
                <button
                  type="button"
                  className={cn(
                    WORKSPACE_ITEM_CLASS,
                    usingDefault && "text-foreground",
                  )}
                  disabled={!home}
                  onClick={() => {
                    if (home) selectDirectory(home);
                  }}
                >
                  <Folder size={15} />
                  <span
                    className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap"
                    title={home || undefined}
                  >
                    {home
                      ? pathTail(home)
                      : t("chat.remoteExpert.defaultWorkspace")}
                  </span>
                  {usingDefault ? <Check size={15} /> : null}
                </button>
                {extraWorkspaces.map((path) => {
                  const active = samePath(choice.directory, path);
                  return (
                    <button
                      key={path}
                      type="button"
                      className={cn(
                        WORKSPACE_ITEM_CLASS,
                        active && "text-foreground",
                      )}
                      title={path}
                      onClick={() => selectDirectory(path)}
                    >
                      <Folder size={15} />
                      <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                        {pathTail(path)}
                      </span>
                      {active ? <Check size={15} /> : null}
                      <span
                        role="button"
                        tabIndex={0}
                        className="ml-1 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-muted-foreground"
                        aria-label={t("chat.remoteExpert.removeWorkspace")}
                        title={t("chat.remoteExpert.removeWorkspace")}
                        onClick={(event) => {
                          event.stopPropagation();
                          removeWorkspace(path);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            event.stopPropagation();
                            removeWorkspace(path);
                          }
                        }}
                      >
                        <X size={14} />
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  className={WORKSPACE_ITEM_CLASS}
                  onClick={() => setAdding(true)}
                >
                  <Plus size={15} />
                  <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                    {t("chat.remoteExpert.addWorkspace")}
                  </span>
                </button>
              </div>
            )
          }
        >
          <button
            type="button"
            className={
              compact
                ? cn(
                    COMPACT_CHIP_CLASS,
                    "@max-[300px]/composer-footer:shrink-0 @max-[300px]/composer-footer:gap-0",
                  )
                : EXECUTION_CHIP_CLASS
            }
            aria-label={`${t("chat.remoteExpert.executionLabel")}: ${dirLabel}`}
            title={fullDirectory || (compact ? dirLabel : undefined)}
          >
            <Folder size={compact ? 14 : 15} />
            <span
              className={
                compact
                  ? "truncate @max-[300px]/composer-footer:hidden"
                  : undefined
              }
            >
              {dirLabel}
            </span>
            <ChevronDown
              size={compact ? 12 : 14}
              className={
                compact ? "@max-[300px]/composer-footer:hidden" : undefined
              }
            />
          </button>
        </Popover>
      ) : null}
    </div>
  );
}
