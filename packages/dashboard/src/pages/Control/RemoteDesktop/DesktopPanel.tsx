import { DesktopPanelStateProvider } from "./desktopPanelContext";
import { DesktopPanelBody } from "./DesktopPanelBody";
import { useDesktopPanelState } from "./useDesktopPanelState";

export default function DesktopPanel(
  props: Parameters<typeof useDesktopPanelState>[0],
) {
  const state = useDesktopPanelState(props);
  return (
    <DesktopPanelStateProvider value={state}>
      <DesktopPanelBody />
    </DesktopPanelStateProvider>
  );
}
