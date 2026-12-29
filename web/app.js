// Draws what the server pushes. All text from agents goes in as text, never as markup.
import { address, copyCode, copyPlain, el, morph, time } from "./dom.js";
import { inline, prose } from "./markdown.js";
import { sorting } from "./drag.js";
import { closeMenu, choices, menu, things } from "./menu.js";
import { bar, doing, drawSide, left, nameOf, over, plan, setOff, starred, steps, taskLine } from "./side.js";
import { briefly, drawSnoozed, gist, times, usual, was, when } from "./snooze.js";
import { of as standsIn, OWN, Stack } from "./stack.js";
import { cameWith, fold, holds, idsOf, picturesBefore, sumOf, underWords } from "./fold.js";
import { alarm } from "./alarm.js";
import { folders } from "./folders.js";
import { following } from "./follow.js";
import { modelName, settings } from "./settings.js";
import { aboutOf, gather, hue, INDIGO, views, WARM } from "./threads.js";
import { column } from "./thread.js";
import { clearing } from "./tidy.js";
import { drawChanges } from "./changes.js";
import { fonts } from "./fonts.js";
import { followRoom, longPress, onPhone, restKeys, sidePanel, toField } from "./small.js";
import { isPhone } from "./phone.js";

fonts(document.querySelector('meta[name="fonts"]').content);
import { viewer } from "./viewer.js";

const $ = id => document.getElementById(id);

/** `open` is the topic whose chat is on the screen, "" for the main one. */
let view = null, open = "", detail = null, error = "";
let tableAsks = "", tableSince = 0, notice = "";
/** The cards that wait, and what is in the box: words, pictures, and the answer picked on the card in front. */
const stack = new Stack();
const roomy = matchMedia("(min-width: 1120px)");
let aside = localStorage.getItem("aside") === "1";

/** What the server answers. Without a body it is only asked. */
async function ask(path, body) {
  const r = await fetch(path, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), v = await r.json().catch(() => null);
  // From another device it is what stands in between that says Fetch is away.
  if (r.status >= 502 && r.status <= 504) throw new TypeError("away");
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
/** The computer Fetch runs on when the page is open on another one, which may have a Fetch of its own. */
const AWAY = location.hostname === "127.0.0.1" ? "" : location.hostname.split(".")[0];
/** Fetch sends a beat every 20 seconds. This long without one, the line is dead. */
const BEATS = 50_000;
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
const drawNews = () => drawChanges($("changes"), view?.changes ?? [], titles => { post("/changes", { titles }); toBox(); });
function drawUpdate() {
  const u = view?.update, busy = renewing || !!u?.restarting, old = !!u && (u.ready || u.build !== BUILD), key = u && u.build + u.ready + u.failed;
  const on = !!u && (busy || ((old || !!u.failed) && dismissed !== key));
  $("update").hidden = !on;
  if (!on) return;
  $("update").className = u.failed && !busy ? "trouble" : "";
  const button = (label, does, cls) => el("button", { class: cls, onclick: does }, label);
  $("update").replaceChildren(...(busy ? [el("p", {}, el("b", {}, "Restarting. "), Object.keys(view.doing).length ? "Fetch finishes what it is doing first." : "Your agents keep running.")]
    : [el("p", {}, ...(u.failed ? [el("b", {}, u.ready ? "The new version doesn't start, so this one goes on. " : "Fetch couldn't restart, so it goes on as it is. "), u.failed] : [el("b", {}, "New version. "), "Refresh recommended."])),
      button(u.failed ? "Try again" : "Refresh", u.failed ? restart : renew, "go"), button("Not now", () => { dismissed = key; drawUpdate(); toBox(); }, "quiet")]));
}

// What is written and not sent outlives a refresh, in this tab.
document.addEventListener("copy", copyPlain);
document.addEventListener("click", copyCode);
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
function hear() { stack.heard(view.holds.map(h => ({ ...h, in: chatOf(h) })), view.queue, view.reports, atHand()); askEarlier(); }
/** Has the earlier reports read on the cards that somebody at the page is about to see, the one in front first. While nobody is, more may come in, and reading them each time would be for nothing. */
let askedEarlier = { what: "", at: 0 };
function askEarlier() {
  if (!atHand()) return;
  const front = stack.card, cards = [front, ...stack.reports.filter(r => r.id !== front?.id)].filter(c => c?.earlier && !c.later && !c.closed && !sumOf(c)).map(idsOf), what = JSON.stringify(cards);
  if (!cards.length || (what === askedEarlier.what && Date.now() - askedEarlier.at < 25_000)) return;
  askedEarlier = { what, at: Date.now() };
  ask("/earlier", { cards }).catch(() => {});
}
/** Whether somebody is at the page: what they may be reading stays as it is. */
let moved = 0;
for (const how of ["pointerdown", "pointermove", "wheel", "keydown", "touchmove"]) addEventListener(how, () => {
  const back = Date.now() - moved > 5000;
  moved = Date.now();
  if (back && view) askEarlier();
}, { passive: true, capture: true });
const atHand = () => !document.hidden && document.hasFocus() && Date.now() - moved < 120_000;
function fill() { if ($("input").value !== stack.box.text) $("input").value = stack.box.text; }

const titleOf = id => view.topics.find(t => t.id === id)?.title ?? "";

/** The chat an act asks in. One whose topic is gone asks in the main one. */
const chatOf = h => (view.topics.some(t => t.id === h.in) ? h.in : "");
/** Agents write about "option B", so a short label is shown as it is. */
const keyOf = (d, o) => (o.label.length <= 2 ? o.label : String(d.options.indexOf(o) + 1));

/** What asks is warm, what only tells something is indigo. */
const tone = d => (d.report ? INDIGO : WARM);
/** How much a card presses, which its border shows: 1 when work stands still until the user is there, 2 when it is about something that can't be undone. */
const presses = d => (!d || d.closed ? 0 : d.kind === "approval" ? 2 : d.urgent || d.held ? 1 : 0);
const press = (e, n) => { for (const k of [1, 2]) e.classList.toggle(`press${k}`, n === k); };
/** A topic's colour. The one whose card is in front has the card's everywhere. */
const colour = id => (stack.card?.topic === id ? tone(stack.card) : hue(view.topics.find(t => t.id === id)?.colour ?? 0));

// ---- planning threads ----

/** The topic the open thread grew out of. */
const grownFrom = () => view.topics.find(t => t.id === open)?.from ?? "";
/** Whether the open chat is a planning thread's, and has its plan beside it. */
const planned = () => (open && view?.plans?.[open]) || null;
let planOpen = false, toOpen = "";
const drawColumn = column($("thread"), { post, title: titleOf, show: id => show(id), back: () => { if (roomy.matches) toBox(); }, shut: () => { planOpen = false; drawPlan(); $("showplan").focus(); } });
/** Beside the talk where there is room, else over it once asked for. */
function drawPlan() {
  const p = planned(), side = !!p && roomy.matches;
  if (!p) planOpen = false;
  document.body.classList.toggle("planning", side);
  $("thread").hidden = !p || !(side || planOpen);
  $("thread").classList.toggle("over", !side);
  $("showplan").hidden = !p || side;
  $("showplan").setAttribute("aria-expanded", String(planOpen));
  if (p) $("thread").style.setProperty("--t", colour(open));
  if (p) drawColumn(open, p, view.pieces, view.topics.find(t => t.id === open)?.goal);
}
$("showplan").addEventListener("click", () => { planOpen = !planOpen; drawPlan(); });
/** Opens a new one. It is shown as soon as the page has heard of it. */
/** `on` is a project for an empty one, or what it is to be about: a topic, a card, or something said. */
async function newPlan(on) {
  if (!on.card) brings = false;
  try { toOpen = (await ask("/plan", on)).topic; fail(""); } catch (e) { return fail(e instanceof TypeError ? GONE : e.message); }
  arrive();
}
/** A thread on a line of the chat. Where nothing says which project it is about, the user does, at the point where they clicked. */
function planOn(e, ...at) {
  const topics = [...new Set([open, e.plan?.topic, e.topic, ...(e.about ?? [])])].flatMap(id => view.topics.find(t => t.id === id) ?? []), all = [...new Set(topics.map(t => t.project))], project = e.plan?.project || (all.length === 1 ? all[0] : "");
  const go = project => newPlan({ said: e.id, topic: e.plan?.topic ?? "", project });
  if (project || topics.length === 1 || !view.projects.length) return go(project);
  if (view.projects.length === 1) return go(view.projects[0].id);
  menu(...at, "Which project is it about?", view.projects.map(p => ({ label: p.name, id: p.id })), p => go(p.id));
}
function arrive() { if (!toOpen || !view.topics.some(t => t.id === toOpen)) return; const id = toOpen; toOpen = ""; brings ? bring(id) : show(id); }
/** What was typed on the card goes along, unsent. */
let brings = false;
function bring(id) {
  const { text, pics } = stack.box;
  brings = false;
  stack.box.chosen = "";
  stack.typed("");
  for (const p of pics) stack.unpin(p);
  show(id);
  if (text.trim()) stack.typed([stack.box.text, text].filter(Boolean).join("\n"));
  for (const p of pics) stack.pin(p);
  if (text || pics.length) { fill(); draw(); toBox(); }
}

// ---- topics ----

const keep = (key, normal) => { try { return JSON.parse(localStorage.getItem(key)) ?? normal; } catch { return normal; } };
/** What the user folded (1) or unfolded (0) in the sidebar, where that is not how it comes, whether agents are hidden, and whether the active topics come first. */
const side = { folds: keep("folds", {}), hide: keep("hideAgents", false), active: keep("activeFirst", false), moving: "", order: null, fresh: "", naming: "" };
const panel = sidePanel({ side: $("side"), button: $("menu"), shut: $("shut"), shade: $("shade") });
/** Where the user most likely goes on: they can write at once. */
const toBox = () => toField($("input"));
let drawing = false;
/** What is known, with the projects in the order the user is just giving them. */
const asPut = () => (side.order ? { ...view, order: side.order } : view);
const needs = t => view.queue.some(q => q.topic === t.id && !q.later) || view.holds.some(h => h.topic === t.id);
const agentsOn = id => view.agents.filter(a => a.topic === id);
function drawTopics() {
  // A row that changes its place takes the keyboard from the field in it. That is no end of the writing: it is given back.
  const f = document.activeElement?.matches(".rename") && document.activeElement, at = f && [f.selectionStart, f.selectionEnd, f.selectionDirection];
  drawing = true;
  morph($("topics"), drawSide(asPut(), { ...side, open, front: stack.card?.topic }, colour));
  drawing = false;
  if (f?.isConnected && document.activeElement !== f) { f.focus({ preventScroll: true }); f.setSelectionRange(...at); }
  if (side.naming && !document.querySelector("#topics .rename")) side.naming = "";
  $("agents").hidden = !view.agents.length;
  $("agents").textContent = side.hide ? "Show agents" : "Hide agents";
  $("active").setAttribute("aria-pressed", String(side.active));
}
$("agents").addEventListener("click", () => { side.hide = !side.hide; localStorage.setItem("hideAgents", side.hide); drawTopics(); dim(); });
$("active").addEventListener("click", () => {
  side.active = !side.active;
  localStorage.setItem("activeFirst", side.active);
  drawTopics(); dim();
  side.active ? along.go(() => $("topics").scrollTo({ top: 0, behavior: "instant" })) : along.reveal(true);
});
const along = following($("side"), $("topics"), { card: () => stack.card, chat: () => open, row: () => $("topics").querySelector(".topic.front > .row"), busy: () => !!(side.moving || side.naming) });
/** What a key of the sidebar stands for: a topic's id, or a project's as "project:ID". */
const thing = key => (key.startsWith("project:") ? view.projects.find(p => p.id === key.slice(8)) : view.topics.find(t => t.id === key));
/** Changes a name right where it stands. */
function rename(key) {
  side.naming = key;
  if (!wide.matches) panel.open(true);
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
  if (what === "plan") newPlan({ project: id });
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
$("tidy").addEventListener("click", clearing($("clear"), { ask, projects: () => standing(), show: () => toBox() }));
for (const id of ["tidy", "prefs"]) $(id).addEventListener("click", () => panel.open(false));
/** What Fetch calls the connection its news comes over. */
let stream = "";
const calling = alarm({ view: () => view, chat: () => open, titleOf, visit, ask, tell(on) { if (stream) ask("/alerts", { stream, on }).catch(() => {}); } });
const openSettings = settings($("settings"), { ask, calling, talk: { ways: () => Object.entries(VIEWS).map(([name, [label, says]], i) => ({ name, label, says, key: `Alt+${i + 1}`, fits: fits(name) })), now: () => choice, choose: chooseView } });
$("prefs").addEventListener("click", openSettings);
const openFolders = folders($("folders"), { ask });
/** To the agent's own pane in Corgi. From another device its window can't come forward, so that is said. */
async function go(agent) { if (await post("/go", { agent }) && AWAY) tell("Corgi here shows it now."); }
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
  else menu(...at, x.title ?? x.name, things(x, key.startsWith("project:")), c => (c.does === "star" ? star(x.id) : c.does === "folders" ? openFolders(x) : c.does === "plan" ? newPlan(key.startsWith("project:") ? { project: x.id } : { topic: x.id }) : c.does === "archive" ? archive(x) : c.does === "bring" ? post("/bring", { topics: [x.id] }) : rename(key)));
});
if (isPhone(navigator) && !/Android/.test(navigator.userAgent)) for (const box of [$("side"), $("head")]) longPress(box);
$("talk").addEventListener("contextmenu", e => {
  // What the browser's own menu is good for keeps it: marked words, links, pictures, films, code.
  if (e.shiftKey || planned() || String(getSelection()).trim() || e.target.closest("a, button, img, video, audio, pre, code, input")) return;
  const m = pieces.find(m => m.node.contains(e.target)), r = m?.node.getBoundingClientRect();
  if (!m || !["you", "fetch", "agent", "report"].includes(m.who) || !loaded?.lines.has(m.id)) return;
  e.preventDefault();
  const at = e.button !== 2 && !e.pointerType ? [r.left + 24, r.bottom] : [e.clientX, e.clientY];
  menu(...at, gist(m.e.text || "A picture").slice(0, 60), [{ label: "Plan this together", says: "Opens a planning thread on it. Nothing is built before you hand it off." }], () => planOn(m.e, ...at));
});
/** Puts a topic out of sight with its agents' tabs, or says why it stays. */
async function archive(t) {
  let r;
  tell(`Archiving ${t.title}…`);
  try { r = await ask("/archive", { topic: t.id }); fail(""); } catch (e) { tell(""); return fail(e instanceof TypeError ? GONE : e.message); }
  if (r.stays) { tell(""); return fail(`${t.title} stays: ${r.stays}.`); }
  if (open === t.id) await show("");
  tell(`Archived ${t.title}. “Clean up” can bring it back.`);
}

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
/** How the user talks to the open topic's agent directly, while the chat is switched over to it. */
const direct = () => (open && view?.talk?.[open]) || null;
/** What the one is called that the user talks to there. */
const whoTalks = a => (view.topics.find(t => t.id === open)?.kind === "plan" ? "Planner" : nameOf(a, titleOf(open)));
/** The open chat in order of time. A topic's also has what its agent said last, and every chat the reply that is being written. */
function timeline() {
  if (!loaded) return [];
  // A line from before the floor came because it changed. It shows once what is around it is loaded.
  const lines = [...loaded.lines.values()].filter(l => l.at >= loaded.floor), talk = direct(), said = open && detail?.said, now = view.doing[open]?.words;
  // On the card or in a report already, when it is what they say.
  // In a direct talk it comes as a line of its own.
  if (said && said.at >= loaded.floor && !(talk && said.at >= talk.since) && stack.card?.message !== said.text && !lines.some(l => l.who === "agent" && (l.text.trim() === said.text.trim() || (l.direct && said.text.trim().endsWith(l.text.trim()))))) lines.push({ id: "said", at: said.at, who: "agent", kind: "last", text: said.text, by: said.by, name: said.name, provider: said.provider, links: said.links, plays: said.plays });
  if (talk?.writes && !loaded.lines.has(talk.writes.id)) lines.push({ ...talk.writes, who: "agent", kind: "said", direct: true, in: open, by: talk.agent, name: talk.name, provider: talk.provider });
  lines.sort((a, b) => a.at - b.at);
  // A film that is named again and again plays where it was named last. Before that its name is a link.
  const played = new Set();
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].plays) lines[i] = { ...lines[i], plays: lines[i].plays.filter(f => !played.has(f.id) && played.add(f.id)) };
  const told = talk ? asksIn(underWords(lines)) : lines;
  if (now) told.push({ id: "doing", at: Date.now(), in: open, who: "fetch", text: now, about: [], to: lines.findLast(l => l.who === "you" && l.in === open)?.id });
  return told;
}
/** With the open questions of this talk. One that Fetch found in the words of a message stands under that; any other where it was asked. */
function asksIn(lines) {
  const flat = t => t.replace(/\s+/g, "");
  for (const q of stack.asked) {
    const whole = q.message && flat(q.message), from = whole ? lines.findLastIndex(l => l.who === "agent" && l.direct && l.text.trim() && whole.endsWith(flat(l.text))) : -1;
    const at = from < 0 ? lines.findLastIndex(l => l.at <= q.at) : from, mine = stack.card?.id === q.id;
    lines.splice(at + 1, 0, { id: q.id, at: lines[at]?.at ?? q.at, who: "asks", q, under: from >= 0, chosen: mine ? stack.box.chosen : "", changed: stack.box.changed && (mine || (!stack.card && stack.box.about === q.id)) });
  }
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
const MARK = { doing: "…", done: "✓", failed: "!", asking: "?", declined: "–", stopped: "■", undone: "↩" };
const BY = { report: "reported", said: "said", note: "noted", last: "said last" }, OWNLY = { report: "Report", note: "Note" };
function entry(e) {
  // In a topic's chat, what was said about it in the main one.
  const from = open && e.in === "" && (e.who === "you" || e.who === "fetch") && el("p", { class: "from" }, "in the main chat");
  if (e.who === "you") return from || e.pictures ? el("div", { class: "you" }, e.text && el("p", {}, e.text), pictures(e.pictures), from) : el("p", { class: "you" }, e.text);
  if (e.who === "fetch") {
    const p = prose(e.text, `fetch${e.brief ? " brief" : ""}${e.failed ? " failed" : ""}`);
    return from || e.pictures ? el("div", {}, p, pictures(e.pictures), from) : p;
  }
  if (e.who === "asks") return asking(e);
  // The user talks to it, so its words stand as Fetch's own do elsewhere: they are the other side of the chat, and nobody quotes them.
  if (e.who === "agent" && e.direct) return el("div", { class: "direct", "aria-label": whoTalks(e), role: "group" }, prose(e.text, "", e.links), pictures(e.pictures), attached([...(e.files ?? []), ...(e.plays ?? [])], e.id));
  if (e.who === "agent" && onCard(e)) return el("div", { class: "agent report carded", style: `--t:${INDIGO}` }, el("p", { class: "by" }, el("b", {}, nameOf(e, titleOf(e.topic || open))), " reported", el("button", { class: "quiet", title: "Bring its card to the front", onclick: () => { toCard(e.id); } }, "On its card")), el("p", { class: "gist" }, gist(e.text)),
    // In a talk the card is minimized.
    direct() && [pictures(e.pictures), attached([...(e.files ?? []), ...(e.plays ?? [])], e.id)]);
  if (e.who === "agent") {
    // Also what it wrote before the talk began is its own side of it.
    const talk = direct(), own = talk && (e.topic || open) === open && (!e.by || e.by === talk.agent);
    const live = view.agents.some(a => a.id === e.by);
    return el("div", own ? { class: "direct" } : { class: `agent ${e.kind}`, style: `--t:${hue(view.topics.find(t => t.id === (e.topic || open))?.colour ?? 0)}` },
      own ? OWNLY[e.kind] && el("p", { class: "by" }, OWNLY[e.kind]) : el("p", { class: "by" }, el("b", {}, nameOf(e, titleOf(e.topic || open))), ` ${BY[e.kind]}`, live && el("button", { class: "quiet", title: "Go to it in Corgi", onclick: () => go(e.by) }, "Go to it")),
      prose(e.text, "", e.links), pictures(e.pictures), attached([...(e.files ?? []), ...(e.plays ?? [])], e.id),
    e.offer && el("p", { class: "offer" }, `Offers to go on with “${e.offer.title}”. `, e.taken ? "Started." : el("button", { class: "quiet", onclick: () => say(`Start “${e.offer.title}”.`) }, "Start it")));
  }
  // In a talk the answer is the user's own line in it.
  if (e.who === "settled" && direct() && !e.rests && ["answered", "replied"].includes(e.how)) return el("div", { class: "answered" }, el("p", { class: "settled" }, e.question), el("div", { class: "you" }, e.answer && el("p", {}, e.answer), pictures(e.pictures)));
  if (e.who === "settled") return el("p", { class: "settled" }, open ? e.question : titleOf(e.topic) || "Settled", el("strong", {}, e.answer), e.rests && ` by your decision “${e.rests.replace(/\.$/, "")}”`, e.pictures && ` with ${e.pictures.length === 1 ? "a picture" : `${e.pictures.length} pictures`}`);
  const line = [e.state === "asking" ? "Waits for your yes" : e.line, e.rests && el("span", { class: "why" }, ` · by your decision “${e.rests}”`), e.state === "declined" && ` · ${e.why}`, e.state !== "asking" && e.state !== "declined" && e.why && el("span", { class: "why" }, ` · ${e.why}`), e.state === "declined" && el("span", { class: "why" }, " · you said no"), e.state === "stopped" && el("span", { class: "why" }, " · stopped again"), e.state === "undone" && el("span", { class: "why" }, " · you took it back, so it asks you")];
  return el("div", { class: `act ${e.state}` }, el("span", { class: "mark", "aria-label": e.state }, MARK[e.state]),
    e.detail ? el("details", {}, el("summary", {}, line), prose(e.detail, "detail", e.links), pictures(e.pictures), attached([...(e.files ?? []), ...(e.plays ?? [])], e.id)) : el("p", { class: "line" }, line),
    e.stop && e.state === "done" ? el("button", { class: "quiet", onclick: () => post("/stop", { id: e.id }) }, "Stop")
      : e.asks ? el("button", { class: "quiet", title: "Its agent is told to wait, and the question comes to you", onclick: () => post("/stop", { id: e.id }) }, "Undo")
      : e.back ? el("button", { class: "quiet", title: "Stops that agent and gives its part to the first one", onclick: () => post("/stop", { id: e.id }) }, "Undo")
      : e.bring ? el("button", { class: "quiet", title: "It is as it was, with the agent it had", onclick: () => post("/bring", { line: e.id }) }, "Bring back") : el("span"));
}
/** When a question first stood in the talk: a click that was on its way to what was there before is none on it. */
const stoodSince = new Map();
/** A question in a talk, with its choices. What is typed goes to whom the user talks to, which answers what Fetch found in their words; one of its own, or of
 * another agent, has an answer of its own too. */
function asking({ q: d, under, chosen, changed }) {
  const key = `${d.id} ${d.rev}`, early = () => Date.now() - stoodSince.get(key) < 350, on = does => () => { if (!early()) does(); };
  if (!stoodSince.has(key)) stoodSince.set(key, Date.now());
  const answer = label => { stack.answer(d.id, label); draw(); if (stack.box.chosen === OWN) $("input").focus(); else toBox(); };
  // As on a card: what the user did by hand is said with one click, unless there are words that would go along.
  const take = o => { const bare = !stack.box.text.trim() && !stack.box.pics.length; answer(o.label); if (d.done && bare && stack.box.chosen === o.label) send(); };
  const other = d.topic !== open, head = d.parked ? "Parked ideas" : d.message ? "" : HEAD[d.kind] ?? "Your call";
  return el("section", { class: `openq press${presses(d)}`, "aria-label": d.question },
    (other || head) && el("p", { class: "from" }, other && el("button", { style: `--t:${colour(d.topic)}`, "data-hot": d.topic, title: "Open its chat", onclick: () => show(d.topic) }, el("i", { class: "dot" }), titleOf(d.topic)), head && el("span", {}, head)),
    changed && el("p", { class: "changed" }, `This question changed while you were answering it${chosen ? ". Your words still go to it" : ", so pick again"}.`),
    // Right under the words it was found in, only the choices are missing.
    !(under && d.options.length) && prose(d.question, "question", d.links),
    ideasOn(d),
    ...aboutIt(d),
    // The message it was found in stands above it, with what it shows.
    other && d.message && prose(d.message, "message", d.links),
    (other || !d.message) && [pictures(d.pictures), attached([...(d.files ?? []), ...(d.plays ?? [])], `card ${d.id}`), said(d.said)].flat(),
    optionsOf(d, chosen, on, take),
    !d.own && (other || !d.message) && el("button", { class: "option own", "aria-pressed": String(chosen === OWN), onclick: on(() => answer(OWN)) }, el("span", { class: "key" }, "↵"), el("span", {}, d.options.length ? "Something else, in your own words" : "Answer in your own words")),
    el("div", { class: "foot" }, notNow(d), close(d)));
}
/** The way from a reply into a planning thread: in plain sight where the assistant offers it, else quietly under the newest one. */
const think = m => m.think && el("p", { class: `think ${m.think}` }, el("button", { class: m.think === "offer" ? "" : "quiet", title: "Opens a planning thread on this. Nothing is built before you hand it off.", onclick: e => { const r = e.currentTarget.getBoundingClientRect(); planOn(m.e, r.left, r.bottom + 4); } }, "Plan this together"), m.e.plan && el("span", {}, m.e.plan.title));
/** In its topic's chat a report is one line for as long as it is on a card: it would stand there twice. */
const onCard = e => e.kind === "report" && !!open && stack.has(e.id);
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
  lookOut();
}, { passive: true });
new ResizeObserver(() => { if (stick) toEnd(); if (!view) return; wanted() === worn ? resettle() : drawTalk(); }).observe($("scroll"));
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
    talk.replaceChildren(el("p", { class: "empty" }, !loaded ? "" : open ? (planned() ? `What do you want to think through${known(grownFrom()) ? ` about “${titleOf(grownFrom())}”` : ""}? Say it as it comes to you. The planner answers here, looks things up in the project, and keeps the plan beside this talk. Nothing is built before you hand it off.` : direct() ? "Nothing has been said here yet. What you write goes to its agent, and the answer appears here." : detail ? "Nothing has been said here yet. What you write is about this topic." : "") : view.doing[""] ? "" : "Say what you want done, ask how things stand, or answer what's waiting. It all goes in the same box."));
    drawn.clear();
    pieces = [];
    lastDrawn = "";
    return;
  }
  const items = thread ? gather(lines, known) : lines.filter(e => e.who !== "report").map(e => ({ id: e.id, at: e.at, who: e.who, e, topics: [] }));
  const nodes = [], now = new Map(), on = !!direct(), newest = items.findLast(m => m.who === "you" || m.who === "fetch");
  for (const m of items) m.think = m.who !== "fetch" || planned() || !loaded.lines.has(m.id) ? "" : m.e.plan ? "offer" : m === newest && !on && m.e.in === open && !m.e.brief && !m.e.failed ? "newest" : "";
  let before = 0, straight = false;
  /** Says it where the user goes over to the agent, and where they go back. */
  const turn = to => { if (to !== straight && !planned()) nodes.push(el("p", { class: "turn" }, to ? "You talk to the agent. Fetch stays out of it." : "You talk to Fetch again.")); straight = to; };
  for (const m of items) {
    if (m.at - before > 45 * 60000) nodes.push(el("p", { class: "day" }, new Date(m.at).toLocaleString(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" })));
    before = m.at;
    if (open && (m.e.direct || ((m.who === "you" || m.who === "fetch") && m.e.in === open))) turn(!!m.e.direct);
    const key = m.think + (thread ? JSON.stringify([m.e, m.acts, m.topics.map(id => [id, titleOf(id), colour(id)])]) : JSON.stringify(m.e) + (m.e.who === "settled" ? open || titleOf(m.e.topic) : onCard(m.e) ? "card" : "") + on);
    const old = drawn.get(m.id);
    m.node = old?.key === key ? old.node : thread ? piece(m) : m.think ? el("div", {}, entry(m.e), think(m)) : entry(m.e);
    if (m.node !== old?.node) {
      if (thread) sizes.observe(m.node);
      // What the reader opened stays open.
      const was = old ? [...old.node.querySelectorAll("details")] : [];
      m.node.querySelectorAll("details").forEach((d, i) => { d.open = !!was[i]?.open; });
    }
    now.set(m.id, { key, node: m.node });
    nodes.push(m.node);
  }
  if (on) turn(true);
  const all = worn + on + [...now.values()].map(x => x.key).join();
  pieces = items;
  if (all === lastDrawn) { lookOut(); return dim(); }
  lastDrawn = all;
  for (const [id, x] of drawn) if (now.get(id)?.node !== x.node) sizes.unobserve(x.node);
  drawn.clear();
  for (const [k, v] of now) drawn.set(k, v);
  $("scroll").style.overflowAnchor = "none"; // The browser would move what is in view as well.
  talk.replaceChildren(...nodes);
  thread?.place(pieces);
  stick ? toEnd() : hold(spot);
  dim();
  lookOut();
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
  if (!view || !fits(name)) return;
  choice = name;
  localStorage.setItem("view", name);
  drawTalk(); loadDay();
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
    const n = wide.matches && topic && ["topic", "older", "project", "quiet"].map(k => $("topics").querySelector(k === "topic" ? `:scope > [data-key="${CSS.escape(id)}"], :scope > .pieces > [data-key="${CSS.escape(id)}"]` : `:scope > [data-key="${CSS.escape(k === "quiet" ? k : `${k}:${topic.project}`)}"]`)).find(Boolean);
    if (!n) return null;
    const r = (n.querySelector(".row > i") ?? n).getBoundingClientRect();
    return Math.min(Math.max((r.top + r.bottom) / 2, box.top + 6), box.bottom - 6);
  },
  question() { const d = stack.card; return d?.topic && !$("table").hidden ? { box: $("face") ?? $("table"), topic: d.topic, tone: tone(d), beside: $("table").parentElement === $("panel") } : null; },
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
  if (m.who === "fetch") return el("div", { class: "msg says" }, entry(e), think(m), m.acts.map(deed), tags(m.topics.filter(id => !m.acts.some(a => aboutOf(a) === id))));
  if (m.who === "report") return el("div", { class: "msg report" }, tags(m.topics), el("p", { class: "gist" }, e.text), pictures(e.pictures), attached([...(e.files ?? []), ...(e.plays ?? [])], `main ${e.id}`));
  if (m.who !== "settled") return el("div", { class: "msg" }, deed(e));
  return el("div", { class: "msg answered right" }, tags(m.topics, e.how === "closed" ? "you closed" : e.how === "withdrawn" ? "taken back" : e.how === "replied" ? "you replied" : "you decided"), el("p", { class: "q" }, e.question), el("p", { class: "a" }, e.answer), pictures(e.pictures));
}

function pictures(all) {
  const list = all?.filter(p => !p.gone), gone = all?.filter(p => p.gone);
  if (gone?.length) return [pictures(list), el("p", { class: "files" }, gone.map(link))];
  return list?.length ? el("div", { class: "pictures" }, list.map((p, i) => el("button", { type: "button", onclick: () => look(list, i), "aria-label": `Open ${p.name}` }, el("img", { src: address("picture", p), alt: p.name }), el("span", {}, p.name.replace(/\.[a-z]+$/i, "").replace(/[-_]+/g, " "))))) : null;
}

const weight = n => (n < 1e3 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1e3)} kB` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(1)} GB`);
const WHY = { expired: "expired, no longer kept", away: "on a disk that can't be reached now" };
const link = f => (f.gone ? el("span", { class: "gone" }, f.name, el("small", {}, WHY[f.why] ?? "no longer there")) : el("a", { href: address("file", f), target: "_blank" }, f.name, el("small", {}, weight(f.size))));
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
  const of = kind => (list ?? []).filter(f => f.kind === kind && !f.gone), shown = of("picture").map(f => ({ ...f, src: address("file", f) }));
  // A plain click opens it large; with Ctrl, or the middle button, it is a file in a tab of its own.
  const enlarge = i => e => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); look(shown, i); } }, films = [...of("video").map(f => player(f, where)), ...shown.map((f, i) => el("a", { href: f.src, target: "_blank", onclick: enlarge(i) }, el("img", { src: address("file", f), alt: f.name }), el("span", {}, f.name)))];
  const rest = (list ?? []).filter(f => f.gone || f.kind === "page" || f.kind === "other");
  return [films.length > 0 && el("div", { class: "pictures films" }, films), of("audio").map(f => player(f, where)), rest.length > 0 && el("p", { class: "files" }, rest.map(link))].flat();
}

// ---- the table ----

/** Brings the card with this question or report to the front, with that report open on it. */
function toCard(id) {
  if (!stack.to(id)) return false;
  if (stack.card.id !== id) { unfolded.add(id); tableDrawn = ""; }
  draw();
  toBox();
  return true;
}
/** The earlier reports on a card that the owner opened. */
const unfolded = new Set();
const LINES = 4, THUMBS = 8;
const POINTS = { do: "For you", open: "Still open", changed: "Changed since", also: "Also" };
/** What its agent reported before: what of that still matters, by the small reader, then a line each, and their pictures. */
function earlierOnes(d) {
  const list = d.earlier, n = list.length, sum = sumOf(d), before = n > 1 ? `the ${n} before it` : "the one before it";
  const unfold = id => { unfolded.add(id); tableDrawn = ""; drawTable(); $("face").querySelector(`[data-of="${id}"]`)?.scrollIntoView({ block: "nearest" }); };
  const time = id => briefly(list.find(r => r.id === id)?.at ?? d.at);
  const row = r => {
    const all = () => [prose(r.text, "", r.links), pictures(r.pictures), ...attached([...(r.files ?? []), ...(r.plays ?? [])], `card ${r.id}`), said(r.said)].filter(Boolean), open = unfolded.has(r.id), came = cameWith(r);
    const d = el("details", { open, "data-of": r.id, ontoggle: () => {
      if (d.open === unfolded.has(r.id)) return;
      d.open ? unfolded.add(r.id) : unfolded.delete(r.id);
      if (d.open && d.children.length < 2) d.append(...all());
      fit();
      cue();
    } }, el("summary", {}, el("span", {}, briefly(r.at)), el("b", {}, gist(r.text)), came && el("small", {}, came)), open && all());
    return d;
  };
  const near = list.length > LINES ? list.slice(0, LINES - 1) : list, rest = list.slice(near.length);
  const shown = picturesBefore(d, address).map(p => ({ ...p, name: `${p.name}, ${time(p.report)}` })), few = shown.length > THUMBS ? shown.slice(0, THUMBS - 1) : shown;
  const thumbs = shown.length > 0 && el("div", { class: "thumbs" }, few.map((p, i) => el("button", { type: "button", title: p.name, "aria-label": `Open ${p.name}`, onclick: () => look(shown, i) }, el("img", { src: p.src, alt: "", loading: "lazy" }))),
    shown.length > few.length && el("button", { type: "button", "aria-label": `Open the other ${shown.length - few.length} pictures`, onclick: () => look(shown, few.length) }, `+${shown.length - few.length}`));
  const lines = [near.map(row), rest.length > 0 && el("details", { class: "rest", open: rest.some(r => unfolded.has(r.id)) }, el("summary", {}, `${rest.length} more before that`), rest.map(row))];
  if (!sum?.points) return el("div", { class: "earlier" }, el("p", {}, `Newest of ${n + 1}. `, sum ? `Reading ${before}…` : "Before it came:"), lines, thumbs);
  // Once it is known what matters in them they are one line, so that the newest is in sight.
  const all = `all ${d.id}`, fold = el("details", { class: "rest", open: unfolded.has(all) || list.some(r => unfolded.has(r.id)), ontoggle: () => { fold.open ? unfolded.add(all) : unfolded.delete(all); fit(); cue(); } }, el("summary", {}, n > 1 ? `The ${n} reports before it` : "The report before it"), lines);
  return el("div", { class: "earlier" },
    el("p", {}, `Newest of ${n + 1}. `, sum.points.length ? `From ${before}, as a small model reads ${n > 1 ? "them" : "it"}:` : `A small model finds nothing else that matters in ${before}.`),
    sum.points.length > 0 && el("ul", { class: "points" }, sum.points.map(p => el("li", { class: p.kind }, el("button", { type: "button", title: `Open the report from ${time(p.from)}`, onclick: () => unfold(p.from) }, el("b", {}, POINTS[p.kind]), el("span", {}, p.text))))),
    sum.unread > 0 && el("p", {}, `The oldest ${sum.unread > 1 ? `${sum.unread} were` : "one was"} too much to read.`),
    el("div", { class: "folded" }, fold, thumbs));
}

/** The back-and-forth so far; a long one is folded, so the options stay in sight. */
function said(list) {
  if (!list.length) return null;
  const all = el("div", { class: "said" }, list.map(s => el("div", {}, el("b", {}, { you: "You", plan: "Your plan" }[s.from] ?? "Agent"), s.from === "you" ? s.text : prose(s.text))));
  return list.reduce((n, s) => n + s.text.length, 0) < 320 ? all : el("details", { class: "before" }, el("summary", {}, "What was said before"), all);
}
const HEAD = { approval: "Needs your OK", chore: "For your hands", direction: "Your call", look: "Your eye" };
// What a question has on its card and in a talk.
const optionsOf = (d, chosen, on, take) => d.options.length > 0 && el("div", { class: "options" }, d.options.map(o => el("button", { class: "option", "aria-pressed": String(chosen === o.label), onclick: on(() => take(o)) },
  el("span", { class: "key" }, keyOf(d, o)), el("span", {}, d.report ? `Start “${o.line}”` : [o.label.length > 2 && el("b", {}, `${o.label}. `), inline(o.line)], d.pick?.label === o.label && el("small", {}, el("b", {}, "Suggested. "), inline(d.pick.why))))));
const ideasOn = d => d.parked && el("ul", { class: "ideas" }, d.parked.map(p => el("li", {}, el("div", {}, inline(p.text), p.why && el("small", {}, inline(p.why))),
  el("span", {}, [["start", "Start", "An agent begins on it now, as it stands"], ["plan", "Plan", "Talk about it in its planning thread first"], ["drop", "Drop", "Strikes it from the plan"]].map(([does, label, title]) => el("button", { title, onclick: () => become(d, p, does) }, label))))));
const aboutIt = d => [
  d.undone && el("p", { class: "blocks" }, `The planner had answered this by your decision “${d.undone.replace(/\.$/, "")}”, and you took that back.`),
  d.note && el("div", { class: "note" }, el("b", {}, "The planner"), prose(d.note)),
  d.blocks && el("p", { class: "blocks" }, `Holding up: ${d.blocks}`),
  d.ships && el("p", { class: "blocks" }, `Its agent went ahead with ${d.pick ? keyOf(d, d.options.find(o => o.label === d.pick.label) ?? d.options[0]) : "its own choice"}. Answer only if you want something else.`),
];
const notNow = d => el("span", { class: "off" }, d.later ? el("button", { onclick: () => { stack.leave(); draw(); toBox(); } }, "Leave it snoozed") : el("button", { title: `Snoozes it. It is back ${when(usual())}`, onclick: () => snooze(d, usual()) }, "Not now"),
  el("button", { "aria-label": "Until when", title: "Until when", "aria-haspopup": "menu", onclick: e => untilWhen(e.currentTarget, d) }, "▾"));
let tableDrawn = "";
const read = new Map();
function drawTable() {
  if (document.fullscreenElement) return;
  const d = stack.inTalk ? null : stack.card, { chosen, changed } = stack.box;
  drawSmall();
  const asks = d ? JSON.stringify([d.id, d.closed, d.question, d.note, d.said?.length, d.earlier?.length]) : "";
  if (asks !== tableAsks) { tableAsks = asks; tableSince = Date.now(); }
  const large = stack.large, beside = !!d && aside && roomy.matches && !large && !planned();
  drawPlace(d);
  drawEvery(d);
  // What comes in behind it leaves the card itself alone: a click may be on its way.
  const key = JSON.stringify([d, chosen, changed, d && titleOf(d.topic), beside, large, !!planned(), open, d && when(d.later || usual())]);
  if (key === tableDrawn) return;
  // Each card is read on from where it was left, also after another one was in front.
  const box = $("table"), last = tableDrawn && JSON.parse(tableDrawn)[0]?.id;
  if (last) read.set(last, $("face").scrollTop);
  const top = read.get(d?.id) ?? 0, spot = () => $("face").querySelector(".body > .news")?.getBoundingClientRect().top, stood = last && last === d?.id && top > 0 ? spot() : undefined;
  tableDrawn = key;
  box.hidden = !d;
  for (const e of [box, $("panel")]) e.classList.toggle("tells", !!d?.report);
  $("panel").hidden = !beside;
  document.body.classList.toggle("beside", beside);
  // What is under it stays as it is, only out of reach.
  document.body.classList.toggle("large", large);
  for (const id of ["side", "top", "head", "scroll", "thread"]) $(id).inert = large;
  if (beside !== (box.parentElement === $("panel"))) beside ? $("panel").append(box) : $("command").before(box);
  const move = !planned() && el("button", { class: "move", onclick: () => { aside = !aside; localStorage.setItem("aside", aside ? "1" : ""); drawTable(); toBox(); } }, beside ? "To the middle" : "To the side");
  const size = el("button", { class: "size", "aria-label": large ? "Restore" : "Maximize", title: large ? "Back to its size (Alt+↓ or Esc)" : "Fills the window with it (Alt+↑)", onclick: e => resize(!large, e.pointerType === "touch") }, el("span", {}, large ? "Restore" : "Maximize"));
  if (d) {
    box.classList.toggle("wide", d.pictures?.length > 1 || d.files?.filter(f => f.kind === "video" || f.kind === "picture").length > 1);
    const small = el("button", { title: "Out of the way until you open it again (Alt+↓)", onclick: minimize }, "Minimize");
    // The rows to pick from: what the agent offers, and words of one's own.
    const rows = (own, key) => [optionsOf(d, chosen, does => does, o => pick(d, o)),
    el("div", { class: "ownrow" }, el("button", { class: "option own", "aria-pressed": String(chosen === OWN), onclick: () => choose(OWN) }, el("span", { class: "key" }, key), el("span", {}, own)),
      open !== d.topic || !planned() ? open !== d.plan && el("button", { class: "over", title: d.report ? "Opens a planning thread about it" : "Opens a planning thread about it. The question stays open meanwhile", onclick: () => talkOver(d) }, "Talk it over") : null)];
    const about = says => el("div", { class: "from" }, open === d.topic ? el("span", {}, d.report ? "From this topic" : "This topic asks") : el("span", {}, el("button", { "data-hot": d.topic, onclick: () => show(d.topic) }, el("i", { class: "dot" }), titleOf(d.topic)), d.plan && open !== d.plan && [" in ", el("button", { "data-hot": d.plan, title: "Open its planning thread", onclick: () => show(d.plan) }, titleOf(d.plan))]), el("span", {}, d.later ? `Snoozed, back ${when(d.later)}` : says));
    const later = [notNow(d), !d.later && small, size];
    const yesno = yes => { if (fresh()) return; stack.settled(d); draw(); post("/confirm", { id: d.id, yes }).then(ok => landed(d.id)); };
    const [body, bottom] = d.closed ? [[
      el("div", { class: "from" }, el("span", {}, "No longer open")),
      prose(d.question ?? d.text ?? d.why, d.report ? "news" : "question"),
      el("p", { class: "blocks" }, `It was ${d.report ? "put away somewhere else" : "answered somewhere else or taken back"} while you were on it. Nothing was sent${stack.box.text || stack.box.pics.length ? ", and your words are still in the box" : ""}.`),
    ], [el("div", { class: "foot" }, el("button", { onclick: () => { if (fresh()) return; stack.letGo(); draw(); toBox(); } }, "Let it go"), size, move, place)]] : d.held ? [[
      el("div", { class: "from" }, el("span", {}, "Before I do this")),
      prose(d.why, "question"),
      d.detail && prose(d.detail, "blocks"),
      el("div", { class: "yesno" }, el("button", { class: "go", onclick: () => yesno(true) }, "Yes"), el("button", { class: "no", onclick: () => yesno(false) }, "No")),
    ], [el("div", { class: "foot" }, small, size, move, place)]] : d.report ? [[
      about(`${d.part ? `“${d.part}” reported` : "Reported"} ${was(d.at)}`),
      d.earlier && earlierOnes(d),
      prose(d.text, "news", d.links),
      pictures(d.pictures),
      attached([...(d.files ?? []), ...(d.plays ?? [])], `card ${d.id}`),
      said(d.said),
    ], [
      el("button", { class: "option done", onclick: () => putAway(d) }, el("span", { class: "key" }, chosen ? "✓" : "↵"), el("span", {}, d.earlier ? `Done with these ${idsOf(d).length}` : "Done with it")),
      ...rows("Reply to its agent", String(d.options.length + 1)),
      el("div", { class: "foot" }, later, every, move, place),
    ]] : [[
      about(d.parked ? "Parked ideas" : d.message ? "Asked in its own session" : HEAD[d.kind] ?? "Your call"),
      changed && el("p", { class: "changed" }, `This question changed while you were answering it${chosen ? ". Your words still go to it" : ", so pick again"}.`),
      prose(d.question, "question", d.links),
      ideasOn(d),
      ...aboutIt(d),
      d.message && prose(d.message, "message", d.links),
      pictures(d.pictures),
      attached([...(d.files ?? []), ...(d.plays ?? [])], `card ${d.id}`),
      said(d.said),
    ], [
      ...(d.own ? rows().slice(0, 1) : rows(d.options.length ? "Something else, in your own words" : "Answer in your own words", "↵")),
      el("div", { class: "foot" }, later, close(d), move, place),
    ]];
    $("face").replaceChildren(el("div", { class: "body" }, body.filter(Boolean)), el("div", { class: "bottom" }, bottom.slice(0, -1).filter(Boolean)), bottom.at(-1));
    fit();
    $("face").scrollTop = top;
    // What comes in above the text that is being read doesn't push it down.
    if (stood !== undefined && spot() !== undefined) $("face").scrollTop += spot() - stood;
    rowsWatch.disconnect();
    for (const e of $("face").children) rowsWatch.observe(e);
    cue();
  }
}
/** Into a planning thread with what is on the card. A question stays open, a report is done with. */
function talkOver(d) {
  if (fresh()) return;
  if (d.report) { stack.settled(d); draw(); }
  brings = true;
  newPlan({ card: d.id, ids: idsOf(d) }).then(() => d.report && landed(...idsOf(d)));
}
/** What the user makes of a parked idea. With the last one the card is done. */
async function become(d, p, does) {
  if (fresh()) return;
  const last = d.parked.length === 1;
  if (last) { stack.settled(d); draw(); toBox(); }
  try { const r = await ask("/idea", { id: p.id, do: does }); fail(""); if (does === "plan") show(r.topic); else tell(does === "start" ? `Started: ${p.text}` : `Dropped: ${p.text}`); } catch (e) { fail(e instanceof TypeError ? GONE : e.message); }
  if (last) landed(d.id);
}
/** For good, so it takes a second click. */
function close(d) {
  const [name, sure] = d.parked ? ["Leave them parked", "Don't ask again?"] : ["Close", "Close it unanswered?"];
  const b = el("button", { title: d.parked ? "They stay in the plan, and don't come up again." : "Puts this question away for good. Its agent isn't told.", onclick: () => {
    if (fresh()) return;
    if (!b.classList.contains("sure")) { b.classList.add("sure"); b.textContent = sure; return; }
    stack.settled(d); draw(); toBox();
    post("/close", { id: d.id }).then(() => landed(d.id));
  }, onblur: () => { b.classList.remove("sure"); b.textContent = name; } }, name);
  return b;
}
/** Read. A report stays in its topic's chat. */
function putAway(...list) {
  if (fresh()) return;
  for (const d of list) stack.settled(d);
  draw();
  toBox();
  const ids = list.flatMap(idsOf);
  post("/read", { ids }).then(() => landed(...ids));
}
/** Puts all reports of this chat away, with a second click: those it named at the first. Like the place in the stack it outlives the card, so it
 * counts on while the card stays as it is. */
let meant = null;
const every = el("button", { title: "Puts these reports away together. They stay in their topics' chats.", onclick: () => {
  if (fresh()) return;
  const all = meant;
  meant = all ? null : stack.reports;
  all ? putAway(...stack.reports.filter(r => all.some(a => idsOf(r).every(id => holds(a, id))))) : drawEvery(stack.card);
}, onblur: () => { meant = null; drawEvery(stack.card); } });
function drawEvery(d) {
  const list = meant ?? stack.reports, n = list.flatMap(idsOf).length;
  every.hidden = !d?.report || list.length < 2;
  every.classList.toggle("sure", !!meant);
  every.textContent = meant ? `Put all ${n} away?` : `Done with all ${n}${list.some(r => r.earlier) ? " reports" : ""}`;
}
/** Where the card in front is in the stack, with the way to the others. It outlives the card, so it can be pressed again and again. */
const place = el("span", { class: "place" }, el("button", { "aria-label": "The card before", title: "Alt+←", onclick: () => turnCard(-1) }, "‹"), el("span"), el("button", { "aria-label": "The next card", title: "Alt+→", onclick: () => turnCard(1) }, "›"), el("button", { class: "more", popoverTargetElement: $("backlog"), onclick: e => { opener = e.currentTarget; } }));
function drawPlace(d) {
  const { at, of } = stack.place, { after } = stack, behind = after.length, others = snoozed().filter(q => q.id !== d?.id && (!open || standsIn(q, open))).length;
  $("table").dataset.behind = Math.min(3, behind);
  // The nearest one is drawn last.
  [...$("table").querySelectorAll(":scope > i")].reverse().forEach((i, n) => { i.className = after[n]?.report ? "tells" : "asks"; press(i, presses(after[n])); });
  press($("face"), presses(d));
  press($("panel"), behind ? 0 : presses(d));
  const [before, count, next, rest] = place.children;
  before.hidden = next.hidden = count.hidden = !behind;
  count.textContent = at ? `${at} of ${of}` : `${of} ${of === 1 ? "waits" : "wait"}`;
  rest.hidden = !others;
  rest.textContent = `+${others} snoozed`;
}

// ---- not now ----

const snoozed = () => [...view.queue, ...fold(view.reports.map(r => ({ ...r, report: true })))].filter(q => q.later).sort((a, b) => a.later - b.later);
function snooze(d, until) {
  if (fresh() || !(stack.card?.id === d.id || stack.asked.some(q => q.id === d.id))) return;
  stack.putOff(d);
  // Shown at once; what the server says next is what counts.
  const ids = idsOf(d), all = [...view.queue, ...view.reports].filter(q => ids.includes(q.id)), had = all.map(q => q.later), put = later => all.forEach((q, i) => { q.later = later ?? had[i]; });
  put(until);
  draw();
  toBox();
  post("/later", { ids, until }).then(ok => { if (ok) return tell(`Snoozed. ${ids.length > 1 ? "They are" : "It is"} back ${when(until)}.`); put(); landed(...ids); });
}
function untilWhen(button, d) {
  const r = button.getBoundingClientRect();
  menu(r.left - 8, r.top - 6, "Snooze it", [...(d.later ? [{ label: "Bring it back now" }] : []), ...times().map(t => ({ ...t, says: `Back ${when(t.until)}` }))], t => (t.until ? snooze(d, t.until) : post("/back", { ids: idsOf(d) })));
}
/** The button the list of what is snoozed was opened with: the chip at the top, or the one on a card. The list opens there. */
let opener = $("snoozed");
$("snoozed").addEventListener("click", () => { opener = $("snoozed"); });
function drawBacklog() {
  const list = snoozed(), n = list.length;
  $("snoozed").hidden = !n;
  $("snoozed").textContent = `${n} snoozed`;
  if (!n && $("backlog").matches(":popover-open")) $("backlog").hidePopover();
  if ($("backlog").matches(":popover-open")) morph($("backlog"), drawSnoozed(list, titleOf, colour));
}
$("backlog").addEventListener("beforetoggle", e => {
  if (e.newState !== "open") return;
  $("backlog").replaceChildren(...drawSnoozed(snoozed(), titleOf, colour));
  const r = opener.getBoundingClientRect(), up = r.top > innerHeight / 2, px = n => `${Math.max(8, n)}px`;
  Object.assign($("backlog").style, { right: px(innerWidth - r.right), top: up ? "auto" : px(r.bottom + 7), bottom: up ? px(innerHeight - r.top + 7) : "auto" });
});
$("backlog").addEventListener("click", e => {
  const { look, wake } = e.target.closest("[data-look], [data-wake]")?.dataset ?? {};
  if (wake !== undefined) return post("/back", wake ? { ids: idsOf(snoozed().find(q => q.id === wake) ?? { id: wake }) } : {});
  if (!look) return;
  $("backlog").hidePopover();
  const q = snoozed().find(q => q.id === look);
  // In another topic's chat it has no place.
  if (q) visit({ chat: open && !standsIn(q, open) ? q.topic : open, id: look });
});

/** Out of the way for a moment: the stack is one line above the box until it is opened again. */
function minimize() {
  if (fresh()) return;
  stack.card.later ? stack.leave() : stack.minimize();
  draw();
  toBox();
}
/** The card in front fills the window, or is back in its place over the chat. */
function resize(large, finger = false) {
  if (large) stack.maximize(); else stack.restoreSize();
  if (large) panel.open(false);
  draw();
  // For a finger that could bring up a keyboard over half of it.
  if (!finger) toBox();
}
function unfold() { stack.open(); draw(); toBox(); }
$("small").addEventListener("click", () => {
  if (!beyond) return unfold();
  stick = false;
  pieces.find(m => m.id === beyond)?.node.scrollIntoView({ block: "center" });
});
/** A question of the talk while none of it is in sight, "" for none: whoever reads further back, or came late, still sees that something asks. */
let beyond = "";
function outOfSight() {
  if (!stack.asked.length) return "";
  const box = $("scroll").getBoundingClientRect();
  return stack.asked.find(q => { const r = pieces.find(m => m.id === q.id)?.node, { top, bottom } = r?.isConnected ? r.getBoundingClientRect() : {}; return r && (bottom < box.top + 24 || top > box.bottom - 24); })?.id ?? "";
}
function lookOut() { if (outOfSight() !== beyond) drawSmall(); }
function drawSmall() {
  const { of, first, tells, cards } = stack.folded, all = cards.flatMap(idsOf).length, q = stack.asked.find(q => q.id === (beyond = outOfSight()));
  if (q) {
    $("small").hidden = false;
    $("small").classList.remove("tells");
    press($("small"), presses(q));
    return $("small").replaceChildren(el("b", {}, q.topic === open ? "Still open" : titleOf(q.topic)), el("span", {}, gist(q.question)), el("small", {}, "go to it"));
  }
  $("small").hidden = !of;
  $("small").classList.toggle("tells", !!first?.report);
  press($("small"), Math.max(0, ...cards.map(presses)));
  if (of) $("small").replaceChildren(el("b", {}, first.held ? "Before I do this" : titleOf(first.topic) || (first.report ? "A report" : "A question")), el("span", {}, gist(first.question ?? first.text ?? first.why)), el("small", {}, tells ? (all > 1 ? `${all} reports` : "a report") : of > 1 ? `${of} wait` : "waits"));
}

/** The server is done with a card. A moment later, if it still says that one is open, it asks again. */
function landed(...ids) { setTimeout(() => { stack.done(...ids); draw(); }, 1000); }
/** Turns to another card. The one that comes up rises from behind, the one before comes back from the front. */
function turnCard(step) {
  if (!stack.turn(step)) return;
  draw();
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) $("face").animate([{ transform: step > 0 ? "translateY(-9px) scale(.985)" : "translateY(12px)", opacity: .35 }, { transform: "none", opacity: 1 }], { duration: 150, easing: "ease-out" });
  toBox();
}
/** The card scrolls as one. Its choices stay in sight at the lower edge, unless they are so long that they would leave the text too little room: then they come after it. */
function fit() {
  const face = $("face"), rows = face.querySelector(".bottom"), foot = Math.floor(face.querySelector(".foot").getBoundingClientRect().height);
  face.style.setProperty("--foot", `${foot}px`);
  // Where all of it fits, its height is no measure, but then it looks the same either way.
  face.classList.toggle("whole", rows.offsetHeight + foot > .42 * face.clientHeight);
  cue();
}
/** Shows that there is more below. */
function cue() { const s = $("face"); s.classList.toggle("more", s.scrollTop + s.clientHeight < s.scrollHeight - 4); }
const refit = () => { if (view && !$("table").hidden && $("face").querySelector(".foot")) fit(); }, rowsWatch = new ResizeObserver(() => requestAnimationFrame(refit));
addEventListener("resize", refit);
$("face").addEventListener("scroll", cue);
/** Reads on by keys: a page, or a few lines. */
function scrollCard(by) {
  const s = $("face"), page = Math.abs(by) === 1;
  if (s.scrollHeight <= s.clientHeight + 1) return false;
  s.scrollBy({ top: page ? by * (s.clientHeight - s.querySelector(".foot").offsetHeight - (s.classList.contains("whole") ? 0 : s.querySelector(".bottom").offsetHeight)) * .85 : by, behavior: page && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  return true;
}
/** A question that appeared a moment ago is not what a key or a click already on its way was meant for. One that closed
 * or changed under an answer gets longer: there is something to read first. */
const fresh = () => Date.now() - tableSince < (stack.card?.closed || stack.box.changed ? 1200 : 350);
/** What the user did by hand is said with one click. Words that are in the box already are looked at first, as they would go along. */
function pick(d, o) {
  if (!d.done || fresh() || stack.box.text.trim() || stack.box.pics.length) return choose(o.label);
  if (stack.box.chosen !== o.label) choose(o.label);
  if (stack.box.chosen === o.label) send();
}
function choose(label) {
  const c = stack.card;
  stack.choose(label);
  if (stack.card?.id !== c?.id || stack.inTalk) draw();
  drawTable(); drawInput();
  $("face").querySelector(".option[aria-pressed=true]")?.scrollIntoView({ block: "nearest" });
  stack.box.chosen === OWN ? $("input").focus() : toBox();
}

// ---- one topic ----

async function show(id) {
  panel.open(false);
  if (id === open) return;
  open = id;
  stack.go(id);
  detail = loaded = null;
  loadedFor = "";
  stick = true;
  draw();
  toEnd();
  // With a card in front the sidebar goes to that one's topic. A row that was just pressed there only comes fully into sight.
  if (!stack.card?.topic || (id && along.held())) along.go(() => document.querySelector("#topics .row.open")?.scrollIntoView({ block: "nearest" }));
  toBox();
  calling.look();
  looked(false);
}
/** Where a notification leads: to a chat, and there to a card or to a line. */
async function visit({ chat, id }) {
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  await show(view.topics.some(t => t.id === chat) ? chat : "");
  if (toCard(id)) return;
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
/** Whether a topic's goal and state are open under its title, and there the tasks that are over. */
let about = false, past = false;
$("more").addEventListener("click", () => { about = !about; drawTopic(); });
$("whom").addEventListener("click", async e => {
  const on = [...$("whom").children].indexOf(e.target);
  if (on < 0) return;
  toBox();
  if (!!on !== !!direct()) { stick = true; await post("/talk", { topic: open, on: !!on }); }
});
$("topic").addEventListener("click", e => { if (e.target.closest("[data-past]")) { past = !past; return drawTopic(); } const id = e.target.closest("[data-go]")?.dataset.go; if (id) go(id); });
function drawTopic() {
  const t = view.topics.find(t => t.id === open);
  $("title").textContent = t ? t.title : "Main chat";
  $("star").hidden = !t;
  if (t) { for (const [k, v] of Object.entries(starred(t.star))) $("star").setAttribute(k, v); $("star").textContent = t.star ? "★" : "☆"; }
  $("more").hidden = !t || !!planned();
  $("whom").hidden = !t || t.kind === "plan" || !(t.agent || direct());
  [...$("whom").children].forEach((b, i) => b.setAttribute("aria-pressed", String(!!direct() === !!i)));
  $("more").setAttribute("aria-expanded", String(about));
  $("topic").hidden = !t || !about || !!planned();
  if (!t) return;
  const line = (name, ...what) => (what.flat().some(Boolean) ? [el("dt", {}, name), el("dd", {}, ...what)] : []);
  const all = view.tasks.filter(x => x.topic === t.id && x.how !== "dropped").sort((a, b) => b.moved - a.moved), done = all.filter(x => over(x, view.standing[x.id])), tasks = all.filter(x => !done.includes(x)), on = agentsOn(t.id);
  morph($("topic"), [...line("Goal", inline(t.goal)), ...line("Now", inline(t.now)), ...line("Next", inline(t.next)),
    ...line("Tasks", tasks.map(x => {
      const l = taskLine(x, view.standing[x.id]);
      return el("div", { class: `task ${l.look}`, style: `--t:${colour(t.id)}`, "data-key": x.id }, el("em", {}, x.title), bar(l.bar), el("span", { class: "says" }, l.much && el("strong", {}, l.much), " ", l.says), x.steps.length > 0 && steps(x, l));
    }), done.length > 0 && [el("button", { class: "past", "data-past": "", "data-key": "past", "aria-expanded": String(past) }, `${done.length} finished since yesterday`),
      past && el("ul", { class: "past", "data-key": "pasts" }, done.map(x => el("li", { "data-key": x.id }, x.title, " ", el("small", {}, x.ended ? `${x.how} ${time(x.ended)}` : "every step done"))))]),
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
  const o = d?.options?.find(o => o.label === chosen), own = !!d && chosen === OWN, routed = (own || (!!o && !d.report)) && !cmd && !d.closed;
  const side = stack.inTalk && (direct()?.plan ? "the planner" : "the agent"), other = side && d.topic !== open;
  const talk = !routed && !cmd && !o && !d?.closed && direct(), whom = talk?.plan ? "the planner" : talk ? "the agent" : "Fetch";
  // Over a report, Enter with nothing in the box puts that away.
  $("form").classList.toggle("to-agent", routed || (!!talk && !(d?.report && !ready())));
  $("form").classList.toggle("tells", !!d?.report && !(talk && ready()));
  $("to").hidden = !routed;
  if (routed) $("to").replaceChildren(el("span", {}, side && !other && !d.own ? `To ${side}` : [d.own ? "To Fetch, about " : "To the agent on ", el("b", {}, titleOf(d.topic))], o && (d.done ? ", it's done" : `, with answer ${keyOf(d, o)}`)), el("button", { type: "button", onclick: () => choose(chosen) }, !side ? "Write to Fetch instead" : o && !other ? "Take it back" : `Write to ${side} instead`));
  input.placeholder = d?.closed ? "" : o ? (onPhone() ? "Add a comment" : "Add a comment, or just press Enter") : own ? (d.report ? "Write your reply" : "Write your answer") : talk?.plan ? "Think it through with the planner" : talk ? "Say it to the agent" : d?.held ? "Yes, no, or what to change" : open ? `About ${titleOf(open)}` : d?.report ? "Anything to say?" : d ? "Answer, or say anything else" : "What do you need?";
  $("send").textContent = cmd ? (cmd.name === "restart" ? "Restart" : cmd.name === "settings" ? "Open" : "Set") : d?.closed ? "Send" : o ? (d.report ? "Start it" : d.done ? "Done" : `Answer ${keyOf(d, o)}`) : own ? (d.report ? "Reply" : "Answer") : d?.report && !ready() ? "Done" : "Send";
  $("send").disabled = cmd ? !(cmd.name === "restart" || cmd.name === "settings" || (cmd.name === "model" && cmd.args)) : d?.closed || (!ready() && !o && !(d?.report && !own));
  drawCommand(cmd);
  drawAttached();
  input.style.height = "auto";
  input.style.height = input.scrollHeight + "px";
  $("hint").textContent = cmd ? (cmd.name && "restart".startsWith(cmd.name) ? "/restart closes Fetch and starts it again. Your agents keep running." : cmd.name && "settings".startsWith(cmd.name) ? "/settings opens the settings: alerts, models, agents and folders."
    : "model".startsWith(cmd.name) ? `For example /model sonnet high. It counts from your next message.${cmd.name ? "" : " There are also /settings and /restart."}` : `Fetch has no /${cmd.name}. It has /model, /settings and /restart. Start with a space to say it as it is.`)
    : routed ? (d.own ? "Fetch does this at once. Esc takes it back." : side ? `Goes to ${other ? "that agent" : side}, as you write it. Esc takes the ${o ? "answer" : "words"} back.` : "Goes straight to that agent, as you write it. Esc goes back to Fetch.")
    : d?.closed ? "Let the closed question go first; then these words go to Fetch."
    : d?.report && !input.value ? `${o ? `Enter lets Fetch start that` : d.earlier ? `Enter puts all ${idsOf(d).length} away` : "Enter puts it away"}. What you type goes to ${whom}.${stack.place.of > 1 ? " Alt+← → turns the cards." : ""}`
    : d && !d.held && !input.value ? `What you type goes to ${whom}.${d.parked ? "" : ` ${d.own ? `Keys 1–${d.options.length} answer` : d.options.length > 1 ? `Keys 1–${d.options.length} or Enter answer` : d.options.length ? "1 or Enter answers" : "Enter answers"} ${d.own ? "it" : talk ? "the card" : "the agent"}.`}${stack.place.of > 1 ? " Alt+← → turns the cards." : ""}`
    : talk ? goesTo(talk) : "";
}
/** What becomes of words to the agent, by how its session is there. */
function goesTo(talk) {
  const a = view.agents.find(a => a.id === talk.agent);
  if (talk.plan) return "You talk to the planner. It reads and tries things out, but builds nothing.";
  if (!a) return "Goes to the agent word for word. Its session is closed; your words open it again.";
  if (a.state === "asleep") return "Goes to the agent word for word. It sleeps; your words wake it.";
  if (talk.live) return "Goes to the agent word for word, as from you. Its answer appears here as it writes.";
  return `Goes to the agent word for word. Its answer appears here once it is done${talk.provider === "claude" ? "; restart the agent once, and you see it as it writes" : ""}.`;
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
  toBox();
  tell("Changed. It counts from your next message.");
}
/** Says something for a moment. */
function tell(text) {
  notice = text;
  drawBusy();
  setTimeout(() => { if (notice === text) { notice = ""; drawBusy(); } }, 5000);
}
function drawBusy() {
  // While it restarts, Fetch is away for a moment and says so above.
  const bad = (error === GONE && (renewing || view?.update?.restarting) ? "" : error) || view?.trouble || view?.notice, now = view?.doing[open], text = bad || notice || (now?.what ? now.what + "…" : "");
  const talk = !text && direct(), a = talk && view.agents.find(a => a.id === talk.agent);
  if (talk?.starts) $("busy").replaceChildren("The planner is starting…");
  else if (talk && (talk.late || a?.state === "needs" || (a?.state === "working" && !talk.writes))) {
    const name = talk.plan ? "The planner" : nameOf(a || talk, titleOf(open));
    $("busy").replaceChildren(a?.state === "needs" ? `${name} waits for you in its own tab.` : talk.late ? `Your words are on their way: ${talk.late}.` : `${name}: ${doing(a)}${/[.…]$/.test(doing(a)) ? "" : "…"}`, " ", ...(a ? [el("button", { class: "quiet", title: "Go to it in Corgi", onclick: () => go(a.id) }, "Go to it")] : []));
  } else $("busy").replaceChildren(text, ...(now && text && !bad && !notice ? [" ", el("button", { class: "quiet", onclick: () => post("/hush", { topic: open }) }, "Stop")] : []));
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
    el("button", { type: "button", "aria-label": "Remove this picture", onclick: () => { stack.unpin(a); draw(); toBox(); } }, "×"))));
}
$("add").addEventListener("click", () => $("photo").click());
$("photo").addEventListener("change", () => { const files = [...$("photo").files]; $("photo").value = ""; attach(files); });
const images = d => [...(d?.files ?? [])].filter(f => f.type.startsWith("image/"));
document.addEventListener("paste", e => {
  const files = images(e.clipboardData);
  // A copy from a document carries its text and a picture of it: the text is what was meant.
  if (!files.length || e.clipboardData.getData("text/plain").trim()) return;
  e.preventDefault();
  toBox();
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
    if (d?.report && !chosen) return putAway(d);
    if (d && !d.held && !d.own && !chosen) return choose(OWN);
    if (!chosen || chosen === OWN) return;
  }
  const inTalk = stack.inTalk, sent = stack.take(), ids = pics.map(a => a.id);
  const start = !!chosen && chosen !== OWN && d.report;
  const straight = !chosen && !!direct();
  if (!chosen || start || inTalk) stick = true;
  if (chosen && !start) restKeys();
  draw();
  const ok = await (start ? post("/say", { text: [`Start “${d.options[0].line}”.`, text].filter(t => t.trim()).join("\n\n"), table: d.id, topic: sent.chat, pictures: ids }).then(ok => ok && post("/read", { ids: [d.id] }))
    // It is about the newest, and with it the others are read, too.
    : chosen && d.report ? post("/reply", { id: d.id, ids: idsOf(d), text, pictures: ids, topic: sent.chat })
    : chosen ? post("/pick", { id: d.id, label: chosen === OWN ? "" : chosen, note: text, pictures: ids, topic: sent.chat, rev: d.rev })
    : post("/say", { text, table: sent.about, topic: sent.chat, pictures: ids, ...(straight && { direct: true }) }));
  if (!ok) { stack.back(sent); draw(); }
  else if (chosen) landed(...idsOf(d));
}
$("form").addEventListener("submit", e => { e.preventDefault(); send(); });
$("input").addEventListener("input", () => { const c = stack.card; stack.typed($("input").value); stack.card?.id === c?.id ? drawInput() : draw(); });
$("model").addEventListener("click", () => { panel.open(false); if (!$("input").value.trim()) stack.typed("/model "); drawInput(); toBox(); });
roomy.addEventListener("change", () => { if (view) { drawPlan(); drawTable(); } });
document.addEventListener("keydown", e => {
  if (e.isComposing) return;
  if (document.fullscreenElement || document.querySelector("dialog.big[open]")) return; // A film's own keys, and the panel's.
  if ($("viewer").open) return large.key(e);
  if ($("backlog").matches(":popover-open") && (e.key === "Escape" || $("backlog").contains(document.activeElement))) return;
  const input = $("input"), inInput = document.activeElement === input;
  // One that is held down would put away one report after the other.
  if (e.key === "Enter" && inInput && !e.shiftKey && (e.ctrlKey || e.metaKey || !onPhone())) { e.preventDefault(); return e.repeat ? undefined : send(); }
  if (e.key === "Escape") {
    if (panel.isOpen()) panel.open(false);
    else if (planOpen && !roomy.matches) { planOpen = false; drawPlan(); }
    else if (stack.box.chosen && !stack.card?.closed) choose(stack.box.chosen);
    else if (stack.large) resize(false);
    else if (open) show("");
    return;
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && /^Digit[1-4]$/.test(e.code) && !open) { e.preventDefault(); return chooseView(Object.keys(VIEWS)[e.code.slice(-1) - 1]); }
  // With a card up these are its keys, even when it is the only one: the browser's own Back would leave the page.
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight") && view && stack.card) { e.preventDefault(); return turnCard(e.key === "ArrowRight" ? 1 : -1); }
  // In the sidebar they move a project.
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.defaultPrevented && view && (e.key === "ArrowDown" ? stack.card : e.key === "ArrowUp" && (stack.card || stack.folded.of))) {
    e.preventDefault();
    // One size up or down: a line, a card, the window.
    return e.key === "ArrowUp" ? (stack.card ? resize(true) : unfold()) : stack.large ? resize(false) : minimize();
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const d = view && stack.card;
  // They read on in the card in front; with words in the box, the arrows move in those.
  const by = { PageDown: 1, PageUp: -1, ...(!input.value && { ArrowDown: 56, ArrowUp: -56 }) }[e.key];
  if (by && d && !e.shiftKey && (inInput || document.activeElement === document.body) && scrollCard(by)) return e.preventDefault();
  // The key shown on an option picks it; where letters are shown, digits count them.
  const o = d && /^\d$/.test(e.key) && !input.value && !d.held && !d.closed && (d.options.find(o => keyOf(d, o) === e.key) ?? (d.options.some(o => /^\d$/.test(keyOf(d, o))) ? null : d.options[e.key - 1]));
  if (o) { e.preventDefault(); return choose(o.label); }
  if (d?.report && !d.closed && !input.value && e.key === String(d.options.length + 1)) { e.preventDefault(); return choose(OWN); }
  if (!inInput && e.key.length === 1 && e.key !== " ") input.focus();
});

// A film that fills the screen would fall out of it when what is around it is drawn anew. That waits.
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) draw(); });
function draw() {
  if (!view) return;
  if (open && !view.topics.some(t => t.id === open)) return show("");
  if (!open) take(view.main);
  else if (loaded) for (const { topics, ...e } of view.recent) if (topics.includes(open)) e.gone ? loaded.lines.delete(e.id) : loaded.lines.set(e.id, e);
  $("mode").textContent = view.mode === "demo" ? "demo, nothing here is real" : AWAY && `on ${AWAY}`;
  $("model").textContent = `${modelName(view.assistant.model)}, ${view.assistant.effort}`;
  const n = view.queue.filter(q => !q.later).length + view.holds.length;
  document.title = `${n ? `(${n}) ` : ""}${open ? `${titleOf(open)} · ` : ""}Fetch${AWAY && ` on ${AWAY}`}`;
  day = gather(dayLines, known);
  drawTopics(); drawTopic(); drawPlan(); drawTable(); drawBacklog(); drawTalk(); drawInput(); drawBusy(); drawUpdate(); drawNews();
  along.follow();
  loadDay();
  if (open && loadedFor !== state(open)) coming = loadTopic();
}
followRoom();
restKeys();
let events, heard = 0, looking = false;
/** The browser takes a lost stream up again by itself, but not when what stands between it and Fetch answered that Fetch is away; and a computer that slept may
 * still hold one that ended long ago. That one brings no beat any more. */
function listen() {
  events?.close();
  heard = 0;
  events = new EventSource("/events");
  events.onmessage = pushed;
  events.onerror = () => fail(GONE);
}
setInterval(async () => {
  if (looking || (events.readyState !== 2 && !(heard && Date.now() - heard > BEATS))) return;
  looking = true;
  // Fetch is there but lets this browser in no more: the page as it is now says so.
  if (events.readyState === 2 && (await fetch("/changes").catch(() => null))?.status === 403) return location.reload();
  looking = false;
  fail(GONE);
  listen();
}, 2000);
function pushed(e) {
  if (e.data === "{}" || heard) heard = Date.now();
  if (e.data === "{}") return;
  const before = view, first = !view, { own, kept, live, doing: now, talk, stream: mine, show: to, sent } = JSON.parse(e.data);
  if (to) { if (jump(to)) ask("/went", { sent }).catch(() => {}); return; }
  view = { ...view, ...own, ...kept, ...live, ...(now && { doing: now }), ...(talk && { talk }) };
  if (mine) { stream = mine; calling.connected(); looked(!document.hidden, true); }
  if (kept) calling.heard(before, view);
  const turned = talk && Object.keys(talk).sort().join() !== Object.keys(before?.talk ?? {}).sort().join();
  if (error === GONE) { error = ""; loaded = null; loadedFor = ""; } // Lines may have been missed meanwhile.
  if (!first && !own && !kept && !turned) {
    // Often only a line of an agent, or a few more words of a reply.
    if (live) { drawTopics(); drawTopic(); drawPlan(); dim(); if (open && loadedFor !== state(open)) loadTopic(); }
    if (talk) { drawTopic(); drawInput(); }
    if (now || talk) drawTalk();
    return drawBusy();
  }
  followUpdate(first);
  first ? pickUp() : hear();
  if (toOpen) setTimeout(arrive);
  if (first || turned) stack.talk(Object.keys(view.talk));
  draw();
  if (first) called();
  // After a refresh the user is where they were, and needs no brief for it.
  if (first && !renewing && !refreshed) sit();
}
listen();
/** To a topic that was chosen outside of the page. What lies over the chat closes; what was begun in it stays with it. */
function jump(id) {
  if (!view || !known(id)) return false;
  if (document.fullscreenElement) document.exitFullscreen();
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  if ($("backlog").matches(":popover-open")) $("backlog").hidePopover();
  closeMenu();
  show(id);
  return true;
}
/** A link from elsewhere can name the topic to open: #topic=<its id>, and one from a phone's notification also what to show there: &card=<its id>. It is used once, so a refresh stays where the user went after it. */
function called() {
  const to = new URLSearchParams(location.hash.slice(1)), id = to.get("topic") ?? "", card = to.get("card");
  if (!(id || card) || !view) return;
  history.replaceState(null, "", location.pathname);
  card ? visit({ chat: id, id: card }) : jump(id);
}
/** Whether the user has the page before them. On a phone what is on the screen is all there is, and some say there that it has no focus until a field is tapped. */
const front = () => !document.hidden && (document.hasFocus() || onPhone());
/** Of several open pages the one the user looked at last goes where they are sent. */
/** `still`: the page only says how it stands, and nobody did anything. */
function looked(seen = !document.hidden, still = false) { if (stream) ask("/looked", { stream, seen, chat: front() ? open : "", front: front(), still }).catch(() => {}); }
addEventListener("focus", () => looked());
/** A page in front may have been left alone. While a phone is to be called, Fetch hears now and then that somebody is still here. */
let stirred = 0, stirs = 0;
for (const what of ["pointerdown", "pointermove", "keydown", "wheel", "touchmove"]) addEventListener(what, () => {
  if (!view?.push?.used || stirs) return;
  // At once, or at the end of the time in which one is enough: what came meanwhile was seen, too.
  stirs = setTimeout(() => { stirs = 0; stirred = Date.now(); looked(); }, Math.max(0, stirred + 15_000 - Date.now()));
}, { capture: true, passive: true });
navigator.serviceWorker?.addEventListener("message", e => { if (e.data?.visit && view) e.data.visit.id ? visit(e.data.visit) : jump(e.data.visit.chat) || show(""); });
// Not a look at it, but whoever is talked to there is read no more.
addEventListener("blur", () => looked(false));
document.addEventListener("visibilitychange", () => looked());
addEventListener("hashchange", called);
const sit = () => { if (!document.hidden) post("/sit", {}); };
document.addEventListener("visibilitychange", sit);
// Times are told as "4 min ago".
// And what a card kept back while it was read joins it once nobody is there.
setInterval(() => { if (!view) return; if (!atHand()) { hear(); draw(); } else askEarlier(); drawTopics(); drawTopic(); }, 30_000);
