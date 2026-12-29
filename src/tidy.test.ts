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

test("clearing a topic up reads its reports and nobody else's; one the assistant marked as done keeps them", async () => {
  const r = rig(), [lake, site, pier] = quiet(r, "Lake survey", "Site rebuild", "Pier"), left = () => r.f.reports().map(m => m.text);
  for (const [t, text] of [[lake, "lake"], [site, "site"], [pier, "pier"]] as const) r.report(t.agent, text);
  r.model.next = [async p => { await p.call("lines", { topics: [{ topic: p.name("K", "Site rebuild"), done: true }] }); return "about: none\nMarked."; }];
  await r.f.hear("the site is finished", null);
  expect([done(r, site.id), left()]).toEqual([true, ["lake", "site", "pier"]]);
  r.clock.now += MIN;
  await r.f.tidy.clear([lake.id], [], r.clock.now);
  expect([done(r, lake.id), left()]).toEqual([true, ["site", "pier"]]);
});

test("clearing up a topic that was marked as done before, and has only its tab left, reads its reports too", async () => {
  const r = rig(), [lake] = quiet(r, "Lake survey");
  r.report(lake.agent, "lake");
  ok(r.store.setTopic(lake.id, "fetch", { closed: true }));
  r.clock.now += MIN;
  expect(await offered(r)).toEqual([lake.id]);
  await r.f.tidy.clear([lake.id], [], r.clock.now);
  expect([r.agents.shutdown, r.f.reports().map(m => m.text)]).toEqual([[lake.agent], []]);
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

// ---- what goes by itself ----

/** A judge that finds every topic finished but those named, and whom it was asked about. */
function judge(unfinished: string[] = [], left = "") {
  const asked: string[] = [];
  return { asked, finished: async (t: { title: string }) => { asked.push(t.title); return { finished: !unfinished.includes(t.title), left }; } };
}
/** Fetch's own look, by itself about once an hour. */
const looks = async (r: Rig, after = 2 * HOUR) => { r.clock.now += after; await r.f.tidy.tick(); };

test("finished topics go with their tabs once they were quiet for the days, and one line in the main chat names them all and what is left; an unfinished one stays, and is judged again only when more was said there", async () => {
  const j = judge(["Pier"], "Print the map"), r = rig(j);
  r.config.archiveDays = 2;
  const [lake, site, pier] = ["Lake survey", "Site rebuild", "Pier"].map(t => r.topic(t)) as [any, any, any];
  r.clock.now += MIN;
  const late = r.topic("Late");
  await looks(r, 2 * DAY - MIN);
  expect(j.asked.toSorted()).toEqual(["Lake survey", "Pier", "Site rebuild"]);
  expect([lake, site, pier, late].map(t => done(r, t.id))).toEqual([true, true, false, false]);
  expect(r.agents.shutdown.toSorted()).toEqual([lake.agent, site.agent].toSorted());
  const [line, ...more] = r.acts();
  expect([more, line!.chat, line!.about.toSorted()]).toEqual([[], "", [lake.id, site.id].toSorted()]);
  for (const part of ["Lake survey", "Site rebuild", "Print the map"]) expect(`${line!.text}\n${line!.data.detail}`).toContain(part);
  // What was found holds over a restart.
  await r.restart();
  await looks(r);
  expect([j.asked.slice(3), r.acts().length, done(r, late.id)]).toEqual([["Late"], 2, true]);
  await looks(r, 9 * DAY);
  expect(j.asked).toHaveLength(4);
  r.f.read([r.report(pier.agent, "The posts are in")]);
  await looks(r, 2 * DAY - MIN);
  expect(j.asked).toHaveLength(4);
  await looks(r);
  expect(j.asked.slice(4)).toEqual(["Pier"]);
});

/** Said long before the look, so that only what it left open can keep the topic. The others say nothing in it. */
const EARLY = ["an open question", "a held act", "a report nobody has read"];
test("a topic where something goes on, with a star or with a report nobody has read, never goes by itself", async () => {
  for (const [what, hold] of Object.entries({ ...HOLDS, "a report nobody has read": (r: Rig, t: { agent: string }) => r.report(t.agent, "Mapped") })) {
    const r = rig(judge()), [lake, site] = ["Lake survey", "Site rebuild"].map(t => r.topic(t)) as [any, any];
    if (EARLY.includes(what)) hold(r, lake);
    r.clock.now += 4 * DAY;
    if (!EARLY.includes(what)) hold(r, lake);
    await looks(r, 0);
    expect([what, done(r, lake.id), done(r, site.id), r.agents.shutdown]).toEqual([what, false, true, [site.agent]]);
  }
});

test("a topic marked as done before loses the tab it still has after the days, and nobody judges it; with 0 days nothing goes, and without a judge nothing open", async () => {
  for (const [days, judged] of [[3, true], [3, false], [0, true]] as const) {
    const j = judge(), r = rig(judged ? j : {}), lake = r.topic("Lake survey");
    r.config.archiveDays = days;
    r.clock.now += 9 * DAY;
    ok(r.store.setTopic(lake.id, "fetch", { closed: true }));
    await looks(r, 3 * DAY - MIN);
    expect([days, r.agents.shutdown]).toEqual([days, []]);
    await looks(r);
    expect([days, judged, r.agents.shutdown, j.asked]).toEqual([days, judged, days ? [lake.agent] : [], []]);
    const [site] = quiet(r, "Site rebuild");
    await looks(r);
    expect([days, judged, done(r, site.id), j.asked]).toEqual([days, judged, !!days && judged, days && judged ? ["Site rebuild"] : []]);
  }
});

test("a finished topic whose tab can't be closed stays and nothing says otherwise; a later look closes it without judging anew", async () => {
  const j = judge(), r = rig(j), [lake] = quiet(r, "Lake survey");
  r.agents.stuck[lake.agent] = "you have it open in Corgi";
  await looks(r);
  expect([done(r, lake.id), r.acts(), j.asked.length]).toEqual([false, [], 1]);
  delete r.agents.stuck[lake.agent];
  await looks(r);
  expect([done(r, lake.id), r.agents.shutdown, r.acts().length, j.asked.length]).toEqual([true, [lake.agent], 1, 1]);
});

test("when the judge fails the topic stays, and is judged at the next look, which is not at once", async () => {
  let asked = 0;
  const r = rig({ finished: async () => { if (++asked === 1) throw Error("no model"); return { finished: true, left: "" }; } }), [lake] = quiet(r, "Lake survey");
  await looks(r);
  await looks(r, MIN);
  expect([asked, done(r, lake.id), r.acts()]).toEqual([1, false, []]);
  await looks(r);
  expect([asked, done(r, lake.id)]).toEqual([2, true]);
});

test("topics whose judging always fails don't keep the others from being judged", async () => {
  const r = rig({ finished: async t => { if (t.title.startsWith("Odd")) throw Error("no answer"); return { finished: true, left: "" }; } });
  const all = quiet(r, "First", ...Array.from({ length: 20 }, (_, i) => `Odd ${i}`), "Last");
  for (let i = 0; i < 10; i++) await looks(r);
  expect([all[0]!, all.at(-1)!].map(t => done(r, t.id))).toEqual([true, true]);
});

test("while no judge answers, no topic is read again within the hour, however many are quiet", async () => {
  const asked: Record<string, number> = {}, r = rig({ finished: async t => { asked[t.title] = (asked[t.title] ?? 0) + 1; throw Error("no model"); } });
  quiet(r, ...Array.from({ length: 12 }, (_, i) => `Quiet ${i}`));
  for (let i = 0; i < 30; i++) await looks(r, MIN);
  expect(Math.max(...Object.values(asked))).toBe(1);
});

test("a topic where something is said or starred while the judge thinks stays, also when it was judged already and another is being read", async () => {
  const comes: Record<string, (r: Rig, t: { id: string; agent: string }) => unknown> = { "the user's words": (r, t) => r.store.say({ who: "you", kind: "said", chat: t.id, text: "wait" }), "a report": (r, t) => r.f.read([r.report(t.agent, "One more thing")]), "a star": (r, t) => r.f.tidy.star(t.id, true) };
  for (const [what, come] of Object.entries(comes)) for (const at of [1, 2]) {
    const asked: string[] = [], r = rig({ finished: async t => { r.clock.now += 1000; asked.push(t.title); if (asked.length === at) come(r, by[asked[0]!]!); return { finished: true, left: "" }; } });
    const [lake, site] = quiet(r, "Lake survey", "Site rebuild"), by: Record<string, { id: string; agent: string }> = { "Lake survey": lake, "Site rebuild": site };
    await looks(r);
    const [kept, went] = asked.map(t => by[t]!);
    expect([what, at, done(r, kept!.id), done(r, went!.id), r.agents.shutdown, r.acts().map(m => m.about)]).toEqual([what, at, false, true, [went!.agent], [[went!.id]]]);
  }
});

test("while Fetch runs it looks by itself", async () => {
  const r = rig(judge()), [lake] = quiet(r, "Lake survey"), real = globalThis.setInterval, every: (() => void)[] = [];
  globalThis.setInterval = ((f: () => void, ms: number) => { every.push(f); return real(() => {}, ms); }) as never;
  try { r.f.start(); } finally { globalThis.setInterval = real; }
  for (const f of every) f();
  await until("it is archived", () => done(r, lake.id));
});

// ---- by hand and in words ----

const WAITS = (r: Rig, t: { id: string; agent: string }) => ok(r.store.setTask({ source: "agent" }, { topic: t.id, agent: t.agent, title: "Print it", waits: { on: "you", why: "the paper" } }));
test("one topic archived by hand goes at once, also with a star, which it loses, and with a task that only waits; the direct talk there ends", async () => {
  const r = rig(), lake = r.topic("Lake survey"), site = r.topic("Site rebuild");
  for (const t of [lake, site]) r.f.tidy.star(t.id, true);
  WAITS(r, lake);
  r.f.talk.switch(lake.id, true);
  expect(await r.f.tidy.archive(lake.id)).toBe("");
  expect([done(r, lake.id), done(r, site.id), r.agents.shutdown, r.f.tidy.bar().stars, r.f.talk.on(lake.id)]).toEqual([true, false, [lake.agent], [site.id], false]);
});

const archives = (r: Rig, words = "that one is over", title = "Lake survey") => {
  let said = "";
  r.model.next.push(async p => { said = await p.call("archive", { topic: p.name("K", title) }); return "about: none\nWell."; });
  return r.f.hear(words, null).then(() => said);
};
test("with an open question, a working agent or a task under way it stays when archived by hand or in words, with its star, and the reason comes back", async () => {
  for (const what of ["an open question", "an agent that works", "a task that goes on"]) {
    const r = rig(), lake = r.topic("Lake survey");
    HOLDS[what]!(r, lake);
    r.f.tidy.star(lake.id, true);
    const why = await r.f.tidy.archive(lake.id);
    expect([what, why]).toEqual([what, expect.stringMatching(/\w/)]);
    const said = await archives(r);
    expect([what, said.startsWith("Not done: "), said.includes(why)]).toEqual([what, true, true]);
    expect([what, done(r, lake.id), r.agents.shutdown, r.f.tidy.bar().stars, r.acts("done")]).toEqual([what, false, [], [lake.id], []]);
  }
});

test("a topic archived in words has a line that brings it back once, with the agent it had, and so has one that went by itself", async () => {
  for (const how of ["in words", "by itself"]) {
    const r = rig(judge()), [lake] = quiet(r, "Lake survey");
    if (how === "in words") expect(await archives(r)).toStartWith("Done"); else await looks(r);
    expect([how, done(r, lake.id), r.agents.shutdown]).toEqual([how, true, [lake.agent]]);
    const [line, ...more] = r.acts("done");
    expect([how, more, line!.about]).toEqual([how, [], [lake.id]]);
    r.clock.now += HOUR;
    ok(r.f.tidy.bringBack(line!.id));
    expect([how, done(r, lake.id)]).toEqual([how, false]);
    expect(await r.f.tidy.archive(lake.id)).toBe("");
    expect([how, r.f.tidy.bringBack(line!.id).ok, done(r, lake.id)]).toEqual([how, false, true]);
  }
});

// ---- new words to an archived topic ----

const tells = (r: Rig, words: string, chat = "", title = "Lake survey") => { r.model.next.push(async p => { await p.call("tell", { topic: p.name("K", title) }); return "about: none\nTold."; }); return r.f.hear(words, null, chat); };
/** Lake survey with all that a new agent has to hear of, archived by hand. */
async function archived() {
  const r = rig(), lake = r.topic("Lake survey"), task = (title: string, more = {}) => ok(r.store.setTask({ source: "agent" }, { topic: lake.id, agent: lake.agent, title, ...more })).id;
  ok(r.store.setTopic(lake.id, "you", { goal: "Every shore is on the map" }));
  r.store.seen({ provider: "claude", session: "lake-survey", transcript: "/sessions/lake-one.jsonl" });
  r.agents.wrote[lake.agent] = ["/w/shore.ts", "/w/bays.ts"];
  r.store.endTask(task("Walk the north shore"), "done");
  const open = task("Draw the map", { steps: [{ text: "Ink the outline", done: true }, { text: "Colour the bays", done: false }], waits: { on: "job", why: "the plotter" } });
  const reports = ["The north shore is walked", "The outline is inked"].map(t => { r.clock.now += 1; return r.report(lake.agent, t); }) as [string, string];
  r.f.start();
  await r.f.idle();
  r.clock.now += HOUR;
  expect(await r.f.tidy.archive(lake.id)).toBe("");
  r.clock.now += DAY;
  return { r, lake, open, reports };
}

const WAYS: Record<string, (r: Rig, words: string, lake: string, report: string) => unknown> = { "told in the main chat": (r, w) => tells(r, w), "told in its own chat": (r, w, lake) => tells(r, w, lake), "a reply to an old report": (r, w, _, report) => r.f.respond(report, { words: w }) };
test("new words to an archived topic start one new agent that hears what was done, what is left and where to look; the old session is not picked up, its open tasks end, and later words go to the new one", async () => {
  for (const [way, say] of Object.entries(WAYS)) {
    const { r, lake, open, reports } = await archived();
    await say(r, "Go on with the south shore", lake.id, reports[0]);
    await r.f.idle();
    expect([way, r.agents.started.map(s => s.topic), r.agents.sent, done(r, lake.id)]).toEqual([way, [lake.id], [], false]);
    const { prompt } = r.agents.started[0]!;
    for (const part of ["Go on with the south shore", "Every shore is on the map", "Walk the north shore", "Draw the map", "Colour the bays", "/w/shore.ts", "/w/bays.ts", "/sessions/lake-one.jsonl"]) expect(prompt, `${way}: ${part}`).toContain(part);
    expect(prompt).not.toContain("Ink the outline"); // that step is done
    expect([way, r.store.task(open)!.how]).toEqual([way, "dropped"]);
    const now = r.agents.live.find(l => l.topic === lake.id)!.id, own = ok(r.store.setTask({ source: "agent" }, { topic: lake.id, agent: now, title: "Walk the south shore" })).id;
    for (const next of Object.values(WAYS)) await next(r, "And the islands", lake.id, reports[1]);
    await r.f.idle();
    expect([way, r.agents.started.length, r.agents.sent.map(s => [s.to, s.text]), r.store.task(own)!.how]).toEqual([way, 1, Array(3).fill([now, "And the islands"]), ""]);
  }
});

test("words said while the new agent is on its way start no second one and reach the new one", async () => {
  for (const [way, say] of Object.entries(WAYS)) {
    const { r, lake, reports } = await archived(), gate = deferred();
    r.agents.onStart = async () => { await gate.promise; return { ok: true, note: "" }; };
    r.f.respond(reports[0], { words: "Go on with the south shore" });
    await until("the new one is on its way", () => r.agents.started.length);
    const second = say(r, "And the islands", lake.id, reports[1]);
    await until("the second message is taken up", () => r.store.waiting().length || r.agents.started.length > 1);
    gate.resolve();
    await second;
    await r.f.idle();
    await r.f.send();
    expect([way, r.agents.started.length, r.agents.sent.map(s => [s.to, s.text])]).toEqual([way, 1, [["claude:new-1", "And the islands"]]]);
  }
});

test("two replies sent one right after the other to an archived topic start one agent, which gets both", async () => {
  const { r, reports } = await archived();
  r.f.respond(reports[0], { words: "Go on with the south shore" });
  r.f.respond(reports[1], { words: "And the islands" });
  await r.f.idle();
  await r.f.send();
  expect(r.agents.started).toHaveLength(1);
  const heard = [r.agents.started[0]!.prompt, ...r.agents.sent.map(s => s.text)].join("\n");
  for (const words of ["Go on with the south shore", "And the islands"]) expect(heard).toContain(words);
});

/** Who the next words to the topic are meant for, and how many agents were started for them. */
async function next(r: Rig) {
  r.agents.held = true;
  await tells(r, "And the islands");
  return { to: r.store.waiting().map(d => d.agent), started: r.agents.started.length };
}
test("a topic that was brought back has the agent it had: words go to that one, and none is started", async () => {
  const { r, lake } = await archived();
  ok(r.f.tidy.bring([lake.id]));
  expect(done(r, lake.id)).toBe(false);
  expect(await next(r)).toEqual({ to: [lake.agent], started: 0 });
});

test("an old agent that works again in its own session is the topic's agent again, and stays it once its tab is closed", async () => {
  const { r, lake } = await archived();
  r.agents.add("lake-survey", lake.id, "idle");
  r.agents.set(lake.agent, "working");
  await until("the topic is back", () => !done(r, lake.id));
  r.agents.set(lake.agent, "gone");
  expect(await next(r)).toEqual({ to: [lake.agent], started: 0 });
});

for (const where of ["a report", "its agent's own session"]) for (const again of [false, true])
  test(`a topic that was brought back does not go by itself until more is said there: its last words were in ${where}${again ? ", and Fetch was restarted" : ""}`, async () => {
    const j = judge(), r = rig(j), lake = r.topic("Lake survey");
    r.f.start();
    r.clock.now += HOUR;
    if (where === "a report") r.f.read([r.report(lake.agent, "All is mapped")]);
    else { r.agents.words[lake.agent] = { text: "All is mapped", at: r.clock.now }; r.agents.set(lake.agent, "idle"); await until("it was read", () => r.f.lastWords(lake.id)); }
    r.clock.now += HOUR;
    expect(await r.f.tidy.archive(lake.id)).toBe("");
    r.clock.now += HOUR;
    ok(r.f.tidy.bring([lake.id]));
    if (again) await r.restart();
    await looks(r, 9 * DAY);
    expect([done(r, lake.id), j.asked]).toEqual([false, []]);
    r.store.say({ who: "you", kind: "said", chat: lake.id, text: "fine" });
    await looks(r, 9 * DAY);
    expect([done(r, lake.id), j.asked.length]).toEqual([true, 1]);
  });
