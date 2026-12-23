import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectOf } from "../projects";
import { whistle } from "../sources/whistle";
import { Store } from "../store/store";
import { importAll } from "./import";

const T0 = Date.parse("2026-12-20T10:00:00Z"), iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const ended: (() => void)[] = [];
afterEach(() => { for (const f of ended.splice(0)) f(); });

function setup() {
  const root = mkdtempSync(join(tmpdir(), "import-")), w = join(root, "whistle"), f = join(root, "fetch");
  for (const d of ["open", "resolved", "withdrawn", "topics"]) mkdirSync(join(w, d), { recursive: true });
  mkdirSync(f);
  let now = T0 + 24 * 3600_000;
  const store = new Store(join(root, "new.db"), () => now++);
  ended.push(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const put = (path: string, v: unknown) => { writeFileSync(path + ".tmp", typeof v === "string" ? v : JSON.stringify(v)); renameSync(path + ".tmp", path); };
  const dump = () => ["project", "topic", "agent", "message", "about", "question", "asked", "wish", "mark"].map(t => store.db.all(`select * from ${t}`));
  return {
    root, w, f, store, dump,
    run: () => importAll(store, { whistle: w, fetch: f }),
    card: (id: string, where: string, more: object = {}) => {
      for (const d of ["open", "resolved", "withdrawn"]) if (d !== where && existsSync(join(w, d, id + ".json"))) unlinkSync(join(w, d, id + ".json"));
      put(join(w, where, id + ".json"), { ...card(id), ...(where === "resolved" && { resolved_at: iso(90) }), ...(where === "withdrawn" && { withdrawn_at: iso(90) }), ...more });
    },
    topic: (id: string, more: object = {}) => put(join(w, "topics", id + ".json"), { id, created: iso(0), title: "Lake", title_by: "auto", sessions: [{ ...asker(), joined: iso(0) }], ...more }),
    lines: (...l: object[]) => put(join(f, "conversation.jsonl"), l.map(x => JSON.stringify(x) + "\n").join("")),
    file: (name: string, v: unknown) => put(join(f, name), v),
  };
}
const asker = (session = "s1") => ({ pane: 3, headless: null, provider: "claude", session, workspace: null, cwd: "/nowhere/lake", title: "Lake" });
const AB = [{ label: "A", line: "blue" }, { label: "B", line: "green" }], CD = [{ label: "C", line: "red" }, { label: "D", line: "grey" }];
const card = (id: string) => ({ id, topic: "t1", created: iso(1), origin: "agent", party: "thread", from: asker(), kind: "look", priority: "normal", question: "Which colour?", options: AB, pick: { label: "A", why: "calm" }, blocks: "", pictures: ["/p/1.png"], ships_unless: false, messages: [] as object[], turn: "owner" });
const agent = (min: number, text: string, more: object = {}) => ({ at: iso(min), from: "agent", text, ...more });
const owner = (min: number, text: string, more: object = {}) => ({ at: iso(min), from: "owner", text, reached: true, ...more });
const note = (min: number, text: string) => ({ at: iso(min), from: "note", text });

test("a card with several rounds becomes questions that follow each other, and news", () => {
  const s = setup();
  s.topic("t1");
  s.card("c1", "open", { messages: [
    agent(2, "Other ones", { options: CD, pick: { label: "D", why: "x" }, pictures: ["/p/2.png"] }), owner(3, "D: grey — but darker"),
    agent(4, "Done."), owner(5, "Thanks"), agent(6, "Shall I ship it?")] });
  s.run();
  const q = s.store.question("c1")!, q2 = s.store.question("c1.2")!;
  expect(q.asked).toMatchObject({ rev: 2, text: "Which colour?", options: CD, pictures: ["/p/2.png"] });
  expect(q.settled).toMatchObject({ how: "answered", rev: 2, option: "D", words: "but darker", at: T0 + 3 * 60_000 });
  expect(q2).toMatchObject({ follows: "c1", topic: "t1", agent: "claude:s1", settled: null, asked: { text: "Shall I ship it?", options: [] } });
  expect(s.store.open().map(x => x.id)).toEqual(["c1.2"]);
  expect(s.store.chat("t1").map(m => [m.id, m.who, m.kind, m.card])).toEqual([["c1", "agent", "asked", "c1"], ["c1#1", "agent", "said", "c1"], ["c1#2", "you", "settled", "c1"],
    ["c1#3", "agent", "report", "c1"], ["c1#4", "you", "said", "c1"], ["c1.2", "agent", "asked", "c1.2"]]);
});

test("reports, closed and withdrawn cards, shipped picks, and cards of the user's own", () => {
  const s = setup();
  s.topic("t1");
  s.card("r1", "open", { kind: "report", question: "It works. Or does it?", options: [], messages: [agent(2, "Really?")] });
  s.card("r2", "resolved", { kind: "report", question: "Built", options: [], messages: [note(2, "closed by you; nothing was sent")], offer: { title: "Next", started: { at: iso(5), title: "Next" } } });
  s.card("c1", "resolved", { messages: [note(2, "dismissed by you without answering")] });
  s.card("c2", "withdrawn");
  s.card("c3", "open", { ships_unless: true });
  s.card("o1", "open", { origin: "owner", kind: null, question: "Do it", options: [], messages: [owner(2, "now"), agent(3, "How?")] });
  s.card("h1", "resolved", { origin: "owner", party: "dispatcher", topic: undefined, from: null, kind: null, question: "Who does this?", options: [], messages: [{ at: iso(2), from: "dispatcher", text: "Nobody" }, { at: iso(2), from: "dispatcher", text: "", proposals: [] }] });
  const n = s.run();
  expect(s.store.open().map(q => [q.id, q.follows])).toEqual([["o1.2", ""]]);
  expect([s.store.question("c1")!.settled!.how, s.store.question("c2")!.settled!.how]).toEqual(["closed", "withdrawn"]);
  expect(["r1", "r1#1", "r2", "c3"].map(id => s.store.message(id)!.kind)).toEqual(["report", "report", "report", "report"]);
  expect(s.store.message("r2")!.data).toMatchObject({ offer: { title: "Next" }, taken: { title: "Next" } });
  // The one on a card that is still open was not told yet.
  expect(s.store.kept<any>("told", {})).toMatchObject({ seq: s.store.after(0).at(-1)!.seq, owed: s.store.reports(0).map(m => m.id).filter(id => id !== "r2") });
  expect(s.store.message("h1")).toMatchObject({ who: "you", chat: "", about: [] });
  expect(n.skipped["proposals of the old helper, which have no words"]).toBe(1);
});

test("a second run changes nothing, and a later one adds only what is new", () => {
  const s = setup();
  s.topic("t1", { notes: [{ id: 1, text: "Keep it", by: "owner", at: iso(1) }] });
  s.card("c1", "open");
  s.card("c2", "open", { created: iso(2) });
  s.file("topics.json", { "topic:t1": { goal: "A lake", status: "Digging", next: "Water", done: false, at: T0, statusAt: T0 } });
  s.file("memory.json", [{ at: T0, text: "Be brief" }]);
  s.file("later.json", ["c1"]);
  s.lines({ id: "y1", at: T0, who: "you", text: "Hello" }, { id: "a1", at: T0 + 1, who: "act", state: "asking", line: "Told Lake", detail: "", topic: "topic:t1" });
  expect(s.run().added).toMatchObject({ topics: 1, agents: 1, questions: 2, wishes: 1 });
  expect(s.store.kept("later", [])).toEqual(["c1"] as never);
  const once = s.dump();
  expect(Object.values(s.run().added)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  expect(s.dump()).toEqual(once);

  // Both sides went on.
  s.store.answer("c1", { option: "A" });
  s.store.setTopic("t1", "you", { goal: "A pond" });
  s.store.keep("later", []);
  s.card("c1", "resolved", { messages: [owner(500, "B: green")] });
  s.card("c2", "open", { messages: [owner(9, "A: blue"), agent(10, "Now what?")] });
  s.file("topics.json", { "topic:t1": { goal: "A sea", status: "Filling", next: "Water", done: false, at: T0 + 9, statusAt: T0 + 9 } });
  s.lines({ id: "y1", at: T0, who: "you", text: "Hello" }, { id: "a1", at: T0 + 5, who: "act", state: "done", line: "Told Lake", detail: "", topic: "topic:t1" });
  s.run();
  expect(s.store.question("c1")!.settled).toMatchObject({ option: "A" });
  expect(s.store.topic("t1")).toMatchObject({ goal: "A pond", status: "Filling" });
  expect(s.store.open().map(q => q.id)).toEqual(["c2.2"]);
  expect(s.store.message("a1")).toMatchObject({ at: T0 + 5, data: { state: "done", topic: "t1" } });
  expect(s.store.kept("later", [])).toEqual([]);
  const after = s.dump();
  s.run();
  expect(s.dump()).toEqual(after);
});

test("an answer told twice is one message, in the chat it was given in", () => {
  const s = setup();
  s.topic("t1");
  s.card("c1", "resolved", { messages: [owner(5, "A: blue")] });
  s.card("c2", "resolved", { messages: [owner(6, "B: green")] });
  s.lines({ id: "x1", at: T0 + 5 * 60_000 + 900, who: "settled", topic: "topic:t1", question: "Which colour?", answer: "A: blue" },
    { id: "x2", at: T0 + 6 * 60_000 + 900, who: "settled", in: "topic:t1", topic: "topic:t1", question: "Which colour?", answer: "B: green" },
    { id: "x3", at: T0 + 60 * 60_000, who: "settled", topic: "topic:t1", question: "Asked in its session?", answer: "Yes" });
  s.run();
  expect(s.store.chat("t1").filter(m => m.kind === "settled").map(m => [m.id, m.chat, m.text, m.data.option])).toEqual([["c1#1", "", "", "A"], ["c2#1", "t1", "", "B"], ["x3", "", "Yes", ""]]);
});

test("a session without a topic file gets one topic, also when it files something later", () => {
  const s = setup();
  s.lines({ id: "y1", at: T0, who: "you", in: "topic:~claude:s1", text: "Hello" });
  s.run();
  const own = s.store.agent("claude:s1")!.topic;
  expect(s.store.message("y1")!.chat).toBe(own);
  s.topic("t1", { title: "Lake" });
  s.card("c1", "open");
  s.run();
  expect(s.store.topics().map(t => [t.id, t.title])).toEqual([[own, "Lake"]]);
  expect(s.store.question("c1")!.topic).toBe(own);
});

test("broken files are counted and left out", () => {
  const s = setup();
  s.topic("t1");
  s.card("c1", "open");
  writeFileSync(join(s.w, "open", "c2.json"), '{"id":"c2","ques');
  writeFileSync(join(s.w, "topics", "t2.json"), "[]");
  writeFileSync(join(s.f, "topics.json"), "{");
  writeFileSync(join(s.f, "conversation.jsonl"), '{"id":"y1","at":1766224800000,"who":"you","text":"Hi","new":1}\n{"id":"y2","at"');
  const n = s.run();
  expect(n.skipped).toEqual({ "broken cards": 1, "broken topics": 1, "broken lines": 1, "broken files": 1 });
  expect(n.added).toMatchObject({ topics: 1, questions: 1, messages: 2 });
});

test("a project is the repository, for a worktree the main one", () => {
  const { root } = setup(), repo = join(root, "lake"), tree = join(root, "lake-tree"), plain = join(root, "plain");
  for (const d of [join(repo, ".git/worktrees/lake-tree"), join(repo, "src/deep"), join(tree, "src"), plain]) mkdirSync(d, { recursive: true });
  writeFileSync(join(tree, ".git"), `gitdir: ${repo}/.git/worktrees/lake-tree\n`);
  writeFileSync(join(repo, ".git/worktrees/lake-tree/commondir"), "../..\n");
  for (const d of [repo, join(repo, "src/deep"), tree, join(tree, "src"), join(repo, "gone")]) expect(projectOf(d)).toEqual({ name: "lake", folder: repo });
  expect(projectOf(plain)).toEqual({ name: "plain", folder: plain, plain: true });
  for (const d of [process.env.HOME!, "/", "", join(root, "gone")]) expect(projectOf(d)).toBeNull();
});

test("the bridge brings in what is filed, said and taken back while it runs", async () => {
  const s = setup(), end = new AbortController(), log: string[] = [];
  ended.unshift(() => end.abort());
  const until = async (ok: () => unknown) => { for (let i = 0; i < 60 && !ok(); i++) await Bun.sleep(50); expect(ok()).toBeTruthy(); };
  s.store.makeTopic({ id: "mine", title: "Mine" });
  s.store.seen({ provider: "claude", session: "s1", topic: "mine" });
  s.topic("t1");
  s.card("c1", "open");
  s.card("c2", "open");
  let told = 0;
  ended.unshift(s.store.watch(() => told++, 60_000));
  whistle(s.w).start({ store: s.store, live: () => [], news() {}, over() {}, log: l => log.push(l), signal: end.signal });
  await until(() => s.store.question("c2"));
  // The agent was on a topic here already, and what it files goes there.
  expect(s.store.question("c1")!.topic).toBe("mine");
  expect(s.store.agent("claude:s1")!.tools).toBe("whistle");
  expect(told).toBeGreaterThan(0);

  s.store.answer("c1", { words: "neither" });
  s.card("c1", "open", { messages: [agent(2000, "Why not?")] });
  s.card("c2", "withdrawn");
  await until(() => s.store.message("c1#1") && s.store.question("c2")!.settled);
  expect(s.store.message("c1#1")!.kind).toBe("report");
  expect(s.store.question("c1")!.settled).toMatchObject({ words: "neither" });
  expect(s.store.question("c2")!.settled!.how).toBe("withdrawn");
  s.card("c1", "open", { messages: [agent(2000, "Why not?"), agent(2001, "Then these", { options: CD })] });
  await until(() => s.store.question("c1.2"));
  expect(s.store.open().map(q => [q.id, q.follows, q.topic])).toEqual([["c1.2", "c1", "mine"]]);
  expect(log.join()).not.toMatch(/neither|colour|Then/);
});
