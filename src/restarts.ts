//! Restarting agents' programs when the user asks for it, at once or when an agent is done with what it does.
import type { Fetch } from "./fetch";
import type { Done, Id } from "./store/types";

/** An agent that just came to rest often goes on at once: with words that waited, or a reminder. */
const REST = 3000;
/** The least time between two looks at the same agent in the same state: the agents tell of a change several times a second. */
const AGAIN = 10_000;

export class Restarts {
  /** Those that are asked about or restart right now. */
  private readonly under = new Map<Id, { now: boolean; end: Promise<Done<{ waits: string }>> }>();
  /** Taken back while an attempt runs. */
  private readonly back = new Set<Id>();
  /** Those whose program ended and did not start again: asleep, but still owed a start. */
  private readonly owed = new Set<Id>();
  private readonly tried = new Map<Id, { at: number; since: number }>();
  private looking = false;
  private soon: Timer | undefined;
  constructor(private readonly f: Fetch) {}

  /** Agents that restart once nothing is lost by it, each with what they are waited for. Kept in the store, as Fetch itself restarts too. */
  private get waits() { return this.f.store.kept<Record<Id, string>>("restarts", {}); }
  private put(agent: Id, why: string) {
    const { [agent]: was = "", ...rest } = this.waits;
    if (was === why) return;
    this.f.store.keep("restarts", why ? { ...rest, [agent]: why } : rest);
    this.f.changed("live");
  }

  /** What the page says at an agent: "now" while it restarts, what it is waited for, or "". */
  of(agent: Id): string { return this.under.has(agent) ? "now" : this.waits[agent] ?? ""; }

  /** `now`: whatever it does is cut off. Gives back what it is waited for, "" when it has restarted. */
  async ask(agent: Id, now = false): Promise<string> {
    this.back.delete(agent);
    const r = await this.run(agent, now);
    if (!r.ok) throw Error(r.why);
    if (!this.back.has(agent)) this.put(agent, r.waits);
    return r.waits;
  }
  forget(agent: Id) {
    if (this.under.has(agent)) this.back.add(agent);
    this.owed.delete(agent);
    this.put(agent, "");
  }

  private async run(agent: Id, now: boolean): Promise<Done<{ waits: string }>> {
    const before = this.under.get(agent);
    if (before && (!now || before.now)) return before.end;
    // A new version of Fetch waits for it: between the end and the new start the agent would be left asleep.
    const end = this.f.under((async () => { await before?.end; return this.f.agents.restart(agent, now); })().catch((e: Error) => ({ ok: false as const, why: e.message }))), mine = { now, end };
    this.under.set(agent, mine);
    this.f.changed("live");
    try { return await end; } finally { if (this.under.get(agent) === mine) { this.under.delete(agent); this.f.changed("live"); } }
  }

  /** Restarts those that are done by now. Called at every change of the agents, and once in a while for what doesn't show as one. */
  async look() {
    if (this.looking || this.f.agents.trouble()) return;
    this.looking = true;
    try {
      for (const id of Object.keys(this.waits)) {
        const l = this.f.agents.now().find(l => l.id === id), now = this.f.store.clock(), last = this.tried.get(id);
        // Without its program there is nothing left to restart: it comes back with a new one.
        if (!l || (l.state === "asleep" && !this.owed.has(id))) { this.forget(id); continue; }
        if (l.state === "idle" && now - l.since < REST) { this.later(l.since + REST - now); continue; }
        if ((l.state !== "idle" && l.state !== "asleep") || (last?.since === l.since && now - last.at < AGAIN)) continue;
        this.tried.set(id, { at: now, since: l.since });
        const r = await this.run(id, false);
        // The user may have taken it back meanwhile.
        if (!this.waits[id]) continue;
        if (r.ok) this.owed.delete(id); else this.owed.add(id);
        this.put(id, r.ok ? r.waits : r.why);
      }
    } finally { this.looking = false; }
  }
  private later(ms: number) {
    clearTimeout(this.soon);
    this.soon = setTimeout(() => void this.look(), ms + 10);
  }
  close() { clearTimeout(this.soon); }
}
