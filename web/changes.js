// What is new, after an update: a list above the chat that stays until it is put away. It takes neither the keyboard nor the place of a card.
import { el } from "./dom.js";
import { inline } from "./markdown.js";

export const listed = list => el("ul", { class: "changes" }, list.map(c => el("li", {}, el("b", {}, /[?!]$/.test(c.title) ? `${c.title} ` : `${c.title}. `), inline(c.text))));

/** All of it under its days, newest first as it came. */
export const byDay = list => [...Map.groupBy(list, c => c.day)].map(([day, of]) => [el("h4", {}, new Date(`${day}T12:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })), listed(of)]);

/** Draws those that are new into `box`. `saw(titles)` is told once they are put away. */
export function drawChanges(box, list, saw) {
  const key = JSON.stringify(list);
  box.hidden = !list.length;
  if (box.dataset.shows === key) return; // Drawn anew, it would lose its place and the keyboard's.
  box.dataset.shows = key;
  box.replaceChildren(...(list.length ? [el("header", {}, el("h3", {}, "What's new"), el("button", { type: "button", class: "quiet", onclick: () => saw(list.map(c => c.title)) }, "Got it")), listed(list)] : []));
}
