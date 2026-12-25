import { render, screen, waitFor } from "@testing-library/react";
import { act, useEffect, useRef } from "react";
import {
  MemoryRouter,
  Route,
  Routes,
  useNavigate,
  useParams,
} from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  peekPendingSearchJump,
  setPendingSearchJump,
  takePendingSearchJump,
} from "../../../components/GlobalSearch/globalSearchSession";
import { revalidateSearchFileJump } from "../utils/searchFileJump";

vi.mock("../utils/searchFileJump", () => ({
  revalidateSearchFileJump: vi.fn(),
}));

const revalidate = vi.mocked(revalidateSearchFileJump);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function FileJumpHarness({
  userId,
  onOpen,
}: {
  userId: number | null;
  onOpen: (path: string, producer: string) => void;
}) {
  const { agentId, threadId } = useParams();
  const navigate = useNavigate();
  const fileJumpGenRef = useRef(0);

  useEffect(() => {
    const gen = ++fileJumpGenRef.current;
    const applyFileJump = () => {
      const jump = peekPendingSearchJump();
      if (!jump || jump.kind !== "file") return;
      if (!agentId || !threadId) return;
      if (jump.agentId !== agentId) return;
      if (jump.threadId && jump.threadId !== threadId) return;
      takePendingSearchJump();
      const requestGen = fileJumpGenRef.current;
      const requestUserId = userId;
      void revalidateSearchFileJump(jump).then((verified) => {
        if (requestGen !== fileJumpGenRef.current) return;
        if (requestUserId !== userId) return;
        if (verified.status !== "ok") return;
        onOpen(verified.file.relative_path, verified.file.producer_agent_id);
      });
    };
    applyFileJump();
    window.addEventListener("octop:search-jump", applyFileJump);
    const fileGen = fileJumpGenRef;
    return () => {
      if (fileGen.current === gen) ++fileGen.current;
      window.removeEventListener("octop:search-jump", applyFileJump);
    };
  }, [agentId, onOpen, threadId, userId]);

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          setPendingSearchJump({
            kind: "file",
            agentId: "atlas",
            threadId: "filethread",
            producerAgentId: "lumen",
            relativePath: "notes/星图方案.md",
            filename: "星图方案.md",
          });
          navigate("/chat/atlas/filethread");
        }}
      >
        open-file
      </button>
      <button type="button" onClick={() => navigate("/chat/lumen/middle")}>
        leave
      </button>
    </div>
  );
}

afterEach(() => {
  takePendingSearchJump();
  vi.clearAllMocks();
});

describe("search file jump across routes", () => {
  it("does not open a late preview after leaving the target route", async () => {
    const pending =
      deferred<Awaited<ReturnType<typeof revalidateSearchFileJump>>>();
    revalidate.mockImplementation(() => pending.promise);
    const opened: string[] = [];
    const onOpen = (path: string) => {
      opened.push(path);
    };

    const view = render(
      <MemoryRouter initialEntries={["/chat/atlas/start"]}>
        <Routes>
          <Route
            path="/chat/:agentId/:threadId"
            element={<FileJumpHarness userId={1} onOpen={onOpen} />}
          />
        </Routes>
      </MemoryRouter>,
    );

    await act(async () => {
      screen.getByText("open-file").click();
    });
    await waitFor(() => {
      expect(revalidate).toHaveBeenCalled();
    });
    await act(async () => {
      screen.getByText("leave").click();
    });
    await act(async () => {
      pending.resolve({
        status: "ok",
        file: {
          thread_id: "filethread",
          agent_id: "atlas",
          producer_agent_id: "lumen",
          title: "files",
          filename: "星图方案.md",
          relative_path: "notes/星图方案.md",
          last_active: 1,
          highlights: [],
        },
      });
    });
    expect(opened).toEqual([]);
    view.unmount();
  });
});
