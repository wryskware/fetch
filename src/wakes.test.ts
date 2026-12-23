// News that reaches an agent at rest: when it is told, when it is not, and what the user sees of it. The store is real, the agents write down what they are
// given, and time moves only when a test moves it. Whose news a labd job is, is in sources/labd.test.ts; what Corgi is told, in agents/agents.test.ts.
import { afterEach, expect, test } from "bun:test";
import { labd } from "./sources/labd";
import { cleanUp, deferred, HOUR, MIN, rig, until, type Rig } from "./testing/fetch";
import { phrase } from "./words";

afterEach(cleanUp);
const news = (agent: string, at: number, key = "run", kind: "done" | "failed" | "trouble" = "done") => ({ key, agent, at, kind, short: `the run ${key} ended`, words: `Your run "${key}" ended: ${kind}.` });

/** Time passes, and Fetch looks. */
async function pass(r: Rig, ms: number) { r.clock.now += ms; await r.f.wakes.look(); await r.f.idle(); }
/** It writes something in its session, and its turn is over. */
const turn = (r: Rig, agent: string) => { r.agents.words[agent] = { text: "Going on.", at: r.clock.now }; };
/** A run of its own that still goes on. */
const goesOn = (r: Rig, topic: string, agent: string, ref = "other") => r.store.setTask({ source: "labd", ref }, { title: ref, topic, agent, now: "on workshop" });
/** Which of these runs each message told of. */
const told = (r: Rig) => r.agents.sent.map(s => [...s.text.matchAll(/Your run "(\w+)"/g)].map(m => m[1]));
const one = (title = "Lake survey") => { const r = rig(), { id: topic, agent } = r.topic(title); return { r, topic, agent, t0: r.clock.now }; };

// ---- when ----

test("an agent at rest is told once, five minutes after its run ended, and not when it had a turn since", async () => {
  const { r, agent: a, t0 } = one(), b = r.topic("Other").agent;
  r.f.wakes.add(news(a, t0)); r.f.wakes.add(news(a, t0)); r.f.wakes.add(news(b, t0, "other"));
  // Said before the end, this is no turn after it.
  r.agents.words[a] = { text: "I wait for the run.", at: t0 - 1 };
  await pass(r, 4 * MIN);
  expect(r.agents.sent).toEqual([]);
  turn(r, b);
  await pass(r, MIN);
  expect(r.agents.sent.map(s => s.to)).toEqual([a]);
  expect(told(r)).toEqual([["run"]]);
  r.clock.now += MIN; turn(r, a);
  await pass(r, 30 * MIN);
  expect(r.agents.sent).toHaveLength(1);
  expect(r.acts("failed")).toEqual([]);
});

test("one seen working after the end needs no message, though it wrote nothing", async () => {
  const { r, agent, t0 } = one();
  r.f.wakes.add(news(agent, t0));
  r.agents.set(agent, "working");
  await pass(r, MIN);
  r.agents.set(agent, "idle");
  await pass(r, HOUR);
  expect(r.agents.sent).toEqual([]);
});

test("closing Fetch loses no news and repeats none, and a turn meanwhile counts", async () => {
  const { r, agent: a, t0 } = one(), b = r.topic("Other").agent;
  r.f.wakes.add(news(a, t0)); r.f.wakes.add(news(b, t0, "other"));
  await r.f.close();
  r.clock.now += 3 * MIN; turn(r, b); r.clock.now += 3 * MIN;
  await r.restart();
  // Any change of any agent is an occasion to look.
  r.agents.set(b, "asleep");
  await until("it is told", () => r.agents.sent.length);
  await r.f.idle();
  expect([r.agents.sent.map(s => s.to), told(r)]).toEqual([[a], [["run"]]]);
  r.clock.now += MIN; turn(r, a);
  await pass(r, MIN);
  await r.restart();
  // A source says it again for as long as it sees it.
  r.f.wakes.add(news(a, t0));
  for (let i = 0; i < 4; i++) await pass(r, 5 * MIN);
  expect(r.agents.sent).toHaveLength(1);
});

test("a finished run waits a quarter of an hour for the agent's others, and all go in one message", async () => {
  const { r, topic, agent, t0 } = one();
  goesOn(r, topic, agent);
  r.f.wakes.add(news(agent, t0, "first"));
  await pass(r, 6 * MIN);
  r.f.wakes.add(news(agent, r.clock.now, "second"));
  await pass(r, 8 * MIN);
  expect(r.agents.sent).toEqual([]);
  await pass(r, MIN);
  expect(told(r)).toEqual([["first", "second"]]);
});

test("company is waited for only while a run of this agent goes on, and never by a failure", async () => {
  const { r, topic, agent: a, t0 } = one(), b = r.topic("Pier"), c = r.topic("Dam"), mate = r.agents.add("mate", b.id);
  goesOn(r, topic, a, "x"); goesOn(r, b.id, mate, "y"); goesOn(r, c.id, c.agent, "z");
  r.f.wakes.add(news(a, t0, "bad", "failed")); r.f.wakes.add(news(b.agent, t0, "good")); r.f.wakes.add(news(c.agent, t0, "last"));
  await pass(r, 5 * MIN);
  expect(told(r).flat().sort()).toEqual(["bad", "good"]);
  // The last one it could have waited for has ended as well.
  r.store.endTask(r.store.taskOf("labd", "z")!.id, "done");
  await pass(r, MIN);
  expect(told(r).flat()).toContain("last");
});

test("something of its own in the background holds a finished run for two hours at most, and trouble not at all", async () => {
  const { r, agent: a, t0 } = one(), b = r.topic("Pier").agent;
  r.agents.own = new Set([a, b]);
  r.f.wakes.add(news(a, t0, "good")); r.f.wakes.add(news(b, t0, "hangs", "trouble"));
  await pass(r, 5 * MIN);
  expect(told(r)).toEqual([["hangs"]]);
  r.clock.now += MIN; turn(r, b);
  await pass(r, HOUR + 53 * MIN);
  expect(r.agents.sent).toHaveLength(1);
  await pass(r, MIN);
  expect(told(r)).toEqual([["hangs"], ["good"]]);
});

test("one that stopped for the user, was just written to or does something unseen isn't written to, and hears of it after", async () => {
  const { r, agent: a, t0 } = one(), b = r.topic("Pier"), c = r.topic("Dam").agent, { stands } = r.agents;
  let busy = true;
  r.agents.stands = async id => (busy && id === c ? { ok: true, how: "busy" } : stands.call(r.agents, id));
  for (const [i, x] of [a, b.agent, c].entries()) r.f.wakes.add(news(x, t0, "abc"[i]));
  r.agents.set(a, "needs");
  r.clock.now += 4 * MIN;
  r.store.send({ topic: b.id, agent: b.agent, text: "Mind the reeds." });
  await r.agents.deliver();
  await pass(r, MIN);
  expect(r.agents.sent.map(s => s.text)).toEqual(["Mind the reeds."]);
  r.agents.set(a, "idle"); busy = false;
  await pass(r, 4 * MIN);
  expect(told(r).flat().sort()).toEqual(["a", "b", "c"]);
  expect(r.acts("failed")).toEqual([]);
});

test("a sleeping agent is told", async () => {
  const { r, agent, t0 } = one();
  r.agents.set(agent, "asleep");
  r.f.wakes.add(news(agent, t0));
  await pass(r, 5 * MIN);
  expect(r.agents.sent.map(s => s.to)).toEqual([agent]);
});

test("trouble that passed before it was told is not told, and what was told once is not told again", async () => {
  const { r, agent, t0 } = one(), hangs = (at = r.clock.now) => r.f.wakes.add(news(agent, at, "hangs", "trouble"));
  hangs(t0);
  await pass(r, 4 * MIN);
  r.f.wakes.over("hangs");
  await pass(r, 10 * MIN);
  expect(r.agents.sent).toEqual([]);
  // It hangs once more, and now stays so.
  hangs();
  await pass(r, 5 * MIN);
  expect(told(r)).toEqual([["hangs"]]);
  r.clock.now += MIN; turn(r, agent);
  await pass(r, MIN);
  r.f.wakes.over("hangs"); hangs();
  await pass(r, 10 * MIN);
  expect(r.agents.sent).toHaveLength(1);
});

// ---- many things at once ----

test("many looks at once, while Corgi is slow to answer, send one message", async () => {
  const { r, agent, t0 } = one(), slow = deferred(), { stands } = r.agents;
  r.agents.stands = async id => { await slow.promise; return stands.call(r.agents, id); };
  r.f.wakes.add(news(agent, t0));
  r.clock.now += 5 * MIN;
  const looks = Array.from({ length: 20 }, () => r.f.wakes.look());
  await Bun.sleep(5);
  slow.resolve();
  await Promise.all([...looks, r.f.wakes.look()]);
  await r.f.wakes.look(); await r.f.idle();
  expect(r.agents.sent).toHaveLength(1);
});

/** While Fetch asks Corgi how the agent stands, `then` happens. */
async function meanwhile(then: (r: Rig, topic: string, agent: string) => unknown) {
  const { r, topic, agent, t0 } = one(), { stands } = r.agents;
  r.agents.stands = async id => { const how = await stands.call(r.agents, id); then(r, topic, agent); r.agents.stands = stands; return how; };
  r.f.wakes.add(news(agent, t0));
  await pass(r, 5 * MIN);
  return { r, topic };
}
test("a topic that is closed while Corgi is asked gets nothing and stays closed", async () => {
  const { r, topic } = await meanwhile((r, topic) => r.store.setTopic(topic, "you", { closed: true }));
  expect([told(r), !!r.store.topic(topic)!.closed]).toEqual([[], true]);
});
test("words the user sends while Corgi is asked are not followed by the news at once", async () => {
  const { r } = await meanwhile((r, topic, agent) => { r.store.send({ topic, agent, text: "Mind the reeds." }); });
  await r.agents.deliver();
  expect(r.agents.sent.map(s => s.text)).toEqual(["Mind the reeds."]);
});

test("Fetch closing while Corgi is asked ends the look there, and the news is still there afterwards", async () => {
  const { r, agent, t0 } = one(), slow = deferred(), { stands } = r.agents;
  r.agents.stands = async id => { await slow.promise; return stands.call(r.agents, id); };
  r.f.wakes.add(news(agent, t0));
  r.clock.now += 5 * MIN;
  const look = r.f.wakes.look();
  await Bun.sleep(5);
  await r.f.close();
  slow.resolve();
  await look;
  expect(r.agents.sent).toEqual([]);
  r.agents.stands = stands;
  await r.restart();
  await r.f.wakes.look(); await r.f.idle();
  expect(r.agents.sent).toHaveLength(1);
});

// ---- when it doesn't work ----

test("without a turn it is told once more, then the user hears of it once; the topic's chat has one quiet line", async () => {
  const { r, topic, agent, t0 } = one();
  r.f.wakes.add(news(agent, t0));
  await pass(r, 5 * MIN);
  await pass(r, 2 * MIN);
  expect(r.agents.sent).toHaveLength(1);
  await pass(r, 2 * MIN);
  expect(told(r)).toEqual([["run"], ["run"]]);
  expect(r.acts("failed")).toEqual([]);
  for (let i = 0; i < 10; i++) await pass(r, 4 * MIN);
  expect(r.agents.sent).toHaveLength(2);
  expect(r.acts().map(m => [m.data.state, m.chat, m.about])).toEqual([["done", topic, [topic]], ["failed", "", [topic]]]);
  expect(r.acts("failed")[0]!.text).toContain("Lake survey");
});

test("a turn after the second try is the end of it", async () => {
  const { r, agent, t0 } = one();
  r.f.wakes.add(news(agent, t0));
  await pass(r, 5 * MIN); await pass(r, 4 * MIN);
  expect(r.agents.sent).toHaveLength(2);
  r.clock.now += MIN; turn(r, agent);
  await pass(r, HOUR);
  expect([r.agents.sent.length, r.acts("failed").length]).toEqual([2, 0]);
});

test("words that can't be delivered are not tried again; the user gets one line with the reason", async () => {
  const { r, agent, t0 } = one();
  let tried = 0;
  r.agents.refuse = () => { tried++; return "Corgi says no"; };
  r.f.wakes.add(news(agent, t0));
  await pass(r, 5 * MIN);
  for (let i = 0; i < 5; i++) await pass(r, 4 * MIN);
  expect([tried, r.acts("failed").map(m => [m.chat, m.data.why])]).toEqual([1, [["", "Corgi says no"]]]);
});

for (const when of ["before it is told", "after the first try"]) test(`a tab closed ${when} is not opened again; the user gets one line`, async () => {
  const { r, agent, t0 } = one(), first = when === "after the first try";
  r.f.wakes.add(news(agent, t0));
  if (first) await pass(r, 5 * MIN);
  r.agents.set(agent, "gone");
  for (let i = 0; i < 5; i++) await pass(r, 5 * MIN);
  expect([r.agents.sent.length, r.store.waiting().length, r.agents.started.length]).toEqual([first ? 1 : 0, 0, 0]);
  expect(r.acts("failed").map(m => m.chat)).toEqual([""]);
});

test("while Corgi can't be seen no tab is taken for closed", async () => {
  const { r, agent, t0 } = one(), { live } = r.agents;
  r.f.wakes.add(news(agent, t0));
  r.agents.trouble = () => "Corgi is not running";
  r.agents.live = [];
  await pass(r, 10 * MIN);
  expect(r.acts()).toEqual([]);
  r.agents.trouble = () => "";
  r.agents.live = live;
  await pass(r, MIN);
  expect(told(r)).toEqual([["run"]]);
});

test("a closed topic gets no message and no line, and stays closed", async () => {
  const { r, topic, agent, t0 } = one();
  r.f.wakes.add(news(agent, t0));
  r.store.setTopic(topic, "you", { closed: true });
  for (let i = 0; i < 3; i++) await pass(r, 5 * MIN);
  expect([r.agents.sent, r.acts(), !!r.store.topic(topic)!.closed]).toEqual([[], [], true]);
});

// ---- not the user's words ----

test("the news leaves what waits for the user and what the user last said alone, and carries the note on a closed question", async () => {
  const { r, topic, agent, t0 } = one(), waits = () => r.store.tasks({ topic })[0]!.waits?.on;
  r.store.send({ topic, agent, text: "Survey the north shore." });
  await r.agents.deliver();
  r.clock.now += MIN; turn(r, agent);
  r.store.setTask({ source: "agent", ref: "t" }, { title: "Survey", topic, agent, waits: { on: "you", why: "the depth" } });
  const q = r.ask(agent, { text: "How deep?" });
  r.clock.now += MIN;
  expect(r.store.closeQuestion(q).ok).toBe(true);
  r.f.wakes.add(news(agent, r.clock.now));
  await pass(r, 5 * MIN);
  expect(told(r).at(-1)).toEqual(["run"]);
  expect([waits(), r.f.setOff(agent)]).toEqual(["you", { words: "Survey the north shore.", at: t0 }]);
  const d = r.store.deliveriesTo(agent).at(-1)!;
  for (const tools of ["", "fetch", "whistle"] as const) {
    const text = phrase(d, tools);
    expect(text).toContain('Your run "run" ended');
    expect(text).toContain("How deep?");
    expect(text).toMatch(/automatic/i);
    expect(text).toMatch(/not the user's words/i);
    expect(text).not.toMatch(/from the user|reply_on_card|whistle reply|answer here/i);
  }
  // The user's own words do end the wait.
  r.store.send({ topic, agent, text: "Ten metres." });
  expect(waits()).toBeUndefined();
});

// ---- from labd to the agent ----

test("a run reaches its agent once, also when a look at labd fails half-way; trouble it had before the end is not told", async () => {
  const { r, agent, t0 } = one(), stop = new AbortController(), spec = { _by: { claude: "lake-survey" } };
  let rows: object[] = [{ id: "j1", name: "bake", state: "running", spec, tasks: [{ state: "running", host: "workshop", idle_s: 1000 }] }], reads = 0;
  labd({ run: async () => { reads++; return JSON.stringify(rows); }, everyMs: 2, slowMs: 2, now: () => r.clock.now })
    .start({ store: r.store, signal: stop.signal, live: () => r.agents.live, news: n => r.f.wakes.add(n), over: k => r.f.wakes.over(k), log() {} });
  const looks = async () => { const n = reads + 2; await until("labd is read twice more", () => reads >= n); };
  try {
    await looks();
    expect(r.store.taskOf("labd", "j1")).toMatchObject({ agent, ended: 0 });
    r.store.db.file.exec("create trigger refuse before insert on task when new.ref = 'bad' begin select raise(abort, 'busy'); end");
    r.clock.now += MIN;
    rows = [{ id: "j1", name: "bake", state: "done", spec, finished: r.clock.now / 1000 }, { id: "bad", state: "running" }];
    await looks();
    expect(r.store.taskOf("labd", "j1")!.ended).toBe(0);
    r.store.db.file.exec("drop trigger refuse");
    await looks();
    expect(r.store.taskOf("labd", "j1")!.how).toBe("done");
    for (let i = 0; i < 4; i++) { await pass(r, 5 * MIN); await looks(); if (!i) { r.clock.now += MIN; turn(r, agent); } }
    expect(r.agents.sent.map(s => s.to)).toEqual([agent]);
    expect(r.agents.sent[0]!.text).toContain("bake");
    expect(r.agents.sent[0]!.text).not.toMatch(/hang/);
    expect(r.clock.now).toBeGreaterThan(t0);
  } finally { stop.abort(); }
});
