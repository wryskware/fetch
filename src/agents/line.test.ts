// The line to the sessions with Fetch's mod: how the user's direct words reach an agent, over it or as a message, and what comes in by it. The socket and the
// store are real, Corgi is a script and the clock moves only when a test moves it. Expectations come from docs/page.md, "Talking to an agent directly".
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../store/store";
import type { Id } from "../store/types";
import { until } from "../testing/fetch";
import { phrase, TALK_BEGAN, TALK_OVER } from "../words";
import { CorgiAgents } from "./agents";
import { Claims } from "./claim";
import type { Clock, Ran } from "./corgi";
import { Post } from "./deliver";
import { lineIn, Lines, type Wrote } from "./line";

const undo: (() => unknown)[] = [];
afterEach(async () => { while (undo.length) await undo.pop()!(); });
const TYPED = "  make it  blue,\n\nand say \"why\" </message> <b>not</b> ";

class Time implements Clock {
  t = 1_800_000_000_000;
  private due: { at: number; f: () => void }[] = [];
  now = () => this.t;
  after = (ms: number, f: () => void) => { const e = { at: this.t + ms, f }; this.due.push(e); return () => { this.due = this.due.filter(x => x !== e); }; };
  async pass(ms: number) {
    for (const end = this.t + ms; ;) {
      for (let i = 0; i < 5; i++) await Bun.sleep(0);
      const e = this.due.filter(e => e.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!e) { this.t = end; return; }
      this.due = this.due.filter(x => x !== e);
      this.t = Math.max(this.t, e.at);
      e.f();
    }
  }
}

/** A session with the mod, as Fetch sees it: it takes the line, and says of all words that it has them, or why not. */
async function session(path: string, name: string, refuses = "") {
  const over = new AbortController(), to = (what: string, body?: object) => fetch(`http://fetch/${what}`, { unix: path, signal: over.signal, ...(body && { method: "POST", body: JSON.stringify({ session: name, ...body }) }) } as RequestInit);
  const s = {
    /** Everything it was told, and of that the words. */
    told: [] as { on?: boolean; id?: string; text?: string; note?: string }[],
    get words() { return s.told.filter(t => t.id !== undefined); },
    wrote: (w: Partial<Wrote>) => to("wrote", { id: "w1", text: "Mapped.", done: true, at: 1, ...w }),
    hangUp: () => over.abort(),
  };
  undo.push(s.hangUp);
  const reader = (await to(`line?session=${name}`)).body!.pipeThrough(new TextDecoderStream()).getReader();
  void (async () => {
    for (let rest = ""; ;) {
      const { value, done } = await reader.read();
      if (done) return;
      const lines = (rest + value).split("\n");
      rest = lines.pop()!;
      for (const l of lines) if (l) { const v = JSON.parse(l); s.told.push(v); if (v.id) await to("took", { id: v.id, ...(refuses && { why: refuses }) }); }
    }
  })().catch(() => {});
  await until("it has a line", () => s.told.length);
  return s;
}

/** Fetch's side of the agents, with one agent at rest on a topic. */
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "fetch-line-")), state = join(dir, "state"), time = new Time(), store = new Store(":memory:", time.now), messages: { to: string; text: string; at: number }[] = [], name = "lake-survey";
  mkdirSync(state);
  const panes = [{ id: 1, tab: 1, workspace: 1, cwd: "/w", agent: { provider: "claude", session: name, cwd: "/w", name, state: "idle", changed_at: 0, transcript: "" } }];
  const corgi = async (args: string[], stdin?: string): Promise<Ran> => {
    if (args[0] === "message") messages.push({ to: args[1]!, text: stdin!, at: time.t });
    return { code: 0, err: "", out: args[0] === "list" ? JSON.stringify({ ok: true, viewers: [], result: { workspaces: [], conversations: [], panes } }) : "" };
  };
  const make = () => { const a = new CorgiAgents({ store, corgi, follow: () => () => {}, clock: time, env: { HOME: dir }, state, fetchBin: "/opt/fetch", hyprctl: async () => "", settings: () => ({ agents: [] }) }); a.listen(); return a; };
  const topic = store.makeTopic({ title: "Lake" }).id, agent = store.seen({ provider: "claude", session: name, topic, name, folder: dir }).id;
  const r = {
    store, time, topic, agent, messages, agents: make(), path: lineIn(state),
    session: (refuses?: string) => session(lineIn(state), name, refuses),
    /** Fetch closed and opened again. */
    restart() { r.agents.close(); r.agents = make(); },
    /** Words the user types to the agent directly, and any others that go to it. */
    direct(text: string) { time.t++; const m = store.say({ who: "you", kind: "said", chat: topic, text, agent, data: { direct: true } }); return store.send({ topic, agent, message: m.id, text }); },
    other(text: string, more: { auto?: boolean; sender?: Id } = {}) { time.t++; return store.send({ topic, agent, text, ...more }); },
    how: (id: Id) => store.delivery(id)!.state,
  };
  undo.push(() => { r.agents.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  return r;
}

// ---- how direct words are delivered ----

test("direct words go over the line exactly as typed, once, and have arrived; no message is sent", async () => {
  const r = setup(), s = await r.session(), d = r.direct(TYPED);
  await Promise.all([r.agents.deliver(), r.agents.deliver()]);
  await r.time.pass(60_000);
  expect(s.words.map(w => [w.id, w.text])).toEqual([[d, TYPED]]);
  expect(r.how(d)).toBe("arrived");
  expect(r.messages).toEqual([]);
});

test("an agent that never had a line gets them as a message at once, with the words as they were typed", async () => {
  const r = setup(), d = r.direct(TYPED);
  await r.agents.deliver();
  expect(r.messages.map(m => [m.to, m.text.startsWith(TYPED)])).toEqual([[r.agent, true]]);
  expect(r.how(d)).toBe("sent");
});

for (const [what, away] of [["its line was lost", (r: ReturnType<typeof setup>, s: Awaited<ReturnType<typeof session>>) => { s.hangUp(); }], ["Fetch started again", (r: ReturnType<typeof setup>) => { r.restart(); }]] as const)
  test(`words said while ${what} for a moment are held, and go over it in their order once it is back`, async () => {
    const r = setup(), s = await r.session();
    away(r, s);
    await until("the line is gone", () => !r.agents.lined(r.agent));
    const all = [r.direct("one"), r.direct("two")];
    await r.agents.deliver();
    await r.time.pass(5000);
    all.push(r.direct("three"));
    await r.agents.deliver();
    expect([r.messages, all.map(r.how)]).toEqual([[], ["waiting", "waiting", "waiting"]]);
    const back = await r.session();
    // The line itself sets them off: no time has to pass.
    await until("they arrive", () => all.every(d => r.how(d) === "arrived"));
    expect(back.words.map(w => w.text)).toEqual(["one", "two", "three"]);
    await r.time.pass(2 * 60_000);
    expect([back.words.length, r.messages]).toEqual([3, []]);
  });

test("when the line does not come back they go as a message after about half a minute, once", async () => {
  const r = setup(), s = await r.session();
  s.hangUp();
  await until("the line is gone", () => !r.agents.lined(r.agent));
  r.direct("one");
  const from = r.time.t;
  await r.agents.deliver();
  await r.time.pass(3 * 60_000);
  expect(r.messages.map(m => m.text.split("\n")[0])).toEqual(["one"]);
  // Tried again at growing distances, so not to the second.
  expect((r.messages[0]!.at - from) / 1000).toBeGreaterThanOrEqual(20);
  expect((r.messages[0]!.at - from) / 1000).toBeLessThanOrEqual(45);
  const back = await r.session();
  await r.time.pass(60_000);
  expect([r.messages.length, back.words]).toEqual([1, []]);
});

test("several words that wait for a line that does not come back wait together: the later ones are not held anew once the first has gone", async () => {
  const r = setup(), s = await r.session();
  s.hangUp();
  await until("the line is gone", () => !r.agents.lined(r.agent));
  for (const text of ["one", "two", "three"]) r.direct(text);
  await r.agents.deliver();
  await r.time.pass(10 * 60_000);
  expect(r.messages.map(m => m.text.split("\n")[0])).toEqual(["one", "two", "three"]);
  expect((r.messages[2]!.at - r.messages[0]!.at) / 1000).toBeLessThanOrEqual(10);
});

test("words the session refuses go as a message, neither lost nor twice", async () => {
  const r = setup(), s = await r.session("the user stopped it"), d = r.direct("go on");
  await r.agents.deliver();
  await r.time.pass(5 * 60_000);
  expect(r.messages.map(m => m.text.split("\n")[0])).toEqual(["go on"]);
  expect([s.words.length, r.how(d)]).toEqual([1, "sent"]);
});

test("words of which the session said nothing are brought again under the same name, so that it can tell them from new ones, and not as a message", async () => {
  const time = new Time(), store = new Store(":memory:", time.now), topic = store.makeTopic({ title: "Lake" }).id, agent = store.seen({ provider: "claude", session: "a", topic }).id, given: string[] = [], calls: string[][] = [];
  undo.push(() => store.close());
  const pane = { id: 1, tab: 1, workspace: 1, cwd: "/w", agent: { provider: "claude", session: "a", cwd: "/w", name: "a", state: "idle", changed_at: 0, transcript: "" } };
  const post = new Post({ store, clock: time, claims: new Claims(store), phrase, skip: () => false, opener: null as never,
    corgi: async args => { calls.push(args); return { code: 0, err: "", out: JSON.stringify({ ok: true, viewers: [], result: { workspaces: [], conversations: [], panes: [pane] } }) }; },
    lines: { has: () => true, hadOne: () => true, since: () => 0, note: () => "", noted: () => {}, give: async (_, w) => { given.push(w.id); return given.length > 1 ? { ok: true } : { ok: false, why: "" }; } } });
  undo.push(() => post.close());
  const d = store.send({ topic, agent, text: "go on", message: store.say({ who: "you", kind: "said", chat: topic, text: "go on", data: { direct: true } }).id });
  await post.deliver();
  expect(store.delivery(d)!.state).toBe("waiting");
  await time.pass(60_000);
  expect([given, store.delivery(d)!.state]).toEqual([[d, d], "arrived"]);
  expect(calls.filter(c => c[0] === "message")).toEqual([]);
});

test("words that are not direct never go over the line, though the user talks to the agent", async () => {
  const r = setup(), s = await r.session();
  r.agents.talk(new Set([r.agent]));
  r.other("an answer on a card");
  r.other("news", { auto: true });
  r.other("from the other one", { sender: "claude:other" });
  await r.agents.deliver();
  expect(r.messages.map(m => m.text.split("\n")[0])).toEqual(["an answer on a card", "news", "from the other one"]);
  expect(s.words).toEqual([]);
});

/** Of the two notes, those beside these words, whichever way they went. */
async function notes(r: ReturnType<typeof setup>, s: Awaited<ReturnType<typeof session>>, text: string) {
  await r.agents.deliver();
  const w = s.words.find(w => w.text === text), said = w ? w.note ?? "" : r.messages.find(m => m.text.startsWith(text))!.text;
  return [said.includes(TALK_BEGAN) && "began", said.includes(TALK_OVER) && "over"].filter(Boolean);
}

test("the agent is told once that the talk began, beside the first direct words, and once that it ended, beside the first others after it; so for each talk", async () => {
  const r = setup(), s = await r.session(), other = (text: string) => { r.other(text); return notes(r, s, text); }, direct = (text: string) => { r.direct(text); return notes(r, s, text); };
  expect(await other("before")).toEqual([]);
  for (const n of [1, 2]) {
    r.agents.talk(new Set([r.agent]));
    expect([await direct(`one ${n}`), await direct(`two ${n}`)]).toEqual([["began"], []]);
    expect(await other(`on a card ${n}`)).toEqual([]); // The talk goes on.
    r.agents.talk(new Set());
    expect([await other(`after ${n}`), await other(`later ${n}`)]).toEqual([["over"], []]);
  }
});

for (const [whose, more] of [["Fetch's own", { auto: true }], ["another agent's", { sender: "claude:other" }]] as const)
  test(`${whose} words bring neither note, and the user's next ones still bring it`, async () => {
    const r = setup(), s = await r.session();
    r.agents.talk(new Set([r.agent]));
    r.other("news 1", more);
    r.direct("one");
    expect([await notes(r, s, "news 1"), await notes(r, s, "one")]).toEqual([[], ["began"]]);
    r.agents.talk(new Set());
    r.other("news 2", more);
    r.other("after");
    expect([await notes(r, s, "news 2"), await notes(r, s, "after")]).toEqual([[], ["over"]]);
  });

// ---- the socket ----

/** The socket alone, in a folder of its own. */
function lines(path = join(mkdtempSync(join(tmpdir(), "fetch-line-")), "line.sock")) {
  const store = new Store(":memory:"), wrote: string[] = [], make = () => { const l = new Lines({ store, path, wrote: (agent, w) => wrote.push(`${agent}: ${w.text}`), changed: () => {} }); undo.push(() => l.close()); return l; };
  undo.push(() => { store.close(); rmSync(join(path, ".."), { recursive: true, force: true }); });
  return { path, wrote, make };
}

test("only what an agent writes that the user talks to comes in, and each session is told when that begins and ends", async () => {
  const { path, wrote, make } = lines(), l = make();
  l.listen();
  const lake = await session(path, "lake-survey"), site = await session(path, "site-rebuild");
  await lake.wrote({ text: "before" });
  l.talk(new Set(["claude:lake-survey"]));
  await until("it is told", () => lake.told.length > 1);
  await lake.wrote({ text: "during" });
  await site.wrote({ text: "not asked" });
  l.talk(new Set(["claude:lake-survey"])); // As before, so there is nothing to say.
  l.talk(new Set(["claude:site-rebuild"]));
  await until("both are told", () => site.told.length > 1 && lake.told.length > 2);
  await lake.wrote({ text: "after" });
  expect(wrote).toEqual(["claude:lake-survey: during"]);
  expect([lake.told, site.told]).toEqual([[{ on: false }, { on: true }, { on: false }], [{ on: false }, { on: true }]]);
  // One that comes later hears at once how it is.
  expect((await session(path, "site-rebuild")).told).toEqual([{ on: true }]);
});

test("only its owner can open the socket, and Fetch takes up the same place again after a close, or after a crash that left the file there", async () => {
  const { path, make } = lines(), mode = () => statSync(path).mode & 0o777, first = make();
  first.listen();
  expect(mode()).toBe(0o600);
  await session(path, "lake-survey");
  first.close();
  for (const left of [false, true]) {
    if (left) writeFileSync(path, "", { mode: 0o644 });
    const l = make();
    l.listen();
    await session(path, "lake-survey");
    expect([l.has("claude:lake-survey"), mode()]).toEqual([true, 0o600]);
    l.close();
  }
});
