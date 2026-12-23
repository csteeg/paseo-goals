import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { sensitive } from "./policy.ts";
import { setTimeout as wait } from "node:timers/promises";
import { claudeState, codexState, TranscriptChanging, TranscriptLimit, type ObservedGoal } from "./provider-state.ts";

type Host = PluginHandlerContext["paseo"];
export type NativeSnapshot = {
  provider: string;
  workspaceId: string | null;
  threadId: string | null;
  interactive: boolean;
  busy: boolean;
  state: ObservedGoal["state"] | "unknown" | "none" | "unsupported";
  id: string | null;
  objective: string | null;
  seconds: number | null;
  reason?: string;
  retryable?: boolean;
};
export type NativeCommand = { kind: "create" | "revise"; objective: string } | { kind: "pause" | "resume" | "clear" };

// Only for transient failures before ref.send. Delivery errors always return an unknown snapshot.
export class NativeNotReady extends Error {}

const absent = { id: null, objective: null, seconds: null };
const unavailable = "Could not reliably read the native goal.";
const changed = "The session or goal changed. Refresh its status.";
const uncertain = "Delivery was not confirmed. Check the native goal before continuing.";
const unknown = (base: NativeSnapshot, reason: string): NativeSnapshot => ({ ...base, ...absent, state: "unknown", reason });

export async function bounded<T>(pending: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(unavailable)), 4000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Never return an SDK, filesystem or SQLite error. It might contain a prompt, absolute path or credentials.
export async function readNative(paseo: Host, agentId: string): Promise<NativeSnapshot> {
  const snapshot: NativeSnapshot = {
    provider: "",
    workspaceId: null,
    threadId: null,
    interactive: false,
    busy: true,
    state: "unknown",
    ...absent,
  };
  try {
    const ref = paseo.agents.ref(agentId);
    const agent = (await bounded(ref.refresh()))?.agent;
    if (!agent || agent.id !== agentId) return unknown(snapshot, unavailable);
    const runtime = agent.runtimeInfo;
    const saved = agent.persistence;
    snapshot.provider = agent.provider;
    snapshot.workspaceId = agent.workspaceId ?? null;
    snapshot.threadId = runtime?.sessionId || saved?.sessionId || null;
    snapshot.busy = agent.status !== "idle" || !!agent.activeTurn || !!agent.pendingPermissions?.length;
    // The open hook has no parent id. The caller also checks lifecycle metadata on the actual tool call.
    snapshot.interactive = !(
      agent.archivedAt ||
      agent.background ||
      agent.internal ||
      agent.providerUnavailable ||
      ("parentAgentId" in agent && agent.parentAgentId) ||
      agent.status === "closed"
    );
    if (!snapshot.interactive) return unknown(snapshot, unavailable);
    if (agent.provider !== "codex" && agent.provider !== "claude") return { ...snapshot, state: "unsupported" };
    if (
      !snapshot.threadId ||
      (saved && saved.provider !== agent.provider) ||
      (runtime && runtime.provider !== agent.provider) ||
      (runtime?.sessionId && saved?.sessionId && runtime.sessionId !== saved.sessionId)
    )
      return { ...unknown(snapshot, changed), retryable: false };
    const { config } = await bounded(paseo.config.get());
    const environment = config.providers[agent.provider]?.env;
    const env = { ...process.env };
    for (const [key, value] of Object.entries(environment ?? {})) {
      if (typeof value === "string") env[key] = value;
    }
    const observed =
      agent.provider === "codex" ? await codexState(snapshot.threadId, env) : await claudeState(snapshot.threadId, agent.cwd, env);
    if (observed && sensitive(observed.objective)) return { ...unknown(snapshot, unavailable), retryable: false };
    if (observed) return { ...snapshot, ...observed };
    return { ...snapshot, state: "none" };
  } catch (error) {
    if (error instanceof TranscriptLimit)
      return unknown(
        { ...snapshot, retryable: false },
        "Claude’s session history exceeds the safe read limit. Check the original Claude session for an existing goal.",
      );
    if (error instanceof TranscriptChanging)
      return unknown(snapshot, "Claude is still updating the session history. Check again when this turn ends.");
    if (snapshot.provider === "claude")
      return unknown(snapshot, "Paseo could not verify the goal in this Claude profile’s session history.");
    if (snapshot.provider === "codex") return unknown(snapshot, "Paseo could not verify the goal in this Codex profile’s local database.");
    return unknown(snapshot, unavailable);
  }
}

function sameSession(left: NativeSnapshot, right: NativeSnapshot) {
  return (
    left.interactive &&
    right.interactive &&
    left.provider === right.provider &&
    left.workspaceId === right.workspaceId &&
    !!left.threadId &&
    left.threadId === right.threadId
  );
}

function objectiveText(value: string) {
  const text = value.trim();
  if (
    sensitive(text) ||
    !text ||
    text.length > 4000 ||
    text.includes("\0") ||
    /^(clear|off|reset|stop|none|cancel|pause|resume)$/i.test(text)
  )
    throw new Error("Enter a clear objective of up to 4,000 characters.");
  return text;
}

function argument(before: NativeSnapshot, command: NativeCommand) {
  if ("objective" in command) {
    const text = objectiveText(command.objective);
    if (command.kind === "create" ? before.state !== "none" : before.state !== "active" || text === before.objective)
      throw new Error(changed);
    return text;
  }
  if (!before.id || !before.objective || before.state === "unknown" || before.state === "unsupported" || before.state === "none")
    throw new Error(changed);
  if (command.kind === "clear") return "clear";
  if (command.kind === "pause" && before.state === "active") return before.provider === "claude" ? "clear" : "pause";
  if (command.kind === "resume" && before.provider === "claude" && before.state === "blocked") return objectiveText(before.objective);
  if (command.kind === "resume" && before.provider === "codex" && (before.state === "paused" || before.state === "blocked"))
    return "resume";
  throw new Error(changed);
}

/** Called only after recording the pending operation. A rejected preflight never dispatched.
 * Once sent, only a new observation can confirm success. Never retry a send on timeout. */
export async function changeNative(
  paseo: Host,
  agentId: string,
  expected: NativeSnapshot,
  command: NativeCommand,
  canWrite: () => Promise<boolean>,
): Promise<NativeSnapshot> {
  if (!expected.interactive || !expected.threadId || (expected.provider !== "codex" && expected.provider !== "claude"))
    throw new Error(changed);
  const arg = argument(expected, command);
  const ref = paseo.agents.ref(agentId);
  let advertised: boolean;
  let queued: boolean;
  try {
    const commands = await bounded(ref.commands());
    const entries = commands.commands.filter((item) => item.name === "goal");
    advertised =
      commands.agentId === agentId &&
      !commands.error &&
      entries.length === 1 &&
      (entries[0]?.kind === "command" || (expected.provider === "claude" && entries[0]?.kind === "skill"));
    const queue = await bounded(ref.queue.list({ timeout: 3000 }));
    queued = queue.held || queue.items.length > 0;
  } catch {
    throw new NativeNotReady(unavailable);
  }
  if (!advertised) throw new Error("The provider does not advertise a usable /goal command.");
  const current = await readNative(paseo, agentId);
  if (
    command.kind === "create" &&
    sameSession(expected, current) &&
    current.retryable !== false &&
    current.state === "unknown" &&
    !current.id &&
    !current.objective
  )
    throw new NativeNotReady(unavailable);
  if (
    !sameSession(expected, current) ||
    current.id !== expected.id ||
    current.objective !== expected.objective ||
    current.state !== expected.state
  )
    throw new Error(changed);
  if (queued || current.busy) throw new NativeNotReady("The agent or queue is busy. Wait until the agent is idle.");
  if (!(await canWrite())) throw new Error(changed);
  try {
    await bounded(ref.send("/goal " + arg, { activeTurnBehavior: "steer" }));
    for (const delay of [0, 100, 250, 500, 1000]) {
      if (delay) await wait(delay);
      const next = await readNative(paseo, agentId);
      if (!sameSession(current, next)) break;
      if (arg === "clear") {
        if (next.state === "none") return next;
      } else if ("objective" in command || (command.kind === "resume" && current.provider === "claude")) {
        if (next.state === "active" && next.objective === arg && next.id) return next;
      } else if (next.id === current.id && next.objective === current.objective && next.state === (arg === "pause" ? "paused" : "active"))
        return next;
      if (next.state === "unknown" || next.state === "unsupported") break;
    }
  } catch {
    // The daemon may already have accepted the message.
  }
  return unknown(current, uncertain);
}
