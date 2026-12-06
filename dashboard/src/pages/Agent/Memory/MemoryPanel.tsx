import { useLocation, useNavigate } from "react-router-dom";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { memoryPaths, type MemoryArea } from "../../../routes/memoryPaths";
import { userCan } from "../../../utils/permissions";
import MemoryWorkspace from "./MemoryWorkspace";

interface Props {
  agentId: string | null;
  fill?: boolean;
  mcpAccess?: { active: boolean; onChange: (active: boolean) => void };
}

export default function MemoryEntry({ agentId, fill, mcpAccess }: Props) {
  const user = useCurrentUser();
  const location = useLocation();
  const navigate = useNavigate();
  const canUseMemory = userCan(user, "memory");
  const canManageDefaults = userCan(user, "memory_defaults");
  if (!canUseMemory && !canManageDefaults) return null;

  const path = location.pathname.replace(/\/$/, "");
  const legacyLibrary =
    path === "/personalization/memory" &&
    new URLSearchParams(window.location.search).get("view") === "focus";
  const match = (Object.keys(memoryPaths) as MemoryArea[]).find(
    (key) => memoryPaths[key] === path,
  );
  const area = !canUseMemory
    ? "global"
    : mcpAccess?.active
    ? "mcp"
    : match ?? (legacyLibrary ? "library" : "overview");

  return (
    <MemoryWorkspace
      key={agentId}
      agentId={agentId}
      fill={fill}
      area={area}
      canUseMemory={canUseMemory}
      canManageDefaults={canManageDefaults}
      onNavigate={(next, anchor) =>
        navigate(
          {
            pathname: memoryPaths[next],
            search: location.search,
            hash: anchor ?? (location.hash === "#profile" ? "" : location.hash),
          },
          { replace: next === area && anchor !== undefined },
        )
      }
    />
  );
}
