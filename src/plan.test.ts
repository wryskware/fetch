// The rules of a plan on a real store in a temporary folder: what the planner may write, what the user may change, and when a go is a go. Expectations come
// from docs/planning.md, step 1, and not from the code. What Fetch then does with the pieces is in planning.test.ts.
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { asksForGo, edit, finish, go, LISTS, nameOf, news, pieceOn, point, points, saidGo, saw, setGoal, standing, hold, write, type Line, type Written } from "./plan";
import { Store } from "./store/store";
import type { Id, Point } from "./store/types";
import { cleanUp, DAY, dump, open, random, tempFile } from "./testing/store";

afterEach(cleanUp);
const good = <T extends { ok: boolean }>(r: T) => { if (!r.ok) throw Error(JSON.stringify(r)); return r as Extract<T, { ok: true }>; };

/** A thread whose planner knows all of it. The clock moves a second with each step, so nothing happens at one moment by chance. */
function thread(first: Written = {}) {
  const path = tempFile(), { store: s, clock } = open(path), plan = s.makeTopic({ kind: "plan", title: "Lake", goal: "The lake holds water" }).id;
  const tick = () => { clock.now += 1000; };
  const t = {
    s, clock, plan, path, tick,
    write: (w: Written) => { tick(); return write(s, plan, w); },
    /** It must be refused, and leave everything as it was. */
    refused(w: Written) { tick(); const before = dump(path), r = write(s, plan, w); if (r.ok) throw Error(`not refused: ${JSON.stringify(w)}`); expect(dump(path)).toBe(before); return r.why; },
    edit: (name: string, c: Parameters<typeof edit>[2]) => { tick(); return edit(s, t.of(name).id, c); },
    of: (name: string): Point => points(s, plan, true).find(p => nameOf(p) === name)!,
    /** What stands in the plan now, by name. */
    now: () => Object.fromEntries(points(s, plan).map(p => [nameOf(p), p.text])),
    read: () => { tick(); saw(s, plan); tick(); },
    go: (...names: string[]) => { tick(); return go(s, plan, names.map(n => t.of(n).id)); },
    says: (text: string, more: object = {}) => { tick(); s.say({ who: "you", kind: "said", chat: plan, text, ...more }); },
    /** As Fetch does when it begins one: from then on it is with an agent. */
    begins(name: string, topic: Id) { tick(); s.db.set("point", t.of(name).id, { topic, line: s.say({ who: "fetch", kind: "act", chat: plan, text: "Started", about: [plan, topic], data: { state: "done", do: "piece" } }).id }); },
  };
  good(t.write(first));
  t.read();
  return t;
}
const P = (text: string, more: Line = {}): Line => ({ text, done: `${text} can be seen`, ...more });

// ---- the names ----

test("a name stays with its line and is not given again, also when the last line of a list goes", () => {
  const t = thread({ decided: [{ text: "Clay" }, { text: "Two metres" }, { text: "No fish" }], open: [{ text: "Which shore?" }], piece: [P("Dig")], parked: [{ text: "A boat" }] });
  expect(t.now()).toEqual({ D1: "Clay", D2: "Two metres", D3: "No fish", O1: "Which shore?", P1: "Dig", K1: "A boat" });
  good(t.write({ drop: ["D3"], decided: [{ id: "D1", text: "Blue clay" }, { text: "Reeds" }] }));
  good(t.edit("D4", { gone: true }));
  t.read();
  good(t.write({ decided: [{ text: "Willows" }] }));
  expect(t.now()).toMatchObject({ D1: "Blue clay", D2: "Two metres", D5: "Willows" });
  expect(Object.keys(t.now())).not.toContain("D4");
});

for (const seed of [1, 2, 3])
  test(`whatever is written, struck and put back: names keep to their lines, nothing waits in a circle, and what is refused changes nothing (seed ${seed})`, () => {
    const t = thread(), any = random(seed), names = new Map<string, Id>();
    let took = 0, no = 0;
    for (let step = 0; step < 120; step++) {
      const all = points(t.s, t.plan, true), name = () => (all.length ? nameOf(any.one(all)) : "D1"), before = JSON.stringify([all, t.s.topic(t.plan)]);
      const line = (list: string): Line => ({ ...(any.chance(.4) && { id: name() }), text: `Line ${any.below(30)}`, ...(list === "piece" && { ...(any.chance(.9) && { done: "it is there" }), ...(any.chance(.6) && { behind: name() }) }) });
      const list = any.one(LISTS), what = any.below(5), one = any.one(all.length ? all : [null]);
      t.tick();
      const r = what === 0 && one ? edit(t.s, one.id, { gone: any.chance(.5) }) : what === 1 ? write(t.s, t.plan, { drop: [name()], [list]: [line(list)] }) : write(t.s, t.plan, { [list]: [line(list), line(list)], goal: `Goal ${step}` });
      if (r.ok) took++; else { no++; expect(JSON.stringify([points(t.s, t.plan, true), t.s.topic(t.plan)])).toBe(before); }
      if (any.chance(.5)) t.read();
      const by = new Map(points(t.s, t.plan, true).map(p => [p.id, p]));
      for (const p of by.values()) {
        expect(names.get(nameOf(p)) ?? p.id).toBe(p.id);
        names.set(nameOf(p), p.id);
        const way = new Set<Id>();
        for (let q: Point | undefined = p; q; q = by.get(q.behind)) { expect(way.has(q.id)).toBe(false); way.add(q.id); }
      }
    }
    // Both ways out were taken, or this shows nothing.
    expect(Math.min(took, no)).toBeGreaterThan(10);
  });

// ---- the planner's writing ----

test("one bad line refuses all that was written with it", () => {
  const t = thread({ decided: [{ text: "Clay" }], piece: [P("Dig"), P("Fill"), P("Plant")], open: [{ text: "Which shore?" }] }), other = t.s.makeTopic({ kind: "plan", title: "Another thread" }).id;
  const bad: Written[] = [
    { piece: [{ text: "Fence it" }] }, { piece: [{ text: "Fence it", done: "  " }] }, { piece: [{ done: "a fence" }] }, { decided: [{ why: "just so" }] }, { decided: [{ id: "D9", text: "Sand" }] }, { decided: [{ id: "O1", text: "The north one" }] }, { drop: ["K1"] },
    { piece: [P("Fence it", { goes: "no such topic" })] }, { piece: [P("Fence it", { goes: other })] }, { piece: [P("Fence it", { behind: "P9" })] },
    { piece: [{ id: "P1", behind: "P1" }] }, { piece: [{ id: "P1", behind: "P2" }, { id: "P2", behind: "P1" }] }, { piece: [{ id: "P1", behind: "P3" }, { id: "P2", behind: "P1" }, { id: "P3", behind: "P2" }] }, { piece: [P("Fence it", { behind: "Gate" }), P("Gate", { behind: "Fence it" })] },
  ];
  for (const w of bad) t.refused({ title: "Another name", goal: "Another goal", drop: ["D1", ...(w.drop ?? [])], decided: [{ text: "Sand" }, ...(w.decided ?? [])], piece: [P("Pump"), ...(w.piece ?? [])] });
  // A circle that is only closed later.
  good(t.write({ piece: [{ id: "P2", behind: "P1" }, { id: "P3", behind: "P2" }] }));
  t.refused({ piece: [{ id: "P1", behind: "P3" }] });
});

test("a piece can wait for one that is written after it, by its title or its name", () => {
  const t = thread({ piece: [P("Fill", { behind: "Dig" }), P("Dig")] });
  expect(t.of("P1").behind).toBe(t.of("P2").id);
  good(t.write({ piece: [P("Plant", { behind: "P1" }), { id: "P1", behind: "" }] }));
  expect([t.of("P3").behind, t.of("P1").behind]).toEqual([t.of("P1").id, ""]);
});

test("what the user changed is not overwritten or dropped before the planner has seen it", () => {
  const t = thread({ decided: [{ text: "Two metres" }], piece: [P("Dig")] });
  good(t.edit("D1", { text: "Three metres" }));
  good(t.edit("P1", { done: "Three metres of water" }));
  good(setGoal(t.s, t.plan, "A pond"));
  for (const w of [{ decided: [{ id: "D1", text: "Four metres" }] }, { decided: [{ id: "D1", why: "it freezes" }] }, { drop: ["D1"] }] as Written[]) expect(t.refused(w)).toContain("Three metres");
  t.refused({ piece: [{ id: "P1", done: "Two metres of water" }] });
  expect(t.refused({ goal: "A sea" })).toContain("A pond");
  // What they left alone can be written meanwhile.
  good(t.write({ open: [{ text: "Which shore?" }] }));
  t.read();
  good(t.write({ goal: "A big pond", decided: [{ id: "D1", text: "Four metres" }], piece: [{ id: "P1", done: "Four metres of water" }] }));
  expect([t.now().D1, t.s.topic(t.plan)!.goal, t.of("P1").done]).toEqual(["Four metres", "A big pond", "Four metres of water"]);
});

test("a line the user struck stays away: the planner can't write to it, before or after it has seen that", () => {
  const t = thread({ decided: [{ text: "Two metres" }] });
  good(t.edit("D1", { gone: true }));
  for (let i = 0; i < 2; i++) {
    expect(t.refused({ decided: [{ id: "D1", text: "Two metres and a half" }] })).toMatch(/struck/);
    t.refused({ drop: ["D1"] });
    t.read();
  }
});

for (const [what, change] of [["struck", { gone: true }], ["changed", { text: "Three metres" }]] as const)
  test(`a planner that has not seen that a line was ${what} can't bring it back by writing its old words again`, () => {
    const t = thread({ decided: [{ text: "Two metres" }] });
    good(t.edit("D1", change));
    t.tick();
    write(t.s, t.plan, { decided: [{ text: "Two metres", why: "it freezes" }] });
    expect(Object.values(t.now())).not.toContain("Two metres");
  });

test("a piece that has its go is out of the planner's hands, and out of the user's once its agent has it", () => {
  const t = thread({ piece: [P("Dig"), P("Fill")] }), topic = t.s.makeTopic({ title: "Dig" }).id;
  good(t.go("P1"));
  t.begins("P1", topic);
  t.read();
  for (const over of [false, true]) {
    if (over) good(finish(t.s, topic, "Dug."));
    for (const w of [{ piece: [{ id: "P1", text: "Dig deeper" }] }, { piece: [{ id: "P1", done: "deeper" }] }, { piece: [{ id: "P1", brief: "use the digger" }] }, { piece: [{ id: "P1", behind: "P2" }] }, { drop: ["P1"] }] as Written[]) t.refused(w);
    const before = dump(t.path);
    for (const c of [{ text: "Dig deeper" }, { gone: true }, { gone: false }]) expect(t.edit("P1", c).ok).toBe(false);
    expect(dump(t.path)).toBe(before);
  }
  good(t.write({ piece: [{ id: "P2", text: "Fill it" }] }));
});

test("only one question is the one being asked", () => {
  const t = thread({ open: [{ text: "Which shore?", asking: true }, { text: "Which reeds?" }] });
  good(t.write({ open: [{ id: "O2", asking: true }] }));
  expect(points(t.s, t.plan).filter(p => p.asking).map(nameOf)).toEqual(["O2"]);
});

test("a topic that is a piece of one thread can't be given to another until that piece is finished", () => {
  const t = thread(), dam = t.s.makeTopic({ title: "The dam" }).id, other = t.s.makeTopic({ kind: "plan", title: "Second thread" }).id;
  good(t.write({ piece: [P("Raise the dam", { goes: dam })] }));
  // Written while nobody had it, and handed off after the other thread took it.
  good(write(t.s, other, { piece: [P("Paint the dam", { goes: "the dam" })] }));
  good(t.go("P1"));
  t.begins("P1", dam);
  const paint = points(t.s, other)[0]!;
  expect(paint.goes).toBe(dam);
  expect(go(t.s, other, [paint.id]).ok).toBe(false);
  expect(write(t.s, other, { piece: [P("Light the dam", { goes: dam })] }).ok).toBe(false);
  expect(point(t.s, paint.id)!.go).toBe(0);
  good(finish(t.s, dam, "Raised."));
  expect(go(t.s, other, [paint.id]).ok).toBe(false); // the planner may still send it back
  t.s.db.set("point", t.of("P1").id, { checked: t.clock.now });
  good(go(t.s, other, [paint.id]));
});

// ---- the user's hand ----

test("the user changes, strikes and puts back a line; an empty or endless one is refused", () => {
  const t = thread({ decided: [{ text: "Clay", why: "it holds" }] });
  good(t.edit("D1", { text: "Blue\n clay " }));
  expect(t.of("D1")).toMatchObject({ text: "Blue clay", why: "it holds", who: "you", was: "Clay" });
  good(t.edit("D1", { gone: true }));
  expect(t.now()).toEqual({});
  good(t.edit("D1", { gone: false }));
  expect(t.now()).toEqual({ D1: "Blue clay" });
  const plain = t.s.makeTopic({ title: "No thread" }).id, before = dump(t.path);
  for (const c of [{ text: " " }, { text: "x".repeat(5000) }, { why: "x".repeat(5000) }]) expect(t.edit("D1", c).ok).toBe(false);
  for (const goal of ["", " \n", "x".repeat(5000)]) expect(setGoal(t.s, t.plan, goal).ok).toBe(false);
  expect([edit(t.s, "nothing", { text: "Sand" }).ok, setGoal(t.s, plain, "Sand").ok]).toEqual([false, false]);
  expect(dump(t.path)).toBe(before);
});

test("a piece can't lose what done means by the user's hand either", () => {
  const t = thread({ piece: [P("Dig")] });
  t.edit("P1", { done: " " });
  expect(t.of("P1").done).toBe("Dig can be seen");
});

test("the planner hears once of what the user did, and never of what it did itself", () => {
  const t = thread({ decided: [{ text: "Clay" }, { text: "Two metres" }], open: [{ text: "Which shore?" }] });
  good(t.write({ parked: [{ text: "A boat" }] }));
  expect(news(t.s, t.plan)).toBe("");
  good(t.edit("D1", { text: "Blue clay" }));
  good(t.edit("D2", { gone: true }));
  t.tick();
  good(setGoal(t.s, t.plan, "A pond"));
  const said = news(t.s, t.plan);
  for (const fact of ["D1", "Blue clay", "D2", "Two metres", "A pond"]) expect(said).toContain(fact);
  for (const not of ["O1", "Which shore", "A boat"]) expect(said).not.toContain(not);
  t.read();
  expect(news(t.s, t.plan)).toBe("");
});

test("the planner hears of the user's go, and not of a start of its own as if the user had given that", () => {
  const t = thread({ decided: [{ text: "Clay" }], piece: [P("Dig"), P("Fill")] });
  good(t.go("P1"));
  t.tick();
  good(go(t.s, t.plan, [t.of("P2").id], "Clay"));
  expect(news(t.s, t.plan)).toMatch(/user gave the go for P1/);
  expect(news(t.s, t.plan)).not.toContain("P2");
});

// ---- the go ----

test("a go is taken for pieces of this plan that can begin or wait, all of them or none, and once", () => {
  const t = thread({ decided: [{ text: "Clay" }], piece: [P("Dig"), P("Fill", { behind: "Dig" }), P("Plant", { behind: "Fill" }), P("Fence")] }), other = t.s.makeTopic({ kind: "plan", title: "Second" }).id;
  good(write(t.s, other, { piece: [P("Paint")] }));
  good(t.edit("P4", { gone: true }));
  const before = dump(t.path), id = (n: string) => t.of(n).id;
  for (const ids of [[], ["nothing"], [id("P1"), points(t.s, other)[0]!.id], [id("P1"), id("D1")], [id("P1"), id("P4")], [id("P2")], [id("P1"), id("P3")]]) expect(go(t.s, t.plan, ids).ok).toBe(false);
  expect(dump(t.path)).toBe(before);
  good(t.go("P2", "P1", "P1"));
  expect(points(t.s, t.plan).filter(p => p.go).map(nameOf)).toEqual(["P1", "P2"]);
  expect([t.go("P1").ok, t.go("P2").ok]).toEqual([false, false]);
  // Its first one has the go already.
  good(t.go("P3"));
});

test("words are a go only when the user said them here or they were passed on to here, whole and lately, also before the pieces were there", () => {
  const t = thread(), lake = t.s.makeTopic({ title: "Another chat" }).id;
  const ok = (words: string) => saidGo(t.s, t.plan, words, points(t.s, t.plan).filter(p => p.list === "piece")).ok;
  t.says("Start them all, please");
  good(t.write({ piece: [P("Dig")] }));
  // They asked for the work, and only then it was written down.
  expect(ok("start them all, please")).toBe(true);
  t.tick();
  t.s.say({ who: "agent", kind: "said", chat: t.plan, text: "Shall I send it off?" });
  t.says("Begin at once", { chat: "" });
  t.says("Off you go", { chat: lake });
  t.says("Off with it now", { chat: "", about: [t.plan] });
  for (const w of ["send it off", "begin at once", "off you go", "off with it now", "never said", "", " ... ", "start them all"]) expect([w, ok(w)]).toEqual([w, false]);
  t.says("Fine, start **1** now!");
  expect([ok("fine, start 1 now"), ok("start 1"), ok("start 12"), ok("start 2")]).toEqual([true, false, false, false]);
  // A part of a sentence can say the opposite of it.
  t.says("I like it. Don't start 1 yet; look at the reeds first.");
  expect([ok("start 1"), ok("start 1 yet"), ok("don't start 1 yet"), ok("I like it. Don't start 1 yet")]).toEqual([false, false, true, true]);
  // One of the two came after the words, which have started nothing so far.
  good(t.write({ piece: [P("Fill")] }));
  expect(ok("fine, start 1 now")).toBe(true);
  for (let i = 0; i < 3; i++) t.says(`Something else, ${i}`);
  expect(ok("fine, start 1 now")).toBe(false);
});

test("words from elsewhere that were passed on are among the last three things the user said, and only for the thread they were passed to", () => {
  const t = thread({ piece: [P("Dig")] }), lake = t.s.makeTopic({ title: "Another chat" }).id;
  const ok = (words: string) => saidGo(t.s, t.plan, words, [t.of("P1")]).ok;
  const passes = (text: string, to: Id) => { t.tick(); const { id } = t.s.say({ who: "you", kind: "said", chat: "", text }); t.s.send({ topic: to, message: id, text }); };
  passes("Drain it", lake);
  passes("Yes, dig away. But be quick", t.plan);
  expect([ok("yes, dig away"), ok("dig away"), ok("drain it")]).toEqual([true, false, false]);
  t.says("How deep is the lake?");
  t.says("And the reeds?");
  expect(ok("yes, dig away")).toBe(true);
  t.says("What about fish?");
  expect(ok("yes, dig away")).toBe(false);
});

/** The planner starts pieces with the user's words, as its tool does. */
const startOn = (t: { s: Store; plan: Id; of(name: string): Point }, words: string, ...names: string[]) => { const them = names.map(t.of), r = good(saidGo(t.s, t.plan, words, them)); return go(t.s, t.plan, them.map(p => p.id), "", r.from); };
const USED: [string, (t: ReturnType<typeof thread>) => unknown][] = [["is at work", t => t.begins("P1", t.s.makeTopic({ title: "Dig" }).id)], ["the user held back since", t => good(hold(t.s, t.of("P1").id))], ["the user struck since", t => good(t.edit("P1", { gone: true }))]];
for (const [what, then] of USED) test(`words that started a piece which ${what} are no go for a piece that came into the plan after them`, () => {
  const t = thread({ piece: [P("Dig")] }), ok = (words: string, name: string) => saidGo(t.s, t.plan, words, [t.of(name)]).ok;
  t.says("Yes, do it");
  expect(ok("yes, do it", "P1")).toBe(true);
  good(startOn(t, "yes, do it", "P1"));
  then(t);
  t.tick();
  good(t.write({ piece: [P("Fill")] }));
  expect(ok("yes, do it", "P2")).toBe(false);
  t.says("Fill it as well");
  expect(ok("fill it as well", "P2")).toBe(true);
});

test("words that started a piece don't start it again once the user held it back; words they say after that do", () => {
  const t = thread({ piece: [P("Dig")] });
  t.says("Yes, do it");
  good(startOn(t, "yes, do it", "P1"));
  good(hold(t.s, t.of("P1").id));
  expect(saidGo(t.s, t.plan, "yes, do it", [t.of("P1")]).ok).toBe(false);
  t.says("Now you can");
  expect(saidGo(t.s, t.plan, "now you can", [t.of("P1")]).ok).toBe(true);
});

test("words that started nothing yet are a go for the piece they asked for, also when the button started another one meanwhile", () => {
  const t = thread({ piece: [P("Dig")] });
  t.says("Plant reeds too, go ahead");
  good(t.go("P1"));
  good(t.write({ piece: [P("Plant reeds")] }));
  expect(saidGo(t.s, t.plan, "plant reeds too, go ahead", [t.of("P2")]).ok).toBe(true);
});

/** A thread with a piece the user saw, a planner that asks on cards, and an agent on another topic. */
function carded() {
  const t = thread({ piece: [P("Dig")] }), on = (topic: Id, session: string) => t.s.seen({ provider: "claude", session, topic, name: session }).id;
  const lake = t.s.makeTopic({ title: "Another topic" }).id, planner = on(t.plan, "planner"), other = on(lake, "other");
  return { ...t, planner, other,
    asks(who = planner) { t.tick(); return good(t.s.ask(who, { kind: "direction", text: "Shall the agent start piece 1?", options: [{ label: "A", line: "Start piece 1. The reeds wait." }, { label: "B", line: "Don't start piece 1 yet." }] })).id; },
    answers(card: Id, a: Parameters<Store["answer"]>[1]) { t.tick(); good(t.s.answer(card, a)); },
    ok: (words: string) => saidGo(t.s, t.plan, words, points(t.s, t.plan).filter(p => p.list === "piece")).ok };
}

for (const [where, main] of [["in the main chat", true], ["in the thread", false]] as const) test(`the choice the user took on a card of the thread is a go like their words, answered ${where}`, () => {
  const t = carded(), chat = main ? "" : t.plan;
  t.answers(t.asks(), { option: "A", chat });
  for (const w of ["Start piece 1.", "start piece 1", "A: Start piece 1.", "A: Start piece 1. The reeds wait."]) expect([w, t.ok(w)]).toEqual([w, true]);
  // The letter alone, a part of a sentence, what the planner asked, and what they did not take.
  for (const w of ["A", "piece 1", "Shall the agent start piece 1?", "Don't start piece 1 yet.", "B: Don't start piece 1 yet."]) expect([w, t.ok(w)]).toEqual([w, false]);
  const u = carded();
  u.answers(u.asks(), { option: "B", chat: main ? "" : u.plan });
  expect([u.ok("Don't start piece 1 yet."), u.ok("start piece 1"), u.ok("Start piece 1."), u.ok("A: Start piece 1.")]).toEqual([true, false, false, false]);
});

test("the words the user wrote on a card of the thread are a go too, alone or beside a choice", () => {
  const t = carded();
  t.answers(t.asks(), { words: "Yes, dig away. But be quick" });
  expect([t.ok("yes, dig away"), t.ok("dig away"), t.ok("Start piece 1.")]).toEqual([true, false, false]);
  t.answers(t.asks(), { option: "A", words: "with the big shovel" });
  // Also all of it as one, which is how their answer reaches the planner.
  for (const w of ["with the big shovel", "Start piece 1.", t.s.waiting().at(-1)!.text]) expect([w, t.ok(w)]).toEqual([w, true]);
});

const NO_GO: [string, (t: ReturnType<typeof carded>) => void][] = [
  ["on another topic's card", t => t.answers(t.asks(t.other), { option: "A", words: "Dig away" })],
  // A card of a piece stands in its thread as well, and can be answered there.
  ["on another topic's card that was answered in this thread", t => t.answers(t.asks(t.other), { option: "A", words: "Dig away", chat: t.plan })],
  ["on a card that was taken back", t => { good(t.s.withdraw(t.asks(), t.planner)); }],
  ["on a card that was closed", t => { good(t.s.closeQuestion(t.asks(), t.plan)); }],
  ["on a card that the plan answered and not the user", t => { good(t.s.answerBy(t.asks(), { option: "A", words: "Dig away", rests: "Clay", sender: t.planner, text: "Dig away" })); }],
];
for (const [what, settle] of NO_GO) test(`no go is what stood ${what}`, () => {
  const t = carded();
  settle(t);
  t.tick();
  for (const w of ["Start piece 1.", "A: Start piece 1.", "Dig away"]) expect([w, t.ok(w)]).toEqual([w, false]);
});

test("what the user took and wrote on a card is a go for a piece that came into the plan after it too, once", () => {
  const t = carded();
  t.answers(t.asks(), { option: "A", words: "Dig away" });
  good(t.write({ piece: [P("Fill")] }));
  for (const w of ["Start piece 1.", "A: Start piece 1.", "Dig away"]) expect([w, t.ok(w)]).toEqual([w, true]);
  good(startOn(t, "Dig away", "P1", "P2"));
  good(t.write({ piece: [P("Plant")] }));
  for (const w of ["Start piece 1.", "Dig away"]) expect([w, saidGo(t.s, t.plan, w, [t.of("P3")]).ok]).toEqual([w, false]);
});

test("a choice on a card is a go only while it is among the last three things the user said there", () => {
  const t = carded();
  t.answers(t.asks(), { option: "A" });
  t.says("How deep is the lake?");
  t.says("And the reeds?");
  expect(t.ok("Start piece 1.")).toBe(true);
  t.says("What about fish?");
  expect(t.ok("Start piece 1.")).toBe(false);
});

test("a question asks for the go when it asks leave to begin, and not when it only speaks of a start or of a piece", () => {
  const leave = [{ line: "Start it now." }, { line: "Leave it for now; nothing runs." }], ways = [{ line: "In the harbour, by day." }, { line: "At sea, in a storm." }];
  for (const text of ["Shall the agent begin the three that are left: sluice, pier and boats?", "Should agents build and check two more pieces?", "Will you start pieces 4, 5 and 6, with the button?", "May the water work begin?", "Should I hand piece 2 to an agent now?"]) expect([text, asksForGo({ text, options: leave }), asksForGo({ text, options: [] })]).toEqual([text, true, true]);
  for (const [text, options] of [["Should the game start in the harbour or at sea?", ways], ["Which piece should start first?", ways], ["May the world drop below normal speed?", leave], ["Should the wall of piece 4 be clay?", leave], ["When does the storm begin?", []]] as const) expect([text, asksForGo({ text, options: [...options] })]).toEqual([text, false]);
});

test("a piece is finished once, by the topic it is", () => {
  const t = thread({ piece: [P("Dig"), P("Fill")] }), topic = t.s.makeTopic({ title: "Dig" }).id;
  expect(finish(t.s, topic, "Dug.").ok).toBe(false);
  good(t.go("P1", "P2"));
  t.begins("P1", topic);
  expect(pieceOn(t.s, topic)?.id).toBe(t.of("P1").id);
  good(finish(t.s, topic, "Dug."));
  expect(finish(t.s, topic, "Dug again.").ok).toBe(false);
  expect([!!t.of("P1").over, !!t.of("P2").over]).toEqual([true, false]);
  expect(t.s.chat(topic).filter(m => m.kind === "report").map(m => m.text)).toEqual(["Dug."]);
});

// ---- the file ----

test("a file from the version before opens with all it had, its topics are no planning threads, and it can hold a plan", () => {
  const path = tempFile(), old = new Store(path, () => 1_000_000), topic = old.makeTopic({ title: "Lake", goal: "It holds water.", from: "x", folder: "/w/lake" }).id, agent = old.seen({ provider: "claude", session: "a", topic, name: "Ada" }).id;
  const card = good(old.ask(agent, { kind: "chore", text: "Dig?" })).id, said = old.say({ who: "you", kind: "said", chat: topic, text: "Take the north shore" }).id, sent = old.send({ topic, agent, text: "And dig." });
  old.launched(7, topic);
  old.keep("bar", { order: [], stars: [topic] });
  old.close();
  const file = new Database(path);
  file.exec("drop index point_topic; drop table point; alter table topic drop column kind; alter table question drop column held; alter table question drop column note; alter table question drop column rests; pragma user_version = 5");
  file.close();
  const without = (s: string) => (JSON.parse(s) as [string, Record<string, unknown>[]][]).filter(([t]) => t !== "point").map(([t, rows]) => [t, rows.map(({ kind, ...r }) => (t === "topic" ? r : t === "question" ? (({ held, note, rests, ...q }) => ({ ...q, kind }))(r) : { ...r, kind }))]), before = without(dump(path));
  for (let i = 0; i < 2; i++) {
    const s = new Store(path, () => 1_000_000 + DAY);
    try {
      expect(without(dump(path))).toEqual(before);
      expect(s.topic(topic)).toMatchObject({ title: "Lake", goal: "It holds water.", folder: "/w/lake", kind: "" });
      expect([s.open().map(q => q.id), s.message(said)?.text, s.waiting().map(d => d.id)]).toEqual([[card], "Take the north shore", [sent]]);
      expect(write(s, topic, { decided: [{ text: "Clay" }] }).ok).toBe(false);
    } finally { s.close(); }
  }
  const s = new Store(path);
  try {
    const plan = s.makeTopic({ kind: "plan", title: "Pond" }).id;
    good(write(s, plan, { decided: [{ text: "Clay" }] }));
    expect(points(s, plan).map(nameOf)).toEqual(["D1"]);
  } finally { s.close(); }
});

test("taking a piece back, or striking it, takes back those that would wait for it: none begins before it", () => {
  for (const how of ["take back", "strike"]) {
    const t = thread({ piece: [P("Dig"), P("Fill", { behind: "Dig" }), P("Plant", { behind: "Fill" }), P("Bench")] });
    good(t.go("P1", "P2", "P3", "P4"));
    t.tick();
    good(how === "strike" ? t.edit("P1", { gone: true }) : hold(t.s, t.of("P1").id));
    expect([how, ["P1", "P2", "P3", "P4"].map(n => standing(t.s, t.of(n)).state)]).toEqual([how, ["draft", "draft", "draft", "starts"]]);
  }
});
