//! New agents that don't show up. Claude Code asks whether the user trusts a folder before anything of a session begins, so its tab waits and nobody hears of it. Fetch looks at
//! what such a tab shows, asks the user, and gives their answer there. Whatever else holds one up, the user is told after a while.
import type { Arrival } from "./agents/types";
import type { Fetch } from "./fetch";
import { shortPath } from "./places";
import { lineOf } from "./store/store";
import { parkedOn } from "./ways";
import { OWN, type Id, type Launched, type Question } from "./store/types";

/** How long an agent may take to show up before the user hears of it. */
const LATE = 2 * 60_000;
/** While one is new, Fetch looks this often, for so long. */
const SOON = 3000, NEW = 40_000;
const YES = "A", NO = "B";
/** Why words went nowhere: they are not to start the next agent. */
export const REFUSED = "its agent was not started, as you don't trust its folder";

export class Starts {
  private looking: Promise<void> | null = null;
  private again = false;
  private closed = false;
  private timer: Timer | undefined;
  constructor(private readonly f: Fetch, private readonly home: string) {}
  private get s() { return this.f.store; }

  /** One was started just now. */
  began(until = Date.now() + NEW) {
    clearTimeout(this.timer);
    if (!this.closed) this.timer = setTimeout(() => void this.look().finally(() => { if (Date.now() < until && this.s.launches().length) this.began(until); }), SOON);
  }
  close() { this.closed = true; clearTimeout(this.timer); }

  /** Asks about those that are held up, and does what was answered. Everything it goes by is in the store, so a restart of Fetch loses nothing. */
  look(): Promise<void> {
    this.again = true;
    return this.looking ??= (async () => {
      try { while (this.again && !this.closed) { this.again = false; await this.round(); } } catch (e) { console.error(e); } finally { this.looking = null; }
    })();
  }

  /** An agent that was asked about came up: nobody has to answer any more. To be called at every change of the store. */
  heard() {
    const asked = this.s.open().filter(q => q.agent === OWN), rows = asked.length ? this.s.launches() : [];
    for (const q of asked) if (!rows.some(l => l.card === q.id) && !parkedOn(this.s, q.id)) this.s.takeBack(q.id);
  }

  private async round() {
    this.heard();
    const rows = this.s.launches();
    if (!rows.length) return;
    for (const l of rows) {
      const q = l.card ? this.s.question(l.card) : null;
      if (q?.settled && l.told !== "left") await this.settled(l, q);
    }
    const r = await this.f.agents.arrivals();
    if (!r.ok || this.closed) return;
    for (const a of r.all) {
      // An answer may have come while the tabs were read.
      const now = this.s.launches().find(l => l.pane === a.pane && l.pid === a.pid);
      if (!now || now.card !== a.card || now.told !== a.told || (now.card && this.s.question(now.card)?.settled)) continue;
      this.one(a);
    }
  }

  private one(a: Arrival) {
    const topic = this.s.topic(a.topic);
    if (!topic || a.told === "left") { if (a.state === "gone") this.s.unlaunch(a.pane); return; }
    if (a.state === "asks") {
      if (a.told === "trust") return;
      if (a.card) this.s.takeBack(a.card);
      const at = shortPath(a.asks, this.home), who = a.subject ? `The agent for “${a.subject}”` : "A new agent";
      this.ask(a, "trust", { kind: "approval", blocks: "the start of its agent", text: `Trust this folder? **${at}**\n\n${who} is to work there. Claude Code asks this once for each project, and starts nothing before you say yes. A yes lets what is in the folder, such as its own settings and scripts, run on this computer without asking.`,
        options: [{ label: YES, line: "Trust it, and start the agent" }, { label: NO, line: "Don't trust it. The agent's tab is closed and nothing starts" }] });
      return this.line(a, { why: `Waiting: you are asked whether you trust ${at}` });
    }
    // Answered in the tab itself: what comes of it shows soon.
    if (a.told === "trust") {
      this.s.takeBack(a.card);
      this.s.noteLaunch(a.pane, { card: "", told: "", again: a.state === "coming" });
      this.line(a, { state: "done", why: undefined });
      if (a.state === "coming") return;
    }
    if (a.told === "late" || (a.state === "coming" && this.s.clock() - a.at < LATE)) return;
    // For one with a part of its own the first agent of the topic steps in, and the line about it says so.
    if (a.subject) { if (a.state === "gone") this.s.unlaunch(a.pane); return; }
    const what = a.state === "gone" ? "Its tab was closed, or its program ended, before it began." : a.shows ? `Its tab is open and shows this:\n\n${"```"}\n${a.shows.replaceAll("`", "'")}\n${"```"}` : "Its tab is open, and nothing shows in it.";
    this.ask(a, "late", { kind: "direction", blocks: "", text: `The agent for this topic hasn't started, so nothing is being done here. ${what}`,
      options: [{ label: YES, line: "Start it again, in a new tab" }, { label: NO, line: "Leave it. Nothing happens here until somebody says something" }] });
    this.line(a, { state: "failed", why: "Its agent never showed up in its tab" });
  }
  private ask(a: Arrival, told: "trust" | "late", q: Parameters<Fetch["store"]["askOwn"]>[1]) {
    this.s.db.change(() => this.s.noteLaunch(a.pane, { card: this.s.askOwn(a.topic, q), told, path: a.asks }));
  }
  /** The line in the chat that says the agent was started. */
  private line(l: { line: Id }, d: Record<string, unknown>) { if (l.line && this.s.message(l.line)?.kind === "act") this.s.amend(l.line, d); }

  /** Does what the user answered. */
  private async settled(l: Launched, q: Question) {
    const { option, words, pictures, how } = q.settled!, line = lineOf(l), say = (state: "done" | "failed", why?: string) => this.line({ line }, { state, why });
    // Put away without an answer, it is the user's to look after.
    if (how !== "answered") { this.s.noteLaunch(l.pane, { told: "left" }); return say("failed", "Its agent has not started"); }
    if (option === YES) {
      const r = l.told === "trust" ? await this.f.agents.trust(l.pane, l.path, true) : await this.f.agents.startAgain(l.pane);
      if (r.ok) {
        if (l.told === "trust") this.s.noteLaunch(l.pane, { card: "", told: "", again: true });
        say("done");
        // What the user added goes to the agent once it is there.
        if (words || pictures.length) { this.s.send({ topic: l.topic, text: l.subject ? `The user said this with the yes that starts the agent on “${l.subject}”. Pass it on to that one: ${words}` : words, pictures }); void this.f.send(); }
        return this.began();
      }
      // The next look sees how it stands, and asks again if it is still so.
      this.s.noteLaunch(l.pane, { card: "", told: "" });
      return say("failed", `${l.told === "trust" ? "Your yes could not be given" : "It could not be started again"}: ${r.why}`);
    }
    if (l.told === "late") { this.s.noteLaunch(l.pane, { told: "left" }); return say("failed", "Its agent has not started"); }
    // First the words that waited for it, or they would start the next one.
    if (!l.subject) for (const d of this.s.waiting()) if (d.topic === l.topic && !this.f.live(l.topic).some(a => a.id === d.agent)) this.s.mark(d.id, "failed", REFUSED);
    const r = await this.f.agents.trust(l.pane, "", false);
    this.s.noteLaunch(l.pane, { told: "left" });
    say("failed", r.ok ? "You don't trust its folder, so nothing was started" : `You don't trust its folder, but its tab could not be closed: ${r.why}`);
  }
}
