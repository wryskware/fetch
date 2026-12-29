// When the earlier reports on a card are read, what the model is given for it, and what is kept of its answer. The store is real and the clock is held; in
// the model's place stands a reading that ends when the test says so. What is believed of an answer is in earlier.test.ts.
import { afterEach, expect, test } from "bun:test";
import type { Earlier, Point, Reports } from "./earlier";
import { Page } from "./page";
import type { Id } from "./store/types";
import { cleanUp, HOUR, MIN, rig } from "./testing/fetch";

afterEach(cleanUp);
const LEAK: Point = { kind: "open", text: "The boat leaks.", from: "" };
/** Lets everything that is ready to run do so. */
const settle = async () => { for (let i = 0; i < 5; i++) await Bun.sleep(1); };

/** Fetch with a reading that is under the test's hand. `off` is the setting that switches it off. */
function world() {
  const reads: { got: Reports; on: string[]; signal: AbortSignal; end(points?: Point[]): Promise<void>; fail(): Promise<void> }[] = [], is = { off: false };
  const r = rig({ briefEveryMs: 1000 * HOUR, earlier: (got, signal) => {
    if (is.off) return null;
    const { promise, resolve, reject } = Promise.withResolvers<Earlier>();
    reads.push({ got, on: got.reports.map(x => x.id), signal, end: (points = [LEAK]) => { resolve({ points, unread: 0 }); return settle(); }, fail: () => { reject(Error("no answer")); return settle(); } });
    return promise;
  } });
  r.f.start();
  const w = {
    r, reads, is,
    /** One report a minute after the last. */
    report(agent: Id, more: Parameters<typeof r.report>[2] = {}, text = "Did a step.") { r.clock.now += MIN; return r.report(agent, text, more); },
    /** A card with two reports on a topic of its own, the oldest first. */
    card(title: string) { const { agent } = r.topic(title); return [w.report(agent), w.report(agent)]; },
    /** The page asks for these cards an hour after whatever came last, or at once. */
    async want(cards: Id[][], later = HOUR) { r.clock.now += later; r.f.stacked.want(cards); await settle(); },
    /** What the page gets with a report. */
    sum: (id: Id) => new Page(r.f).report(r.store.message(id)!).sum,
  };
  return w;
}

test("a card is read when it has two or more unread reports of one agent on one topic, none urgent; what else is asked for starts nothing and stops nothing", async () => {
  const w = world(), { r } = w, lake = r.topic("Lake survey"), pier = r.topic("Pier"), good = w.card("Site rebuild"), second = r.agents.add("second", lake.id);
  const [a, b, read, urgent] = [w.report(lake.agent), w.report(lake.agent), w.report(lake.agent), w.report(lake.agent, { urgent: true })], other = w.report(second), away = w.report(pier.agent), there = w.report(lake.agent, { card: away });
  r.f.read([read]);
  expect(r.store.message(there)!.about).toEqual([pier.id]);
  const none = { nothing: [], "one report": [a], "one report twice": [a, a], "one and one that is unknown": [a, "nobody"], "only unknown ones": ["x", "y"], "one and one that was read": [read, a], "with an urgent one": [a, b, urgent], "of two agents": [other, b], "on two topics": [there, a] };
  for (const [what, ids] of Object.entries(none)) { await w.want([ids]); expect([what, w.reads.length]).toEqual([what, 0]); }
  // The page has the newest first; the model gets the oldest first. All the others are in the same list.
  await w.want([...Object.values(none).slice(0, 5), [...good].reverse()]);
  expect(w.reads.map(x => x.on)).toEqual([good]);
});

test("a card whose newest report came only now is read later", async () => {
  const w = world(), card = w.card("Lake survey");
  await w.want([card], 0);
  expect(w.reads).toEqual([]);
  await w.want([card]);
  expect(w.reads.map(x => x.on)).toEqual([card]);
});

test("a stack is read once: not again while it is read, nor when there is a result, also one that nothing matters; another report makes a new stack", async () => {
  const w = world(), { agent } = w.r.topic("Lake survey"), card = [w.report(agent), w.report(agent)];
  await w.want([card]);
  await w.want([card]);
  expect(w.reads).toHaveLength(1);
  await w.reads[0]!.end([]);
  await w.want([card]);
  expect(w.reads).toHaveLength(1);
  const more = [...card, w.report(agent)];
  await w.want([more]);
  expect(w.reads.map(x => x.on)).toEqual([card, more]);
});

test("a stack that one request names twice is read once", async () => {
  const w = world(), card = w.card("Lake survey");
  await w.want([card, card]);
  expect(w.reads.map(x => x.on)).toEqual([card]);
});

test("a stack is left alone after two failures; another one, and the same with another report on it, are still read", async () => {
  const w = world(), { agent } = w.r.topic("Lake survey"), card = [w.report(agent), w.report(agent)], other = w.card("Pier");
  for (const n of [1, 2]) { await w.want([card]); expect(w.reads).toHaveLength(n); await w.reads.at(-1)!.fail(); }
  await w.want([card, other]);
  expect(w.reads.slice(2).map(x => x.on)).toEqual([other]);
  const more = [...card, w.report(agent)];
  await w.want([more]);
  expect(w.reads.at(-1)!.on).toEqual(more);
});

test("only a few are read at once; the next in the order of the request begins when one ends, well or not, and a later request replaces what has not begun", async () => {
  const w = world(), all = Array.from({ length: 10 }, (_, i) => w.card(`Topic ${i}`)), begun = () => w.reads.map(x => x.on);
  await w.want(all);
  const few = w.reads.length;
  expect(few).toBeGreaterThan(0);
  expect(few).toBeLessThan(6);
  expect(begun()).toEqual(all.slice(0, few));
  await w.reads[0]!.end();
  expect(begun()).toEqual(all.slice(0, few + 1));
  await w.reads[1]!.fail();
  expect(begun()).toEqual(all.slice(0, few + 2));
  const last = all[9]!;
  await w.want([last]);
  expect(w.reads).toHaveLength(few + 2);
  for (let i = 2; i < w.reads.length; i++) await w.reads[i]!.end();
  expect(begun()).toEqual([...all.slice(0, few + 2), last]);
});

test("a card whose reports were read while it waited for its turn is not read any more", async () => {
  const w = world(), all = Array.from({ length: 10 }, (_, i) => w.card(`Topic ${i}`));
  await w.want(all);
  const few = w.reads.length;
  w.r.f.read(all.slice(few).flat());
  await w.reads[0]!.end();
  expect(w.reads.slice(few).map(x => x.on)).toEqual([]);
});

test("the newest report says that the others are being read and then what matters in them, or nothing after a failure, and the page is told each time", async () => {
  const w = world(), good = w.card("Lake survey"), bad = w.card("Pier");
  let told = 0;
  w.r.f.on(p => { if (p === "kept") told++; });
  const news = () => { const n = told; told = 0; return n > 0; };
  expect(w.sum(good[1]!)).toBeUndefined();
  await w.want([good, bad]);
  expect([w.sum(good[1]!), w.sum(bad[1]!), news()]).toEqual([{ on: good, reading: true }, { on: bad, reading: true }, true]);
  expect(w.sum(good[0]!)).toBeUndefined();
  const points = [{ ...LEAK, from: good[0]! }];
  await w.reads[0]!.end(points);
  expect([w.sum(good[1]!), news()]).toEqual([{ on: good, points }, true]);
  await w.reads[1]!.fail();
  expect([w.sum(bad[1]!), news()]).toEqual([undefined, true]);
});

test("the model gets the topic and its goal, the reports oldest first, what the owner said and settled there since the first of them, and what is open there", async () => {
  const w = world(), { r } = w, lake = r.topic("Lake survey"), pier = r.topic("Pier"), you = (text: string, topic: Id) => { r.clock.now += MIN; r.store.say({ who: "you", kind: "said", text, about: [topic] }); };
  r.store.setTopic(lake.id, "you", { goal: "Map the whole lake" });
  const ask = (agent: Id, text: string) => { r.clock.now += MIN; return r.ask(agent, { text }); }, answer = (id: Id, words: string) => { r.clock.now += MIN; expect(r.store.answer(id, { words }).ok).toBe(true); };
  you("said before", lake.id);
  answer(ask(lake.agent, "Asked before?"), "settled before");
  const during = ask(lake.agent, "Which boat?"), first = w.report(lake.agent, {}, "Mapped the north.");
  you("take care of the reeds", lake.id);
  you("said elsewhere", pier.id);
  r.store.say({ who: "fetch", kind: "said", text: "fetch said this", about: [lake.id] });
  answer(during, "the red one");
  answer(ask(pier.agent, "Asked elsewhere?"), "settled elsewhere");
  ask(lake.agent, "How deep?");
  ask(pier.agent, "How long?");
  const last = w.report(lake.agent, {}, "Mapped the south.");
  await w.want([[last, first]]);
  const { got } = w.reads[0]!;
  expect(got).toMatchObject({ topic: "Lake survey", goal: "Map the whole lake", reports: [{ id: first, text: "Mapped the north." }, { id: last, text: "Mapped the south." }], open: ["How deep?"] });
  expect(got.owner).toEqual(["take care of the reeds", expect.stringMatching(/Which boat\?.*the red one/)]);
});

test("a question that its agent took back is not told as something the owner settled", async () => {
  const w = world(), { r } = w, lake = r.topic("Lake survey"), first = w.report(lake.agent), q = r.ask(lake.agent, { text: "Buy the red boat?" });
  expect(r.store.withdraw(q, lake.agent).ok).toBe(true);
  await w.want([[first, w.report(lake.agent)]]);
  expect(w.reads[0]!.got.owner).toEqual([]);
});

test("a result outlives a restart, and is not read for again", async () => {
  const w = world(), card = w.card("Lake survey");
  await w.want([card]);
  await w.reads[0]!.end();
  await w.r.restart();
  expect(w.sum(card[1]!)).toEqual({ on: card, points: [LEAK] });
  await w.want([card]);
  expect(w.reads).toHaveLength(1);
});

test("a result is forgotten once its newest report is read and another is kept; the others stay, and one that comes too late is not kept", async () => {
  const w = world(), [gone, stays, late, next] = ["Lake survey", "Pier", "Site", "Shore"].map(w.card) as [Id[], Id[], Id[], Id[]], has = () => [gone, stays, late, next].map(c => !!w.r.f.stacked.of(c[1]!)?.points);
  for (const c of [gone, stays]) { await w.want([c]); await w.reads.at(-1)!.end(); }
  expect(has()).toEqual([true, true, false, false]);
  await w.want([late]);
  w.r.f.read([...gone, ...late]);
  await w.reads.at(-1)!.end();
  await w.want([next]);
  await w.reads.at(-1)!.end();
  expect(has()).toEqual([false, true, false, true]);
});

test("switched off nothing is read or shown as being read, and however often it was asked for, it works once it is on again", async () => {
  const w = world(), card = w.card("Lake survey");
  w.is.off = true;
  for (let i = 0; i < 5; i++) await w.want([card]);
  expect(w.sum(card[1]!)).toBeUndefined();
  w.is.off = false;
  await w.want([card]);
  expect(w.reads.map(x => x.on)).toEqual([card]);
  await w.reads[0]!.end();
  expect(w.sum(card[1]!)).toEqual({ on: card, points: [LEAK] });
});

test("closing Fetch while it reads ends the reading, and whatever comes of it afterwards is not written and begins nothing", async () => {
  const w = world(), all = Array.from({ length: 10 }, (_, i) => w.card(`Topic ${i}`)), { store } = w.r;
  await w.want(all);
  const few = w.reads.length;
  await w.r.f.close();
  expect(w.reads.every(x => x.signal.aborted)).toBe(true);
  const kept = () => JSON.stringify([store.db.all("select * from mark order by key"), store.db.all("select * from message order by seq")]), before = kept();
  await w.reads[0]!.end();
  await w.reads.at(-1)!.fail();
  expect(kept()).toBe(before);
  expect(w.reads).toHaveLength(few);
});
