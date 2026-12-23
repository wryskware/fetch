//! Drive each look at labd by hand, including the ones that fail or never come back.
import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Live } from "../agents/types";
import { Store } from "../store/store";
import { labd } from "./labd";

let store: Store, stop: AbortController, now: number, live: Live[], logs: string[];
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
});
afterEach(() => { stop.abort(); store.close(); });

function start(run: () => Promise<string>) {
  labd({ run, everyMs: 2, slowMs: 2, now: clock }).start({ store, signal: stop.signal, live: () => live, log: s => logs.push(s) });
}

/** The next call tells us the last one has been dealt with. */
function looks() {
  let pending = Promise.withResolvers<string>(), calls = 0;
  start(() => { calls++; return pending.promise; });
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
  expect(task().time).toEqual({ spent: 60_000, expected: 5_400_000 });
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
  const a = store.seen({ provider: "local", session, folder, topic });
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
  const at = (id: string, _cwd: string) => ({ ...job, id, spec: JSON.stringify({ _cwd }) });
  const rows = [at("known", "/work/maps"), at("nested", "/work/maps/run"), at("prefix", "/work/maps2"),
    at("tie", "/ties/sub"), at("none", "/workshop"), at("same", "/same")];
  store.keep("labd:jobs", { known: sleeping.id });
  const look = looks();
  await look(rows);
  expect(task("known")).toMatchObject({ topic: sleeping.topic, agent: sleeping.id });
  expect(task("nested")).toMatchObject({ topic: inner.topic, agent: inner.id });
  expect(task("prefix").agent).toBe(outer.id);
  expect(task("tie")).toMatchObject({ topic: "", project: project.id, agent: "" });
  expect(task("none")).toMatchObject({ topic: "", project: "", agent: "" });
  expect(task("same")).toMatchObject({ topic: same.topic, agent: "" });
  store.keep("labd:jobs", { nested: outer.id, tie: inner.id });
  live = [];
  await look(rows);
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
