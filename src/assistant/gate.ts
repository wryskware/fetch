//! What the owner's words alone may set off. The model judges money, public and irreversible; these checks hold whatever the model says.
import type { Store } from "../store/store";
import type { Id, Question } from "../store/types";
import { homeOf, names, shortPath } from "../places";
import type { Act, Doubt } from "./tools";
import { isPlan } from "../plan";
import { parkedOn } from "../ways";

export type Gate = { go: true } | { ask: string } | { refuse: string };

/** Agents one message may set going before the rest need a yes. */
export const MAX_STARTS = 5;

export interface GateContext {
  store: Store;
  /** The question the owner was looking at when they spoke. */
  table: Id;
  /** The topic whose chat they spoke in, "" for the main one. */
  chat: Id;
  /** Agents this message has set going so far. */
  starts: number;
  /** What the owner said that these acts come from. */
  words: string;
  /** The folder a start would use, "" when it names none that is there. */
  folder: string;
  /** Whether work has run in that folder before, or the settings name it. */
  known: boolean;
  /** Whether an agent is on a topic at all. */
  staffed: (topic: Id) => boolean;
  /** Whether as many agents are on it as may be. */
  full: (topic: Id) => boolean;
  /** Whether Fetch started all the agents a stop would end: those on a topic, or the one named. */
  mine: (topic: Id, agent?: Id) => boolean;
}

type Asked = Extract<Act, { doubt: Doubt }>;
export const doubted = (a: Act): a is Asked => "doubt" in a;

export function gate(a: Act, c: GateContext): Gate {
  const topic = "topic" in a && a.topic ? c.store.topic(a.topic) : null, name = topic?.title ?? "that topic";
  if (a.do === "answer") {
    const q: Question | null = c.store.question(a.question);
    if (!q || q.settled) return { refuse: "that question is no longer open" };
    if (c.chat && q.topic !== c.chat) return { refuse: "that question is another topic's; it waits in the main chat" };
    if (parkedOn(c.store, q.id)) return { refuse: "each idea on that card has buttons of its own, to start, plan or drop it. Words about them go to the planning thread with tell" };
    if (a.option && !q.asked.options.some(o => o.label === a.option)) return { refuse: `"${a.option}" is not one of its options` };
    // Agents file an approval for what cannot be undone, so a yes to it has to be a yes to that one.
    if (q.kind === "approval" && q.id !== c.table && a.doubt.first === "none") return { ask: `Is this your answer to "${q.asked.text}"?` };
  }
  if ((a.do === "tell" || a.do === "stop" || a.do === "second" || a.do === "split" || a.do === "archive") && !topic) return { refuse: "it names no topic" };
  if ("agent" in a && a.agent && c.store.agent(a.agent)?.topic !== topic?.id) return { refuse: "that agent is on another topic" };
  if ((a.do === "second" || a.do === "split") && isPlan(topic)) return { refuse: "a planning thread has its planner alone; its pieces become topics when the owner hands them off there" };
  if (a.do === "second" && !c.staffed(a.topic)) return { refuse: "no agent is on that topic yet; tell it, and one starts" };
  if (a.do === "second" && c.full(a.topic)) return { refuse: "as many agents are on that topic as may be; tell one of them" };
  if (a.do === "split" && c.store.agent(a.agent)?.over) return { refuse: "that part is over already; start a topic for what is left of it" };
  if (a.do === "split" && !c.store.agent(a.agent)?.subject) return { refuse: "only an agent with a part of its own can have a topic of its own" };
  // Said in one topic's chat, so it is about that one unless the owner says yes to the other by name.
  if (c.chat && topic && topic.id !== c.chat) {
    if (a.do === "tell") return { ask: `Send this to another topic, "${name}"?` };
    if (a.do === "stop") return { ask: `Stop the agent on another topic, "${name}"?` };
    if (a.do === "second") return { ask: `Put another agent on another topic, "${name}"?` };
    if (a.do === "split") return { ask: `Split another topic, "${name}"?` };
  }
  if (a.do === "lines" && c.chat && a.topics.some(t => t.topic !== c.chat && t.done)) return { refuse: "from a topic's chat only that topic can be marked as done" };
  if (a.do === "start") {
    if (a.offer) {
      const m = c.store.message(a.offer);
      if (!m?.data.offer) return { refuse: "that report offers no work" };
      if (m.data.taken) return { refuse: "that offer was started already" };
    }
    if (!c.folder) return { refuse: a.folder ? `there is no folder ${a.folder}` : "it isn't clear which folder it belongs in; ask the owner to name one" };
    // A folder new to Fetch has to come from the owner: a path can also stand in what an agent wrote, or be a guess.
    if (a.doubt.first === "none" && !c.known && !names(c.words, c.folder, homeOf(process.env))) return { ask: `Start "${a.title}" in ${shortPath(c.folder)}? Nothing has run there yet, and you didn't name it.` };
  }
  if (!doubted(a)) return { go: true };
  if (a.doubt.first !== "none") return { ask: a.doubt.ask || `Go ahead with ${a.do === "start" ? `"${a.title}"` : name}?` };
  if (setsOff(a, c) && c.starts >= MAX_STARTS) return { ask: `Start an agent on "${a.do === "start" ? a.title : name}" as well? That would be more than ${MAX_STARTS} at once.` };
  if (a.do === "stop" && !c.mine(a.topic, a.agent)) return { ask: `Stop the agent on "${name}"? I didn't start it, so it may be one you're using.` };
  return { go: true };
}

/** Whether an act puts a new agent to work: a start, or a word to a topic that has none. */
export const setsOff = (a: Act, c: Pick<GateContext, "staffed">) => a.do === "start" || a.do === "second" || (a.do === "tell" && !c.staffed(a.topic));
