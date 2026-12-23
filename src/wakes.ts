//! News an agent needs to go on and that nothing else may bring it: a run of its own ended, or is in trouble, while the agent was at rest. Its own timers,
//! shells and notices die with its program or miss a run; this holds each piece until the agent has had a turn after it, and wakes it when it had none.
import type { Fetch } from "./fetch";
import type { Id } from "./store/types";

export interface News {
  key: string;
  agent: Id;
  at: number;
  /** done and failed: something it may wait for has ended. trouble: it has not, and needs a look. left: it stopped with work left, and nothing holds that. */
  kind: "done" | "failed" | "trouble" | "left";
  /** In a few words, for the user: "the run X ended". */
  short: string;
  /** The whole of it, for the agent. */
  words: string;
  /** The agent asked Fetch for it. Then it is told at once, whatever it does. */
  asked?: boolean;
}
interface Kept extends News { /** The words that told it, and how often it was tried. */ told?: { delivery: Id; tries: number } }

const MIN = 60_000;
/** What the agent set up for itself mostly tells it within this time. */
const GRACE = 5 * MIN;
/** While others of its runs go on, one message for all of them is better than one for each. A failure doesn't wait. */
const TOGETHER = 15 * MIN;
/** Something of its own in the background is mostly what waits for the news, but it can also wait for what never comes. */
const OWN = 2 * 60 * MIN;
/** Words that Corgi took show as a turn by then. */
const BEGIN = 3 * MIN;
const TRIES = 2, SEEN = 1000;
/** Work left is worth a word only while it is fresh. After a night with Fetch closed, the user has gone on by themselves. */
const FRESH = 60 * MIN;

const TAIL = "You were at rest and have had no turn since, so nothing may have told you. If work of yours was waiting for this, go on with it now. If not, just end your turn; it needs no report.";
const ASKED = "You asked Fetch to look after this with `wait`, and that wait is over. Go on with the work it held up. If nothing does any more, just end your turn; it needs no report.";
const LEFT = "If it is yours to do, do it now. If something else holds it up, hand that to Fetch with `wait`. If you need the user for it, ask them on a card. If it is done or no longer wanted, just end your turn; it needs no report.";
const tail = (news: News[]) => (news.every(k => k.asked) ? ASKED : news.every(k => k.asked || k.kind === "left") ? LEFT : TAIL);

export class Wakes {
  private looking = false;
  private again = false;
  private closed = false;
  constructor(private readonly f: Fetch) {}
  private get s() { return this.f.store; }
  private get all() { return this.s.kept<Kept[]>("wakes", []); }
  private put(change: (all: Kept[]) => Kept[]) { this.s.db.change(() => this.s.keep("wakes", change(this.all))); }
  private drop(keys: string[]) { if (keys.length) this.put(all => all.filter(k => !keys.includes(k.key))); }

  add(n: News) {
    const seen = this.s.kept<string[]>("wakes-seen", []);
    if (seen.includes(n.key) || !this.s.agent(n.agent)) return;
    this.s.db.change(() => { this.s.keep("wakes-seen", [...seen, n.key].slice(-SEEN)); this.put(all => [...all, n]); });
  }
  /** An agent ended its turn, and by its own words work of its own is left. It hears so once: when it stops again after that, it has thought about it. */
  left(agent: Id, at: number, what: string) {
    const last = this.s.deliveriesTo(agent).findLast(d => d.state === "sent" || d.state === "arrived")?.id;
    if (this.old(at) || (last && last === this.s.kept<Record<Id, Id>>("nudged", {})[agent])) return;
    this.add({ key: `left ${agent} ${at}`, agent, at, kind: "left", short: `it stopped with work left: ${what}`, words: `You ended your turn with work left, by your own words: ${what}. Fetch knows of nothing that will move it on: no run of yours, no wait, no question to the user.` });
  }
  private old(at: number) { return this.s.clock() - at > FRESH; }
  /** Whether something will move its work on: the user, a run it follows, a wait, or words on their way. */
  private held(agent: Id, topic: Id) {
    const s = this.s, own = ["agent", "checklist", "fetch"];
    return this.f.waits.of(agent).length > 0 || s.open().some(q => q.agent === agent) || s.waiting().some(d => d.topic === topic) || s.held().some(m => m.about.includes(topic))
      || s.tasks({ topic }).some(t => (!t.agent || t.agent === agent) && (t.waits?.on === "you" || !own.includes(t.source)));
  }

  /** It is no longer worth telling. When it comes back it counts again, unless it was told. */
  over(key: string) {
    const k = this.all.find(k => k.key === key);
    if (k) this.s.db.change(() => { this.drop([key]); if (!k.told) this.s.keep("wakes-seen", this.s.kept<string[]>("wakes-seen", []).filter(s => s !== key)); });
  }

  /** Called at every change of the agents, and once in a while. */
  async look() {
    this.again = true;
    if (this.looking || this.closed) return;
    this.looking = true;
    try { while (this.again && !this.closed && !this.f.agents.trouble()) { this.again = false; for (const agent of new Set(this.all.map(k => k.agent))) if (!this.closed) await this.see(agent); } } finally { this.looking = false; }
  }

  close() { this.closed = true; }

  private async see(agent: Id) {
    const now = this.s.clock(), topic = this.s.topic(this.s.agent(agent)?.topic ?? ""), live = () => this.f.agents.now().find(l => l.id === agent), l = live(), mine = () => this.all.filter(k => k.agent === agent);
    // Cleared or done: nothing is waited for there.
    if (!topic || topic.closed) return this.drop(mine().map(k => k.key));
    // One whose part is over goes on only with what it asked for itself.
    if (this.s.agent(agent)!.over) this.drop(mine().filter(k => !k.asked).map(k => k.key));
    const turn = l?.state === "working" ? now : (await this.f.agents.lastWords(agent).catch(() => null))?.at ?? 0;
    if (this.closed) return;
    this.drop(mine().filter(k => { const d = k.told && this.s.delivery(k.told.delivery); return k.told ? !d || (d.state !== "waiting" && turn > d.changed) : !k.asked && (k.kind === "left" ? turn > k.at : turn >= k.at); }).map(k => k.key));
    const fresh = (k: Kept) => k.kind === "left" && !k.told, spare = () => this.drop(mine().filter(fresh).map(k => k.key));
    if (mine().some(fresh) && (!l || this.held(agent, topic.id) || mine().some(k => k.kind !== "left" && !k.told) || mine().some(k => fresh(k) && this.old(k.at)))) spare();
    const left = mine(), told = left.filter(k => k.told), last = told[0] && this.s.delivery(told[0].told!.delivery)!;
    if (last) {
      if (last.state === "waiting" || (last.state !== "failed" && now - last.changed < BEGIN)) return;
      // One word for a stop, whatever became of it.
      if (told.every(k => k.kind === "left")) return this.drop(told.map(k => k.key));
      if (last.state === "failed" || told[0]!.told!.tries >= TRIES) return this.giveUp(told, topic.id, last.state === "failed" ? last.why : "it was told twice, but began no turn");
    }
    const news = left.filter(k => !k.told), first = Math.min(...news.map(k => k.at)), due = news.filter(k => k.asked || now - k.at >= GRACE), asked = due.some(k => k.asked);
    if (!told.length && !due.length) return;
    // Its tab was closed. Opening it again for this would be a surprise, so the user hears of it.
    if (!l) return this.giveUp(left, topic.id, "its agent's tab is closed. Words to the topic pick its session up again");
    // One that stopped for the user's own hand goes on by that, and one that was just sent words by those.
    const free = () => { const state = live()?.state ?? "needs"; return state !== "needs" && (asked || (state !== "working" && !this.s.justSent(agent, BEGIN))) && !this.s.topic(topic.id)?.closed; };
    if (!free()) return;
    const trouble = due.some(k => k.kind === "trouble"), goes = () => this.s.tasks({ topic: topic.id }).some(t => t.agent === agent && !t.ended && !["agent", "checklist", "fetch"].includes(t.source));
    if (!told.length && !asked && !trouble && !due.some(k => k.kind === "failed") && now - first < TOGETHER && goes()) return;
    const at = await this.f.agents.stands(agent);
    // What it has in the background wakes it by itself.
    if (at.ok && at.how === "own" && due.some(fresh)) { spare(); this.again = true; return; }
    if (this.closed || !at.ok || (at.how === "busy" && !asked) || at.how === "gone" || (at.how === "own" && !told.length && !asked && !trouble && now - first < OWN)) return;
    // Corgi took a moment to say so.
    if (!free()) return;
    this.tell(agent, topic.id, mine());
  }

  private tell(agent: Id, topic: Id, news: Kept[]) {
    if (!news.length) return;
    const fresh = news.filter(k => !k.told), text = [...news.map(k => k.words), "", tail(news)].join("\n"), tries = Math.max(0, ...news.map(k => k.told?.tries ?? 0)) + 1;
    this.s.db.change(() => {
      const delivery = this.s.send({ topic, agent, text, auto: true }), keys = news.map(k => k.key);
      this.put(all => all.map(k => (keys.includes(k.key) ? { ...k, told: { delivery, tries } } : k)));
      if (news.some(k => k.kind === "left")) this.s.keep("nudged", { ...this.s.kept("nudged", {}), [agent]: delivery });
      if (fresh.length) this.s.say({ who: "fetch", kind: "act", chat: topic, text: `Told its agent: ${fresh.map(k => k.short).join("; ")}`, about: [topic], data: { state: "done", do: "tell", detail: fresh.map(k => k.words).join("\n") } });
    });
    void this.f.under(this.f.agents.deliver());
  }
  private giveUp(news: Kept[], topic: Id, why: string) {
    this.s.db.change(() => {
      this.drop(news.map(k => k.key));
      this.s.say({ who: "fetch", kind: "act", text: `Couldn't tell ${this.s.topic(topic)!.title}: ${news.map(k => k.short).join("; ")}`, about: [topic], data: { state: "failed", do: "tell", why, detail: news.map(k => k.words).join("\n") } });
    });
  }
}
