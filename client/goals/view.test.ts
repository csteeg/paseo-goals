import { attention } from "../../shared/goals/activity.ts";
import test from "node:test";
import assert from "node:assert/strict";

import { goalProgress, goalCountLabel } from "../../shared/goals/display.ts";
import type { GoalScope, GoalSummary } from "../../shared/goals/model.ts";
import {
  canRevise,
  changeTarget,
  criteriaDiff,
  forAgent,
  goalControls,
  sessionStatus,
  sessionKind,
  released,
  scopeDiff,
  shown,
} from "./view.ts";

const first: GoalSummary = {
  id: "00000000-0000-4000-8000-000000000001",
  agentId: "a",
  workspaceId: "w",
  provider: "codex",
  title: "Test",
  state: "active",
  confirmed: 2,
  total: 3,
  updatedAt: "2026-01-03",
  story: { organization: "org", project: "project", id: 8 },
  step: "Testen",
  question: null,
  stale: false,
  revision: 1,
  native: true,
};

test("session progress distinguishes reported evidence from confirmation and verification", () => {
  const working = { ...first, confirmed: 1, reported: 1 };
  assert.deepEqual(goalProgress(working), { confirmed: 1, reported: 1, total: 3 });
  assert.deepEqual(sessionStatus(working), {
    label: "1/3",
    title: "AB#8 · Test · Native active · 1/3 confirmed · 1 reported · Testen",
    action: "Testen",
    attention: false,
  });
  assert.equal(sessionStatus({ ...first, state: "review", confirmed: 3 }).label, "Needs review · 3/3");
  assert.equal(sessionStatus({ ...first, state: "completed" }).label, "Unverified · 2/3");
  assert.equal(sessionStatus({ ...first, state: "verified", confirmed: 3 }).label, "Verified · 3/3");
  assert.equal(goalCountLabel(first), "2/3 confirmed");
  assert.deepEqual(goalProgress({ ...working, reported: 8 }), { confirmed: 1, reported: 2, total: 3 });
});

test("questions stay visible without losing the objective and never leak from stale or paused goals", () => {
  const waiting = { ...first, title: "🚀".repeat(60), story: null, question: "Ship today?" };
  const display = sessionStatus(waiting);
  assert.equal(display.label, "Needs input · 2/3");
  assert.equal(display.action, waiting.question);
  assert.ok(display.title.includes(waiting.title));
  assert.ok(display.attention);
  assert.equal(sessionStatus({ ...waiting, state: "paused" }).action, "");
  const stale = { ...waiting, stale: true };
  assert.equal(sessionStatus(stale).title, "Goal · " + waiting.title + " · Out of date");
  assert.equal(goalProgress(stale), null);
  const empty = { ...first, total: 0, confirmed: 0 };
  assert.equal(goalProgress(empty), null);
  assert.equal(sessionStatus(empty).label, "Native active");
});

test("the session item belongs only to interactive chats in the current host and workspace", () => {
  const agent = {
    hostId: "h",
    workspaceId: "w",
    labels: {},
    metadata: {},
    background: false,
    parentAgentId: null,
    status: "idle" as const,
  };
  const story = { ...agent, labels: { "c4-target": "AB#8" } };
  assert.equal(sessionKind(agent, "h", "w"), "personal");
  assert.equal(sessionKind(story, "h", "w"), "story");
  const excluded: Parameters<typeof sessionKind>[0][] = [
    { ...agent, hostId: "x" },
    { ...agent, workspaceId: "x" },
    { ...agent, background: true },
    { ...agent, parentAgentId: "parent" },
    { ...agent, status: "closed" as const },
    { ...story, metadata: { "c4.review": true } },
    { ...agent, metadata: { "goals.managed": true } },
  ];
  for (const other of excluded) {
    assert.equal(sessionKind(other, "h", "w"), null);
  }
});

test("session and overview retain loose goals and prefer open goals to newer history", () => {
  const personal = { ...first, agentId: "b", story: null, id: "2", question: "Welke test?", updatedAt: "2026-01-01" };
  const last = { ...first, id: "3", state: "verified" as const, updatedAt: "2026-01-04" };
  const all = [last, first, personal];
  assert.deepEqual(shown(all, "open"), [personal, first]);
  assert.deepEqual(shown(all, "all"), [personal, last, first]);
  assert.equal(forAgent(all, "a"), first);
  assert.equal(forAgent([last], "a"), last);
  assert.equal(forAgent(all, "c"), undefined);
  assert.equal(all[0], last);
});

test("scope comparisons show removed requirements and distinguish duplicate criteria from reordering", () => {
  assert.deepEqual(criteriaDiff(["a", "b"], ["b", "a"]), []);
  assert.deepEqual(criteriaDiff(["a", "b", "b"], ["b", "a", "c"]), ["− b", "+ c"]);
  const scope: GoalScope = { title: "test", objective: "done", constraints: "local", criteria: ["x"], checkPr: true };
  assert.deepEqual(scopeDiff(scope, { ...scope, requiresCode: true }), []);
  assert.deepEqual(scopeDiff(scope, { ...scope, constraints: "", requiresCode: false, checkPr: false, criteria: [] }), [
    "− local",
    "− Tie evidence to a clean Git commit",
    "− All PR checks passing",
    "− x",
  ]);
});

test("Creating or proposing after a released goal never targets its saved revision", () => {
  const previous = { ...first, state: "stopped" as const, native: false, revision: 7 };
  for (const kind of ["create", "propose", "mode"] as const) assert.deepEqual(changeTarget(previous, kind), { revision: 0 });
  assert.deepEqual(changeTarget(previous, "delete"), { id: previous.id, revision: 7 });
  assert.deepEqual(changeTarget(first, "revise"), { id: first.id, revision: first.revision });
});

test("Scope changes are only available for drafts, active goals and goals in review", () => {
  for (const state of ["active", "draft", "review"] as const) assert.ok(canRevise({ ...first, state }));
  for (const state of ["paused", "blocked", "limited", "pending", "conflict", "verified", "completed", "stopped"] as const)
    assert.equal(canRevise({ ...first, state }), false);
});

test("monitor cannot write and control actions respect native capability, state and stale stories", () => {
  const unavailable = goalControls(first, true, false);
  assert.equal(unavailable.pause, false);
  assert.equal(unavailable.verify, true);
  assert.equal(goalControls({ ...first, native: false }, true, false).pause, true);
  for (const state of ["pending", "conflict", "draft", "active", "review", "paused", "verified"] as const) {
    const monitor = goalControls({ ...first, state }, false, true);
    assert.ok(!monitor.remove && !monitor.pause && !monitor.resume && !monitor.start && !monitor.verify && !monitor.mutable);
  }
  for (const state of ["pending", "conflict", "draft"] as const) {
    const stale = goalControls({ ...first, state, stale: true }, true, false);
    assert.equal(stale.remove, true);
    assert.equal(stale.verify, state !== "conflict");
    assert.equal(stale.start, false);
    if (state === "conflict") assert.match(stale.warning, /may keep running/);
  }
  for (const state of ["limited", "paused", "blocked"] as const) {
    for (const provider of ["codex", "claude"]) {
      assert.equal(goalControls({ ...first, state, provider }, true, true).resume, state !== "limited");
    }
  }
});

test("a verified native goal must be cleared before deleting history or starting another", () => {
  const goal = { ...first, state: "verified" as const };
  const actions = goalControls(goal, true, true);
  assert.equal(released(goal), false);
  assert.ok(actions.remove && !actions.deleteHistory);
  assert.equal(actions.removeLabel, "Clear native goal");
  const local = { ...goal, native: false };
  assert.ok(released(local));
  assert.ok(goalControls(local, true, false).deleteHistory);
});

test("Only active goals without pending questions have an inactivity deadline", () => {
  const active = { ...first, updatedAt: "2026-01-03T11:29:00Z", progressAt: "2026-01-03T11:00:00Z" };
  const due = Date.parse("2026-01-03T11:30:00Z");
  const waiting = { ...active, id: "waiting", question: "Which option?" };
  const ignored = [
    waiting,
    { ...active, stale: true },
    { ...active, steps: { total: 1, done: 0, partial: 0, blocked: 1 } },
    ...(["paused", "limited", "verified", "review", "draft", "pending", "conflict", "stopped", "blocked", "completed"] as const).map(
      (state) => ({ ...active, state }),
    ),
  ];
  assert.equal(attention(ignored, 30, due).stalled.size, 0);
  assert.equal(attention([active], 30, due - 1).next, due);
  assert.ok(attention([active], 30, due).stalled.has(active.id));
  assert.equal(attention([active], 0, due).next, Infinity);
  assert.equal(attention([active], 0, due).stalled.size, 0);
  assert.equal(sessionStatus(active, true).label, "No progress · 2/3");
  assert.equal(sessionStatus(waiting, true).label, "Needs input · 2/3");
  assert.equal(sessionStatus({ ...active, steps: { done: 0, total: 1, partial: 0, blocked: 1 } }).label, "Step blocked · 2/3");
});

test("A queue reservation is distinct from a native acknowledgement and a tracking-only record", () => {
  for (const [nativeStart, label] of [
    ["queued", "Native start queued"],
    ["confirming", "Awaiting provider"],
    ["unconfirmed", "Start unconfirmed"],
    ["failed", "Not started"],
  ] as const) {
    const goal = {
      ...first,
      native: false,
      nativeStart,
      state: nativeStart === "failed" ? ("draft" as const) : ("pending" as const),
      stale: nativeStart === "unconfirmed",
    };
    assert.equal(sessionStatus(goal).label, label);
    assert.equal(goalControls(goal, true, false).start, false);
    assert.equal(goalControls(goal, true, true).start, nativeStart === "failed");
  }
  assert.equal(sessionStatus({ ...first, native: false }).label, "Tracking only · 2/3");
});
