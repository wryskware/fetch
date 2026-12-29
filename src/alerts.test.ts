// What the page calls the user for, and how several tabs do it together: `web/alerts.js` and `web/alarm.js` in a made-up browser (`testing/tabs.ts`).
// The states are written by hand, but for one test that takes them from a real store.
import { afterEach, expect, test } from "bun:test";
// @ts-expect-error the page's own script has no types
import { arrived, choicesFrom } from "../web/alerts.js";
import { cleanUp, rig } from "./testing/page-rig";
import { browser, type Browser, type Choices, type Tab } from "./testing/tabs";

afterEach(cleanUp);

const T0 = 1_000_000;
const question = (id: string, topic = "lake") => ({ id, topic, question: `Which ${id}?` });
const hold = (id: string, chat = "") => ({ id, in: chat, topic: "lake", why: `Really ${id}?` });
const report = (id: string, more: object = {}) => ({ id, who: "report", topic: "lake", text: `Did ${id}.`, at: T0 + 10, ...more });
const urgent = (id: string) => report(id, { urgent: true });
const brief = (id: string) => ({ id, who: "fetch", brief: true, text: `All of ${id}.`, at: T0 + 10 });
/** The page's state. Its main chat goes back to `floor`; `reports` are those on a card. */
const state = (s: { queue?: object[]; holds?: object[]; entries?: object[]; reports?: object[]; floor?: number } = {}) => ({ topics: [{ id: "lake" }, { id: "pier" }], queue: s.queue ?? [], holds: s.holds ?? [], reports: s.reports ?? [], main: { floor: s.floor ?? T0, entries: s.entries ?? [] } });
const EMPTY = state();
const FIRST: Choices & { clear: boolean } = { notify: false, sound: false, questions: true, work: false, briefs: false, clear: true };
const chosen = (c: Partial<Choices>) => ({ alerts: JSON.stringify(c) });
/** How often it called, by what was shown and by what sounded. */
const count = (b: Browser) => ({ notes: b.notes.length, sounds: b.sounds.length });
const NONE = { notes: 0, sounds: 0 }, ONCE = { notes: 1, sounds: 1 };

// ---- what it calls for ----

test("nothing calls until a way is switched on, and then what came before that doesn't", async () => {
  const b = browser(), t = await b.open(EMPTY);
  t.click();
  await b.news(state({ queue: [question("blue")], holds: [hold("buy")], entries: [urgent("fire")] }), t);
  expect([count(b), t.says]).toEqual([NONE, false]);
  t.alarm.set({ sound: true });
  expect(await t.alarm.notifications(true)).toBe(true);
  await b.pass(10_000);
  expect([count(b), t.says]).toEqual([NONE, true]);
  await b.news(state({ queue: [question("blue"), question("red")], holds: [hold("buy")], entries: [urgent("fire")] }), t);
  expect(count(b)).toEqual(ONCE);
  expect(b.notes[0]!.body).toContain("Which red?");
  expect(b.notes[0]!.body).not.toContain("blue");
});

test("once on, a question, what waits for a yes and an urgent report call; finished work and briefs only when chosen", async () => {
  const kinds = { question: state({ queue: [question("x")] }), hold: state({ holds: [hold("x")] }), urgent: state({ entries: [urgent("x")] }), work: state({ entries: [report("x")] }), brief: state({ entries: [brief("x")] }) };
  const called = async (c: Partial<Choices>) => {
    const got: string[] = [];
    for (const [kind, s] of Object.entries(kinds)) { const b = browser({ kept: chosen({ notify: true, ...c }) }); await b.news(s, await b.open(EMPTY)); if (b.notes.length) got.push(kind); }
    return got;
  };
  expect(await called({})).toEqual(["question", "hold", "urgent"]);
  expect(await called({ work: true })).toEqual(["question", "hold", "urgent", "work"]);
  expect(await called({ briefs: true })).toEqual(["question", "hold", "urgent", "brief"]);
  expect(await called({ questions: false })).toEqual([]);
});

test("saved choices that are odd or missing are as at first, each by itself", () => {
  for (const kept of [null, "", "{", "null", "7", "[]", '"notify"', '{"notify":"yes","sound":1,"questions":null,"work":{}}']) expect([kept, choicesFrom(kept)]).toEqual([kept, FIRST]);
  expect(choicesFrom('{"notify":true,"questions":0,"briefs":true}')).toEqual({ ...FIRST, notify: true, briefs: true });
});

test("what stands when the page opens, older lines and old ones that changed call for nothing; what came while the connection was lost does", async () => {
  const b = browser({ kept: chosen({ notify: true, work: true, briefs: true }) }), was = { queue: [question("old")], holds: [hold("old-act")], entries: [report("seen"), brief("morning")] };
  const t = await b.open(state(was));
  await b.pass(10_000);
  // From before where the last state began, whether it reaches further back now or not.
  await b.news(state({ ...was, entries: [report("early", { at: T0 - 5, urgent: true }), { ...report("seen"), text: "Did it, and more." }, was.entries[1]!] }), t);
  await b.news(state({ ...was, floor: T0 - 50, entries: [report("earlier", { at: T0 - 40 }), ...was.entries] }), t);
  expect(b.notes).toEqual([]);
  t.reconnects(state({ ...was, queue: [question("old"), question("missed")] }));
  await b.pass(10_000);
  expect(b.notes.map(n => n.body)).toEqual(["the lake: Which missed?"]);
});

test("over the real store: each thing that comes is found once with the chat it stands in, and an act that got its answer is no news", () => {
  const r = rig(), lake = r.topic("Lake survey"), now = () => JSON.parse(JSON.stringify(r.page.kept()));
  const act = (chat: string) => r.store.say({ who: "fetch", kind: "act", chat, text: "Told Lake survey", about: [lake.id], data: { state: "asking", do: "tell", why: "Buy it?", detail: "", words: "", act: {} } }).id;
  const first = act("");
  for (let i = 0; i < 60; i++) { r.clock.now += 1000; r.store.say({ who: "you", kind: "said", text: `line ${i}` }); }
  const before = now();
  expect(before.main.floor).toBeGreaterThan(0);
  r.clock.now += 1000;
  r.store.amend(first, { state: "done" });
  const settled = now();
  expect(arrived(before, settled)).toEqual([]);
  const asked = r.store.ask(lake.agent, { kind: "look", text: "Which blue?", options: [{ label: "A", line: "dark" }] }), done = r.store.report(lake.agent, { text: "Measured." }), fire = r.store.report(lake.agent, { text: "It burns.", urgent: true });
  if (!asked.ok || !done.ok || !fire.ok) throw Error("the store refused");
  const held = act(lake.id), given = r.store.say({ who: "fetch", kind: "brief", text: "All is well." }).id;
  r.store.say({ who: "fetch", kind: "said", text: "Noted." });
  const found = (arrived(settled, now()) as { id: string; kind: string; chat: string }[]).map(x => [x.id, x.kind, x.chat]);
  expect(found.sort()).toEqual([[asked.id, "question", lake.id], [held, "hold", lake.id], [done.id, "report", lake.id], [fire.id, "urgent", lake.id], [given, "brief", ""]].sort());
});

// ---- once ----

test("what comes close together is one call, what comes later another", async () => {
  const b = browser({ kept: chosen({ notify: true, sound: true }) }), t = await b.open(EMPTY);
  t.click();
  t.hears(state({ queue: [question("one")] }));
  await b.pass(100);
  t.hears(state({ queue: [question("one"), question("two")] }));
  await b.pass(10_000);
  expect(count(b)).toEqual(ONCE);
  for (const words of ["Which one?", "Which two?"]) expect(b.notes[0]!.body).toContain(words);
  await b.news(state({ queue: [question("one"), question("two"), question("three")] }), t);
  expect(count(b)).toEqual({ notes: 2, sounds: 2 });
});

test("several tabs tell a thing once, also one that hears of it late or was loaded anew", async () => {
  const b = browser({ kept: chosen({ notify: true, sound: true }) }), [one, two, late] = [await b.open(EMPTY), await b.open(EMPTY), await b.open(EMPTY)];
  for (const t of [one, two, late]) t.click();
  const s = state({ queue: [question("blue")] });
  await b.news(s, one, two);
  expect(count(b)).toEqual(ONCE);
  late.reconnects(s);
  await b.pass(10_000);
  one.close();
  const again = await b.open(s);
  again.click();
  await b.news(state({ queue: [question("blue")], entries: [report("x")] }), two, again);
  expect(count(b)).toEqual(ONCE);
});

test("a choice made in one tab, with the leave the browser asked for, counts in the others", async () => {
  const b = browser({ leave: "default", answer: "granted" }), one = await b.open(EMPTY), two = await b.open(EMPTY);
  expect(await one.alarm.notifications(true)).toBe(true);
  await b.flush();
  expect(two.says).toBe(true);
  one.close();
  await b.news(state({ queue: [question("blue")] }), two);
  expect(b.notes).toHaveLength(1);
});

// ---- quiet ----

test("it is quiet only where a tab that has the focus shows the thing, whichever tab that is", async () => {
  const cases: [what: string, looked: string | null, s: object, quiet: boolean][] = [
    ["a question, main chat", "", state({ queue: [question("x")] }), true],
    ["a question, its topic", "lake", state({ queue: [question("x")] }), true],
    ["a question, another topic", "pier", state({ queue: [question("x")] }), false],
    ["a question, seen without the focus", null, state({ queue: [question("x")] }), false],
    ["an urgent report, its topic", "lake", state({ entries: [urgent("x")] }), true],
    ["an act of the topic's chat, main chat", "", state({ holds: [hold("x", "lake")] }), false],
    ["an act of the topic's chat, there", "lake", state({ holds: [hold("x", "lake")] }), true],
    ["an act of the main chat, its topic", "lake", state({ holds: [hold("x")] }), false],
    ["a brief, a topic", "lake", state({ entries: [brief("x")] }), false],
    ["a question here and one elsewhere", "lake", state({ queue: [question("x"), question("y", "pier")] }), false],
  ];
  for (const [what, looked, s, quiet] of cases) for (const own of [true, false]) {
    const b = browser({ kept: chosen({ notify: true, briefs: true }) }), t = await b.open(EMPTY), other = await b.open(EMPTY), late = await b.open(EMPTY), at = own ? t : other;
    at.focus();
    at.shows(looked ?? "");
    if (looked === null) at.blur();
    // The one that isn't looked at hears of it first.
    await b.news(s, ...(own ? [other, t] : [t, other]));
    expect([what, own, count(b).notes]).toEqual([what, own, quiet ? 0 : 1]);
    // What was seen isn't told by a tab that hears of it once nobody looks any more.
    at.blur();
    late.reconnects(s);
    await b.pass(10_000);
    expect([what, own, count(b).notes]).toEqual([what, own, quiet ? 0 : 1]);
  }
});

// ---- when only another tab may sound ----

test("when only another tab may sound, that one does both, and once it is closed the first one shows it", async () => {
  const b = browser({ kept: chosen({ notify: true, sound: true }) }), mute = await b.open(EMPTY), loud = await b.open(EMPTY);
  loud.click();
  await b.flush();
  await b.news(state({ queue: [question("blue")] }), mute, loud);
  expect(count(b)).toEqual(ONCE);
  expect([b.notes[0]!.tab === loud, b.sounds[0]!.tab === loud]).toEqual([true, true]);
  loud.close();
  await b.news(state({ queue: [question("blue"), question("red")] }), mute);
  expect(count(b)).toEqual({ notes: 2, sounds: 1 });
  expect(b.notes[1]!.tab).toBe(mute);
});

test("a tab that leaves the call to one that may sound still tells it when that one is closed before it did", async () => {
  // A tab in the background gets its timers late: a second, or up to a minute.
  const b = browser({ kept: chosen({ notify: true, sound: true }) }), mute = await b.open(EMPTY), loud = await b.open(EMPTY, { lag: 5000 });
  loud.click();
  await b.flush();
  const s = state({ queue: [question("blue")] });
  mute.hears(s);
  loud.hears(s);
  await b.pass(3000);
  loud.close();
  await b.pass(120_000);
  expect(b.notes.map(n => [n.body, n.tab === mute])).toEqual([["the lake: Which blue?", true]]);
});

// ---- until it is dealt with ----

test("a question settled before the call isn't called for", async () => {
  const b = browser({ kept: chosen({ notify: true, sound: true }) }), t = await b.open(EMPTY);
  t.click();
  t.hears(state({ queue: [question("blue")], holds: [hold("buy")] }));
  await b.pass(100);
  await b.news(EMPTY, t);
  expect(count(b)).toEqual(NONE);
});

test("a notification goes once all its questions are settled, or somebody looks at the place in any tab, and not before", async () => {
  const both = state({ queue: [question("blue"), question("red")] });
  const shown = async () => { const b = browser({ kept: chosen({ notify: true }) }), t = await b.open(EMPTY), other = await b.open(EMPTY, { chat: "pier" }); await b.news(both, t, other); expect(b.standing()).toHaveLength(1); return { b, t, other, by: b.notes[0]!.tab }; };
  const one = await shown();
  await one.b.news(state({ queue: [question("red")] }), one.t, one.other);
  expect(one.b.standing()).toHaveLength(1);
  await one.b.news(EMPTY, one.t, one.other);
  expect(one.b.standing()).toHaveLength(0);
  for (const own of [true, false]) {
    const { b, t, other, by } = await shown(), at = own ? by : by === t ? other : t;
    at.shows("pier");
    at.focus();
    await b.flush();
    expect([own, b.standing().length]).toEqual([own, 1]);
    at.shows("lake");
    await b.flush();
    expect([own, b.standing().length]).toEqual([own, 0]);
  }
});

/** The question while it is snoozed, and once time brought it back at that moment. */
const snoozed = (id: string) => ({ ...question(id), later: T0 + 5000 }), returned = (id: string, back: number) => ({ ...question(id), later: 0, back });

test("a snoozed question calls nobody, not even one snoozed right after it came, and the notification of one goes away", async () => {
  const b = browser({ kept: chosen({ notify: true, sound: true }) }), t = await b.open(EMPTY);
  t.click();
  await b.news(state({ queue: [snoozed("red")] }), t);
  t.hears(state({ queue: [snoozed("red"), question("blue")] }));
  await b.pass(100);
  await b.news(state({ queue: [snoozed("red"), snoozed("blue")] }), t);
  expect(count(b)).toEqual(NONE);
  await b.news(state({ queue: [snoozed("red"), snoozed("blue"), question("green")] }), t);
  expect([b.notes.map(n => n.body), b.standing().length]).toEqual([["the lake: Which green?"], 1]);
  await b.news(state({ queue: ["red", "blue", "green"].map(snoozed) }), t);
  expect([b.notes.length, b.standing().length]).toEqual([1, 0]);
});

test("a question that time brought back calls again, each time once for all tabs, though it was told before", async () => {
  const b = browser({ kept: chosen({ notify: true, sound: true }) }), one = await b.open(EMPTY), two = await b.open(EMPTY);
  for (const t of [one, two]) t.click();
  await b.news(state({ queue: [question("blue")] }), one, two);
  expect(count(b)).toEqual(ONCE);
  for (const [i, back] of [T0 + 5000, T0 + 9000].entries()) {
    await b.news(state({ queue: [snoozed("blue")] }), one, two);
    expect(count(b)).toEqual({ notes: i + 1, sounds: i + 1 });
    await b.news(state({ queue: [returned("blue", back)] }), one, two);
    expect(count(b)).toEqual({ notes: i + 2, sounds: i + 2 });
    expect(b.notes.at(-1)!.body).toContain("Which blue?");
  }
});

test("a question the user read as it was written calls nobody, also after it was snoozed and brought back early; once time brought it back it calls", async () => {
  const b = browser({ kept: chosen({ notify: true, sound: true }) }), t = await b.open(EMPTY), read = { ...question("blue"), read: true };
  t.click();
  for (const q of [read, { ...read, later: T0 + 5000 }, { ...read, later: 0 }]) await b.news(state({ queue: [q] }), t);
  expect(count(b)).toEqual(NONE);
  // Another one beside it calls as ever.
  await b.news(state({ queue: [read, question("red")] }), t);
  expect(b.notes.map(n => n.body)).toEqual(["the lake: Which red?"]);
  await b.news(state({ queue: [{ ...read, later: T0 + 9000 }, question("red")] }), t);
  await b.news(state({ queue: [{ ...read, back: T0 + 9000 }, question("red")] }), t);
  expect(b.notes.map(n => n.body)).toEqual(["the lake: Which red?", "the lake: Which blue?"]);
});

test("a question the user brought back early doesn't call a second time", async () => {
  const b = browser({ kept: chosen({ notify: true }) }), t = await b.open(EMPTY);
  for (const s of [question("blue"), snoozed("blue"), question("blue")]) await b.news(state({ queue: [s] }), t);
  expect(b.notes).toHaveLength(1);
});

test("a question that called only when time brought it back doesn't call again when it is snoozed once more and the user brings it back early", async () => {
  // It was there when the page opened, so nothing had called for it yet.
  const b = browser({ kept: chosen({ notify: true }) }), t = await b.open(state({ queue: [question("blue")] }));
  for (const s of [snoozed("blue"), returned("blue", T0 + 5000)]) await b.news(state({ queue: [s] }), t);
  expect(b.notes).toHaveLength(1);
  for (const s of [snoozed("blue"), question("blue")]) await b.news(state({ queue: [s] }), t);
  expect(b.notes).toHaveLength(1);
});

/** Reports as the page has them: each is a line of the main chat and, until it is read, a card with these times. */
const filed = (urgent: boolean, cards: Record<string, { later?: number; back?: number } | "read">) => {
  const all = Object.keys(cards).map(id => report(id, urgent ? { urgent } : {}));
  return state({ entries: all, reports: all.flatMap(({ who, ...r }) => (cards[r.id] === "read" ? [] : [{ ...r, later: 0, ...(cards[r.id] as object) }])) });
};
const AWAY = { later: T0 + 5000 };

test("a snoozed report calls nobody, urgent or not, also when it is snoozed right after it came", async () => {
  const called: Record<string, number> = {};
  for (const urgent of [true, false]) for (const [what, at] of [["snoozed before the page hears of it", 0], ["snoozed right after", 100]] as const) {
    const b = browser({ kept: chosen({ notify: true, sound: true, work: true }) }), t = await b.open(EMPTY);
    t.click();
    if (at) { t.hears(filed(urgent, { x: {} })); await b.pass(at); }
    await b.news(filed(urgent, { x: AWAY }), t);
    called[`${urgent ? "an urgent one" : "one"} ${what}`] = b.notes.length + b.sounds.length;
  }
  expect(Object.entries(called).filter(([, n]) => n)).toEqual([]);
});

test("a report that time brought back calls again, each time once for all tabs, and not once more when it is read", async () => {
  const b = browser({ kept: chosen({ notify: true, sound: true, work: true }) }), one = await b.open(EMPTY), two = await b.open(EMPTY);
  for (const t of [one, two]) t.click();
  await b.news(filed(false, { x: {} }), one, two);
  expect(count(b)).toEqual(ONCE);
  for (const [i, back] of [T0 + 5000, T0 + 9000].entries()) {
    await b.news(filed(false, { x: AWAY }), one, two);
    expect(count(b)).toEqual({ notes: i + 1, sounds: i + 1 });
    await b.news(filed(false, { x: { back } }), one, two);
    expect(count(b)).toEqual({ notes: i + 2, sounds: i + 2 });
    expect(b.notes.at(-1)!.body).toContain("Did x.");
  }
  await b.news(filed(false, { x: "read" }), one, two);
  expect(count(b)).toEqual({ notes: 3, sounds: 3 });
});

test("a report that time brought back calls as what it is, urgent or not, under the choices for that", async () => {
  const called = async (c: Partial<Choices>) => {
    const got: string[] = [];
    for (const urgent of [true, false]) {
      const b = browser({ kept: chosen({ notify: true, ...c }) }), t = await b.open(filed(urgent, { x: AWAY }));
      await b.news(filed(urgent, { x: { back: T0 + 5000 } }), t);
      if (b.notes.length) got.push(urgent ? "urgent" : "work");
    }
    return got;
  };
  expect(await called({})).toEqual(["urgent"]);
  expect(await called({ work: true })).toEqual(["urgent", "work"]);
  expect(await called({ questions: false })).toEqual([]);
});

test("a report that called doesn't call a second time when it is snoozed and the user brings it back early, or reads it", async () => {
  for (const then of [{}, "read"] as const) {
    const b = browser({ kept: chosen({ notify: true, work: true }) }), t = await b.open(EMPTY);
    for (const x of [{}, AWAY, then]) await b.news(filed(false, { x }), t);
    expect([then, b.notes.length]).toEqual([then, 1]);
  }
});

test("a report that was there when the page opened doesn't call because it is read while it is snoozed", async () => {
  const b = browser({ kept: chosen({ notify: true, work: true }) }), t = await b.open(filed(false, { x: {} }));
  for (const x of [AWAY, "read"] as const) await b.news(filed(false, { x }), t);
  expect(b.notes.map(n => n.body)).toEqual([]);
});

test("a click leads to the tab, the chat all of it stands in and what needs the user first there", async () => {
  const cases: [string, object, { chat: string; id: string }][] = [
    ["a question", state({ queue: [question("blue")] }), { chat: "lake", id: "blue" }],
    ["an act of a topic's chat", state({ holds: [hold("buy", "lake")] }), { chat: "lake", id: "buy" }],
    ["a report and a question of one topic", state({ queue: [question("blue")], entries: [report("done")] }), { chat: "lake", id: "blue" }],
    ["questions of two topics", state({ queue: [question("blue"), question("plank", "pier")] }), { chat: "", id: "blue" }],
    ["a report", state({ entries: [report("done")] }), { chat: "lake", id: "done" }],
    ["a brief", state({ entries: [brief("day")] }), { chat: "", id: "day" }],
  ];
  for (const [what, s, place] of cases) {
    const b = browser({ kept: chosen({ notify: true, work: true, briefs: true }) }), t = await b.open(EMPTY);
    await b.news(s, t);
    b.notes[0]!.click();
    await b.flush();
    expect([what, t.visits, t.focused, b.standing().length]).toEqual([what, [place], true, 0]);
  }
});

// ---- a browser that can't, or may not yet ----

test("where notifications are missing, refused, unanswered or only a name, nothing fails and the page doesn't say that it calls", async () => {
  for (const leave of ["none", "denied", "default", "by name only"] as const) {
    const b = browser({ leave, kept: chosen({ notify: true }) }), t: Tab = await b.open(EMPTY);
    if (leave !== "by name only") expect([leave, t.says]).toEqual([leave, false]); // The other shows only when it is tried.
    await b.news(state({ queue: [question("blue")] }), t);
    expect([leave, t.says, count(b)]).toEqual([leave, false, NONE]);
    expect([leave, await t.alarm.tryNotification()]).toEqual([leave, false]);
    if (leave !== "by name only") expect([leave, await t.alarm.notifications(true)]).toEqual([leave, false]);
    // A sound still can, and then it does call.
    t.click();
    t.alarm.set({ sound: true });
    await b.flush();
    expect([leave, t.says]).toEqual([leave, true]);
    await b.news(state({ queue: [question("blue"), question("red")] }), t);
    expect([leave, count(b)]).toEqual([leave, { notes: 0, sounds: 1 }]);
  }
});

test("a page with sounds only says that it calls once it was clicked, and again over each new connection; without questions, or without sound at all, it doesn't", async () => {
  const b = browser({ kept: chosen({ sound: true }) }), t = await b.open(EMPTY), blue = state({ queue: [question("blue")] });
  await b.news(blue, t);
  expect([t.says, count(b)]).toEqual([false, NONE]);
  t.click();
  await b.flush();
  expect(t.says).toBe(true);
  t.reconnects(blue);
  expect(t.says).toBe(true);
  t.alarm.set({ questions: false, work: true });
  expect(t.says).toBe(false);
  const none = browser({ audio: false, kept: chosen({ sound: true }) }), deaf = await none.open(EMPTY);
  deaf.click();
  await none.news(blue, deaf);
  expect([deaf.says, await deaf.alarm.trySounds()]).toEqual([false, false]);
});
