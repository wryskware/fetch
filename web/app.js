// Draws what the server pushes. All text from agents goes in as text, never as markup.
import { address, el, morph, time } from "./dom.js";
import { inline, prose } from "./markdown.js";
import { sorting } from "./drag.js";
import { choices, menu, things } from "./menu.js";
import { bar, doing, drawSide, nameOf, plan, setOff, starred, steps, taskLine } from "./side.js";
import { OWN, Stack } from "./stack.js";
import { alarm } from "./alarm.js";
import { folders } from "./folders.js";
import { modelName, settings } from "./settings.js";
import { aboutOf, gather, hue, views, WARM } from "./threads.js";
import { clearing } from "./tidy.js";
import { drawChanges } from "./changes.js";
import { fonts } from "./fonts.js";

fonts(document.querySelector('meta[name="fonts"]').content);
import { viewer } from "./viewer.js";

const $ = id => document.getElementById(id);

/** `open` is the topic whose chat is on the screen, "" for the main one. */
let view = null, open = "", detail = null, error = "";
let tableAsks = "", tableSince = 0, notice = "";
/** The cards that ask, and what is in the box: words, pictures, and the answer picked on the card in front. */
const stack = new Stack();
const roomy = matchMedia("(min-width: 1120px)");
let aside = localStorage.getItem("aside") === "1";

/** What the server answers. Without a body it is only asked. */
async function ask(path, body) {
  const r = await fetch(path, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), v = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(Error(v?.error || "Fetch didn't take that."), { now: v?.now, moves: v?.moves });
  return v;
}
async function post(path, body) {
  try {
    const v = await ask(path, body);
    fail("");
    return v?.ok !== false;
  } catch (e) {
    fail(e instanceof TypeError ? GONE : e.message);
    return false;
  }
}
const GONE = "Fetch isn't running. Your words are still here.";
function fail(text) { error = text; drawBusy(); }

// ---- a new version, and the change to it ----

/** The version this page came with, and the run of Fetch it first heard from. */
const BUILD = document.querySelector('meta[name="build"]').content;
let run = "", renewing = false, dismissed = "";
/** A refresh, the user's own or the one to a new version. A tab that the browser put away and loads again is none. */
const refreshed = performance.getEntriesByType("navigation")[0]?.type === "reload" && !document.wasDiscarded;
/** Refreshing is all it takes: when the new version is not running yet, Fetch restarts first and the page follows. */
async function renew() {
  const u = view?.update;
  if (u && !u.ready && !u.failed && u.build !== BUILD) return location.reload();
  await restart();
}
async function restart() {
  if (renewing) return;
  renewing = true;
  if (!(await post("/restart", {}))) renewing = false;
  drawUpdate();
}
function followUpdate(first) {
  const u = view.update;
  if (!u) return;
  if (first) {
    run = u.run;
    // The browser's own refresh, while a new version waits, asks for that version.
    if (u.ready && !u.failed && !u.restarting && refreshed) renew();
  } else if (u.run !== run) {
    run = u.run;
    if (renewing) return location.reload();
  } else if (renewing && u.failed) renewing = false;
}
const drawNews = () => drawChanges($("changes"), view?.changes ?? [], titles => { post("/changes", { titles }); $("input").focus(); });
function drawUpdate() {
  const u = view?.update, busy = renewing || !!u?.restarting, old = !!u && (u.ready || u.build !== BUILD), key = u && u.build + u.ready + u.failed;
  const on = !!u && (busy || ((old || !!u.failed) && dismissed !== key));
  $("update").hidden = !on;
  if (!on) return;
  $("update").className = u.failed && !busy ? "trouble" : "";
  const button = (label, does, cls) => el("button", { class: cls, onclick: does }, label);
  $("update").replaceChildren(...(busy ? [el("p", {}, el("b", {}, "Restarting. "), Object.keys(view.doing).length ? "Fetch finishes what it is doing first." : "Your agents keep running.")]
    : [el("p", {}, ...(u.failed ? [el("b", {}, u.ready ? "The new version doesn't start, so this one goes on. " : "Fetch couldn't restart, so it goes on as it is. "), u.failed] : [el("b", {}, "New version. "), "Refresh recommended."])),
      button(u.failed ? "Try again" : "Refresh", u.failed ? restart : renew, "go"), button("Not now", () => { dismissed = key; drawUpdate(); $("input").focus(); }, "quiet")]));
}

// What is written and not sent outlives a refresh, in this tab.
addEventListener("pagehide", () => sessionStorage.setItem("unsent", JSON.stringify(stack.save())));
function pickUp() {
  let was = null;
  try { was = JSON.parse(sessionStorage.getItem("unsent")); } catch {}
  sessionStorage.removeItem("unsent");
  // Left by the version before cards could stack.
  if (was?.kept) was = { chat: was.open, begun: was.kept.map(([chat, text, pics]) => ({ chat, card: null, text, pics })) };
  stack.restore(was ?? {}, id => ({ id, url: `/picture/${id}` }));
  if (!stack.box.text) stack.typed($("input").value);
  hear();
  if (was?.chat && view.topics.some(t => t.id === was.chat)) show(was.chat);
}
/** The stack hears what is open now, and the box shows what belongs to the card in front. */
function hear() { stack.heard(view.holds.map(h => ({ ...h, in: chatOf(h) })), view.queue); }
function fill() { if ($("input").value !== stack.box.text) $("input").value = stack.box.text; }

const titleOf = id => view.topics.find(t => t.id === id)?.title ?? "";

/** The chat an act asks in. One whose topic is gone asks in the main one. */
const chatOf = h => (view.topics.some(t => t.id === h.in) ? h.in : "");
/** Agents write about "option B", so a short label is shown as it is. */
const keyOf = (d, o) => (o.label.length <= 2 ? o.label : String(d.options.indexOf(o) + 1));

/** A topic's colour. The one that asks right now is warm everywhere. */
const colour = id => (stack.card?.topic === id ? WARM : hue(view.topics.find(t => t.id === id)?.colour ?? 0));

// ---- topics ----

const keep = (key, normal) => { try { return JSON.parse(localStorage.getItem(key)) ?? normal; } catch { return normal; } };
/** What the user folded (1) or unfolded (0) in the sidebar, where that is not how it comes, and whether agents are hidden. */
const side = { folds: keep("folds", {}), hide: keep("hideAgents", false), moving: "", order: null, fresh: "", naming: "" };
let drawing = false;
/** What is known, with the projects in the order the user is just giving them. */
const asPut = () => (side.order ? { ...view, order: side.order } : view);
const needs = t => view.queue.some(q => q.topic === t.id) || view.holds.some(h => h.topic === t.id);
const agentsOn = id => view.agents.filter(a => a.topic === id);
function drawTopics() {
  // A row that changes its place takes the keyboard from the field in it. That is no end of the writing: it is given back.
  const f = document.activeElement?.matches(".rename") && document.activeElement, at = f && [f.selectionStart, f.selectionEnd, f.selectionDirection];
  drawing = true;
  morph($("topics"), drawSide(asPut(), { ...side, open }, colour));
  drawing = false;
  if (f?.isConnected && document.activeElement !== f) { f.focus({ preventScroll: true }); f.setSelectionRange(...at); }
  if (side.naming && !document.querySelector("#topics .rename")) side.naming = "";
  $("agents").hidden = !view.agents.length;
  $("agents").textContent = side.hide ? "Show agents" : "Hide agents";
}
$("agents").addEventListener("click", () => { side.hide = !side.hide; localStorage.setItem("hideAgents", side.hide); drawTopics(); dim(); });
/** What a key of the sidebar stands for: a topic's id, or a project's as "project:ID". */
const thing = key => (key.startsWith("project:") ? view.projects.find(p => p.id === key.slice(8)) : view.topics.find(t => t.id === key));
/** Changes a name right where it stands. */
function rename(key) {
  side.naming = key;
  if (roomy.matches === false && getComputedStyle($("side")).visibility === "hidden") $("menu").click();
  drawTopics();
  const field = document.querySelector("#topics .rename");
  if (!field) { side.naming = ""; return; }
  field.scrollIntoView({ block: "nearest" });
  field.focus();
  field.select();
}
/** Shown at once; what the server says next is what counts. */
async function named(keep) {
  const key = side.naming, x = thing(key), what = key.startsWith("project:") ? "name" : "title", to = document.querySelector("#topics .rename")?.value.replace(/\s+/g, " ").trim(), was = x?.[what];
  if (!key) return;
  side.naming = "";
  if (!keep || !x || !to || to === was) return draw();
  x[what] = to;
  draw();
  if (!(await post("/rename", { id: x.id, name: to })) && x[what] === to) { x[what] = was; draw(); }
}
// Going to another window is no end of it either: there it stays the page's active element.
$("side").addEventListener("focusout", e => { if (e.target.matches(".rename") && !drawing && document.activeElement !== e.target) named(true); });
$("side").addEventListener("keydown", e => {
  const field = e.target.matches(".rename"), key = field ? side.naming : e.key === "F2" && keyOfRow(e.target);
  if (!field) { if (key) { e.preventDefault(); rename(key); } return; }
  // What the page does with a key is not meant while a name is written.
  e.stopPropagation();
  if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
  e.preventDefault();
  named(e.key === "Enter");
  document.querySelector(`#topics :is(.name, [data-do=fold])[data-id="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
});
/** The topic or project whose row this is in, "" for the main chat and for topics without a project. */
function keyOfRow(node) {
  const key = node.closest(".topic")?.dataset.topic ?? node.closest(".head")?.dataset.key ?? node.closest(".quiets [data-id]")?.dataset.id ?? "";
  return thing(key) ? key : "";
}
$("side").addEventListener("click", e => {
  if (e.target.matches(".rename")) return;
  const b = e.target.closest("[data-do]"), { do: what, id } = b?.dataset ?? {};
  if (what === "open") show(id);
  if (what === "go") go(id);
  if (what === "star") star(id);
  if (what !== "fold") return;
  side.folds[id] = b.getAttribute("aria-expanded") === "true" ? 1 : 0;
  localStorage.setItem("folds", JSON.stringify(side.folds));
  drawTopics(); dim();
});
/** Shown at once; what the server says next is what counts. */
function star(id) {
  const x = [...view.projects, ...view.topics].find(x => x.id === id);
  if (!x) return;
  x.star = !x.star;
  drawTopics(); drawTopic();
  post("/star", { id, on: x.star }).then(ok => { if (!ok) { x.star = !x.star; drawTopics(); drawTopic(); } });
}
$("star").addEventListener("click", () => star(open));
/** The projects as they stand in the sidebar, the folded ones too. */
const standing = () => plan(asPut(), { ...side, open, moving: "all" }).projects;
sorting($("topics"), {
  list: () => standing().map(p => `project:${p.id}`),
  // One with a star stays among those with one.
  span: key => { const all = standing(), of = all.filter(p => !!p.star === !!all.find(p => `project:${p.id}` === key)?.star); return [all.indexOf(of[0]), all.indexOf(of.at(-1))]; },
  draw(key, order) { side.moving = key; side.order = order?.map(k => k.slice(8)) ?? null; drawTopics(); },
  async drop(keys) {
    const order = side.order = keys.map(k => k.slice(8));
    drawTopics();
    // While those without a project are last, a project made later goes before them.
    const ok = await post("/arrange", { order: order.at(-1) ? order : order.slice(0, -1) });
    if (side.order !== order) return; // moved again meanwhile
    if (ok) view.order = order;
    side.order = null;
    drawTopics();
  },
});
$("tidy").addEventListener("click", clearing($("clear"), { ask, projects: () => standing(), show: () => $("input").focus() }));
/** What Fetch calls the connection its news comes over. */
let stream = "";
const calling = alarm({ view: () => view, chat: () => open, titleOf, visit, tell(on) { if (stream) ask("/alerts", { stream, on }).catch(() => {}); } });
const openSettings = settings($("settings"), { ask, calling });
$("prefs").addEventListener("click", openSettings);
const openFolders = folders($("folders"), { ask });
/** To the agent's own pane in Corgi. */
const go = agent => post("/go", { agent });
/** Restarts an agent: when it is done, `now`, or `never` after all. How it goes shows at the agent; that it is done, for a moment. */
async function anew(agent, how) {
  let r = null;
  try { r = await ask("/anew", { agent, how }); fail(""); } catch (e) { return fail(e instanceof TypeError ? GONE : e.message); }
  if (how === "never" || r.waits) return;
  side.fresh = agent;
  drawTopics();
  setTimeout(() => { if (side.fresh === agent) { side.fresh = ""; drawTopics(); } }, 5000);
}
for (const box of [$("side"), $("head")]) box.addEventListener("contextmenu", e => {
  // With Shift the browser's own menu comes, and in a field, for pasting.
  if (e.shiftKey || e.target.matches(".rename")) return;
  const row = e.target.closest("[data-agent], .fold:has(button)"), a = row && view.agents.find(a => a.id === row.dataset.agent);
  // Several behind one line: they have to be seen first.
  if (row && !row.dataset.agent) { e.preventDefault(); return row.querySelector("[aria-expanded=false]")?.click(); }
  const key = a ? "" : e.target.id === "title" ? open : keyOfRow(e.target);
  if (!a && !key) return;
  e.preventDefault();
  // From the keyboard it opens under the row.
  const x = a || thing(key), r = (row || e.target).getBoundingClientRect(), keys = e.button !== 2 && !e.pointerType, at = keys ? [r.left + 24, r.bottom] : [e.clientX, e.clientY];
  if (a) menu(...at, nameOf(a, titleOf(a.topic)), choices(a), c => (c.how ? anew(a.id, c.how) : go(a.id)));
  else menu(...at, x.title ?? x.name, things(x, key.startsWith("project:")), c => (c.does === "star" ? star(x.id) : c.does === "folders" ? openFolders(x) : rename(key)));
});

// ---- the conversation ----

/** What is loaded of the open chat: its lines by id, back to `floor`; 0 means there is nothing earlier. */
let loaded = null;
/** Adds lines the server sent. When the newest it has and the newest here don't meet, the chat starts over from its. */
function take({ floor, entries }, older = false) {
  const newest = loaded && Math.max(0, ...[...loaded.lines.values()].map(l => (l.who === "report" ? 0 : l.at)));
  if (!loaded || (!older && floor > newest)) loaded = { floor, lines: new Map() };
  // What it no longer has there is gone, such as an act that got its yes and went to the end.
  else if (!older) for (const l of [...loaded.lines.values()]) if (l.at >= floor && !entries.some(e => e.id === l.id)) loaded.lines.delete(l.id);
  loaded.floor = Math.min(loaded.floor, floor);
  for (const l of entries) l.gone ? loaded.lines.delete(l.id) : loaded.lines.set(l.id, l);
}
/** The open chat in order of time. A topic's also has what its agent said last, and every chat the reply that is being written. */
function timeline() {
  if (!loaded) return [];
  // A line from before the floor came because it changed. It shows once what is around it is loaded.
  const lines = [...loaded.lines.values()].filter(l => l.at >= loaded.floor), said = open && detail?.said, now = view.doing[open]?.words;
  // On the card or in a report already, when it is what they say.
  if (said && said.at >= loaded.floor && stack.card?.message !== said.text && !lines.some(l => l.who === "agent" && l.text.trim() === said.text.trim())) lines.push({ id: "said", at: said.at, who: "agent", kind: "last", text: said.text, by: said.by, name: said.name, provider: said.provider, links: said.links, plays: said.plays });
  lines.sort((a, b) => a.at - b.at);
  // A film that is named again and again plays where it was named last. Before that its name is a link.
  const played = new Set();
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].plays) lines[i] = { ...lines[i], plays: lines[i].plays.filter(f => !played.has(f.id) && played.add(f.id)) };
  if (now) lines.push({ id: "doing", at: Date.now(), in: open, who: "fetch", text: now, about: [], to: lines.findLast(l => l.who === "you" && l.in === open)?.id });
  return lines;
}
let fetching = null;
/** Loads the part before what is loaded. Says whether it did. */
function further() {
  return fetching ??= (async () => {
    const was = loaded, r = await fetch(`/chat?id=${encodeURIComponent(open)}&before=${was.floor}`).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (!r || loaded !== was) return false;
    take(r, true);
    drawTalk();
    return true;
  })().finally(() => { fetching = null; });
}
/** Reads further back once the start of what is loaded comes near. */
async function earlier() {
  if (fetching || !loaded?.floor || $("scroll").scrollTop > 900) return;
  const was = loaded;
  // When it failed, the next scroll tries again; when another chat was opened meanwhile, that one may need it.
  if ((await further()) || loaded !== was) requestAnimationFrame(earlier);
}
$("earlier").addEventListener("click", () => { $("scroll").scrollTop = 0; earlier(); });
const MARK = { doing: "…", done: "✓", failed: "!", asking: "?", declined: "–", stopped: "■" };
const BY = { report: "reported", said: "said", note: "noted", last: "said last" };
function entry(e) {
  // In a topic's chat, what was said about it in the main one.
  const from = open && e.in === "" && (e.who === "you" || e.who === "fetch") && el("p", { class: "from" }, "in the main chat");
  if (e.who === "you") return from || e.pictures ? el("div", { class: "you" }, e.text && el("p", {}, e.text), pictures(e.pictures), from) : el("p", { class: "you" }, e.text);
  if (e.who === "fetch") {
    const p = prose(e.text, `fetch${e.brief ? " brief" : ""}${e.failed ? " failed" : ""}`);
    return from || e.pictures ? el("div", {}, p, pictures(e.pictures), from) : p;
  }
  if (e.who === "agent") {
    const live = view.agents.some(a => a.id === e.by);
    return el("div", { class: `agent ${e.kind}`, style: `--t:${hue(view.topics.find(t => t.id === (e.topic || open))?.colour ?? 0)}` },
      el("p", { class: "by" }, el("b", {}, nameOf(e, titleOf(e.topic || open))), ` ${BY[e.kind]}`, live && el("button", { class: "quiet", title: "Go to it in Corgi", onclick: () => go(e.by) }, "Go to it")),
      prose(e.text, "", e.links), pictures(e.pictures), attached([...(e.files ?? []), ...(e.plays ?? [])], e.id),
    e.offer && el("p", { class: "offer" }, `Offers to go on with “${e.offer.title}”. `, e.taken ? "Started." : el("button", { class: "quiet", onclick: () => say(`Start “${e.offer.title}”.`) }, "Start it")));
  }
  if (e.who === "settled") return el("p", { class: "settled" }, open ? e.question : titleOf(e.topic) || "Settled", el("strong", {}, e.answer), e.pictures && ` with ${e.pictures.length === 1 ? "a picture" : `${e.pictures.length} pictures`}`);
  const line = [e.state === "asking" ? "Waits for your yes" : e.line, e.state === "declined" && ` · ${e.why}`, e.state !== "asking" && e.state !== "declined" && e.why && el("span", { class: "why" }, ` · ${e.why}`), e.state === "declined" && el("span", { class: "why" }, " · you said no"), e.state === "stopped" && el("span", { class: "why" }, " · stopped again")];
  return el("div", { class: `act ${e.state}` }, el("span", { class: "mark", "aria-label": e.state }, MARK[e.state]),
    e.detail ? el("details", {}, el("summary", {}, line), prose(e.detail, "detail")) : el("p", { class: "line" }, line),
    e.stop && e.state === "done" ? el("button", { class: "quiet", onclick: () => post("/stop", { id: e.id }) }, "Stop")
      : e.back ? el("button", { class: "quiet", title: "Stops that agent and gives its part to the first one", onclick: () => post("/stop", { id: e.id }) }, "Undo") : el("span"));
}
const say = text => { stick = true; return post("/say", { text, topic: open, pictures: [] }); };

/** Whether the newest stays in view: until the reader scrolls up. */
let stick = true, wasAt = 0;
function toEnd() { $("scroll").scrollTop = $("scroll").scrollHeight; wasAt = $("scroll").scrollTop; }
$("scroll").addEventListener("wheel", e => { if (e.deltaY < 0) stick = false; }, { passive: true });
$("scroll").addEventListener("touchmove", () => { stick = false; }, { passive: true });
$("scroll").addEventListener("scroll", () => {
  const b = $("scroll");
  // Only going up counts as leaving the end: the end also moves away by itself, when a question opens below.
  stick = b.scrollHeight - b.scrollTop - b.clientHeight < 40 || (stick && b.scrollTop >= wasAt);
  wasAt = b.scrollTop;
  paint(true);
  earlier();
}, { passive: true });
new ResizeObserver(() => { if (stick) toEnd(); if (!view) return; drawViews(); wanted() === worn ? resettle() : drawTalk(); }).observe($("scroll"));
new ResizeObserver(() => { if (stick) toEnd(); }).observe($("talk"));

const drawn = new Map();
let lastDrawn = "";
/** What is on the screen, in order: a line each, or in a thread view a message with what was done about it. */
let pieces = [];
function drawTalk() {
  if (document.fullscreenElement) return;
  const talk = $("talk"), lines = timeline(), spot = stick ? null : reading();
  wear(wanted());
  $("earlier").hidden = !loaded?.floor;
  if (!lines.length) {
    talk.replaceChildren(el("p", { class: "empty" }, !loaded ? "" : open ? (detail ? "Nothing has been said here yet. What you write is about this topic." : "") : view.doing[""] ? "" : "Say what you want done, ask how things stand, or answer what's waiting. It all goes in the same box."));
    drawn.clear();
    pieces = [];
    lastDrawn = "";
    return;
  }
  const items = thread ? gather(lines, known) : lines.filter(e => e.who !== "report").map(e => ({ id: e.id, at: e.at, who: e.who, e, topics: [] }));
  const nodes = [], now = new Map();
  let before = 0;
  for (const m of items) {
    if (m.at - before > 45 * 60000) nodes.push(el("p", { class: "day" }, new Date(m.at).toLocaleString(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" })));
    before = m.at;
    const key = thread ? JSON.stringify([m.e, m.acts, m.topics.map(id => [id, titleOf(id), colour(id)])]) : JSON.stringify(m.e) + (m.e.who === "settled" ? open || titleOf(m.e.topic) : "");
    const old = drawn.get(m.id);
    m.node = old?.key === key ? old.node : thread ? piece(m) : entry(m.e);
    if (m.node !== old?.node) {
      if (thread) sizes.observe(m.node);
      // What the reader opened stays open.
      const was = old ? [...old.node.querySelectorAll("details")] : [];
      m.node.querySelectorAll("details").forEach((d, i) => { d.open = !!was[i]?.open; });
    }
    now.set(m.id, { key, node: m.node });
    nodes.push(m.node);
  }
  const all = worn + [...now.values()].map(x => x.key).join();
  pieces = items;
  if (all === lastDrawn) return dim();
  lastDrawn = all;
  for (const [id, x] of drawn) if (now.get(id)?.node !== x.node) sizes.unobserve(x.node);
  drawn.clear();
  for (const [k, v] of now) drawn.set(k, v);
  $("scroll").style.overflowAnchor = "none"; // The browser would move what is in view as well.
  talk.replaceChildren(...nodes);
  thread?.place(pieces);
  stick ? toEnd() : hold(spot);
  dim();
  requestAnimationFrame(() => requestAnimationFrame(() => { $("scroll").style.overflowAnchor = ""; }));
}

/** The message being read and how far down it is: whatever comes above it or however it is drawn, it stays there. */
function reading() {
  const box = $("scroll").getBoundingClientRect(), m = pieces.find(m => m.node.isConnected && m.node.getBoundingClientRect().bottom > box.top + box.height * .3);
  return m ? { id: m.id, at: m.at, to: m.id === "doing" ? m.e.to : "", y: m.node.getBoundingClientRect().top - box.top } : null;
}
function hold(spot) {
  // One that is not a piece of its own in this view is in another's, or left out: then the one before it. So also when
  // it moved: an act that gets its yes goes to the end, and the reader stays.
  const m = spot && (pieces.find(m => m.id === spot.id && (m.at === spot.at || m.id === "doing")) ?? (spot.to ? pieces.find(m => m.who === "fetch" && m.e.to === spot.to) : null) ?? pieces.find(m => m.acts?.some(a => a.id === spot.id)) ?? pieces.findLast(m => m.at <= spot.at) ?? pieces[0]);
  if (m) $("scroll").scrollTop += m.node.getBoundingClientRect().top - $("scroll").getBoundingClientRect().top - spot.y;
}

// ---- the main chat as threads ----

const VIEWS = {
  strings: ["Strings", "What you read is tied to its topics at the side"],
  rope: ["Rope", "Every topic is a strand of one rope"],
  map: ["Map", "The last day as a map; a click goes there"],
  plain: ["Plain", "Only the messages"],
};
const wide = matchMedia("(min-width: 861px)");
/** The view the owner chose, the one on the screen, and what draws its threads. */
let choice = Object.hasOwn(VIEWS, localStorage.getItem("view") ?? "") ? localStorage.getItem("view") : "strings", worn = "plain", thread = null;
const known = id => view.topics.some(t => t.id === id);
/** By the width with the scrollbar: a view that brings one must not make itself too wide. */
const fits = name => (name === "strings" ? wide.matches && $("scroll").offsetWidth >= 600 : name === "rope" ? $("scroll").offsetWidth >= 720 : true);
/** Topics' own chats are one thread already, so those stay plain. */
const wanted = () => (!open && loaded?.lines.size && fits(choice) ? choice : "plain");
function wear(name) {
  if (name === worn) return;
  thread?.end();
  sizes.disconnect();
  drawn.clear();
  lastDrawn = "";
  document.body.classList.remove("threads", "view-" + worn);
  worn = name;
  document.body.classList.toggle("threads", name !== "plain");
  document.body.classList.add("view-" + name);
  thread = views[name]?.(page) ?? null;
}
function chooseView(name) {
  if (open || !view || !fits(name)) return;
  choice = name;
  localStorage.setItem("view", name);
  drawViews(); drawTalk(); loadDay();
}
/** Made once, so that one with the keyboard on it keeps it. */
const viewButtons = Object.keys(VIEWS).map(name => el("button", { onclick: () => { chooseView(name); $("input").focus(); } }, VIEWS[name][0]));
$("views").append(...viewButtons);
function drawViews() {
  $("views").hidden = !!open;
  Object.keys(VIEWS).forEach((name, i) => {
    const b = viewButtons[i], can = fits(name);
    b.setAttribute("aria-pressed", String((fits(choice) ? choice : "plain") === name));
    b.disabled = !can;
    b.title = can ? `${VIEWS[name][1]} (Alt+${i + 1})` : "Needs a wider window";
  });
}

/** The topic under the pointer: its thread is lit and the others step back. One that is gone lights nothing. */
let hot = "";
const lit = () => !!hot && known(hot);
function light(id) {
  if (id === hot) return;
  hot = id;
  dim();
}
function dim() {
  const on = thread && lit() ? hot : "";
  for (const m of pieces) m.node.classList.toggle("off", !!on && !m.topics.includes(on));
  for (const t of document.querySelectorAll("#topics .topic")) t.classList.toggle("off", !!on && t.dataset.topic !== on);
  paint();
}
document.addEventListener("pointerover", e => light(e.target.closest?.("[data-hot]")?.dataset.hot ?? ""));
document.documentElement.addEventListener("pointerleave", () => light(""));

/** Draws the threads where the messages are now. `moved` is a scroll: nothing changed but the place. */
function paint(moved = false) { thread?.paint(pieces, moved); }
/** Something has another size: a picture came, a line was opened, the window changed. */
function resettle() {
  if (!thread || !pieces.length) return;
  const spot = stick ? null : reading();
  thread.place(pieces);
  stick ? toEnd() : hold(spot);
  paint();
}
const sizes = new ResizeObserver(resettle);
$("topics").addEventListener("scroll", () => paint(true), { passive: true });

let day = [], dayLines = [], dayOf = "";
/** What the map is drawn from. */
async function loadDay() {
  if (worn !== "map" || dayOf === view.main.day) return;
  const mark = dayOf = view.main.day, r = await fetch("/day").then(r => (r.ok ? r.json() : null)).catch(() => null);
  if (dayOf !== mark) return; // A newer one is on its way.
  if (r) { dayLines = r; day = gather(r, known); } else dayOf = "";
  paint();
}
/** What the views know of the page. */
const page = {
  scroll: $("scroll"), talk: $("talk"), head: $("head"), colour: id => colour(id), title: id => titleOf(id),
  goesOn(id) { const t = view.topics.find(t => t.id === id); return !!t && ((!t.done && (agentsOn(id).some(a => a.state === "working") || needs(t))) || stack.card?.topic === id); },
  lit: (id, only = false) => (only ? hot === id : !lit() || hot === id),
  side: () => (wide.matches ? $("side").getBoundingClientRect().right - 1 : 0),
  row(id) {
    const box = $("topics").getBoundingClientRect(), topic = view.topics.find(t => t.id === id);
    // One that is folded away hangs from its project, or from the line of the quiet ones.
    const n = wide.matches && topic && ["topic", "older", "project", "quiet"].map(k => $("topics").querySelector(`:scope > [data-key="${CSS.escape(k === "topic" ? id : k === "quiet" ? k : `${k}:${topic.project}`)}"]`)).find(Boolean);
    if (!n) return null;
    const r = (n.querySelector(".row > i") ?? n).getBoundingClientRect();
    return Math.min(Math.max((r.top + r.bottom) / 2, box.top + 6), box.bottom - 6);
  },
  question() { const d = stack.card; return d?.topic && !$("table").hidden ? { box: $("face") ?? $("table"), topic: d.topic, beside: $("table").parentElement === $("panel") } : null; },
  day: () => day,
  async reach(m) {
    while (!open && loaded?.floor && m.at < loaded.floor) if (!(await further())) return;
    if (open) return;
    stick = false;
    hold({ id: m.id, at: m.at, y: $("scroll").clientHeight * .3 });
    paint(true);
  },
};

const tag = (id, says, hangs = true) => el("button", { class: "tag", style: `--t:${colour(id)}`, "data-hot": id, "data-peg": hangs && id, title: "Open its chat", onclick: () => show(id) }, el("i"), titleOf(id), says && el("small", {}, says));
/** What was done, in the colour of its topic. */
function deed(e) {
  const n = entry(e), id = aboutOf(e);
  if (!id || !known(id)) return n;
  n.classList.add("on");
  n.style.setProperty("--t", colour(id));
  n.dataset.hot = n.querySelector(".mark").dataset.peg = id;
  return n;
}
/** A message in a thread view, with its topics. */
function piece(m) {
  const { e } = m, tags = (ids, says) => ids.length > 0 && el("p", { class: "tags" }, ids.map(id => tag(id, says)));
  if (m.who === "you") return el("div", { class: "msg mine right" }, entry(e));
  // A brief is about many topics at once. A string from each would only be a tangle.
  if (e.brief) return el("div", { class: "msg says" }, entry(e), m.topics.length > 0 && el("details", { class: "covers" }, el("summary", {}, m.topics.length === 1 ? "1 topic" : `${m.topics.length} topics`), el("p", { class: "tags" }, m.topics.map(id => tag(id, "", false)))));
  if (m.who === "fetch") return el("div", { class: "msg says" }, entry(e), m.acts.map(deed), tags(m.topics.filter(id => !m.acts.some(a => aboutOf(a) === id))));
  if (m.who === "report") return el("div", { class: "msg report" }, tags(m.topics), el("p", { class: "gist" }, e.text), pictures(e.pictures), attached([...(e.files ?? []), ...(e.plays ?? [])], `main ${e.id}`));
  if (m.who !== "settled") return el("div", { class: "msg" }, deed(e));
  return el("div", { class: "msg answered right" }, tags(m.topics, e.how === "closed" ? "you closed" : e.how === "withdrawn" ? "taken back" : "you decided"), el("p", { class: "q" }, e.question), el("p", { class: "a" }, e.answer), pictures(e.pictures));
}

function pictures(all) {
  const list = all?.filter(p => !p.gone), gone = all?.filter(p => p.gone);
  if (gone?.length) return [pictures(list), el("p", { class: "files" }, gone.map(link))];
  return list?.length ? el("div", { class: "pictures" }, list.map((p, i) => el("button", { type: "button", onclick: () => look(list, i), "aria-label": `Open ${p.name}` }, el("img", { src: address("picture", p), alt: p.name }), el("span", {}, p.name.replace(/\.[a-z]+$/i, "").replace(/[-_]+/g, " "))))) : null;
}

const weight = n => (n < 1e3 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1e3)} kB` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(1)} GB`);
const link = f => (f.gone ? el("span", { class: "gone" }, f.name, el("small", {}, "no longer there")) : el("a", { href: address("file", f), target: "_blank" }, f.name, el("small", {}, weight(f.size))));
/** Players by the place they are in. One that is drawn again is the same one, so it plays on. */
const players = new Map();
function player(f, where) {
  const key = `${where} ${f.id} ${f.size}`, had = players.get(key);
  if (had) return had;
  const p = el(f.kind, { controls: true, preload: "metadata", playsInline: true, src: address("file", f), "aria-label": f.name });
  const box = el("div", { class: f.kind }, p, el("span", {}, f.name));
  // Not every film is one this browser can play. Then it is a file like any other.
  p.addEventListener("error", () => box.replaceChildren(el("p", {}, "This browser can't play it: ", link(f))));
  players.set(key, box);
  setTimeout(() => { for (const [k, b] of players) if (!b.isConnected) players.delete(k); }, 1000);
  return box;
}
/** The files that came with a message: played or shown when the browser can, else a link. */
function attached(list, where) {
  const of = kind => (list ?? []).filter(f => f.kind === kind && !f.gone), films = [...of("video").map(f => player(f, where)), ...of("picture").map(f => el("a", { href: address("file", f), target: "_blank" }, el("img", { src: address("file", f), alt: f.name }), el("span", {}, f.name)))];
  const rest = (list ?? []).filter(f => f.gone || f.kind === "page" || f.kind === "other");
  return [films.length > 0 && el("div", { class: "pictures films" }, films), of("audio").map(f => player(f, where)), rest.length > 0 && el("p", { class: "files" }, rest.map(link))].flat();
}

// ---- the table ----

/** The back-and-forth so far; a long one is folded, so the options stay in sight. */
function said(list) {
  if (!list.length) return null;
  const all = el("div", { class: "said" }, list.map(s => el("div", {}, el("b", {}, s.from === "you" ? "You" : "Agent"), s.from === "you" ? s.text : prose(s.text))));
  return list.reduce((n, s) => n + s.text.length, 0) < 320 ? all : el("details", { class: "before" }, el("summary", {}, "What was said before"), all);
}
const HEAD = { approval: "Needs your OK", chore: "For your hands", direction: "Your call", look: "Your eye" };
let tableDrawn = "";
function drawTable() {
  if (document.fullscreenElement) return;
  const d = stack.card, { chosen, changed } = stack.box;
  const asks = d ? JSON.stringify([d.id, d.closed, d.question, d.said?.length]) : "";
  if (asks !== tableAsks) { tableAsks = asks; tableSince = Date.now(); }
  const beside = !!d && aside && roomy.matches;
  drawPlace(d);
  // What comes in behind it leaves the card itself alone: a click may be on its way.
  const key = JSON.stringify([d, chosen, changed, d && titleOf(d.topic), beside, open]);
  if (key === tableDrawn) return;
  const box = $("table"), top = tableDrawn && JSON.parse(tableDrawn)[0]?.id === d?.id ? box.querySelector(".body")?.scrollTop ?? 0 : 0;
  tableDrawn = key;
  box.hidden = !d;
  $("panel").hidden = !beside;
  document.body.classList.toggle("beside", beside);
  if (beside !== (box.parentElement === $("panel"))) beside ? $("panel").append(box) : $("command").before(box);
  const move = el("button", { class: "move", onclick: () => { aside = !aside; localStorage.setItem("aside", aside ? "1" : ""); drawTable(); $("input").focus(); } }, beside ? "To the middle" : "To the side");
  if (d) {
    box.classList.toggle("wide", d.pictures?.length > 1 || d.files?.filter(f => f.kind === "video" || f.kind === "picture").length > 1);
    const yesno = yes => { if (fresh()) return; stack.settled(d); draw(); post("/confirm", { id: d.id, yes }).then(ok => landed(d.id)); };
    const [body, bottom] = d.closed ? [[
      el("div", { class: "from" }, el("span", {}, "No longer open")),
      prose(d.question ?? d.why, "question"),
      el("p", { class: "blocks" }, `It was answered somewhere else or taken back while you were on it. Nothing was sent${stack.box.text || stack.box.pics.length ? ", and your words are still in the box" : ""}.`),
    ], [el("div", { class: "foot" }, el("button", { onclick: () => { if (fresh()) return; stack.letGo(); draw(); $("input").focus(); } }, "Let it go"), move, place)]] : d.held ? [[
      el("div", { class: "from" }, el("span", {}, "Before I do this")),
      prose(d.why, "question"),
      d.detail && prose(d.detail, "blocks"),
      el("div", { class: "yesno" }, el("button", { class: "go", onclick: () => yesno(true) }, "Yes"), el("button", { class: "no", onclick: () => yesno(false) }, "No")),
    ], [el("div", { class: "foot" }, move, place)]] : [[
      el("div", { class: "from" }, open ? el("span", {}, "This topic asks") : el("button", { "data-hot": d.topic, onclick: () => show(d.topic) }, el("i", { class: "dot" }), titleOf(d.topic)), el("span", {}, d.message ? "Asked in its own session" : HEAD[d.kind] ?? "Your call")),
      changed && el("p", { class: "changed" }, `This question changed while you were answering it${chosen ? ". Your words still go to it" : ", so pick again"}.`),
      prose(d.question, "question", d.links),
      d.blocks && el("p", { class: "blocks" }, `Holding up: ${d.blocks}`),
      d.ships && el("p", { class: "blocks" }, `Its agent went ahead with ${d.pick ? keyOf(d, d.options.find(o => o.label === d.pick.label) ?? d.options[0]) : "its own choice"}. Answer only if you want something else.`),
      d.message && prose(d.message, "message", d.links),
      pictures(d.pictures),
      attached([...(d.files ?? []), ...(d.plays ?? [])], `card ${d.id}`),
      said(d.said),
    ], [
      d.options.length ? el("div", { class: "options" }, d.options.map(o => el("button", { class: "option", "aria-pressed": String(chosen === o.label), onclick: () => choose(o.label) },
        el("span", { class: "key" }, keyOf(d, o)), el("span", {}, o.label.length > 2 && el("b", {}, `${o.label}. `), inline(o.line), d.pick?.label === o.label && el("small", {}, el("b", {}, "Suggested. "), inline(d.pick.why)))))) : null,
      el("button", { class: "option own", "aria-pressed": String(chosen === OWN), onclick: () => choose(OWN) }, el("span", { class: "key" }, "↵"), el("span", {}, d.options.length ? "Something else, in your own words" : "Answer in your own words")),
      el("div", { class: "foot" }, el("button", { onclick: () => { if (fresh()) return; stack.putOff(); post("/later", { id: d.id }).then(ok => ok || landed(d.id)); draw(); } }, "Not now"), close(d), move, place),
    ]];
    $("face").replaceChildren(el("div", { class: "body" }, body.filter(Boolean)), el("div", { class: "bottom" }, bottom.filter(Boolean)));
    $("face").firstChild.scrollTop = top;
  }
}
/** For good, so it takes a second click. */
function close(d) {
  const b = el("button", { title: "Puts this question away for good. Its agent isn't told.", onclick: () => {
    if (fresh()) return;
    if (!b.classList.contains("sure")) { b.classList.add("sure"); b.textContent = "Close it unanswered?"; return; }
    stack.settled(d); draw(); $("input").focus();
    post("/close", { id: d.id }).then(() => landed(d.id));
  }, onblur: () => { b.classList.remove("sure"); b.textContent = "Close"; } }, "Close");
  return b;
}
const putOff = () => view.queue.filter(q => q.later).length;
/** Where the card in front is in the stack, with the way to the others. It outlives the card, so it can be pressed again and again. */
const place = el("span", { class: "place" }, el("button", { "aria-label": "The card before", title: "Alt+←", onclick: () => turnCard(-1) }, "‹"), el("span"), el("button", { "aria-label": "The next card", title: "Alt+→", onclick: () => turnCard(1) }, "›"), el("span"));
function drawPlace(d) {
  const { at, of } = stack.place, later = open ? 0 : putOff(), many = of > 1;
  $("table").dataset.behind = d ? Math.min(3, of - 1) : 0;
  const [before, count, next, rest] = place.children;
  before.hidden = next.hidden = count.hidden = !many;
  count.textContent = `${at} of ${of}`;
  rest.textContent = later ? `${later} put off` : "";
}
/** The server is done with a card. A moment later, if it still says that one is open, it asks again. */
function landed(id) { setTimeout(() => { stack.done(id); draw(); }, 1000); }
/** Turns to another card. The one that comes up rises from behind, the one before comes back from the front. */
function turnCard(step) {
  if (!stack.turn(step)) return;
  draw();
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) $("face").animate([{ transform: step > 0 ? "translateY(-9px) scale(.985)" : "translateY(12px)", opacity: .35 }, { transform: "none", opacity: 1 }], { duration: 150, easing: "ease-out" });
  $("input").focus();
}
/** A question that appeared a moment ago is not what a key or a click already on its way was meant for. One that closed
 * or changed under an answer gets longer: there is something to read first. */
const fresh = () => Date.now() - tableSince < (stack.card?.closed || stack.box.changed ? 1200 : 350);
function choose(label) {
  stack.choose(label);
  drawTable(); drawInput();
  $("input").focus();
}

// ---- one topic ----

async function show(id) {
  if (id === open) return;
  open = id;
  stack.go(id);
  detail = loaded = null;
  loadedFor = "";
  $("side").classList.remove("open");
  $("menu").setAttribute("aria-expanded", "false");
  stick = true;
  draw();
  toEnd();
  document.querySelector("#topics .row.open")?.scrollIntoView({ block: "nearest" });
  $("input").focus();
  calling.look();
}
/** Where a notification leads: to a chat, and there to a card or to a line. */
async function visit({ chat, id }) {
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  await show(view.topics.some(t => t.id === chat) ? chat : "");
  if (stack.to(id)) { draw(); return $("input").focus(); }
  await coming;
  const m = pieces.find(m => m.id === id), box = $("scroll").getBoundingClientRect(), r = m?.node.getBoundingClientRect();
  if (!m || (r.top >= box.top && r.bottom <= box.bottom)) return;
  stick = false;
  hold({ id, at: m.at, y: box.height * .15 });
  paint(true);
}
let loadedFor = "", coming = null;
/** Changes when there may be more to fetch about a topic: its agent's last words come when it stops. */
const state = id => JSON.stringify([agentsOn(id).map(a => [a.id, a.state]), view.queue.filter(q => q.topic === id).map(q => q.id)]);
async function loadTopic() {
  if (!open) return;
  const id = open;
  loadedFor = state(id);
  const r = await fetch(`/chat?id=${encodeURIComponent(id)}`).then(r => (r.ok ? r.json() : null)).catch(() => null);
  if (r && open === id) { detail = r; take(r); draw(); }
}
/** Whether a topic's goal and state are open under its title. */
let about = false;
$("more").addEventListener("click", () => { about = !about; drawTopic(); });
$("topic").addEventListener("click", e => { const id = e.target.closest("[data-go]")?.dataset.go; if (id) go(id); });
function drawTopic() {
  const t = view.topics.find(t => t.id === open);
  $("title").textContent = t ? t.title : "Main chat";
  $("star").hidden = !t;
  if (t) { for (const [k, v] of Object.entries(starred(t.star))) $("star").setAttribute(k, v); $("star").textContent = t.star ? "★" : "☆"; }
  $("more").hidden = !t;
  $("more").setAttribute("aria-expanded", String(about));
  $("topic").hidden = !t || !about;
  if (!t) return;
  const line = (name, ...what) => (what.flat().some(Boolean) ? [el("dt", {}, name), el("dd", {}, ...what)] : []);
  const tasks = view.tasks.filter(x => x.topic === t.id && x.how !== "dropped").sort((a, b) => !!a.ended - !!b.ended || b.moved - a.moved), on = agentsOn(t.id);
  morph($("topic"), [...line("Goal", inline(t.goal)), ...line("Now", inline(t.now)), ...line("Next", inline(t.next)),
    ...line("Tasks", tasks.map(x => {
      const l = taskLine(x, view.standing[x.id]);
      return el("div", { class: `task ${l.look}`, style: `--t:${colour(t.id)}`, "data-key": x.id }, el("em", {}, x.title), bar(l.bar), el("span", { class: "says" }, l.much && el("strong", {}, l.much), " ", l.says), x.steps.length > 0 && steps(x, l));
    })),
    ...line("Agents", on.length ? on.map(a => el("div", { class: `on ${a.state}`, "data-key": a.id, "data-agent": a.id }, el("button", { "data-go": a.id, title: "Click to go to it in Corgi, right-click for more" }, el("i"), el("b", {}, nameOf(a, t.title)), " ", doing(a)), setOff(a) && el("small", {}, setOff(a)))) : "None is on it now. Say something here and one picks it up.")]);
}

// ---- pictures at full size ----

const large = viewer($("viewer")), look = large.look;

// ---- the input ----

/** What a line that starts with a slash asks of Fetch itself: its name and the rest. A path is not one. */
function command(text) {
  const m = /^\/([a-z]*)(?:\s+([^]*))?$/i.exec(text);
  return m && { name: m[1].toLowerCase(), args: (m[2] ?? "").trim() };
}
function drawInput() {
  fill();
  const input = $("input"), d = view && stack.card, { chosen } = stack.box, cmd = command(input.value);
  const o = d?.options?.find(o => o.label === chosen), own = !!d && chosen === OWN, routed = (own || !!o) && !cmd && !d.closed;
  $("form").classList.toggle("to-agent", routed);
  $("to").hidden = !routed;
  if (routed) $("to").replaceChildren(el("span", {}, "To the agent on ", el("b", {}, titleOf(d.topic)), o && `, with answer ${keyOf(d, o)}`), el("button", { type: "button", onclick: () => choose(chosen) }, "Write to Fetch instead"));
  input.placeholder = d?.closed ? "" : o ? "Add a comment, or just press Enter" : own ? "Write your answer" : d?.held ? "Yes, no, or what to change" : open ? `About ${titleOf(open)}` : d ? "Answer, or say anything else" : "What do you need?";
  $("send").textContent = cmd ? (cmd.name === "restart" ? "Restart" : cmd.name === "settings" ? "Open" : "Set") : d?.closed ? "Send" : o ? `Answer ${keyOf(d, o)}` : own ? "Answer" : "Send";
  $("send").disabled = cmd ? !(cmd.name === "restart" || cmd.name === "settings" || (cmd.name === "model" && cmd.args)) : d?.closed || (!ready() && !o);
  drawCommand(cmd);
  drawAttached();
  input.style.height = "auto";
  input.style.height = input.scrollHeight + "px";
  const off = !view ? 0 : open ? view.queue.filter(q => stack.hushed.has(q.id)).length : putOff();
  if (view && !d && off && !cmd) return hintBack(off);
  $("hint").textContent = cmd ? (cmd.name && "restart".startsWith(cmd.name) ? "/restart closes Fetch and starts it again. Your agents keep running." : cmd.name && "settings".startsWith(cmd.name) ? "/settings opens the settings: alerts, models, agents and folders."
    : "model".startsWith(cmd.name) ? `For example /model sonnet high. It counts from your next message.${cmd.name ? "" : " There are also /settings and /restart."}` : `Fetch has no /${cmd.name}. It has /model, /settings and /restart. Start with a space to say it as it is.`)
    : routed ? "Goes straight to that agent, as you write it. Esc goes back to Fetch."
    : d?.closed ? "Let the closed question go first; then these words go to Fetch."
    : d && !d.held && !input.value ? `What you type goes to Fetch. ${d.options.length ? `Keys 1–${d.options.length} or Enter answer` : "Enter answers"} the agent.${stack.place.of > 1 ? " Alt+← → turns the cards." : ""}` : "";
}
function drawCommand(cmd) {
  const on = !!cmd && !!view?.assistant && "model".startsWith(cmd.name);
  $("command").hidden = !on;
  if (!on) return;
  const now = view.assistant, set = args => () => setModel(args);
  const row = (name, list, is, label, args) => el("div", { class: "pickrow" }, el("span", {}, name), list.map(x => el("button", { type: "button", "aria-pressed": String(is(x)), onclick: set(args(x)) }, label(x))));
  $("command").replaceChildren(el("p", {}, "What Fetch itself thinks with. Your agents keep their own."),
    row("Model", view.models, m => m === now.model, modelName, m => m), row("Effort", view.efforts, e => e === now.effort, e => e, e => e));
}
async function setModel(args) {
  if (!(await post("/model", { args }))) return;
  if (command(stack.box.text)) stack.typed("");
  drawInput();
  $("input").focus();
  notice = "Changed. It counts from your next message.";
  drawBusy();
  setTimeout(() => { notice = ""; drawBusy(); }, 5000);
}
function hintBack(n) {
  $("hint").replaceChildren(`${n} ${n === 1 ? "question" : "questions"} put off. `, el("button", { class: "quiet", onclick: () => { if (!open) return post("/back", {}); stack.recall(); draw(); } }, "Bring back"));
}
function drawBusy() {
  // While it restarts, Fetch is away for a moment and says so above.
  const bad = (error === GONE && (renewing || view?.update?.restarting) ? "" : error) || view?.trouble || view?.notice, now = view?.doing[open], text = bad || notice || (now?.what ? now.what + "…" : "");
  $("busy").replaceChildren(text, ...(now && text && !bad && !notice ? [" ", el("button", { class: "quiet", onclick: () => post("/hush", { topic: open }) }, "Stop")] : []));
  $("busy").className = bad ? "trouble" : "";
}
const ready = () => !!stack.box.text.trim() || stack.box.pics.length > 0;

// ---- pasted pictures ----

async function attach(files) {
  for (const f of files) {
    if (stack.box.pics.length >= 8) return fail("Only 8 pictures go with one message.");
    if (f.size > 20 * 1024 * 1024) { fail("That picture is over 20 MB."); continue; }
    const a = { url: URL.createObjectURL(f), id: "" };
    stack.pin(a);
    drawInput();
    try {
      const r = await fetch("/paste", { method: "POST", headers: { "Content-Type": f.type }, body: f });
      const v = await r.json().catch(() => null);
      if (!r.ok) throw Error(v?.error || "Fetch didn't take that picture.");
      a.id = v.id;
      fail("");
    } catch (e) {
      stack.unpin(a);
      fail(e instanceof TypeError ? "Fetch isn't running, so the picture wasn't added." : e.message);
    }
    drawInput();
  }
}
function drawAttached() {
  const { pics } = stack.box;
  $("attached").hidden = !pics.length;
  $("attached").replaceChildren(...pics.map(a => el("figure", { class: a.id ? "" : "coming" }, el("img", { src: a.url, alt: "Pasted picture" }),
    el("button", { type: "button", "aria-label": "Remove this picture", onclick: () => { stack.unpin(a); drawInput(); $("input").focus(); } }, "×"))));
}
const images = d => [...(d?.files ?? [])].filter(f => f.type.startsWith("image/"));
document.addEventListener("paste", e => {
  const files = images(e.clipboardData);
  // A copy from a document carries its text and a picture of it: the text is what was meant.
  if (!files.length || e.clipboardData.getData("text/plain").trim()) return;
  e.preventDefault();
  $("input").focus();
  attach(files);
});
document.addEventListener("dragover", e => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); });
document.addEventListener("drop", e => {
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault(); // Never leave the page for a dropped file.
  const files = images(e.dataTransfer);
  files.length ? attach(files) : fail("Only pictures can be added here.");
});

async function send() {
  const d = view && stack.card, { chosen, text, pics } = stack.box, cmd = command(text);
  if (cmd) {
    if (cmd.name === "model" && cmd.args) await setModel(cmd.args);
    if (cmd.name === "settings") { stack.typed(""); drawInput(); openSettings(); }
    if (cmd.name === "restart") { stack.typed(""); drawInput(); await restart(); }
    return;
  }
  if (d && (d.closed || fresh())) return; // The words stay in the box.
  if (pics.some(a => !a.id)) return; // A picture is still on its way; the words stay in the box.
  if (!text.trim() && !pics.length) {
    if (d && !d.held && !chosen) return choose(OWN);
    if (!chosen || chosen === OWN) return;
  }
  const sent = stack.take(), ids = pics.map(a => a.id);
  if (!chosen) stick = true;
  draw();
  const ok = await (chosen ? post("/pick", { id: d.id, label: chosen === OWN ? "" : chosen, note: text, pictures: ids, topic: sent.chat, rev: d.rev })
    : post("/say", { text, table: sent.about, topic: sent.chat, pictures: ids }));
  if (!ok) { stack.back(sent); draw(); }
  else if (chosen) landed(d.id);
}
$("form").addEventListener("submit", e => { e.preventDefault(); send(); });
$("input").addEventListener("input", () => { stack.typed($("input").value); drawInput(); });
$("model").addEventListener("click", () => { if (!$("input").value.trim()) stack.typed("/model "); drawInput(); $("input").focus(); });
roomy.addEventListener("change", () => view && drawTable());
$("menu").addEventListener("click", () => $("menu").setAttribute("aria-expanded", String($("side").classList.toggle("open"))));
document.addEventListener("keydown", e => {
  if (e.isComposing) return;
  if (document.fullscreenElement || document.querySelector("dialog.big[open]")) return; // A film's own keys, and the panel's.
  if ($("viewer").open) return large.key(e);
  const input = $("input"), inInput = document.activeElement === input;
  if (e.key === "Enter" && inInput && !e.shiftKey) { e.preventDefault(); return send(); }
  if (e.key === "Escape") {
    if ($("side").classList.contains("open")) $("menu").click();
    else if (stack.box.chosen && !stack.card?.closed) choose(stack.box.chosen);
    else if (open) show("");
    return;
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && /^Digit[1-4]$/.test(e.code) && !open) { e.preventDefault(); return chooseView(Object.keys(VIEWS)[e.code.slice(-1) - 1]); }
  // With a card up these are its keys, even when it is the only one: the browser's own Back would leave the page.
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight") && view && stack.card) { e.preventDefault(); return turnCard(e.key === "ArrowRight" ? 1 : -1); }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const d = view && stack.card;
  // The key shown on an option picks it; where letters are shown, digits count them.
  const o = d && /^\d$/.test(e.key) && !input.value && !d.held && !d.closed && (d.options.find(o => keyOf(d, o) === e.key) ?? (d.options.some(o => /^\d$/.test(keyOf(d, o))) ? null : d.options[e.key - 1]));
  if (o) { e.preventDefault(); return choose(o.label); }
  if (!inInput && e.key.length === 1 && e.key !== " ") input.focus();
});

// A film that fills the screen would fall out of it when what is around it is drawn anew. That waits.
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) draw(); });
function draw() {
  if (!view) return;
  if (open && !view.topics.some(t => t.id === open)) return show("");
  if (!open) take(view.main);
  else if (loaded) for (const { topics, ...e } of view.recent) if (topics.includes(open)) e.gone ? loaded.lines.delete(e.id) : loaded.lines.set(e.id, e);
  $("mode").textContent = view.mode === "demo" ? "demo, nothing here is real" : "";
  $("model").textContent = `${modelName(view.assistant.model)}, ${view.assistant.effort}`;
  const n = view.queue.length + view.holds.length;
  document.title = `${n ? `(${n}) ` : ""}${open ? `${titleOf(open)} · ` : ""}Fetch`;
  day = gather(dayLines, known);
  drawViews(); drawTopics(); drawTopic(); drawTable(); drawTalk(); drawInput(); drawBusy(); drawUpdate(); drawNews();
  loadDay();
  if (open && loadedFor !== state(open)) coming = loadTopic();
}
const events = new EventSource("/events");
events.onmessage = e => {
  const before = view, first = !view, { own, kept, live, doing: now, stream: mine } = JSON.parse(e.data);
  view = { ...view, ...own, ...kept, ...live, ...(now && { doing: now }) };
  if (mine) { stream = mine; calling.connected(); }
  if (kept) calling.heard(before, view);
  if (error === GONE) { error = ""; loaded = null; loadedFor = ""; } // Lines may have been missed meanwhile.
  if (!first && !own && !kept) {
    // Often only a line of an agent, or a few more words of a reply.
    if (live) { drawTopics(); drawTopic(); dim(); if (open && loadedFor !== state(open)) loadTopic(); }
    if (now) drawTalk();
    return drawBusy();
  }
  followUpdate(first);
  first ? pickUp() : hear();
  draw();
  // After a refresh the user is where they were, and needs no brief for it.
  if (first && !renewing && !refreshed) sit();
};
events.onerror = () => fail(GONE);
const sit = () => { if (!document.hidden) post("/sit", {}); };
document.addEventListener("visibilitychange", sit);
// Times are told as "4 min ago".
setInterval(() => { if (view) { drawTopics(); drawTopic(); } }, 30_000);
