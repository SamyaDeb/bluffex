// Keeps child processes running: restarts one that ends, waiting longer when it keeps failing.
import { spawn, type ChildProcess } from "node:child_process";

export interface Proc { name: string; cwd: string; args: string[]; env: Record<string, string> }
export interface Options { log: (event: string, facts?: Record<string, unknown>) => void; uid?: number; firstWaitMs?: number; maxWaitMs?: number; stableMs?: number }

export class Supervisor {
  private readonly kids = new Map<string, { child: ChildProcess | null; restarts: number; wait: number; timer?: ReturnType<typeof setTimeout> }>();
  private stopping = false;
  constructor(private readonly o: Options) {}

  start(p: Proc) {
    this.kids.set(p.name, { child: null, restarts: 0, wait: this.o.firstWaitMs ?? 1_000 });
    this.run(p);
  }
  private run(p: Proc) {
    const k = this.kids.get(p.name)!, { log, uid, firstWaitMs = 1_000, maxWaitMs = 30_000, stableMs = 60_000 } = this.o, since = Date.now();
    // The child gets exactly the settings listed for it: no other process's keys, and nothing of ours.
    const child = (k.child = spawn(process.execPath, p.args, { cwd: p.cwd, env: p.env, stdio: ["ignore", "inherit", "inherit"], ...(uid === undefined ? {} : { uid, gid: uid }) }));
    log("process_started", { name: p.name, pid: child.pid });
    let over = false;
    const ended = (code: number | null, signal: string | null) => {
      if (over) return;
      over = true;
      k.child = null;
      if (this.stopping) return;
      if (Date.now() - since > stableMs) k.wait = firstWaitMs;
      log("process_ended", { name: p.name, code, signal, restart_in_ms: k.wait });
      k.timer = setTimeout(() => (k.restarts++, this.run(p)), k.wait);
      k.wait = Math.min(k.wait * 2, maxWaitMs);
    };
    child.on("exit", ended);
    child.on("error", () => ended(null, "could not start"));
  }
  /** Public facts only. */
  status() {
    return Object.fromEntries([...this.kids].map(([n, k]) => [n, { running: !!k.child, restarts: k.restarts }]));
  }
  pid = (name: string) => this.kids.get(name)?.child?.pid;
  /** Asks everybody to stop (bots finish their hand first), then ends what is left. */
  async stop(graceMs: number) {
    this.stopping = true;
    const left = [...this.kids.values()].flatMap((k) => (clearTimeout(k.timer), k.child ? [k.child] : []));
    const gone = Promise.all(left.map((c) => new Promise<void>((ok) => c.once("exit", () => ok()))));
    for (const c of left) c.kill("SIGTERM");
    let late: ReturnType<typeof setTimeout>;
    await Promise.race([gone, new Promise((ok) => (late = setTimeout(ok, graceMs)))]);
    clearTimeout(late!);
    for (const c of left) if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL");
  }
}
