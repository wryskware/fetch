// Folders: the search for them, which the user's words name, the workspace a tab opens in, whether Claude Code asks first, and what the assistant is shown.
// What a start does with a folder nobody named is in fetch.test.ts.
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { asksTrust, foldersUnder, fullPath, namedIn, names, shortPath, workspaceFor, type Workspace } from "./places";
import { cleanUp, rig, tempHome } from "./testing/fetch";

let home: string;
beforeEach(() => { home = tempHome(); });
afterEach(cleanUp);
const at = (...p: string[]) => join(home, ...p);

// ---- the search ----

test("the search goes four levels deep and leaves out hidden folders, links, installed parts and the inside of projects", async () => {
  for (const d of ["a/b/c/d/e", ".hidden/x", "a/.hidden", "node_modules/x", "a/node_modules/y", "proj/.git", "proj/src/deep", "tree/src/deep", "locked/in", "z/last"]) mkdirSync(at(d), { recursive: true });
  writeFileSync(at("tree", ".git"), "gitdir: elsewhere\n"); // a git worktree
  writeFileSync(at("a", "file"), "");
  symlinkSync(at("z"), at("link"));
  chmodSync(at("locked"), 0);
  try {
    const found = (await foldersUnder(home)).filter(f => f !== at("locked"));
    expect(found.sort()).toEqual(["a", "a/b", "a/b/c", "a/b/c/d", "proj", "proj/src", "tree", "tree/src", "z", "z/last"].map(d => at(d)).sort());
  } finally { chmodSync(at("locked"), 0o700); }
  expect(await foldersUnder(at("gone"))).toEqual([]);
});

// ---- what the user names ----

for (const [words, path, named] of [
  ["sort the mail in /h/u/play/letter-box", "/h/u/play/letter-box", true],
  ["sort the mail in ~/play/letter-box, please", "/h/u/play/letter-box", true],
  ["sort the mail in letter-box", "/h/u/play/letter-box", true],
  ["Letter Box: sort the mail", "/h/u/play/letter-box", true],
  ["sort the mail (LETTER_BOX)", "/h/u/play/letter-box", true],
  ["look in ~/play/lamp.", "/h/u/play/lamp", true],
  ["sort the mail", "/h/u/play/letter-box", false],
  ["sort the letter mail", "/h/u/play/letter-box", false],
  ["sort the lampshades", "/h/u/play/lamp", false],
  ["sort the mail in /h/u/play/lampshades", "/h/u/play/lamp", false],
  ["sort the mail in ~/play/lampshades", "/h/u/play/lamp", false],
  ["sort the mail, it takes ~5 minutes", "/h/u", false],
] as const)
  test(`"${words}" ${named ? "names" : "does not name"} ${path}`, () => { expect(names(words, path, "/h/u")).toBe(named); });

test("a name many folders share says nothing unless the path is written", () => {
  const docs = ["a", "b", "c", "d"].map(x => `/h/u/${x}/docs`), maps = ["a", "b", "c"].map(x => `/h/u/${x}/maps`), all = [...docs, ...maps, "/h/u/play/unsaid"];
  expect(namedIn("the docs and the maps", all, "/h/u")).toEqual(maps);
  expect(namedIn("I mean ~/c/docs", all, "/h/u")).toEqual([docs[2]!]);
});

test("a path is taken in full or from ~, and nothing else is one", () => {
  expect(["/a/b/../c/", "~/x", "~", "x/y", "~other/x", ""].map(p => fullPath(p, "/h/u"))).toEqual(["/a/c", "/h/u/x", "/h/u", null, null, null]);
  expect(["/h/u/x", "/h/u", "/h/user/x"].map(p => shortPath(p, "/h/u"))).toEqual(["~/x", "~", "/h/user/x"]);
});

// ---- the workspace ----

const ws = (id: number, cwd: string | null, ...agents: string[]): Workspace => ({ id, cwd, agents });
const suits: [string, string, Workspace[], number][] = [
  ["the deepest of those whose folder holds it", "/h/u/a/b/c", [ws(1, "/h/u/a"), ws(2, "/h/u/a/b"), ws(3, "/h/u")], 2],
  ["not one whose folder only starts with the same letters", "/h/u/a/bc", [ws(1, "/h/u/a/b"), ws(2, "/h/u/a")], 2],
  ["one that holds it before one with an agent right there", "/h/u/a/b", [ws(1, "/h/u/x", "/h/u/a/b"), ws(2, "/h/u/a")], 2],
  ["of two on the same folder the one with more agents at the path", "/h/u/a/b", [ws(1, "/h/u/a", "/h/u/a/b"), ws(2, "/h/u/a", "/h/u/a/b", "/h/u/a/b")], 2],
  ["the one with an agent nearest", "/h/u/a/b/new", [ws(1, "/h/u/x", "/h/u/a/k"), ws(2, "/h/u/y", "/h/u/a/b/k")], 2],
  ["of equally near ones the one with most work there", "/h/u/a/new", [ws(1, "/h/u/x", "/h/u/a/k", "/h/u/x", "/h/u/x"), ws(2, "/h/u/y", "/h/u/a/k", "/h/u/a/m")], 2],
  ["the first when the others share only the home folder", "/h/u/new", [ws(1, "/srv/x"), ws(2, "/h/u/x", "/h/u/y", "/h/u/z")], 1],
  ["near work outside the home folder too", "/srv/a/new", [ws(1, "/h/u/x"), ws(2, "/h/u/y", "/srv/a/k")], 2],
  ["none when none is open", "/h/u/a", [], 0],
];
for (const [what, path, open, id] of suits)
  test(`the workspace for a folder is ${what}`, () => { expect(workspaceFor(path, open, "/h/u")).toBe(id); });

// ---- Claude Code's own question ----

const yes = { hasTrustDialogAccepted: true }, no = { hasTrustDialogAccepted: false };
/** By case: what the file holds by folder (or as it stands), and whether Claude Code will ask. */
const trust: [string, Record<string, object> | string | null, boolean][] = [
  ["no folder was accepted", {}, true],
  ["the folder was seen and not accepted", { "play/new": no, play: no }, true],
  ["only one beside it and one inside it were accepted", { "play/ne": yes, "play/new/in": yes }, true],
  ["the folder was accepted", { "play/new": yes }, false],
  ["one further up was accepted", { "play/new": no, "": yes }, false],
  ["there is no file", null, false],
  ["the file is broken", "{ not json", false],
];
for (const own of [false, true]) for (const [what, holds, asks] of trust)
  test(`Claude Code ${asks ? "asks" : "is not said to ask"} about a folder when ${what} (${own ? "CLAUDE_CONFIG_DIR" : "the home folder"})`, () => {
    const dir = own ? at("claude") : home, text = (h: typeof holds) => (typeof h === "string" ? h : JSON.stringify({ projects: Object.fromEntries(Object.entries(h ?? {}).map(([k, v]) => [at(k), v])) }));
    mkdirSync(dir, { recursive: true });
    if (holds) writeFileSync(join(dir, ".claude.json"), text(holds));
    // With a folder of its own the one in the home folder is not Claude Code's, whatever it holds.
    if (own) writeFileSync(at(".claude.json"), text(asks ? { "play/new": yes } : {}));
    expect(asksTrust(at("play", "new"), { HOME: home, ...(own && { CLAUDE_CONFIG_DIR: dir }) })).toBe(asks);
  });

// ---- what the assistant is shown ----

test("a message comes with the folders its words name and a file, which the assistant may read, of all there are, new ones included", async () => {
  const r = rig(), one = r.folder("play/mill-house");
  r.folder("play/unsaid");
  const check = (named: string[]) => {
    const prompt = r.model.prompts.at(-1)!, paths = (prompt.match(/"(?:[^"\\]|\\.)*"/g) ?? []).map(s => JSON.parse(s) as string).filter(s => s.startsWith("/")), file = paths.find(p => existsSync(p) && statSync(p).isFile())!;
    expect(r.model.opened.at(-1)!.o.dirs.some(d => file.startsWith(d + "/"))).toBe(true);
    expect(paths.filter(p => p !== file)).toEqual(named);
    return readFileSync(file, "utf8").split("\n").filter(Boolean).sort();
  };
  await r.f.hear("what is in the mill house?", null);
  expect(check([one])).toEqual([r.folder("play"), one, r.folder("play/unsaid")].sort());
  const two = r.folder("play/barn");
  await r.f.hear("and in the barn?", null);
  expect(check([one, two].sort())).toContain(two);
});
