// The plugin SDK has no Goal reader. Only inspect the local provider's own saved state.
// A file that is missing, unrecognised or incomplete must never look like an empty session.
import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { transcriptPath, AmbiguousTranscript } from "./claude-path.ts";
import { sensitive } from "./policy.ts";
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
// ended: the provider dropped the goal (met or impossible), only its transcript record is left.
// cleared: a later /goal clear was answered with "No goal set", so Claude holds nothing either.
export type ObservedGoal = { id: string; objective: string; state: State; seconds: number | null; ended?: boolean; cleared?: boolean };
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";
const invalid = () => new Error("Unrecognized goal storage format.");

function folder(value: string | undefined, fallback: string) {
  if (value === undefined) return fallback;
  if (!isAbsolute(value)) throw invalid();
  return value;
}

function providerHome(env: NodeJS.ProcessEnv) {
  return folder(process.platform === "win32" ? env.USERPROFILE : env.HOME, homedir());
}

async function regular(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile()) throw invalid();
  return stat;
}

export class UnsupportedDatabasePath extends Error {}

// Only an unambiguous top-level string is safe to resolve without a TOML parser.
// Codex gives this setting priority over CODEX_SQLITE_HOME.
async function codexDatabase(root: string, env: NodeJS.ProcessEnv) {
  const config = join(root, "config.toml");
  let text = "";
  try {
    if ((await regular(config)).size > 1024 * 1024) throw new UnsupportedDatabasePath();
    text = (await readFile(config, "utf8")).replace(/^\s*#.*$/gm, "");
  } catch (e) {
    if (!missing(e)) throw e;
  }
  if (!/sqlite_home/i.test(text)) return folder(env.CODEX_SQLITE_HOME, root);
  const match = /^[ \t]*sqlite_home[ \t]*=[ \t]*("(?:[^"\\\r\n]|\\.)*"|'[^'\r\n]*')[ \t]*(?:#.*)?$/m.exec(text);
  if (!match || text.match(/sqlite_home/gi)?.length !== 1 || /\[|"""|'''/.test(text.slice(0, match.index)))
    throw new UnsupportedDatabasePath();
  const raw = match[1]!;
  try {
    const path = raw.startsWith("'") ? raw.slice(1, -1) : JSON.parse(raw);
    if (isAbsolute(path)) return path as string;
  } catch {
    /* Unsupported TOML escape. */
  }
  throw new UnsupportedDatabasePath();
}

export async function codexState(thread: string, env: NodeJS.ProcessEnv): Promise<ObservedGoal | null> {
  uuid.parse(thread);
  const root = folder(env.CODEX_HOME, join(providerHome(env), ".codex"));
  const database = await codexDatabase(root, env);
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
    unfinished: z.boolean().optional(),
    sentinel: z.boolean().optional(),
  }),
});

const goalMarkers = ["goal_status", "A hook blocked the turn", "stdout>No goal set"];
const nothingToClear = z.object({
  type: z.literal("system"),
  subtype: z.literal("local_command"),
  content: z.literal("<local-command-stdout>No goal set</local-command-stdout>"),
  commandRun: z.object({ command: z.literal("goal"), args: z.string().regex(/^\s*(clear|reset|off|stop|none|cancel)\s*$/i) }),
});

// Bounded scan: only a complete start marker establishes identity. An end marker is
// a clear, not proof of success. Replacing the condition gives a new run its own id.
function transcriptReader(thread: string) {
  let latest: ObservedGoal | null = null;
  let capped = false;
  let cleared = false;
  return (lines: string[], complete: boolean): ObservedGoal | null | undefined => {
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]!;
      if (!goalMarkers.some((text) => line.includes(text))) continue;
      const data = JSON.parse(line);
      if (data.sessionId !== thread || data.isSidechain === true) continue;
      if (!latest && nothingToClear.safeParse(data).success) cleared = true;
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
        return {
          id,
          objective: attachment.condition,
          seconds: null,
          state: latest?.state ?? "active",
          ...((latest?.ended || cleared) && { ended: true }),
          ...(cleared && { cleared: true }),
        };
      }
      latest ??= {
        id,
        objective: attachment.condition,
        seconds: null,
        state: attachment.failed || attachment.unfinished || capped ? "blocked" : attachment.met ? "complete" : "active",
        ...((attachment.met || attachment.failed) && { ended: true }),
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

const MiB = 1024 * 1024;
const blockSize = MiB / 2;
const recent = new Map<string, { stamp: string; result: ObservedGoal | null }>();
async function version(file: string) {
  const info = await lstat(file, { bigint: true });
  if (!info.isFile() || !Number.isSafeInteger(Number(info.size))) throw invalid();
  return { size: Number(info.size), stamp: [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join("/") };
}
const marker = (data: Buffer) => goalMarkers.some((text) => data.includes(text));

// Scan from the end. Only materialize a split record if it contains a marker.
// A very large ordinary tool result should not cause quadratic copying or a false limit.
async function scan(thread: string, file: string, size: number) {
  const input = await openToRead(file);
  const consume = transcriptReader(thread);
  const limit = Math.max(0, size - 128 * MiB);
  let end = size;
  let recordEnd = size;
  let next: Buffer = Buffer.alloc(0);
  let continuationHit = false;
  let identified = false;
  const bytes = async (start: number, length: number) => {
    const data = Buffer.allocUnsafe(length);
    if ((await input.read(data, length, start)) !== length) throw new TranscriptChanging();
    return data;
  };
  try {
    while (end > limit) {
      const start = Math.max(limit, end - blockSize);
      const data = await bytes(start, end - start);
      if (end === size && data.at(-1) !== 10) throw new TranscriptChanging();
      // Confirm a session record before interpreting a missing marker as no goal.
      if (!identified) {
        const index = data.indexOf(thread, start ? data.indexOf(10) + 1 : 0);
        if (index !== -1) {
          const from = data.lastIndexOf(10, index) + 1;
          const to = data.indexOf(10, index);
          if ((!start || from) && to !== -1) identified = JSON.parse(data.toString("utf8", from, to))?.sessionId === thread;
        }
      }
      const offset = start ? data.indexOf(10) + 1 : 0;
      const body = data.subarray(offset);
      const split = body.lastIndexOf(10) + 1;
      const complete = body.subarray(0, split);
      const partial = body.subarray(split);
      const hit: boolean = continuationHit || marker(partial) || marker(Buffer.concat([partial.subarray(-32), next]));
      if (!start || offset) {
        const lines = marker(complete) ? complete.toString("utf8").split("\n") : [];
        if (hit) {
          const rest = recordEnd - end;
          if (rest > 8 * MiB) throw new TranscriptLimit();
          const line = rest ? Buffer.concat([partial, await bytes(end, rest)]) : partial;
          lines.push(line.toString("utf8"));
        }
        const result = consume(lines, !start);
        if (result !== undefined) {
          if (!result && !identified && !lines.some((line) => line.includes(thread) && JSON.parse(line)?.sessionId === thread))
            throw new AmbiguousTranscript();
          return result;
        }
        recordEnd = start + offset;
        continuationHit = marker(data.subarray(0, offset));
      } else continuationHit = hit;
      next = data.subarray(0, Math.min(offset || 32, 32));
      end = start;
    }
    throw new TranscriptLimit();
  } finally {
    await input.close();
  }
}

export async function claudeState(thread: string, cwd: string, env: NodeJS.ProcessEnv): Promise<ObservedGoal | null> {
  uuid.parse(thread);
  const root = folder(env.CLAUDE_CONFIG_DIR, join(providerHome(env), ".claude"));
  const file = await transcriptPath(root, cwd, thread);
  const first = await version(file);
  if (!first.size) throw new TranscriptChanging();
  const cached = recent.get(file);
  if (cached?.stamp === first.stamp) return cached.result && { ...cached.result };
  const result = await scan(thread, file, first.size);
  if (first.stamp !== (await version(file)).stamp) throw new TranscriptChanging();
  // No transcript text, failed reads or speculative empty results in the cache.
  if (!result || !sensitive(result.objective)) {
    if (recent.size >= 64) recent.delete(recent.keys().next().value!);
    recent.set(file, { stamp: first.stamp, result: result && { ...result } });
  }
  return result;
}
