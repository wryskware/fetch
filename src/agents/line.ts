//! The line to the sessions that have Fetch's mod (`mod/hooks/line.ts`), for when the user talks to an agent directly. Over it their words go in as their own,
//! and what the agent writes comes back while it is written. No model has a part in it.
//! It is a socket in Fetch's folder, which only its owner can open: whoever can do that can read and write the database beside it as well.
import { chmodSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Store } from "../store/store";
import type { Id } from "../store/types";
import { TALK_BEGAN, TALK_OVER } from "../words";

export const lineIn = (dir: string) => join(dir, "line.sock");

/** A text an agent writes, all of it so far. `id` stays the same until it is `done`; `at` is when it began, `end` when it was done. `typed`: the user's own words, in its tab. */
export interface Wrote { id: string; text: string; done: boolean; at: number; end?: number; typed?: boolean }
export interface LineOptions {
  store: Store;
  path: string;
  wrote(agent: Id, w: Wrote): void;
  /** A line was opened or lost. */
  changed(): void;
  log?(line: string): void;
}
interface Open { tell(v: object): void; close(): void; at: number }

/** How long a session may take to say that it has the words. */
const TAKES = 6000;
/** A session's request lasts ten minutes at most, so the line ends before that, between two things, and is taken up again at once. */
const RENEW = 9 * 60_000, BEAT = 25_000;
const MOST = 4 * 1024 * 1024;

export class Lines {
  private readonly open = new Map<Id, Open[]>();
  private readonly asked = new Map<string, (r: { ok: true } | { ok: false; why: string }) => void>();
  private on: ReadonlySet<Id> = new Set();
  private server: ReturnType<typeof Bun.serve> | null = null;
  constructor(private readonly o: LineOptions) {}

  /** Begins to answer. Another Fetch on the same folder must be gone by then. */
  listen() {
    if (this.server) return;
    try {
      rmSync(this.o.path, { force: true });
      this.server = Bun.serve({ unix: this.o.path, idleTimeout: 0, maxRequestBodySize: MOST, fetch: (req: Request) => this.answer(req) } as any);
      chmodSync(this.o.path, 0o600);
    } catch (e) { this.o.log?.(`no line to the agents: ${(e as Error).message}`); }
  }
  close() {
    if (!this.server) return;
    for (const l of [...this.open.values()].flat()) l.close();
    this.server.stop(true);
    this.server = null;
    rmSync(this.o.path, { force: true });
  }

  has(agent: Id) { return !!this.open.get(agent)?.length; }
  /** When its line was opened, 0 while it has none. */
  since(agent: Id) { return this.open.get(agent)?.at(-1)?.at ?? 0; }
  /** Whether it had one before, so that one is worth waiting for: its program starts again, or Fetch did. */
  hadOne(agent: Id) { return this.o.store.kept<Id[]>("lined", []).includes(agent); }

  /** Whom the user talks to directly: only what these write comes in. */
  talk(on: ReadonlySet<Id>) {
    const was = this.on;
    this.on = on;
    for (const [id, all] of this.open) if (was.has(id) !== on.has(id)) for (const l of all) l.tell({ on: on.has(id) });
  }
  /** What an agent has to know beside the next words to it, as the talk began or ended since the last ones. `noted` once it was told. */
  note(agent: Id, direct: boolean): string { return direct ? (this.told(agent) ? "" : TALK_BEGAN) : this.told(agent) && !this.on.has(agent) ? TALK_OVER : ""; }
  noted(agent: Id, direct: boolean) {
    if (!this.note(agent, direct)) return;
    const told = this.o.store.kept<Id[]>("talksTo", []);
    this.o.store.keep("talksTo", direct ? [...told, agent] : told.filter(a => a !== agent));
  }
  private told(agent: Id) { return this.o.store.kept<Id[]>("talksTo", []).includes(agent); }

  /** Gives words to a session. `why` in words when it refused them, "" when nothing came back. */
  give(agent: Id, w: { id: string; text: string; note: string }): Promise<{ ok: true } | { ok: false; why: string }> {
    // A session that is open in two tabs has two lines. The newest is the one in use.
    const l = this.open.get(agent)?.at(-1);
    if (!l) return Promise.resolve({ ok: false, why: "" });
    return new Promise(done => {
      const late = setTimeout(() => over({ ok: false, why: "" }), TAKES), over = (r: Parameters<typeof done>[0]) => { clearTimeout(late); this.asked.delete(w.id); done(r); };
      this.asked.set(w.id, over);
      l.tell({ id: w.id, text: w.text, ...(w.note && { note: w.note }) });
    });
  }

  private async answer(req: Request): Promise<Response> {
    const url = new URL(req.url), no = (status: number) => new Response(null, { status });
    if (req.method === "GET" && url.pathname === "/line") {
      const session = url.searchParams.get("session") ?? "";
      return /^[\w-]{8,80}$/.test(session) ? this.hold(`claude:${session}`, req) : no(400);
    }
    if (req.method !== "POST") return no(404);
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null, agent = `claude:${b?.session}`, id = b?.id;
    if (typeof id !== "string" || !id) return no(400);
    if (url.pathname === "/took") {
      this.asked.get(id)?.(typeof b!.why === "string" && b!.why ? { ok: false, why: b!.why.slice(0, 300) } : { ok: true });
      return no(204);
    }
    if (url.pathname !== "/wrote" || typeof b!.text !== "string") return no(404);
    if (this.on.has(agent)) this.o.wrote(agent, { id, text: b!.text, done: b!.done === true, at: typeof b!.at === "number" ? b!.at : this.o.store.clock(), ...(typeof b!.end === "number" && { end: b!.end }), ...(b!.typed === true && { typed: true }) });
    return no(204);
  }

  private hold(agent: Id, req: Request): Response {
    const enc = new TextEncoder();
    let close = () => {};
    return new Response(new ReadableStream<Uint8Array>({
      start: c => {
        const put = (s: string) => { try { c.enqueue(enc.encode(s)); } catch { close(); } };
        const me: Open = { tell: v => put(JSON.stringify(v) + "\n"), close: () => close(), at: this.o.store.clock() };
        // An empty line now and then: a session that is gone is noticed by it.
        const beat = setInterval(() => put("\n"), BEAT), renew = setTimeout(() => close(), RENEW);
        close = () => {
          close = () => {};
          clearInterval(beat);
          clearTimeout(renew);
          const left = (this.open.get(agent) ?? []).filter(l => l !== me);
          if (left.length) this.open.set(agent, left); else this.open.delete(agent);
          try { c.close(); } catch {}
          this.o.changed();
        };
        req.signal.addEventListener("abort", () => close());
        this.open.set(agent, [...this.open.get(agent) ?? [], me]);
        const had = this.o.store.kept<Id[]>("lined", []);
        if (!had.includes(agent)) this.o.store.keep("lined", [...had, agent].slice(-300));
        me.tell({ on: this.on.has(agent) });
        this.o.changed();
      },
      cancel: () => close(),
    }), { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
  }
}
