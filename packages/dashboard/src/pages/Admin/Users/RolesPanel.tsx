import { RolesStateProvider } from "./rolesContext";
import { RolesPanelView } from "./RolesPanelView";
import { useRolesState } from "./useRolesState";

export { buildRolePatchPayload } from "./useRolesState";

export default function RolesPanel() {
  const state = useRolesState();
  return (
    <RolesStateProvider value={state}>
      <RolesPanelView />
    </RolesStateProvider>
  );
}
