//! Agents whose session still has Whistle's tools go on writing cards into its folder. This brings them in, by the same mapping as the
//! import, until none is left; then it is deleted. It only reads there.
import { join } from "node:path";
import { bring } from "../import/import";
import { listed, readCard, readTopic, WHERE, type OldCard, type OldTopic } from "../import/old";
import type { Source } from "./types";

const EVERY_MS = 1000;

export const whistle = (dir: string): Source => ({
  name: "whistle",
  start({ store, log, signal }) {
    /** Each file as it was when it was last brought in. */
    let marks = new Map<string, string>(), trouble = "";
    const topics = new Map<string, OldTopic>();

    const look = () => {
      const now = new Map<string, string>(), cards = new Map<string, OldCard>();
      let read = 0, broken = 0;
      const changed = (f: { path: string; mark: string }) => { now.set(f.path, f.mark); return marks.get(f.path) !== f.mark && !!++read; };
      // Cards first: one that is filed between the two then finds its topic.
      for (const where of WHERE) for (const f of listed(join(dir, where))) if (changed(f)) {
        const c = readCard(f.path, where), twin = c && cards.get(c.id);
        if (!c) broken++;
        else if (!twin || c.messages.length >= twin.messages.length) cards.set(c.id, c);
      }
      for (const f of listed(join(dir, "topics"))) if (changed(f)) { const t = readTopic(f.path); if (t) topics.set(t.id, t); else broken++; }
      if (read) {
        const n = bring(store, { cards: [...cards.values()].sort((a, b) => a.created - b.created), topics: [...topics.values()] });
        if (broken || n.changed || Object.values(n.added).some(Boolean)) log(`whistle: ${n.added.questions} questions, ${n.added.reports} reports, ${n.added.messages} lines, ${n.changed} changed${broken ? `, ${broken} files that can't be read` : ""}`);
      }
      // Only now: what could not be brought in is tried again. A file caught half written has another mark once it is whole.
      marks = now;
    };

    const tick = () => {
      if (signal.aborted) return;
      try { look(); trouble = ""; }
      catch (e) {
        const why = (e as Error).name + ((e as { code?: string }).code ? ` ${(e as { code?: string }).code}` : "");
        if (why !== trouble) log(`whistle: could not bring in what is new (${why})`);
        trouble = why;
      }
      timer = setTimeout(tick, EVERY_MS);
    };
    let timer = setTimeout(tick, 0);
    signal.addEventListener("abort", () => clearTimeout(timer));
  },
});
