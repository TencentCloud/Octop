import type { OctopAgent } from "../../../context/AgentContext";
import { isOwnedExpert } from "../../../utils/sharedExpert";

/** Local experts and teams the current user can edit. Remote agents stay read-only. */
export function canEditExpertFromChat(agent: OctopAgent): boolean {
  return isOwnedExpert(agent) && !agent.bridge;
}
