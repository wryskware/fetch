// "Clean up": the topics that went quiet, for the user to look through once and archive together with their agents' tabs.
import { el } from "./dom.js";
import { inline } from "./markdown.js";
import { span } from "./side.js";

const DAY = 864e5;
export const AGES = [[1, "a day"], [2, "2 days"], [7, "a week"], [14, "2 weeks"]];
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** The topics in the sidebar's order of projects, the longest quiet first, and which of them are ticked: those quiet for so many days, and the tabs that
 * an earlier time left. */
export function sorted(topics, projects, days, now) {
  const place = id => { const i = projects.findIndex(p => p.id === id); return i < 0 ? projects.length : i; };
  const all = topics.map(t => ({ ...t, on: t.done || now - t.last >= days * DAY })).sort((a, b) => place(a.project) - place(b.project) || a.last - b.last);
  return { old: all.filter(t => t.on), fresh: all.filter(t => !t.on) };
}
/** What the button does, in words. */
export function deed(ticked, shells) {
  const open = ticked.filter(t => !t.done).length, tabs = ticked.reduce((n, t) => n + t.tabs, 0) + shells, what = [open && `archive ${many(open, "topic")}`, tabs && `close ${many(tabs, "tab")}`].filter(Boolean).join(" and ");
  return what && what[0].toUpperCase() + what.slice(1);
}
/** What came of it. */
export function outcome(r) {
  return [r.topics.length && `${many(r.topics.length, "topic")} archived`, r.tabs && `${many(r.tabs, "tab")} closed`].filter(Boolean).join(", ") || "Nothing was archived";
}

/** `ask(path, body)` gives the server's answer or throws. `projects()` are those of the sidebar, in its order. */
export function clearing(box, { ask, projects, show }) {
  let days = 2, seen = null, turn = 0;
  const button = (label, does, cls = "quiet") => el("button", { type: "button", class: cls, onclick: does }, label);
  const close = () => box.close();
  const frame = (...kids) => box.replaceChildren(el("div", { class: "sheet" }, el("header", {}, el("h2", {}, "Clean up"), button("Close", close)), ...kids));
  const trouble = e => (e instanceof TypeError ? "Fetch isn't running." : e.message);

  async function load() {
    const mine = ++turn;
    frame(el("p", { class: "none" }, "Looking at your topics and at Corgi…"));
    try { const r = await ask("/tidy"); if (mine === turn) { seen = r; choose(); } } catch (e) { if (mine === turn) frame(el("p", { class: "bad", role: "alert" }, trouble(e))); }
  }
  function row(t) {
    return el("label", { class: "tick" }, el("input", { type: "checkbox", checked: t.on, value: t.id }), el("span", {}, el("b", {}, t.title), t.done ? el("small", {}, "Archived already; its tab is still open") : t.status && el("small", { class: "one" }, inline(t.status))),
      el("span", { class: "age" }, span(Math.max(0, seen.at - t.last)), t.tabs > 0 && el("small", {}, many(t.tabs, "tab"))));
  }
  function grouped(list) {
    const names = new Map(projects().map(p => [p.id, p.name])), ids = [...new Set(list.map(t => t.project))];
    return ids.map(id => el("fieldset", {}, el("legend", {}, el("label", {}, el("input", { type: "checkbox", "data-all": "1", "aria-label": `All of ${names.get(id) ?? "Other"}` }), names.get(id) ?? "Other")), list.filter(t => t.project === id).map(row)));
  }
  function choose() {
    const { old, fresh } = sorted(seen.topics, projects(), days, seen.at), by = new Map(seen.topics.map(t => [t.id, t])), places = new Map();
    for (const s of seen.shells) places.set(s.place, (places.get(s.place) ?? 0) + 1);
    const go = el("button", { type: "button", class: "go" }), nothing = el("button", { type: "button", class: "quiet", onclick: close }, "Cancel");
    const list = el("div", { class: "list" },
      old.length ? grouped(old) : el("p", { class: "none" }, `No topic has been quiet for ${AGES.find(a => a[0] === days)[1]}.`),
      fresh.length > 0 && el("details", {}, el("summary", {}, many(fresh.length, "more recent topic")), grouped(fresh)),
      seen.shells.length > 0 && el("fieldset", {}, el("legend", {}, "Corgi"), el("label", { class: "tick" }, el("input", { type: "checkbox", "data-shells": "1" }), el("span", {}, el("b", {}, many(seen.shells.length, "empty shell")), el("small", {}, `Nothing runs in them, and they may be your own: ${[...places].sort((a, b) => b[1] - a[1]).map(([n, c]) => (c > 1 ? `${n} (${c})` : n)).join(", ")}`)), el("span", { class: "age" }))),
      seen.cleared.length > 0 && el("details", {}, el("summary", {}, "Archived before"), seen.cleared.map(t => el("p", { class: "tick was" }, el("span", {}, el("b", {}, t.title)), button("Bring back", async e => { const b = e.currentTarget; b.disabled = true; try { await ask("/bring", { topics: [t.id] }); b.replaceWith(el("span", { class: "age" }, "Back")); } catch (x) { say(trouble(x)); b.disabled = false; } })))));
    const note = el("p", { class: "bad", role: "alert", hidden: true }), say = text => { note.textContent = text; note.hidden = !text; };
    const ticked = () => [...list.querySelectorAll("input[value]:checked")].flatMap(i => by.get(i.value) ?? []), shells = () => (list.querySelector("[data-shells]")?.checked ? seen.shells : []);
    const count = () => {
      for (const f of list.querySelectorAll("fieldset")) { const all = f.querySelector("[data-all]"), of = [...f.querySelectorAll("input[value]")], on = of.filter(i => i.checked).length; if (all) { all.checked = on === of.length; all.indeterminate = on > 0 && on < of.length; } }
      const what = deed(ticked(), shells().length);
      go.textContent = what || "Nothing ticked";
      go.disabled = !what;
    };
    list.addEventListener("change", e => {
      if (e.target.dataset.all) for (const i of e.target.closest("fieldset").querySelectorAll("input[value]")) i.checked = e.target.checked;
      count();
    });
    go.addEventListener("click", async () => {
      const what = { topics: ticked().map(t => t.id), shells: shells().map(s => s.pane), at: seen.at };
      for (const b of box.querySelectorAll("button, input")) b.disabled = true;
      go.textContent = "Archiving…";
      say("");
      try { after(await ask("/clear", what)); } catch (e) { for (const b of box.querySelectorAll("button, input")) b.disabled = false; count(); say(trouble(e)); }
    });
    frame(
      el("p", { class: "lead" }, "Archived topics leave the sidebar, and their agents' tabs in Corgi close. Nothing is deleted. Bring one back here and it has its old agent again; write to one, and a new agent starts there with a short summary."),
      el("div", { class: "ages", role: "group", "aria-label": "Tick topics quiet for" }, "Quiet for at least", AGES.map(([n, label]) => el("button", { type: "button", "aria-pressed": String(n === days), onclick: () => { days = n; choose(); box.querySelector(".ages [aria-pressed=true]").focus(); } }, label))),
      seen.trouble && el("p", { class: "bad" }, `Corgi can't be asked now, so nothing can be archived: ${seen.trouble}.`), list,
      el("footer", {}, note, seen.busy > 0 && el("small", {}, `${many(seen.busy, "topic")} not shown: something goes on there, you have it open in Corgi, or it has a star.`), nothing, go));
    count();
    if (seen.trouble) go.disabled = true;
  }
  function after(r) {
    const back = el("button", { type: "button", class: "quiet" }, `Bring ${r.topics.length === 1 ? "it" : "them"} back`), note = el("p", { role: "status" });
    back.addEventListener("click", async () => { back.disabled = true; try { await ask("/bring", { topics: r.topics }); note.textContent = "They are back. A closed tab opens again when you write to its agent."; back.remove(); } catch (e) { back.disabled = false; note.textContent = trouble(e); } });
    frame(el("p", { class: "lead", role: "status" }, el("b", {}, `${outcome(r)}.`)),
      r.stay.length > 0 && el("div", { class: "list" }, el("p", {}, "Left as they are:"), r.stay.map(s => el("p", { class: "tick was" }, el("span", {}, el("b", {}, s.title), el("small", {}, s.why))))),
      el("footer", {}, note, r.topics.length > 0 && back, button("Done", close, "go")));
    box.querySelector(".go").focus();
  }
  box.addEventListener("click", e => { if (e.target === box) close(); });
  box.addEventListener("close", () => { turn++; seen = null; show?.(); });
  return () => { if (!box.open) { box.showModal(); load(); } };
}
