// The page round Fetch. Without this script the picture stays, and the button opens Fetch in a page of its own.
const $ = id => document.getElementById(id), frame = $("frame"), poster = frame.querySelector("img"), wide = matchMedia("(min-width: 861px)");
/** Where there is room for Fetch inside this page. Elsewhere it opens on its own. */
const roomy = matchMedia("(min-width: 1100px)");

// ---- Fetch in its frame ----

let inside = null;
function begin() {
  if (inside) return inside.focus();
  inside = document.createElement("iframe");
  inside.title = "Fetch, with a made-up game studio";
  inside.src = "play/";
  frame.append(inside);
}
for (const e of [$("try"), frame]) e.addEventListener("click", ev => {
  if (!roomy.matches) { if (e === frame) location.href = "play/"; return; }
  ev.preventDefault();
  frame.scrollIntoView({ block: "center" });
  begin();
});
addEventListener("message", e => {
  if (e.origin !== location.origin || e.source !== inside?.contentWindow || e.data !== "fetch is here") return;
  // A moment for its first pictures, so that nothing jumps.
  setTimeout(() => { frame.classList.add("here"); $("lines").hidden = false; }, 350);
});
for (const b of $("lines").querySelectorAll("button")) b.addEventListener("click", () => {
  const d = inside.contentDocument, box = d.getElementById("input");
  // The main chat, where any of them can be said.
  d.querySelector("#topics button")?.click();
  box.value = b.textContent;
  box.dispatchEvent(new inside.contentWindow.Event("input", { bubbles: true }));
  setTimeout(() => d.getElementById("send").click(), 450);
});

// ---- the string from the sentence to the card ----

const NS = "http://www.w3.org/2000/svg", make = (tag, set) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(set)) e.setAttribute(k, v); return e; };
/** Where the card's right edge stands in the picture, as parts of its width and height. `shoot.ts` writes it there. */
const [cx, cy] = (poster.dataset.card ?? "0.97,0.33").split(",").map(Number);
let svg = null;
function draw() {
  svg?.remove();
  svg = null;
  if (!wide.matches) return;
  const words = [...$("from").getClientRects()].at(-1), box = frame.getBoundingClientRect(), x = scrollX, y = scrollY;
  const x1 = words.right + x + 9, y1 = words.top + y + words.height / 2, x2 = box.left + x + box.width * cx, y2 = box.top + y + box.height * cy, out = Math.min(innerWidth - 8, x2 + 90);
  svg = make("svg", { id: "string", width: 1, height: 1, "aria-hidden": true, ...(first && { class: "new" }) });
  svg.append(make("path", { pathLength: 1, d: `M${x1} ${y1} C${x1 + (out - x1) * .75} ${y1} ${out + 40} ${y2 - 170} ${x2} ${y2}` }), make("circle", { cx: x1, cy: y1, r: 6 }), make("circle", { cx: x2, cy: y2, r: 6 }));
  document.body.append(svg);
  first = false;
}
let first = true;

// ---- from Fetch's topics to the same agents in Corgi ----

const both = $("both"), left = both.querySelector("img"), right = $("corgi"), COLOURS = { "Night sky": "#ffb454", Saves: "#ff8fdc", "Bigger sea": "#8a7dff", Boats: "#5aa9ff", Fish: "#ff4fd8" };
/** Where each topic stands in the picture, from its top, as a part of its height. `shoot.ts` writes it there. */
const topics = new Map(JSON.parse(left.dataset.rows ?? "[]")), agents = JSON.parse(right.dataset.rows);
function tie() {
  $("ties")?.remove();
  if (!wide.matches) return;
  const o = both.getBoundingClientRect(), l = left.getBoundingClientRect(), r = right.getBoundingClientRect(), ties = make("svg", { id: "ties", width: 1, height: 1, "aria-hidden": true });
  for (const [topic, at] of agents) {
    if (!topics.has(topic)) continue;
    const x1 = l.right - o.left, y1 = l.top - o.top + l.height * topics.get(topic), x2 = r.left - o.left + r.width * .008, y2 = r.top - o.top + r.height * at, half = (x2 - x1) / 2, c = COLOURS[topic];
    ties.append(make("path", { d: `M${x1} ${y1} C${x1 + half} ${y1} ${x2 - half} ${y2} ${x2} ${y2}`, stroke: c }), make("circle", { cx: x1, cy: y1, r: 5, fill: c }), make("circle", { cx: x2, cy: y2, r: 4, fill: c }));
  }
  both.append(ties);
}
left.addEventListener("load", tie);
await document.fonts.ready;
draw();
tie();
new ResizeObserver(() => { frame.style.setProperty("--by", Math.min(1, frame.clientWidth / (poster.getAttribute("width") / 2))); draw(); tie(); }).observe(document.body);
