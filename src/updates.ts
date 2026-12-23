//! A new version of Fetch on the disk, and the change to it. The program that runs keeps the files it started with; when
//! those in its folder are others, the page says so, and a restart puts the new version in the old one's place. The new one is
//! tried first, so one that doesn't start leaves the owner with the Fetch they have.
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/** The files Fetch runs on. Its tests and its papers can change without there being a new version. */
function parts(root: string): string[] {
  const inside = (dir: string, keep: (name: string) => boolean) => readdirSync(join(root, dir), { recursive: true, withFileTypes: true }).filter(f => f.isFile() && keep(f.name)).map(f => relative(root, join(f.parentPath, f.name))).filter(p => !p.startsWith(join("src", "testing"))).sort();
  return ["fetch", "tsconfig.json", ...inside("src", n => n.endsWith(".ts") && !n.endsWith(".test.ts")), ...inside("web", n => !n.startsWith(".")), ...inside("mod/hooks", n => n === "tools.ts")];
}

/** Names what is in the files, so touching or restoring one is no new version. */
export function buildOf(root: string): string {
  const h = createHash("sha256");
  for (const p of parts(root)) h.update(`${p}\0`).update(readFileSync(join(root, p))).update("\0");
  return h.digest("hex").slice(0, 16);
}
const stamps = (root: string) => parts(root).map(p => { const s = statSync(join(root, p)); return `${p}:${s.mtimeMs}:${s.size}`; }).join("\n");

export interface UpdateState {
  /** This run of the program; another after every restart. */
  run: string;
  /** The version that runs. */
  build: string;
  /** Another version is there. */
  ready: boolean;
  /** A restart is under way. */
  restarting: boolean;
  /** Why the version that is there can't be used, "" when nothing is known against it. */
  failed: string;
}

export interface UpdatesOptions {
  root: string;
  /** Tries the version on the disk without starting it: "" when it would start, else why not. */
  check: () => Promise<string>;
  /** Settles once nothing is under way that a restart would cut off. */
  idle: () => Promise<void>;
  /** Puts the new program in this one's place. */
  replace: () => void;
  changed: () => void;
}

export class Updates {
  private readonly run = randomUUID();
  private readonly build: string;
  private newest: string;
  private stamp = "";
  /** Seen once. Files still being written look different at the next look. */
  private seen = "";
  private restarting = false;
  private failure = { build: "", why: "" };

  constructor(private readonly o: UpdatesOptions) {
    this.build = this.newest = buildOf(o.root);
  }

  state(): UpdateState {
    return { run: this.run, build: this.build, ready: this.newest !== this.build, restarting: this.restarting, failed: this.failure.build === this.newest ? this.failure.why : "" };
  }

  start(everyMs = 3000): () => void {
    const timer = setInterval(() => this.look(), everyMs);
    return () => clearInterval(timer);
  }

  /** What is on the disk now. It counts once two looks in a row found the same. */
  look() {
    let build: string;
    try {
      const stamp = stamps(this.o.root);
      if (stamp === this.stamp && this.seen === this.newest) return;
      this.stamp = stamp;
      build = buildOf(this.o.root);
    } catch { return; } // A file is being replaced; the next look sees it.
    const settled = build === this.seen;
    this.seen = build;
    if (!settled || build === this.newest) return;
    this.newest = build;
    this.o.changed();
  }

  /** Restarts on what is on the disk, a new version or not. When it can't, this program goes on and says why. */
  async restart(): Promise<void> {
    if (this.restarting) return;
    this.restarting = true;
    this.failure = { build: "", why: "" };
    this.o.changed();
    let tried = "";
    try {
      // What is under way may take a while, and the files may change again meanwhile.
      for (let now = buildOf(this.o.root); now !== tried; now = buildOf(this.o.root)) {
        tried = now;
        const why = await this.o.check();
        if (why) throw Error(why);
        await this.o.idle();
      }
      this.o.replace();
    } catch (e) {
      this.restarting = false;
      // Held against the version that was tried, not one written meanwhile, which the next looks will find.
      if (tried) this.newest = tried;
      this.failure = { build: this.newest, why: (e as Error).message };
      this.o.changed();
      throw Error(`Fetch can't restart, so it goes on as it is. ${this.failure.why}`);
    }
  }
}
