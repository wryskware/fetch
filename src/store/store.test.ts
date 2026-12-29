// The store without its questions (see questions.test.ts): one file for several programs, the log, titles, sessions and tasks.
// From docs/REBUILD.md, "What it keeps" and "What is happening", and the comments in types.ts.
import { readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { cleanUp, DAY, dump, open, program, random, tempFile } from "../testing/store";
import { Store } from "./store";
import type { Done } from "./types";

afterEach(cleanUp);
const good = <T>(d: Done<T>): T => { if (!d.ok) throw Error(`refused: ${d.why}`); return d as T; };
const ids = (rows: { id: string }[]) => rows.map(r => r.id);
const soon = <T>(p: Promise<T>, what: string) => { let t: Timer; return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(Error(`${what}: not within 5 s`)), 5000); })]).finally(() => clearTimeout(t)); };

// ---- one file, several programs ----

test("a refused action changes nothing at all", () => {
  const path = tempFile(), { store } = open(path);
  const t = store.makeTopic({ title: "Lake" }).id, a = store.seen({ provider: "claude", session: "a", topic: t }).id, b = store.seen({ provider: "claude", session: "b", topic: t }).id;
  const ask = () => good(store.ask(a, { kind: "look", text: "Blue?", options: [{ label: "A", line: "blue" }] })).id;
  const q = ask(), settled = ask(), said = store.say({ who: "you", kind: "said", text: "hello" }).id, note = good(store.note(a, "mind the gap")).id;
  good(store.closeQuestion(settled));
  const before = dump(path), refused: Record<string, () => Done<any>> = {
    "asking without words": () => store.ask(a, { kind: "look", text: " \n" }),
    "asking as nobody": () => store.ask("claude:nobody", { kind: "look", text: "Blue?" }),
    "following a question there never was": () => store.ask(a, { kind: "look", text: "Blue?", follows: "20200101-aaaaa" }),
    "an empty answer": () => store.answer(q, { words: "  " }),
    "a choice there never was": () => store.answer(q, { option: "Z", words: "this one" }),
    "answering what is settled": () => store.answer(settled, { words: "yes" }),
    "replying on no card": () => store.reply("20200101-aaaaa", a, { text: "hm" }),
    "filing under one topic that is there and one that is not": () => store.file(said, [t, "20200101-aaaaa"]),
    "filing no message": () => store.file("20200101-aaaaa", [t]),
    "amending what was said": () => store.amend(said, { state: "done" }, [t]),
    "moving to no topic": () => store.move(a, "20200101-aaaaa"),
    "taking back another's note": () => store.unnote(b, note),
    "a task on no topic": () => store.setTask({ source: "labd", ref: "1" }, { title: "Train", topic: "20200101-aaaaa" }),
    "changing no task": () => store.setTask({ id: "20200101-aaaaa" }, { title: "Train" }),
    "naming no topic": () => store.setTopic("20200101-aaaaa", "you", { title: "Sea" }),
  };
  for (const [what, act] of Object.entries(refused)) {
    expect(act().ok, what).toBe(false);
    expect(dump(path), what).toBe(before);
  }
});

test("a watcher is called once a change is there for everybody, for its own and for another program's, and not otherwise", async () => {
  const path = tempFile(), { store } = open(path), { store: other } = open(path);
  let calls = 0, seen: number[] = [], wake = () => {};
  const stop = store.watch(() => { calls++; seen.push(other.topics().length); wake(); }, 5);
  try {
    await Bun.sleep(40);
    expect(calls).toBe(0);
    store.makeTopic({ title: "Mine" });
    await Promise.resolve();
    expect(seen.at(-1)).toBe(1); // read over the other connection, so it was written by then
    const called = new Promise<void>(yes => { wake = yes; });
    other.makeTopic({ title: "Theirs" });
    await soon(called, "a call for the other's change");
    expect(store.topics().map(t => t.title).sort()).toEqual(["Mine", "Theirs"]);
  } finally { stop(); }
  const at = calls;
  other.makeTopic({ title: "Later" }); store.makeTopic({ title: "Later still" });
  await Bun.sleep(40);
  expect(calls).toBe(at);
});

test("a question filed by another program is seen here at once, and a watcher hears of it", async () => {
  const path = tempFile(), { store } = open(path);
  const agent = store.seen({ provider: "claude", session: "a", name: "Ada" }).id;
  const p = await program(path, `const r = new Store(path, clock).ask(${JSON.stringify(agent)}, { kind: "look", text: "Blue?" }); return r.id;`);
  let stop = () => {};
  const heard = new Promise<void>(yes => { stop = store.watch(yes, 5); });
  try { const id = await p.go(); await soon(heard, "a call for the other program's question"); expect(ids(store.open())).toEqual([id]); } finally { stop(); }
}, 15_000);

test("programs that write at the same time lose nothing, and each one's lines keep their order", async () => {
  const path = tempFile(), { store } = open(path), LINES = 300;
  const all = await Promise.all(["x", "y", "z"].map(n => program(path, `const s = new Store(path, clock); for (let i = 0; i < ${LINES}; i++) s.say({ id: "${n}" + i, who: "agent", kind: "note", text: "line " + i });`)));
  await Promise.all(all.map(p => p.go()));
  const lines = ids(store.after(0));
  expect(lines).toHaveLength(3 * LINES);
  for (const n of ["x", "y", "z"]) expect(lines.filter(id => id[0] === n)).toEqual(Array.from({ length: LINES }, (_, i) => n + i));
}, 15_000);

test("programs that open a new file at the same moment can all use it", async () => {
  const path = tempFile(), FILES = 12, NAMES = ["x", "y", "z"];
  // Before each file they wait for one another (until `program` kills them), so that they do meet.
  const all = await Promise.all(NAMES.map(n => program(path, `const { existsSync, writeFileSync } = await import("node:fs"), failed = [];
    for (let f = 0; f < ${FILES}; f++) {
      writeFileSync(path + f + ".${n}", ""); while (!${JSON.stringify(NAMES)}.every(n => existsSync(path + f + "." + n)));
      try { const s = new Store(path + f, clock); s.say({ id: "${n}", who: "agent", kind: "note", text: "here" }); s.close(); } catch (e) { failed.push("file " + f + ", ${n}: " + e.message); }
    }
    return failed;`)));
  expect((await Promise.all(all.map(p => p.go()))).flat()).toEqual([]);
  for (let f = 0; f < FILES; f++) expect(ids(open(path + f).store.after(0)).sort()).toEqual(NAMES);
}, 15_000);

test("of two answers to one question exactly one wins, and only that one is sent", async () => {
  const path = tempFile(), { store, clock } = open(path), agent = store.seen({ provider: "claude", session: "a", name: "Ada" }).id;
  const questions = Array.from({ length: 150 }, () => { clock.now += DAY; return good(store.ask(agent, { kind: "look", text: "Blue?" })).id; });
  const answerer = (name: string) => program(path, `const s = new Store(path, clock); return ${JSON.stringify(questions)}.filter(q => s.answer(q, { words: "${name}" }).ok);`);
  const both = await Promise.all([answerer("left"), answerer("right")]);
  const [left, right] = await Promise.all(both.map(p => p.go())) as [string[], string[]];
  expect([...left, ...right].sort()).toEqual([...questions].sort());
  const winner = (q: string) => (left.includes(q) ? "left" : "right");
  expect(questions.map(q => store.question(q)!.settled!.words)).toEqual(questions.map(winner));
  expect(store.waiting().map(d => `${d.card} ${d.text}`).sort()).toEqual(questions.map(q => `${q} ${winner(q)}`).sort());
}, 15_000);

test("nobody but its owner can read the file, or the files SQLite keeps beside it", () => {
  const path = tempFile(), mask = process.umask(0o022);
  try {
    open(path).store.say({ who: "you", kind: "said", text: "a secret" });
    const files = readdirSync(dirname(path));
    expect(files).toContain("fetch.db");
    expect(files.filter(f => statSync(join(dirname(path), f)).mode & 0o077)).toEqual([]);
  } finally { process.umask(mask); }
});

test("a file outlives the program; one from a newer version is refused in plain words and left as it is", () => {
  const path = tempFile(), first = new Store(path);
  first.say({ id: "kept", who: "you", kind: "said", text: "still here" });
  first.close();
  const second = new Store(path);
  expect(second.message("kept")?.text).toBe("still here");
  second.close();
  const file = new Database(path), { user_version: version } = file.query("pragma user_version").get() as { user_version: number };
  file.exec(`pragma user_version = ${version + 1}`);
  file.close();
  const before = dump(path);
  let why = "";
  try { new Store(path).close(); } catch (e) { why = (e as Error).message; }
  expect(why).toMatch(/newer/i);
  expect(why).not.toMatch(/sqlite|pragma|user_version/i);
  expect(dump(path)).toBe(before);
});

test("a file from the version before keeps its deliveries, which were all the user's words", () => {
  const path = tempFile(), old = new Store(path), topic = old.makeTopic({ title: "Lake" }).id, agent = old.seen({ provider: "claude", session: "a", topic }).id;
  const sent = old.send({ topic, agent, text: "Take B.", wants: true }), waits = old.send({ topic, agent, text: "And dig." });
  old.mark(sent, "sent");
  old.close();
  // As version 2 was: without the column that says whose words they are.
  const file = new Database(path);
  file.exec("drop index point_topic; drop table point; alter table topic drop column kind; alter table question drop column held; alter table question drop column note; alter table question drop column rests; alter table launch drop column pid; alter table launch drop column what; alter table launch drop column card; alter table launch drop column told; alter table launch drop column path; alter table agent drop column subject; alter table agent drop column began; alter table agent drop column over; alter table launch drop column subject; alter table launch drop column began; alter table delivery drop column sender; alter table delivery drop column auto; pragma user_version = 2");
  file.close();
  for (let i = 0; i < 2; i++) {
    const store = new Store(path);
    try {
      expect(store.delivery(sent)).toMatchObject({ text: "Take B.", wants: true, auto: false, state: "sent", agent });
      expect(store.waiting().map(d => [d.id, d.text, d.auto])).toEqual([[waits, "And dig.", false]]);
      expect(store.lastTo(agent)?.id).toBe(sent);
    } finally { store.close(); }
  }
});

test("a file of version 3 opens with all it had: every agent has the whole of its topic, and a tab opened just before still finds its own", () => {
  const path = tempFile(), old = new Store(path, () => 1_000_000), topic = old.makeTopic({ title: "Lake", goal: "It holds water." }).id, agent = old.seen({ provider: "claude", session: "a", topic, name: "Ada" }).id;
  const card = good(old.ask(agent, { kind: "chore", text: "Dig?" })).id, task = good(old.setTask({ source: "agent" }, { title: "Shore", topic, agent })).id;
  const user = old.send({ topic, agent, text: "Take B." }), news = old.send({ topic, agent, text: "It ended.", auto: true });
  old.launched(7, topic);
  old.close();
  const file = new Database(path);
  for (const [table, columns] of [["agent", ["subject", "began", "over"]], ["launch", ["subject", "began", "pid", "what", "card", "told", "path"]], ["delivery", ["sender"]]] as const) for (const c of columns) file.exec(`alter table ${table} drop column ${c}`);
  file.exec("drop index point_topic; drop table point; alter table topic drop column kind; alter table question drop column held; alter table question drop column note; alter table question drop column rests; pragma user_version = 3");
  file.close();
  const store = new Store(path, () => 1_001_000);
  try {
    expect(store.topic(topic)).toMatchObject({ title: "Lake", goal: "It holds water." });
    expect(store.agent(agent)).toMatchObject({ topic, name: "Ada", subject: "", began: "", over: 0 });
    expect([store.question(card)?.asked.text, store.task(task)?.title]).toEqual(["Dig?", "Shore"]);
    expect([user, news].map(id => store.delivery(id))).toMatchObject([{ text: "Take B.", auto: false, sender: "", state: "waiting" }, { text: "It ended.", auto: true, sender: "" }]);
    expect(store.seen({ provider: "claude", session: "new", pane: 7 })).toMatchObject({ topic, subject: "" });
  } finally { store.close(); }
});

test("in a file of version 7 an open chore with the choices of the question it follows loses them and the recommendation, in a form of its own; all else stays, and opening again changes nothing", () => {
  const path = tempFile(), clock = { now: Date.UTC(2030, 0, 1) }, old = new Store(path, () => clock.now), topic = old.makeTopic({ title: "Lake" }).id, agent = old.seen({ provider: "claude", session: "a", topic }).id;
  const set = (...labels: string[]) => labels.map(label => ({ label, line: `the ${label}` })), AB = set("A", "B"), CD = set("C", "D"), A = { label: "A", why: "nearer" }, B = { label: "B", why: "drier" };
  // What an earlier Fetch wrote when it took choices over is what is written when they are given.
  const ask = (kind: "look" | "direction" | "approval" | "chore", follows = "", options = AB, more: object = { pick: A }) => { clock.now += DAY; return good(old.ask(agent, { kind, text: `${kind} ${clock.now}?`, options, follows, ...more })).id; };
  const over = (id: string, a: Parameters<Store["answer"]>[1] = { words: "why not both?" }) => { good(old.answer(id, a)); return id; };
  const revised = (id: string, p: Parameters<Store["revise"]>[2]) => { good(old.revise(id, agent, p)); return id; };
  const first = over(ask("direction")), turned = over(revised(ask("look"), { options: CD, pick: { label: "D", why: "deep" } })), report = good(old.report(agent, { text: "It is full." })).id, bare = over(ask("look", "", [], {}));
  const link = over(ask("chore", first)), link2 = over(ask("chore", link), { option: "A" });
  const taken = {
    "after a direction": ask("chore", first, AB, { pick: A, pictures: ["/p/sluice.png"], files: ["/p/plan.txt"], blocks: "the digging", urgent: true }),
    "without a recommendation": ask("chore", first, AB, {}),
    "with a recommendation of its own": ask("chore", first, AB, { pick: B }),
    "second in a chain of chores": ask("chore", link),
    "third in a chain of chores": ask("chore", link2),
    "reworded since": revised(revised(ask("chore", first), { text: "Open it now." }), { text: "Open it, slowly.", pictures: ["/p/slow.png"] }),
    "with the newest choices of one that was changed": ask("chore", turned, CD, {}),
  };
  const stays = {
    "with choices of its own": ask("chore", first, CD, {}), "with one more choice": ask("chore", first, set("A", "B", "C")), "with fewer": ask("chore", first, set("A")), "in another order": ask("chore", first, set("B", "A")),
    "with the same labels for something else": ask("chore", first, [{ label: "A", line: "slowly" }, { label: "B", line: "at once" }]), "given choices of its own since": revised(ask("chore", first), { options: CD, pick: { label: "C", why: "dry" } }),
    "with choices that the one before had given up": ask("chore", turned), "without choices": ask("chore", first, [], {}), "without choices, like the one before": ask("chore", bare, [], {}), "following nothing": ask("chore"), "following a report": ask("chore", report),
    "a direction": ask("direction", first), "a look": ask("look", first), "an approval": ask("approval", first),
    "answered by a choice": over(ask("chore", first), { option: "B" }), "answered in words": over(ask("chore", first)), "closed": ask("chore", first), "taken back": ask("chore", first), first, turned, bare, link, link2,
  };
  good(old.closeQuestion(stays.closed));
  good(old.withdraw(stays["taken back"], agent));
  const read = (s: Store, of: Record<string, string>) => Object.fromEntries(Object.entries(of).map(([name, id]) => [name, s.question(id)!])), [losing, staying] = [read(old, taken), read(old, stays)];
  old.close();
  const file = new Database(path);
  file.exec("pragma user_version = 7");
  file.close();
  const others = () => JSON.stringify((JSON.parse(dump(path)) as [string, unknown][]).filter(([table]) => table !== "question" && table !== "asked")), rest = others();
  let once = "";
  for (let i = 0; i < 2; i++) {
    const store = new Store(path);
    try {
      expect(read(store, stays)).toEqual(staying);
      expect(read(store, taken)).toEqual(Object.fromEntries(Object.entries(losing).map(([name, q]) => [name, { ...q, asked: { ...q.asked, rev: q.asked.rev + 1, at: expect.any(Number), options: [], pick: null } }])));
      expect(others()).toBe(rest);
      expect(dump(path)).toBe(once ||= dump(path));
    } finally { store.close(); }
  }
  // They go on like any other: they can be changed, and settled.
  const store = new Store(path);
  try {
    const { "reworded since": id } = taken, { rev } = store.question(id)!.asked;
    expect(good(store.revise(id, agent, { text: "Open it." })).rev).toBe(rev + 1);
    good(store.answer(id, { words: "Done" }));
    expect(store.waiting().map(d => [d.card, d.text])).toContainEqual([id, "Done"]);
  } finally { store.close(); }
});

// ---- the log ----

test("the main chat has what was said there, a topic's chat everything about the topic", () => {
  const { store } = open(), t = store.makeTopic({ title: "Lake" }).id, a = store.seen({ provider: "claude", session: "a", topic: t }).id;
  const main = store.say({ who: "you", kind: "said", text: "morning" }).id, reply = store.say({ who: "fetch", kind: "said", text: "morning!", to: main }).id;
  const there = store.say({ who: "you", kind: "said", text: "how deep is it?", chat: t }).id, act = store.say({ who: "fetch", kind: "act", text: "Told Ada", about: [t] }).id;
  const news = good(store.report(a, { text: "It is deep" })).id, note = good(store.note(a, "bring a rope")).id;
  expect(ids(store.chat(""))).toEqual([main, reply, act]);
  expect(ids(store.chat("", { news: true }))).toEqual([main, reply, act, news]);
  expect(ids(store.chat(t))).toEqual([there, act, news, note]);
});

test("filing a message under topics shows it there, once, and leaves it where it was said", () => {
  const { store } = open(), [t, u] = ["Lake", "Site"].map(title => store.makeTopic({ title }).id) as [string, string];
  const m = store.say({ who: "you", kind: "said", text: "make it deeper" });
  good(store.file(m.id, [t]));
  good(store.file(m.id, [t, u]));
  for (const chat of ["", t, u]) expect(ids(store.chat(chat))).toEqual([m.id]);
  expect({ ...store.message(m.id)!, about: [] }).toEqual({ ...m, about: [] });
  expect(store.message(m.id)!.about.sort()).toEqual([t, u].sort());
});

test("paging back through a chat meets every line once, in order, also when several are of one moment", () => {
  for (let seed = 1; seed <= 8; seed++) {
    const { store } = open(), r = random(seed), t = store.makeTopic({ title: "Lake" }).id;
    const said = Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, at: 1000 + r.below(12), chat: r.chance(0.6) ? t : "" }));
    for (const m of said) store.say({ ...m, who: "you", kind: "said", text: m.id });
    for (const chat of ["", t]) for (const n of [1, 3, 7]) {
      const expected = ids(said.filter(m => m.chat === chat).sort((a, b) => a.at - b.at)), met: string[] = []; // the sort keeps the order they were said in
      for (let before: number | undefined; met.length < expected.length;) {
        const page = store.chat(chat, { n, before });
        expect(page.length, `seed ${seed}, pages of ${n}: a page before ${before}`).toBeGreaterThanOrEqual(Math.min(n, expected.length - met.length));
        met.unshift(...ids(page));
        before = page[0]!.at;
      }
      expect(met, `seed ${seed}, pages of ${n}`).toEqual(expected);
    }
  }
});

test("search finds a line by all its words, by their beginnings, with or without accents", () => {
  const { store } = open(), t = store.makeTopic({ title: "Lake" }).id;
  store.say({ id: "cafe", who: "you", kind: "said", text: "The café needs a résumé of the migration", chat: t });
  store.say({ id: "plain", who: "you", kind: "said", text: "the cafe is closed" });
  const found = (words: string, topic?: string) => ids(store.search(words, topic)).sort();
  expect(found("cafe")).toEqual(["cafe", "plain"]);
  expect(found("CAFÉ")).toEqual(["cafe", "plain"]);
  expect(found("migr cafe")).toEqual(["cafe"]);
  expect(found("closed migration")).toEqual([]);
  expect(found("cafe", t)).toEqual(["cafe"]);
});

test("search finds an accented word also when the accents came as marks of their own", () => {
  const { store } = open();
  store.say({ id: "m", who: "you", kind: "said", text: "a résumé" });
  expect(ids(store.search("résumé".normalize("NFD")))).toEqual(["m"]);
});

test("search takes anything that can be typed", () => {
  const { store } = open();
  store.say({ id: "m", who: "you", kind: "said", text: "it's 50% of C:/lake and \"deep\", or not" });
  for (const odd of ["", "  ", "???", "\"", "*", "'\"*()^-+:{}", "\0"]) expect(store.search(odd), JSON.stringify(odd)).toEqual([]);
  for (const odd of ["\"deep", "deep*", "*deep", "it's", "C:/lake", "50%", "(lake", "deep -", "lake OR", "NOT", "text: deep".slice(5), "or not"]) expect(ids(store.search(odd)), odd).toEqual(["m"]);
  expect(store.search("lake NEAR deep")).toEqual([]); // a word like any other, and it isn't there
  expect(store.search("deep ".repeat(2000)).length).toBeLessThanOrEqual(1);
});

test("only what became of an act is ever changed in the log", () => {
  const { store } = open(), t = store.makeTopic({ title: "Lake" }).id;
  const act = store.say({ who: "fetch", kind: "act", text: "Telling Ada", data: { state: "waiting" } });
  good(store.amend(act.id, { state: "done" }, [t]));
  expect(store.message(act.id)).toEqual({ ...act, data: { state: "done" }, about: [t] });
  for (const kind of ["said", "report", "asked", "settled", "brief", "note"] as const) {
    const m = store.say({ who: "fetch", kind, text: "words", data: { state: "waiting" } });
    expect(store.amend(m.id, { state: "done" }, [t]).ok, kind).toBe(false);
    expect(store.message(m.id)).toEqual(m);
  }
});

// ---- titles, and which topic a session is on ----

test("an agent's title gives way to the assistant's, and that to the user's, never the other way", () => {
  const { store } = open(), t = store.makeTopic({ title: "first", titledBy: "agent" }).id;
  const after = (by: "agent" | "fetch" | "you", title: string) => { store.setTopic(t, by, { title }); return store.topic(t)!.title; };
  expect([after("agent", "a2"), after("fetch", "f1"), after("agent", "a3"), after("fetch", "f2"), after("you", "y1"), after("fetch", "f3"), after("agent", "a4"), after("you", "y2")])
    .toEqual(["a2", "f1", "f1", "f2", "y1", "y1", "y1", "y2"]);
});

test("a topic named after its agent follows that agent's new name until somebody else names it", () => {
  const { store } = open(), seen = (session: string, name: string, topic?: string) => store.seen({ provider: "claude", session, name, topic });
  const t = seen("a", "Lake work").topic, title = () => store.topic(t)!.title;
  expect(title()).toBe("Lake work");
  seen("a", "Lake survey");
  expect(title()).toBe("Lake survey");
  seen("b", "Helper", t); seen("b", "Helper two"); // another one on the topic did not give it its name
  expect(title()).toBe("Lake survey");
  store.setTopic(t, "fetch", { title: "The lake" });
  seen("a", "Lake survey 2");
  expect(title()).toBe("The lake");
});

test("a topic whose agent had no name yet takes the name it gets", () => {
  const { store } = open(), t = store.seen({ provider: "claude", session: "a" }).topic;
  store.seen({ provider: "claude", session: "a", name: "Lake work" });
  expect(store.topic(t)!.title).toBe("Lake work");
});

test("the first new session in a pane opened for a topic joins it: once, soon, and never one that was already somewhere", () => {
  const { store, clock } = open(), t = store.makeTopic({ title: "Lake" }).id;
  const topicOf = (session: string, pane: number | null) => store.seen({ provider: "claude", session, pane }).topic;
  const old = topicOf("old", null);
  store.launched(5, t);
  clock.now += 5000;
  expect(topicOf("old", 5)).toBe(old);
  expect(topicOf("elsewhere", 6)).not.toBe(t);
  expect(topicOf("new", 5)).toBe(t);
  expect(topicOf("next", 5)).not.toBe(t);
  expect(topicOf("new", 7)).toBe(t); // it stays, wherever it is seen after that
  store.launched(5, t);
  clock.now += DAY;
  expect(topicOf("much later", 5)).not.toBe(t);
});

test("a question stays in the topic it was asked in when its agent goes to another", () => {
  const { store } = open(), t = store.makeTopic({ title: "Lake" }).id, u = store.makeTopic({ title: "Site" }).id, a = store.seen({ provider: "claude", session: "a", topic: t }).id;
  const q = good(store.ask(a, { kind: "look", text: "Blue?" })).id;
  good(store.move(a, u));
  expect(store.question(q)!.topic).toBe(t);
  good(store.answer(q, { words: "yes" }));
  expect(store.waiting()[0]).toMatchObject({ agent: a, topic: t });
  expect(ids(store.chat(u))).toEqual([]);
});

test("what has arrived stays arrived", () => {
  const { store } = open(), t = store.makeTopic({ title: "Lake" }).id, d = store.send({ topic: t, text: "go" });
  store.mark(d, "sent");
  expect(store.delivery(d)!.state).toBe("sent");
  store.mark(d, "arrived"); store.mark(d, "failed", "no such pane"); store.mark(d, "waiting");
  expect(store.delivery(d)!.state).toBe("arrived");
  expect(store.waiting()).toEqual([]);
});

// ---- tasks ----

/** A job with two steps and a count, and `after`: whether it had moved a minute after `patch`. */
function job() {
  const { store, clock } = open(), key = { source: "labd", ref: "job-1" };
  const { id } = good(store.setTask(key, { title: "Train", steps: [{ text: "load", done: true }, { text: "fit", done: false }], now: "fitting", count: { done: 3, total: 10, unit: "epochs" }, time: { spent: 60, expected: 600 } }));
  const after = (patch: Parameters<Store["setTask"]>[1]) => { const was = store.task(id)!.moved; clock.now += 60_000; good(store.setTask(key, patch)); const { moved } = store.task(id)!; return moved === was ? false : moved === clock.now ? true : moved; };
  return { store, clock, key, id, after };
}

test("a task has moved when its work got further", () => {
  const { after } = job();
  expect(after({ count: { done: 4, total: 10, unit: "epochs" } })).toBe(true);
  expect(after({ steps: [{ text: "load", done: true }, { text: "fit", done: true }] })).toBe(true);
  expect(after({ now: "writing the weights" })).toBe(true);
});

test("a clock that runs, a wait, a new title or the same said again is no movement", () => {
  const { after } = job();
  expect(after({ time: { spent: 120, expected: 540 } })).toBe(false);
  expect(after({ waits: { on: "time", why: "the night" } })).toBe(false);
  expect(after({ title: "Train it" })).toBe(false);
  expect(after({ steps: [{ text: "load", done: true }, { text: "fit", done: false }], now: "fitting", count: { done: 3, total: 10, unit: "epochs" } })).toBe(false);
});

test("the same said again with its fields in another order is no movement", () => {
  const { after } = job();
  expect(after({ steps: [{ done: true, text: "load" }, { done: false, text: "fit" }] })).toBe(false);
  expect(after({ count: { unit: "epochs", total: 10, done: 3 } })).toBe(false);
});

test("more to do, or a step that turned out not to be done, is no movement", () => {
  const { after } = job();
  expect({ "a larger total": after({ count: { done: 3, total: 20, unit: "epochs" } }), "a step undone": after({ steps: [{ text: "load", done: false }, { text: "fit", done: false }] }) })
    .toEqual({ "a larger total": false, "a step undone": false });
});

test("a task waits since its reason began", () => {
  const { store, clock, key, id } = job(), start = clock.now;
  const since = (waits: Parameters<Store["setTask"]>[1]["waits"]) => { clock.now += 1000; good(store.setTask(key, { waits })); return (store.task(id)!.waits?.since ?? NaN) - start; };
  expect(since({ on: "you", why: "your go" })).toBe(1000);
  expect(since({ on: "you", why: "your go" })).toBe(1000);
  expect(since(undefined)).toBe(1000); // left out: as it was
  expect(since({ on: "you", why: "a password" })).toBe(4000);
  expect(since(null)).toBeNaN();
  expect(since({ on: "you", why: "a password" })).toBe(6000);
});

test("one name at one source is one task; the same name elsewhere, or no name, is another", () => {
  const { store, id, key } = job();
  expect(good(store.setTask(key, { now: "saving" })).id).toBe(id);
  const others = [{ source: "agent", ref: key.ref }, { source: "fetch" }, { source: "fetch" }].map(k => good(store.setTask(k, { title: "Other" })).id);
  expect(new Set([id, ...others]).size).toBe(4);
  expect(store.task(id)).toMatchObject({ title: "Train", now: "saving", count: { done: 3, total: 10, unit: "epochs" } }); // what is left out stays
  good(store.setTask(key, { count: null, time: null }));
  expect(store.task(id)).toMatchObject({ count: null, time: null });
});

test("an ended task keeps how and when it first ended, whatever its source says after that", () => {
  const { store, clock, key, id } = job();
  clock.now += 1000;
  const ended = clock.now;
  good(store.endTask(id, "failed"));
  clock.now += 1000;
  store.endTask(id, "done");
  store.setTask(key, { title: "Train", now: "fitting" });
  expect(store.task(id)).toMatchObject({ how: "failed", ended });
  expect(ids(store.tasks({ since: ended }))).toEqual([id]);
  expect(ids(store.tasks({ since: ended + 1 }))).toEqual([]);
});
