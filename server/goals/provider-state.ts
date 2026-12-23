// The plugin SDK has no Goal reader. Only inspect the local provider's own saved state.
// A file that is missing, unrecognised or incomplete must never look like an empty session.
import { lstat, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { openToRead } from "../system.ts";

const uuid = z.uuid();
const objective = z.string().min(1).max(16_384);
const codexRow = z.object({
  goal_id: z.string().min(1).max(128),
  status: z.enum(["active", "paused", "blocked", "complete", "usage_limited", "budget_limited"]),
  objective,
  time_used_seconds: z.int().nonnegative(),
});
type State = "active" | "paused" | "blocked" | "complete" | "limited";
export type ObservedGoal = { id: string; objective: string; state: State; seconds: number | null };
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";
const invalid = () => new Error("Unrecognized goal storage format.");

function folder(value: string | undefined, fallback: string) {
  if (value === undefined) return fallback;
  if (!isAbsolute(value)) throw invalid();
  return value;
}

async function regular(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile()) throw invalid();
  return stat;
}

export async function codexState(thread: string, env: NodeJS.ProcessEnv): Promise<ObservedGoal | null> {
  uuid.parse(thread);
  const root = folder(env.CODEX_HOME, join(homedir(), ".codex"));
  // Avoid guessing which database to read for custom TOML overrides.
  const config = join(root, "config.toml");
  try {
    if ((await regular(config)).size > 1024 * 1024 || /sqlite_home/i.test(await readFile(config, "utf8"))) throw invalid();
  } catch (e) {
    if (!missing(e)) throw e;
  }
  const database = folder(env.CODEX_SQLITE_HOME, root);
  let file = join(database, "goals_1.sqlite");
  try {
    await regular(file);
  } catch (e) {
    if (!missing(e)) throw e;
    file = join(database, "state_5.sqlite");
    await regular(file);
  }
  const { DatabaseSync } = await import("node:sqlite");
  const connection = new DatabaseSync(file, { readOnly: true });
  try {
    connection.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF");
    const result = connection
      .prepare("SELECT goal_id, status, objective, time_used_seconds FROM thread_goals WHERE thread_id = ?")
      .get(thread);
    if (!result) return null;
    const row = codexRow.parse(result);
    return {
      id: row.goal_id,
      objective: row.objective,
      state: row.status === "usage_limited" || row.status === "budget_limited" ? "limited" : row.status,
      seconds: row.time_used_seconds,
    };
  } finally {
    connection.close();
  }
}

const verdict = z.object({
  uuid,
  isSidechain: z.literal(false),
  attachment: z.object({
    type: z.literal("goal_status"),
    condition: objective,
    met: z.boolean(),
    failed: z.boolean().optional(),
    sentinel: z.boolean().optional(),
  }),
});

// Bounded scan: only a complete start marker establishes identity. An end marker is
// a clear, not proof of success. Replacing the condition gives a new run its own id.
function transcriptReader(thread: string) {
  let latest: ObservedGoal | null = null;
  let capped = false;
  return (lines: string[], complete: boolean): ObservedGoal | null | undefined => {
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]!;
      if (!line.includes("goal_status") && !line.includes("A hook blocked the turn")) continue;
      const data = JSON.parse(line);
      if (data.sessionId !== thread || data.isSidechain === true) continue;
      if (data.type === "system" && typeof data.content === "string" && data.content.startsWith("A hook blocked the turn") && !latest)
        capped = true;
      if (data.type !== "attachment" || data.attachment?.type !== "goal_status") continue;
      const { uuid: id, attachment } = verdict.parse(data);
      if (latest && attachment.condition !== latest.objective) throw invalid();
      if (attachment.sentinel) {
        if (attachment.met) {
          if (latest) throw invalid();
          return null;
        }
        return { id, objective: attachment.condition, seconds: null, state: latest?.state ?? "active" };
      }
      latest ??= {
        id,
        objective: attachment.condition,
        seconds: null,
        state: attachment.failed || capped ? "blocked" : attachment.met ? "complete" : "active",
      };
    }
    if (!complete) return undefined;
    if (latest) throw invalid();
    return null;
  };
}

export function transcriptGoal(thread: string, lines: string[], complete: boolean): ObservedGoal | null {
  const result = transcriptReader(thread)(lines, complete);
  if (result === undefined) throw invalid();
  return result;
}

export class TranscriptLimit extends Error {}
export class TranscriptChanging extends Error {}

export async function claudeState(thread: string, cwd: string, env: NodeJS.ProcessEnv): Promise<ObservedGoal | null> {
  uuid.parse(thread);
  const root = folder(env.CLAUDE_CONFIG_DIR, join(homedir(), ".claude"));
  const path = await realpath(cwd);
  const key = (process.platform === "darwin" ? path.normalize("NFC") : path).replace(/[^A-Za-z0-9]/g, "-");
  const project = join(root, "projects", key);
  if (!(await lstat(project)).isDirectory()) throw invalid();
  const file = join(project, thread + ".jsonl");
  const first = await regular(file);
  if (!first.size) throw new TranscriptChanging();
  // Scan backwards in bounded chunks. A recent marker normally ends the read
  // immediately. Never interpret a partial history as an empty session.
  const limit = Math.max(0, first.size - 32 * 1024 * 1024);
  const input = await openToRead(file);
  const consume = transcriptReader(thread);
  try {
    let end = first.size;
    let suffix: Buffer = Buffer.alloc(0);
    while (end > limit) {
      const start = Math.max(limit, end - 512 * 1024);
      const chunk = Buffer.alloc(end - start);
      if ((await input.read(chunk, chunk.length, start)) !== chunk.length || (end === first.size && chunk.at(-1) !== 10))
        throw new TranscriptChanging();
      end = start;
      const data: Buffer = suffix.length ? Buffer.concat([chunk, suffix]) : chunk;
      const offset = start ? data.indexOf(10) + 1 : 0;
      if (start && !offset) {
        if (data.length > 8 * 1024 * 1024) throw new TranscriptLimit();
        suffix = data;
        continue;
      }
      suffix = data.subarray(0, offset);
      const block = data.subarray(offset);
      const lines = block.includes("goal_status") || block.includes("A hook blocked the turn") ? block.toString("utf8").split("\n") : [];
      const result = consume(lines, !start);
      if (result !== undefined) {
        const after = await regular(file);
        if (first.ino !== after.ino || first.size !== after.size || first.mtimeMs !== after.mtimeMs) throw new TranscriptChanging();
        return result;
      }
    }
    throw new TranscriptLimit();
  } finally {
    await input.close();
  }
}
