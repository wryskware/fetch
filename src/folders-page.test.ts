// A project's folders on the page: the two requests over real HTTP, and the sheet (`web/folders.js`) in the made-up page of `testing/page-dom.ts`, with a
// server written by hand so that its answers can be late. How it looks, and the keys, need a browser.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error the page is plain JavaScript, without types
import { folders } from "../web/folders.js";
import { cleanUp, deferred, rig, settle } from "./testing/page-rig";
import { element, useDom, within, wordsIn, type Element } from "./testing/page-dom";

afterEach(cleanUp);

// ---- the requests ----

function served() {
  const r = rig(), at = (p: string) => { const f = join(r.dir, "home", p); mkdirSync(join(f, ".git"), { recursive: true }); return f; };
  const lake = at("w/lake"), boats = at("w/boats"), a = r.store.project("Lake", lake).id, b = r.store.project("Boats", boats).id, hull = r.store.makeTopic({ title: "Hull", project: b, folder: boats }).id;
  return { r, p: r.open(), a, b, hull, all: () => JSON.stringify([r.store.projects(), r.store.topics()]) };
}

test("the folders are told and changed only for the page itself", async () => {
  const { p, a, all } = served(), before = all(), path = `/folders?project=${a}`, add = { project: a, do: "add", path: "~/w/boats", move: true };
  for (const cookie of ["", `fetch_${p.server.port}=wrong`]) expect([(await p.get(path, { Cookie: cookie })).status, (await p.post("/folders", add, { Cookie: cookie })).status]).toEqual([403, 403]);
  for (const h of [{ Origin: "" }, { Origin: "http://elsewhere.example" }, { "Content-Type": "text/plain" }]) expect((await p.post("/folders", add, h as unknown as Record<string, string>)).status).toBe(403);
  expect(all()).toBe(before);
});

test("a change is answered with how the folders are now; one a go would overcome says so, and any other refusal doesn't", async () => {
  const { r, p, a, b, hull, all } = served(), before = all(), post = async (body: object) => { const x = await p.post("/folders", body); return [x.ok, await x.json()] as [boolean, any]; };
  expect(await p.json(`/folders?project=${a}`)).toMatchObject({ id: a, name: "Lake", folders: [{ path: "~/w/lake", topics: 0, home: false, gone: false }], others: [{ path: "~/w/boats", of: "Boats" }] });
  const add = { project: a, do: "add", path: "~/w/boats" };
  // Only a true go is one.
  for (const move of [undefined, false, "true", 1]) expect(await post({ ...add, move })).toEqual([false, { error: expect.stringContaining("Boats"), moves: true }]);
  for (const body of [{ ...add, path: "~/nowhere", move: true }, { ...add, project: "gone", move: true }, { ...add, do: "join" }, { project: a, do: "drop", path: "~/w/lake" }]) {
    const [ok, said] = await post(body);
    expect([body, ok, !!said.error, !!said.moves]).toEqual([body, false, true, false]);
  }
  expect(all()).toBe(before);
  expect(await post({ ...add, move: true })).toEqual([true, { ok: true, now: expect.objectContaining({ id: a, folders: [expect.objectContaining({ path: "~/w/lake" }), expect.objectContaining({ path: "~/w/boats", topics: 1 })] }) }]);
  expect([r.store.topic(hull)!.project, r.store.projects().map(x => x.id).includes(b)]).toEqual([a, false]);
});

test("asked for the folders of a project that is gone, the server says so in words the page can show", async () => {
  const x = await served().p.get("/folders?project=gone");
  expect([x.ok, await x.json().catch(() => null)]).toEqual([false, { error: expect.stringContaining("gone") }]);
});

// ---- the sheet ----

let noDom = () => {}, css: PropertyDescriptor | undefined;
beforeEach(() => {
  noDom = useDom();
  css = Object.getOwnPropertyDescriptor(globalThis, "CSS");
  Object.defineProperty(globalThis, "CSS", { configurable: true, value: { escape: (s: string) => s.replace(/[^\w-]/g, "\\$&") } });
});
afterEach(() => { noDom(); if (css) Object.defineProperty(globalThis, "CSS", css); else delete (globalThis as { CSS?: unknown }).CSS; });

type Field = Element & { value?: string; hidden?: boolean };
const one = (path: string, more: object = {}) => ({ path, topics: 1, home: false, gone: false, ...more });
const state = (id: string, name: string, paths: string[]) => ({ id, name, folders: paths.map(p => one(p)), others: [{ path: "~/w/boats", of: "Boats" }] });
const LAKE = state("a", "Lake", ["~/w/lake"]);
const another = () => { throw Object.assign(Error("~/w/boats belongs to “Boats” now."), { moves: true }); };
/** The sheet over a server that answers changes with `turns`, one each, and tells any project's folders by `looks`. */
function sheet(turns: ((body: any) => unknown)[] = [], looks: (path: string) => unknown = () => LAKE) {
  const sent: any[] = [], box = Object.assign(element("dialog"), { showModal() {}, close() {} });
  const open = folders(box, { ask: async (path: string, body?: object) => { if (!body) return looks(path); sent.push(body); return turns.shift()!(body); } }) as (p: { id: string; name: string }) => Promise<void>;
  const find = (what: string, so: (e: Element) => boolean) => { const e = within(box).find(so); if (!e) throw Error(`there is no ${what}`); return e as Field; };
  const button = (label: string) => find(`button ${label}`, e => e.localName === "button" && (wordsIn(e) === label || e.getAttribute("aria-label") === label));
  return {
    box, open, sent, button,
    field: () => find("field", e => e.getAttribute("data-f") === "add"),
    type(words: string) { const f = this.field(); f.value = words; f.fire("input"); },
    submit() { find("form", e => e.localName === "form").fire("submit"); },
    alert: () => wordsIn(find("alert", e => e.getAttribute("role") === "alert")),
    paths: () => within(box).filter(e => e.localName === "b").map(wordsIn),
  };
}

test("what is typed survives a refusal, and is gone once the folder is added", async () => {
  const s = sheet([() => { throw Error("There is no folder ~/w/pierr."); }, () => ({ now: state("a", "Lake", ["~/w/lake", "~/w/pier"]) })]);
  await s.open(LAKE);
  s.type("~/w/pierr"); s.submit(); await settle();
  expect([s.field().value, s.alert(), s.button("Move it here").hidden]).toEqual(["~/w/pierr", "There is no folder ~/w/pierr.", true]);
  s.type("~/w/pier"); s.submit(); await settle();
  expect(s.sent).toEqual([{ project: "a", do: "add", path: "~/w/pierr", move: false }, { project: "a", do: "add", path: "~/w/pier", move: false }]);
  expect([s.field().value, s.alert(), s.paths()]).toEqual(["", "", ["~/w/lake", "~/w/pier", "No fixed folder"]]);
});

test("the go moves the folder that was asked about, not what was typed while the answer was on its way", async () => {
  const late = deferred(), s = sheet([async () => { await late.promise; another(); }, () => ({ now: LAKE })]);
  await s.open(LAKE);
  s.type("~/w/boats"); s.submit();
  s.type("~/w/oars");
  late.resolve(); await settle();
  expect([s.field().value, s.button("Move it here").hidden]).toEqual(["~/w/oars", false]);
  s.button("Move it here").click(); await settle();
  expect(s.sent[1]).toEqual({ project: "a", do: "add", path: "~/w/boats", move: true });
});

test("typing another folder after the question takes the go away, so it can't move either", async () => {
  const s = sheet([another]);
  await s.open(LAKE);
  s.type("~/w/boats"); s.submit(); await settle();
  s.type("~/w/oars");
  expect(s.button("Move it here").hidden).toBe(true);
  s.button("Move it here").click(); await settle();
  expect(s.sent).toHaveLength(1);
});

test("two quick presses change once, for adding, the go and taking away", async () => {
  const s = sheet([another, () => ({ now: state("a", "Lake", ["~/w/lake", "~/w/boats"]) }), () => ({ now: LAKE })]);
  await s.open(LAKE);
  s.type("~/w/boats"); s.submit(); s.submit(); await settle();
  expect(s.sent).toHaveLength(1);
  s.button("Move it here").click(); s.button("Move it here").click(); await settle();
  expect(s.sent).toHaveLength(2);
  s.button("Take away ~/w/boats").click(); s.button("Take away ~/w/boats").click(); await settle();
  expect(s.sent.slice(2)).toEqual([{ project: "a", do: "drop", path: "~/w/boats" }]);
});

test("folder and project names with markup in them are text", async () => {
  const odd = `~/w/<img src=x onerror="go()">`, s = sheet([], () => ({ ...state("a", odd, [odd]), others: [{ path: odd, of: odd }] }));
  await s.open({ id: "a", name: odd });
  expect(within(s.box).filter(e => e.localName === "img")).toEqual([]);
  expect(s.paths()[0]).toBe(odd);
  expect(within(s.box).some(e => e.localName === "h2" && wordsIn(e).includes(odd))).toBe(true);
});

test("an answer that comes after the sheet was opened for another project doesn't put the first one's folders there", async () => {
  const late = deferred(), s = sheet([async () => { await late.promise; return { now: state("a", "Lake", ["~/w/lake", "~/w/pier"]) }; }, () => ({ now: LAKE })], path => (path.endsWith("=b") ? state("b", "Crew", ["~/w/crew"]) : LAKE));
  await s.open(LAKE);
  s.type("~/w/pier"); s.submit();
  await s.open({ id: "b", name: "Crew" });
  late.resolve(); await settle();
  expect(s.paths()).toEqual(["~/w/crew", "No fixed folder"]);
  s.type("~/w/oars"); s.submit(); await settle();
  expect(s.sent[1]).toMatchObject({ project: "b", path: "~/w/oars" });
});
