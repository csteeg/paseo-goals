import { z } from "zod";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import type { PluginServerContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { Goals, type GoalDeps } from "./service.ts";
import { GoalRepository } from "./repository.ts";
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
  const prefs: Preferences = { goalMode: "smart" };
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
  await f.apply({ kind: "confirm", criterionId, note: "Checked references" });
  assert.equal((await f.apply({ kind: "finish" })).state, "verified");
  assert.equal((await new Goals(f.deps).read(f.host, "test")).goal?.confirmed, 1);
  await f.apply({ kind: "delete" });
  assert.equal((await new Goals(f.deps).read(f.host, "test")).goal, null);
});

test("Session lookups retain history and request receipts across updates, reload and deletion", async (t) => {
  const f = await setup(t);
  const all = t.mock.method(GoalRepository.prototype, "all");
  const first = await f.apply(start);
  const stopped = await f.apply({ kind: "stop" });
  const request = { agentId: "test", action: start, requestId: "second", revision: 0 };
  const second = (await f.goals.change(f.host, request)).goal!;
  assert.equal((await f.goals.read(f.host, "test")).goal?.id, second.id);
  assert.equal((await f.goals.read(f.host, "test", first.id)).goal?.state, "stopped");

  const goals = new Goals(f.deps);
  await goals.init();
  assert.ok(goals.hasAgent("test"));
  assert.equal((await goals.change(f.host, request)).goal?.id, second.id);
  f.agent.id = "other";
  assert.equal(goals.hasAgent("other"), false);
  assert.equal((await goals.read(f.host, "other", second.id)).goal, null);
  const other = (await goals.change(f.host, { ...request, agentId: "other" })).goal!;
  assert.notEqual(other.id, second.id);

  f.agent.id = "test";
  const change = async (g: GoalDetail, kind: "stop" | "delete") =>
    goals.change(f.host, { agentId: "test", id: g.id, revision: g.revision, requestId: randomUUID(), action: { kind } });
  const last = (await change(second, "stop")).goal!;
  await change(last, "delete");
  assert.equal((await goals.read(f.host, "test")).goal?.id, first.id);
  await change(stopped, "delete");
  assert.equal(goals.hasAgent("test"), false);
  assert.ok(goals.hasAgent("other"));
  assert.equal(all.mock.callCount(), 0);
  assert.deepEqual(
    goals.summaries().map((g) => g.id),
    [other.id],
  );
});

test("Legacy switches are ignored while explicit host preferences survive upgrades", () => {
  const legacy = { c4: false, goalStandaloneDisabled: false };
  assert.deepEqual(preferences.schema.parse(legacy), {
    decisionMode: "independent",
    goalMode: "smart",
    verification: "basic",
    autoRepair: false,
    repairBudget: 2,
  });
  for (const goalMode of ["off", "monitor", "manual", "suggest", "smart", "always"]) {
    const saved = { goalMode, verification: "strict", autoRepair: true, repairBudget: 3 };
    assert.deepEqual(preferences.schema.parse({ ...legacy, ...saved }), { ...saved, decisionMode: "independent" });
  }
});

test("Hook excludes delegated sessions and imported history and respects monitor and defaults to Smart", async (t) => {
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
  f.prefs.goalMode = "monitor";
  assert.equal(await engine.opening(q, true), undefined);
  Object.assign(f.prefs, preferences.schema.parse({}));
  assert.equal(f.prefs.goalMode, "smart");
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

async function waitForCheck(f: Awaited<ReturnType<typeof setup>>) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const goal = (await f.goals.read(f.host, "test")).goal!;
    if (goal.audit?.state !== "running") return goal;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw Error("Verification never settled");
}
const codeStart = { ...start, scope: { ...start.scope, requiresCode: true } };
test("Independent uses a fresh read-only Codex agent once, keeps its verdict and cleans up", async (t) => {
  const f = await setup(t);
  f.prefs.verification = "independent";
  f.deps.checkout = async () => "sha";
  const g = await f.apply(codeStart);
  let launches = 0,
    archived = 0;
  Object.assign(f.host, { providers: { listModels: async () => ({ models: [{ id: "test" }] }) } });
  Object.assign(f.host.agents, {
    create: async (opts: any) => {
      launches++;
      assert.equal(opts.parent, undefined);
      assert.equal(opts.background, true);
      assert.equal(opts.config.options.sandbox_mode, "read-only");
      return {
        id: "reviewer",
        refresh: async () => ({ agent: { provider: "codex", background: true, metadata: opts.metadata, options: opts.config.options } }),
        run: async (text: string) => {
          const input = JSON.parse(text).data;
          assert.equal(input.commit, "sha");
          assert.equal(input.request, start.original);
          assert.equal(input.history, undefined);
          return {
            status: "idle",
            lastMessage: JSON.stringify({ items: [{ criterionId: g.criteria[0]!.id, result: "pass", finding: "Checked file" }] }),
          };
        },
        archive: async () => archived++,
      };
    },
  });
  await f.apply({ kind: "finish" });
  await Promise.all([f.goals.afterTurn(f.host, "test", true), f.goals.afterTurn(f.host, "test", true)]);
  const done = await waitForCheck(f);
  assert.equal(launches, 1);
  assert.equal(archived, 1);
  assert.equal(done.state, "verified");
  assert.equal((await new Goals(f.deps).read(f.host, "test")).goal?.audit?.reviewer, "reviewer");
  f.deps.checkout = async () => "next";
  const next = (await f.goals.read(f.host, "test")).goal!;
  assert.equal(next.state, "review");
  assert.equal(next.confirmed, 0);
  assert.equal(next.audit?.state, "obsolete");
});
test("Strict cannot be satisfied by the worker, even with prior user confirmations", async (t) => {
  const f = await setup(t);
  f.prefs.verification = "strict";
  const g = await f.apply(start);
  const criterionId = g.criteria[0]!.id;
  await f.apply({ kind: "confirm", criterionId, note: "Manual" });
  f.deps.inspect = async () => ({ reviewer: "b", report: { items: [{ criterionId, result: "pass", finding: "source checked" }] } });
  await f.apply({ kind: "finish" });
  const reviewed = await waitForCheck(f);
  assert.equal(reviewed.state, "review");
  const request = {
    agentId: "test",
    id: g.id,
    requestId: "approve",
    revision: reviewed.revision,
    action: { kind: "approveVerification" as const },
  };
  const via = { nonce: f.goals.opened("test", false), mode: "smart" as const };
  await assert.rejects(f.goals.change(f.host, request, via));
  assert.equal((await f.goals.change(f.host, request)).goal?.state, "verified");
});
test("Reject a late result on another commit, incomplete checks, self-verification and provider errors", async (t) => {
  for (const kind of ["late", "missing", "self", "timeout", "duplicate", "extra", "unknown"]) {
    const f = await setup(t);
    f.prefs.verification = "independent";
    let head = "one";
    f.deps.checkout = async () => head;
    const g = await f.apply(codeStart);
    let count = 0;
    f.deps.inspect = async () => {
      count++;
      if (kind === "timeout") throw Error("private diagnostic");
      if (kind === "late") head = "two";
      const item = {
        criterionId: g.criteria[0]!.id,
        result: kind === "unknown" ? ("unknown" as const) : ("pass" as const),
        finding: "test",
      };
      return {
        reviewer: kind === "self" ? "test" : "other",
        report: {
          items:
            kind === "missing"
              ? []
              : kind === "duplicate"
                ? [item, item]
                : kind === "extra"
                  ? [item, { ...item, criterionId: "zz" }]
                  : [item],
        },
      };
    };
    await f.apply({ kind: "finish" });
    const result = await waitForCheck(f);
    assert.equal(result.state, "review", kind);
    assert.equal(result.confirmed, 0);
    assert.ok(!JSON.stringify(result).includes("private diagnostic"));
    assert.equal(count, 1);
  }
});
test("Opt-in repair goes only to the original idle chat, once per failure and within budget", async (t) => {
  for (const budget of [0, 2]) {
    const f = await setup(t);
    Object.assign(f.prefs, { verification: "independent", autoRepair: true, repairBudget: budget });
    f.deps.checkout = async () => "one";
    const g = await f.apply(codeStart);
    const sent: string[] = [];
    const original = f.host.agents.ref("test");
    Object.assign(f.host.agents, {
      ref: (id: string) => {
        assert.equal(id, "test");
        return { ...original, queue: { list: async () => ({ items: [] }) }, send: async (text: string) => sent.push(text) };
      },
    });
    f.deps.inspect = async () => ({
      reviewer: "other",
      report: { items: [{ criterionId: g.criteria[0]!.id, result: "fail", finding: "untrusted finding" }] },
    });
    await f.apply({ kind: "finish" });
    const first = await waitForCheck(f);
    await f.goals.change(f.host, {
      agentId: "test",
      id: first.id,
      revision: first.revision,
      requestId: "again",
      action: { kind: "verify" },
    });
    const second = await waitForCheck(f);
    assert.equal(sent.length, budget ? 1 : 0);
    assert.equal(second.repairs, sent.length);
    assert.equal(second.state, "review");
    assert.ok(!sent.join("").includes("untrusted"));
  }
});
test("Off records completion without claiming verification", async (t) => {
  const f = await setup(t);
  f.prefs.verification = "off";
  await f.apply(start);
  const result = await f.apply({ kind: "finish" });
  assert.equal(result.state, "completed");
  assert.equal(result.confirmed, 0);
  assert.equal(result.audit, null);
});

test("Stop cancels verification and late success cannot restart or finish a Goal", async (t) => {
  const f = await setup(t);
  f.prefs.verification = "independent";
  const g = await f.apply(start);
  let aborted = false;
  f.deps.inspect = async (_p, _g, _cwd, signal) => {
    await new Promise<void>((resolve) =>
      signal.addEventListener(
        "abort",
        () => {
          aborted = true;
          resolve();
        },
        { once: true },
      ),
    );
    return { reviewer: "other", report: { items: [{ criterionId: g.criteria[0]!.id, result: "pass", finding: "late" }] } };
  };
  await f.apply({ kind: "finish" });
  await new Promise((r) => setImmediate(r));
  await f.apply({ kind: "stop" });
  assert.equal(aborted, true);
  assert.equal((await f.goals.read(f.host, "test")).goal?.state, "stopped");
});

test("The board and composers share snapshots and receive changes without scanning provider sessions", async (t) => {
  const f = await setup(t);
  const subscribers = [[], [], []] as string[][];
  const stop = new AbortController();
  let attach: () => void = () => assert.fail("Missing goals.watch");
  const server = {
    addHook() {},
    handle(rpc: { name: string }, watch: (input: object, ctx: object) => void) {
      if (rpc.name === "goals.watch")
        attach = () => {
          for (const events of subscribers)
            watch(
              {},
              {
                signal: stop.signal,
                paseo: f.host,
                push: async (event: { goals: { title: string }[] }) => {
                  events.push(event.goals[0]?.title ?? "empty");
                },
              },
            );
        };
    },
  } as unknown as PluginServerContext;
  const engine = registerGoals(server, f.deps);
  t.after(() => {
    stop.abort();
    engine.stop();
  });
  const summaries = t.mock.method(engine.goals, "summaries");
  const read = t.mock.fn(f.deps.read!);
  f.deps.read = read;
  attach();
  await engine.goals.init();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(summaries.mock.callCount(), 1);
  assert.equal(read.mock.callCount(), 0);
  await engine.goals.change(f.host, { agentId: f.agent.id, revision: 0, requestId: "board", action: start });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(summaries.mock.callCount(), 2);
  for (const events of subscribers) assert.deepEqual(events, ["empty", start.scope.title]);
});

test("A human answer goes to its own session once, including after reload and concurrent clicks", async (t) => {
  const f = await setup(t);
  await f.apply(start);
  const question = await f.apply({ kind: "step", step: "Choose format", question: "Which format?", choices: ["PDF", "HTML"] });
  const sent: string[] = [];
  const ref = f.host.agents.ref("test");
  Object.assign(f.host.agents, {
    ref: (id: string) => {
      assert.equal(id, "test");
      return {
        ...ref,
        queue: { list: async () => ({ held: false, items: [] }) },
        send: async (text: string) => {
          sent.push(text);
        },
      };
    },
  });
  const req = {
    agentId: "test",
    id: question.id,
    revision: question.revision,
    requestId: "click",
    action: { kind: "answer" as const, answer: "HTML" },
  };
  const nonce = f.goals.opened("test", false);
  await assert.rejects(f.goals.change(f.host, req, { nonce, mode: "smart" }));
  const results = await Promise.allSettled([f.goals.change(f.host, req), f.goals.change(f.host, { ...req, requestId: "other" })]);
  assert.deepEqual(
    results.map((r) => r.status),
    ["fulfilled", "rejected"],
  );
  const retry = await new Goals(f.deps).change(f.host, req);
  assert.equal(retry.goal?.question, null);
  assert.equal(retry.goal?.response?.delivery, "sent");
  assert.deepEqual(retry.goal?.choices, []);
  assert.equal(sent.length, 1);
  assert.ok(sent[0]!.includes("HTML") && !sent[0]!.includes("Which format?"));
});

test("Changed, foreign and read-only questions cannot be answered. Uncertain delivery never replays", async (t) => {
  const f = await setup(t);
  await f.apply(start);
  const old = await f.apply({ kind: "step", step: "Choose", question: "First?" });
  const fresh = await f.apply({ kind: "step", step: "Choose", question: "Second?" });
  const req = {
    agentId: "test",
    id: fresh.id,
    revision: fresh.revision,
    requestId: "answer",
    action: { kind: "answer" as const, answer: "/goal clear" },
  };
  const ref = f.host.agents.ref("test");
  let held = true;
  const sent: string[] = [];
  Object.assign(f.host.agents, {
    ref: () => ({
      ...ref,
      queue: { list: async () => ({ held, items: [] }) },
      send: async (text: string) => {
        sent.push(text);
        throw Error("uncertain");
      },
    }),
  });
  await assert.rejects(f.goals.change(f.host, { ...req, revision: old.revision }));
  await assert.rejects(f.goals.change(f.host, req));
  held = false;
  f.prefs.goalMode = "monitor";
  await assert.rejects(f.goals.change(f.host, req));
  f.prefs.goalMode = "smart";
  f.native.threadId = "replacement";
  await assert.rejects(f.goals.change(f.host, req));
  f.native.threadId = "session";
  await assert.rejects(f.goals.change(f.host, { ...req, action: { kind: "answer", answer: "password=secretvalue" } }));
  assert.equal(sent.length, 0);
  const uncertain = await f.goals.change(f.host, req);
  assert.equal(uncertain.goal?.response?.delivery, "unknown");
  const restart = new Goals(f.deps);
  await restart.change(f.host, req);
  await assert.rejects(restart.change(f.host, { ...req, revision: uncertain.goal!.revision, requestId: "again" }));
  assert.equal(sent.length, 1);
  assert.ok(!sent[0]!.startsWith("/"));
});

test("Per-step progress is distinct from evidence, survives reload and ignores repeated updates", async (t) => {
  const f = await setup(t);
  await f.apply(start);
  const action: GoalAction = {
    kind: "step",
    step: "Build",
    question: null,
    plan: [
      { title: "Plan", status: "done" },
      { title: "Build", status: "doing", progress: 40 },
      { title: "Check", status: "todo" },
    ],
  };
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const g = await f.apply(action);
  t.mock.timers.tick(1000);
  const repeat = await f.apply(action);
  assert.equal(repeat.progressAt, g.progressAt);
  assert.notEqual(repeat.updatedAt, g.updatedAt);
  const next = await f.apply({ ...action, plan: [{ title: "Build", status: "blocked", progress: 70 }] });
  assert.notEqual(next.progressAt, g.progressAt);
  assert.equal(next.confirmed, 0);
  const fresh = new Goals(f.deps);
  await fresh.init();
  assert.deepEqual(fresh.summaries()[0]?.steps, { done: 0, total: 1, blocked: 1, partial: 0.7 });
  assert.equal(fresh.summaries()[0]?.reported, 0);
  assert.equal(fresh.summaries()[0]?.progressAt, next.progressAt);
  await assert.rejects(f.apply({ ...action, plan: [{ title: "Build", status: "doing", progress: 100 }] }));
  await assert.rejects(f.apply({ ...action, choices: ["No question"] }));
});

test("A completion card retains relative file names and verification without leaking into board summaries", async (t) => {
  const f = await setup(t);
  const g = await f.apply(start);
  const step = { kind: "step" as const, step: "Delivered", question: null };
  await writeFile(join(f.folder, "report.txt"), "private contents");
  if (process.platform !== "win32") {
    await symlink(join(f.folder, "report.txt"), join(f.folder, "link"));
    await assert.rejects(f.apply({ ...step, report: { summary: "Done", files: ["link"] } }));
  }
  for (const file of ["../report.txt", "C:\\report.txt", "/etc/passwd", "goals-v1", "missing.txt", "a/../report.txt"]) {
    await assert.rejects(f.apply({ ...step, report: { summary: "Done", files: [file] } }));
  }
  await f.apply({ ...step, report: { summary: "Two approaches compared", files: ["report.txt", "report.txt"] } });
  await f.apply({ kind: "finish" });
  assert.equal(f.goals.result(g.id), undefined);
  await f.apply({ kind: "confirm", criterionId: g.criteria[0]!.id, note: "Reviewed" });
  const restored = new Goals(f.deps);
  await restored.init();
  const result = restored.result(g.id);
  assert.equal(result?.verification, "basic");
  assert.deepEqual(result?.report?.files, ["report.txt"]);
  assert.ok(!JSON.stringify(result).includes("private contents"));
  assert.ok(!JSON.stringify(restored.summaries()).includes("report.txt"));
});

test("Scoped subscriptions skip unrelated changes and deliver the latest result without fetching the provider", async (t) => {
  const f = await setup(t);
  f.prefs.verification = "off";
  const stop = new AbortController();
  const rows: { goals: { state: string }[]; result?: { verification: string } }[] = [];
  let subscribe: (input: { agentId: string }, ctx: object) => void = () => assert.fail();
  const engine = registerGoals(
    {
      addHook() {},
      handle(rpc: { name: string }, fn: typeof subscribe) {
        if (rpc.name === "goals.watch") subscribe = fn;
      },
    } as unknown as PluginServerContext,
    f.deps,
  );
  t.after(() => {
    stop.abort();
    engine.stop();
  });
  let other = 0;
  const ctx = { signal: stop.signal, paseo: f.host };
  subscribe({ agentId: "test" }, { ...ctx, push: async (row: (typeof rows)[number]) => rows.push(row) });
  subscribe({ agentId: "other" }, { ...ctx, push: async () => other++ });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  await engine.goals.init();
  await tick();
  const created = await engine.goals.change(f.host, { agentId: "test", requestId: "create", revision: 0, action: start });
  await tick();
  await engine.goals.change(f.host, {
    agentId: "test",
    requestId: "finish",
    id: created.goal!.id,
    revision: created.goal!.revision,
    action: { kind: "finish" },
  });
  await tick();
  const read = t.mock.fn(f.deps.read!);
  f.deps.read = read;
  engine.goals.notify();
  await tick();
  assert.equal(read.mock.callCount(), 0);
  assert.equal(other, 1);
  assert.deepEqual(
    rows.map((row) => row.goals[0]?.state),
    [undefined, "active", "completed"],
  );
  assert.equal(rows[2]?.result?.verification, "off");
});

test("questions survive independent milestones and a restart without creating an answer", async (t) => {
  const f = await setup(t);
  await f.apply(start);
  const ask = {
    kind: "step" as const,
    step: "Preparing examples",
    question: "Which format?",
    choices: ["PDF", "HTML"],
    recommendation: "PDF",
    reversible: true,
  };
  await assert.rejects(f.apply({ ...ask, recommendation: "Text" }));
  await assert.rejects(f.apply({ ...ask, recommendation: undefined }));
  await f.apply(ask);
  const next = {
    kind: "step" as const,
    step: "Check references",
    question: null,
    plan: [{ title: "Check", status: "doing" as const, estimateMinutes: 12, progress: 25 }],
  };
  await f.apply(next);
  const read = (await new Goals(f.deps).read(f.host, "test")).goal!;
  assert.equal(read.question, ask.question);
  assert.deepEqual(read.choices, ask.choices);
  assert.equal(read.recommendation, "PDF");
  assert.equal(read.response, null);
  assert.equal(read.plan[0]?.progress, 25);
  f.prefs.decisionMode = "wait";
  await assert.rejects(f.apply({ ...next, step: "Next" }), /Wait for/);
  const resolved = await f.apply({ ...next, resolved: true });
  assert.equal(resolved.question, null);
  assert.equal(resolved.recommendation, undefined);
  assert.deepEqual(resolved.choices, []);
});

async function interactiveTool(t: TestContext) {
  const f = await setup(t);
  const engine = registerGoals({ addHook() {}, handle() {} } as unknown as PluginServerContext, f.deps);
  t.after(engine.stop);
  const { tool, prompt } = (await engine.opening(
    {
      agentId: "test",
      purpose: "interactive",
      reason: "resume",
      labels: {},
      metadata: {},
      tools: [],
    } as unknown as PluginSessionOpenRequest,
    true,
  ))!;
  const ctx = { agent: f.agent, paseo: f.host, signal: new AbortController().signal } as unknown as Parameters<typeof tool.execute>[1];
  let goal: Pick<GoalDetail, "id" | "revision"> | undefined;
  async function send(action: unknown) {
    const reply = await tool.execute(tool.input.parse({ id: goal?.id, revision: goal?.revision ?? 0, action }), ctx);
    assert.ok(!reply.isError, reply.text);
    const parsed = JSON.parse(reply.text!);
    goal = parsed.goal;
    return parsed;
  }
  return { send, engine, f, tool, prompt };
}

test("The published schema types the goal version and a client that sends it as text can still report", async (t) => {
  const { send, f, tool } = await interactiveTool(t);
  // The daemon publishes this schema and validates calls against it before the plugin does.
  const published = z.toJSONSchema(tool.input, { io: "input", target: "draft-2020-12" });
  assert.deepEqual(Object.keys(published.properties!).sort(), ["action", "id", "requestId", "revision"]);
  assert.match(JSON.stringify(published.properties!.revision), /"type":"integer"/);
  assert.deepEqual(published.required, ["action"]);
  const wire = z.fromJSONSchema(published as Parameters<typeof z.fromJSONSchema>[0]);
  const parse = (input: unknown) => tool.input.parse(wire.parse(input));
  const ctx = { agent: f.agent, paseo: f.host, signal: new AbortController().signal } as unknown as Parameters<typeof tool.execute>[1];
  const { id, revision } = (await send(start)).goal;
  const action = { kind: "step", step: "Collecting sources", question: null };
  const reply = await tool.execute(parse({ id, revision: String(revision), action }), ctx);
  assert.ok(!reply.isError, reply.text);
  assert.equal(JSON.parse(reply.text!).goal.revision, revision + 1);
  const stale = await tool.execute(parse({ id, revision: String(revision), action }), ctx);
  assert.equal(stale.text, "The goal changed. Read it again before continuing.");
  for (const bad of ["", " ", "-1", "1.5", "1e3", "0x6", "six", "9".repeat(20), -1, 1.5, null, true]) {
    assert.throws(() => parse({ id, revision: bad, action }), `revision ${JSON.stringify(bad)}`);
    assert.equal(tool.input.safeParse({ id, revision: bad, action }).success, false);
  }
  for (const input of [{ action: { ...action, id, revision: revision + 1 } }, { id, action }, { revision: revision + 1, action }]) {
    const misplaced = await tool.execute(parse(input), ctx);
    assert.equal(misplaced.isError, true);
    assert.match(misplaced.text!, /id and revision next to action/);
  }
});

test("Smart loads guidance on demand without changing goals or prompting on every update", async (t) => {
  const { send, tool, prompt, engine, f } = await interactiveTool(t);
  assert.match(prompt, /testable multi-step work/);
  assert.match(tool.description, /action\.kind=read/);
  assert.doesNotMatch(prompt, /evidenceBatch|estimateMinutes|criteria|requiresCode/);
  assert.ok(prompt.length < 175);
  assert.match(prompt, /Superpowers/);
  assert.equal(engine.goals.summaries().length, 0);
  const empty = await send({ kind: "read" });
  assert.equal(empty.goal, null);
  assert.match(empty.instructions, /kind:"create"/);
  assert.match(empty.instructions, /implement an agreed plan, create before coding/);
  assert.doesNotMatch(empty.instructions, /c4_progress|C4|evidenceBatch/);
  const active = await send(start);
  assert.match(active.instructions, /evidenceBatch/);
  assert.match(active.instructions, /estimateMinutes/);
  assert.doesNotMatch(active.instructions, /c4_progress/);
  const step = await send({ kind: "step", step: "Collecting sources", question: null });
  assert.equal(step.instructions, undefined);
  const refresh = await send({ kind: "read" });
  assert.equal(refresh.instructions, undefined);
  assert.equal(refresh.goal.step, "Collecting sources");
  const ctx = { agent: f.agent, paseo: f.host, signal: new AbortController().signal } as unknown as Parameters<typeof tool.execute>[1];
  const recover = await tool.execute(tool.input.parse({ action: { kind: "read" } }), ctx);
  assert.match(JSON.parse(recover.text!).instructions, /evidenceBatch/);
  assert.equal(JSON.parse(recover.text!).goal.revision, step.goal.revision);
  await send({ kind: "pause" });
  const paused = await send({ kind: "read" });
  assert.match(paused.instructions, /resume/);
  assert.match(paused.instructions, /kind=revise/);
  const proposal = await send({ kind: "revise", reason: "Another goal", scope: { ...start.scope, objective: "Compare three options" } });
  assert.match(proposal.instructions, /goal ring[^.]*accept or decline/);
  const stopped = await engine.goals.change(f.host, {
    agentId: "test",
    id: proposal.goal.id,
    revision: proposal.goal.revision,
    requestId: randomUUID(),
    action: { kind: "stop" },
  });
  const after = await send({ kind: "read" });
  assert.equal(after.goal.state, stopped.goal!.state);
  assert.match(after.instructions, /kind:"create"/);
  assert.doesNotMatch(after.instructions, /evidenceBatch/);
});

test("compact writes retain the latest revision and a full read restores details", async (t) => {
  const { send, engine, tool, prompt } = await interactiveTool(t);
  assert.match(prompt, /Skip unrelated questions/);
  const created = (await send({ ...start, scope: { ...start.scope, criteria: ["Compare both", "Cite sources"] } })).goal;
  assert.equal(created.scope, undefined);
  assert.equal(created.criteria.length, 2);
  const plan = [{ id: "s", title: "Sources", status: "doing", estimateMinutes: 10 }];
  const step = { kind: "step", step: "Collecting sources", question: null };
  await send({ ...step, plan });
  const report = { summary: "Comparison ready", files: [] };
  const changed = (await send({ ...step, updates: [{ id: "s", status: "done" }], report })).goal;
  assert.equal(changed.id, created.id);
  assert.equal(changed.revision, created.revision + 2);
  const items = created.criteria.map(({ id }: { id: string }) => ({ criterionId: id, note: "Sources checked" }));
  const batch = { kind: "evidenceBatch", items };
  for (const action of [
    { ...batch, items: [] },
    { ...batch, items: [{ ...items[0], kind: "confirm" }] },
    { ...step, updates: [] },
    { ...step, updates: [{ status: "done" }] },
  ]) {
    assert.equal(tool.input.safeParse({ action }).success, false);
  }
  const saved = (await send(batch)).goal;
  assert.equal(saved.revision, changed.revision + 1);
  for (const result of [changed, saved]) {
    for (const key of ["scope", "criteria", "plan", "step", "report"]) assert.equal(result[key], undefined);
    assert.equal(result.nativeActive, false);
    assert.equal(result.state, "active");
  }
  const summary = engine.goals.summaries()[0]!;
  assert.equal(summary.steps?.done, 1);
  assert.equal(summary.reported, 2);
  assert.equal(summary.confirmed, 0);
  const full = (await send({ kind: "read" })).goal;
  assert.deepEqual(full.scope, { ...start.scope, criteria: ["Compare both", "Cite sources"] });
  assert.deepEqual(full.plan, [{ ...plan[0], status: "done" }]);
  assert.deepEqual(full.report, report);
  assert.equal(full.criteria[1].note, items[1].note);
  assert.equal(full.criteria[0].status, "reported");
});

test("evidence batches are atomic, retryable and cannot override a review", async (t) => {
  const f = await setup(t);
  const g = await f.apply({ ...start, scope: { ...start.scope, criteria: ["One", "Two"] } });
  const items = g.criteria.map((c) => ({ criterionId: c.id, note: c.text }));
  const request = {
    agentId: "test",
    id: g.id,
    revision: g.revision,
    requestId: "batch",
    action: { kind: "evidenceBatch" as const, items },
  };
  const via = { nonce: f.goals.opened("test", false), mode: "smart" as const };
  for (const last of [items[0]!, { criterionId: "missing", note: "Missing" }]) {
    await assert.rejects(f.apply({ kind: "evidenceBatch", items: [items[0]!, last] }));
  }
  assert.deepEqual((await f.goals.read(f.host, "test")).goal?.criteria, g.criteria);
  const accepted = (await f.goals.change(f.host, request, via)).goal!;
  assert.equal(accepted.revision, g.revision + 1);
  assert.equal((await f.goals.change(f.host, request, via)).goal?.revision, accepted.revision);
  const reviewed = (
    await f.goals.change(f.host, {
      ...request,
      requestId: "review",
      revision: accepted.revision,
      action: { kind: "confirm", ...items[1]! },
    })
  ).goal!;
  await assert.rejects(
    f.goals.change(
      f.host,
      {
        ...request,
        requestId: "override",
        revision: reviewed.revision,
        action: { kind: "evidenceBatch", items: [{ ...items[0]!, note: "New" }, items[1]!] },
      },
      via,
    ),
    /already been reviewed/,
  );
  assert.deepEqual((await new Goals(f.deps).read(f.host, "test")).goal?.criteria, reviewed.criteria);
});

test("step updates preserve order, estimates, history and pending decisions", async (t) => {
  const f = await setup(t);
  await f.apply(start);
  const step = { kind: "step" as const, step: "Checking", question: null };
  const plan = [
    { id: "a", title: "A", status: "doing" as const, estimateMinutes: 30, progress: 40 },
    { id: "b", title: "B", status: "todo" as const, estimateMinutes: 10 },
  ];
  const initial = await f.apply({ ...step, plan, question: "Which format?" });
  const patch = { id: "a", status: "blocked" as const };
  const action = { ...step, updates: [patch] };
  await assert.rejects(f.apply({ ...action, plan }), /either/);
  await assert.rejects(f.apply({ ...step, updates: [patch, patch] }), /only once/);
  await assert.rejects(f.apply({ ...step, updates: [patch, { ...patch, id: "missing" }] }), /Unknown/);
  await assert.rejects(f.apply({ ...step, updates: [{ ...patch, progress: 100 }] }), /completed/);
  f.prefs.decisionMode = "wait";
  await assert.rejects(f.apply(action), /Wait for/);
  f.prefs.decisionMode = "independent";
  const updated = await f.apply(action);
  assert.equal(updated.revision, initial.revision + 1);
  assert.deepEqual(updated.plan, [{ ...plan[0], status: "blocked" }, plan[1]]);
  assert.equal(updated.question, initial.question);
  assert.equal(updated.timeline.length, initial.timeline.length + 1);
  assert.deepEqual((await f.apply(action)).timeline, updated.timeline);
  const done = await f.apply({
    ...step,
    updates: [
      { id: "a", status: "done" },
      { id: "b", status: "doing", progress: 50 },
    ],
  });
  assert.equal(done.plan[0]?.progress, undefined);
  assert.equal(done.plan[1]?.progress, 50);
  assert.equal(done.timeline.length, updated.timeline.length + 2);
});

test("the agent gets current waiting instructions and only a reversible recommendation may be used", async (t) => {
  const { f, engine, send } = await interactiveTool(t);
  await send(start);
  const ask = { kind: "step", step: "Choose", question: "Which?", choices: ["A", "B"], recommendation: "B" };
  const first = await send(ask);
  assert.match(first.whileWaiting, /independent/);
  assert.equal(first.goal.recommendation, "B");
  f.prefs.decisionMode = "recommendation";
  assert.match((await send({ kind: "read" })).whileWaiting, /independent/);
  assert.match((await send({ ...ask, reversible: true })).whileWaiting, /provisionally/);
  f.prefs.decisionMode = "wait";
  assert.match((await send({ kind: "read" })).whileWaiting, /Wait for/);
  assert.equal(engine.goals.summaries()[0]?.question, ask.question);
});

test("plan timeline records actual changes, follows stable IDs, caps size and survives restart", async (t) => {
  const f = await setup(t);
  await f.apply(start);
  const build = { id: "build", title: "Build", status: "doing" as const, estimateMinutes: 90, progress: 25 };
  const test = { id: "tests", title: "Check", status: "todo" as const, estimateMinutes: 10 };
  const update = { kind: "step" as const, step: "Build", question: null, plan: [build, test] };
  await assert.rejects(f.apply({ ...update, plan: [test, test] }));
  const initial = await f.apply(update);
  assert.equal(initial.timeline.length, 2);
  assert.deepEqual((await f.apply({ ...update, plan: [test, build] })).timeline, initial.timeline);
  const changed = await f.apply({ ...update, plan: [{ ...build, title: "Compile", progress: 50 }] });
  assert.equal(changed.timeline.length, 4);
  assert.equal(changed.timeline[2]?.key, initial.timeline[0]?.key);
  assert.equal(changed.timeline.at(-1)?.removed, true);
  const restored = (await new Goals(f.deps).read(f.host, "test")).goal!;
  assert.deepEqual(restored.timeline, changed.timeline);
  for (let n = 0; n < 5; n++) {
    const plan = Array.from({ length: 30 }, (_, i) => ({ ...build, id: "s" + i, progress: n }));
    const saved = await f.apply({ ...update, plan });
    if (n === 4) assert.equal(saved.timeline.length, 120);
  }
});

test("file links only resolve reported files in the original workspace and recheck paths after reporting", async (t) => {
  const f = await setup(t);
  const g = await f.apply(start);
  const path = join(f.folder, "result.md");
  await writeFile(path, "Report");
  await f.apply({ kind: "step", step: "Report", question: null, report: { summary: "Report", files: ["result.md"] } });
  const file = () => f.goals.file(f.host, "test", g.id, "result.md");
  assert.deepEqual(await file(), { workspaceId: "w", path });
  await assert.rejects(f.goals.file(f.host, "test", g.id, "../result.md"));
  await assert.rejects(f.goals.file(f.host, "other", g.id, "result.md"));
  f.native.workspaceId = f.agent.workspaceId = "different";
  await assert.rejects(file());
  f.native.workspaceId = f.agent.workspaceId = "w";
  f.prefs.goalMode = "off";
  await assert.rejects(file());
  f.prefs.goalMode = "smart";
  await rm(path);
  await assert.rejects(file());
  if (process.platform !== "win32") {
    await writeFile(join(f.folder, "private.md"), "private");
    await symlink("private.md", path);
    await assert.rejects(file());
  }
});

test("Suggest with AI uses one turn in this chat and even a create becomes an editable draft", async (t) => {
  const { f, engine, send, tool } = await interactiveTool(t);
  const sent: string[] = [];
  Object.assign(f.host.agents, {
    ref: () => ({
      refresh: async () => ({ agent: f.agent }),
      queue: { list: async () => ({ held: false, items: [] }) },
      send: async (text: string, options: { activeTurnBehavior: string }) => {
        assert.equal(options.activeTurnBehavior, "queue");
        sent.push(text);
      },
    }),
  });
  const request = { agentId: "test", requestId: "suggestion1", revision: 0, action: { kind: "suggest" as const } };
  assert.equal(tool.input.safeParse(request).success, false);
  await Promise.all([engine.goals.change(f.host, request), engine.goals.change(f.host, request)]);
  assert.equal(engine.goals.suggestion("test"), "waiting");
  await assert.rejects(engine.goals.change(f.host, { ...request, requestId: "second" }), /turn/);
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /action.kind=propose/);
  assert.match(sent[0]!, /agreed plan/);
  assert.match((await send({ kind: "read" })).instructions, /kind:"propose"/);
  const draft = await send(start);
  assert.equal(draft.goal.state, "draft");
  assert.equal(draft.goal.nativeActive, false);
  assert.match(draft.instructions, /Start proposed goal/);
  assert.equal(engine.goals.queuedStart("test"), undefined);
  engine.ended(f.host, "test", true);
  assert.equal(engine.goals.suggestion("test"), undefined);
  await assert.rejects(engine.goals.change(f.host, { ...request, requestId: "third" }), /existing goal/);
  const active = await engine.goals.change(f.host, {
    ...request,
    id: draft.goal.id,
    revision: draft.goal.revision,
    requestId: "explicit",
    action: { kind: "start" },
  });
  assert.equal(active.goal?.state, "active");
  assert.equal(sent.length, 1);
});

test("AI suggestions respect session mode, ownership, idle state and ambiguous delivery", async (t) => {
  const { f, engine } = await interactiveTool(t);
  const request = { agentId: "test", requestId: "req", revision: 0, action: { kind: "suggest" as const } };
  const ask = () => engine.goals.change(f.host, request);
  let held = true,
    attempts = 0;
  Object.assign(f.host.agents, {
    ref: () => ({
      refresh: async () => ({ agent: f.agent }),
      queue: { list: async () => ({ held, items: [] }) },
      send: async () => {
        attempts++;
        throw Error("private provider failure");
      },
    }),
  });
  f.prefs.goalMode = "monitor";
  await assert.rejects(ask(), /mode/);
  f.prefs.goalMode = "suggest";
  await assert.rejects(ask(), /Reopen/);
  f.prefs.goalMode = "smart";
  f.native.busy = true;
  await assert.rejects(ask(), /turn/);
  f.native.busy = false;
  await assert.rejects(ask(), /queue/);
  held = false;
  assert.equal(attempts, 0);
  await ask();
  await ask();
  assert.equal(attempts, 1);
  assert.equal(engine.goals.suggestion("test"), "uncertain");
  engine.ended(f.host, "test", false);
  assert.equal(engine.goals.suggestion("test"), "empty");
  engine.close("test");
  assert.equal(engine.goals.suggestion("test"), undefined);
  await assert.rejects(ask());
  assert.equal(attempts, 1);
});
