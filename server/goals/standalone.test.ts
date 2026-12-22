import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import type { PluginServerContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { Goals, type GoalDeps } from "./service.ts";
import { registerGoals } from "./integration.ts";
import type { Host, Preferences } from "./ports.ts";
import { singleWriter } from "../system.ts";
import { personalSession } from "../../shared/goals/routing.ts";
import type { GoalAction, GoalDetail } from "../../shared/goals/model.ts";
import type { NativeSnapshot } from "./provider.ts";
import { preferences } from "../../shared/settings.ts";

const start = {
  kind: "create" as const,
  original: "Compare two options",
  scope: {
    title: "Compare",
    objective: "Deliver a comparison",
    constraints: "No external writes",
    criteria: ["Cite sources"],
    checkPr: false,
    requiresCode: false,
  },
};
async function setup(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), "paseo-goals-"));
  const locks: ReturnType<typeof singleWriter>[] = [];
  const writerLock = () => {
    const lock = singleWriter(folder);
    locks.push(lock);
    return lock;
  };
  t.after(async () => {
    // Windows requires every SQLite handle to be closed before unlinking the profile.
    for (const lock of locks) lock.close();
    await rm(folder, { recursive: true, force: true });
  });
  const prefs: Preferences = { goalMode: "smart", goalStandaloneDisabled: true };
  const agent = {
    id: "test",
    provider: "local",
    labels: {} as Record<string, string>,
    metadata: {} as Record<string, unknown>,
    workspaceId: "w",
    cwd: folder,
  };
  const host = { agents: { ref: () => ({ refresh: async () => ({ agent }) }) } } as unknown as Host;
  const native: NativeSnapshot = {
    state: "unsupported",
    id: null,
    objective: null,
    seconds: null,
    interactive: true,
    busy: false,
    provider: "local",
    threadId: "session",
    workspaceId: "w",
  };
  const deps: GoalDeps = { folder, settings: async () => prefs, owned: async () => true, read: async () => ({ ...native }) };
  const goals = new Goals(deps);
  let last: GoalDetail | null = null;
  async function apply(action: GoalAction) {
    last = (await goals.change(host, { agentId: agent.id, requestId: randomUUID(), id: last?.id, revision: last?.revision ?? 0, action }))
      .goal;
    return last!;
  }
  return { host, goals, agent, apply, deps, prefs, native, folder, writerLock };
}

test("Local-only goals preserve evidence, user confirmation, pause and history on restart", async (t) => {
  const f = await setup(t);
  const g = await f.apply(start);
  assert.equal(g.native, false);
  const criterionId = g.criteria[0]!.id;
  await f.apply({ kind: "pause" });
  const reloaded = new Goals(f.deps);
  assert.equal((await reloaded.read(f.host, "test")).goal?.state, "paused");
  await f.apply({ kind: "resume" });
  await f.apply({ kind: "evidence", criterionId, note: "Report prepared" });
  assert.equal((await f.apply({ kind: "finish" })).state, "review");
  assert.equal((await f.apply({ kind: "confirm", criterionId, note: "Checked references" })).state, "verified");
  assert.equal((await new Goals(f.deps).read(f.host, "test")).goal?.confirmed, 1);
  await f.apply({ kind: "delete" });
  assert.equal((await new Goals(f.deps).read(f.host, "test")).goal, null);
});

test("Hook excludes delegated sessions and imported history and respects monitor and opt-in", async (t) => {
  const f = await setup(t);
  const engine = registerGoals({ addHook: () => {}, handle: () => {} } as unknown as PluginServerContext, f.deps);
  t.after(engine.stop);
  const q = {
    agentId: "test",
    labels: {},
    metadata: {},
    purpose: "interactive",
    reason: "resume",
    tools: [],
  } as unknown as PluginSessionOpenRequest;
  Object.assign(f.prefs, preferences.schema.parse({}));
  assert.equal(await engine.opening(q, true), undefined);
  Object.assign(f.prefs, { goalMode: "smart", goalStandaloneDisabled: true });
  const open = await engine.opening(q, true);
  assert.equal(open?.tool.name, "paseo_goal");
  for (const other of ["paseo_goal", "goal_manager", "c4_goal"]) {
    assert.equal(await engine.opening({ ...q, tools: [{ ...open!.tool, name: other }] }, true), undefined);
  }
  for (const change of [
    { purpose: "history" },
    { reason: "import" },
    { background: true },
    { metadata: { "goals.managed": true } },
    { labels: { "goals-managed": "true" } },
  ]) {
    assert.equal(await engine.opening({ ...q, ...change } as PluginSessionOpenRequest, true), undefined);
  }
  assert.equal(personalSession({ "c4-target": "work" }, {}), false);
  assert.equal(personalSession({}, { "c4.workItem": 42 }), false);
  f.agent.metadata["goals.managed"] = true;
  await assert.rejects(f.apply(start));
  assert.deepEqual(f.goals.summaries(), []);
});

test("Tool enforces scope, session, mode, evidence authority and duplicate request ids", async (t) => {
  const f = await setup(t);
  const nonce = f.goals.opened("test", false);
  const request = { agentId: "test", requestId: "req", revision: 0, action: start };
  const via = { nonce, mode: "smart" as const };
  const [a, b] = await Promise.all([f.goals.change(f.host, request, via), f.goals.change(f.host, request, via)]);
  assert.equal(a.goal?.id, b.goal?.id);
  assert.equal(f.goals.summaries().length, 1);
  const g = a.goal!;
  await assert.rejects(
    f.goals.change(
      f.host,
      {
        ...request,
        id: g.id,
        revision: g.revision,
        requestId: "confirm",
        action: { kind: "confirm", criterionId: g.criteria[0]!.id, note: "self" },
      },
      via,
    ),
  );
  f.prefs.goalMode = "monitor";
  await assert.rejects(f.goals.change(f.host, request, via));
  f.prefs.goalMode = "smart";
  f.agent.labels["goals-managed"] = "true";
  await assert.rejects(f.goals.change(f.host, request, via));
});

test("One process owns a profile. Recovery never erases damaged goal files", async (t) => {
  const f = await setup(t);
  const one = f.writerLock(),
    two = f.writerLock();
  assert.equal(await one.owned(), true);
  assert.equal(await two.owned(), false);
  one.close();
  assert.equal(await two.owned(), true);
  const g = await f.apply(start);
  await writeFile(join(f.folder, "goals-v1", g.id + ".json"), "{");
  await assert.rejects(new Goals(f.deps).change(f.host, { agentId: "test", revision: 0, requestId: "two", action: start }));
});

test("A queued native goal starts once and a change of ownership blocks dispatch", async (t) => {
  for (const reserved of [false, true]) {
    const f = await setup(t);
    f.agent.provider = f.native.provider = "codex";
    f.native.state = "none";
    const sent: string[] = [];
    f.deps.change = async (_host, _agent, _snapshot, command, guard) => {
      assert.ok(await guard());
      if (command.kind !== "create") throw Error();
      sent.push(command.objective);
      Object.assign(f.native, { id: "native", objective: command.objective, state: "active" });
      return f.native;
    };
    const nonce = f.goals.opened("test", false);
    await f.goals.change(f.host, { agentId: "test", revision: 0, requestId: "req", action: start }, { nonce, mode: "smart" });
    assert.equal(sent.length, 0);
    if (reserved) f.agent.labels["goals-managed"] = "true";
    await Promise.allSettled([f.goals.afterTurn(f.host, "test", true), f.goals.afterTurn(f.host, "test", true)]);
    assert.equal(sent.length, reserved ? 0 : 1);
    if (!reserved) assert.match(sent[0]!, /paseo_goal/);
  }
});

test("A standby cannot cache stale entries before it acquires the profile", async (t) => {
  const f = await setup(t);
  const a = f.writerLock(),
    b = f.writerLock();
  const writer = new Goals({ ...f.deps, owned: a.owned });
  const standby = new Goals({ ...f.deps, owned: b.owned });
  await writer.init();
  await assert.rejects(standby.init());
  const request = { agentId: "test", requestId: "first", action: start, revision: 0 };
  const first = await writer.change(f.host, request);
  writer.stop();
  a.close();
  await assert.rejects(standby.change(f.host, { ...request, requestId: "second" }));
  assert.equal((await standby.read(f.host, "test")).goal?.id, first.goal?.id);
});

test("An old tool cannot read the scoped Goal or replay its receipt in a replacement session", async (t) => {
  const f = await setup(t);
  const old = { nonce: f.goals.opened("test", false), mode: "smart" as const };
  const request = { agentId: "test", requestId: "first", action: start, revision: 0 };
  await f.goals.change(f.host, request, old);
  const via = { nonce: f.goals.opened("test", false), mode: "smart" as const };
  await assert.rejects(f.goals.read(f.host, "test", undefined, old));
  f.native.threadId = "replacement";
  await assert.rejects(f.goals.read(f.host, "test", undefined, via));
  await assert.rejects(f.goals.change(f.host, request, via));
});
