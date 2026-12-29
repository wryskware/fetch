// A small menu at the pointer, with what can be done with the thing under it.
import { el } from "./dom.js";
import { toField } from "./small.js";

const ANEW = "It keeps its conversation and gets the tools and the version that are installed now.";
/** What can be done with an agent. `how` is what the server is asked for; without one, it is to be shown in Corgi. */
export function choices(a) {
  const show = { label: "Open in Corgi" }, cut = { how: "now", label: "Stop it and restart now", says: "What it is doing is cut off." };
  if (a.restarts === "now") return [show];
  if (a.restarts) return [show, { how: "never", label: "Don't restart it", says: `Not restarted yet: ${a.restarts}.` }, cut];
  if (a.state === "asleep") return [show, { how: "rest", label: "Wake it up", says: ANEW }];
  if (a.state === "idle") return [show, { how: "rest", label: "Restart", says: `${ANEW} Words left unsent in its tab, and timers it set for itself, are lost.` }];
  return [show, { how: "rest", label: "Restart when it's done", says: ANEW }, cut];
}

/** What can be done with a topic or a project in the sidebar. */
export const things = (x, project) => [
  { does: "rename", label: "Rename", says: project ? "Only its name in Fetch. Its folders stay as they are, and new work there still lands here." : "The name you give it stays." },
  ...(project && x.id ? [{ does: "plan", label: "New plan", says: "Think something through before anybody builds it." }] : []),
  ...(!project && !x.done && x.kind !== "plan" ? [{ does: "plan", label: "Plan", says: "Think through what comes next here, before anybody builds it." }] : []),
  ...(project ? [{ does: "folders", label: "Folders", says: "Which ones it has, and where its new work starts." }] : []),
  { does: "star", label: x.star ? "Take the star away" : "Give it a star", says: x.star ? "" : "It stays on top and in sight." },
  ...(project ? [] : [x.done ? { does: "bring", label: "Bring it back", says: "It was archived. It gets the agent it had." } : { does: "archive", label: "Archive", says: "It leaves the sidebar, and its agent's tab closes. Nothing is deleted." }]),
];

let shut = null;
export const closeMenu = () => shut?.();
/** Opens at a point of the window. Closes on a choice, on Escape, on a click elsewhere, and when what is under it moves away. */
export function menu(x, y, name, items, pick) {
  shut?.();
  const back = document.activeElement, buttons = items.map(i => el("button", { type: "button", role: "menuitem", tabIndex: -1, onclick: () => { close(); pick(i); } }, i.label, i.says && el("small", {}, i.says)));
  const box = el("div", { id: "choices", role: "menu", "aria-label": name }, el("p", { role: "presentation" }, name), buttons), away = new AbortController();
  function close(e) {
    // Inside it, a press is a choice; and a blur counts when the window has it, not something in the page.
    if ((e?.type === "pointerdown" && box.contains(e.target)) || (e?.type === "blur" && e.target !== window)) return;
    if (shut !== close) return;
    shut = null;
    away.abort();
    // A click elsewhere has its own idea of where the keyboard goes.
    if (box.contains(document.activeElement) && e?.type !== "pointerdown") back?.isConnected ? back.focus({ preventScroll: true }) : toField(document.getElementById("input"));
    box.remove();
  }
  shut = close;
  box.addEventListener("contextmenu", e => e.preventDefault());
  box.addEventListener("keydown", e => {
    const at = buttons.indexOf(document.activeElement), to = { ArrowDown: at + 1, ArrowUp: at < 0 ? buttons.length - 1 : at - 1, Home: 0, End: buttons.length - 1 }[e.key];
    // What the page does with a key is not meant while the menu is open.
    e.stopPropagation();
    if (to !== undefined) { e.preventDefault(); buttons[(to + buttons.length) % buttons.length].focus(); }
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); close(); }
  });
  for (const type of ["pointerdown", "wheel", "resize", "blur"]) addEventListener(type, close, { capture: true, passive: true, signal: away.signal });
  document.body.append(box);
  const r = box.getBoundingClientRect(), edge = 8;
  box.style.left = `${Math.max(edge, Math.min(x, innerWidth - r.width - edge))}px`;
  box.style.top = `${Math.max(edge, y + r.height + edge > innerHeight ? y - r.height : y)}px`;
  box.tabIndex = -1;
  box.focus({ preventScroll: true });
}
