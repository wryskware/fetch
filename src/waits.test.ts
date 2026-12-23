// What agents hand to Fetch to wait for, and the word about work left, from docs/design.md ("An agent hands its waiting to Fetch", "An agent that stops with work
// left"). The first four are the first checks; the others were written from what must hold. The store and the files are real, the agents write down what they
// are given, and time moves only when a test moves it. How news that nobody asked for is told is in wakes.test.ts.
import { afterEach, expect, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Desk } from "./desk/desk";
import { Page } from "./page";
import type { Sorted } from "./reader";
import { cleanUp, HOUR, MIN, rig, until, type Rig } from "./testing/fetch";
import { element, useDom, within, wordsIn } from "./testing/page-dom";
import { lineIn } from "./waits";
// @ts-expect-error the page is plain JavaScript, without types
import { morph } from "../web/dom.js";
// @ts-expect-error the page is plain JavaScript, without types
import { doing, drawSide, taskLine } from "../web/side.js";

afterEach(cleanUp);
const one = () => { const r = rig(), { id: topic, agent } = r.topic("Lake survey"), desk = new Desk(r.store, r.home); return { r, topic, agent, wait: (i: object) => { const o = desk.run("wait", i as never, r.store.agent(agent)!); return o.ok ? o.text : `NO ${o.why}`; } }; };
async function pass(r: Rig, ms: number) { r.clock.now += ms; r.f.waits.look(); await r.f.wakes.look(); await r.f.idle(); }

test("a file, a line, a run and a time are looked after, and the agent is told once", async () => {
  const { r, agent, topic, wait } = one(), file = join(r.home, "done"), log = join(r.home, "log");
  writeFileSync(log, "begun\n");
  expect(wait({ for: "the marker", minutes: 60, file })).toStartWith("Fetch looks after it");
  expect(wait({ for: "the log", minutes: 60, file: log, line: "begun" })).toStartWith("It is there already");
  wait({ for: "the log", minutes: 60, file: log, line: "all done" });
  wait({ for: "a look at the sky", minutes: 5 });
  const run = r.store.setTask({ source: "labd", ref: "j1" }, { title: "timing", topic, now: "on workshop", time: { spent: 0, expected: 20 * MIN, at: r.clock.now } });
  wait({ for: "half the timing", minutes: 60, run: "j1", half: true });
  expect(run.ok && r.f.waits.of(agent).map(w => w.what)).toEqual(["a look at the sky", "the marker", "the log", "half the timing"]);
  await pass(r, 4 * MIN);
  expect(r.agents.sent).toEqual([]);
  await pass(r, MIN);
  expect(r.agents.sent.map(s => s.text)).toEqual([expect.stringContaining("The time you asked for is over")]);
  appendFileSync(log, "all "); await pass(r, 0); appendFileSync(log, "done\n");
  r.agents.words[agent] = { text: "On.", at: r.clock.now + 1 };
  await pass(r, 5 * MIN);
  expect(r.agents.sent.slice(1).map(s => [s.text.includes("the log"), s.text.includes("about halfway")])).toEqual([[true, true]]);
  writeFileSync(file, "");
  r.agents.words[agent] = { text: "On.", at: r.clock.now + 1 };
  await pass(r, MIN);
  expect([r.agents.sent.length, r.f.waits.of(agent)]).toEqual([3, []]);
});

test("what doesn't come by its latest time is told as such", async () => {
  const { r, wait } = one();
  wait({ for: "the marker", minutes: 30, file: join(r.home, "never") });
  await pass(r, 29 * MIN);
  expect(r.agents.sent).toEqual([]);
  await pass(r, MIN);
  expect(r.agents.sent[0]!.text).toContain("hasn't come by");
});

test("a line is found across the pieces a big file is read in, and once a file is written anew", () => {
  const { r } = one(), f = join(r.home, "big"), pad = "x".repeat((1 << 22) - 3);
  writeFileSync(f, pad + "all done\n");
  expect(lineIn(f, "all done").found).toBe(true);
  writeFileSync(f, pad);
  const a = lineIn(f, "all done");
  writeFileSync(f, "all done");
  expect([a.found, lineIn(f, "all done", a.next).found]).toEqual([false, true]);
});

test("an agent that stopped with work left hears so once, unless something holds it", async () => {
  const { r, agent, wait } = one(), stop = () => { r.agents.words[agent] = { text: "I will read the result.", at: r.clock.now, ended: true }; r.f.wakes.left(agent, r.clock.now, "reading the result"); };
  stop();
  await pass(r, 4 * MIN);
  expect(r.agents.sent).toEqual([]);
  await pass(r, MIN);
  expect(r.agents.sent.map(s => s.text)).toEqual([expect.stringContaining("reading the result")]);
  r.clock.now += MIN; stop();
  await pass(r, HOUR / 2);
  expect(r.agents.sent).toHaveLength(1);
  r.store.send({ topic: r.store.agent(agent)!.topic, agent, text: "And the north shore?" });
  await r.f.under(r.agents.deliver());
  r.clock.now += 5 * MIN; stop();
  wait({ for: "the result", minutes: 90 });
  await pass(r, 10 * MIN);
  expect(r.agents.sent).toHaveLength(2);
});

// ---- one message for each wait ----

/** It writes something in its session, and its turn is over. */
const turn = (r: Rig, agent: string, text = "Going on.") => { r.clock.now += 1; r.agents.words[agent] = { text, at: r.clock.now }; };
const texts = (r: Rig) => r.agents.sent.map(s => s.text);
const marker = (r: Rig) => join(r.home, "marker");
const run = (r: Rig, topic: string, ref = "j1", more = {}) => { const t = r.store.setTask({ source: "labd", ref }, { title: `the ${ref}`, topic, now: "on workshop", ...more }); if (!t.ok) throw Error(t.why); return t.id; };

test("whatever the agent does, it is told at the first look, and never again, also not after a restart", async () => {
  for (const how of ["idle", "asleep", "working", "own"] as const) {
    const { r, agent, topic, wait } = one();
    wait({ for: "the marker", minutes: 60, file: marker(r) });
    if (how === "own") r.agents.own.add(agent); else r.agents.set(agent, how);
    await pass(r, MIN);
    expect([how, texts(r)]).toEqual([how, []]);
    writeFileSync(marker(r), "");
    await pass(r, 20_000);
    expect([how, texts(r)]).toEqual([how, [expect.stringContaining("the marker")]]);
    await pass(r, 20_000);
    r.agents.set(agent, "idle"); turn(r, agent);
    await pass(r, MIN);
    await r.restart();
    for (let i = 0; i < 4; i++) await pass(r, HOUR);
    expect([how, r.agents.sent.length, r.f.waits.of(agent), r.store.topic(topic)!.closed]).toEqual([how, 1, [], 0]);
  }
});

test("an agent at a permission prompt is told right after it, and only once though the latest time passed meanwhile", async () => {
  const { r, agent, wait } = one();
  wait({ for: "the marker", minutes: 5, file: marker(r) });
  r.agents.set(agent, "needs");
  await pass(r, MIN);
  writeFileSync(marker(r), "");
  await pass(r, MIN); await pass(r, HOUR);
  expect(texts(r)).toEqual([]);
  r.agents.set(agent, "working");
  await pass(r, 0);
  expect(texts(r)).toEqual([expect.stringContaining("the marker")]);
  r.agents.set(agent, "idle"); turn(r, agent);
  await pass(r, HOUR);
  expect(texts(r)).toHaveLength(1);
});

test("Fetch closed at the latest time tells it afterwards; what came by then has come, though its time is over", async () => {
  const { r, agent: a, wait } = one(), pier = r.topic("Pier"), b = pier.agent;
  wait({ for: "the marker", minutes: 30, file: marker(r) });
  expect(new Desk(r.store, r.home).run("wait", { for: "the other marker", minutes: 30, file: join(r.home, "never") }, r.store.agent(b)!).ok).toBe(true);
  await r.f.close();
  r.clock.now += 3 * HOUR;
  writeFileSync(marker(r), "");
  await r.restart();
  r.agents.set(a, "idle"); // any change of any agent is an occasion to look
  await until("both are told", () => r.agents.sent.length === 2);
  await r.f.idle();
  const to = (id: string) => r.agents.sent.filter(s => s.to === id).map(s => /hasn't come/.test(s.text));
  expect([to(a), to(b)]).toEqual([[false], [true]]);
});

test("a wait that was ended with over, or whose topic was closed, tells nothing, also once the topic is open again", async () => {
  const { r, agent, topic, wait } = one(), id = () => r.f.waits.of(agent)[0]!.id;
  const begin = () => { wait({ for: "the marker", minutes: 30, file: marker(r) }); wait({ for: "a time", minutes: 40 }); };
  begin();
  expect(wait({ over: "nothing" })).toStartWith("NO ");
  expect(wait({ over: id() })).toContain("the marker");
  expect(r.f.waits.of(agent).map(w => w.what)).toEqual(["a time"]);
  wait({ over: "all" });
  begin();
  r.store.setTopic(topic, "you", { closed: true });
  await pass(r, MIN);
  r.store.setTopic(topic, "you", { closed: false });
  writeFileSync(marker(r), "");
  await pass(r, 2 * HOUR);
  expect([texts(r), r.acts()]).toEqual([[], []]);
});

test("when the agent's tab was closed the user gets one line, and nothing is sent or opened", async () => {
  const { r, agent, topic, wait } = one();
  wait({ for: "the marker", minutes: 30, file: marker(r) });
  r.agents.set(agent, "gone");
  for (let i = 0; i < 6; i++) await pass(r, 10 * MIN);
  expect([r.agents.out(), r.store.waiting()]).toEqual([{ sent: 0, started: 0, stopped: 0 }, []]);
  expect(r.acts().map(m => [m.data.state, m.chat, m.about, m.text.includes("the marker")])).toEqual([["failed", "", [topic], true]]);
});

test("asked news for an agent in a turn doesn't bring it what nobody asked for; both go in one message to one at rest", async () => {
  const { r, agent: a, wait } = one(), pier = r.topic("Pier"), b = pier.agent, news = (agent: string) => r.f.wakes.add({ key: agent, agent, at: r.clock.now, kind: "done", short: "it ended", words: "Your run ended." });
  new Desk(r.store, r.home).run("wait", { for: "a look", minutes: 5 }, r.store.agent(b)!);
  wait({ for: "a look", minutes: 5 });
  news(a); news(b);
  r.agents.set(a, "working");
  await pass(r, 5 * MIN);
  const to = (id: string) => r.agents.sent.filter(s => s.to === id).map(s => [s.text.includes("a look"), s.text.includes("Your run ended.")]);
  expect([to(a), to(b)]).toEqual([[[true, false]], [[true, true]]]);
});

// ---- what is waited for ----

test("a file that is there already is said at once, and nothing is kept", async () => {
  const { r, agent, wait } = one();
  writeFileSync(marker(r), "all done\n");
  for (const more of [{}, { line: "all done" }]) expect(wait({ for: "the marker", minutes: 5, file: marker(r), ...more })).toContain("already");
  expect(r.f.waits.of(agent)).toEqual([]);
  await pass(r, HOUR);
  expect(texts(r)).toEqual([]);
});

test("a line is found when it is written byte by byte, in a file that wasn't there, and only once all of it is there; the rest of it is not passed on", async () => {
  const { r, wait } = one(), log = join(r.home, "log"), bytes = Buffer.from("höher: größer ✓");
  wait({ for: "the log", minutes: 60, file: log, line: "größer ✓" });
  await pass(r, 0);
  for (const b of bytes) { expect(texts(r)).toEqual([]); appendFileSync(log, Uint8Array.of(b)); await pass(r, 1000); }
  expect(texts(r)).toHaveLength(1);
  expect(texts(r)[0]).not.toContain("höher");
});

test("a letter of more than one byte may lie across the pieces a big file is read in", () => {
  const { r } = one(), f = join(r.home, "big");
  writeFileSync(f, "x".repeat((1 << 22) - 3) + "größer\n");
  expect(lineIn(f, "größer").found).toBe(true);
});

test("a line is found in a file that was written anew, whether it is now shorter or longer than before", async () => {
  const before = "epoch of the old run\n".repeat(20), found: Record<string, number> = {};
  for (const [what, now] of [["shorter", "all done\n"], ["longer", `all done\n${before}${before}`]] as const) {
    const { r, wait } = one(), log = join(r.home, "log");
    writeFileSync(log, before);
    wait({ for: "the log", minutes: 60, file: log, line: "all done" });
    await pass(r, MIN);
    writeFileSync(log, now);
    await pass(r, MIN);
    found[what] = r.agents.sent.length;
  }
  expect(found).toEqual({ shorter: 1, longer: 1 });
});

test("a run that ended in any way has come, by its own name or its task's, and the message says how", async () => {
  for (const how of ["done", "failed", "dropped"] as const) for (const by of ["ref", "id"]) {
    const { r, topic, wait } = one(), id = run(r, topic);
    wait({ for: "the timing", minutes: 60, run: by === "id" ? id : "j1" });
    await pass(r, 10 * MIN);
    expect(texts(r)).toEqual([]);
    r.store.endTask(id, how);
    await pass(r, MIN);
    expect([by, texts(r)]).toEqual([by, [expect.stringContaining(how)]]);
  }
});

test("half of a run is by its count, or by its estimate with the clock running on though its source says nothing new", async () => {
  const { r, topic, wait } = one(), parts = (done: number) => run(r, topic, "j1", { count: { done, total: 4, unit: "parts" } });
  parts(1);
  wait({ for: "the parts", minutes: 600, run: "j1", half: true });
  run(r, topic, "j2", { time: { spent: 10 * MIN, expected: 60 * MIN, at: r.clock.now } });
  wait({ for: "the timing", minutes: 600, run: "j2", half: true });
  await pass(r, 19 * MIN);
  expect(texts(r)).toEqual([]);
  await pass(r, MIN);
  expect(texts(r)).toEqual([expect.stringContaining("the timing")]);
  turn(r, r.agents.live[0]!.id);
  parts(2);
  await pass(r, MIN);
  expect(texts(r).slice(1)).toEqual([expect.stringContaining("the parts")]);
});

test("a run nobody knows is told as such after five minutes, and one that shows up by then is followed", async () => {
  const { r, topic, wait } = one(), late = r.topic("Pier");
  wait({ for: "the timing", minutes: 600, run: "j1" });
  new Desk(r.store, r.home).run("wait", { for: "the ghost", minutes: 600, run: "j9" }, r.store.agent(late.agent)!);
  await pass(r, 4 * MIN);
  const id = run(r, topic);
  expect(texts(r)).toEqual([]);
  await pass(r, MIN);
  expect(r.agents.sent.map(s => [s.to, s.text.includes("j9")])).toEqual([[late.agent, true]]);
  await pass(r, HOUR);
  r.store.endTask(id, "done");
  await pass(r, MIN);
  expect(r.agents.sent.filter(s => s.to !== late.agent).map(s => s.text)).toEqual([expect.stringContaining("done")]);
});

test("another topic's agent has come to rest once a turn ended after the call; one that stopped for the user has not", async () => {
  const { r, agent, wait } = one(), pier = r.topic("Pier"), told = () => r.agents.sent.filter(s => s.to === agent).map(s => s.text);
  r.agents.set(pier.agent, "working");
  await pass(r, MIN);
  wait({ for: "the pier", minutes: 600, topic: pier.id });
  await pass(r, 10 * MIN);
  r.agents.set(pier.agent, "needs");
  await pass(r, 10 * MIN);
  expect(told()).toEqual([]);
  r.agents.set(pier.agent, "working");
  await pass(r, MIN);
  r.agents.set(pier.agent, "idle");
  await pass(r, 0);
  expect(told()).toEqual([expect.stringContaining("ended its turn")]);
});

test("a resting agent of another topic that falls asleep had no turn, so it has not come to rest", async () => {
  const { r, wait } = one(), pier = r.topic("Pier");
  r.clock.now += HOUR;
  wait({ for: "the pier", minutes: 600, topic: pier.id });
  await pass(r, MIN);
  r.agents.set(pier.agent, "asleep");
  await pass(r, MIN);
  expect(texts(r)).toEqual([]);
});

// ---- the tool ----

test("the same thing waited for again replaces the older wait, also as one of ten; an eleventh is refused", async () => {
  const { r, agent, wait } = one();
  wait({ for: "the marker", minutes: 10, file: marker(r) });
  wait({ for: "the marker, still", minutes: 60, file: marker(r) });
  wait({ for: "its end", minutes: 60, file: marker(r), line: "end" });
  expect(r.f.waits.of(agent).map(w => w.what).sort()).toEqual(["its end", "the marker, still"]);
  await pass(r, 10 * MIN);
  expect(texts(r)).toEqual([]);
  for (let i = 3; i <= 10; i++) expect(wait({ for: `number ${i}`, minutes: 60, file: `${marker(r)}${i}` })).not.toStartWith("NO ");
  expect(wait({ for: "one too many", minutes: 60, file: `${marker(r)}11` })).toMatch(/^NO .*over/);
  expect(r.f.waits.of(agent)).toHaveLength(10);
  expect(wait({ for: "number 10", minutes: 120, file: `${marker(r)}10` })).not.toStartWith("NO ");
  expect(r.f.waits.of(agent)).toHaveLength(10);
});

test("what can't be waited for is refused in words that name what is wrong, and nothing is kept", () => {
  const { r, agent, topic, wait } = one(), other = r.topic("Pier").id, x = { for: "it", minutes: 5 };
  r.store.endTask(run(r, topic, "over"), "failed");
  const cases: [object, RegExp][] = [
    [{ minutes: 5 }, /for/], [{ ...x, for: "x".repeat(200) }, /for/], ...[undefined, 0, -5, 1441, NaN, "5"].map(minutes => [{ for: "it", minutes }, /minutes.*1440/] as [object, RegExp]),
    [{ ...x, file: "out/marker" }, /file.*whole path/], [{ ...x, line: "done" }, /line.*file/], [{ ...x, file: marker(r), line: "a\nb" }, /line/], [{ ...x, half: true }, /half.*run/],
    [{ ...x, file: marker(r), run: "j1" }, /one of/], [{ ...x, run: "j1", topic: other }, /one of/], [{ ...x, topic }, /own topic/], [{ ...x, topic: "nowhere" }, /nowhere/], [{ ...x, run: "over" }, /ended.*failed/], [{ ...x, file: 7 }, /file/],
  ];
  for (const [i, why] of cases) { const said = wait(i); expect(said).toStartWith("NO "); expect(said).toMatch(why); }
  expect(r.f.waits.of(agent)).toEqual([]);
});

// ---- work left ----

const LEFT = "reading the result";
const stops = (r: Rig, agent: string) => { turn(r, agent, "I will read the result."); r.f.wakes.left(agent, r.clock.now, LEFT); };
const nudges = (r: Rig) => texts(r).filter(t => t.includes(LEFT)).length;

test("the word comes from what the reader found, for a turn the agent ended by itself, and not for one that may have been cut off", async () => {
  for (const [ended, left, want] of [[true, LEFT, 1], [undefined, LEFT, 0], [true, "", 0]] as const) {
    const r = rig({ sort: async (): Promise<Sorted> => ({ kind: "news", ask: "", options: [], pick: null, left }) }), { agent } = r.topic("Lake survey");
    r.agents.words[agent] = { text: "I will read it.", at: r.clock.now - 2 * MIN, ended };
    r.f.start();
    await until("it is read", () => r.f.news().length);
    await pass(r, 2 * MIN);
    expect(r.agents.sent).toEqual([]);
    await pass(r, 2 * MIN);
    expect([ended, left, r.agents.sent.length, nudges(r)]).toEqual([ended, left, want, want]);
  }
});

const HOLD: Record<string, (r: Rig, topic: string, agent: string) => unknown> = {
  "a question to the user": (r, _, agent) => r.ask(agent),
  "an act that waits for a yes": (r, topic) => r.store.say({ who: "fetch", kind: "act", text: "Told Lake", about: [topic], data: { state: "asking", do: "tell", why: "Buy it?" } }),
  "a wait": (r, _, agent) => new Desk(r.store, r.home).run("wait", { for: "the marker", minutes: 1440, file: marker(r) }, r.store.agent(agent)!),
  "a run of its own": (r, topic, agent) => run(r, topic, "j1", { agent }),
  "the user's words on their way": (r, topic, agent) => { r.agents.held = true; r.store.send({ topic, agent, text: "Mind the reeds." }); },
  "something of its own in the background": (r, _, agent) => r.agents.own.add(agent),
};
test("nothing is said while something holds the work, whether it was there at the stop or came within the five minutes", async () => {
  for (const [what, hold] of Object.entries(HOLD)) for (const after of [0, 3]) {
    const { r, topic, agent } = one();
    if (!after) hold(r, topic, agent);
    stops(r, agent);
    await pass(r, 3 * MIN);
    if (after) hold(r, topic, agent);
    for (let i = 0; i < 5; i++) await pass(r, 2 * MIN);
    r.agents.held = false;
    await r.f.under(r.agents.deliver());
    await pass(r, 30 * MIN);
    expect([what, after, texts(r)]).toEqual([what, after, what.startsWith("the user's words") ? ["Mind the reeds."] : []]);
  }
});

test("a task the agent only wrote down itself holds nothing", async () => {
  const { r, topic, agent } = one();
  r.store.setTask({ source: "agent" }, { topic, agent, title: "Map it", waits: { on: "job", why: "the bake" } });
  stops(r, agent);
  await pass(r, 5 * MIN);
  expect(nudges(r)).toBe(1);
});

test("a wait that held the work at the stop and is over soon after brings its own message, without the word about work left", async () => {
  const { r, agent, wait } = one();
  wait({ for: "the marker", minutes: 60, file: marker(r) });
  stops(r, agent);
  writeFileSync(marker(r), "");
  await pass(r, 20_000);
  expect([r.agents.sent.length, texts(r)[0]!.includes("the marker"), nudges(r)]).toEqual([1, true, 0]);
});

test("a stop of more than an hour ago gets no word, also when Fetch was closed since", async () => {
  const { r, agent } = one();
  r.agents.words[agent] = { text: "I will read the result.", at: r.clock.now };
  r.f.wakes.left(agent, r.clock.now - HOUR - 1, LEFT);
  await pass(r, 5 * MIN);
  expect(nudges(r)).toBe(0);
  stops(r, agent);
  await pass(r, MIN);
  await r.f.close();
  r.clock.now += 9 * HOUR;
  await r.restart();
  await pass(r, 0);
  expect(nudges(r)).toBe(0);
});

test("one stop brings one word, also when the agent begins no turn after it", async () => {
  const { r, agent } = one();
  stops(r, agent);
  for (let i = 0; i < 10; i++) await pass(r, 5 * MIN);
  expect(nudges(r)).toBe(1);
});

test("words that never reached the agent don't make room for another word about work left; words that did, do", async () => {
  const { r, topic, agent } = one(), says = async (text: string) => { r.clock.now += MIN; r.store.send({ topic, agent, text }); await r.f.under(r.agents.deliver()); };
  stops(r, agent);
  await pass(r, 5 * MIN);
  expect(nudges(r)).toBe(1);
  const counts: Record<string, number> = {};
  r.agents.refuse = () => "Corgi is away";
  await says("Lost.");
  r.agents.refuse = () => "";
  stops(r, agent);
  await pass(r, 10 * MIN);
  counts["after words that were lost"] = nudges(r) - 1;
  await says("And the north shore?");
  const before = nudges(r);
  stops(r, agent);
  await pass(r, 10 * MIN);
  counts["after words that arrived"] = nudges(r) - before;
  expect(counts).toEqual({ "after words that were lost": 0, "after words that arrived": 1 });
});

test("the user's words just before or after the word about work left go at once, and none is lost", async () => {
  const { r, topic, agent } = one(), says = async (text: string) => { r.store.send({ topic, agent, text }); await r.f.under(r.agents.deliver()); };
  stops(r, agent);
  await pass(r, 4 * MIN);
  await says("First.");
  expect(texts(r)).toEqual(["First."]);
  await pass(r, MIN);
  expect(texts(r)).toEqual(["First."]); // they were just sent, so the word waits for the turn they begin
  turn(r, agent);
  stops(r, agent);
  await pass(r, 5 * MIN);
  await says("Second.");
  expect(texts(r)).toEqual(["First.", expect.stringContaining(LEFT), "Second."]);
});

// ---- the page ----

test("a resting agent shows what it waits for and a working one what it does; its task waits, but not for the user, unless it asks them", () => {
  const { r, topic, agent, wait } = one(), page = new Page(r.f), made = r.store.setTask({ source: "agent" }, { topic, agent, title: "Map it" });
  if (!made.ok) throw Error(made.why);
  wait({ for: "the marker", minutes: 60, file: marker(r) });
  const see = () => { const { agents, standing } = page.live(), t = page.kept().tasks.find(t => t.id === made.id)!; return { agent: doing(agents[0], r.clock.now) as string, standing: standing[t.id], ...taskLine(t, standing[t.id], r.clock.now) as { says: string; look: string } }; };
  for (const state of ["idle", "asleep"] as const) {
    r.agents.set(agent, state);
    const s = see();
    expect([s.agent, s.says]).toEqual([expect.stringContaining("the marker"), expect.stringContaining("the marker")]);
    expect([s.standing, s.look, /for you/.test(s.says + s.agent)]).toEqual(["waiting", "", false]);
  }
  r.agents.set(agent, "working");
  r.agents.live = r.agents.live.map(l => ({ ...l, line: "Reading the map" }));
  expect(see()).toMatchObject({ agent: "Reading the map", standing: "going", says: expect.not.stringContaining("the marker") });
  r.agents.set(agent, "idle");
  r.ask(agent);
  expect(see()).toMatchObject({ standing: "waiting", look: "wait", says: expect.stringContaining("for you") });
});

test("beside a wait for a run stands how long that still takes, to its end or to its half", () => {
  const { r, topic, agent, wait } = one(), page = new Page(r.f);
  r.clock.now = Date.now(); // the bar goes by the real clock
  run(r, topic, "j1", { time: { spent: 0, expected: 60 * MIN, at: r.clock.now } });
  r.clock.now += 10 * MIN;
  const says = () => doing(page.live().agents[0], r.clock.now) as string;
  wait({ for: "the timing", minutes: 600, run: "j1" });
  expect(says()).toContain("50 min");
  wait({ over: "all" });
  wait({ for: "half of it", minutes: 600, run: "j1", half: true });
  expect(says()).toContain("20 min");
  expect(r.f.waits.of(agent)).toHaveLength(1);
});

test("what an agent says it waits for is text in the left bar, never markup", () => {
  const { r, topic, agent, wait } = one(), page = new Page(r.f), evil = "<img src=x> & <b>it</b>", end = useDom();
  try {
    r.store.setTask({ source: "agent" }, { topic, agent, title: "Map it" });
    wait({ for: evil, minutes: 60 });
    const box = element("nav");
    morph(box, drawSide({ ...page.kept(), ...page.live() }, { open: topic, folds: {}, hide: false, moving: "", order: null, fresh: "", naming: "" }, () => "red"));
    expect(wordsIn(box).split(evil)).toHaveLength(3); // at the agent and at its task
    expect(within(box).filter(e => e.localName === "img")).toEqual([]);
  } finally { end(); }
});
