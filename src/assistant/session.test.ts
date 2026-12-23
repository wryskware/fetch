// A session whose program dies, does not listen, or is stopped. The program is a small shell script in a temporary folder that speaks Claude Code's lines;
// the real one is never run. What is expected comes from docs/design.md, "The assistant", and the rules given for a program that ends.
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanUp as cleanHome, tempHome, until } from "../testing/fetch";
import { cleanUp as cleanStore, open } from "../testing/store";
import { Chats } from "./chats";
import { Claude, type ClaudeOptions } from "./claude";

const ending: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const f of ending.splice(0)) await f(); cleanStore(); await cleanHome(); });

const event = (e: object) => JSON.stringify({ type: "stream_event", event: e });
const line = (json: string) => `printf '%s\\n' '${json}'`;
const START = line(event({ type: "message_start", message: { usage: { input_tokens: 5 } } }));
const WORDS = (w: string) => [event({ type: "content_block_start", content_block: { type: "text" } }), event({ type: "content_block_delta", delta: { type: "text_delta", text: w } })].map(line).join("\n");
const TOOL = line(event({ type: "content_block_start", content_block: { type: "tool_use", name: "mcp__fetch__tell" } }));
const RESULT = line(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", usage: {}, total_cost_usd: 0 }));
const CUT = line(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, usage: {}, total_cost_usd: 0 }));
/** Reads one message and keeps it, in the file of this run. */
const READ = `IFS= read -r l; printf '%s\\n' "$l" >> "$0.told.$$"`;
/** Goes on like the real one: a reply to each message; one with "take long" in it only begins, with a tool, until it is cut off. */
const WORKS = `while IFS= read -r l; do printf '%s\\n' "$l" >> "$0.told.$$"
case "$l" in *'"interrupt"'*) ${CUT};; *'take long'*) ${START}\n${TOOL};; *) ${START}\n${WORDS("about: none\nHeard.")}\n${line(event({ type: "content_block_stop" }))}\n${RESULT};; esac; done`;

/** A refusal within a few seconds, or that there was none. */
const refusal = (p: Promise<unknown>) => Promise.race([p.then(v => `no refusal but ${JSON.stringify(v)}`, (e: Error) => e.message), Bun.sleep(3000).then(() => "nothing after 3 seconds")]);
function place() {
  const home = tempHome(), cwd = join(home, "assistant");
  mkdirSync(cwd);
  const script = (name: string, body: string) => { const p = join(home, name); writeFileSync(p, `#!/bin/sh\nprintf '%s ' "$@" > "$0.args.$$"\n${body}\n`, { mode: 0o700 }); return p; };
  /** The messages every run of this script was given, by run. */
  const told = (bin: string) => readdirSync(home).filter(f => f.startsWith(bin.slice(home.length + 1) + ".told.")).map(f => readFileSync(join(home, f), "utf8").trim().split("\n").map(l => JSON.parse(l)));
  const args = (bin: string) => readdirSync(home).filter(f => f.startsWith(bin.slice(home.length + 1) + ".args.")).map(f => readFileSync(join(home, f), "utf8"));
  return { home, cwd, script, told, args };
}
const options = (cwd: string, bin: string): ClaudeOptions => ({ session: crypto.randomUUID(), resume: false, model: "m", effort: "low", system: "s", cwd, dirs: [], tools: { names: [], url: "http://nowhere.invalid/", key: "k" }, env: { PATH: process.env.PATH }, bin });

describe("a program that ends", () => {
  // In a process of its own that catches nothing by itself: one refusal left unhandled ends it, as it ended Fetch.
  test("at once, before or while it is given its first message: 160 times the turn is refused with its last line, and Fetch goes on", async () => {
    const p = place(), DIES = `echo "starting" >&2; echo "no such model" >&2`;
    const bins = [p.script("at-once", `${DIES}; exit 1`), p.script("not-listening", `${DIES}; exec <&-; sleep 0.01; exit 1`), p.script("a-little-later", `${DIES}; sleep 0.01; exit 1`), p.script("one-sign-read", `head -c 1 > /dev/null; ${DIES}; exit 1`)];
    const code = `const { Claude } = await import(${JSON.stringify(resolve(import.meta.dir, "claude.ts"))}); const o = ${JSON.stringify(options(p.cwd, ""))}, got = {};
      await Promise.all(${JSON.stringify(bins)}.flatMap(bin => [5, 300_000].map(async size => { for (let i = 0; i < 20; i++) {
        const c = new Claude({ ...o, bin }), why = await Promise.race([c.say("x".repeat(size)).then(() => "no refusal", e => e.message), Bun.sleep(3000).then(() => "nothing after 3 seconds")]);
        got[why] = (got[why] ?? 0) + 1; await c.close(); } })));
      await Bun.sleep(50); console.log(JSON.stringify(got));`;
    const run = Bun.spawn([process.execPath, "-e", code], { stdout: "pipe", stderr: "pipe", timeout: 12_000, killSignal: "SIGKILL", env: { PATH: process.env.PATH, HOME: p.home } });
    ending.push(async () => { run.kill(9); await run.exited; });
    const [out, err, exit] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
    expect([out.trim(), err, exit]).toEqual([JSON.stringify({ "no such model": 160 }), "", 0]);
  }, 15_000);

  test("before anything is said to it: the turn is refused with its last line as well", async () => {
    const p = place(), c = new Claude(options(p.cwd, p.script("gone", `echo "no such model" >&2; exit 1`)));
    ending.push(() => c.close());
    await until("the program has ended", () => c.ended);
    await Bun.sleep(50);
    expect(await refusal((async () => c.say("hello"))())).toContain("no such model");
  });

  for (const [how, last, why] of [["with a reason", `echo "it broke" >&2; exit 3`, /it broke/], ["as if all were well", "exit 0", /./], ["killed", "kill -9 $$", /./]] as const) test(`in the middle of a reply, ${how}: the turn is refused, and no other can begin`, async () => {
    const p = place(), heard: string[] = [], c = new Claude(options(p.cwd, p.script("mid", `${READ}\n${START}\n${WORDS("Half a")}\n${last}`)));
    ending.push(() => c.close());
    const got = await refusal(c.say("hello", d => { if ("words" in d) heard.push(d.words); }));
    expect(got).toMatch(why);
    expect(got).not.toMatch(/^no refusal|^nothing after/);
    expect([heard, c.busy, c.ended]).toEqual([["Half a"], false, true]);
    expect(await refusal((async () => c.say("again"))())).not.toMatch(/^no refusal|^nothing after/);
  });
});

test("each turn is told with its own cost, also the first one of a session that goes on in a new program", async () => {
  const p = place(), costs = (...totals: number[]) => totals.map(t => `${READ}\n${START}\n${line(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", usage: {}, total_cost_usd: t }))}`).join("\n");
  const say = async (body: string, more: Partial<ClaudeOptions>, turns: number) => {
    const c = new Claude({ ...options(p.cwd, p.script(`cost-${body.length}-${more.spent ?? 0}`, body)), ...more }), got: number[][] = [];
    ending.push(() => c.close());
    for (let i = 0; i < turns; i++) { const t = await c.say("hello"); got.push([t.cost!, t.spent]); }
    return got;
  };
  expect(await say(costs(0.5, 0.75), {}, 2)).toEqual([[0.5, 0.5], [0.25, 0.75]]);
  expect(await say(costs(1, 1.5), { resume: true, spent: 0.75 }, 2)).toEqual([[0.25, 1], [0.5, 1.5]]);
  // A program that begins at nothing again.
  expect(await say(costs(0.25, 0.5), { resume: true, spent: 0.75 }, 2)).toEqual([[0.25, 0.25], [0.25, 0.5]]);
});

// About 5 s: the only test that waits for the bound itself.
test("a program that heeds neither the end of its input nor a plain kill is gone within the bound", async () => {
  const p = place(), c = new Claude(options(p.cwd, p.script("deaf", `trap '' TERM; echo $$ > "$0.pid"; exec sleep 20`))), pid = join(p.home, "deaf.pid");
  await until("the program runs", () => existsSync(pid) && readFileSync(pid, "utf8").trim());
  const began = performance.now();
  await Promise.race([c.close(), Bun.sleep(8000)]);
  const took = performance.now() - began, runs = () => { try { process.kill(+readFileSync(pid, "utf8"), 0); return true; } catch { return false; } }, left = runs();
  if (left) process.kill(+readFileSync(pid, "utf8"), 9);
  expect([left, took < 6500]).toEqual([false, true]);
}, 10_000);

/** Chats over the real store and the real `Claude`, with a script for each session's program in turn; the last one is used from then on. */
function chats(...bins: ((p: ReturnType<typeof place>) => string)[]) {
  const p = place(), { store, clock } = open(), model = { model: "one", effort: "low" }, opened: string[] = [], acted: string[] = [], keys: string[] = [], files = bins.map(b => b(p));
  store.makeTopic({ title: "The greenhouse", titledBy: "you", folder: p.home });
  const c = new Chats({
    store, around: () => ({ live: [], places: [], runners: [], usual: "", said: {} }), model: () => ({ ...model }), dirs: () => [], cwd: p.cwd, tools: () => "http://nowhere.invalid/", clock: () => clock.now, env: { PATH: process.env.PATH },
    open: o => { const bin = files[Math.min(opened.length, files.length - 1)]!; opened.push(bin); keys.push(o.tools.key); return new Claude({ ...o, bin }); },
  });
  ending.push(() => c.close());
  return {
    ...p, c, model, opened, acted, files,
    say: (words: string, on?: Parameters<Chats["turn"]>[3]) => c.turn("", () => words, async name => { acted.push(name); return "Done."; }, on),
    /** What the server does when the session's program calls a tool. */
    tool: (name: string) => (c.host(keys.at(-1) ?? "") ?? (async () => "no such session"))(name, {}),
    texts: (bin: string) => p.told(bin).map(run => run.map(v => v.message?.content ?? v.request?.subtype)),
  };
}
const works = (p: ReturnType<typeof place>) => p.script("works", WORKS);
const within3 = <T>(p: Promise<T>) => Promise.race([p, Bun.sleep(3000).then(() => { throw Error("nothing after 3 seconds"); })]);

describe("a chat whose session's program dies", () => {
  const dies = (p: ReturnType<typeof place>) => p.script("dies", `${READ}\necho "out of memory" >&2; exit 1`);
  /** Dies once the file `now` is there: the test has then done what it wants to have done before. */
  const diesLater = (p: ReturnType<typeof place>) => p.script("later", `${READ}\n${START}\n${TOOL}\ni=0; while [ ! -e "$0.now" ] && [ $i -lt 300 ]; do sleep 0.01; i=$((i+1)); done; echo "out of memory" >&2; exit 1`);

  test("before anything was done is tried once more with a fresh one, which is told everything from the start", async () => {
    const r = chats(works, dies, p => p.script("fresh", WORKS));
    await within3(r.say("first words"));
    r.model.effort = "high"; // So the next message opens a program again.
    expect((await within3(r.say("second words"))).text).toBe("Heard.");
    const [dead, fresh] = [r.files[1]!, r.files[2]!], [again] = r.texts(fresh);
    expect([r.opened.length, r.texts(dead).length, again!.length]).toEqual([3, 1, 1]);
    for (const s of ["second words", "The greenhouse", "This is the main chat."]) expect(again![0]).toContain(s);
    const id = (bin: string) => /--session-id (\S+)/.exec(r.args(bin)[0]!)?.[1];
    expect(id(fresh)).toBeString();
    expect(id(fresh)).not.toBe(id(dead));
  });

  test("while it goes on with a session that was told already: the fresh one still gets the whole picture", async () => {
    const r = chats(p => p.script("once", `${READ}\n${START}\n${WORDS("about: none\nHeard.")}\n${line(event({ type: "content_block_stop" }))}\n${RESULT}\n${READ}\necho "out of memory" >&2; exit 1`), p => p.script("fresh", WORKS));
    await within3(r.say("first words"));
    expect((await within3(r.say("second words"))).text).toBe("Heard.");
    const [, before] = r.texts(r.files[0]!)[0]!, [again] = r.texts(r.files[1]!);
    expect(before).not.toContain("The greenhouse");
    expect(again).toHaveLength(1);
    for (const s of ["second words", "The greenhouse"]) expect(again![0]).toContain(s);
    expect(r.args(r.files[1]!)[0]).not.toContain("--resume");
  });

  test("again and again is refused with its last line after the second time", async () => {
    const r = chats(dies);
    expect(await refusal(r.say("words"))).toContain("out of memory");
    expect([r.opened.length, r.texts(r.files[0]!).length]).toEqual([2, 2]);
  });

  for (const [tool, runs] of [["tell", 1], ["look_up", 2]] as const) test(`after it called ${tool} is ${runs === 1 ? "not tried again, as that would do it twice" : "tried again, as that changed nothing"}`, async () => {
    const r = chats(diesLater, works), calls: Promise<unknown>[] = [];
    const turn = r.say("words", d => { if ("step" in d && d.step === "acting" && !calls.length) calls.push(r.tool(tool).then(() => writeFileSync(`${r.files[0]}.now`, ""))); });
    const got = await refusal(turn);
    await Promise.all(calls);
    expect([r.opened.length, r.acted]).toEqual([runs, [tool]]);
    if (runs === 1) expect(got).toContain("out of memory"); else expect(got).toContain("Heard.");
  });
});

describe("a stop", () => {
  for (const [when, before] of [["the very first message", null], ["a message that needs another program", (r: ReturnType<typeof chats>) => { r.model.effort = "high"; }]] as const) test(`before the program has been given ${when} ends the turn, and it is given nothing; the next turn works`, async () => {
    const r = chats(works), all = () => r.texts(r.files[0]!).flat();
    if (before) { await within3(r.say("first words")); before(r); }
    const turn = r.say("never mind this");
    r.c.stop("");
    const late = r.tool("tell");
    expect(await within3(turn)).toEqual({ text: "", about: [], show: [], stopped: true });
    expect(await late).not.toBe("Done.");
    const next = await within3(r.say("next words"));
    expect([next.text, next.stopped, r.acted]).toEqual(["Heard.", false, []]);
    // The reply to the next message came after all that was written before it.
    expect(all().filter(s => s.includes("never mind this") || s === "interrupt")).toEqual([]);
    expect(all().filter(s => s.includes("next words"))).toHaveLength(1);
  });

  test("and then the program's death: the turn ends as stopped, and no fresh one is given the message", async () => {
    const r = chats(p => p.script("cut", `${READ}\n${START}\n${TOOL}\n${READ}\necho "out of memory" >&2; exit 1`), works);
    const got = await within3(r.say("words", d => { if ("step" in d) r.c.stop(""); }));
    expect([got.stopped, r.texts(r.files[0]!), r.texts(r.files[1]!)]).toEqual([true, [[expect.stringContaining("words"), "interrupt"]], []]);
    expect((await within3(r.say("next words"))).text).toBe("Heard.");
  });

  test("in the middle of a reply: a tool call that comes after it does nothing, and the next turn works and can act", async () => {
    const r = chats(works), stepped = Promise.withResolvers<void>(), turn = r.say("take long", d => { if ("step" in d) stepped.resolve(); });
    await within3(stepped.promise);
    expect(await r.tool("tell")).toBe("Done.");
    r.c.stop("");
    expect(await r.tool("start")).not.toBe("Done.");
    expect((await within3(turn)).stopped).toBe(true);
    expect(await r.tool("start")).not.toBe("Done.");
    expect(r.acted).toEqual(["tell"]);
    const second = Promise.withResolvers<void>(), next = r.say("take long again", d => { if ("step" in d) second.resolve(); });
    await within3(second.promise);
    expect([await r.tool("task"), r.acted]).toEqual(["Done.", ["tell", "task"]]);
    r.c.stop("");
    await within3(next);
    expect((await within3(r.say("words"))).text).toBe("Heard.");
  });
});
