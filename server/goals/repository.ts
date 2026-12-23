import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { removeFileIn } from "../system.ts";
import { Store } from "../store.ts";
import { savedGoal, requireGoal, type SavedGoal } from "./state.ts";

export class GoalRepository {
  private readonly store: Store;
  private readonly entries = new Map<string, SavedGoal>();
  private damaged = false;
  private ordered?: readonly SavedGoal[];
  get incomplete() {
    return this.damaged;
  }
  private init: Promise<void> | undefined;
  private readonly queues = new Map<string, Promise<void>>();
  private readonly owned: () => Promise<boolean>;
  constructor(folder: string, owned: () => Promise<boolean>) {
    this.owned = owned;
    this.store = new Store(join(folder, "goals-v1"));
  }
  async load() {
    this.init ??= this.loadAll().catch((error) => {
      this.init = undefined;
      throw error;
    });
    await this.init;
  }
  private async loadAll() {
    // A standby process must not retain an old snapshot if it wins the lock later.
    requireGoal(await this.owned(), "Another installation manages this profile.");
    const files = await readdir(this.store.folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const found: SavedGoal[] = [];
    for (const file of files) {
      if (!/^[a-f0-9-]{36}\.json$/.test(file)) continue;
      const goal = await this.store.read(file, savedGoal);
      // An unreadable record may own a binding. Preserve it and block new bindings until recovery.
      if (!goal || goal.id + ".json" !== file) this.damaged = true;
      else found.push(goal);
    }
    for (const g of found) this.entries.set(g.id, g);
    this.ordered = undefined;
  }
  get(id: string) {
    return this.entries.get(id);
  }
  all() {
    return (this.ordered ??= Array.from(this.entries.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  }
  async save(g: SavedGoal) {
    const copy = savedGoal.parse(g);
    await this.store.write(copy.id + ".json", copy);
    this.entries.set(copy.id, copy);
    this.ordered = undefined;
  }
  async remove(id: string) {
    requireGoal(this.entries.has(id));
    await removeFileIn(this.store.folder, id + ".json");
    this.entries.delete(id);
    this.ordered = undefined;
  }
  run<T>(id: string, task: () => Promise<T>) {
    const previous = this.queues.get(id) ?? Promise.resolve();
    const result = previous.then(async () => {
      await this.load();
      return task();
    });
    const done = result.then(
      () => {},
      () => {},
    );
    this.queues.set(id, done);
    void done.then(() => {
      if (this.queues.get(id) === done) this.queues.delete(id);
    });
    return result;
  }
}
