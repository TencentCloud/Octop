import {
  threadSearchApi,
  type FileHitItem,
  type SearchResponse,
} from "../../../api/modules/threadSearch";
import { probeAuthResource } from "../../../api/request";
import { ApiResponseError } from "../../../api/responseError";
import { fetchAndSyncSessionArtifacts } from "../hooks/useSessions";
import type { SearchJumpTarget } from "../../../components/GlobalSearch/globalSearchSession";

export type SearchFileJumpResult =
  | { status: "ok"; file: FileHitItem }
  | { status: "missing" }
  | { status: "denied" };

function asFiles(items: SearchResponse["items"]): FileHitItem[] {
  return items.filter(
    (item): item is FileHitItem =>
      "relative_path" in item && "filename" in item,
  );
}

function samePath(left: string, right: string): boolean {
  return left.replace(/^\.\//, "") === right.replace(/^\.\//, "");
}

function isDeniedStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 410;
}

async function probeProducerFile(
  producerAgentId: string,
  relativePath: string,
): Promise<"ok" | "missing" | "denied"> {
  try {
    await probeAuthResource(
      `/agents/${encodeURIComponent(
        producerAgentId,
      )}/workspace/download?path=${encodeURIComponent(relativePath)}`,
    );
    return "ok";
  } catch (error) {
    if (error instanceof ApiResponseError && error.status === 404) {
      return "missing";
    }
    return "denied";
  }
}

function matchFile(
  items: SearchResponse["items"],
  threadId: string,
  producerAgentId: string,
  relativePath: string,
): FileHitItem | undefined {
  return asFiles(items).find(
    (item) =>
      item.thread_id === threadId &&
      item.producer_agent_id === producerAgentId &&
      samePath(item.relative_path, relativePath),
  );
}

async function findVisibleAssociation(
  jump: SearchJumpTarget,
  threadId: string,
  producerAgentId: string,
  relativePath: string,
  filename: string,
): Promise<FileHitItem | "denied" | null> {
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const response = await threadSearchApi.search({
      q: filename,
      scope: "files",
      agent_id: jump.agentId,
      thread_id: threadId,
      cursor,
      limit: 20,
    });
    if (response.cursor_stale) return "denied";
    const match = matchFile(
      response.items,
      threadId,
      producerAgentId,
      relativePath,
    );
    if (match) return match;
    const next = response.next_cursor;
    if (!next || next === cursor) break;
    cursor = next;
  }
  return null;
}

export async function revalidateSearchFileJump(
  jump: SearchJumpTarget,
): Promise<SearchFileJumpResult> {
  const threadId = jump.threadId?.trim();
  const relativePath = jump.relativePath?.trim();
  const producerAgentId = jump.producerAgentId?.trim();
  const filename =
    jump.filename?.trim() || relativePath?.split("/").filter(Boolean).pop();
  if (!threadId || !relativePath || !producerAgentId || !filename) {
    return { status: "denied" };
  }

  let associated: FileHitItem | null = null;
  try {
    const found = await findVisibleAssociation(
      jump,
      threadId,
      producerAgentId,
      relativePath,
      filename,
    );
    if (found === "denied") return { status: "denied" };
    associated = found;
  } catch (error) {
    if (error instanceof ApiResponseError && isDeniedStatus(error.status)) {
      return { status: "denied" };
    }
  }

  if (!associated) {
    try {
      const artifacts = await fetchAndSyncSessionArtifacts(
        jump.agentId,
        threadId,
      );
      const artifact = artifacts.find(
        (row) =>
          samePath(row.path, relativePath) && row.agent_id === producerAgentId,
      );
      if (!artifact) return { status: "denied" };
      associated = {
        thread_id: threadId,
        agent_id: jump.agentId,
        producer_agent_id: producerAgentId,
        title: null,
        filename,
        relative_path: relativePath,
        last_active: 0,
        highlights: [],
      };
    } catch (error) {
      if (error instanceof ApiResponseError && isDeniedStatus(error.status)) {
        return { status: "denied" };
      }
      return { status: "denied" };
    }
  }

  const probed = await probeProducerFile(producerAgentId, relativePath);
  if (probed === "ok") return { status: "ok", file: associated };
  if (probed === "missing") return { status: "missing" };
  return { status: "denied" };
}
