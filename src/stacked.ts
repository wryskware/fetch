//! What the earlier reports on a card still say that matters. A model reads them only once somebody is about to see that card: agents tell of every step, so
//! most cards get another report before anyone looks, and reading each time would cost several times as much for nothing.
import { answerOf, clock } from "./assistant/picture";
import type { Earlier, Point, Reports } from "./earlier";
import type { Fetch } from "./fetch";
import type { Id, Message } from "./store/types";

/** `on` are all reports it was made of. A card that holds others has none yet. */
export interface Sum { on: Id[]; /** It is being read. */ reading?: true; points?: Point[]; unread?: number }

/** Another report may follow at once. */
const QUIET = 20_000;
const TRIES = 2, AT_ONCE = 2, CARDS = 12;

export class Stacked {
  private line: Message[][] = [];
  private under = new Map<Id, Id[]>();
  private missed = new Map<string, number>();
  constructor(private readonly f: Fetch, private readonly over: AbortSignal) {}
  private get sums() { return this.f.store.kept<Record<Id, Sum>>("earlier", {}); }

  /** What there is for the card with this newest report. */
  of(newest: Id): Sum | null {
    const on = this.under.get(newest);
    return on ? { on, reading: true } : this.sums[newest] ?? null;
  }

  /** Somebody is at a page with these cards, by the reports on each; the one in front comes first. */
  want(cards: Id[][]) {
    if (!this.f.o.earlier) return;
    const unread = this.f.reports(), sums = this.sums, line: Message[][] = [];
    for (const ids of cards.slice(0, CARDS)) {
      const on = unread.filter(m => ids.includes(m.id)), last = on.at(-1);
      if (on.length < 2 || on.length < new Set(ids).size || on.some(m => m.data.urgent === true || m.agent !== last!.agent || m.about[0] !== last!.about[0])) continue;
      if (this.under.has(last!.id) || same(sums[last!.id]?.on, on) || this.f.store.clock() - last!.at < QUIET || (this.missed.get(keyOf(on)) ?? 0) >= TRIES || line.some(l => l.at(-1) === last)) continue;
      line.push(on);
    }
    // What was asked for before and has not begun is out of sight by now.
    this.line = line;
    this.next();
  }
  private next() {
    // One of those that waited may have been put away meanwhile.
    const unread = this.line.length ? new Set(this.f.reports().map(m => m.id)) : null;
    while (this.under.size < AT_ONCE && this.line.length) { const on = this.line.shift()!; if (on.every(m => unread!.has(m.id))) void this.read(on); }
  }

  private async read(on: Message[]) {
    const s = this.f.store, last = on.at(-1)!, topic = last.about[0]!, t = s.topic(topic), ids = on.map(m => m.id), since = on[0]!.at;
    const about: Reports = {
      topic: t?.title ?? "", goal: t?.goal ?? "", reports: on.map(m => ({ id: m.id, at: clock(m.at), text: m.text })),
      owner: [...s.chat(topic, { n: 1000 }).filter(m => m.who === "you" && m.kind === "said" && m.at >= since && m.text).map(m => ({ at: m.at, text: m.text })),
        ...s.settled({ topic, since }).filter(q => q.settled!.how !== "withdrawn").map(q => ({ at: q.settled!.at, text: `${q.asked.text} — ${answerOf(q)}` }))].sort((a, b) => a.at - b.at).map(x => x.text),
      open: s.open().filter(q => q.topic === topic).map(q => q.asked.text),
    };
    const work = this.f.o.earlier!(about, this.over);
    if (!work) return; // Switched off in the settings.
    try {
      this.under.set(last.id, ids);
      this.f.changed();
      const { points, unread } = await work;
      this.under.delete(last.id);
      if (!this.over.aborted) this.keep(last.id, { on: ids, points, ...(unread && { unread }) });
    } catch { this.missed.set(keyOf(on), (this.missed.get(keyOf(on)) ?? 0) + 1); }
    finally {
      this.under.delete(last.id);
      if (!this.over.aborted) { this.f.changed(); this.next(); }
    }
  }
  /** With those whose reports were put away meanwhile forgotten. */
  private keep(newest: Id, sum: Sum) {
    const open = new Set(this.f.reports().map(m => m.id));
    this.f.store.keep("earlier", Object.fromEntries(Object.entries({ ...this.sums, [newest]: sum }).filter(([id]) => open.has(id))));
  }
}
const keyOf = (on: Message[]) => on.map(m => m.id).join();
const same = (ids: Id[] | undefined, on: Message[]) => ids?.join() === on.map(m => m.id).join();
