import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { slashApi, type SlashCommandSpec } from "../api/modules/slash";
import { useAppQueryClient } from "../query/queryClient";
import { queryKeys } from "../query/queryKeys";
import { buildFallbackSlashCommands } from "../utils/slashFallbackCommands";

export function useSlashCommands(origin = "ui") {
  const { i18n, t } = useTranslation();
  const qc = useAppQueryClient();
  const fallbackCommands = useMemo(() => buildFallbackSlashCommands(t), [t]);

  const query = useQuery(
    {
      queryKey: [...queryKeys.agents.slashCommands(origin), i18n.language],
      queryFn: async () => {
        const res = await slashApi.listCommands(origin);
        return res.commands.length > 0 ? res.commands : fallbackCommands;
      },
    },
    qc,
  );

  const labelFor = (spec: SlashCommandSpec) =>
    i18n.language.startsWith("zh")
      ? spec.label_zh || spec.label_en
      : spec.label_en || spec.label_zh;

  return {
    commands: query.data ?? fallbackCommands,
    loading: query.isLoading,
    labelFor,
  };
}
