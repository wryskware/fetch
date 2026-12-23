// Changing what is on the page without losing what is under the pointer. Over a few lines of made-up elements, not a browser.
import { afterAll, beforeAll, expect, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import * as dom from "../web/dom.js";
import { drawn, element, useDom, type Element, type Node } from "./testing/page-dom";
import { random } from "./testing/store";

const { el, morph, time } = dom as { el(tag: string, props?: object, ...kids: unknown[]): Element; morph(box: Element, kids: Node[]): void; time(at: number, now?: number): string };
let end: () => void;
beforeAll(() => { end = useDom(); });
afterAll(() => end());

const row = (key: string, ...kids: unknown[]) => el("li", { "data-key": key }, ...kids);
/** Words on their own, as `el` makes them. */
const text = (s: string) => { const n = el("p", {}, s).firstChild!; n.remove(); return n; };
const box = (...kids: Node[]) => { const b = element("ul"); b.append(...kids); return b; };

test("a row that moves, changes or loses its neighbours stays the same element, and so does what is in it", () => {
  const b = box(...["a", "b", "c", "d"].map(k => row(k, el("button", { title: "old" }, `row ${k}`)))), was = new Map(b.children.map(c => [c.dataset.key, [c, c.firstChild]]));
  morph(b, [row("c", el("button", { title: "new" }, "row c, waits")), row("new", "x"), row("a", el("button", {}, "row a")), row("d", el("button", { title: "old" }, "row d"))]);
  expect(b.children.map(c => c.dataset.key)).toEqual(["c", "new", "a", "d"]);
  for (const key of ["a", "c", "d"]) {
    const now = b.children.find(c => c.dataset.key === key)!, [then, inside] = was.get(key)!;
    expect([key, now === then, now.firstChild === inside]).toEqual([key, true, true]);
  }
  expect(b.children.filter(c => c.dataset.key !== "new").map(c => (c.firstChild as Element).getAttribute("title"))).toEqual(["new", null, "old"]);
});

test("whatever stood there, afterwards it looks like what was asked for", () => {
  const seed = 20261222, r = random(seed);
  /** Children with keys that occur once, elements without one, and words, up to three deep. */
  const some = (deep: number): Node[] => {
    const keys = ["a", "b", "c", "d", "e"];
    return Array.from({ length: r.below(6) }, () => {
      if (r.chance(0.25)) return text(`text ${r.below(3)}`);
      const key = r.chance(0.6) ? keys.splice(r.below(keys.length), 1)[0] : undefined;
      return el(r.one(["li", "p"]), { ...(key && { "data-key": key }), ...(r.chance(0.5) && { class: r.one(["x", "y"]) }), ...(r.chance(0.3) && { title: r.one(["1", "2"]) }), ...(r.chance(0.3) && { style: `--t:${r.below(3)}` }) }, ...(deep ? some(deep - 1) : []));
    });
  };
  for (let i = 0; i < 400; i++) {
    const b = box(...some(2)), before = drawn(b), want = some(2), wanted = want.map(drawn).join("");
    morph(b, want);
    if (b.childNodes.map(drawn).join("") !== wanted) throw Error(`case ${i} of seed ${seed}: ${before}\nshould become ${wanted}\nand became ${drawn(b)}`);
  }
});

test("how long ago something was is said in minutes, then hours, then by its day", () => {
  const MIN = 60_000, now = Date.UTC(2030, 0, 10, 12), ago = (min: number) => time(now - min * MIN, now);
  expect([ago(0), ago(12), ago(3 * 60)]).toEqual(["just now", "12 min ago", "3 h ago"]);
  expect(ago(5 * 24 * 60)).not.toMatch(/ago|now/);
  expect(ago(5 * 24 * 60)).toContain("5");
});
