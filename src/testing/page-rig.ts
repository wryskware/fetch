// What the page's tests share: Fetch over the real store and the real server on a free port, with agents and an assistant that are scripts. Everything
// it reads or writes is in a temporary folder, and the environment points there too while a test runs.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Wrote } from "../agents/line";
import type { Agents, Live } from "../agents/types";
import { Fetch, type FetchOptions } from "../fetch";
import { Page } from "../page";
import { serve, type PageOptions } from "../server";
import { Store } from "../store/store";
import type { Id } from "../store/types";

export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const LIMIT = 4000;
const undo: (() => unknown)[] = [];
/** For `afterEach`: ends and removes what the test made, the newest first. */
export async function cleanUp() { while (undo.length) await undo.pop()!(); }
export const atEnd = (f: () => unknown) => { undo.push(f); };

const ENV = ["HOME", "XDG_STATE_HOME", "XDG_CONFIG_HOME", "WHISTLE_STATE", "FETCH_STATE", "FETCH_CONFIG", "CLAUDE_CONFIG_DIR"];
/** A temporary folder with a home in it; the environment names no real one until the test ends. */
export function tempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), "fetch-page-")), was = ENV.map(k => [k, process.env[k]] as const);
  undo.push(() => { for (const [k, v] of was) if (v === undefined) delete process.env[k]; else process.env[k] = v; rmSync(dir, { recursive: true, force: true }); });
  mkdirSync(join(dir, "home"));
  for (const k of ENV) process.env[k] = join(dir, k === "HOME" ? "home" : k.toLowerCase());
  return dir;
}

export function deferred<T = void>() {
  let resolve!: (v: T) => void, reject!: (e: Error) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
export function within<T>(what: string, p: Promise<T>, ms = LIMIT): Promise<T> {
  let t!: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(Error(`waited too long for ${what}`)), ms); })]).finally(() => clearTimeout(t));
}
/** Waits until something is so. */
export async function until(what: string, so: () => unknown) {
  for (const end = Date.now() + LIMIT; !so(); await Bun.sleep(2)) if (Date.now() > end) throw Error(`waited too long until ${what}`);
}
/** Lets everything that is ready to run do so. */
export const settle = async () => { for (let i = 0; i < 5; i++) await Bun.sleep(1); };

/** Agents that only write down what they are asked to do. Words for one arrive at once, unless `hold` is set: then once that is over. */
export class FakeAgents implements Agents {
  live: Live[] = [];
  did: string[] = [];
  hold: Promise<unknown> | null = null;
  /** Why they can't do what they are asked, "" when they can. */
  fails = "";
  private heard = new Set<() => void>();
  constructor(private readonly store: Store) {}
  add(session: string, topic: Id, state: Live["state"] = "idle", more: Partial<Live> = {}): Id {
    const a = this.store.seen({ provider: "claude", session, topic, name: `the ${session}`, folder: "/w/lake", tools: "fetch" });
    this.live = [...this.live, { id: a.id, topic, state, line: "", mark: "", name: a.name, provider: "claude", folder: a.folder, since: Date.now(), ...more }];
    return a.id;
  }
  set(id: Id, p: Partial<Live>) { this.live = this.live.map(l => (l.id === id ? { ...l, ...p } : l)); for (const f of this.heard) f(); }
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
    await this.hold;
    for (const d of this.store.waiting()) { this.did.push(`words: ${d.text}`); this.store.mark(d.id, this.fails ? "failed" : "arrived", this.fails, d.agent); }
  }
  private async done(what: string) { this.did.push(what); await this.hold; return this.fails ? { ok: false as const, why: this.fails } : { ok: true as const, note: "" }; }
  start() { return this.done("start"); }
  stop(id: Id) { return this.done(`stop ${id}`); }
  async restart(id: Id, now: boolean) {
    if (!this.live.some(l => l.id === id)) return { ok: false as const, why: "its session has ended" };
    const waits = !now && this.live.find(l => l.id === id)?.state !== "idle" ? "its agent is working" : "";
    if (waits) return { ok: true as const, waits };
    const r = await this.done(`restart ${id}`);
    return r.ok ? { ok: true as const, waits } : r;
  }
  go(id: Id, far = false) { return this.done(`go ${id}${far ? " from afar" : ""}`); }
  starting() { return false; }
  async arrivals() { return { ok: true as const, all: [] }; }
  async trust() { return { ok: true as const }; }
  async startAgain() { return { ok: true as const }; }
  copies() { return false; }
  async changed() { return []; }
  async tokens() { return 0; }
  async stands() { return { ok: true as const, how: "free" as const }; }
  async tabs() { return { ok: true as const, shells: [], agents: this.live.map(l => ({ id: l.id, topic: l.topic, why: "" })) }; }
  async shut(what: { agents: Id[]; shells: number[] }) { this.did.push(`shut ${[...what.agents, ...what.shells].join(" ")}`); this.live = this.live.filter(l => !what.agents.includes(l.id)); return { gone: what.agents.length + what.shells.length, stay: [] }; }
  async lastWords(): ReturnType<Agents["lastWords"]> { return null; }
  workspaces() { return []; }
  close() {}
}

/** One turn of the assistant: what it was told, a way to call Fetch's tools over their real address, and to be seen writing. Gives back its reply. */
export type Turn = (t: { text: string; tool(name: string, input: object): Promise<string>; writes(words: string): void; url: string; key: string }) => string | Promise<string>;

/** Fetch with a script for the assistant: each turn takes the next of `turns`, and says "Noted." once there are none left. */
export function rig(o: { dir?: string; file?: boolean; turns?: Turn[]; page?: Partial<PageOptions>; fonts?: string; address?: string; earlier?: FetchOptions["earlier"] } = {}) {
  const dir = o.dir ?? tempHome(), state = join(dir, "state");
  mkdirSync(state, { recursive: true });
  const clock = { now: Date.now() }, store = new Store(o.file ? join(state, "fetch.db") : ":memory:", () => clock.now), agents = new FakeAgents(store), turns = o.turns ?? [], told: string[] = [];
  let runs = { model: "claude-one", effort: "low" }, served: ReturnType<typeof serve> | undefined;
  const fetch = new Fetch({
    store, agents, dir: state, home: join(dir, "home"), clock: () => clock.now, readable: p => p.filter(x => x.startsWith("/w/")), briefEveryMs: 0, earlier: o.earlier,
    settings: () => ({ assistant: runs, agents: [{ name: "One", agent: "claude", model: "claude-one", effort: "low", for: "" }], default: "One", folders: {}, summary: null, relay: "", copies: { folder: "", days: 0 }, archiveDays: 3, adobeFonts: o.fonts ?? "", address: o.address ?? "", updatesFrom: "" }),
    chats: {
      tools: () => `http://127.0.0.1:${served?.server.port ?? 1}/assistant`,
      open: c => ({
        ended: false, busy: false, stop() {}, async close() {},
        async say(text, on = () => {}) {
          told.push(text);
          const tool = async (name: string, input: object) => {
            const r = await globalThis.fetch(c.tools.url, { method: "POST", headers: { Authorization: `Bearer ${c.tools.key}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }), signal: AbortSignal.timeout(LIMIT) });
            return ((await r.json()) as any).result.content[0].text as string;
          };
          const reply = await (turns.shift() ?? (() => "Noted."))({ text, tool, writes: words => on({ words }), url: c.tools.url, key: c.tools.key });
          return { text: reply, stopped: false, size: 10, cost: 0, spent: 0, ms: 1, cached: 0, fresh: 0 };
        },
      }),
    },
  });
  let ended = false;
  const end = async () => { if (ended) return; ended = true; for (const f of ends.splice(0)) f(); served?.close(); served?.server.stop(true); await fetch.close(); store.close(); }, ends: (() => void)[] = [];
  undo.push(end);
  return {
    dir, state, store, agents, fetch, clock, told, end,
    page: new Page(fetch),
    /** A topic with an agent on it, which has worked in /w/lake. */
    topic(title: string, more: Parameters<Store["makeTopic"]>[0] | object = {}, live: Live["state"] | null = "idle") {
      const id = store.makeTopic({ title, titledBy: "you", folder: "/w/lake", ...more }).id, session = `s${store.agents().length}`;
      return { id, agent: live ? agents.add(session, id, live) : store.seen({ provider: "claude", session, topic: id, name: `the ${session}` }).id };
    },
    /** The files kept in the folder of pasted pictures. */
    kept: () => { const p = join(state, "pictures"); return existsSync(p) ? readdirSync(p).map(f => join(p, f)) : []; },
    open() {
      served = serve(fetch, { key: "the-key", port: 0, mode: "demo", assistant: { now: () => runs, set: a => { runs = { ...runs, model: a }; } }, ...o.page });
      fetch.start();
      return client(served, f => ends.push(f));
    },
  };
}

type Pushed = Partial<Record<"own" | "kept" | "live" | "doing" | "talk", any>>;
function client({ server, url, calls }: ReturnType<typeof serve>, atEnd: (f: () => void) => void) {
  const at = `http://127.0.0.1:${server.port}`, Cookie = `fetch_${server.port}=the-key`, signal = () => AbortSignal.timeout(LIMIT);
  /** Headers of the page itself, changed; an empty one is left out. */
  const headers = (h: Record<string, string>) => Object.fromEntries(Object.entries({ Cookie, ...h }).filter(([, v]) => v));
  const get = (path: string, h: Record<string, string> = {}) => globalThis.fetch(at + path, { headers: headers(h), redirect: "manual", signal: signal() });
  return {
    at, url, server, Cookie, get, calls,
    json: async (path: string): Promise<any> => { const r = await get(path); if (r.status !== 200) throw Error(`${path}: ${r.status}`); return r.json(); },
    post: (path: string, body: unknown = {}, h: Record<string, string> = {}) => globalThis.fetch(at + path, { method: "POST", signal: signal(), body: typeof body === "string" ? body : JSON.stringify(body), headers: headers({ Origin: at, "Content-Type": "application/json", ...h }) }),
    paste: (bytes: Uint8Array<ArrayBuffer>, h: Record<string, string> = {}) => globalThis.fetch(`${at}/paste`, { method: "POST", signal: signal(), body: bytes, headers: headers({ Origin: at, "Content-Type": "image/png", ...h }) }),
    /** Listens as a page does. `next` gives the next push; `till` the first that is as asked, `ended` waits until Fetch ends it, and `had` is all that came. */
    async events(h: Record<string, string> = {}) {
      const over = new AbortController(), reader = (await globalThis.fetch(`${at}/events`, { headers: headers(h), signal: over.signal })).body!.getReader(), text = new TextDecoder(), had: Pushed[] = [];
      atEnd(() => over.abort());
      let got = "";
      const next = async (): Promise<Pushed> => {
        for (;;) {
          for (let end; (end = got.indexOf("\n\n")) >= 0;) {
            const event = got.slice(0, end);
            got = got.slice(end + 2);
            if (event.startsWith("data: ")) { const v = JSON.parse(event.slice(6)); had.push(v); return v; }
          }
          const { value, done } = await within("a push", reader.read());
          if (done) throw Error("the stream ended");
          got += text.decode(value, { stream: true });
        }
      };
      return { had, next, async till(so: (p: Pushed) => unknown) { for (;;) { const p = await next(); if (so(p)) return p; } },
        async ended() { for (;;) try { await next(); } catch (e) { if ((e as Error).message === "the stream ended") return; throw e; } }, close: () => over.abort() };
    },
  };
}

/** The first bytes of a picture and something after them. */
export const picture = (more = "", head = "\x89PNG\r\n\x1a\n") => new Uint8Array(Buffer.from(head + more + "\0".repeat(16), "latin1"));

type Line = Awaited<ReturnType<ReturnType<typeof client>["events"]>>;
/** An open page as `/show` knows it, by its stream and its way to post. It says that it was looked at only when `seen` is given, and goes nowhere by itself. */
export async function openPage(name: string, line: Line, post: (path: string, body: unknown) => Promise<Response>, seen?: boolean) {
  const { stream } = (await line.next()) as { stream?: string };
  if (!stream) throw Error("the first push has no stream");
  const did = async (path: string, body: object) => { const r = await post(path, body); if (r.status !== 200) throw Error(`${path} of ${name}: ${r.status}`); };
  const looked = (seen: boolean) => did("/looked", { stream, seen }), went = (sent: string) => did("/went", { sent });
  /** The next push that sends it somewhere. */
  const told = () => within(`${name} to be sent somewhere`, line.till(x => "show" in x) as Promise<unknown> as Promise<{ show: string; sent: string }>, 3000);
  if (seen !== undefined) await looked(seen);
  return { name, line, stream, looked, went, told, async goes() { const { show, sent } = await told(); await went(sent); return show; } };
}
export type OpenPage = Awaited<ReturnType<typeof openPage>>;
/** Where each page was sent since this was asked last. A change that every page hears of comes behind whatever was sent before it, so nothing is still on its way. */
export async function sentSince(r: ReturnType<typeof rig>, pages: OpenPage[]) {
  const title = `Heard by all, ${crypto.randomUUID()}`;
  r.topic(title);
  return Object.fromEntries(await Promise.all(pages.map(async p => {
    await p.line.till(x => JSON.stringify(x).includes(title));
    return [p.name, p.line.had.splice(0).flatMap(x => ("show" in x ? [x.show as string] : []))] as const;
  })));
}
