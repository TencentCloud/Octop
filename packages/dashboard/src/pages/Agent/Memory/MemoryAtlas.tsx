import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Spin } from "@/ui";

import {
  memoryDashboardApi as api,
  type AtlasDraftIndex,
} from "../../../api/modules/memoryDashboard";
import { readAtlasPages } from "./memoryAtlasLayout";
import { readMemoryTopics } from "./memoryTopicDirectory";
import { memoryAtlasStyles as styles } from "./memoryAtlasStyles";
import { AtlasBoard, type AtlasPageProps } from "./AtlasBoard";
import { noCandidates, type Data } from "./atlasGeometry";

export default function MemoryAtlas(props: AtlasPageProps) {
  const { agentId, version } = props;
  const { t } = useTranslation();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: Data }>();
  const key = JSON.stringify([agentId, version, retry]);
  const [drafts, setDrafts] = useState<{
    key: string;
    items?: AtlasDraftIndex[];
  }>();
  useEffect(() => {
    let running = true;
    readAtlasPages(
      (offset) => api.atlasDrafts(agentId, { offset, limit: 200 }),
      () => running,
    ).then(
      (items) => {
        if (running) setDrafts({ key, items });
      },
      () => {
        if (running) setDrafts({ key });
      },
    );
    return () => {
      running = false;
    };
  }, [agentId, key]);
  useEffect(() => {
    let running = true;
    const active = () => running;
    Promise.all([
      readMemoryTopics(agentId, active),
      readAtlasPages(
        (offset) => api.atlasAtoms(agentId, { limit: 200, offset }),
        active,
      ),
    ]).then(
      ([topics, atoms]) => {
        if (running) setResult({ key, data: { topics, atoms } });
      },
      () => {
        if (running) {
          running = false;
          setResult({ key });
        }
      },
    );
    return () => {
      running = false;
    };
  }, [agentId, key]);
  if (result?.key !== key)
    return (
      <div role="status" className={styles.status}>
        <Spin size="small" />
        {t("common.loading", "加载中…")}
      </div>
    );
  if (!result.data)
    return (
      <div role="alert" className={styles.status}>
        {t("memory.topicBrowser.loadFailed", "主题加载失败。")}{" "}
        <Button size="small" onClick={() => setRetry((n) => n + 1)}>
          {t("common.retry", "重试")}
        </Button>
      </div>
    );
  return (
    <>
      <AtlasBoard
        key={key}
        {...props}
        data={result.data}
        candidates={(drafts?.key === key && drafts.items) || noCandidates}
        candidatesLoading={drafts?.key !== key}
      />
      {drafts?.key === key && !drafts.items && (
        <div role="alert" className={styles.status}>
          {t("memory.atlas.candidateError", "记忆草稿加载失败。")}{" "}
          <Button size="small" onClick={() => setRetry((n) => n + 1)}>
            {t("common.retry", "重试")}
          </Button>
        </div>
      )}
    </>
  );
}
