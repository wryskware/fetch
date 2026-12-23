// The folders of a project, opened from its menu: which it has, which one new work starts in, and another one for it. Each change counts at once.
import { closesBeside, el } from "./dom.js";

/** `ask(path, body)` gives the server's answer or throws. Gives back what opens it for a project. */
export function folders(box, { ask }) {
  /** As the server last told, what is typed, and the folder that is somebody else's until the user says so again. */
  let now = null, typed = "", theirs = "", waiting = false, opened = 0;
  const button = (label, does, more = {}) => el("button", { type: "button", class: "quiet", onclick: does, ...more }, label);
  const title = el("h2"), list = el("div", { class: "list", tabIndex: -1 }), done = el("p", { role: "status" }), bad = el("p", { class: "bad", role: "alert", hidden: true }), move = button("Move it here", () => add(true), { class: "go", hidden: true });
  function say(text, wrong = false) { done.textContent = wrong ? "" : text; bad.textContent = wrong ? text : ""; bad.hidden = !wrong; move.hidden = !theirs; }
  const topics = n => (n === 1 ? "1 topic" : `${n || "No"} topics`);

  /** Says whether it was done. */
  async function change(what, says) {
    if (waiting) return false;
    waiting = true;
    const mine = opened;
    try {
      const then = (await ask("/folders", { project: now.id, ...what })).now;
      // It was opened anew meanwhile, maybe for another project.
      if (mine !== opened) return false;
      if (!then) { box.close(); return false; }
      now = then;
      theirs = "";
      say(says);
      return true;
    } catch (e) {
      if (mine !== opened) return false;
      theirs = e.moves ? what.path : "";
      say(e instanceof TypeError ? "Fetch isn't running, so nothing was changed." : e.message, !theirs);
      return false;
    } finally { if (mine === opened) { waiting = false; draw(); } }
  }
  async function add(sure = false) {
    const path = (sure ? theirs : typed).trim();
    if (!path) return;
    if (await change({ do: "add", path, move: sure }, "Added.")) { typed = ""; draw(); }
    // What it would mean stands in the foot, with the button that does it.
    if (theirs) move.focus(); else list.querySelector("[data-f=add]")?.focus();
  }

  function draw() {
    if (!now) return;
    const at = list.contains(document.activeElement) && document.activeElement.dataset.f, home = now.folders.find(f => f.home);
    title.textContent = `Folders of ${now.name}`;
    const place = (path, on, name, says, ...more) => el("div", { class: "place" }, el("label", {}, el("input", { type: "radio", name: "home", checked: on, "data-f": `home ${path}`, onchange: () => change({ do: "home", path }, "Saved.") }),
      el("span", {}, el("b", {}, name), el("small", {}, says))), more);
    const form = el("form", { class: "adds" }, el("input", { type: "text", value: typed, placeholder: "~/another/folder", "aria-label": "Add a folder", "data-f": "add", autocomplete: "off", spellcheck: false, oninput: e => { typed = e.currentTarget.value; if (theirs) { theirs = ""; say(""); } } }),
      el("button", { type: "submit", class: "quiet" }, "Add"), el("datalist", { id: "known-folders" }, now.others.map(o => el("option", { value: o.path }, o.of && `now ${o.of}`))));
    form.firstChild.setAttribute("list", "known-folders");
    form.addEventListener("submit", e => { e.preventDefault(); add(); });
    list.replaceChildren(el("section", {},
      el("p", { class: "lead" }, "Work in these folders belongs to this project, with everything inside them and their git worktrees."),
      el("fieldset", {}, el("legend", {}, "New work starts in"),
        now.folders.map(f => place(f.path, f.home, f.path, f.gone ? "This folder is no longer there" : topics(f.topics), button("Take away", () => change({ do: "drop", path: f.path }, "Taken away. Its topics stay here."), { "aria-label": `Take away ${f.path}`, "data-f": `drop ${f.path}` }))),
        place("", !home, "No fixed folder", "It starts where the topic it grows out of works")),
      el("h3", {}, "Add a folder"), el("p", { class: "lead" }, "One that belongs to another project moves here with its topics. That is also how you join two projects."), form));
    if (at) (list.querySelector(`[data-f="${CSS.escape(at)}"]`) ?? list).focus();
  }

  box.append(el("div", { class: "sheet" }, el("header", {}, title, button("Close", () => box.close())), list, el("footer", {}, bad, done, move)));
  closesBeside(box);
  return async project => {
    const mine = ++opened;
    now = null; typed = ""; theirs = ""; waiting = false;
    say("");
    title.textContent = `Folders of ${project.name}`;
    list.replaceChildren();
    box.showModal();
    list.focus();
    try { const then = await ask(`/folders?project=${encodeURIComponent(project.id)}`); if (mine === opened) { now = then; draw(); } } catch (e) { if (mine === opened) say(e instanceof TypeError ? "Fetch isn't running, so the folders can't be shown." : e.message, true); }
  };
}
