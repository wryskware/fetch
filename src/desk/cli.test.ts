// The agents' tools as commands: who is calling, what the words after a command mean, and the real `./fetch` as agents, the mod and Codex run it. What the
// tools do with their input is tested in desk.test.ts.
import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLANNERS, TOOLS } from "../../mod/hooks/tools";
import { deskCleanUp, place, png } from "../testing/desk-world";
import { dump } from "../testing/store";
import { agentCommand, inputOf } from "./cli";

afterEach(deskCleanUp);
type Place = ReturnType<typeof place>;
const CLAUDE = (session: string) => ({ CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: session });

/** A command in this process, which is quicker than the real program and is the same code after `main.ts`. */
async function run(p: Place, args: string[], who: Record<string, string>, stdin = "") {
  let out = "", err = "";
  const code = await agentCommand(args[0]!, args.slice(1), { env: { ...p.env, ...who }, cwd: p.work, stdin: async () => stdin, out: s => { out += s; }, err: s => { err += s; } });
  return { code, out, err };
}
const agents = (p: Place) => p.look(s => s.agents().map(a => a.id));

// ---- who calls ----

test("who calls is read from the environment: the session, the one surely inside when there are two, else the pane", async () => {
  const cases: [string, Record<string, string>, string][] = [
    ["Claude", CLAUDE("c1"), "claude:c1"],
    ["Codex", { CODEX_THREAD_ID: "t1", CODEX_SANDBOX: "seatbelt" }, "codex:t1"],
    ["Codex, whose thread outlasts its session", { CODEX_THREAD_ID: "t1", CODEX_SESSION_ID: "s1" }, "codex:t1"],
    ["Codex started by Claude", { ...CLAUDE("c1"), CODEX_THREAD_ID: "t1", CODEX_SANDBOX: "seatbelt" }, "codex:t1"],
    ["only a pane", { CORGI_PANE: "7" }, "claude:in-seven"],
  ];
  for (const [what, who, id] of cases) {
    const p = place([{ id: 7, provider: "claude", session: "in-seven" }]);
    expect((await run(p, ["report", "Done."], who)).code, what).toBe(0);
    expect(agents(p), what).toEqual([id]);
    expect(p.look(s => s.reports(0).map(m => m.agent)), what).toEqual([id]);
  }
});

test("without a session nothing is filed, and the reason is said", async () => {
  const p = place([{ id: 7, provider: "claude", session: "in-seven" }]);
  for (const who of [{}, { CLAUDECODE: "1" }, { CORGI_PANE: "8" }, { CORGI_PANE: "seven" }] as Record<string, string>[]) {
    const r = await run(p, ["report", "Done."], who);
    expect(r).toMatchObject({ code: 1, out: "", err: expect.stringContaining("session") });
  }
  expect(agents(p)).toEqual([]);
  expect(p.look(s => [s.reports(0), s.topics()])).toEqual([[], []]);
});

test("nothing that is typed says who calls", async () => {
  const p = place();
  await run(p, ["report", "Mine."], CLAUDE("other"));
  const typed = { agent: "claude:other", session: "other", provider: "codex", threadId: "t9", _meta: { threadId: "t9" }, CLAUDE_CODE_SESSION_ID: "other" };
  expect((await run(p, ["tool", "report_to_user"], CLAUDE("c1"), JSON.stringify({ text: "Typed.", ...typed }))).code).toBe(0);
  expect(p.look(s => s.reports(0).at(-1))).toMatchObject({ text: "Typed.", agent: "claude:c1" });
  expect((await run(p, ["report", "Flagged.", "--agent", "claude:other"], CLAUDE("c1"))).code).toBe(1);
  expect(p.look(s => s.reports(0).length)).toBe(2);
  expect(agents(p).sort()).toEqual(["claude:c1", "claude:other"]);
});

test("an agent that another one runs in its own pane works on that one's topic", async () => {
  const p = place([{ id: 7, provider: "claude", session: "in-seven", name: "Lake" }]);
  await run(p, ["report", "Begun."], { ...CLAUDE("in-seven"), CORGI_PANE: "7" });
  await run(p, ["report", "Helped."], { CODEX_THREAD_ID: "t1", CODEX_SANDBOX: "seatbelt", CORGI_PANE: "7" });
  const [first, second] = p.look(s => s.reports(0));
  expect([first!.agent, second!.agent]).toEqual(["claude:in-seven", "codex:t1"]);
  expect(second!.about).toEqual(first!.about);
});

// ---- a program that is no agent ----

/** A topic with an agent of its own, on which a program may report. */
function watched() {
  const p = place([{ id: 7, provider: "claude", session: "ada" }]);
  const topic = p.look(s => { const t = s.makeTopic({ title: "The lake" }).id; s.seen({ provider: "claude", session: "ada", topic: t, name: "ada", folder: "/w/lake" }); return t; });
  return { p, topic, who: { FETCH_PROGRAM: "Backup", FETCH_TOPIC: topic } as Record<string, string>, ada: () => p.look(s => s.agent("claude:ada")) };
}
/** Who sent a report, by the name the user reads. */
const senders = (p: Place) => p.look(s => s.reports(0).map(m => [s.agent(m.agent)!.name, m.about, m.text]));

test("./fetch report files a program's report on its topic under its own name, with its pictures and as urgent as it says", async () => {
  const { p, topic, who } = watched(), picture = join(p.dir, "disk.png");
  writeFileSync(picture, png("full"));
  expect(await p.fetch(["report", "The disk is full.", "--priority", "high", "--picture", picture], who)).toMatchObject({ code: 0, err: "" });
  expect((await p.fetch(["report", "--stdin"], who, "Room again.\nAll is well.\n")).code).toBe(0);
  rmSync(picture);
  expect(senders(p)).toEqual([["Backup", [topic], "The disk is full."], ["Backup", [topic], "Room again.\nAll is well."]]);
  const [urgent, plain] = p.look(s => s.reports(0));
  expect([urgent!.data.urgent, plain!.data.urgent]).toEqual([true, undefined]);
  expect(urgent!.pictures.map(f => readFileSync(f).equals(png("full")))).toEqual([true]);
  expect(p.look(s => s.topics().map(t => [t.id, t.title]))).toEqual([[topic, "The lake"]]);
}, 20_000);

test("what a program reports is its own, whatever session it was started from, and that session's agent is left as it was", async () => {
  for (const session of [CLAUDE("ada"), { CORGI_PANE: "7" }, { ...CLAUDE("ada"), CORGI_PANE: "7" }, CLAUDE("nobody-yet"), { CODEX_THREAD_ID: "t1", CODEX_SANDBOX: "seatbelt" }] as Record<string, string>[]) {
    const { p, topic, who, ada } = watched(), before = ada(), what = JSON.stringify(session);
    expect((await run(p, ["report", "The disk is full."], { ...session, ...who })).code, what).toBe(0);
    expect(senders(p), what).toEqual([["Backup", [topic], "The disk is full."]]);
    expect(ada(), what).toEqual(before);
    expect(agents(p).filter(id => /^(claude|codex):/.test(id)), what).toEqual(["claude:ada"]);
  }
});

test("a program can only report: anything else is refused with a reason and stores nothing, also inside an agent's session", async () => {
  const { p, who } = watched(), card = p.look(s => { const r = s.ask("claude:ada", { kind: "chore", text: "Plug it in." }); if (!r.ok) throw Error(r.why); return r.id; }), before = dump(p.database);
  // Each is whole, so that nothing but who calls is in its way.
  const all: [string[], string?][] = [[["ask", "--kind", "chore", "--question", "Plug it in?"]], [["reply", card, "On the left."]], [["withdraw", card]], [["cards"]], [["topic"]], [["note", "The key is under the stone."]], [["task", "Dig", "--step", "dig"]],
    [["wait", "--for", "the build", "--minutes", "5"]], [["tell", "ada", "Look."]], [["second", "the map", "Draw it."]], [["checklist"], JSON.stringify({ steps: [{ text: "dig", done: false }], now: "" })],
    [["tool", "ask_user"], JSON.stringify({ kind: "chore", question: "Plug it in?" })], [["tool", "report_to_user"], JSON.stringify({ text: "The disk is full." })]];
  for (const session of [{}, CLAUDE("ada")]) for (const [args, stdin] of all) {
    expect(await run(p, args, { ...who, ...session }, stdin), args.join(" ")).toEqual({ code: 1, out: "", err: expect.stringMatching(/program.*only report/) });
    expect(dump(p.database), args.join(" ")).toBe(before);
  }
});

test("a program without a topic that is there, or without a name, files nothing", async () => {
  const { p, topic } = watched(), before = dump(p.database);
  const cases: [Record<string, string>, RegExp][] = [[{ FETCH_PROGRAM: "Backup" }, /FETCH_TOPIC/], [{ FETCH_PROGRAM: "Backup", FETCH_TOPIC: " " }, /FETCH_TOPIC/], [{ FETCH_PROGRAM: "Backup", FETCH_TOPIC: "20300101-aaaaa" }, /20300101-aaaaa/],
    // The agent it runs in has a topic, which is not the program's.
    [{ ...CLAUDE("ada"), FETCH_PROGRAM: "Backup" }, /FETCH_TOPIC/], [{ FETCH_PROGRAM: " \t\n", FETCH_TOPIC: topic }, /session/]];
  for (const [who, why] of cases) {
    expect(await run(p, ["report", "The disk is full."], who), JSON.stringify(who)).toEqual({ code: 1, out: "", err: expect.stringMatching(why) });
    expect(dump(p.database), JSON.stringify(who)).toBe(before);
  }
});

test("a program is one sender on a topic however often it reports, and on two topics each report stays on its own", async () => {
  const { p, topic, who } = watched(), other = p.look(s => s.makeTopic({ title: "The sky" }).id), sky = { ...who, FETCH_TOPIC: other };
  for (const [words, env] of [["one", who], ["two", sky], ["three", who], ["four", sky]] as const) expect((await run(p, ["report", words], env)).code).toBe(0);
  expect(senders(p)).toEqual([["Backup", [topic], "one"], ["Backup", [other], "two"], ["Backup", [topic], "three"], ["Backup", [other], "four"]]);
  const by = p.look(s => s.reports(0).map(m => m.agent));
  expect([by[0] === by[2], by[1] === by[3]]).toEqual([true, true]);
  expect(p.look(s => [topic, other].map(t => s.agentsOn(t).filter(a => a.name === "Backup").length))).toEqual([1, 1]);
});

// ---- what the mod runs at its own time ----

test("here, arrived and unanswered make no agent of a session nobody knows, and say nothing", async () => {
  const p = place([{ id: 7, provider: "claude", session: "c1" }]);
  p.look(s => s.makeTopic({ title: "Something" }));
  const before = dump(p.database);
  for (const args of [["here"], ["arrived", "20300101-aaaaa"], ["unanswered", "20300101-aaaaa"], ["unanswered"]])
    for (const who of [{ ...CLAUDE("c1"), CORGI_PANE: "7" }, {}] as Record<string, string>[]) expect(await run(p, args, who), args.join(" ")).toEqual({ code: 0, out: "", err: "" });
  expect(dump(p.database)).toBe(before);
});

test("for a session that is known they say its tools, what arrived, and which of the cards still wait", async () => {
  const p = place(), who = CLAUDE("c1");
  const [first, second] = p.look(s => {
    const a = s.seen({ provider: "claude", session: "c1" });
    const ask = () => { const r = s.ask(a.id, { kind: "chore", text: "Plug it in." }, undefined, Date.now() - 5000); if (!r.ok) throw Error(r.why); return r.id; }, ids = [ask(), ask()] as const;
    for (const id of ids) { const r = s.answer(id, { words: "Where?", wants: true }); if (r.ok) s.mark(r.delivery, "sent"); }
    return ids;
  });
  expect(await run(p, ["here"], who)).toEqual({ code: 0, out: "", err: "" });
  expect(p.look(s => s.agent("claude:c1")!.tools)).toBe("fetch");
  expect(await run(p, ["arrived", first], who)).toEqual({ code: 0, out: "", err: "" });
  expect(p.look(s => Object.fromEntries(s.deliveriesTo("claude:c1").map(d => [d.card, d.state])))).toEqual({ [first]: "arrived", [second]: "sent" });
  expect((await run(p, ["unanswered", first, "20300101-aaaaa"], who)).out.split(/\s+/).filter(Boolean)).toEqual([first]);
  await run(p, ["reply", first, "On the left."], who);
  expect(await run(p, ["unanswered", first], who)).toEqual({ code: 0, out: "", err: "" });
  expect((await run(p, ["unanswered", first, second], who)).out.trim()).toBe(second);
});

test("the checklist that the mod passes on is kept for the session that runs it", async () => {
  const p = place(), who = CLAUDE("c1"), send = (steps: object[]) => run(p, ["checklist"], who, JSON.stringify({ steps, now: "" }));
  expect(await send([{ text: "dig", done: false }])).toEqual({ code: 0, out: "", err: "" });
  await send([{ text: "dig", done: true }, { text: "fill", done: false }]);
  expect(p.look(s => s.tasks())).toMatchObject([{ agent: "claude:c1", steps: [{ text: "dig", done: true }, { text: "fill", done: false }] }]);
});

// ---- the words after a command ----

test("flags become the tool's input, each value whole", () => {
  expect(inputOf("ask", ["--kind", "look", "--question=--json, or a table?", "--option", "A: dark = night", "--option=-B: light", "--pick", "-B", "--why", "--it reads well", "--ships-unless", "--picture", "/a.png", "--file=/b.log", "--offer-topic", "Skies"], "")).toEqual({
    input: { kind: "look", question: "--json, or a table?", options: ["A: dark = night", "-B: light"], pick: "-B", why: "--it reads well", ships_unless: true, pictures: ["/a.png"], files: ["/b.log"], offer_topic: "Skies" } });
  expect(inputOf("reply", ["20300101-aaaaa", "Two\nlines."], "")).toEqual({ input: { id: "20300101-aaaaa", text: "Two\nlines." } });
  expect(inputOf("reply", ["20300101-aaaaa", "--stdin"], "--from outside\n\nwhole")).toEqual({ input: { id: "20300101-aaaaa", text: "--from outside\n\nwhole" } });
  expect(inputOf("task", ["Dig", "--step", "[x] a", "--step", "b", "--waits-on", "job", "--waits-for", "the build"], "")).toEqual({ input: { title: "Dig", steps: ["[x] a", "b"], waits_on: "job", waits_for: "the build" } });
  for (const command of ["cards", "topic", "note", "withdraw"]) expect(inputOf(command, [], ""), command).toEqual({ input: {} });
});

test("a flag that does not exist, a value left out and text without quotes are refused, not guessed at", () => {
  const cases: [string, string[], RegExp][] = [["ask", ["--quesion", "Which?"], /--quesion/], ["ask", ["Which", "sky?"], /Which/], ["report", ["All", "is", "done"], /quotes/], ["ask", ["--kind", "look", "--question"], /--question/], ["note", ["--picture", "/a.png"], /--picture/]];
  for (const [command, args, says] of cases) expect(inputOf(command, args, ""), args.join(" ")).toEqual({ why: expect.stringMatching(says) });
});

// ---- the real program ----

test("./fetch files, changes, lists and takes back over separate runs, with no Fetch running", async () => {
  const p = place(), who = CLAUDE("c1"), picture = join(p.dir, "sky.png");
  writeFileSync(picture, png("one"));
  const asked = await p.fetch(["ask", "--kind", "look", "--question", "Which sky?", "--option", "A: dark blue", "--option", "B: grey", "--pick", "A", "--why", "it reads as night", "--picture", picture], who);
  expect(asked).toMatchObject({ code: 0, err: "" });
  rmSync(picture);
  const id = p.look(s => s.open()[0]!.id);
  expect(asked.out).toContain(id);
  expect(existsSync(p.look(s => s.question(id)!.asked.pictures[0]!))).toBe(true);

  expect((await p.fetch(["reply", id, "--stdin"], who, "The grey one is new.\nLook again.\n")).code).toBe(0);
  const list = await p.fetch(["cards"], who), card = await p.fetch(["cards", id], who);
  expect(list.out).toContain(id);
  expect(card.out).toContain("The grey one is new.\nLook again.");
  expect((await p.fetch(["cards"], CLAUDE("c2"))).out).not.toContain(id);

  const refused = await p.fetch(["ask", "--kind", "look", "--question", "And the sea?"], who);
  expect(refused).toMatchObject({ code: 1, out: "", err: expect.stringContaining("options") });
  expect((await p.fetch(["withdraw", id], who)).code).toBe(0);
  expect(p.look(s => [s.open(), s.question(id)!.settled!.how])).toEqual([[], "withdrawn"]);
  expect((await p.fetch(["withdraw", id], who)).code).toBe(1);
}, 20_000);

test("./fetch report, note, task and topic, and a tool with its input as JSON", async () => {
  const p = place(), who = CLAUDE("c1");
  for (const args of [["report", "The pump runs."], ["note", "The key is under the stone."], ["task", "Dig", "--step", "[x] mark", "--step", "dig"]]) expect(await p.fetch(args, who), args[0]).toMatchObject({ code: 0, err: "" });
  expect(await p.fetch(["tool", "task"], who, JSON.stringify({ steps: ["[x] mark", "[x] dig"], end: "done" }))).toMatchObject({ code: 0, err: "" });
  const topic = await p.fetch(["topic"], who);
  for (const part of ["The pump runs.", "The key is under the stone."]) expect(topic.out).toContain(part);
  expect(p.look(s => s.tasks({ since: 0 }))).toMatchObject([{ title: "Dig", how: "done", steps: [{ done: true }, { done: true }] }]);
  expect(await p.fetch(["tool", "forget"], who, "{}")).toMatchObject({ code: 1, out: "", err: expect.stringContaining("forget") });
  expect(await p.fetch(["tool", "report_to_user"], who, "{")).toMatchObject({ code: 1, out: "" });
}, 20_000);

test("./fetch mcp serves the same tools to Codex, and each conversation through one server is an agent of its own", async () => {
  const p = place();
  let n = 0;
  const line = (method: string, params?: object) => JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }), call = (name: string, args: object, _meta?: object) => line("tools/call", { name, arguments: args, ...(_meta && { _meta }) });
  const ran = await p.fetch(["mcp"], {}, [
    line("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "codex", version: "1" } }),
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    line("tools/list"),
    call("report_to_user", { text: "From the first." }, { threadId: "t1" }),
    "{ not json",
    call("report_to_user", { text: "From the second." }, { "x-codex-turn-metadata": { thread_id: "t2" } }),
    call("report_to_user", { text: "From the first again.", threadId: "t2" }, { threadId: "t1" }),
    call("report_to_user", { text: "From nobody.", threadId: "t1", _meta: { threadId: "t1" } }),
    call("ask_user", { kind: "look", question: "Which?" }, { threadId: "t1" }),
    call("forget", {}, { threadId: "t1" }),
  ].join("\n") + "\n");
  expect(ran).toMatchObject({ code: 0, err: "" });
  const said = ran.out.trim().split("\n").map(l => JSON.parse(l)), byId = (id: number) => said.find(m => m.id === id);
  expect(said).toHaveLength(9); // One for each request and one for the line that was no JSON; none for the notification.
  expect(byId(1).result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });
  expect(byId(2).result.tools).toEqual(TOOLS.filter(t => !PLANNERS.includes(t.name)).map(({ name, description, inputSchema }) => JSON.parse(JSON.stringify({ name, description, inputSchema }))));
  expect(p.look(s => s.reports(0).map(m => [m.agent, m.text]))).toEqual([["codex:t1", "From the first."], ["codex:t2", "From the second."], ["codex:t1", "From the first again."]]);
  expect(byId(3).result.isError).toBeUndefined();
  expect(byId(6).result.isError).toBe(true);
  expect(byId(7).result).toMatchObject({ isError: true, content: [{ type: "text", text: expect.stringContaining("options") }] });
  expect(byId(8).error).toBeDefined();
  expect(agents(p).sort()).toEqual(["codex:t1", "codex:t2"]);
}, 20_000);

test("./fetch mcp started by one conversation takes the one each call names, also when that is another", async () => {
  const p = place(), call = (id: number, _meta?: object) => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "report_to_user", arguments: { text: `Report ${id}.` }, _meta } });
  await p.fetch(["mcp"], { CODEX_THREAD_ID: "t1", CODEX_SESSION_ID: "s1" }, [call(1, { threadId: "t2" }), call(2)].join("\n") + "\n");
  expect(p.look(s => s.reports(0).map(m => m.agent))).toEqual(["codex:t2", "codex:t1"]);
}, 20_000);

test("--help tells what a command takes, for every command, and files nothing", async () => {
  const p = place();
  for (const command of ["ask", "report", "reply", "cards", "withdraw", "topic", "note", "task"]) {
    const r = await run(p, [command, "--help"], CLAUDE("c1"));
    expect(r, command).toMatchObject({ code: 0, err: "", out: expect.stringContaining(`fetch ${command}`) });
  }
  expect((await run(p, ["ask", "--help"], CLAUDE("c1"))).out).toMatch(/--option .*\n(.*\n)*.*--ships-unless/);
  expect(existsSync(p.database)).toBe(false);
});
