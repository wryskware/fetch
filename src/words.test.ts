// The words around the user's message, held against the two that read them: the agent, which can only use the tools it has, and the mod, which finds in them
// what a reply is owed on. That the user's words and pictures come through whole for each kind of tools is tested in store/questions.test.ts.
import { expect, test } from "bun:test";
import type { Delivery } from "./store/types";
import { phrase } from "./words";

const CARD = "20301222-aaaaa", MESSAGE = "20301222-mmmmm";
const delivery = (d: Partial<Delivery> = {}): Delivery => ({ id: "d", topic: "t", agent: "claude:c1", message: MESSAGE, card: CARD, text: "Take B.", pictures: [], wants: true, auto: false, sender: "", aside: "", state: "waiting", tries: 0, why: "", created: 0, changed: 0, ...d });
const lines = (s: string) => s.split("\n");
// By a path the compiler does not follow: the mod is compiled against Claude Code's own types, which are not here.
const register: string = `${import.meta.dir}/../mod/hooks/register.ts`;
const { cardsIn } = await import(register) as { cardsIn(prompt: string): { id: string; wants: boolean }[] };

test("the last line tells the agent how to answer with what it has: Fetch's tool, Whistle's command, or its own session", () => {
  const last = (d: Partial<Delivery>, tools: "" | "fetch" | "whistle") => lines(phrase(delivery(d), tools)).at(-1)!;
  expect(last({}, "fetch")).toContain(`reply_on_card ${CARD}`);
  expect(last({}, "whistle")).toContain(`whistle reply ${CARD}`);
  for (const [d, tools] of [[{}, ""], [{ card: "" }, "whistle"], [{ card: "" }, ""]] as const) {
    expect(last(d, tools)).toContain("Answer here");
    expect(last(d, tools)).not.toMatch(/reply_on_card|whistle/i);
  }
  // Fetch's tool also takes words that are on no card, by the id they came with.
  expect(last({ card: "" }, "fetch")).toContain(`reply_on_card ${MESSAGE}`);
});

test("words that want no reply ask for none, whatever tools the agent has", () => {
  for (const tools of ["", "fetch", "whistle"] as const) for (const card of [CARD, ""]) {
    const last = lines(phrase(delivery({ wants: false, card }), tools)).at(-1)!;
    expect(last).not.toMatch(/Reply on the card|Answer here/);
    if (card) expect(last).toContain("no reply needed");
  }
});

test("Whistle's command is given the card Whistle knows, also for a later question on it", () => {
  const text = phrase(delivery({ card: `${CARD}.2` }), "whistle");
  expect(text.startsWith(`[whistle card ${CARD}] Take B.`)).toBe(true);
  expect(text).toContain(`whistle reply ${CARD} `);
  expect(text).not.toContain(".2");
  expect(phrase(delivery({ card: `${CARD}.2` }), "fetch")).toContain(`reply_on_card ${CARD}.2`);
});

test("a question that was closed is told of beside the user's words, not among them", () => {
  const text = phrase(delivery({ aside: 'The user closed your question X without an answer: "How deep?"' }), "fetch");
  expect(text).toMatch(/^\[card \S+\] Take B\.\n/);
  expect(text).toContain("How deep?");
  expect(cardsIn(text)).toEqual([{ id: CARD, wants: true }]);
});

test("the mod finds in every message for its tools the card it is on and whether a reply is owed", () => {
  for (const tools of ["fetch", "whistle"] as const) for (const wants of [true, false]) {
    const plain = phrase(delivery({ wants }), tools), withPictures = phrase(delivery({ wants, text: "Take B.\n\nAnd (this).", pictures: ["/p/a.png"], aside: "One was closed." }), tools);
    for (const text of [plain, withPictures]) expect(cardsIn(text)).toEqual([{ id: CARD, wants }]);
  }
  expect(cardsIn(phrase(delivery({ card: "" }), "fetch"))).toEqual([{ id: MESSAGE, wants: true }]);
  expect(cardsIn(phrase(delivery({ card: `${CARD}.2` }), "fetch"))).toEqual([{ id: `${CARD}.2`, wants: true }]);
});

test("a reply stays owed when the user's words quote another card's message", () => {
  const quoted = phrase(delivery({ card: "20301221-bbbbb", wants: false }), "fetch");
  expect(cardsIn(phrase(delivery({ text: `You were told this yesterday:\n${quoted}\nWhy did you not do it?` }), "fetch"))).toContainEqual({ id: CARD, wants: true });
});
