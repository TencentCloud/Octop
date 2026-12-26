/**
 * Remote Browser page — octop-browser sessions (same backend as chat).
 *
 * UI matches the original Playwright page: install flow, address bar,
 * tab bar, canvas interaction, viewport / refresh controls.
 *
 * Frames arrive over WebSocket (/browser-stream/ws) instead of screenshot polling.
 */

import { RemoteBrowserStateProvider } from "./remoteBrowserContext";
import { RemoteBrowserView } from "./RemoteBrowserView";
import { useRemoteBrowserState } from "./useRemoteBrowserState";

export default function RemoteBrowserPage(
  props: Parameters<typeof useRemoteBrowserState>[0],
) {
  const state = useRemoteBrowserState(props);
  return (
    <RemoteBrowserStateProvider value={state}>
      <RemoteBrowserView />
    </RemoteBrowserStateProvider>
  );
}
