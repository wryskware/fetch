//! What agents wait for, as they told Fetch with their tool `wait`: a file, a line in one, a run or a task, another agent, or only a time. Fetch looks after
//! it, so no agent has to stay awake, and every wait has a latest time, so none goes on for a sign that never comes. What came of it goes through `Wakes`.
import { closeSync, openSync, readSync, statSync } from "node:fs";
import type { Fetch } from "./fetch";
import type { Store } from "./store/store";
import type { Id, Task } from "./store/types";

export interface Waiting {
  id: Id;
  agent: Id;
  topic: Id;
  /** What for, in the agent's few words. The user sees them. */
  what: string;
  since: number;
  /** When the agent is woken in any case. */
  until: number;
  file?: string;
  /** With a file: it has come when a line there holds this. */
  line?: string;
  /** A task's id, or a run's own name at its source. */
  run?: string;
  /** Halfway through that run is enough. */
  half?: boolean;
  /** Another topic, whose agent is to come to rest. */
  other?: Id;
  /** That agent was seen at work since. */
  began?: boolean;
}
export const MOST_WAITS = 10;

const MIN = 60_000;
/** A run just sent off is not listed at once, and an agent just written to takes a moment to begin. */
const SHOWS = 5 * MIN;
const PART = 1 << 22;

export const waitsIn = (s: Store) => s.kept<Waiting[]>("waits", []);
const put = (s: Store, change: (all: Waiting[]) => Waiting[]) => s.db.change(() => s.keep("waits", change(waitsIn(s))));
type Asked = Omit<Waiting, "id" | "since">;
/** Two of an agent's waits are for the same thing. The later one stands. */
export function same(a: Asked, b: Asked) {
  const key = (x: Asked) => JSON.stringify([x.agent, x.file, x.line, x.run, x.half, x.other, !x.file && !x.run && !x.other && x.what]);
  return key(a) === key(b);
}
export function wait(s: Store, w: Asked): Waiting {
  return s.db.change(() => {
    const now = s.clock(), made = { ...w, id: s.db.id(now), since: now };
    put(s, all => [...all.filter(x => !same(x, w)), made]);
    return made;
  });
}
export const unwait = (s: Store, ids: Id[]) => { if (ids.length) put(s, all => all.filter(w => !ids.includes(w.id))); };

export const runOf = (s: Store, name: string): Task | null => { const t = s.task(name) ?? s.db.one("select id from task where ref = ? order by created desc limit 1", name); return t && s.task(t.id); };
/** How long something with an estimate has run by now. */
export const spent = (t: { spent: number; at?: number }, now: number) => t.spent + (t.at ? Math.max(0, now - t.at) : 0);
const half = (t: Task, now: number) => (t.count?.total ? t.count.done / t.count.total : t.time?.expected ? spent(t.time, now) / t.time.expected : 0) >= .5;

/** How far a file was read, and what stood just before: when that is another now, the file was written anew. */
interface Place { at: number; before: string }
/** Whether a line of the file holds the words, from a place in it on, and where the next look begins. */
export function lineIn(path: string, words: string, from?: Place): { found: boolean; next?: Place } {
  let f: number;
  try { f = openSync(path, "r"); } catch { return { found: false }; }
  const before = (at: number) => { const b = Buffer.alloc(Math.min(at, 256)); return b.subarray(0, readSync(f, b, 0, b.length, at - b.length)).toString("base64"); };
  try {
    const look = Buffer.from(words), buffer = Buffer.alloc(PART);
    let at = from && before(from.at) === from.before ? from.at : 0;
    for (;;) {
      const n = readSync(f, buffer, 0, PART, at);
      if (buffer.subarray(0, n).includes(look)) return { found: true };
      // The words may lie across the end of what is there.
      const next = Math.max(at, at + n - look.length + 1);
      if (n < PART) return { found: false, next: { at: next, before: before(next) } };
      at = next;
    }
  } catch { return { found: false }; } finally { closeSync(f); }
}
const isThere = (path: string) => { try { return statSync(path) && true; } catch { return false; } };

/** Whether it is there already, for one who only now begins to wait. */
export const already = (w: Pick<Waiting, "file" | "line">) => !!w.file && (w.line ? lineIn(w.file, w.line).found : isThere(w.file));

export class Waits {
  /** How far each file was read. */
  private read = new Map<Id, Place | undefined>();
  constructor(private readonly f: Fetch) {}
  private get s() { return this.f.store; }

  /** What holds an agent's work up now, the soonest to be over first. */
  of(agent: Id) { return waitsIn(this.s).filter(w => w.agent === agent).sort((a, b) => a.until - b.until); }

  /** How long until a run it waits for is over, or halfway, by its estimate; null when nobody can tell. */
  left(w: Waiting): number | null {
    const t = w.run ? runOf(this.s, w.run) : null;
    return t?.time?.expected && !t.waits ? t.time.expected * (w.half ? .5 : 1) - spent(t.time, this.s.clock()) : null;
  }

  look() {
    if (this.f.agents.trouble()) return;
    const s = this.s, now = s.clock();
    // What runs there are is known a moment after the start.
    const known = now - this.f.began >= MIN;
    for (const w of waitsIn(s)) {
      const t = s.topic(s.agent(w.agent)?.topic ?? "");
      if (!t || t.closed) { unwait(s, [w.id]); continue; }
      const came = this.came(w, now, known), late = !came && now >= w.until && (!w.run || known), timer = !w.file && !w.run && !w.other;
      if (!came && !late) continue;
      const by = new Date(w.until).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
      const [short, words] = came ? [`${w.what}: ${came.short}`, `You waited for: ${w.what}. ${came.words}`] : timer ? [`its time is over: ${w.what}`, `The time you asked for is over (${by}): ${w.what}.`]
        : [`${w.what} hasn't come by ${by}`, `You waited for: ${w.what}. It hasn't come by ${by}, the latest you gave. Look whether it still can, then go on, or wait again.`];
      s.db.change(() => { unwait(s, [w.id]); this.f.wakes.add({ key: `wait ${w.id}`, agent: w.agent, at: now, kind: came?.odd || (late && !timer) ? "trouble" : "done", short, words, asked: true }); });
      this.read.delete(w.id);
    }
  }

  /** What there is to say once it has come, or when it can't. */
  private came(w: Waiting, now: number, known: boolean): { short: string; words: string; odd?: boolean } | null {
    if (w.file && w.line) {
      const { found, next } = lineIn(w.file, w.line, this.read.get(w.id));
      this.read.set(w.id, next);
      return found ? { short: "it is in the file", words: `A line in ${w.file} now holds “${w.line}”.` } : null;
    }
    if (w.file) return isThere(w.file) ? { short: "the file is there", words: `${w.file} is there now.` } : null;
    if (w.run) {
      const t = runOf(this.s, w.run);
      if (!t) return now - w.since < SHOWS || !known ? null : { odd: true, short: "Fetch can't find that run", words: `Fetch can't find ${w.run} among the runs it follows. It may have ended before, or be too short to be followed. Look yourself.` };
      if (t.ended) return { short: t.how === "done" ? "it has ended" : `it ended: ${t.how}`, words: `“${t.title}” (${w.run}) ended: ${t.how}.` };
      return w.half && half(t, now) ? { short: "it is halfway", words: `“${t.title}” (${w.run}) is about halfway.` } : null;
    }
    if (w.other) {
      const t = this.s.topic(w.other), on = this.f.agents.now().filter(l => l.topic === w.other);
      if (!t || t.closed) return { odd: true, short: "that topic was closed", words: "That topic was closed." };
      if (!on.length) return { odd: true, short: "no agent is there", words: `No agent is on “${t.title}” now: its tab is closed.` };
      if (on.some(l => l.state === "working") && !w.began) put(this.s, all => all.map(x => (x.id === w.id ? { ...x, began: true } : x)));
      if (on.some(l => l.state === "working" || l.state === "needs")) return null;
      if (w.began || (this.f.lastWords(w.other)?.at ?? 0) > w.since) return { short: "its agent came to rest", words: `The agent on “${t.title}” (topic ${w.other}) has ended its turn. The tool \`topic\` shows what it said.` };
      // It rests, but something will set it going.
      if (on.some(l => this.of(l.id).length) || this.s.tasks({ topic: w.other }).some(t => !["agent", "checklist", "fetch"].includes(t.source))) return null;
      return now - w.since < SHOWS ? null : { odd: true, short: "its agent does nothing", words: `The agent on “${t.title}” (topic ${w.other}) is at rest and has had no turn since you began to wait.` };
    }
    return null;
  }
}
