import { RemoteAndroidStateProvider } from "./remoteAndroidContext";
import { RemoteAndroidBody } from "./RemoteAndroidBody";
import { useRemoteAndroidPanels } from "./useRemoteAndroidPanels";
import { useRemoteAndroidSession } from "./useRemoteAndroidSession";

export default function RemoteAndroidPage(
  props: Parameters<typeof useRemoteAndroidPanels>[0],
) {
  const state = useRemoteAndroidSession(useRemoteAndroidPanels(props));
  return (
    <RemoteAndroidStateProvider value={state}>
      <RemoteAndroidBody />
    </RemoteAndroidStateProvider>
  );
}
