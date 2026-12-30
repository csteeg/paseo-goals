import { z } from "zod";
import type { AgentToolContext } from "@getpaseo/plugin/server";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { preferences } from "../../shared/settings.ts";
const DEFAULT_SETTINGS = preferences.schema.parse({});
import type { Host as Paseo } from "./ports.ts";

import type { GoalAction, GoalDetail, GoalScope } from "../../shared/goals/model.ts";

import { Goals, type GoalDeps } from "./service.ts";
import { NativeNotReady, type NativeCommand, type NativeSnapshot } from "./provider.ts";

import { eligible, agentAllowed, targetOf } from "./policy.ts";
import { registerGoals } from "./integration.ts";
import type { PluginServerContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";

const title = "Bewijs voor filterherstel";
const scope: GoalScope = {
  title,
  objective: "Herstel het filter",
  constraints: "Geen PR aanmaken",
  criteria: ["Desktop", "Mobiel"],
  checkPr: false,
  requiresCode: true,
};
const start: GoalAction = { kind: "create", scope, original: "Los het op. Geen PR aanmaken." };
const url = "https://github.com/example-org/test/pull/42";
async function fixture(t: TestContext, provider = "codex") {
  const folder = await mkdtemp(join(tmpdir(), "c4-goal-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const settings = { ...DEFAULT_SETTINGS, goalMode: "smart" as const };
  const work = { Id: 7, Organization: "example-org", Project: "Test", LinkedPrUrls: [url] };
  const row = { Url: url, State: "open", HeadSha: "a", Checks: "passing" };
  const snapshot = {
    workItems: { data: { Items: [work], Parents: [] }, stale: false },
    myPullRequests: { data: [row], at: new Date().toISOString(), stale: false },
    reviewCandidates: { data: [], stale: false },
  };
  const agent = { provider, cwd: folder, workspaceId: "ws", labels: { "c4-target": "AB#88" } as Record<string, string>, metadata: {} };
  const p = { agents: { ref: (id: string) => ({ refresh: async () => ({ agent: { ...agent, id } }) }) } } as unknown as Paseo;
  const sent: NativeCommand[] = [];
  const n: NativeSnapshot = {
    provider,
    threadId: "thread",
    workspaceId: "ws",
    interactive: true,
    busy: false,
    id: null,
    state: provider === "local" ? "unsupported" : "none",
    objective: null,
    seconds: null,
  };
  const facts = { head: "a" as string | null, source: { revision: 1, criteria: ["Eis"] }, owner: true };
  const storyKeyFor = (id: number | null) =>
    id === work.Id && snapshot.workItems.data.Items.length === 1 ? { id, organization: work.Organization, project: work.Project } : null;
  const deps: GoalDeps = {
    folder,
    settings: async () => settings,
    owned: async () => facts.owner,
    sources: {
      plan: () => null,
      resolve: (id) => storyKeyFor(id),
      checks: (key, locked) =>
        key && (!locked || locked === row.Url)
          ? { url: row.Url, head: row.HeadSha, checks: row.Checks, at: snapshot.myPullRequests.at }
          : null,
      story: async () => facts.source,
    },
    read: async () => ({ ...n }),
    checkout: async () => facts.head,
    change: async (_p, _id, _expected, cmd, guard) => {
      assert.ok(await guard());
      sent.push(cmd);
      if (cmd.kind === "clear" || (cmd.kind === "pause" && provider === "claude")) {
        n.objective = null;
        n.id = null;
        n.state = "none";
      } else {
        if ("objective" in cmd) {
          n.objective = cmd.objective;
          n.id = randomUUID();
        }
        n.state = cmd.kind === "pause" ? "paused" : "active";
      }
      return { ...n };
    },
  };
  const goals = new Goals(deps);
  let current: GoalDetail | null = null;
  async function apply(action: GoalAction, agentId = "a") {
    const res = await goals.change(p, { action, agentId, id: current?.id, revision: current?.revision ?? 0, requestId: randomUUID() });
    current = res.goal;
    return res.goal!;
  }
  async function refresh() {
    current = (await goals.read(p, "a")).goal;
    return current!;
  }
  return { goals, deps, facts, p, n, sent, agent, apply, refresh, row, snapshot, settings };
}

test("G02/06/09: collect evidence, reload, propose scope changes and approve explicitly", async (t) => {
  const f = await fixture(t);
  const g = await f.apply(start);
  assert.equal(g.state, "active");
  assert.equal(g.total, 2);
  assert.equal(f.sent.length, 1);
  const first = g.criteria[0]!.id;
  const reported = await f.apply({ kind: "evidence", criterionId: first, note: "Tests groen" });
  assert.equal(reported.confirmed, 0);
  assert.equal(f.goals.summaries()[0]?.reported, 1);
  assert.ok(!("criteria" in f.goals.summaries()[0]!));
  const accepted = await f.apply({ kind: "confirm", criterionId: first, note: "Resultaat gecontroleerd" });
  assert.equal(accepted.confirmed, 1);
  assert.equal(f.goals.summaries()[0]?.reported, 0);
  assert.equal(f.goals.summaries()[0]?.confirmed, 1);
  const nonce = f.goals.opened("a", false);
  const proposal = await f.goals.change(
    f.p,
    {
      agentId: "a",
      id: g.id,
      revision: accepted.revision,
      requestId: "suggest",
      action: { kind: "revise", scope: { ...scope, criteria: ["Desktop"] }, reason: "Aanpassing" },
    },
    { nonce, mode: "smart" },
  );
  assert.equal(proposal.goal?.total, 2);
  assert.equal(f.sent.length, 1);
  await f.refresh();
  const revised = await f.apply({ kind: "acceptRevision" });
  assert.equal(revised.total, 1);
  assert.equal(revised.history[0]?.criteria.length, 2);
  assert.equal(revised.original, start.original);
  assert.equal((await new Goals(f.deps).read(f.p, "a")).goal?.confirmed, 1);
});
test("G09: simultaneous clients and identical requests dispatch exactly once", async (t) => {
  const f = await fixture(t);
  const request = { agentId: "a", requestId: "one", action: start, revision: 0 };
  const [one, two] = await Promise.all([f.goals.change(f.p, request), f.goals.change(f.p, request)]);
  assert.equal(one.goal?.id, two.goal?.id);
  assert.equal(f.sent.length, 1);
  await assert.rejects(f.goals.change(f.p, { ...request, requestId: "another" }));
});
test("G07/09: pending command cannot revive after restart, cancellation or user pause", async (t) => {
  const f = await fixture(t);
  f.n.busy = true;
  const g = await f.apply(start);
  assert.equal(g.state, "pending");
  f.n.busy = false;
  const restarted = new Goals(f.deps);
  await restarted.change(f.p, { agentId: "a", id: g.id, revision: g.revision, requestId: "test", action: { kind: "verify" } });
  await restarted.afterTurn(f.p, "a", true);
  assert.equal(f.sent.length, 0);
  assert.equal((await restarted.read(f.p, "a")).goal?.state, "draft");
});
test("G09: a dispatcher timeout is reconciled after restart without repeating the command", async (t) => {
  const f = await fixture(t);
  const change = f.deps.change!;
  f.deps.change = async (...args) => ({ ...(await change(...args)), state: "unknown", id: null, objective: null });
  assert.equal((await f.apply(start)).state, "pending");
  assert.equal((await new Goals(f.deps).read(f.p, "a")).goal?.state, "active");
  assert.equal(f.sent.length, 1);
});
test("G07: Claude pause leaves a missing native run paused and resumes explicitly under a fresh id", async (t) => {
  const f = await fixture(t, "claude");
  const g = await f.apply(start);
  const id = f.n.id;
  assert.equal((await f.apply({ kind: "pause" })).state, "paused");
  assert.equal((await f.refresh()).state, "paused");
  assert.equal(f.n.id, null);
  assert.equal((await f.apply({ kind: "resume" })).id, g.id);
  assert.notEqual(f.n.id, id);
  assert.deepEqual(
    f.sent.map((x) => x.kind),
    ["create", "pause", "create"],
  );
});
test("G13: agent cannot self-confirm, zero criteria rejected, provider completion requires evidence", async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.apply({ ...start, scope: { ...scope, criteria: [] } }));
  const g = await f.apply(start);
  const confirm = { kind: "confirm", criterionId: g.criteria[0]!.id, note: "Bewijs" } as const;
  await assert.rejects(
    f.goals.change(
      f.p,
      { agentId: "a", requestId: "r", id: g.id, revision: g.revision, action: confirm },
      { nonce: f.goals.opened("a", false), mode: "smart" },
    ),
  );
  f.n.state = "complete";
  assert.equal((await f.refresh()).state, "review");
  assert.equal((await f.apply(confirm)).state, "review");
  assert.equal((await f.apply({ ...confirm, criterionId: g.criteria[1]!.id })).state, "verified");
  const released = await f.apply({ kind: "stop" });
  assert.equal(released.state, "verified");
  assert.equal(released.native, false);
  assert.equal(f.n.state, "none");
  assert.equal((await f.goals.change(f.p, { agentId: "a", requestId: "new", revision: 0, action: start })).goal?.state, "active");
});
test("G14: PR evidence checks linked head and checkout, regresses on new code even after verification", async (t) => {
  const f = await fixture(t);
  f.agent.labels["c4-target"] = "AB#7";
  const g = await f.apply({ ...start, scope: { ...scope, criteria: [], checkPr: true } });
  assert.equal(g.confirmed, 1);
  assert.equal(g.total, 2);
  await assert.rejects(
    f.apply({ kind: "evidenceBatch", items: g.criteria.map((c) => ({ criterionId: c.id, note: "Manual claim" })) }),
    /manually/,
  );
  await f.apply({ kind: "confirm", criterionId: g.criteria[0]!.id, note: "Lokaal gecontroleerd" });
  f.n.state = "complete";
  assert.equal((await f.refresh()).state, "verified");
  f.facts.head = "b";
  const next = await f.refresh();
  assert.equal(next.state, "review");
  assert.equal(next.confirmed, 0);
  f.row.HeadSha = "b";
  f.row.Checks = "failing";
  assert.equal((await f.refresh()).criteria[1]!.status, "failed");
  f.row.Checks = "passing";
  f.facts.head = null;
  assert.equal((await f.refresh()).confirmed, 0);
});
test("Repeated story criteria keep distinct evidence and stable IDs across refresh and reload", async (t) => {
  const f = await fixture(t, "local");
  f.agent.labels["c4-target"] = "AB#7";
  f.facts.source.criteria = ["Eis", "Eis", " Extra "];
  const goal = await f.apply({ ...start, scope: { ...scope, criteria: ["Extra"] } });
  const ids = goal.criteria.map((c) => c.id);
  assert.equal(goal.total, 3);
  assert.equal(new Set(ids).size, 3);
  const refreshed = await f.refresh();
  assert.deepEqual(
    refreshed.criteria.map((c) => c.id),
    ids,
  );
  assert.equal(refreshed.revision, goal.revision);
  const confirmed = await f.apply({ kind: "confirm", criterionId: ids[1]!, note: "Checked the second occurrence" });
  assert.equal(confirmed.confirmed, 1);
  const restored = (await new Goals(f.deps).read(f.p, "a")).goal!;
  assert.deepEqual(restored.criteria, confirmed.criteria);
  assert.equal(restored.criteria[0]!.status, "open");
});
test("G14: never accept a newer criterion than the one shown to the user", async (t) => {
  const f = await fixture(t);
  f.agent.labels["c4-target"] = "AB#7";
  await f.apply(start);
  f.facts.source = { revision: 2, criteria: ["Nieuwe eis"] };
  const updated = await f.apply({ kind: "verify" });
  assert.deepEqual(updated.incoming, ["Nieuwe eis"]);
  f.facts.source = { revision: 3, criteria: ["Andere eis"] };
  await assert.rejects(f.apply({ kind: "acceptSource" }));
  assert.deepEqual((await f.refresh()).incoming, ["Andere eis"]);
  const result = await f.apply({ kind: "acceptSource" });
  assert.equal(result.criteria[0]?.text, "Andere eis");
  assert.ok(!f.n.objective?.includes("Andere eis"));
});
test("G11/12: ambiguous id and mismatched metadata refuse a target, first owner stays on updates", async (t) => {
  const f = await fixture(t, "local");
  f.agent.labels["c4-target"] = "AB#7";
  assert.equal(targetOf(f.agent.labels, { "c4.workItem": 8 }), null);
  const first = await f.apply(start);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await f.goals.change(f.p, { agentId: "b", requestId: "other", revision: 0, action: start });
  await f.apply({ kind: "step", step: "In progress", question: null });
  assert.equal(f.goals.planOwner(7, "b", first.story), false);
  assert.equal(f.goals.planOwner(7, "a", first.story), true);
  const restored = new Goals(f.deps);
  await restored.init();
  assert.equal(restored.planOwner(7, "a", first.story), true);
  f.snapshot.workItems.data!.Items.push({ ...f.snapshot.workItems.data!.Items[0]!, Organization: "other" });
  assert.equal(f.deps.sources?.resolve(7), null);
  assert.ok(first.story);
  assert.equal(restored.planOwner(7, "a", { ...first.story, organization: "other" }), false);
  assert.equal(restored.planOwner(7, "a", { ...first.story, project: "Other" }), false);
  assert.equal((await f.refresh()).stale, true);
});
test("G08/10: monitor and conflicts cannot inject, stale tools cannot change or approve goals", async (t) => {
  const f = await fixture(t);
  for (const mode of ["monitor", "manual", "suggest", "off"] as const) assert.equal(agentAllowed(mode, "create"), false);
  assert.equal(eligible({}, { "c4.studioJob": "x" }), false);
  assert.equal(eligible({ "c4-action": "autofix" }, {}), false);
  assert.ok(eligible({ "c4-action": "start-dev", "c4-target": "AB#7" }, {}));
  const module = registerGoals({ addHook: () => {}, handle: () => {} } as unknown as PluginServerContext, f.deps);
  const request = {
    agentId: "a",
    purpose: "interactive",
    reason: "resume",
    labels: f.agent.labels,
    metadata: {},
    tools: [],
  } as unknown as PluginSessionOpenRequest;
  assert.equal(await module.opening({ ...request, purpose: "history" }, true), undefined);
  assert.equal(await module.opening({ ...request, background: true }, true), undefined);
  assert.equal(await module.opening(request, false), undefined);
  const opened = await module.opening(request, true);
  assert.ok(opened?.prompt);
  assert.equal(await module.opening({ ...request, tools: [{ ...opened.tool, name: "goal_manager" }] }, true), undefined);
  await assert.rejects(module.goals.change(f.p, { agentId: "a", requestId: "stale", revision: 0, action: start }));
  module.stop();
});
test("G15: local-only works without ADO, secret values are rejected, changed native target is not cleared", async (t) => {
  const f = await fixture(t, "local");
  await assert.rejects(f.apply({ ...start, original: "password=never-save-this" }));
  const g = await f.apply(start);
  assert.equal(g.native, false);
  assert.equal(f.sent.length, 0);
  assert.equal((await f.apply({ kind: "finish" })).state, "review");
  const x = await fixture(t);
  await x.apply(start);
  x.n.threadId = "other";
  assert.equal((await x.refresh()).state, "conflict");
  assert.equal((await x.apply({ kind: "stop" })).state, "stopped");
  assert.equal(x.sent.length, 1);
});
test("G15: corruption never overwrites existing data", async (t) => {
  const f = await fixture(t);
  const g = await f.apply(start);
  await writeFile(join(f.deps.folder, "goals-v1", g.id + ".json"), "{");
  const restored = new Goals(f.deps);
  await assert.rejects(restored.change(f.p, { agentId: "a", requestId: "other", revision: 0, action: start }));
  assert.equal(f.sent.length, 1);
});

test("G08: actual tool schemas, direct calls, session identity and reopening", async (t) => {
  const f = await fixture(t);
  const module = registerGoals({ addHook: () => {}, handle: () => {} } as unknown as PluginServerContext, f.deps);
  t.after(module.stop);
  const request = {
    agentId: "a",
    purpose: "interactive",
    reason: "resume",
    labels: f.agent.labels,
    metadata: {},
    tools: [],
  } as unknown as PluginSessionOpenRequest;
  const ctx = { agent: { ...f.agent, id: "a" }, paseo: f.p, signal: new AbortController().signal } as unknown as AgentToolContext;
  for (const mode of ["off", "monitor", "manual", "suggest", "always", "smart"] as const) {
    Object.assign(f.settings, { goalMode: mode });
    const result = await module.opening(request, true);
    if (mode === "off" || mode === "monitor") {
      assert.equal(result, undefined);
      continue;
    }
    const tool = result!.tool;
    assert.doesNotThrow(() => z.toJSONSchema(tool.input));
    const schema = JSON.stringify(z.toJSONSchema(tool.input, { io: "input", target: "draft-7" }));
    assert.doesNotMatch(schema, /objective|estimateMinutes|evidenceBatch|criterionId/);
    assert.ok(schema.length < 450);
    // Paseo reconstructs its catalog with fromJSONSchema before the plugin validates the input.
    const wire = z.fromJSONSchema(JSON.parse(schema));
    const input = {
      action: { kind: "step", step: "Build", question: null, updates: [{ id: "s", status: "doing", progress: 35 }] },
      id: "g",
      revision: 8,
      requestId: "req",
    };
    assert.deepEqual(tool.input.parse(wire.parse(input)), input);
    assert.throws(() =>
      tool.input.parse(wire.parse({ ...input, action: { ...input.action, updates: [{ id: "s", status: "doing", progress: 105 }] } })),
    );
    const read = await tool.execute(tool.input.parse({ action: { kind: "read" } }), ctx);
    assert.ok(!read.isError, read.text);
    const help = JSON.parse(read.text!).instructions;
    assert.match(help, mode === "smart" || mode === "always" ? /kind:"create"/ : /kind:"propose"/);
    assert.match(help, /C4 supplies/);
    assert.doesNotMatch(help, /evidenceBatch/);
    assert.match(tool.input.safeParse({ action: { kind: "propose", scope } }).error!.message, /Add original/);
    assert.match(help, /original is the user's request/);
    assert.ok(!tool.input.safeParse({ action: { kind: "revise", scope } }).success);
    assert.ok(tool.input.safeParse({ action: { kind: "revise", scope, reason: "New requirement" } }).success);
    assert.ok(!tool.input.safeParse({ action: { kind: "answer", answer: "yes" } }).success);
    assert.ok(tool.input.safeParse({ action: { kind: "step", step: "Choose", question: "Format?", choices: ["PDF", "HTML"] } }).success);
    assert.equal(tool.input.safeParse({ action: start }).success, mode === "smart" || mode === "always");
    assert.ok(tool.input.safeParse({ action: { ...start, kind: "propose" } }).success);
    for (const kind of ["delete", "resume", "confirm", "stop", "start", "mode", "acceptSource"]) {
      assert.ok(!tool.input.safeParse({ action: { kind, criterionId: "fake", note: "yes", mode: "smart" } }).success);
    }
    assert.equal((await tool.execute({ action: start, revision: 0 }, { ...ctx, agent: { ...ctx.agent, id: "b" } })).isError, true);
    if (mode === "suggest") assert.equal((await tool.execute({ action: start, revision: 0 }, ctx)).isError, true);
  }
  const active = (await module.opening(request, true))!.tool;
  const input = active.input.parse({ action: start });
  const reply = await active.execute(input, ctx);
  assert.equal(reply.isError, undefined);
  assert.equal(JSON.parse(reply.text!).goal.state, "pending");
  await module.opening(request, true);
  await module.goals.afterTurn(f.p, "a", true);
  assert.equal(f.sent.length, 0);
  assert.equal((await module.goals.read(f.p, "a")).goal?.state, "draft");
});
test("G15: a single damaged record does not hide unrelated healthy goals", async (t) => {
  const f = await fixture(t, "local");
  const g = await f.apply(start);
  await writeFile(join(f.deps.folder, "goals-v1", randomUUID() + ".json"), "{");
  const restored = new Goals(f.deps);
  const res = await restored.read(f.p, "a");
  assert.equal(res.goal?.id, g.id);
  assert.ok(res.message);
  assert.equal((await restored.read(f.p, "b")).writable, false);
  assert.equal(restored.planOwner(7, "b", { id: 7, organization: "example-org", project: "Test" }), false);
});
test("An older story snapshot cannot authorize confirmation or replace current requirements", async (t) => {
  const f = await fixture(t);
  f.agent.labels["c4-target"] = "AB#7";
  f.facts.source = { revision: 2, criteria: ["Current"] };
  const goal = await f.apply({ ...start, scope: { ...scope, criteria: [] } });
  const confirm = { kind: "confirm", criterionId: goal.criteria[0]!.id, note: "Checked" } as const;
  f.facts.source = { revision: 1, criteria: ["Earlier"] };
  const stale = await f.apply({ kind: "verify" });
  assert.equal(stale.stale, true);
  assert.equal(stale.storyRevision, 2);
  assert.deepEqual(stale.criteria, goal.criteria);
  assert.equal((await f.refresh()).stale, true);
  await assert.rejects(f.apply(confirm));
  f.facts.source = { revision: 2, criteria: ["Current"] };
  assert.equal((await f.apply({ kind: "verify" })).stale, false);
  assert.equal((await f.apply(confirm)).confirmed, 1);
});
test("G14: a good Azure read cannot clear uncertainty about native completion", async (t) => {
  const f = await fixture(t);
  f.agent.labels["c4-target"] = "AB#7";
  const g = await f.apply(start);
  f.n.state = "unknown";
  assert.equal((await f.apply({ kind: "verify" })).stale, true);
  await assert.rejects(f.apply({ kind: "confirm", criterionId: g.criteria[0]!.id, note: "ok" }));
});
test("G09: the successful turn starts the queued goal once, a cancelled turn does not", async (t) => {
  for (const success of [true, false]) {
    const f = await fixture(t);
    const via = { nonce: f.goals.opened("a", false), mode: "smart" as const };
    const reply = await f.goals.change(f.p, { agentId: "a", revision: 0, requestId: "start", action: start }, via);
    assert.equal(reply.goal?.state, "pending");
    await f.goals.change(
      f.p,
      {
        agentId: "a",
        id: reply.goal?.id,
        revision: reply.goal!.revision,
        requestId: "step",
        action: { kind: "step", step: "Onderzoeken", question: null },
      },
      via,
    );
    await f.goals.afterTurn(f.p, "a", success);
    await f.goals.afterTurn(f.p, "a", true);
    assert.equal(f.sent.length, success ? 1 : 0);
  }
});

test("Only a bound interactive story belongs to this integration, regardless of load order", async (t) => {
  const f = await fixture(t);
  const module = registerGoals({ addHook: () => {}, handle: () => {} } as unknown as PluginServerContext, f.deps);
  t.after(module.stop);
  const initial = {
    agentId: "a",
    purpose: "interactive",
    reason: "resume",
    labels: {},
    metadata: {},
    tools: [],
  } as unknown as PluginSessionOpenRequest;
  assert.equal((await module.opening(initial, true))?.tool.name, "paseo_goal");
  f.agent.labels = { "c4-target": "not-a-story" };
  await assert.rejects(module.goals.change(f.p, { agentId: "a", requestId: "unbound", revision: 0, action: start }));
  assert.equal(await module.opening({ ...initial, labels: { "c4-target": "not-a-story" } }, true), undefined);
  const story = { ...initial, metadata: { "c4.workItem": 7 } };
  const opening = await module.opening(story, true);
  assert.equal(opening?.tool.name, "paseo_goal");
  assert.equal(await module.opening({ ...story, tools: [{ ...opening!.tool, name: "paseo_goal" }] }, true), undefined);
  assert.equal(f.sent.length, 0);
});
test("An old tool cannot read evidence after a reopen, workspace switch or work item change", async (t) => {
  const f = await fixture(t, "local");
  f.agent.labels["c4-target"] = "AB#7";
  await f.apply(start);
  const old = { nonce: f.goals.opened("a", false), mode: "smart" as const };
  assert.ok((await f.goals.read(f.p, "a", undefined, old)).goal);
  const next = { nonce: f.goals.opened("a", false), mode: "smart" as const };
  await assert.rejects(f.goals.read(f.p, "a", undefined, old));
  f.agent.labels["c4-target"] = "AB#8";
  await assert.rejects(f.goals.read(f.p, "a", undefined, next));
  f.agent.labels["c4-target"] = "AB#7";
  f.n.threadId = "replacement";
  await assert.rejects(f.goals.read(f.p, "a", undefined, next));
  assert.equal((await f.goals.read(f.p, "a")).goal?.state, "conflict");
});
test("A reassigned story cannot mutate old evidence or dispatch queued native work", async (t) => {
  const f = await fixture(t);
  f.agent.labels["c4-target"] = "AB#7";
  const via = { nonce: f.goals.opened("a", false), mode: "smart" as const };
  const g = (await f.goals.change(f.p, { agentId: "a", revision: 0, requestId: "initial", action: start }, via)).goal!;
  f.agent.labels["c4-target"] = "AB#8";
  await assert.rejects(
    f.goals.change(
      f.p,
      { agentId: "a", id: g.id, revision: g.revision, requestId: "write", action: { kind: "step", step: "changed", question: null } },
      via,
    ),
  );
  assert.equal(f.goals.summaries()[0]?.revision, g.revision);
  await f.goals.afterTurn(f.p, "a", true).catch(() => {});
  assert.equal(f.sent.length, 0);
});

test("Native completion triggers exactly one independent check. Restart and late source changes require fresh evidence", async (t) => {
  const f = await fixture(t);
  f.agent.labels["c4-target"] = "AB#7";
  Object.assign(f.settings, { verification: "independent" });
  let release!: () => void;
  const wait = new Promise<void>((ok) => {
    release = ok;
  });
  let launches = 0;
  f.deps.inspect = async (_p, g) => {
    launches++;
    await wait;
    return {
      reviewer: "verifier",
      report: { items: g.criteria.map((c) => ({ criterionId: c.id, result: "pass" as const, finding: "checked" })) },
    };
  };
  const goal = await f.apply(start);
  f.n.state = "complete";
  await Promise.all([f.goals.afterTurn(f.p, "a", true), f.goals.afterTurn(f.p, "a", true)]);
  const running = await f.refresh();
  assert.equal(running.audit?.state, "running");
  assert.equal(launches, 1);
  f.facts.source = { revision: 2, criteria: ["different"] };
  release();
  for (let i = 0; i < 100 && (await f.refresh()).audit?.state === "running"; i++) await new Promise((r) => setTimeout(r, 10));
  const result = await f.refresh();
  assert.equal(result.audit?.state, "obsolete");
  assert.equal(result.state, "review");
  assert.equal(result.confirmed, 0);
  assert.equal(result.id, goal.id);
  assert.equal(f.sent.length, 1);
  const restored = new Goals(f.deps);
  await restored.afterTurn(f.p, "a", true);
  assert.equal(launches, 1);
});

test("Plan and CI notifications skip unrelated goals, Git, provider and acceptance-criteria reads", async (t) => {
  const f = await fixture(t, "local");
  f.agent.labels["c4-target"] = "AB#7";
  await f.apply(start);
  const prepared: number[] = [];
  f.deps.sources!.prepare = async (id) => {
    prepared.push(id);
    return true;
  };
  f.deps.sources!.plan = () => ({ agentId: "a", ticker: "Running unit tests", tickets: [] });
  const read = t.mock.fn(f.deps.read!);
  f.deps.read = read;
  const checkout = t.mock.fn(f.deps.checkout!);
  f.deps.checkout = checkout;
  const story = t.mock.method(f.deps.sources!, "story");
  await f.goals.updatePlans(23);
  await f.goals.updateSources(f.p, false);
  assert.deepEqual(prepared, []);
  await f.goals.updatePlans(7);
  assert.deepEqual(prepared, [7]);
  assert.equal(f.goals.summaries()[0]?.step, "Running unit tests");
  for (const probe of [read, checkout, story]) assert.equal(probe.mock.callCount(), 0);
});

test("Only the linked C4 plan contributes execution steps, including after completion", async (t) => {
  const f = await fixture(t, "local");
  f.agent.labels["c4-target"] = "AB#7";
  await f.apply(start);
  const tickets = [
    { title: "Build", status: "done" },
    { title: "Release", status: "doing" },
  ];
  f.deps.sources!.plan = () => ({ agentId: "other", tickets });
  assert.equal(f.goals.summaries()[0]?.steps, undefined);
  await assert.rejects(f.apply({ kind: "step", step: "Replace", question: null, plan: [{ title: "B", status: "done" }] }));
  await assert.rejects(f.apply({ kind: "step", step: "Change", question: null, updates: [{ id: "b", status: "done" }] }), /c4_progress/);
  f.deps.sources!.plan = () => ({ agentId: "a", tickets });
  assert.deepEqual(f.goals.summaries()[0]?.steps, { total: 2, done: 1, blocked: 0, partial: 0 });
  assert.equal((await f.refresh()).confirmed, 0);
  const review = await f.apply({ kind: "finish" });
  for (const c of review.criteria) await f.apply({ kind: "confirm", criterionId: c.id, note: "checked" });
  f.deps.sources!.plan = () => null;
  assert.equal((await f.refresh()).plan.length, 2);
});

test("Claude starts once on a late idle event and never reports a queued goal as running", async (t) => {
  const f = await fixture(t, "claude");
  const engine = registerGoals({ addHook() {}, handle() {} } as unknown as PluginServerContext, f.deps);
  t.after(engine.stop);
  const original = f.p.agents.ref("a");
  let notify: ((event: unknown) => void) | undefined;
  let listening!: () => void;
  const attached = new Promise<void>((resolve) => {
    listening = resolve;
  });
  const snapshot = () => ({ ...f.agent, id: "a", status: f.n.busy ? "running" : "idle" });
  Object.assign(f.p.agents, {
    ref: () => ({
      ...original,
      refresh: async () => ({ agent: snapshot() }),
      subscribe: (handler: typeof notify) => {
        notify = handler;
        listening();
        return () => {
          notify = undefined;
        };
      },
    }),
  });
  const opening = await engine.opening(
    {
      agentId: "a",
      purpose: "interactive",
      reason: "resume",
      labels: f.agent.labels,
      metadata: {},
      tools: [],
    } as unknown as PluginSessionOpenRequest,
    true,
  );
  const ctx = { agent: snapshot(), paseo: f.p, signal: new AbortController().signal } as unknown as AgentToolContext;
  f.n.busy = true;
  const tool = opening!.tool;
  const created = await tool.execute(tool.input.parse({ action: start }), ctx);
  const queued = JSON.parse(created.text!).goal;
  assert.equal(queued.native, false);
  assert.equal(queued.nativeActive, false);
  assert.equal(queued.nativeStart, "queued");
  assert.match(JSON.parse(created.text!).instructions, /End this turn immediately/);
  assert.equal(engine.goals.summaries()[0]?.native, false);
  let onActive!: () => void;
  const active = new Promise<void>((resolve) => {
    onActive = resolve;
  });
  engine.goals.listen(() => {
    if (engine.goals.summaries()[0]?.state === "active") onActive();
  });
  const deadline = setTimeout(() => {
    listening();
    onActive();
  }, 4000);
  t.after(() => clearTimeout(deadline));
  engine.ended(f.p, "a", true);
  await attached;
  assert.ok(notify);
  assert.equal(f.sent.length, 0);
  f.n.busy = false;
  let checks = 0;
  f.deps.read = async () => (++checks === 1 ? { ...f.n, state: "unknown" } : { ...f.n });
  notify({ kind: "upsert", agent: snapshot() });
  await active;
  assert.equal(checks, 2);
  assert.equal(notify, undefined);
  assert.equal(f.sent.length, 1);
  const read = await tool.execute(tool.input.parse({ action: { kind: "read" } }), ctx);
  assert.equal(JSON.parse(read.text!).goal.nativeActive, true);
  assert.match(JSON.parse(read.text!).instructions, /evidenceBatch/);
  assert.match(JSON.parse(read.text!).instructions, /c4_progress/);
  assert.doesNotMatch(JSON.parse(read.text!).instructions, /estimateMinutes/);
  assert.equal(engine.goals.summaries()[0]?.native, true);
  assert.equal(engine.goals.summaries()[0]?.nativeStart, undefined);
});

test("An explicit start waits through unreadable status, even if the agent already looks idle", async (t) => {
  for (const provider of ["claude", "codex"]) {
    const f = await fixture(t, provider);
    f.n.state = "unknown";
    const g = await f.apply(start);
    assert.equal(g.state, "pending");
    assert.equal(g.native, false);
    assert.equal(g.nativeStart, "queued");
    assert.equal(await f.goals.afterTurn(f.p, "a", true), "retry");
    assert.equal(f.sent.length, 0);
    f.n.state = "none";
    await f.goals.afterTurn(f.p, "a", true);
    assert.equal((await f.refresh()).native, true);
    assert.equal(f.sent.length, 1);
  }
});

test("Claude never replays an unconfirmed start. A later matching observation confirms it", async (t) => {
  const f = await fixture(t, "claude");
  const change = f.deps.change!;
  f.deps.change = async (...args) => ({ ...(await change(...args)), state: "unknown", id: null, objective: null });
  const g = await f.apply(start);
  assert.equal(g.nativeStart, "unconfirmed");
  assert.equal(g.native, false);
  assert.equal(g.stale, true);
  assert.equal(f.goals.summaries()[0]?.native, false);
  await assert.rejects(f.apply({ kind: "start" }));
  const read = await f.refresh();
  assert.equal(read.state, "active");
  assert.equal(read.native, true);
  assert.equal(f.sent.length, 1);
});

test("Expired unsent Claude requests cannot launch later and recover as retryable proposals", async (t) => {
  const f = await fixture(t, "claude");
  f.n.busy = true;
  await f.apply(start);
  const generation = f.goals.queuedStart("a")!;
  assert.ok(generation);
  await f.goals.failStart("a", generation);
  f.n.busy = false;
  await f.goals.afterTurn(f.p, "a", true);
  assert.equal(f.sent.length, 0);
  assert.equal((await f.refresh()).nativeStart, "failed");
  assert.equal((await f.apply({ kind: "start" })).native, true);
  await f.goals.failStart("a", generation);
  assert.equal((await f.refresh()).state, "active");
  assert.equal(f.sent.length, 1);
});

test("linked C4 estimates and timeline use only changed tickets of the owner without provider reads", async (t) => {
  const f = await fixture(t, "local");
  f.agent.labels["c4-target"] = "AB#7";
  await f.apply(start);
  const ticket = { id: "T01", title: "Build", status: "doing", progress: 40, estimateMinutes: 90 };
  let tickets: (typeof ticket)[] = [];
  f.deps.sources!.plan = () => ({ agentId: "a", tickets });
  f.deps.sources!.prepare = async () => {
    tickets = [ticket];
    return true;
  };
  const read = t.mock.fn(f.deps.read!);
  f.deps.read = read;
  await f.goals.updatePlans(7);
  const summary = f.goals.summaries()[0]!;
  assert.equal(summary.steps?.effort?.remaining, 54);
  await f.goals.updatePlans(7);
  assert.equal(f.goals.summaries()[0]?.revision, summary.revision);
  assert.equal(read.mock.callCount(), 0);
  const restored = (await new Goals(f.deps).read(f.p, "a")).goal!;
  assert.equal(restored.timeline.length, 1);
  assert.equal(restored.plan[0]?.progress, 40);
  f.deps.sources!.plan = () => ({ agentId: "other", tickets });
  assert.equal(f.goals.summaries()[0]?.steps, undefined);
  assert.deepEqual(f.goals.currentPlan(summary.id), []);
  assert.deepEqual((await f.goals.read(f.p, "a")).goal?.plan, []);
});

test("a completed native run keeps a pending decision visible until the user answers it", async (t) => {
  const f = await fixture(t);
  await f.apply(start);
  await f.apply({ kind: "step", step: "Choose", question: "Which file?", choices: ["PDF", "HTML"], recommendation: "PDF" });
  f.n.state = "complete";
  const open = await f.refresh();
  assert.equal(open.state, "review");
  assert.equal(open.question, "Which file?");
  let sends = 0;
  const ref = f.p.agents.ref("a");
  Object.assign(f.p.agents, {
    ref: () => ({
      ...ref,
      queue: { list: async () => ({ held: false, items: [] }) },
      send: async () => {
        sends++;
      },
    }),
  });
  const answered = await f.apply({ kind: "answer", answer: "HTML" });
  assert.equal(sends, 1);
  assert.equal(answered.question, null);
  assert.equal(answered.recommendation, undefined);
  assert.equal(answered.response?.answer, "HTML");
});

test("A busy native start waits for one confirmed empty session and never duplicates another goal", async (t) => {
  for (const outcome of ["none", "unknown", "active"] as const) {
    const f = await fixture(t, "claude");
    f.n.busy = true;
    f.n.state = "unknown";
    const via = { nonce: f.goals.opened("a", false), mode: "smart" as const };
    const queued = await f.goals.change(f.p, { agentId: "a", requestId: "plan", revision: 0, action: start }, via);
    assert.equal(queued.goal?.nativeStart, "queued");
    assert.equal(queued.goal?.native, false);
    assert.equal(f.sent.length, 0);
    f.n.busy = false;
    f.n.state = outcome;
    if (outcome === "active") {
      f.n.id = "other";
      f.n.objective = "External goal";
    }
    await f.goals.afterTurn(f.p, "a", true);
    const result = await f.refresh();
    assert.equal(f.sent.length, outcome === "none" ? 1 : 0);
    if (outcome === "unknown") {
      assert.equal(result.nativeStart, "queued");
      assert.equal(result.stale, false);
      assert.equal(result.state, "pending");
      f.n.state = "none";
      await f.goals.afterTurn(f.p, "a", true);
      assert.equal(f.sent.length, 1);
      assert.equal((await f.refresh()).native, true);
    } else if (outcome === "none") {
      assert.equal(result.state, "active");
      await f.goals.afterTurn(f.p, "a", true);
      assert.equal(f.sent.length, 1);
    } else assert.equal(result.state, "conflict");
  }
});

test("The chat names only native draft actions that the panel can display", async (t) => {
  const f = await fixture(t, "claude");
  const engine = registerGoals({ addHook() {}, handle() {} } as unknown as PluginServerContext, f.deps);
  t.after(engine.stop);
  const opening = await engine.opening(
    {
      agentId: "a",
      labels: f.agent.labels,
      metadata: {},
      tools: [],
      purpose: "interactive",
      reason: "resume",
    } as unknown as PluginSessionOpenRequest,
    true,
  );
  const tool = opening!.tool;
  const ctx = { agent: { ...f.agent, id: "a" }, paseo: f.p, signal: new AbortController().signal } as unknown as AgentToolContext;
  f.n.state = "unknown";
  const draft = await tool.execute(tool.input.parse({ action: { ...start, kind: "propose" } }), ctx);
  assert.match(JSON.parse(draft.text!).instructions, /Start when idle/);
  await engine.goals.afterTurn(f.p, "a", true);
  assert.equal(JSON.parse(draft.text!).goal.state, "draft");
  f.n.state = "none";
  const next = await tool.execute(tool.input.parse({ action: { kind: "read" } }), ctx);
  assert.match(JSON.parse(next.text!).instructions, /Start proposed goal/);
  assert.doesNotMatch(JSON.parse(next.text!).instructions, /Check native status/);
  assert.equal(f.sent.length, 0);
});

async function idleFixture(t: TestContext, provider = "claude") {
  const f = await fixture(t, provider);
  const request = { ...f.agent, agentId: "a", reason: "resume", purpose: "interactive", tools: [] } as unknown as PluginSessionOpenRequest;
  const snapshot = { ...f.agent, id: "a", status: "idle" };
  Object.assign(f.p.agents, { ref: () => ({ refresh: async () => ({ agent: snapshot }), subscribe: () => () => {} }) });
  const handlers = new Map();
  const engine = registerGoals(
    {
      addHook() {},
      handle(def: { name: string }, handler: unknown) {
        handlers.set(def.name, handler);
      },
    } as unknown as PluginServerContext,
    f.deps,
  );
  engine.useHost(f.p);
  t.after(engine.stop);
  const active = () =>
    new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("Native start timed out")), 4000);
      const off = engine.goals.listen(() => {
        if (engine.goals.summaries()[0]?.state === "active") {
          clearTimeout(deadline);
          off();
          resolve();
        }
      });
    });
  return { ...f, engine, request, active, change: handlers.get("goals.change") };
}

test("An idle panel start checks automatically without a turn hook, including a busy preflight", async (t) => {
  const f = await idleFixture(t, "codex");
  const send = f.deps.change!;
  let checks = 0;
  f.deps.change = async (...args) => {
    if (++checks === 1) throw new NativeNotReady();
    return send(...args);
  };
  f.n.state = "unknown";
  const proposal = await f.change({ agentId: "a", requestId: "draft", revision: 0, action: { ...start, kind: "propose" } }, { paseo: f.p });
  assert.equal(proposal.nativeCanQueue, true);
  assert.equal(f.engine.goals.queuedStart("a"), undefined);
  const waiting = f.active();
  const queued = await f.change(
    { agentId: "a", requestId: "start", id: proposal.goal.id, revision: proposal.goal.revision, action: { kind: "start" } },
    { paseo: f.p },
  );
  assert.equal(queued.goal.nativeStart, "queued");
  f.n.state = "none";
  await waiting;
  assert.equal(checks, 2);
  assert.equal(f.sent.length, 1);
});

test("An interactive resume recovers only recent, unchanged first starts refused before dispatch", async (t) => {
  for (const reason of ["old", "interrupted", "edited", "other thread", "recover"]) {
    const f = await idleFixture(t);
    const draft = await f.apply({ ...start, kind: "propose" });
    const path = join(f.deps.folder, "goals-v1", draft.id + ".json");
    const saved = JSON.parse(await readFile(path, "utf8"));
    saved.nativeStart = "failed";
    saved.message =
      reason === "interrupted"
        ? "Command interrupted. Check the goal before restarting."
        : "Native goal not started. The provider status could not be verified. Refresh the proposal before starting it.";
    if (reason === "old") saved.createdAt = new Date(Date.now() - 25 * 3600000).toISOString();
    if (reason === "edited") saved.requests.push("edit");
    if (reason === "other thread") f.n.threadId = "changed";
    await writeFile(path, JSON.stringify(saved));
    await f.engine.goals.init();
    assert.equal(f.engine.goals.queuedStart("a"), undefined);
    await f.engine.opening(f.request, true);
    if (reason === "recover") {
      assert.ok(f.engine.goals.queuedStart("a"));
      await f.active();
      assert.equal(f.sent.length, 1);
      await f.engine.opening(f.request, true);
      assert.equal(f.engine.goals.queuedStart("a"), undefined);
    } else {
      if (reason === "other thread") await f.engine.goals.afterTurn(f.p, "a", true);
      else assert.equal(f.engine.goals.queuedStart("a"), undefined);
      assert.equal(f.sent.length, 0);
      f.engine.stop();
    }
  }
});

test("A cancelled turn cannot be revived by a faster subsequent success or an old retry", async (t) => {
  const f = await idleFixture(t);
  f.n.state = "unknown";
  await f.engine.goals.change(f.p, { agentId: "a", requestId: "start", revision: 0, action: start });
  const generation = f.engine.goals.queuedStart("a")!;
  assert.ok(generation);
  f.engine.ended(f.p, "a", false);
  f.engine.ended(f.p, "a", true);
  f.n.state = "none";
  await f.engine.goals.afterTurn(f.p, "a", true);
  const draft = (await f.engine.goals.read(f.p, "a")).goal!;
  assert.equal(draft.state, "draft");
  f.n.state = "unknown";
  await f.engine.goals.change(f.p, {
    agentId: "a",
    id: draft.id,
    revision: draft.revision,
    requestId: "second",
    action: { kind: "start" },
  });
  assert.notEqual(f.engine.goals.queuedStart("a"), generation);
  f.n.state = "none";
  await f.engine.goals.afterTurn(f.p, "a", true, { generation, signal: new AbortController().signal });
  assert.equal(f.sent.length, 0);
});

test("Persistent unavailability exhausts four idle checks, then keeps the draft without polling or replay", async (t) => {
  const f = await idleFixture(t);
  f.n.state = "unknown";
  const first = await f.change({ agentId: "a", revision: 0, requestId: "start", action: start }, { paseo: f.p });
  assert.equal(first.goal.nativeStart, "queued");
  const read = t.mock.fn(f.deps.read!);
  f.deps.read = read;
  await new Promise<void>((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error("Start did not expire")), 14000);
    const off = f.engine.goals.listen(() => {
      if (f.engine.goals.summaries()[0]?.nativeStart === "failed") {
        clearTimeout(deadline);
        off();
        resolve();
      }
    });
  });
  assert.equal(read.mock.callCount(), 4);
  f.n.state = "none";
  await f.engine.goals.afterTurn(f.p, "a", true);
  assert.equal(f.engine.goals.queuedStart("a"), undefined);
  assert.equal(f.sent.length, 0);
});
