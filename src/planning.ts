//! Planning threads: a topic whose one agent is the planner. The user talks to it directly and it writes the plan (`plan.ts`) beside the talk. It builds nothing;
//! once the user gives the go, the pieces of the plan become topics with agents of their own, or go to agents that are there.
import type { Fetch } from "./fetch";
import { cut } from "./assistant/picture";
import { asksForGo, asText, edit, finished, isPlan, news, overIn, ownStart, pieceOn, pieces, point, points, saw, standing, startIdea, talkOver, type Seen, type Standing } from "./plan";
import { hears, toldOf } from "./oversee";
import type { Runner } from "./settings";
import { OWN, type Agent, type Id, type Message, type Point, type Topic } from "./store/types";
import { BEGIN, begin, begun, begunFrom, bringBack, clearParked, holdsOpen, onCard, takeUp } from "./ways";

/** What a thread is called until its planner knows what it is about. */
export const NEW = "New plan";
/** One in which nothing was ever said goes again after this long. */
const EMPTY = 24 * 3600_000;

export class Planning {
  /** Pieces that are being started at this moment. */
  private busy = new Set<Id>();
  private ended = false;
  constructor(private readonly f: Fetch) {}
  private get s() { return this.f.store; }
  end() { this.ended = true; }

  /** Opens a new thread in a project. Its planner starts with the first words. */
  open(project: Id, from: Id = "", title = NEW): Id {
    const p = this.s.projects().find(p => p.id === project), topics = this.s.topics().filter(t => t.project === project), grown = this.s.topic(from);
    if (!p && !grown?.folder) throw Error(grown ? `Fetch doesn't know which project “${grown.title}” belongs to.` : "That project is gone.");
    const empty = title === NEW && topics.find(t => !t.closed && t.from === from && this.unused(t));
    if (empty) return empty.id;
    // Where its last work was, when nobody said where new work starts.
    const folder = p?.home || grown?.folder || topics.filter(t => t.folder && !isPlan(t)).sort((a, b) => b.created - a.created)[0]?.folder || p?.folders[0] || "";
    if (!folder) throw Error(`Fetch doesn't know a folder for ${p!.name} yet. Right-click the project and choose Folders.`);
    return this.s.makeTopic({ kind: "plan", title, titledBy: "agent", project, folder, from }).id;
  }
  /** Opens a thread on something that is there: a topic, or a card or words, on which its planner begins the talk itself. Nothing of it is settled or sent by that. */
  on(o: { topic?: Id; card?: Id; said?: Id; project?: Id }): Id {
    const s = this.s, q = o.card ? s.question(o.card) : null, m = q ? null : s.message(o.card || o.said || ""), offered = o.said ? (m?.data.plan as { title?: string; topic?: Id; project?: Id } | undefined) : undefined;
    if ((o.card || o.said) && !q && !m) throw Error("That is gone.");
    if (q ? q.agent === OWN : o.card && m!.kind !== "report") throw Error("That one can't be talked over.");
    if (q?.settled) throw Error("That question is no longer open.");
    const about = q ? [q.topic] : m ? (m.chat ? [m.chat] : m.about) : [], topic = s.topic(o.topic || offered?.topic || (about.length === 1 || o.card ? about[0]! : ""));
    // What a planner said is talked about where it said it.
    if (isPlan(topic) && !topic.closed) return topic.id;
    if (!o.card && !m) { if (!topic) throw Error("That topic is gone."); return this.open(topic.project, topic.id); }
    const there = o.card ? overIn(s, o.card)?.plan || begunFrom(s, { card: o.card }) : begunFrom(s, { said: o.said });
    if (there) return there;
    const piece = o.card && topic ? pieceOn(s, topic.id) : null;
    if (piece && !(piece.goes && piece.checked)) {
      if (q) { talkOver(s, q.id, piece.plan); toldOf(s, q); }
      this.tell(s.topic(piece.plan)!, onCard(s, o.card!));
      return piece.plan;
    }
    const all = [...new Set(about.map(id => s.topic(id)?.project ?? ""))], project = o.project || topic?.project || offered?.project || (all.length === 1 ? all[0]! : "");
    if (!project && !topic) throw Error("Say which project it is about.");
    const plan = s.db.change(() => {
      const id = this.open(project, topic?.id, offered?.title || (q || m ? cut(topic && o.card ? `About ${topic.title}` : "A talk before the work", 80) : NEW)), title = topic ? `“${topic.title}”` : "";
      begin(s, id, o.card ? { card: o.card } : { said: o.said });
      if (q) { talkOver(s, q.id, id); toldOf(s, q); }
      s.say({ who: "fetch", kind: "act", chat: id, text: q ? `Begun from a question of ${title}` : o.card ? `Begun from a report of ${title}` : `Begun from what ${m!.who === "you" ? "you said" : "was said"} ${m!.chat ? `about ${title}` : "in the main chat"}`, about: [id], data: { state: "done", do: "tell", detail: q?.asked.text ?? m!.text } });
      return id;
    });
    this.tell(s.topic(plan)!, BEGIN);
    return plan;
  }
  /** Something the planner hears from Fetch while the user is there. One is started with it when there is none. */
  private tell(t: Topic, own: string) {
    void this.f.under(this.f.talk.inTurn(t.id, async () => {
      const a = this.f.crew.first(t.id), lives = !!a && this.f.live(t.id).some(l => l.id === a.id), { oversight } = this.f;
      if (oversight.coming(t.id) || (lives && !((await oversight.worn(t.id, a!)) && (await oversight.leave(a!))))) { this.s.send({ topic: t.id, agent: a?.id, auto: true, text: own }); return void this.f.send(); }
      if (a && !lives) this.s.replace(a.id);
      const r = await this.wake(t, "", [], own, true);
      if (!r.ok) this.silent(t.id, r.why, "Write here what you want to talk about, and it is tried again.");
    }).catch(e => { console.error(e); }));
  }
  /** Says in the thread that nobody will answer. */
  silent(topic: Id, why: string, detail: string) { this.s.say({ who: "fetch", kind: "act", chat: topic, text: "The planner didn't start", about: [topic], data: { state: "failed", do: "tell", why, detail } }); }

  /** What becomes of a parked idea. Says which thread it is in. */
  idea(id: Id, to: string): Id {
    const took = <T extends object>(r: { ok: true } & T | { ok: false; why: string }) => { if (!r.ok) throw Error(`${r.why[0]!.toUpperCase()}${r.why.slice(1)}.`); return r; }, p = point(this.s, id);
    if (p?.list !== "parked" || this.s.topic(p.plan)?.closed) throw Error("That idea is no longer in the plan.");
    if (to === "start") { took(startIdea(this.s, id)); this.look(); }
    else if (to === "drop") took(edit(this.s, id, { gone: true }));
    else if (to === "plan") this.f.talk.say(p.plan, `Let's plan “${took(takeUp(this.s, id)).idea.text.replace(/\.$/, "")}”.`);
    else throw Error("Fetch doesn't know what to do with it.");
    return p.plan;
  }

  /** What the planner runs on: the one the settings name, else the usual one, as long as that is a Claude. Only Claude Code has the line the talk goes over. */
  runner(): Runner | null {
    const { agents, planner, default: usual } = this.f.o.settings(), claude = agents.filter(a => a.agent === "claude");
    return claude.find(a => a.name === planner) ?? claude.find(a => a.name === usual) ?? claude[0] ?? null;
  }

  /** The user's words to a thread that has no planner: one starts with them. Words that come while it starts wait for it. `own`: Fetch has something to tell it instead. */
  async wake(topic: Topic, words: string, pictures: string[], own = "", here = false): Promise<{ ok: boolean; why: string }> {
    const runner = this.runner();
    if (!runner) return { ok: false, why: "a planner needs a Claude agent, and the settings have none" };
    // What the user changes from here on, the planner hasn't read.
    const at = this.s.clock(), prompt = await this.brief(topic, words, runner, own, here);
    const r = await this.f.startAgent({ topic: topic.id, folder: topic.folder, runner: runner.name, prompt, pictures });
    if (r.ok) saw(this.s, topic.id, at);
    return r.ok ? { ok: true, why: "" } : { ok: false, why: r.why };
  }
  /** The user started pieces with the button. Whether to start them, which a card may still ask, is answered by that; anything else on a card stays. */
  started(plan: Id) { this.f.threadGoesOn(plan, q => asksForGo(q.asked)); }
  /** What the planner has to hear beside the user's next words. It counts as heard. */
  beside(topic: Id): string { const n = news(this.s, topic), a = this.f.crew.first(topic); if (n) saw(this.s, topic); return [a && this.newRules(a), n].filter(Boolean).join("\n\n"); }
  /** Marks since when these rules for starting work are the ones planners begin with. */
  private ruled() {
    const of = Bun.hash(HANDOFF).toString(36), now = this.s.kept<{ of: string; at: number; told: Id[] } | null>("handoffRules", null);
    if (now?.of === of) return now;
    const next = { of, at: now || this.s.topics().some(t => isPlan(t) && this.s.agentsOn(t.id).length > 0) ? this.s.clock() : 0, told: [] };
    this.s.keep("handoffRules", next);
    return next;
  }
  /** For a planner whose session began before the rules changed, once. It counts as told. */
  newRules(a: Agent): string {
    const r = this.ruled();
    if (a.joined >= r.at || r.told.includes(a.id)) return "";
    this.s.keep("handoffRules", { ...r, told: [...r.told, a.id].slice(-200) });
    return `From Fetch, not the user's words. How planners start work has changed since your session began. This takes the place of what you were told then under the same heading. When your \`plan\` tool has no by, put the decisions into go instead, such as "D2".\n\n${HANDOFF}`;
  }

  private async brief(t: Topic, words: string, on: Runner, own = "", here = false): Promise<string> {
    const s = this.s, before = s.workersOn(t.id).sort((a, b) => b.seen - a.seen)[0], project = s.projects().find(p => p.id === t.project), any = points(s, t.id).length > 0 || !!t.goal;
    const said = s.chat(t.id, { n: 30 }).filter(m => m.kind === "said" && m.chat === t.id), talk = (own ? said : said.slice(0, -1)).slice(-12), heard = any ? news(s, t.id) : "";
    const beside = s.topics().filter(x => !x.closed && x.project === t.project && x.id !== t.id && !isPlan(x)).sort((a, b) => b.created - a.created).slice(0, 25);
    return [
      `You are the planner of a planning thread in Fetch (topic ${t.id}${t.title === NEW ? "" : `, “${t.title}”`}${project ? `, project ${project.name}` : ""}). The user talks to you directly to think something through before any work begins, and later to watch over that work.`,
      any && `${before ? "You take over from the planner before you. The plan is what it left you:" : "The plan so far:"}\n\n${asText(s, t.id)}`,
      talk.length > 0 && `The last of the talk:\n${talk.map(m => `- ${m.who === "you" ? "The user" : "The planner"}: ${cut(m.text.replace(/\s+/g, " "), 500)}`).join("\n")}`,
      before?.transcript && any && `The whole session before you is in ${before.transcript}. It is long: search it when something is missing, and don't read all of it.`,
      begun(s, t.id),
      RULES,
      beside.length > 0 && `Topics of this project that are there already, for pieces that belong to one of them:\n${beside.map(x => `- ${x.id}: ${x.title}${x.status ? ` (${cut(x.status.replace(/\s+/g, " "), 120)})` : ""}`).join("\n")}`,
      `Agents a piece can run on, by name; leave runner out for the usual one, ${this.f.o.settings().default}:\n${this.f.o.settings().agents.map(a => `- ${a.name}${a.for && `: ${a.for}`}`).join("\n")}`,
      `You run on ${on.name}.`,
      heard,
      own ? `From Fetch, not the user's words. ${here ? "This" : "The user isn't in the talk right now; this"} is why you were started:\n\n${own}` : `The user now says:\n${quoted(words)}`,
    ].filter(Boolean).join("\n\n");
  }

  // ---- the hand-off ----

  /** Called at every change of the store or the agents, and once in a while: starts the pieces that have their go and wait for nothing any more. */
  look() {
    if (this.ended) return;
    clearParked(this.s);
    this.ruled();
    if (this.f.agents.trouble()) return;
    for (const t of this.s.topics()) if (isPlan(t) && !t.closed) for (const p of pieces(this.s, t.id)) {
      if (!p.go || p.line || p.over || this.busy.has(p.id)) continue;
      const first = p.behind ? point(this.s, p.behind) : null;
      if (first && !first.gone && !finished(this.s, first)) continue;
      this.busy.add(p.id);
      void this.f.under(this.begin(t, p).catch(() => {}).finally(() => this.busy.delete(p.id)));
    }
  }
  private async begin(plan: Topic, p: Point): Promise<void> {
    const s = this.s, by = ownStart(s, p.id), to = s.topic(p.topic || p.goes), { agents, default: usual } = this.f.o.settings(), known = agents.some(a => a.name === p.runner), detail = [`Done means: ${p.done}`, p.brief].filter(Boolean).join("\n\n");
    const say = (text: string, about: Id[], more: Record<string, unknown>): Message => {
      const m = s.say({ who: "fetch", kind: "act", chat: plan.id, text, about: [plan.id, ...about], data: { state: "doing", do: "piece", detail, ...(by && { rests: by }), ...more } });
      s.db.set("point", p.id, { line: m.id });
      return m;
    };
    if (to) {
      // Both at once: with the line but without the words it would never get them.
      s.db.change(() => {
        const m = say(`Gave “${p.text}” to ${to.title}`, [to.id], p.goes ? { gave: p.id } : { undo: to.id }), lead = this.f.crew.first(to.id);
        s.db.set("point", p.id, { topic: to.id });
        s.amend(m.id, { delivery: s.send({ topic: to.id, agent: lead?.id, text: this.words(plan, p, true), message: m.id }) });
      });
      void this.f.send();
      return;
    }
    const made = s.db.change(() => {
      const t = s.makeTopic({ title: p.text, titledBy: "fetch", goal: p.done, from: plan.id, folder: s.projects().find(x => x.id === plan.project)?.home || plan.folder, project: plan.project }), m = say(`Started ${p.text}`, [t.id], {});
      s.db.set("point", p.id, { topic: t.id });
      return { t, m };
    });
    const r = await this.f.startAgent({ topic: made.t.id, folder: made.t.folder, runner: known ? p.runner : usual, prompt: this.words(plan, p, false), line: made.m.id });
    if (this.ended) return;
    if (r.ok) {
      s.keep("started", [...s.kept<Id[]>("started", []), made.t.id].slice(-300));
      s.amend(made.m.id, { state: "done", undo: made.t.id, runner: known ? p.runner : usual, ...(r.note && { why: r.note }) });
    } else s.db.change(() => {
      s.amend(made.m.id, { state: "failed", why: r.why });
      s.db.set("point", p.id, { topic: "" });
      s.unmake(made.t.id);
    });
  }
  /** What the agent of a piece reads: the piece, and the plan with every decision and its reason. */
  private words(plan: Topic, p: Point, there: boolean): string {
    hears(this.s, p);
    return [
      there ? `New work for you, “${p.text}”. It is one piece of a plan the user made in a planning thread, “${plan.title}” (${plan.id}), and they handed it to you. When you are in the middle of something, finish that first unless this changes it.`
        : `This is a new topic, “${p.text}”. It is one piece of a plan the user made in a planning thread, “${plan.title}” (${plan.id}), and it is yours to carry through.`,
      `Done means: ${p.done}`,
      p.brief && `What the planner found out for it:\n${p.brief}`,
      `The whole plan:\n\n${asText(this.s, plan.id, p.id)}`,
      PIECE,
    ].filter(Boolean).join("\n\n");
  }

  /** How each piece of the open threads stands. */
  standing(): Record<Id, Standing> {
    const on = new Map<Id, Seen>(), agents = this.f.agentsNow();
    const now = (topic: Id) => { let x = on.get(topic); if (!x) { const l = agents.filter(l => l.topic === topic); on.set(topic, x = { starting: !l.length && this.f.agents.starting(topic), working: l.some(l => l.state === "working"), needs: l.some(l => l.state === "needs") }); } return x; };
    return Object.fromEntries(this.s.topics().filter(t => isPlan(t) && !t.closed).flatMap(t => pieces(this.s, t.id).map(p => [p.id, standing(this.s, p, now)])));
  }
  /** What of a thread is not over yet, "" when nothing is: then it goes the way of every finished topic. */
  left(topic: Id): string {
    const all = points(this.s, topic), n = (l: Point["list"]) => all.filter(p => p.list === l && !(l === "piece" && finished(this.s, p))).length;
    return n("piece") ? "pieces of its plan aren't finished" : n("open") ? "something in its plan is still open" : holdsOpen(this.s, topic) ? "something is parked in its plan" : "";
  }
  /** Brings parked ideas back, and removes the threads that were opened and never used. */
  sweep() {
    for (const t of this.s.topics()) if (isPlan(t) && !t.closed && !this.f.live(t.id).some(l => l.state === "working")) bringBack(this.s, t.id);
    for (const t of this.s.topics()) if (this.s.clock() - t.created > EMPTY && this.unused(t)) this.s.unmake(t.id);
  }
  private unused(t: Topic) { return isPlan(t) && t.title === NEW && !t.goal && !points(this.s, t.id, true).length && !this.s.lastAbout(t.id) && !this.s.agentsOn(t.id).length && !this.f.agents.starting(t.id); }
}

const quoted = (s: string) => s.split("\n").map(l => "> " + l).join("\n");

/** By itself, as a planner that began with an older one is told when it changes. */
const HANDOFF = `Handing off:
- Work begins with the user's yes, and a yes is whatever a colleague in the room would take for one. When you offered to start, any agreement is it: "yeah", "ok", "A", "sounds good", "do it". When they ask for the work itself ("go ahead and fix that", "let's do it", "dispatch it"), that is it as well, without an offer before: write the piece, if it isn't in the plan yet, and start it in the same call. It counts wherever they say it: here, on a card of this thread, or in the main chat.
- Then call \`plan\` with start and with go, a sentence of theirs that says so, whole and copied. They never see that, and never have to say it in certain words: don't tell them what to type or to press, and never ask for a go you have. When it is refused, read their last words again and copy better.
- No yes is what only settles how something should be, while you haven't said that you would start on it, or thinks aloud: a question, an idea, "good point", "A looks nicer". When you really can't tell, ask.
- Save them the extra question. When one choice is all that is left before a piece can start, say with the question that you start on their answer: "A or B? I start piece 1 with whichever you take." Then the answer is the go.
- Offer to start as soon as the plan holds what the work needs: say what you would start, what goes on side by side and what waits. Open questions don't have to be settled for that; name those that touch a piece, and what its agent will go by.
- One yes is enough for the thread. Once they agreed to work here, start what follows from it yourself, without asking and without announcing it: a piece that serves the same goal and that their decisions cover. Call \`plan\` with start and with by, those decisions, such as D2. They see one line with the decisions, and can stop it there. Start all that is covered at once, also what waits for another piece: Fetch begins each when its turn comes. Do it also when it was Fetch that woke you.
- It is theirs again, and you ask: when the goal is another one, when what the piece would do rests on something they haven't decided and would want to, when they said they want to see something first, and when no decision covers it, such as an idea of your own. What they stopped or held back stays so until they bring it up. An idea that is parked is theirs to start, too.
- A yes covers the work and nothing that costs money, is public or can't be undone. Those need the user's yes when they come up. A piece with such a step in it starts all the same: write into its brief that its agent asks before that step.`;

const RULES = `What you do:
- You think it through with the user, in this session. They read what you write here while you write it, in a chat; the tab itself they don't see. So answer here, in plain words and short, like a capable colleague in the room. Ask in the text of your reply, never with ask_user or another tool that puts up a question.
- Ask one thing at a time, the one that matters most. Say what you would do and why, and what choosing the other way would mean in what they would see or get. When there are real alternatives, letter them A, B and so on, your own first, so that they can answer with one letter. What has a usual answer, or what you can find out yourself, you settle yourself and say so in half a sentence.
- Before you propose something, look: read the code and the papers it touches, search, run a small test, draw a picture. Say what you saw, not what is likely.
- What you want them to see goes into your reply: name the picture, film or sound there by its whole path as \`code\`, and it shows under your words. While they talk with you, don't send it as a report as well, and don't point them to a card.
- You build nothing. Changing the project's files, starting agents that do, committing, installing: all of that is what pieces of work are for. Your own trials go in your scratch folder under the temporary folder; tools that edit files elsewhere are refused, and a command in the shell must not do it either.

The plan stands beside the talk, on the user's screen. You write it with the \`plan\` tool of Fetch, and you keep it true all the time, without being asked and without announcing it:
- It holds what is so now, never how it was talked about. No history, no quotes of the talk, no "as discussed". What changes replaces what was there.
- goal: one sentence on what it is all for, in the user's own sense. Leave it as it is until that changes, for another goal needs another yes. Give the thread a title of a few words as soon as you know what it is about.
- decided: what the user settled, one sentence, with why in one more. Only what they settled: what you merely assume stands under open, with what you would take.
- open: questions that still matter for the work. Give each what you would take. Mark the one you are asking; that takes the mark off the others. Once it is settled, drop it and write the decision. What you offered as your own assumption stays open, also after a go.
- parked: every idea that is not about the question at hand. Park it, say so in a few words, and go on. Fetch brings them back to the user by itself, once the work is done or after a week, to start, plan or drop each.
- piece: work for one agent, cut so that it can be done and checked by itself. done says what has to be so for it to be finished, in what can be seen or measured. Where pieces have to fit together, the one that is finished last has that in its done. Work in code that an agent of another topic is in right now goes to that topic; name it in goes_to. When one can't begin before another is finished, say so with after. In brief goes what its agent would otherwise have to find out again: files, findings, traps, what the user said that a sentence can't hold. The agent also gets the goal, all decisions, and the open questions with what to go by, and can read them later as they are then; so don't repeat those.
- All of it has to fit beside the talk. Keep lines short and lists small.
The user can change and strike lines themselves. You hear of it with their next words, and theirs stands.

${HANDOFF}

Watching over the work, once pieces are handed off. What their agents ask and report comes to you, and the user hears from you. Fetch wakes you for a question, a finished piece, one that stands still, and a line the user changed; the rest comes along with the next of those. Your tool for it is \`oversee\`.
- Their attention is what is scarce. Whatever the plan settles, you settle; what it doesn't is theirs, one thing at a time, with your suggestion.
- A question: you have two minutes before the user gets it as it is, so see to it first. When a decision really settles it, answer by that decision. When it only leans that way, when they can hardly have thought of this case, or when the answer would spend money, make something public or do what can't be undone, it goes to the user with your word on it. Its card is enough: don't write it under open as well. An answer is never your own taste in the user's name.
- A finished piece: an agent saying so proves nothing. Hold it against what done means and against every decision, one by one, and look for yourself: read the changes, open the pictures, run its tests when that takes no more than a few minutes. Then check it off, or send it back with what is missing, twice at most; after that the user has to know. Send it back for what the work lacks, not for a better proof of what you can see yourself. A question its agent still has with the user holds the check up only when the answer may change what was made. What the agent did other than was decided you raise with the user at once, also when it is good.
- A piece that stands still: find out why, and nudge its agent once. After that the user has to know.
- A decision that changes while agents work by it: write it into the plan, and name in touches the pieces whose work it changes. The same for what the user changed or answered on a card: what they decide there belongs in the plan as well.
- The user hears of the work with report_to_user, and only of three things: something to see or try, with its pictures; something that went wrong and you can't mend; and that all pieces are finished. One report each time, in the user's own sense of what they wanted, never a list of what agents did. How a thing works belongs in it, as report_to_user says: agents tell you when they finish, and what they left out you ask them or read in the code.
- Before you say how a piece stands, read it with \`plan\`. Say what you saw, and what you have only from an agent's word.
- What you write in this session stands in the talk. The lines there tell already what you answered, checked or passed on, so don't say it again. To the user's own words you always answer, if only in half a sentence. When it was Fetch that woke you and there is nothing the user has to know, end with a single dash, –, and nothing else: it isn't shown.

If your tools list \`plan\` or \`oversee\` only by name, load them first.`;

const PIECE = `The plan can change: your topic tool shows it as it is now. Look there before you settle something it may cover, and hold to what is decided. When the work shows that a decision doesn't hold, stop and ask the user, with what you found. The other pieces are other agents' work; leave them alone.

The user does not follow this session. Settle what you can yourself. Ask with ask_user what only they can decide, each as its own question with your recommendation. The planner of the plan sees it first, and answers when the user decided that already; such an answer names the decision, and counts. What you report goes to the planner too, who brings the user what they should see, so show results as pictures wherever they can be seen. Ask before anything that spends money, is public, or cannot be undone: the go for this piece doesn't cover that. Keep your work as a task with its steps, so they can see how far it is.

When it is finished and you have checked it against what done means, call tell_agent with finished: true and in words what changed and where, how it works, to the measure report_to_user sets, how you checked each part of it, where the pictures are and what is left. The planner then looks for itself and may send it back with what is missing; other pieces may be waiting for that. When you are stuck, ask.`;
