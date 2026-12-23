//! Clearing up: which topics went quiet, and closing them with the tabs of their agents. Nothing is deleted. A cleared topic comes back when somebody
//! writes to it, or by hand; the session of a closed tab is picked up again by the next words to it.
import { basename } from "node:path";
import { cut } from "./assistant/picture";
import type { Fetch } from "./fetch";
import type { Done, Id, Topic } from "./store/types";

/** How the user arranged the sidebar: projects in their order, and the projects and topics with a star. */
export interface Bar { order: Id[]; stars: Id[] }
/** A topic that may be cleared. `done`: it was cleared already, and only its tabs are left. */
/** `status` is where it stands, or else the last thing said about it. */
export interface Quiet { id: Id; title: string; project: Id; status: string; last: number; tabs: number; done: boolean }
export interface Cleared { topics: Id[]; tabs: number; stay: { title: string; why: string }[] }

const SHOWN_CLEARED = 60, NAME = 120;

export class Tidy {
  constructor(private readonly f: Fetch) {}

  // ---- the user's own order ----

  bar(): Bar { return this.f.store.kept<Bar>("bar", { order: [], stars: [] }); }
  arrange(order: unknown) {
    if (!Array.isArray(order)) throw Error("An order is a list of projects.");
    const known = new Set(["", ...this.f.store.projects().map(p => p.id)]);
    this.f.store.keep("bar", { ...this.bar(), order: [...new Set(order)].filter(id => known.has(id)) });
  }
  star(id: Id, on: boolean) {
    if (!this.f.store.topic(id) && !this.f.store.projects().some(p => p.id === id)) throw Error("That is gone.");
    const bar = this.bar();
    this.f.store.keep("bar", { ...bar, stars: [...bar.stars.filter(s => s !== id), ...(on ? [id] : [])] });
  }

  /** What renamed projects were called at first. They stay sorted by that, so another name doesn't move them. */
  first(): Record<Id, string> { return this.f.store.kept("first-names", {}); }
  /** A name the user gives stays: no agent and no brief changes it. */
  rename(id: Id, name: string) {
    const to = name.replace(/\s+/g, " ").trim(), s = this.f.store, was = s.projects().find(p => p.id === id)?.name, first = this.first();
    if (!to) throw Error("A name can't be empty.");
    if (to.length > NAME) throw Error(`A name can have ${NAME} characters at most.`);
    const r = s.topic(id) ? s.setTopic(id, "you", { title: to }) : s.renameProject(id, to);
    if (!r.ok) throw Error(`${r.why[0]!.toUpperCase()}${r.why.slice(1)}.`);
    if (was !== undefined && !(id in first)) s.keep("first-names", { ...first, [id]: was });
  }

  // ---- what may go ----

  /** Why a topic stays, "" when nothing goes on there. */
  private holds(t: Topic, seen = { stars: new Set(this.bar().stars), asks: new Set(this.f.store.open().map(q => q.topic)), held: new Set(this.f.holds().map(m => m.about[0])), words: new Set(this.f.store.waiting().map(d => d.topic)) }): string {
    if (seen.stars.has(t.id)) return "it has a star";
    if (seen.asks.has(t.id)) return "it asks you something";
    if (seen.held.has(t.id)) return "something there waits for your yes";
    if (seen.words.has(t.id)) return "your words are still on their way to its agent";
    const live = this.f.agentsNow().filter(l => l.topic === t.id);
    if (live.some(l => l.state === "working")) return "its agent is working";
    if (live.some(l => l.state === "needs")) return "its agent stopped for you";
    if (live.some(l => this.f.waits.of(l.id).length)) return "its agent waits for something";
    if (this.f.store.tasks({ topic: t.id }).some(x => !x.ended && ["going", "waiting"].includes(this.f.standing(x)))) return "a task there is under way";
    return "";
  }
  /** When something was last said there, by anyone. */
  private last(t: Topic, touched = this.f.store.touched()) { return Math.max(t.created, touched.get(t.id) ?? 0, this.f.lastWords(t.id)?.at ?? 0); }
  async look(): Promise<{ at: number; topics: Quiet[]; busy: number; shells: { pane: number; place: string }[]; cleared: { id: Id; title: string; at: number }[]; trouble: string }> {
    const s = this.f.store, at = s.clock(), touched = s.touched(), corgi = await this.f.agents.tabs(), on = new Map<Id, number>(), kept = new Set<Id>();
    if (corgi.ok) for (const a of corgi.agents) { const topic = a.topic || s.agent(a.id)?.topic; if (topic) on.set(topic, (on.get(topic) ?? 0) + 1); if (topic && a.why) kept.add(topic); }
    const all = s.topics(), open = all.filter(t => !t.closed), free = all.filter(t => (!t.closed || on.has(t.id)) && !kept.has(t.id) && !this.holds(t));
    return {
      at, topics: free.map(t => ({ id: t.id, title: t.title, project: t.project, status: cut((t.status || this.f.lastWords(t.id)?.text || s.lastAbout(t.id)).trim().split("\n")[0]!, 160), last: this.last(t, touched), tabs: on.get(t.id) ?? 0, done: !!t.closed })).sort((a, b) => b.last - a.last),
      busy: open.length - free.filter(t => !t.closed).length,
      shells: corgi.ok ? corgi.shells.map(x => ({ pane: x.pane, place: basename(x.folder) || "/" })) : [], // whole paths stay here
      cleared: all.filter(t => t.closed && !on.has(t.id)).sort((a, b) => b.closed - a.closed).slice(0, SHOWN_CLEARED).map(t => ({ id: t.id, title: t.title, at: t.closed })),
      trouble: corgi.ok ? "" : corgi.why,
    };
  }

  // ---- the clearing ----

  private clearing: Promise<unknown> = Promise.resolve();
  /** Closes the topics whose tabs could all be closed. One where something goes on by now, or was said since the user looked at `at`, stays as it is.
   * One clearing at a time. */
  clear(topics: Id[], shells: number[], at: number): Promise<Cleared> {
    const run = this.clearing.then(() => this.run(topics, shells, at));
    this.clearing = run.catch(() => {});
    return run;
  }
  private async run(ids: Id[], shells: number[], at: number): Promise<Cleared> {
    const s = this.f.store, out: Cleared = { topics: [], tabs: 0, stay: [] }, corgi = await this.f.agents.tabs();
    if (!corgi.ok) throw Error(`Nothing was cleared: ${corgi.why}.`);
    // Asked anew at every step: something can come up while Corgi answers and while tabs close.
    const stays = (id: Id) => { const t = s.topic(id); return !t ? "it is gone" : this.holds(t) || (this.last(t) > at ? "something new was said there" : ""); };
    const of = (id: Id) => corgi.agents.filter(a => (a.topic || s.agent(a.id)?.topic) === id).map(a => a.id);
    for (const id of new Set(ids)) {
      const t = s.topic(id);
      if (!t) continue;
      let why = stays(id);
      if (!why) {
        const done = await this.f.agents.shut({ agents: of(id), shells: [] });
        out.tabs += done.gone;
        why = done.stay[0]?.why ?? stays(id);
      }
      if (why) out.stay.push({ title: t.title, why });
      else if (!t.closed && s.setTopic(id, "you", { closed: true }).ok) out.topics.push(id);
    }
    if (shells.length) {
      const done = await this.f.agents.shut({ agents: [], shells });
      out.tabs += done.gone;
      if (done.stay.length) out.stay.push({ title: `${done.stay.length} ${done.stay.length === 1 ? "shell" : "shells"}`, why: done.stay[0]!.why });
    }
    return out;
  }
  bring(topics: Id[]): Done {
    for (const id of topics) { const r = this.f.store.setTopic(id, "you", { closed: false }); if (!r.ok) return r; }
    return { ok: true };
  }
}
