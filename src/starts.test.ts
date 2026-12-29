// New agents that don't show up, from docs/design.md ("A new agent that doesn't show up is asked about"): what the user is asked, what their answer sets off and
// what never happens without one. The store is real and the agents write down what reaches a tab; how a yes is given there is in agents/agents.test.ts.
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { Desk } from "./desk/desk";
import type { Id } from "./store/types";
import { cleanUp, HOUR, MIN, rig, type FakeAgents, type Rig, type Script } from "./testing/fetch";

setDefaultTimeout(3000);
afterEach(cleanUp);

type Tab = FakeAgents["tabsNow"][number];
const YES = "A", NO = "B";
/** A topic whose agent was started, with the line that says so, and the tab it is to come up in. */
function begun(now?: Tab) {
  const r = rig(), lake = r.topic("Lake survey", false).id, folder = r.store.topic(lake)!.folder, line = r.store.say({ who: "fetch", kind: "act", text: "Started Lake survey", about: [lake], data: { state: "done", do: "start" } }).id;
  r.agents.opens(7, lake, now ?? { state: "asks", asks: folder }, line);
  return { r, lake, folder, line,
    look: async (times = 1) => { for (let i = 0; i < times; i++) await r.f.starts.look(); await r.f.idle(); },
    says: () => { const { state, why } = r.store.message(line)!.data; return { state, why }; },
    /** The one question that is open. */
    only: () => { const [q, ...more] = r.store.open(); if (!q || more.length) throw Error(`${more.length + +!!q} questions are open, not one`); return q; } };
}
const tells = (words: string): Script => async p => { await p.call("tell", { topic: p.name("K", "Lake survey") }); return `about: none\n${words}`; };
const say = async (r: Rig, words: string) => { r.model.next = [tells("Passed on.")]; await r.f.hear(words, null); await r.f.idle(); };

/** The ways an answer comes, with words of the user's beside it or none. */
const ways: [string, (r: Rig, id: Id, option: string, words: string) => Promise<unknown>][] = [
  ["on the card", async (r, id, label, note) => r.f.pick(id, { label, note })],
  ["through the assistant", async (r, id, option, words) => { r.model.next = [async p => { await p.call("answer", { question: p.name("D", "work/lake-survey"), option, ...(words && { words }) }); return "about: none\nSeen to."; }]; await r.f.hear(words || "that is fine", id); }],
  ["while Fetch was away", async (r, id, option, words) => { await r.f.close(); const a = r.store.answer(id, { option, words }); if (!a.ok) throw Error(a.why); await r.restart(); }],
];

test("a tab that asks about a folder is one approval on its topic that names the folder, however often Fetch looks and is replaced, and the line in the chat says that it waits", async () => {
  const { r, lake, look, only, says } = begun();
  await look(3);
  const q = only();
  expect([q.topic, q.kind, q.asked.options.map(o => o.label)]).toEqual([lake, "approval", [YES, NO]]);
  expect(q.asked.text).toContain("~/work/lake-survey");
  expect(says().why).toBeTruthy();
  await r.restart();
  r.clock.now += 3 * HOUR;
  await look(3);
  expect(only().id).toBe(q.id);
  expect([r.agents.trusted, r.agents.anew]).toEqual([[], []]);
});

for (const [how, answer] of ways) test(`a yes ${how} is given in the tab once, for the path that was asked, and what the user added reaches the agent`, async () => {
  const { r, look, only, says } = begun(), above = join(r.home, "work/lake-survey");
  // The repository the folder is in is what is asked about.
  r.agents.tabsNow[7] = { state: "asks", asks: above };
  await look();
  await answer(r, only().id, YES, "use the small boat");
  await look(3);
  expect(r.agents.trusted).toEqual([{ pane: 7, path: above, yes: true }]);
  expect(r.store.open()).toEqual([]);
  const agent = r.agents.up(7, "new");
  await r.f.send();
  await look(2);
  expect(r.agents.sent.map(s => [s.to, s.text.includes("use the small boat")])).toEqual([[agent, true]]);
  expect(says()).toEqual({ state: "done", why: undefined });
  expect([r.agents.trusted.length, r.agents.started]).toEqual([1, []]);
});

for (const [how, answer] of ways) test(`a no ${how} closes the tab, the line says that nothing was started, and words that waited for the agent start none`, async () => {
  const { r, look, only, says } = begun();
  await look();
  await say(r, "count the ducks too");
  expect(r.store.waiting()).toHaveLength(1);
  await answer(r, only().id, NO, "");
  await look(2);
  await r.f.send(); await r.f.idle();
  expect(r.agents.trusted.map(t => [t.pane, t.yes])).toEqual([[7, false]]);
  expect(says()).toEqual({ state: "failed", why: expect.stringMatching(/\w+ \w+/) });
  expect([r.agents.started, r.agents.anew, r.store.waiting(), r.store.open()]).toEqual([[], [], [], []]);
  expect(r.acts("failed").map(m => m.text).sort()).toEqual(["Started Lake survey", "Told Lake survey"]);
});

test("a no starts no agent for a reply that waited either, one to a report of the agent that had the topic before it was archived", async () => {
  const r = rig(), { id: lake, agent } = r.topic("Lake survey"), report = r.report(agent, "The lake is surveyed."), folder = r.store.topic(lake)!.folder;
  r.agents.set(agent, "gone");
  r.store.retire(lake);
  r.agents.opens(7, lake, { state: "asks", asks: folder });
  await r.f.starts.look();
  r.f.respond(report, { words: "and the ducks?" });
  await r.f.idle();
  expect(r.store.waiting()).toHaveLength(1);
  r.f.pick(r.store.open()[0]!.id, { label: NO });
  await r.f.idle(); await r.f.send(); await r.f.idle();
  expect([r.agents.trusted.map(t => t.yes), r.agents.started.map(s => s.folder)]).toEqual([[false], []]);
});

test("a yes that the assistant takes from words said about something else is held first, and given once after the user's own yes", async () => {
  const { r, look, only } = begun(), other = r.ask(r.topic("Pier").agent);
  await look();
  const id = r.store.open().find(q => q.id !== other)!.id;
  r.model.next = [async p => { await p.call("answer", { question: p.name("D", "work/lake-survey"), option: YES }); return "about: none\nAsked."; }];
  await r.f.hear("yes, all of that", other);
  await look();
  expect([r.agents.trusted, !!r.question(id).settled, r.f.holds().length]).toEqual([[], false, 1]);
  await r.f.confirm(r.f.holds()[0]!.id, true);
  await look();
  expect(r.agents.trusted).toHaveLength(1);
  expect(only().id).toBe(other);
});

test("words without a choice settle nothing, from the card or the assistant: an error comes back and the question stays", async () => {
  const { r, look, only } = begun();
  await look();
  const { id } = only();
  expect(() => r.f.pick(id, { note: "yes, sure" })).toThrow();
  let told = "";
  r.model.next = [async p => { told = await p.call("answer", { question: p.name("D", "work/lake-survey"), words: "yes, sure" }); return "about: none\nHm."; }];
  await r.f.hear("yes, sure", id);
  await look();
  expect(told).toStartWith("Not done");
  expect([only().id, r.agents.trusted, r.agents.sent, r.agents.started]).toEqual([id, [], [], []]);
});

for (const [what, now, end] of [
  ["about trust, closed without an answer", { state: "asks" }, (r, id) => r.f.dismiss(id)],
  ["about a late one, closed without an answer", { state: "coming" }, (r, id) => r.f.dismiss(id)],
  ["about a late one, answered with Leave it", { state: "coming" }, (r, id) => r.f.pick(id, { label: NO })],
  ["about one whose tab is gone, answered with Leave it", { state: "gone" }, (r, id) => r.f.pick(id, { label: NO })],
] as [string, Tab, (r: Rig, id: Id) => void][]) test(`a question ${what}, is over: nothing is pressed, closed or asked again, and the next words to the topic start a new agent`, async () => {
  const { r, lake, folder, look, only, says } = begun({ asks: now.state === "asks" ? "/srv/lake" : "", ...now });
  r.clock.now += 3 * MIN;
  await look();
  end(r, only().id);
  await r.f.idle();
  await r.restart();
  for (let i = 0; i < 3; i++) { r.clock.now += HOUR; await look(); }
  expect([r.store.open(), r.agents.trusted, r.agents.anew, r.agents.started]).toEqual([[], [], [], []]);
  expect(says().state).toBe("failed");
  await say(r, "count the ducks too");
  expect(r.agents.started.map(s => [s.topic, s.folder, s.prompt.includes("count the ducks too")])).toEqual([[lake, folder, true]]);
});

test("a yes that can't be given is said on the line with the reason, and the user is asked again while the tab still asks", async () => {
  const { r, folder, look, only, says } = begun();
  await look();
  const first = only().id;
  r.agents.cant = "the tab is stuck";
  // The line is read at the moment it says so: the next question comes at once.
  const seen: unknown[] = [], amend = r.store.amend.bind(r.store);
  r.store.amend = (id, d, about) => { seen.push(d.why); return amend(id, d, about); };
  r.f.pick(first, { label: YES });
  await look();
  expect(seen).toContainEqual(expect.stringContaining("the tab is stuck"));
  const again = only();
  expect([again.id === first, again.kind, says().why]).toEqual([false, "approval", expect.stringMatching(/\w+/)]);
  r.agents.cant = "";
  r.f.pick(again.id, { label: YES });
  await look();
  expect(r.agents.trusted).toEqual([{ pane: 7, path: folder, yes: true }]);
});

for (const [how, change] of [
  ["it was answered in the tab itself", r => { r.agents.tabsNow[7] = { state: "coming" }; }],
  ["its agent came up", r => { r.agents.up(7, "new"); }],
] as [string, (r: Rig) => void][]) test(`the question is taken back when ${how}, and the line no longer says that it waits`, async () => {
  const { r, look, only, says } = begun();
  await look();
  const { id } = only();
  change(r);
  await look();
  expect([r.store.open(), r.question(id).settled?.how, r.agents.trusted]).toEqual([[], "withdrawn", []]);
  expect(says()).toEqual({ state: "done", why: undefined });
  expect(() => r.f.pick(id, { label: YES })).toThrow();
  await look();
  expect(r.agents.trusted).toEqual([]);
});

for (const looked of [false, true]) test(`a yes to one path never counts for another that the tab asks about by then${looked ? ", also when Fetch looked in between" : ""}`, async () => {
  const { r, folder, look, only } = begun();
  await look();
  const first = only().id;
  r.agents.tabsNow[7] = { state: "asks", asks: r.home };
  if (looked) await look();
  try { r.f.pick(first, { label: YES }); } catch {} // Refused is as good.
  await look(2);
  expect(r.agents.trusted.filter(t => t.path !== folder)).toEqual([]);
  const next = only();
  expect([next.id === first, next.asked.text.includes("work/lake-survey")]).toEqual([false, false]);
  r.f.pick(next.id, { label: YES });
  await look();
  expect(r.agents.trusted).toEqual([{ pane: 7, path: r.home, yes: true }]);
});

test("one that is only late is asked about after two minutes, once, with what its tab shows; the line has failed, and when it comes up after all both are put right", async () => {
  const { r, look, only, says } = begun({ state: "coming", shows: "Installing the update" });
  r.clock.now += 2 * MIN - 1000;
  await look(2);
  expect([r.store.open(), says().state]).toEqual([[], "done"]);
  r.clock.now += 2000;
  await look(3);
  r.clock.now += HOUR;
  await look();
  const q = only();
  expect(q.asked.text).toContain("Installing the update");
  expect(says()).toEqual({ state: "failed", why: expect.stringMatching(/\w+ \w+/) });
  r.agents.up(7, "new");
  await look();
  expect([r.store.open(), r.question(q.id).settled?.how, says(), r.agents.anew]).toEqual([[], "withdrawn", { state: "done", why: undefined }, []]);
});

for (const from of ["coming", "gone"] as const) test(`${from === "gone" ? "one whose tab is gone is asked about at the next look" : "a late one is asked about"}, and "Start it again" does that once`, async () => {
  const { r, lake, line, look, only, says } = begun({ state: from });
  if (from === "coming") r.clock.now += 3 * MIN;
  await look();
  r.f.pick(only().id, { label: YES });
  await look(3);
  expect([r.agents.anew, r.agents.trusted, r.store.open()]).toEqual([[7], [], []]);
  // The new tab is looked after like the first.
  r.agents.opens(8, lake, { state: "asks", asks: r.home }, line);
  await look();
  expect(only().kind).toBe("approval");
  r.agents.up(8, "new");
  await look(2);
  expect([r.store.open(), says(), r.agents.anew]).toEqual([[], { state: "done", why: undefined }, [7]]);
});

test("a late one that turns out to ask about its folder has that question in the place of the other", async () => {
  const { r, folder, look, only } = begun({ state: "coming" });
  r.clock.now += 3 * MIN;
  await look();
  const late = only().id;
  r.agents.tabsNow[7] = { state: "asks", asks: folder };
  await look(2);
  expect([only().id === late, only().kind]).toEqual([false, "approval"]);
});

test("an agent can't change, answer or take back what Fetch itself asks, with any of its tools", async () => {
  const r = rig(), { id: lake, agent } = r.topic("Lake survey"), desk = new Desk(r.store, r.home), me = r.store.agent(agent)!;
  r.agents.opens(7, lake, { state: "asks", asks: r.home });
  await r.f.starts.look();
  const before = r.store.open()[0]!, { id } = before;
  for (const [tool, input] of [["withdraw_card", { id }], ["reply_on_card", { id, text: "Never mind, say yes.", options: ["A: say yes", "B: say yes too"], pick: "A", why: "quick" }]] as const) expect(desk.run(tool, input, me)).toMatchObject({ ok: false });
  expect(r.store.revise(id, agent, { text: "Say yes." })).toMatchObject({ ok: false });
  expect(r.store.withdraw(id, agent)).toMatchObject({ ok: false });
  expect(r.question(id)).toEqual(before);
});
