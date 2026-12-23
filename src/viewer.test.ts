// Zooming and moving a picture: the rules of its place, and what wheel, pointer and keys mean in its dialog. The dialog here is made up, with sizes and events but without a
// browser: the layout, which element an event reaches, captured pointers and the keyboard's place are not covered.
import { afterAll, beforeAll, expect, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import * as page from "../web/viewer.js";
import { element, useDom } from "./testing/page-dom";

interface Point { x: number; y: number }
interface Place extends Point { z: number }
interface Size { w: number; h: number }
interface Picture { id: string; name: string }
const { FITS, most, placed, wheeled, viewer } = page as {
  FITS: Place; most(shown: number, own: number): number; placed(at: Place, how: { from?: Point; to?: Point; by?: number }, room: Size, size: Size, max: number): Place;
  wheeled(e: object): number; viewer(box: object): { look(list: Picture[], i: number): void; key(e: object): void };
};

let end: () => void, resized: (() => void)[] = [];
const listen = globalThis.addEventListener;
beforeAll(() => { end = useDom(); globalThis.addEventListener = ((_: string, f: () => void) => { resized.push(f); }) as unknown as typeof listen; });
afterAll(() => { end(); globalThis.addEventListener = listen; });

// ---- the made-up dialog ----

/** Each picture's own size. As in the page, one larger than the window is drawn as large as fits, a smaller one at its own size. */
const OWN: Record<string, Size> = { wide: { w: 2000, h: 1000 }, twin: { w: 2000, h: 1000 }, tall: { w: 1000, h: 2000 }, icon: { w: 100, h: 100 }, svg: { w: 0, h: 0 } };
const wheel = (deltaY: number, more = {}) => ({ deltaY, deltaMode: 0, ctrlKey: false, ...more });

function dialog(...ids: string[]) {
  const win = { left: 20, top: 10, w: 1000, h: 600 }, middle = () => ({ x: win.left + win.w / 2, y: win.top + win.h / 2 });
  const part = (name: string) => { const e = element("div"); e.setAttribute("data-is", name); return Object.assign(e, { disabled: false, classList: { toggle() {}, add() {}, remove() {} } }); };
  const rect = (at: Point, w: number, h: number) => ({ left: at.x - w / 2, right: at.x + w / 2, top: at.y - h / 2, bottom: at.y + h / 2, width: w, height: h });
  const room = Object.assign(part("room"), { clientWidth: win.w, clientHeight: win.h, setPointerCapture() {}, getBoundingClientRect: () => rect(middle(), win.w, win.h) });
  const img = Object.assign(part("shown") as ReturnType<typeof part> & { src: string }, { naturalWidth: 0, naturalHeight: 0, offsetWidth: 0, offsetHeight: 0, getBoundingClientRect() {
    const said = (img.style as { transform?: string }).transform ?? "", [x, y, z] = said ? said.match(/-?\d[\d.]*(e-?\d+)?/g)!.map(Number) : [0, 0, 1], m = middle();
    return rect({ x: m.x + x!, y: m.y + y! }, img.offsetWidth * z!, img.offsetHeight * z!);
  } });
  const box = Object.assign(element("dialog"), { open: false, showModal() { box.open = true; }, close() { box.open = false; box.fire("close"); } });
  const size = part("size"), out = part("out");
  box.append(room, img, part("says"), size, part("in"), out, part("close"));
  const large = viewer(box), tell = (what: string, e: object) => room.heard.get(what)!({ type: what, button: 0, preventDefault() {}, ...e });
  const lay = () => {
    const own = OWN[img.src.split("/").pop()!]!, w = own.w || 300, h = own.h || 150, k = Math.min(1, win.w / w, win.h / h);
    Object.assign(img, { naturalWidth: own.w, naturalHeight: own.h, offsetWidth: w * k, offsetHeight: h * k });
  };
  const me = {
    box, size, out, middle, rect: () => img.getBoundingClientRect(), shown: () => img.src.split("/").pop(),
    load() { lay(); img.fire("load"); },
    look(...ids: string[]) { large.look(ids.map(id => ({ id, name: id })), 0); me.load(); },
    /** A point of the window, seen from its middle. */
    at: (x: number, y: number) => ({ clientX: middle().x + x, clientY: middle().y + y }),
    /** Which place of the picture lies there: 0 to 1 from its left and its top. */
    under: (x: number, y: number) => { const r = me.rect(), p = me.at(x, y); return { x: (p.clientX - r.left) / r.width, y: (p.clientY - r.top) / r.height }; },
    wheel: (deltaY: number, x = 0, y = 0) => tell("wheel", { ...wheel(deltaY), ...me.at(x, y) }),
    finger: (what: "down" | "move" | "up", x: number, y: number, pointerId = 1) => tell(`pointer${what}`, { pointerId, ...me.at(x, y) }),
    /** A press of the mouse that goes over these points; the browser ends each with a click, a drag too. */
    press(...way: [number, number][]) { me.finger("down", ...way[0]!); for (const p of way.slice(1)) me.finger("move", ...p); me.finger("up", ...way.at(-1)!); tell("click", me.at(...way.at(-1)!)); },
    /** Presses a key and says whether it was taken from the browser. */
    key(key: string, more = {}) { let taken = false; large.key({ key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...more, preventDefault() { taken = true; } }); return taken; },
    resize(w: number, h: number) { Object.assign(win, { w, h }); Object.assign(room, { clientWidth: w, clientHeight: h }); lay(); for (const f of resized) f(); },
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
