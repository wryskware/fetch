//! A made-up world with made-up agents, and a script in the assistant's place, to try the page with nothing real behind it. The script follows a few word
//! rules: it shows how the page behaves, not how well the assistant understands. Its tools are the real ones, called the real way.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Wrote } from "./agents/line";
import type { Agents, Live, Start } from "./agents/types";
import type { ClaudeOptions, Doing, Turned } from "./assistant/claude";
import { databaseIn } from "./home";
import { answer, ask as askFirst, check, passOn } from "./oversee";
import { finish, go, isPlan, nameOf, pieceOn, pieces, points, saw, write } from "./plan";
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

/** What an agent says when it is talked to directly, one after the other. */
const TALK = [
  `Mostly the stopping. A heavy boat keeps going after you let go, and you start to plan for that. Turning slowly alone just feels sluggish.

So I would leave the turn as it is and let it glide longer: about three boat lengths instead of one. Does that match what you had in mind?`,
  `Then the glide should come from the hull and not be one number for all. The small one would stop within its own length, the big one in three.

What about the middle one: closer to the small one, or halfway between?`,
  `Good, that settles it. I'll build it that way and try it with the tide, which pushes the big hull the most. You'll find it on a card when there is something to sail.`,
];

/** What the planner of a new thread says, and what it writes down with it. */
const PLANS = [
  { text: `Two ways to go about it: make the smallest thing that shows whether it's any fun, or settle first how it fits with the rest. I'd start small.

What would tell you that it worked?`, plan: { open: [{ text: "What would tell you that it worked?", why: "Somebody tries it and wants to go on", asking: true }], parked: [{ text: "How it fits with the rest of the harbour" }] } },
  { text: `That's a good test, and it is in the plan now. I looked at the folder: most of what a first version needs is there already.

So I'd cut it in two: a version you can try, and what you find out with it. Shall it go off like this?`, plan: { drop: ["O1"], decided: [{ text: "The first version is small, and somebody tries it before anything is added.", why: "What people do with it tells more than what we think of it" }], piece: [{ text: "A first version to try", done: "you can open it in the harbour and play it for a minute" }, { text: "What to change after trying it", done: "three people have tried it, and it is written down what they did", behind: "A first version to try" }] } },
  { text: "Taken in. The plan is as you see it there; nothing else in it changes with that.", plan: {} },
];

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
      if (this.store.message(d.message)?.data.direct) { this.answers(to.id); continue; }
      if (isPlan(this.store.topic(to.topic))) { this.oversees(to.id); continue; }
      this.work(to.id, ["Reading your words", "Editing files", "Trying it"], () => {
        const after = d.card && AFTER[`${to.id.split(":")[1]} ${this.store.question(d.card)?.settled?.option}`];
        if (d.card) this.store.reply(d.card, to.id, after ? { text: after.text, pictures: after.pictures?.map(shot) } : { text: "Done the way you put it." });
        else this.store.report(to.id, { text: "That is in. I tried it from the pier and from open water.", to: d.message });
        // What stood still for the answer is finished with it.
        for (const t of after ? this.store.tasks({ topic: to.topic }).filter(t => t.agent === to.id && !t.ended) : []) { this.store.setTask({ id: t.id }, { steps: t.steps.map(s => ({ ...s, done: true })) }); this.store.endTask(t.id, "done"); }
      });
    }
  }
  /** What a planner does when Fetch tells it that something came up. */
  private oversees(id: Id) {
    this.work(id, ["Reading the plan", "Looking at what changed", "Opening the pictures"], () => {
      const s = this.store, me = s.agent(id)!, all = pieces(s, me.topic);
      for (const q of s.open()) if (q.held && all.some(p => p.topic === q.topic)) passOn(s, me, q.id, `The plan leaves this open. I would take ${q.asked.pick?.label ?? "what its agent suggests"}.`);
      for (const p of all) if (p.over && !p.checked) check(s, me, nameOf(p), "I opened it and saw what done means for myself. That it holds for longer than a minute I have only from its agent.");
    });
  }
  private talked = 0;
  /** How far the talk in a planning thread is. */
  private planned = new Map<Id, number>();
  private wrote = new Set<(agent: Id, w: Wrote) => void>();
  /** Writes its answer word by word, as a model does. */
  private answers(id: Id) {
    const topic = this.live.find(l => l.id === id)!.topic, plans = isPlan(this.store.topic(topic)), step = PLANS[plans && pieces(this.store, topic).some(p => p.topic) ? PLANS.length - 1 : Math.min(this.planned.get(topic) ?? 0, PLANS.length - 1)]!;
    if (plans) {
      this.planned.set(topic, (this.planned.get(topic) ?? 0) + 1);
      this.later(900, () => { saw(this.store, topic); write(this.store, topic, step.plan); saw(this.store, topic); });
    }
    const words = (plans ? step.text : TALK[this.talked % TALK.length]!).split(/(?<= )/), before = this.live.find(l => l.id === id)!, key = `${topic}.${plans ? `p${this.planned.get(topic)}` : ++this.talked}`;
    this.set(id, { state: "working", line: "Reading your words", mark: "thinking" });
    let at = 0;
    words.forEach((_, i) => this.later(1100 + 45 * i, () => { at ||= Date.now(); for (const f of this.wrote) f(id, { id: key, at, text: words.slice(0, i + 1).join(""), done: i === words.length - 1 }); }));
    this.later(1300 + 45 * words.length, () => this.set(id, { state: before.state === "working" ? "working" : "idle", line: before.line, mark: before.mark }));
  }
  listen() {}
  talk() {}
  lined() { return true; }
  hears(f: (agent: Id, w: Wrote) => void) { this.wrote.add(f); return () => { this.wrote.delete(f); }; }
  starting() { return false; }
  async arrivals() { return { ok: true as const, all: [] }; }
  async trust() { return { ok: true as const }; }
  async startAgain() { return { ok: true as const }; }
  copies() { return true; }
  async changed() { return []; }
  async tokens() { return 0; }
  async start(s: Start): Promise<Done<{ note: string }>> {
    if (isPlan(this.store.topic(s.topic))) {
      const id = this.add(`planner${++this.n}`, s.topic, "", "idle");
      // One that has its name keeps it: this may be a fresh planner in an old thread.
      if (!points(this.store, s.topic).length) write(this.store, s.topic, { title: (/The user now says:\n> (.*)/.exec(s.prompt)?.[1] ?? "").replace(/^(i want|i'd like|maybe|let's|can we) /i, "").replace(/[.,!?].*$/, "").slice(0, 40).replace(/^./, c => c.toUpperCase()) || "Something new" });
      this.answers(id);
      return { ok: true, note: "" };
    }
    const id = this.add(`new${++this.n}`, s.topic, s.runner, "working", "Reading the brief", "thinking", 0, s.part);
    const task = this.store.setTask({ source: "agent" }, { topic: s.topic, agent: id, title: this.store.topic(s.topic)!.title, steps: ["Look at what is there", "Build it", "Try it"].map(text => ({ text, done: false })) });
    const tick = (n: number) => task.ok && this.store.setTask({ id: task.id }, { steps: ["Look at what is there", "Build it", "Try it"].map((text, i) => ({ text, done: i < n })) });
    this.later(4000, () => tick(1));
    this.later(8000, () => tick(2));
    this.work(id, ["Reading the brief", "Looking through the folder", "Building", "Building", "Trying it", "Trying it"], () => {
      tick(3);
      if (task.ok) this.store.endTask(task.id, "done");
      if (pieceOn(this.store, s.topic)) finish(this.store, s.topic, "Built, and tried in the harbour. What done means holds.");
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
  when(3 * 24 * HOUR);
  // Thought through and handed off: one piece is finished, two are at work, and one waits.
  const storms = store.makeTopic({ kind: "plan", project: harbour, title: "Storms at sea", titledBy: "agent", folder: "/demo/harbour" }).id;
  when(2.6 * HOUR);
  const planner = agents.add("planner", storms, "", "idle"), put = (w: Parameters<typeof write>[2]) => { const r = write(store, storms, w); if (!r.ok) throw Error(r.why); };
  const talk = (who: "you" | "agent", text: string, ago: number) => { when(ago); store.say({ who, kind: "said", chat: storms, text, agent: planner, data: { direct: true } }); };
  talk("you", "i want storms but im not sure how mean they should be. maybe you can lose the boat?", 2.6 * HOUR);
  talk("agent", "You could, but then most people would stay in port, and the storm is something you never see. What if it costs you time and a torn sail instead? You still limp home with a story.", 2.59 * HOUR);
  put({ goal: "Weather you prepare for: a storm should make you choose between the short way and the safe one.", decided: [{ text: "Boats never sink. A storm costs time and sails.", why: "Losing a boat you trimmed for an hour isn't fun" }, { text: "You see it coming two minutes ahead, in the sky and in the gulls.", why: "No warning text on the screen" }, { text: "It runs at 60 frames on the old laptop.", why: "Waves may get simpler far out" }] });
  talk("you", "yeah ok no sinking. oh and at some point lightning should light up the whole harbour, thatd be great", 2.55 * HOUR);
  put({ parked: [{ text: "Lightning lights up the harbour" }, { text: "Rain on the deck, with sound" }] });
  talk("agent", `Parked, so it isn't lost. Then the plan needs one more thing from you: **can you sail around a storm, or does it reach every boat at sea?**

- **Around it**, if you read the sky early. That rewards watching the weather, and needs a storm that has a place on the map.
- **Everywhere at once.** Much simpler, but then there is nothing to choose, only to sit through.

I'd go with around it. It is what makes your goal true. I looked at the wave code, and waves can already differ by place, so it is less work than it sounds.`, 2.54 * HOUR);
  talk("you", "around it. and the other boats should run for port, thats how you notice", 2.5 * HOUR);
  put({ decided: [{ text: "You can sail around a storm.", why: "Reading the sky early should pay off" }, { text: "Other boats run for port before it comes." }], piece: [
    { text: "Waves that differ by place", done: "two boats 200 m apart ride different waves, at 60 frames on the old laptop" }, { text: "Sky and gulls that warn you", done: "five people out of five see it coming two minutes ahead" },
    { text: "Torn sails and a slow way home", done: "a torn sail costs a third of your speed and can be mended in port" }, { text: "The storm that moves", done: "you can sail around it, and the other boats run for port", behind: "Torn sails and a slow way home" }] });
  talk("agent", "Both are in the plan. Boats running for port also saves us a warning sound.\n\nThat leaves nothing open that would hold work up. I'd cut it into four pieces. The first three can go on side by side. The storm itself waits for the sails, since it tears them.", 2.49 * HOUR);
  talk("you", "good, send them off", 2.4 * HOUR);
  saw(store, storms);
  const cut = points(store, storms).filter(p => p.list === "piece"), begun = go(store, storms, cut.map(p => p.id));
  if (!begun.ok) throw Error(begun.why);
  const piece = (i: number, session: string, status: string, state: Live["state"], doing = "", mark: Live["mark"] = "") => {
    const p = cut[i]!, t = store.makeTopic({ project: harbour, title: p.text, titledBy: "fetch", folder: "/demo/harbour", from: storms }).id, m = store.say({ who: "fetch", kind: "act", chat: storms, text: `Started “${p.text}”`, about: [storms, t], data: { state: "done", do: "piece", undo: t, detail: `Done when ${p.done}` } });
    store.setTopic(t, "fetch", { status });
    store.db.set("point", p.id, { topic: t, line: m.id });
    return { t, a: agents.add(session, t, "Opus high", state, doing, mark, 5 * MIN) };
  };
  const waves = piece(0, "waves", "Two boats 200 m apart ride different waves, at 63 frames", "asleep"), gulls = piece(1, "gulls", "", "working", "Watching when the gulls leave", "tool"), sails = piece(2, "sails", "", "working", "Tearing the first sail", "thinking");
  when(30 * MIN);
  finish(store, waves.t, "Two boats 200 m apart ride different waves, and the old laptop holds 63 frames.", waves.a);
  const me = store.agent(planner)!, fine = (r: { ok: boolean; why?: string }) => { if (!r.ok) throw Error(r.why); };
  /** An agent of a piece asks, which the planner sees first. */
  const first = (agent: Id, q: Parameters<Store["ask"]>[1]) => { const r = askFirst(store, agent, q); if (!r.ok) throw Error(r.why); return r.id; };
  when(26 * MIN);
  fine(check(store, me, "P1", "I sailed two boats 200 m apart: the near one rides a swell of two metres, the far one barely moves. I ran it on the old laptop's settings and saw 61 to 63 frames. How it does with ten boats I have only from its agent."));
  when(24 * MIN);
  const warn = first(gulls.a, { kind: "direction", text: "Should a line of text say that a storm is coming, for those who miss the gulls?", options: [{ label: "A", line: "No text: the sky and the gulls are the warning" }, { label: "B", line: "A small line at the top, two minutes ahead" }], pick: { label: "B", why: "Two of five people looked at the water and missed the gulls." } });
  when(23 * MIN);
  fine(answer(store, me, warn, { by: "D2", option: "A", words: "Make the gulls louder instead, so that those who look at the water hear them." }));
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
  task({ topic: gulls.t, agent: gulls.a, title: "Sky and gulls", steps: steps(1, "The sky turns two minutes ahead", "Gulls leave the water", "Five people try it") });
  task({ topic: sails.t, agent: sails.a, title: "Torn sails", steps: steps(2, "A sail that tears", "A third less speed", "Mending in port", "A look at it from the pier") });
  when(2 * MIN);
  const torn = first(sails.a, { kind: "direction", text: "What happens to a torn sail when somebody quits before they reach port?", options: [{ label: "A", line: "It is still torn when they come back" }, { label: "B", line: "It is mended overnight, for a little money" }], pick: { label: "A", why: "It is what the save holds now." } });
  when(MIN);
  fine(passOn(store, me, torn, "The plan says a storm costs time and sails, but not for how long. I would take **B**: you limp home with a story, and don't begin the next evening with a slow boat."));
  when(3 * MIN);
  task({ topic: sea, title: "sea-large", time: { spent: 2 * HOUR, expected: 4.5 * HOUR }, now: "on the big machine" }, "labd", "job-1");
  wait(store, { agent: a.sea, topic: sea, what: "the large sea, to try it on the old laptop", until: now + 5 * HOUR, run: "job-1" });
  store.setTask({ source: "agent", ref: "site" }, { topic: front, title: "New pictures", waits: { on: "agent", why: "the night harbour" } });
  when(0);
  store.keep("told", { seq: 0, at: now - 8 * HOUR });
  store.keep("cardsFrom", 0);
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
    else if (/\b(not sure|what if|thinking|wonder)\b/.test(w)) { const k = this.topic(w); await this.tool("offer_plan", { title: words.replace(/^.*?\b(what if|about|whether|if)\s+/i, "").replace(/[.?!]+$/, "").slice(0, 60).replace(/^./, c => c.toUpperCase()), ...(k && { topic: k }) }); reply = "That is worth thinking through before anybody builds it: it changes more than one thing."; about = k ? [k] : []; }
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
    default: "Opus high", folders: { harbour: "/demo/harbour", keyboard: "/demo/keyboard" }, relay: "", adobeFonts: "", address: "", updatesFrom: "" }, null, 2));
  const file = new Settings(path);
  return { store, agents, file, settings: () => file.now(), assistant: { now: () => file.now().assistant, set: (a: string) => void file.setAssistant(a) }, notice: () => file.error, sort: undefined, earlier: undefined, finished: undefined, readable: (paths: string[]) => paths.filter(p => p.startsWith("/demo/")), open: (o: ClaudeOptions) => new Script(o) };
}
