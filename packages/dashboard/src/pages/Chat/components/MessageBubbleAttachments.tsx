import type { ChatAttachment } from "../hooks/useChat";
import { inferKindFromNameAndMime } from "../utils/chatAttachments";
import { ChatMediaPlayer } from "./ChatMediaPlayer";
import {
  FileAttachmentList,
  ImageGallery,
  MEDIA_LIST_CLASS,
} from "./MessageBubbleParts";

export function MessageBubbleAttachments({
  attachments,
  agentId,
}: {
  attachments: ChatAttachment[];
  agentId: string | null;
}) {
  if (attachments.length === 0) return null;

  const imageAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "image",
  );
  const videoAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "video",
  );
  const audioAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "audio",
  );
  const fileAttachments = attachments.filter(
    (attachment) =>
      inferKindFromNameAndMime(
        attachment.mediaType,
        attachment.filename,
        attachment.kind,
      ) === "file",
  );

  return (
    <>
      {imageAttachments.length > 0 && (
        <ImageGallery images={imageAttachments} agentId={agentId} />
      )}
      {videoAttachments.length > 0 && (
        <div className={MEDIA_LIST_CLASS}>
          {videoAttachments.map((attachment, idx) => (
            <ChatMediaPlayer
              key={`${attachment.url}-${idx}`}
              url={attachment.url}
              filename={attachment.filename}
              workspacePath={attachment.workspacePath}
              mediaType={attachment.mediaType}
              kind="video"
              agentId={agentId}
            />
          ))}
        </div>
      )}
      {audioAttachments.length > 0 && (
        <div className={MEDIA_LIST_CLASS}>
          {audioAttachments.map((attachment, idx) => (
            <ChatMediaPlayer
              key={`${attachment.url}-${idx}`}
              url={attachment.url}
              filename={attachment.filename}
              workspacePath={attachment.workspacePath}
              mediaType={attachment.mediaType}
              kind="audio"
              agentId={agentId}
            />
          ))}
        </div>
      )}
      {fileAttachments.length > 0 && (
        <FileAttachmentList files={fileAttachments} agentId={agentId} />
      )}
    </>
  );
}
