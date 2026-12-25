import { Button } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { MEMORY_PAGE_SIZE } from "./useMemoryPage";
import { memoryFocusStyles as styles } from "./memoryFocusStyles";

export default function MemoryPager({
  total,
  page,
  change,
  name,
}: {
  total: number;
  page: number;
  change: (n: number) => void;
  name: string;
}) {
  const { t } = useTranslation();
  const pages = Math.ceil(total / MEMORY_PAGE_SIZE);
  if (pages < 2) return null;
  return (
    <nav className={styles.pages} aria-label={name}>
      <Button
        size="small"
        disabled={page === 0}
        onClick={() => change(page - 1)}
      >
        {t("memory.topicGraph.previous", "上一页")}
      </Button>
      <span>
        {page + 1} / {pages}
      </span>
      <Button
        size="small"
        disabled={page + 1 >= pages}
        onClick={() => change(page + 1)}
      >
        {t("memory.topicGraph.next", "下一页")}
      </Button>
    </nav>
  );
}
