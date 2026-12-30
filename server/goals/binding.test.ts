import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { Goals, type GoalDeps } from "./service.ts";
import { transcriptGoal } from "./provider-state.ts";
import { createRecord, recount } from "./state.ts";
import type { Host, Preferences } from "./ports.ts";
import type { NativeCommand, NativeSnapshot } from "./provider.ts";
import type { GoalAction, GoalDetail } from "../../shared/goals/model.ts";

const create = {
  kind: "create",
  original: "Deploy it",
  scope: {
    title: "Deploy",
    objective: "Deploy the service",
    constraints: "",
    criteria: ["It answers"],
    checkPr: false,
    requiresCode: false,
  },
} satisfies GoalAction;

async function setup(t: TestContext, provider: "claude" | "codex") {
  const folder = await mkdtemp(join(tmpdir(), "paseo-goals-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const prefs: Preferences = { goalMode: "smart" };
  const agent = { id: "test", provider, labels: {}, metadata: {}, workspaceId: "w", cwd: folder };
  const queue = { list: async () => ({ held: false, items: [] }) };
  const host = { agents: { ref: () => ({ refresh: async () => ({ agent }), queue, send: async () => {} }) } } as unknown as Host;
  const native: NativeSnapshot = {
    state: "none",
    id: null,
    objective: null,
    seconds: null,
    interactive: true,
    busy: false,
    provider,
    threadId: "session",
    workspaceId: "w",
  };
  const sent: NativeCommand["kind"][] = [];
  const objectives: string[] = [];
  const delivery = { confirmed: true };
  const deps: GoalDeps = {
    folder,
    settings: async () => prefs,
    owned: async () => true,
    read: async () => ({ ...native }),
    change: async (_host, _agent, _before, command) => {
      sent.push(command.kind);
      if (!delivery.confirmed) return { ...native, state: "unknown" };
      if (command.kind === "pause") Object.assign(native, { id: null, objective: null, state: "none" });
      if ("objective" in command) objectives.push(command.objective);
      if ("objective" in command) Object.assign(native, { id: randomUUID(), objective: command.objective, state: "active", ended: false });
      return { ...native };
    },
  };
  const goals = new Goals(deps);
  let last: GoalDetail | null = null;
  async function apply(action: GoalAction) {
    const reply = await goals.change(host, {
      agentId: "test",
      requestId: randomUUID(),
      id: action.kind === "create" ? undefined : last?.id,
      revision: action.kind === "create" ? 0 : (last?.revision ?? 0),
      action,
    });
    return (last = reply.goal!);
  }
  // The same call as the agent's tool makes, with the agent's rights.
  const asAgent = async (action: GoalAction) => {
    const via = { nonce: goals.opened("test", false), mode: "smart" as const };
    const request = {
      agentId: "test",
      requestId: randomUUID(),
      ...(action.kind === "create" ? { revision: 0 } : { id: last!.id, revision: last!.revision }),
      action,
    };
    return (last = (await goals.change(host, request, via)).goal!);
  };
  const read = async () => (last = (await goals.read(host, "test")).goal!);
  const idle = (success = true) => goals.afterTurn(host, "test", success);
  const outOfTime = (busy: boolean) => goals.failStart("test", goals.queuedStart("test")!, busy);
  const use = (goal: GoalDetail) => (last = goal);
  const get = async (id: string) => (await goals.read(host, "test", id)).goal!;
  return { apply, asAgent, read, idle, outOfTime, use, get, native, sent, objectives, delivery, prefs };
}

test("a Claude goal keeps its binding when compaction gives it a new id", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  f.native.id = randomUUID();
  assert.equal((await f.read()).state, "active");
  assert.equal((await f.apply({ kind: "pause" })).state, "paused");
  assert.deepEqual(f.sent, ["create", "pause"]);
});

test("a finished Claude goal stops without /goal clear and leaves the session free", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  Object.assign(f.native, { state: "complete", ended: true });
  assert.equal((await f.read()).state, "review");
  const stopped = await f.apply({ kind: "stop" });
  assert.equal(stopped.state, "stopped");
  assert.equal(stopped.message, "Stopped.");
  await f.apply(create);
  assert.deepEqual(f.sent, ["create", "create"]);
});

test("a command queued during the turn that finished the goal is dropped, not a conflict", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  f.native.busy = true;
  await f.apply({ kind: "pause" });
  Object.assign(f.native, { state: "complete", ended: true, busy: false });
  await f.idle();
  assert.equal((await f.read()).state, "review");
  assert.deepEqual(f.sent, ["create"]);
});

test("a Codex goal that was paused and resumed outside the plugin stays bound", async (t) => {
  const f = await setup(t, "codex");
  await f.apply(create);
  f.native.state = "paused";
  await f.idle();
  assert.equal((await f.read()).state, "paused");
  f.native.state = "active";
  await f.idle();
  assert.equal((await f.read()).state, "active");
});

test("a met or impossible Claude goal reads as ended, a capped one does not", () => {
  const line = (flags: object) =>
    JSON.stringify({
      type: "attachment",
      uuid: randomUUID(),
      sessionId: "session",
      isSidechain: false,
      attachment: { type: "goal_status", condition: "Done", met: false, ...flags },
    });
  const start = line({ sentinel: true });
  const read = (...lines: string[]) => transcriptGoal("session", [start, ...lines], true);
  assert.equal(read(line({ met: true }))?.ended, true);
  assert.equal(read(line({ met: true, unfinished: true }))?.ended, true);
  assert.equal(read(line({ failed: true }))?.ended, true);
  const cap = JSON.stringify({ type: "system", sessionId: "session", content: "A hook blocked the turn from ending" });
  assert.equal(read(line({}), cap)?.ended, undefined);
  // A new start marker after compaction is a running goal again.
  assert.equal(read(line({}), line({ sentinel: true }))?.ended, undefined);
});

test("stopping an old finished goal never clears a newer run with the same objective", async (t) => {
  const f = await setup(t, "claude");
  f.prefs.verification = "off";
  await f.apply(create);
  Object.assign(f.native, { state: "complete", ended: true });
  await f.idle();
  const old = await f.read();
  assert.equal(old.state, "completed");
  const newer = await f.apply(create);
  f.use(await f.get(old.id));
  // Refused or applied locally, either way the newer run is left alone.
  await f.apply({ kind: "stop" }).catch(() => {});
  assert.deepEqual(f.sent, ["create", "create"]);
  assert.equal((await f.get(newer.id)).state, "active");
});

test("a revision that the goal ended before is kept as a draft, not shown as completed", async (t) => {
  const f = await setup(t, "claude");
  f.prefs.verification = "off";
  const g = await f.apply(create);
  f.native.busy = true;
  await f.apply({ kind: "revise", reason: "More", scope: { ...g.scope, objective: "Deploy and verify" } });
  Object.assign(f.native, { state: "complete", ended: true, busy: false });
  await f.idle();
  assert.equal((await f.read()).state, "draft");
  assert.deepEqual(f.sent, ["create"]);
});

test("a pause queued before the block cap still pauses the goal", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  f.native.busy = true;
  await f.apply({ kind: "pause" });
  Object.assign(f.native, { state: "blocked", busy: false });
  await f.idle();
  assert.equal((await f.read()).state, "paused");
  assert.deepEqual(f.sent, ["create", "pause"]);
});

test("stop does not claim Stopped while a sent /goal may still arrive", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  await f.apply({ kind: "pause" });
  await f.read();
  f.delivery.confirmed = false;
  await f.apply({ kind: "resume" });
  assert.notEqual((await f.apply({ kind: "stop" })).message, "Stopped.");
});

test("an unconfirmed start is not confirmed by the previous, ended goal", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  Object.assign(f.native, { state: "complete", ended: true });
  await f.idle();
  await f.read();
  await f.apply({ kind: "stop" });
  f.delivery.confirmed = false;
  await f.apply(create);
  assert.equal((await f.read()).state, "pending");
});

test("a Codex goal that blocks before a queued pause shows as blocked, not as a conflict", async (t) => {
  const f = await setup(t, "codex");
  await f.apply(create);
  f.native.busy = true;
  await f.apply({ kind: "pause" });
  Object.assign(f.native, { state: "blocked", busy: false });
  await f.idle();
  assert.equal((await f.read()).state, "blocked");
  assert.deepEqual(f.sent, ["create"]);
});

test("a dropped Codex revision says to clear the finished goal first", async (t) => {
  const f = await setup(t, "codex");
  const g = await f.apply(create);
  f.native.busy = true;
  await f.apply({ kind: "revise", reason: "More", scope: { ...g.scope, objective: "Deploy and verify" } });
  Object.assign(f.native, { state: "complete", busy: false });
  await f.idle();
  const draft = await f.read();
  assert.equal(draft.state, "draft");
  assert.match(draft.message, /\/goal clear/);
});

const evidence = (g: GoalDetail): GoalAction => ({ kind: "evidence", criterionId: g.criteria[0]!.id, note: "curl returned 200" });

test("a finished goal closes on the agent's evidence, and the user can still reject it", async (t) => {
  const f = await setup(t, "claude");
  const g = await f.apply(create);
  await f.apply(evidence(g));
  Object.assign(f.native, { state: "complete", ended: true });
  await f.idle();
  const done = await f.read();
  assert.equal(done.state, "verified");
  assert.equal(done.confirmed, 0);
  const rejected = await f.apply({ kind: "reject", criterionId: g.criteria[0]!.id, note: "It returns 500" });
  assert.equal(rejected.state, "review");
});

test("a finished goal without evidence waits, and closes once the evidence arrives", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  Object.assign(f.native, { state: "complete", ended: true });
  await f.idle();
  const waiting = await f.read();
  assert.equal(waiting.state, "review");
  assert.equal((await f.apply(evidence(waiting))).state, "verified");
});

test("the independent level does not close on the agent's evidence alone", async (t) => {
  const f = await setup(t, "claude");
  f.prefs.verification = "independent";
  const g = await f.apply(create);
  await f.apply(evidence(g));
  Object.assign(f.native, { state: "complete", ended: true });
  await f.idle();
  assert.equal((await f.read()).state, "review");
});

test("answering a question asks for new evidence before the goal closes", async (t) => {
  const f = await setup(t, "codex");
  const g = await f.apply(create);
  await f.apply(evidence(g));
  await f.apply({ kind: "step", step: "Deployed", question: "Also delete the old data?" });
  f.native.state = "complete";
  await f.idle();
  assert.equal((await f.read()).state, "review");
  const answered = await f.apply({ kind: "answer", answer: "Yes" });
  assert.equal(answered.state, "review");
  assert.equal(answered.criteria[0]!.status, "open");
  assert.equal((await f.apply(evidence(answered))).state, "verified");
});

test("a code goal only closes on evidence tied to the current commit", () => {
  const scope = { title: "T", objective: "O", constraints: "", criteria: ["C"], checkPr: false, requiresCode: true };
  const n = { provider: "claude", workspaceId: "w", threadId: "s" } as NativeSnapshot;
  const close = (head: string | null, evidenceHead: string | null) => {
    const g = createRecord("a", n, scope, "O", null, new Date(0).toISOString());
    g.criteria = [{ id: "c", text: "C", source: "user", status: "reported", note: "n", at: "", head: evidenceHead }];
    Object.assign(g, { state: "review", verification: "basic", head });
    recount(g);
    return g.state;
  };
  assert.equal(close(null, null), "review");
  assert.equal(close("b", "a"), "review");
  assert.equal(close("b", "b"), "verified");
});

const revised: GoalAction = {
  kind: "revise",
  reason: "Asked for another goal",
  scope: { ...create.scope, objective: "Deploy to the new host" },
};

test("the agent can propose another goal while it is blocked or paused, and it continues once the user accepts", async (t) => {
  for (const [provider, stopped, sent] of [
    ["claude", { state: "blocked", ended: true }, ["create", "create"]],
    ["claude", { state: "blocked" }, ["create", "revise"]],
    ["claude", "pause", ["create", "pause", "create"]],
    ["codex", { state: "blocked" }, ["create", "revise"]],
    ["codex", { state: "paused" }, ["create", "revise"]],
  ] as const) {
    const f = await setup(t, provider);
    await f.apply(create);
    if (stopped === "pause") await f.apply({ kind: "pause" });
    else Object.assign(f.native, stopped);
    const before = (await f.read()).state;
    assert.ok(before === "blocked" || before === "paused");
    const proposal = await f.asAgent(revised);
    assert.equal(proposal.state, before);
    assert.equal(proposal.scope.objective, "Deploy the service");
    await assert.rejects(f.asAgent({ kind: "acceptRevision" }), /does not allow/);
    assert.equal(f.objectives.length, 1);
    const accepted = await f.apply({ kind: "acceptRevision" });
    assert.equal(accepted.state, "active");
    assert.equal(accepted.scope.objective, "Deploy to the new host");
    assert.deepEqual(f.sent, sent);
    assert.match(f.objectives[1]!, /^Deploy to the new host\n/);
    assert.equal((await f.read()).state, "active");
  }
});

test("a declined proposal leaves a blocked goal as it was", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  Object.assign(f.native, { state: "blocked", ended: true });
  await f.read();
  await f.asAgent(revised);
  const declined = await f.apply({ kind: "dismissRevision" });
  assert.equal(declined.state, "blocked");
  assert.equal(declined.scope.objective, "Deploy the service");
  assert.deepEqual(f.sent, ["create"]);
});

test("an accepted change waits for the running turn, and Resume uses it when that turn fails", async (t) => {
  for (const [provider, ended, sent] of [
    ["claude", true, ["create", "create"]],
    ["claude", undefined, ["create", "revise"]],
    ["codex", undefined, ["create", "revise"]],
  ] as const) {
    for (const success of [true, false]) {
      const f = await setup(t, provider);
      await f.apply(create);
      Object.assign(f.native, { state: "blocked", ended, busy: true });
      await f.read();
      await f.asAgent(revised);
      assert.equal((await f.apply({ kind: "acceptRevision" })).state, "pending");
      assert.deepEqual(f.sent, ["create"]);
      f.native.busy = false;
      await f.idle(success);
      if (!success) {
        const kept = await f.read();
        assert.equal(kept.state, "blocked");
        if (!ended) assert.match(kept.message, /new version was not sent/);
        await f.apply({ kind: "resume" });
      }
      assert.equal((await f.read()).state, "active");
      assert.deepEqual(f.sent, sent);
      assert.match(f.objectives[1]!, /^Deploy to the new host\n/);
    }
  }
});

test("an accepted change survives a long turn, and one that made the goal active again", async (t) => {
  const long = await setup(t, "claude");
  await long.apply(create);
  Object.assign(long.native, { state: "blocked", ended: true, busy: true });
  await long.read();
  await long.asAgent(revised);
  await long.apply({ kind: "acceptRevision" });
  await long.outOfTime(true);
  assert.equal((await long.read()).state, "pending");
  long.native.busy = false;
  await long.idle();
  assert.equal((await long.read()).state, "active");
  assert.deepEqual(long.sent, ["create", "create"]);

  const active = await setup(t, "claude");
  await active.apply(create);
  Object.assign(active.native, { state: "blocked", busy: true });
  await active.read();
  await active.asAgent(revised);
  await active.apply({ kind: "acceptRevision" });
  Object.assign(active.native, { state: "active", busy: false });
  await active.idle();
  assert.equal((await active.read()).state, "active");
  assert.deepEqual(active.sent, ["create", "revise"]);
});

test("a restart that finds no free session goes back to blocked", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  Object.assign(f.native, { state: "blocked", ended: true, busy: true });
  await f.read();
  await f.apply({ kind: "resume" });
  await f.outOfTime(false);
  assert.equal((await f.read()).state, "blocked");
  assert.deepEqual(f.sent, ["create"]);
});

test("an accepted change does not start while the native status is unknown", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  Object.assign(f.native, { state: "blocked", ended: true });
  await f.read();
  await f.asAgent(revised);
  const { id, objective } = f.native;
  Object.assign(f.native, { state: "unknown", id: null, objective: null, ended: undefined });
  await assert.rejects(f.apply({ kind: "acceptRevision" }), /Refresh/);
  Object.assign(f.native, { state: "blocked", id, objective, ended: true });
  assert.equal((await f.read()).pendingScope?.objective, "Deploy to the new host");
  assert.equal((await f.apply({ kind: "acceptRevision" })).state, "active");
});

test("a goal the user cleared in Claude Code closes and makes room for a new one", async (t) => {
  for (const before of ["active", "blocked", "review", "queued", "accepted"] as const) {
    const f = await setup(t, "claude");
    await f.apply(create);
    if (before === "blocked" || before === "accepted") Object.assign(f.native, { state: "blocked", ended: true });
    if (before === "review") Object.assign(f.native, { state: "complete", ended: true });
    await f.read();
    if (before === "accepted") {
      await f.asAgent(revised);
      f.native.busy = true;
      assert.equal((await f.apply({ kind: "acceptRevision" })).state, "pending");
    }
    if (before === "queued") {
      f.native.busy = true;
      await f.apply({ kind: "pause" });
    }
    Object.assign(f.native, { state: "none", id: null, objective: null, ended: undefined, busy: false });
    await f.idle();
    const cleared = await f.read();
    assert.equal(cleared.state, "stopped");
    assert.equal(cleared.stale, false);
    assert.equal(cleared.message, "Cleared in Claude Code.");
    assert.equal((await f.apply(create)).state, "active");
    assert.deepEqual(f.sent, ["create", "create"]);
  }
});

test("a refused change names a step the reader can take", async (t) => {
  const f = await setup(t, "codex");
  await f.apply(create);
  await assert.rejects(f.asAgent(create), /kind=revise/);
  f.native.state = "limited";
  await f.read();
  await assert.rejects(f.asAgent(revised), /provider limit/);
  Object.assign(f.native, { state: "active", id: "other", objective: "Another goal" });
  assert.equal((await f.read()).state, "conflict");
  await assert.rejects(f.asAgent(revised), /Unlink locally/);
});
