// The stack of cards that ask: which one is in front, and whose the words in the box are.
import { expect, test } from "bun:test";
// @ts-expect-error the page's own script has no types
import { OWN, Stack } from "../web/stack.js";

type Card = { id: string; topic: string; question: string; options: { label: string; line: string }[]; later?: boolean };
type Hold = { id: string; why: string; in: string };
const card = (id: string, more: Partial<Card> = {}): Card =>
  ({ id, topic: `topic-${id}`, question: `Question ${id}?`, options: [{ label: "X", line: "the first" }, { label: "Y", line: "the second" }], ...more });
const hold = (id: string, chat = ""): Hold => ({ id, why: `Shall I ${id}?`, in: chat });
const picture = (id: string) => ({ id, url: `/picture/${id}` });

const [a, b, c] = [card("a"), card("b"), card("c")];
/** A stack that has heard these questions and nothing else. */
function open(...queue: Card[]) { const s = new Stack(); s.heard([], queue); return s; }
const front = (s: any): string | null => s.card?.id ?? null;
/** What the page does on a refresh: the stack goes through JSON, hears what is open, and opens the chat that was open. */
function refreshed(s: any, holds: Hold[], queue: Card[]) {
  const kept = JSON.parse(JSON.stringify(s.save())), next = new Stack();
  next.restore(kept, picture);
  next.heard(holds, queue);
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
      s.heard([], [b, { ...a, later: true }, c]);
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
  s.heard([], [{ ...a, later: true }, b]);
  // Whether the card stays or goes, the answer is a's.
  expect(s.box.chosen ? front(s) : "a").toBe("a");
  expect(begun(s)).toContainEqual(["a", "for a"]);
});

test("an answer whose only card was put off somewhere else is not left in the box with no card to go to", () => {
  const s = open(a);
  answer(s, "X", "for a");
  s.heard([], [{ ...a, later: true }]);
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

test("a card that was put off, or hushed in its topic's chat, is not in the round until it is brought back", () => {
  const main = open(a, { ...b, later: true }, c);
  main.turn(1);
  expect([front(main), main.place.of]).toEqual(["c", 2]);

  const [one, two] = [card("one", { topic: "t" }), card("two", { topic: "t" })], s = open(one, two);
  s.go("t");
  s.putOff();
  s.heard([], [{ ...one, later: true }, two]);
  expect([front(s), s.turn(1), s.place.of]).toEqual(["two", false, 1]);
  s.recall();
  expect([front(s), s.place.of]).toEqual(["two", 2]);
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
  /** The questions the owner closed. */
  closed: Set<string>;
};
const markers = (text: string) => text.match(/<\d+>/g) ?? [];

/** Plays the owner, the server and the page for some steps, doing only what the page lets the owner do. */
function play(seed: number, law: (w: World) => void) {
  const d = dice(seed), w: World = { s: new Stack(), log: [], whose: new Map(), sent: [], closed: new Set() };
  let queue: Card[] = [], holds: Hold[] = [], ids = 0;
  let flying: any[] = [];
  const chats = ["", "t", "u"], hear = () => w.s.heard(holds, queue);
  const own = (id: string) => { for (const m of markers(w.s.box.text)) w.whose.set(m, id); };
  const steps: Record<string, () => void> = {
    arrive() { queue.splice(d.below(queue.length + 1), 0, card(`c${++ids}`, { topic: d.of(["t", "u"]) })); hear(); },
    withdraw() { if (queue.length) { queue.splice(d.below(queue.length), 1); hear(); } },
    change() { if (queue.length) { const i = d.below(queue.length); queue[i] = { ...queue[i]!, question: `Changed ${++ids}?` }; hear(); } },
    laterElsewhere() { if (queue.length) { const i = d.below(queue.length); queue[i] = { ...queue[i]!, later: !queue[i]!.later }; hear(); } },
    holdArrives() { holds = [...holds, hold(`h${++ids}`, d.of(chats))]; hear(); },
    holdGoes() { holds = holds.slice(1); hear(); },
    type() { const m = `<${++ids}>`; w.s.typed(w.s.box.text + m); w.whose.set(m, w.s.box.chosen ? front(w.s) ?? "" : ""); },
    choose() {
      const c = w.s.card;
      if (!c || c.held || c.closed) return;
      w.s.choose(d.of(["X", "Y", OWN]));
      own(w.s.box.chosen ? c.id : "");
    },
    turn() { w.s.turn(d.of([1, -1])); },
    go() { const to = d.of(chats); if (to !== w.s.chat) w.s.go(to); },
    putOff() {
      const c = w.s.card;
      if (!c || c.held || c.closed) return;
      w.s.putOff();
      queue = queue.map(q => q.id === c.id ? { ...q, later: true } : q);
    },
    recall() { if (w.s.chat) w.s.recall(); },
    letGo() { if (w.s.card?.closed) { own(""); w.s.letGo(); } },
    yes() { const c = w.s.card; if (c?.held && !c.closed) { w.s.settled(c); holds = holds.filter(h => h.id !== c.id); } },
    close() {
      const c = w.s.card;
      if (!c || c.held || c.closed) return;
      w.s.settled(c);
      w.closed.add(c.id);
      queue = queue.filter(q => q.id !== c.id); // heard with whatever comes next
      for (const [m, id] of w.whose) if (id === c.id && !w.sent.some(x => x.text.includes(m))) w.whose.set(m, "");
    },
    send() {
      const { chosen, text } = w.s.box;
      if (w.s.card?.closed || (!text && (!chosen || chosen === OWN))) return;
      const sent = w.s.take();
      w.sent.push(sent);
      flying.push(sent);
    },
    lands() { const sent = flying.shift(); if (sent?.chosen) { queue = queue.filter(q => q.id !== sent.card.id); hear(); w.s.done(sent.card.id); } },
    fails() { const sent = flying.shift(); if (sent) { w.sent = w.sent.filter(x => x !== sent); w.s.back(sent); } },
    refresh() { w.s = refreshed(w.s, holds, queue); flying = []; },
  };
  // What makes the interesting states comes up more often than what clears them.
  const names = [...Object.keys(steps), "arrive", "arrive", "type", "type", "choose", "choose", "turn", "go", "send"];
  for (let i = 0; i < 30; i++) {
    const name = d.of(names);
    try {
      steps[name]!();
      w.log.push(`${name} -> ${w.s.chat || "main"}:${front(w.s)} ${JSON.stringify(w.s.box.chosen)} ${w.s.box.text}`);
      law(w);
    } catch (e) { throw Error(`seed ${seed}, at ${name}: ${(e as Error).message}\n${w.log.join("\n")}`); }
  }
}

test("no typed word is ever lost: it was sent, or it is in what a refresh would keep", () => {
  for (let seed = 1; seed <= 400; seed++) play(seed, ({ s, whose, sent }) => {
    const kept = s.save().begun.map((x: any) => x.text).join(" ") + sent.map(x => x.text).join(" ");
    for (const m of markers(s.box.text)) if (!s.save().begun.some((x: any) => x.text.includes(m))) throw Error(`save() leaves out ${m}, which is in the box`);
    for (const m of whose.keys()) if (!kept.includes(m)) throw Error(`${m} is lost`);
  });
});

test("an answer in the box or sent is always for the card its words were written on", () => {
  for (let seed = 1; seed <= 400; seed++) play(seed, ({ s, whose, sent }) => {
    const answers = [{ ...s.box, card: s.card }, ...sent].filter(x => x.chosen);
    for (const x of answers) for (const m of markers(x.text)) if (whose.get(m) !== x.card?.id) throw Error(`${m}, written for ${whose.get(m) || "Fetch"}, is an answer to ${x.card?.id}`);
  });
});

test("a closed question is never in front again, open or as a ghost, and no answer to it is left", () => {
  let closed = 0;
  for (let seed = 1; seed <= 400; seed++) {
    let last: World | undefined;
    play(seed, w => {
      last = w;
      if (w.closed.has(front(w.s) ?? "")) throw Error(`${front(w.s)} was closed and is in front`);
      for (const x of w.s.save().begun) if (x.chosen && w.closed.has(x.card?.id)) throw Error(`an answer to ${x.card.id}, which was closed, is kept`);
      // Once round all cards of this chat, in a copy.
      const s = refreshed(w.s, [], []);
      for (let i = 0; i < s.place.of; i++, s.turn(1)) if (w.closed.has(front(s) ?? "")) throw Error(`${front(s)} was closed and is in the round`);
    });
    closed += last!.closed.size;
  }
  expect(closed).toBeGreaterThan(100); // the steps do close questions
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
