import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import activate from "../../index.server.ts";
import { preferences } from "../../shared/settings.ts";
import { goalsWatch } from "../../shared/rpc/goals.ts";
import { query, serve } from "./channel.ts";
import { c4Sources } from "./bridge.ts";
import { linkedSummary } from "../../shared/goals/link.ts";
test("Bridge validates settings, project, commit source and rotating profile capability", async (t) => {
  const before = process.env.PASEO_HOME;
  const folder = await mkdtemp(join(tmpdir(), "linked-"));
  process.env.PASEO_HOME = folder;
  t.after(async () => {
    if (before === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = before;
    await rm(folder, { recursive: true, force: true });
  });
  const key = { organization: "demo", project: "project", id: 7 };
  let enabled = false;
  const sources = c4Sources(async () => enabled);
  const stop = await serve("c4", async () => ({
    key,
    plan: null,
    source: { criteria: ["test"], revision: 1 },
    check: { head: "sha", url: "pr1", checks: "passing", at: null },
  }));
  try {
    assert.equal(await sources.prepare!(7), false);
    enabled = true;
    assert.equal(await sources.prepare!(7), true);
    assert.equal(await sources.prepare!(8), false);
    assert.deepEqual(await sources.story(key), { criteria: ["test"], revision: 1 });
    await assert.rejects(sources.story({ ...key, project: "other" }));
    assert.equal(sources.checks(key, "pr2"), null);
    assert.equal(sources.checks(key, "pr1")?.head, "sha");
    const file = join(folder, "goal-link", "c4-v1.json");
    const d = JSON.parse(await readFile(file, "utf8"));
    await writeFile(file, JSON.stringify({ ...d, key: "0".repeat(64) }));
    await assert.rejects(query("c4", {}));
    assert.equal(await sources.prepare!(7), false);
    assert.equal(sources.resolve(7), null);
  } finally {
    stop();
  }
  const close = await serve("c4", async () => true);
  try {
    assert.equal(await query("c4", {}), true);
  } finally {
    close();
  }
  assert.equal(linkedSummary.safeParse([{ story: null }]).success, false);
});

test("A fresh host discovers C4 even when there are no PR goals and drops the link in Monitor", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "goals-auto-"));
  const home = process.env.PASEO_HOME;
  const data = process.env.PASEO_GOALS_DATA;
  process.env.PASEO_HOME = folder;
  process.env.PASEO_GOALS_DATA = join(folder, "data");
  const values = preferences.schema.parse({});
  let changed = () => {};
  const controller = new AbortController();
  const events: boolean[] = [];
  const server = {
    addHook() {},
    registerSettings: () => ({
      read: async () => ({ status: "ready", values }),
      subscribe(callback: () => void) {
        changed = callback;
        return () => {};
      },
    }),
    handle(rpc: { name: string }, watch: (input: object, context: object) => void) {
      if (rpc.name === goalsWatch.name)
        watch(
          {},
          {
            signal: controller.signal,
            push: async (event: unknown) => events.push(!!goalsWatch.event.parse(event).c4Available),
          },
        );
    },
  } as unknown as PluginServerContext;
  const stop = await serve("c4", async () => ({ goals: [], problem: null, epoch: "one" }));
  const deactivate = activate(server);
  t.after(async () => {
    controller.abort();
    deactivate();
    stop();
    if (home === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = home;
    if (data === undefined) delete process.env.PASEO_GOALS_DATA;
    else process.env.PASEO_GOALS_DATA = data;
    await rm(folder, { recursive: true, force: true });
  });
  for (let i = 0; i < 150 && !events.at(-1); i++) await delay(20);
  assert.equal(events.at(-1), true);
  assert.deepEqual(await query("goals", { kind: "summary" }), []);
  const first = (await query("goals", { kind: "summary", since: "" })) as { version: string; goals: unknown };
  assert.deepEqual(first.goals, []);
  assert.deepEqual(await query("goals", { kind: "summary", since: first.version }), { version: first.version, goals: null });
  values.goalMode = "monitor";
  changed();
  await assert.rejects(query("goals", { kind: "summary" }));
  assert.equal(events.at(-1), false);
});
