// The sidebar: projects with their topics, and under a topic its tasks and its agents. `plan` decides what is shown and touches nothing of the page;
// `drawSide` makes it. A click is told by `data-do` and `data-id`, so a row can change under the pointer and still be the same row.
import { el, time } from "./dom.js";

const RECENT = 2 * 864e5, MOST_TASKS = 3, MOST_AGENTS = 6;
const WORD = { working: "working", needs: "stopped for you", idle: "resting", asleep: "asleep" }, RANK = { working: 0, needs: 1, idle: 2, asleep: 3 };

const SPAN = [["min", 6e4], ["h", 36e5], ["days", 864e5]];
/** How long something takes, as one would say it: "40 min", "4½ h", "3 days". */
export function span(ms) {
  const [unit, size] = ms < 90 * 6e4 ? SPAN[0] : ms < 48 * 36e5 ? SPAN[1] : SPAN[2];
  const n = unit === "min" ? Math.max(1, Math.round(ms / size)) : Math.round((2 * ms) / size) / 2;
  return `${Math.floor(n) || ""}${n % 1 ? "½" : ""} ${unit}`;
}

/** How a task is drawn: its bar, the measured part of its line, and the rest. */
export function taskLine(t, standing, now = Date.now()) {
  const ran = t.time && t.time.spent + (t.time.at && !t.ended ? Math.max(0, now - t.time.at) : 0), done = t.steps.filter(s => s.done).length, first = t.steps.find(s => !s.done), at = t.now || first?.text || "";
  const bar = t.steps.length ? { steps: t.steps.map((s, i) => (s.done ? "on" : standing === "going" && s === first ? "now" : "")) }
    : t.count?.total ? { part: Math.min(1, t.count.done / t.count.total) } : t.time?.expected ? { time: Math.min(1, ran / t.time.expected) } : null;
  const much = t.steps.length ? `${done} of ${t.steps.length}` : t.count?.total ? `${t.count.done} of ${t.count.total}${t.count.unit ? ` ${t.count.unit}` : ""}` : t.time?.expected && !t.ended ? `${span(ran)} of about ${span(t.time.expected)}` : "";
  const waits = t.waits?.on === "you" || (standing === "waiting" && !t.waits);
  const says = standing === "done" ? `done ${time(t.ended, now)}` : standing === "failed" ? `failed ${time(t.ended, now)}` : standing === "dropped" ? "dropped"
    : waits ? `waits for you${t.waits?.why ? `: ${t.waits.why}` : ""}` : standing === "waiting" ? `waits for ${t.waits.why || "something else"}`
    : standing === "stopped" ? `nobody is on it, moved ${time(t.moved, now)}` : [at, !bar || now - t.moved > 18e5 ? `moved ${time(t.moved, now)}` : ""].filter(Boolean).join(", ");
  return { bar, much, says, look: standing === "failed" ? "failed" : t.ended ? "over" : waits ? "wait" : standing === "stopped" ? "stopped" : "" };
}

/** Nothing of it is left to do: it has ended, or every step is ticked and it waits for nobody. */
export const over = (t, standing) => !!t.ended || (t.steps.length > 0 && t.steps.every(s => s.done) && standing !== "waiting");
/** It is open, but nobody is on it and it has not moved for a day. */
export const left = (t, standing, now = Date.now()) => !t.ended && standing === "stopped" && now - t.moved > 864e5;

/** What a star is on the page, for a project or a topic. */
export const starred = on => ({ "aria-pressed": String(!!on), "aria-label": on ? "Take the star away" : "Give it a star", title: on ? "Take the star away" : "A star keeps it on top and in sight" });
/** How far a planning thread is: a part for each piece that was handed off, or that it is still being thought about. */
export function progress(plan, standing = {}, busy = false) {
  const all = (plan?.lines ?? []).filter(l => l.list === "piece" && !l.gone), begun = all.map(p => standing[p.id]?.state ?? "draft").filter(s => s !== "draft");
  if (!begun.length) return { says: busy ? "Planning with you…" : all.length ? `Planned in ${all.length} ${all.length === 1 ? "piece" : "pieces"}, nothing started` : "Planning with you" };
  const n = (...s) => begun.filter(x => s.includes(x)).length, done = n("done", "closed"), asks = n("asks"), bad = n("failed", "stopped");
  return { bar: { steps: begun.map(s => (s === "done" || s === "closed" ? "on" : ["going", "starts", "asks", "rests", "checks"].includes(s) ? "now" : "")) }, much: `${done} of ${begun.length}`,
    says: [begun.length === 1 ? "piece" : "pieces", asks ? `, ${asks} ${asks === 1 ? "asks" : "ask"} you` : bad ? `, ${bad} didn't go on` : ""].join(""), look: asks ? "wait" : "" };
}
/** What stands under a piece's topic while it has no task of its own. */
const pieceSays = (v, t) => { const p = v.plans?.[t.piece.plan]?.lines.find(l => l.list === "piece" && l.topic === t.id); return p && v.pieces?.[p.id]?.says; };
/** What the sidebar shows, in order. `ui`: the open topic, the one whose card is in front, what the user folded or unfolded, whether agents are hidden, whether the
 * active topics come first, out of their projects, and whether a project is being moved. */
export function plan(v, ui, now = Date.now()) {
  const asks = new Map(), by = (list, key) => { const m = new Map(); for (const x of list) m.set(x[key], [...(m.get(x[key]) ?? []), x]); return m; };
  const news = toRead(v), tells = Map.groupBy(news, r => r.topic), read = t => tells.get(t.id)?.length ?? 0;
  for (const x of [...v.queue.filter(q => !q.later), ...v.holds]) if (x.topic) asks.set(x.topic, (asks.get(x.topic) ?? 0) + 1);
  const agents = by(v.agents, "topic"), tasks = by(v.tasks.filter(t => !over(t, v.standing[t.id]) && !left(t, v.standing[t.id], now)), "topic"), folded = (key, normal) => (ui.folds[key] ?? (normal ? 1 : 0)) === 1;
  // A piece of a plan hangs under its planning thread, and only there.
  const under = by(v.topics.filter(t => t.piece && v.topics.some(p => p.id === t.piece.plan)).map(t => ({ ...t, over: t.piece.plan })), "over"), nested = t => (under.get(t.piece?.plan) ?? []).some(k => k.id === t.id);
  // The chat on the screen and the card in front: both are in sight wherever they are.
  const here = t => t.id === ui.open || t.id === ui.front, active = ui.active && !ui.moving ? [] : null;
  const topicOf = t => {
    // The one that has the whole topic stands above those with a part of it.
    const on = (agents.get(t.id) ?? []).slice().sort((a, b) => !!a.part - !!b.part || RANK[a.state] - RANK[b.state] || (a.id < b.id ? -1 : 1));
    // Only what is still to do. What is over its agent has told, and the page has it under the topic's title.
    const runs = (tasks.get(t.id) ?? []).slice().sort((a, b) => b.moved - a.moved), show = runs.slice(0, MOST_TASKS);
    const busy = on.some(a => a.state === "working") || runs.some(x => v.standing[x.id] === "going"), needs = asks.get(t.id) ?? 0;
    // One that is asleep is only worth a line here when it is not the only thing to say.
    const list = ui.hide || !on.some(a => a.state !== "asleep" || a.restarts || a.waits) ? null : folded(`agents:${t.id}`, !on.some(a => RANK[a.state] < 2 || a.waits)) && !on.some(a => a.restarts || a.id === ui.fresh) ? { fold: tally(on) } : { rows: on.slice(0, MOST_AGENTS), more: on.length > MOST_AGENTS ? tally(on.slice(MOST_AGENTS)) : "" };
    if (t.kind === "plan") {
      const kids = (under.get(t.id) ?? []).map(({ over: _, ...k }) => topicOf(k)).filter(k => !k.done || k.live || k.star).sort((a, b) => a.piece.n - b.piece.n), all = needs + kids.reduce((n, k) => n + k.needs, 0), works = busy || kids.some(k => k.busy);
      // Its planner is whom one talks to in it, so it is only worth a line of its own when it needs something.
      return { ...t, needs: all, news: read(t), busy: works, tasks: [], more: 0, kids, stands: progress(v.plans?.[t.id], v.pieces, busy), agents: on.some(a => a.state === "needs" || a.restarts || a.waits || a.id === ui.fresh) ? list : null, live: all || works || here(t) || kids.some(here), fresh: t.star || (!t.done && now - t.changed < RECENT) || kids.some(k => k.fresh) };
    }
    return { ...t, needs, news: read(t), busy, ...(nested(t) && !t.done && { now: pieceSays(v, t) || t.now }), tasks: show.map(x => ({ ...x, open: x.steps.length > 0 && !folded(`steps:${x.id}`, true) })), more: runs.length - show.length, agents: list, live: needs || busy || here(t), fresh: t.star || (!t.done && now - t.changed < RECENT) };
  };
  const rank = t => (t.needs ? 0 : t.busy ? 1 : 2);
  // Those that need the user or are worked on keep their order among themselves, however often each of them moves.
  const order = (a, b) => !!b.star - !!a.star || rank(a) - rank(b) || (rank(a) < 2 ? (a.id < b.id ? 1 : -1) : b.changed - a.changed);
  // As the user put them; one that is new comes after those, by the name it came with, so another name doesn't move it, and those without a project last.
  const place = p => { const i = v.order?.indexOf(p.id) ?? -1; return i < 0 ? (p.id ? 1e6 : 1e7) : i; };
  const groups = [...v.projects, { id: "", name: "Other" }].sort((a, b) => !!b.star - !!a.star || place(a) - place(b) || (a.first ?? a.name).localeCompare(b.first ?? b.name)).flatMap(p => {
    // What is done or was cleared is out of the way until something goes on there.
    const every = v.topics.filter(t => t.project === p.id && !nested(t)).map(topicOf).filter(t => !t.done || t.live || t.star).sort(order), topics = every.filter(t => !(active && t.busy));
    active?.push(...every.filter(t => t.busy).map(t => ({ ...t, of: p.id && p.name })));
    if (!topics.length) return [];
    if (ui.moving) return [{ ...p, shut: true, needs: 0, news: 0, count: topics.length, topics: [], older: 0 }];
    const quiet = !p.star && !every.some(t => t.live || t.fresh), shut = folded(`project:${p.id}`, quiet), older = topics.filter(t => !t.live && !t.fresh), all = !folded(`older:${p.id}`, !quiet);
    return [{ ...p, quiet, shut, count: topics.length, needs: topics.reduce((n, t) => n + t.needs, 0), news: v.topics.reduce((n, t) => n + (t.project === p.id ? read(t) : 0), 0), topics: shut ? topics.filter(t => here(t) || t.kids?.some(here)).map(t => (t.kids ? { ...t, kids: t.kids.filter(here) } : t)) : topics.filter(t => t.live || t.fresh || all), older: shut || quiet ? 0 : older.length, all }];
  });
  return { ...(active && { active: active.sort(order) }), projects: groups.filter(g => !(g.quiet && g.shut)), quiet: groups.filter(g => g.quiet && g.shut) };
}
/** The reports to read, each of them, as the cards count them too. What is snoozed is out of sight here as well. */
const toRead = v => (v.reports ?? []).filter(r => !r.later);
const tally = on => {
  const n = {};
  for (const a of on) n[a.state] = (n[a.state] ?? 0) + 1;
  const kinds = Object.keys(n).sort((a, b) => RANK[a] - RANK[b]);
  return kinds.length === 1 ? `${on.length} ${on.length === 1 ? "agent" : "agents"}, ${WORD[kinds[0]]}` : `${on.length} agents, ${kinds.map(k => `${n[k]} ${WORD[k]}`).join(", ")}`;
};

export const bar = b => (!b ? null : b.steps ? el("span", { class: "bar steps" }, b.steps.map(s => el("u", { class: s }))) : el("span", { class: `bar ${b.time !== undefined ? "time" : "part"}` }, el("u", { style: `width:${Math.round((b.time ?? b.part) * 1000) / 10}%` })));
/** A task's checklist: what is done, what it is on, and what is left. */
export const steps = (t, l) => el("ol", { class: "list", "aria-label": "Its steps" }, t.steps.map((s, i) => el("li", { class: l.bar.steps[i] }, s.text)));
const task = (t, v, title) => {
  const l = taskLine(t, v.standing[t.id]), says = [l.much && el("strong", {}, l.much), l.much && l.says && " ", l.says];
  return el("div", { class: `task ${l.look}`, "data-key": t.id, title: [t.title, l.much, l.says].filter(Boolean).join("\n") }, t.title.toLowerCase() !== title.toLowerCase() && el("em", {}, t.title), bar(l.bar),
    t.steps.length ? el("button", { class: "says", "data-do": "fold", "data-id": `steps:${t.id}`, "aria-expanded": String(t.open), title: t.open ? "Fold its steps away" : "Show its steps" }, says) : el("span", { class: "says" }, says),
    t.open && steps(t, l));
};
/** What a resting agent asked Fetch to look after: the first of it. How long comes first, as a narrow bar cuts the end off. */
function waitsFor(a, now) {
  const [w, ...more] = a.waits;
  const long = !w.due ? ` until ${new Date(w.until).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : w.due > now ? ` about ${span(w.due - now)}` : "";
  return `Waits${long} for ${w.what}${w.due <= now ? ", due now" : ""}${more.length ? `, and ${more.length} more` : ""}`;
}
/** What an agent does, and in a word how it stands when it says nothing. */
export const doing = (a, now = Date.now()) => (a.restarts === "now" ? "Restarting…" : `${a.restarts ? "Restarts after this. " : ""}${a.waits && ["idle", "asleep"].includes(a.state) ? waitsFor(a, now) : a.line || (a.state === "working" ? "Working" : WORD[a.state].replace(/^./, c => c.toUpperCase()))}`);
/** Many a session is called after its topic: then what it runs on says more. */
export const nameOf = (a, title) => (a.name && a.name.toLowerCase() !== title.toLowerCase() ? a.name : (a.provider || "agent").replace(/^./, c => c.toUpperCase()));
export const setOff = a => (a.by ? `On “${a.by.words}”, ${time(a.by.at)}` : "");

/** The rows, and for each topic the one its string hangs from. */
export function drawSide(v, ui, colour) {
  const p = plan(v, ui), waits = v.queue.filter(q => !q.later).length + v.holds.length, count = (n, title) => n > 0 && el("span", { class: "count", title }, String(n)), reports = n => n > 0 && el("span", { class: "count news", title: `${n} ${n === 1 ? "report" : "reports"} to read` }, String(n));
  // One agent behind a line of its own can be meant by that line.
  const lone = topic => { const on = v.agents.filter(a => a.topic === topic); return on.length === 1 ? on[0].id : null; };
  const star = (x, id) => el("button", { class: "star", "data-do": "star", "data-id": id, ...starred(x.star) }, x.star ? "★" : "☆");
  // A name that is being changed is a field in its place.
  const field = (key, name) => ui.naming === key && el("input", { type: "text", class: "rename", "data-key": "rename", value: name, maxLength: 120, spellcheck: false, autocomplete: "off", "aria-label": `New name for ${name}` });
  const far = p => (p.bar ? el("div", { class: `task ${p.look}` }, bar(p.bar), el("span", { class: "says" }, el("strong", {}, p.much), " ", p.says)) : el("span", { class: "now" }, p.says));
  /** A topic, and under a planning thread the topics of its pieces. */
  const topics = t => [topic(t), t.kids?.length > 0 && el("div", { class: "pieces", "data-key": `pieces:${t.id}`, style: `--p:${colour(t.id)}` }, t.kids.map(topic))].filter(Boolean);
  const topic = t => el("div", { class: `topic${t.kind === "plan" ? " plan" : ""}${ui.front === t.id ? " front" : ""}`, "data-key": t.id, "data-topic": t.id, style: `--t:${colour(t.id)}` },
    el("div", { class: `row ${t.needs ? "needs" : t.busy ? "working" : ""}${t.done ? " done" : ""}${ui.open === t.id ? " open" : ""}`, "data-do": "open", "data-id": t.id, "data-hot": t.id },
      el("i"), field(t.id, t.title) || el("button", { class: "name", "data-do": "open", "data-id": t.id, "aria-current": String(ui.open === t.id) }, t.title, t.of && [" ", el("small", {}, t.of)], t.news > 0 && [" ", reports(t.news)]), t.stands ? far(t.stands) : t.tasks.length ? [t.tasks.map(x => task(x, v, t.title)), t.more > 0 && el("span", { class: "now" }, `and ${t.more} more`)] : t.now && el("span", { class: "now" }, t.now)),
    star(t, t.id),
    t.agents && el("ul", { "aria-label": "Agents" }, t.agents.fold ? el("li", { class: "fold", "data-agent": lone(t.id) }, el("button", { "data-do": "fold", "data-id": `agents:${t.id}`, "aria-expanded": "false", title: "Show them" }, t.agents.fold))
      : [t.agents.rows.map((a, i) => el("li", { class: a.state, "data-key": a.id, "data-agent": a.id }, el("button", { "data-do": "go", "data-id": a.id, title: [`${nameOf(a, t.title)}: ${doing(a)}`, setOff(a), "Click to go to it in Corgi, right-click for more"].filter(Boolean).join("\n") }, el("i"), el("b", {}, nameOf(a, t.title)), " ", ui.fresh === a.id && !a.restarts ? "Restarted" : doing(a)),
          i === 0 && el("button", { class: "hide", "data-do": "fold", "data-id": `agents:${t.id}`, "aria-expanded": "true" }, "fold"))), t.agents.more && el("li", { class: "fold" }, el("span", {}, `and ${t.agents.more}`))]));
  return [
    el("button", { class: `row main${ui.open ? "" : " open"}`, "data-key": "main", "data-do": "open", "data-id": "", "aria-current": String(!ui.open) }, el("b", {}, "Main chat"), ui.open && el("kbd", {}, "Esc"), el("span", { class: "counts" }, count(waits, `${waits} ${waits === 1 ? "waits" : "wait"} for you`), reports(toRead(v).length))),
    p.active && el("p", { class: "active", "data-key": "active" }, p.active.length ? "Active now" : "Nothing is active now"),
    ...(p.active ?? []).flatMap(topics),
    ...p.projects.flatMap(g => [
      el("div", { class: `head${ui.moving === `project:${g.id}` ? " moving" : ""}`, "data-key": `project:${g.id}` },
        field(`project:${g.id}`, g.name) || el("button", { class: "project", "data-do": "fold", "data-id": `project:${g.id}`, "aria-expanded": String(!g.shut), title: `${g.shut ? "Show" : "Fold away"} its topics. Drag it to move it, or use Alt+↑ and Alt+↓. Right-click for more.` }, el("b", {}, g.name), g.shut && el("small", {}, String(g.count))),
        g.id && star(g, g.id), count(g.needs, `${g.needs} ${g.needs === 1 ? "waits" : "wait"} for you`), reports(g.news)),
      ...g.topics.flatMap(topics),
      g.older > 0 && el("button", { class: "older", "data-key": `older:${g.id}`, "data-do": "fold", "data-id": `older:${g.id}`, "aria-expanded": String(g.all) }, g.all ? "Hide older" : `${g.older} older`),
      g.id && !g.shut && el("button", { class: "newplan", "data-key": `plan:${g.id}`, "data-do": "plan", "data-id": g.id, title: `Think something through for ${g.name} before anybody builds it` }, "＋ New plan"),
    ]),
    p.quiet.length > 0 && el("p", { class: "quiets", "data-key": "quiet" }, "Quiet: ", p.quiet.map((g, i) => [i > 0 && ", ", field(`project:${g.id}`, g.name) || el("button", { "data-key": `quiet:${g.id}`, "data-do": "fold", "data-id": `project:${g.id}` }, g.name), g.news > 0 && [" ", reports(g.news)]])),
  ].filter(Boolean);
}
