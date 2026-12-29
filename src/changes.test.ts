// What is new after an update: over the real store and server, each version of Fetch a rig of its own on one database, with a list written here. The list
// itself is drawn in the made-up page of `testing/page-dom.ts`; how it looks, and that the keyboard's place is really kept, need a browser.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error the page is plain JavaScript, without types
import { drawChanges } from "../web/changes.js";
// @ts-expect-error the same
import { settings } from "../web/settings.js";
import { Changes, changesIn } from "./changes";
import type { PageOptions } from "./server";
import { cleanUp, rig, settle, tempHome, until } from "./testing/page-rig";
import { element, useDom, within, wordsIn, type Element } from "./testing/page-dom";

let noDom = () => {};
beforeEach(() => { noDom = useDom(); });
afterEach(async () => { noDom(); await cleanUp(); });

const line = (title: string, text = `What ${title} does.`) => `- **${title}.** ${text}`;
const file = (...lines: string[]) => ["# What's new", "", "About this list.", "", "## 2026-12-22", "", ...lines, ""].join("\n");
const titles = (l: { title: string }[]) => l.map(c => c.title);

/** One version of Fetch on the database in `dir`, started as `main.ts` does. `list` is its CHANGES.md; null: there is none; undefined: from before there was such a thing. */
function version(dir: string, list?: string | null) {
  const page: Partial<PageOptions> = {}, r = rig({ dir, file: true, page }), path = join(dir, "CHANGES.md");
  if (typeof list === "string") writeFileSync(path, list);
  if (list !== undefined) page.changes = new Changes(r.store, list === null ? join(dir, "no such file") : path);
  const p = r.open();
  return {
    r, p,
    /** What a page that is opened now is told. */
    async told() { const e = await p.events(), first = await e.next(); e.close(); return titles(first.own.changes); },
    away: (shown: unknown) => p.post("/changes", { titles: shown }),
  };
}
/** The titles each of these versions tells, one after another, when nothing is put away. */
async function run(dir: string, list: string | null, putAway = false) {
  const v = version(dir, list), told = await v.told();
  if (putAway) await v.away(told);
  await v.r.end();
  return told;
}
/** A Fetch that somebody has talked to, from before there was a list. */
async function used() {
  const dir = tempHome(), v = version(dir);
  await v.p.post("/say", { text: "hello" });
  await until("the assistant was told", () => v.r.told.length);
  await v.r.end();
  return dir;
}

test("somebody new is told nothing at the first start, and hears of the next update though nothing was said in between", async () => {
  const dir = tempHome();
  expect(await run(dir, file(line("B"), line("A")))).toEqual([]);
  expect(await run(dir, file(line("B"), line("A")))).toEqual([]);
  expect(await run(dir, file(line("C"), line("B"), line("A")))).toEqual(["C"]);
});

test("somebody from before the list hears of its newest line, and of those of later updates with it, in the file's order, until they are put away", async () => {
  const dir = await used();
  expect(await run(dir, file(line("B"), line("A")))).toEqual(["B"]);
  expect(await run(dir, file(line("C"), line("B"), line("A")))).toEqual(["C", "B"]);
  const newest = file(line("E"), line("D"), line("C"), line("B"), line("A"));
  expect(await run(dir, newest, true)).toEqual(["E", "D", "C", "B"]);
  expect(await run(dir, newest)).toEqual([]);
});

test("put away on one page, it leaves the other open ones too", async () => {
  const v = version(await used(), file(line("A"))), one = await v.p.events(), other = await v.p.events();
  for (const e of [one, other]) expect(titles((await e.next()).own.changes)).toEqual(["A"]);
  expect((await v.away(["A"])).status).toBe(200);
  for (const e of [one, other]) expect((await e.till(p => p.own)).own.changes).toEqual([]);
  expect(await v.told()).toEqual([]);
});

test("only what the page showed is seen: a line of a newer version is still told, and a request that names none puts none away", async () => {
  const dir = await used();
  expect(await run(dir, file(line("A")))).toEqual(["A"]);
  // The page of the version before is still open while the newer one runs.
  const v = version(dir, file(line("B"), line("A")));
  for (const wrong of [undefined, null, "A", [], [null, 1, {}], ["What A does."]]) await v.away(wrong);
  expect(await v.told()).toEqual(["B", "A"]);
  await v.away(["A"]);
  expect(await v.told()).toEqual(["B"]);
  await v.r.end();
  expect(await run(dir, file(line("B"), line("A")))).toEqual(["B"]);
});

test("a line that a merge put below others is new; one that is reworded, moved or away for a version is not", async () => {
  const dir = await used(), both = file(line("B"), line("A"));
  await run(dir, both, true);
  expect(await run(dir, file(line("A", "Said in other words."), line("B")))).toEqual([]);
  // An older version, one whose list is gone, and forward again.
  for (const list of [file(line("A")), null, "", both]) expect(await run(dir, list)).toEqual([]);
  expect(await run(dir, file(line("B"), line("A"), line("Below")))).toEqual(["Below"]);
});

test("a list that can't be used keeps nothing from starting, and tells nothing", async () => {
  const dir = await used(), folder = join(dir, "a folder");
  mkdirSync(folder);
  for (const list of [null, "", "\n\n", "\0\xff{]", "## 2026-12-22\n", line("Before any day")]) {
    const v = version(dir, list);
    expect([list, await v.told(), await v.p.json("/changes")]).toEqual([list, [], []]);
    await v.r.end();
  }
  const r = rig();
  expect(new Changes(r.store, folder).fresh()).toEqual([]);
});

// Each stands between two good lines. It may be left out or be read whole, but not in part.
const WRONG: { what: string; lines: string[]; whole?: { title: string; text: string } }[] = [
  { what: "no bold title", lines: ["- Wrong. What it does."] },
  { what: "a title that doesn't end", lines: ["- **Wrong. What it does."] },
  { what: "no title", lines: ["- What it does."] },
  { what: "no explanation", lines: ["- **Wrong.**"] },
  { what: "an explanation that goes on in the next line", lines: ["- **Wrong.** The first half", "  and the second."], whole: { title: "Wrong", text: "The first half and the second." } },
];
for (const { what, lines, whole } of WRONG) test(`a line with ${what} doesn't show up half`, () => {
  const good = (t: string) => ({ day: "2026-12-22", title: t, text: `What ${t} does.` }), read = changesIn(file(line("B"), ...lines, line("A")));
  const found = read.filter(c => c.title !== "A" && c.title !== "B").map(({ title, text }) => ({ title, text }));
  expect(read.filter(c => c.title === "A" || c.title === "B")).toEqual([good("B"), good("A")]);
  if (found.length) expect(found).toEqual(whole ? [whole] : []);
});

test("a line under a day that is written wrongly isn't told as one of the day above it", () => {
  const read = changesIn(["## 2026-12-22", line("B"), "## 2026-12-9", line("A")].join("\n"));
  expect(read.filter(c => c.day === "2026-12-22").map(c => c.title)).toEqual(["B"]);
});

// ---- the page ----

type Box = Element & { hidden: boolean };
/** The made-up page's `dataset` can only be read, and this list is kept track of there. */
const place = () => Object.defineProperty(element("section"), "dataset", { value: {} }) as Box;
const button = (box: Element) => { const all = within(box).filter(e => e.localName === "button"); expect(all).toHaveLength(1); return all[0]!; };
const change = (title: string, text = `What ${title} does.`) => ({ day: "2026-12-22", title, text });

test("an unchanged list is not drawn again, another one is, and the button puts away just what is shown", () => {
  const box = place(), away: string[][] = [], draw = (...l: object[]) => drawChanges(box, structuredClone(l), (t: string[]) => away.push(t));
  draw(change("B"), change("A"));
  expect(box.hidden).toBe(false);
  const was = within(box), b = button(box);
  draw(change("B"), change("A"));
  expect(within(box).length).toBe(was.length);
  expect(within(box).every((e, i) => e === was[i])).toBe(true);
  b.click();
  draw(change("C"), change("B"), change("A"));
  expect(within(box).filter(e => e.localName === "li").map(wordsIn)).toEqual(["C", "B", "A"].map(t => `${t}. What ${t} does.`));
  button(box).click();
  expect(away).toEqual([["B", "A"], ["C", "B", "A"]]);
});

test("with nothing new nothing is shown, neither at first nor after the last was put away", () => {
  const box = place(), draw = (...l: object[]) => drawChanges(box, l, () => {});
  draw();
  expect([box.hidden, box.childNodes.length]).toEqual([true, 0]);
  draw(change("A"));
  draw();
  expect([box.hidden, box.childNodes.length]).toEqual([true, 0]);
});

test("markup in a title or an explanation is shown as the words it is", () => {
  const box = place(), odd = `<img src=x onerror="go()">`;
  drawChanges(box, [change(odd, `${odd} and <b>this</b>, [here](javascript:go())`)], () => {});
  const li = within(box).find(e => e.localName === "li")!;
  expect(wordsIn(li)).toBe(`${odd}. ${odd} and <b>this</b>, here`);
  expect(within(li).filter(e => ["img", "a", "script"].includes(e.localName))).toEqual([]);
  expect(within(li).filter(e => e.localName === "b").map(wordsIn)).toEqual([`${odd}. `]);
});

test("the settings list every line under its day, also those that were put away", async () => {
  const dir = await used(), list = ["## 2026-12-22", line("C"), line("B"), "## 2025-03-09", line("A")].join("\n"), v = version(dir, list);
  await v.away(["C", "B", "A"]);
  const box = Object.assign(element("dialog"), { open: false, showModal() {}, close() {} });
  const calling = { choices: {}, leave: () => "none", watch() {} };
  settings(box, { calling, talk: { ways: () => [], now: () => "", choose() {} }, ask: (path: string) => (path === "/changes" ? v.p.json(path) : Promise.reject(Error("not here"))) })();
  const news = within(box).find(e => e.localName === "details")! as Element & { open: boolean };
  news.open = true;
  news.fire("toggle");
  await until("the list is drawn", () => within(news).some(e => e.localName === "li"));
  await settle();
  const seen = within(news).filter(e => e.localName === "h4" || e.localName === "li").map(e => (e.localName === "h4" ? (wordsIn(e).match(/\d+/g) ?? []).map(Number).sort((a, b) => a - b) : wordsIn(e)));
  // How a day is written is the browser's own; its number and its year are in it.
  expect(seen).toEqual([[22, 2026], "C. What C does.", "B. What B does.", [9, 2025], "A. What A does."]);
});

test("the settings show the ways to draw the main chat with the one it has now; another is chosen at a press, and one that doesn't fit can't be", () => {
  const box = Object.assign(element("dialog"), { open: false, showModal() {}, close() {} }), chosen: string[] = [];
  let now = "rows";
  const way = (name: string, fits = true) => ({ name, label: `As ${name}`, says: `Draws ${name}`, key: "Alt+1", fits });
  const talk = { ways: () => [way("rows"), way("lanes"), way("map", false)], now: () => now, choose(name: string) { chosen.push(name); now = name; } };
  settings(box, { calling: { choices: {}, leave: () => "none", watch() {} }, talk, ask: () => Promise.reject(Error("not here")) })();
  type Radio = Element & { checked?: boolean; disabled?: boolean; name?: string };
  const radios = () => within(box).filter(e => e.localName === "input" && e.getAttribute("type") === "radio") as Radio[];
  /** Each way by the words beside its button. */
  const seen = () => radios().map(r => [["rows", "lanes", "map"].find(n => wordsIn(r.parent!).includes(`As ${n}`)), !!r.checked, !!r.disabled]);
  expect(seen()).toEqual([["rows", true, false], ["lanes", false, false], ["map", false, true]]);
  expect([...new Set(radios().map(r => r.name))]).toHaveLength(1); // so only one of them can be on
  radios()[1]!.fire("change");
  expect(chosen).toEqual(["lanes"]);
  expect(seen()).toEqual([["rows", false, false], ["lanes", true, false], ["map", false, true]]);
});

/** Settings opened on a file that names this copy for new versions, with what is known of it. `sent` is what was asked for; a change is answered with `then`. */
async function newVersions(updatesFrom: string, upstream: object | null, then: object = {}) {
  const box = Object.assign(element("dialog"), { open: false, showModal() {}, close() {} }), sent: unknown[][] = [], runs = { model: "claude-one", effort: "low" };
  const file = { file: "~/own.json", mark: "m1", broken: "", assistant: runs, reader: null, summary: null, agents: [{ name: "One", agent: "claude", ...runs, for: "" }], default: "One", planner: "", folders: [], relay: "", copies: { folder: "", days: 30 }, archiveDays: 3, adobeFonts: "", address: "", token: false, models: ["claude-one"], efforts: ["low"], copiesTrouble: "", devices: [], phone: null, updatesFrom, upstream };
  settings(box, { calling: { choices: {}, leave: () => "none", watch() {} }, talk: { ways: () => [], now: () => "", choose() {} }, ask: async (...a: unknown[]) => { sent.push(a); return a.length > 1 ? { now: { ...file, mark: "m2", ...then } } : file; } })();
  const field = () => box.querySelector('[data-f="updates"]') as (Element & { value: string }) | null;
  await until("the settings are drawn", field);
  return { sent, field: () => field()!, form: () => field()!.closest("form")!,
    /** The line under the field, "" for none. */
    line: () => { const next = field()!.closest("form")!.nextSibling as Element; return next.localName === "p" ? wordsIn(next) : ""; } };
}

test("the settings show where new versions come from, and saving sends what stands there then", async () => {
  const s = await newVersions("computer.local:fetch", null, { updatesFrom: "laptop" });
  expect([s.field().value, s.sent]).toEqual(["computer.local:fetch", [["/settings"]]]);
  s.field().value = "laptop";
  s.form().fire("submit");
  await until("it is saved", () => s.sent.length > 1);
  await settle();
  expect(s.sent.slice(1)).toEqual([["/settings", { mark: "m1", change: { do: "updates", from: "laptop" } }]]);
  expect(s.field().value).toBe("laptop");
  s.field().value = "";
  s.form().fire("submit");
  await until("it is saved", () => s.sent.length > 2);
  expect(s.sent[2]).toEqual(["/settings", { mark: "m2", change: { do: "updates", from: "" } }]);
});

test("under it stands when that copy was last reached, or that it wasn't and why, and nothing while there is nothing to say", async () => {
  const at = new Date().setHours(0, 0, 0, 0), why = "ssh: <b>No</b> route to host", line = async (from: string, upstream: object | null) => (await newVersions(from, upstream)).line();
  expect(await line("laptop", { reached: at, away: "" })).toBe("Last reached at 00:00.");
  const both = await line("laptop", { reached: at, away: why });
  expect(both).toContain("Last reached at 00:00.");
  expect(both).toContain(why);
  const never = await line("laptop", { reached: 0, away: why });
  expect(never).toMatch(/^Not reached/);
  expect(never).toContain(why);
  expect(never).not.toContain("Last reached");
  // Not looked yet, nobody looks, and no copy named.
  for (const [from, upstream] of [["laptop", { reached: 0, away: "" }], ["laptop", null], ["", { reached: 0, away: "" }]] as const) expect([from, await line(from, upstream)]).toEqual([from, ""]);
});

// ---- our own list ----

test("our own list is written as it says: each line on one line under a real day, newest first, with a title of its own and an explanation", () => {
  const text = readFileSync(join(import.meta.dir, "..", "CHANGES.md"), "utf8"), all = changesIn(text), lines = text.split("\n");
  expect(all.map(c => `- **${c.title}.** ${c.text}`)).toEqual(lines.filter(l => l.startsWith("- ")));
  // Nothing else stands among them, such as the rest of a line that was broken.
  const days = lines.filter(l => l.startsWith("## ")).map(l => l.slice(3));
  expect(lines.slice(lines.findIndex(l => l.startsWith("## "))).filter(l => l.trim() && !/^(## |- )/.test(l))).toEqual([]);
  expect(all.length).toBeGreaterThan(0);
  expect(new Set(titles(all)).size).toBe(all.length);
  expect(all.filter(c => !c.text.trim())).toEqual([]);
  for (const d of days) expect(new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10)).toBe(d);
  expect(days).toEqual([...new Set(days)].sort().reverse());
});
