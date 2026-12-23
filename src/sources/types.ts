//! A source looks at something outside Fetch and brings in tasks, messages or questions. The core knows no source by name.
import type { Live } from "../agents/types";
import type { Store } from "../store/store";
import type { News } from "../wakes";

export interface Outside {
  store: Store;
  /** The agents as Corgi sees them now. */
  live(): readonly Live[];
  /** News an agent may be waiting for. It gets it from Fetch when nothing else tells it. The same key counts once. */
  news(n: News): void;
  /** That is no longer so, and need not be told any more. */
  over(key: string): void;
  /** What a source said about itself, for `~/.local/state/fetch/fetch.log`. Never words of the user or of an agent. */
  log(line: string): void;
  /** Aborted when Fetch ends. */
  signal: AbortSignal;
}
export interface Source {
  name: string;
  /** Starts looking and returns at once. It minds its own timers, never throws later, and stops at the signal. */
  start(o: Outside): void;
}
