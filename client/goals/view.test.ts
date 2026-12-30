import { findSvgIconProblem } from "@getpaseo/plugin";
import { ringMark, ringSvg } from "./ring.ts";
import test from "node:test";
import assert from "node:assert/strict";

import { goalProgress, goalCountLabel } from "../../shared/goals/display.ts";
import type { GoalScope, GoalSummary } from "../../shared/goals/model.ts";
import {
  canRevise,
  changeTarget,
  actionPoint,
  boardActions,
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
    percent: 33,
    title: "Goal · Native active · 33% of criteria confirmed",
  });
  assert.equal(sessionStatus({ ...working, confirmed: 0 }).percent, 0);
  assert.equal(sessionStatus({ ...first, state: "review", confirmed: 3 }).title, "Goal · Needs review · 100% of criteria confirmed");
  assert.match(sessionStatus({ ...first, state: "completed" }).title, /without verification/);
  assert.deepEqual(sessionStatus({ ...first, state: "verified", confirmed: 3 }), { percent: 100, title: "Goal · Verified · 100%" });
  assert.equal(goalCountLabel(first), "2/3 confirmed");
  assert.deepEqual(goalProgress({ ...working, reported: 8 }), { confirmed: 1, reported: 2, total: 3 });
});

test("a question has a compact marker and long text stays inside the panel", () => {
  const waiting = { ...first, title: "🚀".repeat(60), story: null, question: "Ship today?" };
  assert.deepEqual(sessionStatus(waiting), { percent: 67, title: "Goal · Native active · Needs input · 67% of criteria confirmed" });
  assert.equal(sessionStatus({ ...waiting, state: "paused" }).percent, 67);
  const stale = { ...waiting, provider: "claude", stale: true };
  assert.deepEqual(sessionStatus(stale), { percent: null, title: "Goal · Out of date" });
  assert.equal(goalProgress(stale), null);
  const empty = { ...first, total: 0, confirmed: 0 };
  assert.equal(goalProgress(empty), null);
  assert.equal(sessionStatus(empty).percent, null);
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
  for (const kind of ["create", "propose", "suggest", "mode"] as const) assert.deepEqual(changeTarget(previous, kind), { revision: 0 });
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
    assert.equal(sessionStatus(goal).title, "Goal · " + label);
    assert.equal(sessionStatus(goal).percent, null);
    assert.equal(goalControls(goal, true, false).start, false);
    assert.equal(goalControls(goal, true, true).start, nativeStart === "failed");
  }
  assert.equal(sessionStatus({ ...first, native: false }).title, "Goal · Tracking only · 67% of criteria confirmed");
});

test("actions count a goal once and prefer questions over blockers", () => {
  const question = { ...first, id: "q", state: "blocked" as const, question: "Which format?" };
  const blocked = { ...first, id: "b", state: "limited" as const };
  const stale = { ...question, id: "s", stale: true };
  const stopped = { ...first, id: "final", state: "stopped" as const };
  const index = boardActions([first, question, blocked, stale, stopped]);
  assert.equal(index.size, 3);
  assert.deepEqual(
    [...index.values()].map((point) => point.kind),
    ["question", "blocked", "status"],
  );
  assert.equal(actionPoint({ ...question, question: null, state: "active" }), null);
  assert.equal(actionPoint({ ...first, scopeChange: true })?.kind, "review");
  assert.equal(actionPoint({ ...first, state: "draft", nativeStart: "failed" })?.kind, "blocked");
  assert.equal(actionPoint({ ...first, state: "paused" }), null);
  assert.equal(actionPoint({ ...first, state: "verified" }), null);
});

test("the ring distinguishes decisions, review, pending verification and actual verification", () => {
  assert.equal(ringMark(undefined), "add");
  assert.deepEqual(sessionStatus(undefined), { percent: null, title: "Set a goal" });
  assert.equal(ringMark(first), "progress");
  assert.equal(ringMark({ ...first, state: "blocked" }), "blocked");
  assert.equal(ringMark({ ...first, state: "blocked", question: "Which format?" }), "question");
  assert.equal(ringMark({ ...first, state: "draft", nativeStart: "failed" }), "blocked");
  assert.equal(ringMark({ ...first, state: "paused" }), "paused");
  assert.equal(ringMark({ ...first, state: "stopped" }), "stopped");
  assert.equal(ringMark({ ...first, state: "pending" }), "pending");
  assert.equal(ringMark({ ...first, scopeChange: true }), "review");
  const ready = { ...first, state: "review" as const, confirmed: 3 };
  assert.equal(ringMark(ready), "review");
  assert.equal(ringMark({ ...first, state: "completed" }), "progress");
  assert.equal(ringMark({ ...first, state: "verified" }), "verified");
  assert.equal(ringMark({ ...first, state: "verified", stale: true }), "status");
  assert.equal(ringMark({ ...first, question: "Which format?", stale: true }), "status");
});

test("Paseo accepts every ring and the arc starts at the top and advances clockwise", () => {
  const variants = ["progress", "add", "question", "blocked", "review", "verified", "pending", "paused", "status", "stopped"] as const;
  const shapes = new Set(variants.map((mark) => ringSvg(mark, 50)));
  assert.equal(shapes.size, variants.length);
  for (const mark of variants) {
    for (const percent of [null, 0, 1, 25, 50, 75, 99, 100]) {
      const svg = ringSvg(mark, percent);
      assert.equal(findSvgIconProblem(svg), null);
      assert.doesNotMatch(svg, /<text|NaN|Infinity|undefined/);
      assert.match(svg, /currentColor/);
    }
  }
  assert.match(ringSvg("progress", 25), /M12 1.5A10.5 10.5 0 0 1 22.500 12.000/);
  assert.match(ringSvg("progress", 75), /0 1 1 1.500 12.000/);
  assert.match(ringSvg("progress", null), /dasharray/);
  assert.doesNotMatch(ringSvg("progress", 0), /dasharray|<path/);
  assert.match(ringSvg("progress", 99), /A10.5/);
  assert.doesNotMatch(ringSvg("progress", 100), /<path/);
  assert.notEqual(ringSvg("progress", 100), ringSvg("progress", 0));
});
