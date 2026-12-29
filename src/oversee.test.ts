// The planner watching over the work it handed off: who sees a question first, what the planner may answer, the check of a finished piece, a plan that changes under
// agents at work, what wakes the planner, and the fresh planner. The store, the agents' tools and Fetch are real, the agents and the clock are not. Expectations come
// from docs/planning.md, "The plan", "Handing off", "Watching over the work" and "What reaches the user, and where", and not from the code.
import { join } from "node:path";
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { Desk } from "./desk/desk";
import { edit, go, nameOf, points, write, type Line, type Written } from "./plan";
import type { Id, Point } from "./store/types";
import { cleanUp, deferred, HOUR, MIN, rig, until } from "./testing/fetch";

setDefaultTimeout(5000);
afterEach(cleanUp);
const good = <T extends { ok: boolean }>(r: T) => { if (!r.ok) throw Error(JSON.stringify(r)); return r as Extract<T, { ok: true }>; };
const P = (text: string, more: Line = {}): Line => ({ text, done: `${text} can be seen`, ...more });
/** Long enough that Fetch had time for whatever it would do about a change. */
const calm = async () => { for (let i = 0; i < 6; i++) await Bun.sleep(2); };
const DEPTH = { kind: "direction", question: "How deep should it be?", options: ["A: two metres", "B: ten metres"], pick: "B", why: "fish like it" };
const PLAN: Written = { goal: "The lake holds water", decided: [{ text: "Two metres deep", why: "children swim there" }, { text: "Blue clay" }], piece: [P("Dig the bed"), P("Fill it", { behind: "Dig the bed" }), P("Build a fence")] };

/** A thread with a planner at rest, whose pieces were handed off and are with their agents. */
async function thread(plan: Written = PLAN, ...gone: string[]) {
  const r = rig(), project = r.store.project("Lake", r.folder("work/lake")).id, desk = new Desk(r.store, join(r.home, "..", "fetch"));
  r.f.start();
  const id = r.f.planning.open(project), me = r.agents.add("planner", id);
  r.store.seen({ provider: "claude", session: "planner", transcript: "/sessions/first-planner.jsonl" });
  const t = {
    r, id, me,
    call(name: string, input: Record<string, unknown>, who = me) { r.clock.now += 1000; return desk.run(name, input, r.store.agent(who)!); },
    of: (name: string): Point => points(r.store, id, true).find(p => nameOf(p) === name)!,
    on: (name: string) => r.store.agentsOn(t.of(name).topic)[0]!.id,
    /** Time goes by, and Fetch looks. */
    async later(ms: number) { r.clock.now += ms; await calm(); await r.f.oversight.look(); await calm(); },
    /** One after the other, as the agents of the rig have their names by how many there are. */
    async handOff(...names: string[]) { for (const x of names) { r.clock.now += 1000; good(go(r.store, id, [t.of(x).id])); await until("it began", () => r.store.message(t.of(x).line)?.data.state === "done"); } await calm(); },
    ask(name: string, more: Record<string, unknown> = {}): Id { const had = new Set(r.store.open().map(q => q.id)); good(t.call("ask_user", { ...DEPTH, ...more }, t.on(name))); return r.store.open().find(q => !had.has(q.id))!.id; },
    finishes: (name: string, words = `${name} is there.`) => good(t.call("tell_agent", { finished: true, words }, t.on(name))),
    oversee: (input: Record<string, unknown>, who = me) => t.call("oversee", input, who),
    /** What an agent was sent, in order. */
    sent: (who: Id) => r.agents.sent.filter(s => s.to === who).map(s => s.text),
    /** What planners were woken with: words, or another planner that begins with them. */
    woken: () => [...r.agents.started.filter(s => s.topic === id).map(s => s.prompt), ...r.agents.sent.filter(s => r.store.agent(s.to)!.topic === id).map(s => s.text)],
    /** The lines Fetch wrote in the talk about something. */
    lines: (about: string) => r.store.chat(id, { n: 200 }).filter(m => m.kind === "act" && m.chat === id && (m.text.includes(about))),
    theirs: () => r.f.asking().map(q => q.id),
    /** The planners that were started. */
    planners: () => r.agents.started.filter(s => s.topic === id),
  };
  r.clock.now += 1000;
  good(write(r.store, id, plan));
  if (gone.length) await t.handOff(...gone);
  return t;
}
type Thread = Awaited<ReturnType<typeof thread>>;

// ---- who sees a question first ----

for (const kind of ["direction", "look"]) test(`a ${kind} question of a piece is the planner's for two minutes, and then the user's by the clock alone`, async () => {
  const t = await thread(PLAN, "P1"), { r } = t, card = t.ask("P1", { kind }), at = r.clock.now;
  await until("the planner has it", () => t.woken().length);
  for (const fact of [card, "How deep should it be?", "two metres", "ten metres"]) expect(t.woken()[0]).toContain(fact);
  r.clock.now = at + 2 * MIN - 1;
  await r.f.hear("How are things?", null);
  expect([t.theirs(), r.f.queue(), r.model.prompts.join("\n").includes("How deep")]).toEqual([[], [], false]);
  // Nobody looks, nothing changes: only time goes by.
  r.clock.now = at + 2 * MIN;
  expect(t.theirs()).toEqual([card]);
  await r.f.hear("And now?", null);
  expect(r.model.prompts.at(-1)).toContain("How deep should it be?");
  expect(t.woken()).toHaveLength(1);
});

const STRAIGHT: [string, (t: Thread) => Id | Promise<Id>][] = [
  ["an approval", t => t.ask("P1", { kind: "approval" })],
  ["something for the user's hands", t => t.ask("P1", { kind: "chore" })],
  ["what an agent asks again after the plan's answer", t => { const first = t.ask("P1"); good(t.oversee({ card: first, by: "D1", option: "A" })); return t.ask("P1", { follows: first, question: "There is rock at one metre. Deeper still?" }); }],
  ["new choices on a card that the plan answered", t => { const first = t.ask("P1"); good(t.oversee({ card: first, by: "D1", option: "A" })); good(t.call("reply_on_card", { id: first, text: "There is rock at one metre", options: ["A: blast it", "B: stop there"], pick: "B", why: "it is cheap" }, t.on("P1"))); return t.r.store.open()[0]!.id; }],
  ["a question from a topic that is no piece", t => t.r.ask(t.r.topic("The boat").agent)],
  ["a question of a piece that is finished and checked", t => { t.finishes("P1"); good(t.oversee({ piece: "P1", how: "checked", words: "I looked." })); return t.ask("P1"); }],
  ["the planner's own question", t => { good(t.call("ask_user", DEPTH)); return t.r.store.open()[0]!.id; }],
];
for (const [what, asks] of STRAIGHT) test(`${what} is the user's at once`, async () => {
  const t = await thread(PLAN, "P1"), card = await asks(t);
  expect(t.theirs()).toEqual([card]);
});

test("a planner that can't be reached holds no question back", async () => {
  const t = await thread(PLAN, "P1"), { r } = t;
  r.agents.refuse = d => (d.topic === t.id ? "its tab hangs" : "");
  const card = t.ask("P1");
  await until("the user has it", () => t.theirs().includes(card));
  // One that is gone, and no other can be started.
  r.agents.set(t.me, "gone");
  r.agents.onStart = async () => ({ ok: false, why: "the disk is full" });
  const next = t.ask("P1", { question: "Which shore?" });
  await until("the user has this one too", () => t.theirs().includes(next));
});

test("a planner that takes its time to start holds a question for two minutes and no longer", async () => {
  const t = await thread(PLAN, "P1"), { r } = t;
  r.agents.set(t.me, "gone");
  r.agents.onStart = () => new Promise(() => {});
  const card = t.ask("P1");
  await until("one starts for it", () => t.planners().length);
  expect([t.theirs(), t.planners()[0]!.prompt.includes("How deep should it be?")]).toEqual([[], true]);
  r.clock.now += 2 * MIN;
  expect(t.theirs()).toEqual([card]);
});

// ---- the planner's answer ----

test("the planner answers by a decision: settled, one line that names it, and the agent hears that it is the plan's word and not the user's", async () => {
  const t = await thread(PLAN, "P1"), { r } = t, card = t.ask("P1"), before = r.log().length;
  good(t.oversee({ card, by: "D1", option: "A" }));
  await until("the agent has it", () => t.sent(t.on("P1")).length);
  await t.later(3 * MIN);
  const [words, ...more] = t.sent(t.on("P1"));
  expect(more).toEqual([]);
  for (const fact of [`[card ${card}]`, "two metres", "Two metres deep", "plan"]) expect(words).toContain(fact);
  expect(words).toMatch(/not the user's words/i);
  expect([t.theirs(), r.question(card).settled!.option, r.question(card).rests]).toEqual([[], "A", "Two metres deep"]);
  expect(t.lines("Two metres deep")).toHaveLength(1);
  // Nothing in the log has the user say it, and its agent reads there whose answer it was.
  expect(r.log().slice(before).filter(m => m.who === "you")).toEqual([]);
  expect(good(t.call("cards", { id: card }, t.on("P1"))).text).toMatch(/plan/);
});

test("only a decision that stands in the plan can answer, and only its planner gives it", async () => {
  const t = await thread({ ...PLAN, decided: [...PLAN.decided!, { text: "Ten metres deep" }], open: [{ text: "How deep?", why: "two metres" }], parked: [{ text: "Two islands" }] }, "P1"), { r } = t;
  good(t.call("plan", { drop: ["D3"] }));
  const card = t.ask("P1"), other = r.agents.add("other", r.store.makeTopic({ kind: "plan", title: "Sky", folder: r.folder("work/sky") }).id);
  good(t.call("plan", { decided: [{ text: "Two metres deep" }] }, other));
  for (const by of ["O1", "P1", "K1", "D3", "D9", "what they said", "Two metres deep"]) expect([by, t.oversee({ card, by, option: "A" }).ok]).toEqual([by, false]);
  for (const who of [other, t.on("P1")]) expect(t.oversee({ card, by: "D1", option: "A" }, who).ok).toBe(false);
  for (const wrong of [{ option: "C" }, {}]) expect(t.oversee({ card, by: "D1", ...wrong }).ok).toBe(false);
  await calm();
  expect([r.question(card).settled, t.sent(t.on("P1"))]).toEqual([null, []]);
  // What the user has to say yes to, or to do, no decision answers.
  for (const kind of ["approval", "chore"]) { const id = t.ask("P1", { kind }); expect([kind, t.oversee({ card: id, by: "D1", option: "A" }).ok, r.question(id).settled]).toEqual([kind, false, null]); }
});

test("once the user has a question the answer is theirs, and a late planner only adds its word", async () => {
  const t = await thread(PLAN, "P1"), { r } = t, card = t.ask("P1");
  r.clock.now += 2 * MIN;
  expect(t.oversee({ card, by: "D1", option: "A" }).ok).toBe(false);
  expect(r.question(card).settled).toBeNull();
  good(t.oversee({ card, words: "D1 says two metres. I would take A." }));
  expect([t.theirs(), r.question(card).note]).toEqual([[card], "D1 says two metres. I would take A."]);
  good(r.store.answer(card, { option: "B" }));
  expect(t.oversee({ card, by: "D1", option: "A" }).ok).toBe(false);
  expect([r.question(card).settled!.option, r.question(card).rests]).toEqual(["B", ""]);
});

test("a question its agent changed meanwhile is not answered as it was before", async () => {
  const t = await thread(PLAN, "P1"), { r } = t, card = t.ask("P1");
  await until("the planner has it", () => t.woken().length);
  r.agents.trouble = () => "Corgi is away";
  good(t.call("reply_on_card", { id: card, text: "How wide, rather?", options: ["A: ten metres wide", "B: a hundred"], pick: "A", why: "it fits" }, t.on("P1")));
  expect(t.oversee({ card, by: "D1", option: "A" })).toMatchObject({ ok: false, why: expect.stringContaining("How wide, rather?") });
  expect(r.question(card).settled).toBeNull();
  good(t.oversee({ card, words: "The plan doesn't say how wide." }));
  expect(t.theirs()).toEqual([card]);
});

test("a question the planner sends on is the user's at once, with its word, and their answer reaches the agent as their own", async () => {
  const t = await thread(PLAN, "P1"), { r } = t, card = t.ask("P1");
  expect(t.oversee({ card, words: " " }).ok).toBe(false);
  expect(t.theirs()).toEqual([]);
  good(t.oversee({ card, words: "The plan has two metres for swimming. I would take A." }));
  expect(r.f.asking()).toMatchObject([{ id: card, note: "The plan has two metres for swimming. I would take A.", asked: { text: "How deep should it be?" } }]);
  good(r.store.answer(card, { option: "B" }));
  await r.f.send();
  expect(t.sent(t.on("P1"))).toEqual(["B: ten metres"]);
  expect([t.theirs(), r.question(card).rests]).toEqual([[], ""]);
});

test("Undo asks the user anew, tells the agent to wait, works once, and leaves the old card settled", async () => {
  const t = await thread(PLAN, "P1"), { r } = t, card = t.ask("P1");
  good(t.oversee({ card, by: "D1", option: "A" }));
  await until("the agent has it", () => t.sent(t.on("P1")).length);
  const line = t.lines("Two metres deep")[0]!.id;
  // Clicked twice.
  const did = await Promise.allSettled([r.f.stop(line), r.f.stop(line)]);
  expect(did.map(d => d.status).sort()).toEqual(["fulfilled", "rejected"]);
  await expect(r.f.stop(line)).rejects.toThrow();
  await t.later(0);
  const [q, ...more] = r.f.asking(), told = t.sent(t.on("P1"));
  expect([more, r.store.open().length]).toEqual([[], 1]);
  expect(q!.id).not.toBe(card);
  expect(q!.asked).toMatchObject({ text: "How deep should it be?", options: [{ label: "A", line: "two metres" }, { label: "B", line: "ten metres" }], pick: { label: "B" } });
  expect(r.question(card).settled).toMatchObject({ how: "answered", option: "A" });
  expect(told).toHaveLength(2);
  expect(told[1]).toContain(q!.id);
  good(r.store.answer(q!.id, { option: "B" }));
  await r.f.send();
  expect(t.sent(t.on("P1")).at(-1)).toBe("B: ten metres");
});

// ---- a finished piece ----

test("a finished piece is held against the plan, goes back twice at most, and what waits for it begins only once it is checked", async () => {
  const t = await thread(PLAN, "P1", "P3"), { r } = t;
  good(go(r.store, t.id, [t.of("P2").id]));
  expect(t.oversee({ piece: "P1", how: "back", words: "The east side is missing." }).ok).toBe(false); // nobody said that it is finished
  for (const n of [1, 2]) {
    t.finishes("P1", `The bed is dug, try ${n}.`);
    await until("the planner hears of it", () => t.woken().length === n);
    for (const fact of ["P1", "Dig the bed can be seen", `The bed is dug, try ${n}.`]) expect(t.woken()[n - 1]).toContain(fact);
    good(t.oversee({ piece: "P1", how: "back", words: `The east side is missing, look ${n}.` }));
    await until("its agent hears of it", () => t.sent(t.on("P1")).length === n);
    expect(t.sent(t.on("P1"))[n - 1]).toContain(`The east side is missing, look ${n}.`);
  }
  t.finishes("P1", "The bed is dug, all of it.");
  expect(t.oversee({ piece: "P1", how: "back", words: "Still not." }).ok).toBe(false);
  await calm();
  expect([t.sent(t.on("P1")).length, t.of("P2").topic, r.f.reports()]).toEqual([2, "", []]);
  good(t.oversee({ piece: "P1", how: "checked", words: "I saw the pictures of all four sides." }));
  await until("the next one begins", () => t.of("P2").topic);
  // One line in the talk with what was checked, and no card.
  expect([t.lines("Dig the bed").filter(m => String(m.data.detail).includes("all four sides")).length, r.f.reports()]).toEqual([1, []]);
});

test("a planner that read of a finished piece and does nothing for ten minutes lets it through, and the user gets its agent's report", async () => {
  const t = await thread(PLAN, "P1"), { r } = t;
  good(go(r.store, t.id, [t.of("P2").id]));
  t.finishes("P1", "The bed is dug.");
  await until("the planner hears of it", () => t.woken().length);
  // While it looks it may take as long as it needs.
  r.agents.set(t.me, "working");
  await t.later(40 * MIN);
  expect([t.of("P1").checked, r.f.reports()]).toEqual([0, []]);
  r.agents.set(t.me, "idle");
  await t.later(9 * MIN);
  expect([t.of("P1").checked, t.of("P2").topic, r.f.reports()]).toEqual([0, "", []]);
  const before = t.lines("Dig the bed").length;
  await t.later(2 * MIN);
  await until("the next one begins", () => t.of("P2").topic);
  await t.later(HOUR);
  expect(r.f.reports().map(m => m.text)).toEqual(["The bed is dug."]);
  expect(t.lines("Dig the bed")).toHaveLength(before + 1);
});

test("a finished piece doesn't wait for a planner that can't be had", async () => {
  const t = await thread(PLAN, "P1"), { r } = t;
  good(go(r.store, t.id, [t.of("P2").id]));
  r.agents.set(t.me, "gone");
  r.agents.onStart = async s => (s.topic === t.id ? { ok: false, why: "the disk is full" } : { ok: true, note: "" });
  t.finishes("P1", "The bed is dug.");
  await until("the next one begins", () => t.of("P2").topic);
  expect(r.f.reports().map(m => m.text)).toEqual(["The bed is dug."]);
  expect(JSON.stringify(t.lines("Dig the bed").at(-1))).toContain("the disk is full");
});

test("a piece that went back twice isn't held up either by a planner that does nothing", async () => {
  const t = await thread(PLAN, "P1"), { r } = t;
  for (const _ of [1, 2]) { t.finishes("P1"); good(t.oversee({ piece: "P1", how: "back", words: "The east side is missing." })); }
  t.finishes("P1", "The bed is dug, all of it.");
  await calm();
  await t.later(11 * MIN);
  await t.later(HOUR);
  expect(r.f.reports().map(m => m.text)).toEqual(["The bed is dug, all of it."]);
});

// ---- reports ----

test("a report of a piece goes to the thread, wakes nobody, and comes along with the next thing once; an urgent one is the user's", async () => {
  const t = await thread(PLAN, "P1"), { r } = t, agent = t.on("P1");
  good(t.call("report_to_user", { text: "Half of the bed is dug" }, agent));
  await t.later(5 * MIN);
  expect([r.f.reports(), t.woken()]).toEqual([[], []]);
  expect(r.store.chat(t.id).some(m => m.text === "Half of the bed is dug")).toBe(true);
  t.ask("P1");
  await until("the planner is woken", () => t.woken().length);
  expect(t.woken()[0]).toContain("Half of the bed is dug");
  t.ask("P1", { question: "Which shore?" });
  await until("it is woken again", () => t.woken().length === 2);
  expect(t.woken()[1]).not.toContain("Half of the bed is dug");
  good(t.call("report_to_user", { text: "The digger is on fire", priority: "high" }, agent));
  expect(r.f.reports().map(m => m.text)).toEqual(["The digger is on fire"]);
  // From the thread itself, and from a piece the planner is done with, they are the user's as ever.
  good(t.call("report_to_user", { text: "Come and see the lake" }));
  t.finishes("P1");
  good(t.oversee({ piece: "P1", how: "checked", words: "I looked." }));
  good(t.call("report_to_user", { text: "I also cut the grass" }, agent));
  expect(r.f.reports().map(m => m.text).sort()).toEqual(["Come and see the lake", "I also cut the grass", "The digger is on fire"]);
});

// ---- a plan that changes under those at work ----

test("touches tells the agents that are named what is different since they last heard, and nobody else", async () => {
  const t = await thread({ ...PLAN, decided: [...PLAN.decided!, { text: "Three ducks" }] }, "P1", "P3"), { r } = t, dig = t.on("P1"), fence = t.on("P3");
  good(t.call("plan", { decided: [{ id: "D1", text: "Four metres deep" }, { text: "No boats" }], drop: ["D3"], touches: ["P1"] }));
  await until("it is told", () => t.sent(dig).length);
  for (const fact of ["Four metres deep", "Two metres deep", "Three ducks", "No boats"]) expect(t.sent(dig)[0]).toContain(fact);
  expect(t.sent(dig)[0]).not.toContain("Blue clay");
  expect(t.sent(fence)).toEqual([]);
  const said = t.lines("Dig the bed").at(-1)!;
  expect([said.text.includes("Build a fence"), JSON.stringify(said).includes("Four metres deep")]).toEqual([false, true]);
  // Nothing new since, so there is nothing to tell.
  const lines = t.lines("").length;
  t.call("plan", { touches: ["P1"] });
  t.call("plan", { touches: ["P2"] }); // no agent has it
  await calm();
  expect([t.sent(dig).length, t.lines("").length]).toEqual([1, lines]);
  good(t.call("plan", { decided: [{ id: "D2", text: "Grey clay" }], touches: ["P1", "P3"] }));
  await until("both are told", () => t.sent(dig).length === 2 && t.sent(fence).length === 1);
  expect(t.sent(dig)[1]).toContain("Grey clay");
  for (const old of ["Four metres deep", "Three ducks", "No boats"]) { expect(t.sent(dig)[1]).not.toContain(old); expect(t.sent(fence)[0]).toContain(old); }
});

test("a decision that changed twice is told against what the agent knew, not against what it never heard", async () => {
  const t = await thread(PLAN, "P1");
  good(t.call("plan", { decided: [{ id: "D1", text: "Three metres deep" }] }));
  good(t.call("plan", { decided: [{ id: "D1", text: "Four metres deep" }], touches: ["P1"] }));
  await until("it is told", () => t.sent(t.on("P1")).length);
  expect(t.sent(t.on("P1"))[0]).toContain("Four metres deep");
  expect(t.sent(t.on("P1"))[0]).not.toContain("Three metres deep");
});

test("lines the user changed while agents go by them reach the planner together, a minute after the last, and once", async () => {
  const t = await thread(PLAN), { r } = t, change = (name: string, text: string) => good(edit(r.store, t.of(name).id, { text }));
  r.clock.now += 1000;
  change("D2", "Red clay");
  await t.later(5 * MIN);
  expect(t.woken()).toEqual([]); // nobody works by it yet
  t.call("plan", {});
  await t.handOff("P1");
  r.clock.now += 1000;
  change("D1", "Four metres deep");
  await t.later(40_000);
  change("D2", "Grey clay");
  await t.later(50_000);
  expect(t.woken()).toEqual([]);
  await t.later(11_000);
  expect(t.woken()).toHaveLength(1);
  for (const fact of ["Four metres deep", "Grey clay"]) expect(t.woken()[0]).toContain(fact);
  await t.later(10 * MIN);
  expect(t.woken()).toHaveLength(1);
  good(t.call("plan", { touches: ["P1"] }));
  await until("the agent hears of it", () => t.sent(t.on("P1")).length);
  for (const fact of ["Four metres deep", "Grey clay"]) expect(t.sent(t.on("P1"))[0]).toContain(fact);
});

// ---- waking the planner ----

test("what is due at the same time comes in one message, and nothing is told twice or lost when Fetch restarts", async () => {
  const t = await thread(PLAN, "P1", "P3"), { r } = t, there = r.agents.trouble;
  r.agents.trouble = () => "Corgi is away";
  const card = t.ask("P1");
  t.finishes("P3", "The fence stands.");
  await calm();
  expect(t.woken()).toEqual([]);
  r.agents.trouble = there;
  await r.restart();
  await t.later(0);
  await until("the planner is woken", () => t.woken().length);
  for (const fact of [card, "How deep should it be?", "The fence stands."]) expect(t.woken()[0]).toContain(fact);
  await t.later(30_000);
  await r.restart();
  await t.later(30_000);
  // A new question brings only itself.
  t.ask("P1", { question: "Which shore?" });
  await until("it is woken for that", () => t.woken().length > 1);
  await t.later(0);
  expect(t.woken()).toHaveLength(2);
  expect(t.woken()[1]).toContain("Which shore?");
  for (const old of ["How deep should it be?", "The fence stands."]) expect(t.woken()[1]).not.toContain(old);
});

test("a step, a note, a rest and another topic's question don't wake the planner", async () => {
  const t = await thread(PLAN, "P1"), { r } = t, agent = t.on("P1");
  good(t.call("task", { title: "Dig", steps: ["[x] north", "south"] }, agent));
  good(t.call("note", { text: "The spade is in the shed" }, agent));
  r.agents.set(agent, "idle");
  r.ask(r.topic("The boat").agent);
  await t.later(5 * MIN);
  r.agents.set(agent, "working");
  await t.later(5 * MIN);
  expect(t.woken()).toEqual([]);
});

// ---- silence ----

test("a piece whose agent rests for a quarter of an hour is told once, and again when it stops again", async () => {
  const t = await thread(PLAN, "P1"), { r } = t, agent = t.on("P1");
  r.agents.set(agent, "idle");
  await t.later(14 * MIN);
  expect(t.woken()).toEqual([]);
  await t.later(2 * MIN);
  expect(t.woken()).toHaveLength(1);
  expect(t.woken()[0]).toContain("Dig the bed");
  await t.later(HOUR);
  await r.restart();
  await t.later(MIN);
  expect(t.woken()).toHaveLength(1);
  good(t.oversee({ piece: "P1", how: "tell", words: "What holds you up?" }));
  await until("the agent hears that", () => t.sent(agent).length);
  expect(t.sent(agent)[0]).toContain("What holds you up?");
  r.agents.set(agent, "working");
  await t.later(MIN);
  r.agents.set(agent, "idle");
  await t.later(16 * MIN);
  expect(t.woken()).toHaveLength(2);
  expect(t.woken()[1]).toMatch(/again/);
});

test("an agent that works for an hour is news only when it has nothing to show for it", async () => {
  const t = await thread(PLAN, "P1"), { r } = t, agent = t.on("P1");
  await t.later(50 * MIN);
  good(t.call("task", { title: "Dig", steps: ["[x] north", "south"] }, agent));
  await t.later(50 * MIN);
  r.agents.words[agent] = { text: "North is dug, now the south.", at: r.clock.now };
  await t.later(50 * MIN);
  expect(t.woken()).toEqual([]);
  await t.later(11 * MIN);
  expect(t.woken()).toHaveLength(1);
  expect(t.woken()[0]).toContain("Dig the bed");
});

const WAITS: [string, (t: Thread) => unknown][] = [
  ["the user's answer", t => { good(t.oversee({ card: t.ask("P1"), words: "The plan is silent on that." })); }],
  ["a time it named", t => good(t.call("wait", { for: "the concrete to dry", minutes: 600 }, t.on("P1")))],
  ["a run of its own", t => good(t.r.store.setTask({ source: "labd", ref: "run-1" }, { topic: t.of("P1").topic, agent: t.on("P1"), title: "Simulate the flood" }))],
  ["the planner's check", t => { t.finishes("P1"); t.r.agents.set(t.me, "working"); }],
];
for (const [what, waits] of WAITS) test(`a piece that waits for ${what} doesn't count as standing still`, async () => {
  const t = await thread(PLAN, "P1");
  waits(t);
  await calm();
  const n = t.woken().length;
  t.r.agents.set(t.on("P1"), "idle");
  await t.later(20 * MIN);
  await t.later(3 * HOUR);
  expect(t.woken().slice(n)).toEqual([]);
});

test("a piece whose agent never started is news for the planner, with the reason", async () => {
  const t = await thread(), { r } = t;
  r.agents.onStart = async () => ({ ok: false, why: "the disk is full" });
  r.clock.now += 1000;
  good(go(r.store, t.id, [t.of("P1").id]));
  await until("the planner is woken", () => t.woken().length);
  for (const fact of ["Dig the bed", "the disk is full"]) expect(t.woken()[0]).toContain(fact);
  await t.later(10 * MIN);
  expect(t.woken()).toHaveLength(1);
});

// ---- the fresh planner ----

/** A talk that has been quiet for this long, with a planner whose session holds so much. */
async function quiet(for_: number, holds: number, ...gone: string[]) {
  const t = await thread(PLAN), { r } = t;
  r.f.talk.say(t.id, "The lake is for children");
  await until("the planner has it", () => r.agents.sent.length);
  if (gone.length) await t.handOff(...gone);
  r.agents.sent.length = 0;
  r.agents.size[t.me] = holds;
  r.clock.now += for_;
  return { ...t, /** How often planners were given these words. */ got: (words: string) => t.woken().filter(x => x.includes(words)).length };
}
const LONG = 400_000, MIDDLE = 100_000;

for (const [what, holds, gone] of [["a session that has grown long", LONG, []], ["a shorter one after a hand-off", MIDDLE, ["P1"]]] as const) test(`after half an hour of quiet a fresh planner takes the user's words over from ${what}`, async () => {
  const t = await quiet(31 * MIN, holds, ...gone), { r } = t;
  r.f.talk.say(t.id, "Shall we add a pier?");
  await until("another begins", () => t.planners().length);
  await t.later(MIN);
  const [s, ...more] = t.planners();
  expect([more, t.got("Shall we add a pier?"), r.agents.live.filter(l => l.topic === t.id).length, r.agents.shutdown]).toEqual([[], 1, 1, [t.me]]);
  // The plan, how the pieces stand, the last of the talk, and where the old session can be searched.
  for (const fact of ["The lake holds water", "Two metres deep", "children swim there", "Dig the bed", "The lake is for children", "/sessions/first-planner.jsonl"]) expect(s!.prompt).toContain(fact);
  r.f.talk.say(t.id, "Of oak?");
  await until("the new one has it", () => t.got("Of oak?"));
  expect([r.agents.sent.at(-1)!.to === t.me, t.planners().length]).toEqual([false, 1]);
  expect(r.store.chat(t.id).filter(m => m.who === "you").map(m => m.text)).toEqual(["The lake is for children", "Shall we add a pier?", "Of oak?"]);
});

const STAYS: [string, () => ReturnType<typeof quiet>, (t: Thread) => unknown][] = [
  ["the user spoke ten minutes ago", () => quiet(10 * MIN, LONG), () => {}],
  ["the planner wrote ten minutes ago", () => quiet(HOUR, LONG), t => { t.r.agents.lines.add(t.me); t.r.agents.writes(t.me, { id: "w1", text: "A pier would be nice.", done: true, at: t.r.clock.now }); t.r.clock.now += 10 * MIN; }],
  ["the planner is at work", () => quiet(HOUR, LONG), t => t.r.agents.set(t.me, "working")],
  ["the planner has something of its own under way", () => quiet(HOUR, LONG), t => t.r.agents.own.add(t.me)],
  ["the session is short", () => quiet(40 * MIN, 10_000, "P1"), () => {}],
  ["it is of middling length and nothing was handed off", () => quiet(HOUR, MIDDLE), () => {}],
];
for (const [what, begins, so] of STAYS) test(`the planner stays when ${what}`, async () => {
  const t = await begins(), { r } = t;
  await so(t);
  r.f.talk.say(t.id, "Shall we add a pier?");
  await until("it has the words", () => t.got("Shall we add a pier?"));
  await calm();
  expect([t.planners(), r.agents.shutdown, t.sent(t.me)]).toEqual([[], [], ["Shall we add a pier?"]]);
});

test("a question of an agent finds a fresh planner too when the old one's session is long", async () => {
  const t = await quiet(HOUR, LONG, "P1"), { r } = t, card = t.ask("P1");
  await until("another begins", () => t.planners().length);
  await t.later(30_000);
  expect([t.planners().length, r.agents.shutdown, t.got("How deep should it be?")]).toEqual([1, [t.me], 1]);
  good(t.oversee({ card, by: "D1", option: "A" }, r.agents.live.find(l => l.topic === t.id)!.id));
});

for (const [when, wait] of [["at once", false], ["while a fresh planner starts", true]] as const) test(`words said one after another ${when} each reach a planner once and in order`, async () => {
  const t = await quiet(HOUR, LONG), { r } = t, start = deferred(), all = ["Shall we add a pier?", "Of oak?", "With a lamp?"];
  r.agents.onStart = async () => { await start.promise; return { ok: true, note: "" }; };
  r.f.talk.say(t.id, all[0]!);
  if (wait) await until("another begins", () => t.planners().length);
  for (const w of all.slice(1)) r.f.talk.say(t.id, w);
  await calm();
  start.resolve();
  await calm();
  await r.f.send();
  await calm();
  expect(t.woken().flatMap(x => all.filter(w => x.includes(w)))).toEqual(all);
  if (wait) expect([t.planners().length, r.agents.sent.some(s => s.to === t.me)]).toEqual([1, false]);
});

test("when no fresh planner can be started, the old one gets the user's words, once", async () => {
  const t = await quiet(HOUR, LONG), { r } = t;
  r.agents.onStart = async () => ({ ok: false, why: "the disk is full" });
  r.f.talk.say(t.id, "Shall we add a pier?");
  await until("they are on their way", () => r.store.deliveriesTo(t.me).some(d => d.text === "Shall we add a pier?"));
  await calm();
  expect(r.store.deliveriesTo(t.me).filter(d => d.text === "Shall we add a pier?")).toHaveLength(1);
});

test("words said just before Fetch restarts are not lost and not sent twice", async () => {
  const t = await quiet(HOUR, LONG), { r } = t, holds = r.agents.tokens;
  // The old program ends while it looks how long the session is.
  let looked = false;
  r.agents.tokens = () => { looked = true; return new Promise(() => {}); };
  r.f.talk.say(t.id, "Shall we add a pier?");
  await until("it looks", () => looked);
  r.agents.tokens = holds;
  await r.restart();
  await until("a planner has them", () => t.got("Shall we add a pier?"));
  await r.restart();
  await t.later(MIN);
  expect(t.got("Shall we add a pier?")).toBe(1);
});

test("words a fresh planner begins with are not sent to it again when Fetch restarts while its tab opens", async () => {
  const t = await quiet(HOUR, LONG), { r } = t;
  r.agents.onStart = s => { r.agents.opens(9, s.topic, { state: "coming" }); return new Promise(() => {}); };
  r.f.talk.say(t.id, "Shall we add a pier?");
  await until("its tab opens", () => t.planners().length);
  await r.restart();
  await calm();
  r.agents.up(9, "fresh");
  await r.f.send();
  await t.later(MIN);
  expect([t.planners().length, t.planners()[0]!.prompt.includes("Shall we add a pier?"), r.agents.sent.map(s => s.text)]).toEqual([1, true, []]);
});

test("words said while a question already brings a fresh planner go to that one, and no second is started", async () => {
  const t = await quiet(HOUR, LONG, "P1"), { r } = t, closes = deferred(), shut = r.agents.shut.bind(r.agents);
  let begun = false;
  // Closing the old one's tab takes a moment.
  r.agents.shut = async what => { begun = true; await closes.promise; return shut(what); };
  t.ask("P1");
  await until("the old one's tab is being closed", () => begun);
  r.f.talk.say(t.id, "Shall we add a pier?");
  await calm();
  closes.resolve();
  await until("another begins", () => t.planners().length);
  await t.later(1000);
  await r.f.send();
  await calm();
  expect([t.planners().length, t.got("How deep should it be?") > 0, t.got("Shall we add a pier?") > 0]).toEqual([1, true, true]);
});

test("a planner whose tab can't be closed stays the planner, for the user's words and for what comes up in the work", async () => {
  const t = await quiet(HOUR, LONG, "P1"), { r } = t;
  r.agents.shut = async () => ({ gone: 0, stay: [{ agent: t.me, why: "it has something under way" }] });
  t.ask("P1");
  await until("it is told", () => t.got("How deep should it be?") > 0);
  r.clock.now += HOUR;
  r.f.talk.say(t.id, "Shall we add a pier?");
  await until("the words are there", () => t.got("Shall we add a pier?") > 0);
  expect([t.planners().length, r.agents.sent.every(s => s.to === t.me)]).toEqual([0, true]);
});

test("a planner is told as soon as its session is there, though its start still counts as one", async () => {
  const t = await thread(PLAN, "P1"), { r } = t;
  r.agents.starting = topic => topic === t.id;
  t.ask("P1");
  await until("it is told", () => t.woken().some(x => x.includes("How deep should it be?")));
});

// ---- nothing to say ----

test("a dash alone from the planner is not shown, and one with words behind it is", async () => {
  const t = await thread(PLAN, "P1"), { r } = t, said = () => r.store.chat(t.id, { n: 100 }).filter(m => m.who === "agent" && m.kind === "said").map(m => m.text);
  r.agents.lines.add(t.me);
  r.agents.writes(t.me, { id: "w0", text: "–", done: false, at: r.clock.now });
  expect(r.f.talk.view()[t.id]).not.toHaveProperty("writes");
  for (const [i, text] of ["–", "-", " —\n"].entries()) { r.clock.now += MIN; r.agents.writes(t.me, { id: `w${i}`, text, done: true, at: r.clock.now }); }
  // One that came only through the session's own file.
  r.agents.lines.delete(t.me);
  r.clock.now += MIN;
  r.agents.words[t.me] = { text: "–", at: r.clock.now, ended: true };
  r.agents.set(t.me, "idle");
  await calm();
  expect(said()).toEqual([]);
  r.agents.lines.add(t.me);
  r.clock.now += MIN;
  r.agents.writes(t.me, { id: "w9", text: "– The bed is dug. Come and see.", done: true, at: r.clock.now });
  expect(said()).toEqual(["– The bed is dug. Come and see."]);
});
