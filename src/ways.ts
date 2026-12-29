//! The ways into a planning thread other than an empty one: from a card, from something that was said, from a topic. And the way back of the ideas that were parked in
//! one: they come to the user on a card of Fetch's own. These are the rules, on the store alone; `planning.ts` opens the threads and starts their planners.
import { answerOf, cut } from "./assistant/picture";
import { wording } from "./oversee";
import { finished, isPlan, pieces, point, points } from "./plan";
import type { Store } from "./store/store";
import { OWN, type Done, type Id, type Message, type Point } from "./store/types";

const squeeze = (t: string) => t.replace(/\s+/g, " ").trim();
const quoted = (s: string) => s.split("\n").map(l => "> " + l).join("\n");
const title = (s: Store, topic: Id) => `“${s.topic(topic)?.title ?? "a topic that is gone"}”`;

// ---- what a thread was begun from ----

/** A question's or a report's card, or a line of a chat. The topic it grew out of is the thread's own `from`. */
export interface Seed { card?: Id; said?: Id }
const seeds = (s: Store) => s.kept<Record<Id, Seed>>("planFrom", {});
export function begin(s: Store, plan: Id, seed: Seed) { s.keep("planFrom", { ...Object.fromEntries(Object.entries(seeds(s)).slice(-300)), [plan]: seed }); }
/** The open thread that was begun from this. */
export const begunFrom = (s: Store, seed: Seed): Id => Object.entries(seeds(s)).find(([plan, x]) => (x.card ?? "") === (seed.card ?? "") && (x.said ?? "") === (seed.said ?? "") && isPlan(s.topic(plan)) && !s.topic(plan)!.closed)?.[0] ?? "";

/** What was said there, with the few lines before it that it may need. */
function around(s: Store, m: Message): string {
  const all = s.chat(m.chat, { before: m.at + 1, n: 60 }).filter(x => x.kind === "said" && x.chat === m.chat && x.seq <= m.seq).slice(-6), who = (x: Message) => (x.who === "you" ? "The user" : x.who === "agent" ? "The agent" : "Fetch's assistant");
  return [...all.filter(x => x.id !== m.id), m].map((x, i, l) => `- ${who(x)}: ${cut(squeeze(x.text), i === l.length - 1 ? 3000 : 600)}${x.pictures.length ? ` (pictures: ${x.pictures.join(", ")})` : ""}`).join("\n");
}
/** What the thread was begun from, as its planner reads it, "" for an empty one. */
export function begun(s: Store, plan: Id): string {
  const { card, said } = seeds(s)[plan] ?? {}, from = s.topic(plan)?.from ?? "", q = card ? s.question(card) : null, m = q ? null : s.message(card || said || "");
  const reads = from && s.topic(from) ? ` The topic is ${from}; your topic tool reads it.` : "";
  if (q) return `The thread was begun from a question that the agent of ${title(s, q.topic)} asked the user, card ${q.id}.${reads} ${q.settled ? `It is settled by now: ${answerOf(q)}.` : SETTLE}\n${quoted(wording(q))}`;
  if (m && card) return `The thread was begun from a report of the agent of ${title(s, m.about[0] ?? "")}.${reads}\n${quoted([cut(m.text, 4000), m.pictures.length > 0 && `Pictures: ${m.pictures.join(", ")}`, m.files.length > 0 && `Files: ${m.files.join(", ")}`].filter(Boolean).join("\n"))}`;
  if (m) return `The thread was begun from ${m.who === "you" ? "the user's words" : "something said"} in ${m.chat ? `the chat of ${title(s, m.chat)}` : "the user's talk with Fetch's assistant"}, the last line here.${reads}\n${around(s, m)}`;
  return reads && `It grew out of the topic ${title(s, from)}.${reads}`;
}
const SETTLE = "It is still open: they can answer it on its card, and once what they decide here settles it, you answer it for them with `oversee`: card, and by, that decision. A plain yes to what you would take is such a decision. The agent's own pick is a suggestion: say so when you see it otherwise. Where you name its answers, keep its letters. The talk may end with just that and no piece of work.";
/** What makes the planner begin the talk itself. */
export const BEGIN = "The user opened this thread from what is named above, hasn't written anything here, and waits for you. Begin the talk: look at what it is about first, then say in a few sentences what it really comes down to and what hangs on it, in what they would see or get, and ask the one thing that matters most.";
/** The same for one that is there already, about a card of its pieces. */
export const onCard = (s: Store, card: Id) => {
  const q = s.question(card), m = q ? null : s.message(card), topic = q?.topic ?? m?.about[0] ?? "";
  return `The user pressed “Talk it over” on card ${card}, from ${title(s, topic)}, and waits here for you. ${q ? SETTLE : ""}\n${quoted(q ? wording(q) : cut(m?.text ?? "", 4000))}\n\nSay in a few sentences what it really comes down to, and ask the one thing that matters most.`;
};

// ---- parked ideas ----

const DAY = 24 * 3600_000, WEEK = 7 * DAY;
/** So long after the last word in the thread nobody is in the middle of it. */
const QUIET = 10 * 60_000;
const NEVER = 8.64e15;
/** Ideas that are left alone, each until then. */
const left = (s: Store) => s.kept<Record<Id, number>>("parkedLeft", {});
function leave(s: Store, ideas: Point[], until: number) { s.keep("parkedLeft", { ...Object.fromEntries(Object.entries(left(s)).filter(([id]) => point(s, id))), ...Object.fromEntries(ideas.map(p => [p.id, until])) }); }
/** The card each thread's ideas came back on last. */
const cards = (s: Store) => s.kept<Record<Id, Id>>("parkedOn", {});
/** The thread whose ideas are on this card, "" for any other. */
export const parkedOn = (s: Store, card: Id): Id => Object.entries(cards(s)).find(([, id]) => id === card)?.[0] ?? "";

/** The ideas that wait for the user's word. */
export function ideas(s: Store, plan: Id): Point[] { const l = left(s), now = s.clock(); return points(s, plan).filter(p => p.list === "parked" && !(l[p.id]! > now)); }
/** Whether an idea still keeps the thread from being over. Those the user left where they are don't. */
export function holdsOpen(s: Store, plan: Id): boolean { const l = left(s); return points(s, plan).some(p => p.list === "parked" && l[p.id] !== NEVER); }

/** Brings a thread's ideas back: once the work they were parked for is done, or after a week, and never in the middle of a talk. */
export function bringBack(s: Store, plan: Id): Id | null {
  const t = s.topic(plan), all = ideas(s, plan), now = s.clock();
  if (!t || !all.length || s.question(cards(s)[plan] ?? "")?.settled === null) return null;
  if (s.chat(plan, { n: 40 }).some(m => m.chat === plan && m.kind === "said" && now - Math.max(m.at, Number(m.data.end) || 0) < QUIET)) return null;
  const work = pieces(s, plan), over = work.length > 0 && work.every(p => finished(s, p)) ? Math.max(...work.map(p => p.checked || s.topic(p.topic)?.closed || 0)) : 0;
  const done = all.some(p => p.created <= over);
  // One that was taken up has had its week when it is here again.
  if (!done && !all.some(p => left(s)[p.id] || now - p.created > WEEK)) return null;
  return s.db.change(() => {
    const one = all.length === 1;
    const id = s.askOwn(plan, { kind: "direction", text: `${done ? "The work is done, and" : "For a week now,"} ${one ? "an idea is" : "ideas are"} still parked here. What becomes of ${one ? "it" : "them"}?`, options: [] });
    s.keep("parkedOn", { ...cards(s), [plan]: id });
    return id;
  });
}
/** The card goes by itself once nothing is left on it. */
export function clearParked(s: Store) {
  for (const [plan, card] of Object.entries(cards(s))) {
    const q = s.question(card), t = s.topic(plan);
    if (q && !q.settled && t && !t.closed && ideas(s, plan).length) continue;
    if (q && !q.settled) s.takeBack(card);
    else if (!t) s.keep("parkedOn", Object.fromEntries(Object.entries(cards(s)).filter(([p]) => p !== plan)));
  }
}
/** The user closed the card: its ideas stay where they are, and nobody asks again. */
export function leaveParked(s: Store, plan: Id) { leave(s, ideas(s, plan), NEVER); }
/** The user takes one up in the thread. When nothing comes of that, it is back in a week. */
export function takeUp(s: Store, id: Id): Done<{ idea: Point }> {
  const p = point(s, id);
  if (!p || p.gone || p.list !== "parked") return { ok: false, why: "that idea is no longer in the plan" };
  leave(s, [p], s.clock() + WEEK);
  return { ok: true, idea: p };
}
/** What a question of Fetch's own has instead of answers, for the page and the assistant. */
export const onIt = (s: Store, card: { id: Id; agent: Id }) => { const plan = card.agent === OWN ? parkedOn(s, card.id) : ""; return plan ? ideas(s, plan).map(p => ({ id: p.id, text: p.text, why: p.why })) : null; };
