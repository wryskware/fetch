// What makes the page usable on a phone: when the keyboard comes, what room it leaves, the side panel, and a long press. Over stand-ins for the elements, the window and the screen, with
// a clock the test moves. An event goes down from the window and up again as in a browser, but which events a real phone sends, and when, is not covered; nor are the style sheet and
// `followRoom`, which hands the room on to it.
import { afterEach, beforeEach, expect, jest, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import * as page from "../web/small.js";
import { element } from "./testing/page-dom";

interface Room { top: number; high: number; keys: boolean }
const { toField, restKeys, roomOf, sidePanel, longPress } = page as {
  toField(field: object | null | undefined): void; restKeys(): void; roomOf(seen: object, high: number): Room | null;
  sidePanel(parts: object): { open(on: boolean): void; isOpen(): boolean }; longPress(box: object): void;
};

// ---- the made-up page ----

interface Screen { touch: boolean; w: number; h: number }
const PHONE: Screen = { touch: true, w: 390, h: 844 }, DESK: Screen = { touch: false, w: 1440, h: 900 };
/** What a browser on this screen says to a media query: any of the parts between commas, each with all that it asks for. */
const fits = (query: string, { touch, w, h }: Screen) => query.split(",").some(part => part.trim().split(/\s+and\s+/).every(one => {
  const [, key, value] = /^\(([\w-]+):\s*([\w-]+)\)$/.exec(one) ?? [], n = parseFloat(value ?? "");
  if (key === "hover" || key === "any-hover") return value === (touch ? "none" : "hover");
  if (key === "pointer" || key === "any-pointer") return value === (touch ? "coarse" : "fine");
  if (key === "max-width") return w <= n;
  if (key === "max-height") return h <= n;
  throw Error(`the test page doesn't know ${one}`);
}));

type Hear = (e: Happening) => void;
class Happening {
  target: object | null = null;
  bubbles = false; button = 0; clientX = 0; clientY = 0;
  prevented = false; stopped = false;
  constructor(readonly type: string, more: object = {}) { Object.assign(this, more); }
  preventDefault() { this.prevented = true; }
  stopPropagation() { this.stopped = true; }
}
function ears() {
  const all: { what: string; f: Hear; capture: boolean; once: boolean }[] = [];
  const early = (how?: boolean | { capture?: boolean }) => (typeof how === "object" ? !!how.capture : !!how);
  const at = (what: string, f: Hear, capture: boolean) => all.findIndex(l => l.what === what && l.f === f && l.capture === capture);
  return {
    addEventListener(what: string, f: Hear, how?: boolean | { capture?: boolean; once?: boolean }) { if (at(what, f, early(how)) < 0) all.push({ what, f, capture: early(how), once: typeof how === "object" && !!how.once }); },
    removeEventListener(what: string, f: Hear, how?: boolean | { capture?: boolean }) { const i = at(what, f, early(how)); if (i >= 0) all.splice(i, 1); },
    hear(e: Happening, capture: boolean) { for (const l of all.filter(l => l.what === e.type && l.capture === capture)) { if (l.once) all.splice(all.indexOf(l), 1); l.f(e); } },
  };
}
type Ears = ReturnType<typeof ears>;
let win: Ears, held: object | null, screen: Screen;

function part(tag: string) {
  const e = element(tag), names = () => e.className.split(" ").filter(Boolean);
  const me = Object.assign(e, ears(), {
    hidden: false,
    focus() { held = me; },
    blur() { if (held === me) held = null; },
    classList: {
      contains: (c: string) => names().includes(c),
      toggle(c: string, on = !names().includes(c)) { e.className = [...names().filter(n => n !== c), ...(on ? [c] : [])].join(" "); return on; },
      add(c: string) { this.toggle(c, true); }, remove(c: string) { this.toggle(c, false); },
    },
    dispatchEvent(happening: Happening) {
      happening.target = me;
      const up: Ears[] = [];
      for (let at: unknown = me; at; at = (at as { parent: unknown }).parent) up.push(at as Ears);
      up.push(win);
      for (const at of [...up].reverse()) { if (happening.stopped) return; at.hear(happening, true); }
      for (const at of happening.bubbles ? up : up.slice(0, 1)) { if (happening.stopped) return; at.hear(happening, false); }
    },
    click() { me.dispatchEvent(new Happening("click", { bubbles: true })); },
  });
  return me;
}
type Part = ReturnType<typeof part>;

let was: [string, PropertyDescriptor | undefined][];
beforeEach(() => {
  win = ears(); held = null; screen = PHONE;
  const mine = {
    matchMedia: (q: string) => ({ matches: fits(q, screen) }), document: { get activeElement() { return held; } }, MouseEvent: Happening,
    addEventListener: win.addEventListener, removeEventListener: win.removeEventListener,
  };
  was = Object.keys(mine).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const [k, value] of Object.entries(mine)) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value });
  jest.useFakeTimers({ now: Date.UTC(2030, 0, 10, 12) });
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  for (const [k, d] of was) if (d) Object.defineProperty(globalThis, k, d); else delete (globalThis as Record<string, unknown>)[k];
});
const pass = (ms: number) => { jest.advanceTimersByTime(ms); };

// ---- the keyboard ----

test("a field gets the keyboard's place everywhere but on a phone, upright or on its side", () => {
  const cases: [string, Screen, boolean][] = [
    ["phone", PHONE, false], ["phone on its side", { touch: true, w: 844, h: 390 }, false], ["large phone", { touch: true, w: 430, h: 932 }, false], ["large phone on its side", { touch: true, w: 932, h: 430 }, false],
    ["desk", DESK, true], ["narrow window at a desk", { touch: false, w: 390, h: 844 }, true], ["low window at a desk", { touch: false, w: 1200, h: 400 }, true],
    ["large tablet", { touch: true, w: 1024, h: 1366 }, true], ["large tablet on its side", { touch: true, w: 1366, h: 1024 }, true],
  ];
  for (const [what, on, focused] of cases) {
    const field = part("textarea");
    held = null; screen = on;
    toField(field);
    expect([what, held === field]).toEqual([what, focused]);
  }
});

test("a field that isn't there is no trouble, on a phone or elsewhere", () => {
  for (const on of [PHONE, DESK]) for (const none of [null, undefined]) { screen = on; toField(none); expect(held).toBeNull(); }
});

test("the keyboard rests on a phone only, and only what is written in lets go", () => {
  for (const [on, tag, stays] of [[PHONE, "input", false], [PHONE, "textarea", false], [PHONE, "button", true], [DESK, "input", true], [DESK, "textarea", true]] as const) {
    const it = part(tag);
    screen = on;
    it.focus();
    restKeys();
    expect([on, tag, held === it]).toEqual([on, tag, stays]);
  }
  screen = PHONE; held = null;
  expect(restKeys).not.toThrow();
});

// ---- the room ----

test("the room is what is seen: a keyboard takes some of it, a browser's bar is none", () => {
  const seen = (height: number, offsetTop = 0) => ({ scale: 1, offsetTop, offsetLeft: 0, width: 390, height });
  expect(roomOf(seen(844), 844)).toEqual({ top: 0, high: 844, keys: false });
  for (const bar of [24, 50, 80]) expect(roomOf(seen(844 - bar), 844)).toEqual({ top: 0, high: 844 - bar, keys: false });
  for (const keys of [250, 336, 420]) expect(roomOf(seen(844 - keys), 844)).toEqual({ top: 0, high: 844 - keys, keys: true });
  // On its side, and with the page pushed up by the browser to show the field.
  expect(roomOf(seen(140), 390)).toEqual({ top: 0, high: 140, keys: true });
  expect(roomOf(seen(508, 120), 844)).toEqual({ top: 120, high: 508, keys: true });
});

test("two fingers that zoom the page take no room away, with or without a keyboard", () => {
  for (const [scale, height] of [[1.5, 563], [3, 281], [1.5, 339]] as const) expect(roomOf({ scale, offsetTop: 90, offsetLeft: 40, width: 390 / scale, height }, 844)).toBeNull();
});

// ---- the side panel ----

interface Finger { on: Part; identifier: number; clientX: number; clientY: number }
/** The panel as the page has it at first: shut, with the shade beside it and not in it. */
function panel() {
  const [side, button, shut, shade] = ["aside", "button", "button", "div"].map(part) as [Part, Part, Part, Part], row = part("div");
  side.append(shut, row);
  shade.hidden = true;
  button.setAttribute("aria-expanded", "false");
  const it = sidePanel({ side, button, shut, shade }), down = new Map<number, Finger>();
  /** As in a browser, a finger's events go to where it came down, and `touches` has all fingers wherever they are. */
  const tell = (type: string, f: Finger) => f.on.dispatchEvent(new Happening(type, { bubbles: true, touches: [...down.values()], targetTouches: [...down.values()].filter(o => o.on === f.on), changedTouches: [f] }));
  const me = {
    it, button, shut, shade, row,
    /** Everything that says whether it is open, which has to agree. */
    says: () => ({ open: it.isOpen(), shade: !shade.hidden, button: button.getAttribute("aria-expanded") }),
    down(identifier: number, on: Part, clientX: number, clientY: number) { const f = { on, identifier, clientX, clientY }; down.set(identifier, f); tell("touchstart", f); },
    move(identifier: number, clientX: number, clientY: number) { const f = { ...down.get(identifier)!, clientX, clientY }; down.set(identifier, f); tell("touchmove", f); },
    up(identifier: number) { const f = down.get(identifier)!; down.delete(identifier); tell("touchend", f); },
    /** One finger over the panel, this far. */
    push(dx: number, dy: number) { me.down(1, row, 200, 400); for (const k of [.3, .7, 1]) me.move(1, 200 + dx * k, 400 + dy * k); me.up(1); },
  };
  return me;
}
const OPEN = { open: true, shade: true, button: "true" }, SHUT = { open: false, shade: false, button: "false" };

test("the button opens the panel, and each way to shut it does, again and again", () => {
  const p = panel();
  expect(p.says()).toEqual(SHUT);
  const ways: [string, () => void][] = [["its button", () => p.shut.click()], ["beside it", () => p.shade.click()], ["a push to the left", () => p.push(-150, 20)], ["the page", () => p.it.open(false)]];
  for (const [how, shut] of [...ways, ...ways]) {
    p.button.click();
    expect([how, p.says()]).toEqual([how, OPEN]);
    shut();
    expect([how, p.says()]).toEqual([how, SHUT]);
  }
});

test("opening or shutting it twice changes nothing", () => {
  const p = panel();
  p.it.open(false);
  expect(p.says()).toEqual(SHUT);
  p.button.click();
  p.it.open(true);
  p.it.open(true);
  expect(p.says()).toEqual(OPEN);
  p.it.open(false);
  p.it.open(false);
  expect(p.says()).toEqual(SHUT);
});

test("a scroll, a nudge and a push to the right leave it open", () => {
  const p = panel();
  p.it.open(true);
  for (const [dx, dy] of [[0, -300], [-90, 300], [-90, -300], [-20, 2], [150, 10], [0, 0]] as const) {
    p.push(dx, dy);
    expect([dx, dy, p.says()]).toEqual([dx, dy, OPEN]);
  }
  // None of them is left over for the next.
  p.push(-150, 0);
  expect(p.says()).toEqual(SHUT);
});

test("two fingers on the panel leave it open, whichever comes and goes first", () => {
  for (const first of [1, 2]) {
    const p = panel(), other = 3 - first;
    p.it.open(true);
    p.down(1, p.row, 200, 400);
    p.down(2, p.row, 260, 400);
    p.move(1, 40, 400);
    p.move(2, 100, 400);
    p.up(first);
    p.up(other);
    expect([first, p.says()]).toEqual([first, OPEN]);
  }
});

test("two fingers leave it open also when the second is beside the panel", () => {
  for (const first of [1, 2]) {
    const p = panel(), other = 3 - first;
    p.it.open(true);
    p.down(1, p.row, 200, 400);
    p.down(2, p.shade, 350, 400);
    p.move(1, 60, 400);
    p.move(2, 385, 400);
    p.up(first);
    p.up(other);
    expect([first, p.says()]).toEqual([first, OPEN]);
  }
});

// ---- a long press ----

/** A list with a row in it that can be clicked. `menus` is every right-click the list hears of, `clicks` how many clicks the row got. */
function list(tag = "div") {
  const box = part("aside"), row = part(tag), menus: Happening[] = [], me = {
    row, menus, clicks: 0,
    finger: (what: "down" | "move" | "up" | "cancel", x = 120, y = 300, pointerType = "touch") => row.dispatchEvent(new Happening(`pointer${what}`, { bubbles: true, pointerId: 1, isPrimary: true, pointerType, clientX: x, clientY: y })),
    /** Lets go without having moved: the browser makes a click of that, a moment later. Returns that click. */
    letGo(pointerType = "touch") { me.finger("up", 120, 300, pointerType); pass(10); const click = new Happening("click", { bubbles: true, clientX: 120, clientY: 300 }); row.dispatchEvent(click); return click; },
    tap() { me.finger("down"); pass(80); return me.letGo(); },
  };
  box.append(row);
  row.addEventListener("click", () => { me.clicks++; });
  box.addEventListener("contextmenu", (e: Happening) => { menus.push(e); });
  longPress(box);
  return me;
}

test("a finger that rests for about half a second is a right-click at its place, once", () => {
  const l = list();
  l.finger("down");
  pass(300);
  expect(l.menus).toHaveLength(0);
  // No finger is quite still.
  l.finger("move", 122, 301);
  pass(400);
  expect(l.menus.map(e => [e.type, e.target === l.row, e.button, e.clientX, e.clientY])).toEqual([["contextmenu", true, 2, 120, 300]]);
  pass(3000);
  expect(l.menus).toHaveLength(1);
});

test("letting go after a long press is no click, however long it was, and the next tap is one", () => {
  for (const ms of [700, 4000]) {
    const l = list();
    l.finger("down");
    pass(ms);
    const click = l.letGo();
    // Prevented as well as unheard, or a link would still be followed.
    expect([ms, l.menus.length, l.clicks, click.prevented]).toEqual([ms, 1, 0, true]);
    pass(300);
    expect([l.tap().prevented, l.clicks]).toEqual([false, 1]);
  }
});

test("the next tap is a click also when the browser made none of the long press, or took the finger away", () => {
  for (const end of ["up", "cancel"] as const) {
    const l = list();
    l.finger("down");
    pass(700);
    l.finger(end);
    pass(300);
    expect([end, l.menus.length, l.tap().prevented, l.clicks]).toEqual([end, 1, false, 1]);
  }
});

test("a tap, a scroll and a finger the browser takes away are no long press", () => {
  const tapped = list();
  tapped.finger("down");
  pass(250);
  tapped.letGo();
  pass(2000);
  expect([tapped.menus.length, tapped.clicks]).toEqual([0, 1]);

  const scrolled = list();
  scrolled.finger("down");
  // Slowly, a few pixels at a time, and then it stays there.
  for (let y = 296; y >= 260; y -= 4) { pass(20); scrolled.finger("move", 120, y); }
  pass(2000);
  expect(scrolled.menus).toHaveLength(0);

  const taken = list();
  taken.finger("down");
  pass(250);
  taken.finger("cancel");
  pass(2000);
  expect(taken.menus).toHaveLength(0);
});

test("a mouse held down and a finger in a text field stay what they are", () => {
  for (const [tag, kind] of [["div", "mouse"], ["input", "touch"], ["textarea", "touch"]] as const) {
    const l = list(tag);
    l.finger("down", 120, 300, kind);
    pass(2000);
    l.letGo(kind);
    expect([tag, kind, l.menus.length, l.clicks]).toEqual([tag, kind, 0, 1]);
  }
});
