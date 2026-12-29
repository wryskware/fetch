//! The plan of a planning thread: what holds now, in lists, and never how it was talked about. Its goal is the topic's. The planner writes it with one tool, the
//! user changes it on the page, and the pieces of work in it become topics once the user gives the go. The rules for all of that are here, for the page and the tool alike.
import { answerOf, cut } from "./assistant/picture";
import type { Store } from "./store/store";
import type { Done, Id, Message, Point, Topic } from "./store/types";

export type List = Point["list"];
export const LISTS = ["decided", "open", "piece", "parked"] as const;
const LETTER: Record<List, string> = { decided: "D", open: "O", piece: "P", parked: "K" };
/** What the planner calls a line: D1 a decision, O1 an open question, P1 a piece, K1 a parked idea. */
export const nameOf = (p: Pick<Point, "list" | "n">) => `${LETTER[p.list]}${p.n}`;

/** One line of a plan, and everything a piece's agent has to know. */
const TEXT = 240, WHY = 300, BRIEF = 4000, TITLE = 80;
/** More lines than this in one list don't fit beside the talk. */
const MANY: Record<List, number> = { decided: 12, open: 7, piece: 8, parked: 8 };

export interface Line { id?: string; text?: string; why?: string; asking?: boolean; done?: string; brief?: string; goes?: string; behind?: string; runner?: string }
/** What the planner writes at once. `drop` names lines that no longer hold. */
export interface Written { title?: string; goal?: string; decided?: Line[]; open?: Line[]; piece?: Line[]; parked?: Line[]; drop?: string[] }

class No extends Error {}
const no = (why: string): never => { throw new No(why); };
/** All of it or nothing: what was refused half way leaves the plan as it was. */
function all<T extends object>(s: Store, work: () => T): Done<T> {
  try { return { ok: true, ...s.db.change(work) }; } catch (e) { if (e instanceof No) return { ok: false, why: e.message }; throw e; }
}
const flat = (v: string | undefined) => v?.replace(/\s+/g, " ").trim();
const same = (a: string, b: string) => flat(a)!.toLowerCase() === flat(b)!.toLowerCase();
function short(v: string | undefined, what: string, most: number) { const t = flat(v); return t && t.length > most ? no(`${what} is ${t.length} characters, over ${most}: say it in one sentence`) : t; }

const asPoint = (r: any): Point => ({ ...r, asking: !!r.asking });
export const isPlan = (t: Topic | null | undefined): t is Topic & { kind: "plan" } => t?.kind === "plan";
export function points(s: Store, plan: Id, gone = false): Point[] { return s.db.all(`select * from point where plan = ? ${gone ? "" : "and gone = 0"} order by list, n`, plan).map(asPoint); }
export const point = (s: Store, id: Id): Point | null => { const r = s.db.one("select * from point where id = ?", id); return r && asPoint(r); };
export const pieces = (s: Store, plan: Id) => points(s, plan).filter(p => p.list === "piece");
/** The piece a topic is, in the thread that has it now. */
export function pieceOn(s: Store, topic: Id): Point | null {
  const r = topic && s.db.one("select point.* from point join topic on topic.id = point.plan where point.topic = ? and gone = 0 and topic.closed = 0 order by checked <> 0, go desc limit 1", topic);
  return r ? asPoint(r) : null;
}
/** Whether an agent has it, or had it to the end. One that didn't start or was stopped can be changed and handed off anew. */
const held = (s: Store, p: Point) => !!p.over || (!!p.go && !!p.line && !startable(s, p));
/** Whether what comes after this piece can begin. */
export const finished = (s: Store, p: Point) => !!p.checked || (!!p.topic && !!s.topic(p.topic)?.closed);

// ---- cards that are talked over ----

interface Over { plan: Id; at: number }
const overs = (s: Store) => s.kept<Record<Id, Over>>("talkedOver", {});
/** The thread in which the user talks over a question that is on their card, and since when. */
export function overIn(s: Store, card: Id): Over | null { const o = overs(s)[card], t = o && s.topic(o.plan); return t && !t.closed ? o : null; }
export function talkOver(s: Store, card: Id, plan: Id) { s.keep("talkedOver", { ...Object.fromEntries(Object.entries(overs(s)).filter(([id]) => id !== card).slice(-100)), [card]: { plan, at: s.clock() } }); }

// ---- what the planner knows ----

/** When the planner last saw all of it. What the user changed since is not overwritten unseen. */
const seen = (s: Store, plan: Id) => s.kept<Record<Id, number>>("planSeen", {})[plan] ?? 0;
export function saw(s: Store, plan: Id, at = s.clock()) { s.db.change(() => s.keep("planSeen", { ...s.kept<Record<Id, number>>("planSeen", {}), [plan]: at })); }

/** What happened that the planner has not heard of: the user's own changes to the plan and their go, and what came from the pieces without waking it. */
export function news(s: Store, plan: Id): string {
  const since = seen(s, plan), L: string[] = [];
  for (const p of points(s, plan, true)) {
    const name = nameOf(p);
    if (p.who === "you" && p.gone > since) L.push(`the user struck ${name}, “${p.text}”`);
    else if (p.who === "you" && !p.gone && p.changed > since) L.push(`the user changed ${name}: ${line(p)}`);
    if (p.gone) continue;
    if (p.go > since && !ownStart(s, p.id)) L.push(`the user gave the go for ${name}, “${p.text}”`);
  }
  const t = s.kept<Record<Id, number>>("goalBy", {})[plan] ?? 0;
  if (t > since) L.push(`the user changed the goal: “${s.topic(plan)?.goal}”`);
  const from = brought(s, plan, since);
  return L.length || from.length ? [`From Fetch, not the user's words.${L.length ? ` In the plan since you last saw it: ${L.join("; ")}.` : ""}`, from.length > 0 && `Since then:\n${from.map(x => `- ${x}`).join("\n")}`].filter(Boolean).join("\n") : "";
}
/** What the pieces' agents reported and asked and the user answered there since a moment. */
function brought(s: Store, plan: Id, since: number): string[] {
  const now = s.clock(), all: { at: number; text: string }[] = [], flat = (t: string, n: number) => cut(t.replace(/\s+/g, " ").trim(), n);
  for (const p of pieces(s, plan)) if (p.topic && p.go) {
    const name = nameOf(p);
    for (const m of s.chat(p.topic, { n: 60 })) if (m.kind === "report" && m.at > since && !m.data.finished)
      all.push({ at: m.at, text: `${name} reported${m.data.under ? "" : " to the user"}: “${flat(m.text, 700)}”${m.pictures.length ? ` Pictures: ${m.pictures.join(", ")}` : ""}${m.files.length ? ` Files: ${m.files.join(", ")}` : ""}${m.data.offer ? ` It offers a topic of its own: ${flat(JSON.stringify(m.data.offer), 500)}` : ""}` });
    for (const q of s.settled({ topic: p.topic, since: since + 1, most: 20 })) if (!q.rests && q.settled!.how !== "withdrawn")
      all.push({ at: q.settled!.at, text: `${name} had asked “${flat(q.asked.text, 300)}” and the user ${q.settled!.how === "closed" ? "closed it without an answer" : `answered: ${flat(answerOf(q), 500)}`}` });
    for (const q of s.open()) if (q.topic === p.topic && q.created > since && q.held <= now) all.push({ at: q.created, text: `${name} asks the user: “${flat(q.asked.text, 300)}” (card ${q.id})` });
  }
  // A question that is talked over here and comes from elsewhere.
  for (const [id, o] of Object.entries(overs(s))) {
    const q = o.plan === plan ? s.question(id) : null, how = q?.settled?.how;
    if (q && !q.settled && q.follows && q.created > since && pieceOn(s, q.topic)?.plan !== plan)
      all.push({ at: q.created, text: `The user took back what you had answered. They are asked again, now on card ${id}: “${flat(q.asked.text, 300)}” What they decide about it from now on can answer it` });
    if (q?.settled && q.settled.at > since && !q.rests && pieceOn(s, q.topic)?.plan !== plan)
      all.push({ at: q.settled.at, text: `The question you talk over, “${flat(q.asked.text, 300)}” (card ${id}), is settled: ${how === "withdrawn" ? "its agent took it back" : how === "closed" ? "the user closed it without an answer" : `the user answered ${flat(answerOf(q), 500)}`}` });
  }
  return all.sort((a, b) => a.at - b.at).slice(-20).map(x => x.text);
}

// ---- writing it ----

const next = (s: Store, plan: Id, list: List) => 1 + (s.db.one("select max(n) n from point where plan = ? and list = ?", plan, list)?.n ?? 0);
function find(s: Store, plan: Id, name: string, list?: List): Point {
  const p = points(s, plan, true).find(p => nameOf(p).toLowerCase() === name.trim().toLowerCase() || p.id === name);
  if (!p) return no(`there is no ${name} in the plan`);
  if (list && p.list !== list) return no(`${name} is not in that list. To move something, drop it there and write it here`);
  return p.gone ? no(p.who === "you" ? `the user struck ${name}, “${p.text}”. It is only back when they say so` : `${name} was dropped`) : p;
}
function put(s: Store, p: Point, f: Partial<Point>) {
  const turned = f.text !== undefined && f.text !== p.text, now = s.clock();
  // The mark on the one that is being asked changes nothing of what it says.
  const other = f.who === "you" || Object.entries(f).some(([k, v]) => k !== "asking" && k !== "who" && v !== undefined && v !== p[k as keyof Point]);
  s.db.set("point", p.id, { ...f, ...(turned && { was: p.text }), changed: other ? now : undefined });
}

/** What the planner writes. A line with an id changes that one; one without is new, unless the list says just that already. */
export function write(s: Store, plan: Id, w: Written): Done<{ lines: Id[] }> {
  return all(s, () => {
    const t = s.topic(plan);
    if (!isPlan(t)) return no("that topic is no planning thread");
    const since = seen(s, plan), lines: Id[] = [], pending: [Id, string][] = [];
    const goal = short(w.goal, "the goal", TEXT), title = short(w.title, "the title", TITLE);
    if (goal && (s.kept<Record<Id, number>>("goalBy", {})[plan] ?? 0) > since) no(`the user changed the goal to “${t.goal}” since you last read the plan. Take that in, and write again`);
    if (goal && goal !== t.goal) s.keep("goalAt", { ...s.kept<Record<Id, number>>("goalAt", {}), [plan]: s.clock() });
    if (goal || title) s.setTopic(plan, "fetch", { ...(goal && { goal }), ...(title && { title }) });
    const mine = (p: Point) => { if (p.who === "you" && p.changed > since) no(`the user changed ${nameOf(p)} to “${p.text}” since you last read the plan. Take that in, and write again`); };
    for (const name of w.drop ?? []) {
      const p = find(s, plan, name);
      mine(p);
      if (p.go && !startable(s, p)) no(p.line ? `${nameOf(p)} is with its agent already, so it can't be dropped. The user can stop it on its line in the thread` : `the user gave the go for ${nameOf(p)}. Only they can take it back`);
      s.db.set("point", p.id, { gone: s.clock(), who: "planner", asking: false });
    }
    for (const list of LISTS) for (const l of w[list] ?? []) {
      const text = short(l.text, "a line", list === "piece" ? TITLE : TEXT), why = short(l.why, "the reason", WHY), done = short(l.done, "what done means", WHY), brief = l.brief?.trim();
      if (brief && brief.length > BRIEF) no(`the brief is ${brief.length} characters, over ${BRIEF}: put the long part in a file and name the file`);
      const old = l.id ? find(s, plan, l.id, list) : points(s, plan).find(p => p.list === list && text && same(p.text, text));
      if (!old && !text) no("a new line needs its text");
      if (old) mine(old);
      const theirs = !old && points(s, plan, true).find(p => p.list === list && p.who === "you" && p.changed > since && same(p.gone ? p.text : p.was, text!));
      if (theirs) no(`the user ${theirs.gone ? "struck" : "changed"} “${text}”${theirs.gone ? "" : ` to “${theirs.text}”`} since you last read the plan. Take that in, and write again`);
      if (old?.go && !startable(s, old) && [text, done, brief, l.goes, l.behind, l.runner].some(v => v !== undefined)) no(!old.line ? `the user gave the go for ${nameOf(old)} as it is. Ask them to take it back first, or put what is new in a piece of its own` : `${nameOf(old)} is with its agent already. What is new goes in a piece of its own, or the user tells its agent`);
      if (list === "piece" && !(done ?? old?.done)) no(`“${text ?? old?.text}” needs done: what has to be so for it to be finished`);
      const goes = l.goes === undefined ? undefined : l.goes.trim() && toTopic(s, plan, l.goes.trim(), old?.id);
      const f = { text, why, asking: l.asking, ...(list === "piece" && { done, brief, goes, runner: l.runner?.trim() }), who: "planner" as const };
      if (l.asking) s.db.run("update point set asking = 0 where plan = ? and asking <> 0", plan);
      let id = old?.id;
      if (old) put(s, old, f);
      else {
        id = s.db.id(s.clock());
        s.db.insert("point", { id, plan, list, n: next(s, plan, list), created: s.clock(), changed: s.clock(), ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) });
      }
      lines.push(id!);
      // It may name one that is written further on.
      if (list === "piece" && l.behind !== undefined) pending.push([id!, l.behind.trim()]);
    }
    for (const [id, name] of pending) {
      const first = name && (pieces(s, plan).find(p => same(p.text, name)) ?? find(s, plan, name, "piece"));
      for (let p = first || null; p; p = p.behind ? point(s, p.behind) : null) if (p.id === id) no(`${name} would wait for itself`);
      s.db.set("point", id, { behind: first ? first.id : "" });
    }
    return { lines };
  });
}
/** The topic a piece is to go to. */
function toTopic(s: Store, plan: Id, name: string, piece?: Id): Id {
  const t = s.topic(name) ?? s.topics().find(t => !t.closed && same(t.title, name));
  if (!t) return no(`there is no topic ${name}. Leave goes_to out for a new one`);
  if (isPlan(t)) return no("a piece goes to a topic with work in it, not to a planning thread");
  const other = pieceOn(s, t.id);
  return other && other.plan !== plan && other.id !== piece && !finished(s, other) ? no(`“${t.title}” has a piece of another planning thread now, “${s.topic(other.plan)?.title}”`) : t.id;
}
/** What of it is too long to stand beside the talk, "" when it fits. */
export function tooLong(s: Store, plan: Id): string {
  const by = Map.groupBy(points(s, plan), p => p.list), much = LISTS.filter(l => (by.get(l)?.length ?? 0) > MANY[l]);
  return much.length ? `The plan has ${much.map(l => `${by.get(l)!.length} ${{ decided: "decisions", open: "open questions", piece: "pieces", parked: "parked ideas" }[l]}`).join(" and ")}, more than fits beside the talk. Merge what belongs together, and drop what no longer matters.` : "";
}

/** A piece is a draft again, and so is every one that would wait for it. */
function back(s: Store, p: Point) {
  s.db.set("point", p.id, { go: 0 });
  for (const x of pieces(s, p.plan)) if (x.behind === p.id && x.go && !x.line) back(s, x);
}
/** The user's own hand on a line: other words, struck, or back again. */
export function edit(s: Store, id: Id, c: { text?: string; why?: string; done?: string; gone?: boolean }): Done {
  return all(s, () => {
    const p = point(s, id);
    if (!p) return no("that line is gone");
    if (held(s, p)) return no("its agent has it already. Say what is different in the talk");
    if ([c.text, c.why, c.done, c.gone].every(v => v === undefined)) return no("nothing is said of what to change");
    if (c.gone && p.go) back(s, p);
    if (c.gone !== undefined) { s.db.set("point", id, { gone: c.gone ? s.clock() : 0, changed: s.clock(), who: "you", asking: false }); return {}; }
    const text = flat(c.text), why = flat(c.why), done = flat(c.done);
    if (text === "") return no("a line can't be empty; strike it instead");
    if (done === "" && p.list === "piece") return no("a piece needs what has to be so for it to be finished");
    if ([text, why, done].some(v => v && v.length > WHY)) return no(`a line can have ${WHY} characters at most`);
    put(s, p, { text, why, done, who: "you", gone: 0 });
    return {};
  });
}
export function setGoal(s: Store, plan: Id, goal: string): Done {
  return all(s, () => {
    const to = flat(goal);
    if (!isPlan(s.topic(plan))) return no("that topic is no planning thread");
    if (!to || to.length > WHY) return no(to ? `a goal can have ${WHY} characters at most` : "a goal can't be empty");
    s.setTopic(plan, "you", { goal: to });
    for (const key of ["goalBy", "goalAt"]) s.keep(key, { ...s.kept<Record<Id, number>>(key, {}), [plan]: s.clock() });
    return {};
  });
}

// ---- the go ----

/** Whether the go can be given for it: it was not yet, or what came of it was stopped or failed. */
export function startable(s: Store, p: Point): boolean {
  if (p.list !== "piece" || p.gone || p.over) return false;
  return !p.go || (!!p.line && ["failed", "stopped"].includes(String(s.message(p.line)?.data.state)));
}
/** The pieces the planner started without asking, each with the decisions it went by. */
const owns = (s: Store) => s.kept<Record<Id, string>>("ownStarts", {});
export const ownStart = (s: Store, piece: Id): string => owns(s)[piece] ?? "";
/** The pieces the user held back after their go. */
const kept = (s: Store) => s.kept<Id[]>("heldBack", []);
const stopped = (s: Store, p: Point) => !!p.line && s.message(p.line)?.data.state === "stopped";
/** Whether the planner may start these without asking. One yes of the user holds for a whole thread, for what serves the same goal and what their decisions cover: `by` names those.
 * What they stopped or held back is theirs again. */
export function goesOn(s: Store, plan: Id, them: Point[], by: string[]): Done<{ by: string }> {
  const all = points(s, plan, true), yes = Math.max(0, ...all.filter(p => p.go && !ownStart(s, p.id) && !stopped(s, p)).map(p => p.go));
  if (!yes) return { ok: false, why: "the user has not agreed to any work in this thread yet, or stopped it. Offer to start, and take their yes" };
  if ((s.kept<Record<Id, number>>("goalAt", {})[plan] ?? 0) > yes) return { ok: false, why: "the goal is another one than when the user gave their yes. Offer to start, and take their yes for this one" };
  const rests = by.map(n => all.find(p => !p.gone && p.list === "decided" && nameOf(p).toLowerCase() === n.trim().toLowerCase())), none = by.filter((_, i) => !rests[i]);
  if (none.length) return { ok: false, why: `${none.join(", ")} is no decision in the plan. by names what the user decided, such as D2` };
  const theirs = them.filter(p => stopped(s, p) || kept(s).includes(p.id));
  if (theirs.length) return { ok: false, why: `the user stopped or held back ${theirs.map(nameOf).join(", ")}. It starts again only when they say so` };
  return { ok: true, by: rests.map(p => p!.text.replace(/\.$/, "")).join("; ") };
}
/** What the user said that started pieces, and which. */
const used = (s: Store) => s.kept<Record<Id, Id[]>>("goWords", {});
/** The go for these pieces: the user's, with the message `from` that gives it where there is one, or with `by` the planner's own, by those decisions. Fetch starts each as soon as nothing it waits for is left. */
export function go(s: Store, plan: Id, ids: Id[], by = "", from: Id = ""): Done<{ pieces: Point[] }> {
  return all(s, () => {
    if (!ids.length) return no("no piece is named");
    const them = [...new Set(ids)].map(id => { const p = point(s, id); return p?.plan === plan && !p.gone && p.list === "piece" ? p : no("that piece is no longer in the plan"); });
    for (const p of them) {
      if (!startable(s, p)) return no(`“${p.text}” ${p.over ? "is finished" : "was started already"}`);
      // The topic may have got other work since the plan was written.
      if (p.goes) toTopic(s, plan, p.goes, p.id);
      const first = p.behind ? point(s, p.behind) : null;
      if (first && !first.gone && !finished(s, first) && !first.go && !them.some(x => x.id === first.id)) return no(`“${p.text}” waits for “${first.text}”, which hasn't been started. Start that one too`);
    }
    // One the user started and that failed is still theirs, whoever starts it anew.
    const own = by ? them.filter(p => !p.go || ownStart(s, p.id)) : [];
    for (const p of them) s.db.set("point", p.id, { go: s.clock(), line: "" });
    if (from) s.keep("goWords", { ...Object.fromEntries(Object.entries(used(s)).filter(([id]) => id !== from).slice(-100)), [from]: [...(used(s)[from] ?? []), ...them.map(p => p.id)] });
    s.keep("ownStarts", { ...Object.fromEntries(Object.entries(owns(s)).filter(([id]) => !them.some(p => p.id === id)).slice(-300)), ...Object.fromEntries(own.map(p => [p.id, by])) });
    if (kept(s).some(id => them.some(p => p.id === id))) s.keep("heldBack", kept(s).filter(id => !them.some(p => p.id === id)));
    return { pieces: them };
  });
}
/** A parked idea becomes a piece and has its go at once. */
export function startIdea(s: Store, id: Id): Done<{ piece: Point }> {
  return all(s, () => {
    const p = point(s, id), now = s.clock();
    if (!p || p.gone || p.list !== "parked") return no("that idea is no longer in the plan");
    const text = p.text.replace(/[.\s]+$/, ""), title = text.length <= TITLE ? text : `${text.slice(0, TITLE - 1).replace(/\s+\S*$/, "")}…`, piece = s.db.id(now);
    s.db.insert("point", { id: piece, plan: p.plan, list: "piece", n: next(s, p.plan, "piece"), text: title, done: "What the idea is after is there, was tried out, and goes against nothing that was decided.",
      brief: `An idea that was parked while the plan was made, and that the user now started as it is: “${p.text}”${p.why ? ` Why: ${p.why}` : ""}\nNobody worked out more than that. Settle what has a usual answer yourself, and ask about what only the user can decide.`, go: now, created: now, changed: now, who: "planner" });
    s.db.set("point", id, { gone: now, who: "planner" });
    return { piece: point(s, piece)! };
  });
}
/** Takes the go back for one that still waits for another. */
export function hold(s: Store, id: Id): Done {
  return all(s, () => {
    const p = point(s, id);
    if (!p?.go || p.line) return no("it has begun already");
    back(s, p);
    s.keep("heldBack", [...kept(s).filter(x => x !== id), id].slice(-300));
    s.db.set("point", id, { who: "you", changed: s.clock() });
    return {};
  });
}
/** Starts one now that would wait for another. */
export const dontWait = (s: Store, id: Id): Done => all(s, () => { const p = point(s, id); if (!p?.go || p.line) return no("it has begun already"); s.db.set("point", id, { behind: "" }); return {}; });

/** Whether a question found in a planner's words asks for the go. It is written freely, so this goes by what such a question has: a word for beginning, and as a choice, if there are any, to leave it. */
export const asksForGo = (q: { text: string; options: { line: string }[] }) => /^(shall|should|may|can|could|will|would|do|does|is|are|ok|okay|ready)\b/i.test(q.text.trim()) && /\b(start|begin|build|launch|dispatch|kick off|go ahead|hand(ed)? (off|over|out|\w+ (off|over|out|to)|pieces?|it|them|the|both|all)|send|sent)\b/i.test(q.text)
  && (!q.options.length || q.options.some(o => /\b(leave|not|nothing|wait|waits|hold|later|unstarted|for now|yet|don't)\b/i.test(o.line)));
/** What an answer on a card says: the choice, as it stood there, and the words with it. The bare letter says nothing by itself. */
function taken(s: Store, m: Message): string[] {
  const o = s.question(m.card)?.asked.options.find(o => o.label === m.data.option);
  return [...(o ? [o.line, `${o.label}: ${o.line}`, `${o.label}: ${o.line} — ${m.text}`] : []), m.text].filter(t => t.trim());
}
const squash = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Whether the user said this in the talk, in words that were passed on to it, or as their answer on one of its cards. The planner judges whether it is a go, and names the words it takes for one, so that it never starts anything on words that nobody said. */
export function saidGo(s: Store, plan: Id, words: string, them: Point[]): Done<{ from: Id }> {
  const said = squash(words), passed = s.passedOn(plan), others = new Set(passed.map(m => m.id)), all = [...s.chat(plan, { n: 60 }).filter(m => !others.has(m.id)), ...passed].sort((a, b) => a.at - b.at || a.seq - b.seq);
  const theirs = all.flatMap(m => (m.who !== "you" ? [] : m.kind === "settled" && m.about[0] === plan && m.data.how === "answered" ? [{ id: m.id, at: m.at, texts: taken(s, m) }] : (m.chat === plan || others.has(m.id)) && m.kind !== "settled" ? [{ id: m.id, at: m.at, texts: [m.text] }] : [])).slice(-3);
  // Whole sentences: “start 1” is also in “don't start 1 yet”.
  const whole = (text: string) => { const all = text.split(/[.!?;\n]+/).map(squash).filter(Boolean); return all.some((_, i) => all.some((_, j) => j >= i && all.slice(i, j + 1).join(" ") === said)); };
  const m = said ? theirs.findLast(m => m.texts.some(whole)) : undefined;
  if (!m) return { ok: false, why: "go must be the user's own words from the last things they said, a whole sentence, or the choice they took on a card of this thread, whole; copied either way. Read their last words again and copy what says it. Only when nothing there does, ask them" };
  // They may ask for work that is written into the plan only then. But a yes that started something is not a yes to all that is thought of later.
  const had = used(s)[m.id], later = them.filter(p => p.created >= m.at && !had?.includes(p.id)), again = them.filter(p => had?.includes(p.id) && (stopped(s, p) || kept(s).includes(p.id)));
  if (had && later.length) return { ok: false, why: `those words started other work already, and ${later.map(nameOf).join(", ")} came into the plan after them. Offer to start it` };
  return again.length ? { ok: false, why: `the user stopped or held back ${again.map(nameOf).join(", ")} after they said that. It starts again only when they say so anew` } : { ok: true, from: m.id };
}
/** The agent of a piece says that it is finished. What it says of it is for the planner, who looks for itself. */
export function finish(s: Store, topic: Id, words: string, agent: Id = ""): Done<{ piece: Point }> {
  return all(s, () => {
    const p = pieceOn(s, topic);
    if (!p) return no("this topic is no piece of a plan");
    if (p.over) return no(p.checked ? "you said that already. News goes to the user with report_to_user" : "you said that already, and the planner looks at it now. When something is missing, it tells you");
    s.db.set("point", p.id, { over: s.clock() });
    s.say({ who: "agent", kind: "report", text: words, about: [topic], agent, data: { under: p.plan, finished: true, read: s.clock() } });
    return { piece: point(s, p.id)! };
  });
}

// ---- how the pieces stand ----

export interface Standing { state: "draft" | "waits" | "starts" | "going" | "asks" | "rests" | "checks" | "done" | "failed" | "stopped" | "closed"; says: string }
/** What only the running Fetch knows of a topic. */
export interface Seen { starting: boolean; working: boolean; needs: boolean }
/** How a piece stands: worked out from its topic, never from what somebody says of it. */
export function standing(s: Store, p: Point, now?: (topic: Id) => Seen): Standing {
  if (p.checked) return { state: "done", says: "Finished" };
  if (!p.go) return { state: "draft", says: "" };
  const line: Message | null = p.line ? s.message(p.line) : null, first = p.behind ? point(s, p.behind) : null;
  if (!line) return first && !first.gone && !finished(s, first) ? { state: "waits", says: `Starts when ${first.n} is finished` } : { state: "starts", says: "Starting" };
  if (line.data.state === "failed") return { state: "failed", says: `Didn't start: ${line.data.why || "no reason is known"}` };
  if (line.data.state === "stopped") return { state: "stopped", says: "You stopped it" };
  const t = s.topic(p.topic), at = t && now?.(t.id);
  if (!t) return { state: "failed", says: "Its topic is gone" };
  if (t.closed) return { state: "closed", says: "Archived" };
  const asked = s.open().filter(q => q.topic === t.id), q = asked.find(q => q.held <= s.clock());
  if (q) return { state: "asks", says: `Asks you: ${cut(q.asked.text, 90)}` };
  if (p.over) return { state: "checks", says: "Finished, being checked" };
  if (asked[0]) return { state: "going", says: `Asks the planner: ${cut(asked[0].asked.text, 90)}` };
  if (at?.needs) return { state: "asks", says: "Stopped for you in its own tab" };
  const task = s.tasks({ topic: t.id }).sort((a, b) => b.moved - a.moved)[0], much = task?.steps.length ? `${same(task.title, p.text) ? "" : `${cut(task.title, 60)}, `}${task.steps.filter(x => x.done).length} of ${task.steps.length}` : task ? cut(task.now || task.title, 90) : "";
  if (line.data.state === "doing" || at?.starting) return { state: "starts", says: p.goes ? "On its way to the agent" : "Starting" };
  if (task?.waits) return { state: "going", says: `Waits for ${task.waits.why}` };
  return now ? (at?.working ? { state: "going", says: much || "Working" } : { state: "rests", says: much ? `At rest. ${much}` : "Its agent rests" }) : { state: "going", says: much };
}

/** The whole plan as an agent reads it. `for_piece`: without what is only the planner's. */
export function asText(s: Store, plan: Id, forPiece: Id = ""): string {
  const t = s.topic(plan)!, by = Map.groupBy(points(s, plan), p => p.list), of = (l: List) => by.get(l) ?? [];
  const block = (head: string, l: Point[], row: (p: Point) => string) => l.length > 0 && `${head}\n${l.map(p => `- ${row(p)}`).join("\n")}`;
  const own = (p: Point) => (p.who === "you" && !forPiece ? " (the user's own words)" : "");
  return [
    `Goal: ${t.goal || "not settled yet"}`,
    block("Decided:", of("decided"), p => `${forPiece ? "" : `${nameOf(p)}: `}${line(p)}${own(p)}`),
    block(forPiece ? "Still open, with what to go by until the user decides:" : "Still open:", of("open"), p => `${forPiece ? "" : `${nameOf(p)}: `}${p.text}${p.why ? ` (${forPiece ? "go by" : "you would take"}: ${p.why})` : ""}${p.asking && !forPiece ? " [you are asking this now]" : ""}${own(p)}`),
    block("Pieces of work:", of("piece"), p => {
      const st = standing(s, p), first = p.behind ? point(s, p.behind) : null, to = p.goes || p.topic ? s.topic(p.topic || p.goes) : null;
      if (forPiece) return `${p.n}. ${p.text}${p.id === forPiece ? " (this one is yours)" : ` [${st.state === "draft" ? "not started" : st.state === "done" ? "finished" : st.state === "waits" ? "waits for another" : "with another agent"}${to ? `, topic ${to.id}` : ""}]`}`;
      return `${nameOf(p)}: ${p.text}. Done means: ${p.done.replace(/\.$/, "")}${p.brief ? `. Has a brief of ${p.brief.length} characters` : ""}${to ? `. Goes to “${to.title}” (${to.id})` : ". Goes to a new topic"}${p.runner ? `, on ${p.runner}` : ""}${first ? `. After ${nameOf(first)}` : ""} [${st.state === "draft" ? "not handed off" : [st.state, st.says].filter(Boolean).join(": ")}]${own(p)}`;
    }),
    !forPiece && block("Parked:", of("parked"), p => `${nameOf(p)}: ${line(p)}${own(p)}`),
  ].filter(Boolean).join("\n\n");
}
const line = (p: Point) => `${p.text}${p.why ? ` Why: ${p.why}` : ""}`;
