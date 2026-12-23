// What an agent's tools do, by what they say of themselves in mod/hooks/tools.ts and by the design document in docs/. The store's own rules (what settles a question, what is
// one change) have their tests beside it; here it is what an agent hands in, what is made of it, and what the agent reads back.
import { afterEach, expect, test } from "bun:test";
import { closeSync, ftruncateSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Agent } from "../store/types";
import { deskCleanUp, good, jpg, png, world } from "../testing/desk-world";
import { dump } from "../testing/store";

afterEach(deskCleanUp);
type World = ReturnType<typeof world>;

/** The user says something on a report or in a chat, and it is on its way to the agent. */
const userSays = (w: World, to: Agent, text: string, card = "", wants = true) => {
  w.tick();
  const m = w.store.say({ who: "you", kind: "said", text, card, about: [to.topic] });
  w.store.send({ topic: to.topic, agent: to.id, text, message: m.id, card, wants });
  return card || m.id;
};

// ---- asking ----

test("a question is filed whole, under the agent that asked and its topic, and the agent gets its id", () => {
  const w = world(), log = w.file("build.log");
  const id = w.ask({ kind: "direction", question: "  How deep?  ", options: ["A: two metres: a pond", " B : ten metres "], pick: "b", why: "it freezes less", priority: "high", blocks: "the digging", files: [log], offer_topic: "The shore", offer_brief: "It crumbles." });
  expect(w.store.question(id)).toMatchObject({
    topic: w.lake, agent: w.ada.id, kind: "direction", urgent: true, blocks: "the digging", ships: false, settled: null,
    asked: { text: "How deep?", options: [{ label: "A", line: "two metres: a pond" }, { label: "B", line: "ten metres" }], pick: { label: "B", why: "it freezes less" }, files: [log] },
  });
  expect(w.store.message(id)!.data.offer).toMatchObject({ title: "The shore", brief: "It crumbles." });
});

test("what does not keep to the tool's description is refused in words that name what is wrong, and nothing is filed", () => {
  const w = world(), text = w.file("notes.txt"), fake = w.file("fake.png", "not a picture"), real = w.file("real.png", png()), open = w.ask();
  const ab = { options: ["A: one", "B: two"], pick: "A", why: "it is first" }, look = { kind: "look", question: "Which sky?", ...ab }, x = (n: number) => "x".repeat(n);
  const ten = Array.from({ length: 10 }, (_, n) => `O${n}: way ${n}`);
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ["ask_user", { ...look, question: " " }, /question/],
    ["ask_user", { ...look, kind: "query" }, /kind/],
    ["ask_user", { ...look, kind: undefined }, /kind/],
    ["ask_user", { kind: "approval", question: "Push?" }, /options/],
    ["ask_user", { kind: "look", question: "Which?", options: [] }, /options/],
    ["ask_user", { ...look, pick: undefined }, /pick/],
    ["ask_user", { ...look, why: " " }, /why/],
    ["ask_user", { ...look, pick: "C" }, /C/],
    ["ask_user", { ...look, options: ten, pick: "O1" }, /9/],
    ["ask_user", { ...look, options: ["A: one", "just two"] }, /just two/],
    ["ask_user", { ...look, options: ["A: one", "a: two"] }, /label/],
    ["ask_user", { ...look, options: "A: one" }, /options/],
    ["ask_user", { ...look, priority: "high" }, /blocks/],
    ["ask_user", { ...look, priority: "urgent" }, /priority/],
    ["ask_user", { ...look, kind: "direction", ships_unless: true }, /ships_unless/],
    ["ask_user", { ...look, kind: "approval", ships_unless: true }, /ships_unless/],
    ["ask_user", { ...look, follows: "20300101-nosuch" }, /20300101-nosuch/],
    ["ask_user", { ...look, follows: open }, /reply_on_card/],
    ["ask_user", { ...look, pictures: ["real.png"] }, /absolute/],
    ["ask_user", { ...look, pictures: [join(w.dir, "gone.png")] }, /gone\.png/],
    ["ask_user", { ...look, pictures: [real, fake] }, /files/],
    ["ask_user", { ...look, pictures: [text] }, /files/],
    ["ask_user", { ...look, files: ["notes.txt"] }, /absolute/],
    ["ask_user", { ...look, files: [w.dir] }, /file/],
    ["ask_user", { ...look, offer_brief: "Something." }, /offer_topic/],
    ["ask_user", { ...look, offer_topic: "Shore", offer_doc: join(w.dir, "gone.md") }, /gone\.md/],
    ["ask_user", { ...look, offer_topic: x(81) }, /80/],
    ["ask_user", { ...look, offer_topic: "Shore", offer_brief: x(2001) }, /2000/],
    ["report_to_user", {}, /text/],
    ["report_to_user", { text: x(4001) }, /4000/],
    ["report_to_user", { text: "Done.", pictures: [fake] }, /files/],
    ["report_to_user", { text: "Done.", files: [join(w.dir, "gone.log")] }, /gone\.log/],
    ["reply_on_card", { text: "Yes." }, /id/],
    ["reply_on_card", { id: open }, /text/],
    ["reply_on_card", { id: open, text: x(4001) }, /4000/],
    ["reply_on_card", { id: "20300101-nosuch", text: "Yes." }, /20300101-nosuch/],
    ["reply_on_card", { id: open, text: "Or these?", options: ab.options }, /pick/],
    ["reply_on_card", { id: open, text: "Or these?", ...ab, options: ten, pick: "O1" }, /9/],
    ["reply_on_card", { id: open, text: "See.", pictures: [real, fake] }, /files/],
    ["withdraw_card", {}, /id/],
    ["withdraw_card", { id: "20300101-nosuch" }, /no such/],
    ["cards", { id: "20300101-nosuch" }, /20300101-nosuch/],
    ["topic", { id: "20300101-nosuch" }, /20300101-nosuch/],
    ["note", {}, /text.*delete/s],
    ["note", { text: "a", delete: "b" }, /text.*delete/s],
    ["note", { text: x(4001) }, /4000/],
    ["task", {}, /title/],
    ["task", { title: "Dig", end: "finished" }, /done, dropped or failed/],
    ["task", { title: "Dig", waits_on: "weather", waits_for: "rain" }, /waits_on/],
    ["task", { title: "Dig", waits_on: "job" }, /waits_for/],
    ["task", { title: "Dig", id: "20300101-nosuch" }, /20300101-nosuch/],
    ["forget_card", {}, /forget_card/],
  ];
  const wrong = cases.flatMap(([name, input, says]) => {
    try { const why = w.refused(name, input); return says.test(why) ? [] : [`${name}: "${why}" does not say ${says}`]; } catch (e) { return [(e as Error).message]; }
  });
  expect(wrong).toEqual([]);
});

test("what is just within the limits is taken, line breaks and all", () => {
  const w = world(), text = `First line.\n\n${"x".repeat(4000)}`.slice(0, 4000), title = "t".repeat(80), brief = "b".repeat(2000);
  const nine = Array.from({ length: 9 }, (_, n) => `O${n}: way ${n}`);
  expect(w.store.question(w.ask({ options: nine, pick: "O8" }))!.asked.options).toHaveLength(9);
  good(w.call("report_to_user", { text, offer_topic: title, offer_brief: brief }));
  const report = w.store.reports(0).at(-1)!;
  expect(report).toMatchObject({ text, agent: w.ada.id, about: [w.lake], data: { offer: { title, brief } } });
  good(w.call("reply_on_card", { id: report.id, text }));
  good(w.call("note", { text }));
  expect(w.store.chat(w.lake).filter(m => m.text === text).map(m => m.kind).sort()).toEqual(["note", "report", "report"]);
});

test("only a chore can go without options, and with options it too needs a pick and why", () => {
  const w = world();
  good(w.call("ask_user", { kind: "chore", question: "Plug in the pump." }));
  expect(w.store.open()).toHaveLength(1);
  expect(w.refused("ask_user", { kind: "chore", question: "Which plug is free?", options: ["A: the left one", "B: the right one"] })).toMatch(/pick/);
});

test("an approval is always high; any other question is only when it says so", () => {
  const w = world(), urgent = (input: object) => w.store.question(w.ask(input as Record<string, unknown>))!.urgent;
  expect([urgent({ kind: "approval" }), urgent({ kind: "approval", priority: "low" }), urgent({ kind: "approval", priority: "high" })]).toEqual([true, true, true]);
  expect([urgent({}), urgent({ priority: "low" }), urgent({ blocks: "the digging" }), urgent({ priority: "high", blocks: "the digging" })]).toEqual([false, false, false, true]);
});

test("a shipped look call is there to object to, holds nothing up, and an objection reaches the agent", () => {
  const w = world(), id = w.ask({ kind: "look", ships_unless: true });
  expect(w.store.question(id)).toMatchObject({ ships: true, urgent: false, blocks: "", settled: null });
  expect(w.store.question(w.ask({ kind: "look", ships_unless: false }))!.ships).toBe(false);
  w.answer(id, { option: "B" });
  expect(w.store.deliveriesTo(w.ada.id).at(-1)).toMatchObject({ card: id, text: expect.stringContaining("ten metres") });
});

// ---- pictures ----

test("a picture stays what it was when it was filed, whatever becomes of the agent's own file", () => {
  const w = world(), first = png("first"), a = w.file("a.png", first), b = w.file("b.JPG", jpg("other")), report = () => w.store.reports(0).at(-1)!;
  const id = w.ask({ pictures: [a] });
  good(w.call("report_to_user", { text: "Two.", pictures: [a, b] }));
  const reported = report().pictures;
  writeFileSync(a, png("second"));
  good(w.call("reply_on_card", { id: report().id, text: "And now.", pictures: [a] }));
  rmSync(a); rmSync(b);
  const bytes = (paths: string[]) => paths.map(p => readFileSync(p).toString("latin1"));
  expect(bytes(w.store.question(id)!.asked.pictures)).toEqual([first.toString("latin1")]);
  expect(bytes(w.store.message(id)!.pictures)).toEqual([first.toString("latin1")]);
  expect(bytes(reported)).toEqual([first.toString("latin1"), jpg("other").toString("latin1")]);
  expect(bytes(report().pictures)).toEqual([png("second").toString("latin1")]);
});

test("a large file that is not a picture is refused as one like a small one", () => {
  const w = world(), path = join(w.dir, "film.png"), f = openSync(path, "w");
  ftruncateSync(f, 40_000_000); // Takes no room on the disk.
  closeSync(f);
  expect(w.refused("report_to_user", { text: "The film.", pictures: [path] })).toMatch(/files/);
});

// ---- asking again ----

test("a question that follows a settled one takes over the choices and the recommendation it leaves out", () => {
  const w = world(), first = w.ask();
  w.answer(first, { words: "Why not both?" });
  const settled = w.store.question(first), again = w.ask({ question: "It can only be one. Which?", options: undefined, pick: undefined, why: undefined, follows: first });
  expect(w.store.question(again)).toMatchObject({ follows: first, settled: null, asked: { text: "It can only be one. Which?", options: [{ label: "A", line: "two metres" }, { label: "B", line: "ten metres" }], pick: { label: "A", why: "it is a small lake" } } });
  expect(w.store.question(first)).toEqual(settled);
});

test("another pick for the choices taken over needs its why", () => {
  const w = world(), first = w.ask();
  w.answer(first, { words: "Why not both?" });
  expect(w.refused("ask_user", { kind: "direction", question: "Only one. Which?", pick: "B", follows: first })).toMatch(/why/);
});

test("an agent can't go on from a question of somebody on another topic", () => {
  const w = world(), theirs = w.ask({}, w.bob);
  w.answer(theirs, { option: "A" });
  w.refused("ask_user", { kind: "direction", question: "Still?", follows: theirs });
});

// ---- replying ----

test("a reply on an open question says something beside it, or with options puts new choices in place of the old", () => {
  const w = world(), id = w.ask(), other = w.ask({ question: "What colour?" });
  good(w.call("reply_on_card", { id, text: "I measured: the ground is rock below three metres." }));
  expect(w.store.question(id)).toMatchObject({ settled: null, asked: { text: "How deep?", options: [{ label: "A" }, { label: "B" }] } });
  good(w.call("reply_on_card", { id, text: "How deep, given the rock?", options: ["C: one metre", "D: three metres"], pick: "D", why: "as far as it goes" }));
  expect(w.store.question(id)).toMatchObject({ settled: null, asked: { options: [{ label: "C", line: "one metre" }, { label: "D", line: "three metres" }], pick: { label: "D", why: "as far as it goes" } } });
  expect(w.store.open().map(q => q.id).sort()).toEqual([id, other].sort());
  expect(w.store.onCard(id).filter(m => m.kind === "said").map(m => m.text)).toEqual(["I measured: the ground is rock below three metres.", "How deep, given the rock?"]);
});

test("a reply on a settled question or on a report is news on that card, with a question mark or without, and opens nothing", () => {
  const w = world(), ends: ((id: string) => unknown)[] = [id => w.answer(id, { option: "A" }), id => w.store.closeQuestion(id), id => w.call("withdraw_card", { id })];
  for (const end of ends) {
    const id = w.ask();
    end(id);
    const settled = w.store.question(id);
    expect(settled!.settled).not.toBeNull();
    good(w.call("reply_on_card", { id, text: "Dug. Shall I fill it?" }));
    expect(w.store.question(id)).toEqual(settled);
    expect(w.store.onCard(id).at(-1)).toMatchObject({ kind: "report", text: "Dug. Shall I fill it?", about: [w.lake] });
  }
  good(w.call("report_to_user", { text: "The pump runs." }));
  const report = w.store.reports(0).at(-1)!.id;
  good(w.call("reply_on_card", { id: report, text: "It stopped. Restart it?" }));
  expect(w.store.onCard(report).map(m => m.text)).toEqual(["The pump runs.", "It stopped. Restart it?"]);
  expect(w.store.open()).toEqual([]);
});

test("choices put on a settled approval leave it settled, and whatever is open after that is still high", () => {
  // The tool's text says that this files a new question, the document that only ask_user opens one. This holds either way.
  const w = world(), id = w.ask({ kind: "approval", question: "Push it?" });
  w.answer(id, { words: "What does it change?" });
  const settled = w.store.question(id);
  w.call("reply_on_card", { id, text: "Only the pump. Push it?", options: ["A: push", "B: leave it"], pick: "A", why: "it is tested" });
  expect(w.store.question(id)).toEqual(settled);
  expect(w.store.open().filter(q => q.kind === "approval" && !q.urgent)).toEqual([]);
});

test("an agent takes back its own open question; a settled one and another topic's stay as they are", () => {
  const w = world(), id = w.ask(), theirs = w.ask({}, w.bob);
  good(w.call("withdraw_card", { id }));
  expect(w.store.question(id)!.settled!.how).toBe("withdrawn");
  w.refused("withdraw_card", { id });
  w.refused("withdraw_card", { id: theirs });
  expect(w.store.open().map(q => q.id)).toEqual([theirs]);
});

// ---- what is owed ----

test("a reply is owed from the user's last words that want one until this card has the agent's", () => {
  const w = world(), id = w.ask(), owed = () => w.desk.unanswered(w.ada);
  expect(owed()).toEqual([]);
  w.answer(id, { words: "Which is cheaper?", wants: true });
  expect(owed()).toEqual([id]);
  expect(w.desk.unanswered(w.ada, ["another"])).toEqual([]);
  expect(good(w.call("cards", {}))).toContain(id);
  good(w.call("report_to_user", { text: "About something else." }));
  expect(owed()).toEqual([id]);
  good(w.call("reply_on_card", { id, text: "A is." }));
  expect(owed()).toEqual([]);
  userSays(w, w.ada, "By how much?", id);
  expect(owed()).toEqual([id]);
  w.tick();
  w.ask({ question: "By half. Which?", options: undefined, pick: undefined, why: undefined, follows: id });
  expect(owed()).toEqual([]);
  expect(w.desk.unanswered(w.bob)).toEqual([]);
});

test("no reply is owed on words that want none or never got there", () => {
  const w = world();
  w.answer(w.ask(), { option: "A" });
  w.answer(w.ask(), { words: "Why?", wants: true });
  w.store.mark(w.store.deliveriesTo(w.ada.id).at(-1)!.id, "failed", "its tab is gone");
  expect(w.desk.unanswered(w.ada)).toEqual([]);
});

test("words of the user's on no card can be answered by the id they came with", () => {
  const w = world(), id = userSays(w, w.ada, "How far are you?");
  expect(w.desk.unanswered(w.ada)).toEqual([id]);
  good(w.call("reply_on_card", { id, text: "Half way." }));
  expect(w.desk.unanswered(w.ada)).toEqual([]);
  expect(w.store.chat(w.lake).at(-1)).toMatchObject({ who: "agent", text: "Half way." });
});

// ---- reading ----

test("cards lists this thread's open questions and no one else's, and gives any card in full", () => {
  const w = world(), mine = w.ask({ question: "Which reeds?" }), done = w.ask({ question: "Which fish?", options: ["A: carp", "B: pike"], pick: "B", why: "they are quiet" });
  w.ask({ question: "Which clouds?" }, w.bob);
  w.ask({ question: "Which boat?" }, w.eve);
  w.answer(done, { option: "A", words: "but only three" });
  const list = good(w.call("cards", {}));
  expect(list).toContain(mine);
  expect(list).toContain("Which reeds?");
  for (const not of [done, "clouds", "boat"]) expect(list).not.toContain(not);
  const card = good(w.call("cards", { id: done }));
  for (const part of ["Which fish?", "A: carp", "B: pike", "they are quiet", "but only three"]) expect(card).toContain(part);
});

test("topic prints what a new session needs to go on, for its own topic or the one named, and changes nothing", () => {
  const w = world(), from = w.store.makeTopic({ title: "The valley" }).id;
  const shore = w.store.makeTopic({ title: "The shore", goal: "Nobody slips", status: "Half is paved", from }).id, dan = w.store.seen({ provider: "claude", session: "dan", topic: shore, name: "dan" });
  const answered = w.ask({ question: "Which stone?", options: ["A: slate", "B: granite"], pick: "A", why: "flat" }, dan);
  w.answer(answered, { option: "B", words: "slate is slippery" });
  const open = w.ask({ question: "How wide?" }, dan);
  good(w.call("note", { text: "The quarry is at /srv/quarry" }, dan));
  good(w.call("report_to_user", { text: "The first half is paved." }, dan));
  good(w.call("task", { title: "Pave it", steps: ["[x] north", "south"] }, dan));
  const before = dump(w.path), own = good(w.call("topic", {}, dan)), other = good(w.call("topic", { id: shore }, w.bob));
  for (const text of [own, other]) for (const part of [shore, "The shore", "Nobody slips", "Half is paved", "The valley", "dan", "/srv/quarry", open, "How wide?", "Pave it", "south", "The first half is paved.", "Which stone?", "slate is slippery"]) expect(text).toContain(part);
  expect(own).toMatch(/dan.*you/);
  expect(other).not.toMatch(/dan.*\(you\)/);
  expect(dump(w.path)).toBe(before);
});

test("a note stays on the topic however much is said after it, until the session that kept it deletes it", () => {
  const w = world(), noteId = () => w.store.chat(w.lake, { n: 9999 }).find(m => m.kind === "note")?.id;
  good(w.call("note", { text: "The pump's key is under the stone." }));
  for (let n = 0; n < 450; n++) { w.tick(); w.store.report(w.ada.id, { text: `Bucket ${n}.` }); }
  const id = noteId()!;
  w.refused("note", { delete: id }, w.eve);
  expect(good(w.call("topic", {}))).toContain("The pump's key is under the stone.");
  good(w.call("note", { delete: id }));
  expect(noteId()).toBeUndefined();
});

// ---- tasks ----

test("a task keeps what a call leaves out, and without an id it is the current one", () => {
  const w = world(), one = () => { const t = w.store.tasks({ topic: w.lake }); expect(t).toHaveLength(1); return t[0]!; };
  good(w.call("task", { title: "Dig the lake", steps: ["[x] mark it out", "[ ] dig", "fill it"], now: "marking" }));
  const { id } = one();
  expect(one()).toMatchObject({ title: "Dig the lake", agent: w.ada.id, now: "marking", waits: null, steps: [{ text: "mark it out", done: true }, { text: "dig", done: false }, { text: "fill it", done: false }] });
  good(w.call("task", { waits_on: "user", waits_for: "a go to dig" }));
  expect(one()).toMatchObject({ id, now: "marking", waits: { on: "you", why: "a go to dig" } });
  good(w.call("task", { steps: ["[x] mark it out", "[X] dig", "fill it"] }));
  expect(one()).toMatchObject({ id, title: "Dig the lake", waits: { on: "you" }, steps: [{ done: true }, { text: "dig", done: true }, { done: false }] });
  good(w.call("task", { title: "Dig the lake", waits_on: "nothing" }));
  expect(one()).toMatchObject({ id, waits: null });
  expect(one().steps).toHaveLength(3);
});

test("a new title is a new task; with an id it is a new name for that one, which has to be the agent's own", () => {
  const w = world(), titles = () => w.store.tasks().map(t => t.title);
  good(w.call("task", { title: "Dig" }));
  good(w.call("task", { title: "Plant" }));
  expect(titles()).toEqual(["Dig", "Plant"]);
  const dig = w.store.tasks()[0]!.id;
  w.refused("task", { id: dig, end: "done" }, w.eve);
  good(w.call("task", { id: dig, title: "Dig deeper" }));
  expect(titles()).toEqual(["Dig deeper", "Plant"]);
});

test("a task that ended stays ended as it did, and the next words about work are a new task", () => {
  const w = world();
  good(w.call("task", { title: "Dig", steps: ["dig"] }));
  const { id } = w.store.tasks()[0]!;
  good(w.call("task", { steps: ["[x] dig"], end: "done" }));
  const ended = w.store.task(id)!;
  expect(ended).toMatchObject({ how: "done", steps: [{ done: true }] });
  expect(ended.ended).toBeGreaterThan(0);
  for (const input of [{ end: "failed" }, { steps: ["dig"] }, { now: "digging again" }]) w.refused("task", { id, ...input });
  good(w.call("task", { title: "Dig" }));
  expect(w.store.task(id)).toEqual(ended);
  expect(w.store.tasks().map(t => [t.title, t.id === id])).toEqual([["Dig", false]]);
});

// ---- the session's own checklist ----

test("a session's checklist is one task that follows it, ends when all is done, and a new list is a new task", () => {
  const w = world(), list = (...l: string[]) => l.map(t => ({ text: t.replace("+", ""), done: t.startsWith("+") }));
  const send = (steps: { text: string; done: boolean }[], now = "") => { w.tick(); good(w.desk.checklist(w.ada, steps, now)); return w.store.tasks({ topic: w.lake }); };
  const [first] = send(list("dig", "fill"), "Digging");
  expect(first).toMatchObject({ agent: w.ada.id, steps: list("dig", "fill"), now: "Digging" });
  expect(send(list("+dig", "fill", "plant"))).toMatchObject([{ id: first!.id, steps: list("+dig", "fill", "plant"), now: "" }]);
  expect(send(list("+dig", "+fill", "+plant"))).toEqual([]);
  expect(w.store.task(first!.id)).toMatchObject({ how: "done", steps: list("+dig", "+fill", "+plant") });
  expect(send(list("+dig", "+fill", "+plant"))).toEqual([]);
  const [second] = send(list("paint"));
  expect(second!.id).not.toBe(first!.id);
  expect(w.store.task(first!.id)!.steps).toEqual(list("+dig", "+fill", "+plant"));
  // A list thrown away is not work that was done.
  expect(send([])).toEqual([]);
  expect(w.store.task(second!.id)!.how).toBe("dropped");
});

test("the checklist, a task of the agent's own and another agent's checklist are kept apart", () => {
  const w = world(), steps = [{ text: "dig", done: false }];
  good(w.desk.checklist(w.ada, steps));
  w.tick();
  good(w.desk.checklist(w.eve, [{ text: "row", done: false }]));
  good(w.call("task", { title: "The whole lake", steps: ["shape", "water"] }));
  good(w.call("task", { now: "shaping" }));
  w.tick();
  good(w.desk.checklist(w.ada, [{ text: "dig", done: true }]));
  expect(w.store.tasks().map(t => [t.agent, t.steps.map(s => s.text).join(), t.now])).toEqual([[w.eve.id, "row", ""], [w.ada.id, "shape,water", "shaping"]]);
});
