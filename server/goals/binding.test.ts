import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { Goals, type GoalDeps } from "./service.ts";
import { transcriptGoal } from "./provider-state.ts";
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
    checkPr: false,
    requiresCode: false,
  },
};

async function setup(t: TestContext, provider: "claude" | "codex") {
  const folder = await mkdtemp(join(tmpdir(), "paseo-goals-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const prefs: Preferences = { goalMode: "smart" };
  const agent = { id: "test", provider, labels: {}, metadata: {}, workspaceId: "w", cwd: folder };
  const host = { agents: { ref: () => ({ refresh: async () => ({ agent }) }) } } as unknown as Host;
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
  const deps: GoalDeps = {
    folder,
    settings: async () => prefs,
    owned: async () => true,
    read: async () => ({ ...native }),
    change: async (_host, _agent, _before, command) => {
      sent.push(command.kind);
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
  const read = async () => (last = (await goals.read(host, "test")).goal!);
  const idle = () => goals.afterTurn(host, "test", true);
  return { apply, read, idle, native, sent };
}

test("a Claude goal keeps its binding when compaction gives it a new id", async (t) => {
  const f = await setup(t, "claude");
  await f.apply(create);
  f.native.id = randomUUID();
  assert.equal((await f.read()).state, "active");
  assert.equal((await f.apply({ kind: "pause" })).state, "pending");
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
