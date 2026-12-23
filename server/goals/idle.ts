import type { Host } from "./ports.ts";

// A completed turn can precede the idle snapshot. Listen only for this queued start.
// The service still checks the session, queue and provider again immediately before sending.
export function waitForIdle(p: Host, id: string, signal: AbortSignal, timeout = 60_000) {
  const ref = p.agents.ref(id);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let unsubscribe: (() => void) | undefined;
    const finish = (idle: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      unsubscribe?.();
      resolve(idle);
    };
    const cancel = () => finish(false);
    const timer = setTimeout(cancel, timeout);
    if (signal.aborted) return cancel();
    signal.addEventListener("abort", cancel, { once: true });
    const inspect = (agent: ReturnType<typeof ref.current>) => {
      if (!agent || agent.id !== id || agent.archivedAt || agent.status === "closed") return cancel();
      if (agent.status === "idle" && !agent.activeTurn && !agent.pendingPermissions?.length) finish(true);
    };
    try {
      unsubscribe = ref.subscribe((event) => (event.kind === "upsert" ? inspect(event.agent) : cancel()));
      if (settled) {
        unsubscribe();
        return;
      }
      void ref.refresh().then((r) => inspect(r?.agent ?? null), cancel);
    } catch {
      cancel();
    }
  });
}
