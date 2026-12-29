//! Fetch itself: takes what the user says, lets the assistant act on it within the rules, sends words to the agents, and brings what they bring. Everything
//! it knows is in the store; what it holds here is only what is under way.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Agents, Live, Start } from "./agents/types";
import { Another, Belongs } from "./belongs";
import { Crew } from "./crew";
import { Chats, type ChatsOptions } from "./assistant/chats";
import { doubted, gate, setsOff, type GateContext } from "./assistant/gate";
import { answerOf, clock, cut, ends, fenced, line, saidOf, type Around, type Handles } from "./assistant/picture";
import { BRIEF } from "./assistant/says";
import { readCall, type Act } from "./assistant/tools";
import { keepShown, picturesIn, shownIn } from "./pictures";
import { foldersUnder, fullPath, homeOf, namedIn, shortPath, type Place, type Workspace, workspaceFor } from "./places";
import { among, projectOf } from "./projects";
import type { Earlier, Reports } from "./earlier";
import type { LastWords, Sorted } from "./reader";
import type { Store } from "./store/store";
import { allDone, isRun, OWN, type Agent, type Done, type Id, type Message, type Option, type Question, type Task } from "./store/types";
import type { Config } from "./settings";
import { Restarts } from "./restarts";
import { REFUSED, Starts } from "./starts";
import { Waits } from "./waits";
import { Wakes } from "./wakes";
import { Stacked } from "./stacked";
import type { Copies } from "./copies";
import { nothingSaid, Talk } from "./talk";
import { ask, report, undo } from "./oversee";
import { Oversight } from "./oversight";
import { asksForGo, isPlan, point, points, setGoal } from "./plan";
import { leaveParked, parkedOn } from "./ways";
import { Planning } from "./planning";
import type { Finished, Story } from "./finished";
import { Tidy } from "./tidy";

/** agreed: it had its yes, and what came of that is a line of its own. */
export type ActState = "doing" | "done" | "failed" | "asking" | "agreed" | "declined" | "stopped" | "undone";
/** What changed: something kept, what the agents do now, or what the assistant is doing. */
export type Part = "kept" | "live" | "doing" | "talk";

export interface FetchOptions {
  store: Store;
  agents: Agents;
  /** Fetch's own folder: pasted pictures, the list of folders, the assistant's sessions run in it. */
  dir: string;
  settings(): Config;
  chats: Pick<ChatsOptions, "tools" | "open" | "log" | "env">;
  /** Sorts what an agent wrote in its own session. Without it nothing unfiled comes up. */
  sort?: (w: LastWords, signal: AbortSignal) => Promise<Sorted>;
  /** Says what still matters in the earlier reports of a card; null while that is switched off. */
  earlier?: (r: Reports, signal: AbortSignal) => Promise<Earlier> | null;
  /** Says whether a topic that went quiet has reached its goal. Without it none is archived by itself. */
  finished?: (t: Story, signal: AbortSignal) => Promise<Finished>;
  /** Folders the assistant may read. */
  readable(paths: string[]): string[];
  clock?: () => number;
  briefEveryMs?: number;
  home?: string;
}

/** A user's message being dealt with. */
interface Turn { chat: Id; said: Id; words: string; pictures: string[]; table: Id; starts: number; touched: Set<Id>; brief?: boolean;
  /** The form each question had when the assistant was told of it. */ forms: Map<Id, number>; /** Something was done, or is held. */ did?: boolean; /** The user stopped it. */ off?: boolean;
  /** A planning thread the reply offers. */ plan?: { title: string; topic: Id; project: Id } }

/** So many reports one brief is told of. The oldest come first, and the rest stays new. */
const NEWS = 80;
const YES = /^(y|yes|yep|yeah|yup|ok|okay|sure|go|go ahead|do it|yes please|yes,? (go ahead|do it))[.!]*$/i;
const NO = /^(n|no|nope|nah|don't|no thanks|no,? don't)[.!]*$/i;
/** An agent's last message is sorted once it has stood this long, so a talk going on in its pane is left alone, and only when it is this recent. */
const STOOD_MS = 60_000, /** What a planner asks while the user reads along: they wait for the choices under it. */ READ_MS = 3_000, RECENT_MS = 2 * 86_400_000;
/** A task nobody has worked on for this long, and that waits for nothing, has stopped. */
const STOPPED_MS = 10 * 60_000;
/** An agent can have several tasks under way side by side. One that has not moved for this long is not among them. */
const LAY_MS = 24 * 3600_000;
/** What the page offers on a question that asks for the user's hands and has no choices of its own. The agent gets the word. */
export const DONE: Option = { label: "1", line: "Done" };
export const onlyDone = (q: Question) => q.kind === "chore" && !q.asked.options.length;
const RANK: Record<string, number> = { approval: 0, chore: 1, direction: 2, look: 3 };
/** Colours the page has for topics. */
const COLOURS = 12;
/** How long a question is snoozed when nobody says until when, and the longest it can be. */
const SNOOZE = 12 * 3_600_000, SNOOZE_MOST = 32 * 24 * 3_600_000;

export class Fetch {
  readonly store: Store;
  readonly chats: Chats;
  readonly agents: Agents;
  readonly tidy = new Tidy(this);
  readonly belongs: Belongs;
  readonly restarts = new Restarts(this);
  readonly starts: Starts;
  /** What agents wait for and have not heard yet. */
  readonly wakes = new Wakes(this);
  /** What agents asked Fetch to look after. */
  readonly waits = new Waits(this);
  /** Who works on what where several are on one topic. */
  readonly crew = new Crew(this);
  /** The chats in which the user talks to the agent itself. */
  readonly talk = new Talk(this);
  /** The threads in which work is thought through first, and what became of their pieces. */
  readonly planning = new Planning(this);
  readonly oversight = new Oversight(this);
  private listeners = new Set<(p: Part) => void>();
  private lines = new Map<Id, Promise<unknown>>();
  /** Per chat, what the assistant is doing and what it has written so far. */
  private doing = new Map<Id, { what: string; words: string }>();
  private turns = new Map<Id, Turn>();
  private afoot = new Set<Promise<unknown>>();
  /** The brief that is being written or waits for its turn; `off` once it gives way. */
  private briefing: { done: Promise<void>; off: boolean } | null = null;
  readonly began: number;
  private lastTopic: Id = "";
  /** What was written last in agents' own sessions: by topic that of its first agent, the newest where one took over from another, and by agent that of each with a part. */
  private said = new Map<Id, { text: string; at: number; ended?: boolean; agent: Id; topic: Id }>();
  private folders: { file: string; all: string[] } | null = null;
  private scan: Promise<void> | null = null;
  private sorting = false;
  private missed = new Map<string, number>();
  private looking = false;
  private lookAgain = false;
  readonly ended = new AbortController();
  readonly stacked = new Stacked(this, this.ended.signal);
  private stops: (() => void)[] = [];

  constructor(readonly o: FetchOptions) {
    this.store = o.store;
    this.began = this.now();
    this.agents = o.agents;
    this.belongs = new Belongs(this, this.home);
    this.starts = new Starts(this, this.home);
    mkdirSync(o.dir, { recursive: true, mode: 0o700 });
    this.chats = new Chats({ ...o.chats, store: o.store, around: () => this.around(), model: () => o.settings().assistant, dirs: () => this.dirs(), cwd: join(o.dir, "assistant"), clock: o.clock });
  }

  private now() { return this.o.clock?.() ?? Date.now(); }
  private get home() { return this.o.home ?? homeOf(process.env); }
  on(f: (p: Part) => void) { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  changed(p: Part = "kept") { for (const f of this.listeners) f(p); }

  start() {
    // A restart cannot know what became of an act that was under way. Words that wait in the store are sent all the same.
    for (const m of this.store.after(0, 1e9)) if (m.kind === "act" && m.data.state === "doing" && !m.data.delivery && m.data.do !== "second") this.store.amend(m.id, { state: "failed", why: "Fetch was closed while it ran; check the topic" });
    for (const m of this.store.held()) if (!m.data.act) this.store.amend(m.id, { state: "failed", why: "It was still waiting for your yes when Fetch was replaced. Say it again if you want it" });
    void this.lookAround();
    this.copies?.tick();
    this.oversight.start();
    // First whom the user talks to: a session that is back is told at once.
    this.talk.look();
    this.talk.catchUp();
    this.agents.listen();
    this.stops.push(this.agents.hears((agent, w) => this.talk.heard(agent, w)));
    this.stops.push(this.store.watch(() => { this.starts.heard(); this.follow(); this.crew.look(); this.planning.look(); void this.oversight.look(); void this.keepFiles(); this.changed(); }), this.agents.watch(() => { void this.look(); void this.restarts.look(); this.wake(); this.talk.look(); this.changed("live"); this.changed("talk"); }));
    const every = setInterval(() => { this.rouse(); this.tickOff(); void this.look(); void this.restarts.look(); void this.starts.look(); this.wake(); this.copies?.tick(); this.planning.sweep(); void this.tidy.tick(); }, 20_000);
    this.stops.push(() => { clearInterval(every); clearTimeout(this.soon); });
    if (this.store.kept("cardsFrom", -1) < 0) this.store.keep("cardsFrom", this.store.db.one("select max(seq) seq from message")?.seq ?? 0);
    this.rouse();
    void this.look();
    void this.starts.look();
    void this.send();
    void this.keepFiles();
  }
  async close() {
    this.ended.abort();
    this.restarts.close();
    this.starts.close();
    this.wakes.close();
    this.crew.end();
    this.planning.end();
    this.oversight.end();
    for (const f of this.stops.splice(0)) f();
    await this.chats.close();
  }
  /** The user has read this where it was written, so nobody has to look whether it asks or tells something. */
  wasRead(agent: Id, text: string) {
    const read = this.store.kept<Record<Id, string>>("read", {}), mark = Bun.hash(text).toString(36);
    if (read[agent] !== mark) this.store.keep("read", { ...read, [agent]: mark });
  }
  private wake() { this.waits.look(); void this.wakes.look(); this.crew.look(); this.planning.look(); void this.oversight.look(); }
  under<T>(work: Promise<T>): Promise<T> {
    const mark: Promise<unknown> = work.catch(() => {}).finally(() => this.afoot.delete(mark));
    this.afoot.add(mark);
    return work;
  }
  /** Settles once nothing the user set going is under way. A brief is not waited for: what it would have told stays new. */
  async idle(): Promise<void> { while (this.afoot.size) await Promise.all(this.afoot); }

  /** Where the copies are and for how long. Without it they are in Fetch's own folder for good. */
  copies: Copies | null = null;
  /** The files that messages and questions show, each with the time from which nobody waits for it: never while it is on an unread report or an open question. */
  showing(): { path: string; until: number }[] {
    const unread = new Set(this.reports().map(m => m.id)), open = new Set(this.store.open().map(q => q.id));
    return this.store.showing().flatMap(w => {
      const waits = w.of === "asked" ? open.has(w.id) : unread.has(w.id) || open.has(w.card) || w.asks;
      return w.paths.map(path => ({ path, until: waits ? Infinity : Math.max(w.at, w.done) }));
    });
  }
  private keeping = false;
  private keepAgain = false;
  private looked = new Set<string>();
  /** Agents write over what they show and clear the folders it is in. What came with a message stays what it was, so Fetch keeps its own copy. */
  private async keepFiles(): Promise<void> {
    if (this.keeping) { this.keepAgain = true; return; }
    this.keeping = true;
    try {
      do {
        this.keepAgain = false;
        for (const w of this.store.withFiles().reverse()) {
          const key = `${w.of} ${w.id} ${w.rev}`;
          if (this.looked.has(key)) continue;
          if (this.ended.signal.aborted) return;
          const all = (paths: string[]) => Promise.all(paths.map(p => keepShown(this.o.dir, p))), both = async () => [await all(w.pictures), await all(w.files)] as const;
          const [pictures, files] = await (this.copies ? this.copies.alone(both) : both());
          if (this.ended.signal.aborted) return;
          if ([...pictures, ...files].some((p, i) => p !== [...w.pictures, ...w.files][i])) this.store.moveFiles({ ...w, pictures, files });
          this.looked.add(key);
        }
      } while (this.keepAgain);
    } catch {} // The next change of the store tries again.
    finally { this.keeping = false; }
  }

  // ---- what there is ----

  live(topic: Id): Live[] { return this.agents.now().filter(l => l.topic === topic); }
  agentsNow() { return this.agents.now(); }
  trouble() { return this.agents.trouble(); }
  /** By chat, what the assistant is doing there and what it has written so far. */
  underWay() { return Object.fromEntries(this.doing); }
  lastWords(topic: Id) { return this.said.get(topic) ?? null; }

  /** The agent words to a topic go to. */
  private lead(topic: Id) { return this.crew.first(topic); }

  places(): Place[] {
    const at = new Map<string, Place>(), spaces = this.workspaces();
    const homes = new Map(this.store.projects().map(p => [p.home, p.name])), add = (path: string, name = "") => { if (path && path !== this.home && !at.has(path)) at.set(path, { path, name: name || path.slice(path.lastIndexOf("/") + 1), workspace: workspaceFor(path, spaces, this.home), ...(homes.has(path) && { project: homes.get(path) }) }); };
    for (const [name, path] of Object.entries(this.o.settings().folders)) add(path, name);
    for (const path of homes.keys()) add(path);
    for (const w of this.agents.workspaces()) add(w.folder, w.name);
    for (const t of this.store.topics()) if (!t.closed) add(t.folder);
    for (const l of this.agents.now()) add(l.folder);
    return [...at.values()];
  }
  private workspaces(): Workspace[] { return this.agents.workspaces().map(w => ({ id: w.id, cwd: w.folder || null, agents: this.agents.now().flatMap(l => (l.folder.startsWith(w.folder + "/") || l.folder === w.folder ? [l.folder] : [])) })); }
  private dirs() { return [...new Set([...this.o.readable(this.places().map(p => p.path)), picturesIn(this.o.dir), shownIn(this.o.dir), ...(this.o.settings().copies.folder ? [this.o.settings().copies.folder] : []), join(this.o.dir, "folders")])].sort(); }
  private around(): Around {
    const s = this.o.settings();
    return { live: this.agents.now(), places: this.places(), runners: s.agents, usual: s.default, said: Object.fromEntries(this.said), crews: Object.fromEntries([...this.crew.named()].map(([t, on]) => [t, on.map(a => ({ agent: a.id, subject: a.subject, state: this.live(t).find(l => l.id === a.id)?.state ?? "asleep" as const }))])), waits: this.agents.now().filter(l => l.state !== "working").flatMap(l => this.waits.of(l.id).map(w => ({ topic: l.topic, what: w.what, until: w.until }))) };
  }

  /** The open questions in the order they are brought: what was filed before what was only said, urgent ones, then the rest of the topic just
   * discussed, then what holds work up, by kind, oldest first. Those that are snoozed come last, by when they are back. */
  queue(): Question[] {
    const snoozed = this.snoozes(), now = this.now();
    const key = (q: Question) => [snoozed[q.id] ?? 0, q.found ? 1 : 0, q.urgent ? 0 : 1, q.topic === this.lastTopic ? 0 : 1, q.blocks ? 0 : 1, RANK[q.kind] ?? 4, q.created];
    // One the planner of its plan sees first isn't the user's yet.
    return this.store.open().filter(q => q.held <= now).map(q => ({ q, k: key(q) })).sort((a, b) => { for (let i = 0; i < a.k.length; i++) if (a.k[i] !== b.k[i]) return a.k[i]! - b.k[i]!; return 0; }).map(x => x.q);
  }
  /** Those that ask now. */
  asking(): Question[] { const snoozed = this.snoozes(); return this.queue().filter(q => !snoozed[q.id]); }

  /** What agents reported and the user has not read, in the order they are brought. Those from before Fetch had cards for them have none. */
  reports(most?: number): Message[] { return this.store.unread(this.store.kept("cardsFrom", 0), most); }
  /** The user is done with these reports. */
  read(ids: Id[]) { this.store.markRead(ids); }
  /** The user's words to the agent that brought a report. */
  respond(id: Id, o: { words: string; pictures?: string[]; chat?: Id }): void {
    if (!o.words.trim() && !o.pictures?.length) throw Error("Write your reply first.");
    const r = this.store.respond(id, { ...o, wants: asks(o.words) });
    if (!r.ok) throw Error(`Your reply wasn't taken: ${r.why}.`);
    this.lastTopic = this.store.message(id)!.about[0]!;
    void this.send();
  }

  /** The questions and reports the user snoozed, and until when. */
  snoozes() { return this.store.kept<Record<Id, number>>("snoozed", {}); }
  /** When one came back because its time was up, 0 when it didn't. */
  cameBack(id: Id) { return this.store.kept<Record<Id, number>>("back", {})[id] ?? 0; }
  /** Puts an open question or an unread report away until then, or all the reports on one card. It always has an end, so nothing is forgotten there. */
  snooze(card: Id | Id[], until = this.now() + SNOOZE) {
    if (!(until > this.now() && until <= this.now() + SNOOZE_MOST)) throw Error("A card can be snoozed for a month at most.");
    const open = this.cards(), ids = [card].flat().filter(id => open.has(id)), all = (at: number) => Object.fromEntries(ids.map(id => [id, at]));
    if (!ids.length) throw Error("That card isn't open any more.");
    this.store.db.change(() => { this.keepOpen("snoozed", { ...this.snoozes(), ...all(until) }); this.keepOpen("back", { ...this.store.kept<Record<Id, number>>("back", {}), ...all(0) }); });
  }
  /** Brings one back before its time, or all of them. */
  unsnooze(card?: Id | Id[]) { this.keepOpen("snoozed", card ? { ...this.snoozes(), ...Object.fromEntries([card].flat().map(id => [id, 0])) } : {}); }
  /** What can stand on a card: the open questions and the unread reports. */
  private cards() { return new Set([...this.store.open(), ...this.reports()].map(x => x.id)); }
  /** Brings back those whose time is up, and forgets those that were settled or read meanwhile. */
  private rouse() {
    // Put off by a version that knew no end.
    const old = this.store.kept<Id[]>("later", []), now = this.now(), all = { ...Object.fromEntries(old.map(id => [id, now + SNOOZE])), ...this.snoozes() }, up = Object.keys(all).filter(id => all[id]! <= now), open = this.cards();
    if (!old.length && !up.length && [...Object.keys(all), ...Object.keys(this.store.kept("back", {}))].every(id => open.has(id))) return;
    this.store.db.change(() => {
      if (old.length) this.store.keep("later", []);
      this.keepOpen("snoozed", { ...all, ...Object.fromEntries(up.map(id => [id, 0])) });
      this.keepOpen("back", { ...this.store.kept<Record<Id, number>>("back", {}), ...Object.fromEntries(up.map(id => [id, now])) });
    });
  }
  /** A time for each card, without those that are settled or read. */
  private keepOpen(key: string, times: Record<Id, number>) { const open = this.cards(); this.store.keep(key, Object.fromEntries(Object.entries(times).filter(([id, at]) => at && open.has(id)))); }

  /** Acts that wait for a yes, oldest first. */
  holds(): Message[] { return this.store.held(); }

  /** What a task waits for: as its agent said there, or as it asked Fetch to look after while it rests. */
  waitOf(t: Task): Task["waits"] {
    if (t.ended || t.waits || !t.agent || isRun(t)) return t.waits;
    if (this.live(t.topic).some(l => l.id === t.agent && l.state === "working") || this.store.open().some(q => q.agent === t.agent)) return null;
    const w = this.waits.of(t.agent)[0];
    return w ? { on: "time", why: w.what, since: w.since } : null;
  }
  /** How a task stands: worked out from what is so, never from what was claimed. */
  standing(t: Task): "waiting" | "going" | "stopped" | "done" | "dropped" | "failed" {
    if (t.how) return t.how;
    if (this.waitOf(t)) return "waiting";
    if (this.queue().some(q => q.topic === t.topic && t.topic && (!t.agent || q.agent === t.agent))) return "waiting";
    const on = this.live(t.topic).filter(l => !t.agent || l.id === t.agent || t.source === "fetch");
    // One that lay for a day while its agent went on with another task is not what that agent works on.
    if (!isRun(t) && this.now() - t.moved > LAY_MS && this.store.movedOn(t)) return "stopped";
    // An agent at rest worked until its rest began.
    return on.some(l => l.state === "working") || this.now() - Math.max(t.moved, ...on.map(l => l.since)) < STOPPED_MS || isRun(t) ? "going" : "stopped";
  }
  /** A task whose steps are all ticked, that waits for nothing and that nobody is on any more, has ended, also when its agent didn't say so. */
  private tickOff() { for (const t of this.store.tasks()) if (allDone(t) && this.standing(t) === "stopped") this.store.tickOff(t.id); }
  /** What set an agent off last: the user's words, shortened, and when. */
  setOff(agent: Id): { words: string; at: number } | null {
    const d = this.store.lastTo(agent);
    return d && { words: cut(d.text.split("\n")[0]!, 90), at: d.changed };
  }
  /** Each topic's colour, kept once given: the least used among the newest. */
  colours(): Record<Id, number> {
    const has = this.store.kept<Record<Id, number>>("colours", {}), topics = this.store.topics().filter(t => !t.closed).reverse(), missing = topics.filter(t => has[t.id] === undefined);
    if (!missing.length) return has;
    const used = Array<number>(COLOURS).fill(0);
    for (const t of topics.slice(0, COLOURS)) if (has[t.id] !== undefined) used[has[t.id]! % COLOURS]!++;
    for (const t of missing) used[(has[t.id] = used.indexOf(Math.min(...used)))]!++;
    this.store.keep("colours", has);
    return has;
  }

  // ---- what the user says ----

  /** `seen` is the question or the held act on their screen when they said it, `chat` the topic whose chat they said it in, "" for the main one. */
  hear(words: string, seen: Id | null, chat: Id = "", pictures: string[] = []): Promise<void> {
    if (!words.trim() && !pictures.length) return Promise.resolve();
    if (chat && !this.store.topic(chat)) chat = "";
    const said = this.store.say({ who: "you", kind: "said", chat, text: words, pictures });
    // A plain yes or no goes to the one thing that was asking, with no model between.
    const held = this.holds().find(m => m.id === seen && (!chat || m.chat === chat));
    if (held && !pictures.length && (YES.test(words.trim()) || NO.test(words.trim()))) return this.confirm(held.id, YES.test(words.trim()));
    // A brief gives way to the user; its news stays new.
    if (!chat) this.briefGivesWay();
    return this.inTurn(chat, () => this.reply({ chat, said: said.id, words, pictures, table: seen ?? "", starts: 0, touched: new Set(), forms: new Map() }));
  }

  /** In one chat, turns run one after another, so each sees what the one before it did. Chats don't wait for each other. */
  private inTurn<T>(chat: Id, work: () => Promise<T>): Promise<T> {
    const run = (this.lines.get(chat) ?? Promise.resolve()).then(work, work);
    this.lines.set(chat, run.catch(() => {}));
    return this.under(run);
  }

  private async reply(t: Turn): Promise<void> {
    const { chat } = t, say = (text: string, more: { failed?: true; about?: Id[]; pictures?: string[] } = {}) =>
      this.store.say({ who: "fetch", kind: "said", chat, text, to: t.said, about: more.about, pictures: more.pictures, data: more.failed ? { failed: true } : t.plan ? { plan: t.plan } : {} });
    this.turns.set(chat, t);
    this.show(chat, "thinking");
    try {
      await this.lookAround();
      if (t.off) { say("Stopped."); return; }
      const r = await this.chats.turn(chat, h => this.message(t, h), (name, input, h) => this.call(t, name, input, h),
        d => ("words" in d ? this.show(chat, "writing", d.words) : this.show(chat, d.step === "reading" ? "looking through the files" : d.step === "acting" ? "seeing to it" : "thinking")));
      const about = [...new Set([...r.about, ...t.touched])];
      if (r.text) say(r.text, { about, pictures: this.pictures(r.show) });
      else if (r.stopped) say("Stopped.", { about });
      else if (!t.did) say("I got nothing useful back for that. Nothing was done; try saying it another way.", { failed: true });
      // That is how a message in the main chat finds its topic, without the user having to.
      this.store.file(t.said, about.filter(id => this.store.topic(id)));
    } catch (e) {
      this.store.file(t.said, [...t.touched].filter(id => this.store.topic(id)));
      say(`That didn't go through${t.did ? "; what was done before it stands below" : ", and nothing was sent or started"}. (${(e as Error).message})`, { failed: true });
    } finally {
      this.turns.delete(chat);
      this.doing.delete(chat);
      this.changed("doing");
    }
  }
  private show(chat: Id, what: string, words = "") {
    const old = this.doing.get(chat);
    if (old?.what === what && old.words === words) return;
    this.doing.set(chat, { what, words });
    this.changed("doing");
  }

  /** What the session reads around the user's words. */
  private message(t: Turn, h: Handles): string {
    const L = [`It is ${clock(this.now())}.`], q = t.table && this.store.question(t.table), held = this.holds().find(m => m.id === t.table);
    t.forms = new Map(this.store.open().map(q => [q.id, q.asked.rev]));
    if (q && !q.settled && (!t.chat || q.topic === t.chat)) L.push(`On the owner's screen: ${h.add("D", q.id)}.`);
    const m = t.table && !q ? this.store.message(t.table) : null;
    // What they read there may be further back than what this session was told.
    if (m?.kind === "report" && (!t.chat || m.about.includes(t.chat))) { const had = h.has("R", m.id); L.push(`On the owner's screen: ${h.add("R", m.id)}.${had ? "" : `\n${data(line(m, this.store, h, t.chat, 2000))}`}`); }
    if (held) L.push(`On the owner's screen, held for their yes: ${h.add("A", held.id)}.\n${data(`${h.add("A", held.id)}: ${fenced({ act: held.text, detail: cut(String(held.data.detail ?? ""), 1500), asked: held.data.why })}`)}`);
    if (this.folders) {
      const lately = this.lately(t.chat), known = new Set(this.places().map(p => p.path)), named = namedIn(lately, this.folders.all, this.home).filter(f => !known.has(f)).slice(0, 15);
      L.push(`${named.length ? `Other folders whose name the owner just used: ${fenced(named)}. ` : ""}All folders, one path a line: ${fenced(this.folders.file)}`);
    }
    L.push(`The owner says:\n<message>\n${fenced(t.words)}\n</message>`);
    if (t.pictures.length) L.push(`With it the owner pasted these pictures. Look at them with Read before you answer: ${fenced(t.pictures)}`);
    return L.join("\n");
  }
  /** What the user said last in a chat: a folder they named a moment ago still counts as named. */
  private lately(chat: Id) { return this.store.chat(chat, { n: 30 }).filter(m => m.who === "you" && m.kind === "said" && m.chat === chat).slice(-6).map(m => m.text).join("\n"); }

  // ---- what the assistant does ----

  /** Runs one of the assistant's tools and says how it came out. */
  private async call(t: Turn, name: string, input: Record<string, unknown>, h: Handles): Promise<string> {
    if (t.off) return "Not done. The owner stopped this.";
    const read = readCall(name, input, h);
    if ("wrong" in read) return `Not done. ${read.wrong}`;
    const a = read.act;
    if (a.do === "look") {
      const q = a.card && this.store.question(a.card);
      if (q) t.forms.set(q.id, q.asked.rev);
      return this.lookUp(a, h);
    }
    if (t.brief && a.do !== "lines") return "Not done. In a brief only the topics' lines can be changed.";
    if (a.do === "held") {
      const m = this.holds().find(m => m.id === a.act && (!t.chat || m.chat === t.chat));
      if (!m) return "Not done. That was settled already.";
      t.did = true;
      return this.told(await this.settleHeld(m, a.yes, t.pictures, t.touched));
    }
    if (a.do === "lines") return this.setLines(a, !!t.brief, t);
    if (a.do === "rename") return this.rename(a, t);
    if (a.do === "plan") return this.offerPlan(a, t);
    if (a.do === "folder") return this.setFolder(a, t);
    if (a.do === "answer") a.rev = t.forms.get(a.question);
    const c = this.context(a, t), g = gate(a, c), detail = this.detail(a, t.words);
    if ("refuse" in g) return `Not done: ${g.refuse}.`;
    const about = this.aboutOf(a);
    for (const id of about) t.touched.add(id);
    t.did = true;
    const base = { who: "fetch" as const, kind: "act" as const, chat: t.chat, text: this.describe(a), to: t.said, about };
    if ("ask" in g) {
      this.store.say({ ...base, data: { state: "asking", do: a.do, detail, why: g.ask, act: a, words: t.words }, pictures: t.pictures });
      return `Held for the owner's yes. They are asked:\n${data(fenced(g.ask))}`;
    }
    if (setsOff(a, c)) t.starts++;
    return this.told(await this.perform(a, t, () => this.store.say({ ...base, data: { state: "doing", do: a.do, detail } })));
  }
  /** Nothing opens by it: the user finds the button under the reply. */
  private offerPlan(a: Extract<Act, { do: "plan" }>, t: Turn): string {
    const s = this.store, topic = s.topic(a.topic || t.chat), project = topic?.project || s.projects().find(p => p.name.toLowerCase() === a.project.toLowerCase())?.id || "";
    if (isPlan(topic)) return `Not done. “${topic.title}” is a planning thread already. Pass the owner's words on to it with tell.`;
    if (a.project && !project) return `Not done. There is no project ${fenced(a.project)}. The projects are ${fenced(s.projects().map(p => p.name))}. Leave it out when it is none of these.`;
    const same = (p: unknown) => { const x = p as Turn["plan"]; return !!x && (topic ? x.topic === topic.id : x.title.toLowerCase() === a.title.toLowerCase()); };
    if (s.chat(t.chat, { n: 1000 }).some(m => m.chat === t.chat && s.clock() - m.at < 86_400_000 && same(m.data.plan))) return "Not done. You offered that a short while ago, and the owner went on without it. Do what their message calls for.";
    t.plan = { title: cut(a.title, 80), topic: topic?.id ?? "", project };
    return "Done. A button that opens it stands under your reply.";
  }
  private told(r: { ok: boolean; note: string }) { return r.ok ? `Done.${r.note && ` ${r.note}`}` : `Not done: ${r.note}.`; }

  private context(a: Act, t: Pick<Turn, "chat" | "table" | "starts">): GateContext {
    const folder = a.do === "start" ? this.folderFor(a) : "";
    return { store: this.store, table: t.table, chat: t.chat, starts: t.starts, words: this.lately(t.chat), folder, known: !!folder && this.places().some(p => p.path === folder),
      staffed: id => !!this.lead(id), full: id => this.crew.full(id), mine: (id, agent) => this.live(id).filter(l => (agent ? l.id === agent : l.state !== "asleep")).every(l => this.startedBy(l.id)) };
  }
  private startedBy(agent: Id) { const a = this.store.agent(agent); return !!a && (!!a.began || this.store.kept<Id[]>("started", []).includes(a.topic)); }
  /** The folder a start names, else, of the topic or the offer it grows from, the one its project starts new work in, or its own. */
  private folderFor(a: Extract<Act, { do: "start" }>): string {
    const from = a.from || (a.offer && this.store.message(a.offer)?.about[0]) || "", topic = from ? this.store.topic(from) : null, path = a.folder || this.store.projects().find(p => p.id === topic?.project)?.home || topic?.folder || "";
    const full = path && fullPath(path, this.home);
    return full && this.o.readable([full]).length ? full : "";
  }

  private aboutOf(a: Act): Id[] {
    if (a.do === "answer") return [this.store.question(a.question)!.topic];
    if (a.do === "start") return a.from ? [a.from] : [];
    return "topic" in a && a.topic ? [a.topic] : a.do === "task" && a.task ? [this.store.task(a.task)?.topic ?? ""].filter(Boolean) : [];
  }

  /** Does an act that may be done. `line` writes it down first, for those that take a while or can fail. */
  private async perform(a: Act, t: Parameters<Fetch["carryOut"]>[1], line: () => Message): Promise<{ ok: boolean; note: string }> {
    let m: Message | null = null;
    try { return await this.carryOut(a, t, () => (m = line())); }
    catch (e) {
      const why = (e as Error).message;
      if (m) this.store.amend((m as Message).id, { state: "failed", why });
      return { ok: false, note: why };
    }
  }
  /** Starting an agent writes files and runs programs; what goes wrong there is an answer too. */
  async startAgent(s: Start): Promise<Done<{ note: string }>> {
    const r = await (async () => this.agents.start(s))().catch(e => ({ ok: false as const, why: (e as Error).message }));
    if (r.ok && this.store.topic(s.topic)?.closed) this.store.setTopic(s.topic, "fetch", { closed: false });
    if (r.ok) this.starts.began();
    return r;
  }
  private async carryOut(a: Act, t: { chat: Id; said: Id; words: string; pictures: string[]; touched: Set<Id> }, line: () => Message): Promise<{ ok: boolean; note: string }> {
    const fail = (note: string, m?: Message) => { if (m) this.store.amend(m.id, { state: "failed", why: note }); return { ok: false, note }; };
    if (a.do === "answer") {
      const q = this.store.question(a.question), r = this.store.answer(a.question, { rev: a.rev, option: a.option, words: a.option && !a.words ? "" : passOn(a.words, t.words), pictures: t.pictures, wants: a.wants, chat: t.chat, to: t.said });
      if (!r.ok) return fail(r.why);
      this.lastTopic = q!.topic;
      if (q!.agent === OWN) { void this.under(this.starts.look()); return { ok: true, note: "Fetch does that now." }; }
      void this.send();
      return { ok: true, note: "It is on its way to the agent." };
    }
    if (a.do === "remember") { this.store.wish(a.words); this.store.amend(line().id, { state: "done" }); return { ok: true, note: "" }; }
    if (a.do === "task") {
      const r = this.store.setTask(a.task ? { id: a.task } : { source: "fetch" }, { ...(a.topic && { topic: a.topic, agent: this.lead(a.topic)?.id }), ...(a.title && { title: a.title }), ...(a.steps && { steps: a.steps }), ...(a.now !== null && { now: a.now }) });
      if (r.ok && a.end) this.store.endTask(r.id, a.end);
      return r.ok ? { ok: true, note: "" } : { ok: false, note: r.why };
    }
    const m = line();
    if (a.do === "tell") {
      this.lastTopic = a.topic;
      const words = passOn(a.words, t.words), lead = a.agent ? this.store.agent(a.agent) : this.lead(a.topic);
      if (lead) {
        this.store.amend(m.id, { delivery: this.store.send({ topic: a.topic, agent: lead.id, text: words, message: m.id, wants: a.wants, pictures: t.pictures, ...(isPlan(this.store.topic(a.topic)) && { aside: this.planning.beside(a.topic) }) }) });
        void this.send();
        return { ok: true, note: "It is on its way to the agent." };
      }
      return this.staff(a.topic, words, t.pictures, m, this.store.topic(a.topic)?.closed ? "it was archived, so a new agent picks it up" : "no agent was on it, so a new one picks it up");
    }
    if (a.do === "archive") {
      const why = await this.tidy.archive(a.topic);
      if (why) return fail(why, m);
      this.store.amend(m.id, { state: "done", bring: [a.topic] });
      return { ok: true, note: "" };
    }
    if (a.do === "stop") {
      const on = this.live(a.topic).filter(l => l.state !== "asleep" && (!a.agent || l.id === a.agent));
      if (!on.length) return fail("no agent is running on it", m);
      for (const l of on) { const r = await this.agents.stop(l.id); if (!r.ok) return fail(r.why, m); }
      this.store.amend(m.id, { state: "done" });
      return { ok: true, note: "" };
    }
    if (a.do === "second") {
      this.lastTopic = a.topic;
      return this.crew.begin(a.topic, { subject: a.subject, how: a.how, typed: t.words, words: a.words, pictures: t.pictures, runner: a.runner }, m);
    }
    if (a.do === "split") {
      const topic = this.crew.split(this.store.agent(a.agent)!, a.title, a.goal);
      t.touched.add(topic);
      this.said.delete(a.agent);
      this.store.keep("started", [...this.store.kept<Id[]>("started", []), topic].slice(-300));
      this.store.amend(m.id, { state: "done", made: topic }, [topic]);
      return { ok: true, note: "Both agents are told." };
    }
    if (a.do === "start") {
      const s = this.o.settings(), folder = this.folderFor(a), offer = a.offer ? this.store.message(a.offer) : null, all = this.store.projects(), at = among(all.flatMap(p => p.folders), folder), project = projectOf(folder);
      if (!folder) return fail("it isn't clear which folder it belongs in", m);
      const topic = this.store.makeTopic({ title: a.title, titledBy: "fetch", goal: a.goal, from: a.from || offer?.about[0] || "", folder, project: all.find(p => p.folders.includes(at))?.id ?? (project ? this.store.project(project.name, project.folder).id : all.find(p => p.folders.some(f => folder === f || folder.startsWith(f + "/")))?.id ?? "") });
      const o = offer?.data.offer as { title: string; doc: string; brief: string } | undefined;
      const r = await this.startAgent({ topic: topic.id, folder, runner: a.runner || s.default, prompt: startBrief(a, t.words, o), pictures: t.pictures, line: m.id });
      if (!r.ok) { this.store.unmake(topic.id); return fail(r.why, m); }
      t.touched.add(topic.id);
      this.store.keep("started", [...this.store.kept<Id[]>("started", []), topic.id].slice(-300));
      if (offer) this.store.db.run("update message set data = json_set(data, '$.taken', ?) where id = ?", topic.id, offer.id);
      this.store.amend(m.id, { state: "done", made: topic.id, undo: topic.id, runner: a.runner || s.default, ...(r.note && { why: r.note }) }, [topic.id]);
      return { ok: true, note: `The agent is starting. ${r.note}`.trim() };
    }
    return fail("nothing here can do that", m);
  }

  /** A new agent on a topic that has none, with the topic's story and the user's words. */
  private async staff(topic: Id, words: string, pictures: string[], m: Message | null, why: string): Promise<{ ok: boolean; note: string }> {
    // One after the other, so that the second words find the agent that the first ones set going.
    if (this.agents.starting(topic)) return this.staffOne(topic, words, pictures, m, why);
    const run = (this.staffing.get(topic) ?? Promise.resolve()).then(() => this.staffOne(topic, words, pictures, m, why)), mark = run.catch(() => {});
    this.staffing.set(topic, mark);
    try { return await run; } finally { if (this.staffing.get(topic) === mark) this.staffing.delete(topic); }
  }
  private staffing = new Map<Id, Promise<unknown>>();
  private async staffOne(topic: Id, words: string, pictures: string[], m: Message | null, why: string): Promise<{ ok: boolean; note: string }> {
    // The one that was started a moment ago gets these words as well.
    const there = this.live(topic).find(l => !this.store.agent(l.id)?.subject);
    if (there || this.agents.starting(topic)) {
      const delivery = this.store.send({ topic, agent: there?.id, text: words, message: m?.id, pictures });
      if (m) this.store.amend(m.id, { delivery });
      void this.send();
      if (!there && this.store.open().some(q => q.agent === OWN && q.topic === topic && !parkedOn(this.store, q.id))) return { ok: true, note: "Nobody works on it yet: the agent that was started has not come up, and the owner is asked about that on a card. It gets these words once it is there." };
      return { ok: true, note: "A new agent was just started on it and gets these words too." };
    }
    const t = this.store.topic(topic)!, s = this.o.settings();
    if (isPlan(t)) {
      const r = await this.planning.wake(t, words, pictures);
      if (m) this.store.amend(m.id, r.ok ? { state: "done", why } : { state: "failed", why: r.why });
      return r.ok ? { ok: true, note: "Its planner starts with these words." } : { ok: false, note: r.why };
    }
    const folder = t.folder || this.store.workersOn(topic).at(-1)?.folder || "";
    const r = folder ? await this.startAgent({ topic, folder, runner: s.default, prompt: await this.story(topic, words), pictures, line: m?.id }) : { ok: false as const, why: "no agent is on it, and it has no folder to start one in" };
    // What an agent of an archived topic had open is told to the new one, which keeps its own tasks.
    if (r.ok) for (const k of this.leftOpen(topic)) this.store.endTask(k.id, "dropped");
    if (m) this.store.amend(m.id, r.ok ? { state: "done", why: r.note ? `${why}. ${r.note}` : why } : { state: "failed", why: r.why });
    return r.ok ? { ok: true, note: `${why[0]!.toUpperCase()}${why.slice(1)}.` } : { ok: false, note: r.why };
  }
  private leftOpen(topic: Id) { const here = new Set(this.live(topic).map(l => l.id)); return this.store.tasks({ topic }).filter(k => !isRun(k) && k.agent && !here.has(k.agent) && this.store.retired(k.agent)); }
  private async story(topic: Id, words: string): Promise<string> {
    const t = this.store.topic(topic)!, before = this.store.workersOn(topic).filter(a => !a.subject).sort((a, b) => b.seen - a.seen)[0], files = before ? await this.agents.changed(before.id).catch(() => []) : [], made = this.store.tasks({ topic, since: 0 }).filter(k => k.how === "done" && !isRun(k)).slice(-12), told = this.store.chat(topic, { n: 60 }).filter(m => m.kind === "report" || m.kind === "settled" || m.kind === "note").slice(-12);
    const beside = this.crew.parts(topic).map(a => `“${a.subject}”`).join(", ");
    return [`You take over the topic "${t.title}" (${t.id}). The agent before you has ended.`, beside && `Other agents have a part of it each and go on: ${beside}. They send you what they made, and you land it. tell_agent reaches them.`, t.goal && `Done means: ${t.goal}`, t.status && `Where it stands: ${t.status}`, t.next && `Next: ${t.next}`,
      told.length && `What came before, newest last:\n${told.map(m => `- ${m.kind === "settled" ? `${m.data.rests ? "An agent asked" : "The user was asked"} "${cut(String(m.data.question ?? ""), 200)}" and ${m.data.rests ? "their plan " : ""}answered: ${cut(saidOf(this.store.question(m.card)!) || m.text, 400)}` : cut(m.text, 500)}`).join("\n")}`,
      made.length && `What was finished: ${made.map(k => cut(k.title, 120)).join("; ")}.`,
      this.leftOpen(topic).map(k => `Still open then: ${cut(k.title, 120)}${k.steps.length ? `. Left of it: ${k.steps.filter(x => !x.done).map(x => cut(x.text, 80)).join("; ") || "nothing"}` : ""}${k.now && ` (${cut(k.now, 160)})`}`).join("\n"),
      files.length && `Files the agent before you changed last: ${files.join(", ")}`,
      `Read the topic with your tools before you go on.${before?.transcript ? ` When something is still missing, the whole session of the agent before you is in ${before.transcript}. It is long: search it for what you need, and don't read all of it.` : ""}`, `The user now says:\n${quoted(words)}`, RULES].filter(Boolean).join("\n\n");
  }

  private setLines(a: Extract<Act, { do: "lines" }>, brief: boolean, t: Turn): string {
    const L: string[] = [], theirs: string[] = [];
    const g = gate(a, this.context(a, t));
    if ("refuse" in g) return `Not done: ${g.refuse}.`;
    for (const { topic: id, project, done, goal, ...rest } of a.topics) {
      const old = this.store.topic(id);
      if (!old) continue;
      if (rest.title && old.titledBy === "you") {
        if (rest.title !== old.title) theirs.push(old.title);
        delete rest.title;
        if (!project && !goal && done === undefined && !Object.keys(rest).length) continue;
      }
      // A brief fills in a missing goal and can close a topic. Changing a goal or reopening is the user's.
      const set = { ...rest, ...(goal && !(brief && old.goal) && { goal }), ...(done !== undefined && !(brief && !done) && { closed: done }), ...(project && { project: this.store.project(project).id }) };
      const { goal: aim, ...others } = set, own = isPlan(old) && !!aim && aim !== old.goal && setGoal(this.store, id, aim).ok;
      this.store.setTopic(id, "fetch", own ? others : set);
      if (brief) continue;
      t.did = true;
      t.touched.add(id);
      L.push([set.goal && `Goal: ${set.goal}`, rest.status && `Now: ${rest.status}`, rest.next && `Next: ${rest.next}`, project && `Project: ${project}`].filter(Boolean).join("\n"));
      this.store.say({ who: "fetch", kind: "act", chat: t.chat, text: done ? `Closed ${old.title}` : `Updated ${old.title}`, to: t.said, about: [id], data: { state: "done", do: "lines", detail: L.at(-1) } });
    }
    return theirs.length ? `Done, but these keep their names, as the owner chose them: ${data(fenced(theirs))}\nWhen the owner asks for another name, use rename.` : "Done.";
  }
  private rename(a: Extract<Act, { do: "rename" }>, t: Turn): string {
    const topic = a.topic ? this.store.topic(a.topic) : null, project = a.topic ? null : this.store.findProject(a.project), old = topic?.title ?? project?.name;
    if (old === undefined) return "Not done. There is no topic or project like that.";
    try { this.tidy.rename((topic ?? project)!.id, a.name); } catch (e) { return `Not done. ${(e as Error).message}`; }
    t.did = true;
    if (topic) t.touched.add(topic.id);
    this.store.say({ who: "fetch", kind: "act", chat: t.chat, text: `Renamed ${old}`, to: t.said, about: topic ? [topic.id] : [], data: { state: "done", do: "rename", detail: `New name: ${a.name}` } });
    return "Done.";
  }

  private setFolder(a: Extract<Act, { do: "folder" }>, t: Turn): string {
    const p = this.store.findProject(a.project);
    if (!p) return "Not done. There is no project like that.";
    let folder;
    try { folder = this.belongs.change(p.id, a.how, a.folder, a.move); } catch (e) { return `Not done. ${(e as Error).message}${e instanceof Another ? " When that is what the owner wants, do it with move." : ""}`; }
    t.did = true;
    const text = a.how === "add" ? `${folder} now belongs to ${p.name}` : a.how === "drop" ? `${folder} no longer belongs to ${p.name}` : folder ? `New work for ${p.name} starts in ${folder}` : `New work for ${p.name} has no fixed folder`;
    this.store.say({ who: "fetch", kind: "act", chat: t.chat, text, to: t.said, about: [], data: { state: "done", do: "folder" } });
    return "Done.";
  }

  private lookUp(a: Extract<Act, { do: "look" }>, h: Handles): string {
    const s = this.store, one = (m: Message) => `${clock(m.at)} ${m.who === "you" ? "owner" : m.who === "fetch" ? "you" : "an agent"}${m.about.length ? ` (${m.about.map(t => h.add("K", t)).join(", ")})` : ""}, ${m.kind}: ${fenced(m.kind === "settled" ? { question: m.data.question, owner: answerOf(s.question(m.card)!) } : ends(m.text, 3000))}`;
    if (a.card) {
      const q = s.question(a.card);
      return `<data>\n${q ? fenced({ ...q.asked, settled: q.settled && answerOf(q), whole_message: q.found || undefined }) + "\n" : ""}${s.onCard(a.card).map(one).join("\n")}\n</data>`;
    }
    if (a.words) return `<data>\n${s.search(a.words, a.topic, 20).map(one).join("\n") || "Nothing with these words."}\n</data>`;
    const t = s.topic(a.topic)!, said = this.said.get(t.id);
    return `<data>\n${fenced({ title: t.title, goal: t.goal, status: t.status, next: t.next, folder: t.folder, done: !!t.closed })}\n${s.chat(t.id, { n: 40 }).map(one).join("\n")}${said ? `\nThe last its agent wrote in its own session, ${clock(said.at)}: ${fenced(ends(said.text, 6000))}` : ""}\n</data>`;
  }

  private describe(a: Act): string {
    const title = "topic" in a && a.topic ? this.store.topic(a.topic)?.title ?? "" : "";
    if (a.do === "start") return `Started ${a.title}`;
    const subject = "agent" in a && a.agent ? this.store.agent(a.agent)?.subject : "", part = subject && `, “${subject}”`;
    if (a.do === "tell") return `Told ${title}${part}`;
    if (a.do === "stop") return `Stopped ${title}${part}`;
    if (a.do === "archive") return `Archived ${title}`;
    if (a.do === "second") return `Put another agent on ${title}: ${a.subject}`;
    if (a.do === "split") return `Made “${a.title}” a topic of its own`;
    if (a.do === "answer") return `Answered: ${this.store.question(a.question)?.asked.text ?? ""}`;
    return a.do === "remember" ? "Noted" : "Task";
  }
  /** What the line opens to. */
  private detail(a: Act, words: string): string {
    if (a.do === "start") return [a.goal && `Goal: ${a.goal}`, a.folder && !this.places().some(p => p.path === a.folder) && `Folder: ${shortPath(a.folder, this.home)}`, a.words].filter(Boolean).join("\n");
    if (a.do === "remember") return a.words;
    if (a.do === "split") return a.goal && `Goal: ${a.goal}`;
    const o = a.do === "answer" ? this.store.question(a.question)?.asked.options.find(o => o.label === a.option) : undefined;
    return [o && `${o.label}: ${o.line}`, a.do === "stop" || a.do === "archive" ? "" : ("words" in a && a.words) || words].filter(Boolean).join("\n");
  }
  private pictures(reports: Id[]) { return reports.flatMap(id => this.store.message(id)?.pictures ?? []).slice(0, 6); }

  // ---- the user's own hand ----

  /** An answer given to the question itself. No thinking needed, so it goes straight to the agent who asked. */
  pick(id: Id, o: { label?: string; note?: string; pictures?: string[]; chat?: Id; rev?: number }): void {
    const q = this.store.question(id), done = !!q && o.label === DONE.label && onlyDone(q), words = [done && DONE.line, o.note?.trim()].filter(Boolean).join(" — ");
    if (done) {
      if (o.rev !== undefined && o.rev !== q.asked.rev) throw Error("That question changed meanwhile. Look at it again.");
      o = { ...o, label: "" };
    }
    if (!o.label && !words && !o.pictures?.length) throw Error("Write your answer first.");
    const r = this.store.answer(id, { option: o.label, words, pictures: o.pictures, rev: o.rev, chat: o.chat, wants: asks(words) });
    if (!r.ok) throw Error(r.why === "that question is no longer open" ? "That question is no longer open." : `Your answer wasn't taken: ${r.why}.`);
    this.lastTopic = q!.topic;
    if (q!.agent === OWN) return void this.under(this.starts.look());
    void this.send();
  }
  dismiss(id: Id, chat: Id = "") {
    const plan = parkedOn(this.store, id);
    if (plan && !this.store.question(id)?.settled) leaveParked(this.store, plan);
    const r = this.store.closeQuestion(id, chat);
    if (!r.ok) throw Error(`That question couldn't be closed: ${r.why}.`);
    if (this.store.question(id)!.agent === OWN) void this.under(this.starts.look());
  }

  /** A yes or no to an act that was held. A yes runs exactly what was shown. */
  confirm(id: Id, yes: boolean): Promise<void> {
    const m = this.holds().find(m => m.id === id);
    if (!m) return Promise.reject(Error("That was settled already."));
    return this.under(this.settleHeld(m, yes).then(() => {}));
  }
  private async settleHeld(m: Message, yes: boolean, more: string[] = [], touched = new Set<Id>()): Promise<{ ok: boolean; note: string }> {
    if (!yes) { this.store.amend(m.id, { state: "declined", act: undefined }); return { ok: true, note: "It is dropped." }; }
    const a = m.data.act as Act, words = String(m.data.words ?? "");
    // The world may have moved since it was asked; the yes answers the question, not that.
    const c = { ...this.context(a, { chat: "", table: a.do === "answer" ? a.question : "", starts: 0 }), mine: () => true, known: true }, g = gate(doubted(a) ? { ...a, doubt: { first: "none", ask: "" } } : a, c);
    this.store.amend(m.id, { state: "agreed", act: undefined });
    // Done now and not when it was asked, so it stands at the end of the chat.
    const line = (state: ActState, why?: string) => this.store.say({ who: "fetch", kind: "act", chat: m.chat, text: m.text, to: m.to, about: m.about, data: { state, do: a.do, detail: m.data.detail, late: true, ...(why && { why }) } });
    for (const id of m.about) touched.add(id);
    if ("refuse" in g) { line("failed", g.refuse); return { ok: false, note: g.refuse }; }
    let own = false;
    const r = await this.perform(a, { chat: m.chat, said: m.to, words, pictures: [...new Set([...m.pictures, ...more])], touched }, () => { own = true; return line("doing"); });
    if (!r.ok && !own) line("failed", r.note);
    return r;
  }

  /** Stops what a start began, from its line in the conversation. No yes is needed: this is the user's own click. */
  stop(id: Id): Promise<void> {
    return this.under((async () => {
      const m = this.store.message(id), topic = m?.data.undo as Id | undefined;
      if (m?.kind === "act" && m.data.state === "done" && m.data.part) return this.crew.undo(m);
      if (m?.kind === "act" && m.data.answered) { const r = undo(this.store, m); if (!r.ok) throw Error(`That couldn't be taken back: ${r.why}.`); return void this.send(); }
      // A piece that went to an agent with other work as well: that goes on.
      if (m?.kind === "act" && m.data.state === "done" && m.data.gave) {
        const p = point(this.store, m.data.gave as Id);
        if (!p?.topic || p.line !== m.id || p.over) throw Error("There is nothing to stop there.");
        this.store.db.change(() => { this.store.send({ topic: p.topic, agent: this.lead(p.topic)?.id, text: `The user stopped “${p.text}”, the piece of their plan you were given. Don't go on with it. Leave what you made of it as it is, unfinished, and say in one sentence where it stands. Your other work goes on.` }); this.store.amend(id, { state: "stopped" }); });
        return void this.send();
      }
      if (m?.kind !== "act" || m.data.state !== "done" || !topic) throw Error("There is nothing to stop there.");
      const on = this.live(topic).filter(l => l.state !== "asleep");
      if (!on.length) throw Error("Its agent isn't running.");
      for (const l of on) { const r = await this.agents.stop(l.id); if (!r.ok) throw Error(r.why); }
      this.store.amend(id, { state: "stopped", undo: undefined });
    })());
  }
  /** Stops what the assistant is writing. */
  hush(chat: Id) {
    const t = this.turns.get(chat);
    if (t) t.off = true;
    if (!chat && this.briefing) this.briefing.off = true;
    this.chats.stop(chat);
  }
  /** `far`: the user is at another computer. */
  async go(agent: Id, far = false): Promise<void> { const r = await this.agents.go(agent, far); if (!r.ok) throw Error(r.why); }

  // ---- words on their way ----

  send() { return this.under(this.agents.deliver().catch(() => {}).then(() => this.follow())); }
  /** Brings the acts in line with what became of the words they sent. */
  private follow() {
    // An answer has no line of its own until it can't be delivered.
    for (const d of this.store.lost(this.began)) this.store.say({ who: "fetch", kind: "act", chat: this.store.message(d.message)?.chat, text: `Told ${this.store.topic(d.topic)?.title ?? ""}`, about: [d.topic], to: d.message, data: { state: "doing", do: "tell", detail: d.text, delivery: d.id, carries: d.id } });
    for (const m of this.store.underWay()) {
      const d = this.store.delivery(String(m.data.delivery));
      if (!d || d.state === "waiting") continue;
      // Words that may have arrived are not said twice, and those for an agent the user didn't let start are not to start one.
      const over = d.why === REFUSED || /may have arrived/.test(d.why);
      const meant = this.store.agent(d.agent), first = meant?.subject ? this.lead(d.topic) : null;
      // The one with that part can't be had any more, so the first agent of the topic has it.
      if (d.state === "failed" && !over && !this.agents.trouble() && first && first.id !== d.agent) {
        this.store.amend(m.id, { delivery: this.store.send({ topic: d.topic, agent: first.id, text: `${d.text}\n\n(This was for the agent on “${meant!.subject}”, which can't be reached any more. That part is yours now.)`, message: d.message, wants: d.wants, pictures: d.pictures }), why: "its agent is gone, so the first one has it" });
        void this.send();
      } else if (d.state === "failed" && !over && !this.agents.trouble() && !this.live(d.topic).some(l => !this.store.agent(l.id)?.subject)) { this.store.amend(m.id, { delivery: undefined }); void this.under(this.staff(d.topic, d.text, d.pictures, m, "its agent had ended, so a new one picks it up")); }
      else this.store.amend(m.id, d.state === "failed" ? { state: "failed", why: d.why } : { state: "done", ...(d.why && { why: d.why }) });
    }
  }

  // ---- what agents wrote and did not file ----

  /** Reads what stopped agents last wrote, and lets the reader find questions nobody filed. */
  private async look(): Promise<void> {
    if (this.looking) { this.lookAgain = true; return; }
    this.looking = true;
    try {
      do {
        this.lookAgain = false;
        for (const l of this.agents.now()) {
          if (l.state === "working") {
            this.goesOn(l.id);
            if (this.store.retired(l.id)) this.store.recall([l.id]);
            // Somebody took it up again in its own tab.
            const done = this.store.topic(l.topic)?.closed;
            if (done && l.since > done) this.store.setTopic(l.topic, "fetch", { closed: false });
            continue;
          }
          const w = await this.agents.lastWords(l.id).catch(() => null);
          if (this.ended.signal.aborted) return;
          const a = this.store.agent(l.id), key = a?.subject ? l.id : l.topic, old = this.said.get(key);
          // A copy's session begins with what the first one said.
          if (a?.subject && w && w.at < (this.store.message(a.began)?.at ?? a.joined)) continue;
          if (w?.text.trim() && (!old || w.at >= old.at || old.topic !== l.topic)) this.said.set(key, { ...w, agent: l.id, topic: l.topic });
        }
        this.talk.look();
        await this.sortNew();
      } while (this.lookAgain && !this.ended.signal.aborted);
    } finally { this.looking = false; }
  }
  /** The talk went on, in its own session or in a direct talk, so what was found there no longer stands. */
  goesOn(agent: Id) { for (const q of this.store.open()) if (q.found && q.agent === agent) this.store.withdraw(q.id, agent); }
  /** The same in a planning thread, whichever planner had asked: a fresh one takes over now and then. `about` says which of the questions it settles. */
  threadGoesOn(plan: Id, about = (_: Question) => true) { if (isPlan(this.store.topic(plan))) for (const q of this.store.open()) if (q.found && q.topic === plan && about(q)) this.store.withdraw(q.id, q.agent); }

  /** Whether a planner asks this while the user reads along. It gets its choices under it, and the user is not called for it. */
  private askedHere(w: { text: string; at: number; topic: Id }) { return w.text.includes("?") && isPlan(this.store.topic(w.topic)) && this.talk.read(w.topic, w.text, w.at); }
  /** The questions the user read where they were written. */
  readHere() { return this.store.kept<Record<Id, number>>("readHere", {}); }

  private soon?: ReturnType<typeof setTimeout>;
  private async sortNew() {
    if (!this.o.sort || this.sorting) return;
    this.sorting = true;
    try {
      const s = this.store, read = s.kept<Record<Id, string>>("read", {});
      const due = [...this.said].filter(([, w]) => {
        const topic = w.topic, mark = Bun.hash(w.text).toString(36), age = this.now() - w.at, t = s.topic(topic);
        return t && !t.closed && age > (this.askedHere(w) ? READ_MS : STOOD_MS) && age < RECENT_MS && read[w.agent] !== mark && (this.missed.get(mark) ?? 0) < 3 && this.live(topic).every(l => l.id !== w.agent || l.state !== "working");
      });
      // Nothing else may bring Fetch back here that soon.
      const next = Math.min(...[...this.said.values()].filter(w => this.now() - w.at <= READ_MS && this.askedHere(w)).map(w => READ_MS - (this.now() - w.at)));
      if (next < Infinity) { clearTimeout(this.soon); this.soon = setTimeout(() => { void this.look(); }, next + 50); }
      for (const [key, w] of due.slice(0, 6)) {
        if (this.ended.signal.aborted) return;
        const topic = w.topic, me = s.agent(w.agent);
        const here = this.askedHere(w);
        if ((!here && this.talk.read(topic, w.text, w.at)) || (isPlan(s.topic(topic)) && nothingSaid(w.text))) { this.wasRead(w.agent, w.text); this.goesOn(w.agent); continue; }
        const mark = Bun.hash(w.text).toString(36), lately = s.chat(topic, { n: 40 });
        try {
          const r = await this.o.sort({ title: [s.topic(topic)!.title, me?.subject].filter(Boolean).join(": "), text: w.text, filed: s.open().filter(q => q.topic === topic).map(q => q.asked.text), reported: lately.filter(m => m.kind === "report").slice(-6).map(m => m.text),
            answered: s.settled({ topic, since: w.at }).map(q => `${q.asked.text} — ${answerOf(q)}`) }, this.ended.signal);
          if (this.said.get(key)?.text !== w.text || this.live(topic).some(l => l.id === w.agent && l.state === "working")) continue;
          s.keep("read", { ...s.kept("read", {}), [w.agent]: mark });
          this.goesOn(w.agent);
          // The user may have answered while it was sorted: in the talk, or with the button for what it asks to start.
          if (r.kind === "question" && (this.talk.answered(topic, w.at) || (isPlan(s.topic(topic)) && asksForGo({ text: r.ask, options: r.options }) && points(s, topic).some(p => p.go > w.at)))) continue;
          if (r.kind === "question") this.threadGoesOn(topic);
          if (r.kind === "question") s.db.change(() => {
            const q = ask(s, w.agent, { kind: "direction", text: r.ask, options: r.options, pick: r.pick, found: w.text });
            if (here && q.ok) this.keepOpen("readHere", { ...this.readHere(), [q.id]: w.at });
          });
          // What a planner has to tell while nobody reads the talk, it reports. The rest is there when they come back.
          else if (r.kind === "news" && !isPlan(s.topic(topic))) report(s, w.agent, { text: w.text }, w.at); // as old as it is, also when it is read late
          if (r.left && w.ended && !me?.over && !isPlan(s.topic(topic))) this.wakes.left(w.agent, w.at, r.left);
        } catch { this.missed.set(mark, (this.missed.get(mark) ?? 0) + 1); }
      }
    } finally { this.sorting = false; }
  }

  // ---- the brief ----

  /** What agents brought since the last brief. What the user has read is no news. */
  news(): Message[] {
    const told = this.store.kept<{ seq: number; owed?: Id[] }>("told", { seq: 0 });
    return [...(told.owed ?? []).flatMap(id => this.store.message(id) ?? []), ...this.store.after(told.seq, 1e6).filter(m => m.kind === "report")].filter(m => !m.data.read);
  }

  /** The user sat down, or asked. Quiet when nothing is new and nobody asked. It has its turn in the main chat like any message, and gives way to one. */
  sitDown(asked = false): Promise<void> {
    if (this.briefing) return this.briefing.done;
    const told = this.store.kept("told", { seq: 0, at: 0 });
    if (this.trouble() || !(asked || (this.now() - told.at > (this.o.briefEveryMs ?? 20 * 60_000) && this.news().length))) return Promise.resolve();
    const b = this.briefing = { done: Promise.resolve(), off: false };
    b.done = (this.lines.get("") ?? Promise.resolve()).then(() => (b.off ? undefined : this.brief(b, told.at))).catch(() => {}).finally(() => { this.briefing = null; this.doing.delete(""); this.changed("doing"); });
    this.lines.set("", b.done);
    return b.done;
  }
  private briefGivesWay() {
    if (!this.briefing || this.briefing.off) return;
    this.briefing.off = true;
    // While it waits for its turn, what is under way is somebody else's.
    if (!this.turns.has("")) this.chats.stop("");
  }
  private async brief(b: { off: boolean }, last: number): Promise<void> {
    const seq = this.store.after(0, 1e9).at(-1)?.seq ?? 0, news = this.news(), now = news.slice(0, NEWS), rest = news.slice(NEWS);
    const t: Turn = { chat: "", said: "", words: "", pictures: [], table: "", starts: 0, touched: new Set(), brief: true, forms: new Map() };
    // Some of it the session has read already, and some is too old for the picture it began with.
    const prompt = (h: Handles) => {
      const unread = now.filter(m => !h.has("R", m.id)).map(m => line(m, this.store, h, "", 700));
      return `It is ${clock(this.now())}.\n${BRIEF(last ? clock(last) : "", now.length ? `New since the last brief: ${now.map(m => h.add("R", m.id)).join(", ")}.\n${unread.length ? data(unread.join("\n")) + "\n" : ""}` : "")}`;
    };
    this.show("", "catching up");
    try {
      const r = await this.chats.turn("", prompt, (n, i, h) => (b.off ? Promise.resolve("Not done. The owner stopped this.") : this.call(t, n, i, h)), d => { if ("words" in d) this.show("", "catching up", d.words); });
      if (r.stopped || !r.text) return;
      this.store.keep("told", { seq, at: this.now(), ...(rest.length && { owed: rest.map(m => m.id) }) });
      this.store.say({ who: "fetch", kind: "brief", text: r.text, about: r.about, pictures: this.pictures(r.show) });
    } catch (e) { this.store.say({ who: "fetch", kind: "said", text: `I couldn't put the brief together. (${(e as Error).message})`, data: { failed: true } }); }
  }

  // ---- folders ----

  /** Looks for folders again. A look that takes long is not waited for, and counts next time. */
  private async lookAround() {
    this.scan ??= foldersUnder(this.home).then(all => {
      const dir = join(this.o.dir, "folders"), file = join(dir, "all.txt");
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(file, all.map(p => p + "\n").join(""), { mode: 0o600 });
      this.folders = { file, all };
    }).catch(() => {}).finally(() => { this.scan = null; });
    let timer!: ReturnType<typeof setTimeout>;
    await Promise.race([this.scan, new Promise(r => { timer = setTimeout(r, this.folders ? 300 : 3000); })]);
    clearTimeout(timer);
  }
}

const data = (s: string) => `<data>\n${s}\n</data>`;
/** Whether words want an answer. */
const asks = (words: string) => words.replace(/https?:\/\/\S+/g, "").includes("?");
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const quoted = (s: string) => s.split("\n").map(l => "> " + l).join("\n");

/** What reaches an agent. The user's words arrive as typed; when the assistant wrote its own, both are sent and told apart. */
export function passOn(written: string, typed: string): string {
  if (!written.trim() || squash(written) === squash(typed)) return typed;
  if (!typed.trim()) return `${written.trim()}\n\n(The user's assistant wrote the above. The user sent only the picture.)`;
  return `${written.trim()}\n\n(The user's assistant wrote the above. The user's own words were:)\n${quoted(typed)}`;
}

const RULES = `The user does not follow this session. Settle what you can yourself. Bring them only what they alone can decide, each as its own question with your recommendation, and show results as pictures wherever they can be seen. Ask before anything that spends money, is public, or cannot be undone. Keep your work as a task with its steps, so they can see how far it is. Report once when the work is done or stuck.`;

/** The first message of a new topic's agent. */
export function startBrief(a: { title: string; goal: string; words: string }, typed: string, offer?: { title: string; doc: string; brief: string }): string {
  return [
    `This is a new topic, "${a.title}". The user asked their assistant for it, and it is yours to carry through.`,
    a.goal && `Done means: ${a.goal}`,
    typed.trim() ? `The user's own words:\n${quoted(typed)}` : "The user sent only the picture named at the end.",
    a.words && `From the assistant:\n${a.words}`,
    offer && ["Another agent prepared this work.", offer.doc && `Read this first: ${offer.doc}`, offer.brief && `It says: ${offer.brief}`].filter(Boolean).join(" "),
    RULES,
  ].filter(Boolean).join("\n\n");
}
