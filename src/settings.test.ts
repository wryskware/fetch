// The settings file and changing the assistant's model in it. Every file is in a temporary folder, and each edit gets its own time, so nothing
// hangs on how fast the test writes.
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { MODELS, parseSettings, Settings, settingsPath, type Config } from "./settings";
import { cleanUp, tempHome } from "./testing/fetch";

let home: string, path: string, edits: number;
beforeEach(() => { home = tempHome(); path = join(home, "own", "config.json"); edits = 0; });
afterEach(cleanUp);

const { opus, sonnet, haiku } = MODELS;
const base = (): Config => ({ assistant: { model: opus, effort: "medium" }, agents: [{ name: "Plain", agent: "claude", model: opus, effort: "high", for: "ordinary work" }], default: "Plain", folders: { lake: "/w/lake" }, relay: "" });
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
