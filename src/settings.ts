//! Fetch's settings: `$XDG_CONFIG_HOME/fetch/config.json`, or the file `FETCH_CONFIG` names. The first start writes one to change. It is read again whenever
//! it changes, so an edit counts from the next message on.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { homeOf, shortPath } from "./places";

type Env = Record<string, string | undefined>;
export interface ModelChoice { model: string; effort: string }
/** What an agent can be started on, and what it is for, in the user's words. */
export interface Runner { name: string; agent: "claude" | "codex" | "antigravity"; model: string; effort: string; for: string }

export interface Config {
  /** What the assistant itself runs on: a Claude model. */
  assistant: ModelChoice;
  /** What sorts the messages agents leave in their own sessions. Without it, the assistant's own. */
  reader?: ModelChoice;
  /** What says which of the earlier reports on a card still matter; null for nothing. */
  summary: ModelChoice | null;
  agents: Runner[];
  /** The name of the one an agent starts on when nobody says. */
  default: string;
  /** The name of the one that plans with the user, "" for the usual one. It has to be a Claude. */
  planner?: string;
  /** Folders by a name of the user's. */
  folders: Record<string, string>;
  /** Where web chats leave what they send, "" for nowhere. Its token is in the file `relay-token` beside the settings. */
  relay: string;
  /** Where the copies of what agents show are, "" for Fetch's own folder, and for how many days, 0 for good. */
  copies: { folder: string; days: number };
  /** After how many quiet days a topic that reached its goal is archived by itself, 0 for never. */
  archiveDays: number;
  /** The Adobe Fonts project that has the page's own fonts, "" for none. */
  adobeFonts: string;
  /** The https address where the user's other devices reach the page, "" for nowhere. Something on this computer passes on what comes there, such as Tailscale's Serve. */
  address: string;
  /** The copy of Fetch new versions come from, as a git remote or its address, "" for none. */
  updatesFrom: string;
}

export const MODELS = { sonnet: "claude-sonnet-5-6", opus: "claude-opus-5-6", haiku: "claude-haiku-5-5", fable: "claude-fable-5-2" };
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const FIRST = {
  assistant: { model: MODELS.opus, effort: "low" }, reader: { model: MODELS.haiku, effort: "low" },
  agents: [
    { name: "Opus high", agent: "claude", model: MODELS.opus, effort: "high", for: "" },
    { name: "Opus low", agent: "claude", model: MODELS.opus, effort: "low", for: "quick, clear work" },
    { name: "Astra high", agent: "codex", model: "gpt-6.3-astra", effort: "high", for: "" },
  ],
  default: "Opus high", folders: {},
};

/** Reading along on every card has to cost little, and what it misses is missed unseen. */
const SUMMARY = { model: MODELS.sonnet, effort: "low" };

/** Models and efforts go on a command line. */
const word = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v);

/** It becomes part of an address and of the page. */
const project = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{4,16}$/.test(v);
/** The address as a browser shows it, "" for what can't be one. Never without https: whoever has the page's key has the user's agents. */
function httpsAt(v: string): string {
  try { const u = new URL(v); return u.protocol === "https:" && /^([a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(u.hostname) && !u.username ? u.origin : ""; } catch { return ""; }
}

/** It goes to git: no option, and none of the addresses that have git run a program ("ext::"). */
const remote = (v: unknown): v is string => typeof v === "string" && v.length <= 300 && /^(?!-)(?![a-z0-9+.-]*::)[^\s\p{Cc}]+$/iu.test(v);

/** "sonnet high", "sonnet" or "high": what is left out stays as it is. */
export function modelChoice(args: string, now: ModelChoice): ModelChoice {
  const words = args.trim().toLowerCase().split(/\s+/), [name = "", effort = now.effort, ...more] = EFFORTS.includes(words[0]!) ? [now.model, ...words] : words;
  const model = (MODELS as Record<string, string>)[name] ?? name;
  if (!/^claude-[a-z0-9]/.test(model) || !word(model)) throw Error(`"${name}" is not a Claude model: use ${Object.keys(MODELS).join(", ")} or a claude- id`);
  if (more.length || !EFFORTS.includes(effort)) throw Error(`"${[effort, ...more].join(" ")}" is not an effort: use ${EFFORTS.join(", ")}`);
  return { model, effort };
}

export function settingsPath(env: Env = process.env): string {
  return env.FETCH_CONFIG || join(env.XDG_CONFIG_HOME || join(env.HOME || homedir(), ".config"), "fetch", "config.json");
}

const homely = (path: string, home: string) => (path === "~" ? home : path.startsWith("~/") ? join(home, path.slice(2)) : path);
/** Long enough to look something up again, and short enough that films don't pile up. */
const DAYS = 30;
/** Long enough that the user has seen how it ended. */
const ARCHIVE = 3;

export function parseSettings(text: string, home = process.env.HOME || homedir()): Config {
  const v = JSON.parse(text);
  if (!v || typeof v !== "object") throw Error("the file is not a JSON object");
  const claude = (what: "assistant" | "reader" | "summary"): ModelChoice => {
    const a = v[what];
    if (!word(a?.model) || !word(a?.effort)) throw Error(`${what} needs a model and an effort`);
    if (!a.model.startsWith("claude-")) throw Error(`the ${what} runs on Claude, so its model must be a claude- id, not "${a.model}"`);
    return { model: a.model, effort: a.effort };
  };
  if (!Array.isArray(v.agents) || !v.agents.length) throw Error("agents must be a list with at least one entry");
  const agents: Runner[] = [];
  for (const [i, a] of v.agents.entries()) {
    const name = typeof a?.name === "string" ? a.name.trim() : "", at = `agent ${i + 1}${name && ` ("${name}")`}`;
    if (!name || name.length > 40) throw Error(`${at} needs a name of 1 to 40 characters`);
    if (agents.some(b => b.name === name)) throw Error(`two agents are called "${name}"`);
    if (!["claude", "codex", "antigravity"].includes(a.agent)) throw Error(`${at}: agent must be claude, codex or antigravity`);
    if (!word(a.model) || !word(a.effort)) throw Error(`${at} needs a model and an effort`);
    agents.push({ name, agent: a.agent, model: a.model, effort: a.effort, for: typeof a.for === "string" ? a.for : "" });
  }
  const usual = v.default ?? agents[0]!.name;
  if (!agents.some(a => a.name === usual)) throw Error(`default "${usual}" is not one of the agents`);
  const planner = v.planner ?? "";
  if (planner && !agents.some(a => a.name === planner && a.agent === "claude")) throw Error(`planner "${planner}" is not one of the agents that run in Claude Code`);
  const folders: Record<string, string> = {};
  for (const [name, path] of Object.entries(v.folders ?? {})) {
    const full = typeof path === "string" ? homely(path, home) : "";
    if (!isAbsolute(full)) throw Error(`the folder "${name}" needs an absolute path`);
    folders[name] = normalize(full).replace(/(.)\/$/, "$1");
  }
  const copies = v.copies ?? {}, at = typeof copies.folder === "string" ? copies.folder && normalize(homely(copies.folder, home)).replace(/(.)\/$/, "$1") : copies.folder ?? "", days = copies.days ?? DAYS;
  if (typeof at !== "string" || (at && (!isAbsolute(at) || at.split("/").filter(Boolean).length < 2))) throw Error("the folder for copies needs an absolute path, and one of its own");
  if (!Number.isInteger(days) || days < 0 || days > 36_500) throw Error("copies are kept for a whole number of days, or 0 for good");
  const quiet = v.archiveDays ?? ARCHIVE;
  if (!Number.isInteger(quiet) || quiet < 0 || quiet > 365) throw Error("archiveDays is a whole number of days, or 0 for never");
  if (v.relay !== undefined && typeof v.relay !== "string") throw Error("relay is the address web chats post to");
  if (v.adobeFonts !== undefined && v.adobeFonts !== "" && !project(v.adobeFonts)) throw Error("adobeFonts is the id of an Adobe Fonts project, such as abc1def");
  if (v.address !== undefined && v.address !== "" && (typeof v.address !== "string" || httpsAt(v.address) !== v.address)) throw Error("address is where your other devices reach the page, such as https://computer.example.ts.net with nothing behind it");
  if (v.updatesFrom !== undefined && v.updatesFrom !== "" && !remote(v.updatesFrom)) throw Error("updatesFrom is a git remote or its address, such as computer.local:fetch");
  return { assistant: claude("assistant"), ...(v.reader && { reader: claude("reader") }), summary: v.summary === undefined ? SUMMARY : v.summary ? claude("summary") : null, agents, default: usual, ...(planner && { planner }), folders, relay: v.relay ?? "", copies: { folder: at, days }, archiveDays: quiet, adobeFonts: v.adobeFonts ?? "", address: v.address ?? "", updatesFrom: homely(v.updatesFrom ?? "", home) };
}

/** The file as the page shows it, or why it can't be read. */
export type SettingsState = { /** Where it is. */ file: string; /** Names what is in it now. */ mark: string; broken: string } & Partial<{ assistant: ModelChoice; reader: ModelChoice | null; summary: ModelChoice | null; agents: Runner[]; default: string; planner: string; folders: { name: string; path: string }[]; relay: string; copies: { folder: string; days: number }; archiveDays: number; adobeFonts: string; address: string; updatesFrom: string; token: boolean; models: string[]; efforts: string[] }>;
const markOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** What is in the file after one change made on the page. Only what the change names differs, and nothing is checked here that `parseSettings` checks:
 * - assistant, reader: `model` and `effort`; the reader without a model runs on the assistant's.
 * - summary: the same; without a model there is none.
 * - agent: `was` is the name it had, "" for a new one; with `usual` it becomes the usual one.
 * - planner: `name`, the agent that plans with the user, "" for the usual one.
 * - folder: the same with `name` and `path`.
 * - drop-agent, drop-folder: `name`.
 * - copies: `folder`, "" for Fetch's own, or `days`, 0 for good.
 * - archive: `days`, 0 for never.
 * - fonts: `project`, its id or what Adobe gives to paste, "" for none.
 * - address: `address`, with or without the https:// before it, "" for none.
 * - updates: `from`, a git remote or its address, "" for none. */
export function edited(file: any, c: Record<string, unknown>): object {
  const s = (k: string) => (typeof c[k] === "string" ? (c[k] as string).trim() : ""), name = s("name"), was = s("was"), nameOf = (a: any) => String(a?.name ?? "").trim();
  const agents = (Array.isArray(file.agents) ? file.agents : []) as any[], usual = file.default ?? nameOf(agents[0]), folders = Object.entries(file.folders ?? {}), gone = (what: string) => Error(`There is no ${what} called “${was || name}” any more.`);
  switch (c.do) {
    case "assistant": return { ...file, assistant: { ...file.assistant, ...modelChoice(`${s("model")} ${s("effort")}`, file.assistant) } };
    case "reader": {
      if (s("model")) return { ...file, reader: { ...file.reader, ...modelChoice(`${s("model")} ${s("effort")}`, file.reader ?? file.assistant) } };
      const { reader: _, ...rest } = file;
      return rest;
    }
    case "summary": return { ...file, summary: s("model") ? { ...file.summary, ...modelChoice(`${s("model")} ${s("effort")}`, file.summary ?? SUMMARY) } : null };
    case "agent": {
      const now = { name, agent: s("agent"), model: s("model"), effort: s("effort"), for: s("for") };
      if (was && !agents.some(a => nameOf(a) === was)) throw gone("agent");
      return { ...file, agents: was ? agents.map(a => (nameOf(a) === was ? { ...a, ...now } : a)) : [...agents, now], ...(was && file.planner === was && { planner: name }), ...((c.usual === true || (was === usual && file.default !== undefined)) && { default: name }) };
    }
    case "drop-agent":
      if (!agents.some(a => nameOf(a) === name)) throw gone("agent");
      if (name === usual) throw Error(`“${name}” is the usual one. Make another one the usual one first.`);
      if (name === file.planner) throw Error(`Plans are made with “${name}”. Choose another one for them first.`);
      return { ...file, agents: agents.filter(a => nameOf(a) !== name) };
    case "planner": {
      const { planner: _, ...rest } = file;
      return name ? { ...file, planner: name } : rest;
    }
    case "folder":
      if (!name || name.length > 40) throw Error("A folder needs a name of 1 to 40 characters.");
      if (was && !folders.some(([n]) => n === was)) throw gone("folder");
      if (name !== was && folders.some(([n]) => n === name)) throw Error(`Another folder is called “${name}”.`);
      return { ...file, folders: Object.fromEntries(was ? folders.map(f => (f[0] === was ? [name, s("path")] : f)) : [...folders, [name, s("path")]]) };
    case "drop-folder":
      if (!folders.some(([n]) => n === name)) throw gone("folder");
      return { ...file, folders: Object.fromEntries(folders.filter(([n]) => n !== name)) };
  }
  if (c.do === "fonts") {
    if (typeof c.project !== "string") throw Error("Fetch doesn't know that setting.");
    const { adobeFonts: _, ...rest } = file, said = s("project"), id = /(?:^|\/\/|["'\s])use\.typekit\.net\/([a-z0-9]+)\.(?:css|js)/.exec(said)?.[1] ?? said;
    if (id && !project(id)) throw Error("That is no Adobe Fonts project. Paste its id, or the line Adobe gives you for it.");
    return id ? { ...file, adobeFonts: id } : rest;
  }
  if (c.do === "archive") {
    if (typeof c.days !== "number") throw Error("Fetch doesn't know that setting.");
    return { ...file, archiveDays: c.days };
  }
  if (c.do === "copies") {
    if (typeof c.folder !== "string" && typeof c.days !== "number") throw Error("Fetch doesn't know that setting.");
    const { folder, days, ...more } = file.copies ?? {}, at = typeof c.folder === "string" ? s("folder") : folder, n = typeof c.days === "number" ? c.days : days;
    return { ...file, copies: { ...more, ...(at && { folder: at }), ...(n !== undefined && { days: n }) } };
  }
  if (c.do === "address") {
    if (typeof c.address !== "string") throw Error("Fetch doesn't know that setting.");
    const { address: _, ...rest } = file, said = s("address"), at = httpsAt(/^[a-z]+:\/\//i.test(said) ? said : `https://${said}`);
    if (said && !at) throw Error("That is no https address. It looks like https://computer.example.ts.net.");
    return said ? { ...file, address: at } : rest;
  }
  if (c.do === "updates") {
    if (typeof c.from !== "string") throw Error("Fetch doesn't know that setting.");
    const { updatesFrom: _, ...rest } = file, from = s("from");
    if (from && !remote(from)) throw Error("That is no git remote. It looks like computer.local:fetch, or is the name of one.");
    return from ? { ...file, updatesFrom: from } : rest;
  }
  throw Error("Fetch doesn't know that setting.");
}

export class Settings {
  /** Why the file is not the one in use, "" when it is. */
  error = "";
  private last: { stamp: number; config: Config } | null = null;

  constructor(readonly path = settingsPath()) {
    if (!existsSync(path)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(FIRST, null, 2) + "\n", { flag: "wx" });
    }
    this.now();
  }

  /** The settings as they are. While the file is broken the last good ones hold; at the start there are none, and it throws. */
  now(): Config {
    try {
      const stamp = statSync(this.path).mtimeMs;
      if (this.last?.stamp !== stamp) this.last = { stamp, config: parseSettings(readFileSync(this.path, "utf8")) };
      this.error = "";
    } catch (e) {
      const why = `${this.path}: ${(e as Error).message}`;
      if (!this.last) throw Error(why);
      this.error = `Using the last good settings. ${why}`;
    }
    return this.last.config;
  }

  /** The key to the relay, null without one. */
  relayToken(): string | null {
    try { return readFileSync(join(dirname(this.path), "relay-token"), "utf8").trim() || null; } catch { return null; }
  }

  /** What the page shows of the file as it is now, with the paths as they are written there. */
  state(): SettingsState {
    const file = shortPath(this.path, homeOf(process.env));
    try {
      const text = readFileSync(this.path, "utf8"), c = parseSettings(text), folders = Object.entries(JSON.parse(text).folders ?? {}) as [string, string][];
      return { file, mark: markOf(text), broken: "", assistant: c.assistant, reader: c.reader ?? null, summary: c.summary, agents: c.agents, default: c.default, planner: c.planner ?? "", folders: folders.map(([name, path]) => ({ name, path })), relay: c.relay, copies: { folder: JSON.parse(text).copies?.folder ?? "", days: c.copies.days }, archiveDays: c.archiveDays, adobeFonts: c.adobeFonts, address: c.address, updatesFrom: JSON.parse(text).updatesFrom ?? "", token: !!this.relayToken(), models: Object.values(MODELS), efforts: EFFORTS };
    } catch (e) { return { file, mark: "", broken: (e as Error).message }; }
  }

  /** One change made on the page, to the file as the page knew it: `mark` names that. */
  change(mark: string, c: Record<string, unknown>): void {
    if (this.state().broken) throw Error("The settings file can't be read, so nothing was saved.");
    this.write((old, text) => {
      if (markOf(text) !== mark) throw Error("The settings were changed somewhere else meanwhile, so nothing was saved. This is how they are now.");
      return edited(old, c);
    });
  }

  /** Changes the file and leaves what this program doesn't know in it as it is. What could not be read again is not written. */
  private write(change: (old: any, text: string) => object) {
    const file = realpathSync(this.path), was = readFileSync(file, "utf8"), text = JSON.stringify(change(JSON.parse(was), was), null, 2) + "\n";
    parseSettings(text);
    writeFileSync(file + ".tmp", text, { mode: 0o600 });
    chmodSync(file + ".tmp", statSync(file).mode & 0o777);
    renameSync(file + ".tmp", file);
    this.last = null;
    this.now();
  }

  /** Changes what the assistant runs on. */
  setAssistant(args: string): ModelChoice {
    const c = modelChoice(args, this.now().assistant);
    if (this.error) throw Error(this.error);
    this.write(old => ({ ...old, assistant: { ...old.assistant, ...c } }));
    return this.now().assistant;
  }
}
