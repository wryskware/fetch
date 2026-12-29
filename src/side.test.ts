// The left bar, worked out by hand from docs/design.md ("The left bar", "What is happening"): what stands where, what folds, what counts, and how far a task
// is said to be. Only what `plan` and `taskLine` decide; how it is drawn is not covered here.
import { expect, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import * as side from "../web/side.js";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, NOW = Date.UTC(2030, 0, 10, 12);
interface Topic { id: string; project: string; title: string; done: boolean; changed: number; star?: boolean }
interface Shown extends Topic { needs: number; tasks: { id: string }[]; more: number; agents: { fold?: string; rows?: { id: string }[]; more?: string } | null; of?: string }
interface Group { id: string; name: string; needs: number; topics: Shown[]; older: number; shut?: boolean }
const steps = (done: number, of: number) => Array.from({ length: of }, (_, i) => ({ text: `step ${i + 1}`, done: i < done }));
const topic = (id: string, project: string, ago = HOUR, more = {}): Topic => ({ id, project, title: `the ${id}`, done: false, changed: NOW - ago, ...more });
const agent = (id: string, topic: string, state: string) => ({ id, topic, state, name: id, line: "", since: NOW });
const task = (id: string, topic: string, more = {}) => ({ id, topic, title: id, steps: [] as { text: string; done: boolean }[], now: "", moved: NOW, count: null, time: null, waits: null, ended: 0, how: "", ...more });
/** A world where nothing goes on, with what a test puts in it. */
const world = (over = {}) => ({ projects: [{ id: "k", name: "Keyboard" }, { id: "h", name: "Harbour" }] as { id: string; name: string; star?: boolean }[], order: [] as string[], topics: [] as Topic[], queue: [] as object[], holds: [] as object[], agents: [] as object[], tasks: [] as object[], standing: {}, ...over });
const plan = (v: ReturnType<typeof world>, ui: { open?: string; folds?: Record<string, number>; hide?: boolean; moving?: string; front?: string; active?: boolean } = {}): { projects: Group[]; quiet: Group[]; active?: Shown[] } => side.plan(v, { open: "", folds: {}, hide: false, ...ui }, NOW);
const ids = (g?: { topics: Topic[] }) => g?.topics.map(t => t.id);
const by = (p: ReturnType<typeof plan>, id: string) => p.projects.find(g => g.id === id);
const FOLD = 1, SHOW = 0;

// ---- projects ----

test("each project keeps its place whatever happens in it, and topics without one stand under Other, last", () => {
  const topics = [topic("tilt", "k", 3 * HOUR), topic("loose", "", MIN), topic("sky", "h", 2 * HOUR)];
  const places = [{}, { queue: [{ topic: "tilt" }] }, { agents: [agent("a", "sky", "working")] }, { topics: topics.map(t => ({ ...t, changed: NOW - (t.id === "tilt" ? 0 : HOUR) })).reverse() }, { projects: world().projects.toReversed() }]
    .map(over => plan(world({ topics, ...over })).projects.map(g => g.name));
  for (const p of places) expect(p).toEqual(["Harbour", "Keyboard", "Other"]);
});

test("a project where nothing happens is only a name at the bottom, until something does or the user unfolds it", () => {
  const topics = [topic("old", "h", 3 * DAY), topic("over", "h", HOUR, { done: true }), topic("tilt", "k")], v = world({ topics, agents: [agent("a", "old", "asleep")] });
  const p = plan(v);
  expect([p.projects.map(g => g.name), p.quiet.map(g => g.name)]).toEqual([["Keyboard"], ["Harbour"]]);
  const shown = plan(v, { folds: { "project:h": SHOW } });
  expect([shown.projects.map(g => g.name), shown.quiet]).toEqual([["Harbour", "Keyboard"], []]);
  expect(ids(by(shown, "h"))).toEqual(["old"]); // not one more fold inside, and what is done is not there
  for (const over of [{ queue: [{ topic: "old" }] }, { holds: [{ topic: "over" }] }, { agents: [agent("a", "old", "working")] }, { tasks: [task("t", "old")], standing: { t: "going" } }]) expect(plan({ ...v, ...over }).quiet).toEqual([]);
});

test("a project the user folded stays folded while things happen in it, and still says how much waits there", () => {
  const v = world({ topics: [topic("sky", "h"), topic("sea", "h")], queue: [{ topic: "sky" }, { topic: "sea" }], agents: [agent("a", "sky", "working")] }), h = by(plan(v, { folds: { "project:h": FOLD } }), "h")!;
  expect([ids(h), h.needs]).toEqual([[], 2]);
});

test("projects stand as the user put them; one that is new comes after those by its name, and Other last unless it was given a place", () => {
  const projects = [{ id: "k", name: "Keyboard" }, { id: "h", name: "Harbour" }, { id: "a", name: "attic" }, { id: "z", name: "Zoo" }], topics = ["k", "h", "a", "z", ""].map(p => topic(`in ${p}`, p)), names = (order: string[]) => plan(world({ projects, topics, order })).projects.map(g => g.name);
  expect(names([])).toEqual(["attic", "Harbour", "Keyboard", "Zoo", "Other"]);
  expect(names(["z", "h"])).toEqual(["Zoo", "Harbour", "attic", "Keyboard", "Other"]);
  expect(names(["k", "", "gone", "a"])).toEqual(["Keyboard", "Other", "attic", "Harbour", "Zoo"]);
});

test("a project with a star comes before those without one and is never among the quiet; those with one keep the user's order", () => {
  const projects = [{ id: "k", name: "Keyboard", star: true }, { id: "h", name: "Harbour" }, { id: "z", name: "Zoo", star: true }], topics = [topic("tilt", "k", 30 * DAY), topic("sky", "h", MIN), topic("ape", "z", MIN), topic("loose", "")];
  const p = plan(world({ projects, topics, order: ["", "h", "z", "k"] }));
  expect([p.projects.map(g => g.name), p.quiet]).toEqual([["Zoo", "Keyboard", "Other", "Harbour"], []]);
  expect(by(p, "k")!.older).toBe(1); // what is old in it is still told
});

test("a topic with a star comes first in its project and is in sight however old, or done", () => {
  const topics = [topic("new", "h", MIN), topic("asks", "h"), topic("old", "h", 40 * DAY, { star: true }), topic("older", "h", 40 * DAY)], h = by(plan(world({ topics, queue: [{ topic: "asks" }] })), "h")!;
  expect([ids(h), h.older]).toEqual([["old", "asks", "new"], 1]);
  expect(ids(by(plan(world({ topics: [topic("over", "h", 40 * DAY, { star: true, done: true })] })), "h"))).toEqual(["over"]);
});

test("a topic that is done is nowhere, unless it is open, has a star or something goes on there", () => {
  const v = world({ topics: [topic("over", "h", MIN, { done: true }), topic("new", "h", MIN)] }), shown = (over = {}, ui = {}) => { const h = by(plan({ ...v, ...over }, ui), "h")!; return [ids(h)!.includes("over"), h.older]; };
  expect(shown()).toEqual([false, 0]);
  expect(shown({}, { folds: { "older:h": SHOW } })).toEqual([false, 0]);
  expect(shown({ agents: [agent("a", "over", "idle")], tasks: [task("t", "over")], standing: { t: "stopped" } })).toEqual([false, 0]);
  for (const over of [{ queue: [{ topic: "over" }] }, { holds: [{ topic: "over" }] }, { agents: [agent("a", "over", "working")] }, { tasks: [task("t", "over")], standing: { t: "going" } }]) expect(shown(over)).toEqual([true, 0]);
  expect(shown({}, { open: "over" })).toEqual([true, 0]);
  // A project with nothing else in it is not there either.
  expect(plan(world({ topics: [topic("over", "h", MIN, { done: true })] }))).toEqual({ projects: [], quiet: [] });
});

test("while a project is moved every project is only its name, the quiet ones too, in the same order", () => {
  const topics = [topic("tilt", "k", 30 * DAY), topic("sky", "h"), topic("loose", "")], v = world({ topics, order: ["k", "h"], queue: [{ topic: "sky" }], agents: [agent("a", "sky", "working")] });
  for (const ui of [{}, { open: "sky", folds: { "project:h": SHOW, "project:k": FOLD } }]) {
    const p = plan(v, { ...ui, moving: "project:h" });
    expect([p.projects.map(g => [g.name, ids(g), g.older, g.shut]), p.quiet]).toEqual([["Keyboard", "Harbour", "Other"].map(n => [n, [], 0, true]), []]);
  }
});

// ---- topics ----

test("in a project come those that wait for the user, then those worked on, then the others, the last heard of first", () => {
  const v = world({ topics: ["quiet", "works", "asks", "newer", "held", "busy"].map((id, i) => topic(id, "h", id === "newer" ? MIN : (i + 2) * HOUR)), queue: [{ topic: "asks" }], holds: [{ topic: "held" }], agents: [agent("a", "works", "working"), agent("b", "asks", "working"), agent("c", "quiet", "idle")], tasks: [task("t", "busy")], standing: { t: "going" } });
  const got = ids(by(plan(v), "h"))!;
  expect([got.slice(0, 2).sort(), got.slice(2, 4).sort(), got.slice(4)]).toEqual([["asks", "held"], ["busy", "works"], ["newer", "quiet"]]);
});

test("topics that wait or are worked on do not change places as they move, or when more waits in one", () => {
  const at = (...ago: number[]) => ["a", "b", "c", "d"].map((id, i) => topic(id, "h", ago[i]! * MIN)), queue = [{ topic: "a" }, { topic: "b" }], agents = [agent("x", "c", "working"), agent("y", "d", "working")];
  const orders = [plan(world({ topics: at(1, 2, 3, 4), queue, agents })), plan(world({ topics: at(4, 3, 2, 1).reverse(), queue: [...queue, { topic: "a" }], agents: agents.toReversed() })), plan(world({ topics: at(2, 1, 1, 2), queue: [...queue, { topic: "b" }], agents }))].map(p => ids(by(p, "h")));
  expect(orders[0]!.slice(0, 2).sort()).toEqual(["a", "b"]);
  expect([orders[1], orders[2]]).toEqual([orders[0], orders[0]]);
});

test("topics that were quiet for two days fold into a count, which the user can open; one that is done is not even counted; one that waits or is worked on is in sight", () => {
  const v = world({ topics: [topic("new", "h", DAY), topic("just", "h", 2 * DAY - MIN), topic("quiet", "h", 2 * DAY + MIN), topic("done", "h", MIN, { done: true }), topic("asks", "h", 9 * DAY), topic("works", "h", 9 * DAY, { done: true })], queue: [{ topic: "asks" }], agents: [agent("a", "works", "working"), agent("b", "quiet", "idle")] });
  const h = by(plan(v), "h")!;
  expect([ids(h), h.older]).toEqual([["asks", "works", "new", "just"], 1]);
  expect(ids(by(plan(v, { folds: { "older:h": SHOW } }), "h"))!.sort()).toEqual(["asks", "just", "new", "quiet", "works"]);
});

test("the topic whose chat is open is in sight wherever it is, and only it for that", () => {
  const topics = [topic("new", "h"), topic("old", "h", 9 * DAY), topic("older", "h", 10 * DAY), topic("over", "h", 9 * DAY, { done: true }), topic("still", "k", 9 * DAY), topic("stiller", "k", 9 * DAY)], v = world({ topics });
  expect(ids(by(plan(v, { open: "old" }), "h"))).toEqual(["new", "old"]);
  expect(ids(by(plan(v, { open: "over" }), "h"))).toEqual(["new", "over"]);
  for (const open of ["old", "over", "new"]) expect(ids(by(plan(v, { open, folds: { "project:h": FOLD, "older:h": FOLD } }), "h"))).toEqual([open]);
  // Also in a project that is otherwise only a name at the bottom.
  for (const folds of [{}, { "project:k": FOLD }] as Record<string, number>[]) expect(ids(by(plan(v, { open: "still", folds }), "k"))).toEqual(["still"]);
});

test("the topic of the card in front has a row wherever it is, and only it for that; with another card in front its own is gone again", () => {
  const topics = [topic("new", "h"), topic("old", "h", 9 * DAY), topic("older", "h", 10 * DAY), topic("over", "h", 9 * DAY, { done: true }), topic("still", "k", 9 * DAY), topic("stiller", "k", 9 * DAY)], v = world({ topics });
  const rows = (ui: Parameters<typeof plan>[1]) => { const p = plan(v, ui); return [ids(by(p, "h")), ids(by(p, "k")), p.quiet.map(g => g.id)]; };
  const before = rows({});
  expect(before).toEqual([["new"], undefined, ["k"]]);
  expect(rows({ front: "old" })).toEqual([["new", "old"], undefined, ["k"]]);
  expect(rows({ front: "over" })).toEqual([["new", "over"], undefined, ["k"]]);
  expect(rows({ front: "still" })).toEqual([["new"], ["still"], []]);
  expect(rows({ front: "new" })).toEqual(before);
  for (const front of ["old", "over", "new"]) expect(rows({ front, folds: { "project:h": FOLD } })).toEqual([[front], undefined, ["k"]]);
  expect(rows({ front: "still", folds: { "project:k": FOLD } })).toEqual([["new"], ["still"], []]);
  // The chat on the screen keeps its row beside it.
  expect(rows({ front: "older", open: "old" })).toEqual([["new", "old", "older"], undefined, ["k"]]);
});

// ---- active topics first ----

/** Work in every kind of place: a project in sight, one that is folded, one with nothing else but old topics, one with nothing else at all, and in no project. */
const busyWorld = () => world({
  projects: [["h", "Harbour"], ["k", "Keyboard"], ["q", "Quarry"], ["r", "Reef"], ["s", "Solo"]].map(([id, name]) => ({ id: id!, name: name! })),
  topics: [topic("sky", "h", 9 * DAY), topic("over", "h", HOUR, { done: true }), topic("sea", "h"), topic("rest", "h"), topic("dusty", "h", 9 * DAY), topic("keys", "k"), topic("tilt", "k"), topic("dig", "q", 9 * DAY), topic("pit", "q", 9 * DAY), topic("fish", "r"), topic("crab", "r"), topic("one", "s"), topic("loose", "")],
  agents: [...["over", "tilt", "dig", "fish", "one", "loose"].map(t => agent(`on ${t}`, t, "working")), agent("i", "rest", "idle"), agent("n", "keys", "needs")],
  tasks: [task("bake", "sky"), task("held", "rest", { waits: { on: "job", why: "the bake" } }), task("left", "keys")], standing: { bake: "going", held: "waiting", left: "stopped" },
  queue: [{ topic: "sky" }, { topic: "sky" }, { topic: "sea" }, { topic: "fish" }, { topic: "crab" }, { topic: "crab", later: NOW + HOUR }, { topic: "" }], holds: [{ topic: "loose" }, { topic: "sea" }],
});
const FOLDED = { "project:r": FOLD };

test("with the active ones first, every topic that is worked on stands there with its project's name, wherever it is from, and all others stay in their projects", () => {
  const p = plan(busyWorld(), { active: true, folds: FOLDED });
  expect(Object.fromEntries(p.active!.map(t => [t.id, t.of || ""]))).toEqual({ sky: "Harbour", over: "Harbour", tilt: "Keyboard", dig: "Quarry", fish: "Reef", one: "Solo", loose: "" });
  expect(p.active).toHaveLength(7);
  // A project whose topics are all active is not there; one with only old ones left is, and says how many.
  expect(p.projects.map(g => [g.id, ids(g), g.older])).toEqual([["h", ["sea", "rest"], 1], ["k", ["keys"], 0], ["q", [], 1], ["r", [], 0]]);
  expect(p.quiet).toEqual([]);
});

test("with the active ones first no topic is there twice or lost, and what waits for the user is counted once, at its project or on its topic", () => {
  const v = busyWorld(), open = Object.fromEntries(v.projects.flatMap(p => [[`project:${p.id}`, SHOW], [`older:${p.id}`, SHOW]]));
  for (const front of ["", "dig", "pit", "crab"]) {
    const p = plan(v, { active: true, folds: open, front });
    expect([...p.active!, ...p.projects.flatMap(g => g.topics)].map(t => t.id).sort()).toEqual(v.topics.map(t => t.id).sort());
  }
  const p = plan(v, { active: true, folds: FOLDED });
  expect(Object.fromEntries(p.active!.filter(t => t.needs).map(t => [t.id, t.needs]))).toEqual({ sky: 2, fish: 1, loose: 1 });
  expect(Object.fromEntries(p.projects.map(g => [g.id, g.needs]))).toEqual({ h: 2, k: 0, q: 0, r: 1 });
});

test("the active topics keep their order as they move and however they are told, those with a star first", () => {
  const at = (...ago: number[]) => ["a", "b", "c", "d"].map((id, i) => topic(id, i % 2 ? "h" : "k", ago[i]! * MIN, { star: id === "b" })), agents = ["a", "b", "c", "d"].map(t => agent(`on ${t}`, t, "working"));
  const orders = [world({ topics: at(1, 2, 3, 4), agents }), world({ topics: at(4, 3, 2, 1), agents }), world({ topics: at(2, 4, 1, 3).reverse(), agents: agents.toReversed() }), world({ topics: at(1, 2, 3, 4), agents, order: ["k", "h"] })].map(v => plan(v, { active: true }).active!.map(t => t.id));
  expect([orders[0]![0], orders[0]!.toSorted()]).toEqual(["b", ["a", "b", "c", "d"]]);
  expect(orders.slice(1)).toEqual([orders[0]!, orders[0]!, orders[0]!]);
});

test("without the active ones first there is no list of them, nor while a project is moved: then every project has its place to be moved to", () => {
  const v = busyWorld(), off = plan(v, { active: false, folds: FOLDED });
  expect("active" in off).toBe(false);
  expect(off).toEqual(plan(v, { folds: FOLDED }));
  expect(ids(by(off, "s"))).toEqual(["one"]);
  const moved = plan(v, { active: true, moving: "project:h" });
  expect(moved).toStrictEqual(plan(v, { moving: "project:h" }));
  expect(moved.projects.map(g => g.id)).toEqual(["h", "k", "q", "r", "s", ""]);
  expect(plan(world(), { active: true })).toEqual({ active: [], projects: [], quiet: [] });
});

test("a count has only what waits for the user", () => {
  const topics = [topic("sky", "h"), topic("sea", "h")], tasks = [task("t", "sea", { waits: { on: "agent", why: "the bake" } })];
  const none = by(plan(world({ topics, tasks, standing: { t: "waiting" }, agents: [agent("a", "sky", "working"), agent("b", "sea", "idle")] })), "h")!;
  expect([none.needs, none.topics.map(t => t.needs)]).toEqual([0, [0, 0]]);
  // One about no topic waits in the main chat and counts in no project.
  const h = by(plan(world({ topics, queue: [{ topic: "sky" }, { topic: "sky" }, { topic: "" }], holds: [{ topic: "sky" }, { topic: "sea" }, { topic: "" }] })), "h")!;
  expect([h.needs, Object.fromEntries(h.topics.map(t => [t.id, t.needs]))]).toEqual([4, { sky: 3, sea: 1 }]);
});

test("a snoozed question counts nowhere: its topic doesn't wait for the user, nor does its project, and is not in sight for it", () => {
  const topics = [topic("sky", "h"), topic("sea", "h"), topic("old", "h", 9 * DAY)], later = NOW + HOUR;
  const h = by(plan(world({ topics, queue: [{ topic: "sky", later }, { topic: "sea", later }, { topic: "sea", later: 0 }, { topic: "old", later }] })), "h")!;
  expect([h.needs, h.topics.map(t => [t.id, t.needs]), h.older]).toEqual([1, [["sea", 1], ["sky", 0]], 1]);
  expect(plan(world({ topics: [topic("old", "h", 9 * DAY)], queue: [{ topic: "old", later }] })).quiet.map(g => g.name)).toEqual(["Harbour"]);
});

// ---- tasks and agents under a topic ----

/** What the one topic there is looks like with these tasks under it. */
const under = (tasks: object[], standing = {}) => by(plan(world({ topics: [topic("sky", "h")], tasks, standing })), "h")!.topics[0]! as Shown & { busy: boolean };

test("a topic shows up to three tasks with something left to do, the one that moved last first, and none that is over", () => {
  const over = [task("over", "sky", { ended: NOW - MIN, how: "done" }), task("ticked", "sky", { steps: steps(3, 3) })], going = ["d", "b", "a", "e", "c"].map(id => task(id, "sky", { steps: steps(1, 3), moved: NOW - "abcde".indexOf(id) * MIN - MIN }));
  const many = under([...over, ...going]), few = under([...over, going[2]!]);
  expect([many.tasks.map(t => t.id), many.more]).toEqual([["a", "b", "c"], 2]);
  expect([few.tasks.map(t => t.id), few.more]).toEqual([["a"], 0]);
  const ended = under([task("first", "sky", { ended: NOW - 2 * HOUR, how: "done" }), task("last", "sky", { ended: NOW - HOUR, how: "failed" }), task("mid", "sky", { ended: NOW - 1.5 * HOUR, how: "dropped" })], { first: "done", last: "failed", mid: "dropped" });
  expect([ended.tasks, ended.more]).toEqual([[], 0]);
});

test("a task whose steps are all ticked is there only while it waits, and else its topic is not worked on, also while its agent still is", () => {
  const see = (done: number, standing: string) => { const t = under([task("t", "sky", { steps: steps(done, 2) })], { t: standing }); return [t.tasks.length, t.more, t.busy]; };
  expect([see(2, "waiting"), see(2, "going"), see(2, "stopped")]).toEqual([[1, 0, false], [0, 0, false], [0, 0, false]]);
  expect([see(1, "going"), see(1, "stopped")]).toEqual([[1, 0, true], [1, 0, false]]);
  // One without steps has none left to tick, and is not over for that.
  expect(under([task("t", "sky")], { t: "going" }).busy).toBe(true);
});

test("a task nobody is on that has not moved for more than a day is out of sight until it moves; one that waits or goes stays, however old", () => {
  const there = (standing: string, ago: number) => under([task("t", "sky", { steps: steps(1, 2), moved: NOW - ago })], { t: standing }).tasks.length;
  expect([there("stopped", DAY + MIN), there("stopped", DAY - MIN), there("stopped", 0)]).toEqual([0, 1, 1]);
  expect([there("waiting", 30 * DAY), there("going", 30 * DAY)]).toEqual([1, 1]);
});

test("agents have rows while one works or needs a hand, else one line; what the user folded or unfolded stays so, and all can be hidden", () => {
  const show = (states: string[], ui = {}) => by(plan(world({ topics: [topic("sky", "h")], agents: states.map((s, i) => agent(`a${i}`, "sky", s)) }), ui), "h")!.topics[0]!.agents;
  expect(show(["idle", "working"])!.rows!.map(a => a.id)).toEqual(["a1", "a0"]);
  expect(show(["needs"])!.rows).toHaveLength(1);
  expect(show(["idle"])).toEqual({ fold: "1 agent, resting" });
  expect(show(["idle", "asleep"])!.fold).toBeTruthy();
  expect(show(["working"], { folds: { "agents:sky": FOLD } })!.fold).toBeTruthy();
  expect(show(["idle"], { folds: { "agents:sky": SHOW } })!.rows).toHaveLength(1);
  expect(show(["asleep", "asleep"])).toBeNull(); // nothing to say of them
  expect(show(["working", "needs"], { hide: true, folds: { "agents:sky": SHOW } })).toBeNull();
  expect(show([])).toBeNull();
});

test("an agent called like its topic goes by its provider", () => {
  const name = (name: string, provider: string) => side.nameOf({ name, provider }, "Night sky");
  expect([name("night sky", "claude"), name("", "codex"), name("Opus high", "claude")]).toEqual(["Claude", "Codex", "Opus high"]);
});

// ---- how far a task is ----

type Drawn = { bar: { steps?: string[]; part?: number; time?: number } | null; much: string; says: string; look: string };
const line = (more: object, standing: string): Drawn => side.taskLine(task("t", "sky", more), standing, NOW);

test("steps are a bar in as many parts, how many are done, and the one it is on", () => {
  const l = line({ steps: steps(3, 7) }, "going");
  expect(l.bar).toEqual({ steps: ["on", "on", "on", "now", "", "", ""] });
  expect(l.much).toBe("3 of 7");
  expect(l.says).toContain("step 4");
  // Nobody is on the next step of one that stands still.
  for (const how of ["stopped", "waiting"]) expect(line({ steps: steps(3, 7) }, how).bar!.steps).not.toContain("now");
});

test("a count is a plain bar as long as it is measured, and none without a total", () => {
  const l = line({ count: { done: 25, total: 200, unit: "maps" } }, "going");
  expect([l.bar, l.much]).toEqual([{ part: 0.125 }, "25 of 200 maps"]);
  expect(line({ count: { done: 12, total: 10, unit: "" } }, "going").bar).toEqual({ part: 1 });
  expect(line({ count: { done: 3, total: 0, unit: "" } }, "going").bar).toBeNull();
});

test("time is drawn as time and never as work done, also when it ran over or came to an end", () => {
  const l = line({ time: { spent: 2 * HOUR, expected: 4.5 * HOUR } }, "going");
  expect(l.much).toBe("2 h of about 4½ h");
  expect(l.bar!.time).toBeCloseTo(2 / 4.5);
  for (const [spent, more, how] of [[2, {}, "going"], [9, {}, "going"], [4.5, { ended: NOW, how: "failed" }, "failed"], [1, { ended: NOW, how: "done" }, "done"]] as const) {
    const { bar } = line({ time: { spent: spent * HOUR, expected: 4.5 * HOUR }, ...more }, how);
    expect(Object.keys(bar ?? {})).toEqual(bar ? ["time"] : []);
    expect(bar?.time ?? 0).toBeLessThanOrEqual(1);
  }
});

test("with nothing measured there is no bar and no figure, only what it is on and when that last moved", () => {
  const l = line({ now: "baking the far shore", moved: NOW - 12 * MIN }, "going");
  expect([l.bar, l.much]).toEqual([null, ""]);
  expect(l.says).toContain("baking the far shore");
  expect(l.says).toContain("12 min ago");
});

test("work whose steps are all done and that waits for the user says that and for what, and does not look finished", () => {
  const over = line({ steps: steps(3, 3), ended: NOW - HOUR, how: "done" }, "done"), waits = line({ steps: steps(3, 3), waits: { on: "you", why: "shall it go out?" } }, "waiting"), asked = line({ steps: steps(3, 3) }, "waiting");
  for (const l of [waits, asked]) {
    expect(l.much).toBe("3 of 3");
    expect(l.says).toMatch(/waits for you/);
    expect(l.says).not.toMatch(/done/);
    expect(l.look).not.toBe(over.look);
  }
  expect(waits.says).toContain("shall it go out?");
});

test("only what waits for the user says it waits for them, and each other state differs", () => {
  const other = line({ waits: { on: "job", why: "the large bake" } }, "waiting"), you = line({ waits: { on: "you", why: "" } }, "waiting"), all = [other, you, line({}, "going"), line({}, "stopped"), ...["done", "failed", "dropped"].map(how => line({ ended: NOW, how }, how))];
  expect(other.says).toContain("the large bake");
  expect(other.says).not.toMatch(/you/);
  expect(other.look).not.toBe(you.look);
  expect(new Set(all.map(l => l.says)).size).toBe(all.length);
});

// ---- how long ----

test("how long something takes is said as one would say it, and near enough", () => {
  expect([40 * MIN, 4.5 * HOUR, 2 * HOUR, 3 * DAY, 2.5 * DAY].map(side.span)).toEqual(["40 min", "4½ h", "2 h", "3 days", "2½ days"]);
  const size: Record<string, number> = { min: MIN, h: HOUR, days: DAY };
  for (let ms = MIN; ms < 40 * DAY; ms *= 1.037) {
    const said = side.span(ms) as string, [, whole, half, unit] = /^(\d*)(½?) (min|h|days)$/.exec(said) ?? [], n = (Number(whole) + (half ? 0.5 : 0)) * size[unit!]!;
    // To the minute, else to the half of what it is told in.
    if (!(Math.abs(n - ms) <= size[unit!]! / (unit === "min" ? 2 : 4) + 1)) throw Error(`${ms / MIN} minutes came out as "${said}"`);
  }
  expect(side.span(1000)).toBe("1 min");
});

// ---- reports to read ----

test("unread reports are counted at their topic and its project, folded or not, apart from what waits, and without the snoozed ones", () => {
  const report = (topic: string, more = {}) => ({ id: `${topic}${Math.random()}`, topic, agent: "a", ...more });
  const v = world({ topics: [topic("sky", "h"), topic("sea", "h"), topic("tilt", "k")], queue: [{ topic: "sea" }], reports: [report("sky"), report("sky"), report("sea"), report("sea", { later: NOW + HOUR })] });
  for (const folds of [{}, { "project:h": FOLD }] as Record<string, number>[]) {
    const h = by(plan(v, { folds }), "h") as Group & { news: number };
    expect([h.news, h.needs]).toEqual([3, 1]);
  }
  const p = plan(v), news = (id: string) => Object.fromEntries((by(p, id)!.topics as (Shown & { news: number })[]).map(t => [t.id, t.news]));
  expect([news("h"), news("k")]).toEqual([{ sky: 2, sea: 1 }, { tilt: 0 }]);
});
