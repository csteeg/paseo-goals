import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
