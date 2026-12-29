// The plan beside a planning thread's talk (`web/thread.js`), worked out from docs/planning.md: what it shows, changing a line in place, and handing off.
// Over the made-up page of `testing/page-dom.ts`, with a server written by hand so that its answers can be late or a refusal. How it looks needs a browser.
import { afterEach, beforeEach, expect, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import { column, tick } from "../web/thread.js";
import { element, useDom, within, wordsIn, type Element } from "./testing/page-dom";
import { deferred, settle } from "./testing/page-rig";

let noDom = () => {};
beforeEach(() => { noDom = useDom(); });
afterEach(() => noDom());

type List = "decided" | "open" | "piece" | "parked";
interface Line { id: string; list: List; n: number; text: string; [more: string]: unknown }
interface Plan { lines: Line[] }
interface Stands { [piece: string]: { state: string; says: string } }
const line = (list: List, n: number, text: string, more: object = {}): Line => ({ id: `${{ decided: "D", open: "O", piece: "P", parked: "K" }[list]}${n}`, list, n, text, why: "", changed: Date.now(), ...more });
const piece = (n: number, text: string, more: object = {}) => line("piece", n, text, { done: `${text} is there`, brief: "", goes: "", behind: "", runner: "Opus", go: 0, topic: "", may: true, ...more });
/** A piece whose agent has it, in the topic `t<n>`. */
const gone = (n: number, text: string, more: object = {}) => piece(n, text, { go: 1, topic: `t${n}`, may: false, ...more });
const plan = (...lines: Line[]): Plan => ({ lines });
const without = (p: Plan, ...ids: string[]) => plan(...p.lines.filter(l => !ids.includes(l.id)));

type Field = Element & { value: string; name: string; checked: boolean; disabled: boolean };
/** The column over a server that answers with `answers`, one each, and then with yes. */
function rig(answers: (boolean | Promise<boolean>)[] = []) {
  const box = element("section"), sent: [string, any][] = [], shown: string[] = [];
  const draw = column(box, {
    post: async (path: string, body: object) => { sent.push([path, body]); return answers.shift() ?? true; },
    title: (id: string) => ({ boats: "Boats" })[id] ?? "", show: (id: string) => { shown.push(id); }, back() {}, shut() {},
  }) as (id: string, plan: Plan, stands?: Stands, goal?: string) => void;
  const all = (so: (e: Element) => boolean) => within(box).filter(so) as Field[];
  const one = (what: string, so: (e: Element) => boolean) => { const [e, ...more] = all(so); if (!e || more.length) throw Error(`${e ? more.length + 1 : "no"} ${what} in: ${wordsIn(box)}`); return e; };
  const tells = (on: string, e: Element, more: object = {}) => { const did = { stopped: false, prevented: false }; box.heard.get(on)?.({ target: e, preventDefault() { did.prevented = true; }, stopPropagation() { did.stopped = true; }, ...more }); return did; };
  return {
    box, draw, sent, shown,
    words: () => wordsIn(box),
    row: (words: string) => one(`row with ${words}`, e => e.localName === "li" && wordsIn(e).includes(words)),
    buttons: (in_: Element = box) => within(in_).filter(e => e.localName === "button").map(wordsIn),
    /** A press as a browser takes it: one on a button that is off does nothing, one that submits does that, and a box turns first. */
    press(what: string | Element) {
      const e = (typeof what === "string" ? one(`button ${what}`, e => e.localName === "button" && wordsIn(e).startsWith(what)) : what) as Field;
      if (e.disabled) return;
      if (e.getAttribute("type") === "checkbox") e.checked = !e.checked;
      tells("click", e);
      if (e.getAttribute("type") === "submit" && e.form) tells("submit", e.form);
    },
    fields: () => all(e => e.localName === "textarea"),
    /** Opens a line for changing, and types in its first field. */
    write(text: string, typed: string) { this.press(text); const f = this.fields()[0]; if (!f) throw Error(`${text} has no field`); f.value = typed; return f; },
    key: (e: Element, key: string, more: object = {}) => tells("keydown", e, { key, shiftKey: false, altKey: false, isComposing: false, ...more }),
    boxes: () => all(e => e.getAttribute("type") === "checkbox"),
    /** Which pieces of the open hand-off are ticked. */
    ticked() { return Object.fromEntries(this.boxes().map(b => [b.dataset.id, b.checked])); },
    start: () => one("start", e => e.localName === "button" && e.dataset.do === "start"),
    handing() { return this.boxes().length > 0; },
  };
}

// ---- what it shows ----

const HARBOUR = plan(line("decided", 1, "The light is green", { why: "Red means danger" }), line("open", 1, "How tall is the mast?", { why: "Ten metres" }), piece(1, "Build the pier"), line("parked", 1, "A second pier"));

test("the column shows the goal, what is decided with its reason, what is open, the pieces and what is parked", () => {
  const r = rig();
  r.draw("a", HARBOUR, {}, "Ships find the harbour");
  for (const w of ["Ships find the harbour", "The light is green", "Red means danger", "How tall is the mast?", "Ten metres", "Build the pier", "A second pier"]) expect(r.words()).toContain(w);
});

test("an empty plan says that it fills in while talking, and no longer once there is a goal or a line", () => {
  const r = rig(), says = () => /fills in/i.test(r.words());
  r.draw("a", plan(), {}, "");
  expect(says()).toBe(true);
  r.draw("a", plan(), {}, "Ships find the harbour");
  expect([says(), r.words().includes("Ships find the harbour")]).toEqual([false, true]);
  r.draw("a", plan(line("parked", 1, "A second pier")), {}, "");
  expect(says()).toBe(false);
});

test("what agents wrote is text wherever it stands, with markup in it too", () => {
  const odd = (at: string) => `<img src=x alt="${at}"> & <script>${at}</script>`, r = rig(), none = () => expect(within(r.box).filter(e => ["img", "script"].includes(e.localName))).toEqual([]);
  const p = plan(line("decided", 1, odd("decided"), { why: odd("why"), was: odd("was") }), line("open", 1, odd("open"), { why: odd("until") }), piece(1, odd("piece"), { done: odd("done"), runner: odd("runner") }), gone(2, odd("busy")), line("parked", 1, odd("parked")));
  r.draw("a", p, { P2: { state: "going", says: odd("says") } }, odd("goal"));
  for (const at of ["decided", "why", "was", "open", "until", "piece", "busy", "says", "parked", "goal"]) expect(r.words()).toContain(odd(at));
  none();
  r.press(odd("decided"));
  expect(r.fields().map(f => f.value)).toEqual([odd("decided"), odd("why")]);
  none();
  r.press("Hand off");
  for (const at of ["piece", "done", "runner"]) expect(r.words()).toContain(odd(at));
  none();
});

// ---- changing a line ----

test("Enter saves a line, a piece and the goal with the words that were typed, and closes the field", async () => {
  for (const [text, body] of [["The light is green", { id: "D1", text: "New words", why: "Red means danger" }], ["Build the pier", { id: "P1", text: "New words", done: "Build the pier is there" }], ["Ships find", { topic: "a", goal: "New words" }]] as const) {
    const r = rig();
    r.draw("a", HARBOUR, {}, "Ships find the harbour");
    const did = r.key(r.write(text, "New words"), "Enter");
    await settle();
    expect([text, r.sent, did.prevented, r.fields().length]).toEqual([text, [["/line", body]], true, 0]);
  }
});

test("Shift+Enter, and the Enter that ends composing a letter, write on; Escape closes the field and saves nothing", async () => {
  const r = rig();
  r.draw("a", HARBOUR);
  const f = r.write("The light is green", "The light is");
  for (const more of [{ shiftKey: true }, { isComposing: true }]) expect(r.key(f, "Enter", more).prevented).toBe(false);
  await settle();
  expect([r.sent, r.fields()[0] === f, f.value]).toEqual([[], true, "The light is"]);
  r.key(f, "Escape");
  await settle();
  expect([r.sent, r.fields().length, r.words().includes("The light is green")]).toEqual([[], 0, true]);
});

test("no key typed in a field gets to the page", () => {
  const r = rig([deferred<boolean>().promise]);
  r.draw("a", HARBOUR);
  const f = r.write("The light is green", "Half a w");
  for (const [key, more] of [["a", {}], ["2", { altKey: true }], ["ArrowLeft", { altKey: true }], ["Enter", { shiftKey: true }], ["Enter", { isComposing: true }], ["Enter", {}], ["Escape", {}]] as const) expect([key, more, r.key(f, key, more).stopped]).toEqual([key, more, true]);
});

test("a line can be struck, shows so and can't be changed then, and is put back", async () => {
  const r = rig();
  r.draw("a", HARBOUR);
  r.press("The light is green"); r.press("Strike"); await settle();
  expect([r.sent, r.fields().length]).toEqual([[["/line", { id: "D1", gone: true }]], 0]);
  r.draw("a", plan({ ...HARBOUR.lines[0]!, gone: true }, ...HARBOUR.lines.slice(1)));
  const row = r.row("The light is green");
  expect(r.buttons(row)).toEqual(["Put back"]);
  r.press("Put back"); await settle();
  expect(r.sent[1]).toEqual(["/line", { id: "D1", gone: false }]);
});

test("when saving or striking is refused, the field stays with the words in it", async () => {
  const r = rig([false, false]);
  r.draw("a", HARBOUR);
  const f = r.write("The light is green", "New words");
  r.key(f, "Enter"); await settle();
  r.press("Strike"); await settle();
  r.draw("a", HARBOUR);
  expect([r.sent.length, r.fields()[0] === f, f.value]).toEqual([2, true, "New words"]);
});

// ---- news while a line is written ----

const WIDE = plan(line("decided", 1, "The light is green"), line("decided", 2, "The pier is oak"), line("open", 1, "How tall is the mast?"), piece(1, "Drive the piles"), piece(2, "Lay the planks"), line("parked", 1, "A second pier"));
const START: Plan = plan(...WIDE.lines.map(l => (l.id === "P1" ? gone(1, l.text) : l)));
const NEWS: [string, Plan, Stands?][] = [
  ["nothing new", WIDE],
  ["one more line in every list", plan(...WIDE.lines, line("decided", 3, "It has a bench"), line("open", 2, "Which paint?"), piece(3, "Paint it"), line("parked", 2, "A café"))],
  ["the planner drops the first line of each list", without(WIDE, "D1", "O1", "P1")],
  ["the last open question becomes a decision", plan(...without(WIDE, "O1").lines, line("decided", 3, "The mast is ten metres"))],
  ["another piece gets to its agent", START, { P1: { state: "going", says: "Working" } }],
];
for (const [what, then, stands] of NEWS)
  test(`news leaves the field that is written in, its words and the keyboard alone: ${what}`, () => {
    const after = Object.fromEntries(["Ships find", "The pier is oak", "Lay the planks", "A second pier"].map(text => {
      const r = rig();
      r.draw("a", WIDE, {}, "Ships find the harbour");
      const f = r.write(text, "Half a w");
      expect(document.activeElement as unknown).toBe(f);
      r.draw("a", then, stands, "Ships find the harbour");
      return [text, { same: r.fields()[0] === f, words: r.fields()[0]?.value, keyboard: (document.activeElement as unknown) === f }];
    }));
    const kept = { same: true, words: "Half a w", keyboard: true };
    expect(after).toEqual({ "Ships find": kept, "The pier is oak": kept, "Lay the planks": kept, "A second pier": kept });
  });

test("a decision that is being changed stays when more decisions come than are shown beside work under way", () => {
  const many = (n: number) => plan(gone(1, "Drive the piles"), ...Array.from({ length: n }, (_, i) => line("decided", i + 1, `Rule ${String.fromCharCode(65 + i)}`))), stands = { P1: { state: "going", says: "Working" } }, r = rig();
  r.draw("a", many(9), stands);
  const [first] = r.buttons().filter(b => b.startsWith("Rule")), f = r.write(first!, "Half a w");
  r.draw("a", many(10), stands);
  expect([r.fields()[0] === f, r.fields()[0]?.value]).toEqual([true, "Half a w"]);
});

test("an answer that comes late closes only the field it is about", async () => {
  const after: [string, boolean, string | undefined][] = [];
  for (const [where, then] of [["another line", (r: ReturnType<typeof rig>) => r.write("The pier is oak", "Half a w")], ["another thread", (r: ReturnType<typeof rig>) => { r.draw("b", plan(line("decided", 1, "Tea at four"))); return r.write("Tea at four", "Half a w"); }]] as const) {
    const late = deferred<boolean>(), r = rig([late.promise]);
    r.draw("a", WIDE);
    r.key(r.write("The light is green", "It is blue"), "Enter");
    const f = then(r);
    late.resolve(true); await settle();
    after.push([where, r.fields()[0] === f, r.fields()[0]?.value]);
  }
  expect(after).toEqual([["another line", true, "Half a w"], ["another thread", true, "Half a w"]]);
});

// ---- a piece with its agent ----

test("a piece that is with its agent opens its topic's chat and is not changed; a draft is changed", () => {
  for (const state of ["starts", "going", "asks", "rests", "done", "closed"]) {
    const r = rig();
    r.draw("a", plan(gone(1, "Drive the piles")), { P1: { state, says: "So it stands" } });
    r.press("Drive the piles");
    expect([state, r.shown, r.fields().length, r.words().includes("So it stands")]).toEqual([state, ["t1"], 0, true]);
  }
  const r = rig();
  r.draw("a", plan(piece(1, "Drive the piles")));
  r.press("Drive the piles");
  expect([r.shown, r.fields().length > 0]).toEqual([[], true]);
});

test("only a piece that waits for another can be started now or taken back", async () => {
  const offers = (state: string, p: Line) => { const r = rig(); r.draw("a", plan(gone(1, "Drive the piles"), p), { P1: { state: "going", says: "" }, P2: { state, says: "" } }); return r; };
  const waits = piece(2, "Lay the planks", { go: 1, may: false, behind: "P1" });
  for (const [press, how] of [["Start it now", "now"], ["Take it back", "hold"]] as const) {
    const r = offers("waits", waits);
    r.press(press); await settle();
    expect(r.sent).toEqual([["/handoff", { how, id: "P2" }]]);
  }
  for (const state of ["starts", "going", "asks", "rests", "done", "failed", "stopped", "closed", "draft"]) {
    const r = offers(state, state === "draft" ? piece(2, "Lay the planks", { behind: "P1" }) : gone(2, "Lay the planks", { behind: "P1" }));
    expect([state, r.buttons().filter(b => /start it now|take it back/i.test(b))]).toEqual([state, []]);
  }
});

// ---- handing off ----

/** 2 waits for 1, 3 for 2, and 4 for nobody. */
const CHAIN = plan(piece(1, "Drive the piles"), piece(2, "Lay the planks", { behind: "P1" }), piece(3, "Put up the rail", { behind: "P2" }), piece(4, "Tell the crew", { goes: "boats" }));
const handing = (p = CHAIN, answers: (boolean | Promise<boolean>)[] = [], stands: Stands = {}) => { const r = rig(answers); r.draw("a", p, stands); r.press("Hand off"); return r; };
const box = (r: ReturnType<typeof rig>, id: string) => r.boxes().find(b => b.dataset.id === id)!;

test("the hand-off has only the pieces that may start, all ticked, each with what done means and where it goes", () => {
  const p = plan(...CHAIN.lines, gone(5, "Order the oak"), piece(6, "Dig a moat", { gone: true }), line("decided", 1, "The light is green")), r = handing(p, [], { P5: { state: "going", says: "Working" } });
  expect(r.ticked()).toEqual({ P1: true, P2: true, P3: true, P4: true });
  for (const [text, to] of [["Drive the piles", /new topic/i], ["Tell the crew", /Boats/]] as const) {
    const row = wordsIn(r.row(text));
    expect(row.toLowerCase()).toContain(`${text} is there`.toLowerCase());
    expect(row).toMatch(to);
  }
  for (const w of ["Order the oak", "Dig a moat"]) expect(r.words()).not.toContain(w);
});

test("without a piece that may start there is nothing to hand off", () => {
  for (const p of [plan(), plan(gone(1, "Drive the piles")), plan(piece(1, "Dig a moat", { gone: true })), plan(line("decided", 1, "The light is green"))]) {
    const r = rig();
    r.draw("a", p, { P1: { state: "going", says: "Working" } });
    expect(r.buttons().filter(b => /hand off/i.test(b))).toEqual([]);
  }
});

test("unticking a piece unticks those that wait for it, ticking one ticks what it waits for, and the others stay as they are", () => {
  const off = (from: string[], id: string) => [...(tick(CHAIN, new Set(from), id) as Set<string>)].sort();
  expect(off([], "P1")).toEqual(["P1", "P2", "P3"]);
  expect(off([], "P2")).toEqual(["P2", "P3"]);
  expect(off([], "P3")).toEqual(["P3"]);
  expect(off(["P1", "P2", "P3", "P4"], "P3")).toEqual(["P4"]);
  expect(off(["P1", "P2", "P3"], "P2")).toEqual(["P3"]);
  expect(off(["P1", "P2", "P3"], "P1")).toEqual(["P2", "P3"]);
  expect(off(["P2", "P3"], "P4")).toEqual(["P2", "P3", "P4"]);
  // In the page too, and what waits for a piece that is with its agent already can go or stay by itself.
  const r = handing(plan(gone(5, "Order the oak"), ...CHAIN.lines, piece(6, "Saw the oak", { behind: "P5" })), [], { P5: { state: "going", says: "" } });
  r.press(box(r, "P2")); r.press(box(r, "P6"));
  expect(r.ticked()).toEqual({ P1: true, P2: false, P3: false, P4: true, P6: false });
  r.press(box(r, "P3"));
  expect(r.ticked()).toEqual({ P1: true, P2: true, P3: true, P4: true, P6: false });
});

test("Start sends exactly what is ticked and closes the hand-off", async () => {
  const r = handing();
  r.press(box(r, "P2"));
  r.press(r.start()); await settle();
  expect([r.sent, r.handing()]).toEqual([[["/handoff", { topic: "a", ids: ["P1", "P4"] }]], false]);
});

test("pressed twice, Start sends once, also when news comes before the answer", async () => {
  for (const news of [false, true]) {
    const late = deferred<boolean>(), r = handing(CHAIN, [late.promise]);
    r.press(r.start());
    if (news) r.draw("a", CHAIN);
    r.press(r.start());
    late.resolve(true); await settle();
    expect([news, r.sent.length]).toEqual([news, 1]);
  }
});

test("with nothing ticked nothing can be started", async () => {
  const r = handing();
  r.press(box(r, "P1")); r.press(box(r, "P4"));
  expect(Object.values(r.ticked())).toEqual([false, false, false, false]);
  r.press(r.start()); await settle();
  expect(r.sent).toEqual([]);
});

test("a hand-off that is refused stays open with its ticks, and can be sent again", async () => {
  const r = handing(CHAIN, [false]);
  r.press(box(r, "P3"));
  r.press(r.start()); await settle();
  expect(r.ticked()).toEqual({ P1: true, P2: true, P3: false, P4: true });
  r.press(r.start()); await settle();
  expect(r.sent.map(([, b]) => b.ids)).toEqual([["P1", "P2", "P4"], ["P1", "P2", "P4"]]);
});

test("Not yet closes the hand-off and sends nothing; opened again, all are ticked", async () => {
  const r = handing();
  r.press(box(r, "P1")); r.press("Not yet"); await settle();
  expect([r.sent, r.handing()]).toEqual([[], false]);
  r.press("Hand off");
  expect(Object.values(r.ticked())).toEqual([true, true, true, true]);
});

test("news keeps the ticks, and what may no longer start is not sent", async () => {
  const r = handing();
  r.press(box(r, "P3"));
  r.draw("a", plan(gone(1, "Drive the piles"), ...CHAIN.lines.slice(1)), { P1: { state: "going", says: "" } });
  expect(r.ticked()).toEqual({ P2: true, P3: false, P4: true });
  r.press(r.start()); await settle();
  expect(r.sent[0]![1].ids).toEqual(["P2", "P4"]);
});

test("a piece that comes in behind an unticked one is not sent without it", async () => {
  const r = handing();
  r.press(box(r, "P1"));
  r.draw("a", plan(...CHAIN.lines, piece(5, "Hang the lamp", { behind: "P1" })));
  r.press(r.start()); await settle();
  expect(r.sent.map(([, b]) => b.ids)).toEqual([["P4"]]);
});

test("another thread begins without the ticks, the open hand-off and the field of the one before, and so does the first when it is opened again", () => {
  const other = plan(piece(1, "Bake the bread"), piece(2, "Brew the tea")), r = handing();
  r.press(box(r, "P1"));
  r.draw("b", other);
  expect([r.handing(), r.fields().length, r.words().includes("Lay the planks")]).toEqual([false, 0, false]);
  r.press("Hand off");
  expect(r.ticked()).toEqual({ P1: true, P2: true });
  r.press("Not yet");
  r.write("Bake the bread", "Half a w");
  r.draw("a", CHAIN);
  expect([r.handing(), r.fields().length, r.words().includes("Drive the piles")]).toEqual([false, 0, true]);
});

test("an answer to a hand-off that comes after another thread was opened leaves that one's hand-off open", async () => {
  const late = deferred<boolean>(), r = handing(CHAIN, [late.promise]);
  r.press(r.start());
  r.draw("b", plan(piece(1, "Bake the bread"), piece(2, "Brew the tea")));
  r.press("Hand off"); r.press(box(r, "P2"));
  late.resolve(true); await settle();
  expect(r.ticked()).toEqual({ P1: true, P2: false });
});
