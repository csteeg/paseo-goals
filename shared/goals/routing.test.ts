import { test } from "node:test";
import assert from "node:assert/strict";
import { eligible } from "./routing.ts";
type Case = [Record<string, string>, Record<string, unknown>, boolean];
const cases: Case[] = [
  [{}, {}, true],
  [{ "c4-target": "AB#7" }, {}, true],
  [{}, { "c4.workItem": 7 }, true],
  [{ "c4-action": "start-dev", "c4-target": "AB#7" }, { "c4.workItem": 7 }, true],
  [{ "c4-target": "AB#7" }, { "c4.workItem": 8 }, false],
  [{ "c4-target": "invalid" }, {}, false],
  [{ "c4-action": "autofix" }, {}, false],
  [{ "c4-target": "AB#7", "c4-action": "review" }, {}, false],
  [{ "c4-target": "AB#7" }, { "c4.autofix.round": "id" }, false],
  [{}, { "c4.workItem": 7, "c4.studioJob": "id" }, false],
  [{ "goals-managed": "true" }, {}, false],
  [{}, { "goals.managed": true }, false],
];
test("only ordinary and work item chats are managed", () => {
  for (const [labels, metadata, expected] of cases) assert.equal(eligible(labels, metadata), expected, JSON.stringify([labels, metadata]));
});
