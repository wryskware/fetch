//! The agents that run in Corgi, for the rest of Fetch: see `types.ts` for what each call promises.
import { dirname, resolve } from "node:path";
import { asksTrust } from "../places";
import type { Config } from "../settings";
import type { Store } from "../store/store";
import type { Done, Id } from "../store/types";
import { phrase } from "../words";
import { Claims } from "./claim";
import { allSeats, corgiFollower, corgiRunner, idleShells, listing, onScreen, seats, troubleOf, type Clock, type Corgi, type Env, type Follow, type Listing, type Seat } from "./corgi";
import { Post } from "./deliver";
import { Desktop, hyprctl, type Hyprctl } from "./desktop";
import { modelArgs, Opener } from "./open";
import { Sight } from "./sight";
import { Transcripts } from "./transcript";
import type { Agents, Live, Start, Tabs } from "./types";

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
}

const no = (why: string) => ({ ok: false, why }) as const;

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
    this.post = new Post({ store, corgi, clock, opener: this.opener, claims: this.claims, phrase, skip: this.skip });
    this.sight = new Sight({ store, corgi, follow: o.follow ?? corgiFollower(env), clock, skip: this.skip });
  }

  now(): readonly Live[] { return this.sight.now; }
  trouble(): string { return this.sight.trouble; }
  watch(changed: () => void) { return this.sight.watch(changed); }
  workspaces() { return (this.sight.list?.workspaces ?? []).filter(w => !w.archived).map(w => ({ id: w.id, name: w.name, folder: w.cwd })); }
  deliver() { return this.post.deliver(); }

  /** `note` is something the user has to know or do for it to begin. */
  async start(s: Start): Promise<Done<{ note: string }>> {
    const runner = this.o.settings().agents.find(a => a.name === s.runner), what = `topic ${s.topic}`;
    if (!runner) return no(`the settings have no agent called "${s.runner}"`);
    if (!this.store.topic(s.topic)) return no("that topic is gone");
    const prompt = s.pictures?.length ? `${s.prompt}\n\nPictures from the user:\n${s.pictures.join("\n")}` : s.prompt;
    // Words sent to the topic before its agent shows up wait for it.
    this.claims.open(what, true);
    const r = await this.opener.start({ db: resolve(this.store.db.path), topic: s.topic, provider: runner.agent, args: modelArgs(runner), prompt }, s.folder, s.workspace);
    if (!r.ok) { this.claims.opened(what); return no(r.why); }
    return { ok: true, note: runner.agent === "claude" && asksTrust(s.folder, this.env) ? "Claude Code first asks in its tab whether you trust this folder, and it starts once you say yes" : "" };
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

  async tabs(): Promise<Done<Tabs>> {
    const read = await listing(this.corgi);
    if (!read.ok) return no(read.why);
    const { list } = read, topics = new Map(this.sight.now.map(l => [l.id, l.topic]));
    return { ok: true, shells: idleShells(list, this.skip), agents: allSeats(list, this.skip).map(s => ({ id: s.id, topic: topics.get(s.id) ?? "", why: this.stays(s, list) })) };
  }
  /** Why the pane of a session can't be closed. What is not known counts against it. */
  private stays(s: Seat, list: Listing): string {
    const p = list.panes.find(p => p.id === s.pane)!, a = p.agent!, seen = this.sight.now.find(l => l.id === s.id)?.state;
    const screen = onScreen(list);
    if (!screen) return "it can't be told what you have open in Corgi";
    if (screen.has(s.pane)) return "you have it open in Corgi";
    if (s.asleep) return "";
    if (seen === "needs" || s.state === "blocked") return "its agent stopped for you";
    if (seen === "working" || s.state === "working" || a.tool_active || a.compacting || a.retry_at || a.subagents?.running || a.subagents?.blocked) return "its agent is working";
    if (s.state !== "idle" || p.restoring || p.forking) return "it can't be told what its agent does";
    const runs = list.background.get(a.conversation ?? 0);
    return runs === undefined ? "" : `its agent may still run something in the background${runs ? `: ${runs}` : ""}`;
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

  async go(agent: Id): Promise<Done> {
    const f = await this.find(agent);
    if (!f.ok) return f;
    if (!f.seat) return no("its session has ended, so it has no tab to show. Words to it pick it up again");
    const viewers = [...f.list.viewers].sort((a, b) => b.active - a.active), windows = await this.desktop.windows();
    if (!viewers.length) return no("Corgi is not open in any window");
    // One without a window here is on another machine, or in a terminal that was closed around it.
    const shown = windows ? viewers.map(v => ({ id: v.id, window: this.desktop.windowOf(v.pid, windows) })).find(v => v.window) : { id: viewers[0]!.id, window: null };
    if (!shown) return no("Corgi has no window on this desktop");
    const bad = troubleOf(await this.corgi(["focus", String(f.seat.pane), "--viewer", String(shown.id)]));
    if (bad) return no(bad.why);
    return !shown.window || (await this.desktop.raise(shown.window)) ? { ok: true } : no("Corgi shows it now, but its window could not be brought forward");
  }

  async lastWords(agent: Id): Promise<{ text: string; at: number } | null> {
    const cut = agent.indexOf(":"), provider = agent.slice(0, cut), path = this.transcripts.path(provider, agent.slice(cut + 1), this.store.agent(agent)?.transcript);
    return path ? this.transcripts.said(provider, path) : null;
  }

  close() { this.post.close(); this.sight.close(); }
}
