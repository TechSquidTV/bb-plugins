import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { relative, isAbsolute, sep } from "node:path";
import type { ExperimentalHostRpcContext, ExperimentalHostWatchSubscription } from "@get-bb/plugin-sdk/host";
import type { signals } from "../shared/contract";

type Context = Pick<ExperimentalHostRpcContext<typeof signals>, "experimental_watch" | "experimental_emitSignal">;
type Watch = {
  ready: Promise<boolean>;
  subscriptions: ExperimentalHostWatchSubscription[];
  timer?: ReturnType<typeof setTimeout>;
};
const exec = promisify(execFile);

async function watchPaths(root: string) {
  // A linked worktree has a .git file pointing at its own index and HEAD.
  try {
    const { stdout } = await exec("git", ["rev-parse", "--absolute-git-dir"], {
      cwd: root,
      timeout: 4000,
    });
    const git = stdout.trimEnd();
    const rel = relative(root, git);
    if (isAbsolute(git) && (isAbsolute(rel) || rel.split(sep)[0] === "..") && git.split(sep).includes(".git"))
      return [root, git];
  } catch {
    /* A checkout need not be a Git repository. */
  }
  return [root];
}

export class WatchPool {
  private readonly active = new Map<string, Watch>();
  constructor(
    private readonly paths = watchPaths,
    private readonly ttl = 90000,
  ) {}
  private async close(key: string, watch: Watch) {
    if (this.active.get(key) !== watch) return;
    this.active.delete(key);
    clearTimeout(watch.timer);
    await Promise.allSettled(watch.subscriptions.map((s) => s.dispose()));
  }
  async dispose() {
    await Promise.all([...this.active].map(([key, w]) => this.close(key, w)));
  }
  // Multiple panels share one native watcher. Reads renew its lifetime, so even
  // crashed clients and lost disconnect events cannot leave it running forever.
  ensure(root: string, environmentId: string, ctx: Context) {
    const key = JSON.stringify([environmentId, root]);
    const current = this.active.get(key);
    const watch: Watch = current ?? {
      subscriptions: [],
      ready: Promise.resolve(false),
    };
    if (!current) {
      this.active.set(key, watch);
      watch.ready = (async () => {
        try {
          for (const rootPath of await this.paths(root)) {
            const sub = await ctx.experimental_watch({ rootPath, debounceMs: 120, maxWaitMs: 650 }, async (event) => {
              if (this.active.get(key) !== watch) return;
              if (event.kind === "watch-error") void this.close(key, watch);
              await ctx.experimental_emitSignal("changed", { environmentId });
            });
            if (this.active.get(key) !== watch) {
              await sub.dispose();
              return false;
            }
            watch.subscriptions.push(sub);
          }
          return true;
        } catch {
          await this.close(key, watch);
          return false;
        }
      })();
    }
    clearTimeout(watch.timer);
    watch.timer = setTimeout(() => void this.close(key, watch), this.ttl);
    return watch.ready;
  }
}
