//! What an agent's tools do: each call is checked, becomes one change in the store, and gives back what the agent reads.
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { basename, extname, isAbsolute } from "node:path";
import { cut } from "../assistant/picture";
import { HOWS, subjectOf, want } from "../crew";
import { keepPicture, pictureType, picturesIn, shownIn } from "../pictures";
import type { Store } from "../store/store";
import { already, MOST_WAITS, runOf, same, unwait, wait, waitsIn } from "../waits";
import type { Agent, Delivery, Id, Message, Offer, Option, Pick, Question, Step, Task } from "../store/types";

export type Out = { ok: true; text: string } | { ok: false; why: string };
type Input = Record<string, unknown>;

const DAY = 1440, LONG = 4000, TITLE = 80, BRIEF = 2000;
const PICTURES = [".png", ".jpg", ".jpeg", ".gif", ".webp"];
/** A bigger picture is shown from where it is. */
const BIG = 32e6;

class Bad extends Error {}
const bad = (why: string): never => { throw new Bad(why); };
const str = (i: Input, k: string) => { const v = i[k]; return v === undefined || v === null ? "" : typeof v === "string" ? v.trim() : bad(`${k} must be a text`); };
const strs = (i: Input, k: string): string[] => { const v = i[k]; return v === undefined || v === null ? [] : Array.isArray(v) && v.every(x => typeof x === "string") ? v : bad(`${k} must be a list of texts`); };
const long = (s: string, what: string, most = LONG) => (s.length > most ? bad(`${what} is ${s.length} characters, over ${most}: say it shorter, and put long detail in a file and give its path`) : s);
/** Enough of a file to tell what it is. */
function start(path: string): Uint8Array {
  const f = openSync(path, "r"), b = new Uint8Array(4096);
  try { return b.subarray(0, readSync(f, b)); } finally { closeSync(f); }
}
const when = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export class Desk {
  /** `dir` is Fetch's own folder, where pictures are kept as they were when they were filed. */
  constructor(private readonly store: Store, private readonly dir: string) {}

  run(name: string, input: Input, me: Agent): Out {
    try { return this.call(name, input, me); }
    catch (e) { if (e instanceof Bad) return { ok: false, why: e.message }; throw e; }
  }

  private call(name: string, i: Input, me: Agent): Out {
    const s = this.store, ok = (text: string): Out => ({ ok: true, text });
    if (name === "ask_user") {
      const kind = str(i, "kind") as Question["kind"], text = long(str(i, "question"), "the question"), options = this.options(i), pick = this.pick(i, options), priority = this.priority(i), blocks = str(i, "blocks"), follows = str(i, "follows");
      if (!text) bad("question is missing: one plain sentence, readable with no other context");
      if (!options.length && kind !== "chore" && !follows) bad("give the options: each \"LABEL: what the user would see or get\". Only a chore can go without");
      if (options.length ? !pick?.why : pick && !pick.why) bad("say which option you would pick, and why in one line");
      if (priority === "high" && !blocks && kind !== "approval") bad("high needs blocks: what cannot go on until the user answers");
      const ships = i.ships_unless === true;
      if (ships && (kind !== "look" || !pick)) bad("ships_unless is only for a look call with a pick you already went ahead with");
      const r = s.ask(me.id, { kind, text, options, pick, urgent: priority === "high" || kind === "approval", blocks, follows, offer: this.offer(i), ships, ...this.attached(i) });
      return r.ok ? ok(`Filed card ${r.id}. The user's answer comes as a message beginning [card ${r.id}]; don't wait for it.`) : r;
    }
    if (name === "report_to_user") {
      const text = long(str(i, "text"), "the report") || bad("text is missing");
      const r = s.report(me.id, { text, urgent: this.priority(i) === "high", offer: this.offer(i), ...this.attached(i) });
      return r.ok ? ok(`Filed report ${r.id}. Nothing waits on it; if the user replies, it comes as a message beginning [card ${r.id}].`) : r;
    }
    if (name === "reply_on_card") {
      const id = this.id(i), text = long(str(i, "text"), "the reply") || bad("text is missing"), options = this.options(i), pick = this.pick(i, options);
      if (options.length && !pick?.why) bad("say which option you would pick, and why in one line");
      const r = s.reply(id, me.id, { text, options, pick: pick ?? undefined, ...this.attached(i) });
      if (!r.ok) return r;
      return ok(r.as === "asked" ? `Asked again as card ${r.id}, since what the user answered on ${id} is settled. The answer comes as a message beginning [card ${r.id}].`
        : r.as === "changed" ? `Said on card ${id}, which is still open. The answer comes as a message beginning [card ${id}].` : `Said on card ${id}. It is news to the user and asks nothing.`);
    }
    if (name === "withdraw_card") { const id = this.id(i), r = s.withdraw(id, me.id); return r.ok ? ok(`Took back card ${id}.`) : r; }
    if (name === "cards") {
      if (str(i, "id")) return ok(this.card(this.id(i)));
      const mine = s.open().filter(q => q.agent === me.id), waits = this.unanswered(me);
      return ok([mine.length ? `Your open questions:\n${mine.map(q => `- ${q.id} (${q.kind}, asked ${when(q.created)}): ${q.asked.text}`).join("\n")}` : "You have no open questions.",
        waits.length && `The user waits for your reply_on_card on: ${waits.join(", ")}.`].filter(Boolean).join("\n"));
    }
    if (name === "topic") {
      const id = str(i, "id") ? this.id(i) : me.topic, t = s.topic(id);
      return t ? ok(this.topic(id, me)) : { ok: false, why: `there is no topic ${id}` };
    }
    if (name === "note") {
      const text = long(str(i, "text"), "the note"), gone = String(i.delete ?? "").trim();
      if (!!text === !!gone) bad("give exactly one of text (a new note) or delete (the id of a note this session posted)");
      const r = gone ? s.unnote(me.id, gone) : s.note(me.id, text);
      return r.ok ? ok("id" in r ? `Kept note ${r.id} on your topic.` : `Deleted note ${gone}.`) : r;
    }
    if (name === "task") return this.task(i, me);
    if (name === "wait") return this.wait(i, me);
    if (name === "tell_agent") return this.tell(i, me);
    if (name === "second_agent") return this.second(i, me);
    return { ok: false, why: `there is no tool ${name}` };
  }

  private id(i: Input) { const id = str(i, "id"); return /^[A-Za-z0-9][\w.-]*$/.test(id) ? id : bad(id ? `"${id}" is not an id` : "id is missing"); }
  private options(i: Input): Option[] {
    return strs(i, "options").map(o => {
      const at = o.indexOf(":"), label = o.slice(0, at).trim(), line = o.slice(at + 1).trim();
      return at > 0 && label && line && label.length <= 60 ? { label, line } : bad(`"${cut(o, 60)}" is not an option: write "LABEL: what the user would see or get", with a short label`);
    });
  }
  private pick(i: Input, options: Option[]): Pick | null {
    // Some write the whole option, or the label in another case.
    const said = str(i, "pick"), label = options.find(o => [o.label, `${o.label}: ${o.line}`].some(x => x.toLowerCase() === said.toLowerCase()))?.label ?? said;
    return label ? { label, why: str(i, "why") } : null;
  }
  private priority(i: Input) { const p = str(i, "priority") || "normal"; return ["low", "normal", "high"].includes(p) ? p : bad("priority is low, normal or high"); }
  private offer(i: Input): Offer | undefined {
    const title = str(i, "offer_topic"), doc = str(i, "offer_doc"), brief = long(str(i, "offer_brief"), "offer_brief", BRIEF);
    if (!title) return doc || brief ? bad("offer_doc and offer_brief go with offer_topic, the title of what you offer") : undefined;
    if (doc && !(isAbsolute(doc) && existsSync(doc))) bad(`there is no file ${doc}: give the doc's absolute path`);
    return { title: long(title.replace(/\s+/g, " "), "offer_topic", TITLE), doc, brief };
  }
  private attached(i: Input): { pictures: string[]; files: string[] } {
    const there = (p: string) => (isAbsolute(p) && existsSync(p) && statSync(p).isFile() ? p : bad(`there is no file ${p}: give its absolute path`));
    return { pictures: strs(i, "pictures").map(p => (PICTURES.includes(extname(p).toLowerCase()) ? this.keep(there(p)) : bad(`${p} is not a picture (${PICTURES.join(", ")}): give it under files`))), files: strs(i, "files").map(there) };
  }
  /** Agents write over their pictures and remove the folders they are in. What was filed stays what it was. */
  private keep(path: string): string {
    const big = statSync(path).size > BIG, bytes = big ? start(path) : readFileSync(path), type = pictureType(bytes);
    if (type && (big || [picturesIn(this.dir), shownIn(this.dir)].some(d => path.startsWith(d + "/")))) return path;
    return type ? keepPicture(this.dir, bytes, type, basename(path)) : bad(`${path} is not a picture, whatever its name says: give it under files`);
  }

  // ---- tasks ----

  private task(i: Input, me: Agent): Out {
    const s = this.store, title = str(i, "title").replace(/\s+/g, " "), end = str(i, "end") as Exclude<Task["how"], "">, waits = str(i, "waits_on"), why = str(i, "waits_for");
    if (end && !["done", "dropped", "failed"].includes(end)) bad("end is done, dropped or failed");
    if (waits && !["user", "agent", "job", "time", "nothing"].includes(waits)) bad("waits_on is user, agent, job, time or nothing");
    if (waits && waits !== "nothing" && !why) bad("say with waits_for what it waits for, in a few words");
    const mine = s.tasks().filter(t => t.agent === me.id && t.source === "agent"), id = str(i, "id"), old = id ? s.task(id) : mine.find(t => t.title === title) ?? (title ? undefined : mine.at(-1));
    if (why && !waits && !old?.waits) bad("say with waits_on who or what it waits for");
    if (id && old?.agent !== me.id) bad(`you have no task ${id}`);
    if (!old && !title) bad("title is missing: what you are doing, in a few words");
    const r = s.setTask(old ? { id: old.id } : { source: "agent" }, { topic: old?.topic || me.topic, agent: me.id, ...(title && { title: long(title, "title", 120) }), ...(i.steps !== undefined && { steps: steps(strs(i, "steps")) }), ...(i.now !== undefined && { now: long(str(i, "now"), "now", 300) }),
      ...(why && !waits && old?.waits && { waits: { ...old.waits, why } }), ...(waits && { waits: waits === "nothing" ? null : { on: waits === "user" ? "you" : (waits as "agent" | "job" | "time"), why } }) });
    if (!r.ok) return r;
    if (end) s.endTask(r.id, end);
    const t = s.task(r.id)!, done = t.steps.filter(x => x.done).length;
    return { ok: true, text: `Task ${t.id}, "${t.title}"${t.steps.length ? `, ${done} of ${t.steps.length} steps` : ""}${end ? `: ${end}` : ""}.${!end && ["agent", "job", "time"].includes(waits) && !waitsIn(s).some(w => w.agent === me.id) && !s.tasks({ topic: me.topic }).some(x => x.agent === me.id && x.source !== "agent" && x.source !== "checklist") ? " This only shows it. For Fetch to look after it and wake you, use `wait`." : ""}` };
  }
  private wait(i: Input, me: Agent): Out {
    const s = this.store, over = str(i, "over"), what = long(str(i, "for").replace(/\s+/g, " "), "for", 80), file = str(i, "file"), line = str(i, "line"), run = str(i, "run"), other = str(i, "topic"), mine = waitsIn(s).filter(w => w.agent === me.id);
    if (over) {
      const gone = over === "all" ? mine : mine.filter(w => w.id === over);
      if (!gone.length) bad(`you have no wait ${over}${mine.length ? `. Yours: ${mine.map(w => `${w.id} (${w.what})`).join(", ")}` : ""}`);
      unwait(s, gone.map(w => w.id));
      return { ok: true, text: `No longer waiting for ${gone.map(w => w.what).join(", ")}.` };
    }
    if (!what) bad("for is missing: what you wait for, in a few words");
    if (typeof i.minutes !== "number" || !(i.minutes >= 1 && i.minutes <= DAY)) bad(`minutes is missing: after how many you are woken at the latest, 1 to ${DAY}`);
    if ([file, run, other].filter(Boolean).length > 1) bad("give one of file, run and topic. Wait twice for two things");
    if (line && !file) bad("line goes with file");
    if (/\n/.test(line)) bad("line is one line, or a part of one");
    if (i.half === true && !run) bad("half goes with run");
    if (file && !isAbsolute(file)) bad("file must be its whole path");
    if (other && (!s.topic(other) || other === me.topic)) bad(other === me.topic ? "that is your own topic" : `there is no topic ${other}`);
    if (run && runOf(s, run)?.ended) bad(`that run has ended already: ${runOf(s, run)!.how}`);
    if (file && already({ file, line })) return { ok: true, text: `It is there already: ${line ? `a line in ${file} holds that` : file}. Nothing to wait for. If you meant a new one, wait for something only the new one has.` };
    const asked = { agent: me.id, topic: me.topic, what, until: s.clock() + (i.minutes as number) * 60_000, ...(file && { file }), ...(line && { line }), ...(run && { run }), ...(i.half === true && { half: true }), ...(other && { other }) };
    if (mine.filter(w => !same(w, asked)).length >= MOST_WAITS) bad(`you wait for ${mine.length} things already. End one with over: ${mine.map(w => `${w.id} (${w.what})`).join(", ")}`);
    const w = wait(s, asked);
    return { ok: true, text: `Fetch looks after it (wait ${w.id}) and sends you a message ${file || run || other ? `when it has come, and at ${when(w.until)} at the latest` : `at ${when(w.until)}`}. It wakes you if you are at rest, so end your turn when nothing else is to do; don't watch for it yourself.${
      run && !runOf(s, run) ? ` It doesn't know a run ${run} yet, and tells you if none shows in five minutes.` : ""}` };
  }
  /** The others on this agent's topic that words can go to: those whose part is over too, since they still know about it. */
  private beside(me: Agent) { return this.store.agentsOn(me.topic).filter(a => a.id !== me.id && a.provider !== "web").sort((a, b) => b.seen - a.seen); }
  private tell(i: Input, me: Agent): Out {
    const s = this.store, words = long(str(i, "words"), "words") || bad("words is missing"), done = i.finished === true, to = done ? "first" : str(i, "to") || (me.subject ? "first" : ""), all = this.beside(me), parts = all.filter(a => a.subject), is = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    if (done && !me.subject) bad("finished is for an agent with a part of the topic. The topic is yours: end your task, and tell the user with report_to_user");
    const names = [...(me.subject ? ["first"] : []), ...parts.map(a => `"${a.subject}"`)].join(", ");
    if (!to) bad(names ? `to is missing. On your topic: ${names}` : "nobody else is on your topic");
    // Two parts can have had one name; the newer one is meant.
    const it = is(to, "first") ? (me.subject ? all.find(a => !a.subject) : undefined) : all.find(a => a.id === to) ?? parts.sort((a, b) => b.joined - a.joined).find(a => is(a.subject, to));
    if (!it) return { ok: false, why: names ? `there is no "${to}" on your topic. There is: ${names}` : "nobody else is on your topic" };
    const who = me.subject ? `the agent on “${me.subject}”, beside you on this topic` : "the first agent on this topic", back = me.subject ? me.subject : "first";
    const tail = done ? `(From ${who}, through Fetch; not the user's words. Its part is finished. Look it over, land it by this project's rules and tell the user. When something is wrong with it, send it back with tell_agent, to: "${back}".)`
      : `(From ${who}, through Fetch; not the user's words. When it needs an answer: tell_agent, to: "${back}".)`;
    s.db.change(() => {
      s.send({ topic: me.topic, agent: it.id, sender: me.id, text: `${words}\n\n${tail}` });
      if (!done) return;
      s.partOver(me.id);
      if (me.began) s.amend(me.began, { part: undefined });
      s.say({ who: "fetch", kind: "act", chat: me.topic, text: `“${me.subject}” is finished, and the first agent lands it`, about: [me.topic], data: { state: "done", do: "tell", detail: words } });
    });
    return { ok: true, text: done ? "Sent. Your part is over, and the first agent lands it. End your turn: words about it wake you, and after a while Fetch closes this tab." : `On its way to ${it.subject ? `the agent on “${it.subject}”` : "the first agent"}. It gets them in the middle of its work, or is woken. An answer comes to you as a message, so don't wait for it.` };
  }
  private second(i: Input, me: Agent): Out {
    const s = this.store, subject = subjectOf(str(i, "subject")) || bad("subject is missing: that part in two to five plain words"), words = long(str(i, "words"), "words") || bad("words is missing: what the other agent needs to know to do it"), how = HOWS.find(h => h === (str(i, "how") || "fresh")) ?? bad(`how is ${HOWS.join(" or ")}`);
    if (me.subject) bad("you have a part of this topic yourself. Tell the first agent with tell_agent what could be split off");
    if (this.beside(me).some(a => !a.over && a.subject.toLowerCase() === subject.toLowerCase())) bad(`another agent has "${subject}" already: reach it with tell_agent`);
    want(s, { agent: me.id, subject, how, words, at: s.clock() });
    return { ok: true, text: `Fetch starts an agent on “${subject}” and sends you a message when it is there, or why not. Go on with the rest of your work.` };
  }
  /** The list an agent's own program keeps for it. Each new list is a new task; one whose steps are all done has ended. */
  checklist(me: Agent, list: Step[], now = ""): Out {
    const s = this.store, old = s.tasks().find(t => t.source === "checklist" && t.agent === me.id), left = list.find(x => !x.done);
    if (!list.length) { if (old) s.endTask(old.id, "dropped"); return { ok: true, text: "" }; }
    if (!old && !left) return { ok: true, text: "" };
    const r = s.setTask(old ? { id: old.id } : { source: "checklist", ref: `${me.id} ${s.clock()}` }, { topic: me.topic, agent: me.id, title: s.topic(me.topic)?.title || "Checklist", steps: list, now });
    if (r.ok && !left) s.endTask(r.id, "done");
    return r.ok ? { ok: true, text: "" } : r;
  }

  // ---- what is asked of the agent ----

  /** Cards and messages whose last words from the user want a reply this agent has not given. */
  unanswered(me: Agent, only?: Id[]): Id[] {
    const last = new Map<Id, Delivery>();
    for (const d of this.store.deliveriesTo(me.id)) last.set(d.card || d.message, d);
    return [...last].filter(([id, d]) => id && d.wants && d.state !== "failed" && (!only || only.includes(id)) && !this.store.onCard(id).some(m => m.who === "agent" && m.at >= d.created)
      && !this.store.open().some(q => q.follows === id)).map(([id]) => id);
  }
  /** Its own session says these came in. */
  arrived(me: Agent, ids: Id[]) { for (const d of this.store.deliveriesTo(me.id)) if ((d.state === "sent" || d.state === "waiting") && ids.includes(d.card || d.message)) this.store.mark(d.id, "arrived"); }

  // ---- reading ----

  private line(m: Message): string {
    const who = m.who === "you" ? "the user" : m.who === "fetch" ? "Fetch" : `agent ${m.agent}`, more = [...m.pictures.map(p => `Picture: ${p}`), ...m.files.map(f => `File: ${f}`)];
    const text = m.kind === "settled" ? { answered: `answered ${[m.data.option, m.text].filter(Boolean).join(" — ")}`, closed: "closed it without an answer", withdrawn: "took it back" }[String(m.data.how)] : m.text;
    return [`${when(m.at)}, ${who}: ${text}`, ...more].join("\n  ");
  }
  card(id: Id): string {
    const q = this.store.question(id), on = this.store.onCard(id);
    if (!on.length) return bad(`there is no card ${id}`);
    if (!q) return [`Card ${id}, ${on[0]!.kind === "report" ? "a report" : "a message"}`, ...on.map(m => this.line(m))].join("\n");
    const p = q.asked.pick;
    return [`Card ${id}, ${q.kind}, ${q.settled ? q.settled.how : "open"}`, `Question: ${q.asked.text}`, ...q.asked.options.map(o => `- ${o.label}: ${o.line}`), p && `Pick: ${p.label}${p.why && ` (${p.why})`}`, q.blocks && `Blocks: ${q.blocks}`, q.follows && `Follows: ${q.follows}`,
      ...on.map(m => this.line(m))].filter(Boolean).join("\n");
  }
  topic(id: Id, me: Agent): string {
    const s = this.store, t = s.topic(id)!, log = s.chat(id, { n: 400 }), notes = s.notes(id), open = s.open().filter(q => q.topic === id), told = log.filter(m => m.kind === "settled" || m.kind === "report" || m.kind === "said").slice(-20);
    const from = t.from && s.topic(t.from);
    return [`Topic ${id}: ${t.title}${t.closed ? " (closed)" : ""}`, t.goal && `Done means: ${t.goal}`, t.status && `Now: ${t.status}`, t.next && `Next: ${t.next}`, from && `Grew out of ${from.id}: ${from.title}`, t.folder && `Folder: ${t.folder}`,
      `Agents: ${s.agentsOn(id).map(a => { const is = [a.id === me.id && "you", a.over && "finished"].filter(Boolean).join(", "); return `${a.subject ? `“${a.subject}”` : a.name || a.id}${is && ` (${is})`}`; }).join(", ") || "none"}`,
      notes.length && `\nNotes:\n${notes.map(m => `- ${m.id}: ${m.text}`).join("\n")}`,
      open.length && `\nOpen questions:\n${open.map(q => `- ${q.id}${q.agent === me.id ? " (yours)" : ""}: ${q.asked.text}`).join("\n")}`,
      ...s.tasks({ topic: id }).map(k => `\nTask ${k.id}: ${k.title}\n${k.steps.map(x => `- [${x.done ? "x" : " "}] ${x.text}`).join("\n")}`),
      told.length && `\nLately, newest last (the cards tool with an id gives one in full):\n${told.map(m => `- ${m.kind === "settled" ? `${m.card}, asked "${cut(String(m.data.question), 200)}"; ` : m.card ? `${m.card}, ` : ""}${cut(this.line(m), 600)}`).join("\n")}`,
    ].filter(Boolean).join("\n");
  }
}

/** "[x] tests" is a step that is done. */
export const steps = (l: string[]): Step[] => l.map(x => /^\s*(?:[-*]\s*)?\[([ xX])\]\s*(.*)$/s.exec(x)).map((m, n) => (m ? { text: m[2]!.trim(), done: m[1] !== " " } : { text: l[n]!.trim(), done: false })).filter(x => x.text);
