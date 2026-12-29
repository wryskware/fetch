// The sidebar goes along with the card in front: when its list scrolls, where to, how often, and when it waits. Over stand-ins for the sidebar and its list, whose glide takes
// its time on a clock the test moves. What a browser makes of a glide, and which rows there are, is not covered here.
import { afterEach, beforeEach, expect, jest, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import { bring, following } from "../web/follow.js";

const ROOM = 400, LONG = 3000, HIGH = 40, MOST = LONG - ROOM, GLIDE = 400, ABOVE = 70;
/** Where each topic's row is in the list. `top` and `near` are in sight when it is at its top. */
const ROWS: Record<string, number> = { top: 100, near: 200, middle: 1500, low: 2400, last: LONG - HIGH };
interface Card { id: string; topic?: string; earlier?: { id: string }[] }

let reduced = false, was: PropertyDescriptor | undefined;
beforeEach(() => {
  reduced = false;
  was = Object.getOwnPropertyDescriptor(globalThis, "matchMedia");
  Object.defineProperty(globalThis, "matchMedia", { configurable: true, value: (q: string) => { if (!/prefers-reduced-motion:\s*reduce\b/.test(q)) throw Error(`the test page doesn't know ${q}`); return { matches: reduced }; } });
  jest.useFakeTimers({ now: Date.UTC(2030, 0, 10, 12) });
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  if (was) Object.defineProperty(globalThis, "matchMedia", was); else delete (globalThis as { matchMedia?: unknown }).matchMedia;
});
const pass = (ms: number) => { jest.advanceTimersByTime(ms); };

/** A sidebar with a long list, at its top. `asked` is every scroll that was asked of the list. */
function sidebar() {
  const heard: [string, () => void][] = [], asked: { top: number; behavior?: string }[] = [], on = { card: null as Card | null, chat: "", busy: false };
  let from = 0, to = 0, since = -Infinity;
  const never = () => { throw Error("something else than the list was scrolled"); };
  const list = {
    clientHeight: ROOM, scrollHeight: LONG, scrollIntoView: never,
    get scrollTop() { return from + (to - from) * Math.min(1, (Date.now() - since) / GLIDE); },
    set scrollTop(y: number) { from = to = Math.min(MOST, Math.max(0, y)); },
    getBoundingClientRect: () => ({ top: ABOVE, bottom: ABOVE + ROOM, height: ROOM }),
    scrollTo(o: { top: number; behavior?: string }) {
      asked.push(o);
      const at = this.scrollTop;
      this.scrollTop = o.top;
      if (o.behavior === "smooth") { from = at; since = Date.now(); }
    },
  };
  const row = () => { const top = ROWS[on.card?.topic ?? ""]; return top === undefined ? null : { getBoundingClientRect: () => ({ top: ABOVE + top - list.scrollTop, bottom: ABOVE + top - list.scrollTop + HIGH, height: HIGH }), scrollIntoView: never }; };
  const side = { addEventListener: (what: string, f: () => void) => { heard.push([what, f]); }, scrollTo: never, scrollIntoView: never };
  const along = following(side, list, { card: () => on.card, chat: () => on.chat, row, busy: () => on.busy }) as { follow(): void; reveal(now?: boolean): void; held(): boolean; go(scroll: () => void): void };
  return {
    on, asked, list, along,
    /** Another card in front, or none, and the page drawn anew. */
    front(card: Card | null) { on.card = card; along.follow(); },
    hand(...events: string[]) { for (const [what, f] of heard) if (events.includes(what)) f(); },
    /** The user scrolls there by hand, and lets go. */
    away(y: number) { this.hand("wheel"); list.scrollTop = y; pass(5000); },
    sees: (topic: string) => ROWS[topic]! >= list.scrollTop && ROWS[topic]! + HIGH <= list.scrollTop + ROOM,
  };
}
/** One that has shown its first card, whose topic was in sight. */
function begun() { const s = sidebar(); s.front({ id: "first", topic: "top" }); pass(5000); expect(s.asked).toEqual([]); return s; }

test("a row out of sight comes into sight, as far as the list goes, and one well in sight moves nothing", () => {
  for (const at of [0, 700, MOST]) for (let top = 0; top <= LONG - HIGH; top += 20) {
    const to = bring(top, HIGH, { at, room: ROOM, most: MOST });
    if (!(to >= 0 && to <= MOST && top >= to && top + HIGH <= to + ROOM)) throw Error(`a row at ${top} with the list at ${at} went to ${to}`);
    if (top >= at + 50 && top + HIGH <= at + ROOM - 50) expect([top, to]).toEqual([top, at]);
  }
  // A list that is all in sight stays, and of a row higher than the room the beginning shows.
  expect(bring(5, HIGH, { at: 0, room: ROOM, most: 0 })).toBe(0);
  const tall = bring(1000, 900, { at: 0, room: ROOM, most: MOST });
  expect([tall <= 1000, tall > 1000 - ROOM / 2]).toEqual([true, true]);
});

test("a card that comes to the front brings its topic into sight, up, down and at the end; one that is in sight moves nothing", () => {
  const s = begun();
  for (const [i, topic] of ["low", "middle", "last", "top"].entries()) {
    s.front({ id: `c${i}`, topic });
    pass(1000);
    expect([topic, s.sees(topic), s.asked.length]).toEqual([topic, true, i + 1]);
    pass(5000);
  }
  for (const { top } of s.asked) expect([top >= 0, top <= MOST]).toEqual([true, true]);
  s.front({ id: "beside", topic: "near" });
  s.front({ id: "general" });
  s.front(null);
  pass(5000);
  expect(s.asked).toHaveLength(4);
});

test("it jumps the first time and for whoever wants less motion, and glides otherwise", () => {
  const s = sidebar();
  s.front({ id: "a", topic: "low" });
  expect([s.sees("low"), s.asked[0]!.behavior]).toEqual([true, "instant"]);
  pass(5000);
  s.front({ id: "b", topic: "top" });
  expect([s.sees("top"), s.asked[1]!.behavior]).toEqual([false, "smooth"]);
  pass(5000);
  expect(s.sees("top")).toBe(true);
  reduced = true;
  s.front({ id: "c", topic: "low" });
  expect([s.sees("low"), s.asked[2]!.behavior]).toEqual([true, "instant"]);
});

test("whoever scrolls on is left there by news, also by a newer report that joins the card", () => {
  const s = begun();
  s.front({ id: "a", topic: "low" });
  pass(5000);
  s.away(0);
  for (const card of [{ id: "a", topic: "low" }, { id: "b", topic: "low", earlier: [{ id: "a" }] }, { id: "c", topic: "low", earlier: [{ id: "b" }, { id: "a" }] }, { id: "c", topic: "low", earlier: [{ id: "b" }, { id: "a" }] }]) { s.front(card); pass(5000); }
  expect([s.asked.length, s.list.scrollTop]).toEqual([1, 0]);
});

test("it goes there again for another card of the same topic, for the same one after it was minimized, and in another chat", () => {
  const s = begun(), card = { id: "a", topic: "low" };
  s.front(card);
  pass(5000);
  const again: [string, () => void][] = [
    ["another card", () => s.front({ id: "b", topic: "low" })],
    ["minimized and back", () => { s.front(null); s.front({ id: "b", topic: "low" }); }],
    ["another chat", () => { s.on.chat = "low"; s.along.follow(); }],
  ];
  for (const [i, [what, then]] of again.entries()) {
    s.away(0);
    then();
    pass(5000);
    expect([what, s.sees("low"), s.asked.length]).toEqual([what, true, i + 2]);
  }
});

test("while the user has a hand on the sidebar it waits, then goes once, to the card in front by then", () => {
  for (const how of [["pointerdown"], ["pointermove"], ["wheel"], ["touchstart", "touchmove"]]) {
    const s = begun();
    s.hand(...how);
    s.front({ id: "a", topic: "low" });
    pass(1000);
    // Still there: it counts from the last touch.
    s.hand(...how);
    s.front({ id: "b", topic: "middle" });
    pass(1400);
    expect([how, s.asked.length, s.along.held()]).toEqual([how, 0, true]);
    pass(1600);
    expect([how, s.asked.length, s.sees("middle"), s.along.held()]).toEqual([how, 1, true, false]);
    s.away(0);
    s.along.follow();
    pass(5000);
    expect([how, s.asked.length, s.list.scrollTop]).toEqual([how, 1, 0]);
  }
});

test("a card that is gone when the user lets go moves nothing", () => {
  const s = begun();
  s.hand("wheel");
  s.front({ id: "a", topic: "low" });
  s.front(null);
  pass(5000);
  expect(s.asked).toEqual([]);
});

test("while something in the list is moved or renamed it waits until that is over, however long, and then goes by itself, once", () => {
  const s = begun();
  s.on.busy = true;
  s.front({ id: "a", topic: "low" });
  for (let i = 0; i < 10; i++) { pass(1000); s.along.follow(); }
  expect(s.asked).toEqual([]);
  s.on.busy = false;
  pass(3000);
  expect([s.sees("low"), s.asked.length]).toEqual([true, 1]);
});

test("cards turned quickly end at the last one's row, also when that is in sight at the moment of the turn", () => {
  for (const early of [1, 50, 150, 390]) for (const turns of [["low", "near"], ["low", "middle"], ["low", "last"], ["low", "top", "low"], ["middle", "low", "near"], ["low", "near", "top"]]) {
    const s = begun();
    for (const [i, topic] of turns.entries()) { if (i) pass(early); s.front({ id: `c${i}`, topic }); }
    pass(5000);
    expect([early, turns, s.sees(turns.at(-1)!)]).toEqual([early, turns, true]);
  }
  // The case is a real one: the last row was in sight, and the list on its way elsewhere.
  const s = begun();
  s.front({ id: "a", topic: "low" });
  pass(10);
  expect([s.sees("near"), s.list.scrollTop > 0]).toEqual([true, true]);
  s.front({ id: "b", topic: "near" });
  pass(5000);
  expect(s.sees("near")).toBe(true);
});
