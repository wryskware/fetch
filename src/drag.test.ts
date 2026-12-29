// The parts of moving projects and of clearing up that touch nothing of the page: where a dragged project lands, what is ticked, and what the button says.
import { expect, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import * as drag from "../web/drag.js";
// @ts-expect-error the page is plain JavaScript, without types
import * as tidy from "../web/tidy.js";

const DAY = 864e5, NOW = Date.UTC(2030, 0, 30, 12);
const landing: (at: number, by: number, height: number, first: number, last: number) => number = drag.landing, moved: <T>(list: T[], from: number, to: number) => T[] = drag.moved;

test("a dragged project lands as many places on as it was moved rows, and never outside those it may have", () => {
  expect([0, 9, 11, 39, 41, -11, -41].map(by => landing(2, by, 20, 0, 4))).toEqual([2, 2, 3, 4, 4, 1, 0]);
  expect([-1e6, -20, 20, 1e6].map(by => landing(2, by, 20, 1, 3))).toEqual([1, 1, 3, 3]);
  expect([-1e6, 1e6].map(by => landing(2, by, 20, 2, 2))).toEqual([2, 2]);
});

test("a move takes one to its place and leaves the others in their order, and the list it was given as it was", () => {
  const list = ["a", "b", "c", "d", "e"];
  expect([moved(list, 1, 3), moved(list, 3, 1), moved(list, 0, 4), moved(list, 4, 0)].map(l => l.join(""))).toEqual(["acdbe", "adbce", "bcdea", "eabcd"]);
  for (let from = 0; from < 5; from++) for (let to = 0; to < 5; to++) {
    const now = moved(list, from, to), one = list[from]!;
    expect([now[to], now.filter(x => x !== one)]).toEqual([one, list.filter(x => x !== one)]);
  }
  expect(list.join("")).toBe("abcde");
});

interface Quiet { id: string; project: string; last: number; tabs: number; done: boolean }
const quiet = (id: string, project: string, days: number, more: Partial<Quiet> = {}): Quiet => ({ id, project, last: NOW - days * DAY, tabs: 1, done: false, ...more });
const sorted = (topics: Quiet[], days: number): { old: Quiet[]; fresh: Quiet[] } => tidy.sorted(topics, [{ id: "z" }, { id: "" }, { id: "a" }], days, NOW);

test("topics quiet for the chosen days are ticked, and what a done one left whatever its age; by the sidebar's projects, the longest quiet first", () => {
  const topics = [quiet("a3", "a", 3), quiet("just", "z", 2), quiet("almost", "z", 1.99), quiet("z9", "z", 9), quiet("a5", "a", 5), quiet("loose", "", 4), quiet("left", "a", 0.1, { done: true }), quiet("elsewhere", "gone", 50)];
  const at = (days: number) => { const { old, fresh } = sorted(topics, days); return [old, fresh].map(l => l.map(t => t.id)); };
  expect(at(2)).toEqual([["z9", "just", "loose", "a5", "a3", "left", "elsewhere"], ["almost"]]);
  expect(at(7)).toEqual([["z9", "left", "elsewhere"], ["just", "almost", "loose", "a5", "a3"]]);
});

test("the button says what it will do, one or many, and nothing when nothing is ticked", () => {
  const deed: (ticked: Quiet[], shells: number) => string = tidy.deed, bare = quiet("bare", "a", 3, { tabs: 0 }), one = quiet("one", "a", 3), two = quiet("two", "a", 3, { tabs: 2 }), left = quiet("left", "a", 3, { done: true });
  expect([[], [bare], [one], [one, two, bare], [left], [left, one]].map(l => deed(l, 0))).toEqual(["", "Archive 1 topic", "Archive 1 topic and close 1 tab", "Archive 3 topics and close 3 tabs", "Close 1 tab", "Archive 1 topic and close 2 tabs"]);
  expect([deed([], 1), deed([], 4), deed([one], 3)]).toEqual(["Close 1 tab", "Close 4 tabs", "Archive 1 topic and close 4 tabs"]);
});

test("what came of it names what was archived and what was closed, and says so when it was nothing", () => {
  const said = (topics: string[], tabs: number): string => tidy.outcome({ topics, tabs });
  expect([said(["a"], 1), said(["a", "b"], 3), said([], 2)]).toEqual(["1 topic archived, 1 tab closed", "2 topics archived, 3 tabs closed", "2 tabs closed"]);
  expect(said([], 0)).toMatch(/nothing/i);
});
