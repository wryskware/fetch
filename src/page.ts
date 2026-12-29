//! What the page shows, read from the store and from what is under way. Nothing here changes anything.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { basename, isAbsolute } from "node:path";
import { answerOf, cut, saidOf } from "./assistant/picture";
import { type ActState, DONE, type Fetch, onlyDone } from "./fetch";
import { namedFiles, shownBy, shownFile, type Shown } from "./files";
import { picturesIn } from "./pictures";
import { isPlan, overIn, pieceOn, points, startable } from "./plan";
import { onIt } from "./ways";
import { isRun, onlyFiles, OWN, type Id, type Message, type Offer, type Question, type Task } from "./store/types";

/** How many lines of a chat the page gets at a time. */
/** The lines of a chat one part has, and at most so many reports between them. */
const LINES = 40, REPORTS = 300, DAY = 86_400_000;
/** So many reports the page has as cards at a time. The next come as these are read. */
const CARDS = 100;
/** A task that ended can still be looked up this long. */
const ENDED_MS = DAY;

/** So long a changed line of a plan says what it said before, and one the user struck can be put back. */
const WAS = DAY / 2, BACK = 10 * 60_000;

/** The first line of what an agent brought, without its marks, cut at a word. */
export function gist(text: string, most = 200): string {
  const line = (text.split("\n").find(l => l.trim() && !/^\s*(```|~~~)/.test(l)) ?? "").replace(/^\s*(#{1,6}|[-*•+]|\d+[.)])\s+/, "").replace(/\*\*|`/g, "").trim();
  return line.length <= most ? line : line.slice(0, most).replace(/\s+\S*$/, "") + "…";
}

export class Page {
  /** Pictures and files the page may ask for by their id, and where they are. */
  readonly pictures = new Map<string, string>();
  constructor(private readonly f: Fetch) {}
  get copiesTrouble() { return this.f.copies?.trouble ?? ""; }

  idOf(path: string): string {
    const id = createHash("sha256").update(path).digest("hex").slice(0, 24);
    this.pictures.set(id, path);
    return id;
  }
  /** The file at an address the page was given: its id, and its name for whoever saves it. A page from an older version has only the id. Another name is
   * no file: an agent's page that links to one beside it would show itself there. */
  fileAt(address: string): string | undefined {
    const [id = "", ...name] = address.split("/"), path = this.pictures.get(id);
    if (!path || !name.length) return path;
    try { return decodeURIComponent(name.join("/")) === basename(path) ? path : undefined; } catch { return undefined; }
  }
  /** The files that go with a message. */
  private attached(list: string[]) { return [...new Set(list)].filter(isAbsolute).map(p => { const f = shownFile(p, this.idOf(p)); return f.gone ? { ...f, ...this.why(p) } : f; }); }
  private why(path: string) { const why = this.f.copies?.why(path); return why ? { why } : {}; }
  /** The addresses of the files a text names, by the words it names them with; and those that can play, unless they came with it. */
  named(text: string, came: string[] = []): { links?: Record<string, string>; plays?: Shown[] } {
    const all = namedFiles(text);
    if (!all.size) return {};
    const had = new Set(this.attached(came).map(f => `${f.name} ${f.size}`)), plays = this.attached([...all.values()]).filter(f => (f.kind === "video" || f.kind === "audio") && !had.has(`${f.name} ${f.size}`));
    return { links: Object.fromEntries([...all].map(([words, path]) => [words, `${this.idOf(path)}/${encodeURIComponent(basename(path))}`])), ...(plays.length && { plays }) };
  }
  private shown(list: string[]) {
    const own = picturesIn(this.f.o.dir) + "/";
    return [...new Set(list)].filter(isAbsolute).map(p => ({ id: this.idOf(p), name: p.startsWith(own) ? "picture" : basename(p), size: shownFile(p, "").size, ...(!existsSync(p) && { gone: true, ...this.why(p) }) }));
  }

  /** Whose words a line is, for the page. */
  who(agent: Id) { const a = this.f.store.agent(agent); return { by: agent, name: a?.subject || a?.name || "", provider: a?.provider ?? "" }; }

  // ---- the lines of a chat ----

  /** A message as a line of `chat`, null for one that is no line there. */
  line(m: Message, chat: Id) {
    const s = this.f.store, d = m.data, topic = m.about[0] ?? "", base = { id: m.id, at: m.at, in: m.chat, ...(d.direct === true && { direct: true }), ...(m.pictures.length && { pictures: this.shown(m.pictures) }), ...(m.files.length && { files: this.attached(m.files) }) };
    // Before this Fetch, an answer given through the assistant was written down as an act.
    if (m.kind === "act" && d.state === "done" && m.text.startsWith("Answered: ")) return { ...base, who: "settled" as const, how: "answered", question: m.text.slice(10), answer: d.detail || "Answered", topic: d.topic ?? topic, to: m.to, card: m.card };
    if (m.kind === "act") return d.state === "agreed" ? null : { ...base, who: "act" as const, do: d.do, state: d.state as ActState, line: m.text, detail: d.detail ?? "", topic: d.topic ?? topic, why: d.why ?? "", to: m.to, made: d.made, late: d.late, ...(!!d.answered && d.state === "done" && { asks: true }), ...(m.kind === "act" && d.do === "piece" && !!d.rests && { rests: d.rests }), stop: (!!d.undo || !!d.gave) && d.state === "done", back: !!d.part && d.state === "done", bring: Array.isArray(d.bring) && d.state === "done" && (d.bring as Id[]).some(id => s.topic(id)?.closed) };
    // The card of the parked ideas went with the last of them, and what became of each has a line of its own.
    if (m.kind === "settled" && d.how === "withdrawn" && isPlan(s.topic(topic)) && s.question(m.card)?.agent === OWN) return null;
    if (m.kind === "settled") return { ...base, who: "settled" as const, how: d.how, question: d.question ?? "", answer: this.answer(m), ...(!!d.rests && { rests: d.rests }), topic, to: m.to, card: m.card };
    // In the thread it is one line, which opens to the whole of it: what matters of it the planner tells.
    if (m.kind === "report" && chat && chat !== topic && isPlan(s.topic(chat))) return { ...base, id: `${m.id}@plan`, who: "act" as const, do: "piece", state: "done" as const, line: `“${s.topic(topic)?.title ?? ""}” reported: ${gist(m.text)}`, detail: m.text, ...this.named(m.text, m.files), topic, why: "" };
    if (m.kind === "report" && !chat) return { ...base, who: "report" as const, topic, text: gist(m.text), plays: this.named(m.text, m.files).plays, ...(d.urgent === true && { urgent: true }) };
    // Words that went straight to the agent that reported, like an answer.
    if (m.who === "you" && d.re) return { ...base, who: "settled" as const, how: "replied", question: gist(s.message(d.re as Id)?.text ?? ""), answer: m.text, topic, to: "", card: m.card };
    // A brief is about everything at once. It stays where it was given.
    if (m.kind === "brief" && chat) return null;
    // In a talk the pictures an agent names show too, and what it names again and again shows where it was named last. Before that they were not written down as its files.
    if (m.who === "agent" && d.direct === true) { const plays = this.attached(m.files.length ? m.files : shownBy(m.text)); return { ...base, files: undefined, who: "agent" as const, kind: m.kind, ...this.who(m.agent), text: m.text, topic, links: this.named(m.text).links, ...(plays.length && { plays }) }; }
    if (m.who === "agent") return m.kind === "asked" ? null : { ...base, who: "agent" as const, kind: m.kind, ...this.who(m.agent), text: m.text, topic, ...this.named(m.text, m.files), offer: d.offer ? { title: (d.offer as Offer).title } : undefined, taken: d.taken };
    if (m.kind === "note") return { ...base, who: "agent" as const, kind: "note", name: "", text: m.text, topic };
    return { ...base, who: m.who, text: m.text, about: m.about, ...(m.who === "fetch" && { to: m.to, brief: m.kind === "brief", failed: !!d.failed, ...(!!d.plan && { plan: d.plan }) }) };
  }
  private answer(m: Message): string {
    const q = this.f.store.question(m.card), o = q?.asked.options.find(o => o.label === m.data.option);
    return m.data.how === "closed" ? "Closed without an answer" : m.data.how === "withdrawn" ? (q?.agent === OWN ? "No longer needed" : q?.found ? "The talk went on" : "Its agent took it back") : [o ? `${o.label}: ${o.line}` : (m.data.option as string), m.text].filter(Boolean).join(" — ") || (m.pictures.length ? "" : "Answered");
  }

  /** The newest lines of a chat from before a moment; in the main one what agents reported since the first of them stands between, and before it when it is
   * the first of all. `floor` is how far back they go, 0 when nothing is earlier. */
  lines(chat: Id, before = Number.MAX_SAFE_INTEGER) {
    const s = this.f.store;
    let own = s.chat(chat, { before, n: LINES }), floor = own.length && s.chat(chat, { before: own[0]!.at, n: 1 }).length ? own[0]!.at : 0, news = chat ? [] : s.reports(floor, before, REPORTS + 1);
    // More than one part holds: it goes back as far as they do, and what is earlier comes with the next.
    if (news.length > REPORTS) {
      const extra = news[0]!.at, all = news.at(-1)!.at === extra;
      floor = all ? extra : extra + 1;
      news = all ? s.reports(floor, before, 1e6) : news.filter(m => m.at >= floor);
      own = own.filter(m => m.at >= floor);
    }
    return { floor, entries: [...own, ...news].sort((a, b) => a.at - b.at || a.seq - b.seq).flatMap(m => this.line(m, chat) ?? []) };
  }
  /** The last day of the main chat, and at least its last 40 lines, with no words: what a map of it needs. */
  day() {
    const s = this.f.store, since = Date.now() - DAY, all = s.chat("", { n: 300 }), some = all.filter((m, i) => m.at >= since || i >= all.length - LINES), from = Math.min(some[0]?.at ?? since, since);
    return [...some, ...s.reports(from)].sort((a, b) => a.at - b.at || a.seq - b.seq).flatMap(m => {
      const l = this.line(m, "") as Record<string, unknown> | null;
      if (!l) return [];
      const { text: _, detail: __, answer: ___, question: ____, pictures: _____, why: ______, ...rest } = l;
      return [rest];
    });
  }

  // ---- what stands now ----

  question(q: Question) {
    const s = this.f.store, before = q.follows ? s.question(q.follows) : null, a = q.asked, over = overIn(s, q.id), parked = onIt(s, q), files = [...a.files, ...(q.found ? shownBy(q.found) : [])];
    const said = (id: Id) => s.onCard(id).filter(m => m.kind === "said" || (m.kind === "report" && m.id !== id)).map(m => ({ from: m.who === "agent" ? "agent" : "you", text: m.text }));
    return { id: q.id, rev: a.rev, topic: q.topic, kind: q.kind, question: a.text, options: onlyDone(q) ? [DONE] : a.options, ...(onlyDone(q) && { done: true }), pick: a.pick, blocks: q.blocks, ...(q.urgent && { urgent: true }), ships: q.ships, at: q.created, ...(this.f.readHere()[q.id] && { read: true }), ...(q.agent === OWN && { own: true }), message: q.found, files: this.attached(files), ...this.named(`${a.text}\n${q.found}`, files), pictures: this.shown(a.pictures), later: this.f.snoozes()[q.id] ?? 0, ...(this.f.cameBack(q.id) && { back: this.f.cameBack(q.id) }), ...this.of(q.topic), ...(over && { plan: over.plan }), ...(parked && { parked }), ...(q.note && { note: q.note }), ...(before?.rests && { undone: before.rests }),
      said: [...(before ? [...(before.rests && a.text.startsWith(before.asked.text) ? [] : [{ from: "agent", text: before.asked.text }]), ...(before.settled ? [{ from: before.rests ? "plan" : "you", text: saidOf(before) }] : []), ...said(before.id)] : []), ...said(q.id)] };
  }

  /** The unread reports for the cards. With one of them come all of its agent's on that topic: the page has these on one card, with the newest on top. */
  private reports() {
    const all = this.f.reports(), of = (m: Message) => `${m.agent} ${m.about[0]}`, first = new Set(all.slice(0, CARDS).map(of));
    return all.filter((m, i) => i < CARDS || first.has(of(m)));
  }
  /** A report the user has not read, with what was said on its card before it. */
  report(m: Message) {
    const s = this.f.store, q = s.question(m.card), offer = m.data.offer as Offer | undefined;
    const sum = this.f.stacked.of(m.id), before = m.card === m.id ? [] : [...(q ? [{ from: "agent", text: q.asked.text }, ...(q.settled ? [{ from: q.rests ? "plan" : "you", text: saidOf(q) }] : [])] : []),
      ...s.onCard(m.card).filter(x => x.seq < m.seq && (x.kind === "said" || x.kind === "report")).map(x => ({ id: x.id, from: x.who === "agent" ? "agent" : "you", text: x.text }))];
    return { id: m.id, topic: m.about[0] ?? "", ...this.of(m.about[0] ?? ""), agent: m.agent, at: m.at, part: s.agent(m.agent)?.subject ?? "", text: m.text, options: offer && !m.data.taken ? [{ label: "Start it", line: offer.title }] : [], files: this.attached(m.files), ...this.named(m.text, m.files), pictures: this.shown(m.pictures),
      ...(m.data.urgent === true && { urgent: true }), ...(sum && { sum }), later: this.f.snoozes()[m.id] ?? 0, ...(this.f.cameBack(m.id) && { back: this.f.cameBack(m.id) }), said: before };
  }

  /** Those that go on, the one that moved last first, and those kept by hand that ended lately. There are hundreds of runs a day, and of one that is over its agent tells. */
  private tasks(): Task[] { return this.f.store.tasks({ since: Date.now() - ENDED_MS }).filter(t => !t.ended || !isRun(t)).sort((a, b) => b.moved - a.moved); }
  private task(t: Task) {
    return { id: t.id, topic: t.topic, project: t.project, agent: t.agent, title: t.title, source: t.source, steps: t.steps, now: t.now, moved: t.moved, count: t.count, time: t.time, waits: this.f.waitOf(t), ended: t.ended, how: t.how };
  }

  /** The plans of the threads, each line as the page shows it. What the user struck a moment ago can still be put back. */
  private plans() {
    const s = this.f.store, now = s.clock();
    return Object.fromEntries(s.topics().filter(t => isPlan(t) && !t.closed).map(t => [t.id, { lines: points(s, t.id, true).filter(p => !p.gone || (p.who === "you" && now - p.gone < BACK)).map(p => ({
      id: p.id, list: p.list, n: p.n, text: p.text, why: p.why, ...(p.asking && { asking: true }), ...(p.who === "you" && { yours: true }), ...(p.was && now - p.changed < WAS && { was: p.was }), ...(p.gone && { gone: true }), changed: p.changed,
      ...(p.list === "piece" && { done: p.done, brief: p.brief, goes: p.goes, behind: p.behind, runner: this.f.o.settings().agents.find(a => a.name === p.runner)?.name ?? this.f.o.settings().default, go: p.go, topic: p.topic, may: startable(s, p) }) })) }]));
  }
  /** The thread whose piece this topic is: its card stands there too, and says so. */
  private of(topic: Id) { const p = pieceOn(this.f.store, topic); return p && !(p.goes && p.checked) ? { plan: p.plan } : {}; }
  /** By topic, the piece it is and the thread it stands under. One that was there before goes back to its own place once the piece is done. */
  private under() {
    const s = this.f.store;
    return new Map(s.topics().filter(t => isPlan(t) && !t.closed).flatMap(t => points(s, t.id).filter(p => p.topic && !(p.goes && p.checked)).map(p => [p.topic, { plan: t.id, n: p.n }] as const)));
  }

  /** Everything but the running of the agents and of the assistant. */
  kept() {
    const { store: s } = this.f, touched = s.touched(), colours = this.f.colours(), main = this.lines(""), last = s.after((s.db.one("select max(seq) seq from message")?.seq ?? 0) - 60);
    // An act further back that got its yes or no is told too: the page may have it before it.
    const changed = s.amended.flatMap(id => s.message(id) ?? []), recent = [...changed.filter(m => !last.some(l => l.id === m.id)), ...last];
    const back = changed.filter(m => !m.chat && m.at < main.floor).map(m => this.line(m, "") ?? { id: m.id, gone: true });
    // What was written there before is not so while nobody has begun.
    const held = new Map(s.launches().filter(l => !l.subject && l.told && !this.f.live(l.topic).length).map(l => [l.topic, l.told === "trust" ? "Not started: do you trust its folder?" : "Not started"]));
    const under = this.under();
    const projects = s.projects(), used = new Set(s.topics().map(t => t.project)), { order, stars } = this.f.tidy.bar(), first = this.f.tidy.first(), withAgent = new Set(s.agents().filter(a => !onlyFiles(a)).map(a => a.topic));
    return {
      projects: projects.filter(p => used.has(p.id)).map(p => ({ id: p.id, name: p.name, first: first[p.id] ?? p.name, star: stars.includes(p.id) })), order,
      topics: s.topics().map(t => ({ id: t.id, star: stars.includes(t.id), project: t.project, title: t.title, goal: t.goal, now: held.get(t.id) ?? t.status, next: t.next, from: t.from, done: !!t.closed, agent: withAgent.has(t.id), changed: Math.max(t.created, t.statusAt, touched.get(t.id) ?? 0), colour: colours[t.id] ?? 0, ...(t.kind && { kind: t.kind }), ...(under.has(t.id) && { piece: under.get(t.id) }) })).sort((a, b) => b.changed - a.changed),
      plans: this.plans(),
      tasks: this.tasks().map(t => this.task(t)),
      queue: this.f.queue().map(q => this.question(q)),
      reports: this.reports().map(m => this.report(m)),
      holds: this.f.holds().map(m => ({ id: m.id, in: m.chat, topic: m.about[0] ?? "", why: m.data.why ?? "", detail: m.data.detail ?? "" })),
      main: { floor: main.floor, entries: [...back, ...main.entries], day: createHash("sha256").update(JSON.stringify(this.day())).digest("hex").slice(0, 12) },
      /** The newest lines of the topics' chats, for the one that is open. */
      recent: recent.flatMap(m => {
        // A report from a piece reads otherwise in its thread.
        const topics = [...new Set([...m.about, m.chat])].filter(Boolean), plan = m.kind === "report" ? topics.find((t, i) => i && isPlan(s.topic(t))) : undefined, line = (chat: Id, of: Id[]) => ({ ...(this.line(m, chat) ?? { id: m.id, gone: true }), topics: of });
        return !topics.length ? [] : plan ? [line("-", topics.filter(t => t !== plan)), line(plan, [plan])] : [line("-", topics)]; }),
    };
  }
  /** `due`: when a run it waits for should be over, by its estimate. */
  private waits(agent: Id) {
    const now = this.f.store.clock(), of = this.f.waits.of(agent).map(w => { const left = this.f.waits.left(w); return { what: w.what, until: w.until, ...(left !== null && { due: now + left }) }; });
    return of.length ? { waits: of } : {};
  }
  /** What the agents do now, and how their tasks stand by it. */
  live() {
    const s = this.f.store, parts = new Map(s.agents().filter(a => a.subject).map(a => [a.id, a.subject]));
    return {
      trouble: this.f.trouble(),
      agents: this.f.agentsNow().map(l => { const by = l.state === "working" ? this.f.setOff(l.id) : null; const part = parts.get(l.id); return { id: l.id, topic: l.topic, name: part || l.name, ...(part && { part: true }), provider: l.provider, state: l.state, line: cut(l.line, 160), mark: l.mark, since: l.since, ...(by && { by }), ...(this.f.restarts.of(l.id) && { restarts: this.f.restarts.of(l.id) }), ...this.waits(l.id) }; }),
      pieces: this.f.planning.standing(),
      standing: Object.fromEntries(this.tasks().map(t => [t.id, this.f.standing(t)])),
    };
  }
}
