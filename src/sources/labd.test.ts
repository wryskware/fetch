//! Drive each look at labd by hand, including the ones that fail or never come back.
import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Live } from "../agents/types";
import { Store } from "../store/store";
import type { News } from "../wakes";
import { labd } from "./labd";

let store: Store, stop: AbortController, now: number, live: Live[], logs: string[], news: News[], over: string[];
const clock = () => now;
const task = (ref = "build") => store.taskOf("labd", ref)!;
const writes = () => store.db.one("select total_changes() as n")!.n;
const job = { id: "build", name: "Build maps", state: "running", spec: JSON.stringify({ est_h: 1.5 }) };
const part = { state: "running", host: "workshop", ran_s: 320.5 };

beforeEach(() => {
  now = 1_800_000_000_000;
  store = new Store(":memory:", clock);
  stop = new AbortController();
  live = [];
  logs = [];
  news = [];
  over = [];
});
afterEach(() => { stop.abort(); store.close(); });

function start(run: (all: boolean) => Promise<string>) {
  labd({ run, everyMs: 2, slowMs: 2, now: clock }).start({ store, signal: stop.signal, live: () => live, news: n => news.push(n), over: k => over.push(k), log: s => logs.push(s) });
}

/** The next call tells us the last one has been dealt with. */
function looks() {
  let pending = Promise.withResolvers<string>(), calls = 0, last: Promise<string>;
  // The whole list, asked for when a followed job is not among the last ones, holds the same here.
  start(all => { if (all) return last; calls++; return last = pending.promise; });
  return async (result: unknown[] | string | Error) => {
    const before = calls, current = pending;
    pending = Promise.withResolvers<string>();
    if (result instanceof Error) current.reject(result);
    else current.resolve(typeof result === "string" ? result : JSON.stringify(result));
    for (let i = 0; i < 100 && calls === before; i++) await Bun.sleep(2);
    expect(calls).toBe(before + 1);
  };
}

test("the longest part supplies the clock, which alone moves and writes nothing", async () => {
  const look = looks();
  const build = (ran_s: number) => ({ ...job, tasks: [{ state: "done" }, { ...part, ran_s: 100 }, { ...part, ran_s }] });
  await look([build(320.5)]);
  expect(task()).toMatchObject({ title: "Build maps", now: "on workshop", moved: now, waits: null,
    time: { spent: 320_500, expected: 5_400_000 }, count: { done: 1, total: 3, unit: "parts" } });
  const before = writes(), moved = now;
  now += 30_000;
  await look([build(350.5)]);
  expect(writes()).toBe(before);
  expect(task().moved).toBe(moved);
  await look([{ ...job, tasks: [{ state: "done" }, { state: "failed" }, { ...part, ran_s: 400 }] }]);
  expect(task()).toMatchObject({ moved: now, time: { spent: 400_000 }, count: { done: 2 } });
  await look([{ ...job, tasks: [{ ...part, overrun_level: 1, idle_s: 900, test_failed: "private log line" }] }]);
  expect(task()).toMatchObject({ count: null, now: "on workshop, a test failed, far over its estimate, seems to hang" });
  expect(logs).toEqual([]);
});

test("a waiting job gets a stable reason, a running job needs an estimate to show time", async () => {
  const look = looks();
  const waiting = { ...job, state: "pending", tasks: [{ state: "pending", waited_s: 80 }] };
  await look([waiting]);
  const since = now, before = writes();
  now += 60_000;
  await look([{ ...waiting, tasks: [{ state: "pending", waited_s: 140 }] }]);
  expect(writes()).toBe(before);
  expect(task()).toMatchObject({ time: null, now: "waiting for a free machine", waits: { on: "job", why: "a free machine", since } });
  await look([{ ...waiting, reason: "waiting: workshop in use" }]);
  expect(task()!.waits!.why).toBe("workshop in use"); // it is said after "waits for"
  await look([null, {}, { ...job, spec: "{", tasks: [null, part] }, { id: "other", state: "waiting" }]);
  expect(task()).toMatchObject({ waits: null, time: null, now: "on workshop" });
  expect(task("other")).toMatchObject({ title: "other", waits: { on: "job" } });
  await look([{ ...job, started: now / 1000 - 60, tasks: [{ ...part, ran_s: null }] }]);
  expect(task().time).toEqual({ spent: 60_000, expected: 5_400_000, at: now });
  await look([{ ...job, spec: JSON.stringify({ timeout_h: 5 }), tasks: [part] }]);
  expect(task().time).toBeNull();
});

test("parts can supply a missing state, and a different order is not progress", async () => {
  const look = looks();
  const tasks = [part, { ...part, host: "east" }];
  await look([{ id: "build", tasks }, { id: "unclear" }, { id: "old", tasks: [{ state: "done" }] }]);
  expect(store.tasks()).toHaveLength(1);
  expect(task().now).toBe("on east, workshop");
  const before = writes();
  await look([{ id: "build", tasks: tasks.reverse() }]);
  await look([{ id: "build" }]);
  expect(writes()).toBe(before);
  await look([{ id: "build", tasks: [{ state: "preflight", reason: "Needs a free GPU" }] }]);
  expect(task().waits).toMatchObject({ on: "job", why: "Needs a free GPU" });
});

test("quick and slot jobs need two minutes, old history stays out and endings stick", async () => {
  const look = looks();
  const quick = { ...job, spec: '{"quick":true}', tasks: [{ ...part, ran_s: 119.9 }] };
  const slot = { ...job, id: "slot", name: "slot-maps", started: now / 1000 - 119 };
  await look([quick, slot, { ...job, id: "old", state: "done" }, { ...job, id: "other", state: "aborted" }]);
  expect(store.tasks()).toEqual([]);
  now += 1000;
  const jobs = [{ ...quick, tasks: [{ ...part, ran_s: 120 }] }, slot, { ...job, id: "third", state: "spooled" }];
  await look(jobs);
  expect(store.tasks()).toHaveLength(3);
  await look(jobs.map((j, i) => ({ ...j, state: ["done", "aborted", "cancelled"][i] })));
  for (const [i, j] of jobs.entries())
    expect(task(j.id)).toMatchObject({ ended: now, how: ["done", "failed", "dropped"][i], time: null, waits: null });
  const before = writes();
  await look(jobs);
  expect(writes()).toBe(before);
});

function agent(session: string, folder: string, state: Live["state"] = "idle", topic?: string) {
  const a = store.seen({ provider: "claude", session, folder, topic });
  live.push({ ...a, state, since: now, line: "", mark: "" });
  return a;
}

test("the submitter wins, then the deepest living agent, then a project, with no later moves", async () => {
  const outer = agent("outer", "/work"), inner = agent("inner", "/work/maps/");
  const sleeping = agent("sleeping", "/work/maps/run", "asleep");
  agent("one", "/ties"); agent("two", "/ties");
  const same = agent("three", "/same");
  agent("four", "/same", "working", same.topic);
  const project = store.project("Maps", "/ties");
  const at = (id: string, _cwd: string, by?: { session: string }) => ({ ...job, id, spec: JSON.stringify({ _cwd, ...(by && { _by: { claude: by.session } }) }) });
  const rows = [at("known", "/work/maps", sleeping), at("nested", "/work/maps/run"), at("prefix", "/work/maps2"),
    at("tie", "/ties/sub"), at("none", "/workshop"), at("same", "/same")];
  const look = looks();
  await look(rows);
  expect(task("known")).toMatchObject({ topic: sleeping.topic, agent: sleeping.id });
  expect(task("nested")).toMatchObject({ topic: inner.topic, agent: inner.id });
  expect(task("prefix").agent).toBe(outer.id);
  expect(task("tie")).toMatchObject({ topic: "", project: project.id, agent: "" });
  expect(task("none")).toMatchObject({ topic: "", project: "", agent: "" });
  expect(task("same")).toMatchObject({ topic: same.topic, agent: "" });
  live = [];
  await look([at("nested", "/work/maps/run", outer), at("tie", "/ties/sub", inner), ...rows.slice(3).filter(r => r.id !== "tie"), ...rows.slice(0, 1)]);
  expect(task("nested")).toMatchObject({ topic: inner.topic, agent: inner.id });
  expect(task("tie")).toMatchObject({ topic: inner.topic, agent: inner.id, project: "" });
});

test("only three consecutive successful misses drop a stored job, even across failed looks", async () => {
  store.setTask({ source: "labd", ref: job.id }, { title: job.name, time: { expected: 900, spent: 100 } });
  store.setTask({ source: "elsewhere", ref: "build" }, { title: "Other" });
  const look = looks();
  await look([]);
  await look([]);
  await look([{ ...job, tasks: [part] }]);
  const before = writes();
  await look([]);
  await look(new Error("private words"));
  await look("not JSON");
  await look("{}");
  expect(logs).toHaveLength(1);
  expect(logs.join("")).not.toContain("private");
  await look([]);
  await look("null");
  expect(logs).toHaveLength(2);
  expect(writes()).toBe(before);
  await look([]);
  expect(task()).toMatchObject({ ended: now, how: "dropped", now: "labd no longer lists it", time: null });
  expect(store.taskOf("elsewhere", "build")?.ended).toBe(0);
});

test("a failed write rolls back the whole look", async () => {
  store.db.file.exec("create trigger refuse before insert on task when new.ref = 'bad' begin select raise(abort, 'busy'); end");
  const look = looks();
  await look([job, { ...job, id: "bad" }]);
  expect(store.tasks()).toEqual([]);
  expect(logs).toHaveLength(1);
  await look([job]);
  expect(task().title).toBe(job.name);
});

test("a missing command stops after one attempt", async () => {
  let calls = 0;
  start(async () => { calls++; throw Object.assign(Error(), { code: "ENOENT" }); });
  await Bun.sleep(20);
  expect(calls).toBe(1);
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain("not installed");
});

test("looks never overlap and a late result after shutdown does nothing", async () => {
  let calls = 0;
  const wait = Promise.withResolvers<string>();
  start(() => { calls++; return wait.promise; });
  await Bun.sleep(15);
  stop.abort();
  wait.resolve(JSON.stringify([job]));
  await Bun.sleep(10);
  expect(calls).toBe(1);
  expect(store.tasks()).toEqual([]);
  expect(logs).toEqual([]);
});

// ---- what an agent hears of its runs ----

const HOUR = 3_600_000;
const by = (_by: object, more: object = {}) => JSON.stringify({ _by, ...more });
/** What was told, once each: a source may say it again. */
const heard = () => [...new Map(news.map(n => [n.key, n])).values()].map(n => [n.words.match(/\((.*?)\)/)![1], n.agent, n.kind]).sort();

test("a job is its submitter's: a Codex session inside a Claude session owns its own, and nobody is told of one whose submitter isn't known", async () => {
  const claude = agent("c1", "/work"), codex = store.seen({ provider: "codex", session: "x1", folder: "/work" }), look = looks();
  const rows = [
    { ...job, id: "claude", spec: by({ claude: "c1", codex: "", pane: 3 }) },
    { ...job, id: "codex", spec: by({ claude: "c1", codex: "x1", pane: 3 }) },
    { ...job, id: "strange", spec: by({ claude: "c1", codex: "x2", pane: 3 }) },
    { ...job, id: "folder", spec: JSON.stringify({ _cwd: "/work" }) },
    { ...job, id: "nobody", spec: by({ claude: "c9", pane: 3 }) },
  ];
  await look(rows);
  expect(rows.map(j => [j.id, task(j.id).topic, task(j.id).agent])).toEqual([["claude", claude.topic, claude.id], ["codex", codex.topic, codex.id], ["strange", claude.topic, ""], ["folder", claude.topic, claude.id], ["nobody", "", ""]]);
  expect(news).toEqual([]);
  now += 60_000;
  await look(rows.map(j => ({ ...j, state: "done", finished: now / 1000 - 20 })));
  expect(heard()).toEqual([["claude", claude.id, "done"], ["codex", codex.id, "done"]]);
  // By when it ended, not by when Fetch read of it.
  expect(news.map(n => n.at)).toEqual([now - 20_000, now - 20_000]);
});

test("a short run that never showed is news for an hour; cancelled ones, build slots and parts of a job never are", async () => {
  const { id } = agent("c1", "/work"), spec = by({ claude: "c1" }), look = looks();
  const end = (id: string, state: string, ago: number, more: object = {}) => ({ id, name: `${id} it`, state, spec, finished: (now - ago) / 1000, ...more });
  await look([end("short", "done", 50 * 60_000), end("broken", "failed", 60_000), end("old", "done", HOUR + 60_000), end("dropped", "cancelled", 60_000), end("s", "done", 60_000, { name: "slot-build-1" }),
    end("part", "failed", 60_000, { parent: "whole" }), { id: "s2", name: "slot-build-2", state: "running", spec, tasks: [{ ...part, idle_s: 2000 }] }, { id: "part2", name: "p", parent: "whole", state: "running", spec, tasks: [{ ...part, idle_s: 2000 }] }]);
  expect(heard()).toEqual([["broken", id, "failed"], ["short", id, "done"]]);
  expect(store.tasks().map(t => t.ref)).not.toContain("short");
});

test("a followed run that ended while Fetch was closed for long is still news, cancelled it is not", async () => {
  const { id } = agent("c1", "/work"), spec = by({ claude: "c1" });
  for (const ref of ["long", "stopped"]) store.setTask({ source: "labd", ref }, { title: ref });
  await looks()([{ ...job, id: "long", state: "failed", spec, finished: (now - 5 * HOUR) / 1000 }, { ...job, id: "stopped", state: "cancelled", spec, finished: (now - 5 * HOUR) / 1000 }]);
  expect(heard()).toEqual([["long", id, "failed"]]);
  expect(news[0]!.at).toBe(now - 5 * HOUR);
  expect(task("stopped").how).toBe("dropped");
});

test("each kind of trouble is news of its own under a key that stays, and is over when it passed or the run ended", async () => {
  const { id } = agent("c1", "/work"), look = looks(), run = (p: object, more: object = {}) => ({ ...job, spec: by({ claude: "c1" }), tasks: [{ ...part, ...p }], ...more });
  await look([run({ idle_s: 10, overrun_level: 0 })]);
  expect(news).toEqual([]);
  await look([run({ idle_s: 900, overrun_level: 1 })]);
  now += 60_000;
  await look([run({ idle_s: 960, overrun_level: 1 })]);
  const keys = [...new Set(news.map(n => n.key))];
  expect(keys).toHaveLength(2);
  expect(news.every(n => n.agent === id && n.kind === "trouble")).toBe(true);
  const hangs = news.find(n => /hang/.test(n.words))!.key, slow = keys.find(k => k !== hangs)!;
  over = [];
  await look([run({ idle_s: 0, overrun_level: 1 })]);
  expect(over).toContain(hangs);
  expect(over).not.toContain(slow);
  await look([run({ idle_s: 960, overrun_level: 1 }, { state: "done", finished: now / 1000 })]);
  expect(over).toContain(slow);
  expect(news.at(-1)).toMatchObject({ kind: "done", agent: id });
  expect(keys).not.toContain(news.at(-1)!.key);
});

test("the whole list is read only for a followed job that the short one lacks, and what it says of it counts", async () => {
  const { id } = agent("c1", "/work"), long = { ...job, id: "long", spec: by({ claude: "c1" }), tasks: [part] };
  let short: object[] = [long], whole: object[] = [], reads: string[] = [];
  start(async all => { reads.push(all ? "whole" : "short"); return JSON.stringify(all ? whole : short); });
  const more = async () => { const n = reads.length + 6; for (let i = 0; i < 200 && reads.length < n; i++) await Bun.sleep(2); expect(reads.length).toBeGreaterThanOrEqual(n); };
  await more();
  expect(new Set(reads)).toEqual(new Set(["short"]));
  // Many newer ones push it out of the short list while it goes on.
  whole = [long]; short = [{ ...job, id: "newer", state: "done" }];
  await more(); await more();
  expect(task("long").ended).toBe(0);
  whole = [{ ...long, state: "done", finished: now / 1000 }];
  await more();
  expect(task("long").how).toBe("done");
  expect(heard()).toEqual([["long", id, "done"]]);
  reads = [];
  await more();
  expect(new Set(reads)).toEqual(new Set(["short"]));
});

test("what a check of the output found is news once for each finding, and over when its agent said what came of it or the run ended", async () => {
  const { id } = agent("c1", "/work"), look = looks();
  const run = { ...job, spec: by({ claude: "c1" }), tasks: [part] }, check = { check: 4, level: 1, verdict: "look", why: "No plants by tick 300.", evidence: "0 plants", came_of: null };
  await look([{ ...run, check: null }]);
  expect(news).toEqual([]);
  await look([{ ...run, check }]);
  expect(news[0]).toMatchObject({ agent: id, kind: "trouble" });
  expect(news[0]!.words).toContain("No plants by tick 300.");
  expect(news[0]!.words).toContain("lab checks build --came-of");
  await look([{ ...run, check: { ...check, level: 2, verdict: "answered", why: "Settled at tick 900." } }]);
  const second = news.at(-1)!;
  expect(second.key).not.toBe(news[0]!.key);
  expect(over).not.toContain(second.key);
  await look([{ ...run, check: { ...check, level: 2, came_of: "nothing" } }]);
  expect(over).toContain(second.key);
  over.length = 0;
  await look([{ ...run, check, state: "cancelled" }]);
  expect(over).toContain(news[0]!.key);
});
