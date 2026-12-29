// A new version of Fetch on the disk and the restart onto it: when one is offered, what a restart does and in which order,
// what it waits for, and what lives on over it. The folder watched is a small made-up one and nothing is really started; the
// store is real, the agents and the assistant are scripts, and the page's server is real, on a free port.
import { mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { atEnd, cleanUp, deferred, HOUR, picture, rig as page, settle, tempHome, until, type Turn } from "./testing/page-rig";
import { Updates, type UpdatesOptions } from "./updates";

let dir: string, root: string, clock: number;
beforeEach(() => {
  dir = tempHome();
  root = join(dir, "program");
  clock = 1_700_000_000;
  for (const f of ["fetch", "tsconfig.json", "README.md", "docs/design.md", "src/main.ts", "src/old.ts", "src/main.test.ts", "src/store/db.ts", "src/store/db.test.ts", "web/index.html", "web/old.css", "mod/hooks/tools.ts"]) write(f, `${f} v1`);
});
afterEach(cleanUp);

const at = (f: string) => join(root, f);
const touch = (f: string) => { clock += 60; utimesSync(at(f), clock, clock); };
/** Every save has its own time, so nothing hangs on how fast the test writes. */
function write(f: string, text: string) { mkdirSync(dirname(at(f)), { recursive: true }); writeFileSync(at(f), text); touch(f); }
const main = (text: string) => write("src/main.ts", text);

/** An Updates over the folder. `log` has what it did, a check with the text of src/main.ts it found; `told` is the state when it last said there was a change. */
function rig(over: Partial<UpdatesOptions> = {}) {
  const log: string[] = [];
  const u: Updates = new Updates({ root, check: async () => { log.push(`check ${readFileSync(at("src/main.ts"), "utf8")}`); return ""; }, idle: async () => { log.push("idle"); },
    replace: () => { log.push("replace"); }, changed: () => { told = u.state(); }, ...over });
  let told = u.state();
  return { u, log, told: () => told, looks(n = 2) { for (let i = 0; i < n; i++) u.look(); return u.state().ready; }, replaced: () => log.filter(x => x === "replace").length };
}
const done = async (p: Promise<unknown>) => { let is = false; void p.then(() => { is = true; }, () => { is = true; }); await settle(); return is; };

// ---- 1: what is a new version ----

const changes: Record<string, () => void> = {
  "the start script changed": () => write("fetch", "v2"), "tsconfig.json changed": () => write("tsconfig.json", "v2"),
  "a program file changed": () => main("v2"), "a page file changed": () => write("web/index.html", "v2"),
  "a program file added": () => write("src/new.ts", "x"), "a page file added": () => write("web/new.js", "x"),
  "a program file removed": () => rmSync(at("src/old.ts")), "a page file removed": () => rmSync(at("web/old.css")),
  "a program file changed in a folder below": () => write("src/store/db.ts", "v2"), "a program file added in a new folder": () => write("src/deep/er/new.ts", "x"),
  "a page file added in a folder": () => write("web/pictures/new.svg", "x"), "a file the program shares with its mod changed": () => write("mod/hooks/tools.ts", "v2"),
  "a program file renamed": () => renameSync(at("src/new.ts"), at("src/other.ts")),
};
test("a changed, added, removed or renamed program or page file is a new version at the second look, and the page is told", () => {
  for (const [what, change] of Object.entries(changes)) {
    const { u, looks, told } = rig();
    const { build } = u.state();
    expect([what, looks()]).toEqual([what, false]);
    change();
    expect([what, looks(1)]).toEqual([what, false]);
    expect([what, looks(1)]).toEqual([what, true]);
    expect(told()).toEqual(u.state());
    expect(u.state().build).toBe(build); // what runs is still the old one
  }
});

test("files still being written are not offered, only what two looks in a row found", () => {
  const { looks, told } = rig();
  looks();
  for (const half of ["v", "v2, ha", "v2, half", "src/main.ts v1", "v2, half"]) {
    main(half);
    expect([half, looks(1)]).toEqual([half, false]);
  }
  main("v2, whole");
  expect(looks(1)).toBe(false);
  expect(told().ready).toBe(false);
  expect(looks(1)).toBe(true);
});

test("tests, papers, a touch and the same content saved again are no new version", () => {
  const { looks } = rig();
  looks();
  for (const change of [() => write("src/main.test.ts", "v2"), () => write("src/new.test.ts", "x"), () => rmSync(at("src/main.test.ts")), () => write("README.md", "v2"),
    () => write("src/store/db.test.ts", "v2"), () => write("docs/design.md", "v2"), () => write("docs/new.md", "x"),
    () => touch("src/main.ts"), () => write("web/index.html", "web/index.html v1")]) {
    change();
    expect(looks(3)).toBe(false);
  }
});

test("what only the tests use is no new version", () => {
  const { looks } = rig();
  looks();
  write("src/testing/store.ts", "x");
  expect(looks(3)).toBe(false);
});

test("going back to the content it started with withdraws the offer, and the page is told", () => {
  const { u, looks, told } = rig();
  main("v2");
  expect(looks()).toBe(true);
  main("src/main.ts v1");
  expect(looks()).toBe(false);
  expect(told()).toEqual(u.state());
});

test("a file or folder gone for a moment during a look does not throw and is no new version once it is back", () => {
  const { looks } = rig();
  looks();
  for (const f of ["fetch", "tsconfig.json", "src", "src/store", "web"]) {
    renameSync(at(f), join(dir, "aside"));
    expect(looks(1)).toBe(false);
    renameSync(join(dir, "aside"), at(f));
    expect([f, looks()]).toEqual([f, false]);
  }
  // Still listed in its folder, and gone when it is read.
  symlinkSync(join(dir, "nowhere"), at("src/passing.ts"));
  expect(looks()).toBe(false);
  rmSync(at("src/passing.ts"));
  main("v2");
  expect(looks()).toBe(true);
});

// ---- 2: the restart ----

test("a restart tries the version, waits until nothing is under way, then replaces, once, however often it is asked for", async () => {
  const tried = deferred<string>(), quiet = deferred(), log: string[] = [];
  const { u, told, looks } = rig({ check: () => { log.push("check"); return tried.promise; }, idle: () => { log.push("idle"); return quiet.promise; }, replace: () => { log.push("replace"); } });
  main("v2");
  looks();
  const asked = [u.restart(), u.restart()];
  await settle();
  expect(log).toEqual(["check"]);
  expect(u.state().restarting).toBe(true);
  expect(told()).toEqual(u.state());
  tried.resolve("");
  await settle();
  asked.push(u.restart());
  await settle();
  expect(log).toEqual(["check", "idle"]);
  quiet.resolve();
  await Promise.all(asked);
  expect(log).toEqual(["check", "idle", "replace"]);
});

test("a restart works with no new version", async () => {
  const { u, log } = rig();
  await u.restart();
  expect(log).toEqual(["check src/main.ts v1", "idle", "replace"]);
});

test("files that changed while it waited are checked before it replaces, and when they won't start it does not", async () => {
  for (const good of [true, false]) {
    const quiet = deferred(), log: string[] = [];
    const { u } = rig({ check: async () => { const v = readFileSync(at("src/main.ts"), "utf8"); log.push(v); return v === "v3" && !good ? "v3 is broken" : ""; }, idle: () => quiet.promise, replace: () => { log.push("replace"); } });
    main("v2");
    const asked = u.restart().catch(() => {});
    await settle();
    main("v3");
    quiet.resolve();
    await asked;
    expect(log).toEqual(good ? ["v2", "v3", "replace"] : ["v2", "v3"]);
    expect(u.state()).toMatchObject(good ? { restarting: true } : { restarting: false, failed: "v3 is broken" });
  }
});

test("a version that won't start is never put in place: Fetch goes on, says why until the files are another version, and tries again when asked", async () => {
  let why = "no such module";
  const { u, looks, replaced, told } = rig({ check: async () => why });
  main("v2");
  looks();
  await u.restart().catch(() => {});
  expect(replaced()).toBe(0);
  expect(u.state()).toMatchObject({ ready: true, restarting: false, failed: "no such module" });
  expect(told()).toEqual(u.state());
  looks();
  expect(u.state().failed).toBe("no such module");

  main("v3");
  looks();
  expect(u.state()).toMatchObject({ ready: true, failed: "" });
  expect(told()).toEqual(u.state());

  why = "still broken";
  await u.restart().catch(() => {});
  expect(u.state()).toMatchObject({ restarting: false, failed: "still broken" });
  why = "";
  await u.restart();
  expect(replaced()).toBe(1);
  expect(u.state().failed).toBe("");
});

test("a version written while an earlier one was being tried does not get that one's failure", async () => {
  const tried = deferred<string>();
  const { u, looks, told } = rig({ check: () => tried.promise });
  main("half of v2");
  looks();
  const asked = u.restart().catch(() => {});
  await settle();
  main("v2");
  tried.resolve("half of v2 is broken");
  await asked;
  looks();
  expect(u.state()).toMatchObject({ ready: true, restarting: false, failed: "" });
  expect(told()).toEqual(u.state());
});

// ---- 3: what a restart waits for ----

/** Fetch with a question, an act that waits for a yes and a start that can be stopped. What the agents are asked next waits for `sent`. */
function busy(...turns: Turn[]) {
  const r = page({ dir, turns }), lake = r.topic("Lake survey"), site = r.topic("Site rebuild"), sent = deferred(), asked = r.store.ask(lake.agent, { kind: "look", text: "Which blue?" });
  if (!asked.ok) throw Error(asked.why);
  const held = r.store.say({ who: "fetch", kind: "act", text: "Told Lake survey", about: [lake.id], data: { state: "asking", do: "tell", words: "buy it", act: { do: "tell", topic: lake.id, words: "", wants: false, doubt: { first: "money", ask: "Buy it?" } } } }).id;
  const started = r.store.say({ who: "fetch", kind: "act", text: "Started Site rebuild", about: [site.id], data: { state: "done", do: "start", made: site.id, undo: site.id } }).id;
  r.agents.hold = sent.promise;
  return { ...r, sent, held, started, question: asked.id };
}
const work: Record<string, (r: ReturnType<typeof busy>) => unknown> = {
  "an answer": r => r.fetch.pick(r.question, { note: "the dark one" }),
  "a yes": r => r.fetch.confirm(r.held, true),
  "a stop": r => r.fetch.stop(r.started),
};
for (const [what, go] of Object.entries(work)) for (const fails of ["", "the line is dead"])
  test(`a restart waits for ${what} that is under way and ${fails ? "fails" : "works out"}`, async () => {
    const r = busy();
    r.agents.fails = fails;
    void Promise.resolve(go(r)).catch(() => {});
    const idle = r.fetch.idle();
    expect(await done(idle)).toBe(false);
    r.sent.resolve();
    await idle; // and does not throw
    expect(r.agents.did.length).toBeGreaterThan(0);
  });

test("a restart waits for a turn, for what is queued behind it, also when the first one fails, and for what was set going meanwhile", async () => {
  const first = deferred(), second = deferred(), r = busy(async () => { await first.promise; throw Error("the line is dead"); }, async () => { await second.promise; return "Noted."; });
  void r.fetch.hear("one", null);
  const idle = r.fetch.idle();
  await until("the first turn began", () => r.told.length === 1);
  void r.fetch.hear("two", null);
  first.resolve();
  await until("the second turn began", () => r.told.length === 2);
  expect(await done(idle)).toBe(false);
  r.fetch.pick(r.question, { note: "the dark one" });
  second.resolve();
  await until("the second reply is there", () => r.store.chat("").some(m => m.text === "Noted."));
  expect(await done(idle)).toBe(false);
  r.sent.resolve();
  await idle;
});

test("a restart does not wait for a brief", async () => {
  const told = deferred(), r = page({ dir, turns: [async () => { await told.promise; return "All quiet."; }] });
  const brief = r.fetch.sitDown(true);
  await until("the brief began", () => r.told.length);
  expect(await done(r.fetch.idle())).toBe(true);
  told.resolve();
  await brief;
});

// ---- 4: what lives on over it ----

test("snoozed questions are still snoozed after a restart, by when they are back; bringing them back holds over the next one", async () => {
  const start = () => { const r = page({ dir, file: true }); r.clock.now = now; r.fetch.start(); return r; }, seen = (r: ReturnType<typeof start>) => r.page.kept().queue.map(q => [q.question, q.later]);
  const now = Date.now(), first = start(), { agent } = first.topic("Lake survey");
  const [a, b] = ["a", "b", "c"].map((text, i) => { first.clock.now = now - 5000 + i * 1000; const q = first.store.ask(agent, { kind: "look", text }); if (!q.ok) throw Error(q.why); return q.id; });
  first.clock.now = now;
  first.fetch.snooze(a!, now + 2 * HOUR);
  first.fetch.snooze(b!, now + HOUR);
  await first.end();
  const again = start();
  expect(seen(again)).toEqual([["c", 0], ["b", now + HOUR], ["a", now + 2 * HOUR]]);
  again.fetch.unsnooze();
  await again.end();
  expect(seen(start())).toEqual([["a", 0], ["b", 0], ["c", 0]]);
});

test("a picture pasted before a restart still goes with a message after it", async () => {
  const before = page({ dir, file: true }), { id } = (await (await before.open().paste(picture())).json()) as { id: string };
  await before.end();
  const after = page({ dir, file: true }), p = after.open();
  expect((await p.get(`/picture/${id}`)).status).toBe(200);
  expect((await p.post("/say", { text: "look at this", pictures: ["made-up"] })).status).toBeGreaterThanOrEqual(400);
  expect((await p.post("/say", { text: "look at this", pictures: [id] })).status).toBe(200);
  await until("the assistant has it", () => after.told.length);
  expect(after.told).toHaveLength(1);
  expect(after.told[0]).toContain(after.kept()[0]!);
});

// ---- 5: the page's server ----

test("the page has the build that runs, hears of a new version, starts the restart and hears why it failed", async () => {
  const quiet = deferred();
  let why = "", changed = () => {};
  const { u, looks, replaced } = rig({ check: async () => why, idle: () => quiet.promise, changed: () => changed() }), r = page({ dir, page: { updates: u } }), p = r.open();
  changed = () => r.fetch.changed();
  expect(await (await p.get("/")).text()).toContain(`<meta name="build" content="${u.state().build}">`);
  const events = await p.events(), next = async (so: (x: ReturnType<Updates["state"]>) => boolean) => (await events.till(x => x.own && so(x.own.update))).own.update;
  expect(await next(() => true)).toEqual(u.state());
  main("v2");
  looks();
  expect(await next(x => x.ready)).toEqual(u.state());

  why = "no such module";
  expect((await p.post("/restart")).status).toBe(200);
  expect(await next(x => !!x.failed)).toMatchObject({ failed: "no such module", restarting: false });
  why = "";
  expect((await p.post("/restart")).status).toBe(200); // answered while it still waits
  expect(await next(x => x.restarting)).toMatchObject({ failed: "" });
  expect(replaced()).toBe(0);
  quiet.resolve();
  await settle();
  expect(replaced()).toBe(1);
});

test("a restart that fails is not an unhandled rejection", async () => {
  const lost: unknown[] = [], hear = (e: unknown) => { lost.push(e); };
  process.on("unhandledRejection", hear);
  atEnd(() => process.off("unhandledRejection", hear));
  const state = rig().u.state();
  let asked = 0;
  const p = page({ dir, page: { updates: { state: () => state, restart: async () => { asked++; throw Error("no such module"); } } } }).open();
  expect((await p.post("/restart")).status).toBe(200);
  await settle();
  expect({ asked, lost }).toEqual({ asked: 1, lost: [] });
});

test("the demo refuses to restart, with a reason", async () => {
  const r = await page({ dir }).open().post("/restart");
  expect(r.status).toBeGreaterThanOrEqual(400);
  expect(((await r.json()) as { error: string }).error).toMatch(/\S/);
});

test("without the page's cookie or from another origin nothing restarts", async () => {
  const { u, log } = rig(), p = page({ dir, page: { updates: u } }).open();
  for (const headers of [{ Cookie: "" }, { Origin: "" }, { Origin: "http://evil.example" }] as Record<string, string>[]) expect((await p.post("/restart", {}, headers)).status).toBe(403);
  await settle();
  expect(log).toEqual([]);
  expect(u.state().restarting).toBe(false);
});
