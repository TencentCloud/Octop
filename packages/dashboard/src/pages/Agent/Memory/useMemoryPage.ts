import { useEffect, useState } from "react";

export const MEMORY_PAGE_SIZE = 5;
type Page<T> = { items: T[]; total: number };
type Read<T> = (page: number) => Promise<Page<T>>;

// A changed search, page, or expert must never flash the previous response.
export function useMemoryPage<T>(
  read: Read<T>,
  page: number,
  setPage: (page: number) => void,
  version: number,
  pageSize = MEMORY_PAGE_SIZE,
) {
  const [attempt, retry] = useState(0);
  const [last, setLast] = useState<{
    read: Read<T>;
    page: number;
    version: number;
    attempt: number;
    data?: Page<T>;
  }>();
  useEffect(() => {
    let current = true;
    read(page)
      .then((data) => {
        if (!current) return;
        const end = Math.max(0, Math.ceil(data.total / pageSize) - 1);
        if (page > end) setPage(end);
        else setLast({ read, page, version, attempt, data });
      })
      .catch(() => {
        if (current) setLast({ read, page, version, attempt });
      });
    return () => {
      current = false;
    };
  }, [read, page, version, attempt, setPage, pageSize]);
  const match =
    last?.read === read &&
    last.page === page &&
    last.version === version &&
    last.attempt === attempt;
  return {
    data: match ? last.data : undefined,
    failed: match && !last.data,
    retry: () => retry((n) => n + 1),
  };
}
