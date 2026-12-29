// Zooming and moving a picture: the rules of its place, and what wheel, pointer and keys mean in its dialog. The dialog here is made up, with sizes and events but without a
// browser: the layout, which element an event reaches, captured pointers, the end of a movement and the keyboard's place are not covered.
import { afterAll, beforeAll, expect, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import * as page from "../web/viewer.js";
import { element, useDom } from "./testing/page-dom";

interface Point { x: number; y: number }
interface Place extends Point { z: number }
interface Size { w: number; h: number }
interface Picture { id: string; name: string; src?: string }
const { FITS, most, placed, turns, wheeled, viewer } = page as {
  FITS: Place; most(shown: number, own: number): number; placed(at: Place, how: { from?: Point; to?: Point; by?: number }, room: Size, size: Size, max: number): Place;
  turns(dx: number, speed: number, width: number): boolean; wheeled(e: object): number; viewer(box: object): { look(list: Picture[], i: number): void; key(e: object): void };
};

let end: () => void, resized: (() => void)[] = [];
const listen = globalThis.addEventListener;
beforeAll(() => { end = useDom(); globalThis.addEventListener = ((_: string, f: () => void) => { resized.push(f); }) as unknown as typeof listen; });
afterAll(() => { end(); globalThis.addEventListener = listen; });

// ---- the made-up dialog ----

/** Each picture's own size. As in the page, one larger than the window is drawn as large as fits, a smaller one at its own size. */
const OWN: Record<string, Size> = { wide: { w: 2000, h: 1000 }, twin: { w: 2000, h: 1000 }, tall: { w: 1000, h: 2000 }, icon: { w: 100, h: 100 }, svg: { w: 0, h: 0 } };
const wheel = (deltaY: number, more = {}) => ({ deltaY, deltaMode: 0, ctrlKey: false, ...more });

/** All of a picture, in the middle of a window. */
const whole = (id: string, win = { left: 20, top: 10, w: 1000, h: 600 }) => {
  const own = OWN[id]!, k = Math.min(1, win.w / own.w, win.h / own.h), width = own.w * k, height = own.h * k, left = win.left + (win.w - width) / 2, top = win.top + (win.h - height) / 2;
  return { left, right: left + width, top, bottom: top + height, width, height };
};

type Kind = "touch" | "pen" | "mouse";
/** Opens these pictures at the first, all of them loaded. */
function dialog(...ids: string[]) {
  const win = { left: 20, top: 10, w: 1000, h: 600 }, middle = () => ({ x: win.left + win.w / 2, y: win.top + win.h / 2 });
  const part = (name: string) => { const e = element("div"); e.setAttribute("data-is", name); return Object.assign(e, { hidden: false, disabled: false, classList: { toggle() {}, add() {}, remove() {} } }); };
  const rect = (at: Point, w: number, h: number) => ({ left: at.x - w / 2, right: at.x + w / 2, top: at.y - h / 2, bottom: at.y + h / 2, width: w, height: h });
  const room = Object.assign(part("room"), { clientWidth: win.w, clientHeight: win.h, setPointerCapture() {}, getBoundingClientRect: () => rect(middle(), win.w, win.h) });
  const box = Object.assign(element("dialog"), { open: false, showModal() { box.open = true; }, close() { box.open = false; box.fire("close"); } });
  // A new `src` has to load again. A hidden picture loads and knows its own size, but has no place on the page; neither has one that didn't load.
  const picture = (name: string) => {
    let src = "", loaded = false;
    const own = () => OWN[src.split("/").pop()!]!, there = () => loaded && !e.hidden && box.open;
    const fits = () => { const w = own().w || 300, h = own().h || 150, k = Math.min(1, win.w / w, win.h / h); return { w: w * k, h: h * k }; };
    const e = Object.defineProperties(part(name), {
      src: { get: () => src, set(v: string) { src = v; loaded = false; } },
      naturalWidth: { get: () => (loaded ? own().w : 0) }, naturalHeight: { get: () => (loaded ? own().h : 0) },
      offsetWidth: { get: () => (there() ? fits().w : 0) }, offsetHeight: { get: () => (there() ? fits().h : 0) },
    }) as ReturnType<typeof part> & { src: string; readonly offsetWidth: number; readonly offsetHeight: number };
    /** How far it is from the middle, and how many times larger. */
    const at = () => { const said = (e.style as { transform?: string }).transform ?? "", [x = 0, y = 0, z = 1] = (said.match(/-?\d[\d.]*(e-?\d+)?/g) ?? []).map(Number); return { x, y, z }; };
    const place = () => { const { x, y, z } = at(), m = middle(); return there() ? rect({ x: m.x + x, y: m.y + y }, e.offsetWidth * z, e.offsetHeight * z) : rect({ x: 0, y: 0 }, 0, 0); };
    return Object.assign(e, { at, called: () => src.split("/").pop()!, waits: () => !!src && !loaded, load() { loaded = true; e.fire("load"); }, getBoundingClientRect: place });
  };
  const three = ["before", "shown", "after"].map(picture), img = () => three.find(p => p.getAttribute("data-is") === "shown")!;
  for (const p of three) p.hidden = p !== img();
  const says = part("says"), size = part("size"), out = part("out"), back = part("back"), on = part("on");
  room.append(...three);
  box.append(room, says, size, part("in"), out, back, on, part("close"));
  const large = viewer(box), tell = (what: string, e: object) => room.heard.get(what)!({ type: what, button: 0, preventDefault() {}, timeStamp: me.time, ...e });
  const me = {
    box, size, out, back, on, middle, time: 1000, rect: () => img().getBoundingClientRect(), shown: () => img().called(), says: () => says.textContent, near: () => img().at().z,
    sources: () => Object.fromEntries(three.map(p => [p.getAttribute("data-is"), p.src])),
    /** Lets the pictures that still load come in, or only the one of this name. */
    load(id?: string) { for (const p of three) if (p.waits() && (!id || p.called() === id)) p.load(); },
    waits: () => three.filter(p => p.waits()).map(p => p.called()),
    open(...list: (string | Picture)[]) { large.look(list.map(p => (typeof p === "string" ? { id: p, name: p } : p)), 0); },
    look(...ids: string[]) { me.open(...ids); me.load(); },
    /** What can be seen in the window, from left to right, and how far each is from its middle. One next to the picture takes the room's whole width, loaded or not. */
    seen: () => three.filter(p => !p.hidden && (p === img() || Math.abs(p.at().x) < win.w)).map(p => ({ id: p.called(), x: p.at().x })).sort((a, b) => a.x - b.x),
    /** A point of the window, seen from its middle. */
    at: (x: number, y: number) => ({ clientX: middle().x + x, clientY: middle().y + y }),
    /** Which place of the picture lies there: 0 to 1 from its left and its top. */
    under: (x: number, y: number) => { const r = me.rect(), p = me.at(x, y); return { x: (p.clientX - r.left) / r.width, y: (p.clientY - r.top) / r.height }; },
    wheel: (deltaY: number, x = 0, y = 0) => tell("wheel", { ...wheel(deltaY), ...me.at(x, y) }),
    finger: (what: "down" | "move" | "up" | "cancel", x: number, y: number, pointerId = 1, pointerType: Kind = "touch") => tell(`pointer${what}`, { pointerId, pointerType, ...me.at(x, y) }),
    click: (x: number, y: number) => tell("click", me.at(x, y)),
    /** A press of the mouse that goes over these points; the browser ends each with a click, a drag too. */
    press(...way: [number, number][]) { me.drag(way, 16, "mouse"); me.click(...way.at(-1)!); },
    /** One finger, or what else is named, over these points with so many milliseconds from one to the next. */
    drag(way: [number, number][], ms = 16, kind: Kind = "touch", end: "up" | "cancel" = "up") {
      me.finger("down", ...way[0]!, 1, kind);
      for (const p of way.slice(1)) { me.time += ms; me.finger("move", ...p, 1, kind); }
      me.finger(end, ...way.at(-1)!, 1, kind);
    },
    /** A finger from the middle to the side, over these distances. */
    swipe: (way: number[], ms = 16, kind: Kind = "touch", end: "up" | "cancel" = "up") => me.drag([[0, 0], ...way.map(x => [x, 0] as [number, number])], ms, kind, end),
    /** Presses a key and says whether it was taken from the browser. */
    key(key: string, more = {}) { let taken = false; large.key({ key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...more, preventDefault() { taken = true; } }); return taken; },
    resize(w: number, h: number) { Object.assign(win, { w, h }); Object.assign(room, { clientWidth: w, clientHeight: h }); for (const f of resized) f(); },
  };
  resized = resized.slice(-1);
  me.look(...ids);
  return me;
}
const same = (a: Point, b: Point) => { expect(a.x).toBeCloseTo(b.x, 6); expect(a.y).toBeCloseTo(b.y, 6); };
/** All of a wide picture, in the middle: 1000 by 500 in a window of 1000 by 600 that starts at 20, 10. */
const WHOLE = { left: 20, right: 1020, top: 60, bottom: 560, width: 1000, height: 500 };

// ---- the rules of the place ----

test("zooming holds what lies under the pointer, dragging takes it along, and the edges stop both", () => {
  const room = { w: 1000, h: 600 }, size = { w: 1000, h: 500 }, go = (at: Place, how: object) => placed(at, how, room, size, 16);
  // Twice as large at 300 right and 100 down of the middle: what was there is now at 600, 200, so all goes back by 300 and 100.
  const near = go(FITS, { from: { x: 300, y: 100 }, by: 2 });
  expect(near).toEqual({ z: 2, x: -300, y: -100 });
  expect(go(near, { from: { x: 10, y: 10 }, to: { x: 60, y: -10 } })).toEqual({ z: 2, x: -250, y: -120 });
  // 2000 by 1000 now: 500 and 200 stick out on either side, and no more can be drawn in.
  expect([go(near, { to: { x: 9999, y: 9999 } }), go(near, { to: { x: -9999, y: -9999 } })]).toEqual([{ z: 2, x: 500, y: 200 }, { z: 2, x: -500, y: -200 }]);
  // At 1.1 it is 550 high, less than the window: in the middle there, while it can move sideways.
  expect(go({ z: 1.1, x: 0, y: 0 }, { to: { x: 30, y: 30 } })).toEqual({ z: 1.1, x: 30, y: 0 });
});

test("whatever is done one after the other, the point is held unless an edge would come in, and the size stays within its limits", () => {
  let seed = 7;
  const any = (low: number, high: number) => { seed = (seed * 48271) % 2147483647; return low + (seed / 2147483647) * (high - low); };
  let held = 0, stopped = 0;
  for (let run = 0; run < 60; run++) {
    const room = { w: any(300, 2000), h: any(300, 1500) }, size = { w: room.w * any(0.1, 1), h: room.h * any(0.1, 1) }, max = any(4, 20);
    let at = FITS;
    for (let step = 0; step < 25; step++) {
      const spot = () => ({ x: any(-room.w / 2, room.w / 2), y: any(-room.h / 2, room.h / 2) }), from = spot(), to = step % 2 ? from : spot(), by = step % 3 ? any(0.5, 2) : 1;
      const now = placed(at, { from, to, by }, room, size, max);
      expect(now.z).toBeCloseTo(Math.min(max, Math.max(1, at.z * by)), 9);
      for (const [way, side] of [["x", "w"], ["y", "h"]] as const) {
        const over = (size[side] * now.z - room[side]) / 2, free = to[way] - ((from[way] - at[way]) / at.z) * now.z;
        if (over <= 0) expect(now[way]).toBe(0);
        else if (Math.abs(free) <= over) { held++; expect(now[way]).toBeCloseTo(free, 6); }
        else { stopped++; expect(now[way]).toBeCloseTo(Math.sign(free) * over, 6); }
      }
      at = now;
    }
  }
  expect(Math.min(held, stopped)).toBeGreaterThan(100); // Both happened.
});

test("the wheel zooms in upwards and out downwards, there and back is nothing, in every unit; a pinch can be felt", () => {
  // One notch as browsers give it in pixels, lines and pages, a slow touchpad, and pinches.
  for (const [turn, more] of [[120, {}], [3, { deltaMode: 1 }], [1, { deltaMode: 2 }], [2, {}], [4, { ctrlKey: true }], [1e5, {}], [1e5, { deltaMode: 2 }]] as const) {
    const closer = wheeled(wheel(-turn, more)), away = wheeled(wheel(turn, more));
    expect(closer).toBeGreaterThan(1);
    expect(away).toBeLessThan(1);
    expect(closer * away).toBeCloseTo(1, 12);
  }
  // A notch does something like the same in each unit, and a pinch of ten small steps clearly zooms.
  for (const notch of [wheel(-120), wheel(-3, { deltaMode: 1 }), wheel(-1, { deltaMode: 2 })]) { expect(wheeled(notch)).toBeGreaterThan(1.1); expect(wheeled(notch)).toBeLessThan(2); }
  expect(wheeled(wheel(-4, { ctrlKey: true })) ** 10).toBeGreaterThan(1.3);
});

test("no single turn of the wheel goes from the whole picture to four times that, which can be as near as it gets", () => {
  for (const ctrlKey of [false, true]) for (const deltaMode of [0, 1, 2]) expect([ctrlKey, deltaMode, wheeled(wheel(-1e6, { ctrlKey, deltaMode })) < 4]).toEqual([ctrlKey, deltaMode, true]);
});

// ---- the dialog ----

test("zoomed in and as far back out it is the whole picture again, and a click zooms in", () => {
  const wrong: unknown[] = [];
  for (const turn of [100, 120, 53, 4]) for (let times = 1; times <= 6; times++) {
    const d = dialog("wide");
    for (let i = 0; i < times; i++) d.wheel(-turn, 200, 100);
    expect(d.rect().width).toBeGreaterThan(1000);
    for (let i = 0; i < times; i++) d.wheel(turn, 200, 100);
    const whole = Bun.deepEquals(d.rect(), WHOLE) && d.out.disabled;
    d.press([0, 0]);
    if (!whole || d.rect().width < 1500) wrong.push({ turn, times, whole, afterClick: d.rect().width });
  }
  expect(wrong).toEqual([]);
});

test("it gets as large as eight for each own pixel and no larger, and one of unknown size can be zoomed by every means", () => {
  expect([most(1000, 2000), most(100, 100), most(1000, 200), most(300, 0)]).toEqual([16, 8, 4, 4]);
  for (const [id, width] of [["wide", 16000], ["icon", 800], ["svg", 1200]] as const) {
    const d = dialog(id), whole = d.rect();
    for (let i = 0; i < 40; i++) d.key("+");
    expect(d.rect().width).toBeCloseTo(width, 6);
    for (let i = 0; i < 40; i++) d.key("-");
    expect(d.rect()).toEqual(whole);
    d.press([0, 0]);
    expect(d.rect().width).toBeGreaterThan(whole.width * 1.5);
    d.key("0");
    d.wheel(-120);
    expect(d.rect().width).toBeGreaterThan(whole.width);
    expect(d.size.textContent).toMatch(/^\d+%$/);
  }
});

test("in the window too the picture follows the pointer, also over the first pixels of a drag, and a new size of the window draws no edge in", () => {
  const d = dialog("wide"), spot = d.under(200, 60);
  for (let i = 0; i < 4; i++) d.wheel(-120, 200, 60);
  same(d.under(200, 60), spot);
  d.finger("down", 200, 60);
  for (const [x, y] of [[201, 60], [203, 61], [215, 70], [150, 30]] as const) d.finger("move", x, y);
  same(d.under(150, 30), spot);
  d.finger("up", 150, 30);
  d.press([-400, -200], [400, 200], [-400, -200], [9000, 9000]); // Its left upper corner in the window's.
  d.resize(500, 900);
  const r = d.rect(), m = d.middle();
  expect(r.left).toBeLessThanOrEqual(m.x - 250 + 1e-6);
  expect(r.right).toBeGreaterThanOrEqual(m.x + 250 - 1e-6);
  if (r.height <= 900) expect((r.top + r.bottom) / 2).toBeCloseTo(m.y, 6);
});

test("two fingers hold what lay under their middle and zoom by their distance; the one that stays drags on, and lifting them is no click", () => {
  const d = dialog("wide");
  for (let i = 0; i < 3; i++) d.key("+");
  const spot = d.under(20, 10), width = d.rect().width;
  d.finger("down", -30, 10, 1);
  d.finger("down", 70, 10, 2);
  // To a middle 30 further right and 20 lower, and from 100 apart to 200, one finger after the other as the browser tells it.
  for (let i = 1; i <= 10; i++) { d.finger("move", -30 - 2 * i, 10 + 2 * i, 1); d.finger("move", 70 + 8 * i, 10 + 2 * i, 2); }
  expect(d.rect().width / width).toBeCloseTo(2, 6);
  same(d.under(50, 30), spot);
  d.finger("up", 150, 30, 2);
  const left = d.under(-50, 30);
  d.finger("move", -90, 60, 1);
  same(d.under(-90, 60), left);
  const before = d.rect();
  d.finger("up", -90, 60, 1);
  expect([d.rect(), d.box.open]).toEqual([before, true]);
});

test("a click on the picture zooms in there and another shows all of it; a drag does neither", () => {
  const d = dialog("wide"), spot = d.under(200, 0);
  d.press([200, 0]);
  expect(d.rect().width).toBeCloseTo(2000, 6); // Its own size.
  same(d.under(200, 0), spot);
  // A drag, one that comes back to where it began, and one that ends outside the window.
  for (const way of [[[0, 0], [60, 20]], [[0, 0], [60, 20], [0, 0]], [[0, 0], [700, 0]]] as [number, number][][]) { d.press(...way); expect([d.rect().width, d.box.open]).toEqual([2000, true]); }
  d.press([0, 0], [1, 1], [2, 0]); // No hand is quite still.
  expect([d.rect(), d.box.open]).toEqual([WHOLE, true]);
});

test("only a click beside the picture closes: not one on it, and no drag that begins or ends beside it", () => {
  // A wide picture leaves 50 free above and below, from 250 off the middle.
  for (const way of [[[0, 270]], [[0, -290]], [[0, 270], [1, 271]]] as [number, number][][]) { const d = dialog("wide"); d.press(...way); expect(d.box.open).toBe(false); }
  for (const way of [[[0, 240]], [[0, 249], [0, 251]], [[0, 0], [0, 280]], [[0, 280], [0, 0]], [[-300, 280], [300, 280]]] as [number, number][][]) { const d = dialog("wide"); d.press(...way); expect([way, d.box.open]).toEqual([way, true]); }
  const d = dialog("wide");
  d.press([0, 0]);
  d.press([0, 270]); // Zoomed in it lies here as well.
  expect([d.box.open, d.rect()]).toEqual([true, WHOLE]);
});

test("the next picture keeps the place only at the same own size, and a view opened anew shows all of it", () => {
  const d = dialog("wide", "twin", "tall"), next = () => { d.key("ArrowRight"); d.load(); };
  for (let i = 0; i < 3; i++) d.wheel(-120, 200, 60);
  const place = d.rect();
  next();
  expect([d.shown(), d.rect()]).toEqual(["twin", place]);
  next();
  expect([d.shown(), d.rect().height]).toEqual(["tall", 600]);
  next();
  expect([d.shown(), d.rect()]).toEqual(["wide", WHOLE]);
  for (const id of ["wide", "twin"]) {
    d.wheel(-120, 200, 60);
    d.box.close();
    d.look(id);
    expect([id, d.box.open, d.rect()]).toEqual([id, true, WHOLE]);
  }
});

test("arrows turn to the others and round the ends, move the picture with Shift, up and down or when it is alone, and leave the browser its own keys", () => {
  const d = dialog("wide", "twin", "tall"), go = (key: string, more = {}) => { const taken = d.key(key, more); d.load(); return taken && d.shown(); };
  expect([go("ArrowLeft"), go("ArrowRight"), go("ArrowRight"), go("ArrowLeft")]).toEqual(["tall", "wide", "twin", "wide"]);
  for (const [box, sideways] of [[d, { shiftKey: true }], [dialog("wide"), {}], [dialog("wide"), { shiftKey: true }]] as const) {
    box.press([0, 0]); // Twice as large, so that it can go every way.
    const start = box.rect(), moves = (key: string, more = {}) => { const was = box.rect(); expect(box.key(key, more)).toBe(true); const now = box.rect(); return [Math.sign(now.left - was.left), Math.sign(now.top - was.top)]; };
    const [left, right, up, down] = [moves("ArrowLeft", sideways), moves("ArrowRight", sideways), moves("ArrowUp"), moves("ArrowDown")];
    expect([left!.map(Math.abs), up!.map(Math.abs)]).toEqual([[1, 0], [0, 1]]);
    expect([right, down]).toEqual([[-left![0]!, 0], [0, -up![1]!]]);
    expect([box.shown(), box.rect()]).toEqual(["wide", start]);
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "-", "0"]) for (const held of ["ctrlKey", "altKey", "metaKey"]) expect([key, held, box.key(key, { [held]: true })]).toEqual([key, held, false]);
    expect([box.key("Escape"), box.key("Tab"), box.shown(), box.rect()]).toEqual([false, false, "wide", start]);
    expect(box.key("+", { shiftKey: true })).toBe(true);
    expect(box.rect().width).toBeGreaterThan(start.width);
    expect(box.key("-")).toBe(true);
    expect(box.rect().width).toBeCloseTo(start.width, 6);
    expect([box.key("0"), box.rect()]).toEqual([true, WHOLE]);
  }
});

test("two fingers that move side by side zoom nothing, however many small steps they come in", () => {
  const d = dialog("wide");
  d.finger("down", -50, 0, 1);
  d.finger("down", 50, 0, 2);
  // The one ahead first and the one behind first: their distance grows or shrinks for a moment at each step.
  for (const [way, order] of [[1, [2, 1]], [-1, [2, 1]], [-1, [1, 2]]] as const) for (let i = 1; i <= 10; i++) for (const id of order) d.finger("move", (id === 1 ? -50 : 50) + way * i * 10, 0, id);
  d.finger("up", -150, 0, 1);
  d.finger("up", -50, 0, 2);
  expect(d.rect()).toEqual(WHOLE);
});

test("all of it again by key in the middle of a drag stays so when the drag goes on", () => {
  const d = dialog("wide");
  d.press([0, 0]);
  d.finger("down", 0, 0);
  d.finger("move", 100, 0);
  expect(d.key("0")).toBe(true);
  d.finger("move", 120, 0);
  expect(d.rect()).toEqual(WHOLE);
});

test("two pictures that don't tell their size are not taken for one size", () => {
  const d = dialog("svg", "svg");
  d.wheel(-120, 100, 50);
  d.key("ArrowRight");
  d.load();
  expect([d.rect().width, d.rect().height]).toEqual([300, 150]);
});

// ---- from picture to picture with a finger ----

type Dialog = ReturnType<typeof dialog>;
/** What a view at rest looks like: this picture alone, all of it in its place, and its name said. */
const rests = (d: Dialog) => ({ seen: d.seen(), place: d.rect(), whole: d.out.disabled, says: d.says(), open: d.box.open });
const resting = (id: string, says: string) => ({ seen: [{ id, x: 0 }], place: whole(id), whole: true, says, open: true });
/** Ways of a finger that leave no doubt: far, whatever its speed; short and quick; short and slow. The room is 1000 wide. */
const FAR = [-200, -400, -700], FLICK = [-30, -60, -90], back = (way: number[]) => way.map(x => -x);

test("a finger that lets go turns when it went a good part of the width, or was quick outwards, to either side", () => {
  for (const side of [1, -1]) {
    expect([turns(side * 240, 0, 400), turns(side * 240, 0, 1600)]).toEqual([true, false]);
    expect([turns(side * 60, side * 2, 1000), turns(side * 60, side * 0.02, 1000), turns(side * 60, side * -2, 1000)]).toEqual([true, false, false]);
  }
});

test("a finger or a pen pulls the picture along with its neighbour a room's width and a gap further, and the other one when it turns round", () => {
  for (const kind of ["touch", "pen"] as const) for (const [ids, next, before] of [[["wide", "twin", "tall"], "twin", "tall"], [["wide", "tall"], "tall", "tall"]] as const) {
    const d = dialog(...ids);
    d.finger("down", 0, 0, 1, kind);
    d.finger("move", -100, 8, 1, kind);
    const apart = d.seen()[1]!.x + 100;
    expect(apart).toBeGreaterThan(1000);
    expect(apart).toBeLessThan(1200);
    expect(d.seen()).toEqual([{ id: "wide", x: -100 }, { id: next, x: apart - 100 }]);
    d.finger("move", -300, 8, 1, kind);
    expect(d.seen()).toEqual([{ id: "wide", x: -300 }, { id: next, x: apart - 300 }]);
    d.finger("move", 250, 8, 1, kind);
    expect(d.seen()).toEqual([{ id: before, x: 250 - apart }, { id: "wide", x: 250 }]);
    d.finger("move", -300, 8, 1, kind);
    expect(d.seen()).toEqual([{ id: "wide", x: -300 }, { id: next, x: apart - 300 }]);
  }
});

test("let go far out or quickly it goes to that picture, else the first is back; either way one is there, whole and named", () => {
  const ends: [string, number[], number, "up" | "cancel", string][] = [
    ["far and slow", FAR, 400, "up", "twin, 2 of 3"], ["far to the right", back(FAR), 400, "up", "tall, 3 of 3"], ["quick", FLICK, 10, "up", "twin, 2 of 3"], ["quick to the right", back(FLICK), 10, "up", "tall, 3 of 3"],
    ["short and slow", FLICK, 400, "up", "wide, 1 of 3"], ["quick, but on its way back", [-100, -200, -170, -140, -110, -80, -50], 30, "up", "wide, 1 of 3"], ["round to the other side", [-200, 200, 700], 400, "up", "tall, 3 of 3"],
    ["far, taken away", FAR, 400, "cancel", "wide, 1 of 3"], ["quick, taken away", back(FLICK), 10, "cancel", "wide, 1 of 3"],
  ];
  for (const [what, way, ms, end, says] of ends) {
    const d = dialog("wide", "twin", "tall");
    d.swipe(way, ms, "touch", end);
    expect([what, rests(d)]).toEqual([what, resting(says.split(",")[0]!, says)]);
  }
});

test("a finger that was quick but rests before it lets go brings the first one back", () => {
  const d = dialog("wide", "twin");
  d.finger("down", 0, 0);
  for (const x of FLICK) { d.time += 10; d.finger("move", x, 0); }
  d.time += 2000;
  d.finger("up", -90, 0);
  expect(rests(d)).toEqual(resting("wide", "wide, 1 of 2"));
});

test("swipes go round the ends, both ways, with two pictures as well", () => {
  for (const ids of [["wide", "twin", "tall"], ["wide", "tall"]]) for (const [way, by] of [[FAR, 1], [back(FAR), -1]] as const) {
    const d = dialog(...ids);
    for (let i = 1; i <= ids.length + 1; i++) {
      d.swipe([...way]);
      d.load();
      const n = (((by * i) % ids.length) + ids.length) % ids.length;
      expect(rests(d)).toEqual(resting(ids[n]!, `${ids[n]}, ${n + 1} of ${ids.length}`));
    }
  }
});

test("a second finger ends a swipe where it began and the two zoom that picture; nothing turns until all fingers are up", () => {
  const d = dialog("wide", "twin", "tall"), start = resting("wide", "wide, 1 of 3");
  d.finger("down", 0, 0, 1);
  d.finger("move", -400, 0, 1);
  d.finger("down", 100, 0, 2);
  expect(rests(d)).toEqual(start);
  d.finger("move", 600, 0, 2); // From 500 apart to 1000.
  expect([d.shown(), d.rect().width]).toEqual(["wide", 2000]);
  d.finger("move", 100, 0, 2);
  expect(d.rect().width).toBeCloseTo(1000, 6);
  // All of it shows again, and one finger stays: it may go as far and as quickly as it likes.
  d.finger("up", 100, 0, 2);
  for (const x of [-100, 300, 900]) { d.time += 10; d.finger("move", x, 0, 1); expect(d.seen()).toEqual([{ id: "wide", x: 0 }]); }
  d.finger("up", 900, 0, 1);
  expect(rests(d)).toEqual(start);
  d.swipe(FAR);
  expect(rests(d)).toEqual(resting("twin", "twin, 2 of 3"));
});

test("one finger moves a zoomed picture and never turns it, not even past its edge", () => {
  const d = dialog("wide", "twin", "tall");
  d.press([0, 0]); // Twice as large: 500 stick out on either side.
  d.finger("down", 0, 0);
  for (const [x, left] of [[-300, -780], [-2000, -980]] as const) { d.time += 10; d.finger("move", x, 0); expect([d.seen().length, d.rect().left]).toEqual([1, left]); }
  d.finger("up", -2000, 0);
  expect([d.says(), d.seen().length, d.rect().left, d.rect().width]).toEqual(["wide, 1 of 3", 1, -980, 2000]);
});

test("nothing is pulled in or turned by a move up or down, with the mouse, or where a picture is alone", () => {
  const side: [number, number][] = [[0, 0], [-100, 5], [-700, 5]], down: [number, number][] = [[0, 0], [-10, 60], [-150, 290]];
  for (const [what, ids, way, kind] of [["down", ["wide", "twin"], down, "touch"], ["mouse", ["wide", "twin"], side, "mouse"], ["alone", ["wide"], side, "touch"]] as const) {
    const d = dialog(...ids), says = ids.length > 1 ? "wide, 1 of 2" : "wide";
    d.finger("down", ...way[0]!, 1, kind);
    for (const p of way.slice(1)) { d.time += 10; d.finger("move", ...p, 1, kind); expect([what, d.seen()]).toEqual([what, [{ id: "wide", x: 0 }]]); }
    d.finger("up", ...way.at(-1)!, 1, kind);
    expect([what, rests(d)]).toEqual([what, resting("wide", says)]);
  }
});

test("a swipe is no click, on the picture or beside it; a tap after it zooms, and one beside the picture closes", () => {
  // Beside a wide picture is from 250 off the middle.
  for (const y of [0, 280]) for (const way of [FAR, [-20, -40], [-200, 0]]) {
    const d = dialog("wide", "twin"), on = way === FAR;
    d.drag([[0, y], ...way.map(x => [x, y] as [number, number])], 400);
    d.click(way.at(-1)!, y); // Should the browser take it for one.
    expect([y, way, rests(d)]).toEqual([y, way, on ? resting("twin", "twin, 2 of 2") : resting("wide", "wide, 1 of 2")]);
    d.drag([[100, 0]]);
    d.click(100, 0);
    expect([d.rect().width, d.box.open]).toEqual([2000, true]);
    d.key("0");
    d.drag([[0, 280]]);
    d.click(0, 280);
    expect(d.box.open).toBe(false);
  }
});

test("it is the same whether the neighbour loads before the swipe, in the middle of it or after, and the place is then kept only at the same own size", () => {
  for (const when of ["before", "in the middle", "after"]) for (const [ids, kept] of [[["wide", "tall", "twin"], false], [["tall", "wide", "twin"], true]] as const) {
    const d = dialog("icon"), load = (now: string) => { if (when === now) d.load(); };
    d.box.close();
    d.open(...ids);
    d.load(ids[0]);
    load("before");
    d.finger("down", 0, 0);
    d.finger("move", -300, 0);
    const pulled = d.seen();
    load("in the middle");
    expect([when, d.seen()]).toEqual([when, pulled]);
    d.time += 400;
    d.finger("move", -700, 0);
    d.finger("up", -700, 0);
    load("after");
    expect([when, rests(d)]).toEqual([when, resting(ids[1], `${ids[1]}, 2 of 3`)]);
    d.wheel(-120, 200, 60);
    const place = d.rect();
    expect(d.near()).toBeGreaterThan(1);
    d.key("ArrowRight");
    d.load();
    expect([when, d.shown(), d.rect()]).toEqual([when, "twin", kept ? place : whole("twin")]);
  }
});

test("a picture that loads in the middle of its own swipe doesn't jump, and is the one that the next is compared with", () => {
  for (const end of ["up", "cancel"] as const) {
    const d = dialog("icon");
    d.box.close();
    d.open("wide", "tall", "twin");
    d.load("wide");
    d.key("ArrowRight");
    d.finger("down", 0, 0);
    d.finger("move", -100, 0);
    const pulled = d.seen();
    d.load();
    expect(d.seen()).toEqual(pulled);
    d.finger(end, -100, 0);
    expect(rests(d)).toEqual(resting("tall", "tall, 2 of 3"));
    d.key("+");
    d.key("ArrowRight");
    expect([d.shown(), d.rect()]).toEqual(["twin", whole("twin")]);
  }
});

test("the place isn't kept past a picture of another size that was gone before it had loaded", () => {
  const d = dialog("icon");
  d.box.close();
  d.open("wide", "tall", "twin");
  d.load("wide");
  d.key("+");
  d.key("ArrowRight");
  d.key("ArrowRight");
  d.load();
  expect([d.shown(), d.rect()]).toEqual(["twin", whole("twin")]);
});

test("the two buttons turn, round the ends too, and are hidden while a picture is alone", () => {
  const d = dialog("wide", "twin", "tall"), press = (b: "back" | "on") => { d[b].fire("click"); d.load(); return d.says(); };
  expect([press("back"), press("on"), press("on"), press("back")]).toEqual(["tall, 3 of 3", "wide, 1 of 3", "twin, 2 of 3", "wide, 1 of 3"]);
  expect(rests(d)).toEqual(resting("wide", "wide, 1 of 3"));
  const hidden = [[d.back.hidden, d.on.hidden]];
  for (const list of [["wide"], ["wide", "twin"]]) { d.box.close(); d.look(...list); hidden.push([d.back.hidden, d.on.hidden]); }
  expect(hidden).toEqual([[false, false], [true, true], [false, false]]);
});

test("closed in the middle of a swipe, another list opens with its picture whole and in its place, and the finger that is still down does nothing there", () => {
  for (const [list, says] of [[["tall", "wide"], "tall, 1 of 2"], [["tall"], "tall"]] as const) for (const x of [-100, 700]) {
    const d = dialog("wide", "twin", "icon");
    d.finger("down", 0, 0);
    d.finger("move", x, 0);
    d.box.close();
    d.look(...list);
    expect(rests(d)).toEqual(resting("tall", says));
    d.finger("move", -x, 0);
    d.finger("up", -x, 0);
    expect(rests(d)).toEqual(resting("tall", says));
  }
});

test("a picture with an address of its own is loaded from there, as the one looked at and as a neighbour", () => {
  const d = dialog("icon");
  d.open({ id: "a", name: "wide", src: "/file/1/wide" }, { id: "b", name: "twin" }, { id: "c", name: "tall", src: "/file/3/tall" });
  expect(d.sources()).toEqual({ before: "/file/3/tall", shown: "/file/1/wide", after: "/picture/b/twin" });
  d.key("ArrowRight");
  expect(d.sources()).toEqual({ before: "/file/1/wide", shown: "/picture/b/twin", after: "/file/3/tall" });
});

test("a key, a button or the wheel in the middle of a swipe leaves no second picture in the window, and one that was zoomed doesn't turn", () => {
  const wrong: unknown[] = [];
  for (const [what, act] of Object.entries<(d: Dialog) => void>({ ArrowRight: d => d.key("ArrowRight"), ArrowLeft: d => d.key("ArrowLeft"), on: d => d.on.fire("click"), plus: d => d.key("+"), wheel: d => d.wheel(-120), zero: d => d.key("0") })) for (const x of [-100, -700]) {
    const d = dialog("wide", "twin", "tall");
    d.finger("down", 0, 0);
    d.finger("move", x, 0);
    act(d);
    const zoomed = d.near() > 1, was = d.shown();
    d.time += 2000;
    d.finger("up", x, 0);
    if (d.seen().length !== 1 || (zoomed && d.shown() !== was)) wrong.push({ what, x, zoomed, was, now: d.shown(), seen: d.seen() });
  }
  expect(wrong).toEqual([]);
});

test("whatever fingers, keys, buttons and late pictures do, it turns only when it may, and at rest one picture is in its place", () => {
  let seed = 11, swiped = 0, late = 0;
  const any = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; }, ids = ["wide", "twin", "tall", "icon"];
  for (let run = 0; run < 400; run++) {
    const list = ids.slice(0, 1 + any(4)), d = dialog(...list), fingers = new Map<number, Point>(), steps: string[] = [];
    // `may`: a finger that is the only one so far. `clean`: it came down where all of the picture showed, and no key or button was used since.
    let may = false, clean = false, came = "", waits = false;
    const check = (what: string, ok: boolean) => { if (!ok) throw Error(`${what}: ${list} | ${steps.join(", ")}`); };
    d.box.close();
    d.open(...list); // Nothing has loaded yet.
    for (let step = 0; step < 40 && d.box.open; step++) {
      const was = d.shown(), near = d.near(), seen = d.seen(), alone = fingers.size === 1, deed = any(14);
      let turned = 0;
      d.time += [5, 40, 400][any(3)]!;
      if (deed < 2 && (!fingers.size || (fingers.size < 2 && !any(3)))) {
        const id = fingers.has(1) ? 2 : 1, p = { x: any(800) - 400, y: any(400) - 200 };
        may = !fingers.size && list.length > 1;
        clean = may && near === 1;
        steps.push(`down ${id} ${p.x} ${p.y}`);
        fingers.set(id, p);
        d.finger("down", p.x, p.y, id);
      } else if (deed < 7 && fingers.size) {
        const id = [...fingers.keys()][any(fingers.size)]!, p = fingers.get(id)!, to = { x: p.x + any(700) - 350, y: p.y + any(60) - 30 };
        steps.push(`move ${id} ${to.x} ${to.y}`);
        fingers.set(id, to);
        d.finger("move", to.x, to.y, id);
      } else if (deed < 9 && fingers.size) {
        const id = [...fingers.keys()][any(fingers.size)]!, p = fingers.get(id)!, end = any(4) ? "up" : "cancel", x = seen.find(s => s.id === was)!.x;
        steps.push(`${end} ${id}`);
        fingers.delete(id);
        d.finger(end, p.x, p.y, id);
        const n = list.indexOf(d.shown()) - list.indexOf(was);
        if (n) { swiped++; check("turned by a finger that may not", alone && may && near === 1 && end === "up"); check("the wrong way", (n + (x < 0 ? -1 : 1)) % list.length === 0); check("not whole after a swipe", d.near() === 1); }
        else check("didn't turn", !(clean && alone && end === "up" && near === 1 && seen.length > 1 && Math.abs(x) > 600));
        turned = n;
      } else if (deed < 11) {
        const what = d.waits()[any(3)];
        if (!what) continue;
        steps.push(`load ${what}`);
        late++;
        d.load(what);
        if (may && seen.length > 1) check("a jump at a load", Bun.deepEquals(d.seen(), seen));
      } else if (deed < 13) {
        const key = ["ArrowRight", "ArrowLeft", "+", "-", "0"][any(5)]!, button = any(2) && key.startsWith("Arrow") && !d.on.hidden;
        clean = false;
        steps.push(`${button ? "button" : "key"} ${key}`);
        if (button) d[key === "ArrowRight" ? "on" : "back"].fire("click"); else d.key(key);
        if (list.length > 1 && key.startsWith("Arrow")) { turned = 1; check("the key turned elsewhere", d.shown() === list[(list.indexOf(was) + (key === "ArrowRight" ? 1 : -1) + list.length) % list.length]); }
      } else if (!any(4)) {
        steps.push("close and open");
        fingers.clear();
        may = false;
        d.box.close();
        d.open(...list);
        check("not whole when opened", d.near() === 1 && d.shown() === list[0]);
        came = "";
        waits = false;
      }
      check("turned by itself", !!turned || d.shown() === was || steps.at(-1) === "close and open");
      if (turned) { came = was; waits = true; }
      // The place it opens at, once it has loaded.
      if (waits && !d.waits().includes(d.shown())) { waits = false; check("the place was kept from another size", d.near() === 1 || Bun.deepEquals(OWN[came], OWN[d.shown()])); }
      check("another name is said", d.says() === (list.length > 1 ? `${d.shown()}, ${list.indexOf(d.shown()) + 1} of ${list.length}` : d.shown()));
      // Where one is that hasn't loaded can't be seen.
      if (!fingers.size) check("not at rest", d.seen().length === 1 && (d.near() > 1 || d.seen()[0]!.x === 0 || d.waits().includes(d.shown())));
    }
  }
  expect(Math.min(swiped, late)).toBeGreaterThan(30); // Both happened.
});
