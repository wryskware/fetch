// A whole Fetch with nothing real behind it: the real store in a temporary folder, agents that only write down what they are given, and a
// script in the model's place that calls the real tools. HOME and every state folder point into the temporary folder until `cleanUp`.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Wrote } from "../agents/line";
import type { Agents, Arrival, Live, Start } from "../agents/types";
import type { ClaudeOptions, Doing, Turned } from "../assistant/claude";
import { Fetch, type FetchOptions } from "../fetch";
import type { Config } from "../settings";
import { Store } from "../store/store";
import type { Delivery, Done, Id, Message, Part, Question } from "../store/types";

export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const undo: (() => unknown)[] = [];
/** For `afterEach`. */
export async function cleanUp() { while (undo.length) await undo.pop()!(); }

const VARS = ["HOME", "XDG_STATE_HOME", "XDG_CONFIG_HOME", "WHISTLE_STATE", "FETCH_STATE", "FETCH_CONFIG", "CLAUDE_CONFIG_DIR", "CORGI_PANE"];
/** A temporary home that the whole process takes for its own. */
export function tempHome(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fetch-test-"))), home = join(root, "home"), old = VARS.map(k => [k, process.env[k]] as const);
  undo.push(() => { for (const [k, v] of old) if (v === undefined) delete process.env[k]; else process.env[k] = v; rmSync(root, { recursive: true, force: true }); });
  for (const k of VARS) delete process.env[k];
  Object.assign(process.env, { HOME: home, XDG_STATE_HOME: join(root, "state"), XDG_CONFIG_HOME: join(root, "config"), WHISTLE_STATE: join(root, "whistle"), FETCH_STATE: join(root, "fetch"), FETCH_CONFIG: join(root, "config.json") });
  mkdirSync(home);
  return home;
}

export function deferred<T = void>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
/** Waits for something to become so, a second at most. */
export async function until(what: string, so: () => unknown) {
  for (const end = performance.now() + 1000; !so();) { if (performance.now() > end) throw Error(`after a second still not: ${what}`); await Bun.sleep(1); }
}

/** Agents that keep what they are given. Words reach whoever lives; with nobody there the delivery fails, as it does once a session can't be picked up. */
export class FakeAgents implements Agents {
  live: Live[] = [];
  sent: { to: Id; text: string; pictures: string[]; wants: boolean }[] = [];
  started: Start[] = [];
  stopped: Id[] = [];
  words: Record<Id, { text: string; at: number; ended?: boolean }> = {};
  /** While true, words wait in the store. */
  held = false;
  onStart: (s: Start) => Promise<Done<{ note: string }>> = async () => ({ ok: true, note: "" });
  /** Why these words can't be handed over, "" when they can. */
  refuse: (d: Delivery) => string = () => "";
  private heard = new Set<() => void>();
  constructor(readonly store: Store, readonly clock: { now: number }) {}

  add(session: string, topic: Id, state: Live["state"] = "idle", part?: Part): Id {
    const a = this.store.seen({ provider: "claude", session, topic, name: session, folder: this.store.topic(topic)!.folder, tools: "fetch", ...part });
    this.live = [...this.live, { id: a.id, topic, state, line: "", mark: "", name: session, provider: "claude", folder: a.folder, since: this.clock.now }];
    return a.id;
  }
  set(id: Id, state: Live["state"] | "gone") {
    this.live = state === "gone" ? this.live.filter(l => l.id !== id) : this.live.map(l => (l.id === id ? { ...l, state, since: this.clock.now } : l));
    for (const f of this.heard) f();
  }
  now() { return this.live; }
  trouble() { return ""; }
  watch(f: () => void) { this.heard.add(f); return () => { this.heard.delete(f); }; }
  /** Those with a line, whom the user talks to, and what one of them writes over its line. */
  readonly lines = new Set<Id>();
  talks: Id[] = [];
  private hearers = new Set<(agent: Id, w: Wrote) => void>();
  writes(agent: Id, w: Wrote) { for (const f of this.hearers) f(agent, w); }
  listen() {}
  talk(on: ReadonlySet<Id>) { this.talks = [...on]; }
  lined(agent: Id) { return this.lines.has(agent); }
  hears(f: (agent: Id, w: Wrote) => void) { this.hearers.add(f); return () => { this.hearers.delete(f); }; }
  async deliver() {
    if (this.held) return;
    for (const d of this.store.waiting()) {
      // As the real ones do: words for a topic whose agent is on its way wait for it.
      if (this.starting(d.topic) && !this.live.some(l => l.topic === d.topic)) continue;
      const to = this.live.find(l => l.id === d.agent) ?? this.live.find(l => l.topic === d.topic), why = to ? this.refuse(d) : "its session has ended, and its transcript is no longer there to pick it up from";
      if (!to || why) { this.store.mark(d.id, "failed", why); continue; }
      this.sent.push({ to: to.id, text: d.text, pictures: d.pictures, wants: d.wants });
      this.store.mark(d.id, "sent", "", to.id);
    }
  }
  async start(s: Start) {
    this.started.push(s);
    if (!s.part) this.coming.add(s.topic);
    const r = await this.onStart(s).finally(() => this.coming.delete(s.topic));
    if (r.ok) this.add(`new-${this.started.length}`, s.topic, "working", s.part);
    return r;
  }
  async stop(id: Id): Promise<Done> { this.stopped.push(id); this.set(id, "asleep"); return { ok: true }; }
  /** Those another one can be a copy of, and what each changed lately. */
  known = new Set<Id>();
  wrote: Record<Id, string[]> = {};
  /** Topics whose first agent is on its way: from the start on, until `onStart` is over. */
  coming = new Set<Id>();
  starting(topic: Id) { return this.coming.has(topic) || this.store.launches().some(l => l.topic === topic && !l.subject && l.told !== "left"); }
  /** What each tab shows whose agent hasn't come up, by its pane. */
  tabsNow: Record<number, Pick<Arrival, "state"> & Partial<Pick<Arrival, "asks" | "shows">>> = {};
  /** The user's answers that reached a tab, and why the next can't. */
  trusted: { pane: number; path: string; yes: boolean }[] = [];
  anew: number[] = [];
  cant = "";
  /** A tab that was opened for a new agent on a topic, which has not come up in it. */
  opens(pane: number, topic: Id, now: FakeAgents["tabsNow"][number], line: Id = "", part?: Part) {
    this.store.launched(pane, topic, part, { pid: process.pid, what: JSON.stringify({ topic, folder: this.store.topic(topic)!.folder, prompt: "Begin.", ...(line && { line }) }) });
    this.tabsNow[pane] = now;
  }
  /** Its agent comes up in that tab. */
  up(pane: number, session: string): Id {
    const a = this.store.seen({ provider: "claude", session, pane, name: session, tools: "fetch" });
    delete this.tabsNow[pane];
    this.live = [...this.live, { id: a.id, topic: a.topic, state: "working", line: "", mark: "", name: session, provider: "claude", folder: a.folder, since: this.clock.now }];
    for (const f of this.heard) f();
    return a.id;
  }
  async arrivals(): Promise<Done<{ all: Arrival[] }>> {
    return { ok: true, all: this.store.launches().map(l => ({ ...l, asks: "", shows: "", line: JSON.parse(l.what).line ?? "", ...(this.tabsNow[l.pane] ?? { state: "gone" as const }) })) };
  }
  async trust(pane: number, path: string, yes: boolean): Promise<Done> {
    if (this.cant) return { ok: false, why: this.cant };
    // As the real ones do: a yes is only for what the tab asks now.
    if (yes && this.tabsNow[pane]?.asks !== path) return { ok: false, why: "its tab no longer asks that" };
    this.trusted.push({ pane, path, yes });
    if (yes) this.tabsNow[pane] = { state: "coming" }; else { delete this.tabsNow[pane]; this.store.unlaunch(pane); }
    return { ok: true };
  }
  async startAgain(pane: number): Promise<Done> {
    if (this.cant) return { ok: false, why: this.cant };
    this.anew.push(pane);
    delete this.tabsNow[pane];
    this.store.unlaunch(pane);
    return { ok: true };
  }
  copies(id: Id) { return this.known.has(id); }
  async changed(id: Id) { return this.wrote[id] ?? []; }
  /** How much each session holds, in tokens. */
  size: Record<Id, number> = {};
  async tokens(id: Id) { return this.size[id] ?? 0; }
  /** What was restarted, and what each is waited for when it isn't cut off. */
  restarted: Id[] = [];
  holds: Record<Id, string> = {};
  async restart(id: Id, now: boolean): Promise<Done<{ waits: string }>> {
    const l = this.live.find(l => l.id === id), waits = now ? "" : this.holds[id] || (l?.state === "working" ? "its agent is working" : "");
    if (!l) return { ok: false, why: "its session has ended" };
    if (!waits) { this.restarted.push(id); this.set(id, "idle"); }
    return { ok: true, waits };
  }
  /** What is at rest but has something of its own in the background. */
  own = new Set<Id>();
  async stands(id: Id) {
    const l = this.live.find(l => l.id === id);
    return { ok: true as const, how: !l ? "gone" as const : l.state === "working" || l.state === "needs" ? "busy" as const : this.own.has(id) ? "own" as const : "free" as const };
  }
  /** What was closed, and why something can't be. */
  shutdown: (Id | number)[] = [];
  stuck: Record<Id, string> = {};
  shells: { pane: number; folder: string }[] = [];
  async tabs() { return { ok: true as const, shells: this.shells, agents: this.live.map(l => ({ id: l.id, topic: l.topic, why: this.stuck[l.id] ?? (l.state === "working" ? "its agent is working" : "") })) }; }
  async shut(what: { agents: Id[]; shells: number[] }) {
    const stay = what.agents.filter(id => this.stuck[id]).map(agent => ({ agent, why: this.stuck[agent]! })), gone = what.agents.filter(id => !this.stuck[id] && this.live.some(l => l.id === id));
    this.shutdown.push(...gone, ...what.shells);
    for (const id of gone) this.set(id, "gone");
    return { gone: gone.length + what.shells.length, stay };
  }
  async go(): Promise<Done> { return { ok: true }; }
  async lastWords(id: Id) { return this.words[id] ?? null; }
  workspaces() { return []; }
  close() {}
  /** Everything that ever went out. */
  out() { return { sent: this.sent.length, started: this.started.length, stopped: this.stopped.length }; }
}

/** One turn as the model plays it. */
export interface Play {
  /** What this message told the session. */
  prompt: string;
  /** The session's short name for the thing whose line holds these words. */
  name(letter: string, words: string): string;
  call(tool: string, input: Record<string, unknown>): Promise<string>;
  /** Writes on. What is written so far is what a stop leaves. */
  write(words: string): void;
  /** The program dies here, as after a crash. */
  die(why: string): never;
}
/** What a turn returns is added to what it wrote. */
export type Script = (p: Play) => string | void | Promise<string | void>;

/** The model's place, for all sessions together. Like the real one a session takes one message at a time, and a stop outside a turn does nothing. */
export class Model {
  /** Turns to come, in any chat; with none left it answers something plain. */
  next: Script[] = [];
  /** Every session's program that was opened, and what each was told. */
  opened: { o: ClaudeOptions; prompts: string[]; closed: boolean }[] = [];
  turns = 0;
  clashes = 0;
  size = 1000;
  host!: Fetch["chats"]["host"];
  get prompts() { return this.opened.flatMap(s => s.prompts); }

  open = (o: ClaudeOptions) => {
    const model = this, own = { o, prompts: [] as string[], closed: false };
    model.opened.push(own);
    let cut: (() => void) | null = null;
    return {
      ended: false,
      get busy() { return !!cut; },
      stop() { cut?.(); },
      async close() { own.closed = true; this.ended = true; },
      async say(prompt: string, on: (d: Doing) => void = () => {}): Promise<Turned> {
        if (cut) { model.clashes++; throw Error("a turn is under way"); }
        own.prompts.push(prompt);
        model.turns++;
        let text = "", over = false;
        const done = (stopped: boolean): Turned => ({ text, stopped, size: model.size, cost: 0, spent: 0, ms: 0, cached: 0, fresh: 0 });
        const stopped = new Promise<Turned>(r => { cut = () => { over = true; r(done(true)); }; });
        const write = (w: string) => { if (over) return; text += w; on({ words: text }); };
        const play: Play = {
          prompt, write,
          name(letter, words) {
            const lines = own.prompts.flatMap(p => p.split("\n")).reverse();
            for (const l of lines) if (l.includes(words)) { const m = new RegExp(`^(${letter}\\d+): |(?:screen|yes): (${letter}\\d+)\\b| (${letter}\\d+), reported`).exec(l); if (m) return (m[1] ?? m[2] ?? m[3])!; }
            throw Error(`the session knows no ${letter} with "${words}"`);
          },
          call: async (tool, input) => (await model.host(o.tools.key)!(tool, input)),
          die: why => { this.ended = true; throw Error(why); },
        };
        try { return await Promise.race([(async () => { const more = await (model.next.shift() ?? (() => "about: none\nAll right."))(play); if (more) write(more); return done(false); })(), stopped]); }
        finally { cut = null; }
      },
    };
  };
}

export interface RigOptions { sort?: FetchOptions["sort"]; earlier?: FetchOptions["earlier"]; finished?: FetchOptions["finished"]; briefEveryMs?: number }
export function rig(o: RigOptions = {}) {
  const home = tempHome(), root = join(home, ".."), folder = (path: string) => { const p = join(home, path); mkdirSync(p, { recursive: true }); return p; };
  const clock = { now: Date.UTC(2030, 0, 1, 12) }, store = new Store(join(root, "fetch.db"), () => clock.now), agents = new FakeAgents(store, clock), model = new Model();
  undo.push(() => store.close());
  const config: Config = { assistant: { model: "claude-test-one", effort: "low" }, agents: [{ name: "Usual", agent: "claude", model: "claude-test-two", effort: "low", for: "" }], default: "Usual", folders: {}, summary: null, relay: "", copies: { folder: "", days: 0 }, adobeFonts: "", address: "", updatesFrom: "", archiveDays: 3 };
  const isFolder = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
  const make = () => {
    const f = new Fetch({ store, agents, dir: join(root, "fetch"), settings: () => config, chats: { tools: () => "http://nowhere.invalid/", open: model.open, env: {} }, sort: o.sort, earlier: o.earlier, finished: o.finished, readable: l => l.filter(isFolder), clock: () => clock.now, briefEveryMs: o.briefEveryMs ?? 1, home });
    model.host = key => f.chats.host(key);
    // Its look for folders goes on after the close, and would write into the folder that is being removed.
    undo.push(async () => { await f.close(); await f["scan"]; });
    return f;
  };
  const r = {
    home, folder, clock, store, agents, model, config, f: make(),
    /** The program closed and opened again on the same database, and started. */
    async restart() { await r.f.close(); r.f = make(); r.f.start(); return r.f; },
    /** A topic with a folder of its own and an agent at rest on it. */
    topic(title: string, agent = true) {
      const slug = title.toLowerCase().replace(/\W+/g, "-"), t = store.makeTopic({ title, titledBy: "you", folder: folder(`work/${slug}`) }).id;
      return { id: t, agent: agent ? agents.add(slug, t) : "" };
    },
    ask(agent: Id, q: Partial<Parameters<Store["ask"]>[1]> = {}): Id {
      const a = store.ask(agent, { kind: "direction", text: "Left or right?", options: [{ label: "A", line: "the left one" }, { label: "B", line: "the right one" }], ...q });
      if (!a.ok) throw Error(a.why);
      return a.id;
    },
    report(agent: Id, text: string, more: Partial<Parameters<Store["report"]>[1]> = {}): Id { const a = store.report(agent, { text, ...more }); if (!a.ok) throw Error(a.why); return a.id; },
    log: () => store.after(0, 1e6),
    acts: (state?: string): Message[] => r.log().filter(m => m.kind === "act" && (!state || m.data.state === state)),
    /** What Fetch said to the user. */
    replies: (chat = ""): Message[] => r.log().filter(m => m.who === "fetch" && m.kind === "said" && m.chat === chat),
    question: (id: Id): Question => store.question(id)!,
  };
  return r;
}
export type Rig = ReturnType<typeof rig>;
