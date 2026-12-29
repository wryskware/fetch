// What the page needs to be used on a phone: a room that ends where the keyboard begins, a long press where the browser has none, and a panel that goes away again.

/** A phone, upright or on its side: a finger is all there is, and little room. A tablet on its side is wider, also while its keyboard is up. */
const PHONE = "(hover: none) and (pointer: coarse) and (max-width: 860px), (hover: none) and (pointer: coarse) and (max-width: 1000px) and (max-height: 500px)";
export const onPhone = () => matchMedia(PHONE).matches;
/** Puts the keyboard's place into a field, as after a click that leaves nothing else to do. On a phone that would bring up a keyboard over half of the page, so there the user taps the field. */
export function toField(field) { if (field && !onPhone()) field.focus(); }
/** Lets the keyboard of a phone go. */
export function restKeys() { if (onPhone() && document.activeElement?.matches("input, textarea")) document.activeElement.blur(); }

/** The part of the window the user sees: how far down it begins, how high it is, and whether a keyboard takes the rest. `seen` is the browser's visual viewport and `high` the
 * window's own height. Null while the page is zoomed by two fingers, as that takes nothing away. */
export function roomOf(seen, high) {
  if (Math.abs(seen.scale - 1) > .02) return null;
  return { top: Math.max(0, Math.round(seen.offsetTop)), high: Math.round(seen.height), keys: high - seen.height > 120 };
}
/** Keeps the page as high as what the user sees of it. The style sheet uses it on a phone only. */
export function followRoom() {
  const seen = window.visualViewport, root = document.documentElement;
  if (!seen) return;
  const look = () => {
    const r = roomOf(seen, Math.max(innerHeight, root.clientHeight));
    if (!r) return;
    root.style.setProperty("--from", `${r.top}px`);
    root.style.setProperty("--high", `${r.high}px`);
    root.classList.toggle("keys", r.keys);
  };
  for (const what of ["resize", "scroll"]) seen.addEventListener(what, look);
  // An iPhone doesn't always say that its keyboard has gone.
  addEventListener("focusout", () => setTimeout(look, 400));
  look();
}

const LONG = 500, STILL = 10;
/** Safari on an iPhone or iPad tells the page nothing of a long press. This makes it what it is elsewhere: a right-click. */
export function longPress(box) {
  let timer = 0, from = null;
  const off = () => { clearTimeout(timer); from = null; };
  box.addEventListener("pointerdown", e => {
    off();
    if (e.pointerType !== "touch" || !e.isPrimary || e.target.matches("input, textarea")) return;
    const { target, clientX, clientY } = from = e;
    timer = setTimeout(() => {
      off();
      // Letting go is no click on what lies there.
      const stop = e => { e.preventDefault(); e.stopPropagation(); }, over = () => setTimeout(() => removeEventListener("click", stop, true), 60);
      addEventListener("click", stop, true);
      for (const what of ["pointerup", "pointercancel"]) addEventListener(what, over, { once: true, capture: true });
      target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX, clientY }));
    }, LONG);
  });
  box.addEventListener("pointermove", e => { if (from && Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) > STILL) off(); });
  for (const what of ["pointerup", "pointercancel"]) box.addEventListener(what, off);
}

/** Whether a finger that went this far pushed the panel out to the left. */
export const pushedOut = (dx, dy) => dx < -56 && Math.abs(dx) > 2 * Math.abs(dy);
/** The side panel where it lies over the page. `button` opens it; its own button, a tap beside it and a push to the left close it. */
export function sidePanel({ side, button, shut, shade }) {
  let from = null;
  const isOpen = () => side.classList.contains("open");
  const open = on => {
    if (on === isOpen()) return;
    if (on) restKeys();
    side.classList.toggle("open", on);
    button.setAttribute("aria-expanded", String(on));
    shade.hidden = !on;
  };
  button.addEventListener("click", () => open(!isOpen()));
  for (const b of [shut, shade]) b.addEventListener("click", () => open(false));
  side.addEventListener("touchstart", e => { from = e.touches.length === 1 ? e.touches[0] : null; }, { passive: true });
  // A second finger may have come down beside the panel, which only shows here.
  side.addEventListener("touchmove", e => { if (e.touches.length > 1) from = null; }, { passive: true });
  side.addEventListener("touchend", e => {
    const to = e.changedTouches[0], was = from;
    from = null;
    if (was && isOpen() && pushedOut(to.clientX - was.clientX, to.clientY - was.clientY)) open(false);
  });
  side.addEventListener("touchcancel", () => { from = null; });
  return { open, isOpen };
}
