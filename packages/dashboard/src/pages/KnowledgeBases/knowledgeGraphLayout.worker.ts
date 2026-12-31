import { layoutGraph } from "./knowledgeGraphLayout";

self.onmessage = (event: MessageEvent<Parameters<typeof layoutGraph>>) => {
  self.postMessage(layoutGraph(...event.data));
};
