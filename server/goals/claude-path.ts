import { lstat, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";

// Claude's SDK shortens long canonical paths, including Windows worktree paths.
export function projectKey(path: string) {
  const clean = path.replace(/[^a-zA-Z0-9]/g, "-");
  if (clean.length <= 200) return clean;
  let hash = 0;
  for (let i = 0; i < path.length; i++) hash = (Math.imul(31, hash) + path.charCodeAt(i)) | 0;
  return clean.slice(0, 200) + "-" + Math.abs(hash).toString(36);
}

export class AmbiguousTranscript extends Error {}
export class MissingTranscript extends Error {}

async function locate(project: string, name: string) {
  try {
    if (!(await lstat(project)).isDirectory()) throw new AmbiguousTranscript();
    const file = join(project, name);
    if (!(await lstat(file)).isFile()) throw new AmbiguousTranscript();
    return file;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw e;
  }
}

// A resumed session can still write in its original project. Only probe the
// exact UUID in this profile. Never inspect other users' transcripts or follow links.
const misses = new Map<string, number>();
export async function transcriptPath(root: string, cwd: string, thread: string) {
  const projects = join(root, "projects");
  const path = await realpath(cwd).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return cwd;
    throw e;
  });
  const expected = join(projects, projectKey(process.platform === "darwin" ? path.normalize("NFC") : path));
  const name = thread + ".jsonl";
  const direct = await locate(expected, name);
  if (direct) return direct;

  const key = join(projects, name);
  if ((misses.get(key) ?? 0) > Date.now()) throw new MissingTranscript();
  if (!(await lstat(projects)).isDirectory()) throw new AmbiguousTranscript();
  let match: string | undefined;
  let count = 0;
  for await (const entry of await opendir(projects)) {
    if (++count > 256) throw new AmbiguousTranscript();
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const candidate = await locate(join(projects, entry.name), name);
    if (!candidate) continue;
    if (match) throw new AmbiguousTranscript();
    match = candidate;
  }
  if (!match) {
    if (misses.size >= 64) misses.delete(misses.keys().next().value!);
    misses.set(key, Date.now() + 5000);
    throw new MissingTranscript();
  }
  return match;
}
