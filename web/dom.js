// Making and changing elements. All text from agents goes in as text, never as markup.
export const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "style") e.style.cssText = v; // The page's policy refuses the attribute.
    else if (/^(aria|data)-/.test(k) || k === "role") e.setAttribute(k, v);
    else e[k] = v;
  }
  e.append(...kids.flat(2).filter(x => x !== null && x !== undefined && x !== false && x !== ""));
  return e;
};

/** Where the page gets a picture or a file. Its name comes last: that is what a browser saves it as and writes on its tab. */
export const address = (kind, f) => `/${kind}/${f.id}/${encodeURIComponent(f.name)}`;

/** A press beside an open dialog closes it. One that began inside, such as marking a text, is none. */
export function closesBeside(box) {
  let beside = false;
  box.addEventListener("pointerdown", e => { beside = e.target === box; });
  box.addEventListener("click", e => { if (e.target === box && beside) box.close(); });
}

/** Makes what is in `box` look like `kids` by changing only what differs, so that a click on its way, the keyboard's place and what is under the pointer
 * all stay where they are. Handlers are not carried over: use them on the box. An element with a `data-key` is found again wherever it goes. */
export function morph(box, kids) {
  const keyed = new Map([...box.children].filter(c => c.dataset.key).map(c => [c.dataset.key, c]));
  let at = box.firstChild;
  for (const k of kids) {
    const key = k.nodeType === 1 ? k.dataset.key : "", old = key ? keyed.get(key) : at && !(at.nodeType === 1 && at.dataset.key) ? at : null;
    if (!old || old.nodeName !== k.nodeName) { box.insertBefore(k, at); continue; }
    if (old === at) at = at.nextSibling; else box.insertBefore(old, at);
    if (old.nodeType === 3) { if (old.data !== k.data) old.data = k.data; continue; }
    for (const a of [...old.attributes]) if (!k.hasAttribute(a.name)) old.removeAttribute(a.name);
    for (const a of k.attributes) if (old.getAttribute(a.name) !== a.value) a.name === "style" ? (old.style.cssText = a.value) : old.setAttribute(a.name, a.value);
    morph(old, [...k.childNodes]);
  }
  while (at) { const next = at.nextSibling; at.remove(); at = next; }
}

export const time = (at, now = Date.now()) => {
  const m = Math.round((now - at) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(at).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
};
