import test from "node:test";
import assert from "node:assert/strict";
import { prCriterion, prMessage, prReason } from "./pr-view.ts";

test("C4 readiness, budget and error messages use English, retaining unknown source text", () => {
  const goal = {
    template: "readiness" as const,
    criteria: [
      { label: "Actuele, gepubliceerde PR", met: true },
      { label: "Review op huidige commit", met: false },
    ],
    reason: "Nog nodig · Review op huidige commit",
  };
  assert.equal(prCriterion(goal, 0), "Current, published PR");
  assert.equal(prReason(goal), "Still needed · Review on the current commit");
  assert.equal(prReason({ ...goal, reason: "Reviewbudget bereikt voor deze PR." }), "Review budget reached for this PR.");
  assert.equal(prMessage("Example from a provider"), "Example from a provider");
});
