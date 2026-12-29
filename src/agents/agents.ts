//! The agents that run in Corgi, for the rest of Fetch: see `types.ts` for what each call promises.
import { dirname, resolve } from "node:path";
import type { Config } from "../settings";
import { lineOf, runs, type Store } from "../store/store";
import type { Done, Id, Launched } from "../store/types";
import { phrase } from "../words";
import { Claims } from "./claim";
import { allSeats, corgiFollower, corgiRunner, idleShells, listing, onScreen, seats, troubleOf, type Clock, type Corgi, type Env, type Follow, type Listing, type Seat } from "./corgi";
import { Post } from "./deliver";
import { Desktop, hyprctl, type Hyprctl } from "./desktop";
import { lineIn, Lines, type Wrote } from "./line";
import { modelArgs, Opener, type Launch } from "./open";
import { shows, trustPrompt } from "./prompt";
import { Sight } from "./sight";
import { Transcripts } from "./transcript";
import type { Agents, Arrival, Live, Start, Tabs } from "./types";

export interface CorgiAgentsOptions {
  store: Store;
  settings: () => Pick<Config, "agents">;
  /** The pane Fetch itself runs in. */
  ownPane?: number | null;
  /** Fetch's folder. Sessions that work in it are its own model calls. By default the one the database is in. */
  state?: string;
  /** What a new tab runs as `fetch launch FILE`. */
  fetchBin?: string;
  corgi?: Corgi;
  follow?: Follow;
  hyprctl?: Hyprctl;
  parentOf?: (pid: number) => number;
  clock?: Clock;
  env?: Env;
  log?(line: string): void;
}

/** How long words that were sent may take to show as a turn. */
const WORDS_TAKE = 5000;
const no = (why: string) => ({ ok: false, why }) as const;
const launchOf = (l: Launched): Partial<Launch> & { folder: string } => { try { return { folder: "", ...JSON.parse(l.what) }; } catch { return { folder: "" }; } };

export class CorgiAgents implements Agents {
  private readonly store: Store;
  private readonly corgi: Corgi;
  private readonly env: Env;
  private readonly claims: Claims;
  private readonly sight: Sight;
  private readonly post: Post;
  private readonly opener: Opener;
  private readonly desktop: Desktop;
  private readonly transcripts: Transcripts;
  private readonly skip: (pane: number, folder: string) => boolean;
  private readonly lines: Lines;
  private readonly listeners = new Set<(agent: Id, w: Wrote) => void>();
  private readonly watchers = new Set<() => void>();

  /** Begins to look at once, until `close`. */
  constructor(private readonly o: CorgiAgentsOptions) {
    const { store } = o, env = this.env = o.env ?? process.env, corgi = this.corgi = o.corgi ?? corgiRunner(env);
    const clock = o.clock ?? { now: store.clock, after: (ms, f) => { const t = setTimeout(f, ms); return () => clearTimeout(t); } };
    if (!o.state && store.db.path === ":memory:") throw Error("a store in memory needs a state folder beside it");
    const state = resolve(o.state ?? dirname(store.db.path));
    this.store = store;
    this.skip = (pane, folder) => pane === o.ownPane || folder === state || folder.startsWith(state + "/");
    this.claims = new Claims(store);
    this.transcripts = new Transcripts(env);
    this.desktop = new Desktop(o.hyprctl ?? hyprctl, env, o.parentOf);
    this.opener = new Opener({ corgi, clock, env, state, fetchBin: o.fetchBin ?? resolve(import.meta.dir, "../../fetch"), transcripts: this.transcripts });
    this.lines = new Lines({ store, path: lineIn(state), wrote: (agent, w) => { for (const f of this.listeners) f(agent, w); }, log: o.log,
      // Words may have waited for just this session.
      changed: () => { if (store.waiting().length) void this.post.deliver().catch(() => {}); for (const f of this.watchers) f(); } });
    this.post = new Post({ store, corgi, clock, opener: this.opener, claims: this.claims, phrase, skip: this.skip, lines: this.lines });
    this.sight = new Sight({ store, corgi, follow: o.follow ?? corgiFollower(env), clock, skip: this.skip });
  }

  now(): readonly Live[] { return this.sight.now; }
  trouble(): string { return this.sight.trouble; }
  watch(changed: () => void) {
    const off = this.sight.watch(changed), own = () => changed();
    this.watchers.add(own);
    return () => { off(); this.watchers.delete(own); };
  }
  workspaces() { return (this.sight.list?.workspaces ?? []).filter(w => !w.archived).map(w => ({ id: w.id, name: w.name, folder: w.cwd })); }
  deliver() { return this.post.deliver(); }

  /** `note` is something the user has to know or do for it to begin. */
  async start(s: Start): Promise<Done<{ note: string }>> {
    const from = s.copy ? this.store.agent(s.copy) : null, runner = this.o.settings().agents.find(a => a.name === s.runner), what = `topic ${s.topic}`;
    if (s.copy && !(from && this.opener.copies(from))) return no("that agent's session can't be copied");
    if (!from && !runner) return no(`the settings have no agent called "${s.runner}"`);
    if (!this.store.topic(s.topic)) return no("that topic is gone");
    const prompt = s.pictures?.length ? `${s.prompt}\n\nPictures from the user:\n${s.pictures.join("\n")}` : s.prompt, provider = from?.provider ?? runner!.agent;
    const { folder, args } = from ? await this.opener.copy(from) : { folder: s.folder, args: modelArgs(runner!) };
    // Corgi shows the name on the tab, and Fetch beside the topic.
    if (s.part && provider === "claude") args.push("--name", s.part.subject);
    // Words sent to the topic before its first agent shows up wait for it.
    if (!s.part) this.claims.open(what, true);
    const r = await this.opener.start({ db: resolve(this.store.db.path), topic: s.topic, part: s.part, provider, args, prompt, folder, ...(s.line && { line: s.line }) }, s.workspace);
    if (!r.ok) { if (!s.part) this.claims.opened(what); return no(r.why); }
    return { ok: true, note: "" };
  }
  starting(topic: Id) { return this.claims.arriving(topic) === "coming"; }

  async arrivals(): Promise<Done<{ all: Arrival[] }>> {
    const rows = this.store.launches(), all: Arrival[] = [];
    if (!rows.length) return { ok: true, all };
    const read = await listing(this.corgi);
    if (!read.ok) return no(read.why);
    for (const l of rows) {
      const { folder } = launchOf(l), it = { ...l, line: lineOf(l), asks: "", shows: "" };
      // Its number may be another pane's by now. Then it isn't this program that runs there.
      if (!runs(l.pid) || !read.list.panes.some(p => p.id === l.pane && !p.exited)) { all.push({ ...it, state: "gone" }); continue; }
      // It is there. Corgi's feed doesn't always show that it began, so the store may not have heard of it.
      if (read.list.panes.find(p => p.id === l.pane)!.agent?.session) { this.sight.refresh(); continue; }
      const screen = await this.screen(l.pane), asks = screen === null ? null : trustPrompt(screen, folder);
      all.push({ ...it, state: asks ? "asks" : "coming", asks: asks?.path ?? "", shows: shows(screen ?? "") });
    }
    return { ok: true, all };
  }
  private async screen(pane: number): Promise<string | null> {
    const r = await this.corgi(["pane", "read", String(pane), "--json"]);
    if (troubleOf(r)) return null;
    try { const { text } = JSON.parse(r.out).result; return typeof text === "string" ? text : null; } catch { return null; }
  }
  private waits(pane: number) { return this.store.launches().find(l => l.pane === pane && runs(l.pid)); }

  async trust(pane: number, path: string, yes: boolean): Promise<Done> {
    const l = this.waits(pane), at = String(pane), clock = this.o.clock?.after ?? ((ms: number, f: () => void) => void setTimeout(f, ms)), beat = () => new Promise<void>(f => clock(150, f));
    if (!l) return no("its tab is no longer there");
    const { folder } = launchOf(l), look = async () => { const s = await this.screen(pane), p = s === null ? null : trustPrompt(s, folder); return p?.path === path ? p : null; };
    if (!yes) return this.closeTab(l);
    // Which answer is marked at first has changed between versions, so Enter comes only once the yes is seen to be marked.
    for (let tries = 0; tries < 8; tries++) {
      const p = this.waits(pane)?.pid === l.pid ? await look() : null;
      if (!p) return no("its tab no longer asks that");
      const bad = troubleOf(await this.corgi(["pane", "keys", at, p.at === p.yes ? "enter" : p.at < p.yes ? "down" : "up"]));
      if (bad) return no(bad.why);
      await beat();
      if (p.at !== p.yes) continue;
      for (let n = 0; n < 20; n++) { if (!(await look())) return { ok: true }; await beat(); }
      return no("its tab didn't take the yes");
    }
    return no("its tab didn't take the yes");
  }
  /** Closes the tab an agent was to come up in, while it is still that program that runs there. */
  private async closeTab(l: Launched): Promise<Done> {
    if (this.waits(l.pane)?.pid === l.pid) {
      const read = await listing(this.corgi);
      if (!read.ok) return no(read.why);
      if (read.list.panes.find(p => p.id === l.pane)?.agent?.session) { this.sight.refresh(); return no("its agent has just come up"); }
      const bad = troubleOf(await this.corgi(["pane", "close", String(l.pane)]));
      if (bad) return no(bad.why);
    }
    this.store.unlaunch(l.pane);
    if (!l.subject) this.claims.opened(`topic ${l.topic}`);
    return { ok: true };
  }
  async startAgain(pane: number): Promise<Done> {
    const l = this.store.launches().find(l => l.pane === pane), what = l && launchOf(l);
    if (!l || !what?.prompt) return no("what it was to do is no longer known");
    const shut = await this.closeTab(l);
    if (!shut.ok) return shut;
    if (!l.subject) this.claims.open(`topic ${l.topic}`, true);
    const r = await this.opener.start(what as Launch);
    if (!r.ok && !l.subject) this.claims.opened(`topic ${l.topic}`);
    return r.ok ? { ok: true } : no(r.why);
  }
  copies(agent: Id) { const a = this.store.agent(agent); return !!a && this.opener.copies(a); }
  async changed(agent: Id): Promise<string[]> {
    const a = this.store.agent(agent), path = a && this.transcripts.path(a.provider, a.session, a.transcript);
    return path ? this.transcripts.changed(a.provider, path) : [];
  }

  /** The agent's place as it is this moment, not as it was seen last: a pane can have changed hands. */
  private async find(agent: Id): Promise<{ ok: true; seat: Seat | undefined; list: Listing } | { ok: false; why: string }> {
    const read = await listing(this.corgi);
    return read.ok ? { ok: true, seat: seats(read.list, this.skip).get(agent), list: read.list } : no(read.why);
  }

  async stop(agent: Id): Promise<Done> {
    const f = await this.find(agent);
    if (!f.ok) return f;
    if (!f.seat || f.seat.asleep) return { ok: true };
    // Corgi ends the program and keeps the pane with its session, so words or a visit wake it again.
    const bad = troubleOf(await this.corgi(["pane", "hibernate", String(f.seat.pane)]));
    if (bad) return no(bad.why);
    this.sight.refresh();
    return { ok: true };
  }

  async restart(agent: Id, now: boolean): Promise<Done<{ waits: string }>> {
    const f = await this.find(agent);
    if (!f.ok) return f;
    if (!f.seat) return no("its session has ended, so there is nothing to restart. Words to it pick it up again");
    const pane = String(f.seat.pane);
    if (!f.seat.asleep) {
      // Words that Corgi just took may not show as a turn yet, and would be lost with the program.
      const waits = now ? "" : this.busy(f.seat, f.list) || (this.store.justSent(agent, WORDS_TAKE) ? "words just went to it" : "");
      if (waits) return { ok: true, waits };
      const bad = troubleOf(await this.corgi(["pane", "hibernate", pane]));
      if (bad) return no(bad.why);
    }
    const bad = troubleOf(await this.corgi(["pane", "wake", pane]));
    this.sight.refresh();
    return bad ? no(`its program was ended, but did not start again: ${bad.why}. Its session is kept, and words to it wake it`) : { ok: true, waits: "" };
  }

  async stands(agent: Id): Promise<Done<{ how: "free" | "own" | "busy" | "gone" }>> {
    const f = await this.find(agent);
    if (!f.ok) return f;
    return { ok: true, how: !f.seat ? "gone" : f.seat.asleep ? "free" : this.atWork(f.seat, f.list) ? "busy" : this.own(f.seat, f.list) === undefined ? "free" : "own" };
  }

  async tabs(): Promise<Done<Tabs>> {
    const read = await listing(this.corgi);
    if (!read.ok) return no(read.why);
    const { list } = read, topics = new Map(this.sight.now.map(l => [l.id, l.topic]));
    return { ok: true, shells: idleShells(list, this.skip), agents: allSeats(list, this.skip).map(s => ({ id: s.id, topic: topics.get(s.id) ?? "", why: this.stays(s, list) })) };
  }
  /** Why the pane of a session can't be closed. What is not known counts against it. */
  private stays(s: Seat, list: Listing): string {
    const screen = onScreen(list);
    if (!screen) return "it can't be told what you have open in Corgi";
    if (screen.has(s.pane)) return "you have it open in Corgi";
    return s.asleep ? "" : this.busy(s, list);
  }
  /** What would be lost if its program ended now. What is not known counts as something. */
  private busy(s: Seat, list: Listing): string {
    const runs = this.own(s, list);
    return this.atWork(s, list) || (runs === undefined ? "" : `its agent may still run something in the background${runs ? `: ${runs}` : ""}`);
  }
  private own(s: Seat, list: Listing) { return list.background.get(list.panes.find(p => p.id === s.pane)!.agent!.conversation ?? 0); }
  private atWork(s: Seat, list: Listing): string {
    const p = list.panes.find(p => p.id === s.pane)!, a = p.agent!, seen = this.sight.now.find(l => l.id === s.id)?.state;
    if (seen === "needs" || s.state === "blocked") return "its agent stopped for you";
    if (seen === "working" || s.state === "working" || a.tool_active || a.compacting || a.retry_at || a.subagents?.running || a.subagents?.blocked) return "its agent is working";
    return s.state !== "idle" || p.restoring || p.forking ? "it can't be told what its agent does" : "";
  }
  async shut(what: { agents: Id[]; shells: number[] }): Promise<{ gone: number; stay: { agent?: Id; why: string }[] }> {
    const out: Awaited<ReturnType<Agents["shut"]>> = { gone: 0, stay: [] }, closed = new Set<number>();
    /** Closes one pane by what Corgi says of it right now, "" when it is gone. An agent can begin something while others are closed. */
    const close = async (find: (list: Listing) => { pane: number; why: string } | null, none: string): Promise<string> => {
      const read = await listing(this.corgi);
      if (!read.ok) return read.why;
      const it = find(read.list);
      if (!it) return none;
      if (it.why) return it.why;
      const bad = troubleOf(await this.corgi(["pane", "close", String(it.pane)]));
      if (bad) return bad.why;
      closed.add(it.pane);
      return "";
    };
    for (const agent of new Set(what.agents)) {
      // Mostly one. When one of several has to stay, none is closed.
      const of = (list: Listing) => { const all = allSeats(list, this.skip).filter(s => s.id === agent && !closed.has(s.pane)), why = all.map(s => this.stays(s, list)).find(Boolean) ?? ""; return all[0] ? { pane: all[0].pane, why } : null; };
      for (let before = -1; before < closed.size;) {
        before = closed.size;
        const why = await close(of, "");
        if (why) out.stay.push({ agent, why });
      }
    }
    for (const pane of new Set(what.shells)) {
      const why = await close(list => (idleShells(list, this.skip).some(s => s.pane === pane) ? { pane, why: "" } : null), "something runs there now, or it is gone");
      if (why) out.stay.push({ why });
    }
    this.sight.refresh();
    return { ...out, gone: closed.size };
  }

  async go(agent: Id, far = false): Promise<Done> {
    const f = await this.find(agent);
    if (!f.ok) return f;
    if (!f.seat) return no("its session has ended, so it has no tab to show. Words to it pick it up again");
    const viewers = f.list.viewers.filter(v => !far || !v.pid).sort((a, b) => b.active - a.active), windows = far ? null : await this.desktop.windows();
    if (!viewers.length) return no(far ? "no Corgi on another computer is connected to this one" : "Corgi is not open in any window");
    // One without a window here is on another machine, or in a terminal that was closed around it.
    const shown = windows ? viewers.map(v => ({ id: v.id, window: this.desktop.windowOf(v.pid, windows) })).find(v => v.window) : { id: viewers[0]!.id, window: null };
    if (!shown) return no("Corgi has no window on this desktop");
    const bad = troubleOf(await this.corgi(["focus", String(f.seat.pane), "--viewer", String(shown.id)]));
    if (bad) return no(bad.why);
    return !shown.window || (await this.desktop.raise(shown.window)) ? { ok: true } : no("Corgi shows it now, but its window could not be brought forward");
  }

  async lastWords(agent: Id): Promise<{ text: string; at: number; ended?: boolean } | null> {
    const cut = agent.indexOf(":"), provider = agent.slice(0, cut), path = this.transcripts.path(provider, agent.slice(cut + 1), this.store.agent(agent)?.transcript);
    return path ? this.transcripts.said(provider, path) : null;
  }

  async tokens(agent: Id): Promise<number> {
    const a = this.store.agent(agent), path = a && this.transcripts.path(a.provider, a.session, a.transcript);
    return path ? this.transcripts.tokens(a.provider, path) : 0;
  }

  listen() { this.lines.listen(); }
  talk(on: ReadonlySet<Id>) { this.lines.talk(on); }
  lined(agent: Id) { return this.lines.has(agent); }
  hears(wrote: (agent: Id, w: Wrote) => void) { this.listeners.add(wrote); return () => { this.listeners.delete(wrote); }; }

  close() { this.lines.close(); this.post.close(); this.sight.close(); }
}
