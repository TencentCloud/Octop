import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { message } from "@octop/ui";

import {
  preferencesApi,
  type RemoteBrowserBookmark,
} from "../api/modules/preferences";
import { useAppQueryClient } from "../query/queryClient";
import { queryKeys } from "../query/queryKeys";
import { normalizeUrl } from "../utils/normalizeUrl";
import { showApiError } from "../utils/showApiToast";

const MAX_BOOKMARKS = 12;
const EMPTY_BOOKMARKS: RemoteBrowserBookmark[] = [];

function bookmarkTitle(url: string, title: string): string {
  const trimmed = title.trim();
  if (trimmed && trimmed !== "about:blank") return trimmed;
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

export function useRemoteBrowserBookmarks() {
  const { t } = useTranslation();
  const qc = useAppQueryClient();

  const query = useQuery(
    {
      queryKey: queryKeys.browser.bookmarks(),
      queryFn: async () => {
        try {
          const prefs = await preferencesApi.get();
          return prefs.remote_browser_bookmarks ?? EMPTY_BOOKMARKS;
        } catch (err) {
          showApiError(err, t("remoteBrowser.bookmarkLoadFailed"));
          throw err;
        }
      },
    },
    qc,
  );

  const bookmarks = query.data ?? EMPTY_BOOKMARKS;

  const persist = useCallback(
    async (next: RemoteBrowserBookmark[]) => {
      const prev =
        qc.getQueryData<RemoteBrowserBookmark[]>(
          queryKeys.browser.bookmarks(),
        ) ?? EMPTY_BOOKMARKS;
      qc.setQueryData(queryKeys.browser.bookmarks(), next);
      try {
        const res = await preferencesApi.patch({
          remote_browser_bookmarks: next,
        });
        qc.setQueryData(
          queryKeys.browser.bookmarks(),
          res.remote_browser_bookmarks ?? next,
        );
      } catch (err) {
        qc.setQueryData(queryKeys.browser.bookmarks(), prev);
        showApiError(err, t("remoteBrowser.bookmarkSaveFailed"));
      }
    },
    [qc, t],
  );

  const isBookmarked = useCallback(
    (url: string) => {
      const normalized = normalizeUrl(url);
      if (!normalized) return false;
      return bookmarks.some((b) => normalizeUrl(b.url) === normalized);
    },
    [bookmarks],
  );

  const toggle = useCallback(
    (url: string, title: string) => {
      const normalized = normalizeUrl(url);
      if (!normalized) return;
      if (isBookmarked(normalized)) {
        const next = bookmarks.filter(
          (b) => normalizeUrl(b.url) !== normalized,
        );
        void persist(next);
        message.success(t("remoteBrowser.bookmarkRemoved"));
        return;
      }
      if (bookmarks.length >= MAX_BOOKMARKS) {
        message.warning(t("remoteBrowser.bookmarkLimit"));
        return;
      }
      const next = [
        ...bookmarks,
        { url: normalized, title: bookmarkTitle(normalized, title) },
      ];
      void persist(next);
      message.success(t("remoteBrowser.bookmarkSaved"));
    },
    [bookmarks, isBookmarked, persist, t],
  );

  const remove = useCallback(
    (url: string) => {
      const normalized = normalizeUrl(url);
      if (!normalized) return;
      const next = bookmarks.filter((b) => normalizeUrl(b.url) !== normalized);
      void persist(next);
    },
    [bookmarks, persist],
  );

  return { bookmarks, loading: query.isLoading, isBookmarked, toggle, remove };
}
