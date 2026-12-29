// What to call the user for, and in which words. Only rules, which touch nothing of the page, so that they can be tried by themselves; `alarm.js` does it.

/** How it is before anything was chosen: both ways are off. */
export const FIRST = { notify: false, sound: false, questions: true, work: false, briefs: false, clear: true };
/** The choices as the browser kept them. What is missing or odd is as it is at first. */
export function choicesFrom(kept) {
  let v = null;
  try { v = JSON.parse(kept); } catch {}
  return Object.fromEntries(Object.entries(FIRST).map(([k, normal]) => [k, typeof v?.[k] === "boolean" ? v[k] : normal]));
}

/** All in the page's state that could call: { id, kind, topic, chat, text, at }. A question the user read as a planner wrote it doesn't, nor a snoozed card; once its time is up it calls again, `told` as another. `chat` is where it stands besides the main chat; an act that waits for a
 * yes, and a brief, stand in that one only. */
export function callers(view) {
  if (!view) return [];
  const known = id => view.topics.some(t => t.id === id), at = id => (known(id) ? id : ""), cards = view.reports ?? [], put = new Set(cards.filter(r => r.later || r.back).map(r => r.id));
  const kind = r => (r.urgent ? "urgent" : "report");
  return [
    ...view.holds.map(h => ({ id: h.id, kind: "hold", topic: at(h.topic), chat: at(h.in), text: h.why, at: 0 })),
    ...view.queue.filter(q => !q.later && (!q.read || q.back)).map(q => ({ id: q.id, kind: "question", topic: at(q.topic), chat: at(q.topic), text: q.question, at: 0, ...(q.back && { told: `${q.id} ${q.back}` }) })),
    ...cards.filter(r => r.back && !r.later).map(r => ({ id: r.id, kind: kind(r), topic: at(r.topic), chat: at(r.topic), text: r.text, at: r.back, told: `${r.id} ${r.back}` })),
    ...view.main.entries.filter(e => !e.gone && !put.has(e.id) && (e.who === "report" || (e.who === "fetch" && e.brief))).map(e => ({ id: e.id, kind: e.who === "fetch" ? "brief" : kind(e), topic: at(e.topic), chat: e.who === "fetch" ? "" : at(e.topic), text: e.text, at: e.at })),
  ];
}
const ASKS = new Set(["question", "hold"]);
/** What needs the user, against what is only finished. They sound different. */
export const pressing = x => ASKS.has(x.kind) || x.kind === "urgent";
/** Whether the user chose to be called for it. */
export const wanted = (x, c) => (x.kind === "brief" ? c.briefs : x.kind === "report" ? c.work : c.questions || (x.kind === "urgent" && c.work));
/** Whether somebody who looks at this chat sees it. */
export const seenIn = (x, chat) => chat === x.chat || (!chat && x.kind !== "hold");

/** What came between two states of the page. With none before, all of it was there already. A line from before where the last state began is an old one
 * that changed. */
export function arrived(before, now) {
  if (!before) return [];
  // One that is no longer snoozed is only new when time brought it back.
  const had = new Set(callers(before).map(x => x.id)), slept = new Set((before.reports ?? []).filter(r => r.later).map(r => r.id));
  return callers(now).filter(x => !had.has(x.id) && (x.told || !slept.has(x.id)) && (ASKS.has(x.kind) || x.at >= before.main.floor));
}
/** Those that still stand: a question that was settled doesn't, and nothing that was snoozed. */
export function standing(list, view) {
  const open = new Set([...view.queue.filter(q => !q.later), ...view.holds].map(x => x.id));
  const put = new Set((view.reports ?? []).filter(r => r.later).map(r => r.id));
  return list.filter(x => (ASKS.has(x.kind) ? open.has(x.id) : !put.has(x.id)));
}

/** Whether a notification has done its work: all it asked is settled, or it asked nothing and `looks` shows all of it. */
export function over(list, view, looks) {
  const asks = list.filter(x => ASKS.has(x.kind));
  return (asks.length > 0 && !standing(asks, view).length) || list.every(x => looks.some(chat => seenIn(x, chat)));
}

const PHRASE = { question: ["a question for you", "questions for you"], hold: ["a yes or no for you", "yes or no questions for you"], urgent: ["an urgent report", "urgent reports"], report: ["a report", "reports"], brief: ["a brief", "briefs"] };
/** The first line with words in it, without its marks. */
const plain = text => (text.split("\n").find(l => /[\p{L}\p{N}]/u.test(l)) ?? "").replace(/^\s*(#{1,6}|[-*•+]|\d+[.)])\s+/, "").replace(/\*\*|`/g, "").trim();
const short = (text, most) => (text.length <= most ? text : text.slice(0, most).replace(/\s+\S*$/, "") + "…");
/** One notification for all of it, however much it is. `titleOf` names a topic. */
export function wording(list, titleOf) {
  const parts = Object.entries(PHRASE).flatMap(([kind, [one, more]]) => { const n = list.filter(x => x.kind === kind).length; return n ? [n === 1 ? one : `${n} ${more}`] : []; });
  const title = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0], sorted = [...list].sort((a, b) => pressing(b) - pressing(a)), room = list.length > 1 ? 80 : 200;
  const lines = sorted.slice(0, 4).map(x => [x.topic && titleOf(x.topic), short(plain(x.text), room)].filter(Boolean).join(": "));
  return { title: title[0].toUpperCase() + title.slice(1), body: [...lines, ...(sorted.length > 4 ? [`and ${sorted.length - 4} more`] : [])].join("\n") };
}
/** Where a click on it leads: the chat all of it stands in, else the main one; and there to what needs the user first. */
export function placeOf(list) {
  const first = list.find(pressing) ?? list[0], chat = list.every(x => x.chat === first.chat) || first.kind === "hold" ? first.chat : "";
  return { chat, id: first.id };
}
