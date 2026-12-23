//! A made-up world with made-up agents, and a script in the assistant's place, to try the page with nothing real behind it. The script follows a few word
//! rules: it shows how the page behaves, not how well the assistant understands. Its tools are the real ones, called the real way.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Agents, Live, Start } from "./agents/types";
import type { ClaudeOptions, Doing, Turned } from "./assistant/claude";
import { databaseIn } from "./home";
import { MODELS, Settings } from "./settings";
import { Store } from "./store/store";
import type { Done, Id, Part } from "./store/types";
import { wait } from "./waits";

const shot = (name: string) => join(import.meta.dir, "..", "demo", name), MIN = 60_000, HOUR = 60 * MIN;

/** What an agent last wrote in its own session, with most of what agents use. */
const FISH = `Fish are back at dawn in every level I tried. To see it for yourself:

\`\`\`sh
./play --level pier --time 05:40
\`\`\`

**What changed**

- **Schools** wake with the light, not with the clock:
  - open water first
  - the pier last, because its lamps stay on
- **Old saves** keep their fish. Nothing is lost on loading.

| Level | Schools | Slowest frame |
|---|--:|--:|
| Pier | 14 | 9 ms |
| Open water | 31 | 12 ms |
| Old harbour | 8 | 7 ms |

**Left alone**

Near the pier they swim almost inside each other. I wrote down how to loosen them, in \`notes/schools.md\`, and can do it whenever you like.`;

/** What an agent asked in its own session and filed nowhere. The reader finds the question in it. */
const TILT = `Both tilts are modelled, and both fit the plate.

One thing I can't settle myself: 5 degrees is lower at the front and prints without supports. 9 degrees is easier on the wrists, but needs supports that leave marks underneath. Which one should I print? I'd go with 5, since the marks bothered you on the last one.`;

/** What comes back once a card is answered: by its agent and the option picked. */
const AFTER: Record<string, { text: string; pictures?: string[] }> = {
  "sky A": { text: "The moon is up in all seven levels. Boats read well from every pier, also far out.", pictures: ["moon.png"] },
  "sky B": { text: "The northern lights are in all seven levels. I made the lanterns a little brighter, so the far boats stay easy to see.", pictures: ["aurora.png"] },
  "sky C": { text: "The long dusk is in all seven levels. I took the violet down a little, so it reads as night sooner.", pictures: ["dusk.png"] },
  "save A": { text: "The 214 old copies are gone, and 3.1 GB is free again. I opened every save once more after that: all fine." },
  "save B": { text: "They stay. I wrote down to ask you again in a month." },
  "tilt A": { text: "5 degrees it is. The case is ready to print, in one piece and without supports." },
  "tilt B": { text: "9 degrees it is. I turned the case so that the marks end up under the feet, where nobody sees them." },
};

class DemoAgents implements Agents {
  private live: Live[] = [];
  private heard = new Set<() => void>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private n = 0;
  constructor(private readonly store: Store, private readonly pace = 1) {}
  take(from: DemoAgents) { this.live = from.live; }
  /** An agent on a topic, as if Corgi had it. */
  add(session: string, topic: Id, name: string, state: Live["state"], line = "", mark: Live["mark"] = "", ago = 0, part?: Part): Id {
    const a = this.store.seen({ provider: "claude", session, topic, name, folder: this.store.topic(topic)!.folder, tools: "fetch", ...part });
    this.live = [...this.live, { id: a.id, topic, state, line, mark, name, provider: "claude", folder: a.folder, since: Date.now() - ago }];
    return a.id;
  }
  set(id: Id, p: Partial<Live>) {
    this.live = this.live.map(l => (l.id === id ? { ...l, ...p, ...(p.state && p.state !== l.state && { since: Date.now() }) } : l));
    for (const f of this.heard) f();
  }
  later(ms: number, f: () => void) { const t = setTimeout(() => { this.timers.delete(t); f(); }, ms * this.pace); this.timers.add(t); }
  /** Works through some lines, then does something. */
  work(id: Id, lines: string[], done: () => void) {
    lines.forEach((line, i) => this.later(1500 * i, () => this.set(id, { state: "working", line, mark: i % 2 ? "tool" : "thinking" })));
    this.later(1500 * lines.length + 500, () => { this.set(id, { state: "idle", line: "", mark: "" }); done(); });
  }
  now() { return this.live; }
  trouble() { return ""; }
  watch(f: () => void) { const own = () => f(); this.heard.add(own); return () => { this.heard.delete(own); }; }
  async deliver() {
    for (const d of this.store.waiting()) {
      const to = this.live.find(l => l.id === d.agent) ?? this.live.find(l => l.topic === d.topic);
      if (!to) { this.store.mark(d.id, "failed", "no agent has worked on this topic yet"); continue; }
      this.store.mark(d.id, "arrived", "", to.id);
      this.work(to.id, ["Reading your words", "Editing files", "Trying it"], () => {
        const after = d.card && AFTER[`${to.id.split(":")[1]} ${this.store.question(d.card)?.settled?.option}`];
        if (d.card) this.store.reply(d.card, to.id, after ? { text: after.text, pictures: after.pictures?.map(shot) } : { text: "Done the way you put it." });
        else this.store.report(to.id, { text: "That is in. I tried it from the pier and from open water.", to: d.message });
        // What stood still for the answer is finished with it.
        for (const t of after ? this.store.tasks({ topic: to.topic }).filter(t => t.agent === to.id && !t.ended) : []) { this.store.setTask({ id: t.id }, { steps: t.steps.map(s => ({ ...s, done: true })) }); this.store.endTask(t.id, "done"); }
      });
    }
  }
  copies() { return true; }
  async changed() { return []; }
  async start(s: Start): Promise<Done<{ note: string }>> {
    const id = this.add(`new${++this.n}`, s.topic, s.runner, "working", "Reading the brief", "thinking", 0, s.part);
    const task = this.store.setTask({ source: "agent" }, { topic: s.topic, agent: id, title: this.store.topic(s.topic)!.title, steps: ["Look at what is there", "Build it", "Try it"].map(text => ({ text, done: false })) });
    const tick = (n: number) => task.ok && this.store.setTask({ id: task.id }, { steps: ["Look at what is there", "Build it", "Try it"].map((text, i) => ({ text, done: i < n })) });
    this.later(4000, () => tick(1));
    this.later(8000, () => tick(2));
    this.work(id, ["Reading the brief", "Looking through the folder", "Building", "Building", "Trying it", "Trying it"], () => {
      tick(3);
      if (task.ok) this.store.endTask(task.id, "done");
      this.store.report(id, /lighthouse/i.test(this.store.topic(s.topic)!.title) ? { text: "The lighthouse stands at the end of the pier, and its light goes round.", pictures: [shot("lighthouse.png")] } : { text: "The first version is there. Say what you would change." });
    });
    return { ok: true, note: "" };
  }
  async stop(id: Id): Promise<Done> { this.set(id, { state: "asleep", line: "", mark: "" }); return { ok: true }; }
  async restart(id: Id, now: boolean): Promise<Done<{ waits: string }>> {
    if (!now && this.live.find(l => l.id === id)?.state === "working") return { ok: true, waits: "its agent is working" };
    this.set(id, { state: "asleep", line: "", mark: "" });
    await new Promise(r => this.later(700, () => r(null)));
    this.set(id, { state: "idle" });
    return { ok: true, waits: "" };
  }
  private shells = [7, 8, 9].map(pane => ({ pane, folder: "/demo/harbour" }));
  async stands(id: Id) { const l = this.live.find(l => l.id === id); return { ok: true as const, how: !l ? "gone" as const : l.state === "working" || l.state === "needs" ? "busy" as const : "free" as const }; }
  async tabs() { return { ok: true as const, shells: this.shells, agents: this.live.map(l => ({ id: l.id, topic: l.topic, why: l.state === "working" ? "its agent is working" : "" })) }; }
  async shut(what: { agents: Id[]; shells: number[] }) {
    this.live = this.live.filter(l => !what.agents.includes(l.id));
    this.shells = this.shells.filter(s => !what.shells.includes(s.pane));
    for (const f of this.heard) f();
    return { gone: what.agents.length + what.shells.length, stay: [] };
  }
  async go(): Promise<Done> { return { ok: false, why: "In the demo there is no Corgi to show. With your own agents, this takes you to its pane." }; }
  async lastWords(id: Id) { return id === "claude:fish" ? { text: FISH, at: Date.now() - 9 * HOUR } : null; }
  workspaces() { return [{ id: 1, name: "harbour", folder: "/demo/harbour" }]; }
  close() { for (const t of this.timers) clearTimeout(t); }
}

/** Fills a new store with the past two days of a small game studio. */
function past(path: string): { store: Store; agents: DemoAgents } {
  const now = Date.now();
  let at = now - 50 * HOUR;
  const store = new Store(path, () => at), agents = new DemoAgents(store), when = (ago: number) => { at = now - ago; };
  const harbour = store.project("Harbour", "/demo/harbour").id, keyboard = store.project("Keyboard", "/demo/keyboard").id, site = store.project("Website", "/demo/site").id;
  const topic = (project: Id, title: string, folder: string, goal: string, status: string, next: string) => { const t = store.makeTopic({ project, title, titledBy: "fetch", folder }).id; store.setTopic(t, "fetch", { goal, status, next }); return t; };
  const sky = topic(harbour, "Night sky over the harbour", "/demo/harbour", "A sky that reads as night and keeps the boats easy to see", "Three skies built and ready to compare", "Build the one you choose into every level");
  const boats = topic(harbour, "Boats steer like boats", "/demo/harbour", "Steering feels heavy but never stuck", "Tuning drift against the slow and fast hulls", "Bring a playable build");
  const save = topic(harbour, "Saves survive a crash", "/demo/harbour", "No crash can lose more than a minute of play", "Fixed; an old-saves clean-up is ready to run", "Delete the old copies once you agree");
  const sea = topic(harbour, "Bigger sea", "/demo/harbour", "Twice the water at the same speed", "The large bake runs", "Look at the far shore");
  const fish = topic(harbour, "Fish return at dawn", "/demo/harbour", "Fish come back each morning without crowding", "Working; schools are a little too tight", "Loosen the schools");
  const tilt = topic(keyboard, "Split keyboard case", "/demo/keyboard", "A case that prints in one piece and fits the desk", "Two tilt angles modelled", "Print the angle you choose");
  when(6 * 24 * HOUR);
  const front = topic(site, "Website front page", "/demo/site", "One page that shows the game in ten seconds", "Draft done, waiting for new pictures", "Swap in the night harbour");
  for (const [title, days, now, agent] of [["Gulls round the lighthouse", 5, "In every level since Thursday", true], ["Rope on the pier swings", 8, "Merged; nothing left to do", true], ["Menu music, second try", 12, "You chose the slow one", false], ["Lighter textures for the old laptop", 16, "", true]] as const) {
    when(days * 24 * HOUR);
    const t = topic(harbour, title, "/demo/harbour", "", now, "");
    if (agent) agents.add(`old${days}`, t, "Opus low", "asleep");
  }
  const say = (who: "you" | "fetch", text: string, ago: number, about: Id[] = [], to = "") => { when(ago); return store.say({ who, kind: "said", text, about, to }).id; };

  when(30 * HOUR);
  const a = { sky: agents.add("sky", sky, "Opus high", "idle"), hull: agents.add("hull", boats, "Opus high", "working", "Tuning the big hull against the tide", "thinking", 12 * MIN), save: agents.add("save", save, "Opus high", "idle"), sea: agents.add("sea", sea, "Opus low", "idle"), fish: agents.add("fish", fish, "Opus high", "asleep"), tilt: agents.add("tilt", tilt, "Astra high", "idle") };
  const asked = (agent: Id, q: Parameters<Store["ask"]>[1]) => { const r = store.ask(agent, q); if (!r.ok) throw Error(r.why); return r.id; };
  const drift = asked(a.hull, { kind: "look", text: "Should boats drift after you let go?", options: [{ label: "A", line: "Yes, all of them the same" }, { label: "B", line: "No, they stop at once" }], pick: { label: "A", why: "It reads as water." } });
  when(26 * HOUR);
  store.answer(drift, { words: "yes, but the small one less" });
  for (const d of store.waiting()) store.mark(d.id, "arrived", "", a.hull);
  let you = say("you", "the boats feel like shopping trolleys. can they be heavier?", 25 * HOUR, [boats]);
  when(25 * HOUR - 20_000);
  store.say({ who: "fetch", kind: "act", text: "Told Boats steer like boats", to: you, about: [boats], data: { state: "done", do: "tell", detail: "the boats feel like shopping trolleys. can they be heavier?" } });
  say("fetch", "That goes to the agent on the boats, which has the hulls open anyway.", 25 * HOUR - 30_000, [boats], you);
  // A night: a run ends while its agent sleeps, and the agent stops once with work left. Fetch sees to both.
  const told = (topic: Id, short: string, detail: string) => store.say({ who: "fetch", kind: "act", chat: topic, text: `Told its agent: ${short}`, about: [topic], data: { state: "done", do: "tell", detail } });
  when(11 * HOUR);
  told(fish, "the run dawn-levels has ended", "Your run dawn-levels ended: done. You were at rest, so nothing may have told you.");
  when(10 * HOUR);
  told(fish, "it stopped with work left: the old harbour is not tried yet", "You ended your turn with work left, by your own words: the old harbour is not tried yet. If it is yours to do, do it now.");
  when(9 * HOUR);
  store.report(a.fish, { text: "Fish come back at dawn. Schools sit too close together near the pier, so I wrote down a way to loosen them and did not start it.", offer: { title: "Loosen the fish schools", doc: "", brief: "Raise the spacing near walls only." } });
  when(5 * HOUR);
  asked(a.tilt, { kind: "direction", found: TILT, text: "How steep should the keyboard tilt?", options: [{ label: "A", line: "5 degrees: lower at the front, prints without supports" }, { label: "B", line: "9 degrees: easier on the wrists, and needs supports that leave marks underneath" }], pick: { label: "A", why: "You said the marks bothered you on the last one." } });
  // Two that worked beside the first agent on the boats: one is through, the other still goes.
  const beside = (session: string, subject: string, line: string, words: string, state: Live["state"], doing = "", mark: Live["mark"] = "") => {
    const m = store.say({ who: "fetch", kind: "act", chat: boats, text: line, about: [boats], data: { state: "done", do: "second", detail: words, subject, part: { subject, typed: "", words, pictures: [] } } });
    return { id: agents.add(session, boats, "Opus high", state, doing, mark, 0, { subject, began: m.id }), line: m.id };
  };
  when(6 * HOUR);
  const lamps = beside("lamps", "Lanterns", "Its agent gave a part to another one: Lanterns", "Give each boat a lantern that swings with it. The hulls are mine, so leave them alone.", "idle");
  when(3.5 * HOUR);
  store.partOver(lamps.id);
  store.amend(lamps.line, { part: undefined });
  void agents.shut({ agents: [lamps.id], shells: [] });
  store.say({ who: "fetch", kind: "act", chat: boats, text: "“Lanterns” is finished, and the first agent lands it", about: [boats], data: { state: "done", do: "tell", detail: "Every boat has its lantern, and they swing with the hull. On the branch lanterns, checked in all levels." } });
  when(3 * HOUR);
  store.report(a.hull, { text: "The boats have their new lanterns. Here is the harbour as a short film, with the bell it now has.", files: [shot("harbour.webm"), shot("bell.ogg"), shot("lanterns.csv")] });
  you = say("you", "make the sea twice as big, and see that it still runs well on the old laptop", 2.5 * HOUR, [sea]);
  say("fetch", "Under way. The agent bakes the larger sea first, then tries it on the slow settings.", 2.5 * HOUR - 40_000, [sea], you);
  when(2 * HOUR);
  store.report(a.save, { text: "Saves now survive a crash. I killed the game 200 times while it was saving, and every save opened again. The most lost was 40 seconds of play." });
  when(1 * HOUR);
  asked(a.save, { kind: "approval", text: "May I delete the 214 old save copies? The new format has read all of them without an error. This can't be undone.", options: [{ label: "A", line: "Delete them now: 3.1 GB comes back" }, { label: "B", line: "Keep them for a month, then ask again" }], pick: { label: "B", why: "The space isn't needed yet, and a month of play would show anything the test missed." } });
  const task = (p: Parameters<Store["setTask"]>[1], source = "agent", ref = "") => { const r = store.setTask({ source, ref }, p); if (!r.ok) throw Error(r.why); return r.id; };
  const steps = (done: number, ...l: string[]) => l.map((text, i) => ({ text, done: i < done }));
  when(40 * MIN);
  task({ topic: sky, agent: a.sky, title: "Three skies to choose from", steps: steps(3, "Moonlit sky", "Northern lights", "Long dusk", "The one you choose, in every level"), waits: { on: "you", why: "which sky?" } });
  when(20 * MIN);
  asked(a.sky, { kind: "look", text: "Which night sky should the harbour have? The boats keep the same lanterns in all three.", blocks: "the sky for the other six levels", options: [{ label: "A", line: "Deep blue with a large moon: the clearest boats, the calmest mood" }, { label: "B", line: "Green northern lights: the most striking, and boats blend in a little near the horizon" }, { label: "C", line: "A long violet dusk: warm, but it reads as evening more than night" }],
    pick: { label: "A", why: "Boats stay readable at every distance, and the lights can come back as a rare event." }, pictures: ["moon.png", "aurora.png", "dusk.png"].map(shot) });
  when(14 * MIN);
  beside("test", "Drift tests", "Put another agent on Boats steer like boats: Drift tests", "Write tests for how far each hull drifts, while the first agent goes on with the hulls.", "working", "Trying the small hull against the tide", "tool");
  when(12 * MIN);
  you = store.say({ who: "you", kind: "said", chat: boats, text: "go for the heavier hull, and keep the small one quick", about: [boats] }).id;
  store.mark(store.send({ topic: boats, agent: a.hull, text: "go for the heavier hull, and keep the small one quick", message: you }), "arrived");
  when(11 * MIN);
  store.say({ who: "fetch", kind: "said", chat: boats, text: "It has that now, and the drift numbers from this morning.", to: you, about: [boats] });
  when(3 * MIN);
  task({ topic: boats, agent: a.hull, title: "Heavier hulls", steps: steps(2, "Measure how the hulls turn now", "Heavier big hull", "Quick small hull", "Drift tests", "A build you can play") });
  task({ topic: sea, title: "sea-large", time: { spent: 2 * HOUR, expected: 4.5 * HOUR }, now: "on the big machine" }, "labd", "job-1");
  wait(store, { agent: a.sea, topic: sea, what: "the large sea, to try it on the old laptop", until: now + 5 * HOUR, run: "job-1" });
  store.setTask({ source: "agent", ref: "site" }, { topic: front, title: "New pictures", waits: { on: "agent", why: "the night harbour" } });
  when(0);
  store.keep("told", { seq: 0, at: now - 8 * HOUR });
  store.close();
  // From here on with the clock of the day.
  const open = new Store(path), on = new DemoAgents(open);
  on.take(agents);
  return { store: open, agents: on };
}
/** Plays the assistant: reads what a session is told and calls the tools a real one would. */
class Script {
  ended = false;
  busy = false;
  private stopped = false;
  private known = new Map<string, any>();
  constructor(private readonly o: ClaudeOptions) {}
  stop() { this.stopped = true; }
  async close() { this.ended = true; }
  private async tool(name: string, input: object) {
    const r = await globalThis.fetch(this.o.tools.url, { method: "POST", headers: { Authorization: `Bearer ${this.o.tools.key}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }) });
    return String(((await r.json()) as any).result?.content?.[0]?.text ?? "");
  }
  private topic(words: string) { return [...this.known].filter(([k, v]) => /^K\d/.test(k) && v.title).map(([k, v]) => ({ k, n: (v.title.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w: string) => words.includes(w.replace(/s$/, ""))).length })).sort((a, b) => b.n - a.n).find(x => x.n)?.k; }

  async say(text: string, on: (d: Doing) => void = () => {}): Promise<Turned> {
    const began = Date.now();
    this.busy = true;
    this.stopped = false;
    for (const l of text.split("\n")) { const m = /^([A-Z]\d+): (\{.*\})$/.exec(l); if (m) try { this.known.set(m[1]!, JSON.parse(m[2]!)); } catch {} }
    const said = /<message>\n(".*")\n<\/message>/.exec(text), words: string = said ? JSON.parse(said[1]!) : "", w = words.toLowerCase(), seen = /On the owner's screen: (D\d+)/.exec(text)?.[1], held = /held for their yes: (A\d+)/.exec(text)?.[1];
    on({ step: "thinking" });
    await Bun.sleep(700);
    let reply = "", about: string[] = [];
    const q = seen && this.known.get(seen), option = q?.options?.map((o: string) => o.split(":")[0]).find((l: string) => new RegExp(`^(go with |option |take |yes,? )*${l}\\b(?! \\w)`, "i").test(words));
    if (!said) { reply = "Fish come back at dawn: that run ended in the night, so I woke its agent, and it tried the last level. Saves now survive a crash, 200 kills in a row. The boats have their lanterns, and the larger sea is still baking."; about = [...this.known].filter(([k, v]) => /^K\d/.test(k) && /^(Saves|Boats|Fish|Bigger)/.test(v.title)).map(([k]) => k); }
    else if (held && /\b(yes|ok|sure|go)\b/.test(w)) { await this.tool("settle_held", { act: held, yes: true }); reply = "Done."; }
    else if (seen && option) { on({ step: "acting" }); await this.tool("answer", { question: seen, option, ...(w.length > 3 && { words }) }); reply = "Its agent has that, and goes on."; about = [q.topic]; }
    else if (/\b(how|what|where|which|why)\b.*\?|status|going on/.test(w)) { const k = this.topic(w); reply = k ? `${this.known.get(k).title}: ${(this.known.get(k).status ?? "nothing new").replace(/^./, (c: string) => c.toLowerCase())}. ${this.known.get(k).next ? `Next: ${this.known.get(k).next.toLowerCase()}.` : ""}` : "Three things wait for you: the night sky, the old saves and the keyboard's tilt. The boats and the larger sea are being worked on."; about = k ? [k] : []; }
    else if (/\b(buy|order|publish|post|delete)\b/.test(w)) { const k = this.topic(w); on({ step: "acting" }); await this.tool(k ? "tell" : "start", { ...(k ? { topic: k } : { title: words.slice(0, 40), folder: "/demo/harbour" }), ask_first: /buy|order/.test(w) ? "money" : /delete/.test(w) ? "irreversible" : "public", ask: `Shall I go ahead with "${words.slice(0, 80)}"?` }); reply = "That can't be taken back, so I'm asking first."; about = k ? [k] : []; }
    else if (/^(remember|always|never|from now on)\b/.test(w)) { await this.tool("remember", { words }); reply = "I'll keep to that."; }
    // "Make a lighthouse" is a new thing, also where a topic has gulls round one.
    else if (/\b(meanwhile|at the same time)\b/.test(w) && this.topic(w)) { const k = this.topic(w)!; on({ step: "acting" }); const subject = words.replace(/\b(please|meanwhile|at the same time)\b|[,.!]/gi, "").replace(/\s+/g, " ").trim().slice(0, 40).replace(/^./, c => c.toUpperCase()); reply = (await this.tool("second_agent", { topic: k, subject, how: "fork" })).startsWith("Not done") ? "As many agents are on that as may be." : "Another agent takes that, beside the one that is busy there."; about = [k]; }
    else if (/^(please |can you |could you )*(start|make|build|write|draw|design)( me)? (a|an|another|some)\b/.test(w) || (/\b(start|make|build|write|draw|add|new|design|fix)\b/.test(w) && !this.topic(w))) { on({ step: "acting" }); await this.tool("start", { title: words.replace(/^(please |can you |start |make |build |add |write )+/i, "").slice(0, 44).replace(/^./, c => c.toUpperCase()), goal: "Something you can look at", folder: "/demo/harbour" }); reply = "Started. You will see its steps under Harbour as it goes."; }
    else { const k = this.topic(w) ?? q?.topic; if (k) { on({ step: "acting" }); await this.tool("tell", { topic: k }); reply = "It has that now."; about = [k]; } else reply = "The demo only follows a few words. Try \"how is the sky going?\", \"make a lighthouse\" or an answer to the question below."; }
    let out = "";
    for (const part of reply.split(/(?<=\s)/)) { if (this.stopped) break; on({ words: (out += part) }); await Bun.sleep(25); }
    this.busy = false;
    return { text: `about: ${about.join(", ") || "none"}\n${out}`, stopped: this.stopped, size: 2000, cost: 0, spent: 0, ms: Date.now() - began, cached: 0, fresh: 0 };
  }
}

export function demo(dir: string) {
  const { store, agents } = past(databaseIn(dir));
  // A real settings file, in the demo's own folder.
  const path = join(dir, "config.json"), opus = MODELS.opus;
  writeFileSync(path, JSON.stringify({ assistant: { model: opus, effort: "low" }, reader: { model: MODELS.haiku, effort: "low" }, agents: [{ name: "Opus high", agent: "claude", model: opus, effort: "high", for: "ordinary work" }, { name: "Opus low", agent: "claude", model: opus, effort: "low", for: "quick, clear work" }, { name: "Astra high", agent: "codex", model: "gpt-6.3-astra", effort: "high", for: "3D models, and a second opinion" }],
    default: "Opus high", folders: { harbour: "/demo/harbour", keyboard: "/demo/keyboard" }, relay: "", adobeFonts: "" }, null, 2));
  const file = new Settings(path);
  return { store, agents, file, settings: () => file.now(), assistant: { now: () => file.now().assistant, set: (a: string) => void file.setAssistant(a) }, notice: () => file.error, sort: undefined, readable: (paths: string[]) => paths.filter(p => p.startsWith("/demo/")), open: (o: ClaudeOptions) => new Script(o) };
}
