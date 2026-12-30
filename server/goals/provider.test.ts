import { waitForIdle } from "./idle.ts";
import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { changeNative, NativeNotReady, readNative, type NativeCommand } from "./provider.ts";
import { transcriptGoal } from "./provider-state.ts";
import { projectKey } from "./claude-path.ts";
import { Goals } from "./service.ts";

const thread = "01941d27-f9df-755c-a24e-9efdc2a32068";
const marker = "5ae16d17-33ac-460c-b89b-a414feb45318";
const owner = async () => true;
const agentId = "agent-1";

async function profile(t: TestContext, provider = "codex") {
  const home = await realpath(await mkdtemp(join(tmpdir(), "goals-provider-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  const agent = {
    id: agentId,
    provider,
    workspaceId: "workspace",
    cwd: home,
    runtimeInfo: { provider, sessionId: thread },
    status: "idle",
    pendingPermissions: [] as string[],
    background: false,
    providerUnavailable: false,
  };
  const host = {
    agent,
    home,
    sent: [] as string[],
    held: false,
    supported: true,
    respond: async (_text: string) => {},
  };
  const api = {
    agents: {
      ref: () => ({
        refresh: async () => ({ agent }),
        commands: async () => ({
          agentId,
          commands: host.supported ? [{ name: "goal", kind: provider === "claude" ? "skill" : "command" }] : [],
        }),
        queue: { list: async () => ({ held: host.held, items: [] }) },
        send: async (text: string, options: { activeTurnBehavior: string }) => {
          assert.equal(options.activeTurnBehavior, "steer");
          host.sent.push(text);
          await host.respond(text);
        },
      }),
    },
    config: {
      get: async () => ({
        config: { providers: { [provider]: { env: { CLAUDE_CONFIG_DIR: home, CODEX_HOME: home, CODEX_SQLITE_HOME: home } } } },
      }),
    },
  } as unknown as Parameters<typeof readNative>[0];
  return { host, api, read: () => readNative(api, agentId) };
}

function codexFixture(home: string, filename = "goals_1.sqlite") {
  const file = join(home, filename);
  const setup = new DatabaseSync(file);
  setup.exec("CREATE TABLE thread_goals(thread_id TEXT PRIMARY KEY,goal_id TEXT,objective TEXT,status TEXT,time_used_seconds INTEGER)");
  setup.close();
  return (state: string, text = "Implementeer de story", id = "g1") => {
    const db = new DatabaseSync(file);
    try {
      if (state === "clear") db.prepare("DELETE FROM thread_goals WHERE thread_id=?").run(thread);
      else db.prepare("INSERT OR REPLACE INTO thread_goals VALUES(?,?,?,?,?)").run(thread, id, text, state, 47);
    } finally {
      db.close();
    }
  };
}

test("Codex reads the saved thread and confirms each command through a fresh observation", async (t) => {
  const { host, api, read } = await profile(t);
  const put = codexFixture(host.home);
  const change = async (command: NativeCommand) => changeNative(api, agentId, await read(), command, owner);
  let title = "";
  host.respond = async (text) => {
    const arg = text.slice("/goal ".length);
    if (!["clear", "resume", "pause"].includes(arg)) title = arg;
    put(arg === "clear" ? "clear" : arg === "pause" ? "paused" : "active", title);
  };
  assert.equal((await read()).state, "none");
  const started = await change({ kind: "create", objective: "Doel A" });
  assert.equal(started.id, "g1");
  assert.equal(started.seconds, 47);
  assert.equal((await change({ kind: "revise", objective: "Doel B" })).objective, "Doel B");
  assert.equal((await change({ kind: "pause" })).state, "paused");
  // A new objective also makes a paused Codex goal active again.
  assert.equal((await change({ kind: "revise", objective: "Doel C" })).state, "active");
  assert.equal((await change({ kind: "pause" })).state, "paused");
  assert.equal((await change({ kind: "resume" })).state, "active");
  assert.equal((await change({ kind: "clear" })).state, "none");
  assert.deepEqual(host.sent, [
    "/goal Doel A",
    "/goal Doel B",
    "/goal pause",
    "/goal Doel C",
    "/goal pause",
    "/goal resume",
    "/goal clear",
  ]);
});

test("unknown storage, unsupported status, config override and unavailable provider cannot claim an empty thread", async (t) => {
  const { host, read } = await profile(t);
  assert.equal((await read()).state, "unknown");
  const put = codexFixture(host.home, "state_5.sqlite");
  put("budget_limited");
  assert.equal((await read()).state, "limited");
  put("active", "password=secret-example");
  assert.equal((await read()).state, "unknown");
  put("new-status");
  assert.equal((await read()).state, "unknown");
  put("complete");
  assert.equal((await read()).state, "complete");
  await writeFile(join(host.home, "config.toml"), 'sqlite_home = "secret-directory"');
  const snapshot = await read();
  assert.equal(snapshot.state, "unknown");
  assert.ok(!JSON.stringify(snapshot).includes("secret-directory"));
  host.agent.providerUnavailable = true;
  assert.equal((await read()).interactive, false);
  assert.deepEqual(host.sent, []);
});

test("re-check identity, command, queue, permissions and ownership before dispatch", async (t) => {
  const { host, api, read } = await profile(t);
  const put = codexFixture(host.home);
  const empty = await read();
  const start = (objective: string, allow = owner) => changeNative(api, agentId, empty, { kind: "create", objective }, allow);
  for (const text of ["", "  RESET ", "clear", "resume", "stop", "pause", "off", "none", "cancel"]) await assert.rejects(start(text));
  await assert.rejects(start("X", async () => false));
  await assert.rejects(start("password=secret-example"));
  host.supported = false;
  await assert.rejects(start("X"));
  host.supported = true;
  host.held = true;
  await assert.rejects(start("X"), NativeNotReady);
  host.held = false;
  host.agent.pendingPermissions = ["p1"];
  await assert.rejects(start("X"));
  host.agent.pendingPermissions = [];
  host.agent.status = "running";
  await assert.rejects(start("X"), NativeNotReady);
  host.agent.status = "idle";
  host.agent.background = true;
  await assert.rejects(start("X"));
  host.agent.background = false;
  host.agent.runtimeInfo.sessionId = marker;
  await assert.rejects(start("X"));
  host.agent.runtimeInfo.sessionId = thread;
  put("active");
  await assert.rejects(start("X"));
  const old = await read();
  put("active", "Extern gewijzigd");
  await assert.rejects(changeNative(api, agentId, old, { kind: "clear" }, owner));
  assert.deepEqual(host.sent, []);
});

test("ambiguous dispatch returns unknown, never echoes the provider error or resends", async (t) => {
  const { host, api, read } = await profile(t);
  codexFixture(host.home);
  host.respond = async () => {
    throw new Error("never-echo-credentials");
  };
  const result = await changeNative(api, agentId, await read(), { kind: "create", objective: "Test A" }, owner);
  assert.equal(result.state, "unknown");
  assert.ok(!JSON.stringify(result).includes("never-echo-credentials"));
  assert.deepEqual(host.sent, ["/goal Test A"]);
});

const record = (met: boolean, flags: object = {}, other: object = {}) =>
  JSON.stringify({
    type: "attachment",
    sessionId: thread,
    isSidechain: false,
    uuid: marker,
    attachment: { type: "goal_status", condition: "Doel", met, ...flags },
    ...other,
  });

test("A provider without native support does not receive slash commands", async (t) => {
  const { host, api, read } = await profile(t, "other");
  const snapshot = await read();
  assert.equal(snapshot.state, "unsupported");
  await assert.rejects(changeNative(api, agentId, snapshot, { kind: "create", objective: "Doel" }, owner));
  assert.deepEqual(host.sent, []);
});

test("The observed thread must still be the recipient when the send resolves", async (t) => {
  const { host, api, read } = await profile(t);
  const put = codexFixture(host.home);
  host.respond = async () => {
    put("active", "Doel");
    host.agent.runtimeInfo.sessionId = marker;
  };
  const snapshot = await changeNative(api, agentId, await read(), { kind: "create", objective: "Doel" }, owner);
  assert.equal(snapshot.state, "unknown");
  assert.deepEqual(host.sent, ["/goal Doel"]);
});

test("Claude ignores another session and sidechains, verifies the original start marker and treats clear separately", () => {
  const start = record(false, { sentinel: true });
  assert.equal(
    transcriptGoal(thread, [start, record(true, {}, { sessionId: marker }), record(true, {}, { isSidechain: true })], true)?.state,
    "active",
  );
  assert.equal(transcriptGoal(thread, [start, record(false, { failed: true })], true)?.state, "blocked");
  assert.equal(transcriptGoal(thread, [start, record(true)], true)?.state, "complete");
  // Ended only by its own stop clause: the work is not done, whatever the verification mode.
  assert.equal(transcriptGoal(thread, [start, record(true, { unfinished: true })], true)?.state, "blocked");
  assert.equal(transcriptGoal(thread, [start, record(true, { sentinel: true })], true), null);
  assert.throws(() => transcriptGoal(thread, [record(true)], true));
  // Claude had already ended the goal, so /goal reset only answers that there is none.
  const command = (args: string, over = {}) =>
    JSON.stringify({
      type: "system",
      subtype: "local_command",
      sessionId: thread,
      isSidechain: false,
      content: "<local-command-stdout>No goal set</local-command-stdout>",
      commandRun: { command: "goal", args },
      ...over,
    });
  const ended = [start, record(true, { unfinished: true })];
  assert.equal(transcriptGoal(thread, [...ended, command("reset")], true), null);
  assert.equal(transcriptGoal(thread, [...ended, command("reset"), start], true)?.state, "active");
  // Asking for the status is not a reset, and neither is quoted text or another session.
  assert.equal(transcriptGoal(thread, [...ended, command("")], true)?.state, "blocked");
  assert.equal(transcriptGoal(thread, [...ended, command("reset", { type: "user" })], true)?.state, "blocked");
  assert.equal(transcriptGoal(thread, [...ended, command("reset", { sessionId: marker })], true)?.state, "blocked");
  assert.throws(() => transcriptGoal(thread, [], false));
  assert.throws(() => transcriptGoal(thread, [start, record(true, { condition: "Iets anders" })], true));
});

test("Claude clears a saved goal on pause and starts a fresh goal when explicitly resumed", async (t) => {
  const { host, api, read } = await profile(t, "claude");
  const project = join(host.home, "projects", host.home.replace(/[^a-zA-Z0-9]/g, "-"));
  await mkdir(project, { recursive: true });
  const file = join(project, thread + ".jsonl");
  const start = record(false, { sentinel: true });
  const cleared = record(true, { sentinel: true });
  assert.equal((await read()).state, "unknown");
  await writeFile(file, start);
  assert.equal((await read()).state, "unknown");
  await writeFile(file, start + "\n");
  host.respond = async () => {
    await writeFile(file, [start, cleared, ""].join("\n"));
  };
  const paused = await changeNative(api, agentId, await read(), { kind: "pause" }, owner);
  assert.equal(paused.state, "none");
  host.respond = async () => {
    await writeFile(file, [start, cleared, record(false, { sentinel: true }, { uuid: thread }), ""].join("\n"));
  };
  const resumed = await changeNative(api, agentId, paused, { kind: "create", objective: "Doel" }, owner);
  assert.equal(resumed.state, "active");
  assert.equal(resumed.id, thread);
  await writeFile(file, [start, record(false, { failed: true }), ""].join("\n"));
  const blocked = await read();
  assert.equal(blocked.state, "blocked");
  const retried = await changeNative(api, agentId, blocked, { kind: "resume" }, owner);
  assert.equal(retried.state, "active");
  assert.notEqual(retried.id, blocked.id);
  assert.deepEqual(host.sent, ["/goal clear", "/goal Doel", "/goal Doel"]);
});

test("Idle listeners are bounded, event driven and released on cancellation or timeout", async () => {
  for (const abort of [true, false]) {
    let listeners = 0,
      reads = 0;
    const controller = new AbortController();
    const ref = {
      subscribe: () => {
        listeners++;
        return () => listeners--;
      },
      refresh: async () => {
        reads++;
        return { agent: { id: "a", status: "running" } };
      },
    };
    const waiting = waitForIdle({ agents: { ref: () => ref } } as unknown as Parameters<typeof waitForIdle>[0], "a", controller.signal, 10);
    if (abort) controller.abort();
    assert.equal(await waiting, false);
    assert.equal(listeners, 0);
    assert.equal(reads, 1);
  }
});

test("Long Claude sessions distinguish absent, early, split and recently cleared goals", async (t) => {
  const { host, read } = await profile(t, "claude");
  const project = join(host.home, "projects", host.home.replace(/[^a-zA-Z0-9]/g, "-"));
  await mkdir(project, { recursive: true });
  const file = join(project, thread + ".jsonl");
  const padding = (JSON.stringify({ type: "assistant", sessionId: thread, text: "x".repeat(8192) }) + "\n").repeat(650);
  const start = record(false, { sentinel: true });
  await writeFile(file, padding);
  assert.equal((await read()).state, "none");
  await writeFile(file, start + "\n" + padding + record(true) + "\n");
  assert.equal((await read()).state, "complete");
  const reset = {
    type: "system",
    subtype: "local_command",
    sessionId: thread,
    content: "<local-command-stdout>No goal set</local-command-stdout>",
    commandRun: { command: "goal", args: "reset" },
  };
  await appendFile(file, JSON.stringify(reset) + "\n" + padding);
  assert.equal((await read()).state, "none");
  const trailing = JSON.stringify({ x: "a".repeat(512 * 1024 - 100) }) + "\n";
  await writeFile(file, padding + start + "\n" + trailing);
  assert.equal((await read()).id, marker);
  await writeFile(file, padding + start + "\n" + record(true, { sentinel: true }) + "\n");
  assert.equal((await read()).state, "none");
  await writeFile(file, padding + start);
  assert.equal((await read()).state, "unknown");
});

test("Claude resolves long project keys, old project folders and rejects ambiguous or mismatched histories", async (t) => {
  const { host, read } = await profile(t, "claude");
  assert.equal(projectKey("D:\\projects\\" + "x".repeat(215)).slice(200), "-p1q7cs");
  const original = host.agent.cwd;
  const long = join(original, "a".repeat(120), "b".repeat(100));
  const project = join(host.home, "projects", projectKey(long));
  const file = join(project, thread + ".jsonl");
  await mkdir(project, { recursive: true });
  host.agent.cwd = long;
  const start = record(false, { sentinel: true }) + "\n";
  await writeFile(file, start);
  assert.equal((await read()).state, "active");
  host.agent.cwd = original;
  assert.equal((await read()).id, marker);
  const duplicate = join(host.home, "projects", "another-project");
  await mkdir(duplicate);
  await writeFile(join(duplicate, thread + ".jsonl"), start);
  const ambiguous = await read();
  assert.equal(ambiguous.state, "unknown");
  assert.equal(ambiguous.retryable, false);
  assert.match(ambiguous.reason!, /unique/);
  await rm(duplicate, { recursive: true });
  await writeFile(file, JSON.stringify({ sessionId: marker }) + "\n");
  assert.equal((await read()).state, "unknown");
});

test("Claude reads past 32 MiB and a huge unrelated tool result, then invalidates on append and replacement", async (t) => {
  const { host, read } = await profile(t, "claude");
  const project = join(host.home, "projects", projectKey(host.home));
  await mkdir(project, { recursive: true });
  const file = join(project, thread + ".jsonl");
  const ordinary = JSON.stringify({ sessionId: thread, type: "user", text: "hello" }) + "\n";
  await writeFile(file, ordinary);
  assert.equal((await read()).state, "none");
  const start = record(false, { sentinel: true }) + "\n";
  await appendFile(file, start);
  const huge = JSON.stringify({ sessionId: thread, type: "user", text: "a".repeat(9 * 1024 * 1024) }) + "\n";
  for (let i = 0; i < 4; i++) await appendFile(file, huge);
  assert.equal((await read()).state, "active");
  const snapshot = await read();
  snapshot.objective = "mutated";
  assert.equal((await read()).objective, "Doel");
  await appendFile(file, record(true) + "\n");
  assert.equal((await read()).state, "complete");
  await appendFile(file, record(true, { sentinel: true }));
  assert.equal((await read()).state, "unknown");
  await appendFile(file, "\n");
  assert.equal((await read()).state, "none");
  await rm(file);
  await writeFile(file, start);
  assert.equal((await read()).state, "active");
});

test("Claude recognizes marker text split at each byte across a read boundary", async (t) => {
  const { host, read } = await profile(t, "claude");
  const project = join(host.home, "projects", projectKey(host.home));
  await mkdir(project, { recursive: true });
  const file = join(project, thread + ".jsonl");
  const start = record(false, { sentinel: true }) + "\n";
  for (let i = 0; i < "goal_status".length; i++) {
    const padding = 512 * 1024 - (start.length - start.indexOf("goal_status") - i);
    await writeFile(file, start + JSON.stringify({ value: "a".repeat(padding - 13) }) + "\n");
    assert.equal((await read()).state, "active");
  }
});

test("Codex honors an absolute root sqlite_home ahead of the environment and ignores commented settings", async (t) => {
  const { host, read } = await profile(t);
  const config = join(host.home, "config.toml");
  const chosen = join(host.home, "db with spaces");
  await mkdir(chosen);
  codexFixture(host.home)("paused");
  codexFixture(chosen)("active");
  await writeFile(config, '# sqlite_home = "example"\nmodel = "test"\n');
  assert.equal((await read()).state, "paused");
  for (const path of [JSON.stringify(chosen), "'" + chosen + "'"]) {
    await writeFile(config, "sqlite_home = " + path + " # local\r\n[features]\r\ngoals = true\r\n");
    assert.equal((await read()).state, "active");
  }
  await writeFile(config, "[profiles.other]\nsqlite_home = " + JSON.stringify(chosen));
  const ambiguous = await read();
  assert.equal(ambiguous.state, "unknown");
  assert.equal(ambiguous.retryable, false);
  assert.ok(!JSON.stringify(ambiguous).includes(chosen));
});

test("Tool reads verify session identity without repeated provider I/O", async (t) => {
  const { host, api } = await profile(t);
  codexFixture(host.home);
  const settings = async () => ({ goalMode: "smart" as const });
  const goals = new Goals({ folder: host.home, settings, owned: owner });
  t.after(() => goals.stop());
  const via = { nonce: goals.opened(agentId, false), mode: "smart" as const };
  const get = t.mock.method(api.config, "get");
  const scope = { title: "Demo", objective: "Demo", criteria: ["Done"], constraints: "", requiresCode: false, checkPr: false };
  await goals.change(api, { agentId, revision: 0, requestId: "draft", action: { kind: "propose", scope, original: "Demo" } }, via);
  assert.equal(get.mock.callCount(), 1);
  assert.equal((await goals.read(api, agentId, undefined, via)).goal?.state, "draft");
  assert.equal(get.mock.callCount(), 2);
  host.agent.runtimeInfo.sessionId = marker;
  await assert.rejects(goals.read(api, agentId, undefined, via));
  assert.equal(get.mock.callCount(), 2);
});

test("A reconnect without a thread ID cannot permanently conflict a valid saved goal", async (t) => {
  const { host, api } = await profile(t);
  const put = codexFixture(host.home);
  host.respond = async (text) => put("active", text.slice(6));
  const goals = new Goals({ folder: host.home, settings: async () => ({ goalMode: "smart" }), owned: owner });
  t.after(() => goals.stop());
  const scope = { title: "Demo", objective: "Demo", criteria: ["Done"], constraints: "", requiresCode: false, checkPr: false };
  const saved = await goals.change(api, { agentId, revision: 0, requestId: "start", action: { kind: "create", scope, original: "Demo" } });
  assert.equal(saved.goal?.state, "active");
  host.agent.runtimeInfo.sessionId = "";
  const reconnect = await goals.read(api, agentId);
  assert.match(reconnect.message, /session ID/);
  assert.equal(reconnect.writable, false);
  assert.equal(reconnect.goal?.stale, true);
  host.agent.runtimeInfo.sessionId = thread;
  const restored = await goals.read(api, agentId);
  assert.equal(restored.goal?.state, "active");
  assert.equal(restored.goal?.stale, false);
  assert.equal(restored.goal?.revision, saved.goal?.revision);
  host.agent.runtimeInfo.sessionId = marker;
  assert.equal((await goals.read(api, agentId)).goal?.state, "conflict");
  assert.equal(host.sent.length, 1);
});
