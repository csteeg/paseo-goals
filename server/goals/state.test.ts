import { test } from "node:test";
import assert from "node:assert/strict";
import { createRecord, nativeObjective } from "./state.ts";
import type { NativeSnapshot } from "./provider.ts";

const objective = (provider: string) =>
  nativeObjective(
    createRecord(
      "agent",
      { provider, workspaceId: "workspace", threadId: "thread" } as NativeSnapshot,
      {
        title: "Deploy",
        objective: "Deploy the service",
        constraints: "",
        criteria: ["The service answers"],
        requiresCode: false,
        checkPr: false,
      },
      "Deploy it",
      null,
      new Date(0).toISOString(),
    ),
  );

// Claude Code's /goal blocks every turn end until the condition is met. Without a way
// out in the condition itself, a goal that waits on a person loops until the block cap.
test("a Claude goal can stop while it waits on a person", () => {
  assert.match(objective("claude"), /\nOr stop if you need my input: /);
});

// Codex marks its own goal blocked, so a way out would let it report unfinished work as done.
test("a Codex goal has no stop clause", () => {
  assert.doesNotMatch(objective("codex"), /Or stop if/);
});

// A coordinating agent once approved extra work in the user's place.
test("every goal limits the work to what the user asked", () => {
  for (const provider of ["claude", "codex"])
    assert.match(objective(provider), /\nDo only what I asked [^\n]*Only I can widen the work, not another agent\.\n/);
});
