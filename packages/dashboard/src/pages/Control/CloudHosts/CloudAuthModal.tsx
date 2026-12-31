import TencentCloudAuthModal from "@/components/TencentCloudAuthModal";
import { useCloudHostsContext } from "./cloudHostsContext";
import { clearCache } from "./cloudHostsShared";

export function CloudAuthModal() {
  const { authOpen, setAuthOpen, status, loadStatus, setInstances } =
    useCloudHostsContext();

  return (
    <TencentCloudAuthModal
      open={authOpen}
      mode="bind"
      status={status}
      oauthFlow={status?.oauth_flow ?? "tccli"}
      showTccliImport
      onClose={() => setAuthOpen(false)}
      onBindSuccess={() => {
        clearCache();
        void loadStatus();
      }}
      onUnbindSuccess={() => {
        clearCache();
        void loadStatus();
        setInstances([]);
      }}
    />
  );
}
