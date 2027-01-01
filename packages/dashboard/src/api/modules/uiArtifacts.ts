import { request } from "../request";
export type ArtifactSummary = {
  artifact_id: string;
  agent_id: string;
  thread_id: string;
  title: string;
  kind: "artifact" | "a2ui";
  favorite: boolean;
  archived: boolean;
  revision: number;
  updated_at: number;
};
export type SavedArtifact = ArtifactSummary & {
  versions: string[];
  can_refresh?: boolean;
};
const path = "/ui-artifacts";
const url = (key: string) => path + "/" + encodeURIComponent(key);
export const library = {
  list: () => request<ArtifactSummary[]>(path),
  get: (key: string) => request<SavedArtifact>(url(key)),
  save: (
    draft: Pick<
      ArtifactSummary,
      "agent_id" | "thread_id" | "title" | "kind"
    > & { source: string },
  ) =>
    request<SavedArtifact>(path, {
      method: "POST",
      body: JSON.stringify(draft),
    }),
  edit: (
    entry: ArtifactSummary,
    changes: Partial<
      Pick<ArtifactSummary, "title" | "favorite" | "archived"> & {
        source: string;
      }
    >,
  ) =>
    request<SavedArtifact>(url(entry.artifact_id), {
      method: "PATCH",
      body: JSON.stringify({ ...changes, revision: entry.revision }),
    }),
  remove: (entry: ArtifactSummary) =>
    request<void>(url(entry.artifact_id) + "?revision=" + entry.revision, {
      method: "DELETE",
    }),
};
