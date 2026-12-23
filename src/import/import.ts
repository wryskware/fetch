//! Brings what the old programs keep into the store, under its old ids and times. It can run as often as wanted while they go on: what is
//! in the log already is left alone, and what both sides could have changed is taken from the old one only where nobody touched it here.
import { among, projectOf } from "../projects";
import type { Row } from "../store/db";
import type { Said, Store } from "../store/store";
import type { Id, Question } from "../store/types";
import { cardOf, closes, eventsOf, type Event } from "./card";
import { readFetch, readWhistle, type OldAgent, type OldCard, type OldFetch, type OldLine, type OldTopic } from "./old";

export interface Counts {
  /** What the old files hold. */
  files: { cards: number; topics: number; lines: number };
  /** Rows that are new. `messages` are all lines of the log, reports, questions and their ends among them. */
  added: { projects: number; topics: number; agents: number; questions: number; messages: number; reports: number; wishes: number };
  /** Rows that were there and went on: a question settled, a topic's line, an act's state. */
  changed: number;
  /** What was left out, by why. */
  skipped: Record<string, number>;
}
export const noCounts = (): Counts => ({ files: { cards: 0, topics: 0, lines: 0 }, added: { projects: 0, topics: 0, agents: 0, questions: 0, messages: 0, reports: 0, wishes: 0 }, changed: 0, skipped: {} });

/** Reads the two old folders and never writes there. */
export function importAll(store: Store, from: { whistle: string; fetch: string }): Counts {
  const w = readWhistle(from.whistle), f = readFetch(from.fetch), counts = noCounts();
  counts.files = { cards: w.cards.length, topics: w.topics.length, lines: f.lines.length };
  for (const [why, n] of [["broken cards", w.broken.cards], ["broken topics", w.broken.topics], ["broken lines", f.broken.lines], ["broken files", f.broken.files]] as const) if (n) counts.skipped[why] = n;
  return bring(store, w, f, counts);
}

/** `topics` are all of the old ones, `cards` those that are new or changed. */
export function bring(store: Store, old: { cards: OldCard[]; topics: OldTopic[] }, fetch: OldFetch | null = null, counts = noCounts()): Counts {
  store.db.change(() => new Bringing(store, old, fetch, counts).all());
  return counts;
}

/** A topic as the old files have it. */
interface Known { title: string; titled_by: string; goal: string; status: string; status_at: number; next: string; closed: number; from: Id; folder: string }
/** What the old files said last time. What has changed there since, and has not here, is taken over. */
interface Base {
  topics: Record<Id, Partial<Known> & { done?: number }>;
  /** The topic each agent was on. */
  agents: Record<Id, Id>;
  /** Old topics that go by another id here: their agent was on a topic of the new store before it filed anything. */
  alias: Record<Id, Id>;
  later: Id[];
  /** Notes and wishes brought in once. They can be deleted here and then stay so. */
  once: string[];
}
const BASE = "imported";
const RANK: Record<string, number> = { asking: 0, doing: 1, done: 2, failed: 2, declined: 2, stopped: 3 };
const CLOSED = "Closed without an answer", NEAR = 10 * 60_000;

const keyOf = (a: OldAgent) => (a.session ? `${a.provider || "?"}:${a.session}` : a.pane !== null ? `pane:${a.pane}` : `folder:${a.folder}`);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

class Bringing {
  private base: Base;
  private files = new Map<Id, OldTopic>();
  /** The old topic of each session. */
  private on = new Map<string, { topic: Id; joined: number; left: number }>();
  private seen = new Map<Id, { a: OldAgent; topic: Id; joined: number; at: number; tools: boolean }>();
  /** Topics that have no file: made for a session, or named by something else. */
  private loose = new Map<Id, { title: string; created: number; folder: string }>();

  constructor(private store: Store, private old: { cards: OldCard[]; topics: OldTopic[] }, private fetch: OldFetch | null, private n: Counts) {
    this.base = { topics: {}, agents: {}, alias: {}, later: [], once: [], ...store.kept<Partial<Base>>(BASE, {}) };
  }
  private get db() { return this.store.db; }
  private skip(why: string, n = 1) { if (n) this.n.skipped[why] = (this.n.skipped[why] ?? 0) + n; }

  all() {
    const before = JSON.stringify(this.base);
    this.places();
    this.gather();
    this.topics();
    this.agents();
    const events = this.old.cards.map(c => ({ c, topic: this.topicOf(c), events: eventsOf(c, q => this.settledAt(q)) }));
    const lines = this.told(events);
    for (const e of events) this.card(e.c, e.topic, e.events, lines);
    this.notes();
    if (this.fetch) { this.chat(this.fetch.lines.filter(l => !lines.used.has(l.id))); this.kept(this.fetch); }
    if (JSON.stringify(this.base) !== before) this.store.keep(BASE, this.base);
  }

  // ---- which topic ----

  private places() {
    for (const t of this.old.topics) this.files.set(t.id, t);
    for (const t of this.old.topics) for (const s of t.mergedInto ? [] : t.sessions) {
      const was = this.on.get(keyOf(s));
      if (!was || (!was.left === !s.left ? s.joined > was.joined : !s.left)) this.on.set(keyOf(s), { topic: t.id, joined: s.joined, left: s.left });
    }
    // An agent the new store knows already, on a topic of its own there: what the old program then makes for it is the same topic.
    for (const t of this.old.topics) {
      if (t.mergedInto || this.base.alias[t.id] || this.store.topic(t.id)) continue;
      const here = t.sessions.map(s => (s.session && this.store.agent(keyOf(s))?.topic) || this.launched(s)).find(id => id && !this.files.has(id));
      if (here) this.base.alias[t.id] = here;
    }
  }
  /** The topic a pane was opened for, when its agent files something before it was seen. */
  private launched(s: OldAgent & { joined: number }): Id {
    const l = s.pane === null ? null : this.db.one("select topic, at from launch where pane = ?", s.pane);
    if (!l || Math.abs(s.joined - l.at) > NEAR) return "";
    this.db.run("delete from launch where pane = ?", s.pane);
    return l.topic;
  }
  /** Where an old topic's things go now. */
  private real(id: Id): Id {
    for (let n = 0, to; n < 64 && (to = this.files.get(id)?.mergedInto) && to !== id; n++) id = to;
    return this.base.alias[id] ?? id;
  }
  /** The topic of a session, by its key: its file's, else the one it is on here, else one of its own. */
  private ownTopic(key: string, at: number, title = "", folder = ""): Id {
    const file = this.on.get(key);
    if (file) return this.real(file.topic);
    return this.store.agent(key)?.topic ?? this.need(key.replace(/[^\w-]+/g, "-").replace(/^-+/, "").slice(0, 64), at, title, folder);
  }
  private need(id: Id, at: number, title = "", folder = ""): Id {
    if (this.files.has(id) && !this.files.get(id)!.mergedInto) return id;
    const l = this.loose.get(id);
    this.loose.set(id, { title: title || l?.title || "", created: Math.min(at || Infinity, l?.created ?? Infinity), folder: folder || l?.folder || "" });
    return id;
  }
  /** Today's Fetch names a topic `topic:ID`, or by its session when it has no file. */
  private topicAt(key: string, at: number, title = ""): Id {
    if (!key) return "";
    const own = /^(?:topic:~|thread:)(.+)$/.exec(key)?.[1];
    if (!own) return this.need(this.real(key.replace(/^topic:/, "")), at, title);
    const topic = this.ownTopic(own, at, title), [, provider, session] = /^([^:]+):(.+)$/.exec(own) ?? [];
    if (session && provider !== "pane" && provider !== "headless" && provider !== "cwd") this.meet({ provider: provider!, session, pane: null, folder: "", name: title }, topic, at, false);
    return topic;
  }
  /** A card stays where it is here. A new one goes where its agent is, when somebody moved that one here since. */
  private topicOf(c: OldCard): Id {
    const m = this.store.message(c.id), here = this.store.question(c.id)?.topic || m?.chat || m?.about[0];
    if (here) return here;
    const said = this.said(c), a = c.from?.session ? this.store.agent(keyOf(c.from)) : null;
    return a && this.base.agents[a.id] === said && a.topic !== said && c.created > a.joined ? a.topic : said;
  }
  private topicOfCard(id: Id): Id {
    const c = id && this.old.cards.find(c => c.id === id);
    return c ? this.said(c) : (id && (this.store.question(id)?.topic ?? this.store.message(id)?.about[0])) || "";
  }
  private said(c: OldCard): Id {
    if (c.topic) return this.need(this.real(c.topic), c.created);
    return c.from && !c.helper ? this.ownTopic(keyOf(c.from), c.created, c.from.name, c.from.folder) : "";
  }

  // ---- topics and agents ----

  private meet(a: OldAgent, topic: Id, at: number, tools: boolean, joined = at) {
    if (!a.session || !a.provider) return;
    const id = keyOf(a), was = this.seen.get(id);
    if (!was) { this.seen.set(id, { a: { ...a }, topic, joined, at, tools }); return; }
    if (at >= was.at) { was.topic = topic; was.at = at; }
    // The newest name and folder that are known.
    if (at >= was.at || !was.a.name) was.a.name = a.name || was.a.name;
    if (at >= was.at || !was.a.folder) was.a.folder = a.folder || was.a.folder;
    was.joined = Math.min(was.joined, joined);
    was.tools ||= tools;
  }
  private gather() {
    for (const t of this.old.topics) for (const s of t.sessions) {
      if (!s.session) { this.skip("sessions that had no id yet"); continue; }
      const on = this.on.get(keyOf(s));
      if (on?.topic === t.id) this.meet(s, this.real(t.id), s.joined, false);
    }
    for (const c of this.old.cards) if (c.from && !c.helper) {
      const own = c.messages.filter(m => m.from === "agent"), at = Math.max(c.created, ...own.map(m => m.at)), on = this.on.get(keyOf(c.from));
      const topic = this.said(c);
      this.meet(c.from, on ? this.real(on.topic) : topic, at, c.byAgent || !!own.length, on?.joined ?? c.created);
    } else if (c.topic) this.said(c);
    if (!this.fetch) return;
    for (const l of this.fetch.lines) {
      const title = l.who === "act" ? /^(?:Told|Updated|Closed|Stopped) (.+)$/.exec(l.text)?.[1] : "";
      this.topicAt(l.topic, l.at, title);
      for (const k of [l.in, l.made, ...l.about]) this.topicAt(k, l.at);
    }
    for (const [k, t] of Object.entries(this.fetch.topics)) this.topicAt(k, t.at);
  }

  private topics() {
    const notes = new Map<Id, OldFetch["topics"][string]>();
    for (const [k, t] of Object.entries(this.fetch?.topics ?? {})) { const id = this.topicAt(k, t.at); if (t.at >= (notes.get(id)?.at ?? 0)) notes.set(id, t); }
    const known = new Map<Id, { made: number; k: Partial<Known> }>();
    const put = (id: Id, made: number, k: Pick<Known, "title" | "titled_by" | "folder" | "from">, shut: number) => {
      const n = notes.get(id), was = this.base.topics[id]?.done ?? 0, done = !this.fetch ? was : n?.done ? was || n.at || made : 0;
      if (this.fetch || was) this.base.topics[id] = { ...this.base.topics[id], done };
      known.set(id, { made, k: { ...k, closed: shut || done, ...(this.fetch && { goal: n?.goal ?? "", status: n?.status ?? "", status_at: n?.status ? n.statusAt : 0, next: n?.next ?? "" }) } });
    };
    for (const t of this.old.topics) {
      if (t.mergedInto) {
        this.skip("topics merged into another");
        if (this.store.topic(t.id)?.closed === 0) { this.db.set("topic", t.id, { closed: t.mergedAt || t.created }); this.n.changed++; }
        continue;
      }
      const s = t.sessions.reduce<OldTopic["sessions"][number] | null>((a, b) => (!a || b.joined >= a.joined ? b : a), null);
      put(this.real(t.id), t.created, { title: t.title || "Untitled", titled_by: t.byUser ? "you" : "agent", folder: s?.folder ?? "", from: this.base.topics[this.real(t.id)]?.from || (t.from.topic ? this.real(t.from.topic) : this.topicOfCard(t.from.card)) }, t.closed);
    }
    // After the files, whose links can name one that has none.
    for (const [id, l] of this.loose) if (!known.has(id)) put(id, Number.isFinite(l.created) ? l.created : this.store.clock(), { title: l.title || this.base.topics[id]?.title || "Untitled", titled_by: "agent", folder: l.folder || this.base.topics[id]?.folder || "", from: "" }, 0);
    for (const [id, { made, k }] of known) this.topic(id, made, k);
  }
  private topic(id: Id, created: number, k: Partial<Known>) {
    const row = this.db.one("select * from topic where id = ?", id), base = this.base.topics[id];
    if (!row) {
      this.db.insert("topic", { id, created, ...k, project: this.project(k.folder!) });
      this.n.added.topics++;
    } else if (base && base.title !== undefined) {
      // A name the user gave here stays, also when it is the one Whistle had.
      const set: Row = {}, theirs = row.titled_by === "you" && base.titled_by !== "you";
      for (const f of Object.keys(k) as (keyof Known)[]) if (!(theirs && (f === "title" || f === "titled_by")) && !same(k[f], base[f]) && same(row[f], base[f] ?? (typeof row[f] === "number" ? 0 : ""))) set[f] = k[f];
      if (set.folder && !row.project) set.project = this.project(set.folder);
      if (Object.keys(set).length) { this.db.set("topic", id, set); this.n.changed++; }
    }
    this.base.topics[id] = { ...base, ...k };
  }
  private project(folder: string): Id {
    const p = projectOf(folder), all = this.store.projects();
    if (!p) return "";
    const at = among(all.flatMap(x => x.folders), folder), made = all.find(x => x.folders.includes(at)) ?? this.store.project(p.name, p.folder);
    if (!all.some(x => x.id === made.id)) this.n.added.projects++;
    return made.id;
  }

  private agents() {
    for (const [id, s] of this.seen) {
      const row = this.store.agent(id), base = this.base.agents[id], tools = s.tools ? "whistle" : "";
      if (!row) {
        this.db.insert("agent", { id, provider: s.a.provider, session: s.a.session, topic: s.topic, name: s.a.name || this.store.topic(s.topic)!.title, folder: s.a.folder, tools, joined: s.joined, seen: s.at });
        this.n.added.agents++;
      } else {
        const set = { ...(s.at > row.seen && { seen: s.at, name: s.a.name || row.name, folder: s.a.folder || row.folder }), ...(tools && !row.tools && { tools }), ...(base && base !== s.topic && row.topic === base && { topic: s.topic, joined: s.joined }) };
        if (this.db.set("agent", id, set)) this.n.changed++;
      }
      if (this.on.has(id) || !base) this.base.agents[id] = s.topic;
    }
  }

  // ---- cards ----

  private has(id: Id) { return !!this.db.one("select 1 from message where id = ?", id); }
  private say(m: Said & { id: Id }) {
    this.store.say(m);
    this.n.added.messages++;
    if (m.kind === "report") this.n.added.reports++;
  }
  /** Settlements brought in have an id made from their card. */
  private settledAt(question: Id) {
    const s = this.db.one("select settled_at as at from question where id = ? and how is not null", question);
    return s && { at: s.at as number, here: !this.db.one("select 1 from message where card = ? and kind = 'settled' and id like '%#%'", question) };
  }

  /** Today's Fetch wrote every answer down a second time, in the chat it was given in. Pairs those lines with what the cards say. */
  private told(cards: { topic: Id; events: Event[] }[]) {
    const of = new Map<Event, OldLine>(), used = new Set<string>();
    const plain = (s: string) => s.replace(/:\s*(?= — |$)/, "").trim();
    for (const l of this.fetch?.lines ?? []) {
      if (l.who !== "settled" || this.has(l.id)) continue;
      const topic = this.topicAt(l.topic, l.at), answer = plain(l.text);
      let best: Event | null = null;
      for (const c of cards) if (c.topic === topic) for (const e of c.events) {
        if (of.has(e) || Math.abs(e.at - l.at) > NEAR || (best && Math.abs(e.at - l.at) >= Math.abs(best.at - l.at))) continue;
        // An answer to what an agent asked in its own session went out as a card of the user's own.
        if (e.do === "settle" ? e.how !== "withdrawn" && (e.asked === l.question || (!!e.raw && plain(e.raw) === answer)) : e.do === "say" && e.who === "you" && !!answer && plain(e.text) === answer) best = e;
      }
      if (best) { of.set(best, l); used.add(l.id); }
    }
    return { of, used };
  }

  private card(c: OldCard, topic: Id, events: Event[], lines: { of: Map<Event, OldLine> }) {
    const agent = c.from?.session && c.from.provider && !c.helper ? keyOf(c.from) : "", about = topic ? [topic] : [];
    if (c.kind === "report" && c.messages.some(closes)) this.skip("reports the user closed as seen");
    this.skip("proposals of the old helper, which have no words", c.messages.filter(m => m.from === "dispatcher" && !m.text.trim()).length);
    for (const e of events) {
      const line = lines.of.get(e), chat = line ? this.topicAt(line.in, line.at) : topic;
      if (e.do === "ask") {
        if (!topic) { this.skip("questions on no topic"); continue; }
        if (this.store.question(e.id) || this.has(e.id) || (!e.open && this.heard(c.id, e.at, "agent", e.form.text))) continue;
        this.db.insert("question", { id: e.id, topic, agent, kind: c.kind && c.kind !== "report" ? c.kind : "direction", urgent: c.urgent, blocks: c.blocks, follows: this.store.question(e.follows) ? e.follows : "", created: e.at });
        this.db.insert("asked", { question: e.id, rev: 1, ...e.form });
        this.say({ id: e.id, at: e.at, who: "agent", kind: "asked", text: e.form.text, about, agent, card: e.id, pictures: e.form.pictures, files: e.form.files, data: e.id === c.id && c.offer ? this.offer(c) : {} });
        this.n.added.questions++;
      } else if (e.do === "change") {
        const q = this.store.question(e.question);
        // While it is brought in for the first time, it is open until its own end comes by.
        if (!q || q.settled || q.asked.at >= e.at) continue;
        this.db.insert("asked", { question: q.id, rev: q.asked.rev + 1, ...e.form });
        this.db.set("question", q.id, { rev: q.asked.rev + 1 });
        if (this.has(e.id)) this.n.changed++;
      } else if (e.do === "settle") {
        const q = this.store.question(e.question), had = this.has(e.id) || (!!e.raw && this.heard(c.id, e.at, "you", e.raw));
        // A card that was closed because its words went to a new agent was answered all the same.
        const late = e.how === "closed" && line && line.text !== CLOSED ? line : null, how = late ? "answered" : e.how, words = late ? late.text : e.words, pictures = late ? late.pictures : e.pictures;
        if (q && !q.settled) {
          this.settle(q, e, how, words, pictures);
          if (had) { this.n.changed++; continue; }
        } else {
          // Settled here before, or known as a report: only words are worth keeping.
          if (!had && e.raw) this.say({ id: e.id, at: e.at, who: "you", kind: "said", chat, text: e.raw, about, card: e.question, pictures });
          continue;
        }
        this.say({ id: e.id, at: e.at, who: how === "withdrawn" ? "agent" : "you", kind: "settled", chat: how === "withdrawn" ? "" : chat, text: words, about, card: e.question, agent: how === "withdrawn" ? agent : "", pictures, data: { how, option: e.option, question: e.asked } });
      } else {
        if (this.has(e.id) || this.heard(c.id, e.at, e.who, e.text)) { this.taken(c, e.id); continue; }
        const q = e.who === "agent" && e.kind === "said" ? this.store.question(e.card) : null;
        // An agent's words on a question that was settled here before they came are news.
        const news = !!q?.settled, kind = news ? "report" : line ? "settled" : e.kind;
        this.say({ id: e.id, at: e.at, who: e.who, kind, chat: e.who === "agent" ? "" : chat, text: e.text, about, agent: e.who === "agent" ? agent : "", card: e.card, to: news ? e.card : e.to, pictures: e.pictures, files: e.files,
          data: line ? { ...e.data, how: "answered", option: "", question: line.question } : e.data });
      }
    }
  }
  private settle(q: Question, e: Event & { do: "settle" }, how: string, words: string, pictures: string[]) {
    this.db.set("question", q.id, { how, settled_at: e.at, settled_rev: q.asked.rev, option: e.option, words, answer_pictures: pictures });
  }
  /** Whether the log has these words on this card under another id: an answer can be put in front of a reply that came while it was sent. */
  private heard(card: Id, at: number, who: string, text: string) { return !!this.db.one("select 1 from message where at = ? and who = ? and text = ? and (card = ? or (card >= ? and card < ?))", at, who, text, card, card + ".", card + "/"); }
  private offer(c: OldCard) { const { taken, ...offer } = c.offer!; return { offer, ...(taken && { taken }) }; }
  /** Work an agent offered was started since. Offering it again would start it twice. */
  private taken(c: OldCard, id: Id) {
    if (id !== c.id || !c.offer?.taken) return;
    const m = this.store.message(id);
    if (m && m.data.offer && !m.data.taken) { this.db.set("message", id, { data: { ...m.data, taken: c.offer.taken } }); this.n.changed++; }
  }

  // ---- the rest ----

  private once(id: string) { return !this.base.once.includes(id) && !!this.base.once.push(id); }
  private notes() {
    for (const t of this.old.topics) for (const n of t.notes) {
      const id = `${t.id}#note${n.n}`, by = n.from?.session ? this.store.agent(keyOf(n.from))?.id ?? "" : "";
      if (this.once(id) && !this.has(id)) this.say({ id, at: n.at, who: n.byUser ? "you" : "agent", kind: "note", chat: n.byUser ? this.real(t.id) : "", text: n.text, about: [this.real(t.id)], agent: by });
    }
  }

  private chat(lines: OldLine[]) {
    for (const l of lines) {
      const chat = this.topicAt(l.in, l.at), topic = this.topicAt(l.topic, l.at), made = this.topicAt(l.made, l.at);
      const m = { id: l.id, at: l.at, chat, text: l.text, to: l.to, pictures: l.pictures, about: [...l.about.map(k => this.topicAt(k, l.at)), topic, made] };
      const act = l.who !== "act" ? null : { ...l.act, ...(Array.isArray(l.act.not) && { not: l.act.not.map(k => this.topicAt(String(k), l.at)) }), ...(topic && { topic }), ...(made && { made }) } as Row;
      // What a yes would run is written for the old program. Without it, Fetch says when it starts that this has to be asked again.
      if (act) delete act.act;
      const had = this.store.message(l.id);
      if (had) {
        // An act goes on after it was written down. What became of it here stands.
        const further = act && RANK[String(act.state)]! > (RANK[String(had.data.state)] ?? 9);
        if (act && (further || (made && !had.data.made))) {
          this.store.amend(l.id, further ? { ...act, undo: act.undo } : { made }, m.about);
          if (further) this.db.set("message", l.id, { at: l.at });
          this.n.changed++;
        }
      } else if (l.who === "settled") {
        const how = l.text === CLOSED ? "closed" : "answered";
        this.say({ ...m, who: "you", kind: "settled", text: how === "closed" ? "" : l.text, data: { how, option: "", question: l.question } });
      } else this.say({ ...m, who: l.who === "you" ? "you" : "fetch", kind: act ? "act" : l.brief ? "brief" : "said", data: act ?? (l.failed ? { failed: true } : {}) });
    }
  }
  /** The question of an old card that is open now. */
  private openOn(card: Id): Id { return (this.db.all("select id from question where how is null and id >= ? and id < ?", card, card + "~").find(r => cardOf(r.id) === card)?.id as Id) ?? ""; }

  private kept(f: OldFetch) {
    for (const w of f.wishes) if (this.once(`wish:${w.at}`)) { this.store.wish(w.text, w.at); this.n.added.wishes++; }
    const keep = (key: string, was: unknown, is: unknown) => { if (!same(was, is)) this.store.keep(key, is); };

    const later = f.later.map(id => this.openOn(cardOf(id))).filter(Boolean), had = this.store.kept<Id[]>("later", []);
    keep("later", had, [...had.filter(id => later.includes(id) || !this.base.later.includes(id)), ...later.filter(id => !this.base.later.includes(id) && !had.includes(id))]);
    this.base.later = later;

    // Reports it had not told yet come with the first brief; everything else that is here now is known.
    const told = this.store.kept<{ seq: number; at: number; owed?: Id[] }>("told", { seq: 0, at: 0 });
    if (!told.at || told.at < f.told.briefAt) {
      const closed = new Set(this.old.cards.filter(c => c.where !== "open").map(c => c.id)), old = new Set(f.told.reports);
      const owed = this.store.reports(f.told.briefAt).filter(m => !old.has(m.id) && !closed.has(cardOf(m.id))).map(m => m.id);
      keep("told", told, { seq: this.db.one("select max(seq) seq from message")?.seq ?? 0, at: f.told.briefAt, owed });
    }

    // The page shows a topic in its colour, which stays.
    const colours = this.store.kept<Record<Id, number>>("colours", {}), now = { ...colours };
    for (const [k, c] of Object.entries(f.colours)) {
      const own = /^(?:topic:~|thread:)(.+)$/.exec(k)?.[1], id = !own ? this.real(k.replace(/^topic:/, "")) : this.on.has(own) ? this.real(this.on.get(own)!.topic) : this.store.agent(own)?.topic;
      if (id && now[id] === undefined && this.store.topic(id)) now[id] = c;
      else if (!id || !this.store.topic(id)) this.skip("colours of sessions that left nothing else");
    }
    keep("colours", colours, now);
  }
}
