// Clearing up and the user's own order, from docs/page.md ("The sidebar"): what is never cleared, that a topic goes only with all its tabs, and that it
// comes back whole. The store is real; the agents only record what is closed. Which panes may close is in agents/agents.test.ts.
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { Store } from "./store/store";
import { cleanUp, DAY, deferred, HOUR, MIN, rig, until, type Rig } from "./testing/fetch";
import { wait } from "./waits";

setDefaultTimeout(2000);
afterEach(cleanUp);

const ok = <T extends { ok: boolean }>(r: T) => { if (!r.ok) throw Error(JSON.stringify(r)); return r as Extract<T, { ok: true }>; };
/** Topics with an agent each, quiet for three days. */
const quiet = <T extends string[]>(r: Rig, ...titles: T) => { const all = titles.map(t => r.topic(t)); r.clock.now += 3 * DAY; return all as { [K in keyof T]: { id: string; agent: string } }; };
const done = (r: Rig, id: string) => !!r.store.topic(id)!.closed;
const offered = async (r: Rig) => (await r.f.tidy.look()).topics.map(t => t.id);

// ---- the user's own order ----

test("order and stars are kept over a restart; what is no project is dropped from the order, and a star goes only on what there is", () => {
  const r = rig(), a = r.store.project("Attic").id, h = r.store.project("Harbour").id, { id: lake } = r.topic("Lake survey"), { tidy } = r.f;
  tidy.arrange([h, "gone", 7, null, { id: a }, h, "", lake, a]);
  tidy.star(h, true); tidy.star(lake, true); tidy.star(lake, true); tidy.star(a, true); tidy.star(a, false);
  expect(() => tidy.star("gone", true)).toThrow();
  expect(() => tidy.star("", true)).toThrow();
  // Another program's reading of the same file, as after a restart.
  const store = new Store(r.store.db.path);
  try { expect(store.kept<unknown>("bar", null)).toEqual({ order: [h, "", a], stars: [h, lake] }); } finally { store.close(); }
  tidy.arrange([a]);
  expect(tidy.bar()).toEqual({ order: [a], stars: [h, lake] });
});

// ---- what may go ----

const HOLDS: Record<string, (r: Rig, t: { id: string; agent: string }) => unknown> = {
  "a star": (r, t) => r.f.tidy.star(t.id, true),
  "an open question": (r, t) => r.ask(t.agent),
  "a held act": (r, t) => r.store.say({ who: "fetch", kind: "act", text: "Told Lake", about: [t.id], data: { state: "asking", do: "tell", why: "Buy it?" } }),
  "words on their way": (r, t) => { r.agents.held = true; r.store.send({ topic: t.id, agent: t.agent, text: "go on" }); },
  "a task that goes on": (r, t) => ok(r.store.setTask({ source: "agent" }, { topic: t.id, agent: t.agent, title: "Map it" })),
  "a task that waits for a job": (r, t) => ok(r.store.setTask({ source: "agent" }, { topic: t.id, agent: t.agent, title: "Map it", waits: { on: "job", why: "the bake" } })),
  "a sleeping agent that asked Fetch to wait": (r, t) => { wait(r.store, { agent: t.agent, topic: t.id, what: "the bake", until: r.clock.now + DAY }); r.agents.set(t.agent, "asleep"); },
  "an agent that works": (r, t) => r.agents.set(t.agent, "working"),
  "an agent that stopped for the user": (r, t) => r.agents.set(t.agent, "needs"),
};
test("a topic where something goes on, or with a star, is not offered, and is not cleared when it is asked for all the same; the reason is told", async () => {
  for (const [what, hold] of Object.entries(HOLDS)) for (const was of ["open", "cleared before"]) {
    const r = rig(), [lake, site] = quiet(r, "Lake survey", "Site rebuild");
    hold(r, lake);
    if (was !== "open") ok(r.store.setTopic(lake.id, "you", { closed: true }));
    r.clock.now += MIN;
    const seen = await r.f.tidy.look();
    expect([what, was, seen.topics.map(t => t.id), seen.busy]).toEqual([what, was, [site.id], was === "open" ? 1 : 0]);
    const got = await r.f.tidy.clear([lake.id, site.id, "gone"], [], seen.at);
    expect([what, was, got.topics, got.tabs, got.stay.map(s => [s.title, !!s.why])]).toEqual([what, was, [site.id], 1, [["Lake survey", true]]]);
    expect([what, was, done(r, lake.id), r.agents.shutdown]).toEqual([what, was, was !== "open", [site.agent]]);
  }
});

test("the look says how long each was quiet, how many tabs it has and where it stands, and a task nobody is on holds nothing", async () => {
  const r = rig(), lake = r.topic("Lake survey"), begun = r.clock.now;
  r.agents.add("second", lake.id, "asleep");
  ok(r.store.setTask({ source: "agent" }, { topic: lake.id, agent: lake.agent, title: "Map it" }));
  r.clock.now += HOUR;
  r.report(lake.agent, "The north shore is mapped\nand more");
  r.clock.now += DAY;
  const bare = r.topic("Bare", false);
  const seen = await r.f.tidy.look();
  expect(seen).toMatchObject({ at: r.clock.now, busy: 0, trouble: "" });
  expect(seen.topics.toSorted((a, b) => a.last - b.last)).toMatchObject([{ id: lake.id, title: "Lake survey", last: begun + HOUR, tabs: 2, done: false, status: "The north shore is mapped" }, { id: bare.id, tabs: 0, last: r.clock.now }]);
});

test("a topic in which anything was said after the look stays with its tabs: the user, its agent, or its agent in its own session; the others go", async () => {
  const says: Record<string, (r: Rig, t: { id: string; agent: string }) => unknown> = {
    "the user": (r, t) => r.store.say({ who: "you", kind: "said", chat: t.id, text: "hm" }),
    "its agent": (r, t) => r.report(t.agent, "One more thing"),
    "its agent, in its session": async (r, t) => { r.f.start(); r.agents.words[t.agent] = { text: "One more thing", at: r.clock.now }; r.agents.set(t.agent, "idle"); await until("it was read", () => r.f.lastWords(t.id)); },
  };
  for (const [who, say] of Object.entries(says)) {
    const r = rig(), [lake, site] = quiet(r, "Lake survey", "Site rebuild"), { at } = await r.f.tidy.look();
    r.clock.now += 1;
    await say(r, lake);
    r.clock.now += MIN;
    const got = await r.f.tidy.clear([lake.id, site.id], [], at);
    expect([who, got.topics, got.stay.map(s => [s.title, !!s.why]), done(r, lake.id), r.agents.shutdown]).toEqual([who, [site.id], [["Lake survey", true]], false, [site.agent]]);
  }
});

const COMES = { "a report": (r: Rig, agent: string) => r.report(agent, "One more thing"), "a question": (r: Rig, agent: string) => r.ask(agent) };
test("what comes up while Corgi is being read counts too: the topic stays, and so do its tabs", async () => {
  const got: Record<string, unknown> = {};
  for (const [what, comes] of Object.entries(COMES)) {
    const r = rig(), [lake] = quiet(r, "Lake survey"), { at } = await r.f.tidy.look(), tabs = r.agents.tabs.bind(r.agents);
    r.agents.tabs = async () => { r.clock.now += 1000; comes(r, lake.agent); return tabs(); };
    const { stay } = await r.f.tidy.clear([lake.id], [], at);
    got[what] = { stay: stay.length, cleared: done(r, lake.id), closed: r.agents.shutdown };
  }
  const stays = { stay: 1, cleared: false, closed: [] };
  expect(got).toEqual({ "a report": stays, "a question": stays });
});

test("what comes up while the tabs are closing keeps the topic", async () => {
  const got: Record<string, unknown> = {};
  for (const [what, comes] of Object.entries(COMES)) {
    const r = rig(), [lake] = quiet(r, "Lake survey"), { at } = await r.f.tidy.look(), shut = r.agents.shut.bind(r.agents);
    r.agents.shut = async w => { r.clock.now += 1000; comes(r, lake.agent); return shut(w); };
    const { stay } = await r.f.tidy.clear([lake.id], [], at);
    got[what] = { stay: stay.length, cleared: done(r, lake.id) };
  }
  const stays = { stay: 1, cleared: false };
  expect(got).toEqual({ "a report": stays, "a question": stays });
});

// ---- the clearing ----

test("a topic goes only when every one of its agents' tabs could be closed; an agent without a tab does not hold it", async () => {
  const r = rig(), [lake, site] = quiet(r, "Lake survey", "Site rebuild"), bare = r.topic("Bare", false);
  const second = r.agents.add("second", lake.id), ended = r.agents.add("ended", site.id);
  r.agents.set(ended, "gone");
  r.clock.now += MIN;
  r.agents.stuck[second] = "you have it open in Corgi";
  const got = await r.f.tidy.clear([lake.id, site.id, bare.id], [], r.clock.now);
  expect([got.topics.toSorted(), got.stay]).toEqual([[site.id, bare.id].toSorted(), [{ title: "Lake survey", why: "you have it open in Corgi" }]]);
  expect([lake, site, bare].map(t => done(r, t.id))).toEqual([false, true, true]);
  expect(r.agents.shutdown).toContain(site.agent);
  expect(r.agents.shutdown).not.toContain(second);
});

test("when Corgi can't be read nothing is closed or cleared, not even a topic without a tab, and the look says so", async () => {
  const r = rig(), [lake] = quiet(r, "Lake survey"), bare = r.topic("Bare", false), { at } = await r.f.tidy.look();
  (r.agents as { tabs: unknown }).tabs = async () => ({ ok: false, why: "Corgi is not running" });
  expect(await r.f.tidy.look()).toMatchObject({ trouble: "Corgi is not running", shells: [] });
  await expect(r.f.tidy.clear([lake.id, bare.id], [5], at)).rejects.toThrow("Corgi is not running");
  expect([done(r, lake.id), done(r, bare.id), r.agents.shutdown]).toEqual([false, false, []]);
});

test("a tab left on a topic that was cleared before is offered as that; clearing closes it and the topic stays cleared", async () => {
  const r = rig(), [lake, site] = quiet(r, "Lake survey", "Site rebuild");
  for (const t of [lake, site]) ok(r.store.setTopic(t.id, "you", { closed: true }));
  r.agents.set(site.agent, "gone");
  r.clock.now += MIN;
  const seen = await r.f.tidy.look();
  expect(seen.topics).toMatchObject([{ id: lake.id, done: true, tabs: 1 }]);
  expect(seen.cleared.map(t => t.id)).toEqual([site.id]);
  expect(await r.f.tidy.clear([lake.id], [], seen.at)).toMatchObject({ tabs: 1, stay: [] });
  expect([done(r, lake.id), r.agents.shutdown, await offered(r)]).toEqual([true, [lake.agent], []]);
});

test("two clearings at once run one after the other and close nothing twice; one that fails doesn't hold up the next", async () => {
  const r = rig(), [lake, site] = quiet(r, "Lake survey", "Site rebuild"), { at } = await r.f.tidy.look(), shut = r.agents.shut.bind(r.agents), tabs = r.agents.tabs.bind(r.agents), gate = deferred();
  let within = 0, most = 0, calls = 0;
  r.agents.shut = async w => { calls++; most = Math.max(most, ++within); try { await gate.promise; return await shut(w); } finally { within--; } };
  const both = [r.f.tidy.clear([lake.id], [], at), r.f.tidy.clear([lake.id, site.id], [], at)];
  await until("the first closes tabs", () => calls);
  gate.resolve();
  await Promise.all(both);
  expect([most, r.agents.shutdown, done(r, lake.id), done(r, site.id)]).toEqual([1, [lake.agent, site.agent], true, true]);
  const again = r.topic("Again");
  r.clock.now += MIN;
  r.agents.tabs = async () => { r.agents.tabs = tabs; throw Error("broken"); };
  const bad = r.f.tidy.clear([again.id], [], r.clock.now), good = r.f.tidy.clear([again.id], [], r.clock.now);
  await expect(bad).rejects.toThrow("broken");
  expect((await good).topics).toEqual([again.id]);
});

// ---- coming back ----

/** Lake survey, cleared a minute ago with its tab, after something was said and asked there. */
async function cleared() {
  const r = rig(), lake = r.topic("Lake survey"), asked = r.ask(lake.agent);
  r.report(lake.agent, "The north shore is mapped");
  r.f.dismiss(asked);
  r.clock.now += 3 * DAY;
  const chat = JSON.stringify(r.store.chat(lake.id));
  r.f.start();
  await r.f.idle();
  const got = await r.f.tidy.clear([lake.id], [], r.clock.now);
  expect([got.topics, done(r, lake.id), await offered(r)]).toEqual([[lake.id], true, []]);
  r.clock.now += MIN;
  return { r, lake, asked, chat, back: () => !done(r, lake.id) };
}

test("a cleared topic comes back by hand with all that was said and asked in it", async () => {
  const { r, lake, asked, chat, back } = await cleared();
  ok(r.f.tidy.bring([lake.id]));
  expect([back(), JSON.stringify(r.store.chat(lake.id)), r.question(asked).asked.text]).toEqual([true, chat, "Left or right?"]);
  expect(r.f.tidy.bring(["gone"]).ok).toBe(false);
});

test("a cleared topic comes back when words are sent to it, and when its agent asks something; looking at it does not bring it back", async () => {
  const told = await cleared();
  told.r.f.lastWords(told.lake.id); await told.r.f.tidy.look();
  expect(told.back()).toBe(false);
  told.r.model.next = [async p => { await p.call("tell", { topic: p.name("K", "Lake survey") }); return "about: none\nTold."; }];
  await told.r.f.hear("go on with the south shore", null, told.lake.id);
  await told.r.f.idle();
  expect(told.back()).toBe(true);
  const asks = await cleared();
  asks.r.ask(asks.lake.agent);
  expect(asks.back()).toBe(true);
});

test("a cleared topic comes back when its agent works in a turn that began after it, not in one from before", async () => {
  const { r, lake, back } = await cleared(), site = r.topic("Site rebuild"), closed = r.store.topic(lake.id)!.closed;
  ok(r.store.setTopic(site.id, "you", { closed: true }));
  const works = (t: { id: string; agent: string }, since: number) => ({ id: t.agent, topic: t.id, state: "working" as const, line: "", mark: "" as const, name: "", provider: "claude", folder: "", since });
  // Fetch looks at them in this order, so once the second is back the first was looked at.
  r.agents.live = [works(lake, closed - MIN), works(site, r.clock.now + 1)];
  r.agents.set("", "gone"); // says that something changed
  await until("the other is back", () => !done(r, site.id));
  expect(back()).toBe(false);
  r.agents.live = [works(lake, closed + 1)];
  r.agents.set("", "gone");
  await until("it is back", back);
});
