//! Several agents on one topic. The first has the whole of it and lands the work. Each other one has a part, named by its subject: it works in a worktree of its
//! own and hands what it made to the first. The assistant decides when words come, since it has read them; an agent can also give away a part of its own work.
import { answerOf, cut } from "./assistant/picture";
import type { Fetch } from "./fetch";
import type { Store } from "./store/store";
import type { Agent, Id, Message } from "./store/types";
import { unwait, waitsIn } from "./waits";

/** Agents at work on one topic, the first one too. */
export const MOST = 3;
/** fork: a copy that knows all the first one knows. fresh: one that starts from a brief. */
export const HOWS = ["fork", "fresh"] as const;
export type How = (typeof HOWS)[number];
export interface NewPart { subject: string; how: How; /** The user's own words, "" when an agent gives the part away. */ typed: string; /** What the assistant or that agent wrote. */ words: string; pictures: string[]; /** One of the settings' agents, "" for the usual one. A copy runs on what the first one does. */ runner: string }
/** What an agent asked for with its tool, until Fetch takes it up. */
export interface Wanted { agent: Id; subject: string; how: How; words: string; at: number }

const MIN = 60_000;
/** One that is finished stays this long, for what the first still has to say about it. */
const STAYS = 10 * MIN;
/** How long a tab has to say that it took up its agent, and then the agent to show up: the user may first have to trust the folder. */
const TAKES = 30_000, COMES = 10 * MIN;
/** What was asked for longer ago is no longer what the agent stands before. */
const LATE = 30 * MIN;
/** A part nobody heard of for this long is no longer named. */
const OLD = 7 * 24 * 60 * MIN;

/** What the line of a new agent holds. The line is "doing" until that agent has shown up, so a start that Fetch was closed in is not forgotten. */
interface Begun { subject: string; typed: string; words: string; pictures: string[]; copy?: boolean }

export const wanted = (s: Store) => s.kept<Wanted[]>("parts", []);
export const want = (s: Store, w: Wanted) => s.db.change(() => s.keep("parts", [...wanted(s), w]));
/** A subject as it is shown and named: one line, and nothing a program reads as a flag. */
export const subjectOf = (said: string) => cut(said.replace(/\s+/g, " ").replace(/^[\s-]+/, "").trim(), 60);

export class Crew {
  /** Lines whose agent is being started, or taken back, at this moment. */
  private busy = new Set<Id>();
  /** Finished ones that could not be closed, and when to try again. */
  private stuck = new Map<Id, number>();
  private closing = false;
  private ended = false;
  constructor(private readonly f: Fetch) {}
  private get s() { return this.f.store; }

  /** The agent words to a topic go to: one that lives, the busy one first; else the one last heard of. One with a part only when nobody has the whole. Nobody when
   * the topic was archived and none of its agents has a tab any more. */
  first(topic: Id): Agent | null {
    const here = new Set(this.f.live(topic).map(l => l.id)), on = this.s.workersOn(topic).filter(a => here.has(a.id) || !this.s.retired(a.id)), whole = on.filter(a => !a.subject), of = whole.length ? whole : on;
    const rank = { working: 0, needs: 1, idle: 2, asleep: 3 }, live = this.f.live(topic).filter(l => of.some(a => a.id === l.id)).sort((a, b) => rank[a.state] - rank[b.state] || b.since - a.since)[0];
    return (live ? of.find(a => a.id === live.id) : of.sort((a, b) => b.seen - a.seen)[0]) ?? null;
  }
  /** Those with a part that is not over. One whose tab was closed is out of it, until words pick it up again. */
  parts(topic: Id): Agent[] { const here = new Set(this.f.live(topic).map(l => l.id)); return this.s.agentsOn(topic).filter(a => a.subject && !a.over && here.has(a.id)); }
  /** Everyone on a topic that has more than one, the first one first. Empty when one has all of it. */
  on(topic: Id): Agent[] { const parts = this.parts(topic), first = parts.length ? this.first(topic) : null; return first && !first.subject ? [first, ...parts] : parts; }
  /** Whether as many are on it, or on their way, as may be. `line` is not counted. */
  full(topic: Id, line: Id = "") { return +!!this.first(topic) + this.parts(topic).length + this.s.partsComing().filter(m => m.id !== line && m.about.includes(topic) && !this.s.begunBy(m.id)).length >= MOST; }
  /** As `on`, with those whose tab was closed: words about their part pick them up again. By topic, only where there are parts. */
  named(): Map<Id, Agent[]> {
    const now = this.s.clock(), parts = this.s.agents().filter(a => a.subject && !a.over && now - a.seen < OLD && !this.s.topic(a.topic)?.closed && (!this.s.retired(a.id) || this.f.live(a.topic).some(l => l.id === a.id)));
    return new Map([...Map.groupBy(parts, a => a.topic)].map(([topic, on]) => { const first = this.first(topic); return [topic, first && !first.subject ? [first, ...on] : on]; }));
  }

  /** Puts another agent on a topic. `m` is its line in the log, which can take it back. */
  async begin(topic: Id, p: NewPart, m: Message, giver: Agent | null = null): Promise<{ ok: boolean; note: string }> {
    const t = this.s.topic(topic)!, first = giver ?? this.first(topic), fail = (why: string) => { this.fail(m.id, why, false); return { ok: false, note: why }; };
    if (this.full(topic, m.id)) return fail(`${MOST} agents are on it already`);
    if (!first) return fail("no agent is on it that another could work beside");
    const copy = p.how === "fork" && this.f.agents.copies(first.id), folder = this.s.projects().find(x => x.id === t.project)?.home || t.folder || first.folder;
    this.s.amend(m.id, { part: { subject: p.subject, typed: p.typed, words: p.words, pictures: p.pictures, copy } satisfies Begun });
    this.busy.add(m.id);
    try {
      const r = await this.f.startAgent({ topic, folder, runner: p.runner || this.f.o.settings().default, prompt: await this.brief(topic, p, first, copy, !!giver), pictures: p.pictures, part: { subject: p.subject, began: m.id }, ...(copy && { copy: first.id }) });
      if (this.ended) return { ok: false, note: "Fetch was closed" };
      if (!r.ok) return fail(r.why);
      const why = [p.how === "fork" && !copy && "the first one's session can't be copied, so it starts from a brief", r.note].filter(Boolean).join(". ");
      this.s.amend(m.id, { opened: this.s.clock(), ...(why && { why }) });
      return { ok: true, note: `It is starting${copy ? " as a copy of the first one" : ""}, and the first one is told. ${why}`.trim() };
    } catch (e) { return this.ended ? { ok: false, note: "Fetch was closed" } : fail((e as Error).message); }
    finally { this.busy.delete(m.id); if (!this.ended) this.settle(); }
  }
  /** Brings the lines of new agents in line with what became of them. */
  private settle() {
    const now = this.s.clock();
    for (const m of this.s.partsComing()) {
      if (this.busy.has(m.id)) continue;
      const a = this.s.begunBy(m.id), p = m.data.part as Begun, tab = this.s.launchOf(m.id);
      if (!a) {
        // The user is asked about its folder.
        if (this.s.launchAsks(m.id)) continue;
        if (tab ? now - tab >= COMES : now - Number(m.data.opened ?? m.at) >= TAKES) this.fail(m.id, m.data.opened ? "its tab opened, but no agent came up in it" : "Fetch was closed while it was being started", true);
        continue;
      }
      const first = this.s.agent(String(m.data.giver ?? "")) ?? this.first(a.topic);
      this.s.db.change(() => {
        this.s.amend(m.id, { state: "done", opened: undefined });
        if (first && first.id !== a.id) this.s.send({ topic: a.topic, agent: first.id, auto: true, text: `Another agent now works beside you on this topic, on “${p.subject}”${p.copy ? ", as a copy of you made just now" : ""}. Leave that part to it and go on with yours; this needs no answer. It works in a worktree of its own and lands nothing: when its part is ready it sends you the branch, and you land it and tell the user. It also sends you its lines for documents that all work writes to. You reach it with tell_agent, to: "${p.subject}".` });
      });
      void this.f.send();
    }
  }
  /** A start that came to nothing. The part stays with the agent that gave it away; when the assistant can no longer hear of it, the first agent gets the user's words. */
  private fail(line: Id, why: string, late: boolean) {
    const m = this.s.message(line)!, p = m.data.part as Begun | undefined, giver = this.s.agent(String(m.data.giver ?? "")), topic = m.about[0]!;
    this.s.db.change(() => {
      this.s.amend(line, { state: "failed", why, part: undefined, opened: undefined });
      if (giver) this.refuse(giver, topic, String(m.data.subject), why);
      else if (late && p) this.handOver(m, p, `The agent that was to take “${p.subject}” beside you never came up. That part is yours.`);
    });
    void this.f.send();
  }
  private refuse(a: Agent, topic: Id, subject: string, why: string) { this.s.send({ topic, agent: a.id, auto: true, text: `No other agent was started on “${subject}”: ${why}. That part is still yours.` }); }
  /** The first agent gets a part with all that was said about it, as a line of its own. */
  private handOver(m: Message, p: Begun, how: string) {
    const topic = m.about[0]!, first = this.first(topic), given = !!m.data.giver;
    if (!first || first.began === m.id) return null;
    const text = [how, p.typed.trim() && `The user's words were:\n${quoted(p.typed)}`, p.words.trim() && `${p.typed.trim() ? "With them went" : "What it was to do"}:\n${given ? barred(p.words) : p.words}`].filter(Boolean).join("\n\n");
    const line = this.s.say({ who: "fetch", kind: "act", chat: m.chat, text: `Gave “${p.subject}” to the first agent`, about: [topic], data: { state: "doing", do: "tell", detail: text } });
    this.s.amend(line.id, { delivery: this.s.send({ topic, agent: first.id, text, message: line.id, pictures: p.pictures }) });
    return first;
  }

  private async brief(topic: Id, p: NewPart, first: Agent, copy: boolean, given: boolean): Promise<string> {
    const t = this.s.topic(topic)!, on = this.on(topic), others = on.length ? on : [first];
    const each = await Promise.all(others.map(async a => {
      const files = await this.f.agents.changed(a.id).catch(() => []), task = this.s.tasks({ topic }).find(k => k.agent === a.id);
      return `- ${a.subject ? `“${a.subject}”` : "The first agent"} (${a.id}), started in ${a.folder || "a folder that is not known"}${task ? `. On: ${cut(plain([task.title, task.now].filter(Boolean).join(", ")), 200)}` : ""}${files.length ? `\n  Files it changed lately: ${files.map(plain).join(", ")}` : ""}`;
    }));
    const told = this.s.chat(topic, { n: 60 }).filter(m => m.kind === "settled").slice(-12);
    return [
      copy ? `From here on you are another agent: a copy of the one whose session this was until now (${first.id}). That one goes on with everything it had under way. Its current step, its task, its waits, runs, workers, worktrees and open questions are its own; none of it is yours to finish, stop or report, however this session looks to you. Yours is one part of the topic “${plain(t.title)}”: ${p.subject}.`
        : `You are another agent on the topic “${plain(t.title)}” (${topic}), beside the one that has the whole of it. Yours is one part: ${p.subject}.`,
      p.typed.trim() && `The user's own words:\n${quoted(p.typed)}`,
      p.words.trim() && `${given ? "The first agent gives you this part of its work" : "From the assistant"}:\n${given ? barred(p.words) : p.words}`,
      !copy && [t.goal && `The whole topic is done when: ${plain(t.goal)}`, t.status && `Where it stands: ${plain(t.status)}`, told.length && `What the user decided on it, newest last:\n${told.map(m => `- Asked “${cut(plain(String(m.data.question ?? "")), 200)}”: ${cut(plain(answerOf(this.s.question(m.card)!) || m.text), 300)}`).join("\n")}`].filter(Boolean).join("\n\n"),
      `Who else is on it:\n${each.join("\n")}`,
      BESIDE,
    ].filter(Boolean).join("\n\n");
  }

  /** Called at every change of the store or the agents, and once in a while. */
  look() {
    // Before they were seen, nobody is there and nothing can be started.
    if (this.ended || this.f.agents.trouble()) return;
    this.settle();
    if (wanted(this.s).length) {
      const lines = this.s.db.change(() => { const all = wanted(this.s); this.s.keep("parts", []); return all.flatMap(w => this.take(w) ?? []); });
      for (const { m, w, a } of lines) void this.f.under(this.begin(a.topic, { subject: w.subject, how: w.how, typed: "", words: w.words, pictures: [], runner: "" }, m, a));
      void this.f.send();
    }
    // Agents write to each other from their own programs.
    if (this.s.waiting().some(d => d.sender && !d.tries)) void this.f.send();
    void this.close();
  }
  /** Fetch closes. What is under way is found again in the log. */
  end() { this.ended = true; }
  /** An agent gives a part of its own work to another: its line in the log, or a no to that agent. */
  private take(w: Wanted): { m: Message; w: Wanted; a: Agent } | null {
    const a = this.s.agent(w.agent), t = a && this.s.topic(a.topic);
    if (!a || !t || t.closed) return null;
    const why = this.s.clock() - w.at > LATE ? "Fetch was closed when you asked" : this.full(t.id) ? `${MOST} agents are on it already` : "";
    if (why) { this.refuse(a, t.id, w.subject, why); return null; }
    return { w, a, m: this.s.say({ who: "fetch", kind: "act", chat: t.id, text: `Its agent gave a part to another one: ${w.subject}`, about: [t.id], data: { state: "doing", do: "second", detail: w.words, giver: a.id, subject: w.subject } }) };
  }
  /** One that is finished leaves Corgi after a while, so it is not one more tab. Words to it pick its session up again. */
  private async close() {
    if (this.closing || this.f.agents.trouble()) return;
    this.closing = true;
    try {
      for (const a of this.s.agents()) {
        const now = this.s.clock(), l = a.over ? this.f.agents.now().find(l => l.id === a.id) : undefined;
        if (!l || (l.state !== "idle" && l.state !== "asleep") || now - Math.max(a.over, l.state === "idle" ? l.since : 0) < STAYS || now < (this.stuck.get(a.id) ?? 0)) continue;
        if (this.s.open().some(q => q.agent === a.id) || this.f.waits.of(a.id).length || this.s.waiting().some(d => d.agent === a.id)) continue;
        this.stuck.set(a.id, now + 5 * MIN);
        await this.f.agents.shut({ agents: [a.id], shells: [] });
        if (this.ended) return;
      }
    } catch {} // The next look tries again.
    finally { this.closing = false; }
  }

  /** Takes a part back: its agent stops for good, and the first one has the words. */
  async undo(m: Message): Promise<void> {
    if (this.busy.has(m.id)) throw Error("It is being undone already.");
    this.busy.add(m.id);
    try {
      const a = this.s.begunBy(m.id), p = m.data.part as Begun;
      if (!a || a.over) throw Error("Its part is finished already.");
      if (this.f.agents.trouble()) throw Error("The agents can't be seen right now. Try again in a moment.");
      if (this.f.live(a.topic).some(l => l.id === a.id && l.state !== "asleep")) { const r = await this.f.agents.stop(a.id); if (!r.ok) throw Error(r.why); }
      this.s.db.change(() => {
        // It may have finished while it was being stopped.
        if (this.s.message(m.id)!.data.state !== "done" || this.s.agent(a.id)!.over) return;
        this.s.partOver(a.id);
        this.s.amend(m.id, { state: "stopped", part: undefined });
        // Nothing wakes it any more: what it waited for and asked is the first one's now.
        unwait(this.s, this.f.waits.of(a.id).map(w => w.id));
        for (const q of this.s.open()) if (q.agent === a.id) this.s.withdraw(q.id, a.id);
        for (const t of this.s.tasks({ topic: a.topic })) if (t.agent === a.id && !t.ended) this.s.endTask(t.id, "dropped");
        const first = this.handOver(m, p, `The user stopped the other agent on “${p.subject}”. That part is yours now. What it has so far is in its worktree, if it made one: \`git worktree list\` shows it.`);
        this.s.passTo(a.id, first?.id ?? "");
      });
      void this.f.send();
    } finally { this.busy.delete(m.id); }
  }

  /** Makes a part a topic of its own, with the agent that has it. */
  split(agent: Agent, title: string, goal: string): Id {
    const old = this.s.topic(agent.topic)!, first = this.first(old.id), subject = agent.subject;
    const id = this.s.db.change(() => {
      const t = this.s.makeTopic({ title, titledBy: "fetch", goal, from: old.id, folder: agent.folder || old.folder, project: old.project }), was = agent.began && this.s.message(agent.began);
      this.s.move(agent.id, t.id);
      this.s.bring(agent.id);
      this.s.keep("waits", waitsIn(this.s).map(w => (w.agent === agent.id ? { ...w, topic: t.id } : w)));
      if (was) this.s.amend(was.id, { part: undefined });
      this.s.send({ topic: t.id, agent: agent.id, auto: true, text: `Your part, “${subject}”, is now a topic of its own: “${title}” (${t.id}).${goal ? ` Done means: ${goal}` : ""} You are its first agent. From now on you land your own work, in step with the other agent where you share files, and report to the user yourself.` });
      if (first && first.id !== agent.id) this.s.send({ topic: old.id, agent: first.id, auto: true, text: `“${subject}” is now a topic of its own, “${title}” (${t.id}). Its agent lands its own work and reports by itself. This needs no answer.` });
      return t.id;
    });
    void this.f.send();
    return id;
  }
}

const quoted = (s: string) => s.split("\n").map(l => "> " + l).join("\n");
/** An agent's own words, so that no line of them can pass for the user's or for Fetch's. */
const barred = (s: string) => s.split("\n").map(l => "| " + l).join("\n");
const plain = (s: string) => s.replace(/\s+/g, " ").trim();

const BESIDE = `How you work side by side:
- Before you change a file, make a git worktree and a branch of your own for this part, the way this project does it, and work only there. Where there can be only one of something (a checkout a program needs, a device), agree with the first agent who has it when.
- Leave alone what the others are changing, and documents that all work writes to, such as changelogs and design documents. Send the first agent your lines for those.
- You land nothing: no merge into the main branch and no release. When your part is finished and checked, commit it on your branch and send it to the first agent with tell_agent and finished: true. Say which branch, what changed, how you checked it and what is left. The first agent lands it and tells the user, so file no report for that.
- tell_agent reaches the others at any time, to: "first" or a subject. Where you don't have that tool, the command \`fetch tell\` does the same.

The user does not follow this session. Settle what you can yourself. What only they can decide you ask them yourself, each as its own question with your recommendation. Ask before anything that spends money, is public, or cannot be undone. Keep your part as a task with its steps, so they can see how far it is. Report to them only when you are stuck.`;
