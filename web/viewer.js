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

/** Whether a finger that let go after `dx` turns to the next picture: it went a good part of the room's width, or was quick and not on its way back. `speed` is in pixels a millisecond. */
export const turns = (dx, speed, width) => Math.abs(dx) > width * 0.3 || (Math.abs(dx) > 24 && Math.abs(speed) > 0.35 && Math.sign(speed) === Math.sign(dx));

const STEP = 1.4, MOVE = 80, GAP = 24, RECENT = 100;
const middle = ps => ({ x: ps.reduce((n, p) => n + p.x, 0) / ps.length, y: ps.reduce((n, p) => n + p.y, 0) / ps.length });
const spread = ps => (ps.length > 1 ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) : 0);

/** `box` is the dialog. Its `look(list, i)` opens one of some pictures, each with its `src` when that isn't the usual one, and `key(e)` takes a key while it is open. */
export function viewer(box) {
  const find = name => box.querySelector(`[data-is=${name}]`), room = find("room"), says = find("says"), size = find("size");
  // Three pictures take turns: the one that is looked at, and those before and after it, which are loaded ahead. From another computer that takes a
  // moment, and a finger would pull in an empty one.
  let img = find("shown"), sides = { [-1]: find("before"), 1: find("after") }, album = [], nth = 0, at = FITS, own = "", down = new Map(), grip = null, moved = false, onIt = false;
  const loaded = new Set();
  /** A swipe under way: how far the finger went, which way the picture is that it pulls in, and the last moves with their times. */
  let swipe = null, alone = false;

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
    if (!loaded.has(img)) return;
    at = placed(since ?? at, how, { w: room.clientWidth, h: room.clientHeight }, { w: img.offsetWidth, h: img.offsetHeight }, max());
    draw(soft);
    if (!since) hold();
  };
  const fit = soft => { at = FITS; draw(soft); hold(); };
  /** From all of it to its own size, or to twice what fits when that is no closer, and back. */
  const toggle = p => (at.z > 1 ? fit(true) : go({ from: p, by: Math.max(2, img.naturalWidth / img.offsetWidth || 0) }, true));

  const next = by => (nth + by + album.length) % album.length;
  // Until it has loaded the browser would go on showing the one it had before.
  const put = (into, i) => { loaded.delete(into); into.style.visibility = "hidden"; into.src = album[i].src ?? address("picture", album[i]); into.alt = album[i].name; };
  const tell = () => {
    says.textContent = `${album[nth].name}${album.length > 1 ? `, ${nth + 1} of ${album.length}` : ""}`;
    for (const way of ["back", "on"]) find(way).hidden = album.length < 2;
  };
  const hide = () => { for (const p of [sides[-1], sides[1]]) { p.hidden = true; p.style.transform = ""; } };
  const measure = () => (loaded.has(img) ? `${img.naturalWidth} ${img.naturalHeight}` : "");
  /** Of two pictures of one size the second opens at the same place, to compare them there. */
  const arrive = () => {
    const now = measure();
    if (!img.naturalWidth || now !== own) at = FITS;
    own = now;
    go({});
  };
  /** The picture on that side is the one looked at now, and the one farthest from it becomes its neighbour. */
  const turn = by => {
    if (!swipe) hide();
    if (!loaded.has(img)) own = "";
    const spare = sides[-by];
    [sides[-by], img, sides[by]] = [img, sides[by], spare];
    for (const [p, is] of [[img, "shown"], [sides[-1], "before"], [sides[1], "after"]]) p.setAttribute("data-is", is);
    img.hidden = false;
    nth = next(by);
    put(spare, next(by));
    tell();
    // At the end of a swipe it is still on its way in, and all of it shows.
    if (swipe) return;
    hide();
    if (loaded.has(img)) arrive();
  };
  /** The picture and the one it makes room for, a room's width apart, where the finger has them. */
  const slide = (dx, by, soft = false) => {
    for (const [p, x] of [[img, dx], [sides[by], dx + by * (room.clientWidth + GAP)]]) { p.hidden = false; p.classList.toggle("soft", soft); p.style.transform = x ? `translate(${x}px, 0px)` : ""; }
  };
  const swiped = (dx, time, since) => {
    const by = dx < 0 ? 1 : -1;
    if (swipe && swipe.by !== by) hide();
    swipe = { by, dx, last: [...(swipe?.last ?? [{ dx: 0, time: since }]).filter(m => time - m.time < RECENT), { dx, time }] };
    slide(dx, by);
  };
  /** The finger let go, or something else began: on to the next picture, or back to where it was. */
  const settle = (free, time) => {
    // A finger that rested before it let go wasn't quick.
    const { by, dx, last } = swipe, first = last.find(m => time - m.time < RECENT), took = first ? last.at(-1).time - first.time : 0, speed = took ? (dx - first.dx) / took : 0, on = free && turns(dx, speed, room.clientWidth);
    if (on) turn(by);
    own = measure();
    swipe = null;
    if (free) slide(0, on ? -by : by, true); else hide();
    fit(free);
  };
  /** Something else than the finger is at work: a swipe under way is over, and none begins until all fingers are up. */
  const stop = () => { alone = false; if (swipe) settle(false); };
  room.addEventListener("transitionend", () => { if (!swipe) hide(); });
  for (const p of [img, sides[-1], sides[1]]) p.addEventListener("error", () => { p.style.visibility = ""; }); // Its name is shown then.
  for (const p of [img, sides[-1], sides[1]]) p.addEventListener("load", () => { loaded.add(p); p.style.visibility = ""; if (p === img && !swipe) arrive(); });

  room.addEventListener("wheel", e => { e.preventDefault(); stop(); if (e.deltaY) go({ from: place(e), by: wheeled(e) }); }, { passive: false });
  room.addEventListener("pointerdown", e => {
    if (e.button) return;
    stop();
    alone = !down.size && e.pointerType !== "mouse" && album.length > 1;
    if (!down.size) { const r = img.getBoundingClientRect(); moved = false; onIt = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; }
    else moved = true;
    down.set(e.pointerId, { ...place(e), began: { ...place(e), time: e.timeStamp } });
    hold();
    room.setPointerCapture(e.pointerId);
  });
  room.addEventListener("pointermove", e => {
    const p = down.get(e.pointerId), to = p && place(e);
    // A hand is never quite still in a click.
    if (!p || (!moved && Math.hypot(to.x - p.began.x, to.y - p.began.y) < 5)) return;
    moved = true;
    down.set(e.pointerId, { ...to, began: p.began });
    const { since, was } = grip, is = [...down.values()], dx = to.x - was[0].x;
    room.classList.add("held");
    // All of the picture is there, so one finger has nothing to move in it.
    if (alone && (at.z === 1 || !loaded.has(img)) && (swipe || Math.abs(dx) > Math.abs(to.y - was[0].y))) return swiped(dx, e.timeStamp, p.began.time);
    go({ from: middle(was), to: middle(is), by: spread(was) ? spread(is) / spread(was) : 1 }, false, since);
  });
  const up = e => {
    if (!down.delete(e.pointerId)) return;
    if (down.size) return hold();
    if (swipe) settle(e.type === "pointerup", e.timeStamp);
    if (at.z < 1.02 && at.z > 1) fit(true);
    room.classList.remove("held");
    if (e.type === "pointerup" && !moved && onIt) toggle(place(e));
  };
  room.addEventListener("pointerup", up);
  room.addEventListener("pointercancel", up);
  // Closing waits for the click: it would fall on the page below if the view were gone by then. Zooming doesn't, since a tap right after a swipe has none.
  room.addEventListener("click", () => { if (!moved && !onIt) box.close(); });
  room.addEventListener("dragstart", e => e.preventDefault());
  find("back").addEventListener("click", () => { stop(); turn(-1); });
  find("on").addEventListener("click", () => { stop(); turn(1); });
  find("in").addEventListener("click", () => { stop(); go({ by: STEP }, true); });
  find("out").addEventListener("click", () => { stop(); go({ by: 1 / STEP }, true); });
  size.addEventListener("click", () => { stop(); fit(true); });
  find("close").addEventListener("click", () => box.close());
  box.addEventListener("close", () => { down.clear(); stop(); room.classList.remove("held"); own = ""; });
  addEventListener("resize", () => { stop(); hide(); if (box.open) go({}); });

  return {
    look(list, i) {
      album = list; nth = i; own = "";
      hide();
      fit(false);
      if (!box.open) box.showModal();
      put(img, nth);
      if (album.length > 1) for (const by of [-1, 1]) put(sides[by], next(by));
      tell();
    },
    key(e) {
      if (e.ctrlKey || e.metaKey || e.altKey || !/^(Arrow(Left|Right|Up|Down)|[-+=0])$/.test(e.key)) return;
      stop();
      const way = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (way && (e.shiftKey || way[1] || album.length < 2)) go({ to: { x: way[0] * MOVE, y: way[1] * MOVE } }, true);
      else if (way) turn(-way[0]);
      else if (e.key === "+" || e.key === "=") go({ by: STEP }, true);
      else if (e.key === "-") go({ by: 1 / STEP }, true);
      else fit(true);
      e.preventDefault();
    },
  };
}
