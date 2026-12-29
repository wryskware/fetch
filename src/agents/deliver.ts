//! Words on their way to agents: whom each goes to, in what order, and what happens when it can't be sent now.
import type { Store } from "../store/store";
import type { Agent, Delivery, Id } from "../store/types";
import { Claims } from "./claim";
import { listing, seats, troubleOf, type Clock, type Corgi, type Seat } from "./corgi";
import type { Lines } from "./line";
import type { Opener } from "./open";
import type { Phrase } from "./types";

/** With the pauses below, about ten minutes. */
const TRIES = 15;
const pause = (tries: number) => Math.min(60, 2 ** tries) * 1000;

export interface PostOptions { store: Store; corgi: Corgi; clock: Clock; opener: Opener; claims: Claims; phrase: Phrase; skip: (pane: number, folder: string) => boolean; lines: Pick<Lines, "has" | "hadOne" | "since" | "give" | "note" | "noted"> }
/** So long are words of a direct talk held for a line that was there before. Then they go as a message, and so they do when a line that is there says
 * nothing to them this often. */
const FOR_LINE = 30_000, UNHEARD = 3;
/** Who gets it: a session that is there, one to pick up, nobody yet, or nobody at all. */
type To = { seat: Seat } | { gone: Agent } | { later: string; agent: Id } | { never: string };

export class Post {
  private running: Promise<void> | null = null;
  private again = false;
  private closed = false;
  private next: (() => void) | null = null;
  /** Agents whose line was there before and isn't now, and since when words waited for it. */
  private readonly lineless = new Map<Id, number>();
  constructor(private readonly o: PostOptions) {}

  deliver(): Promise<void> {
    this.again = true;
    return this.running ??= (async () => {
      try { while (this.again && !this.closed) { this.again = false; await this.round(); } } finally { this.running = null; }
    })();
  }

  private async round() {
    const { store, claims } = this.o;
    this.next?.();
    this.next = null;
    claims.bury();
    const now = store.clock(), due = (d: Delivery) => (d.tries && this.o.lines.since(d.agent) < d.changed ? Math.min(d.changed + pause(d.tries), this.lineless.has(d.agent) ? this.lineless.get(d.agent)! + FOR_LINE : Infinity) : 0), waiting = store.waiting(), behind = new Set<string>();
    // Cheap first: what is not due, or stands behind such a one, needs no look at Corgi.
    const ready = waiting.filter(d => { const line = `${d.agent} ${d.topic}`; if (due(d) > now) behind.add(line); return !behind.has(line); });
    if (ready.length) {
      const read = await listing(this.o.corgi);
      if (this.closed) return;
      // With Corgi away all of them wait together, and so give up together.
      if (!read.ok) for (const d of waiting) { if (due(d) <= now) this.later(d, read.why); }
      else {
        const here = seats(read.list, this.o.skip), held = new Set<Id>();
        for (const d of waiting) {
          const to = this.whom(d, here), agent = "seat" in to ? to.seat.id : "gone" in to ? to.gone.id : "later" in to ? to.agent : "";
          if (agent && held.has(agent)) continue;
          if (due(d) > now || (await this.one(d, to, read.list)) === "held") held.add(agent);
          if (this.closed) return;
        }
      }
    }
    const left = store.waiting();
    // One that was never tried stands behind another, or is somebody else's at the moment.
    if (left.length) this.wake(Math.max(1000, Math.min(...left.map(d => due(d) || store.clock() + 5000)) - store.clock()));
  }
  private wake(ms: number) {
    if (!this.closed) this.next = this.o.clock.after(ms, () => { this.deliver().catch(e => { console.error(e); this.wake(5000); }); });
  }

  private whom(d: Delivery, here: Map<Id, Seat>): To {
    const { store, claims } = this.o, own = here.get(d.agent);
    // News for one session. Nobody else waits for it, and it opens no tab.
    if ((d.auto || d.sender) && store.topic(d.topic)?.closed) return { never: "its topic was closed" };
    if (own) return { seat: own };
    if (d.auto) return { never: "its agent's tab is closed" };
    if (d.agent && claims.opening(d.agent) === "coming") return { later: "its session is being picked up again", agent: d.agent };
    // One with a part of its own knows what the words are about, and nobody else does. The rest is for the first agent, or for whoever took its place.
    // Of an archived topic nobody is picked up again.
    const out = (a: Agent) => !here.has(a.id) && store.retired(a.id), hears = (a: Agent) => a.provider !== "program", from = d.agent ? store.agent(d.agent) : null, to = from && hears(from) ? from : null, meant = to && !out(to) ? to : null, all = store.agentsOn(d.topic).filter(a => hears(a) && !out(a)).reverse(), firsts = all.filter(a => !a.subject), on = meant?.subject ? [meant] : firsts.length ? firsts : all;
    const awake = on.find(a => here.get(a.id)?.asleep === false);
    if (awake) return { seat: here.get(awake.id)! };
    // The one that knows what the words are about comes before another that sleeps.
    const asleep = on.find(a => here.has(a.id));
    if (meant) return { gone: meant };
    if (asleep) return { seat: here.get(asleep.id)! };
    if (on[0]) return claims.opening(on[0].id) === "coming" ? { later: "its session is being picked up again", agent: on[0].id } : { gone: on[0] };
    const start = claims.arriving(d.topic);
    if (start === "coming") return { later: "the agent for it is still starting", agent: `topic ${d.topic}` };
    return { never: start === "late" ? "the agent that was started for it never showed up" : to ? "its topic was archived" : "no agent has worked on this topic yet" };
  }

  /** held: later words to the same agent have to wait. */
  private async one(d: Delivery, to: To, list: Parameters<Opener["resume"]>[1]): Promise<"held" | "over"> {
    const { store, claims, corgi } = this.o;
    if ("never" in to) return this.never(d, to.never);
    // The user may take hours to answer what holds up the first agent of a topic.
    if ("later" in to) return this.later(d, to.later, to.agent === `topic ${d.topic}`);
    if ("gone" in to) {
      const { gone } = to;
      if (claims.opening(gone.id) === "late") { claims.opened(gone.id); return this.never(d, "its session was opened again in a new tab, but did not come up there"); }
      if (!claims.open(gone.id)) return "held";
      const r = await this.o.opener.resume(gone, list);
      if (r.ok || r.kind === "unknown") return this.later(d, "its session is being picked up again");
      claims.opened(gone.id);
      return r.kind === "passing" ? this.later(d, r.why) : this.never(d, r.why);
    }
    const { seat } = to, { lines } = this.o, direct = store.message(d.message)?.data.direct === true, note = d.auto || d.sender ? "" : lines.note(seat.id, direct);
    claims.opened(seat.id);
    if (direct) {
      const how = lines.has(seat.id) ? await this.over(d, seat, note) : null;
      if (how) this.lineless.delete(seat.id);
      // Claude Code refuses what a mod brings after the user stopped the session, until they type there. A message gets through.
      if (how && how !== "refused") return how;
      if (!how && !seat.asleep && lines.hadOne(seat.id)) {
        if (!this.lineless.has(seat.id)) this.lineless.set(seat.id, store.clock());
        if (store.clock() - this.lineless.get(seat.id)! < FOR_LINE) return this.later(d, "its session is getting ready");
      }
    }
    if (seat.asleep) return this.later(d, troubleOf(await corgi(["pane", "wake", String(seat.pane)]))?.why ?? "it is being woken up");
    // Not told apart by Corgi: just started, and a program that reports nothing. Neither can be sure to take words.
    if (seat.state === "initializing" || seat.state === "unknown") return this.later(d, "it is still starting");
    const mine = claims.take(d.id, seat.id);
    if (mine !== "mine") return mine === "held" ? "held" : "over";
    const words = this.o.phrase(d, store.agent(seat.id)?.tools ?? "", { direct, note: direct ? "" : note });
    // By its session and not by its pane: a pane's number can have gone to another agent since the list was read.
    const bad = troubleOf(await corgi(["message", seat.id, "--stdin"], words));
    let after: "held" | "over" = "over";
    if (!bad) { store.mark(d.id, "sent", "", seat.id); if (!d.auto && !d.sender) lines.noted(seat.id, direct); }
    else if (bad.kind === "passing") after = this.later(d, bad.why);
    else this.never(d, bad.kind === "unknown" ? `${bad.why}. It may have arrived: look in its session before you send it again` : bad.why);
    // Not when marking failed: then the claim is what keeps it from being sent twice.
    claims.drop(d.id);
    return after;
  }

  /** By its line, as the user's own words. The session knows words it had already, so sending them again is safe. */
  private async over(d: Delivery, seat: Seat, note: string): Promise<"held" | "over" | "refused"> {
    const { store, claims, lines } = this.o, mine = claims.take(d.id, seat.id);
    if (mine !== "mine") return mine === "held" ? "held" : "over";
    const r = await lines.give(seat.id, { id: d.id, text: d.pictures.length ? `${d.text}\n\nPictures:\n${d.pictures.join("\n")}`.trim() : d.text, note: [d.aside, note].filter(Boolean).join("\n") });
    let after: "held" | "over" | "refused" = "over";
    if (r.ok) { store.mark(d.id, "arrived", "", seat.id); lines.noted(seat.id, true); }
    else after = r.why || d.tries >= UNHEARD ? "refused" : this.later(d, "its session doesn't answer");
    claims.drop(d.id);
    return after;
  }

  private never(d: Delivery, why: string): "over" {
    const { store } = this.o;
    store.db.change(() => {
      store.mark(d.id, "failed", why);
      if (d.sender) store.send({ topic: d.topic, agent: d.sender, auto: true, text: `Your words to another agent on this topic could not be delivered: ${why}. They began: “${d.text.slice(0, 200)}”` });
    });
    return "over";
  }
  private later(d: Delivery, why: string, long = false): "held" | "over" {
    if (!long && d.tries + 1 >= TRIES) return this.never(d, `${why}. It was tried for ten minutes`);
    // Another program may have sent it since this round began.
    if (this.o.store.delivery(d.id)?.state === "waiting") this.o.store.mark(d.id, "waiting", why, undefined, long ? 4 : undefined);
    return "held";
  }

  close() { this.closed = true; this.next?.(); }
}
