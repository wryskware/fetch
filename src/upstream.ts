//! New versions from another copy of Fetch, such as the one on the user's other computer: the setting `updatesFrom` names it, as a git remote or its address.
//! Fetch looks there now and then and brings its own `main` forward when nothing has to be merged for that. It only ever fetches; that there is a new version, and the
//! restart onto it, is `updates.ts` as with any other. Where both have changes it leaves everything as it is and says so. A copy that can't be reached is no trouble.
import { realpathSync } from "node:fs";

const MIN = 60_000;
/** What the other copy has, as of the last time it was reached. A name of our own, so no branch or remote of the user's is moved. */
const THEIRS = "refs/fetch/updates";
const OURS = "refs/heads/main";

export interface UpstreamOptions {
  /** Fetch's folder. */
  root: string;
  /** Where to look, "" for nowhere. */
  from: () => string;
  now: () => number;
  log: (line: string) => void;
  /** What it says is another now. */
  changed: () => void;
  env?: Record<string, string | undefined>;
  /** After how long the other copy has had its time to answer. */
  patienceMs?: number;
}

export class Upstream {
  /** Why the newer version there isn't taken, for the user; "" when nothing is in the way. */
  trouble = "";
  private from = "";
  private met = 0;
  private missed = "";
  private last = -Infinity;
  private looking: Promise<void> | null = null;
  /** Stops the asking that is under way. */
  private hangUp = () => {};

  constructor(private readonly o: UpstreamOptions) {}

  /** When the copy the settings name now was last reached, 0 for not yet. */
  get reached(): number { return this.o.from() === this.from ? this.met : 0; }
  /** Why it wasn't at the last look, "" when it was. */
  get away(): string { return this.o.from() === this.from ? this.missed : ""; }

  /** By the clock and not by counting, so a computer that slept looks as soon as it is awake. */
  start(everyMs = 5000): () => void {
    this.tick();
    const timer = setInterval(() => this.tick(), everyMs);
    return () => { clearInterval(timer); this.hangUp(); };
  }
  /** Looks when it is time: at the start, every five minutes, sooner while something is in the way, and at once when the setting changed. */
  tick() {
    const every = this.trouble ? MIN : 5 * MIN;
    if (this.o.from() !== this.from || Math.abs(this.o.now() - this.last) >= every) void this.look();
  }

  look(): Promise<void> {
    return this.looking ??= this.once().finally(() => { this.looking = null; });
  }

  private async once() {
    const from = this.o.from();
    if (from !== this.from) { this.from = from; this.met = 0; this.missed = ""; }
    this.last = this.o.now();
    let trouble = "";
    try { if (from) trouble = await this.take(from); }
    catch (e) { trouble = `Fetch can't take new versions from where its settings say: ${(e as Error).message}`; }
    if (trouble === this.trouble) return;
    this.trouble = trouble;
    if (trouble) this.o.log(`updates: ${trouble}`);
    this.o.changed();
  }

  /** Brings `main` to what the other copy has. Says what is in the way of that, "" for nothing. */
  private async take(from: string): Promise<string> {
    const top = await this.git("rev-parse", "--show-toplevel");
    if (top.code || realpathSync(top.out) !== realpathSync(this.o.root)) throw Error("its folder is no git clone.");
    const got = await this.git("fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--refmap=", "--", from, `+${OURS}:${THEIRS}`);
    // Another copy, or none, was named meanwhile.
    if (this.o.from() !== from) return "";
    this.missed = got.code ? got.why || "it didn't answer in time" : "";
    if (!got.code) this.met = this.o.now();
    // Reached before, it is still known what is there: what was in the way then may be gone by now.
    else if (!this.met) return "";
    const theirs = await this.must("rev-parse", "--verify", THEIRS), ours = await this.must("rev-parse", "--verify", OURS);
    if (await this.within(theirs, ours)) return "";
    if (!(await this.within(ours, theirs))) return "Fetch was changed here and also where it takes new versions from, so it stays as it is. Ask an agent to bring the two together.";
    if ((await this.git("symbolic-ref", "--quiet", "HEAD")).out !== OURS) return "There is a new version of Fetch, but its folder here isn't on the branch main, so it stays as it is.";
    if (await this.must("status", "--porcelain", "--untracked-files=normal")) return "There is a new version of Fetch, but files in its folder here were changed by hand, so it stays as it is.";
    const put = await this.git("merge", "--ff-only", "--no-overwrite-ignore", "--quiet", theirs);
    if (put.code) return `There is a new version of Fetch, but it couldn't be put in place: ${put.why}`;
    this.o.log(`updates: main went from ${ours.slice(0, 7)} to ${theirs.slice(0, 7)}`);
    return "";
  }

  /** Whether all of one commit is in the other. */
  private async within(a: string, b: string): Promise<boolean> {
    const r = await this.git("merge-base", "--is-ancestor", a, b);
    if (r.code > 1) throw Error(r.why);
    return !r.code;
  }
  private async must(...args: string[]): Promise<string> {
    const r = await this.git(...args);
    if (r.code) throw Error(r.why);
    return r.out;
  }

  private async git(...args: string[]): Promise<{ code: number; out: string; why: string }> {
    // Started from inside another repository's hook, Fetch would work on that one.
    const env = Object.fromEntries(Object.entries(this.o.env ?? process.env).filter(([k]) => !/^GIT_(?!SSH|CONFIG)/.test(k)));
    const run = async (args: string[], more = {}) => {
      const p = Bun.spawn(["git", "-C", this.o.root, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: true, env: { ...env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "true", GIT_OPTIONAL_LOCKS: "0", ...more } });
      // With all it started, such as ssh, which would keep us waiting for its last words. A merge is never cut off: it would leave half a version.
      if (args[0] === "fetch") this.hangUp = () => { try { process.kill(-p.pid); } catch {} };
      const tooLong = setTimeout(() => this.hangUp(), this.o.patienceMs ?? 2 * MIN);
      const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]).finally(() => { clearTimeout(tooLong); this.hangUp = () => {}; }), lines = err.split("\n").map(l => l.trim()).filter(l => l && !/^fatal: Could not read from remote/.test(l)); // What ssh said before that is the reason.
      return { code: await p.exited, out: out.trim(), why: (lines.find(l => /^(fatal|error|ssh):/.test(l)) ?? lines[0] ?? "").replace(/^(fatal|error): /, "") };
    };
    if (args[0] !== "fetch") return run(args);
    // Nobody is there to type a password or to say yes to an unknown computer, and one that is off must not hold it up.
    const ssh = env.GIT_SSH_COMMAND || (await run(["config", "core.sshCommand"])).out || "ssh";
    return run(args, { GIT_SSH_COMMAND: `${ssh} -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15` });
  }
}
