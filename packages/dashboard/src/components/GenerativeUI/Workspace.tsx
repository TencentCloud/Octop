import { lazy, Suspense, useState, useContext, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { OpenWorkspace, GenerativeContext, type Draft } from "./Context";
import { confirmDiscard } from "./confirmDiscard";

const Panel = lazy(() => import("./Panel"));
export type Message = { role: string; content: string; id: string };
function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* Storage is optional. */
  }
}
export function Workspace({
  children,
  messages,
  streaming,
}: {
  children: ReactNode;
  messages: Message[];
  streaming: boolean;
}) {
  const host = useContext(GenerativeContext);
  const user = useCurrentUser();
  const { t } = useTranslation();
  const key = JSON.stringify([
    "octop.panel",
    user?.id,
    host?.agentId,
    host?.threadId,
  ]);
  const [panel, setPanel] = useState<{
    key: string;
    draft?: Draft;
    id?: string;
    serial: number;
  }>();
  const [width, resize] = useState(
    () => Number(read("octop.panel.width")) || 48,
  );
  const [full, maximize] = useState(false);
  const [dirty, mark] = useState(false);
  const active =
    panel?.key === key
      ? panel
      : {
          key,
          id: user?.id && host?.threadId ? (read(key) ?? undefined) : undefined,
          serial: 0,
        };
  const opened = !!(active.draft || active.id);
  function size(next: number) {
    const pct = Math.max(30, Math.min(70, Math.round(next)));
    resize(pct);
    store("octop.panel.width", String(pct));
  }
  function replace(draft?: Draft) {
    confirmDiscard(opened && dirty, t, () => {
      mark(false);
      store(key, "");
      setPanel({ key, draft, serial: active.serial + 1 });
      if (!draft) maximize(false);
    });
  }
  return (
    <OpenWorkspace.Provider value={replace}>
      <div className="flex h-full min-h-0 w-full min-w-0">
        <div className="min-w-0 flex-1">{children}</div>
        {opened && (
          <>
            {!full && (
              <div
                role="separator"
                aria-label={t("genui.resize")}
                aria-orientation="vertical"
                aria-valuenow={width}
                aria-valuemin={30}
                aria-valuemax={70}
                tabIndex={0}
                className="z-10 hidden w-1.5 shrink-0 cursor-col-resize touch-none border-r hover:bg-primary/30 focus:bg-primary/30 md:block"
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                    e.preventDefault();
                    size(width + (e.key === "ArrowLeft" ? 3 : -3));
                  }
                }}
                onPointerDown={(e) =>
                  e.currentTarget.setPointerCapture(e.pointerId)
                }
                onPointerMove={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const box =
                    e.currentTarget.parentElement!.getBoundingClientRect();
                  size(((box.right - e.clientX) * 100) / box.width);
                }}
              />
            )}
            <aside
              aria-label={t("genui.workspace")}
              style={{ width: full ? "100%" : width + "%" }}
              className={
                full
                  ? "fixed inset-0 z-50 bg-background"
                  : "relative min-w-0 shrink-0 bg-background max-md:fixed max-md:inset-0 max-md:z-50 max-md:w-full!"
              }
            >
              <OpenWorkspace.Provider value={null}>
                <Suspense
                  fallback={
                    <div role="status" className="p-4">
                      {t("genui.building")}
                    </div>
                  }
                >
                  <Panel
                    key={key + active.serial}
                    id={active.id}
                    draft={active.draft}
                    full={full}
                    maximize={maximize}
                    close={() => replace()}
                    mark={mark}
                    remember={(id) => {
                      store(key, id);
                      setPanel({ key, id, serial: active.serial });
                    }}
                    messages={messages}
                    streaming={streaming}
                  />
                </Suspense>
              </OpenWorkspace.Provider>
            </aside>
          </>
        )}
      </div>
    </OpenWorkspace.Provider>
  );
}
