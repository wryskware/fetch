// Which unread reports share a card, and how they stand on it, and where what came with a report stands in a talk: `web/fold.js`. What the owner does with
// such a card is in stack.test.ts.
import { expect, test } from "bun:test";
// @ts-expect-error the page's own script has no types
import { cameWith, fold, holds, idsOf, picturesBefore, sumOf, underWords } from "../web/fold.js";

type Said = { id?: string; from: string; text: string };
type Report = { id: string; agent?: string; topic: string; text: string; options: { label: string; line: string }[]; urgent?: boolean; later?: number; said?: Said[] };
type Card = Report & { earlier?: Report[] };
/** A report of the agent "one" on the topic "t", unless it says otherwise. */
const r = (id: string, more: Partial<Report> = {}): Report => ({ id, agent: "one", topic: "t", text: `Did ${id}.`, options: [], later: 0, said: [], ...more });
/** The ids on each card, the one in full first. Read off the cards themselves, as the page draws them. */
const on = (c: Card) => [c.id, ...(c.earlier ?? []).map(e => e.id)];
const cards = (reports: Report[], kept?: string[][]) => (fold(reports, kept) as Card[]).map(on);
const OFFER = [{ label: "Start it", line: "Map the shore" }], SOON = 1_900_000_000_000, LATER = SOON + 36e5;

test("what one agent reported on one topic is one card: the newest in full, the ones before it with all their own, the last one first", () => {
  const [card, ...more] = fold([r("a"), r("b", { said: [{ from: "you", text: "and?" }] }), r("c")]) as Card[];
  expect(more).toEqual([]);
  expect(card).toMatchObject({ id: "c", text: "Did c.", topic: "t", agent: "one" });
  expect(card!.earlier).toMatchObject([{ id: "b", text: "Did b.", said: [{ from: "you", text: "and?" }] }, { id: "a", text: "Did a." }]);
});

test("another agent, or another topic, is another card, and a card stands where its oldest report would", () => {
  expect(cards([r("a"), r("b", { agent: "two" }), r("c", { topic: "u" }), r("d", { agent: "two" }), r("e")])).toEqual([["e", "a"], ["d", "b"], ["c"]]);
});

test("an agent's and a topic's name that run into each other are not taken for another's", () => {
  expect(cards([r("a", { agent: "x y", topic: "z" }), r("b", { agent: "x", topic: "y z" }), r("c", { agent: "x,y", topic: "z" }), r("d", { agent: "x", topic: "y,z" })])).toHaveLength(4);
});

test("an urgent report, one that offers something and one of nobody known keep a card of their own; the agent's others still come together", () => {
  for (const [what, own] of Object.entries({ urgent: { urgent: true }, "an offer": { options: OFFER }, "no agent": { agent: undefined }, "an empty agent": { agent: "" } }))
    expect([what, cards([r("a"), r("b", own), r("c"), r("d", own)])]).toEqual([what, [["c", "a"], ["b"], ["d"]]]);
});

test("snoozed reports are together only when they come back at the same time, and never with one that is not snoozed", () => {
  expect(cards([r("a", { later: SOON }), r("b"), r("c", { later: LATER }), r("d", { later: SOON }), r("e", { later: undefined })])).toEqual([["d", "a"], ["e", "b"], ["c"]]);
});

test("a card that is kept has what it had and nothing new; newer ones are together on the next, and it still loses what was read or snoozed", () => {
  const [a, b, c, d] = [r("a"), r("b"), r("c"), r("d")];
  expect(cards([a, b, c, d], [["b", "a"]])).toEqual([["b", "a"], ["d", "c"]]);
  expect(cards([b, c], [["b", "a"]])).toEqual([["b"], ["c"]]);
  expect(cards([{ ...a, later: SOON }, b, c], [["b", "a"]])).toEqual([["a"], ["b"], ["c"]]);
  expect(cards([a, b, c, d], [["a"], ["b"]])).toEqual([["a"], ["b"], ["d", "c"]]);
  expect(cards([a, b], [["gone"]])).toEqual([["b", "a"]]);
});

test("what was said before leaves out the reports that are on the card itself, on each of them, and nothing else", () => {
  const you = { id: "w", from: "you", text: "Go on." }, bare = { from: "agent", text: "Did a." }, before = (id: string) => ({ id, from: "agent", text: `Did ${id}.` });
  const all = [r("a", { said: [before("read")] }), r("b", { said: [before("read"), before("a"), bare, you] }), r("c", { said: [before("read"), before("a"), you, before("b")] })];
  const [card] = fold(all) as Card[], texts = (c: Card | Report) => c.said!.map(s => s.id ?? "bare");
  expect([card!, ...card!.earlier!].map(texts)).toEqual([["read", "w"], ["read", "bare", "w"], ["read"]]);
  // One that is on another card is not on this one, so it is still told.
  const [, next] = fold(all, [["a"]]) as Card[];
  expect([on(next!), texts(next!)]).toEqual([["c", "b"], ["read", "a", "w"]]);
});

test("all ids on a card are known, the newest first, also when only the ids of the earlier ones were kept, and for a question", () => {
  const [card] = fold([r("a"), r("b"), r("c")]) as Card[];
  expect(idsOf(card)).toEqual(["c", "b", "a"]);
  expect(idsOf({ id: "c", with: ["b", "a"] })).toEqual(["c", "b", "a"]);
  expect(idsOf({ id: "q", question: "Which?" })).toEqual(["q"]);
  expect(["a", "b", "c", "d"].map(id => holds(card, id))).toEqual([true, true, true, false]);
});

test("whatever is reported and whatever is kept, each report is on one card and no two cards could be one; the given list stays as it was", () => {
  let seed = 7;
  const below = (n: number) => { seed = Math.imul(seed, 48271) % 0x7fffffff; return Math.abs(seed) % n; };
  let shared = 0;
  for (let round = 0; round < 500; round++) {
    const all = Array.from({ length: below(9) }, (_, i) => r(`r${i}`, { agent: ["one", "two", ""][below(5) % 3], topic: ["t", "u"][below(2)]!, later: [0, 0, SOON, LATER][below(4)]!, urgent: !below(8), options: below(8) ? [] : OFFER }));
    const kept = below(2) ? [Array.from({ length: 1 + below(3) }, () => `r${below(10)}`)] : [], was = structuredClone(all), place = (id: string) => all.findIndex(x => x.id === id);
    const got = cards(all, kept), at = got.map(ids => Math.min(...ids.map(place))), say = JSON.stringify({ all, kept, got });
    if (JSON.stringify(got.flat().sort()) !== JSON.stringify(all.map(x => x.id).sort())) throw Error(`lost or doubled: ${say}`);
    if (at.some((n, i) => i > 0 && n < at[i - 1]!)) throw Error(`a card is not where its oldest is: ${say}`);
    /** Whether these two may be on one card. */
    const pair = (a: Report, b: Report) => !!a.agent && a.agent === b.agent && a.topic === b.topic && a.later === b.later && ![a, b].some(x => x.urgent || x.options.length);
    for (const ids of got) {
      if (ids.some((id, i) => i > 0 && !(place(id) < place(ids[i - 1]!) && pair(all[place(id)]!, all[place(ids[0]!)]!)))) throw Error(`wrong on a card: ${say}`);
      if (ids.length > 1) shared++;
    }
    if (!kept.length) for (const [i, x] of got.entries()) for (const y of got.slice(i + 1)) if (pair(all[place(x[0]!)]!, all[place(y[0]!)]!)) throw Error(`two cards that are one: ${say}`);
    expect(all).toEqual(was);
  }
  expect(shared).toBeGreaterThan(100);
});

test("what a small model says of the earlier reports is shown only on a card with exactly the reports it read", () => {
  const card = (on: string[], ...ids: string[]) => (fold(ids.map(id => (id === ids.at(-1) ? { ...r(id), sum: { on, points: [] } } : r(id)))) as Card[])[0]!;
  // The card has the newest first, and a sum the oldest.
  expect(sumOf(card(["a", "b", "c"], "a", "b", "c"))).toEqual({ on: ["a", "b", "c"], points: [] });
  for (const on of [["a", "b"], ["b", "c"], ["a", "b", "c", "d"], ["a", "x", "c"], []]) expect([on, sumOf(card(on, "a", "b", "c"))]).toEqual([on, null]);
  expect(sumOf(card(["a"], "a"))).toBeNull();
  expect(sumOf(fold([r("a"), r("b")])[0])).toBeNull();
});

test("the pictures of the earlier reports come once each, the latest report's first, without what the newest shows itself and what is gone", () => {
  const pic = (id: string, more = {}) => ({ id, name: `${id}.png`, ...more }), file = (id: string, kind = "picture", more = {}) => ({ id, name: id, kind, size: 1, ...more }), at = (how: string, p: { id: string }) => `/${how}/${p.id}`;
  const shown = (...reports: object[]) => (picturesBefore((fold(reports) as Card[])[0], at) as { id: string; src: string; report: string }[]).map(p => [p.id, p.src, p.report]);
  const old = { ...r("a"), pictures: [pic("lake"), pic("pier"), pic("lost", { gone: true })], files: [file("map"), file("film", "video"), file("notes", "page"), file("away", "picture", { gone: true })] };
  const mid = { ...r("b"), pictures: [pic("boat"), pic("lake")], files: [file("reeds")] };
  expect(shown(old, mid, { ...r("c"), pictures: [pic("boat")], files: [file("map")] })).toEqual([["lake", "/picture/lake", "b"], ["reeds", "/file/reeds", "b"], ["pier", "/picture/pier", "a"]]);
  expect(shown(old)).toEqual([]);
  expect(shown(r("a"), { ...r("b"), pictures: [pic("boat")] })).toEqual([]);
});

test("what came with a report is told in words for one and for several, and nothing is nothing", () => {
  const files = (...kinds: string[]) => kinds.map((kind, i) => ({ id: `${i}`, name: `${i}`, kind, size: 1 })), pictures = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: "picture" }));
  expect(cameWith(r("a"))).toBe("");
  expect(cameWith({ ...r("a"), pictures: [], files: [], plays: [] })).toBe("");
  for (const [kind, one, two] of [["picture", "1 picture", "2 pictures"], ["video", "1 film", "2 films"], ["audio", "1 sound", "2 sounds"], ["page", "1 file", "2 files"], ["other", "1 file", "2 files"]] as const)
    expect([kind, cameWith({ ...r("a"), files: files(kind) }), cameWith({ ...r("a"), files: files(kind, kind) })]).toEqual([kind, one, two]);
  // Pictures sent as such and as files are all pictures, and a film that the text only names came too.
  expect(cameWith({ ...r("a"), pictures: pictures(1), files: files("picture", "page", "other"), plays: files("video") })).toBe("2 pictures, 1 film, 2 files");
});

// ---- what came with a report, in a talk ----

type Came = { id: string; name: string; kind?: string; size?: number };
type Line = { id: string; at: number; who: string; kind?: string; by?: string; direct?: boolean; text: string; pictures?: Came[]; files?: Came[]; plays?: Came[] };
const NOON = 1_900_000_000_000;
/** What the agent "one" wrote in the talk so many seconds after noon, unless it says otherwise. */
const words = (id: string, sec: number, more: Partial<Line> = {}): Line => ({ id, at: NOON + sec * 1000, who: "agent", kind: "said", by: "one", direct: true, text: `Wrote ${id}.`, ...more });
const reported = (id: string, sec: number, more: Partial<Line> = {}): Line => ({ id, at: NOON + sec * 1000, who: "agent", kind: "report", by: "one", text: `Did ${id}.`, ...more });
const pic = (name: string): Came => ({ id: `id of ${name}`, name }), film = (name: string, more: Partial<Came> = {}): Came => ({ id: `id of ${name}`, name, kind: "video", size: 5, ...more });
/** The names of all that stands under each line. */
const under = (lines: Line[]) => Object.fromEntries((underWords(lines) as Line[]).map(l => [l.id, [l.pictures, l.files, l.plays].flatMap(f => f ?? []).map(f => f.name).sort()]));

test("what came with a report stands under the words its agent writes next, beside what they show themselves, and under nothing else; the given lines stay as they were", () => {
  const lines = [words("before", 0), reported("report", 10, { pictures: [pic("map.png")], files: [film("notes.md", { kind: "page" })], plays: [film("tide.mp4")] }), words("next", 20, { plays: [film("own.mp4")] }), words("later", 30)], was = structuredClone(lines);
  expect(under(lines)).toEqual({ before: [], report: [], next: ["map.png", "notes.md", "own.mp4", "tide.mp4"], later: [] });
  // Everything else of each line, and their order, is as it came.
  expect((underWords(lines) as Line[]).map(l => [l.id, l.at, l.text])).toEqual(was.map(l => [l.id, l.at, l.text]));
  expect(lines).toEqual(was);
});

test("it stays with the report when the user wrote in between, when more than five minutes passed, and when what comes next is another agent's, not said in the talk, or nothing", () => {
  const cases: Record<string, Line[]> = {
    "the user wrote": [{ id: "you", at: NOON + 5000, who: "you", text: "And?" }, words("next", 10)],
    "over five minutes": [words("next", 5 * 60 + 1)],
    "another agent": [words("next", 10, { by: "two" })],
    "not in the talk": [words("next", 10, { direct: undefined })],
    "nothing": [],
  };
  for (const [what, after] of Object.entries(cases)) expect([what, under([reported("report", 0, { pictures: [pic("map.png")], plays: [film("tide.mp4")] }), ...after])]).toEqual([what, { report: ["map.png", "tide.mp4"], ...Object.fromEntries(after.map(l => [l.id, []])) }]);
  // Just within the time it does not.
  expect(under([reported("report", 0, { pictures: [pic("map.png")] }), words("next", 5 * 60 - 1)])).toEqual({ report: [], next: ["map.png"] });
});

test("several reports before the same words all bring what they had, but not one that is too long ago, nor another agent's", () => {
  const lines = [reported("old", 0, { pictures: [pic("old.png")] }), reported("a", 200, { pictures: [pic("a.png")] }), reported("other", 210, { by: "two", pictures: [pic("other.png")] }), reported("b", 220, { files: [film("b.mp4")] }), words("next", 310)];
  expect(under(lines)).toEqual({ old: ["old.png"], a: [], other: ["other.png"], b: [], next: ["a.png", "b.mp4"] });
});

test("a film that came with the report and that the words name shows once, whether or not both are the same copy", () => {
  for (const id of ["id of tide.mp4", "id of its copy"]) for (const how of ["files", "plays"] as const)
    expect([id, how, under([reported("report", 0, { [how]: [film("tide.mp4")] }), words("next", 10, { plays: [film("tide.mp4", { id })] })])]).toEqual([id, how, { report: [], next: ["tide.mp4"] }]);
});

test("another film that only has the same name as the report's shows as well", () => {
  expect(under([reported("report", 0, { files: [film("tide.mp4")] }), words("next", 10, { plays: [film("tide.mp4", { id: "id of another", size: 6 })] })])).toEqual({ report: [], next: ["tide.mp4", "tide.mp4"] });
});
