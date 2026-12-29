//! Archiving: a topic leaves the sidebar, and the tabs of its agents close. The user does it, for one topic or for all that went quiet; the assistant does it on
//! their word; and one that reached its goal goes by itself after a few quiet days. Nothing is deleted. The topic comes back when somebody writes to it, and
//! then a new agent has it, with a short summary; or by hand, with the agent it had.
import { basename } from "node:path";
import { cut } from "./assistant/picture";
import type { Fetch } from "./fetch";
import type { Finished, Story } from "./finished";
import { isPlan } from "./plan";
import { parkedOn } from "./ways";
import { answerOf } from "./assistant/picture";
import type { Done, Id, Message, Topic } from "./store/types";

/** How the user arranged the sidebar: projects in their order, and the projects and topics with a star. */
export interface Bar { order: Id[]; stars: Id[] }
/** A topic that may be archived. `done`: it was archived already, and only its tabs are left. */
/** `status` is where it stands, or else the last thing said about it. */
export interface Quiet { id: Id; title: string; project: Id; status: string; last: number; tabs: number; done: boolean }
export interface Cleared { topics: Id[]; tabs: number; stay: { title: string; why: string }[] }

const SHOWN_CLEARED = 60, NAME = 120, DAY = 24 * 3600_000;
/** How often Fetch looks by itself, and how many topics it has read at one look. */
const LOOKS = 3600_000, READS = 8;
/** What was found about a topic, for as long as nothing more is said there. */
interface Verdict extends Finished { last: number }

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

  /** Why a topic stays, "" when nothing goes on there. `hand`: the user means this very topic, so a star, and a task or an agent that only waits, don't keep it. */
  private holds(t: Topic, seen = { stars: new Set(this.bar().stars), asks: new Set(this.f.store.open().filter(q => !parkedOn(this.f.store, q.id)).map(q => q.topic)), held: new Set(this.f.holds().map(m => m.about[0])), words: new Set(this.f.store.waiting().map(d => d.topic)) }, hand = false): string {
    if (!hand && seen.stars.has(t.id)) return "it has a star";
    if (seen.asks.has(t.id)) return "it asks you something";
    if (seen.held.has(t.id)) return "something there waits for your yes";
    if (seen.words.has(t.id)) return "your words are still on their way to its agent";
    const live = this.f.agentsNow().filter(l => l.topic === t.id);
    if (live.some(l => l.state === "working")) return "its agent is working";
    if (live.some(l => l.state === "needs")) return "its agent stopped for you";
    if (!hand && live.some(l => this.f.waits.of(l.id).length)) return "its agent waits for something";
    if (this.f.store.tasks({ topic: t.id }).some(x => !x.ended && (hand ? ["going"] : ["going", "waiting"]).includes(this.f.standing(x)))) return "a task there is under way";
    if (!hand && isPlan(t)) return this.f.planning.left(t.id);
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

  // ---- the archiving ----

  private clearing: Promise<unknown> = Promise.resolve();
  /** Closes the topics whose tabs could all be closed. One where something goes on by now, or was said since the user looked at `at`, stays as it is.
   * One at a time. */
  clear(topics: Id[], shells: number[], at: number, hand = false): Promise<Cleared> {
    const run = this.clearing.then(() => this.run(topics, shells, at, hand));
    this.clearing = run.catch(() => {});
    return run;
  }
  /** This one topic, as the user said. Why it stays, "" when it is gone. */
  async archive(id: Id): Promise<string> {
    if (!this.f.store.topic(id)) throw Error("That topic is gone.");
    return (await this.clear([id], [], Infinity, true)).stay[0]?.why ?? "";
  }
  private async run(ids: Id[], shells: number[], at: number, hand: boolean): Promise<Cleared> {
    const s = this.f.store, out: Cleared = { topics: [], tabs: 0, stay: [] }, corgi = await this.f.agents.tabs();
    if (!corgi.ok) throw Error(`Nothing was archived: ${corgi.why}.`);
    // Asked anew at every step: something can come up while Corgi answers and while tabs close.
    const stays = (id: Id) => { const t = s.topic(id); return !t ? "it is gone" : this.holds(t, undefined, hand) || (this.last(t) > at ? "something new was said there" : ""); };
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
      else {
        if (!t.closed && s.setTopic(id, "you", { closed: true }).ok) out.topics.push(id);
        s.retire(id);
        if (this.f.talk.on(id)) this.f.talk.switch(id, false);
        if (hand && this.bar().stars.includes(id)) this.star(id, false);
        this.f.read(this.f.reports().filter(m => m.about[0] === id).map(m => m.id));
      }
    }
    if (shells.length) {
      const done = await this.f.agents.shut({ agents: [], shells });
      out.tabs += done.gone;
      if (done.stay.length) out.stay.push({ title: `${done.stay.length} ${done.stay.length === 1 ? "shell" : "shells"}`, why: done.stay[0]!.why });
    }
    return out;
  }
  /** As they were, with the agents they had. They stay until something more is said there. */
  bring(topics: Id[]): Done {
    const s = this.f.store;
    return s.db.change(() => {
      for (const id of topics) {
        const was = s.topic(id)?.closed, r = s.setTopic(id, "you", { closed: false });
        if (!r.ok) return r;
        // New words brought it back already, and a new agent has it.
        if (!was) continue;
        s.recall(s.agentsOn(id).map(a => a.id));
        this.found(id, { last: this.last(s.topic(id)!), finished: false, left: "" });
      }
      return { ok: true };
    });
  }
  /** Brings back what a line in the chat says was archived. */
  bringBack(line: Id): Done {
    const s = this.f.store, m = s.message(line), topics = Array.isArray(m?.data.bring) ? (m.data.bring as Id[]).filter(id => s.topic(id)?.closed) : [];
    if (!topics.length) return { ok: false, why: "it is back already" };
    const r = this.bring(topics);
    if (r.ok) s.amend(line, { bring: undefined, why: topics.length === 1 ? "brought back" : "all brought back" });
    return r;
  }

  // ---- what goes by itself ----

  private next = 0;
  /** When the model last failed on a topic. Those come after the others. */
  private failed = new Map<Id, number>();
  private looking = false;
  private verdicts() { return this.f.store.kept<Record<Id, Verdict>>("finished", {}); }
  private found(id: Id, v: Verdict) { const open = new Set(this.f.store.topics().filter(t => !t.closed).map(t => t.id)); this.f.store.keep("finished", { ...Object.fromEntries(Object.entries(this.verdicts()).filter(([t]) => open.has(t))), [id]: v }); }
  /** Archives the topics that reached their goal and were quiet for as many days as the settings say, and those that were marked as done and only have their tabs
   * left. One line in the main chat tells of them. */
  async tick(): Promise<void> {
    const s = this.f.store, days = this.f.o.settings().archiveDays, now = s.clock();
    if (!days || this.looking || now < this.next || this.f.trouble()) return;
    this.looking = true;
    this.next = now + LOOKS;
    try {
      const unread = new Set(this.f.reports().map(m => m.about[0])), touched = s.touched(), tabs = new Set(this.f.agentsNow().map(l => l.topic));
      // A report nobody has read is not put away unseen.
      const quiet = s.topics().filter(t => (!t.closed || tabs.has(t.id)) && now - Math.max(this.last(t, touched), t.closed) >= days * DAY && !unread.has(t.id) && !this.holds(t)).sort((a, b) => (this.failed.get(a.id) ?? 0) - (this.failed.get(b.id) ?? 0)), go: Id[] = [];
      let reads = 0, bad = false;
      for (const t of quiet) {
        if (t.closed) { go.push(t.id); continue; }
        const last = this.last(t);
        let v: Verdict | undefined = this.verdicts()[t.id];
        if (!v || last > v.last) {
          if (!this.f.o.finished) continue;
          // The rest a minute later, and then one line tells of all; but not when the model is out of reach.
          if (reads++ >= READS) { if (bad) break; this.next = now + 60_000; return; }
          try { v = { ...(await this.f.o.finished(this.story(t), this.f.ended.signal)), last }; this.failed.delete(t.id); } catch { bad = true; this.failed.set(t.id, now); continue; } // A later look asks again.
          if (this.f.ended.signal.aborted) return;
          this.found(t.id, v);
        }
        if (v.finished) go.push(t.id);
      }
      if (!go.length) return;
      const left = this.verdicts(), { topics } = await this.clear(go, [], now);
      if (topics.length) this.tell(topics.map(id => ({ id, title: s.topic(id)!.title, left: left[id]?.left ?? "" })), days);
    } catch {} // Corgi can't be asked; the next look tries again.
    finally { this.looking = false; }
  }
  private tell(gone: { id: Id; title: string; left: string }[], days: number) {
    const one = gone.length === 1 ? gone[0]! : null, quiet = `${days} quiet ${days === 1 ? "day" : "days"}`;
    this.f.store.say({ who: "fetch", kind: "act", text: one ? `Archived ${one.title}, finished and ${quiet}` : `Archived ${gone.length} finished topics after ${quiet}`, about: gone.map(t => t.id),
      data: { state: "done", do: "archive", bring: gone.map(t => t.id), detail: one ? one.left && `Could still be done: ${one.left}` : gone.map(t => `- **${t.title.replace(/\*/g, "")}**${t.left && `. Could still be done: ${t.left}`}`).join("\n") } });
  }
  private story(t: Topic): Story {
    const s = this.f.store, who = { you: "the owner", fetch: "the owner's assistant", agent: "the agent" }, day = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short" });
    const says = (m: Message) => `${day(m.at)}, ${who[m.who]}: ${m.kind === "settled" ? `asked "${cut(String(m.data.question ?? ""), 300)}", answered: ${answerOf(s.question(m.card)!) || m.text}` : m.text}`;
    return { title: t.title, goal: t.goal, status: t.status, next: t.next, tasks: s.tasks({ topic: t.id }).map(k => `${k.title}: ${k.steps.filter(x => x.done).length} of ${k.steps.length} steps${k.now && `, ${k.now}`}`),
      lately: s.chat(t.id, { n: 40 }).filter(m => m.kind !== "act" && m.kind !== "asked").slice(-10).map(says), last: this.f.lastWords(t.id)?.text ?? "" };
  }
}
