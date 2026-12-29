//! Everything that can happen to what Fetch keeps. Each function is one change: the state and its line in the log together.
//! The rules live here and nowhere else, so the page, the assistant and the agents' commands cannot differ about them.
import { basename } from "node:path";
import { nameFor } from "../projects";
import { Db, type Row } from "./db";
import { KINDS, onlyFiles, OWN, type Agent, type Asked, type Delivery, type Done, type Id, type Launched, type Message, type MessageKind, type Offer, type Part, type Project, type Question, type Settled, type Step, type Task, type Topic, type Wait, type Who } from "./types";

const UNNAMED = "Untitled";
/** Names that differ only in case or spaces are the same name. */
const plain = (name: string) => name.replace(/\s+/g, " ").trim().toLowerCase();
const no = (why: string) => ({ ok: false, why }) as const;
const list = (v: unknown): any[] => JSON.parse((v as string | null) ?? "[]");
const clean = (o: Row) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

const asTopic = (r: Row): Topic => ({ id: r.id, project: r.project, title: r.title, titledBy: r.titled_by, goal: r.goal, status: r.status, statusAt: r.status_at, next: r.next, from: r.from, folder: r.folder, created: r.created, closed: r.closed, kind: r.kind });
const asAsked = (r: Row): Asked => ({ rev: r.rev, at: r.at, text: r.text, options: list(r.options), pick: r.pick ? JSON.parse(r.pick) : null, pictures: list(r.pictures), files: list(r.files) });
const asTask = (r: Row): Task => ({ ...(r as any), steps: list(r.steps), count: r.count && JSON.parse(r.count), time: r.time && JSON.parse(r.time), waits: r.waits && JSON.parse(r.waits) });
const asDelivery = (r: Row): Delivery => ({ ...(r as any), wants: !!r.wants, auto: !!r.auto, pictures: list(r.pictures) });

/** A message as it is said; what is left out is empty. */
export interface Said { who: Who; kind: MessageKind; text: string; id?: Id; at?: number; chat?: Id; about?: Id[]; agent?: Id; card?: Id; to?: Id; pictures?: string[]; files?: string[]; data?: Record<string, unknown> }
export interface Ask { kind: Question["kind"]; text: string; options?: Asked["options"]; pick?: Asked["pick"]; pictures?: string[]; files?: string[]; urgent?: boolean; blocks?: string; follows?: Id; offer?: Offer; found?: string; ships?: boolean }
export interface Answer { option?: string; words?: string; pictures?: string[]; /** The form of the question that was on the screen. */ rev?: number; wants?: boolean; chat?: Id; to?: Id }
export interface TaskPatch { title?: string; topic?: Id; project?: Id; agent?: Id; steps?: Step[]; now?: string; count?: Task["count"]; time?: Task["time"]; waits?: Omit<Wait, "since"> | null }

/** Whether a program is there. */
export function runs(pid: number): boolean { try { return pid > 0 && process.kill(pid, 0); } catch (e) { return (e as { code?: string }).code === "EPERM"; } }

/** The line in the chat that tells of that start, "" when there is none. */
export function lineOf(l: Pick<Launched, "what">): Id { try { return JSON.parse(l.what).line ?? ""; } catch { return ""; } }

export class Store {
  readonly db: Db;
  constructor(path: string, readonly clock: () => number = Date.now) { this.db = new Db(path); }

  private change<T>(work: () => T): T { return this.db.change(work); }
  /** Calls back soon after every change, made here or by another program: once for changes made together. Returns a function that stops it. */
  watch(changed: () => void, everyMs = 250): () => void {
    let last = this.db.version();
    const timer = setInterval(() => { const v = this.db.version(); if (v !== last) { last = v; changed(); } }, everyMs), own = () => changed();
    this.db.heard.add(own);
    return () => { clearInterval(timer); this.db.heard.delete(own); };
  }

  // ---- projects and topics ----

  projects(): Project[] { return this.db.all("select * from project order by name collate nocase").map(r => ({ id: r.id, name: r.name, folders: list(r.folders), home: r.home })); }
  /** The one that has the folder, whatever it is called now; else the one of that name; else, without a folder, the only one whose folder is called so. */
  findProject(name: string, folder = ""): Project | null {
    const all = this.projects(), key = plain(name), found = (folder && all.find(p => p.folders.includes(folder))) || all.find(p => plain(p.name) === key);
    if (found || folder) return found || null;
    const once = all.filter(p => p.folders.some(f => plain(basename(f)) === key));
    return once.length === 1 ? once[0]! : null;
  }
  /** The project of that folder or name, made when there is none. A folder it is given becomes one of its own. */
  project(name: string, folder = ""): Project {
    return this.change(() => {
      const p = this.findProject(name, folder);
      if (!p) {
        const made = { id: this.db.id(this.clock()), name: name.trim(), folders: folder ? [folder] : [], home: "" };
        this.db.insert("project", made);
        return made;
      }
      if (folder && !p.folders.includes(folder)) this.db.set("project", p.id, { folders: [...p.folders, folder] });
      return this.projects().find(x => x.id === p.id)!;
    });
  }

  /** Only what it is called: its folders stay its own, so what starts in them still comes to it. */
  renameProject(id: Id, name: string): Done {
    return this.change(() => {
      const all = this.projects(), to = name.replace(/\s+/g, " ").trim(), other = all.find(p => p.id !== id && plain(p.name) === plain(to));
      if (!all.some(p => p.id === id)) return no("that project is gone");
      if (!to) return no("a name can't be empty");
      if (other) return no(`there is already a project called "${other.name}"`);
      this.db.set("project", id, { name: to });
      return { ok: true };
    });
  }

  /** Where its new work starts from now on, "" for no fixed place. The folders it had stay its own, with all that runs in them. */
  setHome(id: Id, folder: string): Done {
    return this.change(() => {
      const all = this.projects(), p = all.find(p => p.id === id), other = all.find(p => p.id !== id && p.folders.includes(folder));
      if (!p) return no("that project is gone");
      if (other) return no(`that folder belongs to the project "${other.name}"`);
      this.db.set("project", id, { home: folder, folders: !folder || p.folders.includes(folder) ? p.folders : [...p.folders, folder] });
      return { ok: true };
    });
  }
  /** A folder is one project's alone: whoever had it loses it, and those topics go with it. A project that is left with nothing is gone. */
  takeFolder(id: Id, folder: string, topics: Id[]): Done {
    return this.change(() => {
      const all = this.projects(), p = all.find(p => p.id === id);
      if (!p) return no("that project is gone");
      if (!p.folders.includes(folder)) this.db.set("project", id, { folders: [...p.folders, folder] });
      for (const t of topics) this.db.set("topic", t, { project: id });
      for (const o of all.filter(o => o.id !== id && o.folders.includes(folder))) {
        const folders = o.folders.filter(f => f !== folder);
        this.db.set("project", o.id, { folders, home: o.home === folder ? "" : o.home });
        this.leave(o.id, id);
      }
      return { ok: true };
    });
  }
  /** A project with neither folders nor topics goes, and its tasks go to another, or to none. */
  private leave(id: Id, to: Id) {
    if (this.projects().find(p => p.id === id)?.folders.length || this.db.one("select 1 from topic where project = ?", id)) return;
    this.db.run("update task set project = ? where project = ?", to, id);
    this.db.run("delete from project where id = ?", id);
  }
  /** The topics it has stay; what starts in the folder from now on is another project's. */
  dropFolder(id: Id, folder: string): Done {
    return this.change(() => {
      const p = this.projects().find(p => p.id === id);
      if (!p) return no("that project is gone");
      // A folder without a project goes by its name.
      if (plain(nameFor(folder)) === plain(p.name)) return no(`"${p.name}" is also what the folder is called, so new work there would come back to it. Rename the project first, or give the folder to another one`);
      this.db.set("project", id, { folders: p.folders.filter(f => f !== folder), home: p.home === folder ? "" : p.home });
      this.leave(id, "");
      return { ok: true };
    });
  }

  topics(): Topic[] { return this.db.all("select * from topic order by created").map(asTopic); }
  topic(id: Id): Topic | null { const r = this.db.one("select * from topic where id = ?", id); return r && asTopic(r); }
  makeTopic(t: { title: string } & Partial<Topic>): Topic {
    return this.change(() => {
      const id = t.id ?? this.db.id(this.clock());
      this.db.insert("topic", { id, title: t.title.trim() || UNNAMED, titled_by: t.titledBy ?? "agent", ...clean({ project: t.project, goal: t.goal, status: t.status, status_at: t.statusAt, next: t.next, from: t.from, folder: t.folder, closed: t.closed, kind: t.kind }), created: t.created ?? this.clock() });
      return this.topic(id)!;
    });
  }
  /** An agent's title gives way to the assistant's, and that one to the user's. */
  setTopic(id: Id, by: Topic["titledBy"], p: Partial<Pick<Topic, "title" | "goal" | "status" | "next" | "project" | "folder">> & { closed?: boolean }): Done {
    return this.change(() => {
      const t = this.topic(id), rank = { agent: 0, fetch: 1, you: 2 };
      if (!t) return no("that topic is gone");
      const title = p.title?.trim() && rank[by] >= rank[t.titledBy] ? { title: p.title.trim(), titled_by: by } : {};
      this.db.set("topic", id, { ...title, goal: p.goal, status: p.status, status_at: p.status === undefined ? undefined : this.clock(), next: p.next, project: p.project, folder: p.folder,
        closed: p.closed === undefined ? undefined : p.closed ? t.closed || this.clock() : 0 });
      return { ok: true };
    });
  }

  /** What was cleared or done is in sight again once somebody goes on with it. */
  private reopen(id: Id) { this.db.run("update topic set closed = 0 where id = ? and closed <> 0", id); }

  /** The agents of a topic that was archived. New words there go to a new agent with a short summary, as each word to an old one costs its whole long session. */
  retire(topic: Id) { this.change(() => this.keep("retired", [...new Set([...this.kept<Id[]>("retired", []), ...this.agentsOn(topic).map(a => a.id)])].slice(-3000))); }
  /** This one alone: another takes its place. */
  replace(agent: Id) { this.change(() => this.keep("retired", [...new Set([...this.kept<Id[]>("retired", []), agent])].slice(-3000))); }
  retired(agent: Id): boolean { return this.kept<Id[]>("retired", []).includes(agent); }
  /** They are the ones to talk to again. */
  recall(agents: Id[]) { this.change(() => { const all = this.kept<Id[]>("retired", []), left = all.filter(a => !agents.includes(a)); if (left.length < all.length) this.keep("retired", left); }); }

  /** Takes back a topic that was made for something that then didn't happen. */
  unmake(id: Id) {
    this.change(() => {
      if (this.agentsOn(id).length || ["question", "delivery", "task"].some(t => this.db.one(`select 1 from ${t} where topic = ?`, id)) || this.db.one("select 1 from point where plan = ?", id) || this.db.one("select 1 from message where chat = ?", id)) return;
      for (const t of ["about", "launch"]) this.db.run(`delete from ${t} where topic = ?`, id);
      this.db.run("delete from topic where id = ?", id);
    });
  }

  // ---- agents ----

  agents(): Agent[] { return this.db.all("select * from agent order by joined") as Agent[]; }
  agent(id: Id): Agent | null { return this.db.one("select * from agent where id = ?", id) as Agent | null; }
  agentsOn(topic: Id): Agent[] { return this.db.all("select * from agent where topic = ? order by joined", topic) as Agent[]; }
  /** Those of them that are sessions: they can hear words and do work. */
  workersOn(topic: Id): Agent[] { return this.agentsOn(topic).filter(a => !onlyFiles(a)); }
  /** The next new session in this pane was started for this topic, and for one part of it when another is on it already. */
  launched(pane: number, topic: Id, part: Part = { subject: "", began: "" }, own: { pid?: number; what?: string } = {}) {
    this.change(() => { this.db.run("delete from launch where pane = ?", pane); this.db.insert("launch", { pane, topic, at: this.clock(), subject: part.subject, began: part.began, pid: own.pid ?? 0, what: own.what ?? "" }); });
  }
  /** Those whose agent has not shown up. One from before Fetch noted the program can't be told from a tab that was closed long ago. */
  launches(): Launched[] { return this.db.all("select * from launch where pid > 0 order by at") as Launched[]; }
  /** `again`: its time to show up begins anew. */
  noteLaunch(pane: number, n: { card?: Id; told?: Launched["told"]; path?: string; again?: boolean }) {
    this.change(() => { for (const [k, v] of Object.entries({ card: n.card, told: n.told, path: n.path, at: n.again ? this.clock() : undefined })) if (v !== undefined) this.db.run(`update launch set ${k} = ? where pane = ?`, v, pane); });
  }
  unlaunch(pane: number) { this.change(() => this.db.run("delete from launch where pane = ?", pane)); }
  /** An agent is there. The first time it goes on `topic`, else on the one its pane was opened for, else on one of its own, which goes by its
   * name until somebody names it better. After that it stays where it is. */
  seen({ pane, ...a }: { provider: string; session: string; pane?: number | null } & Partial<Agent>): Agent {
    return this.change(() => {
      const id = `${a.provider}:${a.session}`, now = this.clock(), old = this.agent(id);
      if (!old && pane != null) {
        // Pane numbers are used again, so this counts once, and only for a while.
        const l = this.db.one("select * from launch where pane = ?", pane);
        if (l && (now - l.at < 10 * 60_000 || runs(l.pid)) && (!a.topic || a.topic === l.topic)) Object.assign(a, { topic: l.topic, subject: l.subject, began: l.began });
        this.db.run("delete from launch where pane = ?", pane);
        // Whatever the chat said about its start, it is there now.
        if (l) { const line = lineOf(l as Launched), m = this.message(line); if (m?.kind === "act" && (l.told || m.data.state === "failed")) this.amend(line, { state: "done", why: undefined }); }
      }
      const t = old && a.name && a.name !== old.name ? this.topic(old.topic) : null;
      if (t?.titledBy === "agent" && t.title === (old!.name || UNNAMED)) this.setTopic(t.id, "agent", { title: a.name });
      if (old) this.db.set("agent", id, { name: a.name || undefined, folder: a.folder || undefined, transcript: a.transcript || undefined, tools: a.tools || undefined, seen: Math.max(old.seen, a.seen ?? now) });
      else {
        const topic = a.topic || this.makeTopic({ title: a.name || UNNAMED, folder: a.folder ?? "" }).id;
        this.db.insert("agent", { id, provider: a.provider, session: a.session, topic, name: a.name ?? "", folder: a.folder ?? "", transcript: a.transcript ?? "", tools: a.tools ?? "", joined: a.joined ?? now, seen: a.seen ?? now, subject: a.subject ?? "", began: a.began ?? "" });
      }
      return this.agent(id)!;
    });
  }
  /** The agent a line in the log set going beside another, null while it has not shown up. */
  begunBy(line: Id): Agent | null { return line ? (this.db.one("select * from agent where began = ?", line) as Agent | null) : null; }
  /** Whether that agent is held up by a question the user has not answered yet. */
  launchAsks(line: Id): boolean { return !!this.db.one("select 1 from launch where began = ? and told = 'trust'", line); }
  /** When a tab said that it starts that agent, 0 when none did or the agent is there. */
  launchOf(line: Id): number { return this.db.one("select at from launch where began = ?", line)?.at ?? 0; }
  /** Its part of the topic is finished or was taken back. */
  partOver(agent: Id, over = this.clock()) { this.change(() => this.db.run("update agent set over = ? where id = ? and subject <> ''", over, agent)); }
  /** Puts an agent on another topic, as one that has the whole of it. What it filed before stays where it was filed. */
  move(agent: Id, topic: Id): Done {
    return this.change(() => {
      const a = this.agent(agent);
      if (!a || !this.topic(topic)) return no(a ? "that topic is gone" : "no such agent");
      this.db.set("agent", agent, { topic, joined: this.clock(), subject: "", began: "", over: 0 });
      return { ok: true };
    });
  }
  /** What an agent has open comes to the topic it is on now: its questions, its tasks and the words on their way to it. */
  bring(agent: Id) {
    this.change(() => {
      const topic = this.agent(agent)!.topic;
      for (const q of this.open()) if (q.agent === agent) { this.db.set("question", q.id, { topic }); for (const m of this.onCard(q.id)) this.tag(m.id, [topic]); }
      this.db.run("update task set topic = ? where agent = ? and ended = 0", topic, agent);
      this.db.run("update delivery set topic = ? where agent = ? and state = 'waiting'", topic, agent);
    });
  }

  // ---- the log ----

  private read(rows: Row[]): Message[] {
    const about = new Map<string, Id[]>();
    for (let i = 0; i < rows.length; i += 500) {
      const ids = rows.slice(i, i + 500).map(r => r.id as string);
      for (const r of this.db.all(`select message, topic from about where message in (${ids.map(() => "?").join(",")}) order by n`, ...ids)) about.set(r.message, [...about.get(r.message) ?? [], r.topic]);
    }
    return rows.map(r => ({ ...(r as any), about: about.get(r.id) ?? [], pictures: list(r.pictures), files: list(r.files), data: JSON.parse(r.data) }));
  }
  message(id: Id): Message | null { const r = this.db.one("select * from message where id = ?", id); return r && this.read([r])[0]!; }
  say(m: Said): Message {
    return this.change(() => {
      const id = m.id ?? this.db.id(this.clock());
      this.db.insert("message", { id, at: m.at ?? this.clock(), who: m.who, kind: m.kind, chat: m.chat ?? "", text: m.text, agent: m.agent ?? "", card: m.card ?? "", to: m.to ?? "", pictures: m.pictures ?? [], files: m.files ?? [], data: m.data ?? {} });
      this.tag(id, [...m.about ?? [], ...(m.chat ? [m.chat] : [])]);
      return this.message(id)!;
    });
  }
  private tag(id: Id, topics: Id[]) { for (const t of new Set(topics)) if (t) this.db.run("insert or ignore into about(message, topic) values (?, ?)", id, t); }
  /** The messages and the forms of questions that came with files, and where those are. */
  withFiles(): { of: "message" | "asked"; id: Id; rev: number; pictures: string[]; files: string[] }[] {
    return this.db.all(`select 'message' "of", id, 0 rev, pictures, files from message where pictures <> '[]' or files <> '[]' union all select 'asked', question, rev, pictures, files from asked where pictures <> '[]' or files <> '[]'`)
      .map(r => ({ ...(r as any), pictures: list(r.pictures), files: list(r.files) }));
  }
  /** Everything that shows files, with when it was said and when it was read or settled, 0 for not yet. `asks`: it waits for a yes. */
  showing(): { of: "message" | "asked"; id: Id; card: Id; at: number; done: number; asks: boolean; paths: string[] }[] {
    return this.db.all(`select 'message' "of", id, card, at, data ->> 'read' done, data ->> 'state' = 'asking' asks, pictures, files from message where pictures <> '[]' or files <> '[]'
      union all select 'asked', question, question, asked.at, settled_at, 0, pictures, files from asked join question on question.id = asked.question where pictures <> '[]' or files <> '[]'`)
      .map(r => ({ of: r.of, id: r.id, card: r.card, at: r.at, done: Number(r.done) || 0, asks: !!r.asks, paths: [...list(r.pictures), ...list(r.files)] }));
  }
  /** The same files, at another place. */
  moveFiles(w: { of: "message" | "asked"; id: Id; rev: number; pictures: string[]; files: string[] }) {
    this.change(() => {
      if (w.of === "message") this.db.run("update message set pictures = ?, files = ? where id = ?", JSON.stringify(w.pictures), JSON.stringify(w.files), w.id);
      else this.db.run("update asked set pictures = ?, files = ? where question = ? and rev = ?", JSON.stringify(w.pictures), JSON.stringify(w.files), w.id, w.rev);
    });
  }
  /** Files a message under topics it turned out to be about. It stays in the chat it was said in. */
  file(id: Id, topics: Id[]): Done {
    return this.change(() => {
      if (!this.message(id)) return no("that message is gone");
      if (topics.some(t => !this.topic(t))) return no("that topic is gone");
      this.tag(id, topics);
      return { ok: true };
    });
  }
  /** The acts that changed last after they were written down, since this program began. */
  amended: Id[] = [];
  /** What became of an act. Nothing else in the log is ever changed. */
  amend(id: Id, data: Record<string, unknown>, about: Id[] = []): Done {
    return this.change(() => {
      const m = this.message(id);
      if (m?.kind !== "act") return no("only an act changes after it was written down");
      this.db.set("message", id, { data: clean({ ...m.data, ...data }) });
      this.amended = [...this.amended.filter(x => x !== id), id].slice(-40);
      this.tag(id, about);
      return { ok: true };
    });
  }

  /** The newest lines of a chat, oldest first: in the main one what was said there, with `news` also what agents reported; in a topic's
   * everything about it. Lines of one moment are never cut apart, so there can be a few more than `n`. */
  chat(chat: Id, o: { before?: number; n?: number; news?: boolean } = {}): Message[] {
    const { before = Number.MAX_SAFE_INTEGER, n = 40 } = o;
    const [where, v] = chat ? ["id in (select message from about where topic = ?)", [chat]] : [`chat = '' and (who <> 'agent'${o.news ? " or kind = 'report'" : ""})`, []];
    const last = this.db.one(`select at from message where ${where} and at < ? order by at desc, seq desc limit 1 offset ?`, ...v, before, n - 1);
    return this.read(this.db.all(`select * from message where ${where} and at < ? and at >= ? order by at, seq`, ...v, before, last?.at ?? 0));
  }
  /** What agents reported between two moments, oldest first. */
  reports(from: number, before = Number.MAX_SAFE_INTEGER, most = 500): Message[] { return this.read(this.db.all("select * from (select * from message where kind = 'report' and at >= ? and at < ? and coalesce(json_extract(data, '$.under'), '') = '' order by at desc, seq desc limit ?) order by at, seq", from, before, most)); }
  /** Reports after a place in the log that the user has not read, urgent ones first, else as they came. */
  unread(seq: number, most = 1e6): Message[] { return this.read(this.db.all("select * from message where kind = 'report' and seq > ? and data ->> 'read' is null order by data ->> 'urgent' is null, at, seq limit ?", seq, most)); }
  /** The user is done with these reports. */
  markRead(ids: Id[]) { this.change(() => { for (const id of ids) this.db.run("update message set data = json_set(data, '$.read', ?) where id = ? and kind = 'report' and data ->> 'read' is null", this.clock(), id); }); }
  /** When each topic was last heard of. */
  touched(): Map<Id, number> { return new Map(this.db.all("select topic, max(at) at from about join message on message.id = about.message group by topic").map(r => [r.topic, r.at])); }
  /** The last thing said about a topic, "" when nothing was. */
  lastAbout(topic: Id): string { return this.db.one("select text from about join message on message.id = about.message where topic = ? and text <> '' order by at desc, seq desc limit 1", topic)?.text ?? ""; }
  /** Acts that wait for a yes, oldest first, and those whose words are still on their way. */
  held(): Message[] { return this.read(this.db.all("select * from message where kind = 'act' and data ->> 'state' = 'asking' order by at, seq")); }
  underWay(): Message[] { return this.read(this.db.all("select * from message where kind = 'act' and data ->> 'state' = 'doing' and data ->> 'delivery' <> '' order by at, seq")); }
  /** The lines of agents that were to begin beside another and have not shown up yet. */
  partsComing(): Message[] { return this.read(this.db.all("select * from message where kind = 'act' and data ->> 'do' = 'second' and data ->> 'state' = 'doing' order by at, seq")); }
  /** Everything written after a place in the log. */
  after(seq: number, most = 1000): Message[] { return this.read(this.db.all("select * from message where seq > ? order by seq limit ?", seq, most)); }
  onCard(card: Id): Message[] { return this.read(this.db.all("select * from message where card = ? or id = ? order by at, seq", card, card)); }
  /** Messages with all these words, the best match first. */
  search(words: string, topic: Id = "", most = 20): Message[] {
    const q = (words.normalize("NFC").match(/[\p{L}\p{N}]+/gu) ?? []).map(w => `"${w}"*`).join(" ");
    if (!q) return [];
    return this.read(this.db.all(`select message.* from words join message on message.seq = words.rowid where words match ? ${topic ? "and message.id in (select message from about where topic = ?)" : ""} order by words.rank limit ?`, ...(topic ? [q, topic, most] : [q, most])));
  }

  // ---- questions ----

  private readQuestions(rows: Row[]): Question[] {
    return rows.map(r => {
      const settled: Settled | null = r.how ? { how: r.how, at: r.settled_at, rev: r.settled_rev, option: r.option ?? "", words: r.words ?? "", pictures: list(r.answer_pictures) } : null;
      return { id: r.id, topic: r.topic, agent: r.agent, kind: r.kind, urgent: !!r.urgent, blocks: r.blocks, follows: r.follows, found: r.found, ships: !!r.ships, held: r.held, note: r.note, rests: r.rests, created: r.created, settled,
        asked: asAsked(this.db.one("select * from asked where question = ? and rev = ?", r.id, r.rev)!) };
    });
  }
  question(id: Id): Question | null { return this.readQuestions(this.db.all("select * from question where id = ?", id))[0] ?? null; }
  /** Whether a question was asked since then that goes on from this card. */
  followed(card: Id, since: number): boolean { return !!this.db.one("select 1 from question where follows = ? and created >= ?", card, since); }
  open(): Question[] { return this.readQuestions(this.db.all("select * from question where how is null order by created")); }
  settled(o: { topic?: Id; since?: number; most?: number } = {}): Question[] {
    return this.readQuestions(this.db.all(`select * from question where how is not null and settled_at >= ? ${o.topic ? "and topic = ?" : ""} order by settled_at desc limit ?`, ...(o.topic ? [o.since ?? 0, o.topic] : [o.since ?? 0]), o.most ?? 60));
  }

  /** The only thing that opens a question. */
  ask(agent: Id, a: Ask, id: Id = this.db.id(this.clock()), at = this.clock()): Done<{ id: Id }> {
    return this.change(() => {
      const who = this.agent(agent), before = a.follows ? this.question(a.follows) : null;
      if (!who) return no("no such agent");
      if (!a.text.trim()) return no("a question needs words");
      if (!KINDS.includes(a.kind)) return no(`kind is one of ${KINDS.join(", ")}`);
      const card = before ? null : a.follows ? this.message(a.follows) : null;
      if (a.follows && !before && !card) return no(`there is no card ${a.follows} to follow`);
      if (before ? before.agent !== agent && before.topic !== who.topic : card && card.agent !== agent && !card.about.includes(who.topic)) return no(`${a.follows} belongs to another topic`);
      if (before && !before.settled) return no(`${a.follows} is still open: change it with reply_on_card instead of asking beside it`);
      // What it leaves out is taken from the question it follows, so an explanation alone is enough to ask again. That is only so for the same question:
      // the answers to another kind don't fit, and a chore has "Done".
      const again = before && !a.options?.length && a.kind !== "chore" && a.kind === before.kind ? before.asked : null;
      const options = again?.options ?? a.options ?? [], pick = options.length ? a.pick ?? again?.pick ?? null : null;
      if (before && !options.length && a.kind !== "chore" && a.kind !== before.kind) return no(`give the options: ${a.follows} was of another kind (${before.kind}), so its options are not taken over. Only a chore can go without`);
      const bad = this.choices(options, pick);
      if (bad) return no(bad);
      this.reopen(who.topic);
      this.db.insert("question", { id, topic: who.topic, agent, kind: a.kind, urgent: !!a.urgent, blocks: a.blocks ?? "", follows: a.follows ?? "", found: a.found ?? "", ships: !!a.ships, created: at });
      this.form(id, { rev: 1, at, text: a.text, options, pick, pictures: a.pictures ?? [], files: a.files ?? [] });
      this.say({ id, at, who: "agent", kind: "asked", text: a.text, about: [who.topic], agent, card: id, pictures: a.pictures, files: a.files, data: a.offer ? { offer: a.offer } : {} });
      return { ok: true, id };
    });
  }
  /** A question of Fetch's own on a topic. Its answer goes to nobody: whoever asked looks at how it was settled. */
  askOwn(topic: Id, a: Pick<Ask, "kind" | "text" | "options" | "pick" | "blocks">): Id {
    return this.change(() => {
      const at = this.clock(), id = this.db.id(at);
      this.reopen(topic);
      this.db.insert("question", { id, topic, agent: OWN, kind: a.kind, urgent: false, blocks: a.blocks ?? "", follows: "", found: "", ships: false, created: at });
      this.form(id, { rev: 1, at, text: a.text, options: a.options ?? [], pick: a.pick ?? null, pictures: [], files: [] });
      this.say({ id, at, who: "agent", kind: "asked", text: a.text, about: [topic], agent: OWN, card: id });
      return id;
    });
  }
  /** What Fetch asked is no question any more. */
  takeBack(id: Id) {
    this.change(() => {
      const q = this.question(id);
      if (q && !q.settled && q.agent === OWN) this.settle(q, { how: "withdrawn", at: this.clock(), rev: q.asked.rev, option: "", words: "", pictures: [] }, "fetch");
    });
  }
  private choices(options: Asked["options"], pick: Asked["pick"]) {
    const labels = options.map(o => o.label);
    if (new Set(labels.map(l => l.toLowerCase())).size < labels.length) return "two options have the same label";
    if (options.length > 9) return "at most 9 options";
    return pick && options.length && !labels.includes(pick.label) ? `pick "${pick.label}" is not one of the options` : "";
  }
  private form(question: Id, f: Asked) { this.db.insert("asked", { question, ...f }); }

  /** The agent changes what it asks while nobody has answered. What it leaves out stays, but pictures belong to the form they came with
   * once there are new choices. */
  revise(id: Id, agent: Id, p: Partial<Pick<Asked, "text" | "options" | "pick" | "pictures" | "files">>): Done<{ rev: number }> {
    return this.change(() => {
      const q = this.question(id);
      if (!q) return no("there is no such question");
      if (q.settled) return no("it is settled");
      const other = this.others(q, agent);
      if (other) return no(other);
      const options = p.options?.length ? p.options : q.asked.options, fresh = !!p.options?.length;
      const pick = options.length ? p.pick ?? (options.some(o => o.label === q.asked.pick?.label) ? q.asked.pick : null) : null, bad = this.choices(options, pick);
      if (bad) return no(bad);
      const rev = q.asked.rev + 1;
      this.form(id, { rev, at: this.clock(), text: p.text?.trim() || q.asked.text, options, pick, pictures: fresh || p.pictures?.length ? p.pictures ?? [] : q.asked.pictures, files: fresh || p.files?.length ? p.files ?? [] : q.asked.files });
      this.db.set("question", id, { rev });
      return { ok: true, rev };
    });
  }

  private settle(q: Question, s: Settled, by: Who, chat: Id = "", to: Id = "", rests = ""): Message {
    this.db.set("question", q.id, { held: 0, ...(rests && { rests }), how: s.how, settled_at: s.at, settled_rev: s.rev, option: s.option, words: s.words, answer_pictures: s.pictures });
    return this.say({ at: s.at, who: by, kind: "settled", chat, text: s.words, about: [q.topic], card: q.id, agent: by === "agent" ? q.agent : "", to, pictures: s.pictures, data: { how: s.how, option: s.option, question: q.asked.text, ...(rests && { rests }) } });
  }
  /** Whatever the user answers settles it, and is on its way to the agent. */
  answer(id: Id, a: Answer): Done<{ delivery: Id }> {
    return this.change(() => {
      const q = this.question(id), words = a.words?.trim() ?? "", rev = a.rev ?? q?.asked.rev ?? 0;
      if (!q || q.settled) return no("that question is no longer open");
      const option = a.option ? q.asked.options.find(o => o.label === a.option) : undefined;
      if (a.option && !option) return no("its choices have changed");
      if (option && rev !== q.asked.rev && this.formOf(id, rev)?.options.find(o => o.label === a.option)?.line !== option.line) return no("its choices have changed");
      if (!option && !words && !a.pictures?.length) return no("the answer was empty");
      if (q.agent === OWN && !option) return no("Fetch itself asks that, so pick one of its answers");
      const m = this.settle(q, { how: "answered", at: this.clock(), rev: this.formOf(id, rev) ? rev : q.asked.rev, option: option?.label ?? "", words, pictures: a.pictures ?? [] }, "you", a.chat, a.to);
      if (q.agent === OWN) return { ok: true, delivery: "" };
      return { ok: true, delivery: this.send({ topic: q.topic, agent: q.agent, text: [option && `${option.label}: ${option.line}`, words].filter(Boolean).join(" — "), message: m.id, card: id, wants: a.wants, pictures: a.pictures }) };
    });
  }
  /** The same by what the user decided before, `rests`. Their hand is not in it, and nothing that is told of it says so. */
  answerBy(id: Id, a: { option: string; words: string; rests: string; sender: Id; text: string }): Done<{ delivery: Id }> {
    return this.change(() => {
      const q = this.question(id);
      if (!q || q.settled) return no("that question is no longer open");
      const m = this.settle(q, { how: "answered", at: this.clock(), rev: q.asked.rev, option: a.option, words: a.words, pictures: [] }, "agent", "", "", a.rests);
      return { ok: true, delivery: this.send({ topic: q.topic, agent: q.agent, sender: a.sender, text: a.text, message: m.id, card: id }) };
    });
  }
  /** Keeps an open question from the user until then, 0 to let them have it now. */
  holdBack(id: Id, until: number) { this.change(() => this.db.run("update question set held = ? where id = ? and how is null", until, id)); }
  /** What the user reads beside it. */
  noteOn(id: Id, note: string) { this.change(() => this.db.run("update question set note = ? where id = ? and how is null", note, id)); }
  /** A report goes to a planning thread and not to the user, or, without one, to the user after all. */
  hand(report: Id, plan: Id | null) {
    this.change(() => {
      const m = this.message(report);
      if (m?.kind !== "report") return;
      const { under: _, read: __, ...data } = m.data;
      this.db.set("message", report, { data: plan ? { ...data, under: plan, read: this.clock() } : data });
      if (plan) this.tag(report, [plan]);
    });
  }
  formOf(id: Id, rev: number): Asked | null { const r = this.db.one("select * from asked where question = ? and rev = ?", id, rev); return r && asAsked(r); }
  /** Put away for good without an answer. Its agent is not woken. */
  closeQuestion(id: Id, chat: Id = ""): Done {
    return this.change(() => {
      const q = this.question(id);
      if (!q || q.settled) return no("that question is no longer open");
      this.settle(q, { how: "closed", at: this.clock(), rev: q.asked.rev, option: "", words: "", pictures: [] }, "you", chat);
      return { ok: true };
    });
  }
  /** Why a question is not this agent's to change, "" when it is. One whose agent has gone or is done is for the first agent of the topic. */
  private others(q: Question, agent: Id): string {
    const me = this.agent(agent), asker = this.agent(q.agent);
    return q.agent === agent ? "" : q.agent === OWN ? "it is Fetch's own question to the user" : me?.topic !== q.topic ? "it belongs to another topic" : me.subject || (asker?.subject && !asker.over) ? "it is the question of another agent on this topic; tell that one with tell_agent" : "";
  }
  withdraw(id: Id, agent: Id): Done {
    return this.change(() => {
      const q = this.question(id);
      if (!q) return no("there is no such question");
      if (q.settled) return no("it is settled already");
      const other = this.others(q, agent);
      if (other) return no(other);
      this.settle(q, { how: "withdrawn", at: this.clock(), rev: q.asked.rev, option: "", words: "", pictures: [] }, "agent");
      return { ok: true };
    });
  }

  // ---- what agents bring ----

  report(agent: Id, r: { text: string; pictures?: string[]; files?: string[]; urgent?: boolean; offer?: Offer; card?: Id; to?: Id }, id: Id = this.db.id(this.clock()), at = this.clock()): Done<{ id: Id }> {
    return this.change(() => {
      const who = this.agent(agent);
      if (!who) return no("no such agent");
      if (!r.text.trim()) return no("a report needs words");
      // About the topic the card was filed on, whatever else it was filed under since.
      const on = r.card ? this.question(r.card)?.topic ?? this.message(r.card)?.about[0] : undefined;
      this.say({ id, at, who: "agent", kind: "report", text: r.text, about: [on ?? who.topic], agent, card: r.card || id, to: r.to, pictures: r.pictures, files: r.files, data: clean({ offer: r.offer, urgent: r.urgent || undefined }) });
      return { ok: true, id };
    });
  }
  /** An agent's words on a card. On an open question they change it. After that they are news, and a settled question stays settled: new
   * choices are a new question that follows it. */
  reply(card: Id, agent: Id, r: { text: string; options?: Asked["options"]; pick?: Asked["pick"]; pictures?: string[]; files?: string[] }): Done<{ id: Id; as: "changed" | "asked" | "news" }> {
    return this.change(() => {
      const m = this.message(card);
      // News on a card belongs to that card.
      if (m?.card && m.card !== card) card = m.card;
      const q = this.question(card);
      if (!q && !m) return no(`there is no card ${card}`);
      if (!this.agent(agent)) return no("no such agent");
      if (!r.text.trim()) return no("a reply needs words");
      if (q && !q.settled) {
        // Words beside an open question are said on it; only new choices or pictures change what it shows.
        if (r.options?.length || r.pick || r.pictures?.length || r.files?.length) { const done = this.revise(card, agent, { ...r, text: r.options?.length ? r.text : undefined }); if (!done.ok) return done; }
        const said = this.say({ who: "agent", kind: "said", text: r.text, about: [q.topic], agent, card, pictures: r.pictures, files: r.files });
        return { ok: true, id: said.id, as: "changed" };
      }
      if (r.options?.length) {
        const asked = this.ask(agent, { kind: q?.kind ?? "direction", text: r.text, options: r.options, pick: r.pick, pictures: r.pictures, files: r.files, follows: card, blocks: q?.blocks, urgent: q?.urgent });
        return asked.ok ? { ...asked, as: "asked" } : asked;
      }
      const news = this.report(agent, { ...r, card, to: card });
      return news.ok ? { ...news, as: "news" } : news;
    });
  }
  /** The user's words to the agent that brought a report. With them it is read. */
  respond(report: Id, a: { words: string; pictures?: string[]; chat?: Id; wants?: boolean }): Done<{ delivery: Id }> {
    return this.change(() => {
      const m = this.message(report), words = a.words.trim(), topic = m?.about[0], card = m?.card || report;
      if (m?.kind !== "report" || !topic) return no("there is no such report");
      if (!words && !a.pictures?.length) return no("the reply was empty");
      const said = this.say({ who: "you", kind: "said", chat: a.chat, text: words, about: [topic], card, pictures: a.pictures, data: { re: report } });
      this.markRead([report]);
      return { ok: true, delivery: this.send({ topic, agent: m.agent, text: words, message: said.id, card, wants: a.wants, pictures: a.pictures }) };
    });
  }
  notes(topic: Id): Message[] { return this.read(this.db.all("select * from message where kind = 'note' and id in (select message from about where topic = ?) order by at, seq", topic)); }
  note(agent: Id, text: string): Done<{ id: Id }> {
    return this.change(() => {
      const who = this.agent(agent);
      if (!who) return no("no such agent");
      if (!text.trim()) return no("a note needs words");
      return { ok: true, id: this.say({ who: "agent", kind: "note", text, about: [who.topic], agent }).id };
    });
  }
  unnote(agent: Id, id: Id): Done {
    return this.change(() => {
      const m = this.message(id);
      if (m?.kind !== "note" || m.agent !== agent) return no("this session has no such note");
      this.db.run("delete from about where message = ?", id);
      this.db.run("delete from message where id = ?", id);
      return { ok: true };
    });
  }

  // ---- words on their way ----

  /** Puts words on their way to an agent and gives their id. */
  send(d: { topic: Id; text: string; agent?: Id; message?: Id; card?: Id; wants?: boolean; pictures?: string[]; auto?: boolean; sender?: Id; /** What Fetch has to say beside them. */ aside?: string }): Id {
    return this.change(() => {
      const now = this.clock(), id = this.db.id(now);
      if (!d.sender && !d.auto) this.reopen(d.topic);
      // An agent isn't woken when its question is closed, so it hears of it now.
      const last = d.agent ? this.db.one("select max(created) at from delivery where agent = ?", d.agent)?.at ?? 0 : 0;
      const shut = d.agent ? this.db.all("select id, (select text from asked where question = id and asked.rev = question.rev) text from question where agent = ? and how = 'closed' and settled_at >= ?", d.agent, last) : [];
      this.db.insert("delivery", { aside: [d.aside, ...shut.map(q => `The user closed your question ${q.id} without an answer: "${q.text}"`)].filter(Boolean).join("\n"), id, topic: d.topic, agent: d.agent ?? "", message: d.message ?? "", card: d.card ?? "", text: d.text, wants: !!d.wants, auto: !!d.auto, sender: d.sender ?? "", pictures: d.pictures ?? [], created: now, changed: now });
      // What waited for the user has their word now, and its agent goes on.
      if (d.agent && !d.auto && (!d.sender || d.card)) this.db.run("update task set waits = null, moved = ? where topic = ? and agent = ? and ended = 0 and waits ->> 'on' = 'you'", now, d.topic, d.agent);
      // Whoever gives it more to do, its part goes on.
      if (d.agent && !d.auto) this.partOver(d.agent, 0);
      return id;
    });
  }
  /** What waits for one agent goes to another instead, after what that one was sent already. News that was for the first alone is dropped. */
  passTo(from: Id, to: Id) {
    this.change(() => {
      for (const d of this.waiting()) if (d.agent === from) {
        if (d.auto || !to) this.mark(d.id, "failed", "its agent was stopped");
        else this.db.set("delivery", d.id, { agent: to, created: Math.max(d.created, this.clock() + 1) });
      }
    });
  }
  /** Answers that could not be delivered since a moment, and that no line tells of yet. */
  lost(since: number): Delivery[] { return this.db.all("select * from delivery d where state = 'failed' and (card <> '' or message in (select id from message where data ->> 'direct')) and changed >= ? and not exists (select 1 from message where kind = 'act' and (data ->> 'delivery' = d.id or data ->> 'carries' = d.id))", since).map(asDelivery); }
  delivery(id: Id): Delivery | null { const r = this.db.one("select * from delivery where id = ?", id); return r && asDelivery(r); }
  /** Whether words went to an agent, or began to, in the last so many milliseconds. */
  justSent(agent: Id, ms: number): boolean { return !!this.db.one("select 1 from delivery where agent = ? and state <> 'failed' and changed > ? limit 1", agent, this.clock() - ms); }
  /** What the user said somewhere else that was passed on to this topic, the newest few, oldest first. */
  passedOn(topic: Id, most = 3): Message[] { return this.read(this.db.all(`select * from (select * from message where who = 'you' and kind = 'said' and chat <> ? and (id in (select message from delivery where topic = ? and message <> '')
    or id in (select act."to" from message act join about on about.message = act.id where about.topic = ? and act.kind = 'act' and act."to" <> '' and act.data ->> 'do' = 'tell' and act.data ->> 'state' in ('doing', 'done'))) order by at desc, seq desc limit ?) order by at, seq`, topic, topic, topic, most)); }
  waiting(): Delivery[] { return this.db.all("select * from delivery where state = 'waiting' order by created").map(asDelivery); }
  /** The latest words for an agent, oldest first. */
  deliveriesTo(agent: Id, most = 200): Delivery[] { return this.db.all("select * from (select * from delivery where agent = ? order by created desc, rowid desc limit ?) order by created", agent, most).map(asDelivery); }
  /** The user's last words that reached an agent. */
  lastTo(agent: Id): Delivery | null { const r = this.db.one("select * from delivery where agent = ? and not auto and sender = '' and state in ('sent', 'arrived') order by changed desc limit 1", agent); return r && asDelivery(r); }
  /** `agent` is the one it went to, when that is another than it was meant for. What has arrived stays arrived. */
  /** `most`: so high the tries are counted, for words that wait for something that may take long. */
  mark(id: Id, state: Delivery["state"], why = "", agent?: Id, most = Infinity): Done {
    return this.change(() => {
      const d = this.delivery(id);
      if (!d) return no("no such delivery");
      if (d.state === "arrived") return { ok: true };
      this.db.set("delivery", id, { state, why, agent, tries: Math.max(d.tries, Math.min(most, d.tries + (state === "arrived" ? 0 : 1))), changed: this.clock() });
      return { ok: true };
    });
  }

  // ---- tasks ----

  /** Those that go on, and with `since` also those that ended after it. */
  tasks(o: { topic?: Id; since?: number } = {}): Task[] {
    const since = o.since ?? Number.MAX_SAFE_INTEGER;
    return this.db.all(`select * from task where (ended = 0 or ended >= ?) ${o.topic ? "and topic = ?" : ""} order by created`, ...(o.topic ? [since, o.topic] : [since])).map(asTask);
  }
  task(id: Id): Task | null { const r = this.db.one("select * from task where id = ?", id); return r && asTask(r); }
  taskOf(source: string, ref: string): Task | null { const r = this.db.one("select * from task where source = ? and ref = ?", source, ref); return r && asTask(r); }
  /** The task an agent filed last, also when it has ended. */
  newestOf(agent: Id): Task | null { const r = this.db.one("select * from task where agent = ? and source = 'agent' order by created desc, rowid desc limit 1", agent); return r ? asTask(r) : null; }
  /** Whether its agent has gone on with another task of its own since it last moved this one. */
  movedOn(t: Task): boolean { return !!t.agent && !!this.db.one("select 1 from task where agent = ? and id <> ? and moved > ? and source in ('agent', 'checklist') limit 1", t.agent, t.id, t.moved); }
  /** Makes a task, or changes the one of that id, or of that name at its source. */
  setTask(key: { id: Id } | { source: string; ref?: string }, p: TaskPatch): Done<{ id: Id }> {
    return this.change(() => {
      const old = "id" in key ? this.task(key.id) : key.ref ? this.taskOf(key.source, key.ref) : null, now = this.clock();
      if ("id" in key && !old) return no("there is no such task");
      if (old?.ended) return no("that task has ended");
      if (p.topic && !this.topic(p.topic)) return no("that topic is gone");
      const waits = p.waits === undefined ? undefined : p.waits && { ...p.waits, since: old?.waits?.on === p.waits.on && old.waits.why === p.waits.why ? old.waits.since : now };
      if (!old) {
        if (!p.title?.trim()) return no("a task needs a title");
        const id = this.db.id(now), source = "source" in key ? key.source : "";
        this.db.insert("task", { id, source, ref: ("ref" in key && key.ref) || "", title: p.title.trim(), topic: p.topic ?? "", project: p.project ?? "", agent: p.agent ?? "", steps: p.steps ?? [], now: p.now ?? "", moved: now, count: p.count ?? null, time: p.time ?? null, waits: waits ?? null, created: now });
        return { ok: true, id };
      }
      // Only work that got further, or went on to something else, counts as movement. A clock running, or a longer list, does not.
      const ticked = (x: Step[]) => x.filter(s => s.done).length;
      const moved = (!!p.steps && ticked(p.steps) > ticked(old.steps)) || (p.now !== undefined && p.now !== old.now) || (!!p.count && p.count.done > (old.count?.done ?? 0));
      const set = clean({ title: p.title?.trim() || undefined, topic: p.topic, project: p.project, agent: p.agent, steps: p.steps, now: p.now, moved: moved ? now : undefined });
      this.db.set("task", old.id, set);
      // These three can be taken away again, which `set` can't tell from left out.
      for (const [k, v] of [["count", p.count], ["time", p.time], ["waits", waits]] as const) if (v !== undefined) this.db.run(`update task set ${k} = ? where id = ?`, v && JSON.stringify(v), old.id);
      return { ok: true, id: old.id };
    });
  }
  endTask(id: Id, how: Exclude<Task["how"], "">): Done {
    return this.change(() => {
      const t = this.task(id);
      if (!t) return no("there is no such task");
      if (!t.ended) { this.db.set("task", id, { ended: this.clock(), how }); this.db.run("update task set waits = null where id = ?", id); }
      return { ok: true };
    });
  }

  /** Ends a task whose steps are all ticked for an agent that didn't. It stays the agent's: who goes on with it finds it open again. */
  tickOff(id: Id): Done { return this.change(() => { this.keep("ticked", [...this.kept<Id[]>("ticked", []).filter(x => x !== id), id].slice(-200)); return this.endTask(id, "done"); }); }
  /** Those of an agent that ended that way in the last day. */
  tickedOff(agent: Id): Task[] { return this.kept<Id[]>("ticked", []).flatMap(id => this.task(id) ?? []).filter(t => t.agent === agent && t.ended > this.clock() - 864e5); }
  untick(id: Id) { this.change(() => { this.keep("ticked", this.kept<Id[]>("ticked", []).filter(x => x !== id)); this.db.run("update task set ended = 0, how = '' where id = ?", id); }); }

  // ---- what stays ----

  wishes(): { id: number; at: number; text: string }[] { return this.db.all("select * from wish order by id") as any; }
  wish(text: string, at = this.clock()) { this.change(() => this.db.insert("wish", { at, text })); }
  /** Small things the program itself remembers, by name. */
  kept<T>(key: string, otherwise: T): T { const r = this.db.one("select value from mark where key = ?", key); return r ? JSON.parse(r.value) : otherwise; }
  /** Whether nobody has said or done anything here yet. */
  empty(): boolean { return !this.db.one("select 1 from message limit 1"); }
  keep(key: string, value: unknown) { this.change(() => this.db.run("insert into mark(key, value) values (?, ?) on conflict(key) do update set value = excluded.value", key, JSON.stringify(value))); }
  close() { this.db.close(); }
}
