//! What the assistant is told. A session gets the whole picture once; every message after that brings only what changed since. A line never
//! holds an age or a clock that runs, so it changes only when its thing does, and nothing said earlier is ever said differently.
import type { Live } from "../agents/types";
import type { Store } from "../store/store";
import { OWN, type Id, type Message, type Question, type Task } from "../store/types";
import type { Place } from "../places";
import { isPlan, overIn, pieceOn, pieces, points, standing } from "../plan";
import { onIt } from "../ways";
import type { Runner } from "../settings";

/** What the picture needs besides the store. */
export interface Around {
  live: readonly Live[];
  places: Place[];
  runners: Runner[];
  /** The runner used when none is named. */
  usual: string;
  /** The last thing the agent on a topic wrote in its own session. */
  said: Record<Id, { text: string; at: number }>;
  /** Who is on a topic that has more than one agent, the first one first: that one has no subject. */
  crews?: Record<Id, { agent: Id; subject: string; state: Live["state"] }[]>;
  /** What resting agents asked Fetch to look after. */
  waits?: { topic: Id; what: string; until: number }[];
}

/** The short names one session knows things by, and what they stand for. A name is given once and never means anything else. */
export class Handles {
  constructor(private ids: Record<string, Id[]> = {}) {}
  add(letter: string, id: Id): string {
    const l = (this.ids[letter] ??= []), at = l.indexOf(id);
    return letter + (at < 0 ? l.push(id) : at + 1);
  }
  /** Null for a name that was never given. */
  real(letter: string, name: string): Id | null {
    const m = /^([A-Z])(\d+)$/.exec(name.trim());
    return (m?.[1] === letter && this.ids[letter]?.[+m[2]! - 1]) || null;
  }
  has(letter: string, id: Id) { return this.ids[letter]?.includes(id) ?? false; }
  toJSON() { return this.ids; }
}

/** What a session was told so far. */
export interface Told { lines: Record<string, string>; seq: number }

const DAY = 86_400_000;
export const fenced = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
export const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + "…");
/** The start and, mostly, the end: an agent's message ends on what it wants. */
export const ends = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.floor(n / 3))} […] ${s.slice(-Math.floor((2 * n) / 3))}`);
const two = (n: number) => String(n).padStart(2, "0");
export function clock(at: number): string {
  const d = new Date(at);
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

const STATE = { working: "working", needs: "stopped at something only the owner's hand can answer there", idle: "at rest", asleep: "asleep" } as const;

/** Every line of the picture as it is now, by the name of its thing. `chat` is the topic whose chat this is, "" for the main one. */
export function scene(s: Store, a: Around, h: Handles, chat: Id, now: number): Map<string, string> {
  const L = new Map<string, string>(), topics = s.topics(), known = new Set(topics.map(t => t.id)), projects = new Map(s.projects().map(p => [p.id, p.name]));
  const k = (id: Id) => (known.has(id) ? h.add("K", id) : "");
  const recent = new Set([...a.live.filter(l => l.state === "working" || l.state === "needs").map(l => l.topic), ...s.open().map(q => q.topic), ...s.tasks().map(t => t.topic)]);
  for (const w of s.wishes()) L.set(`wish ${w.id}`, fenced(w.text));
  for (const t of topics) {
    if (chat && t.id !== chat) continue;
    const last = s.db.one("select max(at) at from message join about on about.message = message.id where topic = ?", t.id)?.at ?? t.created;
    // One nobody touched for long is only a name: it can be read when it comes up.
    const quiet = t.closed || (!chat && !recent.has(t.id) && now - last > 10 * DAY);
    const piece = pieceOn(s, t.id), plan = isPlan(t) && !t.closed && { planning_thread: true, ...(!quiet && { pieces: pieces(s, t.id).map(p => `${p.text}: ${standing(s, p).state === "draft" ? "not handed off" : standing(s, p).state}`), open: points(s, t.id).filter(p => p.list === "open").map(p => cut(p.text, 160)), parked: points(s, t.id).filter(p => p.list === "parked").length }) };
    L.set(k(t.id), fenced({ title: t.title, ...plan, ...(piece && { piece_of: k(piece.plan) }), ...(t.project && { project: projects.get(t.project) }), ...(t.closed ? { done: true } : quiet ? { quiet_since: clock(last).slice(4, 14) } : { goal: t.goal, status: t.status, next: t.next, folder: t.folder }) }));
  }
  const live = a.live.filter(l => (chat ? l.topic === chat : l.state !== "idle" && l.state !== "asleep") && known.has(l.topic));
  L.set("agents", live.length ? live.map(l => `${k(l.topic)} ${STATE[l.state]}`).sort().join("; ") : chat ? "none on this topic" : "all at rest");
  for (const [topic, on] of Object.entries(a.crews ?? {})) if (chat ? topic === chat : known.has(topic)) L.set(`agents on ${k(topic)}`, fenced(on.map(x => ({ agent: h.add("G", x.agent), ...(x.subject ? { subject: x.subject } : { first: true }), state: STATE[x.state], ...(chat && x.subject && a.said[x.agent] && { last_said: ends(a.said[x.agent]!.text, 1500) }) }))));
  const waits = Map.groupBy((a.waits ?? []).filter(w => (chat ? w.topic === chat : known.has(w.topic))), w => w.topic);
  for (const [topic, of] of waits) L.set(`agent on ${k(topic)} waits, Fetch will wake it`, fenced(of.map(w => ({ for: w.what, at_the_latest: clock(w.until) }))));
  const snoozed = s.kept<Record<Id, number>>("snoozed", {});
  // One the planner of its plan sees first isn't the owner's yet.
  for (const q of s.open()) if (q.held <= now && (!chat || q.topic === chat)) L.set(h.add("D", q.id), question(q, s, k, snoozed[q.id]));
  for (const t of s.tasks()) if (!chat || t.topic === chat) L.set(h.add("T", t.id), task(t, k, now));
  for (const m of s.chat(chat, { n: 30 })) if (m.kind === "act" && m.chat === chat && m.data.state !== "done") L.set(h.add("A", m.id), fenced({ act: m.text, state: m.data.state, ...(!!m.data.why && { note: m.data.why }) }));
  for (const d of s.db.all("select topic, why, text from delivery where state = 'failed' and changed > ? order by changed", now - DAY)) if (!chat || d.topic === chat) L.set(`undelivered to ${k(d.topic)}`, fenced({ words: cut(d.text, 200), why: d.why }));
  for (const p of a.places) L.set(h.add("F", p.path), fenced({ name: p.name, path: p.path, ...(p.project && { new_work_of_project: p.project }) }));
  for (const r of a.runners) L.set(h.add("M", r.name), fenced({ name: r.name, ...(r.for && { for: r.for }), ...(r.name === a.usual && { usual: true }) }));
  if (chat && a.said[chat]) L.set("last_said", fenced({ at: clock(a.said[chat]!.at), text: ends(a.said[chat]!.text, 8000) }));
  return L;
}

function question(q: Question, s: Store, k: (id: Id) => string, snoozed?: number) {
  const before = q.follows ? s.question(q.follows) : null, over = overIn(s, q.id), ideas = onIt(s, q);
  return fenced({ topic: k(q.topic), ...(over && { talked_over_in: k(over.plan) }), ...(ideas && { parked_ideas: ideas.map(x => x.text) }), kind: q.kind, question: q.asked.text, options: q.asked.options.map(o => `${o.label}: ${o.line}`), ...(q.asked.pick && { agent_pick: `${q.asked.pick.label}: ${q.asked.pick.why}` }),
    ...(q.blocks && { blocks: q.blocks }), ...(before?.settled && { follows: { question: cut(before.asked.text, 300), owner: answerOf(before) } }), said_since: s.onCard(q.id).filter(m => m.kind === "said").map(m => cut(m.text, 800)), asked: clock(q.created), ...(snoozed && { snoozed_until: clock(snoozed) }) });
}
function task(t: Task, k: (id: Id) => string, now: number) {
  const done = t.steps.filter(x => x.done).length;
  return fenced({ topic: k(t.topic), title: t.title, ...(t.steps.length && { steps: `${done} of ${t.steps.length}` }), ...(t.count && { count: `${t.count.done} of ${t.count.total} ${t.count.unit}` }), now: t.now, ...(now - t.moved > DAY && { last_moved: clock(t.moved) }), ...(t.waits && { waits_for: `${t.waits.on === "you" ? "the owner" : t.waits.on}: ${t.waits.why}` }) });
}
/** How it was settled, for whoever has to know whether the owner said so themselves. */
export const answerOf = (q: Question): string => `${q.rests ? "(their plan answered) " : ""}${saidOf(q)}`;
export function saidOf(q: Question): string {
  const s = q.settled;
  if (!s) return "";
  if (s.how !== "answered") return s.how === "closed" ? "closed it without an answer" : q.agent === OWN ? "(it was no longer needed)" : "(the agent took it back)";
  const o = q.asked.options.find(o => o.label === s.option);
  return [o && `${o.label}: ${o.line}`, s.words, !s.words && !o && "(a picture)"].filter(Boolean).join(" — ");
}

/** One line of the log as the assistant reads it, "" for one it need not. What agents wrote stands as a quoted value. */
/** A message as the assistant reads it. */
export function line(m: Message, s: Store, h: Handles, chat: Id, long: number): string {
  const on = m.about.filter(t => t !== chat).map(t => h.add("K", t)).join(", "), at = clock(m.at), where = m.chat === chat ? "" : m.chat ? ` in the chat of ${h.add("K", m.chat)}` : " in the main chat";
  const pics = m.pictures.length ? { pictures: m.pictures } : {};
  if (m.data.direct && m.who === "you") return `${at} owner, straight to the agent${on ? ` on ${on}` : ""}, not to you${where}: ${fenced(cut(m.text, where ? 200 : 1500))}`;
  if (m.kind === "said" && m.who === "you") return `${at} owner${m.data.re ? `, straight to the agent${on ? ` on ${on}` : ""} that brought ${h.add("R", m.data.re as Id)}` : ""}${where}: ${fenced(cut(m.text, where ? 200 : 1500))}${m.pictures.length ? ` with pictures ${fenced(m.pictures)}` : ""}`;
  if ((m.kind === "said" && m.who === "fetch") || m.kind === "brief") return where ? "" : `${at} you: ${fenced(cut(m.text, 1200))}`;
  if (m.kind === "act") return `${at} done${where}: ${fenced({ act: cut(m.text, 160), state: m.data.state })}`;
  if (m.kind === "settled") { const q = s.question(m.card); return `${at} ${m.data.rests ? "the plan answered for the owner" : m.who === "agent" ? "an agent took back" : m.who === "fetch" ? "no longer asked" : "the owner settled"}${on ? ` on ${on}` : ""}: ${fenced({ question: cut(String(m.data.question ?? ""), 200), ...(q && { owner: cut(answerOf(q), 400) }) })}`; }
  if (m.kind === "report") return `${at} ${h.add("R", m.id)}, reported${on ? ` on ${on}` : ""}: ${fenced({ text: cut(m.text, long), ...(m.pictures.length && { pictures: m.pictures.length }), ...(!!m.data.offer && { offers: m.data.offer }), ...(m.card && m.card !== m.id && s.question(m.card) && { after_the_owner_answered: cut(s.question(m.card)!.asked.text, 160) }) })}`;
  if (m.kind === "note") return chat ? `${at} noted on the topic: ${fenced({ text: cut(m.text, long), ...pics })}` : "";
  if (m.kind === "said") return `${at} an agent said${m.data.direct ? " to the owner" : ""} on ${on || "this topic"}: ${fenced(cut(m.text, m.data.direct && where ? 200 : long))}`;
  return "";
}

/** The first message's data: everything, and the talk so far. */
export function opening(s: Store, a: Around, h: Handles, chat: Id, now: number): { text: string; told: Told } {
  const seq = s.db.one("select max(seq) seq from message")?.seq ?? 0, lines = scene(s, a, h, chat, now);
  const talk = s.chat(chat, { n: chat ? 50 : 30 }), seen = new Set(talk.map(m => m.id));
  const lately = chat ? [] : [...s.db.all("select id from message where who = 'agent' and kind = 'report' and at > ? order by seq desc limit 40", now - 3 * DAY).map(r => r.id as Id), ...s.settled({ since: now - 14 * DAY, most: 40 }).flatMap(q => s.onCard(q.id).filter(m => m.kind === "settled").map(m => m.id))];
  const others = [...new Set(lately)].filter(id => !seen.has(id)).map(id => s.message(id)!).sort((x, y) => x.at - y.at);
  const text = [
    "<data>", ...[...lines].map(([k, v]) => `${k}: ${v}`),
    ...(others.length ? ["", "Lately, elsewhere:", ...others.map(m => line(m, s, h, chat, 700))] : []),
    ...(talk.length ? ["", "This chat so far:", ...talk.map(m => line(m, s, h, chat, chat ? 2000 : 700)).filter(Boolean)] : []),
    "</data>"].join("\n");
  return { text, told: { lines: Object.fromEntries(lines), seq } };
}

/** What changed since the session was last told. What was said in this chat itself, it took part in. */
export function since(s: Store, a: Around, h: Handles, chat: Id, now: number, told: Told): { text: string; told: Told } {
  const lines = scene(s, a, h, chat, now), news = s.after(told.seq, 400);
  const changed = [...lines].filter(([k, v]) => told.lines[k] !== v), gone = Object.keys(told.lines).filter(k => !lines.has(k));
  const log = news.filter(m => (!chat || m.about.includes(chat)) && !(m.chat === chat && m.who !== "agent" && m.kind !== "settled" && !m.data.re && !m.data.direct)).map(m => line(m, s, h, chat, 1200)).filter(Boolean);
  const text = changed.length || gone.length || log.length ? ["<data>", ...changed.map(([k, v]) => `${k}: ${v}`), ...(gone.length ? [`No longer there: ${gone.join(", ")}`] : []), ...(log.length ? ["", "Since your last reply:", ...log] : []), "</data>"].join("\n") : "";
  return { text, told: { lines: Object.fromEntries(lines), seq: news.at(-1)?.seq ?? told.seq } };
}
