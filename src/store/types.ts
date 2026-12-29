//! What Fetch keeps. Times are milliseconds. Ids of cards (questions and reports) and topics look like `20260102-kq3mt`, as they
//! always have, so an agent that names an old one still finds it.

export type Id = string;

/** Topics from any of its folders belong to it. `home` is the one new work starts in, "" when nobody chose: then that is the folder of what it grows from. */
export interface Project { id: Id; name: string; folders: string[]; home: string }

/** A piece of work that outlasts the agents on it. */
export interface Topic {
  id: Id;
  /** "" while nothing says where it belongs. */
  project: Id;
  title: string;
  /** Who chose the title: an agent's own never replaces the user's or the assistant's. */
  titledBy: "you" | "fetch" | "agent";
  /** What done looks like, one sentence. "" until known, like the two after it. */
  goal: string;
  status: string;
  statusAt: number;
  next: string;
  /** The topic it grew out of. */
  from: Id;
  folder: string;
  created: number;
  /** 0 while it is open. */
  closed: number;
  /** plan: a planning thread, whose one agent is the planner. What it holds is in `src/plan.ts`. */
  kind: "" | "plan";
}

/** One line of a plan: something decided, a question that is still open, a piece of work, or an idea that was parked. */
export interface Point {
  id: Id;
  /** The planning thread. */
  plan: Id;
  list: "decided" | "open" | "piece" | "parked";
  /** Its number in that list. It is never given to another line, so what the user calls "2" stays that. */
  n: number;
  text: string;
  /** Why it was decided so; for an open question what the planner would take. */
  why: string;
  /** What it said before it changed. */
  was: string;
  /** The open question the planner has put to the user now. */
  asking: boolean;
  /** Whose hand changed it last. */
  who: "you" | "planner";
  created: number;
  changed: number;
  /** When it was struck or dropped, 0 while it holds. */
  gone: number;
  // What only a piece has:
  /** What done means. */
  done: string;
  /** What its agent has to know beyond the plan. */
  brief: string;
  /** The topic that is there already and gets it, "" for a new one. */
  goes: Id;
  /** The piece that has to be finished before it. */
  behind: Id;
  /** One of the settings' agents, "" for the usual one. */
  runner: string;
  /** When the user gave the go, 0 before. */
  go: number;
  /** The topic it became, and the line in the thread that tells of its start. */
  topic: Id;
  line: Id;
  /** When its agent said that it is finished, 0 again once it was sent back. */
  over: number;
  /** When the planner had held it against the plan and found it so. What waits for it begins then. */
  checked: number;
  /** How often the planner sent it back. */
  backs: number;
}

/** A session that is or was on a topic. Whether it lives, and what it does now, only Corgi knows. */
export interface Agent {
  /** `claude:SESSION`. */
  id: Id;
  provider: string;
  session: string;
  topic: Id;
  name: string;
  folder: string;
  /** Its transcript, when it said where that is. */
  transcript: string;
  /** Whose tools it has: they decide the words a message to it is put in. "" while it has used none. */
  tools: "" | "fetch" | "whistle";
  joined: number;
  /** When it was last heard of. */
  seen: number;
  /** Its part of the topic in a few words, when it works beside the topic's first agent. "" for that one, which has all the rest and lands the work. */
  subject: string;
  /** The line in the log that set it going, for one that works beside another. */
  began: Id;
  /** When its part was finished or taken back, 0 while it has one. */
  over: number;
}
/** Not a session: a web chat, or a program that files reports. It is on a topic, but no words can go to it and it does no work there. */
export const onlyFiles = (a: { provider: string }) => a.provider === "web" || a.provider === "program";

/** What a new agent beside the first one is for. */
export interface Part { subject: string; began: Id }

export const KINDS = ["look", "direction", "approval", "chore"] as const;
export type Kind = (typeof KINDS)[number];
export interface Option { label: string; line: string }
export interface Pick { label: string; why: string }
export interface Offer { title: string; doc: string; brief: string }

/** One form of a question. A new one replaces what the earlier one showed. */
export interface Asked { rev: number; at: number; text: string; options: Option[]; pick: Pick | null; pictures: string[]; files: string[] }

export interface Question {
  id: Id;
  topic: Id;
  agent: Id;
  kind: Kind;
  urgent: boolean;
  /** What stands still until it is settled. */
  blocks: string;
  /** The question whose answer led to this one. */
  follows: Id;
  /** The whole message, when its agent asked in its own session and filed nothing. The question is then the reader's line. */
  found: string;
  /** The agent went ahead with its pick already; the user only needs to object. */
  ships: boolean;
  /** Until then only the planner of its thread sees it, 0 for one that never was or no longer is held back. */
  held: number;
  /** The planner's word on it for the user: what their plan says to it, and what the planner would take. */
  note: string;
  /** The user's earlier decision that answered it, when the planner did and not the user. */
  rests: string;
  created: number;
  /** Its newest form. */
  asked: Asked;
  /** Null while it is open. Nothing makes it null again. */
  settled: Settled | null;
}
/** The asker of a question that is Fetch's own. */
export const OWN = "fetch";
/** A tab that was opened for a new agent which has not shown up in it yet. */
export interface Launched {
  pane: number;
  topic: Id;
  at: number;
  subject: string;
  began: Id;
  /** Its program. */
  pid: number;
  /** How to start it once more: see `Launch` in `src/agents/open.ts`. */
  what: string;
  /** The question about it, and what that is about. left: the user knows, and nobody waits for it any more. */
  card: Id;
  told: "" | "trust" | "late" | "left";
  /** The folder the user is asked about. */
  path: string;
}
export interface Settled { how: "answered" | "closed" | "withdrawn"; at: number; rev: number; option: string; words: string; pictures: string[] }

export type Who = "you" | "fetch" | "agent";
/**
 * said: words. report: news an agent brought. asked, settled: the two ends of a question, whose id is `card`.
 * act: something Fetch did. brief: Fetch bringing the user up to date. note: kept on the topic by an agent.
 */
export type MessageKind = "said" | "report" | "asked" | "settled" | "act" | "brief" | "note";

/** One line of the one log. */
export interface Message {
  /** Its place in the log. */
  seq: number;
  id: Id;
  at: number;
  who: Who;
  kind: MessageKind;
  /** The chat it was said in: a topic's id, or "" for the main one. What agents bring is in no chat of its own, and is found by topic. */
  chat: Id;
  text: string;
  /** The topics it is about. */
  about: Id[];
  agent: Id;
  /** The question or report it belongs to. */
  card: Id;
  /** The message it answers. */
  to: Id;
  pictures: string[];
  files: string[];
  /** What only its kind has: an act's state, a report's offer. */
  data: Record<string, unknown>;
}

/** Words on their way to an agent. */
export interface Delivery {
  id: Id;
  topic: Id;
  /** The agent they are for. "" when whoever is on the topic should get them. */
  agent: Id;
  /** The message they carry, and the card it is on. */
  message: Id;
  card: Id;
  /** The words alone. What an agent is told around them is added when they are sent. */
  text: string;
  pictures: string[];
  /** A reply is waited for. */
  wants: boolean;
  /** Fetch's own words and not the user's: news the agent was waiting for. */
  auto: boolean;
  /** The agent whose words these are, "" for the user's and Fetch's. */
  sender: Id;
  /** What else the agent should hear, now that it is spoken to: which of its questions were closed. */
  aside: string;
  /** waiting: not tried, or to be tried again. sent: Corgi took it. arrived: the agent's own session said so. */
  state: "waiting" | "sent" | "arrived" | "failed";
  tries: number;
  why: string;
  created: number;
  changed: number;
}

export interface Step { text: string; done: boolean }
/** Who a task waits for, and why. */
export interface Wait { on: "you" | "agent" | "job" | "time"; why: string; since: number }

/** A run that a source follows. The others are kept by hand: by an agent, by its own checklist, or by Fetch's assistant. */
export const isRun = (t: { source: string }) => !["agent", "checklist", "fetch"].includes(t.source);
/** Every step is ticked. */
export const allDone = (t: { steps: Step[] }) => t.steps.length > 0 && t.steps.every(s => s.done);
export interface Task {
  id: Id;
  topic: Id;
  /** The project, for one that belongs to no topic. */
  project: Id;
  agent: Id;
  title: string;
  /** Who keeps it up to date: "fetch", "agent", "checklist" or a source such as "labd", and its name there. */
  source: string;
  ref: string;
  steps: Step[];
  /** What it is on now, one line, and when that last changed. */
  now: string;
  moved: number;
  /** Something counted: how much of how much, of what. Null when nothing is. */
  count: { done: number; total: number; unit: string } | null;
  /** Its own estimate of the time it takes, and the time it has run. Never shown as work done. */
  time: { spent: number; expected: number; /** When that was. */ at?: number } | null;
  waits: Wait | null;
  created: number;
  /** 0 while it goes on. */
  ended: number;
  how: "" | "done" | "dropped" | "failed";
}

export type Done<T = {}> = ({ ok: true } & T) | { ok: false; why: string };
