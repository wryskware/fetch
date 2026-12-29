//! Talking to a topic's agent directly: its chat is switched over to the agent, and Fetch's assistant is out of it until it is switched back. What the user
//! writes goes to the agent word for word, and what the agent writes in its own session stands in the chat, with a line (`agents/line.ts`) while it is written.
import { createHash } from "node:crypto";
import type { Wrote } from "./agents/line";
import type { Fetch } from "./fetch";
import { shownBy } from "./files";
import { isPlan } from "./plan";
import type { Agent, Id } from "./store/types";

/** A text that nobody goes on with is taken for done after this long, and one that never came over the line is read from the session's own file. */
const STALE = 10_000;
/** So far apart can the line and the session's file be about when a text was done, and so long before its end can a message have had a text. */
const NEAR = 20_000, LONGEST = 5 * 60_000;
/** An agent whose turn had nothing in it for the user writes just this. */
export const nothingSaid = (text: string) => /^[\s–—-]*$/.test(text);
const idOf = (s: string) => `w-${createHash("sha256").update(s).digest("hex").slice(0, 16)}`;

/** How one talk stands, for the page. `plan`: it is a planning thread's, and `starts`: its planner is on its way. */
interface TalkView { since: number; agent: Id; name: string; provider: string; live: boolean; plan?: boolean; starts?: boolean; writes?: { id: string; at: number; text: string }; late?: string }

export class Talk {
  /** What is being written now, by the agent. */
  private readonly writing = new Map<Id, { id: Id; text: string; at: number; last: number }>();
  /** By open page, the chat the user has before them there. */
  private readonly eyes = new Map<string, Id>();
  /** When they last had each before them. */
  private readonly seen = new Map<Id, number>();
  private who = "";
  constructor(private readonly f: Fetch) {}
  private get s() { return this.f.store; }

  /** The chats that were switched over: when, and to whom. */
  private switched(): Record<Id, { at: number; agent: Id }> { return this.s.kept<Record<Id, { at: number; agent: Id }>>("talks", {}); }
  /** With the planning threads: there one never talks to anybody but the planner. */
  private all(): Record<Id, { at: number; agent: Id }> { return { ...Object.fromEntries(this.s.topics().filter(isPlan).map(t => [t.id, { at: t.created, agent: "" }])), ...this.switched() }; }
  on(topic: Id) { return !!this.all()[topic]; }
  /** Whom one talks to: the topic's first agent, and then that one for as long as it is on the topic, whoever else is busier meanwhile. */
  private agent(topic: Id): Agent | null {
    const a = this.s.agent(this.all()[topic]?.agent ?? "");
    return a?.topic === topic ? a : this.f.crew.first(topic);
  }
  switch(topic: Id, on: boolean) {
    if (!this.s.topic(topic)) throw Error("There is no such topic.");
    if (isPlan(this.s.topic(topic))) return;
    const a = this.agent(topic), { [topic]: was, ...rest } = this.switched();
    if (on && !a) throw Error(this.s.workersOn(topic).length ? "Its agent was archived with the topic. Write to Fetch here first, and a new one picks it up." : "No agent has worked on this topic yet, so there is nobody to talk to.");
    if (!!was === on) return;
    // What is half written then comes from the start again, or not at all.
    if (a) this.writing.delete(a.id);
    this.s.keep("talks", on ? { ...rest, [topic]: { at: this.s.clock(), agent: a!.id } } : rest);
    this.look();
    this.f.changed();
    this.f.changed("talk");
  }

  /** The user's words to the agent. */
  say(topic: Id, words: string, pictures: string[] = []) {
    const a = this.agent(topic), t = this.s.topic(topic), plan = isPlan(t);
    if (!a && !plan) throw Error("No agent has worked on this topic yet, so there is nobody to talk to.");
    const said = this.s.say({ who: "you", kind: "said", chat: topic, text: words, pictures, agent: a?.id, data: { direct: true } });
    // At once, not only when they are on their way to a planner.
    this.f.threadGoesOn(topic);
    if (plan && (this.turns.has(topic) || (a ? this.f.oversight.quiet(topic, a.id, said.id) : !this.f.agents.starting(topic)))) {
      this.s.keep("toPass", [...this.toPass, said.id]);
      return void this.f.under(this.inTurn(topic, () => this.give(topic, said.id, words, pictures).catch(e => { console.error(e); this.pass(topic, said.id, words, pictures); })));
    }
    this.pass(topic, said.id, words, pictures);
  }
  private turns = new Map<Id, Promise<void>>();
  /** Whatever may start a planner in this thread goes one behind the other. Two at once would each find none, or one to replace, and start two. */
  inTurn(topic: Id, f: () => Promise<void>): Promise<void> {
    const run = (this.turns.get(topic) ?? Promise.resolve()).then(f), mark: Promise<void> = run.catch(() => {}).finally(() => { if (this.turns.get(topic) === mark) this.turns.delete(topic); });
    this.turns.set(topic, mark);
    return run;
  }
  /** Words that are neither sent nor with a new planner yet. */
  private get toPass() { return this.s.kept<Id[]>("toPass", []); }
  private passed(message: Id) { this.s.keep("toPass", this.toPass.filter(id => id !== message)); }
  /** Fetch was closed while it looked who gets them. Those a planner was just being started with are in what it begins with. */
  catchUp() {
    const begins = this.s.kept<Id>("beginsWith", ""), comes = (topic: Id, since: number) => this.f.agents.starting(topic) || this.s.launches().some(l => l.topic === topic && l.at >= since) || this.s.agentsOn(topic).some(a => a.joined >= since);
    for (const id of this.toPass) { const m = this.s.message(id); if (m && this.s.topic(m.chat) && !(id === begins && comes(m.chat, m.at))) this.pass(m.chat, id, m.text, m.pictures); else this.passed(id); }
  }
  private pass(topic: Id, message: Id, words: string, pictures: string[]) {
    const a = this.agent(topic);
    this.passed(message);
    this.s.send({ topic, agent: a?.id, message, text: words, pictures, ...(isPlan(this.s.topic(topic)) && a && { aside: this.f.planning.beside(topic) }) });
    if (a) this.f.goesOn(a.id);
    void this.f.send();
  }
  /** To the planner there is. A new one takes these words when there is none, or when the user comes back after a while and its session has grown long. */
  private async give(topic: Id, message: Id, words: string, pictures: string[]) {
    const a = this.agent(topic), t = this.s.topic(topic);
    if (!t || this.f.oversight.coming(topic) || (a && !((await this.f.oversight.worn(topic, a, message)) && (await this.f.oversight.leave(a))))) return this.pass(topic, message, words, pictures);
    this.s.keep("beginsWith", message);
    const r = await this.f.planning.wake(t, words, pictures);
    if (r.ok) {
      this.passed(message);
      // What the one before it had asked is answered by them.
      if (a) this.f.goesOn(a.id);
    }
    else if (!a) {
      this.passed(message);
      this.f.planning.silent(topic, r.why, words);
      this.f.changed("talk");
    }
    // The old one still knows everything.
    else { this.s.recall([a.id]); this.pass(topic, message, words, pictures); }
  }

  /** What the agent wrote over the line. */
  heard(agent: Id, w: Wrote) {
    const topic = this.s.agent(agent)?.topic ?? "", id = idOf(`${agent} ${w.id}`);
    if (!this.on(topic) || this.s.message(id)) return;
    if (w.typed) { if (w.text.trim()) this.f.threadGoesOn(topic); if (w.text.trim()) this.s.say({ id, at: w.at, who: "you", kind: "said", chat: topic, text: w.text, agent, data: { direct: true, tab: true } }); return; }
    if (nothingSaid(w.text) && !w.done) return;
    if (w.done) this.keep(agent, topic, id, w.text, w.at, w.end ?? this.s.clock());
    else this.writing.set(agent, { id, text: w.text, at: w.at, last: this.s.clock() });
    this.f.changed("talk");
  }
  private keep(agent: Id, topic: Id, id: Id, text: string, at: number, end: number, file = false) {
    if (this.writing.get(agent)?.id === id) this.writing.delete(agent);
    if (nothingSaid(text) || this.s.message(id) || this.has(topic, text, end, file)) return;
    // From when it was begun: words the user wrote meanwhile come after it, as the agent had not read them.
    // What it shows comes with it, so Fetch keeps a copy, as of all that agents show.
    this.s.say({ id, at, who: "agent", kind: "said", chat: topic, text: text.trim(), files: shownBy(text), agent, data: { direct: true, end, ...(file && { file }) } });
  }

  /** Brings things in line with the agents there are now, and finds what came some other way than over the line. */
  look() {
    const on = this.all(), now = this.s.clock(), firsts = new Map(Object.keys(on).flatMap(t => { const a = this.s.topic(t) && this.agent(t); return a ? [[a.id, t] as const] : []; })), who = [...firsts.keys()].sort().join(" ");
    if (who !== this.who) { this.who = who; this.f.agents.talk(new Set(firsts.keys())); }
    for (const [agent, w] of this.writing) {
      const l = this.f.agentsNow().find(l => l.id === agent), topic = this.s.agent(agent)?.topic ?? "";
      if (now - w.last > STALE && l?.state !== "working") { this.keep(agent, topic, w.id, w.text, w.at, w.last); this.writing.delete(agent); this.f.changed("talk"); }
    }
    for (const [agent, topic] of firsts) {
      const w = this.f.lastWords(topic);
      // With a line it is on its way that way, and nothing was lost unless it still isn't there after a while.
      if (w && w.agent === agent && w.at >= on[topic]!.at && !(this.f.agents.lined(agent) && now - w.at < STALE)) this.keep(agent, topic, idOf(`${agent} at ${w.at}`), w.text, w.at, w.at, true);
    }
  }
  /** Whether a text that was done then stands in the chat already: once from the line and once from the session's file. The file has the texts of one message
   * together, and the line has each by itself. The same words at another time are other words, and so are two texts that came the same way: `file` says which
   * way this one came, and without it both are looked through. */
  private has(topic: Id, text: string, end: number, file?: boolean) {
    const flat = (s: string) => s.replace(/\s+/g, ""), all = flat(text);
    return this.s.chat(topic, { n: 40 }).some(m => {
      const own = flat(m.text), off = end - Number(m.data.end ?? m.at);
      if (m.who !== "agent" || !m.data.direct || (file !== undefined && file === !!m.data.file)) return false;
      return (Math.abs(off) < NEAR && all.endsWith(own)) || (!!m.data.file && off < NEAR && off > -LONGEST && own.includes(all));
    });
  }

  /** What a page has before the user: a topic's chat, or "" for something else, or nothing as they are elsewhere. */
  watch(page: string, chat: Id) {
    const was = this.eyes.get(page);
    if (was) this.seen.set(was, this.s.clock());
    if (chat) this.eyes.set(page, chat); else this.eyes.delete(page);
  }
  /** Whether the user had it before them where it was written. Then nobody has to look whether it asks or tells something; if they were away, a card is made of it. */
  read(topic: Id, text: string, at: number) { return ([...this.eyes.values()].includes(topic) || (this.seen.get(topic) ?? 0) >= at) && this.has(topic, text, at); }

  /** Whether the user wrote there after this moment. */
  answered(topic: Id, at: number) { return this.on(topic) && this.s.chat(topic, { n: 20 }).some(m => m.who === "you" && m.kind === "said" && m.chat === topic && m.at > at); }

  /** For the page: who is talked to where, how, and what is written now. */
  view() {
    const waiting = this.s.waiting();
    return Object.fromEntries(Object.entries(this.all()).flatMap(([topic, { at }]): [Id, TalkView][] => {
      const a = this.s.topic(topic) ? this.agent(topic) : null;
      if (!a) return isPlan(this.s.topic(topic)) ? [[topic, { since: at, agent: "", name: "", provider: "claude", live: false, plan: true, ...(this.f.agents.starting(topic) && { starts: true }) }]] : [];
      const w = this.writing.get(a.id), late = waiting.find(d => d.topic === topic && d.tries && this.s.message(d.message)?.data.direct);
      return [[topic, { since: at, agent: a.id, name: a.name, provider: a.provider, live: this.f.agents.lined(a.id), ...(isPlan(this.s.topic(topic)) && { plan: true }), ...(w?.text.trim() && { writes: { id: w.id, at: w.at, text: w.text } }), ...(late && { late: late.why }) }]];
    }));
  }
}
