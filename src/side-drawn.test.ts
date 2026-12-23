// What a press in the left bar means and what the agent's menu offers, from what was asked for. Over made-up elements, not a browser: where the menu opens,
// its keys and the keyboard's place are not covered here.
import { afterAll, beforeAll, expect, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import { morph } from "../web/dom.js";
// @ts-expect-error the page is plain JavaScript, without types
import { choices, things } from "../web/menu.js";
// @ts-expect-error the page is plain JavaScript, without types
import { drawSide } from "../web/side.js";
import { element, useDom, within, wordsIn, type Element } from "./testing/page-dom";

let end: () => void;
beforeAll(() => { end = useDom(); });
afterAll(() => end());

const step = (text: string, done = false) => ({ text, done });
const task = (more = {}) => ({ id: "bake", topic: "sky", title: "Bake the sky", steps: [] as object[], now: "", moved: Date.now(), count: null, time: null, waits: null, ended: 0, how: "", ...more });
const agent = (id: string, state: string, more = {}) => ({ id, topic: "sky", state, name: id, line: "", since: Date.now(), provider: "claude", ...more });
const world = (more = {}) => ({ projects: [{ id: "h", name: "Harbour" }], order: [], topics: [{ id: "sky", project: "h", title: "Night sky", now: "", done: false, changed: Date.now() }], queue: [], holds: [], agents: [], tasks: [], standing: { bake: "going" }, ...more });
const draw = (v: object, folds = {}, box = element("nav"), naming = "") => { morph(box, drawSide(v, { open: "", folds, hide: false, moving: "", order: null, fresh: "", naming }, () => "red")); return box; };
const all = (box: Element, what: (e: Element) => unknown) => within(box).filter(what);
/** What a press on an element is taken for: the nearest around it that says so. */
const meant = (e: Element) => { for (let at: Element | null = e; at; at = at.parent) if (at.dataset.do) return `${at.dataset.do} ${at.dataset.id}`; return ""; };
const counts = (box: Element) => all(box, e => e.dataset.do === "fold" && e.dataset.id === "steps:bake");
const OPEN = { "steps:bake": 0 }, STEPS = [step("Mix the blue", true), step("Bake the <b>far</b> shore"), step("Hang it up")];
const listed = (box: Element) => all(box, e => e.localName === "li" && e.parent!.localName === "ol");

test("a task's checklist is closed at first; the count opens and closes it, and every other place of the row opens the chat", () => {
  const v = world({ tasks: [task({ steps: STEPS })] }), shut = draw(v), open = draw(v, OPEN);
  expect([listed(shut).length, listed(open).length, listed(draw(v, { "steps:bake": 1 })).length]).toEqual([0, 3, 0]);
  for (const [box, expanded] of [[shut, "false"], [open, "true"]] as const) {
    const [count, ...more] = counts(box);
    expect([more.length, count!.localName, count!.getAttribute("aria-expanded"), wordsIn(count!).includes("1 of 3")]).toEqual([0, "button", expanded, true]);
    const row = all(box, e => e.dataset.hot === "sky")[0]!, inCount = new Set(within(count!));
    for (const e of within(row)) expect([wordsIn(e), meant(e)]).toEqual([wordsIn(e), inCount.has(e) ? "fold steps:bake" : "open sky"]);
    // The keyboard reaches only what is a button, and one inside another is none to it.
    expect(all(row, e => e.localName === "button" && meant(e) === "open sky")).toHaveLength(1);
    for (const b of all(box, e => e.localName === "button")) expect(within(b).filter(e => e.localName === "button")).toEqual([b]);
  }
});

test("the checklist tells done, current and left steps apart, and shows an agent's words as they are", () => {
  const rows = listed(draw(world({ tasks: [task({ steps: STEPS })] }), OPEN));
  expect(rows.map(wordsIn)).toEqual(["Mix the blue", "Bake the <b>far</b> shore", "Hang it up"]);
  expect(new Set(rows.map(e => e.getAttribute("class") ?? "")).size).toBe(3);
  expect(rows.flatMap(e => e.children)).toEqual([]);
});

test("news leaves an open checklist open, and its count the same button", () => {
  const box = draw(world({ tasks: [task({ steps: STEPS })] }), OPEN), [count] = counts(box);
  draw(world({ tasks: [task({ id: "other", title: "Sweep" }), task({ steps: STEPS.map(s => ({ ...s, done: true })), moved: Date.now() - 1000 })], agents: [agent("a", "working")] }), OPEN, box);
  expect(counts(box)[0]).toBe(count!);
  expect([count!.getAttribute("aria-expanded"), wordsIn(count!).includes("3 of 3"), listed(box).length]).toEqual(["true", true, 3]);
});

test("a task without steps has nothing to open, also when it was open before", () => {
  for (const more of [{}, { count: { done: 2, total: 8, unit: "maps" } }]) {
    const box = draw(world({ tasks: [task(more)] }), OPEN);
    expect([counts(box).length, listed(box).length]).toEqual([0, 0]);
  }
});

test("a line stands for an agent when exactly one is behind it, and else has the agents to unfold", () => {
  const line = (...agents: object[]) => all(draw(world({ agents }), { "agents:sky": 1 }), e => e.localName === "li" && e.getAttribute("class") === "fold");
  const [one, ...none] = line(agent("a", "idle"));
  expect([none.length, one!.dataset.agent]).toEqual([0, "a"]);
  for (const states of [["idle", "idle"], ["idle", "asleep"], ["working", "needs", "idle"]]) {
    const [fold, ...more] = line(...states.map((s, i) => agent(`a${i}`, s)));
    expect([more.length, fold!.dataset.agent, all(fold!, e => e.getAttribute("aria-expanded") === "false").map(meant)]).toEqual([0, undefined, ["fold agents:sky"]]);
  }
  const rows = all(draw(world({ agents: [agent("a", "working"), agent("b", "idle")] })), e => e.localName === "li").map(e => e.dataset.agent);
  expect(rows).toEqual(["a", "b"]);
});

test("the menu offers what makes sense for the state the agent is in", () => {
  const offers = (more: object) => (choices({ ...agent("a", "idle"), ...more }) as { how?: string }[]).map(c => c.how ?? "show").sort();
  expect(offers({})).toEqual(["rest", "show"]);
  expect(offers({ state: "asleep" })).toEqual(["rest", "show"]);
  for (const state of ["working", "needs"]) expect(offers({ state })).toEqual(["now", "rest", "show"]);
  // One that waits can be taken back or hurried; one under way can't be asked for again.
  for (const state of ["working", "needs", "idle"]) expect(offers({ state, restarts: "its agent is working" })).toEqual(["never", "now", "show"]);
  for (const state of ["working", "idle", "asleep"]) expect(offers({ state, restarts: "now" })).toEqual(["show"]);
  const told = choices({ ...agent("a", "idle"), restarts: "it bakes" }) as { how?: string; says?: string }[];
  expect(told.find(c => c.how === "never")!.says).toContain("it bakes");
});

// ---- renaming ----

/** An element as the fake keeps it: what a browser has as a property of a field is one here too. */
type Field = Element & { value: string };
const fields = (box: Element) => all(box, e => e.localName === "input") as Field[];
const DAYS = 864e5, NAME = "Night <b>sky</b>";
/** Two projects in sight and two in the line "Quiet". */
const names = () => world({
  projects: [["h", "Harbour"], ["k", "Keyboard"], ["q", "Quarry"], ["r", "Reef"]].map(([id, name]) => ({ id, name })),
  topics: [["sky", "h", NAME, 0], ["sea", "h", "Sea", 1000], ["keys", "k", "Keys", 0], ["dig", "q", "Dig", 9 * DAYS], ["fish", "r", "Fish", 9 * DAYS]].map(([id, project, title, ago]) => ({ id, project, title, now: "", done: false, changed: Date.now() - (ago as number) })),
}) as ReturnType<typeof world>;
const renaming = [["a topic", "sky", NAME], ["a project", "project:h", "Harbour"], ["a quiet project", "project:r", "Reef"]] as const;

test("the name being changed is a field that holds it, in place of its button; no other name is one, and none without a rename", () => {
  const v = names(), plain = draw(v), order = (box: Element) => all(box, e => ["button", "input"].includes(e.localName)).map(e => (e.localName === "input" ? (e as Field).value : wordsIn(e)));
  expect(fields(plain)).toEqual([]);
  for (const [what, key, name] of renaming) {
    const box = draw(v, {}, undefined, key);
    expect([what, fields(box).map(f => f.value)]).toEqual([what, [name]]);
    expect([what, order(box)]).toEqual([what, order(plain)]);
  }
});

/** What can happen elsewhere while a name is being written. */
const news: [string, (v: any) => object][] = [
  ["the same again", v => v],
  ["a task and an agent on the topic", v => ({ ...v, tasks: [task({ steps: STEPS })], agents: [agent("a", "working")] })],
  ["a question on the topic above it and a star", v => ({ ...v, queue: [{ topic: "sea" }], projects: v.projects.map((p: any) => ({ ...p, star: p.id === "k" })) })],
  ["one more quiet project before it", v => ({ ...v, projects: [...v.projects, { id: "b", name: "Barn" }], topics: [...v.topics, { id: "hay", project: "b", title: "Hay", now: "", done: false, changed: Date.now() - 9 * DAYS }] })],
  ["the quiet project before it waking up", v => ({ ...v, topics: v.topics.map((t: any) => (t.id === "dig" ? { ...t, changed: Date.now() } : t)) })],
];
for (const [what, key] of renaming) for (const [event, then] of news)
  test(`news leaves the field of ${what} the same one, with what was typed: ${event}`, () => {
    const v = names(), box = draw(v, {}, undefined, key), [field] = fields(box);
    field!.value = "Half a na";
    draw(then(v), {}, box, key);
    const after = fields(box);
    expect([after.length, after[0] === field, after[0]?.value]).toEqual([1, true, "Half a na"]);
  });

test("a topic's and a project's name with markup in it is text, and both can be renamed and given a star or lose it", () => {
  const v = names(), box = draw({ ...v, projects: [{ id: "h", name: "<i>Harbour</i>" }] });
  expect([wordsIn(box).includes(NAME), wordsIn(box).includes("<i>Harbour</i>")]).toEqual([true, true]);
  for (const b of all(box, e => e.localName === "button" && wordsIn(e) === NAME)) expect(b.children).toEqual([]);
  for (const project of [true, false]) {
    const [on, off] = [true, false].map(star => things({ id: "x", name: "X", title: "X", star }, project) as { does: string; label: string }[]);
    expect([on!.map(c => c.does), off!.map(c => c.does)]).toEqual(Array(2).fill(project ? ["rename", "folders", "star"] : ["rename", "star"]));
    expect(on!.at(-1)!.label).not.toBe(off!.at(-1)!.label);
  }
});

test("an agent's part is shown as the words they are, under the topic's first agent", () => {
  const part = "<img src=x> & the <b>map</b>", box = draw(world({ agents: [agent("p", "working", { name: part, part: true }), agent("Ada", "idle")] })), words = wordsIn(box);
  expect(words).toContain(part);
  expect(words.indexOf("Ada")).toBeGreaterThanOrEqual(0);
  expect(words.indexOf("Ada")).toBeLessThan(words.indexOf(part));
  expect(all(box, e => e.localName === "img" || (e.localName === "b" && wordsIn(e) === "map"))).toEqual([]);
});
