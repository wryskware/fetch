// Planning threads in a running Fetch: the talk with the planner, the hand-off of pieces and what becomes of them. The store and Fetch are real, the agents and
// the assistant's model only record. Expectations come from docs/planning.md, step 1, and not from the code. The rules of the plan itself are in plan.test.ts.
import { join } from "node:path";
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
// @ts-expect-error the page's own script has no types
import { callers } from "../web/alerts.js";
import { gate, type GateContext } from "./assistant/gate";
import { agentCommand } from "./desk/cli";
import { Desk } from "./desk/desk";
import { Page } from "./page";
import { dontWait, edit, go, hold, nameOf, points, setGoal, write, type Line, type Written } from "./plan";
import type { LastWords, Sorted } from "./reader";
import type { Id, Point } from "./store/types";
import { deskCleanUp, place } from "./testing/desk-world";
import { cleanUp, DAY, deferred, HOUR, rig, until, type RigOptions } from "./testing/fetch";
import { cleanUp as pageCleanUp, rig as pageRig, settle } from "./testing/page-rig";

setDefaultTimeout(3000);
afterEach(async () => { await cleanUp(); await pageCleanUp(); deskCleanUp(); });
const good = <T extends { ok: boolean }>(r: T) => { if (!r.ok) throw Error(JSON.stringify(r)); return r as Extract<T, { ok: true }>; };
const P = (text: string, more: Line = {}): Line => ({ text, done: `${text} can be seen`, ...more });
const claude = (name: string) => ({ name, agent: "claude" as const, model: "claude-test-two", effort: "low", for: "" }), codex = (name: string) => ({ ...claude(name), agent: "codex" as const });
/** Long enough that Fetch had time for whatever it would do about a change. */
const calm = async () => { for (let i = 0; i < 5; i++) await Bun.sleep(2); };

/** A project with a thread in it, and Fetch running. `planner` says whether one is at rest there, `older` that it began under the version before. */
function thread({ planner = true, older = false, plan: first, ...o }: RigOptions & { planner?: boolean; older?: boolean; plan?: Written } = {}) {
  const r = rig(o), folder = r.folder("work/lake"), project = r.store.project("Lake", folder).id, desk = new Desk(r.store, join(r.home, "..", "fetch"));
  // As the version before left it: its planners watch over the work already.
  if (older) r.store.keep("overseesFrom", r.clock.now); else r.f.start();
  const id = r.f.planning.open(project), me = planner ? r.agents.add("planner", id) : "", tick = () => { r.clock.now += 1000; };
  if (older) { tick(); r.f.start(); }
  const t = {
    r, id, me, project, folder, desk, tick,
    call(name: string, input: Record<string, unknown> = {}, who = me) { tick(); return desk.run(name, input, r.store.agent(who)!); },
    write(w: Written) { tick(); return good(write(r.store, id, w)); },
    of: (name: string): Point => points(r.store, id, true).find(p => nameOf(p) === name)!,
    /** The button on the page. */
    go(...names: string[]) { tick(); return good(go(r.store, id, names.map(n => t.of(n).id))); },
    says(words: string) { tick(); r.f.talk.say(id, words); },
    chat: () => r.store.chat(id).filter(m => m.kind === "said").map(m => [m.who, m.text]),
    /** How a piece stands on the page. */
    stands: (name: string) => r.f.planning.standing()[t.of(name).id]?.state,
    begun: async (n: number) => { await until(`${n} agents were started`, () => r.agents.started.length >= n); await calm(); expect(r.agents.started).toHaveLength(n); },
    /** The agent on a piece's topic. */
    on: (name: string) => r.store.agentsOn(t.of(name).topic)[0]!.id,
    /** A session came up or its start came to nothing, at which the real agents look again for words that wait. */
    async settles(what: string, so: () => unknown) { await until(what, so); await calm(); await r.f.send(); await calm(); },
    /** Its agent says so, and the planner finds it so. */
    finishes(name: string) { t.saysFinished(name); return good(t.call("oversee", { piece: name, how: "checked", words: "I looked." })); },
    saysFinished(name: string) { return good(t.call("tell_agent", { finished: true, words: `${name} is there.` }, t.on(name))); },
    /** The user's words, once they are with the planner. */
    async told(words: string) { const n = r.store.deliveriesTo(me).length; t.says(words); await until("the words are on their way", () => r.store.deliveriesTo(me).length > n); return r.store.deliveriesTo(me).at(-1)!.aside; },
    line: (name: string) => r.store.message(t.of(name).line)!,
  };
  if (first) t.write(first);
  tick();
  return t;
}

// ---- the talk ----

test("the first words start a planner in the project's folder, the next go straight to it, and the assistant hears none of it", async () => {
  const t = thread({ planner: false }), { r } = t;
  t.says("I am not sure how deep the lake should be");
  await t.begun(1);
  expect(r.agents.started[0]).toMatchObject({ topic: t.id, folder: t.folder, runner: "Usual", prompt: expect.stringContaining("not sure how deep") });
  t.says("  Two metres,\nmaybe ");
  await until("the words arrived", () => r.agents.sent.length);
  expect(r.agents.sent).toMatchObject([{ to: r.store.agentsOn(t.id)[0]!.id, text: "  Two metres,\nmaybe " }]);
  // There is no way over to the assistant.
  r.f.talk.switch(t.id, false);
  t.says("Or three");
  await until("the words arrived", () => r.agents.sent.length === 2);
  await t.begun(1);
  expect([r.model.turns, t.chat()]).toEqual([0, [["you", "I am not sure how deep the lake should be"], ["you", "  Two metres,\nmaybe "], ["you", "Or three"]]]);
});

for (const [what, agents, usual, planner, runs] of [
  ["the one the settings name for it", [claude("Usual"), claude("Deep")], "Usual", "Deep", "Deep"], ["the usual one", [claude("Other"), claude("Usual")], "Usual", undefined, "Usual"], ["a Claude when the usual one is none", [codex("Usual"), claude("Deep")], "Usual", undefined, "Deep"],
] as const) test(`a planner runs on ${what}`, async () => {
  const t = thread({ planner: false });
  Object.assign(t.r.config, { agents, default: usual, planner });
  t.says("Let us think");
  await t.begun(1);
  expect(t.r.agents.started[0]!.runner).toBe(runs);
});

test("without any Claude the chat says why no planner came, and keeps the words", async () => {
  const t = thread({ planner: false });
  t.r.config.agents = [codex("Usual")];
  t.says("Let us think");
  await until("a line says so", () => t.r.acts("failed").length);
  expect(t.r.agents.started).toEqual([]);
  expect(t.r.acts("failed")).toMatchObject([{ chat: t.id, data: { why: expect.stringMatching(/Claude/) } }]);
  expect(t.chat()).toEqual([["you", "Let us think"]]);
});

test("words said while the planner starts reach it once, and start no other", async () => {
  const t = thread({ planner: false }), { r } = t, start = deferred();
  r.agents.onStart = async () => { await start.promise; return { ok: true, note: "" }; };
  t.says("Let us think");
  await until("it starts", () => r.agents.started.length);
  expect(r.f.talk.view()[t.id]).toMatchObject({ plan: true, starts: true });
  t.says("About the lake"); t.says("And the shore");
  await calm();
  expect(r.agents.sent).toEqual([]);
  start.resolve();
  await t.settles("it is there", () => r.agents.live.length);
  await r.f.send();
  await t.begun(1);
  expect(r.agents.sent.map(s => s.text)).toEqual(["About the lake", "And the shore"]);
  expect(t.chat().map(c => c[1])).toEqual(["Let us think", "About the lake", "And the shore"]);
});

test("a planner that can't start is said with its reason, the words stay, and the next words try again", async () => {
  const t = thread({ planner: false }), { r } = t;
  r.agents.onStart = async () => ({ ok: false, why: "the disk is full" });
  t.says("Let us think");
  await until("a line says so", () => r.acts("failed").length);
  expect(r.acts("failed")).toMatchObject([{ chat: t.id, data: { why: "the disk is full" } }]);
  expect(t.chat()).toEqual([["you", "Let us think"]]);
  r.agents.onStart = async () => ({ ok: true, note: "" });
  t.says("Try again");
  await t.begun(2);
  expect(r.agents.live.map(l => l.topic)).toEqual([t.id]);
});

test("words said to a planner that then couldn't start are known to the one that does", async () => {
  const t = thread({ planner: false }), { r } = t, start = deferred();
  r.agents.onStart = async () => { await start.promise; return r.agents.started.length > 1 ? { ok: true, note: "" } : { ok: false, why: "the disk is full" }; };
  t.says("The lake should be deep");
  await until("it starts", () => r.agents.started.length);
  t.says("And have reeds");
  start.resolve();
  await t.settles("a line says so", () => r.acts("failed").length);
  await until("another came up", () => r.agents.live.length);
  const had = [r.agents.started.at(-1)!.prompt, ...r.agents.sent.map(s => s.text)].join("\n");
  expect(had).toContain("And have reeds");
  expect(had).toContain("The lake should be deep");
});

test("the planner hears of the user's changes with their next words, once", async () => {
  const t = thread({ plan: { decided: [{ text: "Two metres" }] } }), { r } = t;
  t.call("plan");
  t.tick();
  good(edit(r.store, t.of("D1").id, { text: "Three metres" }));
  t.tick();
  good(setGoal(r.store, t.id, "A pond"));
  await calm();
  expect(r.agents.sent).toEqual([]); // a change alone doesn't wake it
  const beside = await t.told("Go on");
  expect(beside).toContain("Three metres");
  expect(beside).toContain("A pond");
  expect(await t.told("And then?")).toBe("");
});

for (const [what, change] of [["changed", { text: "Three metres" }], ["struck", { gone: true }]] as const) test(`the planner still hears that a line was ${what} when it writes something else before the user speaks`, async () => {
  const t = thread({ plan: { decided: [{ text: "Two metres" }] } });
  t.call("plan");
  t.tick();
  good(edit(t.r.store, t.of("D1").id, change));
  const answer = good(t.call("plan", { parked: [{ text: "A boat" }] })).text;
  const heard = `${answer}\n${await t.told("Go on")}`;
  expect(heard).toContain("gone" in change ? "Two metres" : "Three metres");
});

test("words to an archived thread bring it back with a planner that has the plan", async () => {
  const t = thread({ plan: { goal: "The lake holds water", decided: [{ text: "Blue clay" }] } }), { r } = t;
  expect(await r.f.tidy.archive(t.id)).toBe("");
  t.says("One more thing");
  await t.begun(1);
  await until("it is back", () => !r.store.topic(t.id)!.closed);
  for (const fact of ["The lake holds water", "Blue clay", "One more thing"]) expect(r.agents.started[0]!.prompt).toContain(fact);
  expect(r.model.turns).toBe(0);
});

test("what the user changed while the planner was starting is not overwritten unseen", async () => {
  const t = thread({ planner: false, plan: { decided: [{ text: "Two metres" }] } }), { r } = t, start = deferred();
  r.agents.onStart = async () => { await start.promise; return { ok: true, note: "" }; };
  t.says("Let us go on");
  await until("it starts", () => r.agents.started.length);
  t.tick();
  good(edit(r.store, t.of("D1").id, { text: "Three metres" }));
  t.tick();
  start.resolve();
  await until("it is there", () => r.agents.live.length);
  await calm();
  expect(r.agents.started[0]!.prompt).not.toContain("Three metres");
  const planner = r.agents.live[0]!.id;
  expect(t.call("plan", { decided: [{ id: "D1", text: "Four metres" }] }, planner).ok).toBe(false);
  expect(t.of("D1").text).toBe("Three metres");
});

// ---- the hand-off ----

test("a piece with its go becomes a topic grown from the thread, whose agent gets the goal, the decisions, what done means and its brief", async () => {
  const t = thread({ plan: { goal: "The lake holds water", decided: [{ text: "Blue clay", why: "it holds" }, { text: "Two metres" }], piece: [P("Dig the bed", { brief: "The digger is in the shed" }), P("Plant reeds")] } }), { r } = t;
  await calm();
  expect(r.agents.started).toEqual([]);
  t.go("P1");
  await t.begun(1);
  const s = r.agents.started[0]!, topic = r.store.topic(t.of("P1").topic)!;
  expect(topic).toMatchObject({ id: s.topic, title: "Dig the bed", from: t.id, project: t.project, folder: t.folder, kind: "" });
  for (const fact of ["Dig the bed", "Dig the bed can be seen", "The lake holds water", "Blue clay", "it holds", "Two metres", "The digger is in the shed", t.id]) expect(s.prompt).toContain(fact);
  expect([t.stands("P1"), t.stands("P2"), t.line("P1").chat, t.line("P1").data.state]).toEqual(["going", "draft", t.id, "done"]);
  // Its agent reads the plan as it is by then.
  t.write({ decided: [{ id: "D2", text: "Three metres" }] });
  const read = good(t.call("topic", {}, t.on("P1"))).text;
  for (const fact of ["Three metres", "Blue clay", "The lake holds water"]) expect(read).toContain(fact);
  expect(r.model.turns).toBe(0);
});

test("a piece runs on the agent it names, and on the usual one when the settings no longer have that", async () => {
  const t = thread({ plan: { piece: [P("Dig", { runner: "Deep" }), P("Fill", { runner: "Gone" })] } });
  t.r.config.agents = [claude("Usual"), codex("Deep")];
  t.go("P1", "P2");
  await t.begun(2);
  expect(t.r.agents.started.map(s => s.runner)).toEqual(["Deep", "Usual"]);
});

for (const [how, ends] of [["the planner has checked it", (t: ReturnType<typeof thread>) => { t.finishes("P1"); }], ["its topic is closed", (t: ReturnType<typeof thread>) => { good(t.r.store.setTopic(t.of("P1").topic, "you", { closed: true })); }]] as const)
  test(`a piece that waits for another begins once ${how}, and not before`, async () => {
    const t = thread({ plan: { piece: [P("Dig"), P("Fill", { behind: "Dig" }), P("Plant", { behind: "Fill" })] } }), { r } = t;
    t.go("P1", "P2", "P3");
    await t.begun(1);
    expect(["P1", "P2", "P3"].map(t.stands)).toEqual(["going", "waits", "waits"]);
    // Its agent stops and reports, which says nothing of the piece.
    r.agents.set(t.on("P1"), "idle");
    r.report(t.on("P1"), "Dug the first half");
    await t.begun(1);
    // Nor does the agent's own word: the planner looks first.
    if (how.startsWith("the planner")) { t.saysFinished("P1"); await t.begun(1); expect([t.stands("P1"), t.stands("P2")]).toEqual(["checks", "waits"]); good(t.call("oversee", { piece: "P1", how: "checked", words: "I looked." })); } else ends(t);
    await t.begun(2);
    expect([r.agents.started[1]!.topic, t.stands("P2"), t.stands("P3")]).toEqual([t.of("P2").topic, "going", "waits"]);
  });

test("a piece starts once, however often things change while it starts", async () => {
  const t = thread({ plan: { piece: [P("Dig")] } }), { r } = t, start = deferred();
  r.agents.onStart = async () => { await start.promise; return { ok: true, note: "" }; };
  t.go("P1");
  await until("it starts", () => r.agents.started.length);
  for (let i = 0; i < 5; i++) { t.write({ decided: [{ text: `Decision ${i}` }] }); r.agents.set(t.me, i % 2 ? "idle" : "working"); r.f.planning.look(); await Bun.sleep(1); }
  start.resolve();
  await until("it is there", () => t.stands("P1") === "going");
  await t.begun(1);
  expect(r.store.topics().filter(x => x.from === t.id)).toHaveLength(1);
});

test("when Fetch restarts, a piece that runs or was starting is not started again, and one that waits still begins in its turn", async () => {
  const t = thread({ plan: { piece: [P("Dig"), P("Fill", { behind: "Dig" }), P("Fence")] } }), { r } = t, never = deferred();
  t.go("P1", "P2");
  await t.begun(1);
  r.agents.onStart = async () => { await never.promise; return { ok: true, note: "" }; };
  t.go("P3");
  await until("the third starts", () => r.agents.started.length === 2);
  await r.restart();
  r.agents.onStart = async () => ({ ok: true, note: "" });
  await t.begun(2);
  expect(t.stands("P2")).toBe("waits");
  t.finishes("P1");
  await t.begun(3);
  expect(r.agents.started[2]!.topic).toBe(t.of("P2").topic);
  // Nobody knows what became of the third, so the user sees that and can hand it off again.
  expect(t.stands("P3")).toBe("failed");
  never.resolve();
  await calm();
  t.go("P3");
  await calm();
  expect(r.store.topics().filter(x => x.title === "Fence")).toHaveLength(1);
});

test("a piece for a topic that is there goes to its agent as words, once, and that topic goes back to its own place when it is done", async () => {
  const t = thread(), { r } = t, dam = r.topic("The dam"), page = new Page(r.f), under = () => (page.kept().topics.find(x => x.id === dam.id) as { piece?: unknown }).piece;
  t.write({ goal: "The lake holds water", decided: [{ text: "Blue clay" }], piece: [P("Raise the dam", { goes: dam.id, brief: "By a metre" })] });
  expect(under()).toBeUndefined();
  t.go("P1");
  await until("the words arrived", () => r.agents.sent.length);
  await calm();
  expect([r.agents.started, r.agents.sent.length, r.agents.sent[0]!.to, t.of("P1").topic]).toEqual([[], 1, dam.agent, dam.id]);
  for (const fact of ["Raise the dam", "Raise the dam can be seen", "The lake holds water", "Blue clay", "By a metre"]) expect(r.agents.sent[0]!.text).toContain(fact);
  expect(under()).toMatchObject({ plan: t.id });
  t.finishes("P1");
  expect([under(), t.stands("P1"), r.store.topic(dam.id)!.closed]).toEqual([undefined, "done", 0]);
});

test("a piece for a topic nobody is on starts one agent there, which gets the piece", async () => {
  const t = thread(), { r } = t, dam = r.topic("The dam", false);
  t.write({ decided: [{ text: "Blue clay" }], piece: [P("Raise the dam", { goes: dam.id })] });
  t.go("P1");
  await t.begun(1);
  expect(r.agents.started[0]).toMatchObject({ topic: dam.id });
  for (const fact of ["Raise the dam can be seen", "Blue clay"]) expect(r.agents.started[0]!.prompt).toContain(fact);
  await until("the line says so", () => t.line("P1").data.state === "done");
});

test("a start that failed is shown with its reason, leaves no topic behind, and can be handed off again", async () => {
  const t = thread({ plan: { piece: [P("Dig"), P("Fill", { behind: "Dig" })] } }), { r } = t;
  r.agents.onStart = async () => ({ ok: false, why: "the disk is full" });
  t.go("P1", "P2");
  await until("it failed", () => t.stands("P1") === "failed");
  await t.begun(1); // and is not tried again by itself
  expect([t.line("P1").data, r.store.topics().filter(x => x.from === t.id), t.stands("P2")]).toEqual([expect.objectContaining({ state: "failed", why: "the disk is full" }), [], "waits"]);
  r.agents.onStart = async () => ({ ok: true, note: "" });
  t.go("P1");
  await t.begun(2);
  expect([t.stands("P1"), r.store.topics().filter(x => x.from === t.id).length]).toEqual(["going", 1]);
});

test("a piece whose start failed is with nobody, so the planner can mend it and the user can strike it", async () => {
  const t = thread({ plan: { piece: [P("Dig"), P("Fill")] } }), { r } = t;
  r.agents.onStart = async () => ({ ok: false, why: "the disk is full" });
  t.go("P1", "P2");
  await until("they failed", () => t.stands("P1") === "failed" && t.stands("P2") === "failed");
  t.tick();
  expect({ planner: write(r.store, t.id, { piece: [{ id: "P1", brief: "Use the other disk" }] }).ok, user: edit(r.store, t.of("P2").id, { gone: true }).ok }).toEqual({ planner: true, user: true });
});

test("a piece that still waits is not with its agent, so the user can change it, and its agent gets it as they left it", async () => {
  const t = thread({ plan: { piece: [P("Dig"), P("Fill", { behind: "Dig" })] } }), { r } = t;
  t.go("P1", "P2");
  await t.begun(1);
  t.tick();
  const did = edit(r.store, t.of("P2").id, { done: "Water up to the reeds" });
  t.finishes("P1");
  await t.begun(2);
  expect([did.ok, r.agents.started[1]!.prompt.includes("Water up to the reeds")]).toEqual([true, true]);
});

test("a go can be taken back, and a piece begun at once, only while it waits", async () => {
  const t = thread({ plan: { piece: [P("Dig"), P("Fill", { behind: "Dig" }), P("Plant", { behind: "Dig" })] } }), { r } = t, id = (n: string) => t.of(n).id;
  expect([hold(r.store, id("P2")).ok, dontWait(r.store, id("P2")).ok]).toEqual([false, false]);
  t.go("P1", "P2", "P3");
  await t.begun(1);
  expect([hold(r.store, id("P1")).ok, dontWait(r.store, id("P1")).ok]).toEqual([false, false]);
  good(hold(r.store, id("P2")));
  good(dontWait(r.store, id("P3")));
  await t.begun(2);
  expect([r.agents.started[1]!.topic, t.stands("P2")]).toEqual([t.of("P3").topic, "draft"]);
  t.finishes("P1");
  await t.begun(2);
  t.go("P2");
  await t.begun(3);
});

test("Stop on a piece's line stops its agent, what waits for it goes on waiting, and it can be handed off again on the same topic", async () => {
  const t = thread({ plan: { piece: [P("Dig"), P("Fill", { behind: "Dig" })] } }), { r } = t;
  t.go("P1", "P2");
  await t.begun(1);
  const agent = t.on("P1"), topic = t.of("P1").topic;
  await r.f.stop(t.of("P1").line);
  expect([r.agents.stopped, t.stands("P1")]).toEqual([[agent], "stopped"]);
  await t.begun(1);
  expect(t.stands("P2")).toBe("waits");
  t.go("P1");
  await until("the words arrived", () => r.agents.sent.length);
  expect([t.of("P1").topic, r.agents.sent[0]!.to]).toEqual([topic, agent]);
});

// ---- the go in words ----

test("the planner starts pieces only with the user's own words that reached this talk, also those that asked for the work before it was written", async () => {
  const t = thread(), { r } = t, lake = r.topic("Other chat");
  t.says("start it all");
  t.write({ piece: [P("Dig"), P("Fill", { behind: "Dig" })] });
  t.tick();
  r.agents.lines.add(t.me);
  r.agents.writes(t.me, { id: "w1", text: "Shall I send it off?", done: true, at: r.clock.now });
  t.tick();
  r.store.say({ who: "you", kind: "said", chat: "", text: "dig away" });
  r.store.say({ who: "you", kind: "said", chat: lake.id, text: "fill it up" });
  for (const words of ["send it off", "dig away", "fill it up", "yes, begin", ""]) expect([words, t.call("plan", { start: ["P1", "P2"], ...(words && { go: words }) }).ok]).toEqual([words, false]);
  await calm();
  expect([r.agents.started, t.of("P1").go]).toEqual([[], 0]);
  expect(t.call("plan", { start: ["P1", "P7"], go: "start it all" }).ok).toBe(false);
  expect(t.of("P1").go).toBe(0);
  expect(good(t.call("plan", { start: ["P1", "P2"], go: "start it all" })).text).toMatch(/P1.*P2/s);
  await t.begun(1);
  expect(t.stands("P2")).toBe("waits");
  // Written down and started in one call.
  t.says("Good. Put a fence around it, then!");
  good(t.call("plan", { pieces: [{ text: "Fence", done: "it stands" }], start: ["P3"], go: "put a fence around it, then" }));
  await t.begun(2);
  // That was the fence, and no gate.
  expect(t.call("plan", { pieces: [{ text: "Gate", done: "it shuts" }], start: ["P4"], go: "put a fence around it, then" }).ok).toBe(false);
  await t.begun(2);
});

for (const [who, planner] of [["its planner", true], ["the planner that starts with them", false]] as const) test(`a go in the main chat that the assistant passes on is the go for ${who}, and one it passes to another topic is not`, async () => {
  const t = thread({ planner, plan: { title: "The lake", piece: [P("Dig")] } }), { r } = t, dam = r.topic("The dam");
  const passes = async (words: string, title: string) => { t.tick(); r.model.next = [async p => { await p.call("tell", { topic: p.name("K", title) }); return "about: none\nPassed on."; }]; await r.f.hear(words, null); await r.f.idle(); await calm(); };
  await passes("Raise it by a metre", "The dam");
  expect(r.agents.sent.map(s => [s.to, s.text])).toEqual([[dam.agent, "Raise it by a metre"]]);
  await passes("Yes, dig away", "The lake");
  const me = r.agents.live.find(l => l.topic === t.id)!.id, starts = r.agents.started.length;
  expect([r.agents.sent.at(-1)!.text, r.agents.started.at(-1)?.prompt].join("\n")).toContain("Yes, dig away");
  expect(t.call("plan", { start: ["P1"], go: "raise it by a metre" }, me).ok).toBe(false);
  expect(t.call("plan", { start: ["P1"], go: "yes, dig away" }, me)).toMatchObject({ ok: true });
  await t.begun(starts + 1);
});

test("a yes on the card of an earlier planner is the go for the planner that hears it, in the words that reach it", async () => {
  const t = thread({ plan: { piece: [P("Dig"), P("Fill", { behind: "Dig" })] } }), { r } = t, before = r.agents.add("planner before", t.id);
  t.tick();
  const card = r.ask(before, { text: "Shall the agents start both pieces?", options: [{ label: "A", line: "Start pieces 1 and 2: the digging first." }, { label: "B", line: "Wait." }], found: "Shall the agents start both pieces?" });
  r.agents.set(before, "gone");
  t.tick();
  r.f.pick(card, { label: "A" });
  await until("the answer arrived", () => r.agents.sent.length);
  expect(r.agents.sent[0]!.to).toBe(t.me);
  good(t.call("plan", { start: ["P1", "P2"], go: r.agents.sent[0]!.text }));
  await t.begun(1);
  expect(t.stands("P2")).toBe("waits");
});

// ---- one yes for the thread ----

/** A thread with work for a while, and what its planner starts without asking, by a decision. */
function trusted() {
  const t = thread({ plan: { goal: "The lake holds water", decided: [{ text: "Blue clay" }, { text: "Two metres" }], open: [{ text: "Which shore?" }], piece: [P("Dig"), P("Fill"), P("Plant"), P("Fence"), P("Bench")], parked: [{ text: "A boat" }] } });
  return { ...t,
    starts(name: string, ...by: string[]) { return t.call("plan", { start: [name], by: by.length ? by : ["D1"] }); },
    /** It is refused with a reason, and nobody began anything. */
    async refused(name: string, ...by: string[]) {
      const n = t.r.agents.started.length, was = t.of(name), r = t.call("plan", { start: [name], by: by.length ? by : ["D1"] });
      await calm();
      expect([name, by, r, t.of(name), t.r.agents.started.length]).toEqual([name, by, { ok: false, why: expect.stringMatching(/\w+ \w+/) }, was, n]);
      return (r as { why: string }).why;
    },
    /** The line in the thread as the page has it. */
    shown: (name: string) => new Page(t.r.f).lines(t.id).entries.find(e => e.id === t.of(name).line) as { rests?: string; stop?: boolean; state?: string },
    stop: async (name: string) => { t.tick(); await t.r.f.stop(t.of(name).line); } };
}

const YES: [string, (t: ReturnType<typeof trusted>) => string][] = [["in words", t => { t.says("Dig away"); good(t.call("plan", { start: ["P1"], go: "dig away" })); return "P1"; }], ["with the button", t => { t.go("P1"); return "P1"; }], ["by starting a parked idea", t => { t.tick(); t.r.f.planning.idea(t.of("K1").id, "start"); return "P6"; }]];
for (const [how, yes] of YES) test(`once the user gave a go ${how}, the planner starts by itself what their decisions cover, on a line that names those`, async () => {
  const t = trusted();
  await t.refused("P2");
  const first = yes(t);
  await t.begun(1);
  good(t.starts("P2", "D1", "d2"));
  await t.begun(2);
  expect(t.stands("P2")).toBe("going");
  expect(t.shown("P2")).toMatchObject({ rests: expect.stringMatching(/Blue clay.*Two metres/), stop: true });
  expect([t.shown(first).rests, t.shown(first).stop]).toEqual([undefined, true]);
});

test("a piece the planner starts by itself waits for another as any does, and not for one that wasn't started", async () => {
  const t = trusted();
  t.write({ piece: [{ id: "P2", behind: "P1" }, { id: "P4", behind: "P3" }] });
  t.go("P1");
  await t.begun(1);
  await t.refused("P4");
  good(t.starts("P2"));
  await t.begun(1);
  expect(t.stands("P2")).toBe("waits");
  t.finishes("P1");
  await t.begun(2);
  expect(t.shown("P2").rests).toContain("Blue clay");
});

const NEW_GOAL: [string, (t: ReturnType<typeof trusted>) => unknown][] = [["the user changed it on the page", t => good(setGoal(t.r.store, t.id, "A pond for ducks"))], ["the planner changed it", t => good(t.call("plan", { goal: "A pond for ducks" }))],
  ["the user had it changed in the main chat", async t => { t.write({ title: "The lake" }); t.r.model.next = [async p => { await p.call("lines", { topics: [{ topic: p.name("K", "The lake"), goal: "A pond for ducks" }] }); return "about: none\nDone."; }]; await t.r.f.hear("The lake is to be a pond for ducks now", null); await t.r.f.idle(); }]];
for (const [who, change] of NEW_GOAL) test(`with another goal nothing starts by itself until the user gives a go for that one: ${who}`, async () => {
  const t = trusted();
  t.go("P1");
  await t.begun(1);
  // The same goal once more is no other one.
  good(t.call("plan", { goal: "The lake holds water" }));
  good(t.starts("P2"));
  await t.begun(2);
  t.tick();
  await change(t);
  expect(t.r.store.topic(t.id)!.goal).toBe("A pond for ducks");
  t.call("plan");
  await t.refused("P3");
  t.go("P4");
  await t.begun(3);
  good(t.starts("P3"));
  await t.begun(4);
});

test("another goal and a start by itself in one call start nothing", async () => {
  const t = trusted();
  t.go("P1");
  await t.begun(1);
  expect(t.call("plan", { goal: "A pond for ducks", start: ["P2"], by: ["D1"] }).ok).toBe(false);
  await t.begun(1);
  expect(t.of("P2").go).toBe(0);
});

test("what the user stopped or held back starts only when they start it, and the rest still goes on by itself, also after a restart of Fetch", async () => {
  const t = trusted(), { r } = t;
  t.write({ piece: [{ id: "P2", behind: "P1" }, { id: "P4", behind: "P1" }] });
  t.go("P1");
  await t.begun(1);
  t.go("P3", "P4");
  await t.begun(2);
  good(t.starts("P2"));
  await t.stop("P3");
  t.tick();
  good(hold(r.store, t.of("P4").id));
  for (const again of [false, true]) {
    if (again) await r.restart();
    expect(await t.refused("P3")).toContain("P3");
    expect(await t.refused("P4")).toContain("P4");
    // One that may start doesn't take one along that may not.
    expect(t.call("plan", { start: ["P5", "P3"], by: ["D1"] }).ok).toBe(false);
    expect([again, t.of("P5").go, t.stands("P2"), t.stands("P3")]).toEqual([again, 0, "waits", "stopped"]);
  }
  good(t.starts("P5"));
  await t.begun(3);
  // It was started by itself before the restart, and still says so.
  t.finishes("P1");
  await t.begun(4);
  expect([t.shown("P2").rests, t.shown("P5").rests]).toEqual([expect.stringContaining("Blue clay"), expect.stringContaining("Blue clay")]);
  // The user starts both themselves: then they are theirs, and no decision's. The first goes back to its agent, which is at rest here.
  t.go("P3", "P4");
  await until("the words arrived", () => r.agents.sent.length);
  await t.begun(5);
  expect([t.stands("P3"), t.shown("P3").rests, t.stands("P4"), t.shown("P4").rests]).toEqual(["rests", undefined, "going", undefined]);
});

test("when the one piece the user started was stopped by them, nothing more starts by itself, whatever the planner had started meanwhile", async () => {
  const t = trusted();
  t.go("P1");
  await t.begun(1);
  good(t.starts("P2"));
  await t.begun(2);
  await t.stop("P1");
  await t.refused("P3");
  t.says("Go on with the bench");
  good(t.call("plan", { start: ["P5"], go: "go on with the bench" }));
  good(t.starts("P3"));
  await t.begun(4);
});

test("the user's yes still holds when the planner starts the piece they had started anew, after its start had failed", async () => {
  const t = trusted(), { r } = t;
  r.agents.onStart = async () => ({ ok: false, why: "the disk is full" });
  t.go("P1");
  await until("it failed", () => t.stands("P1") === "failed");
  r.agents.onStart = async () => ({ ok: true, note: "" });
  good(t.starts("P1"));
  await t.begun(2);
  expect(t.starts("P2")).toMatchObject({ ok: true });
  await t.begun(3);
});

test("a start by itself names decisions that stand in the plan, all of them", async () => {
  const t = trusted();
  t.go("P1");
  await t.begun(1);
  t.tick();
  good(edit(t.r.store, t.of("D2").id, { gone: true }));
  t.call("plan");
  for (const by of [["D2"], ["D9"], ["O1"], ["P1"], ["Blue clay"], ["D1", "D2"]]) await t.refused("P2", ...by);
  good(t.starts("P2", "D1"));
  await t.begun(2);
});

test("a start needs the user's words or decisions, not both and not neither, and those need a start; else nothing is written either", async () => {
  const t = trusted();
  t.go("P1");
  await t.begun(1);
  t.says("Fill it");
  const before = JSON.stringify([points(t.r.store, t.id, true), t.r.store.topic(t.id)]);
  for (const w of [{ start: ["P2"] }, { start: ["P2"], by: [] }, { start: ["P2"], go: "fill it", by: ["D1"] }, { by: ["D1"] }, { go: "fill it" }]) expect([w, t.call("plan", { decided: [{ text: "Sand" }], ...w })]).toEqual([w, { ok: false, why: expect.stringContaining("start") }]);
  await t.begun(1);
  expect(JSON.stringify([points(t.r.store, t.id, true), t.r.store.topic(t.id)])).toBe(before);
});

for (const first of ["the user's next words", "what Fetch tells it next"]) test(`a planner from before these rules hears of them once, with ${first}, and one that starts now does not`, async () => {
  const t = thread({ older: true, plan: { piece: [P("Dig"), P("Fill")] } }), { r } = t;
  /** For each thing a planner was sent, whether the new rules came with it. */
  const heard = (who: Id) => r.store.deliveriesTo(who).map(d => /one yes/i.test(`${d.text}\n${d.aside}`)), sent = async (does: () => unknown) => { const n = heard(t.me).length; await does(); await until("the planner was sent something", () => heard(t.me).length > n); await calm(); };
  t.go("P1");
  await t.begun(1);
  t.go("P2");
  await t.begun(2);
  expect(heard(t.me)).toEqual([]);
  const words = () => sent(() => t.says("Go on")), news = (name: string) => () => sent(() => t.saysFinished(name)), [one, two] = first.startsWith("the user") ? [words, news("P1")] : [news("P1"), words];
  await one();
  expect(heard(t.me)).toEqual([true]);
  await two();
  await r.restart();
  await words();
  await news("P2")();
  expect(heard(t.me)).toEqual([true, false, false, false]);
  // It has them from its start.
  const pond = r.f.planning.open(r.store.project("Pond", r.folder("work/pond")).id), says = (text: string) => { t.tick(); r.f.talk.say(pond, text); };
  says("Let us think");
  await until("its planner is there", () => r.agents.live.some(l => l.topic === pond));
  expect(r.agents.started.at(-1)).toMatchObject({ topic: pond, prompt: expect.stringMatching(/one yes/i) });
  const fresh = r.agents.live.find(l => l.topic === pond)!.id;
  says("About the reeds");
  await until("the words are on their way", () => heard(fresh).length === 1);
  await r.restart();
  says("And the shore");
  await until("the words are on their way", () => heard(fresh).length === 2);
  expect(heard(fresh)).toEqual([false, false]);
});

test("decisions named in go start a piece as by does, and are refused as there", async () => {
  const t = trusted(), starts = (name: string, go: string) => t.call("plan", { start: [name], go }).ok;
  expect(starts("P1", "D1")).toBe(false);
  t.go("P1");
  await t.begun(1);
  await t.stop("P1");
  expect(starts("P2", "D1")).toBe(false);
  t.go("P5");
  await t.begun(2);
  expect([starts("P1", "D1"), starts("P2", "D9"), starts("P2", "D1, D9"), starts("P2", "O1")]).toEqual([false, false, false, false]);
  await t.begun(2);
  expect([starts("P2", "D2"), starts("P3", "D1, D2")]).toEqual([true, true]);
  await t.begun(4);
  expect([t.shown("P2").rests, t.shown("P3").rests]).toEqual([expect.stringMatching(/^Two metres$/), expect.stringMatching(/Blue clay.*Two metres/)]);
  // Nor is a start like that a yes of the user's, or good for another goal.
  await t.stop("P5");
  expect(starts("P4", "D1")).toBe(false);
  t.go("P5");
  await calm();
  t.tick();
  good(setGoal(t.r.store, t.id, "A pond for ducks"));
  t.call("plan");
  expect([starts("P4", "D1"), t.of("P4").go]).toEqual([false, 0]);
});

test("Stop on a piece that went to a topic that was there tells its agent so and leaves it running, and the user can start the piece again", async () => {
  const t = thread(), { r } = t, dam = r.topic("The dam"), line = () => new Page(r.f).lines(t.id).entries.find(e => e.id === t.of("P1").line) as { stop?: boolean; state?: string };
  t.write({ decided: [{ text: "Blue clay" }], piece: [P("Raise the dam", { goes: dam.id }), P("Dig")] });
  t.go("P1", "P2");
  await until("the words arrived", () => r.agents.sent.length);
  await calm();
  expect(line()).toMatchObject({ stop: true, state: "done" });
  t.tick();
  await r.f.stop(t.of("P1").line);
  await until("it is told", () => r.agents.sent.length === 2);
  expect([r.agents.sent[1]!.to, r.agents.stopped, t.stands("P1")]).toEqual([dam.agent, [], "stopped"]);
  expect(r.agents.sent[1]!.text).toMatch(/user stopped.*Raise the dam/s);
  expect(line()).toMatchObject({ stop: false, state: "stopped" });
  // A second press says nothing twice, and the planner can't start it.
  await r.f.stop(t.of("P1").line).catch(() => {});
  expect(t.call("plan", { start: ["P1"], by: ["D1"] }).ok).toBe(false);
  await calm();
  expect(r.agents.sent).toHaveLength(2);
  t.go("P1");
  await until("it has the piece again", () => r.agents.sent.length === 3);
  await calm();
  expect([r.agents.sent[2]!.to, r.agents.sent[2]!.text.includes("Raise the dam can be seen"), t.stands("P1"), line().stop]).toEqual([dam.agent, true, "rests", true]);
});

// ---- the tools ----

test("the plan tool gives and writes the plan for the planner, and nobody else has it", () => {
  const t = thread({ plan: { goal: "The lake holds water", decided: [{ text: "Blue clay" }], piece: [P("Dig")] } }), { r } = t, lake = r.topic("Lake survey");
  expect(t.call("plan", {}, lake.agent).ok).toBe(false);
  expect(t.call("plan", { decided: [{ text: "Sand" }] }, lake.agent).ok).toBe(false);
  expect(points(r.store, lake.id)).toEqual([]);
  const read = good(t.call("plan")).text;
  for (const fact of ["The lake holds water", "D1", "Blue clay", "P1", "Dig can be seen"]) expect(read).toContain(fact);
  expect(good(t.call("plan", { title: "The lake", decided: [{ id: "D1", text: "Grey clay" }], pieces: [{ text: "Fill", done: "it is wet", after: "P1", goes_to: lake.id }] })).text).toContain("Grey clay");
  expect([r.store.topic(t.id)!.title, t.of("P2")]).toEqual(["The lake", expect.objectContaining({ behind: t.of("P1").id, goes: lake.id })]);
});

test("a refused write shows the planner what the user changed, and then it can write", () => {
  const t = thread({ plan: { decided: [{ text: "Two metres" }] } });
  t.call("plan");
  t.tick();
  good(edit(t.r.store, t.of("D1").id, { text: "Three metres" }));
  const four = { decided: [{ id: "D1", text: "Four metres" }], parked: [{ text: "A boat" }] }, no = t.call("plan", four);
  expect(no).toMatchObject({ ok: false, why: expect.stringContaining("Three metres") });
  expect(points(t.r.store, t.id).map(p => p.text)).toEqual(["Three metres"]);
  good(t.call("plan", four));
  expect(points(t.r.store, t.id).map(p => p.text).sort()).toEqual(["A boat", "Four metres"]);
});

test("nobody puts a second agent on a planning thread or splits it: not its planner, and not the assistant", () => {
  const t = thread(), { r } = t, lake = r.topic("Lake survey");
  expect(t.call("second_agent", { subject: "the shore", words: "Map it" }).ok).toBe(false);
  const c: GateContext = { store: r.store, table: "", chat: "", starts: 0, words: "", folder: "", known: true, staffed: () => true, full: () => false, mine: () => true }, none = { first: "none", ask: "" } as const;
  const second = (topic: Id) => ({ do: "second", topic, subject: "the shore", how: "fresh", words: "", runner: "", doubt: none }) as Parameters<typeof gate>[0];
  expect(gate(second(t.id), c)).toHaveProperty("refuse");
  expect(gate({ do: "split", topic: t.id, agent: t.me, title: "The shore", goal: "" } as Parameters<typeof gate>[0], c)).toHaveProperty("refuse");
  expect(gate(second(lake.id), c)).toEqual({ go: true });
});

test("fetch role says for a planner's session what it may write to, also before it is known, and nothing for any other", async () => {
  const p = place(), [plan, lake] = p.look(s => { const plan = s.makeTopic({ kind: "plan", title: "Pond" }).id, lake = s.makeTopic({ title: "Lake" }).id; s.seen({ provider: "claude", session: "thinks", topic: plan }); s.seen({ provider: "claude", session: "digs", topic: lake }); return [plan, lake]; });
  const role = async (env: Record<string, string>) => { let out = ""; expect(await agentCommand("role", [], { env: { ...p.env, ...env }, cwd: p.work, stdin: async () => "", out: x => { out += x; }, err: () => {} })).toBe(0); return out; };
  const known = JSON.parse(await role({ CLAUDE_CODE_SESSION_ID: "thinks" }));
  expect([known.planner, known.free.includes("/tmp"), known.free.includes(p.work)]).toEqual([true, true, false]);
  expect(JSON.parse(await role({ CLAUDE_CODE_SESSION_ID: "new", FETCH_TOPIC: plan! }))).toMatchObject({ planner: true });
  for (const env of [{ CLAUDE_CODE_SESSION_ID: "digs" }, { CLAUDE_CODE_SESSION_ID: "new", FETCH_TOPIC: lake! }, { CLAUDE_CODE_SESSION_ID: "new" }, {}] as Record<string, string>[]) expect(await role(env)).toBe("");
  expect(p.look(s => s.agents().length)).toBe(2);
});

// ---- tidying up ----

const LEFT: [string, Written, string[], boolean][] = [["an open question", { open: [{ text: "Which shore?" }] }, [], false], ["a piece that was not handed off", { piece: [P("Dig")] }, [], false], ["a piece that runs", { piece: [P("Dig")] }, ["go"], false], ["a parked idea", { parked: [{ text: "A boat" }] }, [], false],
  ["only decisions", { decided: [{ text: "Clay" }] }, [], true], ["a finished piece", { piece: [P("Dig")] }, ["go", "finish"], true]];
for (const [what, plan, does, goes] of LEFT) test(`a quiet thread with ${what} ${goes ? "is archived" : "stays until the user archives it"}`, async () => {
  const t = thread({ plan, finished: async () => ({ finished: true, left: "" }) }), { r } = t, gone = () => !!r.store.topic(t.id)!.closed;
  if (does.includes("go")) { t.go("P1"); await t.begun(1); r.agents.set(t.on("P1"), "idle"); }
  if (does.includes("finish")) t.finishes("P1");
  await calm();
  // The piece's own topic is not what is asked here.
  if (does.includes("go")) r.f.tidy.star(t.of("P1").topic, true);
  r.clock.now += 9 * DAY;
  await r.f.tidy.tick();
  expect(gone()).toBe(goes);
  if (!goes) { expect(await r.f.tidy.archive(t.id)).toBe(""); expect(gone()).toBe(true); }
});

const USED: [string, (t: ReturnType<typeof thread>) => unknown][] = [["words", t => t.says("Let us think")], ["a line", t => t.write({ open: [{ text: "Which shore?" }] })], ["a planner", t => t.r.agents.add("thinks", t.id)], ["a goal", t => good(setGoal(t.r.store, t.id, "A pond"))], ["a name of the user's", t => t.r.f.tidy.rename(t.id, "The pond")]];
test("New plan opens the empty thread there is, for its own project, and an empty one goes after a day", () => {
  const t = thread({ planner: false }), { r } = t, sky = r.store.project("Sky", r.folder("work/sky")).id;
  expect(r.f.planning.open(t.project)).toBe(t.id);
  const other = r.f.planning.open(sky);
  expect(r.store.topic(other)).toMatchObject({ project: sky, kind: "plan" });
  expect(() => r.f.planning.open("nothing")).toThrow();
  r.clock.now += 20 * HOUR;
  r.f.planning.sweep();
  expect(r.store.topic(t.id)).not.toBeNull();
  r.clock.now += 5 * HOUR;
  r.f.planning.sweep();
  expect([r.store.topic(t.id), r.store.topic(other)]).toEqual([null, null]);
});
for (const [what, use] of USED) test(`a thread with ${what} in it is not taken for an empty one, today or after a day`, async () => {
  const t = thread({ planner: false }), { r } = t;
  await use(t);
  await calm();
  const next = r.f.planning.open(t.project);
  r.clock.now += 2 * DAY;
  r.f.planning.sweep();
  expect([next === t.id, !!r.store.topic(t.id)]).toEqual([false, true]);
});

// ---- the page's requests ----

/** The page's own server, with a thread in it that has a plan. */
function served() {
  const r = pageRig(), p = r.open(), project = r.store.project("Lake", "/w/lake").id, id = r.fetch.planning.open(project);
  good(write(r.store, id, { title: "The lake", goal: "The lake holds water", decided: [{ text: "Clay", why: "it holds" }], piece: [P("Dig"), P("Fill", { behind: "Dig" })] }));
  r.clock.now += 1000;
  const of = (name: string) => points(r.store, id, true).find(x => nameOf(x) === name)!, all = () => JSON.stringify([r.store.topics(), points(r.store, id, true), r.store.chat(id), r.agents.did]);
  return { r, p, project, id, of, all };
}

test("the page's requests open a thread, change its lines and goal, and hand off, hold and hurry its pieces", async () => {
  const { r, p, project, id, of } = served(), post = async (path: string, body: object) => { r.clock.now += 1000; const a = await p.post(path, body); expect([path, body, a.status]).toEqual([path, body, 200]); return a.json() as Promise<any>; };
  const made = await post("/plan", { project });
  expect(r.store.topic(made.topic)).toMatchObject({ kind: "plan", project });
  expect(made.topic).not.toBe(id);
  await post("/line", { id: of("D1").id, text: "Blue clay" });
  expect(of("D1")).toMatchObject({ text: "Blue clay", why: "it holds" });
  await post("/line", { id: of("D1").id, gone: true });
  expect(of("D1").gone).toBeGreaterThan(0);
  // Struck by mistake: the page still has it, to be put back.
  expect(r.page.kept().plans[id]!.lines.find(l => l.id === of("D1").id)).toMatchObject({ gone: true });
  await post("/line", { id: of("D1").id, gone: false });
  expect(of("D1").gone).toBe(0);
  await post("/line", { topic: id, goal: "A pond" });
  expect(r.store.topic(id)!.goal).toBe("A pond");
  await post("/handoff", { topic: id, ids: [of("P1").id, of("P2").id] });
  await settle();
  expect([r.agents.did, !!of("P2").go]).toEqual([["start"], true]);
  await post("/handoff", { id: of("P2").id, how: "hold" });
  expect(of("P2").go).toBe(0);
  await post("/handoff", { topic: id, ids: [of("P2").id] });
  await post("/handoff", { id: of("P2").id, how: "now" });
  await settle();
  expect(r.agents.did).toEqual(["start", "start"]);
});

test("on the page, “Hand off…” is the yes for what follows, and Stop, holding back and another goal take it from the planner", async () => {
  const { r, p, id, of } = served(), me = r.agents.add("planner", id), desk = new Desk(r.store, r.state), tick = () => { r.clock.now += 1000; };
  const post = async (path: string, body: object) => { tick(); expect([path, (await p.post(path, body)).status]).toEqual([path, 200]); await settle(); };
  const starts = async (name: string) => { tick(); const ok = desk.run("plan", { start: [name], by: ["D1"] }, r.store.agent(me)!).ok; r.fetch.planning.look(); await settle(); return ok; };
  const line = async (name: string) => (await p.json(`/chat?id=${id}`)).entries.find((e: { id: Id }) => e.id === of(name).line);
  tick();
  good(write(r.store, id, { piece: [P("Fence"), P("Bench"), P("Gate")] }));
  expect(await starts("P3")).toBe(false);
  await post("/handoff", { topic: id, ids: [of("P1").id, of("P2").id] });
  await post("/handoff", { id: of("P2").id, how: "hold" });
  expect([await starts("P2"), await starts("P3")]).toEqual([false, true]);
  expect(await line("P3")).toMatchObject({ rests: "Clay", stop: true });
  expect((await line("P1")).rests).toBeUndefined();
  r.agents.add("fences", of("P3").topic, "working");
  await post("/stop", { id: of("P3").line });
  expect([await line("P3"), await starts("P3"), await starts("P4")]).toEqual([expect.objectContaining({ state: "stopped", stop: false }), false, true]);
  await post("/line", { topic: id, goal: "A pond" });
  desk.run("plan", {}, r.store.agent(me)!);
  expect([await starts("P5"), of("P5").go]).toEqual([false, 0]);
});

test("words said on the page in a planning thread go to its planner, whatever the page thought it was", async () => {
  const { r, p, id } = served(), agent = r.agents.add("planner", id);
  for (const more of [{}, { direct: false }, { direct: true }]) expect((await p.post("/say", { topic: id, text: "Two metres", ...more })).status).toBe(200);
  await settle();
  expect([r.told, r.agents.did]).toEqual([[], Array(3).fill("words: Two metres")]);
  expect(r.store.chat(id).filter(m => m.who === "you").map(m => m.agent)).toEqual([agent, agent, agent]);
});

test("a request that makes no sense is answered with a sentence and changes nothing", async () => {
  const { p, id, of, all } = served(), before = all(), d = of("D1").id, bad: [string, unknown][] = [
    ["/plan", {}], ["/plan", { project: "nothing" }], ["/plan", null], ["/line", {}], ["/line", { id: "nothing", text: "Sand" }], ["/line", { id: d, text: "" }], ["/line", { id: d, text: "x".repeat(9000) }], ["/line", { topic: id, goal: "  " }], ["/line", { topic: id, goal: "" }], ["/line", { topic: "nothing", goal: "A pond" }],
    ["/handoff", {}], ["/handoff", { topic: id, ids: [] }], ["/handoff", { topic: id, ids: [d] }], ["/handoff", { topic: id, ids: [of("P2").id] }], ["/handoff", { topic: "nothing", ids: [of("P1").id] }], ["/handoff", { topic: id, ids: "all" }], ["/handoff", { id: of("P2").id, how: "hold" }], ["/handoff", { id: "nothing", how: "now" }],
    ["/say", { topic: id, text: " " }], ["/say", { topic: id }],
  ];
  for (const [path, body] of bad) {
    const a = await p.post(path, body);
    expect([path, body, a.status >= 400, ((await a.json()) as { error?: string }).error]).toEqual([path, body, true, expect.stringMatching(/^[A-Z“].*\w.*\.$/s)]);
  }
  await settle();
  expect(all()).toBe(before);
});

test("a request that names a line and no change of it leaves it as the planner wrote it", async () => {
  const { p, of, all } = served(), before = all(), id = of("D1").id;
  for (const body of [{ id }, { id, text: 5 }, { id, gone: "yes" }]) await p.post("/line", body);
  expect(all()).toBe(before);
});

/** The thread on the page with a card that an earlier planner's words left there. */
function carded(text: string) {
  const t = served(), { r, id } = t, before = r.agents.add("planner before", id), now = r.agents.add("planner", id), other = r.fetch.planning.open(r.store.project("Pond", "/w/pond").id), there = r.agents.add("planner there", other);
  const ask = (who: Id, words: string, found: string) => good(r.store.ask(who, { kind: "direction", text: words, found })).id;
  const card = ask(before, text, `I looked at it all. ${text}`), stay = [ask(now, "Shall I start with piece 1?", ""), ask(there, "Shall the agent start piece 1?", "Shall the agent start piece 1?")];
  r.agents.live = r.agents.live.filter(l => l.id !== before);
  r.clock.now += 1000;
  return { ...t, card, stay, open: () => r.store.open().map(q => q.id).sort() };
}
for (const text of ["Shall the agent start piece 4, the sluice?", "Should agents build and check two more pieces?", "May the water work begin now?"])
  test(`“Hand off…” settles the card that asked “${text}”, and no agent's own card or another thread's`, async () => {
    const { p, id, of, card, stay, open, r } = carded(text);
    expect((await p.post("/handoff", { topic: id, ids: [of("P1").id] })).status).toBe(200);
    expect([r.store.question(card)!.settled?.how, open()]).toEqual(["withdrawn", [...stay].sort()]);
    await settle();
  });
for (const text of ["How many boats should the pier hold on a busy day?", "Should the wall of piece 4 be clay or concrete?"])
  test(`“Hand off…” leaves the card that asks “${text}”`, async () => {
    const { p, id, of, card, open } = carded(text);
    expect((await p.post("/handoff", { topic: id, ids: [of("P1").id] })).status).toBe(200);
    expect(open()).toContain(card);
    await settle();
  });

test("a hand-off that is refused, held back or hurried settles no card", async () => {
  const { r, p, id, of, open } = carded("Shall the agent start piece 1?"), all = open();
  // The second piece waits for the first, which has no go.
  expect((await p.post("/handoff", { topic: id, ids: [of("P2").id] })).status).toBeGreaterThanOrEqual(400);
  expect(open()).toEqual(all);
  for (const how of ["hold", "now"]) {
    r.clock.now += 1000;
    good(go(r.store, id, ["P1", "P2"].filter(n => !of(n).go).map(n => of(n).id)));
    expect([how, (await p.post("/handoff", { topic: id, id: of("P2").id, how })).status]).toEqual([how, 200]);
    expect([how, open()]).toEqual([how, all]);
  }
  await settle();
});

// ---- what the planner asks in the talk ----

const ASKS = "The dam can be clay or stone.\n\nWhich of the two?", SECONDS = 5000;
/** A thread whose planner writes to the user, with a reader that finds a question in all it is given. `onSort` is what happens while it reads. */
function reading(onSort: () => void = () => {}) {
  const given: string[] = [], sort = async (w: LastWords): Promise<Sorted> => { given.push(w.text); onSort(); return { kind: "question", ask: "Clay or stone?", options: [{ label: "A", line: "clay" }, { label: "B", line: "stone" }], pick: null, left: "" }; };
  const t = thread({ sort }), { r, me, id } = t, page = new Page(r.f);
  r.agents.lines.add(me);
  let n = 0;
  return { ...t, given,
    /** The planner wrote this and rests. Fetch looked once, at the moment it was written. */
    async wrote(text: string) { r.agents.writes(me, { id: `t${++n}`, text, done: true, at: r.clock.now }); r.agents.words[me] = { text, at: r.clock.now, ended: true }; r.agents.set(me, "idle"); await calm(); },
    async passes(ms: number) { r.clock.now += ms; for (let i = 0; i < 3; i++) { r.agents.set(me, "idle"); await calm(); } },
    /** The thread is on the page, in front of the user, or no longer. */
    looks(here: boolean) { r.f.talk.watch("page", here ? id : ""); },
    open: () => r.store.open().map(q => ({ topic: q.topic, text: q.asked.text, found: q.found })),
    onPage: () => page.kept().queue as { id: string; read?: boolean; back?: number }[],
    calls: () => callers(page.kept()).filter((x: { kind: string }) => x.kind === "question").length,
  };
}
const FOUND = { text: "Clay or stone?", found: ASKS };

test("what the planner asks while the user reads along is an open question within seconds, and calls nobody until it was snoozed and is back", async () => {
  const t = reading(), { r, id } = t;
  t.looks(true);
  await t.wrote(ASKS);
  expect(t.open()).toEqual([]);
  await t.passes(SECONDS);
  expect([t.given, t.open()]).toEqual([[ASKS], [{ topic: id, ...FOUND }]]);
  // Going elsewhere now changes nothing: it was read.
  t.looks(false);
  await t.passes(HOUR);
  expect([t.given.length, t.onPage().map(q => q.read), t.calls()]).toEqual([1, [true], 0]);
  r.f.snooze([t.onPage()[0]!.id], r.clock.now + HOUR);
  expect(t.calls()).toBe(0);
  r.clock.now += 2 * HOUR;
  await r.restart(); // Which looks at once whose time is up.
  const [q, ...more] = new Page(r.f).kept().queue;
  expect([more, !!q!.back, callers(new Page(r.f).kept()).filter((x: { kind: string }) => x.kind === "question").map((x: { id: string }) => x.id)]).toEqual([[], true, [q!.id]]);
});

test("it is found within seconds also when nothing else happens meanwhile", async () => {
  const t = reading();
  t.looks(true);
  await t.wrote(ASKS);
  t.r.clock.now += SECONDS;
  // This is about a real clock, so it is waited for, but not for the look that comes every 20 seconds.
  for (const end = performance.now() + 7000; !t.open().length && performance.now() < end;) await Bun.sleep(20);
  expect(t.open()).toMatchObject([FOUND]);
}, 10_000);

test("what the planner writes without a question mark while the user reads along is never sorted", async () => {
  const t = reading();
  t.looks(true);
  await t.wrote("The dam is clay now, as you said.");
  await t.passes(SECONDS);
  await t.passes(HOUR);
  expect([t.given, t.open()]).toEqual([[], []]);
});

test("what the planner asks while the user is away waits a minute as ever, and calls them", async () => {
  const t = reading();
  t.looks(false);
  await t.wrote(ASKS);
  await t.passes(SECONDS);
  expect(t.given).toEqual([]);
  await t.passes(HOUR);
  expect([t.open(), t.onPage().map(q => "read" in q), t.calls()]).toEqual([[{ topic: t.id, ...FOUND }], [false], 1]);
});

test("words to the planner before its question is found, or while it is being sorted, keep it from being filed; words after that settle it", async () => {
  const before = reading();
  before.looks(true);
  await before.wrote(ASKS);
  before.says("Stone.");
  await before.passes(SECONDS);
  await before.passes(HOUR);
  expect(before.open()).toEqual([]);

  const during = reading(() => { during.says("Stone."); });
  during.looks(true);
  await during.wrote(ASKS);
  await during.passes(SECONDS);
  expect([during.given, during.open()]).toEqual([[ASKS], []]);

  const after = reading();
  after.looks(true);
  await after.wrote(ASKS);
  await after.passes(SECONDS);
  expect(after.open()).toHaveLength(1);
  after.says("Stone.");
  expect([after.open(), after.onPage()]).toEqual([[], []]);
});
