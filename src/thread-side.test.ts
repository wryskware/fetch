// Planning threads in the left bar, worked out by hand from docs/planning.md ("In the sidebar"): the topics of a thread's pieces hang under it and only there,
// what goes on in them shows at the thread, and how far it is. Over made-up elements, not a browser.
import { afterAll, beforeAll, expect, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import { things } from "../web/menu.js";
// @ts-expect-error the page is plain JavaScript, without types
import { drawSide, plan as sidePlan } from "../web/side.js";
import { element, useDom, within, wordsIn, type Element } from "./testing/page-dom";

let end: () => void;
beforeAll(() => { end = useDom(); });
afterAll(() => end());

const DAY = 864e5, FOLDED = { "project:h": 1 };
interface Topic { id: string; project: string; title: string; now: string; done: boolean; changed: number; kind?: string; piece?: { plan: string; n: number }; star?: boolean }
interface Shown extends Topic { needs: number; busy: boolean; kids?: Shown[] }
const topic = (id: string, more: Partial<Topic> = {}): Topic => ({ id, project: "h", title: `the ${id}`, now: "", done: false, changed: Date.now() - 1000, ...more });
/** The topic of piece `n` of the thread "pier". */
const kid = (id: string, n: number, more: Partial<Topic> = {}) => topic(id, { piece: { plan: "pier", n }, ...more });
const PIER = topic("pier", { kind: "plan" });
const piece = (id: string, n: number, topic = "") => ({ id, list: "piece", n, text: `Piece ${n}`, topic, go: topic ? 1 : 0 });
const agent = (topic: string, state = "working") => ({ id: `a-${topic}`, topic, state, name: "Ada", line: "", since: Date.now(), provider: "claude" });
type World = ReturnType<typeof world>;
const world = (over: object = {}) => ({
  projects: [{ id: "h", name: "Harbour" }, { id: "k", name: "Keyboard" }], order: [], topics: [PIER, kid("planks", 2), kid("piles", 1), topic("sea")] as Topic[], queue: [] as object[], holds: [] as object[], agents: [] as object[], tasks: [], standing: {},
  plans: { pier: { lines: [piece("P1", 1, "piles"), piece("P2", 2, "planks"), piece("P3", 3)] } } as Record<string, object>, pieces: { P1: { state: "going", says: "Working" }, P2: { state: "going", says: "Working" }, P3: { state: "draft", says: "" } } as Record<string, object>, ...over,
});
const UI = { open: "", folds: {}, hide: false, moving: "", fresh: "", naming: "" };
const draw = (v: object, ui: object = {}) => { const box = element("nav"); box.append(...drawSide(v, { ...UI, ...ui }, () => "red")); return box; };
const decided = (v: World, ui: object = {}) => sidePlan(v, { ...UI, ...ui }) as { projects: { id: string; needs: number; topics: Shown[] }[]; quiet: { id: string }[]; active?: Shown[] };
const thread = (v: World) => decided(v).projects.flatMap(p => p.topics).find(t => t.id === "pier")!;
const rows = (box: Element) => within(box).filter(e => e.dataset.topic !== undefined);
const shown = (box: Element) => rows(box).map(e => e.dataset.topic);
/** The threads and topics that stand by themselves, each with those that hang under it. */
const tree = (v: object, ui: object = {}) => {
  const box = draw(v, ui), out: Record<string, string[]> = {};
  let last = "";
  for (const e of box.children) { if (e.dataset.topic !== undefined) { last = e.dataset.topic; out[last] = []; } else for (const t of rows(e)) out[last]!.push(t.dataset.topic!); }
  return out;
};
/** A topic's own row, without those under it. */
const row = (box: Element, id: string) => { const [e, ...more] = rows(box).filter(e => e.dataset.topic === id); if (!e || more.length) throw Error(`${id} has ${e ? more.length + 1 : "no"} rows`); return e; };
const parts = (e: Element) => within(e).filter(x => x.localName === "u").map(x => x.className);

// ---- where the pieces stand ----

test("the topics of pieces hang under their thread, in the order of their numbers, and only there, whatever project they are of", () => {
  const v = world({ topics: [kid("rail", 10), kid("planks", 2, { project: "k" }), topic("keys", { project: "k" }), PIER, kid("piles", 1, { changed: Date.now() - 5000 }), topic("sea")] });
  expect(tree(v)).toEqual({ pier: ["piles", "planks", "rail"], sea: [], keys: [] });
  // What goes on in one doesn't move it.
  expect(tree({ ...v, agents: [agent("rail")], queue: [{ topic: "planks" }] }).pier).toEqual(["piles", "planks", "rail"]);
});

test("a piece whose thread isn't there stands in its own project", () => {
  const v = world({ topics: [kid("planks", 2, { project: "k" }), kid("piles", 1), topic("sea")] });
  expect(decided(v).projects.map(p => [p.id, p.topics.map(t => t.id).sort()])).toEqual([["h", ["piles", "sea"]], ["k", ["planks"]]]);
  expect(shown(draw(v)).sort()).toEqual(["piles", "planks", "sea"]);
});

test("each piece hangs under its own thread when there are two", () => {
  const bread = topic("bread", { kind: "plan" }), v = world({ topics: [PIER, bread, kid("piles", 1), kid("dough", 1, { piece: { plan: "bread", n: 1 } })] });
  expect(tree(v)).toEqual({ pier: ["piles"], bread: ["dough"] });
});

test("with the active topics first nothing stands twice and nothing is lost", () => {
  for (const agents of [[], [agent("piles")], [agent("pier")], [agent("piles"), agent("sea")]]) for (const ui of [{}, { open: "piles" }, { open: "pier", front: "planks" }])
    expect([agents.length, ui, shown(draw(world({ agents }), { active: true, ...ui })).sort()]).toEqual([agents.length, ui, ["pier", "piles", "planks", "sea"]]);
  // At work in a piece is at work in the thread, so both are among the active ones.
  expect(decided(world({ agents: [agent("piles")] }), { active: true }).active!.map(t => [t.id, t.kids!.map(k => k.id)])).toEqual([["pier", ["piles", "planks"]]]);
});

// ---- what shows at the thread ----

test("what needs the user in a piece counts at the thread, and once in the project's number", () => {
  const v = world({ queue: [{ topic: "piles" }, { topic: "pier" }, { topic: "sea" }], holds: [{ topic: "planks" }] });
  expect(thread(v).needs).toBe(3);
  for (const ui of [{}, { folds: FOLDED }]) {
    const [h] = decided(v, ui).projects;
    expect([h!.id, h!.needs]).toEqual(["h", 4]);
    const head = within(draw(v, ui)).find(e => e.dataset.key === "project:h")!;
    expect(within(head).filter(e => e.className === "count").map(wordsIn)).toEqual(["4"]);
  }
});

/** A thread's own row, with the marks on it. */
const look = (v: World) => { const e = row(draw(v), "pier"); return [wordsIn(e), ...within(e).map(x => x.className)].join("|"); };
test("the thread's row shows that a piece asks the user something", () => {
  expect(look(world({ queue: [{ topic: "piles" }], pieces: { ...world().pieces, P1: { state: "asks", says: "Asks you: Oak?" } } }))).not.toBe(look(world()));
});

test("the thread's row shows that something on a piece waits for the user's yes", () => {
  expect(look(world({ holds: [{ topic: "piles" }] }))).not.toBe(look(world()));
});

test("a thread is worked on while one of its pieces is, and comes before the topics where nothing goes on", () => {
  const old = world({ topics: [topic("sea"), { ...PIER, changed: Date.now() - 9 * DAY }, kid("piles", 1, { changed: Date.now() - 9 * DAY })] }), works = { ...old, agents: [agent("piles")] };
  expect(thread(works).busy).toBe(true);
  expect(Object.keys(tree(works))).toEqual(["pier", "sea"]);
  // Else it is among the older ones, with its piece.
  expect(Object.keys(tree(old))).toEqual(["sea"]);
});

for (const [what, topics] of [["new", world().topics], ["long at rest", world().topics.map(t => ({ ...t, changed: Date.now() - 9 * DAY }))]] as const)
  test(`the open chat and the card in front are in sight, also as a piece and with the project folded: topics ${what}`, () => {
    const seen = [];
    for (const id of ["piles", "pier", "sea"]) for (const ui of [{ open: id }, { front: id }]) for (const folds of [{}, FOLDED]) seen.push([ui, folds, shown(draw(world({ topics }), { ...ui, folds })).filter(t => t === id).length]);
    expect(seen).toEqual(seen.map(([ui, folds]) => [ui, folds, 1]));
  });

// ---- how far it is ----

test("a thread says that it is being planned until something is handed off", () => {
  for (const lines of [[], [piece("P1", 1), piece("P2", 2)]]) {
    const e = row(draw(world({ topics: [PIER], plans: { pier: { lines } }, pieces: { P1: { state: "draft", says: "" } } })), "pier");
    expect([wordsIn(e).replace("the pier", ""), parts(e)]).toEqual([expect.stringMatching(/plan/i), []]);
  }
});

test("then it has a bar with a part for each piece that was handed off, by how that one stands", () => {
  const lines = [piece("P1", 1, "piles"), piece("P2", 2, "planks"), piece("P3", 3, ""), piece("P4", 4), { ...piece("P5", 5, "x"), gone: true }, { ...piece("D1", 1), list: "decided" }];
  const v = world({ plans: { pier: { lines } }, pieces: { P1: { state: "done", says: "" }, P2: { state: "going", says: "" }, P3: { state: "waits", says: "" }, P4: { state: "draft", says: "" }, P5: { state: "going", says: "" } } }), bar = parts(row(draw(v), "pier"));
  expect([bar.length, new Set(bar).size]).toEqual([3, 3]);
  expect(wordsIn(row(draw(v), "pier"))).toContain("1 of 3");
});

test("a thread without a plan in the data, or data without any, is a row like the others", () => {
  for (const more of [{ plans: {}, pieces: {} }, { plans: undefined, pieces: undefined }]) for (const agents of [[], [agent("pier")], [agent("piles")]])
    expect(tree(world({ ...more, agents }))).toEqual({ pier: ["piles", "planks"], sea: [] });
});

// ---- beginning one ----

test("a project's menu and its place in the bar have New plan, a topic's menu has Plan; a thread, an archived topic, and what has no project, have neither", () => {
  const offers = (x: object, project: boolean) => (things(x, project) as { does: string; label: string }[]).filter(c => c.does === "plan").map(c => c.label);
  expect([offers({ id: "h", name: "Harbour" }, true), offers({ id: "", name: "Other" }, true)]).toEqual([["New plan"], []]);
  expect([offers(topic("a", { kind: "" }), false), offers(topic("a", { kind: "plan" }), false), offers(topic("a", { kind: "", done: true }), false)]).toEqual([["Plan"], [], []]);
  const box = draw(world({ topics: [topic("sea"), topic("loose", { project: "" })] }));
  expect(shown(box)).toContain("loose");
  expect(within(box).filter(e => e.dataset.do === "plan").map(e => e.dataset.id)).toEqual(["h"]);
});
