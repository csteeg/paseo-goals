import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { Goals, type GoalDeps } from "./service.ts";
import { toolInstructions } from "./instructions.ts";
import { transcriptGoal } from "./provider-state.ts";
import { createRecord, recount } from "./state.ts";
import type { Host, Preferences } from "./ports.ts";
import type { NativeCommand, NativeSnapshot } from "./provider.ts";
import type { GoalAction, GoalDetail } from "../../shared/goals/model.ts";

const create: GoalAction = {
  kind: "create",
  original: "Deploy it",
  scope: {
    title: "Deploy",
    objective: "Deploy the service",
    constraints: "",
    criteria: ["It answers"],
    requiresCode: false,
  },
};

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
  const delivery = { confirmed: true };
  const deps: GoalDeps = {
    folder,
    settings: async () => prefs,
    owned: async () => true,
    read: async () => ({ ...native }),
    change: async (_host, _agent, _before, command) => {
      sent.push(command.kind);
      if (!delivery.confirmed) return { ...native, state: "unknown" };
      if (command.kind === "clear") Object.assign(native, { id: null, objective: null, state: "none" });
      if (command.kind === "create")
        Object.assign(native, { id: randomUUID(), objective: command.objective, state: "active", ended: false });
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
  const read = async () => (last = (await goals.read(host, "test")).goal!);
  const idle = () => goals.afterTurn(host, "test", true);
  const use = (goal: GoalDetail) => (last = goal);
  const get = async (id: string) => (await goals.read(host, "test", id)).goal!;
  const reply = () => goals.read(host, "test");
  // The same report as `apply`, but through the agent's tool.
  async function report(action: GoalAction) {
    const via = { nonce: goals.opened("test", false), mode: "smart" as const };
    const request = { agentId: "test", requestId: randomUUID(), id: last!.id, revision: last!.revision, action };
    return (last = (await goals.change(host, request, via)).goal!);
  }
  return { apply, read, reply, report, idle, use, get, native, sent, delivery, prefs };
}

test("a Claude goal keeps its binding when compaction gives it a new id", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  f.native.id = randomUUID();
  assert.equal((await f.read()).state, "active");
  assert.equal((await f.apply({ kind: "stop" })).state, "stopped");
  assert.deepEqual(f.sent, ["create", "clear"]);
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
  await f.apply({ kind: "stop" });
  Object.assign(f.native, { state: "complete", ended: true, busy: false });
  await f.idle();
  assert.equal((await f.read()).state, "stopped");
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
  f.native.state = "paused";
  assert.equal((await f.read()).state, "paused");
  assert.equal((await f.apply({ kind: "stop" })).state, "stopped");
  assert.deepEqual(f.sent, ["create", "clear"]);
});

test("a goal changed or cleared by hand shows a conflict and can still be stopped", async (t) => {
  for (const change of [{ objective: "Something else" }, { id: null, objective: null, state: "none" as const }]) {
    for (const provider of ["claude", "codex"] as const) {
      const f = await setup(t, provider);
      await f.apply(create);
      Object.assign(f.native, change);
      assert.equal((await f.read()).state, "conflict");
      assert.equal((await f.apply({ kind: "stop" })).state, "stopped");
      // Whatever is at the provider now is not ours to clear.
      assert.deepEqual(f.sent, ["create"]);
    }
  }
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
  const first = await f.apply(create);
  await f.apply(evidence(first));
  Object.assign(f.native, { state: "complete", ended: true });
  await f.idle();
  const old = await f.read();
  assert.equal(old.state, "verified");
  const newer = await f.apply(create);
  f.use(await f.get(old.id));
  // Refused or applied locally, either way the newer run is left alone.
  await f.apply({ kind: "stop" }).catch(() => {});
  assert.deepEqual(f.sent, ["create", "create"]);
  assert.equal((await f.get(newer.id)).state, "active");
});

test("a stop queued before the block cap still clears the goal", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  f.native.busy = true;
  await f.apply({ kind: "stop" });
  Object.assign(f.native, { state: "blocked", busy: false });
  await f.idle();
  assert.equal((await f.read()).state, "stopped");
  assert.deepEqual(f.sent, ["create", "clear"]);
});

test("stop does not claim Stopped while a sent /goal may still arrive", async (t) => {
  const f = await setup(t, "claude");
  f.delivery.confirmed = false;
  await f.apply(create);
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
  const scope = { title: "T", objective: "O", constraints: "", criteria: ["C"], requiresCode: true };
  const n = { provider: "claude", workspaceId: "w", threadId: "s" } as NativeSnapshot;
  const close = (head: string | null, evidenceHead: string | null) => {
    const g = createRecord("a", n, scope, "O", new Date(0).toISOString());
    g.criteria = [{ id: "c", text: "C", status: "reported", note: "n", at: "", head: evidenceHead }];
    Object.assign(g, { state: "review", head });
    recount(g);
    return g.state;
  };
  assert.equal(close(null, null), "review");
  assert.equal(close("b", "a"), "review");
  assert.equal(close("b", "b"), "verified");
});

const unfinished = { state: "blocked", ended: true } as const;

test("the user can finish a Claude goal that Claude ended to wait on a person", async (t) => {
  const f = await setup(t, "claude");
  const g = await f.apply(create);
  Object.assign(f.native, unfinished);
  assert.equal((await f.read()).state, "blocked");
  assert.equal((await f.reply()).canFinish, true);
  await assert.rejects(f.report({ kind: "finish" }));
  // Without evidence it waits for review, and the ended run does not pull it back to blocked.
  assert.equal((await f.apply({ kind: "finish" })).state, "review");
  await f.idle();
  assert.equal((await f.read()).state, "review");
  assert.equal((await f.report(evidence(g))).state, "verified");
  assert.deepEqual(f.sent, ["create"]);
});

test("finishing such a goal with evidence for every criterion closes it", async (t) => {
  const f = await setup(t, "claude");
  const g = await f.apply(create);
  Object.assign(f.native, unfinished);
  await f.read();
  assert.equal((await f.report(evidence(g))).state, "blocked");
  assert.equal((await f.apply({ kind: "finish" })).state, "verified");
});

test("an open question blocks finishing a waiting goal until it is answered", async (t) => {
  const f = await setup(t, "claude");
  const g = await f.apply(create);
  await f.apply(evidence(g));
  await f.apply({ kind: "step", step: "Deployed", question: "Also delete the old data?" });
  Object.assign(f.native, unfinished);
  await f.read();
  assert.equal((await f.reply()).canFinish, false);
  await assert.rejects(f.apply({ kind: "finish" }));
  await f.apply({ kind: "answer", answer: "Yes" });
  assert.equal((await f.apply({ kind: "finish" })).state, "verified");
});

test("a blocked goal that the provider still holds cannot be finished", async (t) => {
  for (const provider of ["claude", "codex"] as const) {
    const f = await setup(t, provider);
    await f.apply(create);
    f.native.state = "blocked";
    await f.read();
    assert.equal((await f.reply()).canFinish, false);
    await assert.rejects(f.apply({ kind: "finish" }));
  }
});

test("clearing a goal that Claude had already ended closes it and makes room for a new one", async (t) => {
  for (const state of ["blocked", "complete"] as const) {
    const f = await setup(t, "claude");
    await f.apply(create);
    Object.assign(f.native, { state, ended: true });
    assert.equal((await f.read()).state, state === "blocked" ? "blocked" : "review");
    await assert.rejects(f.apply(create), /already has an open goal/);
    f.native.cleared = true;
    await f.idle();
    const cleared = await f.read();
    assert.equal(cleared.state, "stopped");
    assert.equal(cleared.message, "Cleared in Claude Code.");
    f.native.cleared = undefined;
    assert.equal((await f.apply(create)).state, "active");
    assert.deepEqual(f.sent, ["create", "create"]);
  }
});

test("a cleared older goal neither closes a waiting start nor confirms it", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  Object.assign(f.native, { state: "blocked", ended: true, cleared: true });
  assert.equal((await f.read()).state, "stopped");
  f.native.busy = true;
  assert.equal((await f.apply(create)).state, "pending");
  assert.equal((await f.read()).state, "pending");
  f.native.busy = false;
  f.delivery.confirmed = false;
  await f.idle();
  assert.equal((await f.read()).state, "pending");
  assert.deepEqual(f.sent, ["create", "create"]);
});

test("a blocked or paused goal tells the agent how the user can get another goal", async (t) => {
  for (const state of ["blocked", "paused"] as const) {
    const f = await setup(t, "codex");
    await f.apply(create);
    f.native.state = state;
    await f.read();
    assert.match(toolInstructions(await f.reply(), "read")!, /tell the user to stop it and start a new one/);
    assert.equal((await f.apply({ kind: "stop" })).state, "stopped");
    assert.equal((await f.apply(create)).state, "active");
  }
});

test("a clear of an ended goal also settles a Stop that was sent but never confirmed", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  f.delivery.confirmed = false;
  assert.equal((await f.apply({ kind: "stop" })).state, "pending");
  Object.assign(f.native, { state: "blocked", ended: true });
  assert.equal((await f.read()).state, "pending");
  f.native.cleared = true;
  assert.equal((await f.read()).state, "stopped");
});

test("a finished goal with all evidence stays done when it is cleared before the next check", async (t) => {
  const f = await setup(t, "claude");
  const g = await f.apply(create);
  await f.apply(evidence(g));
  Object.assign(f.native, { state: "complete", ended: true, cleared: true });
  assert.equal((await f.read()).state, "verified");
});

test("clearing another goal does not close this one, and a cleared goal takes no more evidence", async (t) => {
  const other = await setup(t, "claude");
  await other.apply(create);
  Object.assign(other.native, { objective: "Something else", state: "blocked", ended: true, cleared: true });
  assert.equal((await other.read()).state, "conflict");

  const f = await setup(t, "claude");
  const g = await f.apply(create);
  Object.assign(f.native, { state: "blocked", ended: true, cleared: true });
  await assert.rejects(f.apply(evidence(g)), /goal changed/);
  assert.equal((await f.read()).state, "stopped");
});
