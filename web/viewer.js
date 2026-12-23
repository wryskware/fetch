// A picture at full size, to zoom and to move. The place of a picture is `{ z, x, y }`: how many times larger than when it all fits, and how far its middle
// is from the middle of the room.
import { address } from "./dom.js";

const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
export const FITS = { z: 1, x: 0, y: 0 };
/** How far a picture can be zoomed: until each of its own pixels takes eight, and at least to four times what fits. */
export const most = (shown, own) => Math.max(4, own ? (8 * own) / shown : 0);

/** The place after what lay under `from` came to lie under `to`, `by` times as large. `room` and `size` are the width and height of the window and of the
 * picture as it fits. No edge of the picture comes further in than the room's own, and along a side that has room to spare it stays in the middle. */
export function placed(at, { from = { x: 0, y: 0 }, to = from, by = 1 }, room, size, max) {
  // On the way out the last hair counts as all of it: steps out and in don't cancel to the last digit.
  const next = clamp(at.z * by, 1, max), z = by < 1 && next < 1.01 ? 1 : next, k = z / at.z, hold = (n, side) => { const over = Math.max(0, (size[side] * z - room[side]) / 2); return clamp(n, -over, over) || 0; };
  return { z, x: hold(to.x - (from.x - at.x) * k, "w"), y: hold(to.y - (from.y - at.y) * k, "h") };
}

/** How much a turn of the wheel zooms. Two fingers on a touchpad come as a wheel with Ctrl held, in small steps. */
export const wheeled = e => Math.exp(-clamp(e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1) * (e.ctrlKey ? 0.01 : 0.002), -0.4, 0.4));

const STEP = 1.4, MOVE = 80;
const middle = ps => ({ x: ps.reduce((n, p) => n + p.x, 0) / ps.length, y: ps.reduce((n, p) => n + p.y, 0) / ps.length });
const spread = ps => (ps.length > 1 ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) : 0);

/** `box` is the dialog. Its `look(list, i)` opens one of some pictures, and `key(e)` takes a key while it is open. */
export function viewer(box) {
  const find = name => box.querySelector(`[data-is=${name}]`), room = find("room"), img = find("shown"), says = find("says"), size = find("size");
  let album = [], nth = 0, at = FITS, own = "", down = new Map(), grip = null, moved = false, onIt = false;

  const place = e => { const r = room.getBoundingClientRect(); return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 }; };
  const max = () => most(img.offsetWidth, img.naturalWidth);
  const draw = (soft = false) => {
    img.classList.toggle("soft", soft);
    img.style.transform = at.z === 1 ? "" : `translate(${at.x}px, ${at.y}px) scale(${at.z})`;
    room.classList.toggle("near", at.z > 1);
    size.textContent = `${Math.round((img.naturalWidth ? (img.offsetWidth * at.z) / img.naturalWidth : at.z) * 100)}%`;
    for (const [b, off] of [[find("out"), at.z === 1], [size, at.z === 1], [find("in"), at.z >= max()]]) {
      if (off && b === document.activeElement) room.focus(); // One that is off can't keep the keyboard's place.
      b.disabled = off;
    }
  };
  /** Where it and the fingers are now. A move is measured from here and not from the last one, so that small steps don't add up to something. */
  const hold = () => { grip = { since: at, was: [...down.values()] }; };
  const go = (how, soft, since) => {
    if (!img.offsetWidth) return; // Not loaded yet.
    at = placed(since ?? at, how, { w: room.clientWidth, h: room.clientHeight }, { w: img.offsetWidth, h: img.offsetHeight }, max());
    draw(soft);
    if (!since) hold();
  };
  const fit = soft => { at = FITS; draw(soft); hold(); };
  /** From all of it to its own size, or to twice what fits when that is no closer, and back. */
  const toggle = p => (at.z > 1 ? fit(true) : go({ from: p, by: Math.max(2, img.naturalWidth / img.offsetWidth || 0) }, true));

  const turn = by => {
    nth = (nth + by + album.length) % album.length;
    img.src = address("picture", album[nth]);
    img.alt = album[nth].name;
    says.textContent = `${album[nth].name}${album.length > 1 ? `, ${nth + 1} of ${album.length}. ← and → for the others` : ""}`;
  };
  // Of two pictures of one size the second opens at the same place, to compare them there.
  img.addEventListener("load", () => {
    const now = `${img.naturalWidth} ${img.naturalHeight}`;
    if (!img.naturalWidth || now !== own) at = FITS;
    own = now;
    go({});
  });

  room.addEventListener("wheel", e => { e.preventDefault(); if (e.deltaY) go({ from: place(e), by: wheeled(e) }); }, { passive: false });
  room.addEventListener("pointerdown", e => {
    if (e.button) return;
    if (!down.size) { const r = img.getBoundingClientRect(); moved = false; onIt = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; }
    else moved = true;
    down.set(e.pointerId, { ...place(e), began: place(e) });
    hold();
    room.setPointerCapture(e.pointerId);
  });
  room.addEventListener("pointermove", e => {
    const p = down.get(e.pointerId), to = p && place(e);
    // A hand is never quite still in a click.
    if (!p || (!moved && Math.hypot(to.x - p.began.x, to.y - p.began.y) < 5)) return;
    moved = true;
    down.set(e.pointerId, { ...to, began: p.began });
    const { since, was } = grip, is = [...down.values()];
    room.classList.add("held");
    go({ from: middle(was), to: middle(is), by: spread(was) ? spread(is) / spread(was) : 1 }, false, since);
  });
  const up = e => {
    if (!down.delete(e.pointerId)) return;
    if (down.size) return hold();
    if (at.z < 1.02 && at.z > 1) fit(true);
    room.classList.remove("held");
    if (e.type === "pointerup" && !moved && onIt) toggle(place(e));
  };
  room.addEventListener("pointerup", up);
  room.addEventListener("pointercancel", up);
  // Closing waits for the click: it would fall on the page below if the view were gone by then. Zooming doesn't, since a tap right after a swipe has none.
  room.addEventListener("click", () => { if (!moved && !onIt) box.close(); });
  img.addEventListener("dragstart", e => e.preventDefault());
  find("in").addEventListener("click", () => go({ by: STEP }, true));
  find("out").addEventListener("click", () => go({ by: 1 / STEP }, true));
  size.addEventListener("click", () => fit(true));
  find("close").addEventListener("click", () => box.close());
  box.addEventListener("close", () => { down.clear(); room.classList.remove("held"); own = ""; });
  addEventListener("resize", () => { if (box.open) go({}); });

  return {
    look(list, i) { album = list; nth = i; own = ""; fit(false); if (!box.open) box.showModal(); turn(0); },
    key(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const way = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (way && (e.shiftKey || way[1] || album.length < 2)) go({ to: { x: way[0] * MOVE, y: way[1] * MOVE } }, true);
      else if (way) turn(-way[0]);
      else if (e.key === "+" || e.key === "=") go({ by: STEP }, true);
      else if (e.key === "-") go({ by: 1 / STEP }, true);
      else if (e.key === "0") fit(true);
      else return;
      e.preventDefault();
    },
  };
}
