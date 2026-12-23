// The page's fonts from an Adobe Fonts project: what the page may ask for with and without one, what gets into the settings file, and when the fonts
// come into use. The server and the file are real; the browser's fonts are a list of promises, so nothing here shows how the page looks.
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import * as web from "../web/fonts.js";
import { edited, Settings } from "./settings";
import { element, useDom } from "./testing/page-dom";
import { cleanUp, deferred, picture, rig, settle, tempHome } from "./testing/page-rig";

const { fonts } = web as { fonts(project: string, page: object): void };
let end: () => void;
beforeAll(() => { end = useDom(); });
afterAll(() => end());
afterEach(cleanUp);

/** With settings Fetch does not know, beside and in those it does. */
const FILE = { colour: { page: "blue" }, assistant: { model: "claude-one", effort: "low", budget: 3 }, agents: [{ name: "One", agent: "claude", model: "claude-one", effort: "low", for: "", since: 2026 }], default: "One", folders: { lake: "~/lake" }, relay: "https://relay.example/in" };
/** A settings file of its own, which the user can edit. Each edit has a time of its own. */
function kept(first: object | null) {
  const dir = tempHome(), path = join(dir, "own", "config.json"), read = () => readFileSync(path, "utf8");
  let edits = 0;
  const edit = (v: object) => { writeFileSync(path, JSON.stringify(v)); const at = 1_700_000_000 + 60 * ++edits; utimesSync(path, at, at); };
  mkdirSync(join(dir, "own"));
  if (first) edit(first);
  const file = new Settings(path);
  return { dir, path, read, edit, file, paste: (project: string) => file.change(file.state().mark, { do: "fonts", project }) };
}
/** Fetch with its page, on such a file. */
function open(first: object | null) {
  const k = kept(first), r = rig({ dir: k.dir, page: { settings: k.file } });
  r.fetch.o.settings = () => k.file.now();
  return { ...k, p: r.open() };
}
type Client = ReturnType<typeof open>["p"];

/** The page as a browser gets it: its text, the project it names and its rules, by what each is for. */
async function load(p: Client) {
  const r = await p.get("/"), html = await r.text(), rules: Record<string, string[]> = {}, named: (string | null)[] = [];
  expect(r.status).toBe(200);
  for (const rule of (r.headers.get("content-security-policy") ?? "").split(";")) {
    const [what = "", ...from] = rule.trim().split(/\s+/);
    if (what in rules) throw Error(`${what} is there twice, and a browser takes only the first`);
    rules[what] = from.sort();
  }
  new HTMLRewriter().on('meta[name="fonts"]', { element(e) { named.push(e.getAttribute("content")); } }).transform(html);
  expect(named).toHaveLength(1);
  const { "content-security-policy": _, date: __, "content-length": ___, ...others } = Object.fromEntries(r.headers);
  return { html, project: named[0]!, rules, others };
}
/** A page's document as far as fonts go. `faces` says what comes of asking for one, by weight and family. */
function browser(faces: (face: string) => Promise<unknown[]>) {
  const classes = new Set<string>(), head = element("head");
  const doc = { head, documentElement: { classList: { add: (c: string) => void classes.add(c), remove: (c: string) => void classes.delete(c) } }, fonts: { load: (font: string) => { const [weight, , ...family] = font.split(" "); return faces(`${family.join(" ").replace(/["']/g, "").toLowerCase()} ${weight}`); } } };
  const link = () => head.children[0] as ReturnType<typeof element>;
  /** What the browser tells the sheet's element. What its listener gives back is waited for, so that a failure in it shows. */
  const tell = async (what: "load" | "error") => { await link().heard.get(what)?.({ type: what, target: link(), currentTarget: link() }); };
  return { doc, head, classes, link, tell };
}
const FACES = ["hobeaux 700", "aglet-sans 400", "aglet-sans 700"];

// ---- what the page may ask for ----

test("without a project the page neither names nor permits an address outside this computer", async () => {
  for (const [how, first] of [["a first start", null], ["no key", FILE], ["an empty one", { ...FILE, adobeFonts: "" }]] as const) {
    const { p } = open(first), { html, project, rules } = await load(p), b = browser(async () => [{}]);
    expect([how, project]).toEqual([how, ""]);
    expect(html).not.toMatch(/typekit|\bhttps?:|["'(=]\s*\/\//i);
    expect(rules["default-src"]).toEqual(["'self'"]);
    expect([how, Object.values(rules).flat().filter(s => !["'self'", "'none'", "blob:"].includes(s))]).toEqual([how, []]);
    fonts(project, b.doc);
    expect(b.head.children).toEqual([]);
  }
});

test("a project permits Adobe's two addresses for styles and fonts, and changes no other rule or header of the page", async () => {
  const plain = await load(open(FILE).p), { html, project, rules, others } = await load(open({ ...FILE, adobeFonts: "abc1def" }).p);
  const { "style-src": styles, "font-src": faces, ...rest } = rules;
  expect(styles).toEqual(["'self'", "https://p.typekit.net", "https://use.typekit.net"]);
  expect(faces).toEqual(expect.arrayContaining(["'self'", "https://use.typekit.net"]));
  expect(faces!.filter(s => !styles!.includes(s))).toEqual([]);
  expect(rest).toEqual(plain.rules);
  expect(others).toEqual(plain.others);
  expect(project).toBe("abc1def");
  expect(html.replace("abc1def", "")).toBe(plain.html);
});

test("every other reply has the same rules and headers with a project as without", async () => {
  const replies = async (project: string) => {
    const r = rig({ fonts: project }), lake = r.topic("Lake survey"), shown = join(r.dir, "moon.png");
    writeFileSync(shown, picture("moon"));
    r.store.ask(lake.agent, { kind: "look", text: "Which blue?", options: [{ label: "A", line: "dark" }], pictures: [shown] });
    const p = r.open(), id = (await (await p.events()).next()).kept.queue[0].pictures[0].id as string, all: Record<string, unknown> = {};
    const note = (what: string, got: Response) => { const { date: _, ...h } = Object.fromEntries(got.headers); all[what] = [got.status, h]; void got.body?.cancel(); };
    for (const [path, status] of [["/app.js", 200], ["/fonts.js", 200], ["/style.css", 200], ["/icon.svg", 200], [`/chat?id=${lake.id}`, 200], ["/day", 200], ["/events", 200], [`/picture/${id}`, 200], [`/file/${id}`, 200], ["/index.html", 404], ["/none", 404]] as const) {
      const got = await p.get(path);
      expect([path, got.status]).toEqual([path, status]);
      note(path.split("/")[1]!.split("?")[0]!, got);
    }
    note("a stranger", await p.get("/", { Cookie: "" }));
    note("a post", await p.post("/back"));
    return all;
  };
  const without = await replies("");
  expect(JSON.stringify(without)).not.toContain("typekit");
  expect(await replies("abc1def")).toEqual(without);
});

test("a change counts from the next load of the page, made there or by hand", async () => {
  const { p, edit } = open(FILE);
  const now = async () => { const { project, rules } = await load(p); return [project, JSON.stringify(rules).includes("typekit")]; };
  const save = async (project: string) => { const r = await p.post("/settings", { mark: (await p.json("/settings")).mark, change: { do: "fonts", project } }); expect(r.status).toBe(200); expect((await r.json() as any).now.adobeFonts).toBe(project); };
  expect(await now()).toEqual(["", false]);
  await save("abc1def");
  expect(await now()).toEqual(["abc1def", true]);
  await save("xyz9uvw");
  expect(await now()).toEqual(["xyz9uvw", true]);
  await save("");
  expect(await now()).toEqual(["", false]);
  edit({ ...FILE, adobeFonts: "hij2klm" });
  expect(await now()).toEqual(["hij2klm", true]);
  edit(FILE);
  expect(await now()).toEqual(["", false]);
});

// ---- what gets into the file ----

test("the id, the sheet's address and Adobe's whole line all leave the id in the file; emptied, the key is gone; every other key stays", () => {
  for (const said of ["abc1def", "  abc1def\n", "https://use.typekit.net/abc1def.css", '<link rel="stylesheet" href="https://use.typekit.net/abc1def.css">', ' <link href="https://use.typekit.net/abc1def.css" rel="stylesheet" />\n']) for (const was of [FILE, { ...FILE, adobeFonts: "old2one" }]) {
    const { read, paste } = kept(was);
    paste(said);
    expect([said, JSON.parse(read())]).toEqual([said, { ...FILE, adobeFonts: "abc1def" }]);
    paste(" ");
    expect(JSON.parse(read())).toEqual(FILE);
    expect(read()).not.toContain("adobeFonts");
  }
});

/** What would end an attribute, add a rule or a header, or lead to another address. */
const BAD = ['abc1def"><script src=app.js></script>', "abc1def'", "abc1def; script-src *", "abc1def https://evil.example", "abc1def\r\nX-Else: 1", "abc1def/../../evil", "../abc1def", "abc1def?x=", "abc1def#", "abc1def\\", "abc1def&quot;", "$&abc1def", "//evil.example/abc1def",
  "https://evil.example/abc1def.css", "https://use.typekit.net.evil.example/abc1def.css", "https://use.typekit.net@evil.example/abc1def.css", '<link rel="stylesheet" href="https://evil.example/abc1def.css">', "https://use.typekit.net/abc1def/../evil.css", 'https://use.typekit.net/"onload="x.css', "https://use.typekit.net/"];

test("anything else pasted is refused with a reason, and the file stays as it was", () => {
  const { read, paste, file } = kept({ ...FILE, adobeFonts: "old2one" }), was = read();
  for (const bad of BAD) {
    let why = "";
    try { paste(bad); } catch (e) { why = (e as Error).message; }
    expect([bad, why]).toEqual([bad, expect.stringMatching(/Adobe/)]);
    expect([bad, read() === was, file.now().adobeFonts]).toEqual([bad, true, "old2one"]);
  }
});

test("written into the file by hand it is a broken setting: the last good one holds, the reason is there, and nothing is saved over it", async () => {
  const good = { ...FILE, adobeFonts: "old2one" }, { p, path, read, edit, file, paste } = open(good), before = await load(p);
  // By hand it has to be the id and nothing around it.
  for (const bad of [...BAD, "abc1def\n", "https://use.typekit.net/abc1def.css", ["abc1def"], { id: "abc1def" }, 1234567, true]) {
    edit({ ...FILE, adobeFonts: bad });
    const text = read(), about = JSON.stringify(bad);
    expect([about, await load(p)]).toEqual([about, before]);
    expect([about, file.error]).toEqual([about, expect.stringContaining("adobeFonts")]);
    expect([about, file.state().broken]).toEqual([about, expect.stringContaining("adobeFonts")]);
    expect(() => paste("abc1def"), about).toThrow();
    expect(() => new Settings(path), about).toThrow(path);
    expect([about, read()]).toEqual([about, text]);
  }
  edit({ ...FILE, adobeFonts: "abc1def" });
  expect([(await load(p)).project, file.error]).toEqual(["abc1def", ""]);
});

// ---- in the browser ----

test("the project's sheet is asked for, and its fonts come into use once all three faces are there and not before, in whatever order", async () => {
  // The name the style sheet knows them by.
  const css = readFileSync(join(import.meta.dir, "..", "web", "style.css"), "utf8"), rule = /^\.([\w-]+) \{[^}]*aglet-sans/m.exec(css)?.[1];
  expect(rule).toBeString();
  for (const last of FACES) {
    const come = new Map(FACES.map(f => [f, deferred<unknown[]>()])), b = browser(f => come.get(f)?.promise ?? Promise.resolve([]));
    fonts("abc1def", b.doc);
    expect([b.head.children.length, b.link().localName, b.link().getAttribute("rel"), b.link().getAttribute("href")]).toEqual([1, "link", "stylesheet", "https://use.typekit.net/abc1def.css"]);
    await settle();
    expect([...b.classes]).toEqual([]);
    const loaded = b.tell("load");
    for (const f of FACES.filter(f => f !== last)) { come.get(f)!.resolve([{}]); await settle(); expect([last, f, ...b.classes]).toEqual([last, f]); }
    come.get(last)!.resolve([{}]);
    await loaded;
    await settle();
    expect([last, ...b.classes]).toEqual([last, rule!]);
  }
});

test("when the sheet or any one face can't be had, the page stays as it was and nothing is thrown", async () => {
  const thrown: unknown[] = [], note = (e: unknown) => { thrown.push(e); };
  process.on("unhandledRejection", note);
  try {
    const none = browser(async () => [{}]);
    fonts("abc1def", none.doc);
    await none.tell("error");
    await settle();
    expect([...none.classes]).toEqual([]);
    // A browser gives an empty list for a face the sheet doesn't have, and refuses for one that can't be fetched.
    for (const lost of FACES) for (const [how, fails] of [["not in the project", async () => []], ["not fetched", async () => { throw Error("A network error occurred."); }]] as const) {
      const b = browser(f => (f === lost ? fails() : Promise.resolve([{}])));
      fonts("abc1def", b.doc);
      await b.tell("load");
      await settle();
      expect([lost, how, ...b.classes]).toEqual([lost, how]);
    }
    expect(thrown).toEqual([]);
  } finally { process.off("unhandledRejection", note); }
});

test("an address elsewhere that only ends like Adobe's is not taken for one, and a change that names no project changes nothing", () => {
  const file = { adobeFonts: "abc1def", kept: 1 };
  for (const project of ["https://notuse.typekit.net/xyz9xyz.css", "https://example.org/?use.typekit.net/xyz9xyz.css", undefined, null, 7, ["xyz9xyz"]]) expect(() => edited(file, { do: "fonts", project })).toThrow();
  for (const project of ["xyz9xyz", "use.typekit.net/xyz9xyz.css", "//use.typekit.net/xyz9xyz.css", `<link rel="stylesheet" href='https://use.typekit.net/xyz9xyz.css'>`]) expect(edited(file, { do: "fonts", project })).toEqual({ adobeFonts: "xyz9xyz", kept: 1 });
});
