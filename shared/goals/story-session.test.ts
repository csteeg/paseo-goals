import { test } from "node:test";
import assert from "node:assert/strict";
import { personalSession } from "./routing.ts";
import { storySession } from "./story-session.ts";
type Case = [Record<string, string>, Record<string, unknown>, string];
const cases: Case[] = [
  [{}, {}, "personal"],
  [{ "c4-target": "AB#7" }, {}, "story"],
  [{}, { "c4.workItem": 7 }, "story"],
  [{ "c4-action": "start-dev", "c4-target": "AB#7" }, { "c4.workItem": 7 }, "story"],
  [{ "c4-target": "AB#7" }, { "c4.workItem": 8 }, ""],
  [{ "c4-target": "invalid" }, {}, ""],
  [{ "c4-target": "AB#7", "c4-action": "review" }, {}, ""],
  [{ "c4-target": "AB#7" }, { "c4.autofix.round": "id" }, ""],
  [{}, { "c4.workItem": 7, "c4.studioJob": "id" }, ""],
  [{ "goals-managed": "true" }, {}, ""],
];
test("Standalone and story composers use disjoint session ownership in either plugin order", () => {
  for (const [labels, metadata, owner] of cases) {
    const claims = { personal: personalSession(labels, metadata), story: storySession(labels, metadata) };
    assert.deepEqual(
      Object.keys(claims).filter((k) => claims[k as keyof typeof claims]),
      owner ? [owner] : [],
    );
  }
});
