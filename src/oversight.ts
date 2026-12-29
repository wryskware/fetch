//! Tells the planners what came up in the work they oversee: a question of an agent, a piece that is finished or stands still, a line the user changed while agents go
//! by it. Each of these costs a turn of the planner's, so nothing else wakes it; the rest it reads with the next of them. What it then does is in `oversee.ts`.
//! What is due is worked out from the store each time, so a restart of Fetch loses nothing, and nothing waits on a planner that is slow or can't be had.
import { cut } from "./assistant/picture";
import type { Fetch } from "./fetch";
import { atWork, BACKS, letThrough, toldOf, unaware, wording } from "./oversee";
import { isPlan, nameOf, news, pieces, points, saw } from "./plan";
import { isRun, type Agent, type Id, type Point, type Topic } from "./store/types";

const MIN = 60_000, HOUR = 60 * MIN;
/** An agent that rests this long and hasn't said that it is finished stands still. Fetch's own word to it, that work of its is left, has had its time by then. */
const RESTS = 15 * MIN;
/** One that works this long with nothing to show for it does too. */
const STILL = HOUR;
/** The user mostly changes several lines, one after another. */
const SETTLES = MIN;
/** A planner that has read of a finished piece and rests again looks no more by itself. */
const LOOKS = 10 * MIN;
/** Not in the middle of a talk: so long after the user's last words another planner may take over. */
const QUIET = 30 * MIN;
/** From so much on that a session holds, each of its turns costs more than a new one that begins with the plan. After a hand-off sooner, as the talk before it is over. */
const LONG = 150_000, HANDED = 60_000;
/** So often one thing is brought to a planner before Fetch does without it, and so often in a row the same piece standing still. */
const TRIES = 2, AGAIN = 2, ROW = 3 * HOUR;

/** One thing the planner has to know. `key` never means another. */
interface Call { key: string; kind: "asks" | "over" | "still" | "changed"; piece?: Point; card?: Id; words: string }
interface Told { at: number; tries: number; /** The words that told it, "" when it began with them. */ delivery: Id }

export class Oversight {
  private busy = new Set<Id>();
  private timer: Timer | undefined;
  private ended = false;
  private again = false;
  private looking: Promise<void> | null = null;
  constructor(private readonly f: Fetch) {}
  private get s() { return this.f.store; }
  /** A planner from before this could be done has neither the tool nor the words for it. */
  start() { if (!this.s.kept("overseesFrom", 0)) this.s.keep("overseesFrom", this.s.clock()); }
  end() { this.ended = true; clearTimeout(this.timer); }

  private get told() { return this.s.kept<Record<string, Told>>("overseen", {}); }
  private tell(keys: string[], t: Told | null) {
    this.s.db.change(() => {
      const all = { ...this.told };
      for (const k of keys) { delete all[k]; if (t) all[k] = t; }
      this.s.keep("overseen", Object.fromEntries(Object.entries(all).slice(-400)));
    });
  }

  /** Called at every change of the store or the agents, and once in a while. */
  look(): Promise<void> {
    this.again = true;
    return this.looking ??= (async () => {
      try { while (this.again && !this.ended) { this.again = false; await this.round(); } } catch (e) { console.error(e); } finally { this.looking = null; }
    })();
  }
  private async round() {
    const s = this.s, now = s.clock();
    // When a question is the user's after all, the page has to hear of it.
    const next = Math.min(...s.open().filter(q => q.held > now).map(q => q.held));
    clearTimeout(this.timer);
    if (next < Infinity) this.timer = setTimeout(() => { if (!this.ended) { this.f.changed(); void this.look(); } }, Math.max(50, next - now + 20));
    if (this.f.trouble()) return;
    for (const t of s.topics()) if (isPlan(t) && !t.closed && !this.busy.has(t.id)) {
      const on = pieces(s, t.id).filter(p => atWork(s, p) || this.failed(p));
      if (!on.length) continue;
      const calls = await this.due(t, on);
      if (this.ended) return;
      const told = this.told, fresh = calls.filter(c => !told[c.key]);
      for (const c of calls) if (told[c.key]) this.after(t, c, told[c.key]!);
      if (!fresh.length || this.coming(t.id)) continue;
      this.busy.add(t.id);
      void this.f.under(this.bring(t, fresh).catch(e => { console.error(e); }).finally(() => { this.busy.delete(t.id); if (!this.ended) void this.look(); }));
    }
  }
  private failed(p: Point) { return !p.over && !!p.go && !!p.line && this.s.message(p.line)?.data.state === "failed"; }

  /** Its first agent is on its way. A start counts as one for a while after the session is there. */
  coming(topic: Id) { return !this.f.live(topic).length && this.f.agents.starting(topic); }

  // ---- what is due ----

  private async due(t: Topic, on: Point[]): Promise<Call[]> {
    const s = this.s, now = s.clock(), out: Call[] = [], open = s.open();
    for (const p of on) {
      const name = `${nameOf(p)}, “${p.text}”`;
      for (const q of open) if (p.topic && q.topic === p.topic && q.held > now) out.push({ key: `asks ${q.id} ${q.asked.rev}`, kind: "asks", piece: p, card: q.id, words: `${name}: its agent asks. This is card ${q.id}. In ${Math.max(1, Math.round((q.held - now) / MIN))} min the user gets it as it is.\n${wording(q)}` });
      if (p.over) out.push({ key: `over ${p.id} ${p.over}`, kind: "over", piece: p, words: "" });
      else { const why = await this.still(p); if (why) out.push({ key: `still ${p.id} ${why.since}`, kind: "still", piece: p, words: `${name}: ${why.says}.` }); }
    }
    // What the user changes on the page they say to nobody.
    const seen = s.kept<Record<Id, number>>("planSeen", {})[t.id] ?? 0, theirs = Math.max(s.kept<Record<Id, number>>("goalBy", {})[t.id] ?? 0, ...points(s, t.id, true).filter(p => p.who === "you" && (p.list === "decided" || p.list === "open")).map(p => Math.max(p.changed, p.gone)));
    if (theirs > seen && now - theirs >= SETTLES && unaware(s, t.id).length) out.push({ key: `changed ${t.id} ${theirs}`, kind: "changed", words: "" });
    return out;
  }
  /** Why a piece stands still, and since when, null when it doesn't or when something will move it on. */
  private async still(p: Point): Promise<{ since: number; says: string } | null> {
    const s = this.s, now = s.clock(), line = s.message(p.line)!;
    if (this.failed(p)) return now - line.at < HOUR ? { since: line.at, says: `it didn't start: ${String(line.data.why || "no reason is known")}` } : null;
    const live = this.f.live(p.topic), tasks = s.tasks({ topic: p.topic }), agents = s.agentsOn(p.topic);
    if (line.data.state !== "done" || s.open().some(q => q.topic === p.topic) || s.waiting().some(d => d.topic === p.topic) || this.coming(p.topic) || s.launches().some(l => l.topic === p.topic)) return null;
    // A permission prompt is for the user's own hand, and shows as that.
    if (live.some(l => l.state === "needs" || this.f.waits.of(l.id).length) || tasks.some(k => isRun(k) || k.waits?.on === "you")) return null;
    // That it waits for something it only says, so it is believed for as long as one that works.
    const works = live.some(l => l.state === "working"), long = works || tasks.some(k => k.waits) ? STILL : RESTS, known = Math.max(line.at, ...tasks.map(t => t.moved), ...live.filter(l => !works || l.state !== "working").map(l => l.since), ...agents.map(a => Math.max(0, ...s.deliveriesTo(a.id, 3).map(d => d.changed))));
    if (now - known < long) return null;
    const words = await Promise.all(agents.map(a => this.f.agents.lastWords(a.id).catch(() => null))), moved = Math.max(known, ...words.map(w => w?.at ?? 0));
    if (now - moved < long) return null;
    if (works) return { since: moved, says: `its agent has worked for ${Math.floor((now - moved) / MIN)} minutes with nothing to show for it, neither a word nor a step` };
    for (const l of live) { const at = await this.f.agents.stands(l.id); if (!at.ok || at.how === "busy" || (at.how === "own" && now - moved < STILL)) return null; }
    const last = words.filter(w => w?.text).sort((a, b) => b!.at - a!.at)[0];
    return { since: moved, says: `${live.length ? "its agent stopped" : "its agent's tab is closed"} and hasn't said that it is finished${last ? `. The last it wrote: “${cut(last.text.replace(/\s+/g, " "), 600)}”` : ""}` };
  }

  // ---- telling it ----

  private async bring(t: Topic, calls: Call[]) {
    const s = this.s, still = s.kept<Record<Id, { at: number; n: number }>>("stillTold", {}), now = s.clock();
    // The same piece again and again: the planner knows, and has told the user.
    const row = (c: Call) => { const was = still[c.piece!.id]; return was && now - was.at < ROW ? was.n : 0; };
    const over = calls.filter(c => c.kind === "still" && row(c) >= AGAIN), rest = calls.filter(c => !over.includes(c));
    if (over.length) this.tell(over.map(c => c.key), { at: now, tries: 0, delivery: "" });
    if (!rest.length) return;
    const parts: string[] = [];
    for (const c of rest) parts.push(await this.words(c, c.kind === "still" ? row(c) : 0));
    if (this.ended) return;
    await this.f.talk.inTurn(t.id, () => this.hand(t, rest, row, [...parts, WAKE].join("\n\n")));
  }
  private async hand(t: Topic, rest: Call[], row: (c: Call) => number, text: string) {
    const s = this.s;
    // One is on its way with the user's words: it is told once it is there.
    if (this.ended || this.coming(t.id)) return;
    const a = this.f.crew.first(t.id), lives = !!a && this.f.live(t.id).some(l => l.id === a.id), there = lives && !((await this.worn(t.id, a!)) && (await this.leave(a!)));
    if (this.ended) return;
    const note = (delivery: Id) => s.db.change(() => {
      for (const c of rest) this.tell([c.key], { at: s.clock(), tries: (this.tried.get(c.key) ?? 0) + 1, delivery });
      for (const c of rest) if (c.card) { const q = s.question(c.card); if (q) toldOf(s, q); }
      const them = rest.filter(c => c.kind === "still").map(c => [c.piece!.id, { at: s.clock(), n: row(c) + 1 }]);
      if (them.length) s.keep("stillTold", { ...s.kept("stillTold", {}), ...Object.fromEntries(them) });
    });
    if (there) {
      const heard = news(s, t.id), rules = this.f.planning.newRules(a);
      s.db.change(() => { note(s.send({ topic: t.id, agent: a.id, auto: true, text: [text, heard, rules].filter(Boolean).join("\n\n") })); if (heard) saw(s, t.id); });
      await this.f.agents.deliver().catch(() => {});
      return;
    }
    if (a && !lives) s.replace(a.id);
    const r = await this.f.planning.wake(s.topic(t.id)!, "", [], text);
    if (this.ended) return;
    note("");
    if (!r.ok) { if (a) s.recall([a.id]); for (const c of rest) this.without(t, c, r.why); }
  }
  /** How often each was brought, for as long as this program runs. */
  private tried = new Map<string, number>();
  private async words(c: Call, before: number): Promise<string> {
    const s = this.s, p = c.piece;
    if (c.kind === "asks") return `${c.words}\nDoes a decision in the plan settle this? Then answer with \`oversee\`: card, by, and option or words. Otherwise send it on with card and words: what the plan says to it, and what you would take. Do that first and look into the rest afterwards.`;
    if (c.kind === "changed") return `The user changed the plan on the page while agents work by it. Name the pieces it changes with \`plan\`, touches; when it changes none, leave it.`;
    if (c.kind === "still") return `${c.words}\nIts topic is ${p!.topic || "gone"}. ${this.failed(p!) ? "See what is in the way. When a line of the piece has to change, change it, and start it again as any piece." : before ? "You looked into this a short while ago, and it stands still again. Tell the user now with report_to_user: what holds it up, and what you would do." : "Look why: its topic, its files, its runs. When a word helps, send it one with `oversee`, how: tell. When it is in fact finished, check it. When only the user can help, tell them with report_to_user."}`;
    const said = s.chat(p!.topic, { n: 200 }).filter(m => m.kind === "report" && m.data.finished).at(-1), first = this.f.crew.first(p!.topic), files = first ? await this.f.agents.changed(first.id).catch(() => []) : [], t = s.topic(p!.topic), asks = s.open().filter(q => q.topic === p!.topic);
    return [`${nameOf(p!)}, “${p!.text}”: its agent says it is finished. Done means: ${p!.done}`, said && `Its words:\n${said.text.split("\n").map(l => `> ${l}`).join("\n")}`, `Its topic is ${p!.topic}${t?.folder ? `, its folder ${t.folder}` : ""}.${files.length ? ` Files it changed last: ${files.join(", ")}` : ""}`,
      asks.length > 0 && `The user still has a question of its agent's, whose answer may change it: ${asks.map(q => `“${cut(q.asked.text, 200)}”`).join(", ")}`,
      `Hold it against what done means and against each decision, and look for yourself: the changes, the pictures, the output of its tests. Then \`oversee\` with piece: how checked, or back with what is missing${p!.backs ? `. It went back ${p!.backs === 1 ? "once" : `${p!.backs} times`} already${p!.backs >= BACKS ? ", so what is missing now is the user's to know, with report_to_user" : ""}` : ""}.`].filter(Boolean).join("\n");
  }

  /** What became of something that was told. */
  private after(t: Topic, c: Call, told: Told) {
    const s = this.s, d = told.delivery ? s.delivery(told.delivery) : null;
    if (d?.state === "failed" && told.tries <= TRIES) {
      this.tried.set(c.key, told.tries);
      if (told.tries < TRIES) this.tell([c.key], null); else { this.tell([c.key], { ...told, tries: TRIES + 1 }); this.without(t, c, d.why); }
      return;
    }
    // After the last time back it told the user, and waits for their word.
    if (c.kind === "over" && c.piece!.backs >= BACKS && s.chat(t.id, { n: 60 }).some(m => m.who === "agent" && m.at > told.at)) return;
    if (c.kind !== "over" || d?.state === "waiting" || this.coming(t.id)) return;
    const busy = this.f.live(t.id).filter(l => l.state === "working" || l.state === "needs"), since = Math.max(told.at, d?.changed ?? 0, ...this.f.live(t.id).map(l => l.since));
    if (!busy.length && s.clock() - since > LOOKS) letThrough(s, c.piece!.id, "the planner didn't look at it");
  }
  /** No planner can be had, so what it should have seen to goes its way. */
  private without(t: Topic, c: Call, why: string) {
    if (c.kind === "asks") this.s.holdBack(c.card!, 0);
    else if (c.kind === "over") letThrough(this.s, c.piece!.id, `no planner could be had, as ${why}`);
    else this.s.say({ who: "fetch", kind: "act", chat: t.id, text: c.kind === "still" ? `“${c.piece!.text}” stands still, and the planner couldn't be told` : "The planner couldn't be told what you changed", about: [t.id], data: { state: "failed", do: "tell", why, detail: c.words } });
  }

  // ---- the fresh planner ----

  /** Whether another planner should take over from this one: its session has grown long, or the talk before the hand-off is all it has over a new one. Never in the
   * middle of a talk or of something it does. */
  async worn(topic: Id, a: Agent, but: Id = ""): Promise<boolean> {
    const s = this.s, now = s.clock();
    if (!this.quiet(topic, a.id, but)) return false;
    const at = await this.f.agents.stands(a.id);
    if (!at.ok || at.how !== "free") return false;
    if (a.joined < s.kept("overseesFrom", 0)) return true;
    const holds = await this.f.agents.tokens(a.id).catch(() => 0);
    return holds > LONG || (holds > HANDED && pieces(s, topic).some(p => p.go > a.joined) && now > a.joined);
  }
  /** Whether nobody talks there or waits for a word of it, leaving out the message `but`: the user's first after a while. */
  quiet(topic: Id, agent: Id, but: Id = ""): boolean {
    const s = this.s, now = s.clock(), last = Math.max(0, ...s.chat(topic, { n: 60 }).filter(m => m.data.direct && m.id !== but && m.at > now - QUIET).map(m => m.at));
    return !last && !s.waiting().some(d => d.topic === topic) && !s.justSent(agent, LOOKS) && !this.f.live(topic).some(l => l.state === "working" || l.state === "needs");
  }
  /** Its tab goes, and nobody is sent to it any more. Its session stays where the next one can search it. false when its tab has to stay: then it stays the planner, as
   * there is only ever one. */
  async leave(a: Agent): Promise<boolean> {
    const r = await this.f.agents.shut({ agents: [a.id], shells: [] }).catch(() => null);
    if (!r || r.stay.some(x => x.agent === a.id)) return false;
    this.s.replace(a.id);
    return true;
  }
}

const WAKE = `The plan as it is now comes with the \`plan\` tool. What you write here stands in the talk: write only what the user has to know or decide. When that is nothing, as mostly, end with a single dash, –, which is not shown.`;
