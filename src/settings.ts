//! Fetch's settings: `$XDG_CONFIG_HOME/fetch/config.json`, or the file `FETCH_CONFIG` names. The first start writes one to change. It is read again whenever
//! it changes, so an edit counts from the next message on.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";

type Env = Record<string, string | undefined>;
export interface ModelChoice { model: string; effort: string }
/** What an agent can be started on, and what it is for, in the user's words. */
export interface Runner { name: string; agent: "claude" | "codex" | "antigravity"; model: string; effort: string; for: string }

export interface Config {
  /** What the assistant itself runs on: a Claude model. */
  assistant: ModelChoice;
  /** What sorts the messages agents leave in their own sessions. Without it, the assistant's own. */
  reader?: ModelChoice;
  agents: Runner[];
  /** The name of the one an agent starts on when nobody says. */
  default: string;
  /** Folders by a name of the user's. */
  folders: Record<string, string>;
  /** Where web chats leave what they send, "" for nowhere. Its token is in the file `relay-token` beside the settings. */
  relay: string;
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

/** Models and efforts go on a command line. */
const word = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v);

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

export function parseSettings(text: string, home = process.env.HOME || homedir()): Config {
  const v = JSON.parse(text);
  if (!v || typeof v !== "object") throw Error("the file is not a JSON object");
  const claude = (what: "assistant" | "reader"): ModelChoice => {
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
  const folders: Record<string, string> = {};
  for (const [name, path] of Object.entries(v.folders ?? {})) {
    const full = typeof path === "string" ? (path === "~" ? home : path.startsWith("~/") ? join(home, path.slice(2)) : path) : "";
    if (!isAbsolute(full)) throw Error(`the folder "${name}" needs an absolute path`);
    folders[name] = normalize(full).replace(/(.)\/$/, "$1");
  }
  if (v.relay !== undefined && typeof v.relay !== "string") throw Error("relay is the address web chats post to");
  return { assistant: claude("assistant"), ...(v.reader && { reader: claude("reader") }), agents, default: usual, folders, relay: v.relay ?? "" };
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

  /** Changes what the assistant runs on, in the file, and leaves the rest of the file as it is. */
  setAssistant(args: string): ModelChoice {
    const c = modelChoice(args, this.now().assistant);
    if (this.error) throw Error(this.error);
    const file = realpathSync(this.path), old = JSON.parse(readFileSync(file, "utf8")), text = JSON.stringify({ ...old, assistant: { ...old.assistant, ...c } }, null, 2) + "\n";
    parseSettings(text);
    writeFileSync(file + ".tmp", text, { mode: statSync(file).mode & 0o777 });
    renameSync(file + ".tmp", file);
    this.last = null;
    return this.now().assistant;
  }
}
