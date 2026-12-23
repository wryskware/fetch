// Restarts that wait, from what was asked for: they outlive Fetch, happen by themselves once and only at rest, and can be taken back. The store is real; the
// agents only record what is restarted, and time moves only when a test moves it. What Corgi is told is in agents/agents.test.ts.
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import type { Done, Id } from "./store/types";
import { cleanUp, deferred, MIN, rig, until } from "./testing/fetch";

setDefaultTimeout(3000);
afterEach(cleanUp);
type Came = Done<{ waits: string }>;
const DONE: Came = { ok: true, waits: "" }, BUSY: Came = { ok: true, waits: "its agent is working" };

/** One topic whose agent does something, or is at rest since long. */
function one(state: "working" | "idle" = "working") {
  const r = rig(), { agent } = r.topic("Lake survey");
  r.agents.set(agent, state);
  r.clock.now += MIN;
  return { r, agent, rest() { r.agents.set(agent, "idle"); r.clock.now += MIN; } };
}
/** Every attempt from now on ends as `how` says, and is written down. */
function attempts(r: ReturnType<typeof rig>, how: (n: number, now: boolean) => Came | Promise<Came>) {
  const all: boolean[] = [];
  r.agents.restart = async (_: Id, now: boolean) => { all.push(now); return how(all.length, now); };
  return all;
}

test("one that has to wait is kept while Fetch restarts, happens by itself when the agent has come to rest and stayed so, and only once", async () => {
  const { r, agent } = one(), { agent: other } = r.topic("Pier");
  expect(await r.f.restarts.ask(agent)).toContain("working");
  await r.restart();
  expect(r.f.restarts.of(agent)).toContain("working");
  // It ends its turn this moment: it may go on at once.
  r.agents.set(agent, "idle");
  await Bun.sleep(5);
  expect(r.agents.restarted).toEqual([]);
  r.clock.now += MIN;
  // Any change of any agent is an occasion to look.
  r.agents.set(other, "working");
  await until("it restarted", () => r.agents.restarted.length);
  await until("it is over", () => !r.f.restarts.of(agent));
  for (let i = 0; i < 5; i++) { r.clock.now += MIN; r.agents.set(agent, "working"); r.agents.set(agent, "idle"); r.clock.now += MIN; await r.f.restarts.look(); }
  expect(r.agents.restarted).toEqual([agent]);
});

test("while Corgi can't be asked nothing is restarted and nothing is dropped, though no agent is seen", async () => {
  const { r, agent, rest } = one();
  await r.f.restarts.ask(agent);
  rest();
  const { live } = r.agents;
  r.agents.trouble = () => "Corgi is not running";
  for (const seen of [live, []]) { r.agents.live = seen; await r.f.restarts.look(); }
  expect([r.agents.restarted, !!r.f.restarts.of(agent)]).toEqual([[], true]);
  r.agents.trouble = () => "";
  r.agents.live = live;
  await r.f.restarts.look();
  expect([r.agents.restarted, r.f.restarts.of(agent)]).toEqual([[agent], ""]);
});

for (const how of ["asleep", "gone"] as const) test(`one for an agent that is ${how} is dropped, and does not happen when it is back`, async () => {
  const { r, agent, rest } = one(), was = r.agents.live;
  await r.f.restarts.ask(agent);
  r.agents.set(agent, how);
  await r.f.restarts.look();
  expect(r.f.restarts.of(agent)).toBe("");
  r.agents.live = was;
  rest();
  await r.f.restarts.look();
  expect(r.agents.restarted).toEqual([]);
});

test("one that is taken back while it waits does not happen", async () => {
  const { r, agent, rest } = one();
  await r.f.restarts.ask(agent);
  r.f.restarts.forget(agent);
  expect(r.f.restarts.of(agent)).toBe("");
  rest();
  await r.f.restarts.look();
  expect(r.agents.restarted).toEqual([]);
});

for (const when of ["the click itself", "a later look"] as const) test(`one that is taken back during the attempt of ${when} does not go on waiting after it`, async () => {
  const { r, agent, rest } = one();
  if (when === "a later look") { await r.f.restarts.ask(agent); rest(); }
  const hold = deferred(), all = attempts(r, async n => { if (n > 1) return DONE; await hold.promise; return BUSY; });
  const attempt = when === "a later look" ? r.f.restarts.look() : r.f.restarts.ask(agent);
  await until("the attempt runs", () => all.length);
  r.f.restarts.forget(agent);
  hold.resolve();
  await attempt;
  expect(r.f.restarts.of(agent)).toBe("");
  rest();
  await r.f.restarts.look();
  expect(all).toHaveLength(1);
});

const NOT_YET: Record<string, () => Came> = {
  "is refused": () => ({ ok: false, why: "Corgi refused it" }),
  "breaks": () => { throw Error("Corgi refused it"); },
  "finds something in the background": () => ({ ok: true, waits: "Corgi refused it" }),
};
for (const [what, how] of Object.entries(NOT_YET)) test(`an attempt that ${what} shows why, and is made again after a while but not at every change`, async () => {
  const { r, agent, rest } = one();
  await r.f.restarts.ask(agent);
  rest();
  let well = false;
  const all = attempts(r, () => (well ? DONE : how())), look = async (seconds: number) => { for (let i = 0; i < seconds * 5; i++) { r.clock.now += 200; await r.f.restarts.look(); } };
  // Agents tell of a change five times a second, for a minute.
  await look(60);
  expect(r.f.restarts.of(agent)).toContain("Corgi refused it");
  expect(all.length).toBeGreaterThan(1);
  expect(all.length).toBeLessThan(60);
  well = true;
  const before = all.length;
  await look(60);
  expect([all.length - before, r.f.restarts.of(agent)]).toEqual([1, ""]);
});

for (const now of [false, true]) test(`two clicks at once ${now ? "on restarting now " : ""}are one restart, and both hear how it went`, async () => {
  const { r, agent } = one(now ? "working" : "idle"), hold = deferred(), all = attempts(r, async () => { await hold.promise; return DONE; });
  const both = [r.f.restarts.ask(agent, now), r.f.restarts.ask(agent, now)];
  await until("it restarts", () => all.length);
  expect(r.f.restarts.of(agent)).toBe("now");
  hold.resolve();
  expect(await Promise.all(both)).toEqual(["", ""]);
  expect(all).toEqual([now]);
});

test("`now` cuts it off also while one waits or is just being tried, and nothing waits after that", async () => {
  for (const trying of [false, true]) {
    const { r, agent, rest } = one(), hold = deferred(), all = attempts(r, async (_, now) => { if (now) return DONE; await hold.promise; return BUSY; }), first = r.f.restarts.ask(agent);
    if (!trying) { hold.resolve(); await first; }
    const now = r.f.restarts.ask(agent, true);
    hold.resolve();
    expect([await first, await now]).toEqual([BUSY.ok && BUSY.waits, ""]);
    expect([trying, all, r.f.restarts.of(agent)]).toEqual([trying, [false, true], ""]);
    rest();
    await r.f.restarts.look();
    expect(all).toHaveLength(2);
  }
});

test("a click that is refused says why and leaves nothing waiting", async () => {
  const { r } = one();
  await expect(r.f.restarts.ask("claude:nobody")).rejects.toThrow("ended");
  expect(r.f.restarts.of("claude:nobody")).toBe("");
});

test("Fetch does not give way to a new version between an agent's end and its new start", async () => {
  const { r, agent } = one("idle"), hold = deferred(), all = attempts(r, async () => { await hold.promise; return DONE; }), restart = r.f.restarts.ask(agent);
  await until("it restarts", () => all.length);
  let free = false;
  const idle = r.f.idle().then(() => { free = true; });
  await Bun.sleep(5);
  const early = free;
  hold.resolve();
  await Promise.all([restart, idle]);
  expect(early).toBe(false);
});

test("one whose program ended but did not start again is owed its start: it is tried again though the agent is asleep, and then it is over", async () => {
  const { r, agent, rest } = one();
  await r.f.restarts.ask(agent);
  const all = attempts(r, n => { r.agents.set(agent, n === 1 ? "asleep" : "idle"); return n === 1 ? { ok: false, why: "Corgi could not start it" } : DONE; });
  rest();
  await r.f.restarts.look();
  await until("the first attempt is over", () => r.f.restarts.of(agent) !== "now");
  expect([all.length, r.f.restarts.of(agent)]).toEqual([1, "Corgi could not start it"]);
  r.clock.now += MIN;
  await r.f.restarts.look();
  expect([all.length, r.f.restarts.of(agent)]).toEqual([2, ""]);
});
