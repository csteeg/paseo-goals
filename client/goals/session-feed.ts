import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useCallback, useSyncExternalStore } from "react";
import type { GoalSummary, ResultCard } from "../../shared/goals/model.ts";
import { goalsWatch } from "../../shared/rpc/goals.ts";

type Feed = { goals: GoalSummary[]; result?: ResultCard; c4Available?: boolean };
const empty: Feed = { goals: [] };

// The pill and the optional chat footer share one subscription per visible session.
export function sessionFeed(client: PluginClientContext) {
  const sessions = new Map<string, { snapshot: Feed; listeners: Set<() => void>; stop: () => void }>();
  function useSession(host: string, agentId: string) {
    const key = JSON.stringify([host, agentId]);
    const listen = useCallback(
      (listener: () => void) => {
        let row = sessions.get(key);
        if (!row) {
          const entry = { snapshot: empty, listeners: new Set<() => void>(), stop: (): void => {} };
          row = entry;
          sessions.set(key, entry);
          const publish = (event: Feed) => {
            if (sessions.get(key) !== entry) return;
            entry.snapshot = event;
            for (const notify of entry.listeners) notify();
          };
          try {
            const handle = client.subscribe(goalsWatch, { agentId }, publish, { onClosed: () => publish(empty) });
            handle.ready.catch(() => publish(empty));
            entry.stop = handle;
          } catch {
            sessions.delete(key);
            throw new Error("Cannot subscribe to this session.");
          }
        }
        row.listeners.add(listener);
        return () => {
          row.listeners.delete(listener);
          if (!row.listeners.size && sessions.get(key) === row) {
            sessions.delete(key);
            row.stop();
          }
        };
      },
      [key, agentId],
    );
    return useSyncExternalStore(listen, () => sessions.get(key)?.snapshot ?? empty);
  }
  return useSession;
}
