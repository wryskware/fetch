//! What is new, in the words of `CHANGES.md`, and which of it the user has not seen yet.
import { readFileSync } from "node:fs";
import type { Store } from "./store/store";

export interface Change { /** As 2026-12-22. */ day: string; title: string; text: string }

/** The lines of the file, in its order. Anything that is not written as one is left out; a test says so of our own. */
export function changesIn(file: string): Change[] {
  const all: Change[] = [];
  let day = "";
  // A line that goes on in the next, indented, is one.
  for (const line of file.replace(/\r/g, "").replace(/\n[ \t]+(?=\S)/g, " ").split("\n")) {
    const one = /^- \*\*(.+?)\.?\*\*\s*(\S.*?)\s*$/.exec(line);
    // Under a day that is written wrongly there is none, rather than the one above it.
    if (/^#/.test(line)) day = /^## (\d{4}-\d\d-\d\d)\s*$/.exec(line)?.[1] ?? "";
    else if (one && day) all.push({ day, title: one[1]!, text: one[2]! });
  }
  return all;
}

/** Read once, as the page is: what is new in a version that is only on the disk is told when that version runs. */
export class Changes {
  readonly all: Change[] = [];
  constructor(private readonly store: Store, path: string) {
    // A list that can't be read is no reason not to start.
    try { this.all = changesIn(readFileSync(path, "utf8")); } catch {}
    // To somebody new all of it is new, so none is told. Who was here before there was a list hears of the newest.
    if (this.all.length && !this.seen()) this.keep(this.all.slice(store.empty() ? 0 : 1));
  }
  private seen() { return this.store.kept<string[] | null>("changes-seen", null); }
  private keep(list: Change[]) { this.store.keep("changes-seen", [...new Set([...(this.seen() ?? []), ...list.map(c => c.title)])]); }
  fresh(): Change[] { const seen = new Set(this.seen()); return this.all.filter(c => !seen.has(c.title)); }
  /** The user has seen these. Only what the page showed: another may have come with a newer version meanwhile. */
  saw(titles: string[]) { this.keep(this.all.filter(c => titles.includes(c.title))); }
}
