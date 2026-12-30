import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { Goals } from "./service.ts";
import { GoalRepository } from "./repository.ts";
import type { Host } from "./ports.ts";
import type { NativeSnapshot } from "./provider.ts";

const at = "2026-01-02T10:00:00.000Z";
const scope = {
  title: "Old goal",
  objective: "Deliver the old work",
  constraints: "",
  criteria: ["It works"],
  checkPr: true,
  requiresCode: false,
};
const criterion = (id: string, source: string, status: string) => ({ id, text: id, source, status, note: "n", at, head: null });
// A record as the earlier schema wrote it, with every part that has since been removed.
const record = {
  id: "11111111-1111-4111-8111-111111111111",
  agentId: "test",
  workspaceId: "w",
  provider: "claude",
  title: scope.title,
  state: "paused",
  confirmed: 1,
  total: 3,
  createdAt: at,
  updatedAt: at,
  progressAt: at,
  story: { organization: "example-org", project: "Test", id: 7 },
  target: 7,
  step: "Building",
  question: "Which format?",
  choices: ["PDF", "HTML"],
  recommendation: "PDF",
  reversible: true,
  stale: false,
  sourceStale: false,
  revision: 9,
  native: true,
  scope,
  original: "Do the old work",
  criteria: [criterion("story", "story", "confirmed"), criterion("user", "user", "reported"), criterion("ci", "ci", "open")],
  history: [{ at, actor: "user", scope, reason: "Changed", criteria: [criterion("user", "user", "open")], revision: 3 }],
  pendingScope: { ...scope, criteria: ["Something else"] },
  plan: [{ id: "a", title: "A", status: "doing", progress: 40, estimateMinutes: 30 }],
  timeline: [{ id: "a", title: "A", status: "doing", progress: 40, estimateMinutes: 30, key: "id:a", at }],
  response: { question: "Old?", answer: "Yes", delivery: "sent" },
  report: { summary: "Half done", files: [] },
  verification: "strict",
  audit: {
    token: "token",
    fingerprint: "old",
    state: "passed",
    reviewer: "other",
    at,
    approved: false,
    items: [{ criterionId: "user", result: "pass", finding: "ok" }],
    message: "Waiting for your approval.",
  },
  repairs: 1,
  failureKeys: ["key"],
  storyRevision: 2,
  storyCriteria: ["story"],
  incoming: ["New story criterion"],
  prUrl: "https://example.test/pull/1",
  head: null,
  message: "",
  seconds: 12,
  thread: "session",
  nativeId: "native",
  nativeText: "Deliver the old work",
  pending: null,
  dispatched: false,
  prior: "active",
  requests: ["old"],
  generation: "generation",
  manualPause: true,
};
const records = [
  record,
  {
    ...record,
    id: "22222222-2222-4222-8222-222222222222",
    agentId: "b",
    provider: "codex",
    state: "pending",
    verification: "independent",
    pending: { kind: "pause" },
  },
  {
    ...record,
    id: "33333333-3333-4333-8333-333333333333",
    agentId: "c",
    state: "pending",
    pending: { kind: "revise", objective: "New" },
    dispatched: true,
  },
  {
    ...record,
    id: "44444444-4444-4444-8444-444444444444",
    agentId: "d",
    state: "completed",
    verification: "off",
    native: false,
    question: null,
    pending: { kind: "resume" },
  },
  // The linked work item could not be read, which only the removed link ever reset.
  ...["draft", "active"].map((state, i) => ({
    ...record,
    id: `5555555${i}-5555-4555-8555-555555555555`,
    agentId: "stale-" + state,
    state,
    native: false,
    question: null,
    stale: true,
    sourceStale: true,
    message: "Could not read the work item.",
  })),
];

test("records saved by earlier versions still load", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "paseo-goals-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, "goals-v1"));
  for (const item of records) await writeFile(join(folder, "goals-v1", item.id + ".json"), JSON.stringify(item));
  const repo = new GoalRepository(folder, async () => true);
  await repo.load();
  assert.equal(repo.incomplete, false);
  assert.equal(repo.all().length, records.length);
  // Changes that can no longer be sent are forgotten, so nothing is left waiting for them.
  const states = Object.fromEntries(repo.all().map((g) => [g.agentId, g.pending ? "pending" : g.state]));
  assert.deepEqual(states, { test: "paused", b: "active", c: "active", d: "completed", "stale-draft": "draft", "stale-active": "active" });
  for (const g of repo.all().filter((x) => x.agentId.startsWith("stale-"))) assert.deepEqual([g.stale, g.message], [false, ""], g.agentId);

  // The paused work item chat can still be read and stopped, and the session takes a new goal.
  const agent = { id: "test", provider: "claude", labels: { "c4-target": "AB#7" }, metadata: {}, workspaceId: "w", cwd: folder };
  const host = { agents: { ref: () => ({ refresh: async () => ({ agent }) }) } } as unknown as Host;
  const native = { provider: "claude", workspaceId: "w", threadId: "session", interactive: true, busy: true, state: "none" };
  const goals = new Goals({
    folder,
    settings: async () => ({ goalMode: "smart" }),
    owned: async () => true,
    read: async () => ({ ...native, id: null, objective: null, seconds: null }) as NativeSnapshot,
  });
  const read = (await goals.read(host, "test")).goal!;
  assert.equal(read.state, "paused");
  assert.equal(read.criteria.length, 3);
  const change = async (action: Parameters<Goals["change"]>[1]["action"], id?: string, revision = 0) =>
    (await goals.change(host, { agentId: "test", requestId: randomUUID(), id, revision, action })).goal!;
  const stopped = await change({ kind: "stop" }, read.id, read.revision);
  assert.equal(stopped.state, "stopped");
  assert.equal(stopped.message, "Stopped.");
  const next = await change({ kind: "create", original: "New", scope: { ...scope, criteria: ["Done"] } });
  assert.equal(next.nativeStart, "queued");
});
