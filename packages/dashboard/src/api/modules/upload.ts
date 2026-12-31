import { requestUpload } from "../request";

export interface UploadResponse {
  path: string;
  workspace_path: string;
  filename: string;
  media_type: string;
  url: string;
  access_url: string;
}

/**
 * Upload a chat attachment into the agent workspace ``inbound/`` directory.
 */
export async function uploadFile(
  agentId: string,
  file: File,
  signal?: AbortSignal,
): Promise<UploadResponse> {
  const formData = new FormData();
  formData.append("file", file);
  const path = agentId.startsWith("ws_")
    ? `/workspaces/${encodeURIComponent(agentId)}/chat/upload`
    : `/agents/${agentId}/upload`;
  return requestUpload<UploadResponse>(
    path,
    formData,
    signal ? { signal } : undefined,
  );
}

export const uploadImage = uploadFile;

export const uploadApi = { uploadFile, uploadImage };
