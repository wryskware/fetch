// The main chat's lines made into messages that know their topics, and a topic's stretches between long silences. Only
// what `web/threads.js` works out; how it is drawn is not covered here. Lines are written by hand, a moment for each.
import { expect, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import * as threads from "../web/threads.js";

interface Line { id: string; at: number; who: string; [k: string]: unknown }
interface Message { id: string; at: number; who: string; e: Line; topics: string[]; acts?: Line[] }
const { aboutOf } = threads as { aboutOf(e: Line): string };
const known = (id: string) => ["lake", "site", "new"].includes(id);
const gather = (lines: Line[]): Message[] => threads.gather(lines, known);

let at = 0;
const line = (id: string, who: string, over: object = {}): Line => ({ id, at: ++at, who, ...over });
const you = (id: string) => line(id, "you", { text: "words", about: [] });
/** A reply; with no `to` it was brought in from the Fetch before this one. */
const reply = (id: string, to?: string, about: string[] = []) => line(id, "fetch", { text: "so", about, ...(to && { to }) });
const brief = (id: string, about: string[] = []) => line(id, "fetch", { text: "since then", brief: true, about });
const did = (id: string, topic: string, to?: string, over: object = {}) => line(id, "act", { do: "tell", state: "done", line: "Told it", topic, ...(to && { to }), ...over });
const report = (id: string, topic: string) => line(id, "report", { topic, text: "Done." });
const settled = (id: string, topic: string, to?: string) => line(id, "settled", { how: "answered", topic, question: "Which?", answer: "A", ...(to && { to }) });

const by = (messages: Message[], id: string) => messages.find(m => m.id === id)!;
/** Each message as its id, who it is from, its topics and the acts it took. */
const told = (messages: Message[]) => messages.map(m => [m.id, m.who, [...m.topics].sort(), (m.acts ?? []).map(a => a.id)]);

// ---- 1: lines into messages ----

test("the acts of a turn come before its reply and join it, and the user's words have the topics of both", () => {
  expect(told(gather([you("q"), did("a", "site", "q"), did("b", "lake", "q"), reply("r", "q", ["lake"])]))).toEqual([
    ["q", "you", ["lake", "site"], []], ["r", "fetch", ["lake", "site"], ["a", "b"]]]);
});

test("words said while an earlier message is still being answered keep out of that turn, and have their own", () => {
  const m = gather([you("first"), you("second"), did("a1", "lake", "first"), reply("r1", "first", ["lake"]), did("a2", "site", "second"), reply("r2", "second")]);
  expect(told(m)).toEqual([["first", "you", ["lake"], []], ["second", "you", ["site"], []], ["r1", "fetch", ["lake"], ["a1"]], ["r2", "fetch", ["site"], ["a2"]]]);
});

for (const [what, between] of Object.entries({ "the user's next words": you("x"), "a report": report("x", "site"), "a brief": brief("x", ["site"]) }))
  test(`the acts of a turn all join its reply when ${what} came between them`, () => {
    // A start can take seconds: the rest goes on meanwhile.
    const m = gather([you("q"), did("a", "lake", "q"), { ...between, at: ++at }, did("b", "new", "q"), reply("r", "q")]);
    expect(told(m).filter(([id]) => id !== "x")).toEqual([["q", "you", ["lake", "new"], []], ["r", "fetch", ["lake", "new"], ["a", "b"]]]);
    expect(by(m, "x").topics).not.toContain("new");
  });

test("while its reply is still to come, an act stands by itself and already gives the user's words its topic", () => {
  expect(told(gather([you("q"), did("a", "lake", "q")]))).toEqual([["q", "you", ["lake"], []], ["a", "act", ["lake"], []]]);
});

test("an act that waited for a yes stands where the yes came, not with the reply that asked", () => {
  const m = gather([you("q"), reply("r", "q"), report("n", "site"), did("late", "lake", "q", { late: true })]);
  expect(told(m)).toEqual([["q", "you", ["lake"], []], ["r", "fetch", [], []], ["n", "report", ["site"], []], ["late", "act", ["lake"], []]]);
});

test("lines from the Fetch before this one, which name no words, go by what they stand beside", () => {
  expect(told(gather([you("q"), reply("r"), did("a", "lake"), you("q2"), reply("r2"), did("a2", "site"), you("q3"), did("a3", "new", "q3"), reply("r3", "q3")]))).toEqual([
    ["q", "you", ["lake"], []], ["r", "fetch", ["lake"], ["a"]], ["q2", "you", ["site"], []], ["r2", "fetch", ["site"], ["a2"]], ["q3", "you", ["new"], []], ["r3", "fetch", ["new"], ["a3"]]]);
});

test("a reply whose words are not loaded, as at the start of a part, still takes its acts", () => {
  expect(told(gather([did("a", "site", "earlier"), reply("r", "earlier", ["lake"])]))).toEqual([["r", "fetch", ["lake", "site"], ["a"]]]);
});

test("an answer given through the assistant is a message of its own that gives the user's words its topic; one that did not go through is only an act", () => {
  const m = gather([you("q"), settled("yes", "lake", "q"), did("a", "site", "q"), did("lost", "site", "q", { do: "answer", state: "failed", line: "Answered: Which?" }), reply("r", "q")]);
  expect(told(m)).toEqual([["q", "you", ["lake", "site"], []], ["yes", "settled", ["lake"], []], ["r", "fetch", ["site"], ["a", "lost"]]]);
});

test("a brief takes no acts and does not answer the words before it", () => {
  const m = gather([you("q"), brief("b", ["lake"]), did("a", "site")]);
  expect(by(m, "q").topics).not.toContain("lake");
  expect(by(m, "b")).toMatchObject({ topics: ["lake"] });
  expect(by(m, "b").acts ?? []).toEqual([]);
  expect(by(m, "a").topics).toEqual(["site"]);
});

test("a start is about the topic it made, never the one it grew from, and about none until that is there", () => {
  const start = (made?: string) => did("s", "lake", "q", { do: "start", line: "Started Map the shore", ...(made && { made }) });
  expect([aboutOf(start("new")), aboutOf(start()), aboutOf(did("t", "lake"))]).toEqual(["new", "", "lake"]);
  expect(by(gather([you("q"), start("new"), reply("r", "q")]), "q").topics).toEqual(["new"]);
  expect(by(gather([you("q"), start(), reply("r", "q")]), "q").topics).toEqual([]);
});

test("a topic that is not there is left out everywhere, and a topic counts once", () => {
  const m = gather([you("q"), did("a", "lake", "q"), did("b", "gone", "q"), reply("r", "q", ["gone", "lake"]), report("n", "gone"), report("n2", "site"), settled("s", "gone")]);
  expect(told(m)).toEqual([["q", "you", ["lake"], []], ["r", "fetch", ["lake"], ["a", "b"]], ["n", "report", [], []], ["n2", "report", ["site"], []], ["s", "settled", [], []]]);
});

test("whatever the order of lines, each ends up in exactly one message", () => {
  const kinds: ((id: string, to?: string) => Line)[] = [you, (id, to) => reply(id, to, ["lake"]), id => reply(id), id => brief(id, ["site"]), (id, to) => did(id, "lake", to),
    id => did(id, "site"), (id, to) => did(id, "lake", to, { late: true }), (id, to) => settled(id, "site", to), id => report(id, "lake")];
  const LONG = 4;
  for (let n = 0; n < kinds.length ** LONG; n++) {
    let to: string | undefined;
    const lines = Array.from({ length: LONG }, (_, i) => {
      const l = kinds[Math.floor(n / kinds.length ** i) % kinds.length]!(`l${i}`, to);
      // Now and then a line is about the words before the last.
      if (l.who === "you" && !(to && n % 2)) to = l.id;
      return l;
    });
    const got = gather(lines).flatMap(m => [m.e.id, ...(m.acts ?? []).map(a => a.id)]).sort();
    if (got.join() !== "l0,l1,l2,l3") throw Error(`${JSON.stringify(lines)} came out as ${got}`);
  }
});

// ---- 2: stretches ----

/** Messages at these moments, each about the topics named; a `~` before them makes it a brief. */
const items = (...all: [number, string][]) => all.map(([at, about]) => ({ at, e: about.startsWith("~") ? { brief: true } : {}, topics: about.replace("~", "").split(" ").filter(Boolean) }));
/** Each stretch as its topic, the moments it begins and ends with, and whether it is open. */
const spans = (list: ReturnType<typeof items>, open: string[] = []) => (threads.stretches(list, (id: string) => open.includes(id), 100) as { id: string; first: number; last: number; open: boolean }[])
  .map(s => [s.id, list[s.first]!.at, list[s.last]!.at, s.open]);

test("a stretch ends once its own topic was quiet for long, and the next thing about it begins another; only the last can be open", () => {
  // The site goes on all the while, and the lake's silence is counted from the last thing about it, not the first.
  const list = items([0, "lake"], [80, "lake site"], [160, "lake"], [170, "site"], [250, "site"], [300, "lake site"]);
  expect(spans(list, ["lake"])).toEqual([["lake", 0, 160, false], ["site", 80, 300, false], ["lake", 300, 300, true]]);
  expect(spans(list, ["site"])).toEqual([["lake", 0, 160, false], ["site", 80, 300, true], ["lake", 300, 300, false]]);
});

test("a brief neither begins a stretch nor prolongs one", () => {
  expect(spans(items([0, "lake"], [80, "~lake site"], [150, "lake"]), ["lake", "site"])).toEqual([["lake", 0, 0, false], ["lake", 150, 150, true]]);
});
