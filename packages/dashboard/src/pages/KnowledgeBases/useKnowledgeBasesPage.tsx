import { useKnowledgeBasesState } from "./useKnowledgeBasesState";
import { useKnowledgeBasesDerived } from "./useKnowledgeBasesDerived";
import { useKnowledgeBasesLoaders } from "./useKnowledgeBasesLoaders";
import { useKnowledgeBasesBaseActions } from "./useKnowledgeBasesBaseActions";
import { useKnowledgeFeatureActions } from "./useKnowledgeFeatureActions";
import { useKnowledgeDocumentActions } from "./useKnowledgeDocumentActions";
import { useKnowledgePreviewActions } from "./useKnowledgePreviewActions";

export function useKnowledgeBasesPage() {
  const state = useKnowledgeBasesState();
  const derived = useKnowledgeBasesDerived(state);
  const loaders = useKnowledgeBasesLoaders({ ...state, ...derived });
  const base = useKnowledgeBasesBaseActions({
    ...state,
    ...derived,
    ...loaders,
  });
  const feature = useKnowledgeFeatureActions({
    ...state,
    ...derived,
    ...loaders,
  });
  const docs = useKnowledgeDocumentActions({
    ...state,
    ...derived,
    ...loaders,
    ...base,
  });
  const preview = useKnowledgePreviewActions({
    ...state,
    ...derived,
    ...loaders,
    ...base,
    ...docs,
  });
  return {
    ...state,
    ...derived,
    ...loaders,
    ...base,
    ...feature,
    ...docs,
    ...preview,
  };
}

export type KnowledgeBasesPageModel = ReturnType<typeof useKnowledgeBasesPage>;
