//! Seeing the agents. One lasting `corgi watch` says what each does, several times a second; `corgi list` says which session that is, and is asked only when
//! the agents themselves changed. The two joined are what the rest of Fetch gets.
import type { Store } from "../store/store";
import type { Id } from "../store/types";
import { listing, seats, type Clock, type Corgi, type Follow, type Listing, type Row, type Seat, type Summary } from "./corgi";
import type { Live } from "./types";

const LIST_EVERY = 2000, LIST_ANYWAY = 60_000, TELL_EVERY = 200, LONGEST_PAUSE = 60_000;
const MARKS = ["thinking", "tool", "waiting", "compacting"] as const;

export interface SightOptions { store: Store; corgi: Corgi; follow: Follow; clock: Clock; skip: (pane: number, folder: string) => boolean }

export class Sight {
  now: readonly Live[] = [];
  trouble = "Corgi has not answered yet";
  list: Listing | null = null;
  private rows: Map<number, Row> | null = null;
  /** What the list depends on, as it is and as it was when the list was asked last. */
  private shape = "";
  private listed = "";
  private asking = false;
  /** The list may be old though the shape is the same: the feed calls an agent with unread words "ready", awake or asleep. */
  private stale = false;
  private askedAt = -Infinity;
  private heard = new Set<() => void>();
  private heardAt = -Infinity;
  /** What the store was told of each agent. */
  private told = new Map<Id, string>();
  private joining = false;
  private closed = false;
  private pause = 1000;
  private stopFeed = () => {};
  private stopStore: () => void;
  private timers: Record<"feed" | "list" | "tell" | "anyway", (() => void) | null> = { feed: null, list: null, tell: null, anyway: null };

  constructor(private readonly o: SightOptions) {
    // Somebody may have put an agent on another topic.
    this.stopStore = o.store.watch(() => this.join(), 1000);
    this.begin();
  }

  private later(what: keyof Sight["timers"], ms: number, f: () => void) {
    if (!this.closed) this.timers[what] ??= this.o.clock.after(ms, () => { this.timers[what] = null; if (!this.closed) f(); });
  }

  private begin() {
    const began = this.o.clock.now();
    this.stopFeed = this.o.follow(l => { if (!this.closed) this.line(l); }, why => {
      if (this.closed) return;
      if (this.o.clock.now() - began > LONGEST_PAUSE) this.pause = 1000;
      this.rows = null;
      this.fail(why);
      this.later("feed", this.pause, () => this.begin());
      this.pause = Math.min(this.pause * 2, LONGEST_PAUSE);
    });
  }

  private line(text: string) {
    let s: Summary;
    try { s = JSON.parse(text); } catch { return; }
    if (!s.running) { this.rows = null; return this.fail("Corgi is not running"); }
    this.rows = new Map();
    const shape: unknown[] = [];
    for (const w of s.workspaces ?? []) {
      shape.push([w.id, w.name]);
      // A pane without a provider is a program with a line of its own there, not an agent.
      for (const a of w.agents) if (a.pane !== null && a.provider) {
        this.rows.set(a.pane, a);
        // A session gets its id while it starts, and loses its program when it goes to sleep: both show only here.
        shape.push([a.pane, a.provider, a.title, a.status === "starting" || a.status === "other" ? a.status : ""]);
      }
    }
    this.shape = JSON.stringify(shape.sort());
    this.wantList();
    this.join();
  }

  /** Asks for the list again: for what was just done to an agent, and once in a while for what was done to it elsewhere. */
  refresh() {
    this.stale = true;
    if (this.rows) this.wantList();
  }
  private wantList() {
    if ((this.shape === this.listed && !this.stale) || this.asking) return;
    this.later("list", Math.max(0, this.askedAt + LIST_EVERY - this.o.clock.now()), () => void this.ask());
  }
  private async ask() {
    const shape = this.shape;
    this.asking = true;
    this.stale = false;
    this.askedAt = this.o.clock.now();
    const r = await listing(this.o.corgi);
    this.asking = false;
    if (this.closed) return;
    if (r.ok) { this.list = r.list; this.listed = shape; this.join(); }
    else if (!this.list) this.fail(r.why); // with an older one the rest can still be seen
    this.later("anyway", LIST_ANYWAY, () => this.refresh());
    this.wantList();
  }

  /** What was seen last stays, with the reason why it is no longer fresh. */
  private fail(why: string) {
    if (this.trouble !== why) { this.trouble = why; this.tell(); }
  }

  private join() {
    // Telling the store calls back here.
    if (!this.rows || !this.list || this.joining || this.closed) return;
    this.joining = true;
    try {
      const { rows, list, o: { store, clock } } = this, t = clock.now();
      const before = new Map(this.now.map(l => [l.id, l])), known = new Map(store.agents().map(a => [a.id, a.topic]));
      const archived = new Set(list.workspaces.filter(w => w.archived).map(w => w.id));
      const next: Live[] = [];
      for (const s of [...seats(list, this.o.skip).values()].sort((a, b) => a.pane - b.pane)) {
        const row = rows.get(s.pane), old = before.get(s.id);
        // The feed is the fresher one: a pane it no longer has was closed, unless it is put away with its workspace.
        if (row ? row.provider !== s.provider : !archived.has(s.workspace)) continue;
        const state = stateOf(s, row), name = row?.title || s.name || s.provider;
        const topic = this.tellStore(s, name, state) ?? known.get(s.id);
        if (!topic) continue;
        next.push({ id: s.id, topic, state, line: row?.detail ?? "", mark: MARKS.find(m => m === row?.glyph) ?? "", name, provider: s.provider, folder: s.folder,
          since: !old ? s.changed || t : old.state === state ? old.since : t });
      }
      for (const id of this.told.keys()) if (!next.some(l => l.id === id)) this.told.delete(id);
      const same = next.length === this.now.length && next.every((l, i) => { const old = this.now[i]!; return (Object.keys(l) as (keyof Live)[]).every(k => l[k] === old[k]); });
      if (same && !this.trouble) return;
      if (!same) this.now = next;
      this.trouble = "";
      this.tell();
    } finally { this.joining = false; }
  }

  /** Its topic, when there was something to tell. */
  private tellStore(s: Seat, name: string, state: Live["state"]): Id | null {
    const key = JSON.stringify([name, s.folder, s.transcript, s.pane, state]);
    if (this.told.get(s.id) === key) return null;
    try {
      const { topic } = this.o.store.seen({ provider: s.provider, session: s.session, pane: s.pane, name, folder: s.folder, transcript: s.transcript, ...(state === "asleep" && s.changed && { seen: s.changed }) });
      this.told.set(s.id, key);
      return topic;
    } catch { return null; } // the file is busy: the next line tries again
  }

  watch(f: () => void): () => void {
    const own = () => f();
    this.heard.add(own);
    return () => { this.heard.delete(own); };
  }
  private tell() {
    this.later("tell", Math.max(0, this.heardAt + TELL_EVERY - this.o.clock.now()), () => {
      this.heardAt = this.o.clock.now();
      for (const f of [...this.heard]) try { f(); } catch (e) { console.error(e); }
    });
  }

  close() {
    this.closed = true;
    for (const stop of Object.values(this.timers)) stop?.();
    this.stopFeed();
    this.stopStore();
    this.heard.clear();
  }
}

function stateOf(s: Seat, row: Row | undefined): Live["state"] {
  if (s.asleep) return "asleep";
  const status = row?.status ?? s.state;
  return status === "needs_input" || status === "blocked" ? "needs" : status === "working" || status === "retrying" ? "working" : "idle";
}
