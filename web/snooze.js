// Snoozed cards: until when one can be put away, how that is said, and the list of them.
import { el } from "./dom.js";

const HOUR = 36e5, MORNING = 9, EVENING = 18;
/** That hour of the day, `days` after the one `at` is in. */
const day = (at, hour, days = 0) => { const d = new Date(at); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour).getTime(); };
/** The next morning that isn't about to begin. */
const morning = now => [0, 1].map(n => day(now, MORNING, n)).find(at => at - now >= 4 * HOUR);

/** What there is to choose from. The usual one is what a plain "Not now" means. */
export function times(now = Date.now()) {
  const evening = day(now, EVENING), week = day(now, MORNING, 7);
  return [
    { label: "For an hour", until: now + HOUR },
    ...(evening - now >= 2 * HOUR ? [{ label: "Until this evening", until: evening }] : []),
    { label: "Until the morning", until: morning(now), usual: true },
    { label: "For a week", until: week },
  ];
}
export const usual = now => times(now).find(t => t.usual).until;

/** When it is back, as one would say it: "at 14:20", "tomorrow at 09:00", "on Wed 30 Dec at 09:00". */
export function when(until, now = Date.now()) {
  const d = new Date(until), at = `at ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (until < day(now, 0, 1)) return at;
  if (until < day(now, 0, 2)) return `tomorrow ${at}`;
  return `on ${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "")} ${at}`;
}

/** When something was: "at 14:20", "yesterday at 09:00", "on Mon 21 Dec at 09:00". */
export const was = (at, now = Date.now()) => (at >= day(now, 0) ? when(at, now) : at >= day(now, 0, -1) ? `yesterday ${when(at, at)}` : when(at, 0));
/** The same for a list, where it stands before what was: "14:20", "Mon 09:00", "14 Dec". */
export const briefly = (at, now = Date.now()) => { const d = new Date(at), clock = when(at, at).slice(3); return at >= day(now, 0) ? clock : at >= day(now, 0, -6) ? `${d.toLocaleDateString("en-GB", { weekday: "short" })} ${clock}` : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }); };

/** The first line of a card that has words, without its marks. */
export const gist = text => (text.split("\n").find(l => /[\p{L}\p{N}]/u.test(l)) ?? "").replace(/^\s*(#{1,6}|[-*•+]|\d+[.)])\s+/, "").replace(/\*\*|`/g, "").trim();

/** The rows of the list, for `morph`: a press is told by `data-look`, or by `data-wake`, which is empty for all of them. */
export function drawSnoozed(list, titleOf, colour, now = Date.now()) {
  return [
    el("h3", { "data-key": "title" }, "Snoozed"),
    ...list.map(q => el("div", { class: "snoozed", "data-key": q.id, style: `--t:${colour(q.topic)}` },
      el("button", { type: "button", "data-look": q.id, title: "Look at it. It stays snoozed" }, el("span", {}, el("i"), titleOf(q.topic)), el("b", {}, gist(q.question ?? q.text)), el("small", {}, `${q.report ? "A report. " : ""}Back ${when(q.later, now)}`)),
      el("button", { type: "button", class: "quiet", "data-wake": q.id }, "Bring back"))),
    list.length > 1 && el("button", { type: "button", class: "quiet", "data-key": "all", "data-wake": "" }, "Bring all back"),
  ].filter(Boolean);
}
