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

/** What is marked, as text. A list's bullets and numbers are drawn by the browser and are in no text, so they are put in while it is read. */
export function marked() {
  const s = getSelection();
  if (!s?.rangeCount) return "";
  const range = s.getRangeAt(0), root = range.commonAncestorContainer, around = root.nodeType === 1 ? root : root.parentElement, all = String(range).trim(), signs = [];
  for (const li of [...(around?.matches("li") ? [around] : []), ...(around?.querySelectorAll("li") ?? [])]) {
    if (!range.intersectsNode(li) || getComputedStyle(li).listStyleType === "none") continue;
    const part = range.cloneRange(), begins = li.contains(range.startContainer), before = document.createRange();
    if (!begins) part.setStart(li, 0);
    if (!li.contains(range.endContainer)) part.setEnd(li, li.childNodes.length);
    // Words out of one item are no list.
    const words = String(part).trim();
    if (!words || words === all) continue;
    before.setStart(li, 0);
    before.setEnd(part.startContainer, part.startOffset);
    if (String(before).trim()) continue;
    // Beginning with a paragraph, an item has its sign in there, or that would stand on a line by itself.
    let at = li;
    while (at.firstChild?.nodeType === 1 && /^(p|div)$/.test(at.firstChild.localName)) at = at.firstChild;
    signs.push({ at, begins, text: document.createTextNode(li.parentElement.localName === "ol" ? `${li.parentElement.start + [...li.parentElement.children].indexOf(li)}. ` : "- ") });
  }
  for (const { at, text } of signs) at.prepend(text);
  // The mark may begin at an item's first letter, which leaves the sign outside.
  try { return signs.filter(x => x.begins && !s.containsNode(x.text)).map(x => x.text.data).join("") + String(s); } finally { for (const { text } of signs) text.remove(); }
}
/** Copies this, and says on the button how it went. */
export function copyButton(text) {
  const say = (words, after) => { b.textContent = words; if (after) setTimeout(() => { b.textContent = "Copy"; }, 1500); };
  // Without https, a browser gives a page from another computer no clipboard at all.
  const b = el("button", { type: "button", onclick: () => put(text).then(() => say("Copied", true), () => say("Could not copy")) }, "Copy");
  return b;
}
const put = async text => navigator.clipboard.writeText(text);
/** A click on code within a line copies it. One in a link or a button does what that does, and marking some of it is no click. */
export function copyCode(e) {
  const c = e.target.closest?.(".prose code");
  if (!c || c.closest("a, button, pre") || String(getSelection())) return;
  put(c.textContent).then(() => { c.classList.add("copied"); setTimeout(() => c.classList.remove("copied"), 1500); }, () => {});
}

/** Copies what is marked as text alone. A browser adds how it looks here, and a mail it is pasted into would take that over. */
export function copyPlain(e, text = marked()) {
  // A field gives only text by itself, and a picture marked alone has none.
  if (!text || !e.clipboardData || e.target.closest?.("input, textarea")) return;
  e.clipboardData.setData("text/plain", text);
  e.preventDefault();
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
