//! What the rest of Fetch knows of the agents that run in Corgi. Only this folder knows of panes, tabs and commands.
import type { Delivery, Done, Id, Part } from "../store/types";

/** An agent as Corgi sees it now. Never stored. */
export interface Live {
  /** The agent's id in the store: `claude:SESSION`. */
  id: Id;
  topic: Id;
  /** working: in a turn. needs: stopped at something only the user's own hand can answer there. idle: its turn is over. asleep: the session is kept but no
   * program runs, and words wake it. */
  state: "working" | "needs" | "idle" | "asleep";
  /** Corgi's own status line, "" when there is none. */
  line: string;
  mark: "thinking" | "tool" | "waiting" | "compacting" | "";
  name: string;
  provider: string;
  folder: string;
  /** When it went into this state, as far as was seen. */
  since: number;
}

export interface Start {
  /** The topic it works on, made before. */
  topic: Id;
  /** The whole first message. */
  prompt: string;
  folder: string;
  /** The workspace it opens in. Left out, the one that suits the folder. */
  workspace?: number;
  /** The name of one of the agents in the settings. */
  runner: string;
  pictures?: string[];
  /** Its part of the topic, for one that works beside another. */
  part?: Part;
  /** The agent it is a copy of, one that `copies` says yes to. Then the folder and the runner are that one's. */
  copy?: Id;
}

export interface Tabs { agents: { id: Id; topic: Id; why: string }[]; shells: { pane: number; folder: string }[] }

export interface Agents {
  /** Every agent there is, as last seen. The same array until something changed. Looking begins with the constructor. */
  now(): readonly Live[];
  /** Why they can't be seen, "" when they can. */
  trouble(): string;
  /** Calls back at every change, at most a few times a second. Returns a function that stops it. */
  watch(changed: () => void): () => void;
  /** Sends what waits in the store, each to the agent it is for; one that is gone gives way to the one on the topic now, or its session is picked up again.
   * Marks each as sent or failed. Runs one at a time; a call during one looks again after it, and it sets its own
   * retries, so it can be called at every change of the store. */
  deliver(): Promise<void>;
  /** `note` is something the user has to know or do for it to begin. */
  start(s: Start): Promise<Done<{ note: string }>>;
  /** Whether another agent can begin with all that this one knows. */
  copies(agent: Id): boolean;
  /** The files it changed lately, newest first, as far as its own session shows them. */
  changed(agent: Id): Promise<string[]>;
  /** Ends its current turn and its program. The session can be picked up again later. */
  stop(agent: Id): Promise<Done>;
  /** Ends its program and starts it again on the same session, with what is installed now: the same as sleep and waking, so nothing is typed at it. While it
   * does something this only says what (`waits`), unless `now`: then what it does is cut off. One that is asleep is woken. */
  restart(agent: Id, now: boolean): Promise<Done<{ waits: string }>>;
  /** What it does at this moment, read anew. own: its turn is over, but something it started still runs in the background. gone: it has no tab. */
  stands(agent: Id): Promise<Done<{ how: "free" | "own" | "busy" | "gone" }>>;
  /** What has a tab in Corgi and could be closed, read anew: agents, each with why it has to stay, "" when it may go, and shells in which nothing runs. */
  tabs(): Promise<Done<Tabs>>;
  /** Closes these, each only when it may go as it stands at that moment. A session can be picked up again later. */
  shut(what: { agents: Id[]; shells: number[] }): Promise<{ gone: number; stay: { agent?: Id; why: string }[] }>;
  /** Puts the user in front of its pane: Corgi shows it, and the window Corgi is in comes forward. */
  go(agent: Id): Promise<Done>;
  /** The last thing it wrote in its own session, from its transcript. */
  lastWords(agent: Id): Promise<{ text: string; at: number; ended?: boolean } | null>;
  workspaces(): { id: number; name: string; folder: string }[];
  close(): void;
}

/** How words for an agent are put, by the tools it has. In `src/words.ts`. */
export type Phrase = (d: Delivery, tools: "" | "fetch" | "whistle") => string;
