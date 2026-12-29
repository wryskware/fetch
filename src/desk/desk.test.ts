// What an agent's tools do, by what they say of themselves in mod/hooks/tools.ts and by the design document in docs/. The store's own rules (what settles a question, what is
// one change) have their tests beside it; here it is what an agent hands in, what is made of it, and what the agent reads back.
import { afterEach, expect, test } from "bun:test";
import { closeSync, ftruncateSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Agent, Task } from "../store/types";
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

test("an agent that goes on with another kind is told to give its options, unless it needs the user's hands: that card has none, and no recommendation", () => {
  const w = world(), first = w.ask(), bare = { options: undefined, pick: undefined, why: undefined, follows: first };
  w.answer(first, { words: "Why not both?" });
  for (const kind of ["look", "approval"]) {
    expect(w.refused("ask_user", { ...bare, kind, question: "Like this?" })).toMatch(/options/);
    expect(w.store.question(w.ask({ kind, question: "Like this?", options: ["Y: go on", "N: stop"], pick: "Y", why: "it holds", follows: first }))!.asked).toMatchObject({ options: [{ label: "Y", line: "go on" }, { label: "N", line: "stop" }], pick: { label: "Y", why: "it holds" } });
  }
  const chore = w.ask({ ...bare, kind: "chore", question: "Open the sluice." });
  expect(w.store.question(chore)).toMatchObject({ kind: "chore", follows: first, asked: { options: [], pick: null } });
  // Nor from one chore to the next, when the first had choices.
  const plug = w.ask({ kind: "chore", question: "Which plug did you pull?", options: ["1: the left one", "2: the right one"], pick: "1", why: "it is nearer" });
  w.answer(plug, { option: "2" });
  expect(w.store.question(w.ask({ ...bare, kind: "chore", question: "Put it back.", follows: plug }))!.asked).toMatchObject({ options: [], pick: null });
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

test("a question goes on from a report or a note only when that is the agent's own or about its topic", () => {
  const w = world(), said = (tool: string, by: Agent) => { good(w.call(tool, { text: `${tool} of ${by.name}` }, by)); return w.store.chat(by.topic).find(m => m.text === `${tool} of ${by.name}`)!.id; };
  const next = { options: undefined, pick: undefined, why: undefined, kind: "chore", question: "Plug it in again." };
  for (const tool of ["report_to_user", "note"]) {
    const [ada, bob] = [said(tool, w.ada), said(tool, w.bob)];
    w.refused("ask_user", { kind: "chore", question: next.question, follows: bob });
    for (const by of [w.ada, w.eve]) expect(w.store.question(w.ask({ ...next, follows: ada }, by))).toMatchObject({ follows: ada, topic: w.lake });
  }
  // Its own stays its own when it has gone on to another topic.
  const own = said("report_to_user", w.ada);
  expect(w.store.move(w.ada.id, w.sky).ok).toBe(true);
  const moved = w.store.agent(w.ada.id)!;
  expect(w.store.question(w.ask({ ...next, follows: own }, moved))).toMatchObject({ follows: own, topic: w.sky });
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

test("a new question that goes on from a card is the reply to it, for good, until the user says something there again", () => {
  const next = { options: ["A: by half", "B: by a third"], pick: "A", why: "it is simpler" };
  const cards: Record<string, (w: World) => string> = {
    question: w => { const id = w.ask(); w.answer(id, { words: "By how much?", wants: true }); return id; },
    report: w => { good(w.call("report_to_user", { text: "It is deeper now." })); const id = w.store.chat(w.lake).at(-1)!.id; w.tick(); expect(w.store.respond(id, { words: "By how much?", wants: true }).ok).toBe(true); return id; },
  };
  const ways: Record<string, (w: World, id: string) => void> = {
    reply_on_card: (w, id) => void good(w.call("reply_on_card", { id, text: "It can be either.", ...next })),
    ask_user: (w, id) => void good(w.call("ask_user", { kind: "direction", question: "It can be either. Which?", ...next, follows: id })),
  };
  for (const [card, make] of Object.entries(cards)) for (const [way, go] of Object.entries(ways)) {
    const w = world(), id = make(w), owed = () => [card, way, ...w.desk.unanswered(w.ada)];
    expect(owed()).toEqual([card, way, id]);
    go(w, id);
    expect(owed()).toEqual([card, way]);
    const [q, ...more] = w.store.open();
    expect(more).toEqual([]);
    w.answer(q!.id, { option: "A" });
    expect(owed()).toEqual([card, way]);
    userSays(w, w.ada, "And in winter?", id);
    expect(owed()).toEqual([card, way, id]);
  }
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

/** A task as it is in the store, whoever made it. */
const put = (w: World, title: string, source: string, topic: string, agent = "", more = {}) => { const r = w.store.setTask({ source, ref: title }, { title, topic, agent, ...more }); if (!r.ok) throw Error(r.why); return r.id; };
const open = (w: World) => w.store.tasks().map(t => t.title).sort();

test("what the assistant noted for an agent goes as dropped once that agent files a task, and the agent reads what it was; no other note is touched", () => {
  const w = world(), part = w.store.seen({ provider: "claude", session: "fay", topic: w.lake, name: "fay", tools: "fetch", subject: "the shore", began: "m1" });
  good(w.call("task", { title: "Dig" }));
  const note = (title: string, topic: string, to = "") => put(w, title, "fetch", topic, to), mine = [note("Ada's note", w.lake, w.ada.id), note("Anyone's note", w.lake)], others = [note("Eve's note", w.lake, w.eve.id), note("Note in the sky", w.sky), note("Ada's in the sky", w.sky, w.ada.id)];
  const all = open(w), named = (said: string) => ["Ada's note", "Anyone's note", "Eve's note", "Note in the sky", "Ada's in the sky", "Shore note"].filter(t => said.includes(t));
  // A task it has already is no new one, whether it changes or ends.
  expect(named(good(w.call("task", { title: "Dig", now: "digging" })))).toEqual([]);
  expect(named(good(w.call("task", { title: "Dig", end: "done" })))).toEqual([]);
  expect(open(w)).toEqual(all.filter(t => t !== "Dig"));
  // One with a part of the topic has only what is for it.
  note("Shore note", w.lake, part.id);
  expect(named(good(w.call("task", { title: "Rake" }, part)))).toEqual(["Shore note"]);
  expect(mine.map(id => w.store.task(id)!.how)).toEqual(["", ""]);
  expect(named(good(w.call("task", { title: "Fill" })))).toEqual(["Ada's note", "Anyone's note"]);
  expect(mine.map(id => w.store.task(id)!.how)).toEqual(["dropped", "dropped"]);
  expect(others.map(id => w.store.task(id)!.how)).toEqual(["", "", ""]);
  expect(open(w)).toEqual(["Ada's in the sky", "Eve's note", "Fill", "Note in the sky", "Rake"]);
});

test("an agent that files or ends a task reads which others of its own were left for over an hour, and nothing of them on a plain change", () => {
  const w = world(), left = put(w, "Left", "agent", w.lake, w.ada.id), not = [put(w, "Waits", "agent", w.lake, w.ada.id, { waits: { on: "you", why: "a go" } }), put(w, "Eve's", "agent", w.lake, w.eve.id), put(w, "Run", "labd", w.lake, w.ada.id)];
  w.tick(5 * 60_000);
  not.push(put(w, "Recent", "agent", w.lake, w.ada.id));
  w.tick(56 * 60_000); // the first are 61 minutes old, this one 56
  const named = (input: object) => { const said = good(w.call("task", input as Record<string, unknown>)); return [left, ...not].filter(id => said.includes(id)); };
  expect(named({ title: "New", steps: ["dig"] })).toEqual([left]);
  expect(named({ title: "New", steps: ["[x] dig"] })).toEqual([]);
  expect(named({ title: "New", end: "done" })).toEqual([left]);
  // To end what was left it needs no more than the id it was given.
  good(w.call("task", { id: left, end: "dropped" }));
  expect([w.store.task(left)!.how, named({ title: "Newer" })]).toEqual(["dropped", []]);
});

test("an agent that ticked every step is told to end the task, unless it did or said what it waits for", () => {
  const w = world(), told = (input: object) => /\bend\b/i.test(good(w.call("task", { title: "Dig", ...input })));
  expect(told({ steps: ["[x] mark", "dig"] })).toBe(false);
  expect(told({ steps: ["[x] mark", "[x] dig"] })).toBe(true);
  expect(told({ waits_on: "user", waits_for: "a look at it" })).toBe(false);
  expect(told({ waits_on: "nothing" })).toBe(true);
  expect(told({ end: "done" })).toBe(false);
});

test("an end that comes when there is nothing left to end is no mistake and changes nothing", () => {
  const w = world(), same = (input: Record<string, unknown>) => { const before = dump(w.path); good(w.call("task", input)); expect(dump(w.path)).toBe(before); };
  same({ end: "done" });
  put(w, "Eve's", "agent", w.lake, w.eve.id);
  put(w, "Note", "fetch", w.lake, w.ada.id);
  good(w.call("task", { title: "Dig", steps: ["[x] dig"], end: "done" }, w.bob));
  const { id } = w.store.tasks({ since: 0 }).find(t => t.title === "Dig")!, before = dump(w.path);
  good(w.call("task", { id, end: "done" }, w.bob));
  good(w.call("task", { end: "done" }, w.bob));
  expect(dump(w.path)).toBe(before);
  same({ end: "done" });
  for (const input of [{ end: "dropped" }, { title: "Dig deeper" }, { waits_on: "user", waits_for: "a go" }]) w.refused("task", { id, ...input }, w.bob);
});

/** An older task with a step left, and after it one whose steps are all ticked, which Fetch then ended by itself. */
const tickedOff = (w: World) => {
  good(w.call("task", { title: "Older", steps: ["[x] mark", "dig"] }));
  good(w.call("task", { title: "Dig", steps: ["[x] mark", "[x] dig"] }));
  const [older, dig] = w.store.tasks() as [Task, Task];
  w.tick(11 * 60_000);
  if (!w.store.tickOff(dig.id).ok) throw Error("not ticked off");
  return { older, id: dig.id };
};
const called = (w: World, title: string) => w.store.tasks({ since: 0 }).filter(t => t.title === title).map(t => t.id);

test("an agent that ends what Fetch had ended by itself means that one: no other task ends, none is made, no note goes, and what it says with it is kept", () => {
  const steps = ["[x] mark", "[x] dig"], more = [...steps, "[x] fill"];
  for (const input of [{}, { title: "Dig" }, { title: "Dig", steps }, { steps }, { title: "Dig", steps: more, now: "full" }, { steps: more, now: "full" }] as Record<string, unknown>[]) {
    const w = world(), { older, id } = tickedOff(w), notes = [put(w, "Ada's note", "fetch", w.lake, w.ada.id), put(w, "Anyone's note", "fetch", w.lake)];
    good(w.call("task", { ...input, end: "done" }));
    expect(w.store.task(older.id)).toEqual(older);
    expect(notes.map(n => w.store.task(n)!.how)).toEqual(["", ""]);
    expect(w.store.tasks({ since: 0 })).toHaveLength(4);
    const t = w.store.task(id)!;
    expect(t.ended).toBeGreaterThan(0);
    expect([t.how, t.steps.map(s => s.text), t.now]).toEqual(["done", input.now ? ["mark", "dig", "fill"] : ["mark", "dig"], String(input.now ?? "")]);
  }
});

test("an agent that goes on with what Fetch had ended by itself finds it open again, by its id, its title or as its newest, and once it ended that itself it stays ended", () => {
  const changes = [[{ steps: ["[x] mark", "[x] dig", "fill"] }, { steps: [{ text: "mark", done: true }, { text: "dig", done: true }, { text: "fill", done: false }] }], [{ now: "digging deeper" }, { now: "digging deeper" }], [{ waits_on: "user", waits_for: "a look" }, { waits: { on: "you", why: "a look" } }]] as const;
  for (const by of ["id", "title", "newest"]) for (const [input, kept] of changes) {
    const w = world(), { older, id } = tickedOff(w);
    good(w.call("task", { ...(by === "id" ? { id } : by === "title" ? { title: "Dig" } : {}), ...input }));
    expect(w.store.task(id)).toMatchObject({ title: "Dig", ended: 0, how: "", ...kept });
    expect(open(w)).toEqual(["Dig", "Older"]);
    good(w.call("task", { end: "failed" }));
    const over = w.store.task(id)!;
    expect(over.how).toBe("failed");
    expect(over.ended).toBeGreaterThan(0);
    w.refused("task", { id, now: "once more" });
    good(w.call("task", { title: "Dig" }));
    expect(called(w, "Dig")).toHaveLength(2);
    expect([w.store.task(id), w.store.task(older.id)]).toEqual([over, older]);
  }
});

test("what Fetch had ended by itself is its own agent's only, and for a day", () => {
  const DAY = 86_400_000, w = world(), { id } = tickedOff(w), ended = w.store.task(id)!;
  for (const input of [{ now: "digging" }, { end: "failed" }]) w.refused("task", { id, ...input }, w.eve);
  good(w.call("task", { end: "failed" }, w.eve));
  good(w.call("task", { title: "Dig", now: "digging" }, w.eve));
  expect(w.store.task(id)).toEqual(ended);
  expect(w.store.tasks().filter(t => t.agent === w.eve.id).map(t => t.title)).toEqual(["Dig"]);
  for (const [later, again] of [[DAY - 60_000, true], [DAY + 60_000, false]] as const) {
    const w = world(), { id } = tickedOff(w);
    w.tick(later);
    good(w.call("task", { title: "Dig", now: "digging" }));
    expect(w.store.tasks().filter(t => t.title === "Dig").map(t => t.id === id)).toEqual([again]);
    expect(!!w.store.task(id)!.ended).toBe(!again);
  }
});

test("a call that is refused does not open again what Fetch had ended by itself", () => {
  const w = world(), { id } = tickedOff(w);
  for (const input of [{ steps: "fill" }, { now: "x".repeat(301) }]) w.refused("task", { id, ...input });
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

test("an end without a name never ends an older task, also when it is sent twice", () => {
  for (const again of [{}, { steps: ["[x] dig"] }]) {
    const w = world();
    good(w.call("task", { title: "Older", steps: ["fill"] })); w.tick();
    good(w.call("task", { title: "Dig", steps: ["[x] dig"] })); w.tick();
    const [older, dig] = w.store.tasks().map(t => t.id) as [string, string];
    expect(w.store.tickOff(dig).ok).toBe(true);
    good(w.call("task", { end: "done", ...again }));
    good(w.call("task", { end: "done" }));
    expect([w.store.task(older)!.how, w.store.task(dig)!.how]).toEqual(["", "done"]);
    // It is its agent's own end now, so the same title is a new piece of work.
    good(w.call("task", { title: "Dig" }));
    expect(w.store.task(dig)!.how).toBe("done");
    good(w.call("task", { id: older, end: "done" }));
    expect(w.store.task(older)!.how).toBe("done");
  }
});
