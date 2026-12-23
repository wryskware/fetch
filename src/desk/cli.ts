//! `fetch ask`, `fetch report` and the rest: the agents' tools as commands, for a shell, for the mod and for Codex. They work whether or not Fetch is running.
import { createInterface } from "node:readline";
import { TOOLS, type ToolName } from "../../mod/hooks/tools";
import type { Env } from "../agents/corgi";
import { databaseIn, stateDir } from "../home";
import { answerRpc } from "../rpc";
import { Store } from "../store/store";
import { Desk, type Out } from "./desk";
import { whoCalls } from "./who";

/** Each command, the tool it is, and what its bare words are. */
const COMMANDS: Record<string, { tool: ToolName; bare: string[] }> = {
  ask: { tool: "ask_user", bare: [] }, report: { tool: "report_to_user", bare: ["text"] }, reply: { tool: "reply_on_card", bare: ["id", "text"] }, withdraw: { tool: "withdraw_card", bare: ["id"] },
  cards: { tool: "cards", bare: ["id"] }, mine: { tool: "cards", bare: [] }, show: { tool: "cards", bare: ["id"] }, topic: { tool: "topic", bare: ["id"] }, note: { tool: "note", bare: ["text"] }, task: { tool: "task", bare: ["title"] },
};
/** What only the mod and Codex use. */
const OWN = ["tool", "here", "arrived", "unanswered", "checklist", "job", "mcp"];
export const isAgentCommand = (c: string | undefined): c is string => !!c && (c in COMMANDS || OWN.includes(c));

export interface Io { env: Env; cwd: string; stdin(): Promise<string>; out(s: string): void; err(s: string): void }
/** Lists are given one by one: `--option "A: …" --option "B: …"`. */
const ONE: Record<string, string> = { option: "options", picture: "pictures", file: "files", step: "steps" };

const propertiesOf = (tool: ToolName) => TOOLS.find(t => t.name === tool)!.inputSchema.properties as unknown as Record<string, { type: string; description?: string; enum?: string[] }>;

/** The words after a command as its tool's input. */
export function inputOf(command: string, args: string[], stdin: string): { input: Record<string, unknown> } | { why: string } {
  const { tool, bare } = COMMANDS[command]!, props = propertiesOf(tool), input: Record<string, unknown> = {}, words: string[] = [];
  for (let n = 0; n < args.length; n++) {
    const a = args[n]!, m = /^--([a-z][a-z-]*)(?:=(.*))?$/s.exec(a);
    if (a === "--stdin" || a === "-") { words.push(stdin); continue; }
    if (!m) { words.push(a); continue; }
    const name = m[1]!.replaceAll("-", "_"), key = ONE[name] ?? name, p = props[key];
    if (!p) return { why: `there is no --${m[1]}; see fetch ${command} --help` };
    if (p.type === "boolean") { input[key] = m[2] !== "false"; continue; }
    const value = m[2] ?? args[++n];
    if (value === undefined) return { why: `--${m[1]} needs a value` };
    if (p.type === "array") (input[key] ??= [] as string[]) && (input[key] as string[]).push(value); else input[key] = value;
  }
  if (words.length > bare.length) return { why: bare.length ? `too many words: put the text in quotes (fetch ${command} ${bare.map(b => b.toUpperCase()).join(" ")})` : `"${words[0]}" is not a flag; see fetch ${command} --help` };
  words.forEach((w, n) => { input[bare[n]!] = w; });
  return { input };
}

export function usage(command: string): string {
  const { tool, bare } = COMMANDS[command]!, t = TOOLS.find(t => t.name === tool)!, one = Object.fromEntries(Object.entries(ONE).map(([a, b]) => [b, a]));
  const flags = Object.entries(propertiesOf(tool)).filter(([k]) => !bare.includes(k)).map(([k, p]) => `  --${(p.type === "array" ? one[k] ?? k : k).replaceAll("_", "-")}${p.type === "boolean" ? "" : p.enum ? ` ${p.enum.join("|")}` : " …"}${p.type === "array" ? "   (again for each)" : ""}`);
  return `fetch ${command}${bare.map(b => ` ${b.toUpperCase()}`).join("")}\n${flags.join("\n")}${flags.length ? "\n" : ""}${bare.includes("text") ? "  --stdin   takes the text from standard input\n" : ""}\n${t.description}\n`;
}

export async function agentCommand(command: string, args: string[], io: Io): Promise<number> {
  if (command in COMMANDS && args.some(a => a === "--help" || a === "-h")) { io.out(usage(command)); return 0; }
  const dir = stateDir(io.env), store = new Store(databaseIn(dir)), desk = new Desk(store, dir);
  const say = (r: Out) => { if (r.ok) { if (r.text) io.out(r.text + "\n"); return 0; } io.err(`${r.why}\n`); return 1; };
  const nobody: Out = { ok: false, why: "Fetch can't tell which session this is, so it can't file this. Run it from an agent's session" };
  try {
    if (command === "mcp") { await serveCodex(store, desk, io); return 0; }
    // These two come from the mod at its own time and must never make an agent of a session nobody follows.
    if (command === "here" || command === "arrived" || command === "unanswered") {
      const id = `claude:${io.env.CLAUDE_CODE_SESSION_ID ?? ""}`, known = store.agent(id);
      if (!known) return 0;
      const me = store.seen({ provider: known.provider, session: known.session, tools: "fetch" });
      if (command === "arrived") desk.arrived(me, args);
      if (command === "unanswered") io.out(desk.unanswered(me, args).join("\n"));
      return 0;
    }
    if (command === "tool" && !TOOLS.some(t => t.name === args[0])) return say({ ok: false, why: `there is no tool ${args[0]}` });
    const parsed = command === "tool" || command === "checklist" || command === "job" ? null : inputOf(command, args, args.some(a => a === "--stdin" || a === "-") ? (await io.stdin()).trimEnd() : "");
    if (parsed && "why" in parsed) return say({ ok: false, why: parsed.why });
    const me = await whoCalls(store, io.env, io.cwd);
    if (!me) return say(nobody);
    if (command === "job") { store.keep("labd:jobs", Object.fromEntries([...Object.entries(store.kept<Record<string, string>>("labd:jobs", {})), ...args.map(a => [a, me.id])].slice(-500))); return 0; }
    if (command === "checklist") { const { steps, now } = JSON.parse(await io.stdin()); return say(desk.checklist(me, steps, now)); }
    if (command === "tool") return say(desk.run(args[0]!, JSON.parse((await io.stdin()) || "{}"), me));
    return say(desk.run(COMMANDS[command]!.tool, parsed!.input, me));
  } catch (e) { return say({ ok: false, why: `that failed: ${(e as Error).message}` }); }
  finally { store.close(); }
}

/** The same tools for Codex, over standard input. Codex says with each call which conversation it is from. */
async function serveCodex(store: Store, desk: Desk, io: Io) {
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    let m: unknown;
    try { m = JSON.parse(line); } catch { io.out(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n"); continue; }
    const said = await answerRpc(m, TOOLS, async (name, input, meta) => {
      const x = meta as { threadId?: unknown; "x-codex-turn-metadata"?: { thread_id?: unknown } } | undefined, thread = x?.threadId ?? x?.["x-codex-turn-metadata"]?.thread_id;
      const me = await whoCalls(store, typeof thread === "string" && thread ? { CORGI_PANE: io.env.CORGI_PANE, CORGI_BIN: io.env.CORGI_BIN, PATH: io.env.PATH, HOME: io.env.HOME, FETCH_TOPIC: io.env.FETCH_TOPIC, CODEX_THREAD_ID: thread } : io.env, io.cwd);
      if (!me) return { text: "Fetch can't tell which session this is, so it can't file this.", failed: true };
      const r = desk.run(name, input, me);
      return { text: r.ok ? r.text : r.why, failed: !r.ok };
    });
    if (said) io.out(JSON.stringify(said) + "\n");
  }
}

export const shell = (): Io => ({ env: process.env, cwd: process.cwd(), stdin: () => Bun.stdin.text(), out: s => void process.stdout.write(s), err: s => void process.stderr.write(s) });
