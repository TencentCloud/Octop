import { useEffect, useState } from "react";
import { message } from "@octop/ui";
import { useMemoizedFn, useUnmountedRef } from "ahooks";
import {
  knowledgeBasesApi,
  type OnnxDepsInstallState,
} from "@/api/modules/knowledgeBases";
import type { KnowledgeBasesLoaders } from "./useKnowledgeBasesLoaders";
import type { KnowledgeBasesState } from "./useKnowledgeBasesState";

function isActive({ status }: OnnxDepsInstallState) {
  return (
    status === "preparing" || status === "installing" || status === "verifying"
  );
}

export function useKnowledgeDepsInstall({
  canConfigureKb,
  capability,
  featureModalOpen,
  loadEmbeddingOptions,
  setCapability,
  t,
}: KnowledgeBasesState & KnowledgeBasesLoaders) {
  const [install, setInstall] = useState<OnnxDepsInstallState | null>(null);
  const [starting, setStarting] = useState(false);
  const [depsProgressOpen, setOpen] = useState(false);
  const unmounted = useUnmountedRef();
  const depsInstalling = starting || !!install;
  const canInstall = canConfigureKb && !capability?.health?.in_container;
  const missing = capability?.health?.code === "local_deps_missing";

  const update = useMemoizedFn((next?: OnnxDepsInstallState) => {
    if (unmounted.current) return;
    setStarting(false);
    if (next && isActive(next)) {
      setInstall(next);
      return;
    }
    setInstall(null);
    setOpen(false);
    if (next?.status !== "done") {
      message.error(
        t(
          next?.stage === "verifying"
            ? "knowledgeBases.depsInstall.verifyFailed"
            : "knowledgeBases.depsInstall.failed",
        ),
      );
      return;
    }

    message.success(t("knowledgeBases.depsInstall.success"));
    void knowledgeBasesApi.getCapability(undefined, true).then(
      (cap) => {
        if (!unmounted.current) setCapability(cap);
      },
      () => {
        if (!unmounted.current) message.error(t("knowledgeBases.loadFailed"));
      },
    );
    void loadEmbeddingOptions(false);
  });

  // Resume an active install silently. A previous terminal state belongs to
  // an earlier visit and must not replay toasts or refresh the settings draft.
  useEffect(() => {
    if (!canInstall || depsInstalling || (!featureModalOpen && !missing))
      return;
    let cancelled = false;
    void knowledgeBasesApi
      .getOnnxDepsInstallStatus()
      .then((state) => {
        if (!cancelled && isActive(state)) setInstall(state);
      })
      .catch(() => {
        // Older servers may not expose the status endpoint.
      });
    return () => {
      cancelled = true;
    };
  }, [canInstall, depsInstalling, featureModalOpen, missing]);

  useEffect(() => {
    if (!install) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const state = await knowledgeBasesApi.getOnnxDepsInstallStatus();
        if (!cancelled) update(state);
      } catch {
        if (!cancelled) update();
      }
    }, 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [install, update]);

  const startOnnxDepsInstall = async () => {
    if (!canInstall || depsInstalling) return;
    setStarting(true);
    setOpen(true);
    try {
      update(await knowledgeBasesApi.installOnnxDeps());
    } catch {
      update();
    }
  };

  return {
    depsInstalling,
    depsProgressOpen,
    depsProgress: Math.round((install?.progress ?? 0) * 100),
    depsStage: install?.status ?? "preparing",
    depsDetail: install?.detail ?? "",
    startOnnxDepsInstall,
    openDepsProgress: () => setOpen(true),
    dismissDepsProgressToBackground: () => setOpen(false),
  };
}
