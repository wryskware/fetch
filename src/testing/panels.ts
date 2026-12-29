//! What becomes of everything the page has in the native panels: panels of a desktop, in a program of their own, that show the same Fetch. They take
//! the page's stream and calls, and nothing in them fails when the page gets something new: they just don't have it. So all of it has a word here:
//!
//! - `has`: the panels have it.
//! - `not(why)`: it isn't for them. They have the daily things in full: cards, chats, planning, talking to an agent and archiving a topic. Settings,
//!   project folders, “Clean up”, renaming and the drawn threads stay in the browser, and so does what nobody would miss there.
//! - `lacks(what)`: it is for them, and they don't have it yet.
//!
//! What the page is sent is held against its types, so there `bun run check` names what has no word; `src/panels.test.ts` looks after the rest. Whoever
//! makes the change gives the word. Only who looked it up in the panels writes `has`: `bun run panels FOLDER` holds these against the panels' own code.
//! What the panels lack is told to the user too, with the work as a topic they can start. `bun run panels` lists it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Fetch } from "../fetch";
import type { Page } from "../page";

export type Word = "has" | `not: ${string}` | `lacks: ${string}`;
const has = "has";
const not = <W extends string>(why: W) => `not: ${why}` as const;
const lacks = <W extends string>(what: W) => `lacks: ${what}` as const;

// ---- a word for each field ----

type Keys<T> = T extends unknown ? keyof T : never;
type At<T, K> = T extends unknown ? (K extends keyof T ? T[K] : never) : never;
/** What of a value has no word yet, or has one though it is gone, by where it stands. Each of its fields needs one, whichever of its forms has it, and each
 * word it can be. One word is enough for all of it when the panels don't have it; what they have is told field by field, or a new one would go unseen. */
type Unsaid<T, W, P extends string> = Open<Exclude<T, null | undefined>, W, P>;
type Open<T, W, P extends string> = [T] extends [readonly (infer I)[]] ? Unsaid<I, W, P>
  : [T] extends [string] ? (string extends T ? One<W, P> : Each<{ [K in Exclude<T, "">]: null }, W, P>)
  : [T] extends [object] ? ([Keys<T>] extends [never] ? One<W, P> : string extends Keys<T> ? Unsaid<At<T, string>, W, P> : Each<{ [K in Keys<T>]: At<T, K> }, W, P>)
  : One<W, P>;
type One<W, P extends string> = W extends Word ? never : `${P} is one thing and needs one word`;
type Each<T, W, P extends string> = W extends "has" ? `${P} needs a word for each thing in it` : W extends Word ? never
  : { [K in keyof T & string]: K extends keyof W ? Unsaid<T[K], W[K], `${P}.${K}`> : `${P}.${K} has no word yet` }[keyof T & string] | { [K in Exclude<keyof W, keyof T> & string]: `${P}.${K} is gone, and still has a word` }[Exclude<keyof W, keyof T> & string];

const INLINE = lacks("a question of whom one talks to stands in the talk with its choices, and is no card there");
const LIST = not("the list of topics has an order of its own, by what waits and what moved"), ROWS = not("the page's rows of tasks and agents; the panels say in one line how a topic stands, and the rest under “About”"), DRAWN = not("for the drawn threads");
const CALLS = not("for the notifications of the page and of a phone");

const PICTURES = { id: has, name: not("nobody needs it to look at a picture"), size: not("nobody needs it to look at a picture"), gone: has, why: { expired: has, away: has } } as const;
const FILES = { id: has, name: has, kind: { picture: has, video: has, audio: has, page: has, other: has }, size: has, gone: has, why: { expired: has, away: has } } as const;
const ALIKE = not("“waits for” and what for says enough");
const OPTIONS = { label: has, line: has } as const;

/** A line of a chat, as it comes in the main one, among the newest and with a chat that is opened. */
const LINE = {
  id: has, at: has, in: has, direct: has, who: { you: has, fetch: has, agent: has, act: has, settled: has, report: has }, text: has, topic: has, pictures: PICTURES, files: FILES, plays: FILES, links: has, gone: has,
  kind: has, name: has, by: has, provider: not("the name says enough"), offer: { title: has }, taken: has, about: has, to: has, brief: has, failed: has, plan: has, urgent: not("its card says so"),
  do: DRAWN, made: DRAWN, late: DRAWN, state: { doing: has, done: has, failed: has, asking: has, agreed: not("such an act is no line of a chat"), declined: has, stopped: has, undone: has }, line: has, detail: has, why: has, asks: has, stop: has, back: has, bring: has, how: not("the answer says so"), question: has, answer: has, rests: has, card: has,
} as const;

export const SENT = {
  kept: {
    projects: { id: has, name: has, first: LIST, star: LIST }, order: LIST,
    topics: { id: has, star: LIST, project: has, title: has, goal: has, now: has, next: has, from: has, done: has, agent: has, changed: has, colour: has, kind: { plan: has }, piece: { plan: has, n: has } },
    plans: { lines: { id: has, list: { decided: has, open: has, piece: has, parked: has }, n: has, text: has, why: has, asking: has, yours: not("the page doesn't show it either"), was: has, gone: has, changed: has, done: has, brief: has, goes: has, behind: has, runner: has, go: has, topic: has, may: has } },
    tasks: { id: not("nothing is done with a task there"), topic: has, project: ROWS, agent: ROWS, title: has, source: ROWS, steps: { text: has, done: has }, now: has, moved: has, count: { done: has, total: has, unit: has }, time: { spent: has, expected: has, at: has }, waits: { on: { you: has, agent: ALIKE, job: ALIKE, time: ALIKE }, why: has, since: ROWS }, ended: has, how: { done: has, dropped: has, failed: has } },
    queue: {
      id: has, rev: has, at: INLINE, read: CALLS, topic: has, kind: { look: has, direction: not("it is drawn like any other question"), approval: has, chore: has }, question: has, options: OPTIONS, done: not("“Done” stands there like any answer"), pick: { label: has, why: has }, blocks: has, urgent: has, ships: has, own: has, message: has,
      files: FILES, plays: FILES, links: has, pictures: PICTURES, later: has, back: CALLS, plan: has, parked: { id: has, text: has, why: has }, note: has, undone: has, said: { from: has, text: has },
    },
    reports: {
      id: has, topic: has, plan: has, agent: has, at: has, part: has, text: has, options: OPTIONS, files: FILES, plays: FILES, links: has, pictures: PICTURES, urgent: has,
      sum: { on: has, reading: has, points: { kind: { do: has, open: has, changed: has, also: has }, text: has, from: has }, unread: has }, later: has, back: CALLS, said: { id: has, from: has, text: has },
    },
    holds: { id: has, in: has, topic: has, why: has, detail: has },
    main: { floor: has, entries: LINE, day: DRAWN },
    recent: { ...LINE, topics: has },
  },
  live: {
    trouble: has,
    agents: { id: has, topic: has, name: has, part: ROWS, provider: not("the name says enough"), state: { working: has, needs: has, idle: has, asleep: has }, line: has, mark: not("the page doesn't show it either"), since: ROWS, by: { words: has, at: has }, restarts: has, waits: { what: has, until: has, due: has } },
    pieces: { state: { draft: has, waits: has, starts: has, going: has, asks: has, rests: has, checks: has, done: has, failed: has, stopped: has, closed: has }, says: has },
    standing: { going: has, waiting: has, stopped: has, done: has, failed: has, dropped: has },
  },
  doing: { what: has, words: has },
  talk: { since: has, agent: has, name: has, provider: has, live: has, plan: has, starts: has, writes: { id: has, at: has, text: has }, late: has },
} as const;
type Kept = ReturnType<Page["kept"]>;
type Newest = Kept["recent"][number];
type Listed = ReturnType<Page["lines"]>["entries"][number];
/** The lines go by their own function: in a list TypeScript leaves out a form that another one covers, and with it what only that has. */
type Line = Exclude<ReturnType<Page["line"]>, null> | { id: string; gone: true };
type Sent = {
  kept: Omit<Kept, "main" | "recent"> & { main: Omit<Kept["main"], "entries"> & { entries: Line & { [K in Exclude<Keys<Listed>, Keys<Line>>]: At<Listed, K> } }; recent: Line & { [K in Exclude<Keys<Newest>, Keys<Line>>]: At<Newest, K> } };
  live: ReturnType<Page["live"]>; doing: ReturnType<Fetch["underWay"]>; talk: ReturnType<Fetch["talk"]["view"]>;
};
/** An error here names what the page is sent and nobody has given a word in `SENT`. `bunx tsc --noEmit --noErrorTruncation` names all of it. */
type Everything = [Unsaid<Sent, typeof SENT, "SENT">] extends [never] ? "has a word" : Unsaid<Sent, typeof SENT, "SENT">;
export const everything: Everything = "has a word";

// ---- what has no types the page and the panels share ----

const SETTINGS = not("for Settings"), VERSIONS = not("for new versions of the page");
/** What else comes over the stream, `own` field by field. */
export const REST: Record<string, Word | Record<string, Word>> = {
  own: { mode: not("only the demo is another"), update: VERSIONS, assistant: SETTINGS, models: SETTINGS, efforts: SETTINGS, notice: has, changes: VERSIONS, push: CALLS },
  update: VERSIONS, stream: has,
};
/** What a chat that is opened comes with. */
export const CHAT: Record<string, Word | Record<string, Word>> = {
  id: has, floor: has, entries: has,
  said: { text: has, at: has, by: not("the name says enough"), name: has, provider: not("the name says enough"), links: has, plays: has },
};

const FOLDERS = not("project folders stay in the browser"), AWAY = not("cleaning up stays in the browser");
/** The page's calls, each with a word for all of it or for each thing it can be told. */
export const CALLED: Record<string, Word | Record<string, Word>> = {
  "GET /enter": has, "GET /picture/": has, "GET /file/": has, "GET /chat": { id: has, before: has }, "GET /events": has, "GET /day": DRAWN, "GET /tidy": AWAY,
  "GET /folders": FOLDERS, "GET /changes": VERSIONS, "GET /settings": SETTINGS,
  "/paste": has,
  "/say": { text: has, table: has, topic: has, direct: has, pictures: has },
  "/plan": { card: has, said: has, topic: has, project: has, ids: has }, "/idea": { id: has, do: has }, "/line": { id: has, topic: has, goal: has, text: has, why: has, done: has, gone: has },
  "/handoff": { id: has, ids: has, topic: has, how: has }, "/talk": { topic: has, on: has },
  "/pick": { id: has, label: has, note: has, topic: has, rev: has, pictures: has }, "/read": { ids: has }, "/reply": { id: has, ids: has, text: has, topic: has, pictures: has },
  "/close": { id: has, topic: not("it closes from its card, whatever chat is open") }, "/earlier": { cards: has }, "/later": { ids: has, until: has }, "/back": { id: has, ids: has }, "/confirm": { id: has, yes: has }, "/stop": { id: has }, "/hush": { topic: has }, "/go": { agent: has },
  "/bring": { line: has, topics: has }, "/looked": { stream: has, seen: has, chat: has, front: has, still: has }, "/show": { topic: has },
  "/anew": { agent: has, how: has },
  "/sit": has,
  "/went": not("only a page is sent somewhere"), "/alerts": CALLS, "/push": CALLS, "/model": SETTINGS, "/settings": SETTINGS, "/code": SETTINGS, "/signout": SETTINGS, "/changes": VERSIONS, "/restart": VERSIONS,
  "/folders": FOLDERS, "/rename": not("renaming stays in the browser"), "/star": LIST, "/arrange": LIST, "/clear": AWAY, "/archive": { topic: has },
};

/** Rules of the page that the panels have in words of their own: the file, one function of it or "" for all of it, how it was when it was last looked at
 * (`markOf`), and whether the panels go by it as it is now. */
export const RULES: { file: string; name: string; mark: string; word: Word }[] = [
  { file: "commands.js", name: "", mark: "2df2f1f7d7", word: has },
  { file: "fold.js", name: "alone", mark: "75ec956ae8", word: has },
  { file: "fold.js", name: "fold", mark: "5f76695aca", word: has },
  { file: "fold.js", name: "sumOf", mark: "c4209f999a", word: has },
  { file: "fold.js", name: "idsOf", mark: "3bec2bd061", word: has },
  { file: "fold.js", name: "underWords", mark: "ca0fada305", word: has },
  { file: "markdown.js", name: "", mark: "7a1db43b45", word: has },
  { file: "menu.js", name: "choices", mark: "82f0f8bb5c", word: has },
  { file: "side.js", name: "over", mark: "57354fb603", word: has },
  { file: "side.js", name: "taskLine", mark: "dc9dfe5369", word: has },
  { file: "side.js", name: "doing", mark: "c34e55337c", word: has },
  { file: "side.js", name: "waitsFor", mark: "c1a764782f", word: has },
  { file: "side.js", name: "progress", mark: "cd8a492652", word: has },
  { file: "snooze.js", name: "HOUR", mark: "b2903b7f88", word: has },
  { file: "snooze.js", name: "day", mark: "1e61df9e40", word: has },
  { file: "snooze.js", name: "morning", mark: "a7749565b8", word: has },
  { file: "snooze.js", name: "times", mark: "1174280ed7", word: has },
  { file: "stack.js", name: "", mark: "4f5fa3e13e", word: INLINE },
  { file: "thread.js", name: "columnOf", mark: "2edac5536c", word: has },
  { file: "thread.js", name: "unticked", mark: "2877fd95a3", word: has },
  { file: "thread.js", name: "tick", mark: "5c093ef2ec", word: has },
];

/** What went out since, by its title in `CHANGES.md`: what a user will notice may be drawn anew and send nothing new. Every line above `KNOWN` there has
 * a word here. That one and those below it, `lines` in all, were gone through when the panels caught up: a new line stands above them. */
export const KNOWN = { title: "More ways into planning", lines: 47 };
export const NEWS: Record<string, Word> = {
  "No more “Settled” piling up on an iPhone": not("it is about the phone"),
  "Reports say how it works": not("it is in what agents are told; the report comes to the panels as any other"),
  "Questions stand in the talk": INLINE,
  "You talk to it, so it looks like it": lacks("the words of whom one talks to stand as plain text, without a line, a dot or a name"),
  "The same version on two computers": not("it is set in Settings; what is wrong with it comes as the notice, which they have"),
  "“Done” on a follow-up": has,
  "Pictures and clips in a planner's messages": has,
  "A planner's question is settled once": has,
  "One yes per planning thread": has,
  "Unread reports in the sidebar": has,
  "Settled here, gone from the phone": CALLS,
  "Programs can report too": has,
  "A lower header on the phone": not("it is about the page on a phone"),
};

// ---- looking ----

/** Comments and spaces don't count. */
const bare = (code: string) => code.split("\n").filter(l => !/^\s*(\/\/|\/?\*)/.test(l)).map(l => l.replace(/\s\/\/ .*$/, "")).join(" ").replace(/\s+/g, "");
/** A function that stands by itself in a file of the page, "" when it isn't there. */
export const codeOf = (code: string, name: string) => (name ? new RegExp(`^(?:export )?(?:(?:async )?function ${name}\\((?:[^\\n]*\\}|.*?^\\})|const ${name} =(?:[^\\n]*;|.*?^\\S*;))$`, "ms").exec(code)?.[0] ?? "" : code);
export const markOf = (code: string) => new Bun.CryptoHasher("sha256").update(bare(code)).digest("hex").slice(0, 10);

/** The calls the server takes, and what it reads of each. */
export function callsIn(server: string): Record<string, string[]> {
  const all: Record<string, string[]> = {}, code = server.replace(/(^|\s)\/\/ .*$/gm, "");
  const reads = (c: string) => [...new Set([...c.matchAll(/\bs\(\s*"(\w+)"|\bb[?!]*\.(\w+)|\btext\(\s*"(\w+)"|\bb(?:\?\.|!)?\["(\w+)"\]/g)].map(m => m[1] ?? m[2] ?? m[3] ?? m[4]!)
    .concat([...c.matchAll(/\{([^{}]*)\} = b\b/g)].flatMap(m => m[1]!.split(",").map(x => x.trim().split(/[:\s=]/)[0]!).filter(Boolean)), /\bids\(\)/.test(c) ? ["ids"] : []))];
  const [asked = "", told = ""] = code.split(/^\s*if \(req\.method !== "POST"/m), [before = "", cases = ""] = told.split(/^\s*switch \(url\.pathname\)/m);
  let get = "";
  for (const m of asked.matchAll(/"(\/[a-z][\w/-]*)"|searchParams\.(?:get|has)\("(\w+)"\)/g)) if (m[1]) { get = `GET ${m[1]}`; if (m[1] !== "/assistant") all[get] ??= []; } else if (get === "GET /chat") all[get]!.push(m[2]!);
  for (const part of before.split(/(?=if \([^\n]*"\/[a-z])/)) for (const m of part.matchAll(/"(\/[a-z][\w/-]*)"/g)) all[m[1]!] = part.startsWith("if (") ? reads(part.split("\n")[0]!) : [];
  let open: string[] = [];
  for (const c of cases.split(/^(?=\s*case "\/|\s*default:)/m)) {
    const head = /^(?:\s*case "\/[\w/-]+":)+/.exec(c)?.[0] ?? "", names = [...head.matchAll(/"([^"]+)"/g)].map(m => m[1]!);
    open.push(...names);
    if (c.slice(head.length).trim()) { for (const n of open) all[n] = reads(c); open = []; }
  }
  return all;
}

/** What has no word though the page has it, and what has one though it is gone. `there`: the names, and what is under each. */
export function unsaidOf(there: Record<string, string[]>, said: Record<string, Word | Record<string, Word>>): string[] {
  const where = "in src/testing/panels.ts";
  return [
    ...Object.entries(there).flatMap(([k, under]) => { const w = said[k]; return !w ? [`${k} has no word yet: say ${where} what becomes of it in the native panels`] : typeof w === "string" ? (w === "has" && under.length ? [`${k} needs a word for each of ${under.join(", ")} ${where}`] : [])
      : [...under.filter(u => !w[u]).map(u => `${k} with “${u}” has no word yet: say ${where} what becomes of it in the native panels`), ...Object.keys(w).filter(u => !under.includes(u)).map(u => `${k} with “${u}” is gone, and still has a word ${where}`)]; }),
    ...Object.keys(said).filter(k => !there[k]).map(k => `${k} is gone, and still has a word ${where}`),
  ];
}

/** Every word with where it stands: "kept.queue.note". */
export function words(): { at: string; word: Word }[] {
  const flat = (x: unknown, at: string): { at: string; word: Word }[] => (typeof x === "string" ? [{ at, word: x as Word }] : Object.entries(x as object).flatMap(([k, v]) => flat(v, at ? `${at}.${k}` : k)));
  return [...flat(SENT, ""), ...flat(REST, ""), ...flat(CHAT, "chat"), ...Object.entries(CALLED).flatMap(([call, w]) => flat(w, call)), ...RULES.map(r => ({ at: `web/${r.file}${r.name && ` ${r.name}`}`, word: r.word })), ...Object.entries(NEWS).map(([title, word]) => ({ at: `“${title}”`, word }))];
}
/** What the panels lack, each once, with where it stands. */
export function lacking(): { what: string; at: string[] }[] {
  return [...Map.groupBy(words().filter(w => w.word.startsWith("lacks: ")), w => w.word.slice(7))].map(([what, l]) => ({ what, at: l.map(w => w.at) }));
}
/** What the panels' own code says otherwise. What they only ask for (GET) may go through another program of theirs, and isn't looked at. Their code is looked through for names only: that one is there proves little, that it isn't proves the word wrong. */
export function against(panels: string): string[] {
  const has = words().filter(w => w.word === "has" && !w.at.startsWith("web/") && !w.at.startsWith("“") && !w.at.startsWith("GET ")), named = (n: string) => new RegExp(`(?<![\\w$])${n}(?![\\w$])`).test(panels), calls = (c: string) => new RegExp(`["'\`]${c}(?![\\w/-])`).test(panels);
  return [
    ...has.filter(w => !named(w.at.split(/[. ]/).at(-1)!.replace("/", ""))).map(w => `${w.at}: “has”, but the panels never name it`),
    ...Object.entries(CALLED).filter(([c]) => c.startsWith("/")).flatMap(([c, w]) => { const told = typeof w === "string" ? w : has.some(h => h.at.startsWith(`${c}.`)) ? "has" : ""; return told === "has" && !calls(c) ? [`${c}: “has”, but the panels never call it`] : told !== "has" && calls(c) ? [`${c}: “${told}”, but the panels call it`] : []; }),
  ];
}

if (import.meta.main) {
  const all = lacking(), folder = process.argv[2];
  console.log(all.length ? `The native panels lack:\n${all.map(l => `- ${l.what}\n    ${l.at.slice(0, 4).join(", ")}${l.at.length > 4 ? ` and ${l.at.length - 4} more` : ""}`).join("\n")}` : "The native panels lack nothing that is noted.");
  if (folder) {
    const files = existsSync(resolve(folder)) ? readdirSync(resolve(folder), { recursive: true, encoding: "utf8" }).filter(f => /\.(qml|m?js)$/.test(f)) : [];
    if (!files.length) { console.error(`\nThere is no code of panels in ${folder}.`); process.exit(2); }
    const wrong = against(files.map(f => readFileSync(join(resolve(folder), f), "utf8")).join("\n"));
    console.log(wrong.length ? `\nTheir code says otherwise:\n${wrong.map(w => `- ${w}`).join("\n")}` : `\nNothing in their code (${files.length} files) says otherwise.`);
    if (wrong.length) process.exit(1);
  }
}
