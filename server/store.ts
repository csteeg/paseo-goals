import { readFile, lstat, writeFile, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { ZodType } from "zod";
import { folderReady, localFile } from "./system.ts";
export class Store {
  readonly folder: string;
  constructor(folder: string) {
    this.folder = folder;
  }
  async read<T>(name: string, schema: ZodType<T>): Promise<T | null> {
    const path = localFile(this.folder, name);
    try {
      if (!(await lstat(this.folder)).isDirectory() || !(await lstat(path)).isFile()) return null;
      return schema.parse(JSON.parse(await readFile(path, "utf8")));
    } catch {
      return null;
    }
  }
  async write(name: string, value: unknown) {
    await folderReady(this.folder);
    const path = localFile(this.folder, name);
    const temp = path + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temp, JSON.stringify(value), { mode: 0o600, flag: "wx", flush: true });
      await rename(temp, path);
    } finally {
      await rm(temp, { force: true });
    }
  }
}
