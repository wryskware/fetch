//! What a planning thread does about the work that came from it, once it is handed off: an agent's question goes to the planner first, a finished piece is held against
//! the plan, and what changes in the plan reaches those at work. These are the rules, on the store alone, for the tools and for Fetch alike. When the planner is told of
//! something is in `oversight.ts`.
import { answerOf, cut } from "./assistant/picture";
import { isPlan, nameOf, overIn, pieceOn, pieces, point, points, startable, talkOver } from "./plan";
import type { Ask, Store } from "./store/store";
import type { Agent, Done, Id, Message, Offer, Point, Question } from "./store/types";

/** So long is a question the planner's alone. A planner that is slow or gone holds nothing up for longer. */
export const HOLD = 2 * 60_000;
/** So often a piece goes back to its agent. After that the user has to know. */
export const BACKS = 2;

const no = (why: string) => ({ ok: false as const, why });
const flat = (t: string) => t.replace(/\s+/g, " ").trim();
/** The first sentence of it, for a line in the chat. */
const gist = (t: string) => cut(flat(t).split(/(?<=[.!?:]) /)[0]!.replace(/[.:]$/, ""), 120);

/** Whether its agent has it now: it began, and the planner hasn't found it finished. */
export const atWork = (s: Store, p: Point) => p.list === "piece" && !p.gone && !!p.go && !!p.line && !!p.topic && !p.checked && !startable(s, p) && !s.topic(p.topic)?.closed;
/** The piece whose thread hears first of what the agents on this topic bring, null when that is the user. */
export function under(s: Store, topic: Id): Point | null { const p = pieceOn(s, topic); return p && atWork(s, p) ? p : null; }

// ---- what agents bring ----

/** An agent asks. What a decision in the plan may answer, the planner sees first; what needs the user's own yes or hands never waits for it, and neither does what
 * follows an answer: the user is in the middle of that, or the plan's answer didn't fit. */
export function ask(s: Store, agent: Id, a: Ask, at?: number): Done<{ id: Id; first: boolean }> {
  return s.db.change(() => {
    const r = s.ask(agent, a, undefined, at);
    if (!r.ok) return r;
    const q = s.question(r.id)!, first = !q.follows && (q.kind === "look" || q.kind === "direction") && !!under(s, q.topic);
    if (first) s.holdBack(q.id, s.clock() + HOLD);
    return { ok: true, id: r.id, first };
  });
}
/** An agent reports. From a piece it goes to the thread, and the planner tells the user what of it they should see. What is urgent goes to them at once. */
export function report(s: Store, agent: Id, r: { text: string; pictures?: string[]; files?: string[]; urgent?: boolean; offer?: Offer }, at?: number): Done<{ id: Id; plan: Id }> {
  return s.db.change(() => {
    const p = under(s, s.agent(agent)?.topic ?? ""), out = s.report(agent, r, undefined, at);
    if (!out.ok) return out;
    if (p && !r.urgent) s.hand(out.id, p.plan);
    return { ok: true, id: out.id, plan: p && !r.urgent ? p.plan : "" };
  });
}

// ---- what the planner does about it ----

const act = (s: Store, plan: Id, text: string, detail: string, more: Record<string, unknown> = {}) => s.say({ who: "fetch", kind: "act", chat: plan, text, about: [plan], data: { state: "done", do: "piece", detail, ...more } });
const from = (s: Store, plan: Id) => `From the planner of “${s.topic(plan)?.title}”, through Fetch; not the user's words.`;
/** Which form of a question the planner was last told. */
const told = (s: Store) => s.kept<Record<Id, number>>("askedOf", {});
export function toldOf(s: Store, q: Question) { s.keep("askedOf", { ...Object.fromEntries(Object.entries(told(s)).slice(-50)), [q.id]: q.asked.rev }); }
export const wording = (q: Question) => [`Question: ${q.asked.text}`, q.found && `Its whole message: ${q.found}`, ...q.asked.options.map(o => `- ${o.label}: ${o.line}`), q.asked.pick && `It would take ${q.asked.pick.label}${q.asked.pick.why && `: ${q.asked.pick.why}`}`, q.blocks && `Holding up: ${q.blocks}`,
  q.ships && "It went ahead with its pick already.", q.asked.pictures.length > 0 && `Pictures: ${q.asked.pictures.join(", ")}`, q.asked.files.length > 0 && `Files: ${q.asked.files.join(", ")}`].filter(Boolean).join("\n");

/** An open question from a piece of this plan, or one the user talks over in its thread. `since`: from when they do, 0 when they don't. */
function asked(s: Store, plan: Id, id: Id): Done<{ q: Question; name: string; since: number }> {
  const q = s.question(id), p = q && pieceOn(s, q.topic), over = overIn(s, id), since = over?.plan === plan ? over.at : 0;
  if (!q || (p?.plan !== plan && !since)) return no(`there is no question ${id} from a piece of this plan, or that is talked over here`);
  if (q.settled) return no(q.settled.how === "answered" && !q.rests ? `the user has answered it: ${answerOf(q)}` : `it is settled: ${answerOf(q)}`);
  return { ok: true, q, since, name: p?.plan === plan ? p.text : s.topic(q.topic)?.title ?? "" };
}
/** The planner answers for the plan. Only a decision can answer, and only while the question isn't the user's already; one they talk over in the thread is answered by what
 * they decided there since. */
export function answer(s: Store, me: Agent, id: Id, a: { by: string; option: string; words: string }): Done {
  return s.db.change(() => {
    const r = asked(s, me.topic, id);
    if (!r.ok) return r;
    const { q, name, since } = r, words = a.words.trim(), d = points(s, me.topic).find(x => x.list === "decided" && nameOf(x).toLowerCase() === a.by.trim().toLowerCase());
    if (q.kind === "approval" || q.kind === "chore") return no("that needs the user themselves, whatever the plan says. Leave by out, and give them your word on it");
    if (!since && q.held <= s.clock()) return no("the user has it already, so the answer is theirs. Leave by out, and say in words which decision answers it and what you would take: they read that on the card");
    if (told(s)[id] !== undefined && told(s)[id] !== q.asked.rev) { toldOf(s, q); return no(`its agent changed it meanwhile. It asks now:\n${wording(q)}`); }
    if (!d) return no(`${a.by} is no decision in the plan. Only what the user decided can answer for them. Without one, leave by out and send it on with your word`);
    if (since && d.changed < since) return no(`${nameOf(d)} was decided before they began to talk this over, so it can't be what settles it. Write down what they decided about it here, and answer by that`);
    const o = a.option ? q.asked.options.find(o => [o.label, `${o.label}: ${o.line}`].some(x => x.toLowerCase() === a.option.trim().toLowerCase())) : undefined;
    if (a.option && !o) return no(`it has no answer "${a.option}". It has: ${q.asked.options.map(o => o.label).join(", ") || "none, so answer in words"}`);
    if (!o && !words) return no("say the answer: option, or words when none fits");
    const says = [o && `${o.label}: ${o.line}`, words].filter(Boolean).join(" — ");
    const sent = s.answerBy(id, { option: o?.label ?? "", words, rests: d.text, sender: me.id, text: `[card ${id}] ${says}\n\n(${from(s, me.topic)} ${since ? "The user talked this question over with the planner, and the answer is what they decided there" : "The user hasn't seen this question. The answer rests on what they decided in the plan"}: “${d.text}” Go on with it. When it doesn't fit what you found, ask again with follows: "${id}" and say what speaks against it: that goes to the user.)` });
    if (!sent.ok) return sent;
    act(s, me.topic, `Answered “${name}” by your decision “${d.text.replace(/\.$/, "")}”`, `It asked: ${q.asked.text}\n\nThe answer: ${says}`, { answered: id });
    return { ok: true };
  });
}
/** The question goes on to the user, with what the plan says to it and what the planner would take. */
export function passOn(s: Store, me: Agent, id: Id, words: string): Done {
  return s.db.change(() => {
    const r = asked(s, me.topic, id);
    if (!r.ok) return r;
    if (!words.trim()) return no("words is missing: what the plan says to it, and what you would take");
    s.noteOn(id, words.trim());
    s.holdBack(id, 0);
    return { ok: true };
  });
}
/** The user takes back what the planner answered for them: they are asked now. What was settled stays settled, so it is a new question. */
export function undo(s: Store, line: Message): Done {
  return s.db.change(() => {
    const q = s.question(String(line.data.answered ?? "")), t = q && s.topic(q.topic);
    if (!q?.rests || line.data.state !== "done") return no("there is nothing to take back there");
    if (!t || t.closed) return no("its topic was archived meanwhile");
    const r = s.ask(q.agent, { kind: q.kind, text: [q.asked.text, q.found].filter(Boolean).join("\n\n"), options: q.asked.options, pick: q.asked.pick ?? undefined, pictures: q.asked.pictures, files: q.asked.files, blocks: q.blocks, urgent: q.urgent, follows: q.id });
    if (!r.ok) return r;
    s.amend(line.id, { state: "undone" });
    if (overIn(s, q.id)) { talkOver(s, r.id, overIn(s, q.id)!.plan); toldOf(s, s.question(r.id)!); }
    s.send({ topic: q.topic, agent: q.agent, auto: true, text: `The user took back what the plan answered on card ${q.id}, “${cut(q.asked.text, 200)}”. The question is with them now as card ${r.id}, and their answer comes as a message beginning [card ${r.id}]. Build nothing more on the earlier answer until then.` });
    return { ok: true };
  });
}

/** The piece with this name, when its agent has it. */
function named(s: Store, plan: Id, name: string): Done<{ p: Point }> {
  const p = pieces(s, plan).find(p => nameOf(p).toLowerCase() === name.trim().toLowerCase());
  if (!p) return no(`there is no piece ${name} in the plan`);
  if (p.checked) return no(`${nameOf(p)} is finished and checked already. What is new goes in a piece of its own`);
  return atWork(s, p) ? { ok: true, p } : no(`no agent has ${nameOf(p)} now`);
}
const send = (s: Store, me: Agent, p: Point, text: string) => s.send({ topic: p.topic, sender: me.id, text: `${text}\n\n(${from(s, me.topic)})` });
/** The planner looked for itself and found a piece as the plan wants it. `left`: how many pieces are not that far. */
export function check(s: Store, me: Agent, name: string, words: string): Done<{ left: number }> {
  return s.db.change(() => {
    const r = named(s, me.topic, name), now = s.clock();
    if (!r.ok) return r;
    if (!words.trim()) return no("words is missing: what you looked at yourself, and what you have only from the agent's word");
    s.db.set("point", r.p.id, { over: r.p.over || now, checked: now });
    act(s, me.topic, `“${r.p.text}” is finished and checked`, words.trim());
    return { ok: true, left: pieces(s, me.topic).filter(p => !p.checked && !s.topic(p.topic)?.closed).length };
  });
}
/** Something is missing, and its agent goes on. */
export function back(s: Store, me: Agent, name: string, words: string): Done {
  return s.db.change(() => {
    const r = named(s, me.topic, name);
    if (!r.ok) return r;
    if (!words.trim()) return no("words is missing: what isn't as the plan wants it, and how you saw that");
    if (!r.p.over) return no(`${nameOf(r.p)}'s agent hasn't said that it is finished. To say something to it, use how: tell`);
    if (r.p.backs >= BACKS) return no(`${nameOf(r.p)} went back ${BACKS} times already. Now the user has to know: tell them with report_to_user what is still missing and what you would do, and wait for their word`);
    s.db.set("point", r.p.id, { over: 0, backs: r.p.backs + 1 });
    send(s, me, r.p, `“${r.p.text}” isn't finished yet, held against the plan:\n\n${words.trim()}\n\nGo on with it, and call tell_agent with finished: true again when that is there. When you see it otherwise, say so there, with what you found.`);
    act(s, me.topic, `Sent “${r.p.text}” back: ${gist(words)}`, words.trim());
    return { ok: true };
  });
}
export function tell(s: Store, me: Agent, name: string, words: string): Done {
  return s.db.change(() => {
    const r = named(s, me.topic, name);
    if (!r.ok) return r;
    if (!words.trim()) return no("words is missing: what its agent should know or do");
    send(s, me, r.p, words.trim());
    act(s, me.topic, `Told “${r.p.text}”: ${gist(words)}`, words.trim());
    return { ok: true };
  });
}

// ---- a plan that changes under those at work ----

/** The plan as the agent of a piece last heard it. */
interface Known { goal: string; lines: Record<Id, { list: "decided" | "open"; text: string; why: string }> }
const lined = (s: Store, plan: Id): Known["lines"] => Object.fromEntries(points(s, plan).flatMap(x => (x.list === "decided" || x.list === "open" ? [[x.id, { list: x.list, text: x.text, why: x.why }]] : [])));
/** This piece's agent is being told the plan as it is now. */
export function hears(s: Store, p: Point) { s.keep("planKnown", Object.fromEntries([...Object.entries(s.kept<Record<Id, Known>>("planKnown", {})).filter(([id]) => id !== p.id && point(s, id)), [p.id, { goal: s.topic(p.plan)?.goal ?? "", lines: lined(s, p.plan) }]].slice(-200))); }
function knows(s: Store, p: Point): Known {
  const kept = s.kept<Record<Id, Known>>("planKnown", {})[p.id];
  if (kept) return kept;
  // Handed off before this was written down: as near as the lines themselves tell.
  const since = s.message(p.line)?.at ?? 0;
  return { goal: (s.kept<Record<Id, number>>("goalAt", {})[p.plan] ?? 0) > since ? "" : s.topic(p.plan)?.goal ?? "",
    lines: Object.fromEntries(points(s, p.plan, true).flatMap(x => ((x.list === "decided" || x.list === "open") && x.created <= since && !(x.gone && x.gone <= since) ? [[x.id, { list: x.list, text: x.changed > since && x.was ? x.was : x.text, why: x.why }]] : []))) };
}
/** What of the plan is other than when this piece's agent last heard of it. */
export function changes(s: Store, p: Point): string[] {
  const knew = knows(s, p), is = lined(s, p.plan), goal = s.topic(p.plan)?.goal ?? "", WHAT = { decided: "decided", open: "still open" }, L: string[] = [];
  if (goal !== knew.goal) L.push(`The goal is now: “${goal}”`);
  for (const [id, x] of Object.entries(is)) {
    const old = knew.lines[id], what = WHAT[x.list];
    if (old && old.text === x.text && old.why === x.why) continue;
    L.push(`${what[0]!.toUpperCase()}${what.slice(1)}${old ? " now" : ""}: “${x.text}”${old && old.text !== x.text ? ` Before: “${old.text}”` : ""}${x.why ? ` ${x.list === "open" ? "Go by" : "Why"}: ${x.why}` : ""}`);
  }
  for (const [id, old] of Object.entries(knew.lines)) if (!is[id]) L.push(`No longer ${WHAT[old.list]}: “${old.text}”`);
  return L;
}
/** What changed in the plan goes to the agents of these pieces, who began with it as it was. */
export function touch(s: Store, me: Agent, names: string[]): Done<{ told: Point[] }> {
  return s.db.change(() => {
    const them: Point[] = [];
    for (const name of new Set(names.map(n => n.trim().toUpperCase()))) { const r = named(s, me.topic, name); if (!r.ok) return r; them.push(r.p); }
    const each = them.map(p => ({ p, what: changes(s, p) })), none = each.filter(x => !x.what.length);
    if (none.length) return no(`nothing in the plan changed since the agent of ${none.map(x => nameOf(x.p)).join(" and ")} last heard of it`);
    for (const { p, what } of each) send(s, me, p, `The plan you work by has changed, and that touches your piece:\n${what.map(x => `- ${x}`).join("\n")}\n\nThat is what counts from now on. Where something you made goes against it, change it. When that would throw away much of it or can't be undone, ask first.`);
    for (const p of them) hears(s, p);
    if (them.length) act(s, me.topic, `Told ${them.map(p => `“${p.text}”`).join(" and ")} what changed in the plan`, [...new Set(each.flatMap(x => x.what))].map(x => `- ${x}`).join("\n"));
    return { ok: true, told: them };
  });
}
/** Those at work who may still go by what was, for the planner to think of. */
export const unaware = (s: Store, plan: Id) => pieces(s, plan).filter(p => atWork(s, p) && changes(s, p).length > 0);

/** The piece counts as finished without the planner, and the user hears from its agent after all: nobody else tells them. */
export function letThrough(s: Store, id: Id, why: string) {
  s.db.change(() => {
    const p = point(s, id), now = s.clock();
    if (!p?.over || p.checked || !isPlan(s.topic(p.plan))) return;
    s.db.set("point", id, { checked: now });
    const said = s.chat(p.topic, { n: 200 }).findLast(m => m.kind === "report" && m.data.finished);
    if (said) s.hand(said.id, null);
    act(s, p.plan, `“${p.text}” counts as finished on its agent's word: ${why}`, said?.text ?? "");
  });
}
