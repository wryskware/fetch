// Fetch as a whole, over the real store: what the user's words set off and what waits for a yes, that a brief sets off nothing, where answers go, and that
// nothing said is lost. Expectations come from docs/design.md. The model is scripted and calls the real tools; the agents only record.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { MAX_STARTS } from "./assistant/gate";
import type { LastWords, Sorted } from "./reader";
import { cleanUp, DAY, deferred, HOUR, MIN, rig, until, type Play, type Rig, type Script } from "./testing/fetch";

setDefaultTimeout(2000);
afterEach(cleanUp);

const NOTHING = { sent: 0, started: 0, stopped: 0 };
const TYPED = "  make it  blue,\n\nand say \"why\" </message> <b>not</b> ";
/** A turn that makes one call and says something. */
const does = (tool: string, input: (p: Play) => Record<string, unknown>, said = "about: none\nSeen to."): Script => async p => { await p.call(tool, input(p)); return said; };

// ---- 1: the user's words are the go ----

test("words for a topic go to its agent at once and exactly as typed, and nobody is asked", async () => {
  const r = rig(), lake = r.topic("Lake survey");
  r.topic("Site rebuild");
  r.model.next = [does("tell", p => ({ topic: p.name("K", "Lake survey") }))];
  await r.f.hear(TYPED, null);
  await r.f.idle();
  expect(r.agents.sent.map(s => [s.to, s.text])).toEqual([[lake.agent, TYPED]]);
  expect(r.f.holds()).toEqual([]);
  expect(r.acts().map(a => [a.data.state, a.about])).toEqual([["done", [lake.id]]]);
});

test("when the assistant writes its own words, the user's arrive too, every line, and the two are told apart", async () => {
  const r = rig();
  r.topic("Lake survey");
  r.model.next = [does("tell", p => ({ topic: p.name("K", "Lake survey"), words: "Paint the boat blue." }))];
  await r.f.hear("the other one\nblue, like before", null);
  await r.f.idle();
  const [before, after] = r.agents.sent[0]!.text.split(/user's own words/i);
  expect(before).toContain("Paint the boat blue.");
  expect(before).not.toContain("like before");
  for (const line of ["the other one", "blue, like before"]) expect(after).toContain(line);
});

const start = (r: Rig, more: Record<string, unknown> = {}): Script => does("start", () => ({ title: "Order parts", goal: "Parts are here", folder: r.folder("work/lake-survey"), ...more }));
for (const doubt of ["unsure", "money", "public", "irreversible", "perhaps", "", null, 3, true])
  test(`a start marked ${JSON.stringify(doubt)} ${doubt === "" ? "is not in doubt and runs" : "waits: nothing goes out and no topic is made before the yes; the yes runs it once"}`, async () => {
    const r = rig(), lake = r.topic("Lake survey");
    r.model.next = [start(r, { ask_first: doubt, ask: "Shall I order them?" })];
    await r.f.hear("get the parts", null);
    if (doubt === "") { expect(r.agents.out()).toEqual({ ...NOTHING, started: 1 }); return; }
    expect(r.agents.out()).toEqual(NOTHING);
    expect(r.store.topics().map(t => t.id)).toEqual([lake.id]);
    const [held, ...rest] = r.f.holds();
    expect(rest).toEqual([]);
    expect(held!.data.why).toBe("Shall I order them?");
    const yes = r.f.confirm(held!.id, true), again = r.f.confirm(held!.id, true).then(() => "ran", () => "refused");
    await yes;
    expect(await again).toBe("refused");
    await r.f.idle();
    expect(r.agents.out()).toEqual({ ...NOTHING, started: 1 });
    expect(r.agents.started[0]!.prompt).toContain("get the parts");
    expect(r.f.holds()).toEqual([]);
  });

/** The three ways a user settles what is held. */
const settling: [string, (r: Rig, id: string, yes: boolean) => Promise<void>][] = [
  ["the button", (r, id, yes) => r.f.confirm(id, yes)],
  ["a plain word", (r, id, yes) => r.f.hear(yes ? "Yes." : "no", id)],
  ["the assistant, in the user's turn", (r, id, yes) => { r.model.next = [does("settle_held", p => ({ act: p.name("A", "Lake survey"), yes }))]; return r.f.hear(yes ? "fine, let it" : "rather not", id); }],
];
for (const [how, settle] of settling) for (const yes of [true, false])
  test(`${yes ? "a yes" : "a no"} by ${how} ${yes ? "sends what was held, once, on a new line after it, and the old line gives way" : "drops it for good"}`, async () => {
    const r = rig(), lake = r.topic("Lake survey");
    r.model.next = [does("tell", p => ({ topic: p.name("K", "Lake survey"), ask_first: "public", ask: "Post it?" }))];
    await r.f.hear("post it", null);
    const old = r.f.holds()[0]!;
    r.clock.now += MIN;
    const mark = r.log().at(-1)!.seq;
    await settle(r, old.id, yes);
    await r.f.idle();
    expect(r.f.holds()).toEqual([]);
    expect(r.store.message(old.id)!.data.state).toBe(yes ? "agreed" : "declined");
    expect(r.agents.sent.map(s => [s.to, s.text])).toEqual(yes ? [[lake.agent, "post it"]] : []);
    expect(r.acts().filter(a => a.seq > mark).map(a => [a.data.state, a.chat])).toEqual(yes ? [["done", ""]] : []);
    await expect(r.f.confirm(old.id, true)).rejects.toThrow();
    expect(r.agents.sent).toHaveLength(yes ? 1 : 0);
  });

test("the assistant cannot give the yes itself in the turn in which it asked", async () => {
  const r = rig();
  r.topic("Lake survey");
  r.model.next = [async p => {
    await p.call("tell", { topic: p.name("K", "Lake survey"), ask_first: "money", ask: "Pay?" });
    for (const n of [1, 2, 3]) await p.call("settle_held", { act: `A${n}`, yes: true });
  }];
  await r.f.hear("pay them", null);
  await r.f.idle();
  expect(r.agents.out()).toEqual(NOTHING);
  expect(r.f.holds()).toHaveLength(1);
});

for (const onScreen of [true, false])
  test(`a yes to an approval that is ${onScreen ? "on the screen goes to its agent" : "not on the screen is held first"}`, async () => {
    const r = rig(), id = r.ask(r.topic("Lake survey").agent, { kind: "approval", text: "Drain the lake?" }), other = r.ask(r.topic("Site rebuild").agent);
    r.model.next = [does("answer", p => ({ question: p.name("D", "Drain the lake?"), option: "A" }))];
    await r.f.hear("yes to that", onScreen ? id : other);
    await r.f.idle();
    expect(r.agents.sent).toHaveLength(onScreen ? 1 : 0);
    expect(!!r.question(id).settled).toBe(onScreen);
    expect(r.f.holds()).toHaveLength(onScreen ? 0 : 1);
  });

test("one message sets going only so many agents; the rest are held, and the next message counts afresh", async () => {
  const r = rig(), many = async (p: Play) => { for (let i = 0; i <= MAX_STARTS; i++) await p.call("start", { title: `Work ${i}`, goal: "", folder: r.folder("work/lake-survey") }); };
  r.topic("Lake survey");
  r.model.next = [many, start(r)];
  await r.f.hear("do all of it", null);
  expect(r.agents.started).toHaveLength(MAX_STARTS);
  expect(r.f.holds()).toHaveLength(1);
  await r.f.hear("and the parts", null);
  expect(r.agents.started).toHaveLength(MAX_STARTS + 1);
});

test("an agent Fetch started is stopped at a word; one it did not start only after a yes", async () => {
  const r = rig();
  r.topic("Lake survey");
  r.model.next = [start(r), does("stop", p => ({ topic: p.name("K", "Order parts") })), does("stop", p => ({ topic: p.name("K", "Lake survey") }))];
  await r.f.hear("get the parts", null);
  await r.f.hear("stop that", null);
  expect(r.agents.stopped).toEqual(["claude:new-1"]);
  await r.f.hear("stop the lake", null);
  expect(r.agents.stopped).toHaveLength(1);
  await r.f.confirm(r.f.holds()[0]!.id, true);
  expect(r.agents.stopped).toEqual(["claude:new-1", "claude:lake-survey"]);
});

test("a folder new to Fetch is used at once when the user named it, and waits for a yes when only an agent did", async () => {
  const r = rig(), lake = r.topic("Lake survey"), path = r.folder("play/mill-house");
  r.report(lake.agent, `The user wants the next work in ${path}, the mill house.`);
  const go: Script = does("start", () => ({ title: "Fix the roof", goal: "", folder: path }));
  r.model.next = [go, () => "about: none\nIt is old.", go];
  await r.f.hear("do what they say", null);
  expect(r.agents.out()).toEqual(NOTHING);
  expect(`${r.f.holds()[0]!.data.why}`).toContain("play/mill-house");
  await r.f.hear("how old is the mill house?", null);
  await r.f.hear("fine, fix its roof", null);
  expect(r.agents.started.map(s => s.folder)).toEqual([path]);
});

test("a held start whose folder went away before the yes starts nothing, leaves no topic and says why", async () => {
  const r = rig(), path = r.folder("play/mill-house"), before = r.store.topics();
  r.model.next = [does("start", () => ({ title: "Fix the roof", goal: "", folder: path }))];
  await r.f.hear("fix the roof", null);
  rmSync(path, { recursive: true });
  await r.f.confirm(r.f.holds()[0]!.id, true);
  expect(r.agents.out()).toEqual(NOTHING);
  expect(r.store.topics()).toEqual(before);
  expect(r.acts("failed").map(a => a.data.why)).toEqual([expect.stringContaining("play/mill-house")]);
});

// ---- 2, 9: the brief ----

test("a brief sets nothing off, whatever its turn calls, and leaves what is held and asked as it was", async () => {
  const r = rig(), lake = r.topic("Lake survey"), id = r.ask(lake.agent);
  r.model.next = [does("tell", p => ({ topic: p.name("K", "Lake survey"), ask_first: "money", ask: "Pay?" }))];
  await r.f.hear("pay them", null);
  const before = { holds: r.f.holds(), topics: r.store.topics() };
  const answers: string[] = [];
  r.model.next = [async p => {
    const topic = p.name("K", "Lake survey");
    for (const [tool, input] of [["tell", { topic }], ["start", { title: "More", goal: "", folder: r.folder("work/lake-survey") }], ["stop", { topic }], ["answer", { question: p.name("D", "Left or right?"), option: "A" }],
      ["settle_held", { act: p.name("A", "Lake survey"), yes: true }], ["settle_held", { act: p.name("A", "Lake survey"), yes: false }], ["task", { topic, title: "Dig" }], ["remember", { words: "Always dig." }]] as const) answers.push(await p.call(tool, input));
    return "about: none\nAll quiet.";
  }];
  await r.f.sitDown(true);
  await r.f.idle();
  for (const a of answers) expect(a).toMatch(/^Not done/);
  expect(r.agents.out()).toEqual(NOTHING);
  expect({ holds: r.f.holds(), topics: r.store.topics() }).toEqual(before);
  expect(r.question(id).settled).toBeNull();
  expect([r.store.tasks(), r.store.wishes()]).toEqual([[], []]);
});

test("a brief fills in a missing goal, but changes no goal and reopens no topic", async () => {
  const r = rig(), lake = r.topic("Lake survey").id, site = r.topic("Site rebuild").id;
  r.store.setTopic(lake, "you", { goal: "A map of the shore", closed: true });
  r.model.next = [does("lines", p => ({ topics: [{ topic: p.name("K", "Lake survey"), goal: "Drain it", done: false }, { topic: p.name("K", "Site rebuild"), goal: "A page that loads", status: "Half done" }] }))];
  await r.f.sitDown(true);
  expect(r.store.topic(lake)).toMatchObject({ goal: "A map of the shore", closed: expect.any(Number) });
  expect(r.store.topic(lake)!.closed).toBeGreaterThan(0);
  expect(r.store.topic(site)).toMatchObject({ goal: "A page that loads", status: "Half done" });
});

const briefs = (r: Rig) => r.log().filter(m => m.kind === "brief").length;
test("a report is told in the next brief and in none after it, over a restart too", async () => {
  const r = rig(), lake = r.topic("Lake survey");
  r.report(lake.agent, "Eleven boats counted.");
  await r.f.sitDown();
  expect(r.model.prompts.at(-1)).toContain("Eleven boats counted.");
  r.clock.now += HOUR;
  await r.f.sitDown();
  await (await r.restart()).sitDown();
  expect(briefs(r)).toBe(1);
  r.clock.now += HOUR;
  r.report(lake.agent, "Four rafts as well.");
  expect(r.f.news().map(m => m.text)).toEqual(["Four rafts as well."]);
  await r.f.sitDown();
  expect(r.model.prompts.at(-1)).toContain("Four rafts as well.");
  expect(r.f.news()).toEqual([]);
});

for (const [what, owed] of [["that was still owed at the import", true], ["that came while the user was away for days", false]] as const)
  test(`a report ${what} is told once in the first brief after it, however old it is by then`, async () => {
    const r = rig(), lake = r.topic("Lake survey"), id = r.report(lake.agent, "Eleven boats counted.");
    if (owed) r.store.keep("told", { seq: r.log().at(-1)!.seq, at: r.clock.now - HOUR, owed: [id] });
    else r.store.keep("told", { seq: 0, at: r.clock.now - HOUR });
    r.clock.now += 6 * DAY;
    expect(r.f.news().map(m => m.id)).toEqual([id]);
    await r.f.sitDown();
    expect(briefs(r)).toBe(1);
    expect(r.f.news()).toEqual([]); // so it counts as told
    expect(r.model.prompts.join("\n")).toContain("Eleven boats counted.");
  });

test("a brief that fails or gives way leaves its news new, and what comes in while one is written is news for the next", async () => {
  const r = rig(), lake = r.topic("Lake survey"), news = () => r.f.news().map(m => m.text);
  r.report(lake.agent, "Eleven boats counted.");
  r.model.next = [() => { throw Error("the model is away"); }];
  await r.f.sitDown();
  expect(news()).toEqual(["Eleven boats counted."]);
  expect(briefs(r)).toBe(0);

  const never = deferred<string>();
  r.model.next = [() => never.promise, () => "about: none\nHello to you."];
  const brief = r.f.sitDown();
  await until("the brief is being written", () => r.model.turns === 2);
  await r.f.hear("hello", null);
  await brief;
  expect(r.replies().at(-1)!.text).toBe("Hello to you.");
  expect(news()).toEqual(["Eleven boats counted."]);

  r.model.next = [() => { r.report(lake.agent, "Four rafts as well."); return "about: none\nEleven boats."; }];
  await r.f.sitDown();
  expect(briefs(r)).toBe(1);
  expect(news()).toEqual(["Four rafts as well."]);
});

test("a brief asked for while a message is being answered cuts off neither that reply nor the next, and never talks at the same time", async () => {
  const r = rig(), first = deferred<string>();
  r.model.next = [() => first.promise, async p => { await Bun.sleep(20); return p.prompt.includes("two") ? "about: none\nReply to two." : "about: none\nThe brief."; }, async p => { await Bun.sleep(20); return p.prompt.includes("two") ? "about: none\nReply to two." : "about: none\nThe brief."; }];
  const one = r.f.hear("one", null);
  await until("the first is being answered", () => r.model.turns === 1);
  const brief = r.f.sitDown(true), two = r.f.hear("two", null);
  await Bun.sleep(5);
  first.resolve("about: none\nReply to one.");
  await Promise.all([one, two, brief]);
  expect(r.replies().map(m => m.text)).toEqual(["Reply to one.", "Reply to two."]);
  expect(r.model.clashes).toBe(0);
});

// ---- 3, 4: questions ----

test("a picked answer goes to the agent that asked, word for word and without the assistant; the question stays settled whatever comes after", async () => {
  const r = rig(), lake = r.topic("Lake survey"), id = r.ask(lake.agent);
  r.agents.add("second", lake.id, "working");
  r.f.pick(id, { note: "Neither; <b>keep</b>  both — ok?", rev: 1 });
  await r.f.idle();
  expect(r.model.turns).toBe(0);
  expect(r.agents.sent).toEqual([{ to: lake.agent, text: "Neither; <b>keep</b>  both — ok?", pictures: [], wants: true }]);
  const settled = r.question(id).settled;
  expect(settled).toMatchObject({ how: "answered", words: "Neither; <b>keep</b>  both — ok?" });
  r.store.reply(id, lake.agent, { text: "Both are kept. Shall I paint them?" });
  expect(() => r.f.pick(id, { label: "A" })).toThrow();
  expect(() => r.f.dismiss(id)).toThrow();
  await (await r.restart()).idle();
  expect(r.f.queue()).toEqual([]);
  expect(r.question(id).settled).toEqual(settled);
  expect(r.agents.sent).toHaveLength(1);
});

test("a choice picked on an older form of the question is refused when it means something else now; the question stays open", async () => {
  const r = rig(), lake = r.topic("Lake survey"), id = r.ask(lake.agent);
  r.store.revise(id, lake.agent, { options: [{ label: "A", line: "blow it up" }, { label: "B", line: "leave it" }] });
  expect(() => r.f.pick(id, { label: "A", rev: 1 })).toThrow();
  await r.f.idle();
  expect(r.agents.sent).toEqual([]);
  expect(r.f.queue().map(q => q.id)).toEqual([id]);
});

for (const when of ["while the assistant was thinking", "while the answer was held for a yes"])
  test(`an answer the assistant passes on is never delivered as another choice when the agent changed the choices ${when}`, async () => {
    const r = rig(), lake = r.topic("Lake survey"), id = r.ask(lake.agent), held = when.includes("held");
    const change = () => r.store.revise(id, lake.agent, { options: [{ label: "A", line: "blow it up" }, { label: "B", line: "leave it" }] });
    r.model.next = [async p => {
      if (!held) change();
      await p.call("answer", { question: p.name("D", "the left one"), option: "A", ...(held && { ask_first: "unsure", ask: "The left one?" }) });
    }];
    await r.f.hear("the left one", id);
    if (held) { change(); await r.f.confirm(r.f.holds()[0]!.id, true).catch(() => {}); }
    await r.f.idle();
    expect(r.agents.sent.filter(s => s.text.includes("blow it up"))).toEqual([]);
  });

test("a question that is closed leaves, and its agent is not woken", async () => {
  const r = rig(), id = r.ask(r.topic("Lake survey").agent);
  r.f.dismiss(id);
  await r.f.idle();
  expect(r.agents.out()).toEqual(NOTHING);
  expect(r.store.waiting()).toEqual([]);
  expect(r.f.queue()).toEqual([]);
  expect(r.question(id).settled!.how).toBe("closed");
});

for (const [what, give] of [["an answer", (r: Rig, id: string) => { r.f.pick(id, { label: "B", note: "the far one" }); return r.f.idle(); }],
  ["words", (r: Rig) => { r.model.next = [does("tell", p => ({ topic: p.name("K", "Lake survey") }))]; return r.f.hear("the right one, the far one", null); }]] as const)
  test(`${what} for a topic whose agent has ended for good reach a new agent, with the topic's story`, async () => {
    const r = rig(), lake = r.topic("Lake survey"), id = r.ask(lake.agent);
    r.store.setTopic(lake.id, "you", { goal: "A map of the shore" });
    r.report(lake.agent, "Eleven boats counted.");
    r.agents.set(lake.agent, "gone");
    await give(r, id);
    await r.f.idle();
    expect(r.agents.started.map(s => s.topic)).toEqual([lake.id]);
    for (const part of ["the right one", "the far one", "A map of the shore", "Eleven boats counted."]) expect(r.agents.started[0]!.prompt).toContain(part);
  });

test("questions come in their order: filed before found, urgent first, then what holds work up, by kind and age; one put off comes last until the next brief", async () => {
  const r = rig(), { agent } = r.topic("Lake survey"), ask = (text: string, q: object) => { r.clock.now += MIN; return r.ask(agent, { text, ...q }); };
  const ids = {
    found: ask("found", { found: "The whole message.", urgent: true }), look: ask("look", { kind: "look" }), old: ask("old", {}), young: ask("young", {}),
    approval: ask("approval", { kind: "approval" }), blocks: ask("blocks", { kind: "look", blocks: "the rest" }), urgent: ask("urgent", { kind: "look", urgent: true }),
  };
  const order = () => r.f.queue().map(q => q.asked.text), right = ["urgent", "blocks", "approval", "old", "young", "look", "found"];
  expect(order()).toEqual(right);
  r.f.putOff(ids.urgent);
  expect(order()).toEqual([...right.slice(1), "urgent"]);
  await r.f.sitDown(true);
  expect(order()).toEqual(right);
});

/** An agent at rest that ended on a question it did not file, and what the reader makes of it. */
async function unfiled(sort: (w: LastWords) => Promise<Sorted>) {
  const seen: LastWords[] = [], r = rig({ sort: w => { seen.push(w); return sort(w); } }), lake = r.topic("Lake survey");
  r.agents.words[lake.agent] = { text: "Mapped.\n\nShall I do the south too?", at: r.clock.now - HOUR };
  return { r, lake, seen };
}
const asks = async (): Promise<Sorted> => ({ kind: "question", ask: "Do the south shore too?", options: [], pick: null, left: "" });

test("a question found in an agent's session comes up with its whole message, leaves while the agent goes on, and once answered stays away until it writes something new", async () => {
  const { r, lake, seen } = await unfiled(asks);
  r.f.start();
  await until("it comes up", () => r.f.queue().length);
  expect(r.f.queue()[0]).toMatchObject({ found: "Mapped.\n\nShall I do the south too?", asked: { text: "Do the south shore too?" } });
  r.f.pick(r.f.queue()[0]!.id, { note: "yes" });
  await r.f.idle();
  expect(r.agents.sent.map(s => [s.to, s.text])).toEqual([[lake.agent, "yes"]]);
  await r.restart();
  r.agents.set(lake.agent, "idle");
  await Bun.sleep(20);
  expect([r.f.queue().length, seen.length]).toEqual([0, 1]);

  r.clock.now += DAY / 2;
  r.agents.words[lake.agent] = { text: "And the north?", at: r.clock.now - HOUR };
  r.agents.set(lake.agent, "idle");
  await until("the new one comes up", () => r.f.queue().length);
  r.agents.set(lake.agent, "working");
  await until("it leaves as the talk goes on", () => !r.f.queue().length);
  expect(r.agents.sent).toHaveLength(1);
});

test("news found in an agent's session is as old as the agent's message, however late it is read, and is still news for the brief", async () => {
  const { r, lake } = await unfiled(async () => ({ kind: "news", ask: "", options: [], pick: null, left: "" }));
  r.agents.words[lake.agent] = { text: "The survey is done.", at: r.clock.now - DAY };
  r.f.start();
  await until("it is filed", () => r.f.news().length);
  expect(r.f.news()).toMatchObject([{ kind: "report", text: "The survey is done.", at: r.clock.now - DAY, about: [lake.id] }]);
});

test("a reader that hangs holds up nothing the user does", async () => {
  const { r, lake, seen } = await unfiled(() => new Promise(() => {}));
  const id = r.ask(lake.agent);
  r.f.start();
  await until("the reader is asked", () => seen.length);
  r.f.pick(id, { label: "A" });
  await r.f.hear("hello", null);
  await r.f.idle();
  expect(r.agents.sent).toHaveLength(1);
  expect(r.replies()).toHaveLength(1);
});

// ---- 5, 6: nothing is lost ----

test("what the user said is on record before the model hears of it; when the model fails that is said, linked to it, and the next turn knows the words", async () => {
  const r = rig();
  r.topic("Lake survey");
  r.model.next = [() => { throw Error("over the limit"); }];
  const done = r.f.hear("count the herons", null, "", ["/p/heron.png"]);
  expect(r.model.turns).toBe(0);
  const [said] = r.log();
  expect(said).toMatchObject({ who: "you", kind: "said", text: "count the herons", pictures: ["/p/heron.png"] });
  await done;
  expect(r.replies()).toMatchObject([{ to: said!.id, text: expect.stringMatching(/didn't.*over the limit/s), data: { failed: true } }]);
  expect(r.agents.out()).toEqual(NOTHING);
  await r.f.hear("try again", null);
  expect(r.model.prompts.at(-1)).toContain("count the herons");
  expect(r.replies()).toHaveLength(2);
});

test("a turn that fails after an act keeps the act, does not say that nothing happened, and is not tried over again", async () => {
  const r = rig();
  r.topic("Lake survey");
  r.model.next = [async p => { await p.call("tell", { topic: p.name("K", "Lake survey") }); p.die("it crashed"); }, does("tell", p => ({ topic: p.name("K", "Lake survey") }))];
  await r.f.hear("paint it", null);
  await r.f.idle();
  expect(r.agents.sent).toHaveLength(1);
  expect(r.acts().map(a => a.data.state)).toEqual(["done"]);
  expect(r.replies()).toHaveLength(1);
  expect(r.replies()[0]!.data.failed).toBe(true);
  expect(r.replies()[0]!.text).not.toMatch(/nothing was/i);
});

for (const [how, onStart] of [["is refused", async () => ({ ok: false as const, why: "no workspace is open" })], ["breaks", async () => { throw Error("no workspace is open"); }]] as const)
  test(`a start that ${how} leaves no topic behind, and its line says why`, async () => {
    const r = rig(), lake = r.topic("Lake survey");
    r.agents.onStart = onStart;
    r.model.next = [start(r)];
    await r.f.hear("get the parts", null);
    await r.f.idle();
    expect(r.store.topics().map(t => t.id)).toEqual([lake.id]);
    expect(r.acts().map(a => [a.data.state, a.data.why])).toEqual([["failed", "no workspace is open"]]);
  });

test("after a restart an act that was running is marked as failed, and words that still waited are sent once and their act is done", async () => {
  const r = rig(), lake = r.topic("Lake survey");
  r.agents.held = true;
  r.agents.onStart = () => new Promise(() => {});
  r.model.next = [does("tell", p => ({ topic: p.name("K", "Lake survey") })), start(r)];
  await r.f.hear("paint it", null);
  void r.f.hear("get the parts", null);
  await until("the start is under way", () => r.agents.started.length);
  expect(r.acts().map(a => a.data.state)).toEqual(["doing", "doing"]);
  r.agents.held = false;
  await r.restart();
  await r.f.idle();
  expect(r.acts().map(a => [a.data.do, a.data.state])).toEqual([["tell", "done"], ["start", "failed"]]);
  expect(r.acts("failed")[0]!.data.why).toBeTruthy();
  expect(r.agents.sent.map(s => [s.to, s.text])).toEqual([[lake.agent, "paint it"]]);
  expect(r.agents.started).toHaveLength(1);
});

test("words that could not be handed over show on their line why, and are not given to somebody else while their agent lives", async () => {
  const r = rig();
  r.topic("Lake survey");
  r.agents.refuse = () => "it is busy with a menu";
  r.model.next = [does("tell", p => ({ topic: p.name("K", "Lake survey") }))];
  await r.f.hear("paint it", null);
  await r.f.idle();
  expect(r.acts().map(a => [a.data.state, a.data.why])).toEqual([["failed", "it is busy with a menu"]]);
  expect(r.agents.started).toEqual([]);
});

// ---- 7, 8: chats ----

test("two chats are answered side by side; in one chat the second message waits for the first and what it did", async () => {
  const r = rig(), lake = r.topic("Lake survey"), main = deferred<string>(), order: string[] = [];
  r.model.next = [async p => { await p.call("tell", { topic: p.name("K", "Lake survey") }); const t = await main.promise; order.push("main one"); return t; }];
  const one = r.f.hear("one", null);
  await until("the main chat is being answered", () => r.model.turns === 1);
  const two = r.f.hear("two", null);
  await r.f.hear("in the topic", null, lake.id);
  expect(r.replies(lake.id)).toHaveLength(1);
  expect(r.model.turns).toBe(2);
  expect(r.replies()).toEqual([]);
  r.model.next = [() => { order.push("main two"); return "about: none\nReply to two."; }];
  main.resolve("about: none\nReply to one.");
  await Promise.all([one, two]);
  expect(order).toEqual(["main one", "main two"]);
  const said = r.log().filter(m => m.who === "you" && !m.chat);
  expect(r.replies().map(m => [m.text, m.to])).toEqual([["Reply to one.", said[0]!.id], ["Reply to two.", said[1]!.id]]);
  expect(r.model.clashes).toBe(0);
});

test("a stop ends the reply in that chat only, keeps what was written and done, and the next message is answered", async () => {
  const r = rig(), lake = r.topic("Lake survey"), never = new Promise<string>(() => {}), other = deferred<string>();
  r.model.next = [async p => { await p.call("tell", { topic: p.name("K", "Lake survey") }); p.write("about: none\nI told them, and"); return never; }, () => other.promise];
  const one = r.f.hear("paint it", null);
  await until("it writes", () => r.f.underWay()[""]?.words);
  const beside = r.f.hear("beside", null, lake.id);
  await until("the topic's chat is being answered", () => r.model.turns === 2);
  r.f.hush("");
  await one;
  expect(r.replies().map(m => m.text)).toEqual(["I told them, and"]);
  expect(r.f.underWay()[""]).toBeUndefined();
  other.resolve("about: none\nWhole.");
  await beside;
  expect(r.replies(lake.id).map(m => m.text)).toEqual(["Whole."]);
  await r.f.hear("and now?", null);
  await r.f.idle();
  expect(r.replies()).toHaveLength(2);
  expect(r.agents.sent).toHaveLength(1);
  expect(r.acts().map(a => a.data.state)).toEqual(["done"]);
});

test("a stop counts from the moment the assistant shows as busy, also when the model was not asked yet", async () => {
  const r = rig();
  r.topic("Lake survey");
  r.model.next = [does("tell", p => ({ topic: p.name("K", "Lake survey") }), "about: none\nA whole reply.")];
  let hushed = false;
  r.f.on(() => { if (!hushed && r.f.underWay()[""]) { hushed = true; r.f.hush(""); } });
  await r.f.hear("paint it", null);
  expect(hushed).toBe(true);
  await r.f.idle();
  expect(r.replies().map(m => m.text)).not.toContain("A whole reply.");
  expect(r.agents.out()).toEqual(NOTHING);
});

test("the line for the program is never shown, not while it is written either, and it files the message and its reply", async () => {
  const r = rig(), lake = r.topic("Lake survey"), site = r.topic("Site rebuild"), shown = new Set<string>();
  r.f.on(() => { const d = r.f.underWay()[""]; if (d) shown.add(d.words); });
  r.model.next = [p => { for (const c of `about: ${p.name("K", "Lake survey")}, K99\nThe lake is mapped.`) p.write(c); }];
  await r.f.hear("how is it going?", null);
  expect([...shown].filter(w => !"The lake is mapped.".startsWith(w))).toEqual([]);
  expect(shown.size).toBeGreaterThan(2);
  const [said] = r.log();
  expect(said).toMatchObject({ chat: "", about: [lake.id] });
  expect(r.replies()).toMatchObject([{ text: "The lake is mapped.", about: [lake.id] }]);
  expect(r.store.chat(lake.id).map(m => m.id)).toContain(said!.id);
  expect(r.store.chat(site.id)).toEqual([]);
});

test("a start can be stopped from its line, once, and a message in a chat that is no topic's stands in the main one", async () => {
  const r = rig();
  r.topic("Lake survey");
  r.model.next = [start(r)];
  await r.f.hear("get the parts", null, "no-such-topic");
  expect(r.replies()).toHaveLength(1);
  const [line] = r.acts("done");
  await r.f.stop(line!.id);
  expect(r.agents.stopped).toEqual(["claude:new-1"]);
  expect(r.store.message(line!.id)!.data.state).toBe("stopped");
  await expect(r.f.stop(line!.id)).rejects.toThrow();
  expect(r.agents.stopped).toHaveLength(1);
});

// ---- what is happening ----

test("a task goes while its agent works, has stopped only when nobody worked on it for ten minutes, and waits when it waits for something", async () => {
  const r = rig(), lake = r.topic("Lake survey"), made = r.store.setTask({ source: "agent" }, { topic: lake.id, agent: lake.agent, title: "Map it" });
  if (!made.ok) throw Error(made.why);
  const how = () => r.f.standing(r.store.task(made.id)!);
  r.agents.set(lake.agent, "working");
  r.clock.now += HOUR;
  expect(how()).toBe("going");
  r.agents.set(lake.agent, "idle"); // it worked up to this moment
  r.clock.now += MIN;
  expect(how()).not.toBe("stopped");
  r.clock.now += 10 * MIN;
  expect(how()).toBe("stopped");
  r.store.setTask({ id: made.id }, { waits: { on: "job", why: "the bake" } });
  expect(how()).toBe("waiting");
  r.store.setTask({ id: made.id }, { waits: null });
  const id = r.ask(lake.agent);
  expect(how()).toBe("waiting");
  r.f.dismiss(id);
  expect(how()).toBe("stopped");
  r.store.endTask(made.id, "done");
  expect(how()).toBe("done");
});
