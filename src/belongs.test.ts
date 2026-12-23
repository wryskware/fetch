// A project's folders, from what was asked for: a folder is one project's alone, a repository counts as one with its worktrees, and what moves is what was
// said and nothing else. The store, the assistant's tools, the import and the folders on the disk are real. The page's requests and the sheet are in
// folders-page.test.ts.
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error the page is plain JavaScript, without types
import { plan } from "../web/side.js";
import { importAll } from "./import/import";
import { Page } from "./page";
import { cleanUp, rig, type Play, type Rig } from "./testing/fetch";

setDefaultTimeout(10_000);
afterEach(cleanUp);
function world() {
  const r = rig(), at = (p: string) => { const f = join(r.home, p); mkdirSync(join(f, ".git"), { recursive: true }); return f; };
  const lake = at("w/lake"), boats = at("w/boats"), oars = at("w/oars");
  const a = r.store.project("Lake", lake).id, b = r.store.project("Boats", boats).id;
  r.store.project("Boats", oars);
  const topic = (title: string, project: string, folder: string, closed = 0) => r.store.makeTopic({ title, titledBy: "you", project, folder, closed }).id;
  return { r, at, lake, boats, oars, a, b, topic, of: (t: string) => r.store.topic(t)!.project, names: () => r.store.projects().map(p => p.name) };
}
const project = (r: Rig, id: string) => r.store.projects().find(p => p.id === id);
const all = (r: Rig) => JSON.stringify([r.store.projects(), r.store.topics(), r.store.tasks({}), r.acts()]);
/** A worktree of a repository, which lies elsewhere. `git` is where the repository keeps its own files. */
function worktree(r: Rig, git: string, path: string) {
  const own = join(git, "worktrees", "tree"), tree = r.folder(path);
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, "commondir"), "../..\n");
  writeFileSync(join(tree, ".git"), `gitdir: ${own}\n`);
  return tree;
}
/** One turn that makes these calls. Gives what each was answered. */
async function calls(r: Rig, make: (p: Play) => [string, Record<string, unknown>][], how: "message" | "brief" = "message", words = "see to the folders") {
  const said: string[] = [];
  r.model.next = [async p => { for (const [tool, input] of make(p)) said.push(await p.call(tool, input)); return "about: none\nSeen to."; }];
  await (how === "brief" ? r.f.sitDown(true) : r.f.hear(words, null));
  await r.f.idle();
  return said;
}
/** The project that work lands in which the assistant starts in this folder. */
async function lands(r: Rig, folder: string) {
  const title = `New work in ${folder}`, [said] = await calls(r, () => [["start", { title, goal: "It is done", folder }]], "message", `start something in ${folder}`);
  expect(said).toMatch(/^Done/);
  return r.store.topics().find(t => t.title === title)!.project;
}
/** The project of a topic that comes over from Whistle. */
function comesOver(r: Rig, id: string, cwd: string) {
  const dir = process.env.WHISTLE_STATE!, at = new Date(r.clock.now).toISOString();
  mkdirSync(join(dir, "topics"), { recursive: true });
  writeFileSync(join(dir, "topics", `${id}.json`), JSON.stringify({ id, created: at, title: id, title_by: "auto", sessions: [{ pane: 3, headless: null, provider: "claude", session: `s-${id}`, workspace: null, cwd, title: id, joined: at }] }));
  importAll(r.store, { whistle: dir, fetch: join(dir, "no-old-fetch") });
  return r.store.topic(id)!.project;
}

// ---- adding ----

test("a folder nobody has brings the topics there that had no project, and what starts in it, inside it or in its worktree lands here", async () => {
  const { r, at, a, b, topic, of, names } = world(), pier = at("w/pier"), deep = r.folder("w/pier/src"), tree = worktree(r, join(pier, ".git"), "trees/pier");
  const loose = [topic("At the top", "", pier), topic("Inside", "", deep), topic("In the worktree", "", tree), topic("Cleared", "", pier, 5)], theirs = topic("Of the boats", b, pier), away = topic("Elsewhere", "", r.folder("w/else"));
  // Named by its worktree, it is still the repository.
  r.f.belongs.change(a, "add", tree);
  expect(project(r, a)!.folders).toEqual([join(r.home, "w/lake"), pier]);
  expect([loose.map(of), of(theirs), of(away)]).toEqual([[a, a, a, a], b, ""]);
  for (const same of [pier, `${pier}/`, deep, tree]) expect(() => r.f.belongs.change(a, "add", same)).toThrow("is there already");
  expect([await lands(r, pier), await lands(r, deep), await lands(r, tree)]).toEqual([a, a, a]);
  expect([comesOver(r, "w1", deep), comesOver(r, "w2", tree)]).toEqual([a, a]);
  expect(names()).toEqual(["Boats", "Lake"]);
});

test("what starts in a folder inside an added one lands here too when the added one is no repository", async () => {
  const { r, a } = world(), notes = r.folder("w/notes"), deep = r.folder("w/notes/spring");
  r.f.belongs.change(a, "add", notes);
  expect(await lands(r, notes)).toBe(a);
  expect(await lands(r, deep)).toBe(a);
});

test("the home folder, those above it and what is no folder can't be added, and nothing changes", () => {
  const { r, a } = world(), before = all(r);
  for (const [path, why] of [["~", "home folder"], ["~/", "home folder"], [join(r.home, ".."), "home folder"], ["/", "home folder"], ["~/nowhere", "There is no folder"], ["lake", "whole path"], ["  ", "whole path"]] as const) expect(() => r.f.belongs.change(a, "add", path)).toThrow(why);
  expect(() => r.f.belongs.change("gone", "add", "~/w/oars", true)).toThrow("gone");
  expect(all(r)).toBe(before);
});

test("a folder that was refused because it wasn't there can be added as soon as it is made", () => {
  const { r, a } = world();
  expect(() => r.f.belongs.change(a, "add", "~/w/new")).toThrow("There is no folder");
  const made = r.folder("w/new");
  r.f.belongs.change(a, "add", "~/w/new");
  expect(project(r, a)!.folders).toContain(made);
});

test("a link to another project's folder is that folder, so it doesn't become a second project's", () => {
  const { r, a, boats } = world(), before = all(r);
  symlinkSync(boats, join(r.home, "link"));
  expect(() => r.f.belongs.change(a, "add", "~/link")).toThrow("“Boats”");
  expect(all(r)).toBe(before);
});

// ---- from another project ----

test("another project's folder changes nothing until that is said, then brings that project's topics there and no others", async () => {
  const { r, boats, oars, a, b, topic, of } = world(), c = r.store.project("Crew").id, deep = r.folder("w/boats/hull"), tree = worktree(r, join(boats, ".git"), "trees/boats");
  const come = [topic("Top", b, boats), topic("Hull", b, deep), topic("Tree", b, tree), topic("Cleared", b, boats, 5)], stay = topic("Oars", b, oars), third = topic("Crew's", c, boats);
  r.f.belongs.change(b, "home", "~/w/boats");
  const before = all(r);
  for (const path of [boats, deep, tree]) {
    let why = "";
    try { r.f.belongs.change(a, "add", path); } catch (e) { why = (e as Error).message; }
    expect(why).toContain("~/w/boats belongs to “Boats” now");
    expect(why).toMatch(/\b3 topics\b/);
    expect(why).not.toContain("go away");
  }
  expect(all(r)).toBe(before);
  r.f.belongs.change(a, "add", tree, true);
  expect([come.map(of), of(stay), of(third)]).toEqual([[a, a, a, a], b, c]);
  expect([project(r, a), project(r, b)]).toMatchObject([{ folders: [join(r.home, "w/lake"), boats], home: "" }, { folders: [oars], home: "" }]);
  expect(await lands(r, tree)).toBe(a);
});

test("a mark on a folder that stays outlasts the loss of another one", () => {
  const { r, oars, a, b } = world();
  r.f.belongs.change(b, "home", "~/w/oars");
  r.f.belongs.change(a, "add", "~/w/boats", true);
  expect(project(r, b)).toMatchObject({ folders: [oars], home: oars });
});

test("a project left with nothing is gone, and the sidebar, its tasks and what Whistle brings go on without it", () => {
  const { r, oars, boats, a, b, topic, names } = world(), c = r.store.project("Crew").id, page = new Page(r.f);
  topic("Hull", b, boats); topic("Lake", a, join(r.home, "w/lake")); topic("Crew's", c, "");
  expect(r.store.setTask({ source: "labd", ref: "1" }, { title: "Build the hull", project: b }).ok).toBe(true);
  r.f.tidy.arrange([c, b, a]); r.f.tidy.star(b, true); r.f.tidy.star(c, true); r.f.tidy.rename(b, "Fleet");
  r.f.belongs.change(a, "add", "~/w/boats", true);
  expect(names()).toEqual(["Crew", "Fleet", "Lake"]);
  expect(() => r.f.belongs.change(a, "add", "~/w/oars")).toThrow("“Fleet” would then be empty and go away");
  r.f.belongs.change(a, "add", "~/w/oars", true);
  expect(names()).toEqual(["Crew", "Lake"]);
  expect(r.store.tasks({}).map(t => [t.title, t.project])).toEqual([["Build the hull", a]]);
  const kept = page.kept(), side = plan({ ...kept, agents: [], standing: {} }, { open: "", folds: {}, hide: false, moving: "", order: null, fresh: "", naming: "" });
  expect([...side.projects, ...side.quiet].map((g: { id: string }) => g.id)).toEqual([c, a]);
  expect(kept.projects.map(p => [p.id, p.star])).toEqual([[c, true], [a, false]]);
  // The page may still send the order it had.
  r.f.tidy.arrange([a, b, c]);
  expect(page.kept().order).toEqual([a, c]);
  expect([comesOver(r, "w1", boats), comesOver(r, "w2", oars)]).toEqual([a, a]);
  expect(names()).toEqual(["Crew", "Lake"]);
});

test("a project that loses its last folder stays while it has a topic, also a cleared one", () => {
  for (const closed of [0, 5]) {
    const { r, a, b, topic, of } = world(), left = topic("Elsewhere", b, r.folder("w/else"), closed);
    r.f.belongs.change(a, "add", "~/w/boats", true);
    let why = "";
    try { r.f.belongs.change(a, "add", "~/w/oars"); } catch (e) { why = (e as Error).message; }
    expect(why).toContain("Boats");
    expect(why).not.toContain("go away");
    r.f.belongs.change(a, "add", "~/w/oars", true);
    expect([of(left), project(r, b)?.folders]).toEqual([b, []]);
  }
});

// ---- taking away ----

test("a folder taken away leaves its topics and takes the mark along, and what starts there later is another project's", async () => {
  const { r, boats, oars, b, topic, of } = world(), t = topic("Oars", b, oars), tree = worktree(r, join(oars, ".git"), "trees/oars");
  r.f.belongs.change(b, "home", "~/w/oars");
  expect(project(r, b)!.home).toBe(oars);
  r.f.belongs.change(b, "drop", tree);
  expect([of(t), project(r, b)]).toMatchObject([b, { folders: [boats], home: "" }]);
  const later = await lands(r, oars);
  expect([!!later, later === b, of(t)]).toEqual([true, false, b]);
  expect(project(r, b)!.folders).toEqual([boats]);
});

test("a folder called like its project can't be taken away, in any case, but can once the project has another name", async () => {
  const { r, a, boats, b } = world(), before = all(r);
  expect(() => r.f.belongs.change(b, "drop", "~/w/boats")).toThrow("Rename the project first");
  expect(() => r.f.belongs.change(a, "drop", "~/w/boats")).toThrow("doesn't have the folder");
  expect(all(r)).toBe(before);
  r.f.tidy.rename(b, "Fleet");
  r.f.belongs.change(b, "drop", "~/w/boats");
  expect(await lands(r, boats)).not.toBe(b);
});

test("a repository without a working copy, taken away, doesn't get its new work back into the project", async () => {
  const { r } = world(), bare = r.folder("w/pier.git"), tree = worktree(r, bare, "trees/pier"), id = await lands(r, tree);
  expect(project(r, id)).toMatchObject({ name: "pier", folders: [bare] });
  // Refused, or done for good.
  try { r.f.belongs.change(id, "drop", tree); } catch { expect(project(r, id)!.folders).toEqual([bare]); return; }
  expect(await lands(r, tree)).not.toBe(id);
});

test("a project whose last folder is taken away and that has no topics is gone", () => {
  const { r, a, names } = world();
  r.f.tidy.rename(a, "Water");
  r.f.belongs.change(a, "drop", "~/w/lake");
  expect(names()).toEqual(["Boats"]);
});

// ---- the mark, and the assistant's tool ----

test("asked for in words, the mark is set only on a folder the project has, new work begins there, and empty takes it off", async () => {
  const { r, lake, boats, oars, b, topic } = world();
  topic("Hull", b, boats);
  let hull = "";
  const from = async (title: string) => {
    expect((await calls(r, p => [["start", { title, goal: "It is done", from: (hull ||= p.name("K", "Hull")) }]]))[0]).toMatch(/^Done/);
    return r.agents.started.at(-1)!.folder;
  };
  const home = (folder: string) => calls(r, () => [["folder", { project: "boats", change: "home", folder }]]);
  expect(await from("Before")).toBe(boats);
  const before = all(r);
  for (const not of [lake, r.folder("w/else")]) expect((await home(not))[0]).toMatch(/^Not done.*doesn't have the folder/);
  expect(all(r)).toBe(before);
  expect(await home("~/w/oars")).toEqual(["Done."]);
  expect([project(r, b)!.home, await from("Marked")]).toEqual([oars, oars]);
  expect(await home("")).toEqual(["Done."]);
  expect([project(r, b)!.home, await from("Unmarked")]).toEqual(["", boats]);
});

test("the assistant adds, moves and drops a folder with a line for each, and is told that another project's needs move", async () => {
  const { r, lake, boats, oars, a, b, topic, of } = world(), t = topic("Hull", b, boats), lines = () => r.acts("done").filter(m => m.chat === "").map(m => m.text);
  const input = (more: object) => (): [string, Record<string, unknown>][] => [["folder", { project: "Lake", folder: "~/w/boats", change: "add", ...more }]];
  const [no] = await calls(r, input({}));
  expect(no).toMatch(/^Not done.*“Boats”.*\bmove\b/s);
  expect([of(t), lines()]).toEqual([b, []]);
  // By the short name it was given.
  expect(await calls(r, p => [["folder", { project: "Lake", folder: p.name("F", boats), change: "add", move: true }]])).toEqual(["Done."]);
  expect([of(t), project(r, a)!.folders, project(r, b)!.folders]).toEqual([a, [lake, boats], [oars]]);
  expect(await calls(r, input({ change: "drop" }))).toEqual(["Done."]);
  expect(project(r, a)!.folders).toEqual([lake]);
  expect(lines()).toHaveLength(2);
  for (const l of lines()) { expect(l).toContain("~/w/boats"); expect(l).toContain("Lake"); }
});

test("a folder call in a brief, or with something wrong in it, is refused and changes nothing", async () => {
  const { r, a, b, boats, topic } = world();
  topic("Hull", b, boats); r.folder("w/pier");
  r.f.belongs.change(a, "home", "~/w/lake");
  const before = all(r), good = { project: "Lake", folder: "~/w/pier", change: "add" };
  const wrong = [{ ...good, project: "" }, { ...good, project: "Lak" }, { ...good, folder: "" }, { ...good, folder: "pier" }, { ...good, folder: "F99" }, { ...good, folder: "~pier" }, { ...good, folder: 7 }, { ...good, change: "" }, { ...good, change: "ADD" }, { ...good, change: "remove" },
    { ...good, change: "drop", folder: "" }, { ...good, folder: "~/w/boats", move: "yes" }];
  const said = await calls(r, () => wrong.map(i => ["folder", i]));
  expect(said).toHaveLength(wrong.length);
  for (const [i, s] of said.entries()) expect([wrong[i], s]).toEqual([wrong[i], expect.stringMatching(/^Not done/)]);
  const [brief] = await calls(r, () => [["folder", good]], "brief");
  expect(brief).toMatch(/^Not done/);
  expect(all(r)).toBe(before);
});

test("a folder that is no text doesn't take the mark off", async () => {
  const { r, a, lake } = world();
  r.f.belongs.change(a, "home", "~/w/lake");
  const [said] = await calls(r, () => [["folder", { project: "Lake", change: "home", folder: 7 }]]);
  expect([project(r, a)!.home, said]).toEqual([lake, expect.stringMatching(/^Not done/)]);
});
