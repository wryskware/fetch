// Renaming topics and projects, from what was asked for: a name the user gives stays, whoever else has one to offer, and a project's name is only a name, so
// what starts in its folder still comes to it and it keeps its place. The store, the assistant's tools, the import and the folders are real. The page's
// request is in server.test.ts and the field in the sidebar in side-drawn.test.ts; keys, focus and the menu itself need a browser.
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error the page is plain JavaScript, without types
import { plan } from "../web/side.js";
import { importAll } from "./import/import";
import { Page } from "./page";
import { cleanUp, rig, type Play, type Rig } from "./testing/fetch";

setDefaultTimeout(5000);
afterEach(cleanUp);

const title = (r: Rig, id: string) => r.store.topic(id)!.title;
const names = (r: Rig) => r.store.projects().map(p => p.name).sort();
/** One turn that makes these calls. Gives what each was answered. */
async function calls(r: Rig, all: (p: Play) => [string, Record<string, unknown>][], how: "message" | "brief" = "message", words = "see to the names") {
  const said: string[] = [];
  r.model.next = [async p => { for (const [tool, input] of all(p)) said.push(await p.call(tool, input)); return "about: none\nSeen to."; }];
  await (how === "brief" ? r.f.sitDown(true) : r.f.hear(words, null));
  await r.f.idle();
  return said;
}
/** A repository, and a worktree of it that lies elsewhere. */
function repo(r: Rig, path: string) {
  const main = r.folder(path), tree = r.folder(`trees/${path.replaceAll("/", "-")}`), own = r.folder(`${path}/.git/worktrees/tree`);
  writeFileSync(join(own, "commondir"), "../..\n");
  writeFileSync(join(tree, ".git"), `gitdir: ${own}\n`);
  return { main, tree };
}
/** A topic as Whistle keeps it, brought over. */
function fromWhistle(r: Rig, id: string, title: string, cwd: string, more: object = {}) {
  const dir = process.env.WHISTLE_STATE!, at = new Date(r.clock.now).toISOString();
  mkdirSync(join(dir, "topics"), { recursive: true });
  writeFileSync(join(dir, "topics", `${id}.json`), JSON.stringify({ id, created: at, title, title_by: "auto", sessions: [{ pane: 3, headless: null, provider: "claude", session: `s-${id}`, workspace: null, cwd, title, joined: at }], ...more }));
  importAll(r.store, { whistle: dir, fetch: join(dir, "no-old-fetch") });
}
/** The topic a start in this folder makes, by the assistant's own tool. */
async function started(r: Rig, folder: string) {
  const [said] = await calls(r, () => [["start", { title: "New work", goal: "It is done", folder }]], "message", `start something in ${folder}`);
  expect(said).toMatch(/^Done/);
  return r.store.topics().find(t => t.folder === folder)!;
}

// ---- topics ----

for (const how of ["message", "brief"] as const)
  test(`a name the user gave a topic outlasts its session's name and the assistant's lines in a ${how}, which change the rest and are told so`, async () => {
    const r = rig(), on = (session: string, name: string) => r.store.agent(r.store.seen({ provider: "claude", session, name }).id)!.topic;
    const lake = on("a", "lake session"), site = on("b", "site session");
    r.f.tidy.rename(lake, "Boat race");
    on("a", "another session name"); on("b", "site session, later");
    expect([title(r, lake), title(r, site)]).toEqual(["Boat race", "site session, later"]);
    const [said] = await calls(r, p => [["lines", { topics: [{ topic: p.name("K", "Boat race"), title: "Regatta", status: "Half done" }, { topic: p.name("K", "site session, later"), title: "Site rebuild" }] }]], how);
    expect(r.store.topic(lake)).toMatchObject({ title: "Boat race", status: "Half done" });
    expect(title(r, site)).toBe("Site rebuild");
    expect(said).toContain("Boat race");
    expect(said).not.toContain("Site rebuild");
    r.f.tidy.rename(lake, "Night race");
    expect(title(r, lake)).toBe("Night race");
  });

test("a topic nobody renamed goes on taking Whistle's titles", () => {
  const r = rig();
  fromWhistle(r, "t1", "Lake", "/nowhere/lake");
  fromWhistle(r, "t1", "Lake survey", "/nowhere/lake");
  expect(title(r, "t1")).toBe("Lake survey");
});
for (const [what, given] of [["another name", ["Boat race"]], ["another name and then the first one again", ["Boat race", "Lake"]], ["the very name it had", ["Lake"]]] as const)
  test(`a topic the user gave ${what} keeps it when Whistle has a new title`, () => {
    const r = rig();
    fromWhistle(r, "t1", "Lake", "/nowhere/lake");
    for (const name of given) r.f.tidy.rename("t1", name);
    fromWhistle(r, "t1", "Lake survey", "/nowhere/lake");
    expect(title(r, "t1")).toBe(given.at(-1)!);
  });

// ---- the assistant's tool ----

test("asked for in words, a topic the user had named and a project get their names, each with a line in the conversation", async () => {
  const r = rig(), lake = r.topic("Lake survey").id, harbour = r.store.project("harbour", "/w/harbour").id, now = () => r.store.projects().find(p => p.id === harbour)!.name;
  await calls(r, p => [["rename", { topic: p.name("K", "Lake survey"), name: "Boat race" }], ["rename", { project: "Harbour", name: "The port" }]]);
  expect([title(r, lake), now()]).toEqual(["Boat race", "The port"]);
  const lines = r.acts("done").filter(m => m.chat === "").map(m => `${m.text} ${m.data.detail}`);
  expect(lines).toHaveLength(2);
  for (const [i, words] of [["Lake survey", "Boat race"], ["harbour", "The port"]].entries()) for (const w of words) expect(lines[i]).toContain(w);
  // By what it is called now, and by its folder's name.
  await calls(r, () => [["rename", { project: "the port", name: "Quay" }]]);
  expect(now()).toBe("Quay");
  await calls(r, () => [["rename", { project: "harbour", name: "Pier" }]]);
  expect(now()).toBe("Pier");
  // The name is the user's: a title of the assistant's own doesn't take its place.
  await calls(r, p => [["lines", { topics: [{ topic: p.name("K", "Boat race"), title: "Regatta" }] }]]);
  expect(title(r, lake)).toBe("Boat race");
});

test("a rename that names nothing there is, or two things, or has no fit name, and any in a brief, is refused and changes nothing", async () => {
  const r = rig();
  r.topic("Lake survey");
  r.store.project("harbour", "/w/harbour"); r.store.project("attic", "/w/attic");
  const state = () => JSON.stringify([r.store.topics(), r.store.projects(), r.acts()]), before = state();
  const wrong = (p: Play): [string, Record<string, unknown>][] => { const topic = p.name("K", "Lake survey"); return ([
    { topic: "K99", name: "X" }, { topic: "Lake survey", name: "X" }, { project: "harb", name: "X" }, { project: "w", name: "X" }, { name: "X" }, { topic, project: "harbour", name: "X" },
    { topic }, { topic, name: "  " }, { topic, name: 7 }, { topic, name: "x".repeat(5000) }, { project: "harbour", name: "" }, { project: "harbour", name: "ATTIC" },
  ] as Record<string, unknown>[]).map(input => ["rename", input]); };
  const said = await calls(r, wrong);
  expect(said).toHaveLength(12);
  for (const [i, s] of said.entries()) expect([i, s]).toEqual([i, expect.stringMatching(/^Not done/)]);
  expect(state()).toBe(before);
  const brief = await calls(r, p => [["rename", { topic: p.name("K", "Lake survey"), name: "X" }], ["rename", { project: "harbour", name: "X" }]], "brief");
  expect(brief).toHaveLength(2);
  for (const s of brief) expect(s).toMatch(/^Not done/);
  expect(state()).toBe(before);
});

test("a rename after which the assistant says nothing more is not called nothing done", async () => {
  const r = rig(), lake = r.topic("Lake survey").id;
  r.model.next = [async p => { await p.call("rename", { topic: p.name("K", "Lake survey"), name: "Boat race" }); }];
  await r.f.hear("call it boat race", null);
  expect(title(r, lake)).toBe("Boat race");
  for (const m of r.replies()) expect(m.text).not.toMatch(/nothing was (done|sent)/i);
});

// ---- projects ----

test("what starts in a renamed project's folder or a worktree of it, or comes from Whistle, lands in it, and no second project appears", async () => {
  const r = rig(), { main, tree } = repo(r, "code/harbour"), first = await started(r, main), id = first.project;
  expect(names(r)).toEqual(["harbour"]);
  r.f.tidy.rename(id, "The port");
  expect(title(r, first.id)).toBe("New work");
  const deep = r.folder("code/harbour/src");
  expect([(await started(r, tree)).project, (await started(r, deep)).project]).toEqual([id, id]);
  fromWhistle(r, "w1", "From Whistle", main); fromWhistle(r, "w2", "From its worktree", tree);
  expect(["w1", "w2"].map(t => r.store.topic(t)!.project)).toEqual([id, id]);
  // The assistant knows it by its folder's name, too.
  const loose = r.topic("Lake survey").id;
  await calls(r, p => [["lines", { topics: [{ topic: p.name("K", "Lake survey"), project: "Harbour" }] }]]);
  expect(r.store.topic(loose)!.project).toBe(id);
  expect(names(r)).toEqual(["The port"]);
});

test("another folder with the same last part as a renamed project's gets a project of its own, by a start and from Whistle", async () => {
  for (const way of ["start", "whistle"]) {
    const r = rig(), port = (await started(r, repo(r, "code/harbour").main)).project, { main } = repo(r, "old/harbour");
    r.f.tidy.rename(port, "The port");
    if (way === "whistle") fromWhistle(r, "w1", "From Whistle", main); else await started(r, main);
    const other = r.store.topics().find(t => t.folder === main)!.project;
    expect([way, !!other, other === port]).toEqual([way, true, false]);
    expect(r.store.projects().find(p => p.id === port)!.folders).not.toContain(main);
    expect(names(r)).toEqual(["The port", "harbour"]);
  }
});

test("a project can't take another's name in other case or spaces, but its own; extra spaces go", () => {
  const r = rig(), harbour = r.store.project("harbour", "/w/harbour").id, now = () => r.store.projects().find(p => p.id === harbour)!.name;
  r.store.project("attic", "/w/attic");
  for (const taken of ["Attic", "  ATTIC "]) expect(() => r.f.tidy.rename(harbour, taken)).toThrow(/attic/);
  r.f.tidy.rename(harbour, "HARBOUR");
  expect(now()).toBe("HARBOUR");
  r.f.tidy.rename(harbour, "  The   port ");
  expect(now()).toBe("The port");
});

test("extra spaces from the assistant make no second project of a renamed one", async () => {
  const r = rig(), harbour = r.store.project("harbour", "/w/harbour").id, lake = r.topic("Lake survey").id;
  r.f.tidy.rename(harbour, "The port");
  await calls(r, p => [["lines", { topics: [{ topic: p.name("K", "Lake survey"), project: "the  port" }] }]]);
  expect([r.store.topic(lake)!.project, names(r)]).toEqual([harbour, ["The port"]]);
});
test("a name is taken also by a project whose folder has two spaces in its name", () => {
  const r = rig(), harbour = r.store.project("harbour", "/w/harbour").id;
  r.store.project("big  lake", "/w/big  lake");
  expect(() => r.f.tidy.rename(harbour, "Big lake")).toThrow();
});

/** The projects as the sidebar has them, by id. */
const places = (r: Rig) => { const page = new Page(r.f), p = plan({ ...page.kept(), ...page.live() }, { open: "", folds: {}, hide: false, moving: "" }, r.clock.now); return [...p.projects, ...p.quiet].map((g: { id: string }) => g.id); };
for (const [what, made] of [["with folders", [["attic", "/w/attic"], ["harbour", "/w/harbour"], ["site", "/w/site"]]], ["the assistant made, without a folder", [["attic", ""], ["harbour", ""], ["site", ""]]]] as const)
  test(`projects ${what} keep their places over a rename: untouched, with a star, and as the user put them`, () => {
    const r = rig(), ids = made.map(([name, folder]) => r.store.project(name, folder).id), [attic, harbour, site] = ids as [string, string, string];
    for (const project of ids) r.store.makeTopic({ title: `In ${project}`, project });
    const stays = (order: string[]) => { for (const name of ["Zebra", "Aardvark", "middle"]) { r.f.tidy.rename(harbour, name); expect([name, places(r)]).toEqual([name, order]); } };
    expect(places(r)).toEqual([attic, harbour, site]);
    stays([attic, harbour, site]);
    r.f.tidy.star(harbour, true);
    stays([harbour, attic, site]);
    r.f.tidy.star(harbour, false);
    r.f.tidy.arrange([site, harbour, attic]);
    stays([site, harbour, attic]);
  });
