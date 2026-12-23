//! What the programs before this one wrote, as plain values. They are still running, so everything here only reads, and a file that is half
//! written, broken or not one of theirs is counted and left out.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { KINDS, type Kind, type Option, type Pick } from "../store/types";

export const WHERE = ["open", "resolved", "withdrawn"] as const;
export type Where = (typeof WHERE)[number];

/** A session as the old files name it. Any part can be missing. */
export interface OldAgent { provider: string; session: string; pane: number | null; folder: string; name: string }
export interface OldMessage {
  /** Its place on the card, from 1: today's Fetch names an agent's words `CARD#N`. */
  n: number;
  at: number;
  from: "owner" | "agent" | "dispatcher" | "note";
  text: string;
  options: Option[];
  pick: Pick | null;
  pictures: string[];
  files: string[];
  /** The user's words went to the agent. */
  reached: boolean;
}
export interface OldOffer { title: string; doc: string; brief: string; taken: { at: number; title: string } | null }
export interface OldCard {
  id: string;
  where: Where;
  topic: string;
  created: number;
  /** When it was closed or taken back, 0 while it is open. */
  ended: number;
  /** Whether an agent opened it, or the user. */
  byAgent: boolean;
  /** It is with Whistle's own helper, and no agent has it. */
  helper: boolean;
  from: OldAgent | null;
  kind: Kind | "report" | null;
  urgent: boolean;
  text: string;
  options: Option[];
  pick: Pick | null;
  blocks: string;
  pictures: string[];
  files: string[];
  /** The agent went ahead with its pick and nobody objected: it waits for nothing. */
  shipped: boolean;
  offer: OldOffer | null;
  /** From a web chat, which has no agent: what the relay said about it. */
  web: Record<string, string> | null;
  messages: OldMessage[];
  /** The next word is the user's. */
  yours: boolean;
}
export interface OldTopic {
  id: string; title: string; byUser: boolean; created: number; closed: number; mergedInto: string; mergedAt: number;
  from: { topic: string; card: string };
  sessions: (OldAgent & { joined: number; left: number })[];
  notes: { n: number; at: number; text: string; byUser: boolean; from: OldAgent | null }[];
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const objs = (v: unknown) => (Array.isArray(v) ? v.filter(isObj) : []);
const time = (v: unknown) => { const t = typeof v === "number" ? v : Date.parse(str(v)); return Number.isFinite(t) ? t : 0; };
/** What the old program takes for an id. */
export const isId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9][\w-]{0,63}$/.test(v);

const optionsOf = (v: unknown): Option[] => objs(v).filter(o => str(o.label)).map(o => ({ label: o.label, line: str(o.line) }));
const pickOf = (v: unknown): Pick | null => (isObj(v) && str(v.label) ? { label: v.label, why: str(v.why) } : null);
const agentOf = (v: unknown): OldAgent | null => (isObj(v) ? { provider: str(v.provider), session: str(v.session), pane: Number.isInteger(v.pane) ? v.pane : null, folder: str(v.cwd), name: str(v.title).trim() } : null);

/** Undefined when it can't be read, which a value never is. */
function json(path: string): unknown { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return undefined; } }

/** A folder's own files, without locks and those being written, each with a mark that changes when it does. */
export function listed(dir: string): { id: string; path: string; mark: string }[] {
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  return names.flatMap(name => {
    const id = name.slice(0, -5), path = join(dir, name);
    if (!name.endsWith(".json") || !isId(id)) return [];
    try { const s = statSync(path); return s.isFile() ? [{ id, path, mark: `${s.size}:${s.mtimeMs}` }] : []; } catch { return []; }
  });
}

export function readCard(path: string, where: Where): OldCard | null {
  const v = json(path);
  if (!isObj(v) || !isId(v.id) || !str(v.question).trim() || !time(v.created)) return null;
  if (v.kind != null && v.kind !== "report" && !KINDS.includes(v.kind)) return null;
  const from = agentOf(v.from), created = time(v.created);
  let messages: OldMessage[];
  if (Array.isArray(v.messages)) {
    let last = created;
    messages = v.messages.filter(m => isObj(m) && typeof m.text === "string" && typeof m.from === "string").map((m, i) => ({
      n: i + 1, at: (last = time(m.at) || last), from: m.from, text: m.text, options: optionsOf(m.options), pick: pickOf(m.pick), pictures: strs(m.pictures), files: strs(m.files), reached: m.reached === true }));
  } else {
    // The oldest cards have one answer at most, beside the question.
    if (!v.kind || !from) return null;
    const none = { n: 1, at: time(v.answered_at) || created, options: [], pick: null, pictures: [], files: [] };
    messages = !str(v.answer) ? [] : [{ ...none, text: v.answer, from: v.answer.startsWith("no objection: ") ? "note" : "owner", reached: v.reached === true }];
  }
  const o = isObj(v.offer) && str(v.offer.title).trim() ? v.offer : null;
  return {
    id: v.id, where, topic: isId(v.topic) ? v.topic : "", created, byAgent: v.origin === "agent" || (v.origin !== "owner" && !!from), helper: v.party === "dispatcher" || !from, from,
    ended: where === "open" ? 0 : (time(where === "withdrawn" ? v.withdrawn_at : v.resolved_at) || time(v.answered_at) || messages.at(-1)?.at || created),
    kind: v.kind ?? null, urgent: v.priority === "high" || (!v.priority && v.kind === "approval"), text: v.question, options: optionsOf(v.options), pick: pickOf(v.pick), blocks: str(v.blocks),
    pictures: strs(v.pictures), files: strs(v.files), shipped: v.ships_unless === true, yours: v.turn !== "agent" && v.turn !== "dispatcher", messages,
    offer: o && { title: o.title, doc: str(o.doc), brief: str(o.brief), taken: isObj(o.started) ? { at: time(o.started.at), title: str(o.started.title) } : null },
    web: isObj(v.web) ? Object.fromEntries(Object.entries(v.web).filter((e): e is [string, string] => typeof e[1] === "string")) : null,
  };
}

export function readTopic(path: string): OldTopic | null {
  const v = json(path);
  if (!isObj(v) || !isId(v.id) || typeof v.title !== "string" || !time(v.created)) return null;
  const from = isObj(v.from) ? v.from : {};
  return {
    id: v.id, title: v.title.replace(/\s+/g, " ").trim(), byUser: v.title_by === "owner", created: time(v.created), closed: time(v.closed_at), mergedInto: isId(v.merged_into) ? v.merged_into : "", mergedAt: time(v.merged_at),
    from: { topic: isId(from.topic) ? from.topic : "", card: isId(from.card) ? from.card : "" },
    sessions: objs(v.sessions).map(s => ({ ...agentOf(s)!, joined: time(s.joined) || time(v.created), left: time(s.left) })),
    notes: objs(v.notes).filter(n => Number.isInteger(n.id) && str(n.text).trim()).map(n => ({ n: n.id, at: time(n.at) || time(v.created), text: n.text, byUser: n.by === "owner", from: agentOf(n.from) })),
  };
}

export interface OldWhistle { cards: OldCard[]; topics: OldTopic[]; broken: { cards: number; topics: number } }
export function readWhistle(dir: string): OldWhistle {
  const cards = new Map<string, OldCard>(), topics: OldTopic[] = [], broken = { cards: 0, topics: 0 };
  // One that is just being moved can be in two folders: then the later one is right, unless the other has more on it.
  for (const where of WHERE) for (const f of listed(join(dir, where))) {
    const c = readCard(f.path, where), twin = c && cards.get(c.id);
    if (!c) broken.cards++;
    else if (!twin || c.messages.length >= twin.messages.length) cards.set(c.id, c);
  }
  for (const f of listed(join(dir, "topics"))) { const t = readTopic(f.path); if (t) topics.push(t); else broken.topics++; }
  return { cards: [...cards.values()].sort((a, b) => a.created - b.created), topics, broken };
}

/** One line of today's conversation. The fields are its own; `in`, `topic`, `made` and `about` are today's topic keys. */
export interface OldLine { id: string; at: number; who: "you" | "fetch" | "act" | "settled"; in: string; text: string; pictures: string[]; to: string; about: string[]; topic: string; made: string; question: string; brief: boolean; failed: boolean; act: Record<string, unknown> }
export interface OldFetch {
  lines: OldLine[];
  topics: Record<string, { goal: string; status: string; next: string; done: boolean; at: number; statusAt: number }>;
  wishes: { at: number; text: string }[];
  later: string[];
  told: { reports: string[]; said: Record<string, string>; briefAt: number };
  colours: Record<string, number>;
  broken: { lines: number; files: number };
}
export function readFetch(dir: string): OldFetch {
  const broken = { lines: 0, files: 0 }, lines = new Map<string, OldLine>();
  const file = (name: string) => {
    try { statSync(join(dir, name)); } catch { return undefined; }
    const v = json(join(dir, name));
    if (v === undefined) broken.files++;
    return v;
  };
  let log = "";
  try { log = readFileSync(join(dir, "conversation.jsonl"), "utf8"); } catch {}
  for (const l of log.split("\n")) {
    if (!l.trim()) continue;
    let e: unknown;
    try { e = JSON.parse(l); } catch {}
    if (!isObj(e) || !str(e.id) || !time(e.at) || !["you", "fetch", "act", "settled"].includes(e.who)) { broken.lines++; continue; }
    // The same id written again replaces the earlier line.
    lines.set(e.id, {
      id: e.id, at: time(e.at), who: e.who, in: str(e.in), text: str(e.who === "act" ? e.line : e.who === "settled" ? e.answer : e.text), pictures: strs(e.pictures), to: str(e.to), about: strs(e.about), topic: str(e.topic), made: str(e.made),
      question: str(e.question), brief: e.brief === true, failed: e.failed === true,
      act: e.who !== "act" ? {} : Object.fromEntries(["state", "detail", "act", "words", "undo", "why", "not", "late"].filter(k => e[k] !== undefined).map(k => [k, e[k]])),
    });
  }
  const topics = file("topics.json"), read = file("read.json"), said = isObj(read) && isObj(read.said) ? read.said : {}, colours = file("colours.json");
  return {
    lines: [...lines.values()].sort((a, b) => a.at - b.at), broken,
    topics: Object.fromEntries(Object.entries(isObj(topics) ? topics : {}).filter(([, n]) => isObj(n)).map(([k, n]) => [k, { goal: str(n.goal), status: str(n.status), next: str(n.next), done: n.done === true, at: time(n.at), statusAt: time(n.statusAt) || time(n.at) }])),
    wishes: objs(file("memory.json")).filter(w => str(w.text).trim()).map(w => ({ at: time(w.at), text: w.text })),
    later: strs(file("later.json")),
    told: { reports: strs(isObj(read) ? read.reports : []), said: Object.fromEntries(Object.entries(said).filter((e): e is [string, string] => typeof e[1] === "string")), briefAt: isObj(read) ? time(read.briefAt) : 0 },
    colours: Object.fromEntries(Object.entries(isObj(colours) ? colours : {}).filter((e): e is [string, number] => typeof e[1] === "number")),
  };
}
