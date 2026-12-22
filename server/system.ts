import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir, tmpdir } from "node:os";
import { join, isAbsolute } from "node:path";
import { open, rm, lstat, mkdir, writeFile, rename } from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";

export function dataPath() {
  const folder = process.env.PASEO_GOALS_DATA || join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "paseo-goals");
  if (!isAbsolute(folder)) throw Error("Absolute storage path required");
  return folder;
}
export async function folderReady(folder: string) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (!(await lstat(folder)).isDirectory()) throw Error("Invalid storage directory");
}
export function localFile(folder: string, name: string) {
  if (!/^[a-f0-9-]{36}\.json$/.test(name)) throw Error("Invalid goal name");
  return join(folder, name);
}
export async function removeFileIn(folder: string, name: string) {
  await folderReady(folder);
  await rm(localFile(folder, name), { force: true });
}
export async function openToRead(path: string) {
  const f = await open(path, "r");
  return {
    close: () => f.close(),
    read: async (buffer: Buffer, size: number, at: number) => (await f.read(buffer, 0, size, at)).bytesRead,
  };
}
export async function goalCheckout(cwd: string) {
  if (!isAbsolute(cwd)) return null;
  try {
    const { stdout } = await promisify(execFile)(
      "git",
      [
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=",
        "-C",
        cwd,
        "status",
        "--branch",
        "--porcelain=v2",
        "--untracked-files=normal",
        "--ignore-submodules=none",
      ],
      { cwd: tmpdir(), timeout: 4000, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" } },
    );
    return stdout.split(/\r?\n/).some((line) => line && !line.startsWith("# "))
      ? null
      : (/^# branch\.oid ([a-f0-9]{40,64})$/m.exec(stdout)?.[1] ?? null);
  } catch {
    return null;
  }
}
// A database transaction is an OS-backed writer lock. A crash releases it without timers or stale-file heuristics.
export function singleWriter(folder: string) {
  let db: DatabaseSync | undefined;
  let pending: Promise<boolean> | undefined;
  let stopped = false;
  async function acquire() {
    let candidate: DatabaseSync | undefined;
    try {
      await folderReady(folder);
      const { DatabaseSync } = await import("node:sqlite");
      if (stopped) return false;
      candidate = new DatabaseSync(join(folder, "owner.sqlite"));
      candidate.exec("BEGIN IMMEDIATE");
      db = candidate;
      return true;
    } catch {
      candidate?.close();
      return false;
    }
  }
  return {
    owned: async () =>
      !stopped &&
      (!!db ||
        (await (pending ??= acquire().finally(() => {
          pending = undefined;
        })))),
    close() {
      stopped = true;
      db?.close();
      db = undefined;
    },
  };
}

export async function publishEndpoint(folder: string, name: string, data: string) {
  await folderReady(folder);
  const info = await lstat(folder);
  if (process.platform !== "win32" && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid?.())) throw Error();
  const tmp = join(folder, crypto.randomUUID() + ".tmp");
  try {
    await writeFile(tmp, data, { mode: 0o600, flag: "wx" });
    await rename(tmp, join(folder, name));
  } finally {
    await rm(tmp, { force: true });
  }
}
