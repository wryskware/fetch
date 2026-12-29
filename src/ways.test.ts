// The ways into a planning thread and back out of it: talking a card over, planning what was said, the assistant's offer, parked ideas that come back, and the card of a
// planner's own question. The store, the agents' tools, Fetch and the page's server are real; the agents, the assistant's model and the clock are not. Expectations come
// from docs/planning.md, "The plan", "What reaches the user, and where" and "Beginning one", and from what was asked for, not from the code.
import { join } from "node:path";
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { Desk } from "./desk/desk";
import { Page } from "./page";
import { go, nameOf, pieces, points, write, type Line, type Written } from "./plan";
import type { LastWords, Sorted } from "./reader";
import { OWN, type Id, type Message, type Point } from "./store/types";
import { cleanUp, DAY, HOUR, MIN, rig, until, type RigOptions, type Script } from "./testing/fetch";
import { cleanUp as pageCleanUp, rig as pageRig, settle } from "./testing/page-rig";

setDefaultTimeout(5000);
afterEach(async () => { await cleanUp(); await pageCleanUp(); });
const WEEK = 7 * DAY;
const good = <T extends { ok: boolean }>(r: T) => { if (!r.ok) throw Error(JSON.stringify(r)); return r as Extract<T, { ok: true }>; };
const P = (text: string, more: Line = {}): Line => ({ text, done: `${text} can be seen`, ...more });
/** Long enough that Fetch had time for whatever it would do about a change. */
const calm = async () => { for (let i = 0; i < 6; i++) await Bun.sleep(2); };
const DEPTH = { kind: "direction" as const, text: "How deep should it be?", options: [{ label: "A", line: "two metres" }, { label: "B", line: "ten metres" }] };

/** Fetch at work, with a project. */
function world(o: RigOptions = {}) {
  const r = rig(o), folder = r.folder("work/lake"), project = r.store.project("Lake", folder).id, desk = new Desk(r.store, join(r.home, "..", "fetch")), page = new Page(r.f);
  r.f.start();
  const w = {
    r, project, folder, page,
    tick(ms = 1000) { r.clock.now += ms; },
    /** A topic of the project with an agent at rest. */
    topic(title: string, more: { project?: Id } = {}) { const id = r.store.makeTopic({ title, titledBy: "you", folder, project, ...more }).id; return { id, agent: r.agents.add(`on ${title}`, id) }; },
    ask(agent: Id, more: Parameters<typeof r.ask>[1] = {}) { w.tick(); return r.ask(agent, { ...DEPTH, ...more }); },
    /** Something is said in a chat, "" for the main one. */
    said(text: string, chat: Id = "", more: { who?: Message["who"]; about?: Id[] } = {}) { w.tick(); return r.store.say({ who: more.who ?? "you", kind: "said", chat, text, about: more.about ?? (chat ? [chat] : []) }); },
    on(o: Parameters<typeof r.f.planning.on>[0]) { w.tick(); return r.f.planning.on(o); },
    call(name: string, input: Record<string, unknown>, who: Id) { w.tick(); return desk.run(name, input, r.store.agent(who)!); },
    /** What planners of a thread were begun with, and what they were sent since. */
    begun: (plan: Id) => r.agents.started.filter(s => s.topic === plan).map(s => s.prompt),
    sent: (who: Id) => r.agents.sent.filter(s => s.to === who).map(s => s.text),
    planner: (plan: Id) => r.agents.live.find(l => l.topic === plan)!.id,
    async started(plan: Id) { await until("its planner is there", () => r.agents.live.some(l => l.topic === plan)); await calm(); return w.planner(plan); },
    plans: () => r.store.topics().filter(t => t.kind === "plan").map(t => t.id),
    shown: (card: Id) => page.question(r.question(card)) as { plan?: Id; parked?: { id: Id; text: string; why: string }[] },
    /** What a refusal has to leave as it was. */
    all: () => JSON.stringify([r.store.topics(), r.log(), r.store.open(), r.agents.started, r.agents.sent]),
    /** The user's words in a thread, and what its planner hears beside them. */
    async told(plan: Id, words: string) { const me = w.planner(plan), n = r.store.deliveriesTo(me).length; w.tick(); r.f.talk.say(plan, words); await until("the words are on their way", () => r.store.deliveriesTo(me).length > n); return r.store.deliveriesTo(me).at(-1)!.aside; },
    /** A thread that is there already, with a planner at rest unless told otherwise. */
    thread(plan: Written, planner = true) {
      const id = r.f.planning.open(project), me = planner ? r.agents.add(`planner ${id}`, id) : "";
      w.tick();
      good(write(r.store, id, { title: "The lake", ...plan }));
      w.tick();
      const of = (name: string): Point => points(r.store, id, true).find(p => nameOf(p) === name)!;
      return { id, me, of, on: (name: string) => r.store.agentsOn(of(name).topic)[0]!.id,
        async handOff(name: string) { w.tick(); good(go(r.store, id, [of(name).id])); await until("it began", () => r.store.message(of(name).line)?.data.state === "done"); await calm(); },
        finish(name: string) { good(w.call("tell_agent", { finished: true, words: `${name} is there.` }, r.store.agentsOn(of(name).topic)[0]!.id)); good(w.call("oversee", { piece: name, how: "checked", words: "I looked." }, me)); },
        parked: () => points(r.store, id).filter(p => p.list === "parked").map(p => p.text) };
    },
    /** Time goes by, and Fetch looks whether parked ideas are due. */
    async later(ms: number) { r.clock.now += ms; r.f.planning.sweep(); await calm(); },
    /** The cards with parked ideas that ask now, and the ideas on each. */
    ideas: () => r.f.asking().filter(q => q.agent === OWN).map(q => w.shown(q.id).parked!.map(p => p.text)),
    card: () => r.store.open().find(q => q.agent === OWN)!.id,
  };
  return w;
}
type World = ReturnType<typeof world>;

// ---- a thread begun from a card ----

test("talking over a question opens a thread whose planner begins with all of it, and the question stays open and unanswered", async () => {
  const w = world(), { r } = w, dam = w.topic("The dam"), card = w.ask(dam.agent), plan = w.on({ card });
  expect(r.store.topic(plan)).toMatchObject({ kind: "plan", project: w.project, closed: 0, from: dam.id });
  await w.started(plan);
  expect(w.begun(plan)).toHaveLength(1);
  for (const fact of ["How deep should it be?", "two metres", "ten metres", "The dam", dam.id, card]) expect(w.begun(plan)[0]).toContain(fact);
  expect([r.question(card).settled, r.f.asking().map(q => q.id), w.shown(card).plan, r.store.deliveriesTo(dam.agent)]).toEqual([null, [card], plan, []]);
});

test("the same card leads to the same thread with one planner, until that thread is archived", async () => {
  const w = world(), { r } = w, dam = w.topic("The dam"), card = w.ask(dam.agent), report = r.report(dam.agent, "The dam leaks."), first = w.on({ card });
  // Clicked twice, and again once the planner is there.
  expect(w.on({ card })).toBe(first);
  await w.started(first);
  expect(w.on({ card })).toBe(first);
  const about = w.on({ card: report });
  await w.started(about);
  expect([w.on({ card: report }), about === first]).toEqual([about, false]);
  await calm();
  expect([w.begun(first).length, w.begun(about).length, w.sent(w.planner(first))]).toEqual([1, 1, []]);
  r.agents.set(w.planner(first), "idle");
  expect(await r.f.tidy.archive(first)).toBe("");
  const next = w.on({ card });
  await w.started(next);
  expect([next === first, r.store.topic(first)!.closed > 0, w.begun(next).length, w.shown(card).plan]).toEqual([false, true, 1, next]);
});

test("a card of a piece is talked over in the thread the piece came from, and its planner is told of it", async () => {
  const w = world(), { r } = w, t = w.thread({ piece: [P("Dig the bed")] });
  await t.handOff("P1");
  const card = w.ask(t.on("P1"));
  expect(w.on({ card })).toBe(t.id);
  await until("the planner is told", () => w.sent(t.me).some(x => x.includes(card)));
  const words = w.sent(t.me).find(x => x.includes(card))!;
  for (const fact of ["How deep should it be?", "two metres", "ten metres"]) expect(words).toContain(fact);
  expect([w.plans(), w.begun(t.id), w.shown(card).plan, r.question(card).settled]).toEqual([[t.id], [], t.id, null]);
});

for (const [what, planner] of [["never had a planner", false], ["has one whose session can't be had any more", true]] as const) test(`a card of a piece whose thread ${what} starts one with that card`, async () => {
  const w = world(), { r } = w, t = w.thread({ piece: [P("Dig the bed")] }, planner);
  await t.handOff("P1");
  if (planner) r.agents.set(t.me, "gone");
  const card = w.ask(t.on("P1"));
  expect(w.on({ card })).toBe(t.id);
  await calm();
  expect(w.begun(t.id)).toEqual([expect.stringContaining("How deep should it be?")]);
  expect(w.begun(t.id)[0]).toContain(card);
});

test("a planner that can't start is said in the thread, and the user's next words start one that knows what the thread is about", async () => {
  const w = world(), { r } = w, dam = w.topic("The dam"), card = w.ask(dam.agent);
  r.agents.onStart = async () => ({ ok: false, why: "the disk is full" });
  const plan = w.on({ card });
  await until("the thread says so", () => r.acts("failed").length);
  await calm();
  expect(r.acts("failed")).toMatchObject([{ chat: plan, data: { why: expect.stringContaining("the disk is full") } }]);
  expect(w.begun(plan)).toHaveLength(1);
  r.agents.onStart = async () => ({ ok: true, note: "" });
  w.tick();
  r.f.talk.say(plan, "Two metres would do");
  await w.started(plan);
  expect(w.begun(plan)).toHaveLength(2);
  for (const fact of ["Two metres would do", "How deep should it be?", card]) expect(w.begun(plan)[1]).toContain(fact);
});

test("a settled question, one of Fetch's own and what isn't there are refused, and leave nothing behind", async () => {
  const w = world(), { r } = w, dam = w.topic("The dam"), t = w.thread({ parked: [{ text: "A boat house" }] }), answered = w.ask(dam.agent), closed = w.ask(dam.agent);
  good(r.store.answer(answered, { option: "A" }));
  r.f.dismiss(closed);
  await w.later(WEEK + HOUR);
  const own = w.card(), before = w.all();
  for (const o of [{ card: answered }, { card: closed }, { card: own }, { card: "nothing" }, { said: "nothing" }, { topic: "nothing" }]) expect(() => r.f.planning.on(o), JSON.stringify(o)).toThrow(/\w/);
  await calm();
  expect([w.all(), w.plans()]).toEqual([before, [t.id]]);
});

// ---- from something said, and from a topic ----

test("a thread from a line of a topic's chat has those words and what was said before them there, and nothing that came after or elsewhere", async () => {
  const w = world(), { r } = w, dam = w.topic("The dam"), sky = w.topic("The sky", { project: r.store.project("Sky", r.folder("work/sky")).id });
  w.said("Is the clay any good?", dam.id);
  w.said("Blue would be nice", sky.id);
  w.said("It holds, but it is dear.", dam.id, { who: "fetch" });
  const m = w.said("Maybe we should think about concrete", dam.id);
  w.said("Never mind the fence", dam.id);
  const plan = w.on({ said: m.id });
  await w.started(plan);
  expect(r.store.topic(plan)).toMatchObject({ kind: "plan", project: w.project, from: dam.id });
  const [prompt] = w.begun(plan) as [string];
  const at = ["Is the clay any good?", "It holds, but it is dear.", "Maybe we should think about concrete"].map(x => prompt.indexOf(x));
  expect(at.every((n, i) => n > (at[i - 1] ?? 0))).toBe(true);
  for (const not of ["Never mind the fence", "Blue would be nice"]) expect(prompt).not.toContain(not);
  expect(w.on({ said: m.id })).toBe(plan);
  await calm();
  expect(w.begun(plan)).toHaveLength(1);
  // Nobody there hears of it.
  expect([r.store.deliveriesTo(dam.agent), r.model.turns]).toEqual([[], 0]);
});

test("words far up in a long chat bring along what was said before them just the same", async () => {
  const w = world(), before = w.said("The clay is dear."), m = w.said("Maybe we should think about concrete");
  for (let i = 0; i < 250; i++) w.said(`Later line ${i}`);
  const plan = w.on({ said: m.id, project: w.project });
  await w.started(plan);
  expect(["Maybe we should think about concrete", "Later line", before.text].map(x => w.begun(plan)[0]!.includes(x))).toEqual([true, false, true]);
});

test("words that belong to no project are refused with a wish for one, and with one they open there", async () => {
  const w = world(), { r } = w, m = w.said("I have been thinking about boats"), before = w.all();
  expect(() => r.f.planning.on({ said: m.id })).toThrow(/project/i);
  await calm();
  expect(w.all()).toBe(before);
  const plan = w.on({ said: m.id, project: w.project });
  await w.started(plan);
  expect([r.store.topic(plan)!.project, w.begun(plan)[0]!.includes("I have been thinking about boats")]).toEqual([w.project, true]);
});

test("a thread on a topic grows out of it and waits for the user's words, and an unused one is only taken again for the same topic", async () => {
  const w = world(), { r } = w, dam = w.topic("The dam"), shore = w.topic("The shore"), empty = r.f.planning.open(w.project), plan = w.on({ topic: dam.id });
  expect(r.store.topic(plan)).toMatchObject({ kind: "plan", project: w.project, from: dam.id });
  expect([w.on({ topic: dam.id }), r.f.planning.open(w.project)]).toEqual([plan, empty]);
  expect(new Set([empty, plan, w.on({ topic: shore.id })]).size).toBe(3);
  await calm();
  expect(r.agents.started).toEqual([]);
  r.f.talk.say(plan, "It should be higher");
  await w.started(plan);
  for (const fact of ["It should be higher", dam.id]) expect(w.begun(plan)[0]).toContain(fact);
  // Now it is in use.
  expect(w.on({ topic: dam.id })).not.toBe(plan);
});

test("without an empty thread on the project, one on a topic is not taken for it", () => {
  const w = world(), dam = w.topic("The dam"), plan = w.on({ topic: dam.id }), next = w.r.f.planning.open(w.project);
  expect([next === plan, w.r.store.topic(next)!.from]).toEqual([false, ""]);
});

// ---- over the page's own requests ----

test("the page's request for a thread on reports counts them as read, and one on a question touches neither it nor any report", async () => {
  const r = pageRig(), p = r.open(), project = r.store.project("Lake", "/w/lake").id, dam = r.topic("The dam", { project });
  const report = (text: string) => { r.clock.now += 1000; return good(r.store.report(dam.agent, { text })).id; }, unread = () => r.fetch.reports().map(m => m.id);
  const post = async (body: object) => { const a = await p.post("/plan", body); expect([body, a.status]).toEqual([body, 200]); return ((await a.json()) as { topic: Id }).topic; };
  const card = good(r.store.ask(dam.agent, DEPTH)).id, one = report("The dam leaks."), two = report("It leaks more."), other = report("The fence is up.");
  const overQuestion = await post({ card, ids: [card, one] });
  expect([r.store.question(card)!.settled, unread(), r.store.topic(overQuestion)]).toEqual([null, [one, two, other], expect.objectContaining({ kind: "plan", project })]);
  const overReport = await post({ card: two, ids: [two, one, card] });
  await settle();
  expect([overReport === overQuestion, unread(), r.store.question(card)!.settled]).toEqual([false, [other], null]);
  expect(r.page.question(r.store.question(card)!)).toMatchObject({ plan: overQuestion });
  // Nothing went to its agent, and what makes no sense is answered with a sentence.
  expect(r.store.deliveriesTo(dam.agent)).toEqual([]);
  for (const [path, body] of [["/plan", { card: "nothing" }], ["/plan", { said: "nothing" }], ["/idea", {}], ["/idea", { id: "nothing", do: "start" }]] as const) {
    const a = await p.post(path, body);
    expect([path, body, a.status >= 400, ((await a.json()) as { error?: string }).error]).toEqual([path, body, true, expect.stringMatching(/^[A-Z“].*\w.*\.$/s)]);
  }
});

test("the planner of a thread on a report begins with that report", async () => {
  const w = world(), dam = w.topic("The dam"), plan = w.on({ card: w.r.report(dam.agent, "The dam leaks at the east end.") });
  await w.started(plan);
  for (const fact of ["The dam leaks at the east end.", dam.id]) expect(w.begun(plan)[0]).toContain(fact);
  expect(w.r.store.topic(plan)).toMatchObject({ project: w.project, from: dam.id });
});

// ---- a card that is talked over is settled by the talk ----

/** A question from outside, talked over in a thread of its own whose planner is there. */
async function talked(more: Parameters<World["ask"]>[1] = {}) {
  const w = world(), dam = w.topic("The dam"), card = w.ask(dam.agent, more), plan = w.on({ card }), me = await w.started(plan);
  w.r.agents.set(me, "idle");
  const t = { w, r: w.r, dam, card, plan, me,
    decide: (text: string) => good(w.call("plan", { decided: [{ text }] }, me)),
    by: (by: string, id = card, option = "A", who = me) => w.call("oversee", { card: id, by, option }, who),
    /** The lines with an Undo in the thread. */
    lines: () => w.r.acts("done").filter(m => m.chat === plan && m.data.answered) };
  return t;
}

test("the planner answers a card that was talked over by what was decided there, and its agent hears just that", async () => {
  const t = await talked(), { w, r } = t;
  t.decide("Two metres deep");
  good(t.by("D1"));
  await until("the agent has it", () => w.sent(t.dam.agent).length);
  const [words, ...more] = w.sent(t.dam.agent);
  for (const fact of [`[card ${t.card}]`, "two metres", "Two metres deep"]) expect(words).toContain(fact);
  expect(words).toMatch(/talk\w* .*planner/i);
  expect(words).not.toMatch(/hasn't seen/i);
  expect([more, r.question(t.card).settled?.option, r.f.asking()]).toEqual([[], "A", []]);
  expect(t.lines()).toHaveLength(1);
  expect(t.lines()[0]!.text).toContain("Two metres deep");
  expect(w.page.line(t.lines()[0]!, t.plan)).toMatchObject({ asks: true });
});

test("a decision from before the talk can't settle the card, also when it is written down again as it was; one that changed since can", async () => {
  const w = world(), { r } = w, t = w.thread({ decided: [{ text: "Two metres deep" }], piece: [P("Dig the bed")] });
  await t.handOff("P1");
  const card = w.ask(t.on("P1"));
  w.on({ card });
  const by = () => w.call("oversee", { card, by: "D1", option: "A" }, t.me).ok;
  expect(by()).toBe(false);
  good(w.call("plan", { decided: [{ id: "D1", text: "Two metres deep" }] }, t.me));
  expect([by(), r.question(card).settled]).toEqual([false, null]);
  good(w.call("plan", { decided: [{ id: "D1", text: "Two metres, and one at the shore" }] }, t.me));
  expect([by(), r.question(card).settled?.option, r.question(card).rests]).toEqual([true, "A", "Two metres, and one at the shore"]);
});

for (const kind of ["approval", "chore"] as const) test(`no talk settles ${kind === "chore" ? "a chore" : "an approval"} for the user`, async () => {
  const t = await talked({ kind });
  t.decide("Two metres deep");
  expect([t.by("D1").ok, t.r.question(t.card).settled, t.r.f.asking().map(q => q.id)]).toEqual([false, null, [t.card]]);
});

test("a planner of another thread can't settle it, nor anybody once the user has answered or closed it", async () => {
  const t = await talked(), { w, r } = t, other = w.thread({});
  t.decide("Two metres deep");
  good(w.call("plan", { decided: [{ text: "Two metres deep" }] }, other.me));
  expect([t.by("D1", t.card, "A", other.me).ok, t.by("D1", t.card, "A", t.dam.agent).ok, r.question(t.card).settled]).toEqual([false, false, null]);
  r.f.pick(t.card, { label: "B" });
  expect([t.by("D1").ok, r.question(t.card).settled?.option, r.question(t.card).rests]).toEqual([false, "B", ""]);
  const next = w.ask(t.dam.agent, { text: "How wide should it be?" }), plan = w.on({ card: next }), me = await w.started(plan);
  good(w.call("plan", { decided: [{ text: "Ten metres wide" }] }, me));
  r.f.dismiss(next);
  expect([t.by("D1", next, "A", me).ok, r.question(next).settled?.how]).toEqual([false, "closed"]);
});

test("Undo asks the user anew, still in that thread, and only what is decided after it can answer", async () => {
  const t = await talked(), { w, r } = t;
  t.decide("Two metres deep");
  good(t.by("D1"));
  w.tick();
  await r.f.stop(t.lines()[0]!.id);
  const [q, ...more] = r.f.asking();
  expect([more, q!.id === t.card, q!.asked.text, w.shown(q!.id).plan]).toEqual([[], false, "How deep should it be?", t.plan]);
  expect([t.by("D1", q!.id).ok, r.question(q!.id).settled]).toEqual([false, null]);
  t.decide("Ten metres after all");
  good(t.by("D2", q!.id, "B"));
  expect([r.question(q!.id).settled?.option, r.question(q!.id).rests, r.f.asking()]).toEqual(["B", "Ten metres after all", []]);
});

// The two after this say what the ones before need to be of use: the planner has to know which card to answer, and what it asks by now.
test("after Undo the planner hears of the new card with the user's next words at the latest", async () => {
  const t = await talked(), { w, r } = t;
  t.decide("Two metres deep");
  good(t.by("D1"));
  w.tick();
  await r.f.stop(t.lines()[0]!.id);
  await calm();
  const card = r.f.asking()[0]!.id, beside = await w.told(t.plan, "No, deeper than that");
  expect([beside, ...w.sent(t.me)].some(x => x.includes(card))).toBe(true);
});

test("a card that its agent changed during the talk is not answered as it was before", async () => {
  const t = await talked(), { w, r } = t;
  t.decide("Two metres deep");
  good(w.call("reply_on_card", { id: t.card, text: "How wide, rather?", options: ["A: a hundred metres wide", "B: ten"], pick: "B", why: "it fits" }, t.dam.agent));
  await calm();
  // Either it was told of the change by now, or it is told instead of being let through.
  const knew = w.sent(t.me).some(x => x.includes("How wide, rather?")), did = t.by("D1");
  expect(knew || !did.ok).toBe(true);
  if (!knew) expect([r.question(t.card).settled, JSON.stringify(did).includes("How wide, rather?")]).toEqual([null, true]);
});

for (const [where, make] of [
  ["from elsewhere", async () => { const t = await talked(); return { w: t.w, card: t.card, plan: t.plan }; }],
  ["of a piece", async () => { const w = world(), t = w.thread({ piece: [P("Dig the bed")] }); await t.handOff("P1"); const card = w.ask(t.on("P1")); w.on({ card }); await calm(); return { w, card, plan: t.id }; }],
] as const) test(`when the user answers a card ${where} themselves, the planner hears it with their next words, once`, async () => {
  const { w, card, plan } = await make();
  expect(await w.told(plan, "Let me think")).not.toContain("ten metres");
  w.tick();
  w.r.f.pick(card, { label: "B" });
  await calm();
  const beside = await w.told(plan, "Go on");
  for (const fact of ["How deep should it be?", "ten metres"]) expect(beside.split(fact)).toHaveLength(2);
  expect(await w.told(plan, "And then?")).not.toContain("How deep should it be?");
});

test("a question of a piece that nobody talks over stays the user's, also against a decision that is newer than it", async () => {
  const w = world(), { r } = w, t = w.thread({ decided: [{ text: "Two metres deep" }], piece: [P("Dig the bed")] });
  await t.handOff("P1");
  good(w.call("ask_user", { kind: "direction", question: DEPTH.text, options: ["A: two metres", "B: ten metres"], pick: "A", why: "it is small" }, t.on("P1")));
  const card = r.store.open()[0]!.id, other = w.ask(t.on("P1"), { text: "How wide?" });
  // Another card of the same piece is being talked over, this one isn't.
  w.on({ card: other });
  w.tick(3 * MIN);
  good(w.call("plan", { decided: [{ text: "Three metres deep" }] }, t.me));
  for (const by of ["D1", "D2"]) expect([by, w.call("oversee", { card, by, option: "A" }, t.me).ok]).toEqual([by, false]);
  expect([r.question(card).settled, r.f.asking().some(q => q.id === card)]).toEqual([null, true]);
});

// ---- what the assistant offers ----

/** The assistant offers a thread in its next turn. Gives back what the tool said to it, and the reply. */
async function offers(w: World, input: (p: Parameters<Script>[0]) => Record<string, unknown>, chat: Id = "") {
  let said = "";
  w.tick();
  w.r.model.next = [async p => { said = await p.call("offer_plan", input(p)); return "about: none\nThat is worth thinking through."; }];
  await w.r.f.hear("I have been thinking", null, chat);
  const reply = w.r.replies(chat).at(-1)!;
  return { said, reply, shown: w.page.line(reply, chat) as { plan?: { title: string; topic: Id; project: Id } } };
}

test("an offer opens and starts nothing, and stands under that one reply alone", async () => {
  const w = world(), { r } = w, dam = w.topic("The dam"), before = r.store.topics().length;
  const { said, shown } = await offers(w, p => ({ title: "How high the dam should be", topic: p.name("K", "The dam") }));
  expect(said).toMatch(/^Done/);
  expect(shown.plan).toMatchObject({ title: "How high the dam should be", topic: dam.id, project: w.project });
  w.tick();
  await r.f.hear("And how are things?", null);
  await calm();
  expect(r.replies().map(m => !!(w.page.line(m, "") as { plan?: unknown }).plan)).toEqual([true, false]);
  expect([r.store.topics().length, r.agents.started, r.agents.sent, r.store.open()]).toEqual([before, [], [], []]);
});

test("a thread from an offer is about the topic it named, and keeps the offered title until its planner has another", async () => {
  const w = world(), { r } = w, dam = w.topic("The dam"), { reply, shown } = await offers(w, p => ({ title: "How high the dam should be", topic: p.name("K", "The dam") }));
  // As the page asks for it, with what the reply carries.
  const plan = w.on({ said: reply.id, topic: shown.plan!.topic, project: shown.plan!.project }), me = await w.started(plan);
  expect(r.store.topic(plan)).toMatchObject({ kind: "plan", title: "How high the dam should be", from: dam.id, project: w.project });
  expect(w.begun(plan)[0]).toContain("I have been thinking");
  good(w.call("plan", { title: "The new dam" }, me));
  expect(r.store.topic(plan)!.title).toBe("The new dam");
});

test("an offer on a planning thread and one in a project nobody knows are refused, and the reply carries none", async () => {
  const w = world(), t = w.thread({ title: "The pond" });
  for (const input of [(p: Parameters<Script>[0]) => ({ title: "More of it", topic: p.name("K", "The pond") }), () => ({ title: "The roof", project: "Atlantis" })]) {
    const { said, shown } = await offers(w, input);
    expect(said).toMatch(/^Not done.*\w{4}/);
    expect(shown.plan).toBeUndefined();
  }
  expect(w.plans()).toEqual([t.id]);
});

test("the same subject is offered once a day in a chat, however much is said there meanwhile", async () => {
  const w = world(), dam = w.topic("The dam"), again = (chat: Id = "") => offers(w, () => ({ title: "How high to build", project: "Lake" }), chat);
  expect((await again()).shown.plan).toBeDefined();
  w.tick(HOUR);
  const second = await again();
  expect([second.said.startsWith("Not done"), second.shown.plan]).toEqual([true, undefined]);
  // Another subject, and another chat, are free.
  expect((await offers(w, () => ({ title: "Boats", project: "Lake" }))).shown.plan).toBeDefined();
  expect((await again(dam.id)).shown.plan).toBeDefined();
  w.tick(DAY);
  expect((await again()).shown.plan).toBeDefined();
});

test("an offer is not repeated within the day in a chat where much was said since", async () => {
  const w = world(), again = () => offers(w, () => ({ title: "How high to build", project: "Lake" }));
  await again();
  for (let i = 0; i < 80; i++) w.said(`Line ${i}`, "", { who: i % 2 ? "fetch" : "you" });
  w.tick(HOUR);
  expect((await again()).shown.plan).toBeUndefined();
});

// ---- parked ideas come back ----

test("ideas parked during the work come back on one card once all pieces are finished, not before and not in the middle of a talk", async () => {
  const w = world(), { r } = w, t = w.thread({ piece: [P("Dig the bed"), P("Build a fence")], parked: [{ text: "A boat house", why: "for the winter" }, { text: "Two islands" }] });
  await t.handOff("P1");
  await t.handOff("P2");
  t.finish("P1");
  await w.later(HOUR);
  expect(w.ideas()).toEqual([]);
  t.finish("P2");
  w.said("That looks good", t.id);
  await w.later(9 * MIN);
  expect(w.ideas()).toEqual([]);
  await w.later(2 * MIN);
  expect(w.ideas()).toEqual([["A boat house", "Two islands"]]);
  expect(w.shown(w.card()).parked![0]).toMatchObject({ id: t.of("K1").id, why: "for the winter" });
  const card = w.card();
  await w.later(HOUR);
  expect(r.store.open().map(q => q.id)).toEqual([card]);
});

test("without the work being over an idea comes back after a week, in each open thread on a card of its own", async () => {
  const w = world(), { r } = w, busy = w.thread({ piece: [P("Dig the bed")], parked: [{ text: "A boat house" }] }), quiet = w.thread({ parked: [{ text: "Two islands" }] }), over = w.thread({ parked: [{ text: "A bridge" }] });
  await busy.handOff("P1");
  expect(await r.f.tidy.archive(over.id)).toBe("");
  await w.later(6 * DAY);
  expect(w.ideas()).toEqual([]);
  await w.later(DAY + HOUR);
  expect(w.ideas().sort()).toEqual([["A boat house"], ["Two islands"]]);
  expect(r.store.open().map(q => q.topic).sort()).toEqual([busy.id, quiet.id].sort());
});

test("an idea parked after the work was finished has its week", async () => {
  const w = world(), t = w.thread({ piece: [P("Dig the bed")] });
  await t.handOff("P1");
  t.finish("P1");
  await w.later(HOUR);
  good(w.call("plan", { parked: [{ text: "A boat house" }] }, t.me));
  await w.later(DAY);
  expect(w.ideas()).toEqual([]);
  await w.later(WEEK);
  expect(w.ideas()).toEqual([["A boat house"]]);
});

/** A thread whose parked ideas are on their card. */
async function parked(...texts: string[]) {
  const w = world(), t = w.thread({ parked: texts.map(text => ({ text })) });
  await w.later(WEEK + HOUR);
  expect(w.ideas()).toEqual([texts]);
  return { w, r: w.r, t, card: w.card() };
}

test("a started idea is a piece at work whose agent has the whole of it, and the card goes on with the others", async () => {
  const long = `A boat house at the north shore ${"with room for one more boat ".repeat(6)}and a red roof`, { w, r, t, card } = await parked(long, "Two islands");
  expect(r.f.planning.idea(t.of("K1").id, "start")).toBe(t.id);
  await until("its agent is there", () => r.agents.live.some(l => l.topic === t.of("P1").topic));
  await calm();
  expect(r.agents.started).toHaveLength(1);
  expect(r.agents.started[0]!.prompt.replace(/\s+/g, " ")).toContain(long);
  expect(r.store.topic(t.of("P1").topic)).toMatchObject({ from: t.id, project: w.project, closed: 0 });
  expect([r.f.planning.standing()[t.of("P1").id]!.state, t.parked(), w.ideas(), w.card()]).toEqual(["going", ["Two islands"], [["Two islands"]], card]);
  // Clicked twice.
  expect(() => r.f.planning.idea(t.of("K1").id, "start")).toThrow();
  await calm();
  expect(r.agents.started).toHaveLength(1);
});

test("an idea to plan goes to the planner as the user's words, leaves the card, and is back a week later when it is still parked", async () => {
  const { w, r, t } = await parked("A boat house");
  expect(r.f.planning.idea(t.of("K1").id, "plan")).toBe(t.id);
  await until("the planner has it", () => w.sent(t.me).length);
  await calm();
  expect(w.sent(t.me)).toEqual([expect.stringContaining("A boat house")]);
  expect(r.store.chat(t.id).filter(m => m.kind === "said").map(m => [m.who, m.text.includes("A boat house")])).toEqual([["you", true]]);
  expect([t.parked(), r.store.open()]).toEqual([["A boat house"], []]);
  await w.later(6 * DAY);
  expect(w.ideas()).toEqual([]);
  await w.later(DAY + HOUR);
  expect(w.ideas()).toEqual([["A boat house"]]);
});

test("a dropped idea is struck by the user, which the planner hears of, and the card goes with the last one", async () => {
  const { w, r, t, card } = await parked("A boat house", "Two islands");
  r.f.planning.idea(t.of("K1").id, "drop");
  await calm();
  expect([t.parked(), w.ideas(), w.card()]).toEqual([["Two islands"], [["Two islands"]], card]);
  expect(await w.told(t.id, "Go on")).toContain("A boat house");
  // The planner strikes the other one.
  good(w.call("plan", { drop: ["K2"] }, t.me));
  await calm();
  expect([r.store.open(), r.question(card).settled?.how, r.f.planning.left(t.id)]).toEqual([[], "withdrawn", ""]);
  expect(w.sent(t.me)).toHaveLength(1);
});

test("the card of the ideas outlives whatever else happens, and a restart of Fetch, and goes when its thread is archived", async () => {
  const { w, r, t, card } = await parked("A boat house"), dam = w.topic("The dam");
  r.report(dam.agent, "The dam is up.");
  r.f.dismiss(w.ask(dam.agent));
  good(w.call("plan", { decided: [{ text: "Blue clay" }] }, t.me));
  r.f.starts.heard();
  await r.f.starts.look();
  r.agents.set(t.me, "working");
  r.agents.set(t.me, "idle");
  await w.later(DAY);
  expect([w.card(), r.store.open().length]).toEqual([card, 1]);
  await r.restart();
  await calm();
  expect(r.f.asking().map(q => q.id)).toEqual([card]);
  good(r.store.setTopic(t.id, "you", { closed: true }));
  await calm();
  expect(r.store.open()).toEqual([]);
  await w.later(WEEK);
  expect(r.store.open()).toEqual([]);
});

test("the card of the ideas doesn't stand in the way when the user archives the thread by hand", async () => {
  const { r, t } = await parked("A boat house");
  expect(await r.f.tidy.archive(t.id)).toBe("");
  await calm();
  expect([!!r.store.topic(t.id)!.closed, r.store.open()]).toEqual([true, []]);
});

test("closing the card leaves the ideas in the plan, asks no more for them and lets the thread be finished; a later idea still comes back", async () => {
  const { w, r, t, card } = await parked("A boat house", "Two islands");
  expect(r.f.planning.left(t.id)).not.toBe("");
  r.f.dismiss(card);
  await calm();
  expect([t.parked(), r.store.open(), r.f.planning.left(t.id)]).toEqual([["A boat house", "Two islands"], [], ""]);
  await w.later(5 * WEEK);
  expect(w.ideas()).toEqual([]);
  good(w.call("plan", { parked: [{ text: "A bridge" }] }, t.me));
  expect(r.f.planning.left(t.id)).not.toBe("");
  await w.later(WEEK + HOUR);
  expect(w.ideas()).toEqual([["A bridge"]]);
});

test("Not now puts the card away for a while and loses nothing", async () => {
  const { w, r, t, card } = await parked("A boat house"), until = r.clock.now + 2 * DAY;
  r.f.snooze(card, until);
  await w.later(DAY);
  expect([w.ideas(), r.store.open().map(q => q.id), t.parked(), r.f.planning.left(t.id) !== ""]).toEqual([[], [card], ["A boat house"], true]);
  r.clock.now = until + MIN;
  await r.restart();
  await calm();
  expect(r.f.asking().map(q => q.id)).toEqual([card]);
  expect(w.shown(card).parked!.map(p => p.text)).toEqual(["A boat house"]);
});

test("the assistant can't answer the card of the ideas, and is told what to do instead", async () => {
  const { w, r, t, card } = await parked("A boat house");
  let said = "";
  r.model.next = [async p => { said = await p.call("answer", { question: p.name("D", "A boat house"), words: "start it" }); return "about: none\nHm."; }];
  await r.f.hear("Start the boat house", null);
  await calm();
  expect(said).toMatch(/^Not done/);
  expect(said).toMatch(/\btell\b/);
  expect([r.question(card).settled, t.parked(), r.agents.started]).toEqual([null, ["A boat house"], []]);
});

// ---- the planner's own question ----

/** A thread whose planner wrote something that the reader takes for a question. */
function asks(sort = (_: LastWords): Pick<Sorted, "kind" | "ask"> => ({ kind: "question", ask: "Clay or concrete?" })) {
  const w = world({ sort: async (l: LastWords): Promise<Sorted> => ({ options: [], pick: null, left: "", ...sort(l) }) }), { r } = w, t = w.thread({ decided: [{ text: "Two metres deep" }] });
  r.agents.lines.add(t.me);
  return { w, r, t,
    writes(text: string, who = t.me) { w.tick(); r.agents.writes(who, { id: `w${r.clock.now}`, text, done: true, at: r.clock.now }); r.agents.words[who] = { text, at: r.clock.now, ended: true }; w.tick(); },
    /** The planner's session is over, and a fresh one is there. */
    fresh() { r.agents.set(t.me, "gone"); w.tick(); return r.agents.add("fresh planner", t.id); },
    async read() { w.tick(5 * MIN); for (let i = 0; i < 3; i++) { r.agents.set(t.me, "idle"); await Bun.sleep(5); } },
    cards: () => r.f.asking().map(q => [q.topic, q.asked.text]) };
}

test("a question the planner wrote while the user was elsewhere is a card, and their words in the thread take it away", async () => {
  const { w, r, t, writes, read, cards } = asks();
  r.f.talk.watch("page", t.id);
  r.f.talk.watch("page", "");
  w.tick(MIN);
  writes("I looked at both. Clay or concrete?");
  await read();
  expect(cards()).toEqual([[t.id, "Clay or concrete?"]]);
  r.f.talk.say(t.id, "Clay");
  await calm();
  expect([cards(), w.sent(t.me)]).toEqual([[], ["Clay"]]);
});

for (const [what, ask, does, left] of [
  ["words in the thread", "Clay or concrete?", (x: ReturnType<typeof asks>) => x.r.f.talk.say(x.t.id, "Clay"), 0],
  ["the hand-off, when it asks for that", "Shall the agent start piece 1?", (x: ReturnType<typeof asks>) => void good(go(x.r.store, x.t.id, [pieces(x.r.store, x.t.id)[0]!.id])), 0],
  ["the hand-off, but not when it asks something else", "Should the wall be clay or concrete?", (x: ReturnType<typeof asks>) => void good(go(x.r.store, x.t.id, [pieces(x.r.store, x.t.id)[0]!.id])), 1],
] as const)
  test(`a question that was answered while it was still being sorted makes no card: ${what}`, async () => {
    // The user acts in the middle of the sorting.
    let act = () => {};
    const x = asks(() => { act(); act = () => {}; return { kind: "question", ask }; });
    good(write(x.r.store, x.t.id, { piece: [{ text: "Dig", done: "Dug" }] }));
    act = () => { x.w.tick(); does(x); };
    x.writes(`I looked at it. ${ask}`);
    await x.read();
    expect(x.cards().filter(([topic]) => topic === x.t.id)).toHaveLength(left);
  });

test("a question the planner wrote before the user's eyes gets its choices, and is marked as read, so that nobody is called for it", async () => {
  const { r, t, writes, read, cards } = asks();
  r.f.talk.watch("page", t.id);
  writes("I looked at both. Clay or concrete?");
  r.f.talk.watch("page", "");
  await read();
  expect(cards()).toEqual([[t.id, "Clay or concrete?"]]);
  expect(Object.keys(r.f.readHere())).toEqual(r.f.queue().map(q => q.id));
});

test("the card also goes when another planner takes over with the user's answer", async () => {
  const { w, r, t, writes, read, cards } = asks();
  writes("I looked at both. Clay or concrete?");
  await read();
  expect(cards()).toHaveLength(1);
  // Its session has grown long, and nobody said anything for an hour.
  r.agents.size[t.me] = 200_000;
  w.tick(HOUR);
  r.f.talk.say(t.id, "Clay");
  await until("another one starts", () => w.begun(t.id).length);
  await calm();
  expect(w.begun(t.id)[0]).toContain("Clay");
  expect(cards()).toEqual([]);
});

const WORDS: [string, (a: ReturnType<typeof asks>) => void][] = [
  ["said to a fresh planner", ({ r, t, fresh }) => { fresh(); r.f.talk.say(t.id, "Clay"); }],
  ["said while no planner is there", ({ r, t }) => { r.agents.set(t.me, "gone"); r.f.talk.say(t.id, "Clay"); }],
  ["typed in the fresh planner's own tab", ({ r, fresh }) => { const me = fresh(); r.agents.lines.add(me); r.agents.writes(me, { id: "typed", text: "Clay", done: true, at: r.clock.now, typed: true }); }],
];
for (const [what, say] of WORDS) test(`words ${what} settle every question found in the thread at once, whichever planner asked it, and no other card`, async () => {
  const a = asks(), { w, r, t } = a, lake = w.topic("Lake survey"), second = r.agents.add("another planner", t.id), elsewhere = w.thread({ goal: "A pond" });
  const found = [w.ask(t.me, { text: "Clay or concrete?", found: "Clay or concrete?" }), w.ask(second, { text: "Clay, or concrete after all?", found: "Clay, or concrete after all?" })];
  r.agents.set(second, "gone");
  const stay = [w.ask(t.me, { text: "Which blue?" }), w.ask(lake.agent, { text: "The south too?", found: "The south too?" }), w.ask(elsewhere.me, { text: "How wide?", found: "How wide?" })];
  w.tick();
  say(a);
  // Before anything else had time to happen.
  expect(r.store.open().map(q => q.id).sort()).toEqual([...stay].sort());
  // They were not answered: nobody took a choice there.
  expect(found.map(id => r.question(id).settled?.how)).toEqual(["withdrawn", "withdrawn"]);
  await calm();
});

for (const [who, other] of [["the same planner", false], ["a fresh one", true]] as const) test(`a question found in the words of ${who} takes the place of the one found before, and of no other card`, async () => {
  const { w, r, t, writes, read, cards, fresh } = asks(l => ({ kind: "question", ask: l.text })), lake = w.topic("Lake survey");
  w.ask(t.me, { text: "Which blue?" });
  w.ask(lake.agent, { text: "The south too?", found: "The south too?" });
  writes("Clay or concrete?");
  await read();
  expect(cards().map(c => c[1]).sort()).toEqual(["Clay or concrete?", "The south too?", "Which blue?"]);
  writes("Is it clay, then?", other ? fresh() : t.me);
  await read();
  expect(cards().map(c => c[1]).sort()).toEqual(["Is it clay, then?", "The south too?", "Which blue?"]);
});

test("a fresh planner whose last words ask nothing leaves the open question of the one before", async () => {
  const given: string[] = [], { writes, read, cards, fresh } = asks(l => { given.push(l.text); return l.text.endsWith("?") ? { kind: "question", ask: l.text } : { kind: "news", ask: "" }; });
  writes("Clay or concrete?");
  await read();
  writes("I read the whole plan.", fresh());
  await read();
  expect([given, cards().map(c => c[1])]).toEqual([["Clay or concrete?", "I read the whole plan."], ["Clay or concrete?"]]);
});
