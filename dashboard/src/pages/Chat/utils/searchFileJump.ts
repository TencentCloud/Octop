import {
  threadSearchApi,
  type FileHitItem,
  type SearchResponse,
} from "../../../api/modules/threadSearch";
import { probeAuthResource } from "../../../api/request";
import { ApiResponseError } from "../../../api/responseError";
import { fetchAndSyncSessionArtifacts } from "../hooks/useSessions";
import type { SearchJumpTarget } from "../../../components/GlobalSearch/globalSearchSession";

function asFiles(items: SearchResponse["items"]): FileHitItem[] {
  return items.filter(
    (item): item is FileHitItem =>
      "relative_path" in item && "filename" in item,
  );
}

function samePath(left: string, right: string): boolean {
  return left.replace(/^\.\//, "") === right.replace(/^\.\//, "");
}

async function probeProducerFile(
  producerAgentId: string,
  relativePath: string,
): Promise<boolean> {
  try {
    await probeAuthResource(
      `/agents/${encodeURIComponent(
        producerAgentId,
      )}/workspace/download?path=${encodeURIComponent(relativePath)}`,
    );
    return true;
  } catch {
    return false;
  }
}

export async function revalidateSearchFileJump(
  jump: SearchJumpTarget,
): Promise<FileHitItem | null> {
  const threadId = jump.threadId?.trim();
  const relativePath = jump.relativePath?.trim();
  const producerAgentId = jump.producerAgentId?.trim();
  const filename =
    jump.filename?.trim() || relativePath?.split("/").filter(Boolean).pop();
  if (!threadId || !relativePath || !producerAgentId || !filename) {
    return null;
  }

  try {
    const response = await threadSearchApi.search({
      q: filename,
      scope: "files",
      agent_id: jump.agentId,
      thread_id: threadId,
      limit: 20,
    });
    const match = asFiles(response.items).find(
      (item) =>
        item.thread_id === threadId &&
        item.producer_agent_id === producerAgentId &&
        samePath(item.relative_path, relativePath),
    );
    if (match) {
      return (await probeProducerFile(producerAgentId, relativePath))
        ? match
        : null;
    }
  } catch (error) {
    if (
      error instanceof ApiResponseError &&
      (error.status === 403 || error.status === 404 || error.status === 410)
    ) {
      return null;
    }
  }

  const artifacts = await fetchAndSyncSessionArtifacts(jump.agentId, threadId);
  const artifact = artifacts.find(
    (row) =>
      samePath(row.path, relativePath) &&
      (!row.agent_id || row.agent_id === producerAgentId),
  );
  if (!artifact) return null;
  if (!(await probeProducerFile(producerAgentId, relativePath))) return null;
  return {
    thread_id: threadId,
    agent_id: jump.agentId,
    producer_agent_id: producerAgentId,
    title: null,
    filename,
    relative_path: relativePath,
    last_active: 0,
    highlights: [],
  };
}
