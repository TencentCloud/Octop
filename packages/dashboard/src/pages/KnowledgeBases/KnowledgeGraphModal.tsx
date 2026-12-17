import type { Props } from "./useKnowledgeGraphModel";
import { useKnowledgeGraphModel } from "./useKnowledgeGraphModel";
import { KnowledgeGraphView } from "./KnowledgeGraphPanel";

export default function KnowledgeGraphModal(props: Props) {
  const kbPage = useKnowledgeGraphModel(props);
  return <KnowledgeGraphView kbPage={kbPage} />;
}
