import { getApiUrl } from "../config";
import { getAuthToken, request, requestUpload } from "../request";

export interface ThemeItemView {
  id: string;
  name: string;
  version: string;
  entry: string;
  builtin: boolean;
  valid: boolean;
  error: string | null;
  author: string;
  description: string;
  min_octop_version: string;
  preview: string;
  path: string;
  has_preview: boolean;
}

export interface ThemesListView {
  active_theme: string;
  configured_theme: string;
  env_override: string | null;
  themes_dir: string;
  themes: ThemeItemView[];
}

export const themesApi = {
  list: () => request<ThemesListView>("/admin/themes"),
  setActive: (theme: string) =>
    request<ThemesListView>("/admin/themes/active", {
      method: "PUT",
      body: JSON.stringify({ theme }),
    }),
  // Multipart: request() would send a JSON Content-Type and the server would see no file.
  upload: (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    return requestUpload<ThemeItemView>("/admin/themes/upload", formData);
  },
  remove: (themeId: string) =>
    request<ThemesListView>(`/admin/themes/${encodeURIComponent(themeId)}`, {
      method: "DELETE",
    }),
  loadPreview: async (themeId: string): Promise<string> => {
    const token = getAuthToken();
    const response = await fetch(
      getApiUrl(`/admin/themes/${encodeURIComponent(themeId)}/preview`),
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!response.ok) throw new Error("preview failed");
    return URL.createObjectURL(await response.blob());
  },
  downloadTemplate: async (): Promise<void> => {
    const token = getAuthToken();
    const response = await fetch(getApiUrl("/admin/themes/template"), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw new Error("template download failed");
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "octop-theme-starter.zip";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },
};
