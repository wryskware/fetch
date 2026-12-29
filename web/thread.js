// The plan beside a planning thread's talk: its goal, what is decided, what is open, the pieces of work and what is parked. `columnOf` decides what is shown
// and touches nothing of the page; `column` draws it and hears the clicks. The planner writes it, the user can change every line and hands the pieces off.
import { el, morph, time } from "./dom.js";

const MARK = { decided: "✓", open: "?", parked: "·" }, STANDS = { waits: "○", starts: "●", going: "●", asks: "●", rests: "●", checks: "◐", done: "✓", failed: "!", stopped: "■", closed: "·" };
/** While agents are at work the decisions stand below the pieces, and only so many of them. */
const MOST = 5;

/** The lines of a plan in the order they are shown. `ui`: whether the hand-off is open, and the pieces that were unticked there. */
export function columnOf(plan, standing, ui) {
  const of = list => plan.lines.filter(l => l.list === list), pieces = of("piece").map(p => ({ ...p, stands: standing[p.id] ?? { state: "draft", says: "" } })), may = pieces.filter(p => p.may && !p.gone);
  const handing = ui.handing && may.length > 0, off = unticked(may, ui.off), go = may.filter(p => !off.has(p.id));
  const done = pieces.filter(p => p.stands.state === "done").length, begun = pieces.some(p => p.go || p.stands.state === "done");
  return { pieces, may, go, handing, done, begun, decided: of("decided"), open: of("open"), parked: of("parked"), changed: Math.max(0, ...plan.lines.map(l => l.changed)) };
}
/** With those that wait for an unticked one, also when the plan came to say so only after the tick. */
function unticked(may, off) {
  const all = new Set(off);
  for (let n = -1; n !== all.size;) { n = all.size; for (const p of may) if (all.has(p.behind) && may.some(x => x.id === p.behind)) all.add(p.id); }
  return all;
}
/** Ticks or unticks a piece. One that waits for another can't go without it, so they turn together. */
export function tick(plan, off, id) {
  const may = plan.lines.filter(l => l.may && !l.gone), now = unticked(may, off), on = now.has(id);
  const turn = x => {
    on ? now.delete(x.id) : now.add(x.id);
    for (const y of may) if (now.has(y.id) === on && (on ? x.behind === y.id : y.behind === x.id)) turn(y);
  };
  const x = may.find(l => l.id === id);
  if (x) turn(x);
  return now;
}

/** `box` is the column. `post(path, body)` says whether it went well, `title(id)` names a topic, `show(id)` opens its chat, and `back()` gives the keyboard to the talk. */
export function column(box, { post, title, show, back, shut }) {
  let at = "", v = null, goal = "", ui = null;
  const fresh = () => ({ handing: false, off: new Set(), editing: "", all: {} });

  const area = (name, label, value) => el("label", {}, el("span", {}, label), el("textarea", { name, rows: 1, value: value ?? "", maxLength: 300, spellcheck: false }));
  const form = (id, fields, strike) => el("form", { "data-key": `edit:${id}`, "data-id": id }, fields, el("div", {}, el("button", { type: "submit", class: "save" }, "Save"), el("button", { type: "button", "data-do": "leave" }, "Cancel"), strike && el("button", { type: "button", "data-do": "strike", "data-id": id }, "Strike it")));
  const words = (l, bold) => el("button", { class: "words", "data-do": has(l) ? "show" : "edit", "data-id": has(l) ? l.topic : l.id, title: has(l) ? "Open its chat" : "Change it, or strike it" }, bold ? el("b", {}, l.text) : l.text);
  /** Whether an agent has it. One that was stopped or didn't start may be changed again. */
  const has = l => !!l.go && !!l.topic && !l.may;
  const small = (...kids) => el("small", {}, ...kids);
  const quiet = (label, does, id, says) => el("button", { class: "quiet", "data-do": does, "data-id": id, title: says }, label);

  function line(l) {
    if (l.gone) return el("li", { class: "gone", "data-key": l.id }, el("i", {}, "–"), el("div", {}, el("s", {}, l.text)), quiet("Put back", "back", l.id));
    if (ui.editing === l.id) return el("li", { class: "edits", "data-key": l.id }, form(l.id, l.list === "piece" ? [area("text", "Piece", l.text), area("done", "Done when", l.done)] : [area("text", { decided: "Decision", open: "Question", parked: "Idea" }[l.list], l.text), area("why", l.list === "open" ? "Go by" : "Why", l.why)], true));
    return el("li", { class: `${l.list}${l.asking ? " now" : ""}`, "data-key": l.id }, el("i", { "aria-hidden": "true" }, MARK[l.list]),
      el("div", {}, words(l, l.asking), l.was ? small(`Was: ${l.was}`) : null, l.asking ? small("Asking you now") : l.why && small(l.list === "open" ? `Until then: ${l.why}` : l.why)));
  }
  const nth = (c, id) => c.pieces.find(p => p.id === id && !p.gone)?.n;
  function piece(l, c) {
    const s = l.stands, first = l.behind && c.pieces.find(p => p.id === l.behind && !p.gone && p.stands.state !== "done");
    if (l.gone || ui.editing === l.id) return line(l);
    if (c.handing && l.may) return el("li", { class: "hand", "data-key": l.id }, el("input", { type: "checkbox", id: `tick:${l.id}`, "data-do": "tick", "data-id": l.id, checked: c.go.some(p => p.id === l.id) }),
      el("div", {}, el("label", { htmlFor: `tick:${l.id}` }, el("b", {}, l.text)), small(`Done when ${l.done.replace(/^(it is )?done when /i, "").replace(/^[A-Z](?=[a-z])/, x => x.toLowerCase())}`),
        el("span", { class: "to" }, l.goes ? ["Goes to ", el("em", {}, title(l.goes) || "a topic that is gone")] : ["New topic, ", el("em", {}, l.runner)], first && `, after ${first.n}`)));
    const draft = s.state === "draft";
    return el("li", { class: `piece ${s.state}`, "data-key": l.id }, el("i", { "aria-hidden": "true" }, STANDS[s.state] ?? String(l.n)),
      el("div", {}, words(l, s.state === "asks"), draft ? (l.behind && nth(c, l.behind) ? small(`After ${nth(c, l.behind)}`) : null) : small(s.says),
        s.state === "waits" && el("span", { class: "does" }, quiet("Start it now", "now", l.id, "Without waiting for the other one"), quiet("Take it back", "hold", l.id, "It is a draft again"))), !draft && el("span", { class: "n", title: "Its number in the plan" }, String(l.n)));
  }
  const list = (name, lines, note, draw = line) => lines.length > 0 && [el("h3", { "data-key": `h:${name}` }, name, note && small(note)), el("ul", { "data-key": `l:${name}` }, lines.map(l => draw(l)))];

  /** Morphing may move the row that is being written in, and that takes the keyboard from it. */
  function draw() {
    const f = box.contains(document.activeElement) && document.activeElement.matches("textarea") ? document.activeElement : null, at = f && [f.selectionStart, f.selectionEnd];
    drawn();
    if (f && box.contains(f) && document.activeElement !== f) { f.focus({ preventScroll: true }); f.setSelectionRange(...at); }
  }
  function drawn() {
    // What the user is writing on stays, also when the planner drops that line meanwhile. Saving brings it back.
    const now = ui.line && ui.editing === ui.line.id && !v.plan.lines.some(l => l.id === ui.editing) ? { ...v.plan, lines: [...v.plan.lines, ui.line] } : v.plan;
    const c = columnOf(now, v.standing, ui), n = c.pieces.filter(p => !p.gone).length, empty = !goal && !now.lines.length && ui.editing !== "goal";
    if (!c.handing) ui.handing = false;
    const rest = c.begun && !ui.all.decided && c.decided.length > MOST + 1 && !c.decided.slice(0, -MOST).some(l => l.id === ui.editing) ? c.decided.length - MOST : 0;
    const top = ui.editing === "goal" ? form("goal", [area("goal", "Goal", goal)]) : el("p", { class: "goal", "data-key": "goal" }, el("button", { class: "words", "data-do": "edit", "data-id": "goal", title: "Change it" }, goal || "Not settled yet"));
    const pieces = list(c.handing ? "Hand off" : "Pieces of work", c.handing ? c.may : c.pieces, c.handing ? "Untick what should wait" : c.begun ? `${c.done} of ${n} finished` : "A draft", l => piece(l, c));
    const decided = list("Decided", rest ? c.decided.slice(-MOST) : c.decided, ""), more = rest > 0 && el("button", { class: "fold", "data-key": "more", "data-do": "all", "data-id": "decided" }, `${rest} more ${rest === 1 ? "decision" : "decisions"}`);
    const open = list("Still open", c.open, ""), parked = list("Parked", c.parked, "For later");
    const kept = c.decided.filter(l => !l.gone).length, asks = c.open.filter(l => !l.gone).length;
    const kids = empty ? [el("p", { class: "none", "data-key": "none" }, "It fills in while you talk: the goal, what is decided, what is still open, the pieces of work, and ideas for later.")]
      : c.handing ? [pieces, el("p", { class: "note", "data-key": "gets" }, `Every agent also gets the goal${kept ? ` and ${kept === 1 ? "the decision" : `all ${kept} decisions`}` : ""}.${asks ? ` ${asks === 1 ? "One question is" : `${asks} questions are`} still open; until you settle ${asks === 1 ? "it" : "them"}, they go by what the plan says there.` : ""}`)]
      : [el("h3", { "data-key": "h:goal" }, "Goal"), top, ...(c.begun ? [pieces, open, decided, more, parked] : [decided, open, pieces, parked])];
    const foot = c.handing ? [el("button", { class: "start", "data-key": "start", "data-do": "start", disabled: !c.go.length || !!ui.sending }, c.go.length === c.may.length && c.may.length > 1 ? `Start all ${c.go.length}` : c.go.length ? `Start ${c.go.length === 1 ? "it" : c.go.length}` : "Start"), el("button", { class: "quiet", "data-key": "not", "data-do": "not" }, "Not yet"), el("p", { "data-key": "says" }, c.go.length > 1 ? "Or just say it: “start 1 and 2, the rest later”." : "Its agent begins at once.")]
      : [c.may.length > 0 && el("button", { class: "start later", "data-key": "off", "data-do": "off" }, c.begun ? `Hand off ${c.may.length} more…` : "Hand off…"), el("p", { "data-key": "says" }, c.begun ? "The planner starts what follows from your decisions. You can stop each in the talk." : "Nothing goes to an agent before you say so.")];
    morph(box, [el("header", { "data-key": "head" }, el("h2", {}, "The plan"), c.changed > 0 && el("span", {}, `Changed ${time(c.changed)}`), el("button", { class: "quiet shuts", "data-do": "shut" }, "Close")),
      el("div", { class: "all", "data-key": "all" }, kids.flat(2).filter(Boolean)), el("footer", { "data-key": "foot" }, foot)]);
    // What is ticked is no attribute, so it isn't carried over.
    for (const i of box.querySelectorAll("[data-do=tick]")) i.checked = c.go.some(p => p.id === i.dataset.id);
    const b = box.querySelector(".start:not(.later)");
    if (b) b.disabled = !c.go.length || !!ui.sending;
  }
  function edit(id) {
    ui.editing = id;
    ui.line = v.plan.lines.find(l => l.id === id);
    draw();
    const f = box.querySelector("form textarea");
    f?.focus();
    f?.setSelectionRange(f.value.length, f.value.length);
  }
  async function save(f) {
    const id = f.dataset.id, mine = ui, said = Object.fromEntries([...f.querySelectorAll("textarea")].map(t => [t.name, t.value]));
    if (await post("/line", id === "goal" ? { topic: at, goal: said.goal } : { id, ...said }) && ui === mine && ui.editing === id) leave();
  }
  function leave() { ui.editing = ""; draw(); back(); }

  box.addEventListener("submit", e => { e.preventDefault(); save(e.target); });
  box.addEventListener("keydown", e => {
    if (e.key === "Escape" && ui.editing) { e.preventDefault(); e.stopPropagation(); return e.isComposing ? undefined : leave(); }
    if (!e.target.matches("textarea")) return;
    // What the page does with a key is not meant while a line is written.
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save(e.target.form); }
  });
  box.addEventListener("click", async e => {
    const b = e.target.closest("[data-do]"), { do: what, id } = b?.dataset ?? {};
    if (what === "edit") return edit(id);
    if (what === "show") return show(id);
    if (what === "leave") return leave();
    if (what === "shut") return shut();
    if (what === "tick") { ui.off = tick(v.plan, ui.off, id); return draw(); }
    if (what === "all") { ui.all[id] = true; return draw(); }
    if (what === "off") { ui.handing = true; ui.off = new Set(); ui.editing = ""; draw(); box.querySelector(".all").scrollTop = 0; return; }
    if (what === "not") { ui.handing = false; draw(); return back(); }
    if (what === "strike") { const mine = ui; if (await post("/line", { id, gone: true }) && ui === mine && ui.editing === id) leave(); return; }
    if (what === "back") await post("/line", { id, gone: false });
    if (what === "now" || what === "hold") await post("/handoff", { how: what, id });
    if (what === "start") {
      const mine = ui, ids = columnOf(v.plan, v.standing, ui).go.map(p => p.id);
      if (mine.sending || !ids.length) return;
      mine.sending = b.disabled = true;
      const ok = await post("/handoff", { topic: at, ids });
      mine.sending = false;
      if (ok) mine.handing = false;
      if (ui !== mine) return;
      draw();
      if (ok) back();
    }
  });
  /** Shows the plan of this thread, or nothing without one. */
  return (id, plan, standing, says) => {
    if (id !== at) { at = id; ui = fresh(); box.replaceChildren(); }
    if (!id || !plan) return;
    v = { plan, standing: standing ?? {} };
    goal = says ?? "";
    draw();
  };
}
