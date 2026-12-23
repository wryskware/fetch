//! What happened on an old card, told as separate things: questions with their forms and ends, reports, and words. A card held several
//! rounds in one conversation, and whether it asked something was worked out from who spoke last and from question marks. That guess is
//! made here, as the old Fetch made it, and nowhere else.
import type { Asked, Id, Option, Settled } from "../store/types";
import type { OldCard, OldMessage } from "./old";

type Form = Omit<Asked, "rev">;
export type Event = { id: Id; at: number } & (
  /** `alone`: only while the card is still open, for words that may be in the log already as something said. */
  | { do: "ask"; follows: Id; form: Form; open: boolean }
  | { do: "change"; question: Id; form: Form }
  | { do: "settle"; question: Id; how: Settled["how"]; asked: string; option: string; words: string; pictures: string[]; raw: string }
  /** `card` is the question it was said on, or the old card. */
  | { do: "say"; who: "you" | "fetch" | "agent"; kind: "said" | "report" | "act"; card: Id; to: Id; text: string; pictures: string[]; files: string[]; data: Record<string, unknown> });

/** The old card behind an id made here: `CARD.2` is its second question, `CARD#5` its fifth message. */
export const cardOf = (id: Id): Id => id.replace(/[.#].*$/, "");

/** How the user closed a card without a word. */
export const closes = (m: OldMessage) => m.from === "note" && /^(dismissed|closed) by you/.test(m.text);
const isQuestion = (text: string) => /\?["')*_\s]*$/.test(text);

/** An answer went out as the option's whole line, with the user's own words after a dash. */
function taken(options: Option[], text: string): [option: string, words: string] {
  for (const o of options) for (const t of [`${o.label}: ${o.line}`, o.label]) {
    if (text === t) return [o.label, ""];
    if (text.startsWith(t + " — ")) return [o.label, text.slice(t.length + 3)];
  }
  return ["", text];
}

/** `settled` tells when a question was settled in the new store, and whether that was done there and not brought in from the old files. After
 * one done there, an agent asks only with choices, as in the store itself: everything else it says is news. */
export function eventsOf(c: OldCard, settled: (question: Id) => { at: number; here: boolean } | null = () => null): Event[] {
  const out: Event[] = [], X = c.id, over = c.where !== "open";
  let q: { id: Id; form: Form } | null = null, questions = 1, before: Id = "", heard: Id = "", first = c.byAgent, strict = false, shown: string[] = [];
  const data = { ...(c.offer && { offer: { title: c.offer.title, doc: c.offer.doc, brief: c.offer.brief }, ...(c.offer.taken && { taken: c.offer.taken }) }), ...(c.web && { web: c.web }) };
  const say = (id: Id, at: number, who: "you" | "fetch" | "agent", kind: "said" | "report" | "act", m: { text: string; pictures: string[]; files: string[] }, more: Record<string, unknown> = {}) =>
    out.push({ do: "say", id, at, who, kind, card: q?.id ?? X, to: who === "agent" && kind === "report" && id !== X ? heard || X : "", text: m.text, pictures: m.pictures, files: m.files, data: more });
  const settle = (id: Id, at: number, how: Settled["how"], m: { text: string; pictures: string[] }) => {
    const [option, words] = taken(q!.form.options, m.text);
    out.push({ do: "settle", id, at, question: q!.id, how, asked: q!.form.text, option, words, pictures: m.pictures, raw: m.text });
    before = q!.id;
    q = null;
  };

  if (c.byAgent && c.kind !== "report" && !c.shipped) {
    q = { id: X, form: { at: c.created, text: c.text, options: c.options, pick: c.pick, pictures: c.pictures, files: c.files } };
    out.push({ do: "ask", id: X, at: c.created, follows: "", form: q.form, open: !over });
  } else say(X, c.created, c.byAgent ? "agent" : "you", c.byAgent ? "report" : "said", c, { ...data, ...(c.shipped && { shipped: { options: c.options, pick: c.pick } }) });

  c.messages.forEach((m, i) => {
    const id = `${X}#${m.n}`, end = q && settled(q.id);
    if (end && end.at < m.at) { before = q!.id; q = null; first = false; strict = end.here; shown = []; }
    if (m.from === "agent") {
      const asks = !!m.options.length || (!first && !strict && !q?.form.options.length && isQuestion(m.text));
      if (!asks && !q) shown.push(...m.pictures);
      if (!q && asks) {
        q = { id: `${X}.${++questions}`, form: { at: m.at, text: m.text, options: m.options, pick: m.pick, pictures: m.pictures.length ? m.pictures : shown, files: m.files } };
        out.push({ do: "ask", id: q.id, at: m.at, follows: before, form: q.form, open: !over });
        return;
      }
      if (q && (asks || m.pictures.length || m.files.length)) {
        // New choices for the card's own question leave its words as they are. New pictures replace the old ones, as in the store.
        const fresh = !!m.options.length, had: Form = q.form;
        q.form = { at: m.at, text: asks && q.id !== X ? m.text : had.text, options: fresh ? m.options : had.options, pick: fresh ? m.pick : had.pick,
          pictures: m.pictures.length ? m.pictures : had.pictures, files: m.files.length ? m.files : had.files };
        out.push({ do: "change", id, at: m.at, question: q.id, form: q.form });
      }
      say(id, m.at, "agent", q ? "said" : "report", m);
    } else if (m.from === "owner") {
      // Words that never arrived leave the question open, unless the card went on or was closed on them.
      const counts = m.reached || over || (!c.yours && i === c.messages.length - 1);
      if (q && counts) settle(id, m.at, "answered", m);
      else say(id, m.at, "you", "said", m, m.reached ? {} : { reached: false });
      heard = id;
      if (counts) { first = strict = false; shown = []; }
    } else if (closes(m)) {
      if (q) settle(id, m.at, "closed", { text: "", pictures: [] });
      first = strict = false;
      shown = [];
    } else if (m.text.trim()) say(id, m.at, "fetch", m.from === "note" ? "act" : "said", m, m.from === "note" ? { state: "done" } : {});
  });
  if (q && over) settle(`${(q as { id: Id }).id}#end`, c.ended, c.where === "withdrawn" ? "withdrawn" : "closed", { text: "", pictures: [] });
  return out;
}
