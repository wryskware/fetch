// What the page is given to read: which lines a chat has and how it is handed out in parts, the questions as they stand, and that no path of this
// computer is in any of it. Over the real store, with agents that are scripts.
import { afterEach, expect, test } from "bun:test";
import { gist } from "./page";
import { cleanUp, DAY, HOUR, MIN, rig } from "./testing/page-rig";
// @ts-expect-error the page's own script has no types
import { fold, idsOf } from "../web/fold.js";

afterEach(cleanUp);
type Rig = ReturnType<typeof rig>;
type Line = Record<string, any>;
const ok = <T extends { ok: boolean }>(r: T) => { if (!r.ok) throw Error(JSON.stringify(r)); return r as Extract<T, { ok: true }>; };
const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const ids = (entries: unknown[]) => (entries as Line[]).map(e => e.id as string);

// ---- a chat in parts ----

/** Every part of a chat, the newest first, found by following `floor`. */
function parts(r: Rig, chat: string) {
  const all = [r.page.lines(chat)];
  while (all.at(-1)!.floor !== 0) {
    if (all.length > 100) throw Error("following the floor does not come to an end");
    all.push(r.page.lines(chat, all.at(-1)!.floor));
  }
  return all;
}
/** Lines at these moments, said in the main chat (`own`), in the lake's (`lake`), or reported by the lake's agent (`news`). */
function written(moments: { own?: number[]; lake?: number[]; news?: number[] }) {
  const r = rig(), lake = r.topic("Lake survey");
  for (const at of moments.own ?? []) r.store.say({ who: "you", kind: "said", text: "words", at });
  for (const at of moments.lake ?? []) r.store.say({ who: "you", kind: "said", chat: lake.id, text: "words", at });
  for (const at of moments.news ?? []) ok(r.store.report(lake.agent, { text: "news" }, undefined, at));
  const every = r.store.after(0, 1e6);
  return { r, lake: lake.id, main: every.filter(m => m.chat === ""), topic: every };
}
/** Fails unless the parts together have these lines, each once, in order of time. */
function whole(got: ReturnType<typeof parts>, want: { id: string; at: number }[]) {
  const lines = got.toReversed().flatMap(p => p.entries as Line[]), has = ids(lines), known = new Set(ids(want));
  // By their moments, which say more than ids when it fails.
  expect({ lost: want.filter(m => !has.includes(m.id)).map(m => m.at), twice: lines.filter((l, i) => has.indexOf(l.id) !== i).map(l => l.at), foreign: has.filter(id => !known.has(id)) }).toEqual({ lost: [], twice: [], foreign: [] });
  expect(lines.map(l => l.at)).toEqual(want.map(m => m.at).sort((a, b) => a - b));
}

test("the main chat comes 40 of its own lines at a time, with what agents reported between them", () => {
  // A line at every even moment from 2 to 200 and news at every fourth odd one: the newest 40 lines begin at 122.
  const { r, main } = written({ own: span(1, 100).map(i => i * 2), news: span(1, 49).map(i => i * 4 + 1) }), got = parts(r, "");
  const own = got.map(p => (p.entries as Line[]).filter(l => l.who === "you").length);
  expect(own).toEqual([40, 40, 20]);
  expect(got.map(p => p.floor)).toEqual([122, 42, 0]);
  whole(got, main);
});

for (const [what, moments] of Object.entries({
  "two at the boundary": [...span(1, 20), 20, ...span(21, 59)], "all of them": span(1, 95).map(() => 7),
  "the oldest 50": [...span(1, 50).map(() => 7), ...span(8, 17)], "every seven": span(0, 199).map(i => 100 + Math.floor(i / 7)),
}))
  test(`lines of one moment are neither lost nor given twice between parts: ${what}`, () => {
    // News at each moment there are lines, too.
    const news = [...new Set(moments)], { r, lake, main, topic } = written({ own: moments, lake: moments, news });
    whole(parts(r, ""), main);
    whole(parts(r, lake), topic.filter(m => m.about.includes(lake)));
  });

test("floor 0 means that nothing is earlier, and only then", () => {
  for (const [n, floor] of [[0, 0], [1, 0], [40, 0], [41, 2]] as const) {
    const { r, lake } = written({ own: span(1, n), lake: span(1, n) });
    expect([n, r.page.lines("").floor, r.page.lines(lake).floor]).toEqual([n, floor, floor]);
  }
});

test("what agents reported before the first line of the main chat is in it as well", () => {
  const { r, main } = written({ own: [10, 11], news: [1, 2, 12] });
  whole(parts(r, ""), main);
});

test("a main chat where nobody said anything yet has what agents reported", () => {
  const { r, main } = written({ news: [1, 2, 3] });
  whole(parts(r, ""), main);
});

test("however much agents reported between two lines of the main chat, none of it is lost", () => {
  const { r, main } = written({ own: [1, 1000], news: span(100, 700) });
  whole(parts(r, ""), main);
});

// ---- which lines, and how they read ----

test("the main chat has what was said and settled there and the first line of a report; a topic's has all about it, with where it was said, but no brief", () => {
  const r = rig(), lake = r.topic("Lake survey"), site = r.topic("Site rebuild"), { store } = r;
  const at = () => { r.clock.now += 1000; };
  const say = (who: "you" | "fetch", text: string, more = {}) => { at(); return store.say({ who, kind: "said", text, ...more }).id; };
  const settle = (chat: string) => { at(); const q = ok(store.ask(lake.agent, { kind: "look", text: "Which blue?" })).id; at(); ok(store.answer(q, { words: `the one from ${chat || "main"}`, chat })); return store.onCard(q).find(m => m.kind === "settled")!.id; };
  const words = say("you", "how deep is it?"), reply = say("fetch", "Nine metres.", { to: words, about: [lake.id] });
  store.file(words, [lake.id]);
  const other = say("you", "and the site?", { about: [site.id] }), inside = say("you", "go deeper", { chat: lake.id });
  at();
  const report = ok(store.report(lake.agent, { text: "## **Mapped** the north shore\n\nThe south is next." })).id;
  at();
  const brief = store.say({ who: "fetch", kind: "brief", text: "Since then: the lake.", about: [lake.id] }).id;
  const here = settle(""), there = settle(lake.id);

  const main = r.page.lines("").entries as Line[], topic = r.page.lines(lake.id).entries as Line[];
  expect(ids(main)).toEqual([words, reply, other, report, brief, here]);
  expect(topic.map(l => [l.id, l.in])).toEqual([[words, ""], [reply, ""], [inside, lake.id], [report, ""], [here, ""], [there, lake.id]]);
  expect(main.find(l => l.id === report)!.text).toBe("Mapped the north shore");
  expect(topic.find(l => l.id === report)!.text).toContain("The south is next.");
  expect(main.find(l => l.id === here)).toMatchObject({ who: "settled", question: "Which blue?", answer: "the one from main", topic: lake.id });
  expect(ids(r.page.lines(site.id).entries)).toEqual([other]);
});

test("a reply to a report stands in the chat it was written in and in its topic's, with the first line of that report", () => {
  const r = rig(), lake = r.topic("Lake survey"), site = r.topic("Site rebuild"), reply = (words: string, chat: string) => {
    r.clock.now += 1000;
    const id = ok(r.store.report(lake.agent, { text: "## **Mapped** the shore\n\nThe south is next." })).id;
    r.clock.now += 1000;
    r.fetch.respond(id, { words, chat });
  };
  reply("from the main one", "");
  reply("from the lake's", lake.id);
  const replied = (chat: string) => (r.page.lines(chat).entries as Line[]).filter(l => l.how === "replied");
  const [main, inside] = ["from the main one", "from the lake's"].map(answer => ({ who: "settled", question: "Mapped the shore", answer, topic: lake.id }));
  expect(replied("")).toMatchObject([main!]);
  expect(replied(lake.id)).toMatchObject([main!, inside!]);
  expect([replied("").length, replied(site.id)]).toEqual([1, []]);
});

test("the first line of a report is the first with words in it, cut between words", () => {
  expect(gist("\n\n- **Done:** `sea.ts` is in\nmore")).toBe("Done: sea.ts is in");
  expect(gist("one two three four", 10)).toBe("one two…");
});

test("an answer from the old Fetch that was written down as an act reads as something settled", () => {
  const r = rig(), lake = r.topic("Lake survey"), you = r.store.say({ who: "you", kind: "said", text: "the dark one" }).id;
  const act = (state: string) => r.store.say({ who: "fetch", kind: "act", text: "Answered: Which blue?", to: you, about: [lake.id], data: { state, detail: "A: dark" } }).id, done = act("done"), lost = act("failed");
  const lines = r.page.lines("").entries as Line[], by = (id: string) => lines.find(l => l.id === id)!;
  expect(by(done)).toMatchObject({ who: "settled", question: "Which blue?", answer: "A: dark", topic: lake.id, to: you });
  expect(by(lost)).toMatchObject({ who: "act", state: "failed" });
});

test("an act that was agreed to is gone from both chats, and its topic's chat is told so", () => {
  const r = rig(), lake = r.topic("Lake survey");
  const held = r.store.say({ who: "fetch", kind: "act", chat: lake.id, text: "Told Lake survey", about: [lake.id], data: { state: "asking" } }).id, main = r.store.say({ who: "fetch", kind: "act", text: "Told Lake survey", about: [lake.id], data: { state: "asking" } }).id;
  expect(ids(r.page.lines(lake.id).entries)).toEqual([held, main]);
  for (const id of [held, main]) r.store.amend(id, { state: "agreed" });
  expect(r.page.lines(lake.id).entries).toEqual([]);
  expect(r.page.lines("").entries).toEqual([]);
  for (const id of [held, main]) expect((r.page.kept().recent as Line[]).find(l => l.id === id)).toMatchObject({ gone: true, topics: [lake.id] });
});

test("the map's day has every line since yesterday and at least the last 40, and nobody's words; its mark changes with it", () => {
  const r = rig(), lake = r.topic("Lake survey"), now = r.clock.now, secret = "xyzzy";
  const you = (at: number) => r.store.say({ who: "you", kind: "said", text: secret, at }).id;
  const old = span(1, 50).map(i => you(now - 9 * DAY + i * MIN));
  expect(ids(r.page.day())).toEqual(old.slice(10));
  const today = span(1, 60).map(i => you(now - HOUR + i * MIN / 2)), mark = r.page.kept().main.day;
  r.store.say({ who: "fetch", kind: "said", text: secret, about: [lake.id] });
  ok(r.store.report(lake.agent, { text: secret }));
  ok(r.store.answer(ok(r.store.ask(lake.agent, { kind: "look", text: secret })).id, { words: secret }));
  const day = r.page.day();
  expect(day).toHaveLength(63);
  expect(ids(day).slice(0, 60)).toEqual(today);
  expect(JSON.stringify(day)).not.toContain(secret);
  expect(r.page.kept().main.day).not.toBe(mark);
});

// ---- questions ----

test("a question shows its newest form's choices and pictures, and none of an earlier one", () => {
  const r = rig(), lake = r.topic("Lake survey"), o = (label: string) => ({ label, line: `the ${label}` });
  const id = ok(r.store.ask(lake.agent, { kind: "look", text: "Which blue?", options: [o("A"), o("B")], pick: { label: "A", why: "calm" }, pictures: ["/p/old.png"] })).id;
  ok(r.store.revise(id, lake.agent, { options: [o("C"), o("D")], pick: { label: "D", why: "deep" }, pictures: ["/p/new.png"] }));
  const [q] = r.page.kept().queue;
  expect(q).toMatchObject({ id, rev: 2, topic: lake.id, options: [o("C"), o("D")], pick: { label: "D", why: "deep" } });
  expect(q!.pictures.map(p => p.name)).toEqual(["new.png"]);
});

test("a question of Fetch's own says so, and an agent's doesn't", () => {
  const r = rig(), lake = r.topic("Lake survey"), options = [{ label: "A", line: "yes" }, { label: "B", line: "no" }];
  const theirs = ok(r.store.ask(lake.agent, { kind: "approval", text: "Drain it?", options, pick: { label: "B", why: "ducks" } })).id, own = r.store.askOwn(lake.id, { kind: "approval", text: "Trust this folder?", options });
  expect(Object.fromEntries(r.page.kept().queue.map(q => [q.id, (q as Line).own]))).toEqual({ [theirs]: undefined, [own]: true });
});

test("a question that follows another shows that exchange, then what was said on it", () => {
  const r = rig(), lake = r.topic("Lake survey"), first = ok(r.store.ask(lake.agent, { kind: "look", text: "Which blue?" })).id;
  ok(r.store.reply(first, lake.agent, { text: "Both are ready." }));
  ok(r.store.answer(first, { words: "what does the dark one cost?" }));
  r.clock.now += 1000;
  const second = ok(r.store.ask(lake.agent, { kind: "look", text: "The dark one takes a week. Still?", follows: first })).id;
  ok(r.store.reply(second, lake.agent, { text: "Five days, it turns out." }));
  const queue = r.page.kept().queue, said = queue[0]!.said;
  expect(queue.map(q => q.id)).toEqual([second]);
  expect([said[0], said.at(-1)]).toEqual([{ from: "agent", text: "Which blue?" }, { from: "agent", text: "Five days, it turns out." }]);
  expect(said).toContainEqual({ from: "you", text: "what does the dark one cost?" });
  expect(said).toContainEqual({ from: "agent", text: "Both are ready." });
  expect(said).toHaveLength(4);
});

test("open questions come in the order they are brought; a snoozed one has its end and comes last until it is brought back, and only one that time brought back says so", () => {
  const r = rig(), lake = r.topic("Lake survey"), ask = (text: string, more = {}) => { r.clock.now += 1000; return ok(r.store.ask(lake.agent, { kind: "look", text, ...more })).id; };
  const [a, b, urgent, done] = [ask("a"), ask("b"), ask("now!", { urgent: true }), ask("settled")], until = r.clock.now + HOUR;
  ok(r.store.closeQuestion(done!));
  const seen = () => r.page.kept().queue.map(q => [q.id, q.later, !!q.back]);
  const all = [[urgent, 0, false], [a, 0, false], [b, 0, false]];
  expect(seen()).toEqual(all);
  r.fetch.snooze(a!, until);
  expect(seen()).toEqual([[urgent, 0, false], [b, 0, false], [a, until, false]]);
  r.fetch.unsnooze(a!);
  expect(seen()).toEqual(all);
  r.fetch.snooze(a!, until);
  r.clock.now = until;
  r.open(); // the start looks for those whose time is up
  expect(seen()).toEqual([[urgent, 0, false], [a, 0, true], [b, 0, false]]);
  r.fetch.snooze(a!, until + HOUR);
  expect(seen().at(-1)).toEqual([a, until + HOUR, false]);
});

test("a report is a card until it is read, in the order they are brought; a snoozed one has its end, and only one that time brought back says so", () => {
  const r = rig(), lake = r.topic("Lake survey"), report = (text: string, more = {}) => { r.clock.now += 1000; return ok(r.store.report(lake.agent, { text, ...more })).id; };
  const [a, b, urgent] = [report("a"), report("b"), report("now!", { urgent: true })], until = r.clock.now + HOUR;
  const seen = () => (r.page.kept().reports as Line[]).map(m => [m.id, m.topic, m.text, !!m.urgent, m.later, !!m.back]), card = (id: string, text: string, later = 0, back = false) => [id, lake.id, text, id === urgent, later, back];
  expect(seen()).toEqual([card(urgent, "now!"), card(a, "a"), card(b, "b")]);
  r.fetch.snooze(a, until);
  expect(seen()).toContainEqual(card(a, "a", until));
  r.clock.now = until;
  r.store.keep("cardsFrom", 0); // a Fetch that had cards before
  r.open(); // the start looks for those whose time is up
  expect(seen()).toEqual([card(urgent, "now!"), card(a, "a", 0, true), card(b, "b")]);
  r.fetch.read([urgent, b]);
  expect(seen()).toEqual([card(a, "a", 0, true)]);
});

test("each report says whose it is, so that one agent's on one topic are one card; there, news on an earlier report's card doesn't tell that report again", () => {
  const r = rig(), lake = r.topic("Lake survey"), site = r.topic("Site rebuild"), second = r.agents.add("second", lake.id);
  const report = (agent: string, text: string, more = {}) => { r.clock.now += 1000; return ok(r.store.report(agent, { text, ...more })).id; };
  const a = report(lake.agent, "Mapped the shore."), other = report(second, "Counted."), away = report(site.agent, "Built."), b = report(lake.agent, "And the south.", { card: a });
  const given = r.page.kept().reports as Line[], [card, ...more] = fold(given) as Line[];
  expect(given.map(m => [m.id, m.agent, m.topic])).toEqual([[a, lake.agent, lake.id], [other, second, lake.id], [away, site.agent, site.id], [b, lake.agent, lake.id]]);
  expect([idsOf(card), ...more.map(idsOf)]).toEqual([[b, a], [other], [away]]);
  expect(card!.said).toEqual([]);
  r.fetch.read([a]); // by itself it still tells what it goes on from
  expect(r.page.kept().reports.find(m => m.id === b)!.said).toMatchObject([{ from: "agent", text: "Mapped the shore." }]);
});

test("with more unread reports than the page gets at a time, an agent's on a topic come all or not at all, the longest waiting first, and the rest as those are read", () => {
  const r = rig(), topics = span(1, 200).map(i => r.topic(`Topic ${i}`)), report = (agent: string) => { r.clock.now += 1000; return ok(r.store.report(agent, { text: "News." })).id; };
  const mine = new Map(topics.map(t => [t.id, [report(t.agent), report(t.agent)]]));
  for (const t of topics) mine.get(t.id)!.push(report(t.agent)); // the last of each comes after all others
  const came: string[] = [];
  let times = 0;
  for (let given = r.page.kept().reports; given.length; given = r.page.kept().reports) {
    if (++times > topics.length) throw Error("reading them does not come to an end");
    const here = [...new Set(given.map(m => m.topic))];
    expect(ids(given).sort()).toEqual(here.flatMap(t => mine.get(t)!).sort());
    came.push(...here);
    r.fetch.read(ids(given));
  }
  expect(times).toBeGreaterThan(1); // it does get them in parts
  expect(came).toEqual(topics.map(t => t.id));
});

test("a program's report is an unread card under its name like an agent's, and its topic isn't shown as one with an agent", () => {
  const r = rig(), lake = r.topic("Lake survey"), only = r.store.makeTopic({ title: "Backups" }).id;
  const report = (topic: string, urgent = false) => { r.clock.now += 1000; return ok(r.store.report(r.store.seen({ provider: "program", session: `Backup@${topic}`, topic, name: "Backup" }).id, { text: "The disk is full.", urgent })).id; };
  const plain = report(lake.id), urgent = report(only, true), cards = () => (r.page.kept().reports as Line[]).map(m => [m.id, m.topic, m.text, !!m.urgent]);
  expect(cards()).toEqual([[urgent, only, "The disk is full.", true], [plain, lake.id, "The disk is full.", false]]);
  expect(r.page.lines(only).entries).toMatchObject([{ id: urgent, who: "agent", kind: "report", name: "Backup" }]);
  expect(Object.fromEntries(r.page.kept().topics.map(t => [t.id, t.agent]))).toEqual({ [lake.id]: true, [only]: false });
  expect(r.page.live().agents.map(a => a.id)).toEqual([lake.agent]);
  r.fetch.read([urgent]);
  expect(cards().map(c => c[0])).toEqual([plain]);
});

// ---- what goes on ----

test("a task that ended is in sight for a day", () => {
  const r = rig(), lake = r.topic("Lake survey"), now = r.clock.now;
  const task = (title: string, ago: number) => { r.clock.now = now - 3 * DAY; const id = ok(r.store.setTask({ source: "agent" }, { title, topic: lake.id })).id; r.clock.now = now - ago; r.store.endTask(id, "done"); return id; };
  const today = task("today", 23 * HOUR);
  task("before", 25 * HOUR);
  r.clock.now = now;
  const goes = ok(r.store.setTask({ source: "agent" }, { title: "goes on", topic: lake.id })).id;
  expect(r.page.kept().tasks.map(t => t.id).sort()).toEqual([today, goes].sort());
  expect(Object.keys(r.page.live().standing).sort()).toEqual([today, goes].sort());
});

test("the page is given what is open of every kind, the one that moved last first, and of what ended today only what is kept by hand", () => {
  const r = rig(), lake = r.topic("Lake survey"), KINDS = ["agent", "checklist", "fetch", "labd"];
  const make = (source: string, title: string) => { r.clock.now += 1000; return ok(r.store.setTask({ source, ref: `${source} ${title}` }, { title, topic: lake.id })).id; };
  const open = KINDS.map(k => make(k, "open")), over = KINDS.map(k => make(k, "over"));
  over.forEach((id, i) => r.store.endTask(id, i % 2 ? "failed" : "done"));
  // They move in another order than they were made in.
  const moved = [2, 0, 3, 1].map(i => { r.clock.now += 1000; ok(r.store.setTask({ id: open[i]! }, { now: "further" })); return open[i]!; });
  const { tasks } = r.page.kept();
  expect(tasks.filter(t => !t.ended).map(t => t.id)).toEqual(moved.toReversed());
  expect(ids(tasks.filter(t => t.ended)).sort()).toEqual(over.slice(0, 3).sort());
  expect(Object.keys(r.page.live().standing).sort()).toEqual(ids(tasks).sort());
});

test("an agent that works shows what set it off and when; one at rest does not", () => {
  const r = rig(), lake = r.topic("Lake survey"), site = r.topic("Site rebuild");
  for (const t of [lake, site]) r.store.mark(r.store.send({ topic: t.id, agent: t.agent, text: "keep it\nand go on" }), "arrived");
  const at = r.clock.now;
  r.clock.now += 12 * MIN;
  r.agents.set(lake.agent, { state: "working" });
  const [a, b] = r.page.live().agents;
  expect(a).toMatchObject({ id: lake.agent, topic: lake.id, state: "working", by: { words: "keep it", at } });
  expect(b).not.toHaveProperty("by");
});

// ---- no path of this computer ----

/** Everything the page is ever given. */
const all = (r: Rig, ...topics: string[]) => JSON.stringify([r.page.kept(), r.page.live(), r.page.day(), ...["", ...topics].map(id => r.page.lines(id))]);

test("no path reaches the page: not a picture's, a file's, a topic's folder or that of a picture that was pasted", () => {
  const r = rig(), lake = r.topic("Lake survey", { folder: "/hidden/lake" }), pictures = ["/hidden/moon.png"], files = ["/hidden/plan.pdf"], pasted = [`${r.state}/pictures/0123.png`];
  ok(r.store.ask(lake.agent, { kind: "look", text: "Which?", pictures, files }));
  ok(r.store.report(lake.agent, { text: "Done.", pictures, files }));
  const answered = ok(r.store.ask(lake.agent, { kind: "look", text: "And this?" })).id;
  ok(r.store.answer(answered, { pictures: pasted }));
  r.store.say({ who: "you", kind: "said", text: "like this", chat: lake.id, pictures: pasted });
  r.store.say({ who: "fetch", kind: "act", text: "Told Lake survey", about: [lake.id], pictures: pasted, data: { state: "asking", why: "Buy it?", act: { do: "tell", topic: lake.id, words: "x" } } });
  const given = all(r, lake.id);
  expect(given).toContain("moon.png");
  expect(given).toContain("plan.pdf");
  expect(given).not.toContain("/hidden");
  expect(given).not.toContain(r.dir);
});

test("the paper of work an agent offers is not told by its path", () => {
  const r = rig(), lake = r.topic("Lake survey");
  ok(r.store.report(lake.agent, { text: "Mapped.", offer: { title: "Map the shore", doc: "/hidden/shore.md", brief: "" } }));
  const given = all(r, lake.id);
  expect(given).toContain("Map the shore");
  expect(given).not.toContain("/hidden");
});

test("a topic whose agent hasn't started says so in place of its old line, until one is there or the user is asked no more", () => {
  const r = rig(), lake = r.store.makeTopic({ title: "Lake survey" }).id, busy = r.topic("Site rebuild"), now = (id: string) => r.page.kept().topics.find(t => t.id === id)!.now;
  r.store.setTopic(lake, "agent", { status: "Mapping the shore" }); r.store.setTopic(busy.id, "agent", { status: "Laying stones" });
  for (const [pane, topic] of [[71, lake], [72, busy.id]] as const) r.store.launched(pane, topic, undefined, { pid: process.pid, what: "{}" });
  expect(now(lake)).toBe("Mapping the shore");
  for (const told of ["trust", "late", "left"] as const) {
    for (const pane of [71, 72]) r.store.noteLaunch(pane, { told });
    expect(now(lake)).toStartWith("Not started");
    expect(now(busy.id)).toBe("Laying stones"); // somebody is at work there
  }
  r.store.unlaunch(71);
  expect(now(lake)).toBe("Mapping the shore");
});
