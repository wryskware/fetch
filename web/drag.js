// Moving projects in the sidebar. While one is moved, every project is only its name, so that all of them are near. What is dragged goes by the way
// the pointer went, not by what is under it, since the list folds together under it.

/** Where a project comes to stand: its place among the others, held inside those it may stand between. */
export const landing = (at, by, height, first, last) => Math.min(last, Math.max(first, at + Math.round(by / height)));
export function moved(list, from, to) {
  const out = list.slice();
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

/** `list()` gives the projects' keys as they stand, `span(key)` the first and last place this one may have, `draw(key, order)` shows one being moved
 * (key "" when it is over), `drop(order)` keeps it. */
export function sorting(box, { list, span, draw, drop }) {
  let d = null, just = false;
  const heads = () => [...box.querySelectorAll(".head")];
  const end = keep => {
    const was = d;
    d = null;
    if (!was?.order) return;
    // The click that ends a drag is not one on what lies there.
    just = true;
    setTimeout(() => { just = false; });
    box.style.removeProperty("--shift");
    document.body.classList.remove("sorting");
    draw("", null);
    if (keep && was.order.some((k, i) => k !== was.from[i])) drop(was.order);
  };
  box.addEventListener("pointerdown", e => {
    const head = e.button === 0 && e.pointerType !== "touch" && e.target.closest(".project")?.closest(".head");
    if (head) d = { key: head.dataset.key, y: e.clientY, id: e.pointerId };
  });
  box.addEventListener("pointermove", e => {
    if (!d || e.pointerId !== d.id) return;
    if (!d.order) {
      if (Math.abs(e.clientY - d.y) < 6) return;
      d.from = d.order = list();
      d.at = d.order.indexOf(d.key);
      if (d.at < 0) { d = null; return; }
      box.setPointerCapture(d.id);
      document.body.classList.add("sorting");
      draw(d.key, d.order);
      // The list comes to where the pointer is, as far as there is room.
      const all = heads(), here = all[d.at].getBoundingClientRect(), view = box.getBoundingClientRect(), last = all.at(-1).getBoundingClientRect().bottom;
      d.height = all.length > 1 ? (all.at(-1).getBoundingClientRect().top - all[0].getBoundingClientRect().top) / (all.length - 1) : here.height;
      const shift = Math.max(0, Math.min(d.y - (here.top + here.height / 2), view.bottom - 24 - last));
      box.style.setProperty("--shift", `${shift}px`);
      const top = all[0].getBoundingClientRect().top;
      // Near an edge the pointer has less way to go than the list is long; then each step counts for more.
      d.up = Math.max(1, (d.at * d.height) / Math.max(20, d.y - Math.max(top, view.top)));
      d.down = Math.max(1, ((all.length - 1 - d.at) * d.height) / Math.max(20, view.bottom - 30 - d.y));
    }
    const by = e.clientY - d.y, [first, last] = span(d.key), to = landing(d.at, by * (by < 0 ? d.up : d.down), d.height, first, last), order = moved(d.from, d.at, to);
    if (order.some((k, i) => k !== d.order[i])) draw(d.key, d.order = order);
  });
  box.addEventListener("pointerup", () => end(true));
  box.addEventListener("pointercancel", () => end(false));
  box.addEventListener("click", e => { if (just) { e.stopPropagation(); e.preventDefault(); } }, true);
  addEventListener("keydown", e => {
    if (e.key === "Escape" && d?.order) { e.stopImmediatePropagation(); e.preventDefault(); return end(false); }
    const key = e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && document.activeElement?.closest?.(".project")?.closest(".head")?.dataset.key;
    if (!key) return;
    e.preventDefault();
    const order = list(), at = order.indexOf(key), [first, last] = span(key), to = landing(at, e.key === "ArrowUp" ? -1 : 1, 1, first, last);
    if (at < 0 || to === at) return;
    drop(moved(order, at, to));
    heads().find(h => h.dataset.key === key)?.querySelector(".project")?.focus();
  }, true);
}
