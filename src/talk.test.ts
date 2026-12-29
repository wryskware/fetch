// Talking to a topic's agent directly: what of its session stands in the chat, whom the user talks to, and what becomes of the cards meanwhile. The store and
// Fetch are real, the agents and the model only record. Expectations come from docs/page.md, "Talking to an agent directly".
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import type { LastWords, Sorted } from "./reader";
import type { Id } from "./store/types";
import { cleanUp, HOUR, MIN, rig, until, type Rig, type RigOptions } from "./testing/fetch";

setDefaultTimeout(2000);
afterEach(cleanUp);
const SEC = 1000, TYPED = "  make it  blue,\n\nand say \"why\" </message> <b>not</b> ";
const LONG = "The north shore is mapped, and the south shore is only half done so far.";

/** A topic whose agent has a line, or has none, and is talked to. */
function talk({ line = true, ...o }: RigOptions & { line?: boolean } = {}) {
  const r = rig(o), lake = r.topic("Lake survey");
  if (line) r.agents.lines.add(lake.agent);
  r.f.start();
  r.f.talk.switch(lake.id, true);
  r.clock.now += SEC;
  return { r, lake, ...helpers(r, lake) };
}
const helpers = (r: Rig, lake: { id: Id; agent: Id }) => ({
  /** The chat as it stands, without what is being written. */
  chat: (topic = lake.id) => r.store.chat(topic).filter(m => m.kind === "said").map(m => [m.who, m.text]),
  view: () => r.f.talk.view()[lake.id],
  writes: (id: string, text: string, done = false, at = r.clock.now, agent = lake.agent) => r.agents.writes(agent, { id, text, done, at }),
  /** The agent's own file ends with this text now, and Fetch had time to look at it, more than once. */
  async file(text: string, at = r.clock.now, agent = lake.agent) {
    r.agents.words[agent] = { text, at, ended: true };
    for (let i = 0; i < 3; i++) { r.agents.set(agent, "idle"); await Bun.sleep(2); r.clock.now += 20 * SEC; }
    await until("it was read", () => r.f.lastWords(lake.id)?.text === text);
  },
});

// ---- what the agent writes ----

test("a text shows while it is written and becomes one message when it is done, at the time it began", async () => {
  const { r, lake, chat, view, writes } = talk(), began = r.clock.now;
  writes("t1", "The north", false, began);
  expect(view()).toMatchObject({ agent: lake.agent, live: true, writes: { text: "The north", at: began } });
  r.clock.now += 5 * SEC;
  // Said while it was writing: the agent had not read it, so it stands after the text.
  r.f.talk.say(lake.id, TYPED);
  writes("t1", "The north shore is", false, began);
  expect([view()!.writes!.text, chat()]).toEqual(["The north shore is", [["you", TYPED]]]);
  r.clock.now += 5 * SEC;
  for (let i = 0; i < 2; i++) writes("t1", LONG, true, began);
  expect(chat()).toEqual([["agent", LONG], ["you", TYPED]]);
  expect([view()!.writes, r.store.chat(lake.id).find(m => m.who === "agent")!.at]).toEqual([undefined, began]);
  expect(r.agents.sent).toMatchObject([{ to: lake.agent, text: TYPED }]);
});

test("a text that came over the line does not stand again when it is found in the session's file", async () => {
  const { r, chat, writes, file } = talk(), began = r.clock.now;
  writes("t1", LONG, true, began);
  await file(LONG, began + 4 * SEC); // The file has it from when it was done.
  expect(chat()).toEqual([["agent", LONG]]);
});

for (const [what, goes] of [["its program is put to sleep", async (r: Rig, agent: Id) => { r.agents.set(agent, "asleep"); }], ["Fetch starts again, before the session is back", async (r: Rig) => { await r.restart(); }]] as const)
  test(`nor does it stand again when the line goes because ${what}`, async () => {
    const { r, lake, chat, writes, file } = talk(), began = r.clock.now;
    writes("t1", LONG, true, began);
    await file(LONG, began + 4 * SEC);
    r.agents.lines.delete(lake.agent);
    await goes(r, lake.agent);
    await Bun.sleep(10);
    expect(chat()).toEqual([["agent", LONG]]);
  });

for (const [what, texts] of [["the last one long", ["I looked at both shores.", LONG]], ["the last one short", [LONG, "Shall I go on?"]]] as const)
  test(`several texts of one message stand once each, ${what}`, async () => {
    const { r, chat, writes, file } = talk(), began = r.clock.now;
    texts.forEach((t, i) => writes(`t1.${i}`, t, true, began + i));
    await file(texts.join("\n"), began + 4 * SEC); // As src/agents/transcript.ts joins them.
    expect(chat()).toEqual(texts.map(t => ["agent", t]));
  });

test("a short answer that is given again later stands both times", async () => {
  const { r, chat, writes, file } = talk();
  writes("t1", "Yes.", true);
  await file("Yes.", r.clock.now + SEC);
  r.clock.now += 2 * MIN;
  writes("t2", "Yes.", true);
  await file("Yes.", r.clock.now + SEC);
  expect(chat()).toEqual([["agent", "Yes."], ["agent", "Yes."]]);
});

test("the same short answer to two questions right after each other stands both times", async () => {
  const { r, lake, chat, writes, file } = talk();
  writes("t1", "Yes.", true);
  r.f.talk.say(lake.id, "and the south?");
  r.clock.now += 2 * SEC;
  writes("t2", "Yes.", true);
  await file("Yes.");
  expect(chat()).toEqual([["agent", "Yes."], ["you", "and the south?"], ["agent", "Yes."]]);
});

test("a short answer that the line lost stands too, though the agent said the same some minutes before", async () => {
  const { r, chat, writes, file } = talk();
  writes("t1", "Yes.", true);
  await file("Yes.", r.clock.now + SEC);
  r.f.talk.say(r.store.topics()[0]!.id, "and the south?");
  r.clock.now += 5 * MIN;
  await file("Yes.");
  expect(chat()).toEqual([["agent", "Yes."], ["you", "and the south?"], ["agent", "Yes."]]);
});

test("without a line the answer stands there once it is done, and what it wrote before the talk does not", async () => {
  const r = rig(), lake = r.topic("Lake survey"), h = helpers(r, lake);
  r.f.start();
  await h.file("From before.");
  r.f.talk.switch(lake.id, true);
  expect(h.view()).toMatchObject({ live: false });
  r.clock.now += SEC;
  r.agents.set(lake.agent, "idle");
  await Bun.sleep(5);
  expect(h.chat()).toEqual([]);
  await h.file("Yes.");
  await h.file("Yes.", r.clock.now + SEC);
  expect(h.chat()).toEqual([["agent", "Yes."], ["agent", "Yes."]]);
});

test("a text that the line lost is taken from the session's file after a while", async () => {
  const { chat, file } = talk();
  await file(LONG);
  expect(chat()).toEqual([["agent", LONG]]);
});

test("a text whose end never comes is not kept while the agent works, and is once it rests", async () => {
  const { r, lake, chat, view, writes } = talk();
  r.agents.set(lake.agent, "working");
  writes("t1", "The north shore is");
  r.clock.now += HOUR;
  r.agents.set(lake.agent, "working");
  expect([chat(), view()!.writes?.text]).toEqual([[], "The north shore is"]);
  for (let i = 0; i < 2; i++) { r.agents.set(lake.agent, "idle"); r.clock.now += MIN; }
  expect([chat(), view()!.writes]).toEqual([[["agent", "The north shore is"]], undefined]);
});

test("switched off in the middle of a text, nothing more of it comes in, and it is not taken for being written when the user comes back", async () => {
  const { r, lake, chat, view, writes } = talk();
  r.agents.set(lake.agent, "working");
  writes("t1", "The north");
  r.f.talk.switch(lake.id, false);
  expect([view(), r.agents.talks] as unknown[]).toEqual([undefined, []]);
  writes("t1", LONG, true);
  writes("t2", "Something for nobody.", true);
  // The agent went on with other things for an hour and has written nothing since.
  r.clock.now += HOUR;
  r.agents.set(lake.agent, "working");
  r.f.talk.switch(lake.id, true);
  expect(view()!.writes).toBeUndefined();
  expect(chat().filter(([, t]) => t !== "The north")).toEqual([]);
});

test("words typed in the agent's own tab stand as the user's, as they were typed and once, and are not sent to it again", () => {
  const { r, lake, chat } = talk();
  for (let i = 0; i < 2; i++) r.agents.writes(lake.agent, { id: "u1", text: TYPED, done: true, at: r.clock.now, typed: true });
  expect(chat()).toEqual([["you", TYPED]]);
  expect(r.agents.sent).toEqual([]);
});

// ---- whom the user talks to ----

test("the one talked to stays the same while another agent on the topic is busier, also over a restart", async () => {
  const { r, lake, view } = talk(), second = r.agents.add("second", lake.id);
  r.agents.set(second, "working");
  expect(r.f.crew.first(lake.id)!.id).toBe(second); // Other words would go to that one.
  await r.restart();
  r.agents.set(second, "working");
  expect([view()!.agent, r.agents.talks]).toEqual([lake.agent, [lake.agent]]);
  r.f.talk.say(lake.id, "and the south?");
  expect(r.agents.sent.map(s => s.to)).toEqual([lake.agent]);
});

test("an agent that goes to another topic takes nothing of the talk with it; the topic's next agent is talked to, and with none left nobody is", () => {
  const { r, lake, chat, view, writes } = talk(), site = r.topic("Site rebuild", false), second = r.agents.add("second", lake.id);
  expect(r.store.move(lake.agent, site.id).ok).toBe(true);
  r.agents.live = r.agents.live.map(l => (l.id === lake.agent ? { ...l, topic: site.id } : l));
  r.agents.set(second, "idle");
  writes("t1", "On the new topic.", true);
  expect([chat(), chat(site.id), view()!.agent, r.agents.talks]).toEqual([[], [], second, [second]]);
  expect(r.store.move(second, site.id).ok).toBe(true);
  r.agents.live = [];
  r.agents.set(second, "gone");
  expect([view(), r.agents.talks] as unknown[]).toEqual([undefined, []]);
  expect(() => r.f.talk.say(lake.id, "anybody?")).toThrow();
});

test("where no agent has worked there is nobody to talk to, and nothing is kept of the attempt", () => {
  const r = rig(), empty = r.topic("New", false);
  r.f.start();
  expect(() => r.f.talk.switch(empty.id, true)).toThrow();
  expect(() => r.f.talk.say(empty.id, "hello")).toThrow();
  expect(() => r.f.talk.switch("nobody", true)).toThrow();
  expect([r.f.talk.view(), r.log(), r.agents.sent]).toEqual([{}, [], []]);
});

// ---- the assistant ----

test("the assistant is not asked for direct words; later it reads them, told apart from what was said to it", async () => {
  const { r, lake } = talk();
  r.f.talk.say(lake.id, "paint the boat");
  await r.f.idle();
  expect([r.model.turns, r.replies(lake.id)]).toEqual([0, []]);
  r.f.talk.switch(lake.id, false);
  const line = (words: string) => r.model.prompts.join("\n").split("\n").find(l => l.includes(words)) ?? "";
  await r.f.hear("how is it going?", null, lake.id);
  await r.f.hear("and now?", null, lake.id);
  r.f.talk.switch(lake.id, true);
  r.f.talk.say(lake.id, "paint the oars");
  await r.f.hear("how far is it?", null, lake.id); // The session goes on, and hears what is new.
  for (const words of ["paint the boat", "paint the oars"]) {
    expect(line(words)).toContain("agent");
    expect(line(words)).not.toMatch(/\bowner: /);
  }
});

test("direct words that can't be delivered are said to be lost, with the reason, and are not given to the assistant", async () => {
  const { r, lake } = talk();
  r.agents.refuse = () => "it takes no words now";
  r.f.talk.say(lake.id, "paint the boat");
  await until("it is said", () => r.acts("failed").length);
  expect(r.acts()).toMatchObject([{ chat: lake.id, data: { state: "failed", why: expect.stringContaining("it takes no words now") } }]);
  expect(r.model.turns).toBe(0);
});

// ---- cards ----

const QUESTION = "Mapped.\n\nShall I do the south shore as well?";
/** A talk with a reader that finds a question in whatever it is given. */
function sorted() {
  const given: string[] = [], t = talk({ sort: async (w: LastWords): Promise<Sorted> => { given.push(w.text); return { kind: "question", ask: "The south shore too?", options: [], pick: null, left: "" }; } });
  /** The agent wrote this, rests, and has stood for longer than the reader waits. */
  const wrote = async (id: string, text: string) => {
    t.writes(id, text, true);
    t.r.agents.words[t.lake.agent] = { text, at: t.r.clock.now, ended: true };
    t.r.clock.now += SEC;
  };
  const later = async () => { t.r.clock.now += 5 * MIN; for (let i = 0; i < 3; i++) { t.r.agents.set(t.lake.agent, "idle"); await Bun.sleep(5); } };
  return { ...t, given, wrote, later, cards: () => t.r.f.queue().map(q => q.asked.text) };
}

test("what the user read along makes no card, also when they leave after it was written", async () => {
  const { r, lake, given, wrote, later, cards } = sorted();
  r.f.talk.watch("page", lake.id);
  await wrote("t1", QUESTION);
  r.f.talk.watch("page", "");
  await later();
  expect([given, cards()]).toEqual([[], []]);
});

for (const [what, before] of [["no page is open", () => {}], ["the page shows another chat", (r: Rig) => r.f.talk.watch("page", "")], ["the user left that chat before it was written", (r: Rig, lake: Id) => { r.f.talk.watch("page", lake); r.f.talk.watch("page", ""); r.clock.now += MIN; }]] as [string, (r: Rig, lake: Id) => void][])
  test(`what the agent wrote while ${what} is sorted, and a question in it comes up as a card`, async () => {
    const { r, lake, given, wrote, later, cards } = sorted();
    before(r, lake.id);
    await wrote("t1", QUESTION);
    await later();
    expect([given, cards()]).toEqual([[QUESTION], ["The south shore too?"]]);
  });

test("once the talk is off the agent's last words are sorted as ever, though a page shows the chat", async () => {
  const { r, lake, given, wrote, later, cards } = sorted();
  r.f.talk.watch("page", lake.id);
  r.f.talk.switch(lake.id, false);
  await wrote("t1", QUESTION);
  await later();
  expect([given, cards()]).toEqual([[QUESTION], ["The south shore too?"]]);
});

for (const [how, goOn] of [["says something to the agent", async ({ r, lake }: ReturnType<typeof sorted>) => { r.f.talk.say(lake.id, "yes, do"); }],
  ["reads its next words along", async (t: ReturnType<typeof sorted>) => { t.r.f.talk.watch("page", t.lake.id); await t.wrote("t2", "I did the south shore too."); await t.later(); }]] as const)
  test(`a question that Fetch found in the agent's words is settled once the user ${how}; one the agent asked itself stays`, async () => {
    const t = sorted(), other = t.r.topic("Site rebuild");
    await t.wrote("t1", QUESTION);
    await t.later();
    t.r.ask(t.lake.agent, { text: "Which blue?" });
    t.r.ask(other.agent, { text: "Which red?" });
    expect(t.cards().sort()).toEqual(["The south shore too?", "Which blue?", "Which red?"]);
    await goOn(t);
    expect(t.cards().sort()).toEqual(["Which blue?", "Which red?"]);
  });

test("in a topic that is no planning thread, words settle only the found question of the agent they go to", () => {
  const { r, lake } = talk(), birds = r.agents.add("birds", lake.id, "idle", { subject: "the birds", began: "" });
  r.ask(lake.agent, { text: "The south shore too?", found: QUESTION });
  r.ask(birds, { text: "The owls too?", found: "Counted. The owls too?" });
  r.f.talk.say(lake.id, "yes, do");
  expect(r.f.queue().map(q => q.asked.text)).toEqual(["The owls too?"]);
});
