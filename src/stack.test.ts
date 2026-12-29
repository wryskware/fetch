// The stack of cards, what asks and under it what agents reported: which one is in front, and whose the words in the box are.
import { expect, test } from "bun:test";
// @ts-expect-error the page's own script has no types
import { OWN, Stack } from "../web/stack.js";

type Card = { id: string; topic: string; plan?: string; question: string; options: { label: string; line: string }[]; later?: number; back?: number };
type Hold = { id: string; why: string; in: string };
type Report = { id: string; topic: string; text: string; options: { label: string; line: string }[]; agent?: string; urgent?: boolean; later?: number; back?: number };
const card = (id: string, more: Partial<Card> = {}): Card =>
  ({ id, topic: `topic-${id}`, question: `Question ${id}?`, options: [{ label: "X", line: "the first" }, { label: "Y", line: "the second" }], ...more });
const hold = (id: string, chat = ""): Hold => ({ id, why: `Shall I ${id}?`, in: chat });
const tells = (id: string, more: Partial<Report> = {}): Report => ({ id, topic: `topic-${id}`, text: `Did ${id}.`, options: [], ...more });
/** Until when a card is snoozed, as the server says it. Only whether it is 0 counts here. */
const LATER = 1_900_000_000_000, away = <T extends Card | Report>(q: T, until = LATER) => ({ ...q, later: until });
const picture = (id: string) => ({ id, url: `/picture/${id}` });

const [a, b, c] = [card("a"), card("b"), card("c")], [r1, r2, r3] = [tells("r1"), tells("r2"), tells("r3")];
/** A stack that has heard these questions and nothing else. */
function open(...queue: Card[]) { const s = new Stack(); s.heard([], queue); return s; }
/** One that has heard these questions and these reports. */
function both(queue: Card[], reports: Report[]) { const s = new Stack(); s.heard([], queue, reports); return s; }
const front = (s: any): string | null => s.card?.id ?? null;
/** What is on a card: its id, and with reports that share it those of the earlier ones after it. */
const on = (c: any): string[] => [c.id, ...(c.earlier ?? []).map((r: any) => r.id)];
/** What is on each card of the chat on the screen, from the one in front on. */
const cards = (s: any): string[][] => (s.card ? [s.card, ...s.after] : s.folded.cards).map(on);
/** What the page does on a refresh: the stack goes through JSON, hears what is open, and opens the chat that was open. */
function refreshed(s: any, holds: Hold[], queue: Card[], reports: Report[] = []) {
  const kept = JSON.parse(JSON.stringify(s.save())), next = new Stack();
  next.restore(kept, picture);
  next.heard(holds, queue, reports);
  if (kept.chat) next.go(kept.chat);
  return next;
}
function answer(s: any, label: string, text = "") { s.choose(label); if (text) s.typed(text); }
const box = ({ box: { chosen, text, pics } }: any) => ({ chosen, text, pics: pics.map((p: any) => p.id) });
const EMPTY = { chosen: "", text: "", pics: [] };
/** All the words that were begun and not sent, with the card each answer is for. */
const begun = (s: any) => s.save().begun.map((x: any) => [x.chosen ? x.card?.id : "", x.text]);

// ---- the card in front stays in front ----

test("a card that arrives goes behind the one in front, ahead of it in the server's order or not, begun or not", () => {
  for (const begin of [() => {}, (s: any) => s.choose("X"), (s: any) => s.typed("hm")]) {
    const s = open(b);
    begin(s);
    s.heard([], [a, b]);
    s.heard([], [c, a, b]);
    expect(front(s)).toBe("b");
    expect(s.place).toEqual({ at: 3, of: 3 });
  }
});

test("a card that arrives in a topic's chat goes behind the one in front there too", () => {
  const one = card("one", { topic: "t" }), urgent = card("urgent", { topic: "t" }), s = open(one);
  s.go("t");
  s.heard([], [urgent, one]);
  expect(front(s)).toBe("one");
});

// ---- what was begun on a card is that card's own ----

test("an answer, its words and its pictures survive an arrival, a turn, another chat, being put off, and a refresh", () => {
  const queue = [b, a, c], mine = { chosen: "Y", text: "for a", pics: ["p1"] };
  const ways: Record<string, (s: any) => any> = {
    arrival: s => { s.heard([], [card("new"), ...queue]); return s; },
    turn: s => { s.turn(1); expect(box(s)).toEqual(EMPTY); s.turn(-1); return s; },
    chat: s => { s.go("elsewhere"); expect(box(s)).toEqual(EMPTY); s.go(""); return s; },
    putOff: s => {
      s.putOff();
      expect(box(s)).toEqual(EMPTY);
      s.heard([], [b, { ...a, later: LATER }, c]);
      s.heard([], queue);
      while (front(s) !== "a") s.turn(1);
      return s;
    },
    refresh: s => refreshed(s, [], queue),
  };
  for (const [name, way] of Object.entries(ways)) {
    let s = open(a);
    answer(s, "Y", "for a");
    s.pin(picture("p1"));
    s.heard([], queue);
    s = way(s);
    expect([name, front(s), box(s)]).toEqual([name, "a", mine]);
  }
});

test("words and a picture begun beside a card with nothing picked wait with it while it is snoozed", () => {
  const s = open(a, b);
  s.typed("half a thought");
  s.pin(picture("p1"));
  s.putOff();
  expect([front(s), box(s)]).toEqual(["b", EMPTY]);
  s.heard([], [b, away(a)]);
  s.go("elsewhere");
  s.go("");
  expect(box(s)).toEqual(EMPTY);
  s.heard([], [a, b]);
  s.turn(1);
  expect([front(s), box(s)]).toEqual(["a", { chosen: "", text: "half a thought", pics: ["p1"] }]);
});

test("each card keeps its own answer while the owner goes round, and over a refresh", () => {
  let s = open(a, b, c);
  answer(s, "X", "for a");
  s.turn(1);
  answer(s, "Y", "for b");
  s.turn(1);
  expect(box(s)).toEqual(EMPTY);
  s = refreshed(s, [], [a, b, c]);
  expect([front(s), box(s)]).toEqual(["c", EMPTY]);
  s.turn(1);
  expect([front(s), box(s)]).toEqual(["a", { chosen: "X", text: "for a", pics: [] }]);
  s.turn(1);
  expect([front(s), box(s)]).toEqual(["b", { chosen: "Y", text: "for b", pics: [] }]);
});

test("an answer put off in its topic's chat is not in the box as the answer to another card in the main chat", () => {
  const s = open(a, b);
  answer(s, "X", "for a");
  s.go(a.topic);
  s.putOff();
  s.go("");
  expect([front(s), box(s).chosen]).toEqual(["b", ""]);
  expect(begun(s)).toContainEqual(["a", "for a"]);
});

test("an answer whose card was put off somewhere else is not in the box as the answer to the next card", () => {
  const s = open(a, b);
  answer(s, "X", "for a");
  s.heard([], [{ ...a, later: LATER }, b]);
  // Whether the card stays or goes, the answer is a's.
  expect(s.box.chosen ? front(s) : "a").toBe("a");
  expect(begun(s)).toContainEqual(["a", "for a"]);
});

test("an answer whose only card was put off somewhere else is not left in the box with no card to go to", () => {
  const s = open(a);
  answer(s, "X", "for a");
  s.heard([], [{ ...a, later: LATER }]);
  expect([front(s), box(s).chosen]).not.toEqual([null, "X"]);
  expect(begun(s)).toContainEqual(["a", "for a"]);
});

// ---- what is sent goes where it was written ----

test("a picked answer goes to its card, and the next card starts with an empty box", () => {
  const s = open(a, b);
  answer(s, "X", "because");
  s.heard([], [c, a, b]);
  const sent = s.take();
  expect([sent.card.id, sent.chosen, sent.text]).toEqual(["a", "X", "because"]);
  expect(front(s)).toBe("c");
  expect(box(s)).toEqual(EMPTY);
});

test("words with nothing picked name the card they were begun beside, and it stays", () => {
  const s = open(a, b);
  s.typed("what is this about?");
  const sent = s.take();
  expect([sent.chosen, sent.text, sent.about]).toEqual(["", "what is this about?", "a"]);
  expect(front(s)).toBe("a");
});

test("words begun with nothing open name no card, whatever came up since and wherever they waited", () => {
  const ways: ((s: any) => any)[] = [s => s, s => { s.typed("hello there"); return s; }, s => { s.turn(1); s.turn(-1); return s; },
    s => { s.go("elsewhere"); s.go(""); return s; }, s => refreshed(s, [], [a, b])];
  for (const way of ways) {
    let s = open();
    s.typed("hello");
    s.heard([], [a, b]);
    s = way(s);
    const sent = s.take();
    expect([sent.text.slice(0, 5), sent.chosen, sent.about]).toEqual(["hello", "", ""]);
  }
});

test("words begun beside a card that is gone do not name the card that is there now", () => {
  const s = open(a, b);
  s.typed("why?");
  s.heard([], [b]);
  expect([front(s), box(s).text]).toEqual(["b", "why?"]);
  expect(s.take().about).toBe("");
});

// ---- going round ----

test("the owner goes round the open cards of the chat both ways, past the ends", () => {
  const s = open(a, b, c), seen: unknown[] = [];
  for (const step of [1, 1, 1, -1, -1]) { expect(s.turn(step)).toBe(true); seen.push(front(s)); }
  expect(seen).toEqual(["b", "c", "a", "c", "b"]);
  expect(s.place).toEqual({ at: 2, of: 3 });
});

test("with fewer than two cards there is nothing to turn to, and the box is left alone", () => {
  const none = open(), one = open(a);
  one.typed("words");
  expect([none.turn(1), one.turn(1), one.turn(-1)]).toEqual([false, false, false]);
  expect([front(one), box(one).text]).toEqual(["a", "words"]);
});

/** The cards of the chat on the screen, by going round them once. */
const round = (s: any) => { const ids: (string | null)[] = []; for (let n = s.card ? s.behind + 1 : 0; n > 0; n--) { ids.push(front(s)); s.turn(1); } return ids.sort(); };

test("a snoozed card is in no chat's round, however often its chat is opened, until its time is up", () => {
  const [one, two] = [card("one", { topic: "t" }), card("two", { topic: "t" })], s = open(one, two, c);
  s.go("t");
  s.putOff();
  for (const heard of [[one, two, c], [two, c, away(one)]]) {
    s.heard([], heard);
    for (let i = 0; i < 3; i++) for (const [chat, there] of [["", ["c", "two"]], ["t", ["two"]]] as const) {
      s.go(chat);
      expect([chat, round(s), s.place.of]).toEqual([chat, [...there], there.length]);
    }
  }
  s.heard([], [one, two, c]);
  expect(round(s)).toEqual(["one", "two"]);
  s.go("");
  expect(round(s)).toEqual(["c", "one", "two"]);
});

test("when all that asks is snoozed no card is in front and there is nothing to turn to", () => {
  const s = open(away(a), away(b));
  for (const chat of ["", a.topic]) {
    s.go(chat);
    expect([front(s), s.place, s.behind, s.turn(1), s.folded.of]).toEqual([null, { at: 0, of: 0 }, 0, false, 0]);
  }
});

// ---- leaving at once, and coming back ----

test("a card answered or put off leaves at once and stays away while the server still lists it", () => {
  for (const leave of [(s: any) => { s.choose("X"); s.take(); }, (s: any) => s.putOff()]) {
    const s = open(a, b);
    leave(s);
    expect([front(s), s.place.of]).toEqual(["b", 1]);
    s.heard([], [a, b]);
    expect([front(s), s.place.of]).toEqual(["b", 1]);
  }
});

test("an answer that did not go out is on its card again with all that was typed", () => {
  const s = open(a, b);
  answer(s, "X", "because");
  s.pin(picture("p1"));
  s.back(s.take());
  expect([front(s), box(s)]).toEqual(["a", { chosen: "X", text: "because", pics: ["p1"] }]);
});

test("an answer that did not go out waits on its card when another was begun meanwhile", () => {
  const s = open(a, b);
  answer(s, "X", "for a");
  const sent = s.take();
  answer(s, "Y", "for b");
  s.back(sent);
  expect([front(s), box(s)]).toEqual(["b", { chosen: "Y", text: "for b", pics: [] }]);
  s.turn(1);
  expect([front(s), box(s)]).toEqual(["a", { chosen: "X", text: "for a", pics: [] }]);
});

test("words to Fetch that did not go out do not bring back the card that was answered since", () => {
  const s = open(a, b);
  s.typed("a word to Fetch");
  const words = s.take();
  s.choose("X");
  s.take();
  s.back(words);
  expect(front(s)).toBe("b");
  expect(begun(s)).toContainEqual(["", "a word to Fetch"]);
});

test("words to Fetch that did not go out leave the card in front where it is", () => {
  const s = open();
  s.typed("hello");
  const words = s.take();
  s.heard([], [a]);
  s.heard([], [b, a]);
  s.back(words);
  expect([front(s), box(s).text]).toEqual(["a", "hello"]);
});

test("words to Fetch that did not go out are in the box again once what was begun meanwhile is sent", () => {
  const s = open();
  s.typed("hello");
  const words = s.take();
  s.heard([], [a]);
  answer(s, "X", "for a");
  s.back(words);
  expect(box(s)).toEqual({ chosen: "X", text: "for a", pics: [] });
  s.take();
  s.heard([], []);
  expect([front(s), box(s).text]).toEqual([null, "hello"]);
});

// ---- the card changes or goes while it is answered ----

test("a card that goes while an answer is picked on it stays, closed, until it is let go, and its words are then for Fetch", () => {
  const s = open(a, b);
  answer(s, "X", "because");
  s.heard([], [b]);
  expect([front(s), s.card.closed, box(s).text]).toEqual(["a", true, "because"]);
  s.letGo();
  expect([front(s), !!s.card.closed]).toEqual(["b", false]);
  const sent = s.take();
  expect([sent.chosen, sent.text, sent.about]).toEqual(["", "because", ""]);
});

test("a card that goes with nothing picked on it just goes, and words for Fetch stay in the box", () => {
  const s = open(a);
  s.typed("words");
  s.heard([], []);
  expect([front(s), box(s).text]).toEqual([null, "words"]);
});

test("an option picked for a question or options that changed no longer counts; words still go to that card", () => {
  for (const now of [{ ...a, question: "Something else?" }, { ...a, options: [{ label: "X", line: "means another thing" }] }]) {
    const bare = open(a);
    bare.choose("X");
    bare.heard([], [now]);
    expect([front(bare), bare.box.chosen, bare.box.changed]).toEqual(["a", "", true]);

    const worded = open(a);
    answer(worded, "X", "because");
    worded.heard([], [now]);
    expect(worded.box.changed).toBe(true);
    const sent = worded.take();
    expect([sent.card.id, sent.chosen, sent.text]).toEqual(["a", OWN, "because"]);
  }
});

test("a question that changed while its answer waited behind another card, or over a refresh, is noticed too", () => {
  const now = { ...a, question: "Something else?" };
  const waited = open(a, b);
  waited.choose("X");
  waited.turn(1);
  waited.heard([], [now, b]);
  waited.turn(1);
  const kept = open(a);
  kept.choose("X");
  for (const s of [waited, refreshed(kept, [], [now])]) expect([front(s), s.box.chosen, s.box.changed]).toEqual(["a", "", true]);
});

test("a question that is only sent again keeps its answer", () => {
  const s = open(a);
  s.choose("X");
  s.heard([], [structuredClone(a)]);
  expect([s.box.chosen, s.box.changed]).toEqual(["X", false]);
});

// ---- an act that waits for a yes ----

test("an act waiting for a yes comes to the front when the box is unused, and the card before it is next after", () => {
  const s = open(a, b);
  s.heard([hold("h")], [a, b]);
  expect(front(s)).toBe("h");
  s.settled(s.card);
  s.heard([hold("h")], [a, b]);
  expect([front(s), s.place.of]).toEqual(["a", 2]);
});

test("an act waiting for a yes never comes up over a begun answer, words or picture, then or later; it waits in the stack", () => {
  for (const begin of [(s: any) => s.choose("X"), (s: any) => s.typed("hm"), (s: any) => s.pin(picture("p"))]) {
    const s = open(a, b);
    begin(s);
    const was = box(s);
    s.heard([hold("h")], [a, b]);
    expect([front(s), box(s), s.place.of]).toEqual(["a", was, 3]);
    // Nothing is begun any more, and it is not news now.
    if (was.chosen) s.choose("X"); else if (was.text) s.typed(""); else s.unpin(s.box.pics[0]);
    s.heard([hold("h")], [a, b]);
    expect(front(s)).toBe("a");
  }
});

// ---- which card is next ----

test("after an answer the cards not turned away from come first, in the server's order", () => {
  const s = open(a, b, c), urgent = card("urgent");
  s.turn(1); // away from a, to b
  s.heard([], [urgent, a, b, c]);
  const order: (string | null)[] = [];
  for (let i = 0; i < 4; i++) { order.push(front(s)); s.choose("X"); s.take(); }
  expect(order).toEqual(["b", "urgent", "c", "a"]);
});

test("after turning back and answering, the card one came back from is next", () => {
  const s = open(a, b, c);
  s.turn(1); // a to b
  s.turn(-1); // back to a
  s.choose("X");
  s.take();
  expect(front(s)).toBe("b");
});

test("a card that arrives after all others were turned away from comes before those", () => {
  const s = open(a, b, c);
  s.turn(1);
  s.turn(1);
  s.choose("X"); // c; only a and b are left, both turned away from
  s.take();
  expect(front(s)).toBe("a");
  s.heard([], [a, b, card("new")]);
  s.choose("X");
  s.take();
  expect(front(s)).toBe("new");
});

// ---- the main chat and the topics' ----

test("a topic's chat has its own cards and acts; the main chat has every question and only its own acts", () => {
  const cards = [card("t1", { topic: "t" }), card("u1", { topic: "u" }), card("t2", { topic: "t" })], holds = [hold("main"), hold("in-t", "t")];
  const s = new Stack();
  s.heard(holds, cards);
  const round = () => { const ids = new Set<string | null>(); for (let i = 0; i < s.place.of; i++) { ids.add(front(s)); s.turn(1); } return [...ids].sort(); };
  expect(round()).toEqual(["main", "t1", "t2", "u1"]);
  s.go("t");
  expect(round()).toEqual(["in-t", "t1", "t2"]);
  s.go("u");
  expect(round()).toEqual(["u1"]);
  s.go("quiet");
  expect([front(s), s.place.of]).toEqual([null, 0]);
});

test("an answer goes with its card into its topic's chat and back; words to Fetch stay in the chat they were typed in", () => {
  const other = card("other", { topic: "t" }), mine = card("mine", { topic: "t" }), s = open(other, mine);
  s.turn(1);
  answer(s, "X", "half");
  s.go("t");
  expect([front(s), box(s)]).toEqual(["mine", { chosen: "X", text: "half", pics: [] }]);
  s.typed("half more");
  s.go("");
  expect([front(s), box(s)]).toEqual(["mine", { chosen: "X", text: "half more", pics: [] }]);
  s.take();

  s.typed("to Fetch");
  s.go("t");
  expect(box(s)).toEqual(EMPTY);
  s.go("");
  expect(box(s)).toEqual({ chosen: "", text: "to Fetch", pics: [] });
});

// ---- closed, or answered with yes or no ----

test("a closed card is gone from every chat, also once the server no longer lists it, and over a refresh", () => {
  for (const at of ["", a.topic]) for (const later of [(s: any) => s, (s: any) => refreshed(s, [], [b])]) {
    let s = open(a, b);
    s.go(a.topic);
    s.go(at); // it was in front in both chats
    answer(s, "X", "because");
    s.settled(s.card);
    const ids = (chat: string) => { s.go(chat); return [front(s), s.place.of]; };
    expect([ids(""), ids(a.topic)]).toEqual([["b", 1], [null, 0]]); // the server still lists it
    s.heard([], [b]);
    s = later(s);
    expect([ids(""), ids(a.topic)]).toEqual([["b", 1], [null, 0]]);
  }
});

test("closing a card drops the answer picked on it and keeps the words and pictures in the box, for Fetch and not for the next card", () => {
  for (const label of ["X", OWN]) for (const queue of [[a, b], [a]]) {
    const s = open(...queue);
    answer(s, label, "because");
    s.pin(picture("p1"));
    s.settled(s.card);
    s.heard([], queue.slice(1));
    expect([front(s), box(s)]).toEqual([queue[1]?.id ?? null, { chosen: "", text: "because", pics: ["p1"] }]);
    const sent = s.take();
    expect([sent.chosen, sent.text, sent.about]).toEqual(["", "because", ""]);
  }
});

test("a card closed with an answer picked and no words leaves nothing behind, and the next card's own answer comes up", () => {
  const s = open(a, b);
  s.turn(1);
  answer(s, "Y", "for b");
  s.turn(1);
  s.choose("X");
  s.settled(s.card);
  s.heard([], [b]);
  expect([front(s), box(s)]).toEqual(["b", { chosen: "Y", text: "for b", pics: [] }]);
  expect(begun(s)).toEqual([["b", "for b"]]);
});

test("words begun beside a card in another chat are still there after it is closed, and no ghost of the card with them", () => {
  const s = open(a);
  s.typed("in the main chat");
  s.go(a.topic);
  s.choose("X");
  s.settled(s.card);
  s.heard([], []);
  expect([front(s), box(s)]).toEqual([null, EMPTY]);
  s.go("");
  expect([front(s), box(s)]).toEqual([null, { chosen: "", text: "in the main chat", pics: [] }]);
  expect(s.take().about).toBe("");
});

test("words left beside a card, which is then closed from its topic's chat, are in the main chat's box and bring no ghost of it", () => {
  const s = open(a, b);
  s.typed("beside a");
  s.turn(1); // the words wait with a, and b is in front
  s.go(a.topic);
  s.settled(s.card);
  s.heard([], [b]);
  s.go("");
  expect([front(s), s.place.of, box(s).text]).toEqual(["b", 1, "beside a"]);
  expect(s.take().about).toBe("");
});

test("words written beside an act stay for Fetch when it gets its yes or no", () => {
  const s = open(a);
  s.heard([hold("h")], [a]);
  s.typed("and hurry");
  s.settled(s.card);
  s.heard([], [a]);
  expect([front(s), box(s).text, s.take().about]).toEqual(["a", "and hurry", ""]);
});

// ---- a snoozed card that is looked at ----

test("a snoozed card that is looked at is in front and still snoozed: it counts in no place, the others are there to turn to, and it can be answered", () => {
  const s = open(a, b, away(c));
  expect(s.to("c")).toBe(true);
  expect([front(s), !!s.card.later, s.place, s.behind]).toEqual(["c", true, { at: 0, of: 2 }, 2]);
  s.heard([], [a, b, away(c)]); // news doesn't take it away
  expect(front(s)).toBe("c");
  answer(s, "X", "after all");
  const sent = s.take();
  expect([sent.card.id, sent.chosen, sent.text]).toEqual(["c", "X", "after all"]);
  s.heard([], [a, b]);
  expect(round(s)).toEqual(["a", "b"]);
});

test("left again, snoozed anew, turned away from or left for another chat, it is out of the round, and what was begun on it is there at the next look", () => {
  const ways: Record<string, (s: any) => void> = { leave: s => s.leave(), putOff: s => s.putOff(), turn: s => s.turn(1), back: s => s.turn(-1), go: s => { s.go("elsewhere"); s.go(""); } };
  for (const [name, way] of Object.entries(ways)) {
    const s = open(a, b, away(c));
    s.turn(1);
    answer(s, "Y", "for b");
    s.to("c");
    expect([name, box(s)]).toEqual([name, EMPTY]);
    answer(s, "X", "for c");
    s.pin(picture("p1"));
    way(s);
    // The one that was in front before is there again. Which one it is after the owner turned or went away is left open.
    if (name === "leave" || name === "putOff") expect([name, front(s), box(s)]).toEqual([name, "b", { chosen: "Y", text: "for b", pics: [] }]);
    s.heard([], [a, b, away(c, LATER + 1)]);
    expect([name, round(s), s.place.of]).toEqual([name, ["a", "b"], 2]);
    s.to("c");
    expect([name, front(s), box(s)]).toEqual([name, "c", { chosen: "X", text: "for c", pics: ["p1"] }]);
  }
});

test("after a look at one snoozed card and then at another, the card in front before both is there again", () => {
  const s = open(a, b, away(c), away(card("d")));
  s.turn(1);
  s.to("c");
  s.to("d");
  s.leave();
  expect([front(s), round(s)]).toEqual(["b", ["a", "b"]]);
});

test("another chat opened, or a refresh, during a look at a snoozed card leaves the stack as it was before that look", () => {
  for (const small of [false, true]) for (const [way, leave] of [["another chat", (s: any) => { s.go("elsewhere"); s.go(""); return s; }], ["a refresh", (s: any) => refreshed(s, [], [a, b, { ...c, later: 1 }])]] as const) {
    let s = open(a, b, { ...c, later: 1 });
    s.turn(1);
    if (small) s.minimize();
    s.to("c");
    s = leave(s);
    if (small) { expect([way, front(s)]).toEqual([way, null]); s.open(); }
    expect([way, small, front(s)]).toEqual([way, small, "b"]);
  }
});

test("a snoozed card whose time is up while it is looked at stays in front and counts like the others", () => {
  const s = open(a, b, away(c));
  s.to("c");
  s.heard([], [c, a, b]);
  s.leave(); // there is nothing to put back any more
  expect([front(s), s.place]).toEqual(["c", { at: 1, of: 3 }]);
});

test("a snoozed card is found in the main chat and its own topic's, not in another topic's", () => {
  for (const [chat, found] of [["", true], [c.topic, true], [a.topic, false]] as const) {
    const s = open(a, away(c));
    s.go(chat);
    expect([chat, s.to("c"), front(s)]).toEqual([chat, found, found ? "c" : "a"]);
  }
});

// ---- minimized ----

test("minimized, no card is in front: an answer picked waits on its card, what is typed goes to Fetch and names no card, and opened again the card is there with its answer", () => {
  const s = open(a, b, c);
  s.turn(1);
  answer(s, "Y", "for b");
  s.pin(picture("p1"));
  s.minimize();
  expect([s.card, box(s), s.folded.of, s.folded.first.id]).toEqual([null, EMPTY, 3, "b"]);
  s.typed("how is it going?");
  const sent = s.take();
  expect([sent.card, sent.chosen, sent.text, sent.about]).toEqual([null, "", "how is it going?", ""]);
  s.open();
  expect([front(s), box(s), s.place]).toEqual(["b", { chosen: "Y", text: "for b", pics: ["p1"] }, { at: 2, of: 3 }]);
});

test("words begun beside a card with nothing picked stay in the box when it is minimized, and name no card if they are sent then", () => {
  const s = open(a, b);
  s.typed("by the way");
  s.minimize();
  expect(box(s).text).toBe("by the way");
  expect(s.take()).toMatchObject({ chosen: "", text: "by the way", about: "" });
  expect(s.card).toBeNull();
});

test("it stays minimized when questions come, change and go, in other chats and over a refresh, and what is minimized counts this chat's cards", () => {
  let s: any = open(a, b);
  s.turn(1);
  s.minimize();
  const small = (what: string, of: number, first: string | null) => expect([what, s.card, s.folded.of, s.folded.first?.id ?? null]).toEqual([what, null, of, first]);
  small("at once", 2, "b");
  s.heard([], [c, a, b]);
  small("one more came", 3, "b");
  s.go(a.topic);
  small("its topic's chat", 1, "a");
  s.go("elsewhere");
  small("a chat where nothing asks", 0, null);
  s.go("");
  small("back in the main chat", 3, "b");
  s = refreshed(s, [], [c, a, b]);
  small("a refresh", 3, "b");
  s.open();
  expect(front(s)).toBe("b");
  expect(s.folded.of).toBe(0);
});

test("an act that comes to wait for a yes opens it, but not over words or a picture begun; then it waits there, and is the one in front once it is opened", () => {
  const free = open(a, b);
  free.minimize();
  free.heard([hold("h")], [a, b]);
  expect(front(free)).toBe("h");
  for (const begin of [(s: any) => s.typed("wait"), (s: any) => s.pin(picture("p"))]) {
    const s = open(a, b);
    s.minimize();
    begin(s);
    const was = box(s);
    s.heard([hold("h")], [a, b]);
    expect([s.card, box(s), s.folded.of]).toEqual([null, was, 3]);
    const { first } = s.folded;
    s.open();
    expect([front(s), box(s)]).toEqual([first.id, was]);
  }
});

test("once nothing asks any more in any chat the next question comes up as usual; while something does, in whichever chat, it doesn't", () => {
  const s = open(a, b);
  s.minimize();
  s.go("elsewhere");
  s.heard([], [b, away(a)]);
  s.go("");
  s.heard([], [b, c, away(a)]);
  expect([s.card, s.folded.of]).toEqual([null, 2]);
  s.heard([], [away(a)]); // what is snoozed doesn't ask
  s.heard([], [c, away(a)]);
  expect(front(s)).toBe("c");
});

test("a card that is asked for opens it, with the words typed meanwhile not lost", () => {
  const s = open(a, b);
  answer(s, "X", "for a");
  s.minimize();
  s.typed("to Fetch");
  expect(s.to("b")).toBe(true);
  expect([front(s), s.folded.of]).toEqual(["b", 0]);
  expect(begun(s)).toContainEqual(["", "to Fetch"]);
  s.to("a");
  expect(box(s)).toEqual({ chosen: "X", text: "for a", pics: [] });
  expect(begun(s)).toContainEqual(["", "to Fetch"]);
});

test("a snoozed card that is looked at while the stack is minimized goes back to that: minimized again, and the card from before it is the one that opens", () => {
  for (const back of ["leave", "putOff"]) {
    const s = open(a, b, away(c));
    s.turn(1);
    s.minimize();
    s.to("c");
    expect(front(s)).toBe("c");
    s[back]();
    expect([back, s.card, s.folded.of]).toEqual([back, null, 2]);
    s.open();
    expect([back, front(s)]).toEqual([back, "b"]);
  }
});

for (const [when, queue] of [["while the stack is minimized", [a, away(c)]], ["while nothing asks", [away(c)]]] as const)
  test(`words typed to Fetch ${when} are in the box again after a look at a snoozed card, and don't stay behind with it`, () => {
    const s = open(...queue);
    s.minimize();
    s.typed("to Fetch");
    s.to("c");
    s.leave();
    expect([s.card, box(s).text]).toEqual([null, "to Fetch"]);
  });

// ---- reports ----

/** The cards of the chat on the screen as they stand in the round, from the one in front on. */
const order = (s: any): (string | null)[] => [front(s), ...s.after.map((c: any) => c.id)];
const REPLY = { chosen: OWN, text: "for r1", pics: ["p1"] };
function reply(s: any) { answer(s, OWN, "for r1"); s.pin(picture("p1")); }

test("reports stand after the questions, in the order they were given, and a topic's chat has only its own", () => {
  const own = tells("own", { topic: a.topic }), s = both([a, b], [r2, own, r1]);
  expect([order(s), s.place]).toEqual([["a", "b", "r2", "own", "r1"], { at: 1, of: 5 }]);
  s.go(a.topic);
  expect(order(s)).toEqual(["a", "own"]);
  s.go(r1.topic);
  expect(order(s)).toEqual(["r1"]);
  s.go("elsewhere");
  expect([front(s), s.place.of]).toEqual([null, 0]);
});

test("a question that comes in goes in front of a report, but not over a reply, words or a picture begun there; then it comes up once those are sent", () => {
  const q = card("q", { topic: r1.topic });
  for (const chat of ["", r1.topic]) {
    const free = both([], [r1, r2]);
    free.go(chat);
    free.heard([], [q], [r1, r2]);
    expect([chat, front(free)]).toEqual([chat, "q"]);
    for (const begin of [(s: any) => answer(s, OWN, "go on"), (s: any) => s.choose(OWN), (s: any) => s.typed("hm"), (s: any) => s.pin(picture("p"))]) {
      const s = both([], [r1, r2]);
      s.go(chat);
      begin(s);
      const was = box(s);
      s.heard([], [q], [r1, r2]);
      expect([chat, front(s), box(s)]).toEqual([chat, "r1", was]);
      expect(s.take().card.id).toBe("r1");
      expect([chat, front(s)]).toEqual([chat, "q"]);
    }
  }
});

test("a question that waited for the box comes in front of a report also when what was begun there is not sent but let go of", () => {
  const ways: Record<string, [begin: (s: any) => void, letGo: (s: any) => void]> = {
    "a reply": [s => s.choose(OWN), s => s.choose(OWN)], "words": [s => s.typed("hm"), s => s.typed("")], "a picture": [s => s.pin(picture("p")), s => s.unpin(s.box.pics[0])],
  };
  const over = Object.entries(ways).map(([what, [begin, letGo]]) => {
    const s = both([], [r1]);
    begin(s);
    s.heard([], [a], [r1]);
    letGo(s);
    expect([what, box(s)]).toEqual([what, EMPTY]);
    return [what, front(s)];
  });
  expect(over).toEqual(Object.keys(ways).map(what => [what, "a"]));
});

test("a report the owner turned to from the questions stays in front of those, also after a look elsewhere or a refresh; one that comes later goes over it, and so does one that time brought back", () => {
  const ways: Record<string, (s: any) => void> = { "on past the questions": s => { s.turn(1); s.turn(1); }, "back past the first": s => s.turn(-1), "to that card": s => s.to("r1") };
  for (const [name, way] of Object.entries(ways)) {
    const turned = () => { const s = both([a, b], [r1]); way(s); expect([name, front(s)]).toEqual([name, "r1"]); return s; };
    let s: any = turned();
    s.heard([], [a, b], [r1, r2]);
    s.go("elsewhere");
    s.go("");
    expect([name, front(s)]).toEqual([name, "r1"]);
    s = refreshed(s, [], [a, b], [r1, r2]);
    expect([name, front(s)]).toEqual([name, "r1"]);
    s.heard([], [a, c, b], [r1, r2]);
    expect([name, front(s)]).toEqual([name, "c"]);

    const back = turned();
    back.heard([], [b, away(a)], [r1]);
    expect([name, front(back)]).toEqual([name, "r1"]);
    back.heard([], [{ ...a, later: 0, back: LATER }, b], [r1]);
    expect([name, front(back)]).toEqual([name, "a"]);
  }
});

test("after a card is dealt with come the questions not turned past, then those turned past for another question, then the reports, and last the questions turned past for a report", () => {
  /** Deals with whatever is in front, one after the other. */
  const all = (s: any) => { const ids: (string | null)[] = []; while (s.card && ids.length < 9) { ids.push(front(s)); s.settled(s.card); } return ids; };
  const straight = both([a, b], [r1, r2]);
  expect(all(straight)).toEqual(["a", "b", "r1", "r2"]);
  const question = both([a, b, c], [r1, r2]);
  question.turn(1); // away from a, to b
  expect(all(question)).toEqual(["b", "c", "a", "r1", "r2"]);
  const report = both([a], [r1, r2]);
  report.turn(1); // away from a, to r1
  expect(all(report)).toEqual(["r1", "r2", "a"]);
});

test("a report doesn't take the place of a question, an act or a report in front, whatever its place in the order", () => {
  for (const [first, holds, queue, reports] of [["a", [], [a], []], ["h", [hold("h")], [], []], ["r1", [], [], [r1]]] as [string, Hold[], Card[], Report[]][]) {
    const s = new Stack();
    s.heard(holds, queue, reports);
    s.heard(holds, queue, [r2, ...reports, r3]);
    expect([front(s), s.place.of]).toEqual([first, 3]);
  }
});

test("an act waiting for a yes comes up over a report when the box is unused, not over a reply begun; the report is there again after the yes", () => {
  const s = both([], [r1, r2]);
  s.turn(1);
  s.heard([hold("h")], [], [r1, r2]);
  expect(front(s)).toBe("h");
  s.settled(s.card);
  s.heard([], [], [r1, r2]);
  expect(s.place.of).toBe(2);
  const busy = both([], [r1]);
  reply(busy);
  busy.heard([hold("h")], [], [r1]);
  expect([front(busy), box(busy)]).toEqual(["r1", REPLY]);
});

test("a reply begun on a report stays with it while the owner turns, snoozes it, minimizes, opens another chat or refreshes, and goes out for that report", () => {
  const ways: Record<string, (s: any) => any> = {
    turn: s => { s.turn(1); expect(box(s)).toEqual(EMPTY); s.turn(-1); return s; },
    snooze: s => { s.putOff(); expect([front(s), box(s)]).toEqual(["r2", EMPTY]); s.heard([], [], [away(r1), r2]); s.heard([], [], [r1, r2]); s.to("r1"); return s; },
    minimize: s => { s.minimize(); expect([s.card, box(s)]).toEqual([null, EMPTY]); s.open(); return s; },
    chat: s => { s.go("elsewhere"); expect(box(s)).toEqual(EMPTY); s.go(""); return s; },
    refresh: s => refreshed(s, [], [], [r1, r2]),
    "refresh behind another": s => { s.turn(1); s = refreshed(s, [], [], [r1, r2]); expect([front(s), box(s)]).toEqual(["r2", EMPTY]); s.turn(1); return s; },
  };
  for (const [name, way] of Object.entries(ways)) {
    let s: any = both([], [r1, r2]);
    reply(s);
    s = way(s);
    expect([name, front(s), box(s)]).toEqual([name, "r1", REPLY]);
    const sent = s.take();
    expect([name, sent.card.id, sent.chosen, front(s)]).toEqual([name, "r1", OWN, "r2"]);
  }
});

test("the reports to put away together are this chat's without the snoozed ones and those with a reply begun, in the box or left on its card", () => {
  const other = tells("other", { topic: r2.topic }), s = both([a], [r1, away(r3), r2, other]), list = () => s.reports.map((r: any) => r.id);
  expect(list()).toEqual(["r1", "r2", "other"]);
  s.to("r1");
  reply(s);
  expect(list()).toEqual(["r2", "other"]);
  s.turn(1);
  expect(list()).toEqual(["r2", "other"]);
  s.to("r3"); // a look doesn't bring it back
  expect(list()).toEqual(["r2", "other"]);
  s.go(other.topic);
  expect(list()).toEqual(["r2", "other"]);
  s.go(r1.topic);
  expect(list()).toEqual([]);
});

test("minimized over a report, a question that comes is the one named and the one that opens; the reply begun stays on the report", () => {
  let s: any = both([], [r1, r2]);
  reply(s);
  s.minimize();
  s.typed("to Fetch");
  expect(s.folded.first.id).toBe("r1");
  for (const heard of [(s: any) => { s.heard([], [a], [r1, r2]); return s; }, (s: any) => refreshed(s, [], [a], [r1, r2])]) {
    s = heard(s);
    expect([s.card, s.folded.of, s.folded.first.id]).toEqual([null, 3, "a"]);
  }
  s.open();
  expect([front(s), box(s)]).toEqual(["a", { chosen: "", text: "to Fetch", pics: [] }]);
  s.take();
  s.to("r1");
  expect(box(s)).toEqual(REPLY);
});

test("new reports leave the stack minimized, over questions and over reports, and a waiting question is still the one named", () => {
  for (const [queue, reports, first] of [[[a], [], "a"], [[], [r1], "r1"], [[a], [r1], "a"]] as [Card[], Report[], string][]) {
    const s = both(queue, reports);
    s.minimize();
    s.heard([], queue, [r2, ...reports, r3]);
    expect([s.card, s.folded.of, s.folded.first.id]).toEqual([null, queue.length + reports.length + 2, first]);
  }
});

test("a card is known to be in the stack of the chat on the screen, in front or not and minimized or not, until it is dealt with", () => {
  const s = both([a], [r1, r2, away(r3)]), there = () => ["a", "r1", "r2", "r3", "nobody"].filter(id => s.has(id));
  expect(there()).toEqual(["a", "r1", "r2"]);
  s.minimize();
  expect(there()).toEqual(["a", "r1", "r2"]);
  s.to("r1");
  s.settled(s.card);
  expect(there()).toEqual(["a", "r2"]);
  s.go(r2.topic);
  expect(there()).toEqual(["r2"]);
});

// ---- reports that share a card ----

/** Reports of one agent on one topic. */
const [x1, x2, x3] = ["x1", "x2", "x3"].map(id => tells(id, { agent: "x", topic: "t" })) as [Report, Report, Report];

test("one agent's reports on one topic are one card, where the oldest would be and under the questions; in the topic's chat too", () => {
  const s = both([a], [x1, r1, x2]);
  expect([cards(s), s.place]).toEqual([[["a"], ["x2", "x1"], ["r1"]], { at: 1, of: 3 }]);
  s.go("t");
  expect(cards(s)).toEqual([["x2", "x1"]]);
});

test("a newer report joins the card in front when nobody reads and nothing is begun, and that card stays in front; a question still goes over it", () => {
  const s = both([], [r1, x1, r2]);
  s.turn(1);
  s.heard([], [], [r1, x1, r2, x2]);
  expect([cards(s), s.card.text, s.place]).toEqual([[["x2", "x1"], ["r2"], ["r1"]], x2.text, { at: 2, of: 3 }]);
  s.heard([], [], [r1, x1, r2, x2, x3]);
  expect(cards(s)).toEqual([["x3", "x2", "x1"], ["r2"], ["r1"]]);
  s.heard([], [a], [r1, x1, r2, x2, x3]);
  expect(front(s)).toBe("a");
});

test("a report that comes while the card in front is read is another card behind it, however many come; once nobody reads they are one", () => {
  const s = both([], [x1, x2]);
  s.heard([], [], [x1, x2, x3], true);
  expect(cards(s)).toEqual([["x2", "x1"], ["x3"]]);
  const x4 = { ...x3, id: "x4" };
  s.heard([], [], [x1, x2, x3, x4], true);
  expect(cards(s)).toEqual([["x2", "x1"], ["x4", "x3"]]);
  s.heard([], [], [x1, x2, x3, x4]);
  expect(cards(s)).toEqual([["x4", "x3", "x2", "x1"]]);
});

test("a card on which something is begun takes in nothing new, in front or behind another, minimized, in another chat or over a refresh, until that is let go of", () => {
  const begins: Record<string, [(s: any) => void, (s: any) => void]> = {
    "a reply": [s => answer(s, OWN, "go on"), s => { s.typed(""); s.choose(OWN); }], "a reply without words": [s => s.choose(OWN), s => s.choose(OWN)],
    "words": [s => s.typed("hm"), s => s.typed("")], "a picture": [s => s.pin(picture("p")), s => s.unpin(s.box.pics[0])],
  };
  const all = [x1, x2, r1, x3], ways: Record<string, (s: any) => any> = {
    "in front": s => { s.heard([], [], all); return s; },
    "behind another": s => { s.turn(1); s.heard([], [], all); s.to("x2"); return s; },
    "in another chat": s => { s.go("elsewhere"); s.heard([], [], all); s.go(""); return s; },
    "over a refresh": s => refreshed(s, [], [], all),
    "over a refresh, behind another": s => { s.turn(1); s = refreshed(s, [], [], all); expect(front(s)).toBe("r1"); s.to("x2"); return s; },
  };
  for (const [what, [begin, letGo]] of Object.entries(begins)) for (const [name, way] of Object.entries(ways)) {
    let s: any = both([], [x1, x2, r1]);
    begin(s);
    const was = box(s);
    s = way(s);
    expect([what, name, on(s.card), cards(s).slice(1).sort(), box(s)]).toEqual([what, name, ["x2", "x1"], [["r1"], ["x3"]], was]);
    letGo(s);
    s.heard([], [], all);
    expect([what, name, on(s.card)]).toEqual([what, name, ["x3", "x2", "x1"]]);
  }
  // Minimized, words are for Fetch and on no card; a reply still waits on its own.
  const s = both([], [x1, x2]);
  answer(s, OWN, "go on");
  s.minimize();
  s.heard([], [], [x1, x2, x3]);
  s.open();
  expect(cards(s)).toEqual([["x2", "x1"], ["x3"]]);
});

/** The three ways to deal with the card in front, and what the server says of its reports once it knows. */
const DEALS: Record<string, [deal: (s: any) => void, known: (r: Report) => Report[]]> = {
  Done: [s => s.settled(s.card), () => []], "a reply": [s => { answer(s, OWN, "go on"); s.take(); }, () => []], "Not now": [s => s.putOff(), r => [away(r)]],
};

test("Done, a reply and Not now are for all that is on the card and nothing else, and what the server still lists does not bring it back, alone or under a newer one", () => {
  for (const [name, [deal, known]] of Object.entries(DEALS)) {
    const s = both([], [x1, x2]);
    deal(s);
    const seen = [cards(s)];
    for (const reports of [[x1, x2], [x1, x2, x3], [x2, x3], [...known(x1), ...known(x2), x3]]) { s.heard([], [], reports); seen.push(cards(s)); }
    s.done("x1", "x2");
    expect([name, seen, cards(s)]).toEqual([name, [[], [], [["x3"]], [["x3"]], [["x3"]]], [["x3"]]]);

    const read = both([], [x1, x2]); // x3 comes while that card is read
    read.heard([], [], [x1, x2, x3], true);
    deal(read);
    expect([name, cards(read)]).toEqual([name, [["x3"]]]);
  }
});

test("what the server never took is open again, all of it and once, and on one card with what is told next", () => {
  for (const [name, [deal]] of Object.entries(DEALS)) for (const since of [[], [x3]]) {
    const s = both([], [x1, x2]);
    deal(s);
    s.heard([], [], [x1, x2, ...since]);
    s.done("x1", "x2");
    expect([name, cards(s).flat().sort()]).toEqual([name, ["x1", "x2", ...since.map(r => r.id)]]);
    s.heard([], [], [x1, x2, ...since]);
    expect([name, cards(s)]).toEqual([name, [[...since.map(r => r.id), "x2", "x1"]]]);
  }
});

test("of two cards of one agent put away one after the other, the one the server never took is open again, and only that one", () => {
  for (const [fails, stays] of [["x1", "x2"], ["x2", "x1"]] as const) {
    const s = both([], [x1]);
    s.settled(s.card);
    s.heard([], [], [x1, x2]);
    s.settled(s.card);
    s.heard([], [], [x1, x2]); // knows of neither yet
    expect([fails, cards(s)]).toEqual([fails, []]);
    s.done(fails);
    expect([fails, `${stays} is still away`, cards(s)]).toEqual([fails, `${stays} is still away`, [[fails]]]);
  }
});

test("a reply that did not go out is on its card again, with all that was on it and without what came since", () => {
  const s = both([], [x1, x2]);
  answer(s, OWN, "go on");
  const sent = s.take();
  expect(on(sent.card)).toEqual(["x2", "x1"]);
  s.heard([], [], [x1, x2, x3]);
  s.back(sent);
  s.to("x2");
  expect([on(s.card), box(s).text]).toEqual([["x2", "x1"], "go on"]);
  s.heard([], [], [x1, x2, x3]);
  expect(cards(s)).toEqual([["x2", "x1"], ["x3"]]);
});

test("a card is found and brought to the front by any report on it, also a snoozed one", () => {
  for (const id of ["x1", "x2", "x3"]) {
    const s = both([a], [x1, x2, x3]);
    expect([id, s.has(id), s.to(id), cards(s)[0]]).toEqual([id, true, true, ["x3", "x2", "x1"]]);
    expect([id, s.to(id), front(s)]).toEqual([id, true, "x3"]);
    s.settled(s.card);
    expect([id, s.has(id), s.to(id)]).toEqual([id, false, false]);
    const asleep = both([a], [away(x1), away(x2), away(x3)]);
    expect([id, asleep.has(id), asleep.to(id), on(asleep.card)]).toEqual([id, false, true, ["x3", "x2", "x1"]]);
  }
});

test("snoozed reports are on the card they come back with, and come back on one with those that wait then", () => {
  const s = both([], [away(x1), away(x2, LATER + 1), x3]);
  expect(cards(s)).toEqual([["x3"]]);
  s.heard([], [], [x1, away(x2, LATER + 1), x3]);
  expect(cards(s)).toEqual([["x3", "x1"]]);
  s.heard([], [], [x1, x2, x3]);
  expect(cards(s)).toEqual([["x3", "x2", "x1"]]);
});

test("a snoozed card that is looked at stays in front when another of its agent is snoozed until the same time, however often that is told", () => {
  const s = both([], [r1, away(x1), x2]);
  s.to("x1");
  for (let n = 0; n < 3; n++) { s.heard([], [], [r1, away(x1), away(x2)]); expect([n, on(s.card)]).toEqual([n, ["x2", "x1"]]); }
  expect(s.turn(1)).toBe(true);
  expect(cards(s)).toEqual([["r1"]]);
});

// ---- any sequence of steps ----

/** A small seeded generator (mulberry32). */
function dice(seed: number) {
  const next = () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32; };
  return { below: (n: number) => Math.floor(next() * n), of: <T>(xs: T[]): T => xs[Math.floor(next() * xs.length)]! };
}
type World = {
  s: any; log: string[];
  /** Every marker typed, with the card it was written for while an answer was picked, "" for words to Fetch. */
  whose: Map<string, string>;
  /** What was taken and has not come back. */
  sent: any[];
  /** The questions the owner closed and the reports they were done with. */
  closed: Set<string>;
  /** What was open when the stack last heard of it, and the snoozed card the owner looks at. */
  heard: Card[]; holds: Hold[]; reports: Report[]; looked: string;
  /** Whether the card in front is to fill the window, by the rules and not as the stack says. */
  large: boolean;
  /** The questions that ask, and those of them that came, or that time brought back, since the owner last turned to a card. */
  asks: Card[]; came: Set<string>;
  /** The reports that were put away, replied to or snoozed here, and that the server has not said so of. */
  away: Map<string, "read" | "later">;
  /** When the last step ended with word from the server: how the stack was before it, and which of its cards were to take in nothing new. */
  before: { front: any; cards: any[]; keep: Set<string> } | null;
  /** The chats with a direct talk. */
  talks: string[];
  /** The questions put off here that the server has not said so of, and those with an answer on its way. */
  put: Set<string>; flying: any[];
  /** The option or the own words picked for each question and not sent. One that asks something new since is not among them. */
  picks: Map<string, string>;
};
/** Whether it belongs to this chat: that of its topic, and of the plan it is a piece of. The main one has all. */
const inChat = (c: { topic: string; plan?: string }, chat: string) => !chat || c.topic === chat || c.plan === chat;
/** The questions that are to stand in the talk on the screen, by the rules and not as the stack says. */
const standing = (w: World) => (w.talks.includes(w.s.chat) ? w.heard.filter(q => !q.later && inChat(q, w.s.chat) && !w.closed.has(q.id) && !w.put.has(q.id) && !w.flying.some(x => x.chosen && x.card.id === q.id)) : []);
/** The cards of the chat on the screen, in front, behind that or minimized. A question answered in the talk is none. */
const cardsOf = (s: any): any[] => (s.card && !s.inTalk ? [s.card, ...s.after] : s.folded.cards);
const markers = (text: string) => text.match(/<\d+>/g) ?? [];

/** Plays the owner, the server and the page for some steps, doing only what the page lets the owner do. `more` are steps that come up more often still. */
function play(seed: number, law: (w: World) => void, more: string[] = []) {
  const d = dice(seed), w: World = { s: new Stack(), log: [], whose: new Map(), sent: [], closed: new Set(), heard: [], holds: [], reports: [], looked: "", large: false, asks: [], came: new Set(), away: new Map(), before: null, talks: [], put: new Set(), flying: [], picks: new Map() };
  let queue: Card[] = [], holds: Hold[] = [], reports: Report[] = [], ids = 0;
  let pending: string[][] = [];
  const chats = ["", "t", "u"], told = () => { w.heard = queue; w.holds = holds; w.reports = reports; }, hear = (reading = false) => {
    told();
    const { card } = w.s, begun = w.s.save().begun.map((b: any) => b.card?.id);
    const was = w.s.inTalk && { card, ...w.s.box };
    w.before = { front: card, cards: cardsOf(w.s), keep: new Set([...begun, reading && card?.id].filter(Boolean)) };
    w.s.heard(holds, queue, reports, reading);
    w.put.clear();
    if (was) answering(was);
    if (!w.s.card) w.large = false;
    for (const [id, how] of w.away) { const r = reports.find(r => r.id === id); if (!r || (how === "later" && r.later)) w.away.delete(id); }
    if (w.looked && w.s.card && on(w.s.card).includes(w.looked)) w.looked = front(w.s)!;
  };
  /** What word from the server may do to an answer that is being written in a talk. */
  const answering = (was: any) => {
    const q = queue.find(q => q.id === was.card.id && !q.later), { box, inTalk, card } = w.s, now = `${inTalk ? card.id : "nothing"} is picked with ${JSON.stringify(box)}, and before it was ${was.card.id} with ${JSON.stringify([was.chosen, was.text])}`;
    if (was.text && box.text !== was.text) throw Error(`the words in the box are others: ${now}`);
    if (!q) {
      if (inTalk || box.chosen) throw Error(`the question is gone: ${now}`);
      for (const m of markers(was.text)) w.whose.set(m, "");
      return void w.picks.delete(was.card.id);
    }
    const anew = q.question !== was.card.question, want = !anew ? was.chosen : was.text || was.chosen === OWN ? OWN : "";
    // An act that waits for a yes may come to the front in that moment; the box is that one's then, and the option is let go of all the same.
    if (box.chosen !== want || inTalk !== !!want || (want && card.id !== q.id) || (anew && !box.changed && !card?.held)) throw Error(`the question ${anew ? "changed" : "is as it was"}: ${now}`);
  };
  /** What the owner picked, or let go of, on this card. The words in the box go along. */
  const picked = (id: string) => {
    const { chosen, text } = w.s.box;
    for (const m of markers(text)) if (!chosen || !w.whose.get(m)) w.whose.set(m, chosen ? id : "");
    if (chosen) w.picks.set(id, chosen); else w.picks.delete(id);
  };
  /** Words for a card that was put away are words to Fetch now. */
  const freed = (id: string) => { for (const [m, whose] of w.whose) if (whose === id && !w.sent.some(x => x.text.includes(m))) w.whose.set(m, ""); };
  /** Changes one of the cards, whichever kind it is. */
  const change = (id: string, more: object) => { queue = queue.map(q => (q.id === id ? { ...q, ...more } : q)); reports = reports.map(r => (r.id === id ? { ...r, ...more } : r)); };
  const drop = (id: string) => { queue = queue.filter(q => q.id !== id); reports = reports.filter(r => r.id !== id); };
  const own = (id: string) => { for (const m of markers(w.s.box.text)) w.whose.set(m, id); };
  const steps: Record<string, () => void> = {
    arrive() { queue = queue.toSpliced(d.below(queue.length + 1), 0, card(`c${++ids}`, d.of([{ topic: "t" }, { topic: "u" }, { topic: "u", plan: "t" }]))); w.came.add(`c${ids}`); hear(); },
    reportArrives() { reports = reports.toSpliced(d.below(reports.length + 1), 0, tells(`r${++ids}`, { topic: d.of(["t", "u"]) })); hear(); },
    /** One of an agent that has others, the newest of all. Now and then one that keeps a card of its own. */
    agentReports() {
      reports = [...reports, tells(`r${++ids}`, { topic: d.of(["t", "t", "t", "u"]), agent: d.of(["x", "x", "x", "y"]), ...(!d.below(8) && { urgent: true }), ...(!d.below(8) && { options: [{ label: "Start it", line: "more" }] }) })];
      hear(d.below(2) > 0);
    },
    told() { hear(d.below(2) > 0); },
    readElsewhere() { if (reports.length) { reports = reports.toSpliced(d.below(reports.length), 1); hear(); } },
    withdraw() { if (queue.length) { queue = queue.toSpliced(d.below(queue.length), 1); hear(); } },
    change() { if (queue.length) { const i = d.below(queue.length); queue = queue.with(i, { ...queue[i]!, question: `Changed ${++ids}?` }); w.picks.delete(queue[i]!.id); hear(); } },
    laterElsewhere() { const all = [...queue, ...reports]; if (all.length) { const c = d.of(all); hear(); change(c.id, { later: c.later ? 0 : LATER + d.below(2) }); w.came.delete(c.id); hear(); } },
    timeIsUp() {
      const all = [...queue, ...reports].filter(c => c.later);
      if (!all.length) return;
      const c = d.of(all);
      hear(); // it was snoozed long before
      change(c.id, { later: 0, back: ++ids });
      if (queue.some(q => q.id === c.id)) w.came.add(c.id);
      hear();
    },
    holdArrives() { holds = [...holds, hold(`h${++ids}`, d.of(chats))]; hear(); },
    holdGoes() { holds = holds.slice(1); hear(); },
    type() { const m = `<${++ids}>`; w.s.typed(w.s.box.text + m); w.whose.set(m, w.s.box.chosen ? front(w.s) ?? "" : ""); },
    choose() {
      const c = w.s.card;
      if (!c || c.held || c.closed) return;
      w.s.choose(c.report ? OWN : d.of(["X", "Y", OWN]));
      picked(c.id);
    },
    /** Picks an answer under a question in the talk, now and then the same again, which lets go of it. */
    answer() {
      const all = standing(w);
      if (!all.length) return;
      const q = d.of(all), was = { ...w.s.box, on: w.s.box.chosen ? front(w.s) : null }, same = w.s.inTalk && was.on === q.id, label = same && d.below(2) ? was.chosen : d.of(["X", "Y", OWN]);
      if (!w.s.answer(q.id, label)) throw Error(`${q.id} stands in the talk and takes no answer`);
      const want = same && label === was.chosen ? "" : label;
      if (w.s.box.chosen !== want || w.s.inTalk !== !!want || (want && front(w.s) !== q.id)) throw Error(`${JSON.stringify(want)} was picked for ${q.id}`);
      if ((same || !was.chosen) && was.text && w.s.box.text !== was.text) throw Error(`${was.text} was typed, and does not go along`);
      picked(q.id);
      w.looked = ""; w.large = false;
    },
    putOffAsked() {
      const q = d.of(standing(w)), was = { ...w.s.box, on: front(w.s) };
      if (!q) return;
      w.s.putOff(w.s.asked.find((c: Card) => c.id === q.id));
      if (was.on !== q.id && was.text && was.text !== w.s.box.text) throw Error(`${was.text} is not in the box any more`);
      change(q.id, { later: LATER }); w.came.delete(q.id); w.put.add(q.id);
    },
    closeAsked() {
      const q = d.of(standing(w));
      if (!q) return;
      w.s.settled(w.s.asked.find((c: Card) => c.id === q.id));
      w.closed.add(q.id); drop(q.id); w.picks.delete(q.id); freed(q.id);
    },
    turn() { if (w.s.turn(d.of([1, -1]))) { w.looked = ""; w.came.clear(); } },
    go() { const to = d.of(chats); if (to === w.s.chat) return;
      const was = { ...w.s.box, card: w.s.card };
      w.s.go(to); w.looked = ""; w.large = false;
      // Somebody who goes on to the talk of the question they are answering goes on with that there.
      if (was.chosen && standing(w).some(q => q.id === was.card.id) && !(w.s.inTalk && front(w.s) === was.card.id && w.s.box.chosen === was.chosen && w.s.box.text.includes(was.text))) throw Error(`${JSON.stringify(was.chosen)} was picked for ${was.card.id}, and is not in its talk`);
    },
    putOff() {
      const c = w.s.card;
      if (!c || c.held || c.closed) return;
      w.s.putOff();
      for (const id of on(c)) { change(id, { later: LATER }); w.came.delete(id); if (c.report) w.away.set(id, "later"); else w.put.add(id); }
      w.looked = "";
    },
    look() {
      const all = [...queue, ...reports], c = all.length && d.of(all);
      if (c && c.later && w.s.to(c.id)) { if (w.s.inTalk || !on(w.s.card).includes(c.id)) throw Error(`${c.id} was asked for, and in front is ${front(w.s)}`); w.looked = front(w.s)!; w.came.clear(); }
    },
    leave() { if (w.s.card?.later) { w.s.leave(); w.looked = ""; } },
    minimize() { if (w.s.card) { w.s.minimize(); w.looked = ""; w.large = false; } },
    /** Also with no card in front, where it is to do nothing. */
    maximize() { w.large = !!w.s.card && !w.s.inTalk; w.s.maximize(); },
    restoreSize() { w.s.restoreSize(); w.large = false; },
    open() { if (w.s.folded.of) { w.s.open(); w.came.clear(); } },
    letGo() { if (w.s.card?.closed) { own(""); w.picks.delete(front(w.s)!); w.s.letGo(); } },
    yes() { const c = w.s.card; if (c?.held && !c.closed) { w.s.settled(c); holds = holds.filter(h => h.id !== c.id); } },
    close() {
      const c = w.s.card;
      if (!c || c.held || c.closed) return;
      w.s.settled(c);
      for (const id of on(c)) { w.closed.add(id); drop(id); if (c.report) w.away.set(id, "read"); } // heard with whatever comes next
      w.picks.delete(c.id);
      freed(c.id);
    },
    /** As close, but the server is slow to take it, or never does. */
    putAway() {
      const c = w.s.card;
      if (!c?.report || c.closed) return;
      w.s.settled(c);
      pending.push(on(c));
      for (const id of on(c)) w.away.set(id, "read");
      freed(c.id);
    },
    taken() { const all = pending.shift(); if (all) { all.forEach(drop); hear(); w.s.done(...all); } },
    notTaken() { const all = pending.shift(); if (all) { w.s.done(...all); for (const id of all) w.away.delete(id); } },
    send() {
      const { chosen, text } = w.s.box;
      if (w.s.card?.closed || (!text && (!chosen || chosen === OWN))) return;
      const sent = w.s.take();
      w.sent.push(sent);
      w.flying.push(sent);
      if (sent.chosen) { w.picks.delete(sent.card.id); freed(sent.card.id); }
      if (!sent.chosen) w.large = false;
      if (sent.chosen && sent.card.report) for (const id of on(sent.card)) w.away.set(id, "read");
    },
    lands() { const sent = w.flying.shift(); if (sent?.chosen) { on(sent.card).forEach(drop); hear(); w.s.done(...on(sent.card)); } },
    fails() {
      const sent = w.flying.shift();
      if (!sent) return;
      w.sent = w.sent.filter(x => x !== sent);
      w.s.back(sent);
      if (sent.chosen) for (const id of on(sent.card)) w.away.delete(id);
      if (sent.chosen && queue.some(q => q.id === sent.card.id && q.question === sent.card.question)) w.picks.set(sent.card.id, sent.chosen);
    },
    talk() {
      const c = d.of(["t", "u"]), begins = !w.talks.includes(c);
      w.talks = begins ? [...w.talks, c] : w.talks.filter(x => x !== c);
      w.s.talk(w.talks);
      if (!begins || c !== w.s.chat) return;
      w.looked = ""; w.large = false;
      if (w.s.box.chosen) throw Error("the talk begins, and the box is still for a card");
    },
    refresh() { told(); w.s = refreshed(w.s, holds, queue, reports); w.flying = []; w.put.clear(); pending = []; w.away.clear(); w.looked = ""; w.large = false; },
  };
  // What makes the interesting states comes up more often than what clears them.
  const names = [...Object.keys(steps), "arrive", "arrive", "reportArrives", "agentReports", "agentReports", "agentReports", "type", "type", "choose", "choose", "turn", "go", "send", "laterElsewhere", "look", "look", "open", "answer", "answer", ...more];
  for (let i = 0; i < 30; i++) {
    const name = d.of(names);
    w.before = null;
    try {
      steps[name]!();
      if (!w.s.card) w.large = false;
      w.asks = queue.filter(q => !q.later && !w.sent.some(x => x.chosen && x.card.id === q.id));
      w.log.push(`${name} -> ${w.s.chat || "main"}:${front(w.s)} ${JSON.stringify(w.s.box.chosen)} ${w.s.box.text}`);
      law(w);
    } catch (e) { throw Error(`seed ${seed}, at ${name}: ${(e as Error).message}\n${w.log.join("\n")}`); }
  }
}

test("no typed word is ever lost: it was sent, or it is in what a refresh would keep", () => {
  for (const more of [[], TALKS]) for (let seed = 1; seed <= 400; seed++) play(seed, ({ s, whose, sent }) => {
    const kept = s.save().begun.map((x: any) => x.text).join(" ") + sent.map(x => x.text).join(" ");
    for (const m of markers(s.box.text)) if (!s.save().begun.some((x: any) => x.text.includes(m))) throw Error(`save() leaves out ${m}, which is in the box`);
    for (const m of whose.keys()) if (!kept.includes(m)) throw Error(`${m} is lost`);
  }, more);
});

test("an answer in the box, waiting or sent is always for the card its words were written on, and words with nothing picked are for whom one talks to", () => {
  for (const more of [[], TALKS]) for (let seed = 1; seed <= 400; seed++) play(seed, ({ s, whose, sent }) => {
    for (const x of [{ ...s.box, card: s.card }, ...s.save().begun, ...sent]) for (const m of markers(x.text)) {
      const to = x.chosen ? x.card?.id : "";
      if (whose.get(m) !== to) throw Error(`${m}, written for ${whose.get(m) || "Fetch or the talk"}, ${to ? `is an answer to ${to}` : "is no answer any more"}`);
    }
  }, more);
});

test("in a talk its open questions stand there and are no cards, in every other chat they are cards, and while one is answered there is no card in front and nothing large", () => {
  let stood = 0, answered = 0, beside = 0, pieces = 0, elsewhere = 0;
  for (let seed = 1; seed <= 1000; seed++) play(seed, w => {
    const { s } = w, talk = w.talks.includes(s.chat), want = standing(w).map(q => q.id), there = s.asked.map((q: Card) => q.id), all = cardsOf(s);
    if (`${there}` !== `${want}`) throw Error(`${there} stand in the talk, and should ${want}`);
    for (const c of all) if (talk && !c.report && !c.held && !c.later && !c.closed) throw Error(`${c.id} is a card, and this is its talk`);
    stood += want.length;
    pieces += standing(w).filter(q => q.topic !== s.chat).length;
    if (!talk) elsewhere += all.filter(c => !c.report && !c.held).length;
    if (!s.inTalk) return;
    answered++;
    if (all.length) beside++;
    if (!want.includes(front(s)!) || !s.box.chosen) throw Error(`${front(s)} is being answered in the talk with ${JSON.stringify(s.box.chosen)}, and there are ${want}`);
    if (s.large) throw Error("an answer is being written in the talk, and a card is large");
  }, [...TALKS, "maximize", "maximize"]);
  for (const n of [stood, answered, beside, pieces, elsewhere]) expect(n).toBeGreaterThan(100);
});

test("the answer begun on each question stays picked for it until it is sent, let go of or the question asks something new, wherever the owner goes and whatever comes", () => {
  let waited = 0;
  for (let seed = 1; seed <= 600; seed++) play(seed, w => {
    const kept = w.s.save().begun;
    for (const [id, label] of w.picks) {
      if (!w.heard.some(q => q.id === id)) continue;
      const mine = kept.filter((x: any) => x.chosen && x.card?.id === id).map((x: any) => x.chosen);
      if (`${mine}` !== label) throw Error(`${JSON.stringify(label)} was picked for ${id}, and kept is ${JSON.stringify(mine)}`);
      if (front(w.s) !== id) waited++;
    }
  }, TALKS);
  expect(waited).toBeGreaterThan(100);
});

test("a closed question is never in front again, open or as a ghost, and no answer to it is left", () => {
  let closed = 0;
  for (let seed = 1; seed <= 400; seed++) {
    let last: World | undefined;
    play(seed, w => {
      last = w;
      for (const id of w.s.card ? on(w.s.card) : []) if (w.closed.has(id)) throw Error(`${id} was closed and is in front`);
      for (const x of w.s.save().begun) if (x.chosen && w.closed.has(x.card?.id)) throw Error(`an answer to ${x.card.id}, which was closed, is kept`);
      // Once round all cards of this chat, in a copy.
      const s = refreshed(w.s, [], []);
      for (let i = 0; i < s.place.of; i++, s.turn(1)) if (w.closed.has(front(s) ?? "")) throw Error(`${front(s)} was closed and is in the round`);
    });
    closed += last!.closed.size;
  }
  expect(closed).toBeGreaterThan(100); // the steps do close questions
});

test("a snoozed card is in front only while it is looked at, and the round has every other open card of its chat, whatever happened before", () => {
  let looks = 0, small = 0;
  for (let seed = 1; seed <= 400; seed++) play(seed, w => {
    const { chat } = w.s, cards = [...w.heard, ...w.reports], snoozed = new Set(cards.filter(q => q.later).map(q => q.id)), at = front(w.s) ?? "";
    if (snoozed.has(at) && !w.s.card.closed) { looks++; if (w.looked !== at) throw Error(`${at} is snoozed and in front, and nobody looks at it`); }
    // Once round in a copy, which knows only what was heard last.
    const s = refreshed(w.s, w.holds, w.heard, w.reports);
    if (s.folded.of) { small++; if (s.card && !s.inTalk) throw Error("minimized, and a card is in front"); s.open(); }
    // A question of the chat with a direct talk stands in that, and is in no round.
    const there: string[] = [], talk = w.talks.includes(chat), open = [...cards.filter(q => !q.later && inChat(q, chat) && !(talk && w.heard.includes(q as Card))), ...w.holds.filter(h => h.in === chat)].map(c => c.id);
    for (let n = s.card && !s.inTalk ? s.behind + 1 : 0; n > 0; n--, s.turn(1)) there.push(...on(s.card));
    if (talk) for (const q of w.heard) if (!q.later && there.includes(q.id)) throw Error(`${q.id} stands in the talk and is in the round`);
    for (const id of open) if (!there.includes(id)) throw Error(`${id} waits in this chat and is not in the round`);
    for (const id of there) if (snoozed.has(id)) throw Error(`${id} is snoozed and in the round`);
  });
  expect(looks).toBeGreaterThan(100); // the steps do look at snoozed cards, and minimize
  expect(small).toBeGreaterThan(100);
});

test("with an empty box no report is in front while a question of that chat waits that came after the owner last turned to a card", () => {
  let kept = 0, over = 0;
  for (let seed = 1; seed <= 400; seed++) play(seed, w => {
    // When an answer is only let go of, the question comes with what is heard next. That it should come at once has a test of its own.
    if (w.log.at(-1)!.startsWith("choose")) w.s.heard(w.holds, w.heard, w.reports);
    const { chat, box, card } = w.s, asks = w.talks.includes(chat) ? [] : w.asks.filter(q => inChat(q, chat)), news = asks.find(q => w.came.has(q.id));
    if (!card || box.chosen || box.text) return;
    if (card.report && news) throw Error(`${card.id} is in front, and ${news.id} came since and waits`);
    if (card.report && asks.length) kept++;
    if (!card.report && news && w.reports.length) over++;
  });
  expect(kept).toBeGreaterThan(100); // reports do stay in front of what was turned away from, and questions do come over reports
  expect(over).toBeGreaterThan(100);
});

/** For a day on which the owner talks to agents and answers there. */
const TALKS = "talk talk go go go answer answer answer answer answer answer type type send fails lands arrive arrive change withdraw laterElsewhere timeIsUp putOffAsked closeAsked look agentReports open refresh holdArrives".split(" ");
/** For a day on which agents report much and little is asked. */
const NEWS = [...Array(12).fill("agentReports"), ..."told told told putAway putAway putAway taken notTaken putOff putOff laterElsewhere laterElsewhere look look open open turn turn choose send lands fails".split(" ")];
/** One agent's reports on one topic that come back together, for a report that may share a card; else the report alone. */
const kin = (r: Report) => (r.agent && !r.urgent && !r.options.length ? JSON.stringify([r.agent, r.topic, r.later ?? 0]) : r.id);

test("whatever happens, each open report of the chat is on one card and what was put away on none, and those on a card belong together, the newest first", () => {
  let shared = 0, away = 0;
  for (const more of [NEWS, [...TALKS, ...NEWS.slice(0, 12)]]) for (let seed = 1; seed <= 600; seed++) play(seed, w => {
    const { chat } = w.s, by = new Map(w.reports.map((r, i) => [r.id, { r, i }])), open = cardsOf(w.s).filter((c: any) => c.report && !c.closed);
    const there = open.filter((c: any) => !c.later).flatMap(on).sort(), want = w.reports.filter(r => !r.later && !w.away.has(r.id) && (!chat || r.topic === chat)).map(r => r.id).sort();
    if (`${there}` !== `${want}`) throw Error(`on the cards are ${there}, and open are ${want}; away are ${[...w.away.keys()]}`);
    for (const ids of open.map(on) as string[][]) {
      if (ids.length > 1) shared++;
      ids.forEach((id, i) => { if (i && (kin(by.get(id)!.r) !== kin(by.get(ids[0]!)!.r) || by.get(id)!.i > by.get(ids[i - 1]!)!.i)) throw Error(`${ids} are on one card`); });
    }
    if (w.away.size) away++;
  }, more);
  expect(shared).toBeGreaterThan(100);
  expect(away).toBeGreaterThan(100);
});

test("at word from the server a card that is read or written on takes in nothing new, all others that belong together are one, and the report in front stays there", () => {
  let kept = 0, joined = 0;
  for (let seed = 1, had = new Map<string, Set<string>>(); seed <= 600; seed++, had = new Map()) play(seed, w => {
    const now = cardsOf(w.s);
    if (!w.before) return note();
    const { front: was, cards: old, keep } = w.before, open = now.filter((c: any) => c.report && !c.closed), of = (id: string) => w.reports.find(r => r.id === id);
    for (const c of old.filter(c => c.report && !c.closed && keep.has(c.id))) for (const n of open.filter((n: any) => on(n).includes(c.id))) {
      if (n.id !== c.id && keep.has(n.id)) continue; // two cards in use that were one: either may have what was on both
      const more = on(n).filter(id => !on(c).includes(id) && !had.get(c.id)?.has(id)); // one that was on it, and snoozed meanwhile, may come back to it
      if (more.length) throw Error(`${more} came onto ${on(c)}, which was in use`);
      kept++;
    }
    note();
    const free = open.filter((c: any) => !keep.has(c.id)).map((c: any) => kin(of(c.id)!));
    if (new Set(free).size < free.length) throw Error(`two cards that could be one: ${open.map(on).join(" and ")}`);
    const still = was?.report && !was.closed && of(was.id);
    if (!still || (still.later && !was.later) || w.away.has(was.id) || (w.s.card && !w.s.card.report)) return;
    // When only a part of it was snoozed or came back elsewhere, either part may stay.
    if (new Set(on(was).flatMap(id => (of(id) ? kin(of(id)!) : []))).size > 1) return;
    if (!w.s.card || !on(w.s.card).includes(was.id)) throw Error(`${on(was)} was in front, and now ${w.s.card && on(w.s.card)}`);
    if (on(w.s.card).length > on(was).length) joined++;
    /** What has been on each card so far. */
    function note() { for (const c of now) had.set(c.id, new Set([...had.get(c.id) ?? [], ...on(c)])); }
  }, NEWS);
  expect(kept).toBeGreaterThan(100);
  expect(joined).toBeGreaterThan(100);
});

test("whatever happens, nothing is large without a card in front, and it is large from when that was asked for until one of the things that end it", () => {
  let on = 0, stayed = 0, ended = 0;
  for (const more of [Array(4).fill("maximize"), [...NEWS, ...Array(6).fill("maximize")]]) for (let seed = 1; seed <= 400; seed++) {
    let was = { large: false, front: null as string | null };
    play(seed, w => {
      const now = { large: w.s.large, front: front(w.s) };
      if (now.large && !now.front) throw Error("large, and no card is in front");
      if (now.large !== w.large) throw Error(`it is ${now.large ? "" : "not "}large, and should ${w.large ? "" : "not "}be`);
      if (now.large) on++;
      if (was.large && now.large && was.front !== now.front) stayed++;
      if (was.large && !now.large && !w.log.at(-1)!.startsWith("restoreSize")) ended++;
      was = now;
    }, more);
  }
  expect(on).toBeGreaterThan(100); // the steps do make it large, go on to another card with it, and end it in other ways than by asking
  expect(stayed).toBeGreaterThan(100);
  expect(ended).toBeGreaterThan(100);
});

// ---- maximized ----

/** What is in front, and whether it fills the window. */
const size = (s: any) => [front(s), s.large];

test("the card in front is large until its size is restored, and neither touches the card, the answer picked, the words or the pictures", () => {
  const s = open(a, b);
  s.turn(1);
  answer(s, "Y", "for b");
  s.pin(picture("p1"));
  const same = () => expect([box(s), s.place, begun(s)]).toEqual([{ chosen: "Y", text: "for b", pics: ["p1"] }, { at: 2, of: 2 }, [["b", "for b"]]]);
  expect(size(s)).toEqual(["b", false]);
  s.maximize();
  expect(size(s)).toEqual(["b", true]);
  same();
  s.restoreSize();
  expect(size(s)).toEqual(["b", false]);
  same();
});

test("with no card in front nothing gets large, neither then nor once a card is there", () => {
  const none = open();
  none.maximize();
  expect(size(none)).toEqual([null, false]);
  none.heard([], [a]);
  expect(size(none)).toEqual(["a", false]);
  none.minimize();
  none.maximize();
  expect([size(none), none.folded.of]).toEqual([[null, false], 1]);
  none.open();
  expect(size(none)).toEqual(["a", false]);
});

test("it stays large while there is a card to go on to, however the one in front changes or leaves, and whatever comes in", () => {
  const asks = () => open(a, b), ways: Record<string, [() => any, (s: any) => void, string]> = {
    "turned to the next": [asks, s => s.turn(1), "b"],
    "one asked for": [() => open(a, b, c), s => s.to("c"), "c"],
    "a snoozed one asked for": [() => open(a, b, away(c)), s => s.to("c"), "c"],
    "answered": [asks, s => { answer(s, "X", "yes"); s.take(); s.heard([], [b]); s.done("a"); }, "b"],
    "said yes to": [() => { const s = new Stack(); s.heard([hold("h")], [a]); return s; }, s => s.settled(s.card), "a"],
    "a report put away": [() => both([], [r1, r2]), s => s.settled(s.card), "r2"],
    "snoozed": [asks, s => s.putOff(), "b"],
    "closed": [asks, s => s.settled(s.card), "b"],
    "answered somewhere else": [asks, s => s.heard([], [b]), "b"],
    "snoozed somewhere else": [asks, s => s.heard([], [away(a), b]), "b"],
    "gone while an answer was picked": [asks, s => { s.choose("X"); s.heard([], [b]); }, "a"],
    "and that one let go": [asks, s => { s.choose("X"); s.heard([], [b]); s.letGo(); }, "b"],
    "asks something else": [asks, s => s.heard([], [card("a", { question: "Something else?" }), b]), "a"],
    "more behind it": [asks, s => s.heard([], [c, a, b], [r1]), "a"],
    "a question over a report": [() => both([], [r1]), s => s.heard([], [a], [r1]), "a"],
    "an act that waits for a yes": [asks, s => s.heard([hold("h")], [a, b]), "h"],
    "a talk in another chat": [() => open(a, t1), s => s.talk(["t"]), "a"],
  };
  for (const [way, [start, step, then]] of Object.entries(ways)) {
    const s = start();
    s.maximize();
    step(s);
    expect([way, ...size(s)]).toEqual([way, then, true]);
  }
});

test("in a chat with a direct talk a card that was opened can be large, and the talk going on or ending doesn't change that", () => {
  const s = both([], [n1, n2]);
  s.talk(["t"]);
  s.go("t");
  s.open();
  s.maximize();
  for (const talks of [["t"], ["t", "u"], []]) { s.talk(talks); expect([talks, size(s)]).toEqual([talks, ["n1", true]]); }
});

test("it ends with the last card of the chat, also while others wait elsewhere, and the card that comes later has its usual size", () => {
  const ways: Record<string, (s: any) => void> = {
    answered: s => { s.choose("X"); s.take(); },
    closed: s => s.settled(s.card),
    snoozed: s => s.putOff(),
    "gone from the server": s => s.heard([], [a]),
    "let go after it was gone": s => { s.choose("X"); s.heard([], [a]); expect(size(s)).toEqual(["t1", true]); s.letGo(); },
  };
  for (const [way, step] of Object.entries(ways)) {
    const s = open(a, t1);
    s.go("t");
    s.maximize();
    step(s);
    expect([way, ...size(s)]).toEqual([way, null, false]);
    s.heard([], [a, t2]);
    expect([way, ...size(s)]).toEqual([way, "t2", false]);
  }
});

test("minimized, in another chat, in a talk that begins, or with words sent to Fetch it is over, and the way back doesn't bring it back", () => {
  /** What ends it, what is in front then, and the way back to the card. */
  const ways: Record<string, [(s: any) => void, string | null, (s: any) => void]> = {
    minimized: [s => s.minimize(), null, s => s.open()],
    "a chat with no cards": [s => s.go("elsewhere"), null, s => s.go("t")],
    "a chat with cards": [s => s.go(""), "a", s => s.go("t")],
    "a talk, and the cards opened in it": [s => s.talk(["t"]), null, s => s.open()],
    "a talk, and its end": [s => s.talk(["t"]), null, s => s.talk([])],
    "words to Fetch": [s => { s.typed("how is it going?"); expect(s.large).toBe(true); expect(s.take().chosen).toBe(""); }, "t1", () => {}],
  };
  for (const [way, [end, then, back]] of Object.entries(ways)) {
    const s = open(a, t1, t2);
    s.go("t");
    s.maximize();
    end(s);
    expect([way, ...size(s)]).toEqual([way, then, false]);
    back(s);
    expect([way, ...size(s)]).toEqual([way, "t1", false]);
  }
});

test("a snoozed card that is looked at can be large; left for another card that one is, too, and left for none or for the minimized stack it is over", () => {
  const look = (s: any) => { s.to("c"); expect(size(s)).toEqual(["c", false]); s.maximize(); expect(size(s)).toEqual(["c", true]); s.leave(); return s; };
  expect(size(look(open(a, away(c))))).toEqual(["a", true]);
  const alone = look(open(away(c)));
  expect(size(alone)).toEqual([null, false]);
  alone.heard([], [a, away(c)]);
  expect(size(alone)).toEqual(["a", false]);
  const folded = open(a, away(c));
  folded.minimize();
  look(folded);
  expect([size(folded), folded.folded.of]).toEqual([[null, false], 1]);
  folded.open();
  expect(size(folded)).toEqual(["a", false]);
});

test("after a refresh the card in front has its usual size", () => {
  const s = open(a, b);
  s.maximize();
  expect(size(refreshed(s, [], [a, b]))).toEqual(["a", false]);
});

// ---- a card asked for by name, as a click on a notification does ----

test("a card that is asked for comes to the front, and what was begun on the other one waits there; one this chat doesn't have changes nothing", () => {
  const s = open(a, b, c);
  answer(s, "Y", "for a");
  expect(s.to("c")).toBe(true);
  expect([front(s), box(s)]).toEqual(["c", EMPTY]);
  for (const id of ["nobody", "act"]) { s.heard([hold("act", "elsewhere")], [a, b, c]); expect([id, s.to(id), front(s)]).toEqual([id, false, "c"]); }
  expect(s.to("a")).toBe(true);
  expect(box(s)).toEqual({ chosen: "Y", text: "for a", pics: [] });
});

// ---- while the owner talks to a topic's agent directly ----

const [t1, t2] = [card("t1", { topic: "t" }), card("t2", { topic: "t" })], [n1, n2] = [tells("n1", { topic: "t" }), tells("n2", { topic: "t" })];
/** Whether the stack is minimized, by chat; the chat on the screen stays. */
const small = (s: any) => { const at = s.chat, all = ["", "t", "u"].map(c => { s.go(c); return [c || "main", s.card === null]; }); s.go(at); return Object.fromEntries(all); };

test("in a chat with a direct talk the reports are minimized, and in no other; once it is over each chat is as it was", () => {
  for (const before of [false, true]) {
    const s = both([a], [n1, tells("m1", { topic: "u" })]);
    if (before) s.minimize();
    const was = small(s);
    expect(was).toEqual({ main: before, t: before, u: before });
    s.talk(["t"]);
    expect(small(s)).toEqual({ main: before, t: true, u: before });
    s.go("t");
    expect([front(s), s.folded.of]).toEqual([null, 1]);
    // Opened there it is open there only, and the talk going on doesn't fold it up again.
    s.open();
    s.talk(["t", "u"]);
    expect([front(s), small(s)]).toEqual(["n1", { main: before, t: false, u: true }]);
    s.minimize();
    expect(small(s)).toEqual({ main: before, t: true, u: true });
    s.talk([]);
    expect(small(s)).toEqual(was);
  }
});

test("a reply begun on a report when the talk begins waits on its card, with its words and pictures, and is there again when that is opened or the talk is over", () => {
  for (const back of [(s: any) => s.open(), (s: any) => s.talk([])]) {
    const s = both([], [n1, n2]);
    s.go("t");
    answer(s, OWN, "for n1");
    s.pin(picture("p1"));
    s.talk(["t"]);
    // What is typed now is for the agent, so nothing of the reply may stand in the box.
    expect([front(s), box(s)]).toEqual([null, EMPTY]);
    back(s);
    expect([front(s), box(s)]).toEqual(["n1", { chosen: OWN, text: "for n1", pics: ["p1"] }]);
  }
});

test("an answer begun on a question's card when the talk begins leaves the box free, and is there again at that question, once the user comes back, or when the talk is over", () => {
  const mine = { chosen: "Y", text: "for t1", pics: ["p1"] };
  const ways: Record<string, (s: any) => void> = { "picked anew": s => s.answer("t1", "Y"), "gone and come back": s => { s.go(""); s.go("t"); }, "the talk over": s => s.talk([]) };
  for (const [way, back] of Object.entries(ways)) {
    const s = open(t1, t2);
    s.go("t");
    answer(s, "Y", "for t1");
    s.pin(picture("p1"));
    s.talk(["t"]);
    expect([way, front(s), s.inTalk, box(s)]).toEqual([way, null, false, EMPTY]);
    back(s);
    expect([way, front(s), box(s)]).toEqual([way, "t1", mine]);
  }
});

test("the report that comes after the last one was replied to in a talk comes minimized", () => {
  const s = both([], [n1]);
  s.talk(["t"]);
  s.go("t");
  s.open();
  answer(s, OWN, "go on");
  expect(s.take()).toMatchObject({ card: { id: "n1" }, chosen: OWN });
  s.heard([], [], []);
  s.done("n1");
  s.heard([], [], [n2]);
  expect([front(s), s.folded.cards.map((c: Report) => c.id)]).toEqual([null, ["n2"]]);
  // Elsewhere it comes up as ever.
  s.go("");
  expect(front(s)).toBe("n2");
});

test("a refresh keeps in which chats a talk is and whether the reports are open there, and what was begun", () => {
  for (const opened of [false, true]) {
    let s = both([a], [n1]);
    s.talk(["t"]);
    s.go("t");
    if (opened) { s.open(); answer(s, OWN, "for n1"); } else s.typed("for the agent");
    s = refreshed(s, [], [a], [n1]);
    const now = () => [front(s), box(s)];
    expect(now()).toEqual(opened ? ["n1", { chosen: OWN, text: "for n1", pics: [] }] : [null, { chosen: "", text: "for the agent", pics: [] }]);
    s.talk(["t"]); // What the server says next is no news.
    expect(now()).toEqual(opened ? ["n1", { chosen: OWN, text: "for n1", pics: [] }] : [null, { chosen: "", text: "for the agent", pics: [] }]);
    expect(small(s)).toMatchObject({ main: false, t: !opened });
  }
});

// ---- a question in a talk ----

/** The talk "t" on the screen, with these open. */
function talking(queue: Card[], reports: Report[] = []) { const s = both(queue, reports); s.talk(["t"]); s.go("t"); return s; }
const asked = (s: any): string[] => s.asked.map((q: Card) => q.id);
/** The question that is being answered in the talk, and the box. */
const inTalk = (s: any) => [s.inTalk ? front(s) : null, box(s)];
const part = card("part", { topic: "u", plan: "t" });

test("in a talk its open questions and those of the plan's pieces stand there and are no cards, whatever comes; in every other chat they are cards", () => {
  const s = talking([t1, part, a], [n1]);
  const here = (...ids: string[]) => expect([asked(s), front(s), s.folded.cards.map((c: Card) => c.id)]).toEqual([ids, null, ["n1"]]);
  here("t1", "part");
  s.heard([], [t1, t2, part, a, b], [n1]);
  here("t1", "t2", "part");
  s.heard([], [away(t1), t2, part, a, b], [n1]);
  here("t2", "part");
  s.open();
  expect([order(s), asked(s)]).toEqual([["n1"], ["t2", "part"]]);
  for (const [chat, ids] of [["u", ["part"]], ["", ["t2", "part", "a", "b", "n1"]]] as const) { s.go(chat); expect([chat, asked(s), order(s)]).toEqual([chat, [], [...ids]]); }
  s.go("t");
  s.talk([]);
  expect([asked(s), order(s).sort()]).toEqual([[], ["n1", "part", "t2"]]);
});

test("an act that comes to wait for a yes is in front in a talk when the box is unused, and not while a question is answered", () => {
  const free = talking([t1]);
  free.heard([hold("h", "t")], [t1]);
  expect([front(free), free.inTalk, asked(free)]).toEqual(["h", false, ["t1"]]);
  const s = talking([t1]);
  s.answer("t1", "X");
  s.heard([hold("h", "t")], [t1, t2], [n1]);
  expect([inTalk(s), s.folded.cards.map((c: Hold) => c.id).sort()]).toEqual([["t1", { ...EMPTY, chosen: "X" }], ["h", "n1"]]);
});

test("words and a picture typed before an answer is picked in the talk go out with it, to that question", () => {
  for (const label of ["X", OWN]) {
    const s = talking([t1, t2], [n1]);
    s.open();
    s.maximize();
    s.typed("because");
    s.pin(picture("p1"));
    expect(s.answer("t2", label)).toBe(true);
    expect([inTalk(s), s.large, s.turn(1)]).toEqual([["t2", { chosen: label, text: "because", pics: ["p1"] }], false, false]);
    s.maximize();
    expect(s.large).toBe(false);
    expect(s.take()).toMatchObject({ chat: "t", card: { id: "t2" }, chosen: label, text: "because", pics: [{ id: "p1" }] });
    expect([inTalk(s), front(s), asked(s)]).toEqual([[null, EMPTY], null, ["t1"]]);
  }
});

test("the same answer picked again lets go of it, and the words are then for whom one talks to and not for the question", () => {
  const ways: Record<string, (s: any) => void> = { "in the talk": s => s.answer("t1", "X"), "as on a card": s => s.choose("X") };
  for (const [way, letGo] of Object.entries(ways)) {
    const s = talking([t1]);
    s.answer("t1", "Y");
    s.typed("because");
    s.answer("t1", "X");
    expect([way, inTalk(s)]).toEqual([way, ["t1", { chosen: "X", text: "because", pics: [] }]]);
    letGo(s);
    expect([way, inTalk(s), asked(s)]).toEqual([way, [null, { chosen: "", text: "because", pics: [] }], ["t1"]]);
    expect(s.take()).toMatchObject({ card: null, chosen: "", text: "because", about: "" });
  }
});

test("an answer picked under another question begins anew, and the first one's waits with it", () => {
  const s = talking([t1, t2]);
  s.answer("t1", "Y");
  s.typed("for t1");
  s.pin(picture("p1"));
  s.answer("t2", "X");
  expect(inTalk(s)).toEqual(["t2", { ...EMPTY, chosen: "X" }]);
  s.typed("for t2");
  s.answer("t1", "X");
  expect(inTalk(s)).toEqual(["t1", { chosen: "X", text: "for t1", pics: ["p1"] }]);
  s.take();
  s.answer("t2", "Y");
  expect(s.take()).toMatchObject({ card: { id: "t2" }, chosen: "Y", text: "for t2" });
});

test("a question that doesn't stand in the talk takes no answer, and the box is left as it was", () => {
  const s = talking([t1, a, away(t2)]);
  s.typed("words");
  for (const id of ["a", "t2", "nobody"]) expect([id, s.answer(id, "X"), inTalk(s)]).toEqual([id, false, [null, { chosen: "", text: "words", pics: [] }]]);
  s.go("");
  expect([s.answer("t1", "X"), s.inTalk]).toEqual([false, false]);
});

test("a question settled, snoozed or closed while it is answered leaves the words in the box, for whom one talks to", () => {
  const ways: Record<string, (s: any) => void> = { "settled elsewhere": s => s.heard([], [t2], [n1]), "snoozed elsewhere": s => s.heard([], [away(t1), t2], [n1]), "closed here": s => s.settled(s.card) };
  for (const [way, gone] of Object.entries(ways)) for (const label of ["X", OWN]) {
    const s = talking([t1, t2], [n1]);
    s.answer("t1", label);
    s.typed("because");
    s.pin(picture("p1"));
    gone(s);
    expect([way, front(s), inTalk(s), asked(s)]).toEqual([way, null, [null, { chosen: "", text: "because", pics: ["p1"] }], ["t2"]]);
    expect(s.take()).toMatchObject({ card: null, chosen: "", text: "because", about: "" });
  }
});

const ANEW = { ...t1, question: "Something else?" };
test("words written for a question of the talk that asks something new still go to it, without the option", () => {
  for (const label of ["X", OWN]) {
    const s = talking([t1]);
    s.answer("t1", label);
    s.typed("because");
    s.heard([], [ANEW]);
    expect([inTalk(s), s.box.changed]).toEqual([["t1", { chosen: OWN, text: "because", pics: [] }], true]);
    expect(s.take()).toMatchObject({ card: { id: "t1", question: "Something else?" }, chosen: OWN, text: "because" });
  }
});

test("an option picked in the talk, without words, for a question that asks something new is dropped, and the user can be told so", () => {
  const s = talking([t1]);
  s.answer("t1", "X");
  s.heard([], [ANEW]);
  expect([s.box.chosen, s.box.changed]).toEqual(["", true]);
});

test("a snoozed question that is asked for in a talk comes as a card, also while another is answered, and that answer waits", () => {
  for (const begun of [false, true]) {
    const s = talking([t1, away(t2)]);
    if (begun) { s.answer("t1", "X"); s.typed("for t1"); }
    expect(asked(s)).toEqual(["t1"]);
    expect(s.to("t2")).toBe(true);
    expect([begun, front(s), s.inTalk, box(s)]).toEqual([begun, "t2", false, EMPTY]);
    answer(s, "Y", "for t2");
    expect(s.take()).toMatchObject({ card: { id: "t2" }, chosen: "Y", text: "for t2" });
    s.answer("t1", "X");
    expect(box(s)).toEqual({ chosen: "X", text: begun ? "for t1" : "", pics: [] });
  }
});

test("“Not now” on a question of the talk takes it away; an answer begun on it is there when it is back, and other words stay in the box", () => {
  const mine = talking([t1, t2]);
  mine.answer("t1", "X");
  mine.typed("for t1");
  mine.putOff(mine.asked[0]);
  expect([inTalk(mine), asked(mine)]).toEqual([[null, EMPTY], ["t2"]]);
  mine.heard([], [away(t1), t2]);
  mine.heard([], [{ ...t1, back: 5 }, t2]);
  mine.answer("t1", "X");
  expect(inTalk(mine)).toEqual(["t1", { chosen: "X", text: "for t1", pics: [] }]);

  const other = talking([t1, t2]);
  other.answer("t2", "Y");
  other.typed("for t2");
  other.putOff(other.asked[0]);
  expect([inTalk(other), asked(other)]).toEqual([["t2", { chosen: "Y", text: "for t2", pics: [] }], ["t2"]]);

  const words = talking([t1]);
  words.typed("for the agent");
  words.putOff(words.asked[0]);
  expect([inTalk(words), asked(words)]).toEqual([[null, { chosen: "", text: "for the agent", pics: [] }], []]);
});

test("an answer begun in the talk is there again after another chat, a refresh and a send that failed, and on the card once the talk is over", () => {
  const ways: Record<string, (s: any) => any> = {
    "another chat": s => { s.go("elsewhere"); expect(box(s)).toEqual(EMPTY); s.go("t"); return s; },
    "a refresh": s => refreshed(s, [], [t1, t2, a]),
    "a failed send": s => { s.back(s.take()); return s; },
    "the end of the talk": s => { s.talk([]); expect(s.inTalk).toBe(false); return s; },
  };
  for (const [way, go] of Object.entries(ways)) {
    let s: any = talking([t1, t2, a]);
    s.answer("t2", "Y");
    s.typed("for t2");
    s.pin(picture("p1"));
    s = go(s);
    expect([way, front(s), box(s)]).toEqual([way, "t2", { chosen: "Y", text: "for t2", pics: ["p1"] }]);
  }
});

test("an answer in the talk that did not go out leaves alone what was begun meanwhile, and is there at its question", () => {
  for (const begin of [(s: any) => { s.answer("t2", "X"); s.typed("later"); }, (s: any) => s.typed("later")]) {
    const s = talking([t1, t2]);
    s.answer("t1", "Y");
    s.typed("for t1");
    const sent = s.take();
    begin(s);
    const was = inTalk(s);
    s.back(sent);
    expect(inTalk(s)).toEqual(was);
    s.take();
    s.answer("t1", "Y");
    expect(inTalk(s)).toEqual(["t1", { chosen: "Y", text: "for t1", pics: [] }]);
  }
});

test("an answer begun on the card in the main chat is picked in the question's talk, also where a reply to a report was begun before", () => {
  for (const replied of [false, true]) {
    const s = both([t1, a], [n1]);
    s.talk(["t"]);
    if (replied) { s.go("t"); s.open(); answer(s, OWN, "for n1"); s.go(""); }
    answer(s, "Y", "for t1");
    s.go("t");
    expect([replied, inTalk(s)]).toEqual([replied, ["t1", { chosen: "Y", text: "for t1", pics: [] }]]);
    if (replied) expect(begun(s)).toContainEqual(["n1", "for n1"]);
  }
});

test("while an answer that came back is picked in the talk, a report that was open there is neither large nor lost", () => {
  const ways: Record<string, (s: any, sent: any) => any> = { "a failed send": (s, sent) => { s.back(sent); return s; }, "a refresh": (s, sent) => { s.back(sent); return refreshed(s, [], [t1], [n1]); } };
  for (const [way, go] of Object.entries(ways)) {
    let s: any = talking([t1], [n1]);
    s.answer("t1", "X");
    const sent = s.take();
    s.open();
    s.maximize();
    expect(size(s)).toEqual(["n1", true]);
    s = go(s, sent);
    expect([way, inTalk(s), s.large, s.folded.cards.map((c: Report) => c.id)]).toEqual([way, ["t1", { ...EMPTY, chosen: "X" }], false, ["n1"]]);
  }
});

test("an answer begun on a card that the talk takes away or the end of the talk hides is never in the box without its card, and nothing of it is lost", () => {
  const ways: Record<string, () => any> = {
    "a snoozed question is looked at, and its time is up": () => { const s = talking([away(t1)]); s.to("t1"); answer(s, "X", "mine"); s.heard([], [{ ...t1, back: 5 }]); return s; },
    "the report is snoozed elsewhere": () => { const s = talking([], [n1]); s.open(); answer(s, OWN, "mine"); s.heard([], [], [away(n1)]); return s; },
    "the talk is over, and the cards were minimized before it": () => { const s = both([], [n1]); s.go("t"); s.minimize(); s.talk(["t"]); s.open(); answer(s, OWN, "mine"); s.talk([]); return s; },
  };
  const on = Object.entries(ways).map(([way, make]) => { const s = make(); return [way, s.box.chosen && !s.card ? "in the box, for no card" : begun(s)]; });
  expect(on).toEqual(Object.keys(ways).map((way, i) => [way, [[i ? "n1" : "t1", "mine"]]]));
});

test("words for the agent that are in the box when the user comes back to the talk stay there, and an answer put aside waits; with an empty box the last one put aside is there again", () => {
  const back = (typed: string) => {
    const s = open(t1, t2, card("u1", { topic: "u" }));
    s.talk(["t"]);
    s.go("t");
    s.answer("t2", "Y");
    s.answer("t1", "X");
    s.typed("because");
    // Off to another answer and back out of it: both wait.
    s.answer("t2", "Y");
    s.answer("t2", "Y");
    if (typed) s.typed(typed);
    s.go("u");
    s.go("t");
    return s;
  };
  const words = back("something else");
  expect([words.inTalk, box(words)]).toEqual([false, { chosen: "", text: "something else", pics: [] }]);
  const empty = back("");
  expect([empty.card?.id, box(empty)]).toEqual(["t1", { chosen: "X", text: "because", pics: [] }]);
});
