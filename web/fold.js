// What one agent reports on one topic comes together on one card: the newest in full, and those before it, unread like it, as `earlier`, the last one
// first. Agents tell of every step, and whoever comes back later would else read all that is out of date before what counts. Only rules, which touch
// nothing of the page.

/** All that is on a card. A card kept over a refresh has only the ids of the earlier ones, as `with`. */
export const idsOf = c => [c.id, ...(c.with ?? c.earlier?.map(r => r.id) ?? [])];
export const holds = (c, id) => idsOf(c).includes(id);

/** What presses has a card of its own, and so has an offer, which is answered by itself. */
const alone = r => !r.agent || !!r.urgent || !!r.options?.length;

/** The cards for these reports, which come oldest first; a card stands where its oldest is. Snoozed ones are together when they come back together.
 * `kept` are cards, by the ids on them, that take in nothing new: one the owner is reading or writing on. `apart` tells more that keeps two reports apart. */
export function fold(reports, kept = [], apart = () => "") {
  const key = r => (alone(r) ? r.id : JSON.stringify([r.agent, r.topic, r.later ?? 0, apart(r)])), home = new Map();
  for (const ids of kept) {
    const first = reports.find(r => r.id === ids[0]);
    if (first && !home.has(first.id)) for (const r of reports) if (ids.includes(r.id) && !home.has(r.id) && key(r) === key(first)) home.set(r.id, `kept ${first.id}`);
  }
  return [...Map.groupBy(reports, r => home.get(r.id) ?? key(r)).values()].map(all => {
    if (all.length < 2) return all[0];
    const of = new Set(all.map(r => r.id)), [newest, ...earlier] = all.map(r => ({ ...r, ...(r.said && { said: r.said.filter(s => !of.has(s.id)) }) })).reverse();
    return { ...newest, earlier, ...(all.some(r => r.back) && { back: Math.max(...all.map(r => r.back ?? 0)) }) };
  });
}

/** What a small model says of the earlier reports on this card, null when it has read others than these: `points`, or `reading` while it does. */
export function sumOf(card) {
  const on = card.sum?.on, ids = idsOf(card);
  return card.earlier && on && on.length === ids.length && on.every(id => ids.includes(id)) ? card.sum : null;
}

/** The pictures of the earlier reports, the latest first and each once, with its report. Those the newest shows itself are left out. `at` gives the address of a file. */
export function picturesBefore(card, at) {
  const of = r => [...(r.pictures ?? []).map(p => ({ ...p, src: at("picture", p) })), ...(r.files ?? []).filter(f => f.kind === "picture").map(f => ({ ...f, src: at("file", f) }))].filter(p => !p.gone), seen = new Set(of(card).map(p => p.id));
  return (card.earlier ?? []).flatMap(r => of(r).map(p => ({ ...p, report: r.id }))).filter(p => !seen.has(p.id) && seen.add(p.id));
}
/** The lines of a talk with an agent, in order of time, where what came with its report stands under the words it wrote right after: these tell of it, and the
 * report is one line while it is on a card. With no such words it stays with the report. */
export function underWords(lines) {
  const out = [...lines], open = new Map();
  lines.forEach((l, i) => {
    if (l.who === "you" || (l.who === "settled" && ["answered", "replied"].includes(l.how))) open.clear();
    if (l.who !== "agent") return;
    if (l.kind === "report") return void open.set(l.by, [...(open.get(l.by) ?? []), i]);
    if (!l.direct) return;
    const from = (open.get(l.by) ?? []).filter(j => l.at - lines[j].at < 5 * 60_000), all = key => from.flatMap(j => lines[j][key] ?? []);
    open.delete(l.by);
    const pictures = all("pictures"), files = [...all("files"), ...all("plays")], is = f => `${f.name} ${f.size}`, came = new Set([...pictures, ...files].map(is));
    if (!came.size) return;
    out[i] = { ...l, pictures, files, plays: (l.plays ?? []).filter(f => !came.has(is(f))) };
    for (const j of from) out[j] = { ...lines[j], pictures: undefined, files: undefined, plays: undefined };
  });
  return out;
}
/** What came with a report, in a few words: "2 pictures, 1 film", "" for nothing. */
export function cameWith(r) {
  const there = list => (list ?? []).filter(f => !f.gone), files = [...there(r.files), ...there(r.plays)], n = kinds => files.filter(f => kinds.includes(f.kind)).length;
  return [[there(r.pictures).length + n(["picture"]), "picture"], [n(["video"]), "film"], [n(["audio"]), "sound"], [n(["page", "other"]), "file"]].filter(([n]) => n).map(([n, what]) => `${n} ${what}${n > 1 ? "s" : ""}`).join(", ");
}
