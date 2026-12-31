import type { ChatMessage } from "../pages/Chat/hooks/useChat";
import type { AssistantTurnSplit } from "../pages/Chat/utils/messageContent";
import {
  collectToolMediaFromToolData,
  dedupeByUrl,
  toolDeliversMedia,
  type ToolMediaItem,
} from "./toolMediaBlocks";

export type TurnToolMedia = {
  images: ToolMediaItem[];
  videos: ToolMediaItem[];
  files: Array<{ url: string; filename?: string }>;
};

export function collectTurnToolMedia(
  split: AssistantTurnSplit,
  agentId?: string | null,
): TurnToolMedia {
  const images: ToolMediaItem[] = [];
  const videos: ToolMediaItem[] = [];
  const files: TurnToolMedia["files"] = [];

  for (const msg of split?.tools ?? []) {
    const owner = msg.speakerAgentId?.trim() || agentId;
    const delivers = toolDeliversMedia(msg.toolData);
    if (!delivers && (!msg.attachments || msg.attachments.length === 0)) {
      continue;
    }
    const batch = collectToolMediaFromToolData(
      delivers ? msg.toolData : undefined,
      owner,
      msg.attachments,
    );
    images.push(...batch.images);
    videos.push(...batch.videos);
    files.push(...batch.files);
  }

  // A live attachment and its tool result may land on different messages.
  // Deduplicate the canonical URLs per kind so video downloads still appear.
  return {
    images: dedupeByUrl(images),
    videos: dedupeByUrl(videos),
    files: dedupeByUrl(files),
  };
}

export function collectMessageToolMedia(
  message: ChatMessage,
  agentId?: string | null,
): TurnToolMedia {
  return collectToolMediaFromToolData(
    message.toolData,
    agentId,
    message.attachments,
  );
}
