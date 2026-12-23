// What the page is given to read: which lines a chat has and how it is handed out in parts, the questions as they stand, and that no path of this
// computer is in any of it. Over the real store, with agents that are scripts.
import { afterEach, expect, test } from "bun:test";
import { gist } from "./page";
import { cleanUp, DAY, HOUR, MIN, rig } from "./testing/page-rig";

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

test("open questions come in the order they are brought; one that is put off is marked and comes last until it is brought back", () => {
  const r = rig(), lake = r.topic("Lake survey"), ask = (text: string, more = {}) => { r.clock.now += 1000; return ok(r.store.ask(lake.agent, { kind: "look", text, ...more })).id; };
  const [a, b, urgent, done] = [ask("a"), ask("b"), ask("now!", { urgent: true }), ask("settled")];
  ok(r.store.closeQuestion(done!));
  const seen = () => r.page.kept().queue.map(q => [q.id, q.later]);
  expect(seen()).toEqual([[urgent, false], [a, false], [b, false]]);
  r.fetch.putOff(a!);
  expect(seen()).toEqual([[urgent, false], [b, false], [a, true]]);
  r.fetch.bringBack();
  expect(seen()).toEqual([[urgent, false], [a, false], [b, false]]);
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
