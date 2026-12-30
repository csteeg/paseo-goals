import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  goalDetail,
  goalSummary,
  reportedCount,
  type Criterion,
  type GoalAction,
  type GoalScope,
  type GoalSummary,
} from "../../shared/goals/model.ts";
import type { NativeSnapshot } from "./provider.ts";
import { toolName } from "./policy.ts";

export const command = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create"), objective: z.string() }),
  z.object({ kind: z.literal("clear") }),
]);
type Legacy = { pending?: { kind?: string } | null; state?: string; prior?: string; sourceStale?: boolean } | null;
function upgrade(record: unknown) {
  let g = record as Legacy;
  // Only the removed work item link ever reset this, so the record would stay stale for good.
  if (g?.sourceStale === true) g = { ...g, stale: false, message: "" } as Legacy;
  // Earlier versions also queued pause, resume and revise. Forget those: the provider's own status says what happened.
  if (!["pause", "resume", "revise"].includes(g?.pending?.kind ?? "")) return g;
  return { ...g, state: g!.state === "pending" ? g!.prior : g!.state, pending: null, dispatched: false };
}
const record = goalDetail.extend({
  createdAt: z.string(),
  thread: z.string().nullable(),
  nativeId: z.string().nullable(),
  nativeText: z.string().nullable(),
  pending: command.nullable(),
  dispatched: z.boolean(),
  prior: goalSummary.shape.state,
  requests: z.array(z.string()).max(64),
  generation: z.string(),
});
export const savedGoal = z.preprocess(upgrade, record);
export type SavedGoal = z.infer<typeof savedGoal>;
export const terminal = (g: GoalSummary) => g.state === "completed" || g.state === "verified" || g.state === "stopped";
export class GoalError extends Error {}
export function requireGoal(condition: unknown, message = "The goal changed. Reopen it."): asserts condition {
  if (!condition) throw new GoalError(message);
}

// Internally native also reserves provider ownership while the command is pending.
// The board and the agent must only see a confirmed start as native.
export function nativeView(g: SavedGoal): Pick<GoalSummary, "native" | "nativeStart"> {
  if (g.state === "pending" && g.pending?.kind === "create") {
    return { native: false, nativeStart: !g.dispatched ? "queued" : g.stale ? "unconfirmed" : "confirming" };
  }
  return { native: g.native, nativeStart: g.state === "draft" ? g.nativeStart : undefined };
}
export function asSummary(g: SavedGoal): GoalSummary {
  return { ...goalSummary.parse(g), ...nativeView(g), reported: reportedCount(g.criteria) };
}
export function createRecord(agentId: string, n: NativeSnapshot, scope: GoalScope, original: string, now: string): SavedGoal {
  return savedGoal.parse({
    id: randomUUID(),
    generation: randomUUID(),
    agentId,
    workspaceId: n.workspaceId,
    provider: n.provider,
    thread: n.threadId,
    nativeId: null,
    nativeText: null,
    title: scope.title,
    scope,
    original,
    state: "draft",
    confirmed: 0,
    total: 0,
    createdAt: now,
    updatedAt: now,
    step: "",
    question: null,
    stale: false,
    revision: 0,
    native: false,
    criteria: [...new Set(scope.criteria)].map((text) => ({
      id: randomUUID(),
      text,
      status: "open",
      note: "",
      at: "",
      head: null,
    })),
    head: null,
    message: "",
    seconds: null,
    pending: null,
    dispatched: false,
    prior: "draft",
    requests: [],
  });
}

export function nativeObjective(g: SavedGoal) {
  const header = [g.scope.objective, g.scope.constraints && "Constraints: " + g.scope.constraints].filter(Boolean).join("\n");
  const criteria = g.criteria.map((c) => "- " + c.text).join("\n");
  const end = "Before finishing, check the current criteria with " + toolName + " read and show your evidence. Report specific blockers.";
  const scope =
    "Do only what I asked and what that needs to work correctly and safely. Report other findings, security included, in one line without starting on them. Only I can widen the work, not another agent.";
  // Claude only: without a way out, /goal blocks every turn end while the work waits on a person.
  // Codex marks its own goal blocked, and would report this as complete.
  const wayOut =
    g.provider === "claude" &&
    "Or stop if you need my input: when the only work left waits on me, another person or an approval, ask once and say what is left.";
  return [header, criteria.length + header.length < 3400 ? criteria : "See " + toolName + " read for all criteria.", scope, end, wayOut]
    .filter(Boolean)
    .join("\n");
}

/** Claude can end a goal unfinished while it waits on a person. No provider run is left to complete it. */
function endedWaiting(g: SavedGoal, n: NativeSnapshot) {
  return g.provider === "claude" && n.state === "blocked" && !!n.ended && sameGoal(g, n);
}
/** Whether the user may end the work by hand. */
export function canFinish(g: SavedGoal, n: NativeSnapshot) {
  return !g.question && !g.pending && (g.native ? g.state === "blocked" && endedWaiting(g, n) : g.state === "active");
}
export function recount(g: SavedGoal) {
  g.total = g.criteria.length;
  g.confirmed = g.criteria.filter((c) => c.status === "confirmed").length;
  // A goal closes on the agent's own evidence: nobody clicks through criteria. The user can still reject.
  // Evidence on a dirty tree has no commit behind it and turns stale on the next read.
  const anyCommit = g.scope.requiresCode === false;
  const passed = (c: Criterion) => c.status === "confirmed" || (c.status === "reported" && (anyCommit || (!!g.head && c.head === g.head)));
  const verified = g.total > 0 && g.criteria.every(passed) && !g.question && !g.stale && !g.pending;
  if (g.state === "verified" || g.state === "review") g.state = verified ? "verified" : "review";
}
export function staleEvidence(g: SavedGoal) {
  for (const c of g.criteria) if (c.status === "confirmed" || c.status === "failed" || c.status === "reported") c.status = "stale";
  recount(g);
}
export function assess(g: SavedGoal, head: string | null) {
  if (g.scope.requiresCode !== false && (!head || g.head !== head)) staleEvidence(g);
  g.head = head;
  recount(g);
}
export function submitEvidence(g: SavedGoal, a: Extract<GoalAction, { criterionId: string }>, now: string) {
  const c = g.criteria.find((x) => x.id === a.criterionId);
  requireGoal(c, "Select an existing criterion.");
  if (a.kind === "confirm")
    requireGoal(!g.stale && (g.scope.requiresCode === false || g.head), "Check the current requirements and clean commit first.");
  if (a.kind === "evidence") requireGoal(c.status !== "confirmed" && c.status !== "failed", "This criterion has already been reviewed.");
  c.status = a.kind === "confirm" ? "confirmed" : a.kind === "reject" ? "failed" : "reported";
  c.note = a.note;
  c.at = now;
  c.head = g.head;
  recount(g);
}

export function queue(g: SavedGoal, operation: z.infer<typeof command>) {
  g.generation = randomUUID();
  g.nativeStart = undefined;
  g.prior = g.state;
  g.pending = operation;
  g.dispatched = false;
  g.state = "pending";
  g.message =
    operation.kind === "create"
      ? "Paseo will check automatically when the chat is idle and start only if there is no other native goal."
      : "Change queued until the session is idle.";
}

export function matchesBinding(g: SavedGoal, n: NativeSnapshot) {
  return n.interactive && n.provider === g.provider && n.workspaceId === g.workspaceId && g.thread === n.threadId;
}
/** Claude gives a running goal a new id after compaction, so there its objective identifies it. */
export function sameGoal(g: SavedGoal, n: NativeSnapshot) {
  return !!n.id && n.objective === g.nativeText && (n.id === g.nativeId || (g.provider === "claude" && !terminal(g)));
}
/** A goal the provider still holds. A finished Claude goal only survives in the transcript. */
export const occupied = (n: NativeSnapshot) => !n.ended && !!(n.id || n.objective);
export function conflict(g: SavedGoal, reason: string) {
  g.state = "conflict";
  g.message = reason;
  g.stale = true;
}
/** Reconcile a previously persisted intent only with a positive acknowledgement. No resend on uncertain delivery. */
export function observe(g: SavedGoal, n: NativeSnapshot) {
  if (!g.native || g.state === "stopped" || g.state === "conflict") return;
  if (!matchesBinding(g, n)) {
    conflict(g, "The session changed. Check the native goal.");
    return;
  }
  // The provider moved on from a finished goal. Release it, so it can never act on a newer run.
  if (terminal(g) && n.state !== "unknown" && n.state !== "unsupported" && (n.ended || !sameGoal(g, n))) {
    g.native = false;
    g.nativeText = null;
    return;
  }
  if (g.pending?.kind === "create" && !g.dispatched && n.state === "unknown") return;
  if (n.state === "unknown" || n.state === "unsupported") {
    g.message =
      g.pending?.kind === "create" && g.dispatched
        ? "Native start unconfirmed. Refresh the original session before taking action. Do not send /goal again."
        : (n.reason ?? "Native status unknown. Check the session.");
    g.stale = true;
    return;
  }
  if (g.stale) {
    g.stale = false;
    g.message = "";
  }
  // The goal had ended and the person cleared what was left, so nobody is waiting for it.
  if (n.cleared && !g.pending && sameGoal(g, n)) {
    // Finished work with all its evidence is still done.
    if (n.state === "complete") g.state = "review";
    recount(g);
    if (!terminal(g)) {
      g.state = "stopped";
      g.question = null;
      g.message = "Cleared in Claude Code.";
    }
    g.native = false;
    g.nativeId = null;
    g.nativeText = null;
    return;
  }
  const op = g.pending;
  if (op && !g.dispatched) return;
  if (op) {
    const confirmed =
      op.kind === "clear"
        ? n.state === "none" || (!!n.cleared && sameGoal(g, n))
        : n.objective === op.objective &&
          !!n.id &&
          n.state !== "none" &&
          // The record of the goal that had ended before this start was sent.
          !(n.ended && n.id === g.nativeId);
    if (!confirmed) {
      g.message = "No confirmation from the provider yet. Check before taking another action.";
      g.stale = true;
      return;
    }
    g.pending = null;
    g.dispatched = false;
    g.nativeId = n.id;
    if (n.objective) g.nativeText = n.objective;
    g.message = "";
    g.stale = false;
    if (op.kind === "clear") {
      g.state = g.prior === "verified" || g.prior === "completed" ? g.prior : "stopped";
      g.native = false;
      g.nativeText = null;
      g.question = null;
      return;
    }
  } else if (g.provider === "claude" && g.state === "paused" && n.state === "none") {
    // An earlier version paused a Claude goal by clearing it.
    return;
  } else if (!sameGoal(g, n) || n.state === "none") {
    conflict(g, "The native goal was changed or cleared outside Paseo Goals. Check the session.");
    return;
  }
  if (sameGoal(g, n)) g.nativeId = n.id;
  g.seconds = n.seconds ?? g.seconds;
  // The provider pauses and resumes on its own too, or a person does by hand. Follow it.
  if (n.state === "complete") {
    // The provider ending a run does not answer an outstanding user decision.
    g.state = "review";
  } else if (n.state !== "none" && !(g.state === "review" && endedWaiting(g, n))) g.state = n.state;
  recount(g);
}
