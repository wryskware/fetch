//! What the page shows, read from the store and from what is under way. Nothing here changes anything.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { basename, isAbsolute } from "node:path";
import { answerOf, cut } from "./assistant/picture";
import type { Fetch } from "./fetch";
import { namedFiles, shownFile, type Shown } from "./files";
import { picturesIn } from "./pictures";
import type { Id, Message, Offer, Question, Task } from "./store/types";

/** How many lines of a chat the page gets at a time. */
/** The lines of a chat one part has, and at most so many reports between them. */
const LINES = 40, REPORTS = 300, DAY = 86_400_000;
/** A task that ended stays in sight this long. */
const ENDED_MS = DAY;

/** The first line of what an agent brought, without its marks, cut at a word. */
export function gist(text: string, most = 200): string {
  const line = (text.split("\n").find(l => l.trim() && !/^\s*(```|~~~)/.test(l)) ?? "").replace(/^\s*(#{1,6}|[-*•+]|\d+[.)])\s+/, "").replace(/\*\*|`/g, "").trim();
  return line.length <= most ? line : line.slice(0, most).replace(/\s+\S*$/, "") + "…";
}

export class Page {
  /** Pictures and files the page may ask for by their id, and where they are. */
  readonly pictures = new Map<string, string>();
  constructor(private readonly f: Fetch) {}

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
  private attached(list: string[]) { return [...new Set(list)].filter(isAbsolute).map(p => shownFile(p, this.idOf(p))); }
  /** The addresses of the files a text names, by the words it names them with; and those that can play, unless they came with it. */
  named(text: string, came: string[] = []): { links?: Record<string, string>; plays?: Shown[] } {
    const all = namedFiles(text);
    if (!all.size) return {};
    const had = new Set(this.attached(came).map(f => `${f.name} ${f.size}`)), plays = this.attached([...all.values()]).filter(f => (f.kind === "video" || f.kind === "audio") && !had.has(`${f.name} ${f.size}`));
    return { links: Object.fromEntries([...all].map(([words, path]) => [words, `${this.idOf(path)}/${encodeURIComponent(basename(path))}`])), ...(plays.length && { plays }) };
  }
  private shown(list: string[]) {
    const own = picturesIn(this.f.o.dir) + "/";
    return [...new Set(list)].filter(isAbsolute).map(p => ({ id: this.idOf(p), name: p.startsWith(own) ? "picture" : basename(p), ...(!existsSync(p) && { gone: true }) }));
  }

  /** Whose words a line is, for the page. */
  who(agent: Id) { const a = this.f.store.agent(agent); return { by: agent, name: a?.subject || a?.name || "", provider: a?.provider ?? "" }; }

  // ---- the lines of a chat ----

  /** A message as a line of `chat`, null for one that is no line there. */
  line(m: Message, chat: Id) {
    const d = m.data, topic = m.about[0] ?? "", base = { id: m.id, at: m.at, in: m.chat, ...(m.pictures.length && { pictures: this.shown(m.pictures) }), ...(m.files.length && { files: this.attached(m.files) }) };
    // Before this Fetch, an answer given through the assistant was written down as an act.
    if (m.kind === "act" && d.state === "done" && m.text.startsWith("Answered: ")) return { ...base, who: "settled", how: "answered", question: m.text.slice(10), answer: d.detail || "Answered", topic: d.topic ?? topic, to: m.to, card: m.card };
    if (m.kind === "act") return d.state === "agreed" ? null : { ...base, who: "act", do: d.do, state: d.state, line: m.text, detail: d.detail ?? "", topic: d.topic ?? topic, why: d.why ?? "", to: m.to, made: d.made, late: d.late, stop: !!d.undo && d.state === "done", back: !!d.part && d.state === "done" };
    if (m.kind === "settled") return { ...base, who: "settled", how: d.how, question: d.question ?? "", answer: this.answer(m), topic, to: m.to, card: m.card };
    if (m.kind === "report" && !chat) return { ...base, who: "report", topic, text: gist(m.text), plays: this.named(m.text, m.files).plays, ...(d.urgent === true && { urgent: true }) };
    // A brief is about everything at once. It stays where it was given.
    if (m.kind === "brief" && chat) return null;
    if (m.who === "agent") return m.kind === "asked" ? null : { ...base, who: "agent", kind: m.kind, ...this.who(m.agent), text: m.text, topic, ...this.named(m.text, m.files), offer: d.offer && { title: (d.offer as Offer).title }, taken: d.taken };
    if (m.kind === "note") return { ...base, who: "agent", kind: "note", name: "", text: m.text, topic };
    return { ...base, who: m.who, text: m.text, about: m.about, ...(m.who === "fetch" && { to: m.to, brief: m.kind === "brief", failed: !!d.failed }) };
  }
  private answer(m: Message): string {
    const q = this.f.store.question(m.card), o = q?.asked.options.find(o => o.label === m.data.option);
    return m.data.how === "closed" ? "Closed without an answer" : m.data.how === "withdrawn" ? "Its agent took it back" : [o ? `${o.label}: ${o.line}` : (m.data.option as string), m.text].filter(Boolean).join(" — ") || (m.pictures.length ? "" : "Answered");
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
    const s = this.f.store, before = q.follows ? s.question(q.follows) : null, a = q.asked;
    const said = (id: Id) => s.onCard(id).filter(m => m.kind === "said" || (m.kind === "report" && m.id !== id)).map(m => ({ from: m.who === "agent" ? "agent" : "you", text: m.text }));
    return { id: q.id, rev: a.rev, topic: q.topic, kind: q.kind, question: a.text, options: a.options, pick: a.pick, blocks: q.blocks, ships: q.ships, message: q.found, files: this.attached(a.files), ...this.named(`${a.text}\n${q.found}`, a.files), pictures: this.shown(a.pictures), later: this.f.isLater(q.id),
      said: [...(before ? [{ from: "agent", text: before.asked.text }, ...(before.settled ? [{ from: "you", text: answerOf(before) }] : []), ...said(before.id)] : []), ...said(q.id)] };
  }

  private task(t: Task) {
    return { id: t.id, topic: t.topic, project: t.project, agent: t.agent, title: t.title, source: t.source, steps: t.steps, now: t.now, moved: t.moved, count: t.count, time: t.time, waits: this.f.waitOf(t), ended: t.ended, how: t.how };
  }

  /** Everything but the running of the agents and of the assistant. */
  kept() {
    const { store: s } = this.f, touched = s.touched(), colours = this.f.colours(), main = this.lines(""), last = s.after((s.db.one("select max(seq) seq from message")?.seq ?? 0) - 60);
    // An act further back that got its yes or no is told too: the page may have it before it.
    const changed = s.amended.flatMap(id => s.message(id) ?? []), recent = [...changed.filter(m => !last.some(l => l.id === m.id)), ...last];
    const back = changed.filter(m => !m.chat && m.at < main.floor).map(m => this.line(m, "") ?? { id: m.id, gone: true });
    const projects = s.projects(), used = new Set(s.topics().map(t => t.project)), { order, stars } = this.f.tidy.bar(), first = this.f.tidy.first();
    return {
      projects: projects.filter(p => used.has(p.id)).map(p => ({ id: p.id, name: p.name, first: first[p.id] ?? p.name, star: stars.includes(p.id) })), order,
      topics: s.topics().map(t => ({ id: t.id, star: stars.includes(t.id), project: t.project, title: t.title, goal: t.goal, now: t.status, next: t.next, from: t.from, done: !!t.closed, changed: Math.max(t.created, t.statusAt, touched.get(t.id) ?? 0), colour: colours[t.id] ?? 0 })).sort((a, b) => b.changed - a.changed),
      tasks: s.tasks({ since: Date.now() - ENDED_MS }).map(t => this.task(t)),
      queue: this.f.queue().map(q => this.question(q)),
      holds: this.f.holds().map(m => ({ id: m.id, in: m.chat, topic: m.about[0] ?? "", why: m.data.why ?? "", detail: m.data.detail ?? "" })),
      main: { floor: main.floor, entries: [...back, ...main.entries], day: createHash("sha256").update(JSON.stringify(this.day())).digest("hex").slice(0, 12) },
      /** The newest lines of the topics' chats, for the one that is open. */
      recent: recent.flatMap(m => { const topics = [...new Set([...m.about, m.chat])].filter(Boolean); return topics.length ? [{ ...(this.line(m, "-") ?? { id: m.id, gone: true }), topics }] : []; }),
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
      standing: Object.fromEntries(s.tasks({ since: Date.now() - ENDED_MS }).map(t => [t.id, this.f.standing(t)])),
    };
  }
}
