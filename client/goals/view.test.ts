import test from "node:test";
import assert from "node:assert/strict";

import type { GoalScope, GoalSummary } from "../../shared/goals/model.ts";
import { criteriaDiff, forAgent, goalControls, pill, released, scopeDiff, shown } from "./view.ts";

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

test("a live question takes precedence, a stale label never asks an old question", () => {
  assert.equal(pill(undefined), "Goal");
  assert.equal(pill(first), "AB#8 · 2/3 confirmed · Testen");
  const waiting = { ...first, question: "🚀".repeat(60) };
  assert.equal(pill(waiting), "🚀".repeat(45) + "…");
  assert.equal(pill({ ...waiting, stale: true }), "AB#8 · Out of date");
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
