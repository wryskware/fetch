// The sidebar goes along with the cards: one that comes to the front brings its topic into sight there. Once only, so that whoever scrolls on stays where they are,
// and not while the user has a hand on the sidebar.
import { holds } from "./fold.js";

/** How long after the last touch a hand still counts as being there, and how long the list may be on its way. */
const HAND = 1500, WAY = 1000;

/** How far down the list has to be for a row to be in sight: where it is, when the row is, else with the row in the middle. `at` is how far down it is or will be in a
 * moment, `room` how much of it shows, `most` how far down it goes. */
export function bring(top, height, { at, room, most }, edge = 14) {
  if (top >= at + edge && top + height <= at + room - edge) return at;
  return Math.min(most, Math.max(0, top - Math.max(edge, (room - height) / 2)));
}

/** `side` is the sidebar, `list` what scrolls in it. `card()` is the card in front, `chat()` the chat on the screen, `row()` that card's topic in the list, and `busy()` says
 * whether something in the list is being moved or renamed. */
export function following(side, list, { card, chat, row, busy }) {
  let shown = null, touched = -Infinity, later = 0, way = { to: 0, since: -Infinity };
  for (const how of ["pointerdown", "pointermove", "wheel", "touchmove"]) side.addEventListener(how, () => { touched = Date.now(); }, { passive: true });
  const hand = () => touched + HAND - Date.now();
  /** Scrolls the list, and nothing around it, until the row is in sight. While it is still on its way to another one, what counts is where it would end. */
  function reveal(now = false) {
    const it = row();
    if (!it) return;
    const r = it.getBoundingClientRect(), at = Date.now() - way.since < WAY && way.since > touched ? way.to : list.scrollTop;
    const to = bring(r.top - list.getBoundingClientRect().top + list.scrollTop, r.height, { at, room: list.clientHeight, most: list.scrollHeight - list.clientHeight });
    if (to === at) return;
    now ||= matchMedia("(prefers-reduced-motion: reduce)").matches;
    way = { to, since: now ? -Infinity : Date.now() };
    list.scrollTo({ top: to, behavior: now ? "instant" : "smooth" });
  }
  return {
    reveal,
    /** Whether the user has a hand on the sidebar. */
    held: () => hand() > 0,
    /** Goes straight to a place of its own. */
    go(scroll) { way.since = -Infinity; scroll(); },
    /** To be called when anything may have changed. */
    follow() {
      clearTimeout(later);
      const c = card(), first = !shown, next = { chat: chat(), topic: c?.topic, id: c?.id };
      // A card that a newer report joined is still the same one.
      if (!c?.topic || (shown?.chat === next.chat && shown.topic === c.topic && holds(c, shown.id))) { shown = next; return; }
      const wait = busy() ? WAY : hand();
      if (wait > 0) { later = setTimeout(this.follow.bind(this), wait); return; }
      shown = next;
      reveal(first);
    },
  };
}
