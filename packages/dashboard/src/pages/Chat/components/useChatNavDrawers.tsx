import { lazy, Suspense, useCallback, useState } from "react";
import type { ChatNavScope } from "../utils/chatNavScope";

const ChatNavDrawers = lazy(() =>
  import("./ChatNavDrawers").then((mod) => ({
    default: mod.ChatNavDrawers,
  })),
);

/** Right-hand create drawers for the chat nav. No route change. */
export function useChatNavDrawers() {
  const [scope, setScope] = useState<ChatNavScope | null>(null);
  const open = useCallback((next: ChatNavScope) => setScope(next), []);
  const close = useCallback(() => setScope(null), []);
  return { open, close, scope };
}

/** Loads the create drawers the first time one opens, then keeps them mounted. */
export function ChatNavDrawerHost({
  scope,
  onClose,
}: {
  scope: ChatNavScope | null;
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(Boolean(scope));
  if (scope && !mounted) setMounted(true);
  if (!mounted) return null;
  return (
    <Suspense fallback={null}>
      <ChatNavDrawers scope={scope} onClose={onClose} />
    </Suspense>
  );
}
