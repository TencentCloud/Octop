import "./cloudHosts.css";

import { CloudHostsStateProvider } from "./cloudHostsContext";
import { CloudHostsView } from "./CloudHostsView";
import { useCloudHostsState } from "./useCloudHostsState";

export default function CloudHostsPage(
  props: Parameters<typeof useCloudHostsState>[0],
) {
  const state = useCloudHostsState(props);
  return (
    <CloudHostsStateProvider value={state}>
      <CloudHostsView />
    </CloudHostsStateProvider>
  );
}
