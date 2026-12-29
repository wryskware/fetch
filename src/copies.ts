//! Where the copies of what agents show are kept, and for how long. Everything else knows them under one path, `shown` in Fetch's own folder: a folder, or
//! a link to the one that the user chose, perhaps on another disk. So a path that was written down once stays right wherever they are.
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import { chmod, copyFile, open, rename, rm, stat, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { aside, hashOf, KEPT, shownIn, shownNow } from "./pictures";

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Each copy is in a folder of its own with such a name. Nothing else in a folder the user chose is Fetch's. */
const ONE = /^[0-9a-f]{32}$/;
/** Begun by Fetch, and ended before it was whole. */
const PART = /(^|\.)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(\.part)?$/;

export interface CopiesOptions {
  /** Fetch's own folder. */
  dir: string;
  /** `folder`: "" for Fetch's own; `days`: 0 for good. */
  settings(): { folder: string; days: number };
  /** Every path that is shown somewhere, with the time from which it isn't needed any more: Infinity while something with it waits for the user. */
  needed(): { path: string; until: number }[];
  now(): number;
  log?(line: string): void;
  /** What is shown may have changed. */
  changed?(): void;
}

export class Copies {
  private busy: Promise<void> = Promise.resolve();
  private readonly at: string;
  constructor(private readonly o: CopiesOptions) { this.at = shownIn(o.dir); }

  /** What keeps the copies from where the settings want them, "" when nothing does. */
  trouble = "";
  private last = { how: "", at: -Infinity };
  /** Looks when it is time to: an hour after the last look, after a change of the settings, or when a disk came or went. */
  tick(): void {
    const s = this.o.settings(), how = JSON.stringify([s, !!s.folder && existsSync(dirname(s.folder))]);
    if (how === this.last.how && this.o.now() - this.last.at < HOUR && !(linkOf(this.at) && !existsSync(this.at))) return;
    this.last = { how, at: this.o.now() };
    void this.look();
  }
  /** Whoever adds copies waits its turn, so that none is made in a folder that is just left. */
  alone<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.busy.then(work);
    this.busy = mine.then(() => {}, () => {});
    return mine;
  }
  /** Brings the copies to where the settings want them and takes away those whose time is over. */
  look(): Promise<void> {
    return this.alone(async () => {
      const { folder, days } = this.o.settings();
      let trouble = "";
      for (const step of [() => this.settle(folder), async () => { if (days > 0) await this.expire(days); }]) try { await step(); } catch (e) { trouble ||= (e as Error).message; }
      if (trouble && trouble !== this.trouble) this.o.log?.(`copies: ${trouble}`);
      this.trouble = trouble;
    });
  }

  /** Why one of Fetch's copies isn't there: its time was over, or a disk with copies can't be reached. "" for what is none of them. */
  why(path: string): "expired" | "away" | "" {
    if (!path.startsWith(this.at + "/")) return "";
    return existsSync(this.at) && this.lefts().every(l => existsSync(l)) ? "expired" : "away";
  }

  // ---- the place ----

  // A move goes: `shown.next` (a link to the folder) or `shown.new` (Fetch's own) is made, everything is copied there and compared, `shown` is put aside as
  // `shown.old…` and the next one takes its name, and only then what was put aside is cleared. So whenever Fetch is ended, or a disk goes away, each place
  // that may hold copies is still named in Fetch's own folder, and the next look goes on from there.
  private get next() { return `${this.at}.next`; }
  private get new() { return `${this.at}.new`; }
  /** The places that `shown` was before and that aren't cleared yet; `tried`: those it was to be and never was. */
  private lefts(what = "old"): string[] { const dir = dirname(this.at), of = `${basename(this.at)}.${what}`; return existsSync(dir) ? readdirSync(dir).filter(n => n.startsWith(of)).sort().map(n => join(dir, n)) : []; }

  private async settle(folder: string) {
    if (!entry(this.at)) {
      const back = [...this.lefts().filter(l => existsSync(l)), ...[this.new, this.next].filter(entry), ...this.lefts()][0];
      if (back) renameSync(back, this.at);
    }
    if (shownNow(this.o.dir)) this.o.changed?.();
    // What was begun for a folder that isn't wanted any more.
    if (entry(this.next) && linkOf(this.next) !== folder) renameSync(this.next, `${this.at}.tried.${crypto.randomUUID()}`);
    await this.clear(folder);
    if (linkOf(this.at) !== folder || (folder && !existsSync(this.at))) await this.turn(folder);
    await this.clear();
  }

  private async turn(folder: string) {
    const from = existsSync(this.at) ? realpathSync(this.at) : "";
    if (folder) {
      if (!existsSync(dirname(folder))) throw Error(`${folder} can't be reached now`);
      const named = join(realpathSync(dirname(folder)), basename(folder)), to = existsSync(folder) ? realpathSync(folder) : named, own = realpathSync(this.o.dir);
      if (over(named, own) || over(to, own)) throw Error(`${folder} and Fetch's own folder lie in each other`);
      if (from && to !== from && over(to, from)) throw Error(`${folder} and the folder the copies are in now lie in each other`);
      ready(folder);
      rmSync(this.next, { force: true });
      symlinkSync(folder, this.next);
    } else mkdirSync(this.new, { recursive: true, mode: 0o700 });
    const next = folder ? this.next : this.new;
    if (from && realpathSync(next) !== from) {
      const n = await this.bring(from, next, "copy");
      this.o.log?.(`copies: ${n} files brought from ${from} to ${folder || this.at}, and compared`);
    }
    // In one go, so no picture is asked for in between.
    if (entry(this.at)) renameSync(this.at, aside(this.at));
    renameSync(next, this.at);
    this.o.changed?.();
  }

  /** Brings what the places before still hold to where `shown` is now, and forgets them. One on a disk that is away waits. Before a move to
   * `goal` what is there already stays: it is on its way. */
  private async clear(goal?: string) {
    if (!existsSync(this.at)) return;
    // What was only begun comes last: whether it is still needed shows once all the others are here.
    const tried = this.lefts("tried");
    for (const left of [...this.lefts(), ...(entry(this.new) ? [this.new] : []), ...tried]) {
      if (tried.includes(left) && this.lefts().length) continue;
      if (tried.includes(left) && !existsSync(left) && existsSync(dirname(linkOf(left)))) { rmSync(left); continue; }
      if (!existsSync(left) || (goal !== undefined && (goal ? linkOf(left) === goal : left === this.new))) continue;
      const place = realpathSync(left), other = place !== realpathSync(this.at);
      if (other) await this.bring(place, this.at, tried.includes(left) ? "drop" : "move");
      // The note goes first: without its folder it would look like a disk that is away.
      if (linkOf(left)) rmSync(left);
      if (other) empty(place);
    }
  }

  /** Brings the copies in `from` that aren't in `to`, or are other ones there, and compares each byte. "move" then takes each away from `from`; "drop" brings
   * nothing and takes away those that `to` has as well. Whatever else lies in `from` stays. Gives how many it brought. */
  private async bring(from: string, to: string, how: "copy" | "move" | "drop"): Promise<number> {
    let n = 0;
    from = realpathSync(from);
    to = realpathSync(to);
    if (over(from, to)) throw Error(`${from} and ${to} lie in each other`);
    const synced = async (dir: string) => { const d = await open(dir); try { await d.sync(); } finally { await d.close(); } };
    for (const one of readdirSync(from).filter(d => ONE.test(d))) {
      for (const name of readdirSync(join(from, one))) {
        const a = join(from, one, name), b = join(to, one, name);
        if (PART.test(name)) { if (how !== "copy") await rm(a, { force: true }); continue; }
        const s = await stat(a);
        if (!s.isFile()) continue;
        const want = await hashOf(a), same = existsSync(b) && (await hashOf(b)) === want;
        if (how === "drop" && !same) continue;
        if (!same) {
          mkdirSync(dirname(b), { recursive: true, mode: 0o700 });
          const tmp = `${b}.${crypto.randomUUID()}.part`;
          try {
            await copyFile(a, tmp, constants.COPYFILE_FICLONE);
            await chmod(tmp, KEPT);
            const f = await open(tmp, "r+");
            // Its age goes with it.
            try { await f.utimes(s.atime, s.mtime); await f.sync(); } finally { await f.close(); }
            if ((await hashOf(tmp)) !== want) throw Error(`${name} did not arrive whole in ${to}`);
            await rename(tmp, b);
            await synced(dirname(b));
          } catch (e) { await rm(tmp, { force: true }).catch(() => {}); throw e; }
          n++;
        }
        if (how !== "copy") await unlink(a);
      }
      if (how !== "copy") empty(join(from, one));
    }
    if (n) await synced(to);
    if (how !== "copy") for (const part of readdirSync(from).filter(f => PART.test(f))) await rm(join(from, part), { force: true });
    return n;
  }

  // ---- the time ----

  /** A copy is kept so many days after it was made, and after whatever shows it was read or settled. */
  private async expire(days: number) {
    if (!existsSync(this.at)) return;
    const before = this.o.now() - days * DAY, old: string[] = [], key = (path: string) => path.split("/").slice(-2).join("/");
    for (const one of readdirSync(this.at).filter(d => ONE.test(d))) for (const name of readdirSync(join(this.at, one))) {
      const path = join(this.at, one, name), s = await stat(path).catch(() => null);
      if (s?.isFile() && s.mtimeMs < before) old.push(path);
    }
    if (!old.length) return;
    // From here on in one go: nothing can come to show one of them between the question and the end of it.
    const until = new Map<string, number>();
    for (const n of this.o.needed()) until.set(key(n.path), Math.max(until.get(key(n.path)) ?? 0, n.until));
    const over = old.filter(path => (until.get(key(path)) ?? 0) < before);
    for (const path of over) { unlinkSync(path); empty(dirname(path)); }
    if (over.length) { this.o.log?.(`copies: ${over.length} files were over ${days} days old and are deleted`); this.o.changed?.(); }
  }
}

const entry = (path: string) => !!lstatSync(path, { throwIfNoEntry: false });
const linkOf = (path: string) => (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ? readlinkSync(path) : "");
/** Whether they are one folder, or one lies in the other. */
const over = (a: string, b: string) => `${a}/`.startsWith(`${b}/`) || `${b}/`.startsWith(`${a}/`);

/** Makes the folder when only the last part of it is missing, so nothing is made in the place where a disk should be. */
function ready(folder: string) {
  try { mkdirSync(folder, { mode: 0o700 }); } catch { if (!existsSync(folder)) throw Error(`${folder} can't be made`); }
  const s = statSync(folder);
  if (!s.isDirectory()) throw Error(`${folder} is not a folder`);
  if (process.getuid && s.uid !== process.getuid()) throw Error(`${folder} belongs to somebody else`);
  try { accessSync(folder, constants.R_OK | constants.W_OK | constants.X_OK); } catch { throw Error(`${folder} can't be written to`); }
}
const empty = (dir: string) => { try { rmdirSync(dir); } catch {} };
