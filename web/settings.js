// The settings: what this browser calls the user for, and what Fetch keeps in its file. Everything counts as soon as it is changed; only an agent or a
// folder, which has several fields, is saved with a button.
import { byDay } from "./changes.js";
import { closesBeside, el } from "./dom.js";

export const modelName = m => (/^claude-/.test(m) ? m.replace(/^claude-/, "").replace(/-(\d+)-(\d+).*$/, " $1.$2").replace(/^./, c => c.toUpperCase()) : m);
export const PROGRAMS = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity" };
const capital = s => s && s[0].toUpperCase() + s.slice(1);

/** What stands under the switch for notifications: how it is with the browser's leave, and what to do. `asked`: it was asked just now, without an answer. */
export function leaveSays(leave, asked = false) {
  if (leave === "none") return "This browser can't show notifications.";
  if (leave === "denied") return "This browser refuses notifications from Fetch. Allow them in its settings for this page, behind the icon left of the address, then switch this on.";
  return asked && leave === "default" ? "The browser has no answer from you yet. Switch this on again and choose Allow." : "A click on one brings you to the place it is about.";
}
/** Whether what a form was opened on is another now, or gone. */
export function overtaken(draft, was, now) {
  if (!draft?.was) return false;
  const find = s => { const x = (draft.what === "agent" ? s.agents : s.folders)?.find(x => x.name === draft.was); return x && JSON.stringify([x, draft.what === "agent" && s.default === x.name]); };
  return find(was) !== find(now);
}

/** `ask(path, body)` gives the server's answer or throws, with how things are `now` when it says so. `calling` is what `alarm` gives. */
export function settings(box, { ask, calling }) {
  /** The file as it was last heard of, and the agent or folder being written: { what, was, values }. */
  let file = null, draft = null, asked = false, saves = Promise.resolve(), waiting = 0;
  const button = (label, does, cls = "quiet", more = {}) => el("button", { type: "button", class: cls, onclick: does, ...more }, label);
  const alerts = el("section"), kept = el("section"), done = el("p", { role: "status" }), bad = el("p", { class: "bad", role: "alert", hidden: true });
  const say = (text, wrong = false) => { done.textContent = wrong ? "" : text; bad.textContent = wrong ? capital(text) : ""; bad.hidden = !wrong; };
  const trouble = e => say(e instanceof TypeError ? "Fetch isn't running, so nothing was saved." : e.message, true);
  /** Draws a part anew; what had the keyboard has it again, or the list when that is gone. */
  function put(part, ...kids) {
    const at = part.contains(document.activeElement) && document.activeElement.closest("[data-f]")?.dataset.f;
    part.replaceChildren(...kids.flat().filter(Boolean));
    if (at) focus(at);
    if (at && !box.contains(document.activeElement)) list.focus();
  }
  const focus = f => box.querySelector(`[data-f="${CSS.escape(f)}"]`)?.focus();

  // ---- alerts ----

  function drawAlerts() {
    const c = calling.choices, leave = calling.leave(), notes = c.notify && leave === "granted";
    const way = (name, on, says, turn, trial) => el("div", { class: "way" },
      el("label", {}, el("input", { type: "checkbox", role: "switch", checked: on, "data-f": name, "aria-describedby": `${name}-says`, onchange: e => turn(e.currentTarget.checked) }), el("b", {}, name)),
      button("Try it", trial, "quiet", { "aria-label": `Try it: ${name}`, "data-f": `try ${name}` }), el("small", { id: `${name}-says` }, says));
    const about = (key, name, says) => el("label", { class: "tick" }, el("input", { type: "checkbox", checked: c[key], "data-f": key, onchange: e => calling.set({ [key]: e.currentTarget.checked }) }), el("span", {}, el("b", {}, name), el("small", {}, says)));
    put(alerts, el("h3", {}, "Alerts"), el("p", { class: "lead" }, "For this browser only. Quiet while you are looking at the chat it is about."),
      way("Notifications", notes, leaveSays(leave, asked), async on => { asked = true; await calling.notifications(on); drawAlerts(); }, async () => { asked = true; if (await calling.tryNotification()) say("There should be a notification now. If not, look at whether your desktop holds them back."); drawAlerts(); }),
      way("Sounds", c.sound, "After a page is loaded, browsers let it sound only once you have clicked or typed in it.", on => calling.set({ sound: on }), async () => say((await calling.trySounds().catch(() => false)) ? "First: something needs you. Second: something is finished." : "This browser can't play them.")),
      el("fieldset", {}, el("legend", {}, "Alert about"), about("questions", "Questions for you", "Also what waits for your yes, and urgent reports"), about("work", "Finished work", "What agents report"), about("briefs", "Briefs", "")),
      el("p", { class: "note" }, "Your agents' own sounds in Corgi go on; there prefix m mutes. Fetch's row in Corgi doesn't ring while a page alerts you to questions."));
  }

  // ---- the file ----

  /** Sends one change. They go one after another, each on what the one before it left. Says whether it was taken. */
  function change(what) {
    waiting++;
    return saves = saves.then(async () => {
      try {
        file = (await ask("/settings", { mark: file.mark, change: what })).now;
        say("Saved.");
        return true;
      } catch (e) {
        if (e.now) { if (overtaken(draft, file, e.now)) draft = null; file = e.now; }
        trouble(e);
        return false;
      } finally { if (!--waiting) drawFile(); }
    });
  }
  const options = (list, now, name = x => x) => [...new Set([...list, ...(now ? [now] : [])])].map(x => el("option", { value: x, selected: x === now }, name(x)));
  const field = (label, control, says) => el("label", {}, el("span", {}, label), control, says && el("small", {}, says));

  /** What Fetch itself runs on, for one of its two parts. Without a model it is the assistant's. */
  function runs(key, name, says) {
    const now = file[key], send = () => change({ do: key, model: model.value, effort: effort.value });
    const model = el("select", { "aria-label": `${name}: model`, "data-f": `${key} model`, onchange: send }, key === "reader" && el("option", { value: "", selected: !now }, "As the assistant"), options(file.models, now?.model, modelName));
    const effort = el("select", { "aria-label": `${name}: effort`, "data-f": `${key} effort`, onchange: send, hidden: !now }, now && options(file.efforts, now.effort));
    return el("div", { class: "runs" }, el("p", {}, el("b", {}, name), el("small", {}, says)), model, effort);
  }

  /** Opens the form for one, or for a new one. */
  function write(what, was, values) {
    draft = { what, was, values };
    say("");
    drawFile();
    const first = box.querySelector("form input");
    first.focus();
    first.closest("form").scrollIntoView({ block: "nearest" });
  }
  function leaveForm() { const { what, was } = draft; draft = null; drawFile(); focus(was ? `${what} ${was}` : `add ${what}`); }
  async function save() {
    const { what, was, values } = draft, name = values.name.trim(), mine = draft;
    if (!(await change({ do: what, was, ...values }))) return draft ? box.querySelector("form input")?.focus() : focus(`${what} ${was}`);
    if (draft !== mine) return;
    draft = null;
    drawFile();
    focus(`${what} ${name}`);
  }
  /** Asks once more on the button itself. */
  function remove() {
    const { what, was } = draft, b = button("Remove", async () => {
      if (!b.classList.contains("sure")) { b.classList.add("sure"); b.textContent = `Remove “${was}”?`; return; }
      if (!(await change({ do: `drop-${what}`, name: was }))) return;
      draft = null;
      drawFile();
      focus(`add ${what}`);
    }, "quiet", { onblur: () => { b.classList.remove("sure"); b.textContent = "Remove"; } });
    return b;
  }
  function form(what, fields, may) {
    const f = el("form", { class: "edit", "data-f": "form", "aria-label": draft.was ? `Change ${draft.was}` : `Add ${what === "agent" ? "an agent" : "a folder"}` }, fields,
      el("div", { class: "does" }, el("button", { type: "submit", class: "go" }, "Save"), button("Cancel", leaveForm), draft.was && may && remove()));
    f.addEventListener("submit", e => { e.preventDefault(); save(); });
    // The form goes first, and the settings stay.
    f.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); leaveForm(); } });
    return f;
  }
  const text = (key, most, more = {}) => el("input", { type: "text", value: draft.values[key], maxLength: most, "data-f": `form ${key}`, autocomplete: "off", oninput: e => { draft.values[key] = e.currentTarget.value; }, ...more });

  /** Models that are known for a program: Claude's by name, another's from the agents there are. */
  const known = agent => [...new Set([...(agent === "claude" ? file.models : []), ...file.agents.filter(a => a.agent === agent).map(a => a.model)])];
  function agentForm() {
    const v = draft.values, usual = draft.was === file.default, list = el("datalist", { id: "known-models" }), fill = () => list.replaceChildren(...known(v.agent).map(m => el("option", { value: m }))), model = text("model", 64, { required: true });
    model.setAttribute("list", "known-models");
    fill();
    const program = el("select", { "data-f": "form agent", onchange: e => { if (known(v.agent).includes(v.model)) model.value = v.model = known(e.currentTarget.value)[0] ?? ""; v.agent = e.currentTarget.value; fill(); } }, options(Object.keys(PROGRAMS), v.agent, a => PROGRAMS[a]));
    return form("agent", [field("Name", text("name", 40, { required: true })), field("Program", program), field("Model", model, "As the program itself calls it"), list,
      field("Effort", el("select", { "data-f": "form effort", onchange: e => { v.effort = e.currentTarget.value; } }, options(file.efforts, v.effort))),
      field("Good for", text("for", 300), "Fetch chooses by this"),
      el("label", { class: "check" }, el("input", { type: "checkbox", checked: usual || v.usual, disabled: usual, "data-f": "form usual", onchange: e => { v.usual = e.currentTarget.checked; } }), el("span", {}, usual ? "The usual one. To change that, make another one the usual one." : "The usual one, when nothing else fits better"))], !usual);
  }
  const folderForm = () => form("folder", [field("Name", text("name", 40, { required: true })), field("Folder", text("path", 1000, { required: true }), "The whole path. It may begin with ~/")], true);
  const row = (what, x, title, ...lines) => (draft?.what === what && draft.was === x.name ? (what === "agent" ? agentForm() : folderForm())
    : el("div", { class: "item" }, el("p", {}, title, lines.filter(Boolean).map(l => el("small", {}, l))), button("Change", () => write(what, x.name, { ...x }), "quiet", { "data-f": `${what} ${x.name}`, "aria-label": `Change ${x.name}` })));
  const adding = (what, label, blank) => (draft?.what === what && !draft.was ? (what === "agent" ? agentForm() : folderForm()) : button(label, () => write(what, "", blank()), "quiet add", { "data-f": `add ${what}` }));

  function fontsForm() {
    const of = el("input", { type: "text", value: file.adobeFonts, maxLength: 1000, autocomplete: "off", spellcheck: false, placeholder: "None", "aria-label": "Adobe Fonts project", "data-f": "fonts" });
    const f = el("form", { class: "adds" }, of, el("button", { type: "submit", class: "quiet" }, "Save"));
    f.addEventListener("submit", async e => {
      e.preventDefault();
      const was = file.adobeFonts;
      if (await change({ do: "fonts", project: of.value }) && file.adobeFonts !== was) say("Saved. Refresh the page to see it.");
    });
    return f;
  }

  function drawFile() {
    if (!file) return;
    if (file.broken) return put(kept, el("h3", {}, "Fetch itself"), el("p", { class: "bad" }, `The settings file can't be read: ${file.broken}`), el("p", { class: "lead" }, `Fetch goes on with the last settings that were good. Mend ${file.file} by hand; until then nothing in it can be changed here.`), button("Look again", load, "quiet add", { "data-f": "again" }));
    put(kept, el("h3", {}, "Fetch itself"), runs("assistant", "Assistant", "What you talk to. It counts from your next message."), runs("reader", "Reader", "Finds questions in what agents write in their own sessions"),
      el("h3", {}, "Agents"), el("p", { class: "lead" }, "What a new agent can run on."),
      file.agents.map(a => row("agent", a, [el("b", {}, a.name), a.name === file.default && el("i", {}, "the usual one")], `${PROGRAMS[a.agent]}, ${modelName(a.model)}, ${a.effort}`, a.for)), adding("agent", "Add an agent", () => ({ name: "", agent: "claude", model: file.assistant.model, effort: "high", for: "" })),
      el("h3", {}, "Folders"), el("p", { class: "lead" }, "Your own names for folders. Work can start in any other one too."),
      file.folders.map(f => row("folder", f, el("b", {}, f.name), f.path)), adding("folder", "Add a folder", () => ({ name: "", path: "" })),
      el("h3", {}, "Fonts"), el("p", { class: "lead" }, "Hobeaux for titles and Aglet Sans for text, from an Adobe Fonts project of yours that has Hobeaux Bold and Aglet Sans Regular and Bold. Paste its id or the line Adobe gives you. Without one, Fetch uses your computer's own font."), fontsForm(),
      el("h3", {}, "Relay for web chats"), el("p", { class: "lead" }, file.relay ? [el("span", { class: "address" }, file.relay), file.token ? ". Its token is there." : ". Its token is missing."] : "None is set."), el("p", { class: "note" }, `All but the alerts is kept in ${file.file}. The relay can only be changed there.`));
  }
  async function load() {
    try { file = await ask("/settings"); say(""); drawFile(); } catch (e) { put(kept, el("h3", {}, "Fetch itself"), el("p", { class: "bad" }, e instanceof TypeError ? "Fetch isn't running, so its settings can't be shown." : capital(e.message))); }
  }

  // ---- what is new ----

  const all = el("div"), news = el("details", { ontoggle: async () => {
    if (!news.open) return;
    try { const c = await ask("/changes"); all.replaceChildren(...(c.length ? byDay(c).flat() : [el("p", { class: "note" }, "Nothing is noted yet.")])); }
    catch { all.replaceChildren(el("p", { class: "bad" }, "Fetch isn't running, so its list can't be shown.")); }
  } }, el("summary", {}, "What's new in Fetch"), all);

  const close = () => box.close(), list = el("div", { class: "list", tabIndex: -1 }, alerts, kept, news);
  box.append(el("div", { class: "sheet" }, el("header", {}, el("h2", {}, "Settings"), button("Close", close)), list, el("footer", {}, bad, done)));
  closesBeside(box);
  calling.watch(() => { if (box.open) drawAlerts(); });
  return () => {
    if (box.open) return;
    file = draft = null;
    asked = false;
    say("");
    kept.replaceChildren();
    news.open = false;
    drawAlerts();
    box.showModal();
    list.scrollTop = 0;
    load();
  };
}
