// What the page shows of the work a planning thread watches over: where a piece's card stands, what the planner answered, reports, and how far a piece is.
// Expectations come from docs/planning.md ("Watching over the work", "What reaches the user, and where") and docs/page.md ("Planning threads"), not from the code.
// The store, Fetch and its server are real; the agents only record. The page is the real `web/app.js` over made-up elements, fed by that server. How it looks needs a browser.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import { Stack } from "../web/stack.js";
import { answer, ask, check, letThrough, passOn, report } from "./oversee";
import { finish, go, points, write, type Written } from "./plan";
import type { Ask } from "./store/store";
import type { Id } from "./store/types";
import { element, within, wordsIn, type Element } from "./testing/page-dom";
import { atEnd, cleanUp, picture, rig, settle, until } from "./testing/page-rig";

setDefaultTimeout(8000);
afterEach(cleanUp);
const good = <T extends { ok: boolean }>(r: T) => { if (!r.ok) throw Error(JSON.stringify(r)); return r as Extract<T, { ok: true }>; };
type Line = Record<string, any>;

// ---- a thread with work under way ----

const DECISION = "The hull is oak";
/** The thread "Boat" with a planner at rest, its pieces "Build the hull" and "Sew the sails" with an agent each, and the topic "Keyboard", which is no piece of anything. */
async function world() {
  const r = rig(), s = r.store, c = r.open(), boat = r.fetch.planning.open(s.project("Harbour", "/w/lake").id);
  const me = s.agent(r.agents.add("planner", boat))!, hull = r.topic("Hull"), sails = r.topic("Sails"), other = r.topic("Keyboard");
  const plan: Written = { goal: "A boat that floats", title: "Boat", decided: [{ text: DECISION, why: "It lasts" }], piece: [{ text: "Build the hull", done: "It floats", goes: hull.id }, { text: "Sew the sails", done: "They hold wind", goes: sails.id }] };
  good(write(s, boat, plan));
  const w = {
    r, s, c, boat, me, hull, sails, other,
    piece: (n: number) => points(s, boat).find(p => p.list === "piece" && p.n === n)!,
    /** An agent asks, by the way every question comes in. */
    asks(agent: Id, more: Partial<Ask> = {}) { r.clock.now += 1000; return good(ask(s, agent, { kind: "direction", text: "Oak or pine?", options: [{ label: "A", line: "take oak" }, { label: "B", line: "take pine" }], ...more })).id; },
    /** A question of a piece that is the user's now, with the planner's word on it. */
    passed(agent: Id, note = "Pine is cheaper.") { const id = w.asks(agent); good(passOn(s, me, id, note)); return id; },
    answers(id: Id, words = "") { r.clock.now += 1000; good(answer(s, me, id, { by: "D1", option: "A", words })); return s.chat(boat).findLast(m => m.data.answered === id)!; },
    reports(agent: Id, text: string, more: Partial<Parameters<typeof report>[2]> = {}) { r.clock.now += 1000; return good(report(s, agent, { text, ...more })).id; },
    /** What the page has as cards now. */
    cards: () => { const k = r.page.kept(); return [...k.queue, ...k.reports].map(x => x.id); },
    /** The lines of a chat as the page gets them, newest part first until none is earlier. */
    lines(chat: Id) { const all: Line[] = []; for (let p = r.page.lines(chat), n = 0; ; p = r.page.lines(chat, p.floor)) { all.unshift(...(p.entries as Line[])); if (!p.floor) return all; if (++n > 100) throw Error("following the floor does not come to an end"); } },
  };
  r.clock.now += 1000;
  good(go(s, boat, [w.piece(1).id, w.piece(2).id]));
  r.fetch.planning.look();
  await until("both agents have their piece", () => [1, 2].every(n => s.message(w.piece(n).line)?.data.state === "done"));
  r.clock.now += 1000;
  return w;
}
type World = Awaited<ReturnType<typeof world>>;

// ---- the page itself ----

const Made = element("i").constructor as new (tag: string) => Element, VOID = /^(meta|link|img|input|br|hr)$/;
/** An element with what `web/app.js` asks of one beside what `testing/page-dom.ts` has. It has no size and no place. */
class Shown extends Made {
  hidden = false; scrollTop = 0; scrollHeight = 0; clientHeight = 0; clientWidth = 0; offsetHeight = 0; offsetWidth = 0; value = ""; open = false;
  private readonly all: [string, (e: object) => void][] = [];
  constructor(tag: string) { super(tag); Object.assign(this.style, { setProperty() {}, removeProperty() {} }); }
  get parentElement() { return this.parent; }
  get isConnected() { for (let at: Element | null = this; at; at = at.parent) if (at.localName === "body") return true; return false; }
  get classList() {
    const now = () => this.className.split(" ").filter(Boolean), put = (l: string[]) => { this.className = [...new Set(l)].join(" "); };
    return { add: (...c: string[]) => put([...now(), ...c]), remove: (...c: string[]) => put(now().filter(x => !c.includes(x))), contains: (c: string) => now().includes(c), toggle: (c: string, on = !now().includes(c)) => { put(on ? [...now(), c] : now().filter(x => x !== c)); return on; } };
  }
  override addEventListener(what: string, f: (e: object) => void) { this.all.push([what, f]); }
  /** A press, which those around it hear as well. */
  override click() { const e = { type: "click", target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} }; for (let at: Element | null = this; at; at = at.parent) if (at instanceof Shown) for (const [what, f] of at.all) if (what === "click") f(e); }
  // What the made-up elements can't look for, such as `:popover-open`, is not there.
  override matches(by: string) { try { return super.matches(by); } catch { return false; } }
  before(n: Element) { this.parent!.insertBefore(n, this); }
  prepend(n: Element) { this.insertBefore(n, this.firstChild); }
  getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  scrollIntoView() {} scrollTo() {} scrollBy() {} animate() {} select() {} close() {} hidePopover() {}
}
let pages = 0;
/** `web/app.js` in a browser that is made up, on the page as it is served. It hears of everything the way a browser does, and what is pressed goes to the server. */
async function page(w: World) {
  const { c } = w, real = globalThis.fetch, body = new Shown("body"), at = [body], ids = new Map<string, Shown>(), rest: Shown[] = [], html = await (await c.get("/")).text();
  for (const [, shut, tag, more] of html.slice(html.indexOf("<head>")).matchAll(/<(\/?)([a-z][a-z0-9]*)([^>]*)>/g)) {
    if (/^(head|body|title|html|script)$/.test(tag!)) continue;
    if (shut) { at.pop(); continue; }
    const e = new Shown(tag!);
    for (const [, k, v = ""] of more!.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)) { e.setAttribute(k!, v); if (k === "hidden") e.hidden = true; if (k === "id") ids.set(v, e); if (k === "content") Object.assign(e, { content: v }); }
    if (tag === "meta") { rest.push(e); continue; }
    at.at(-1)!.append(e);
    if (!VOID.test(tag!)) at.push(e);
  }
  let busy = 0;
  const timers: Timer[] = [], store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: unknown) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); } }; };
  let focused: Element | null = null, over = false, broke: unknown = null;
  const doc = { body, documentElement: new Shown("html"), title: "", hidden: false, visibilityState: "visible", fullscreenElement: null, wasDiscarded: false, hasFocus: () => true, addEventListener() {}, get activeElement() { return focused; },
    createElement: (t: string) => new Shown(t), createElementNS: (_: string, t: string) => new Shown(t), getElementById: (id: string) => ids.get(id) ?? null,
    querySelector: (by: string) => rest.find(e => e.matches(by)) ?? body.querySelector(by), querySelectorAll: (by: string) => body.querySelectorAll(by) };
  class Watches { observe() {} unobserve() {} disconnect() {} addEventListener() {} postMessage() {} close() {} }
  class Events { onmessage: (e: { data: string }) => void = () => {}; onerror = () => {}; readyState = 1; close() {} constructor() { void (async () => { const line = await c.events(); while (!over) { const v = await line.next(); if (!over) this.onmessage({ data: JSON.stringify(v) }); } })().catch(e => { if (!over) broke = e; }); } }
  const world: Record<string, unknown> = {
    document: doc, window: globalThis, navigator: { userAgent: "test", locks: { request: async () => {}, query: async () => ({ held: [] }) } }, localStorage: store(), sessionStorage: store(), location: { hostname: "127.0.0.1", hash: "", pathname: "/", reload() {} }, history: { replaceState() {} }, matchMedia: (q: string) => ({ matches: q.includes("min-width"), addEventListener() {} }),
    ResizeObserver: Watches, BroadcastChannel: Watches, EventSource: Events, CSS: { escape: (x: string) => x }, getComputedStyle: () => ({}), requestAnimationFrame: (f: () => void) => setTimeout(f, 0), addEventListener() {}, innerWidth: 1600, innerHeight: 900,
    setInterval: (f: () => void, ms: number) => { const t = every(f, ms); timers.push(t); return t; }, setTimeout: (f: () => void, ms?: number) => { const t = once(f, ms); timers.push(t); return t; },
    fetch: async (to: string, o?: RequestInit) => {
      if (typeof to !== "string" || !to.startsWith("/")) return real(to, o);
      busy++;
      try { const r = await (o?.method === "POST" ? c.post(to, String(o.body)) : c.get(to)); return new Response(await r.arrayBuffer(), { status: r.status }); } finally { busy--; }
    },
  }, every = globalThis.setInterval, once = globalThis.setTimeout, was = Object.keys(world).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
  const put = (k: string, d: PropertyDescriptor | undefined) => { if (d) Object.defineProperty(globalThis, k, d); else delete (globalThis as Line)[k]; };
  for (const [k, value] of Object.entries(world)) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value });
  atEnd(async () => { over = true; await until("what the page asked is answered", () => !busy); await settle(); for (const t of timers) clearInterval(t); for (const [k, d] of was) put(k, d); });
  await import(`../web/app.js?page=${++pages}`);
  // The program's own beats are not this page's.
  put("setInterval", was.find(([k]) => k === "setInterval")![1]);
  const $ = (id: string) => ids.get(id)!, inside = (id: string, so: (e: Element) => boolean) => within($(id)).filter(so);
  const p = {
    $, doc,
    says: (id: string) => ($(id).hidden ? "" : wordsIn($(id))),
    /** The card in front, "" for none. */
    card: () => ($("table").hidden ? "" : wordsIn($("face"))),
    acts: () => inside("talk", e => e.className.split(" ").includes("act")),
    button: (e: Element, words: string) => within(e).filter(x => x.localName === "button" && wordsIn(x) === words),
    row: (topic: Id) => inside("topics", e => e.className.split(" ")[0] === "row" && e.dataset.id === topic)[0]!,
    async show(topic: Id, words: string) { if (topic) within(p.row(topic)).find(e => e.className === "name")!.click(); await until(`the chat has ${words}`, () => wordsIn($("title")) !== "Main chat" && wordsIn($("talk")).includes(words)); },
  };
  await until("the page has drawn", () => { if (broke) throw broke; return wordsIn($("topics")).includes("Boat"); });
  return p;
}

/** What stands on the cards of a chat, by the page's own rules for its stack. */
function stack(w: World) {
  const all = new Stack(), hear = () => { const k = w.r.page.kept(); all.heard([], k.queue, k.reports); };
  hear();
  return { all, hear, in(chat: Id): Id[] { all.go(chat); if (all.small) all.open(); return (all.card ? [all.card, ...all.after] : []).map((c: { id: Id }) => c.id); } };
}
const kinds = (w: World) => [["main", ""], ["its topic", w.hull.id], ["its thread", w.boat], ["another piece", w.sails.id], ["another topic", w.other.id]] as const;
/** In which chats this card stands. */
const where = (w: World, id: Id, s = stack(w)) => kinds(w).filter(([, chat]) => s.in(chat).includes(id)).map(([name]) => name);

// ---- where a card stands ----

test("a piece's question and its urgent report stand in the main chat, its own topic's and its thread's; those of a topic that is no piece as before", async () => {
  const w = await world(), q = w.passed(w.hull.agent), urgent = w.reports(w.hull.agent, "It leaks", { urgent: true }), apart = w.asks(w.other.agent, { text: "Which keys?" }), news = w.reports(w.other.agent, "The keys are here");
  expect([q, urgent, apart, news].map(id => where(w, id))).toEqual([["main", "its topic", "its thread"], ["main", "its topic", "its thread"], ["main", "another topic"], ["main", "another topic"]]);
});

for (const from of ["main", "its topic", "its thread"]) {
  test(`a card that was answered in ${from} is gone in all three chats, at once and after the server knows`, async () => {
    const w = await world(), id = w.passed(w.hull.agent), s = stack(w), chat = kinds(w).find(([name]) => name === from)![1];
    s.in(chat);
    s.all.choose("A");
    s.all.take();
    expect(where(w, id, s)).toEqual([]);
    expect((await w.c.post("/pick", { id, label: "A", topic: chat })).status).toBe(200);
    s.all.done(id);
    s.hear();
    expect(where(w, id, s)).toEqual([]);
  });
  test(`a card that was put off in ${from} is away in all three chats`, async () => {
    const w = await world(), id = w.passed(w.hull.agent), s = stack(w), chat = kinds(w).find(([name]) => name === from)![1];
    s.in(chat);
    s.all.putOff();
    expect(where(w, id, s)).toEqual([]);
    expect((await w.c.post("/later", { ids: [id], until: w.r.clock.now + 3600_000 })).status).toBe(200);
    s.all.done(id);
    s.hear();
    expect(where(w, id, s)).toEqual([]);
  });
}

test("a question of a piece that was minimized in the main chat is so in its topic's, and in its thread it is no card but stands in the talk", async () => {
  const w = await world();
  const id = w.passed(w.hull.agent), s = stack(w);
  s.all.talk([w.boat]); // As the page says it: a thread is a direct talk.
  s.all.minimize();
  for (const [chat, cards, asked] of [[w.hull.id, 1, []], [w.boat, 0, [id]], ["", 1, []]] as const) { s.all.go(chat); expect([chat, s.all.card, s.all.folded.of, s.all.asked.map((q: Line) => q.id)]).toEqual([chat, null, cards, [...asked]]); }
});

test("once a piece in a topic that was there before is checked, that topic's next card is no longer the thread's", async () => {
  const w = await world();
  good(finish(w.s, w.hull.id, "It floats.", w.hull.agent));
  expect(where(w, w.passed(w.hull.agent))).toContain("its thread");
  good(check(w.s, w.me, "P1", "I saw it float."));
  expect(where(w, w.asks(w.hull.agent, { text: "What next?" }))).toEqual(["main", "its topic"]);
});

// ---- what is on it ----

test("in the main chat the card names topic and thread, and the planner's word stands on it as markdown, with markup in it as text", async () => {
  const w = await world();
  w.passed(w.hull.agent, "Take **pine**.\n\n- lighter\n\n<img src=x onerror=1> <b>now</b>");
  const p = await page(w);
  await until("a card is in front", () => p.card());
  const links = within(p.$("face")).filter(e => e.dataset.hot).map(wordsIn), notes = within(p.$("face")).filter(e => e.localName === "strong" || e.localName === "li").map(e => [e.localName, wordsIn(e)]);
  expect(links).toEqual(["Hull", "Boat"]);
  expect(notes).toEqual([["strong", "pine"], ["li", "lighter"]]);
  expect(p.card()).toContain("Oak or pine?");
  expect(p.card()).toContain("The planner");
  expect(p.card()).toContain("<img src=x onerror=1> <b>now</b>");
  expect(within(p.$("face")).filter(e => e.localName === "img")).toEqual([]);
  // One of a topic that is no piece names that alone, and nobody's word but its agent's.
  good(w.s.closeQuestion(w.r.page.kept().queue[0]!.id));
  w.asks(w.other.agent, { text: "Which keys?" });
  await until("the other card is in front", () => p.card().includes("Which keys?"));
  expect([within(p.$("face")).filter(e => e.dataset.hot).map(wordsIn), p.card().includes("The planner")]).toEqual([["Keyboard"], false]);
});

// ---- a question the planner has to itself ----

test("a question the planner still has is on no card and counts nowhere, and is the user's when two minutes are over", async () => {
  const w = await world(), id = w.asks(w.hull.agent), p = await page(w);
  const counts = () => within(p.$("topics")).filter(e => e.className === "count").map(wordsIn);
  expect([w.cards(), where(w, id), p.card(), p.says("small"), p.doc.title, counts()]).toEqual([[], [], "", "", "Fetch", []]);
  expect(p.row(w.boat).className).not.toContain("needs");
  for (const topic of [w.boat, w.hull.id]) expect(wordsIn(p.row(topic))).not.toMatch(/you/i);
  w.r.clock.now += 119_000;
  expect(w.cards()).toEqual([]);
  w.r.clock.now += 1000;
  expect([w.cards(), where(w, id)]).toEqual([[id], ["main", "its topic", "its thread"]]);
  expect(w.r.page.live().pieces[w.piece(1).id]!.state).toBe("asks");
});

test("an open page gets the card when that time is over, without anything else happening", async () => {
  const w = await world(), p = await page(w), ahead = w.r.clock.now - Date.now();
  // From here on the clock goes by itself, and the rest of the time is short.
  Object.defineProperty(w.r.clock, "now", { get: () => Date.now() + ahead, set() {} });
  const id = good(ask(w.s, w.hull.agent, { kind: "look", text: "Which blue?" })).id;
  w.s.holdBack(id, w.r.clock.now + 1000);
  await until("the piece says that its agent asks", () => wordsIn(p.$("topics")).includes("Asks the planner"));
  expect([p.card(), p.doc.title]).toEqual(["", "Fetch"]);
  await until("the card is there", () => p.card().includes("Which blue?"));
  expect([p.doc.title, wordsIn(p.row(w.hull.id))]).toEqual(["(1) Fetch", expect.stringContaining("Asks you")]);
});

test("a task of a piece doesn't wait for the user while only the planner has its agent's question", async () => {
  const w = await world();
  good(w.s.setTask({ source: "agent" }, { title: "Bend the planks", topic: w.hull.id, agent: w.hull.agent, steps: [{ text: "Steam them", done: false }] }));
  const id = w.asks(w.hull.agent), p = await page(w), row = () => wordsIn(p.row(w.hull.id));
  expect(row()).toContain("Bend the planks");
  expect(row()).not.toContain("waits for you");
  good(passOn(w.s, w.me, id, "Pine."));
  await until("the task waits for the user", () => row().includes("waits for you"));
});

// ---- what the planner answered ----

test("what the planner answered is one line in the thread, with the decision and Undo, that opens to question and answer; nothing in the main chat", async () => {
  const w = await world(), id = w.asks(w.hull.agent), before = w.lines("").length;
  w.answers(id, "**Oak** it is");
  expect([w.cards(), w.lines("").length, w.r.page.day().length]).toEqual([[], before, before]);
  const p = await page(w);
  await p.show(w.boat, "Answered");
  const [line, ...more] = p.acts().filter(e => wordsIn(e).includes("Oak or pine?"));
  expect([more, p.button(line!, "Undo").length]).toEqual([[], 1]);
  const summary = within(line!).find(e => e.localName === "summary")!;
  expect(wordsIn(summary)).toContain("The hull is oak");
  expect(wordsIn(line!)).toContain("take oak");
});

test("in the piece's own chat the settled question says that a decision in the plan answered it; one the user answered doesn't", async () => {
  const w = await world();
  w.answers(w.asks(w.hull.agent));
  const theirs = w.passed(w.hull.agent);
  w.r.clock.now += 1000;
  w.r.fetch.pick(theirs, { label: "B" });
  const p = await page(w);
  await p.show(w.hull.id, "Oak or pine?");
  const settled = within(p.$("talk")).filter(e => e.className === "settled").map(wordsIn);
  expect(settled).toEqual([expect.stringMatching(/take oak.*by your decision .*The hull is oak/), expect.stringContaining("take pine")]);
  expect(settled[1]).not.toContain("decision");
});

test("after Undo the line says so and has no second Undo, and the question stands in the talk anew and names the decision which had answered it", async () => {
  const w = await world(), old = w.asks(w.hull.agent), line = w.answers(old), p = await page(w);
  await p.show(w.boat, "Answered");
  p.button(p.acts().find(e => wordsIn(e).includes("Answered"))!, "Undo")[0]!.click();
  const now = () => p.acts().filter(e => wordsIn(e).includes("Answered"));
  await until("the line says that it was taken back", () => now().some(e => /took it back/.test(wordsIn(e))));
  expect([now().length, p.button(now()[0]!, "Undo")]).toEqual([1, []]);
  const [q, ...more] = w.r.page.kept().queue;
  expect([more, q!.id === old, where(w, q!.id)]).toEqual([[], false, ["main", "its topic", "its thread"]]);
  // What was said before is told as the plan's and not as the user's.
  expect(q!.said.filter(s => s.from === "you")).toEqual([]);
  // A press that was on its way asks nobody twice.
  expect((await w.c.post("/stop", { id: line.id })).status).toBe(409);
  expect(w.cards()).toEqual([q!.id]);
  const asked = () => within(p.$("talk")).filter(e => e.className.split(" ").includes("openq"));
  await until("it stands in the talk", () => asked().length);
  expect([asked().length, p.card()]).toEqual([1, ""]);
  for (const words of ["Oak or pine?", "The hull is oak", "took that back", "take oak", "take pine"]) expect(wordsIn(asked()[0]!)).toContain(words);
});

// ---- reports ----

test("a report of a piece is no card and not in the main chat; in the thread it is one line that opens to the whole, and in its own chat it stands in full", async () => {
  const w = await world(), p = await page(w), words = "The ribs are in.\n\nThey are **steamed** <i>ash</i>.", before = w.lines("").length;
  await p.show(w.boat, "Gave");
  const id = w.reports(w.hull.agent, words);
  await until("the thread has it", () => p.acts().some(e => wordsIn(e).includes("The ribs are in.")));
  const [line, ...more] = p.acts().filter(e => wordsIn(e).includes("ribs"));
  expect(more).toEqual([]);
  const summary = wordsIn(within(line!).find(e => e.localName === "summary")!);
  expect([summary.includes("Hull"), summary.includes("ribs"), summary.includes("steamed")]).toEqual([true, true, false]);
  expect(wordsIn(line!)).toContain("They are steamed <i>ash</i>.");
  expect([w.cards(), w.lines("").length, w.r.page.day().length]).toEqual([[], before, before]);
  await p.show(w.hull.id, "ribs");
  expect(within(p.$("talk")).filter(e => e.className === "agent report").map(wordsIn)).toEqual([expect.stringContaining("They are steamed <i>ash</i>.")]);
  expect(w.lines(w.hull.id).filter(l => l.id === id)).toHaveLength(1);
});

test("the pictures of a piece's report are in its line in the thread, as in its own chat", async () => {
  const w = await world(), path = join(w.r.dir, "mast.png"), p = await page(w);
  writeFileSync(path, picture());
  w.reports(w.hull.agent, "The mast stands.", { pictures: [path] });
  const shown = () => within(p.$("talk")).filter(e => e.localName === "img" && String(e.getAttribute("src")).endsWith("/mast.png")).length;
  await p.show(w.hull.id, "mast");
  expect(shown()).toBe(1);
  await p.show(w.boat, "mast");
  expect(shown()).toBe(1);
});

test("when nobody checked a finished piece, its agent's report comes to the user after all, and the thread says so", async () => {
  const w = await world();
  good(finish(w.s, w.hull.id, "It floats well.", w.hull.agent));
  expect([w.cards(), w.lines("").some(l => l.who === "report")]).toEqual([[], false]);
  letThrough(w.s, w.piece(1).id, "the planner didn't look at it");
  const reports = w.r.page.kept().reports;
  expect(reports.map(r => r.text)).toEqual(["It floats well."]);
  expect(w.lines("").filter(l => l.who === "report").map(l => l.id)).toEqual([reports[0]!.id]);
  expect(w.lines(w.boat).filter(l => /agent's word/.test(l.line))).toHaveLength(1);
});

// ---- every line once ----

test("each report has one line in the thread and one in its topic, by paging and with what is pushed", async () => {
  const w = await world(), n = 95, t = w.r.clock.now;
  // Several at one moment, over the edges of the parts.
  for (let i = 0; i < n; i++) good(report(w.s, i % 2 ? w.hull.agent : w.sails.agent, { text: `Rib ${i}.` }, t + Math.floor(i / 7)));
  w.r.clock.now += 1000;
  for (const [chat, want] of [[w.boat, Array.from({ length: n }, (_, i) => i)], [w.hull.id, Array.from({ length: n }, (_, i) => i).filter(i => i % 2)]] as const) {
    const nth = (l: Line) => [/Rib (\d+)\./.exec(l.line ?? l.text ?? "")?.[1]].flatMap(x => (x ? [Number(x)] : [])), paged = w.lines(chat), pushed = (w.r.page.kept().recent as Line[]).filter(l => l.topics.includes(chat));
    expect(paged.flatMap(nth).sort((a, b) => a - b)).toEqual([...want]);
    expect(pushed.flatMap(nth).length).toBeGreaterThan(0);
    // The page keeps them by their id, whichever way they came.
    expect([...new Map([...paged, ...pushed].map(l => [l.id, l])).values()].flatMap(nth).sort((a, b) => a - b)).toEqual([...want]);
  }
});

test("reports that went to a thread leave no gap among the others in the main chat, however many came at once", async () => {
  const w = await world(), t = w.r.clock.now, n = 320, want: Id[] = [];
  w.s.say({ who: "you", kind: "said", text: "Good morning", at: t });
  for (let i = 1; i <= n; i++) { const mine = i % 10 === 0, r = good(report(w.s, mine ? w.hull.agent : w.other.agent, { text: `Step ${i}.` }, t + i)); if (!mine) want.push(r.id); }
  const got = w.lines("").filter(l => l.who === "report").map(l => l.id);
  expect({ lost: want.filter(id => !got.includes(id)).length, twice: got.length - new Set(got).size, foreign: got.filter(id => !want.includes(id)).length }).toEqual({ lost: 0, twice: 0, foreign: 0 });
});

// ---- how far a piece is ----

test("a piece whose agent says it is finished is being checked, and counts as finished in the row and the column only once the planner found it so", async () => {
  const w = await world(), p = await page(w);
  await p.show(w.boat, "Gave");
  const row = () => wordsIn(p.row(w.boat)), column = () => wordsIn(p.$("thread")), piece = () => wordsIn(within(p.$("thread")).find(e => e.localName === "li" && wordsIn(e).includes("Build the hull"))!), parts = () => within(p.row(w.boat)).filter(e => e.localName === "u").map(e => e.className);
  expect([row(), column()]).toEqual([expect.stringContaining("0 of 2"), expect.stringContaining("0 of 2 finished")]);
  good(finish(w.s, w.hull.id, "It floats.", w.hull.agent));
  await until("it is being checked", () => /being checked/i.test(piece()));
  expect([row(), column(), piece().includes("✓"), parts().includes("on")]).toEqual([expect.stringContaining("0 of 2"), expect.stringContaining("0 of 2 finished"), false, false]);
  good(check(w.s, w.me, "P1", "I saw it float."));
  await until("it is finished", () => row().includes("1 of 2"));
  expect([column(), piece().includes("✓"), /check/i.test(piece()), parts().filter(x => x === "on").length]).toEqual([expect.stringContaining("1 of 2 finished"), true, false, 1]);
});
