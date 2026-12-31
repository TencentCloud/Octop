/**
 * Admin → Users page (plan §14.7).
 *
 * List all users with role/disabled toggles, password reset, delete.
 * Card and table views (default table). The view switcher + refresh +
 * new-user buttons live in a content-area toolbar (mirrors the Experts
 * page layout). Each row/card shows agent count; click opens a drawer
 * with that user's agents.
 *
 * Endpoints (all require admin role; backend returns 403 otherwise):
 *   GET    /api/users
 *   POST   /api/users
 *   POST   /api/users/batch
 *   PATCH  /api/users/{id}
 *   POST   /api/users/{id}/reset-password
 *   DELETE /api/users/{id}
 */

import { UsersListStateProvider } from "./usersListContext";
import { useUsersListState } from "./useUsersListState";
import { UserCreateSheet } from "./UserCreateSheet";
import { UserEditSheet } from "./UserEditSheet";
import { UsersListBody } from "./UsersListBody";

export {
  permFullLabel,
  policyPayload,
  rolePoliciesFromForm,
  type PermissionCatalogItem,
  type PolicyFormValues,
} from "./userListModel";
export { ResourcePolicyFields } from "./ResourcePolicyFields";
export {
  CollapsiblePermissionsField,
  PermissionCheckboxPicker,
} from "./UserPermissionFields";

export default function UsersListPanel() {
  const state = useUsersListState();
  return (
    <UsersListStateProvider value={state}>
      <UsersListBody />
      <UserCreateSheet />
      <UserEditSheet />
    </UsersListStateProvider>
  );
}
