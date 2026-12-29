// The settings file and changing the assistant's model in it. Every file is in a temporary folder, and each edit gets its own time, so nothing
// hangs on how fast the test writes.
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { MODELS, parseSettings, Settings, settingsPath, type Config } from "./settings";
import { cleanUp, tempHome } from "./testing/fetch";

let home: string, path: string, edits: number;
beforeEach(() => { home = tempHome(); path = join(home, "own", "config.json"); edits = 0; });
afterEach(cleanUp);

const { opus, sonnet, haiku } = MODELS;
const base = (): Config => ({ assistant: { model: opus, effort: "medium" }, agents: [{ name: "Plain", agent: "claude", model: opus, effort: "high", for: "ordinary work" }], default: "Plain", folders: { lake: "/w/lake" }, summary: null, relay: "", copies: { folder: "", days: 30 }, archiveDays: 5, adobeFonts: "", address: "", updatesFrom: "" });
/** With settings this program does not know, at three depths. */
const rich = () => ({ colour: { page: "blue" }, ...base(), assistant: { ...base().assistant, budget: 3 }, reader: { model: haiku, effort: "low" }, agents: base().agents.map(a => ({ ...a, since: 2026 })), folders: { lake: "~/lake" } });
const read = () => readFileSync(path, "utf8");
/** The user saves the file in an editor. */
function edit(v: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof v === "string" ? v : JSON.stringify(v));
  const at = 1_700_000_000 + 60 * ++edits;
  utimesSync(path, at, at);
}
/** Broken as text, and well-formed but not usable. */
const broken = ['{ "assistant": ', "null", JSON.stringify({ ...base(), assistant: { model: "gpt-6.3-astra", effort: "high" } }), JSON.stringify({ ...base(), agents: [] }), JSON.stringify({ ...base(), default: "Nobody" })];

test("the first start writes a file that can be used, and a later one leaves the user's alone", () => {
  const first = new Settings(path).now();
  expect(first.agents.map(a => a.name)).toContain(first.default);
  expect(parseSettings(read())).toEqual(first);
  edit(rich());
  const mine = read();
  expect(new Settings(path).now().assistant).toEqual({ model: opus, effort: "medium" });
  expect(read()).toBe(mine);
});

test("the file is the one FETCH_CONFIG names, else in the config folder", () => {
  expect(settingsPath({ FETCH_CONFIG: "/a/b.json", XDG_CONFIG_HOME: "/x", HOME: "/h" })).toBe("/a/b.json");
  expect(settingsPath({ XDG_CONFIG_HOME: "/x", HOME: "/h" })).toBe("/x/fetch/config.json");
  expect(settingsPath({ HOME: "/h" })).toBe("/h/.config/fetch/config.json");
});

test("an edit counts at the next read; while the file is broken or gone the last good settings hold, the reason is there and the file is left alone", () => {
  edit(base());
  const s = new Settings(path);
  edit({ ...base(), assistant: { model: sonnet, effort: "low" } });
  const good = s.now();
  expect(good.assistant).toEqual({ model: sonnet, effort: "low" });
  expect(s.error).toBe("");
  for (const text of [...broken, null]) {
    if (text === null) rmSync(path); else edit(text);
    for (let i = 0; i < 2; i++) { // and not only the first time it is looked at
      expect(s.now()).toEqual(good);
      expect(s.error).toContain(path);
    }
    if (text === null) expect(existsSync(path)).toBe(false); else expect(read()).toBe(text);
  }
  edit(base());
  expect(s.now()).toEqual(base());
  expect(s.error).toBe("");
});

test("starting on a broken file throws and leaves it for the user to mend", () => {
  for (const text of broken) {
    edit(text);
    expect(() => new Settings(path)).toThrow(path);
    expect(read()).toBe(text);
  }
});

test("a file that would put an agent on a flag, in no folder or beside its namesake is refused; a ~ is the home folder", () => {
  const bad = [{ agents: [{ ...base().agents[0], model: "--yes" }] }, { agents: [{ ...base().agents[0], effort: "high; rm" }] }, { agents: [{ ...base().agents[0], agent: "bash" }] }, { agents: [base().agents[0], base().agents[0]] }, { folders: { lake: "lake" } }];
  for (const b of bad) expect(() => parseSettings(JSON.stringify({ ...base(), ...b }))).toThrow();
  expect(parseSettings(JSON.stringify({ ...base(), folders: { lake: "~/lake/", home: "~" } }), "/h").folders).toEqual({ lake: "/h/lake", home: "/h" });
});

// ---- /model ----

test("/model changes the model, the effort or both, counts at once, and keeps the rest of the file", () => {
  for (const [args, model, effort] of [["sonnet high", sonnet, "high"], ["sonnet", sonnet, "medium"], ["high", opus, "high"], [`${haiku} low`, haiku, "low"]] as const) {
    edit(rich());
    const s = new Settings(path);
    s.setAssistant(args);
    expect(s.now().assistant).toEqual({ model, effort });
    expect(JSON.parse(read())).toEqual({ ...rich(), assistant: { model, effort, budget: 3 } });
  }
});

test("/model builds on an edit nobody has read yet", () => {
  edit(base());
  const s = new Settings(path);
  edit({ ...base(), assistant: { model: haiku, effort: "low" }, colour: "blue" });
  s.setAssistant("high");
  expect(JSON.parse(read())).toEqual({ ...base(), assistant: { model: haiku, effort: "high" }, colour: "blue" });
});

test("an unknown effort, a model that is not Claude's, nothing, or words too many are refused with the file unchanged", () => {
  edit(rich());
  const s = new Settings(path), before = read();
  for (const args of ["sonnet turbo", "turbo", "gpt-6.3-astra high", "gpt-6.3-astra", "", "   ", "sonnet high please"]) {
    expect(() => s.setAssistant(args)).toThrow();
    expect(read()).toBe(before);
    expect(s.now().assistant).toEqual(base().assistant);
  }
});

test("while the file is broken /model is refused and does not touch it", () => {
  edit(base());
  const s = new Settings(path);
  for (const text of broken) {
    edit(text);
    expect(() => s.setAssistant("sonnet high")).toThrow();
    expect(read()).toBe(text);
    expect(s.now().assistant).toEqual(base().assistant);
  }
});

test("a settings file that is a symbolic link stays one, and what it points to is changed", () => {
  const link = path;
  path = join(home, "dotfiles", "fetch.json");
  edit(rich());
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync("../dotfiles/fetch.json", link);
  new Settings(link).setAssistant("sonnet high");
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(readlinkSync(link)).toBe("../dotfiles/fetch.json");
  expect(JSON.parse(read()).assistant).toEqual({ model: sonnet, effort: "high", budget: 3 });
});

// ---- changes made on the page ----

/** Three agents, the second of which is the usual one, with settings this program does not know beside and in them. */
const several = () => ({ ...rich(), agents: [{ ...rich().agents[0]!, name: "Quick" }, ...rich().agents, { ...rich().agents[0]!, name: "Slow" }], folders: { lake: "~/lake", pier: "/w/pier" }, relay: "https://relay.example/in" });
/** Makes changes as a page does that has the file as it is now, and gives what is in it then. */
function change(...all: Record<string, unknown>[]) { const s = new Settings(path); for (const c of all) s.change(s.state().mark, c); return JSON.parse(read()); }
const mini = { agent: "codex", model: "gpt-mini", effort: "low", for: "small things" };

test("a change on the page changes what it names and nothing else, known or not", () => {
  const was = several(), [quick, plain, slow] = was.agents as [any, any, any];
  const cases: [Record<string, unknown>, object][] = [
    [{ do: "assistant", model: sonnet, effort: "high" }, { assistant: { model: sonnet, effort: "high", budget: 3 } }],
    [{ do: "reader", model: sonnet, effort: "medium" }, { reader: { model: sonnet, effort: "medium" } }],
    [{ do: "agent", was: "", name: "Mini", ...mini }, { agents: [quick, plain, slow, { name: "Mini", ...mini }] }],
    [{ do: "agent", was: "Slow", name: "Slower", ...mini }, { agents: [quick, plain, { ...slow, name: "Slower", ...mini }] }],
    [{ do: "agent", was: "Slow", name: "Slow", ...mini, usual: true }, { agents: [quick, plain, { ...slow, ...mini }], default: "Slow" }],
    [{ do: "drop-agent", name: "Quick" }, { agents: [plain, slow] }],
    [{ do: "folder", was: "", name: "hut", path: "~/hut" }, { folders: { lake: "~/lake", pier: "/w/pier", hut: "~/hut" } }],
    [{ do: "folder", was: "lake", name: "sea", path: "/w/sea" }, { folders: { sea: "/w/sea", pier: "/w/pier" } }],
    [{ do: "drop-folder", name: "lake" }, { folders: { pier: "/w/pier" } }],
  ];
  for (const [c, now] of cases) {
    edit(was);
    expect([c, change(c)]).toEqual([c, { ...was, ...now }]);
  }
  edit(was);
  const { reader: _, ...rest } = was;
  expect(change({ do: "reader", model: "" })).toEqual(rest);
});

test("what reads the earlier reports has a model when the file says nothing of it, none with null, and is changed and switched off on the page", () => {
  const { summary: _, ...silent } = several(), own = { model: haiku, effort: "high" }, as = (summary: unknown) => parseSettings(JSON.stringify({ ...silent, summary })).summary;
  expect(parseSettings(JSON.stringify(silent)).summary).toEqual({ model: expect.stringMatching(/^claude-/), effort: expect.stringMatching(/./) });
  expect([as(null), as(own)]).toEqual([null, own]);
  for (const bad of [{ model: "gpt-6.3-astra", effort: "high" }, { model: haiku }, "haiku", {}]) expect(() => as(bad), JSON.stringify(bad)).toThrow();
  for (const was of [silent, { ...silent, summary: null }, { ...silent, summary: { model: opus, effort: "low" } }]) {
    edit(was);
    expect(change({ do: "summary", ...own })).toEqual({ ...silent, summary: own });
    expect([new Settings(path).now().summary, new Settings(path).state().summary]).toEqual([own, own]);
    const s = new Settings(path), before = read();
    expect(() => s.change(s.state().mark, { do: "summary", model: "gpt-6.3-astra", effort: "high" })).toThrow();
    expect(read()).toBe(before);
    expect(change({ do: "summary", model: "" })).toEqual({ ...silent, summary: null });
    expect([new Settings(path).now().summary, new Settings(path).state().summary]).toEqual([null, null]);
  }
});

test("the copies are in Fetch's own folder and go after some days when the file says nothing; a ~ is the home folder, and what is no folder of its own or no number of days is refused", () => {
  const { copies: _, ...silent } = base(), as = (copies: unknown) => parseSettings(JSON.stringify({ ...silent, copies }), "/h").copies, usual = parseSettings(JSON.stringify(silent)).copies;
  expect([usual.folder, usual.days > 0]).toEqual(["", true]);
  expect([as({ folder: "~/shown/" }), as({ folder: "/w/shown", days: 0 }), as({ days: 7 })]).toEqual([{ folder: "/h/shown", days: usual.days }, { folder: "/w/shown", days: 0 }, { folder: "", days: 7 }]);
  for (const bad of [{ folder: "shown" }, { folder: "./shown" }, { folder: "/" }, { folder: "//" }, { folder: 5 }, { days: -1 }, { days: 1.5 }, { days: "7" }, { folder: "/w/.." }]) expect(() => as(bad), JSON.stringify(bad)).toThrow();
});

test("the folder for copies and their days are changed on the page one at a time, and what can't be used is refused with the file unchanged", () => {
  const was = { ...several(), copies: { folder: "~/shown", days: 12, later: "kept" } }, { copies: _, ...silent } = was, now = () => new Settings(path).now().copies;
  edit(was);
  expect(change({ do: "copies", folder: " ~/other " })).toEqual({ ...was, copies: { ...was.copies, folder: "~/other" } });
  expect(now()).toEqual({ folder: join(home, "other"), days: 12 });
  expect(change({ do: "copies", days: 0 })).toEqual({ ...was, copies: { ...was.copies, folder: "~/other", days: 0 } });
  const { copies, ...rest } = change({ do: "copies", folder: "" });
  expect([rest, copies.later, copies.days, now()]).toEqual([silent, "kept", 0, { folder: "", days: 0 }]);
  // Where the file says nothing of copies yet, only what was named is written.
  edit(silent);
  expect(change({ do: "copies", days: 7 })).toEqual({ ...silent, copies: { days: 7 } });
  edit(silent);
  expect(change({ do: "copies", folder: "/w/shown" })).toEqual({ ...silent, copies: { folder: "/w/shown" } });
  for (const bad of [{ folder: "shown" }, { folder: "/" }, { days: -1 }, { days: 1.5 }, { days: "7" }, {}]) {
    edit(was);
    const before = read(), s = new Settings(path);
    expect(() => s.change(s.state().mark, { do: "copies", ...bad }), JSON.stringify(bad)).toThrow();
    expect(read()).toBe(before);
  }
});

test("finished topics are archived after 3 days when the file says nothing; it can be 0 to 365 whole days, changed on the page too, and anything else is refused with the file unchanged", () => {
  const { archiveDays: _, ...silent } = several(), as = (archiveDays: unknown) => parseSettings(JSON.stringify({ ...silent, archiveDays })).archiveDays;
  expect([parseSettings(JSON.stringify(silent)).archiveDays, as(0), as(1), as(365)]).toEqual([3, 0, 1, 365]);
  for (const days of [0, 365]) {
    edit(silent);
    expect(change({ do: "archive", days })).toEqual({ ...silent, archiveDays: days });
    expect([new Settings(path).now().archiveDays, new Settings(path).state().archiveDays]).toEqual([days, days]);
  }
  for (const bad of [-1, 366, 1.5, "7", true, [], {}]) {
    expect(() => as(bad), JSON.stringify(bad)).toThrow();
    edit(several());
    const before = read(), s = new Settings(path);
    expect(() => s.change(s.state().mark, { do: "archive", days: bad }), JSON.stringify(bad)).toThrow();
    expect(read()).toBe(before);
  }
});

test("the usual agent can't be removed and stays the usual one under a new name, also where the file doesn't name it", () => {
  const { default: _, ...unnamed } = several();
  for (const [file, usual] of [[several(), "Plain"], [unnamed, "Quick"]] as const) {
    edit(file);
    const s = new Settings(path), before = read();
    expect(() => s.change(s.state().mark, { do: "drop-agent", name: usual })).toThrow();
    expect(read()).toBe(before);
    s.change(s.state().mark, { do: "agent", was: usual, name: "Trusty", ...mini });
    expect(s.now().default).toBe("Trusty");
    expect(s.now().agents.map(a => a.name)).toEqual(several().agents.map(a => (a.name === usual ? "Trusty" : a.name)));
    // With another one in its place it can go.
    s.change(s.state().mark, { do: "agent", was: "Slow", name: "Slow", ...mini, usual: true });
    s.change(s.state().mark, { do: "drop-agent", name: "Trusty" });
    expect([s.now().default, s.now().agents.length]).toEqual(["Slow", 2]);
  }
});

test("a change made on another version of the file, or one the file could not be read with, leaves it as it is", () => {
  edit(several());
  const s = new Settings(path), old = s.state().mark, fine = { do: "drop-agent", name: "Quick" };
  edit({ ...several(), colour: "red" });
  const now = read(), { mark } = s.state();
  for (const m of [old, "", "undefined"]) { expect(() => s.change(m, fine)).toThrow(); expect(read()).toBe(now); }
  const agent = { do: "agent", was: "", name: "Mini", ...mini }, bad: Record<string, unknown>[] = [
    { ...agent, name: "Quick" }, { ...agent, name: "" }, { ...agent, name: "x".repeat(41) }, { ...agent, agent: "bash" }, { ...agent, model: "--yes" }, { ...agent, effort: "" }, { ...agent, was: "Slow", name: "Plain" }, { ...agent, was: "Nobody" },
    { do: "assistant", model: "gpt-mini", effort: "low" }, { do: "reader", model: sonnet, effort: "turbo" }, { do: "drop-agent", name: "Nobody" },
    { do: "folder", was: "", name: "hut", path: "hut" }, { do: "folder", was: "", name: "", path: "/w" }, { do: "folder", was: "lake", name: "pier", path: "/w" }, { do: "folder", was: "sea", name: "sea", path: "/w" }, { do: "drop-folder", name: "sea" }, { do: "relay", relay: "https://evil.example" }, {},
  ];
  for (const c of bad) { expect(() => s.change(mark, c), JSON.stringify(c)).toThrow(); expect(read()).toBe(now); }
  s.change(mark, fine);
  expect(read()).not.toBe(now);
});

test("the agent that plans is one that runs in Claude Code, on the page and in the file, and none means the usual one", () => {
  const codex = { name: "Other", agent: "codex", model: "gpt-6.3-astra", effort: "high", for: "" }, file = () => ({ ...several(), agents: [...several().agents, codex] }), planner = several().agents.find(a => a.agent === "claude" && a.name !== several().default)!.name;
  edit(file());
  const s = new Settings(path), set = (name: unknown) => s.change(s.state().mark, { do: "planner", name });
  expect([s.now().planner || "", s.state().planner]).toEqual(["", ""]);
  set(planner);
  expect([s.now().planner, s.state().planner, JSON.parse(read())]).toEqual([planner, planner, { ...file(), planner }]);
  const before = read();
  for (const name of ["Other", "Nobody"]) { expect(() => set(name), name).toThrow(); expect(() => parseSettings(JSON.stringify({ ...file(), planner: name })), name).toThrow(); }
  // Nor by making it one that runs elsewhere.
  expect(() => s.change(s.state().mark, { do: "agent", was: planner, ...codex, name: planner })).toThrow();
  expect(read()).toBe(before);
  set("");
  expect([s.now().planner || "", JSON.parse(read())]).toEqual(["", file()]);
});

test("the agent that plans keeps that under another name, and goes only once another one plans", () => {
  const { name: planner, ...rest } = several().agents.find(a => a.agent === "claude" && a.name !== several().default)!;
  edit({ ...several(), planner });
  const s = new Settings(path), change = (c: Record<string, unknown>) => s.change(s.state().mark, c);
  change({ do: "agent", was: planner, name: "Thinker", ...rest });
  expect([s.now().planner, s.now().default]).toEqual(["Thinker", several().default]);
  const before = read();
  expect(() => change({ do: "drop-agent", name: "Thinker" })).toThrow(/Thinker/);
  expect(read()).toBe(before);
  change({ do: "planner", name: "" });
  change({ do: "drop-agent", name: "Thinker" });
  expect(s.now().agents.map(a => a.name)).not.toContain("Thinker");
});

test("the address for other devices is kept as an https origin however it was typed, and removed by nothing", () => {
  const at = "https://computer.example.ts.net";
  for (const [typed, kept] of [[at, at], ["computer.example.ts.net", at], ["  Computer.Example.ts.net/ ", at], [`${at}/enter?code=ABCD#here`, at], ["computer.example.ts.net:8443/", `${at}:8443`], [`${at}:443`, at]] as const) {
    edit(several());
    expect([typed, change({ do: "address", address: typed })]).toEqual([typed, { ...several(), address: kept }]);
    const s = new Settings(path);
    expect([s.now().address, s.state().address]).toEqual([kept, kept]);
  }
  const { address: _, ...without } = several();
  expect(change({ do: "address", address: "" })).toEqual(without);
  expect([new Settings(path).now().address, new Settings(path).state().address]).toEqual(["", ""]);
});

/** What has no name with a dot in it whose last part begins with a letter. */
const NUMBERS = ["4747", ".", "127.0.0.1", "100.101.102.103:4747", "[fd7a:115c:a1e0::1]", "computer.4net"];
/** Refused on the page, with the address that was there still in the file. */
function noAddress(address: unknown) {
  edit({ ...several(), address: "https://old.example.ts.net" });
  const s = new Settings(path), before = read();
  expect(() => s.change(s.state().mark, { do: "address", address }), String(address)).toThrow();
  expect(read()).toBe(before);
}
test("an address without https, without a name with a dot, with a user name or that is none is refused, on the page and in the file", () => {
  const name = "computer.example.ts.net";
  for (const a of [`http://${name}`, `HTTP://${name}`, `ftp://${name}`, "localhost", "https://computer", "https://computer:4747", `me@${name}`, `https://me:word@${name}`, "my computer", "https://", "javascript:alert(1)", undefined, 5, ...NUMBERS]) noAddress(a);
  for (const a of [`http://${name}`, name, `https://${name}/enter`, `https://${name}?x`, `https://me@${name}`, "https://computer", "my computer", 5, ...NUMBERS.map(a => `https://${a}`)]) expect(() => parseSettings(JSON.stringify({ ...base(), address: a })), String(a)).toThrow();
});

/** Git takes these for an option, for a program to start, or for more than one word. */
const NO_REMOTE = ["-", "-u", "--upload-pack=touch gone", "--upload-pack=x", "two words", "a\tb", "a\nb", "a\0b", "a\x1b[2Jb", "a\x7fb", "a\u00a0b", "ext::sh -c x", "ext::x", "EXT::x", "fd::17", "http::https://example.org/x", "my-own.2+x::y", "::x", "x".repeat(301)];
const REMOTES = ["origin", "computer.local:work/fetch", "me@10.0.0.2:fetch", "ssh://me@host/~/fetch", "ssh://me@[fe80::1]:22/~/fetch", "/w/fetch", "https://example.org/fetch.git", "x".repeat(300)];

test("new versions come from nowhere when the file says nothing; a remote's name or address is kept as it was typed, and removed by nothing", () => {
  const { updatesFrom: _, ...without } = several();
  edit(without);
  expect([new Settings(path).now().updatesFrom, new Settings(path).state().updatesFrom]).toEqual(["", ""]);
  for (const from of REMOTES) {
    expect([from, change({ do: "updates", from: `  ${from}\n` })]).toEqual([from, { ...without, updatesFrom: from }]);
    const s = new Settings(path);
    expect([s.now().updatesFrom, s.state().updatesFrom]).toEqual([from, from]);
  }
  expect(change({ do: "updates", from: " " })).toEqual(without);
  expect(read()).not.toContain("updatesFrom");
  expect([new Settings(path).now().updatesFrom, new Settings(path).state().updatesFrom]).toEqual(["", ""]);
});

test("a copy named with ~/ is one in the home folder; the file and the page keep it as written, and a ~ on another computer is left to that one", () => {
  edit(several());
  for (const [from, at] of [["~/work/fetch", join(home, "work/fetch")], ["computer.local:~/fetch", "computer.local:~/fetch"], ["ssh://me@host/~/fetch", "ssh://me@host/~/fetch"]] as const) {
    expect(change({ do: "updates", from }).updatesFrom).toBe(from);
    const s = new Settings(path);
    expect([s.now().updatesFrom, s.state().updatesFrom]).toEqual([at, from]);
  }
});

test("what is no remote, an option for git or a program to start is refused, on the page and in the file, which stays as it is", () => {
  const good = { ...several(), updatesFrom: "origin" };
  edit(good);
  const s = new Settings(path);
  for (const from of [...NO_REMOTE, undefined, null, 5, true, ["origin"], { name: "origin" }]) {
    edit(good);
    const was = read();
    expect(() => s.change(s.state().mark, { do: "updates", from }), String(from)).toThrow();
    expect(read()).toBe(was);
  }
  for (const from of [...NO_REMOTE, " ", " origin", "origin\n", null, 5, true, ["origin"], { name: "origin" }]) {
    const about = JSON.stringify(from);
    edit({ ...good, updatesFrom: from });
    const text = read();
    expect([about, s.now().updatesFrom, s.error]).toEqual([about, "origin", expect.stringContaining("updatesFrom")]);
    expect([about, s.state().broken]).toEqual([about, expect.stringContaining("updatesFrom")]);
    expect(() => new Settings(path), about).toThrow("updatesFrom");
    expect(read()).toBe(text);
  }
});

test("a broken file is shown with its reason and no change goes into it", () => {
  edit(base());
  const s = new Settings(path), { mark } = s.state();
  for (const text of broken) {
    edit(text);
    const shown = s.state();
    expect([text, shown.broken]).toEqual([text, expect.stringMatching(/\w/)]);
    expect(shown.agents).toBeUndefined();
    for (const m of [mark, shown.mark]) expect(() => s.change(m, { do: "assistant", model: sonnet, effort: "low" })).toThrow();
    expect(read()).toBe(text);
  }
});

test("the last good settings hold when the file is broken right after a change on the page", () => {
  edit(base());
  const s = new Settings(path);
  s.change(s.state().mark, { do: "assistant", model: sonnet, effort: "low" });
  edit("{");
  expect(s.now().assistant).toEqual({ model: sonnet, effort: "low" });
});

test("a change on the page goes through a link in the file's place, which stays", () => {
  const link = path;
  path = join(home, "dotfiles", "fetch.json");
  edit(base());
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync("../dotfiles/fetch.json", link);
  const s = new Settings(link);
  s.change(s.state().mark, { do: "assistant", model: sonnet, effort: "low" });
  expect(readlinkSync(link)).toBe("../dotfiles/fetch.json");
  expect(JSON.parse(read()).assistant).toEqual({ model: sonnet, effort: "low" });
});

test("a change on the page keeps the file's mode, whatever the program's umask", () => {
  const umask = process.umask(0o022);
  try {
    for (const mode of [0o600, 0o640, 0o664]) {
      edit(base());
      chmodSync(path, mode);
      change({ do: "assistant", model: sonnet, effort: "low" });
      expect((statSync(path).mode & 0o777).toString(8)).toBe(mode.toString(8));
    }
  } finally { process.umask(umask); }
});
