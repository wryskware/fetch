import { afterEach, expect, setSystemTime, test } from "bun:test";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Store } from "../store/store";
import { CorgiAgents, type CorgiAgentsOptions } from "./agents";
import { idleShells, type Clock, type Ran } from "./corgi";
import type { Launch } from "./open";

class Time implements Clock {
  t = 1_800_000_000_000;
  private due: { at: number; f: () => void }[] = [];
  now = () => this.t;
  after = (ms: number, f: () => void) => { const e = { at: this.t + ms, f }; this.due.push(e); return () => { this.due = this.due.filter(x => x !== e); }; };
  async pass(ms: number) {
    const end = this.t + ms;
    for (;;) {
      await Bun.sleep(0);
      const e = this.due.filter(e => e.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!e) break;
      this.due = this.due.filter(x => x !== e);
      this.t = Math.max(this.t, e.at);
      e.f();
    }
    this.t = end;
  }
}

interface Pane { id: number; provider: string; session: string; state: string; title: string; asleep?: boolean; cwd?: string; detail?: string; glyph?: string; status?: string; workspace?: number; tab?: number;
  /** What else the list says of the pane, and of the agent in it. */ also?: object; doing?: object }
const ok = (out = ""): Ran => ({ code: 0, out, err: "" }), bad = (name: string): Ran => ({ code: 1, out: "", err: `corgi: ${name}\n` });

/** Corgi, as far as Fetch uses it. */
class FakeCorgi {
  panes: Pane[] = [];
  viewers: { id: number; pid: number; active: number; pane?: number | null }[] = [{ id: 1, pid: 100, active: 5, pane: null }];
  /** Sessions with something in the background: by the conversation their agent names. */
  background: { id: number; background_tasks: { items: { label: string }[] } }[] = [];
  calls: { args: string[]; stdin?: string }[] = [];
  answer: (args: string[], stdin?: string) => Ran | undefined | Promise<Ran | undefined> = () => undefined;
  line: (s: string) => void = () => {};
  end: (why: string) => void = () => {};
  begun = 0;
  run = async (args: string[], stdin?: string): Promise<Ran> => {
    this.calls.push({ args, stdin });
    const own = await this.answer(args, stdin);
    if (own) return own;
    if (args[0] !== "list") return ok();
    return ok(JSON.stringify({ ok: true, viewers: this.viewers, result: { workspaces: [{ id: 1, name: "one", cwd: this.folder, archived: false }], conversations: this.background,
      panes: this.panes.map(p => ({ id: p.id, tab: p.tab ?? p.id, workspace: p.workspace ?? 1, cwd: p.cwd ?? "/w", dormant: !!p.asleep, exited: !!p.asleep, agent: { provider: p.provider || null, session: p.session, cwd: p.cwd ?? "/w", name: p.title, state: p.asleep ? "unknown" : p.state, changed_at: 0, transcript: "", ...p.doing }, ...p.also })) } }));
  };
  constructor(readonly folder: string) {}
  follow = (line: (s: string) => void, end: (why: string) => void) => { this.begun++; this.line = line; this.end = end; return () => {}; };
  show() {
    this.line(JSON.stringify({ running: true, workspaces: [{ id: 1, name: "one", agents: this.panes.map(p => ({ pane: p.id, headless: null, provider: p.provider || null, title: p.title, status: p.status ?? (p.asleep ? "other" : p.state), detail: p.detail ?? "", glyph: p.glyph ?? "none" })) }] }));
  }
  of(what: string) { return this.calls.filter(c => c.args.join(" ").startsWith(what)); }
}

const open: (() => void)[] = [];
afterEach(() => { for (const f of open.splice(0)) f(); });

function setup(over: Partial<CorgiAgentsOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "fetch-agents-")), time = new Time(), store = new Store(":memory:", time.now), corgi = new FakeCorgi(dir);
  const env = { HOME: dir, PATH: process.env.PATH };
  const make = (o: Partial<CorgiAgentsOptions> = {}) => new CorgiAgents({ store, corgi: corgi.run, follow: corgi.follow, clock: time, env, state: join(dir, "state"), fetchBin: "/opt/fetch", hyprctl: async () => "",
    settings: () => ({ agents: [{ name: "Deep", agent: "claude", model: "claude-opus-5-6", effort: "high", for: "" }] }), ...over, ...o });
  const agents = make();
  open.push(() => { agents.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  const topic = store.makeTopic({ title: "Lake" }).id;
  const join_ = (session: string) => store.seen({ provider: "claude", session, topic, name: session, folder: dir }).id;
  const sent = () => corgi.of("message").map(c => [c.args[1], c.stdin!.split("\n")[0]]);
  /** A Claude transcript that began in `dir`. */
  const transcript = (session: string, ...lines: unknown[]) => {
    const at = join(dir, ".claude/projects/-w"), file = join(at, `${session}.jsonl`);
    mkdirSync(at, { recursive: true });
    writeFileSync(file, [{ type: "user", cwd: dir }, ...lines].map(l => JSON.stringify(l) + "\n").join(""));
    return file;
  };
  return { dir, time, store, corgi, agents, make, topic, join: join_, sent, transcript };
}
const pane = (id: number, session: string, over: Partial<Pane> = {}): Pane => ({ id, provider: "claude", session, state: "idle", title: session, ...over });
const says = (text: string, over = {}) => ({ type: "assistant", timestamp: "2026-12-22T10:00:00Z", effort: "high", message: { model: "claude-opus-5-6", content: [{ type: "text", text }] }, ...over });

// ---- seeing ----

test("agents are joined from the feed and the list, and the store hears of each", async () => {
  const { corgi, agents, store, time, dir } = setup({ ownPane: 9 });
  expect(agents.trouble()).not.toBe("");
  corgi.panes = [pane(1, "a", { state: "working", detail: "Reading", glyph: "tool" }), pane(2, "b", { status: "needs_input" }), pane(3, "c", { asleep: true }), pane(4, "", { provider: "" }), pane(9, "own"), pane(5, "model", { cwd: join(dir, "state", "empty") }), pane(6, "")];
  corgi.show();
  await time.pass(10);
  expect(agents.trouble()).toBe("");
  expect(agents.now().map(l => [l.id, l.state, l.line, l.mark])).toEqual([["claude:a", "working", "Reading", "tool"], ["claude:b", "needs", "", ""], ["claude:c", "asleep", "", ""]]);
  expect(store.agents().map(a => a.id)).toEqual(["claude:a", "claude:b", "claude:c"]);
  expect(agents.now()[0]!.topic).toBe(store.agent("claude:a")!.topic);
});

test("nothing changes without a change; the list is asked again only for another set of agents", async () => {
  const { corgi, agents, time, store } = setup();
  let told = 0;
  const seen = store.seen.bind(store);
  store.seen = a => { told++; return seen(a); };
  corgi.panes = [pane(1, "a", { state: "working", detail: "one" })];
  corgi.show();
  await time.pass(5000);
  const first = agents.now();
  corgi.show(); corgi.show();
  expect(agents.now()).toBe(first);
  corgi.panes[0]!.detail = "two";
  corgi.show();
  await time.pass(5000);
  expect([agents.now()[0]!.line, told, corgi.of("list").length]).toEqual(["two", 1, 1]);
  corgi.panes.push(pane(2, "b"));
  corgi.show();
  corgi.panes[1]!.title = "named";
  corgi.show();
  await time.pass(5000);
  expect(corgi.of("list")).toHaveLength(2);
  expect(agents.now().map(l => l.name)).toEqual(["a", "named"]);
});

test("watchers hear at most five times a second, and always of the last change", async () => {
  const { corgi, agents, time } = setup();
  corgi.panes = [pane(1, "a")];
  corgi.show();
  await time.pass(1000);
  const heard: string[] = [];
  const stop = agents.watch(() => heard.push(agents.now()[0]!.line));
  for (let i = 1; i <= 50; i++) { corgi.panes[0]!.detail = `${i}`; corgi.show(); await time.pass(20); }
  await time.pass(300);
  expect(heard.length).toBeLessThanOrEqual(6);
  expect(heard.at(-1)).toBe("50");
  stop();
});

test("a feed that ends is begun again, later each time, and what was seen stays", async () => {
  const { corgi, agents, time } = setup();
  corgi.panes = [pane(1, "a")];
  corgi.show();
  await time.pass(10);
  corgi.end("gone");
  expect([agents.trouble(), agents.now().length]).toEqual(["gone", 1]);
  await time.pass(1000);
  expect(corgi.begun).toBe(2);
  corgi.end("gone");
  await time.pass(1000);
  expect(corgi.begun).toBe(2);
  await time.pass(1000);
  expect(corgi.begun).toBe(3);
  corgi.show();
  expect(agents.trouble()).toBe("");
});

// ---- sending ----

test("words go to the agent they are for, else to the newest one on the topic", async () => {
  const { corgi, agents, store, topic, join, time, sent } = setup();
  const a = join("a"); time.t++; join("b"); time.t++; join("c");
  corgi.panes = [pane(1, "a"), pane(2, "b"), pane(3, "c", { asleep: true })];
  const one = store.send({ topic, agent: a, text: "one" }), two = store.send({ topic, text: "two" });
  await agents.deliver();
  expect(sent()).toEqual([["claude:a", "one"], ["claude:b", "two"]]);
  expect([store.delivery(one)!.state, store.delivery(two)!.agent]).toEqual(["sent", "claude:b"]);
});

test("a busy agent's words wait in order, others' don't", async () => {
  const { corgi, agents, store, topic, join, time, sent } = setup();
  const a = join("a"), b = join("b");
  corgi.panes = [pane(1, "a"), pane(2, "b")];
  let busy = true;
  corgi.answer = args => (busy && args[1] === a ? bad("AgentBusy") : undefined);
  const first = store.send({ topic, agent: a, text: "1" });
  time.t++; store.send({ topic, agent: a, text: "2" }); time.t++; store.send({ topic, agent: b, text: "3" });
  await agents.deliver();
  expect(sent().map(s => s[1])).toEqual(["1", "3"]);
  expect(store.delivery(first)).toMatchObject({ state: "waiting", tries: 1 });
  busy = false;
  await agents.deliver();
  expect(sent()).toHaveLength(2); // its pause is not over
  await time.pass(3000);
  expect(sent().map(s => s[1])).toEqual(["1", "3", "1", "2"]);
});

test("it gives up after about ten minutes, and at once on what won't get better", async () => {
  const { corgi, agents, store, topic, join, time } = setup();
  const a = join("a");
  corgi.panes = [pane(1, "a")];
  corgi.answer = args => (args[0] === "list" ? { code: 2, out: "", err: '{"ok":false,"err":"connect ENOENT /x.sock"}' } : undefined);
  const d = store.send({ topic, agent: a, text: "1" });
  await agents.deliver();
  await time.pass(9 * 60_000);
  expect(store.delivery(d)!.state).toBe("waiting");
  await time.pass(3 * 60_000);
  expect(store.delivery(d)).toMatchObject({ state: "failed", why: expect.stringContaining("Corgi is not running") });
  for (const name of ["AmbiguousAgent", "DeliveryUnknown"]) {
    corgi.answer = args => (args[0] === "message" ? bad(name) : undefined);
    const e = store.send({ topic, agent: a, text: name });
    await agents.deliver();
    expect(store.delivery(e)!.state).toBe("failed");
  }
});

test("two senders at once send it once, and one that died is not repeated", async () => {
  const { corgi, agents, make, store, topic, join, time, sent } = setup();
  const a = join("a"), other = make();
  open.unshift(() => other.close());
  corgi.panes = [pane(1, "a")];
  corgi.answer = async args => { if (args[0] === "message") await Bun.sleep(5); return undefined; };
  store.send({ topic, agent: a, text: "1" }); time.t++; store.send({ topic, agent: a, text: "2" });
  await Promise.all([agents.deliver(), other.deliver(), agents.deliver()]);
  await time.pass(10_000);
  await Bun.sleep(20);
  expect(sent().map(s => s[1])).toEqual(["1", "2"]);
  const lost = store.send({ topic, agent: a, text: "3" });
  store.db.insert("claim", { delivery: lost, agent: a, until: time.t + 60_000 });
  await agents.deliver();
  await time.pass(70_000);
  expect(sent()).toHaveLength(2);
  expect(store.delivery(lost)).toMatchObject({ state: "failed", why: expect.stringContaining("may have arrived") });
});

test("a sleeping agent is woken, and gets its words once it runs", async () => {
  const { corgi, agents, store, topic, join, time, sent } = setup();
  const a = join("a");
  corgi.panes = [pane(4, "a", { asleep: true })];
  corgi.answer = args => { if (args[1] === "wake") Object.assign(corgi.panes[0]!, { asleep: false, state: "initializing" }); return undefined; };
  store.send({ topic, agent: a, text: "up" });
  await agents.deliver();
  await time.pass(2500);
  expect([corgi.of("pane wake 4").length, sent().length]).toEqual([1, 0]);
  corgi.panes[0]!.state = "idle";
  await time.pass(10_000);
  expect(sent()).toEqual([["claude:a", "up"]]);
});

test("an ended session is opened once in a new tab where it began, on its model, and then gets all its words", async () => {
  const { corgi, agents, store, topic, join, time, sent, dir, transcript } = setup();
  const a = join("a");
  transcript("a", says("done"));
  store.send({ topic, agent: a, text: "1" }); time.t++; store.send({ topic, agent: a, text: "2" });
  await agents.deliver();
  await time.pass(3000);
  expect(corgi.of("tab new").map(c => c.args)).toEqual([["tab", "new", "--workspace", "1", "--cwd", dir, "--command", "'corgi' 'agent' 'claude' '--model' 'claude-opus-5-6' '--effort' 'high' '--resume' 'a'"]]);
  corgi.panes = [pane(8, "a")];
  await time.pass(20_000);
  expect(sent().map(s => s[1])).toEqual(["1", "2"]);
});

test("a session that can't be picked up, or doesn't come up, fails with the reason", async () => {
  const { corgi, agents, store, topic, join, time, transcript } = setup();
  const a = join("a"), b = join("b");
  transcript("b", says("done"));
  const gone = store.send({ topic, agent: a, text: "1" }), stuck = store.send({ topic, agent: b, text: "2" });
  await agents.deliver();
  expect(store.delivery(gone)).toMatchObject({ state: "failed", why: expect.stringContaining("transcript") });
  await time.pass(5 * 60_000);
  expect(store.delivery(stuck)).toMatchObject({ state: "failed", why: expect.stringContaining("did not come up") });
  expect(corgi.of("tab new")).toHaveLength(1);
  const empty = store.send({ topic: store.makeTopic({ title: "New" }).id, text: "3" });
  await agents.deliver();
  expect(store.delivery(empty)!.state).toBe("failed");
});

// ---- a program that reports, and web chats: neither hears anything ----

/** Something that only files reports files one on this topic now. Gives the report. */
function files({ store, time, topic }: ReturnType<typeof setup>, provider = "program", on = topic) {
  time.t++;
  const r = store.report(store.seen({ provider, session: `Backup@${on}`, topic: on, name: "Backup" }).id, { text: "The disk is full." });
  if (!r.ok) throw Error(r.why);
  time.t++;
  return r.id;
}
const reply = (w: ReturnType<typeof setup>, report: string, words: string) => { const r = w.store.respond(report, { words }); if (!r.ok) throw Error(r.why); w.time.t++; return r.delivery; };

for (const how of ["awake", "asleep", "closed"]) test(`a reply on a program's report, and other words to its topic, go to the topic's agent, which is ${how}, though the program was heard of last`, async () => {
  const w = setup(), { corgi, agents, store, topic, join, time, transcript } = w, a = join("a");
  transcript("a", says("done"));
  corgi.panes = how === "closed" ? [] : [pane(1, "a", { asleep: how === "asleep" })];
  const ids = [reply(w, files(w), "Clean it up."), store.send({ topic, text: "And tell me." })];
  await agents.deliver();
  await time.pass(3000);
  corgi.panes = [pane(1, "a")];
  await time.pass(30_000);
  expect(corgi.of("message").map(c => [c.args[1], ["Clean it up.", "And tell me."].filter(x => c.stdin!.includes(x))])).toEqual([[a, ["Clean it up."]], [a, ["And tell me."]]]);
  expect(ids.map(id => store.delivery(id)!.state)).toEqual(["sent", "sent"]);
  expect(corgi.of("tab new").map(c => /'--resume' '([^']+)'/.exec(c.args.at(-1)!)?.[1])).toEqual(how === "closed" ? ["a"] : []);
});

test("on a topic that has only a program, a reply on its report and other words end with the reason that no agent has worked there, and no session is opened", async () => {
  const w = setup(), { corgi, agents, store, topic, time } = w, ids = [store.send({ topic, text: "Anybody?" }), reply(w, files(w), "Clean it up.")];
  await agents.deliver();
  await time.pass(60_000);
  expect(ids.map(id => { const { state, why } = store.delivery(id)!; return [state, why]; })).toEqual(Array(2).fill(["failed", expect.stringContaining("no agent has worked on this topic")]));
  expect(corgi.calls.filter(c => c.args[0] !== "list")).toEqual([]);
});

test("a reply on a web chat's report opens nothing and fails, and its topic is not said to be archived", async () => {
  const w = setup(), { corgi, agents, store } = w, id = reply(w, files(w, "web"), "Go on.");
  await agents.deliver();
  expect(store.delivery(id)!.state).toBe("failed");
  expect(corgi.of("tab")).toEqual([]);
  expect(store.delivery(id)!.why).not.toContain("archived");
});

// ---- an archived topic ----

const resumed = (c: FakeCorgi) => c.of("tab new").map(c => /'--resume' '([^']+)'/.exec(c.args.at(-1)!)?.[1]);
test("words for an agent whose topic was archived don't pick its session up: they fail, or go to whoever is on the topic now; with its tab still there, or brought back, it gets them itself", async () => {
  const { corgi, agents, store, topic, join, time, sent, transcript } = setup();
  const a = join("a"), words = async (text: string) => { time.t++; const id = store.send({ topic, agent: a, text }); await agents.deliver(); return store.delivery(id)!; };
  for (const s of ["a", "b"]) transcript(s, says("done"));
  corgi.panes = [pane(1, "a")];
  store.setTopic(topic, "you", { closed: true });
  store.retire(topic);
  expect(await words("its tab is there")).toMatchObject({ state: "sent", agent: a });
  corgi.panes = [];
  expect(await words("nobody is there")).toMatchObject({ state: "failed" });
  time.t++; join("b");
  corgi.panes = [pane(2, "b")];
  expect(await words("another is there")).toMatchObject({ state: "sent", agent: "claude:b" });
  expect([sent().map(s => s[0]), resumed(corgi)]).toEqual([[a, "claude:b"], []]);
  // The other one was never archived, so it is picked up as any agent is.
  corgi.panes = [];
  expect(await words("the other one's tab is closed")).toMatchObject({ state: "waiting" });
  expect(resumed(corgi)).toEqual(["b"]);
  corgi.panes = [pane(3, "b")];
  await time.pass(20_000);
  corgi.panes = [];
  store.recall([a]);
  expect(await words("it was brought back")).toMatchObject({ state: "waiting" });
  expect(resumed(corgi)).toEqual(["b", "a"]);
});

test("words for the old agent of an archived topic wait for the new one that is starting there, and reach it", async () => {
  const { corgi, agents, store, topic, join, time, sent, transcript, dir } = setup(), a = join("a");
  transcript("a", says("done"));
  store.retire(topic);
  corgi.answer = args => { if (args[0] !== "tab") return undefined; rmSync(/'launch' '([^']+)'/.exec(args.at(-1)!)![1]!); return ok(); };
  expect(agents.starting(topic)).toBe(false);
  expect(await agents.start({ topic, prompt: "go", folder: dir, runner: "Deep" })).toMatchObject({ ok: true });
  expect(agents.starting(topic)).toBe(true);
  const ids = [store.send({ topic, agent: a, text: "1" }), (time.t++, store.send({ topic, text: "2" }))];
  await agents.deliver();
  await time.pass(5000);
  expect([ids.map(id => store.delivery(id)!.state), sent()]).toEqual([["waiting", "waiting"], []]);
  join("new");
  corgi.panes = [pane(8, "new")];
  await time.pass(60_000);
  expect([sent(), corgi.of("tab new").length]).toEqual([[["claude:new", "1"], ["claude:new", "2"]], 1]);
});

// ---- starting ----

test("a start writes the message to a private file and hands the tab its name", async () => {
  const { corgi, agents, topic, dir } = setup();
  let l: Launch | null = null, mode = 0;
  corgi.answer = args => {
    if (args[0] !== "tab") return undefined;
    const file = /'launch' '([^']+)'/.exec(args.at(-1)!)![1]!;
    mode = statSync(file).mode & 0o777;
    l = JSON.parse(readFileSync(file, "utf8"));
    rmSync(file);
    return ok();
  };
  expect(await agents.start({ topic, prompt: "-go", folder: dir, runner: "Deep", pictures: ["/p.png"] })).toMatchObject({ ok: true });
  expect(l!).toMatchObject({ topic, provider: "claude", args: ["--model", "claude-opus-5-6", "--effort", "high"], prompt: "-go\n\nPictures from the user:\n/p.png" });
  expect(mode).toBe(0o600);
});

test("a tab that never comes up is said so, and can't start anything later", async () => {
  const { agents, topic, dir, time } = setup();
  const r = agents.start({ topic, prompt: "go", folder: dir, runner: "Deep" });
  await time.pass(20_000);
  expect(await r).toMatchObject({ ok: false, why: expect.stringContaining("never came up") });
  expect(readdirSync(join(dir, "state/launch"))).toEqual([]);
  expect((await agents.start({ topic, prompt: "go", folder: dir, runner: "None" })).ok).toBe(false);
});

test("fetch launch hands over any message intact, and notes the topic, its program and what it is to do", async () => {
  const { dir } = setup();
  const db = join(dir, "f.db"), store = new Store(db), topic = store.makeTopic({ title: "Lake" }).id, bin = join(dir, "bin");
  const link = join(dir, "link");
  symlinkSync(dir, link);
  mkdirSync(bin);
  writeFileSync(join(bin, "corgi"), `#!/bin/sh\nprintf '%s\\0' "$FETCH_TOPIC" "$@" > "${dir}/out"\n`);
  chmodSync(join(bin, "corgi"), 0o755);
  const env = { HOME: dir, PATH: `${bin}:${process.env.PATH}`, CORGI_PANE: "7" };
  const prompts = ["--help 'me' \"now\"\n$(date) `x` \\ é", "x".repeat(100_000) + "\n'end'"];
  for (const [i, prompt] of prompts.entries()) {
    const file = join(dir, "l.json");
    writeFileSync(file, JSON.stringify({ db, topic, provider: "claude", args: ["--model", "m"], prompt, folder: link, line: "line" } satisfies Launch));
    const p = Bun.spawn(["bun", "-e", `const { launch } = await import(${JSON.stringify(resolve(import.meta.dir, "../launch.ts"))}); launch(${JSON.stringify(file)}, process.env)`], { env, cwd: link, stderr: "pipe" });
    expect([await p.exited, await new Response(p.stderr).text()]).toEqual([0, ""]);
    expect(readFileSync(join(dir, "out"), "utf8").split("\0").slice(0, -1)).toEqual([topic, "agent", "claude", "--model", "m", ...(i ? [] : ["--"]), prompt]);
    expect(existsSync(file)).toBe(false);
    // The agent has taken the program's place, so its number is the agent's. The folder is the one without links, which Claude Code asks about.
    const [note, ...more] = store.launches();
    expect([more, note!.pane, note!.pid]).toEqual([[], 7, p.pid]);
    expect(JSON.parse(note!.what)).toMatchObject({ topic, provider: "claude", args: ["--model", "m"], prompt, folder: realpathSync(dir), line: "line" });
  }
  expect(store.seen({ provider: "claude", session: "new", pane: 7 }).topic).toBe(topic);
  store.close();
});

// ---- new agents that have not shown up ----

/** A number no program has any more. */
const ended = Bun.spawnSync(["true"]).pid;
/** Claude Code's question about a folder, as a tab shows it. */
const asking = (path: string, marked: "yes" | "no" | "none" = "no") => `\n Trust this folder?\n\n ${path}\n\n Files here can run code without asking. Learn more\n\n ${marked === "no" ? "❯" : " "} No, exit\n ${marked === "yes" ? "❯" : " "} Yes, I trust this folder\n\n enter to confirm · esc to cancel\n`;
const SESSION = "\n✻ Welcome back!\n\n────────\n❯ \n────────\n  ? for shortcuts\n";
/** With tabs that take up what they are to start, in panes from 7 on, and then show what `screens` says of them. */
function starting() {
  const s = setup(), { corgi, store } = s, screens: Record<number, string> = {}, files: Launch[] = [];
  let next = 7;
  corgi.answer = args => {
    const [, what, at] = args, id = Number(at);
    if (args[0] === "tab") {
      const file = /'launch' '([^']+)'/.exec(args.at(-1)!)![1]!, l = JSON.parse(readFileSync(file, "utf8")) as Launch;
      rmSync(file);
      files.push(l);
      store.launched(next, l.topic, l.part, { pid: process.pid, what: JSON.stringify(l) });
      corgi.panes.push(pane(next, ""));
      screens[next++] ??= asking(l.folder);
      return ok();
    }
    if (args[0] !== "pane") return undefined;
    if (!corgi.panes.some(p => p.id === id)) return bad("NoPane");
    if (what === "read") return ok(JSON.stringify({ ok: true, result: { text: screens[id] ?? "" } }));
    if (what === "close") corgi.panes = corgi.panes.filter(p => p.id !== id);
    return ok();
  };
  const begin = async (more: object = {}) => { expect(await s.agents.start({ topic: s.topic, prompt: "Count the boats.", folder: s.dir, runner: "Deep", ...more })).toMatchObject({ ok: true }); };
  /** The keys that went to tabs, in order. */
  const keys = () => corgi.of("pane keys").map(c => c.args.slice(2).join(" "));
  /** Does something that waits on the clock, five simulated minutes at most. */
  const over = async <T>(work: Promise<T>): Promise<T> => { let done = false; void work.finally(() => { done = true; }); for (let i = 0; i < 300 && !done; i++) await s.time.pass(1000); if (!done) throw Error("not over after five minutes"); return work; };
  /** An agent comes up in a pane, and Corgi's feed tells of it. */
  const up = (id: number, session: string) => { Object.assign(corgi.panes.find(p => p.id === id)!, { session, title: session }); screens[id] = SESSION; corgi.show(); };
  return { ...s, screens, files, begin, keys, over, up };
}

for (const [first, wants] of [["no", ["7 down", "7 enter"]], ["yes", ["7 enter"]]] as const) test(`a yes is given in the tab: with the ${first} marked at first by ${wants.join(", then ")}`, async () => {
  const s = starting(), answer = s.corgi.answer;
  await s.begin();
  s.screens[7] = asking(s.dir, first);
  s.corgi.answer = args => { if (args[1] === "keys") s.screens[7] = args[3] === "down" ? asking(s.dir, "yes") : SESSION; return answer(args); };
  expect(await s.over(s.agents.trust(7, s.dir, true))).toEqual({ ok: true });
  expect(s.keys()).toEqual([...wants]);
});

test("whatever a tab shows from one look to the next, Enter goes to it only right after a look that saw the yes to exactly that folder marked; without one a reason comes back", async () => {
  const s = starting(), answer = s.corgi.answer, { dir } = s;
  await s.begin();
  const shows: Record<string, string | null> = { yes: asking(dir, "yes"), no: asking(dir), unmarked: asking(dir, "none"), "above, yes": asking(resolve(dir, ".."), "yes"), "elsewhere, yes": asking("/srv/pier", "yes"), "other question": "\n Delete this folder?\n\n " + dir + "\n\n   No\n ❯ Yes\n\n enter to confirm\n", session: SESSION, "can't be read": null };
  const names = Object.keys(shows), wrong: unknown[] = [];
  let entered = 0;
  for (const a of names) for (const b of names) for (const c of names) {
    const looks = [a, b, c], did: string[] = [];
    let n = 0;
    s.corgi.answer = args => {
      if (args[1] === "keys") { did.push(args.slice(3).join(" ")); return ok(); }
      if (args[1] !== "read") return answer(args);
      const now = looks[Math.min(n++, 2)]!;
      did.push(`saw ${now}`);
      return shows[now] === null ? bad("NoPane") : ok(JSON.stringify({ ok: true, result: { text: shows[now] } }));
    };
    const r = await s.over(s.agents.trust(7, dir, true)), enters = did.flatMap((d, i) => (d === "enter" ? [did[i - 1]] : []));
    entered += enters.length;
    if (enters.some(before => before !== "saw yes") || (r.ok ? !enters.length : !r.why)) wrong.push({ looks, did, r });
  }
  expect(wrong).toEqual([]);
  expect(entered).toBeGreaterThan(0);
}, 20_000);

test("a mark that never moves gets no Enter, and the keys come to an end with a reason", async () => {
  const s = starting();
  await s.begin();
  expect(await s.over(s.agents.trust(7, s.dir, true))).toEqual({ ok: false, why: expect.stringMatching(/\w+ \w+/) });
  expect(s.keys()).not.toContain("7 enter");
  expect(s.keys().length).toBeLessThan(30);
});

for (const [what, change] of [
  ["whose program ended, though the question still stands there", s => s.store.launched(7, s.topic, undefined, { pid: ended, what: JSON.stringify(s.files[0]) })],
  ["that was closed", s => { s.corgi.panes = []; }],
  ["whose number a session has now that Fetch didn't start", s => { s.store.unlaunch(7); s.corgi.panes = [pane(7, "other")]; }],
  ["that asks about another folder now", s => { s.screens[7] = asking("/srv/pier", "yes"); }],
] as [string, (s: ReturnType<typeof starting>) => void][]) test(`no key at all goes to a tab ${what}`, async () => {
  const s = starting();
  await s.begin();
  s.screens[7] = asking(s.dir, "yes");
  change(s);
  expect(await s.over(s.agents.trust(7, s.dir, true))).toEqual({ ok: false, why: expect.stringMatching(/\w+ \w+/) });
  expect(s.keys()).toEqual([]);
});

test("a no closes the tab and presses nothing, and leaves a tab alone in which another program runs by now", async () => {
  for (const runs of [true, false]) {
    const s = starting();
    await s.begin();
    if (!runs) s.store.launched(7, s.topic, undefined, { pid: ended, what: JSON.stringify(s.files[0]) });
    const r = await s.over(s.agents.trust(7, s.dir, false));
    expect([s.corgi.of("pane close").map(c => c.args), s.keys()]).toEqual([runs ? [["pane", "close", "7"]] : [], []]);
    if (runs) expect([r, s.agents.starting(s.topic), s.store.launches()]).toEqual([{ ok: true }, false, []]);
  }
});

test("arrivals tells of each tab without its agent what holds it up, and of none whose session is there: that one is soon seen though the feed showed no change", async () => {
  const s = starting(), { store, corgi, agents } = s, topics = Array.from({ length: 5 }, (_, i) => store.makeTopic({ title: `Boat ${i}` }).id), sub = join(s.dir, "north");
  mkdirSync(sub);
  for (const [i, topic] of topics.entries()) await s.begin({ topic, line: `line ${i}`, ...(i === 0 && { folder: sub }) });
  s.screens[7] = asking(s.dir);
  s.screens[8] = "\nInstalling the update\n\n  40 of 90 files\n";
  store.launched(9, topics[2]!, undefined, { pid: ended, what: JSON.stringify(s.files[2]) });
  corgi.panes = corgi.panes.filter(p => p.id !== 10);
  corgi.show();
  await s.time.pass(3000);
  corgi.panes.find(p => p.id === 11)!.session = "new";
  const r = await agents.arrivals();
  if (!r.ok) throw Error(r.why);
  expect(r.all.map(a => [a.pane, a.topic, a.state, a.asks, a.line])).toEqual([[7, topics[0]!, "asks", s.dir, "line 0"], [8, topics[1]!, "coming", "", "line 1"], [9, topics[2]!, "gone", "", "line 2"], [10, topics[3]!, "gone", "", "line 3"]]);
  expect(r.all[1]!.shows).toMatch(/Installing the update\n+.*40 of 90 files/);
  await s.time.pass(5000);
  expect(store.agent("claude:new")?.topic).toBe(topics[4]!);
});

test("with nobody on the way arrivals asks Corgi nothing, and with Corgi away it says so and calls nobody gone", async () => {
  const s = starting();
  expect([await s.agents.arrivals(), s.corgi.calls]).toEqual([{ ok: true, all: [] }, []]);
  await s.begin();
  s.corgi.answer = () => ({ code: 2, out: "", err: '{"ok":false,"err":"connect ENOENT /x.sock"}' });
  expect(await s.agents.arrivals()).toEqual({ ok: false, why: expect.stringContaining("Corgi is not running") });
  expect(s.store.launches()).toHaveLength(1);
});

test("a tab that waits for hours is still on its way, and the agent that comes up in it at last is on its topic, with its part if it had one", async () => {
  const s = starting(), { agents, store, topic, time } = s;
  await s.begin();
  await s.begin({ part: { subject: "the birds", began: "line" } });
  for (let i = 0; i < 30; i++) { await time.pass(6 * 60_000); expect(agents.starting(topic)).toBe(true); }
  s.up(7, "first"); s.up(8, "second");
  await time.pass(5000);
  expect(["claude:first", "claude:second"].map(id => { const a = store.agent(id); return [a?.topic, a?.subject, a?.began]; })).toEqual([[topic, "", ""], [topic, "the birds", "line"]]);
  expect(agents.starting(topic)).toBe(false);
});

for (const minutes of [5, 180]) test(`words to a topic whose tab waited ${minutes} minutes for the user reach the agent that comes up in it`, async () => {
  const s = starting(), { agents, store, topic, time } = s;
  await s.begin();
  const id = store.send({ topic, text: "and the ducks" });
  await agents.deliver();
  await time.pass(minutes * 60_000);
  expect(store.delivery(id)).toMatchObject({ state: "waiting" });
  s.up(7, "first");
  await time.pass(2 * 60_000);
  expect(s.sent()).toEqual([["claude:first", "and the ducks"]]);
});

test("words don't wait for good on a tab whose program ended", async () => {
  const s = starting(), { agents, store, topic, time } = s;
  await s.begin();
  store.launched(7, topic, undefined, { pid: ended, what: JSON.stringify(s.files[0]) });
  const id = store.send({ topic, text: "and the ducks" });
  await agents.deliver();
  await time.pass(5 * 60_000);
  expect([store.delivery(id)!.state, agents.starting(topic), s.sent()]).toEqual(["failed", false, []]);
});

test("once the user left a tab to itself, its topic has nobody on the way, also right after the start, so words to it can start a new agent", async () => {
  const s = starting();
  await s.begin();
  s.store.noteLaunch(7, { told: "left" });
  expect(s.agents.starting(s.topic)).toBe(false);
});

for (const [how, pid] of [["is still open", process.pid], ["is another program's by now", ended]] as const) test(`starting again when the old tab ${how}: ${pid === ended ? "it is left alone" : "it is closed"}, and a new one gets the same message, flags, folder and line`, async () => {
  const s = starting();
  await s.begin({ line: "line" });
  const [old] = s.files;
  s.store.launched(7, s.topic, undefined, { pid, what: JSON.stringify(old) });
  expect(await s.over(s.agents.startAgain(7))).toEqual({ ok: true });
  expect(s.corgi.of("pane close").map(c => c.args[2])).toEqual(pid === ended ? [] : ["7"]);
  const { topic, provider, args, prompt, folder, line } = s.files[1]!;
  expect(s.files).toHaveLength(2);
  expect({ topic, provider, args, prompt, folder, line }).toEqual({ topic: s.topic, provider: "claude", args: ["--model", "claude-opus-5-6", "--effort", "high"], prompt: "Count the boats.", folder: s.dir, line: "line" });
  expect(s.corgi.of("tab new").map(c => c.args[c.args.indexOf("--cwd") + 1])).toEqual([s.dir, s.dir]);
  expect([s.store.launches().map(l => l.pane), s.agents.starting(s.topic)]).toEqual([[8], true]);
});

// ---- stopping, going there, last words ----

test("stop puts the pane to sleep, and an agent that already sleeps is left alone", async () => {
  const { corgi, agents } = setup();
  corgi.panes = [pane(1, "a"), pane(2, "b", { asleep: true })];
  expect([await agents.stop("claude:a"), await agents.stop("claude:b")]).toEqual([{ ok: true }, { ok: true }]);
  expect(corgi.of("pane").map(c => c.args)).toEqual([["pane", "hibernate", "1"]]);
});

test("an agent with unread words looks the same to the feed awake and asleep: it is seen asleep soon after a stop, and in time when stopped elsewhere", async () => {
  const { corgi, agents, time } = setup();
  corgi.panes = [pane(1, "a", { status: "ready" }), pane(2, "b", { status: "ready" })];
  const states = () => agents.now().map(l => l.state);
  corgi.show();
  await time.pass(10);
  expect(states()).toEqual(["idle", "idle"]);
  corgi.answer = args => { if (args[1] === "hibernate") corgi.panes[0]!.asleep = true; return undefined; };
  await agents.stop("claude:a");
  await time.pass(3000);
  expect(states()).toEqual(["asleep", "idle"]);
  corgi.panes[1]!.asleep = true;
  await time.pass(65_000);
  expect(states()).toEqual(["asleep", "asleep"]);
});

test("go takes the viewer used last that has a window here, and believes hyprctl's words", async () => {
  const asked: string[] = [];
  let lua = "ok";
  const { corgi, agents } = setup({ env: { HOME: "/nowhere", HYPRLAND_INSTANCE_SIGNATURE: "x" }, parentOf: p => (p === 100 ? 50 : 0),
    hyprctl: async args => { asked.push(args.join(" ")); return args[0] === "clients" ? JSON.stringify([{ address: "0xaa", pid: 50, focusHistoryID: 3 }, { address: "0xbb", pid: 50, focusHistoryID: 1 }]) : args[1]!.startsWith("hl.") ? lua : "Invalid dispatcher"; } });
  corgi.panes = [pane(6, "a")];
  corgi.viewers = [{ id: 1, pid: 100, active: 5 }, { id: 2, pid: 0, active: 9 }, { id: 3, pid: 100, active: 2 }];
  expect(await agents.go("claude:a")).toEqual({ ok: true });
  expect(corgi.of("focus")[0]!.args).toEqual(["focus", "6", "--viewer", "1"]);
  expect(asked.at(-1)).toBe('dispatch hl.dsp.focus({ window = "address:0xbb" })');
  lua = "error: no";
  expect((await agents.go("claude:a")).ok).toBe(false);
  expect((await agents.go("claude:gone")).ok).toBe(false);
});

test("from afar, go takes the Corgi on another computer that was used last and moves no window here; without one it is refused in words", async () => {
  const asked: string[] = [];
  const { corgi, agents } = setup({ env: { HOME: "/nowhere", HYPRLAND_INSTANCE_SIGNATURE: "x" }, parentOf: () => 0,
    hyprctl: async args => { asked.push(args[0]!); return args[0] === "clients" ? JSON.stringify([{ address: "0xaa", pid: 100, focusHistoryID: 1 }]) : "ok"; } });
  corgi.panes = [pane(6, "a")];
  corgi.viewers = [{ id: 1, pid: 100, active: 9 }, { id: 2, pid: 0, active: 3 }, { id: 3, pid: 0, active: 7 }, { id: 4, pid: 0, active: 5 }];
  expect(await agents.go("claude:a", true)).toEqual({ ok: true });
  expect(corgi.of("focus").map(c => c.args)).toEqual([["focus", "6", "--viewer", "3"]]);
  corgi.viewers = [{ id: 1, pid: 100, active: 9 }];
  expect(await agents.go("claude:a", true)).toEqual({ ok: false, why: expect.stringMatching(/\w+ \w+/) });
  expect(corgi.of("focus")).toHaveLength(1);
  expect(asked).not.toContain("dispatch");
});

test("last words come from the end of a large transcript, past long lines and what isn't the agent's own", async () => {
  const { agents, transcript } = setup();
  const file = transcript("a", ...Array.from({ length: 20 }, () => ({ type: "user", x: "y".repeat(100_000) })), says("héllo"), says("sub", { isSidechain: true }),
    { type: "user", x: '"type":"assistant"' + "é".repeat(900_000) }, { type: "assistant", message: { model: "<synthetic>", content: [{ type: "text", text: "API Error" }] } });
  expect(await agents.lastWords("claude:a")).toEqual({ text: "héllo", at: Date.parse("2026-12-22T10:00:00Z") });
  appendFileSync(file, JSON.stringify(says("newer")) + "\n" + '{"type":"assistant","mess');
  expect((await agents.lastWords("claude:a"))!.text).toBe("newer");
  expect(await agents.lastWords("claude:none")).toBeNull();
});

test("last words say that they ended the turn only when they did, and not when a turn after them was cut off", async () => {
  const { agents, transcript } = setup(), said = (text: string, stop_reason: string | null) => ({ type: "assistant", timestamp: "2026-12-22T10:00:00Z", message: { model: "claude-test", stop_reason, content: [{ type: "text", text }] } });
  const tool = { type: "assistant", timestamp: "2026-12-22T10:05:00Z", message: { model: "claude-test", stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "Bash", input: {} }] } }, user = (text: string) => ({ type: "user", timestamp: "2026-12-22T10:05:00Z", message: { role: "user", content: [{ type: "text", text }] } });
  const cases: Record<string, object[]> = {
    ended: [said("I will read it next.", "end_turn")], "cut off in its words": [said("I will", null)], "said before a tool": [said("I will read it.", "tool_use"), tool],
    "a later turn cut off before any words": [said("I will read it next.", "end_turn"), user("Do the north first."), tool, user("[Request interrupted by user for tool use]")],
  };
  const got: Record<string, boolean> = {};
  for (const [i, [what, lines]] of Object.entries(cases).entries()) { transcript(`s${i}`, ...lines); got[what] = !!(await agents.lastWords(`claude:s${i}`))?.ended; }
  expect(got).toEqual({ ended: true, "cut off in its words": false, "said before a tool": false, "a later turn cut off before any words": false });
});

// ---- closing tabs ----

/** The panes that were closed, in order. */
const closed = (c: FakeCorgi) => c.of("pane close").map(x => Number(x.args[2]));
const only = (agent: string) => ({ agents: [agent], shells: [] });

test("a session at rest or asleep has its pane closed; one that is seen, does anything or can't be told keeps it, with a reason", async () => {
  const kept: Record<string, (c: FakeCorgi, p: Pane) => unknown> = {
    "a viewer that doesn't say where it is": c => c.viewers.push({ id: 2, pid: 0, active: 1 }),
    "the user has it open": c => c.viewers.push({ id: 2, pid: 0, active: 1, pane: 1 }),
    "the user has it open, asleep": (c, p) => { p.asleep = true; c.viewers.push({ id: 2, pid: 0, active: 1, pane: 1 }); },
    "it works": (_, p) => { p.state = "working"; },
    "it is blocked": (_, p) => { p.state = "blocked"; },
    "a subagent runs": (_, p) => { p.doing = { subagents: { running: 1, blocked: 0 } }; },
    "a subagent is blocked": (_, p) => { p.doing = { subagents: { running: 0, blocked: 1 } }; },
    "a tool is active": (_, p) => { p.doing = { tool_active: true }; },
    "it is compacting": (_, p) => { p.doing = { compacting: true }; },
    "it waits for a retry": (_, p) => { p.doing = { retry_at: 1_800_000_000_000 }; },
    "something runs in the background": (c, p) => { p.doing = { conversation: 12 }; c.background = [{ id: 12, background_tasks: { items: [{ label: "bake" }] } }]; },
    "it is starting": (_, p) => { p.state = "initializing"; },
    "its state is unknown": (_, p) => { p.state = "unknown"; },
    "it says no state": (_, p) => { p.doing = { state: undefined }; },
  };
  const go: typeof kept = { "at rest": () => {}, "asleep": (_, p) => { p.asleep = true; }, "nothing under way": (c, p) => { p.doing = { conversation: 12, subagents: { running: 0, blocked: 0 }, tool_active: false, compacting: false, retry_at: 0 }; c.background = [{ id: 12, background_tasks: { items: [] } }, { id: 13, background_tasks: { items: [{ label: "another's" }] } }]; } };
  for (const [stays, cases] of [[true, kept], [false, go]] as const) for (const [what, make] of Object.entries(cases)) {
    const { corgi, agents, join } = setup(), a = join("a");
    corgi.panes = [pane(1, "a")];
    make(corgi, corgi.panes[0]!);
    const seen = await agents.tabs(), r = await agents.shut(only(a));
    if (!seen.ok) throw Error(seen.why);
    expect([what, seen.agents.map(x => [x.id, !!x.why]), closed(corgi), r.gone, r.stay.map(x => [x.agent, !!x.why])]).toEqual([what, [[a, stays]], stays ? [] : [1], stays ? 0 : 1, stays ? [[a, true]] : []]);
  }
});

test("a pane beside the one in use is on the user's screen too, and stays", async () => {
  const { corgi, agents, join } = setup(), a = join("a");
  // One tab, split; a viewer names only the pane that has the keyboard.
  corgi.panes = [pane(1, "a", { tab: 7 }), pane(2, "", { provider: "", tab: 7 })];
  corgi.viewers = [{ id: 1, pid: 100, active: 5, pane: 2 }];
  const r = await agents.shut(only(a));
  expect([closed(corgi), r.stay.map(x => x.agent)]).toEqual([[], [a]]);
});

test("a session that is open in two panes is not said to be gone while one of them stays", async () => {
  const { corgi, agents, join } = setup(), a = join("a");
  corgi.panes = [pane(1, "a"), pane(2, "a", { asleep: true })];
  corgi.answer = args => { if (args[1] === "close") corgi.panes = corgi.panes.filter(p => p.id !== Number(args[2])); return undefined; };
  const r = await agents.shut(only(a));
  expect(corgi.panes.length === 0 || r.stay.some(x => x.agent === a)).toBe(true);
});

test("an agent the feed shows waiting for the user keeps its pane, also when the list calls it idle", async () => {
  const { corgi, agents, time } = setup();
  corgi.panes = [pane(1, "a", { status: "needs_input" })];
  corgi.show();
  await time.pass(10);
  expect((await agents.shut(only("claude:a"))).stay).toHaveLength(1);
  expect(closed(corgi)).toEqual([]);
});

test("an agent that began something since the look, or while others were being closed, keeps its pane", async () => {
  const { corgi, agents, join } = setup(), a = join("a"), b = join("b"), c = join("c");
  corgi.panes = [pane(1, "a"), pane(2, "b"), pane(3, "c")];
  expect(await agents.tabs()).toMatchObject({ ok: true, agents: [{ why: "" }, { why: "" }, { why: "" }] });
  corgi.panes[0]!.state = "working";
  // Closing the second takes five seconds, and the third begins meanwhile.
  corgi.answer = args => { if (args[1] === "close") { corgi.panes[2]!.state = "working"; setSystemTime(new Date(Date.now() + 5000)); } return undefined; };
  try {
    const r = await agents.shut({ agents: [a, b, c], shells: [] });
    expect([closed(corgi), r.gone, r.stay.map(x => x.agent)]).toEqual([[2], 1, [a, c]]);
  } finally { setSystemTime(); }
});

test("what Corgi can't tell or refuses is not closed, and that is said; an agent without a pane has none to close", async () => {
  const { corgi, agents, join } = setup(), a = join("a"), gone = join("gone");
  corgi.panes = [pane(1, "a"), pane(5, "", { provider: "", asleep: true })];
  expect(await agents.shut(only(gone))).toEqual({ gone: 0, stay: [] });
  corgi.answer = args => (args[1] === "close" ? bad("Nope") : undefined);
  expect(await agents.shut({ agents: [a], shells: [5] })).toMatchObject({ gone: 0, stay: [{ agent: a, why: expect.stringContaining("Nope") }, { why: expect.stringContaining("Nope") }] });
  corgi.calls = [];
  for (const answer of [bad("connect ENOENT /x.sock"), ok("no json"), { code: null, out: "", err: "" }]) {
    corgi.answer = args => (args[0] === "list" ? answer : undefined);
    expect((await agents.tabs()).ok).toBe(false);
    const r = await agents.shut({ agents: [a], shells: [5] });
    expect([r.gone, r.stay.map(x => [x.agent, !!x.why])]).toEqual([0, [[a, true], [undefined, true]]]);
  }
  expect(closed(corgi)).toEqual([]);
});

test("Fetch's own pane and its own model sessions are neither offered nor closed, by whatever name they are asked for", async () => {
  const { corgi, agents, dir, join: joined } = setup({ ownPane: 9 }), own = joined("own"), model = joined("model");
  corgi.panes = [pane(9, "own"), pane(5, "model", { cwd: join(dir, "state", "assistant") })];
  expect(await agents.tabs()).toEqual({ ok: true, agents: [], shells: [] });
  await agents.shut({ agents: [own, model], shells: [9, 5] });
  // As a shell that waits.
  corgi.panes = [pane(9, "", { provider: "", asleep: true })];
  expect(await agents.tabs()).toEqual({ ok: true, agents: [], shells: [] });
  await agents.shut({ agents: [], shells: [9] });
  expect(closed(corgi)).toEqual([]);
});

test("a shell is closed only from a tab where every pane is a shell at rest and nobody looks; no other pane is, though it is asked for as one", async () => {
  const { corgi, agents } = setup(), shell = (id: number, tab: number, over: Partial<Pane> = {}) => pane(id, "", { provider: "", asleep: true, tab, cwd: `/w/${id}`, ...over }), awake = { exited: false, dormant: false, pid: 2 ** 30 }; // no process has this number
  corgi.panes = [shell(1, 1), shell(2, 1), pane(3, "a", { tab: 3 }), shell(4, 4), pane(5, "b", { tab: 4 }), shell(6, 6), shell(7, 6), shell(8, 8, { also: { command: "vim" } }), shell(9, 9), shell(10, 9, { also: { command: "make" } }), shell(11, 11, { also: awake })];
  corgi.viewers = [{ id: 1, pid: 100, active: 5, pane: 7 }];
  const seen = await agents.tabs();
  expect(seen.ok && seen.shells.map(s => s.pane)).toEqual([1, 2]);
  const r = await agents.shut({ agents: [], shells: [3, 4, 5, 6, 7, 8, 9, 10, 11, 99, 1, 2] });
  expect([closed(corgi), r.gone, r.stay.length]).toEqual([[1, 2], 2, 10]);
});

test("a shell with a program under it is not at rest, though nothing is in front; one whose programs can't be told is not either", () => {
  const list = (pid?: number) => ({ panes: [{ id: 1, tab: 1, workspace: 1, cwd: "/w", dormant: false, exited: false, command: "", pid, agent: null }], workspaces: [], viewers: [], background: new Map<number, string>() }), idle = (pid?: number) => idleShells(list(pid), () => false).length;
  // Real processes: this one has a child, and the child has none.
  const child = Bun.spawn(["cat"], { stdin: "pipe", stdout: "ignore" });
  try { expect([idle(child.pid), idle(process.pid), idle(), idle(2 ** 30)]).toEqual([1, 0, 0, 0]); } finally { child.kill(); }
});

// ---- restarting ----

/** What Corgi was told to do, without what was only read. */
const told = (c: FakeCorgi) => c.calls.map(x => x.args.join(" ")).filter(x => x !== "list --json");
const ANEW = (pane: number) => [`pane hibernate ${pane}`, `pane wake ${pane}`];

test("a restart is sleep and then waking of the pane the session is in now, also when the user has it open", async () => {
  const { corgi, agents, time } = setup();
  corgi.panes = [pane(1, "a"), pane(2, "b")];
  corgi.show();
  await time.pass(10);
  // The panes changed hands since they were seen.
  corgi.panes = [pane(1, "b"), pane(7, "a")];
  corgi.viewers = [{ id: 1, pid: 100, active: 5, pane: 7 }, { id: 2, pid: 0, active: 1 }];
  expect(await agents.restart("claude:a", false)).toEqual({ ok: true, waits: "" });
  expect(told(corgi)).toEqual(ANEW(7));
});

test("nothing is done to an agent that is not at rest, and what is waited for is said; with `now` it is restarted all the same", async () => {
  const holds: Record<string, (c: FakeCorgi, p: Pane) => unknown> = {
    "it works": (_, p) => { p.state = "working"; },
    "it is blocked": (_, p) => { p.state = "blocked"; },
    "only the feed shows it waiting for the user": (_, p) => { p.status = "needs_input"; },
    "it is compacting": (_, p) => { p.doing = { compacting: true }; },
    "a tool is active": (_, p) => { p.doing = { tool_active: true }; },
    "a subagent runs": (_, p) => { p.doing = { subagents: { running: 1, blocked: 0 } }; },
    "a subagent is blocked": (_, p) => { p.doing = { subagents: { running: 0, blocked: 1 } }; },
    "something runs in the background": (c, p) => { p.doing = { conversation: 12 }; c.background = [{ id: 12, background_tasks: { items: [{ label: "bake" }] } }]; },
    "it is starting": (_, p) => { p.state = "initializing"; },
    "its state is unknown": (_, p) => { p.state = "unknown"; },
    "it says no state": (_, p) => { p.doing = { state: undefined }; },
    "its pane is being restored": (_, p) => { p.also = { restoring: "claude" }; },
  };
  for (const [what, make] of Object.entries(holds)) {
    const { corgi, agents, join, time } = setup(), a = join("a");
    corgi.panes = [pane(1, "a")];
    make(corgi, corgi.panes[0]!);
    corgi.show();
    await time.pass(10);
    const r = await agents.restart(a, false);
    expect([what, r.ok && !!r.waits, told(corgi)]).toEqual([what, true, []]);
    expect([what, await agents.restart(a, true), told(corgi)]).toEqual([what, { ok: true, waits: "" }, ANEW(1)]);
  }
});

test("words on their way to an agent, or just given to it, are not lost by a restart: it waits a few seconds", async () => {
  const { corgi, agents, store, topic, join, time } = setup(), a = join("a"), b = join("b");
  corgi.panes = [pane(1, "a"), pane(2, "b")];
  let taken!: () => void;
  const taking = new Promise<void>(r => { taken = r; });
  corgi.answer = async args => { if (args[0] === "message") await taking; return undefined; };
  store.send({ topic, agent: a, text: "go on" });
  const sent = agents.deliver();
  while (!corgi.of("message").length) await Bun.sleep(1);
  const waits = async (id: string) => { const r = await agents.restart(id, false); return r.ok && !!r.waits; };
  expect(await waits(a)).toBe(true);
  taken();
  await sent;
  expect(await waits(a)).toBe(true);
  expect(corgi.of("pane")).toEqual([]);
  // Another agent's words hold nothing.
  expect(await waits(b)).toBe(false);
  await time.pass(60_000);
  expect(await waits(a)).toBe(false);
  expect(corgi.of("pane").map(c => c.args.join(" "))).toEqual([...ANEW(2), ...ANEW(1)]);
});

test("one that sleeps is only woken; one whose session is gone, or a Corgi that doesn't answer, is said and nothing is touched", async () => {
  for (const now of [false, true]) {
    const { corgi, agents, join } = setup(), a = join("a"), gone = join("gone");
    corgi.panes = [pane(1, "a", { asleep: true }), pane(2, "b")];
    expect(await agents.restart(a, now)).toEqual({ ok: true, waits: "" });
    expect(told(corgi)).toEqual(["pane wake 1"]);
    corgi.calls = [];
    expect(await agents.restart(gone, now)).toEqual({ ok: false, why: expect.stringContaining("ended") });
    corgi.answer = () => bad("connect ENOENT /x.sock");
    expect(await agents.restart(a, now)).toEqual({ ok: false, why: expect.stringContaining("not running") });
    expect(told(corgi)).toEqual([]);
  }
});

test("a program that could not be ended is not woken; one that ended and did not start again is said to have kept its session", async () => {
  for (const answer of [bad("Nope"), { code: null, out: "", err: "" }]) {
    const { corgi, agents, join } = setup(), a = join("a");
    corgi.panes = [pane(1, "a")];
    corgi.answer = args => (args[1] === "hibernate" ? answer : undefined);
    expect(await agents.restart(a, false)).toEqual({ ok: false, why: expect.stringMatching(/./) });
    expect(told(corgi)).toEqual(["pane hibernate 1"]);
    corgi.calls = [];
    corgi.answer = args => (args[1] === "wake" ? bad("Nope") : undefined);
    expect(await agents.restart(a, false)).toEqual({ ok: false, why: expect.stringMatching(/Nope.*session is kept/s) });
    expect(told(corgi)).toEqual(ANEW(1));
  }
});

// ---- news from Fetch itself ----

test("how an agent stands is read anew: free, with something of its own in the background, busy or gone, and unknown while Corgi doesn't answer", async () => {
  const bake = (c: FakeCorgi, p: Pane) => { p.doing = { conversation: 12 }; c.background = [{ id: 12, background_tasks: { items: [{ label: "bake" }] } }]; };
  const cases: [string, "free" | "own" | "busy" | "gone", (c: FakeCorgi, p: Pane) => unknown][] = [
    ["at rest", "free", () => {}], ["asleep", "free", (_, p) => { p.asleep = true; }], ["something runs in the background", "own", bake],
    ["it works", "busy", (_, p) => { p.state = "working"; }], ["it works beside it", "busy", (c, p) => { bake(c, p); p.state = "working"; }], ["it stopped for the user", "busy", (_, p) => { p.state = "blocked"; }],
    ["a subagent runs", "busy", (_, p) => { p.doing = { subagents: { running: 1, blocked: 0 } }; }], ["its tab is closed", "gone", c => { c.panes = []; }],
  ];
  for (const [what, how, make] of cases) {
    const { corgi, agents, join } = setup(), a = join("a");
    corgi.panes = [pane(1, "a")];
    make(corgi, corgi.panes[0]!);
    expect([what, await agents.stands(a)]).toEqual([what, { ok: true, how }]);
    corgi.answer = () => bad("Nope");
    expect([what, (await agents.stands(a)).ok]).toEqual([what, false]);
  }
});

for (const mate of [false, true]) test(`news for an agent whose tab is closed before it could be told ${mate ? "goes to no other agent on the topic" : "opens no tab"}, and fails`, async () => {
  const { corgi, agents, store, topic, join, time, transcript } = setup(), a = join("a");
  transcript("a", says("done"));
  if (mate) join("b");
  const others = mate ? [pane(2, "b")] : [];
  // It sleeps, and is being woken when the user closes its tab.
  corgi.panes = [pane(1, "a", { asleep: true }), ...others];
  const d = store.send({ topic, agent: a, text: "Your run ended.", auto: true });
  await agents.deliver();
  corgi.panes = others;
  for (let i = 0; i < 15; i++) { await time.pass(60_000); await agents.deliver(); }
  expect([corgi.of("tab new").length, corgi.of("message").map(c => c.args[1]), store.delivery(d)!.state]).toEqual([0, [], "failed"]);
});

// ---- several agents on one topic ----

/** The first agent of the topic and one with a part of it, neither with a tab yet. */
function pair() {
  const w = setup(), first = w.join("a");
  w.time.t++;
  const part = w.store.seen({ provider: "claude", session: "p", topic: w.topic, name: "p", folder: w.dir, subject: "map of the lake", began: "x" }).id;
  w.time.t++;
  return { ...w, first, part };
}

test("words for a part whose tab was closed pick its session up and go to it alone, though the first agent is awake", async () => {
  const { corgi, agents, store, topic, part, time, sent, transcript } = pair();
  transcript("p", says("drawn"));
  corgi.panes = [pane(1, "a")];
  store.send({ topic, agent: part, text: "The map needs a scale." });
  await agents.deliver();
  await time.pass(3000);
  expect(corgi.of("tab new").map(c => c.args.at(-1))).toEqual([expect.stringContaining("'--resume' 'p'")]);
  expect(sent()).toEqual([]);
  corgi.panes.push(pane(2, "p"));
  await time.pass(20_000);
  expect(sent()).toEqual([[part, "The map needs a scale."]]);
});

test("words with no part named wait for the first agent, asleep or closed, while one with a part is awake", async () => {
  for (const asleep of [true, false]) {
    const { corgi, agents, store, topic, first, time, sent, transcript } = pair();
    transcript("a", says("dug"));
    corgi.panes = [pane(2, "p"), ...(asleep ? [pane(1, "a", { asleep: true })] : [])];
    store.send({ topic, text: "one" }); time.t++; store.send({ topic, agent: first, text: "two" });
    await agents.deliver();
    await time.pass(3000);
    expect(sent()).toEqual([]);
    corgi.panes = [pane(2, "p"), pane(1, "a")];
    await time.pass(30_000);
    expect(sent()).toEqual([[first, "one"], [first, "two"]]);
  }
});

test("an agent hears once that its words to another could not be delivered, and nothing is said about that when it can't be told either", async () => {
  for (const there of [true, false]) {
    const { corgi, agents, store, topic, first, part, time, sent } = pair();
    corgi.panes = there ? [pane(1, "a")] : []; // no transcript, so the other can't be picked up
    store.send({ topic, agent: part, sender: first, text: "Which ink?" });
    await agents.deliver();
    await time.pass(15 * 60_000);
    expect(corgi.of("message").map(c => [c.args[1], c.stdin!.includes("Which ink?")])).toEqual(there ? [[first, true]] : []);
    expect(sent().length).toBe(there ? 1 : 0);
    expect(store.waiting()).toEqual([]);
    expect(store.deliveriesTo(first).length + store.deliveriesTo(part).length).toBe(2);
  }
});

test("agents that write to each other on a topic the user closed do not open it again", async () => {
  const { corgi, agents, store, topic, first, part, time } = pair();
  corgi.panes = [pane(1, "a"), pane(2, "p")];
  store.setTopic(topic, "you", { closed: true });
  store.send({ topic, agent: first, sender: part, text: "The map is drawn." });
  await agents.deliver();
  await time.pass(60_000);
  expect(store.topic(topic)!.closed).toBeGreaterThan(0);
});

test("a copy starts where the first one's session began, on its model, with a session of its own and the name of its part", async () => {
  const { corgi, agents, topic, first, dir, transcript } = pair(), other = join(dir, "other"), part = { subject: "the birds", began: "y" }, ids: string[] = [];
  mkdirSync(other);
  transcript("a", says("dug", { effort: "low", message: { model: "claude-of-the-first", content: [{ type: "text", text: "dug" }] } }));
  let l: Launch | null = null;
  corgi.answer = args => {
    if (args[0] !== "tab") return undefined;
    const file = /'launch' '([^']+)'/.exec(args.at(-1)!)![1]!;
    l = JSON.parse(readFileSync(file, "utf8"));
    rmSync(file);
    return ok();
  };
  for (let i = 0; i < 2; i++) {
    expect(await agents.start({ topic, prompt: "go", folder: other, runner: "Deep", part, copy: first })).toMatchObject({ ok: true });
    const { args, ...rest } = l!, after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(rest).toMatchObject({ topic, part, provider: "claude" });
    expect([after("--resume"), after("--model"), after("--effort"), after("--name"), args.includes("--fork-session")]).toEqual(["a", "claude-of-the-first", "low", "the birds", true]);
    ids.push(after("--session-id")!);
  }
  expect(corgi.of("tab new").map(c => c.args[c.args.indexOf("--cwd") + 1])).toEqual([dir, dir]);
  expect(new Set(["a", ...ids]).size).toBe(3);
  for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/);
});
