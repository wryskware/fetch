//! One Claude Code process that goes on: messages in on its standard input, what it writes and does out on its standard output. It has the
//! read tools and Fetch's own, and nothing of the user's or a project's settings, instructions, hooks, skills or servers.
import type { Subprocess } from "bun";
import { mkdirSync } from "node:fs";

/** The only tools of Claude Code's own it may ever have: they read files and nothing else. */
const READ = ["Read", "Grep", "Glob"];
/** Named as denied as well, in case a later version adds one to a list. */
const DENIED = ["Bash", "Edit", "Write", "MultiEdit", "NotebookEdit", "WebFetch", "WebSearch", "Agent", "Task", "Skill", "SlashCommand"];
/** With nothing heard for this long, a turn counts as stuck. */
const SILENT_MS = 180_000;

export interface ClaudeOptions {
  /** The session's id, and whether it is there already. */
  session: string;
  resume: boolean;
  /** What a session that is there already had cost by the end of its last turn. */
  spent?: number;
  model: string;
  effort: string;
  system: string;
  /** Where it runs, a folder of Fetch's own, and the folders it may read. */
  cwd: string;
  dirs: string[];
  /** Fetch's tools: their names, where they are served, and the key that says which chat this is. */
  tools: { names: string[]; url: string; key: string };
  env?: Record<string, string | undefined>;
  bin?: string;
  silentMs?: number;
}
/** What a turn is doing: words as they come, or a step. */
export type Doing = { words: string } | { step: "thinking" | "reading" | "acting" };
export interface Turned { text: string; stopped: boolean; /** Tokens the session holds after it. */ size: number; cost: number | null; /** What the whole session has cost by now. */ spent: number; ms: number; cached: number; fresh: number }

/** Without what ties a program to a Corgi pane or to a Claude Code session: with it this one would report itself as an agent. */
export function ownEnv(env: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && !/^(CORGI_|CLAUDE_CODE_(ENTRYPOINT|CHILD_SESSION|SESSION|MESSAGING|EXECPATH|SSE_PORT)|CLAUDECODE$|CLAUDE_PID$|CLAUDE_EFFORT$|AI_AGENT$|FETCH_TOPIC$)/.test(e[0])));
}

export function args(o: ClaudeOptions): string[] {
  const allowed = [...READ, ...o.tools.names.map(n => `mcp__fetch__${n}`)].join(",");
  return ["--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
    "--model", o.model, "--effort", o.effort, o.resume ? "--resume" : "--session-id", o.session, "--system-prompt", o.system,
    "--setting-sources", "", "--strict-mcp-config", "--mcp-config", JSON.stringify({ mcpServers: { fetch: { type: "http", url: o.tools.url, headers: { Authorization: `Bearer ${o.tools.key}` } } } }),
    "--tools", READ.join(","), "--allowedTools", allowed, "--disallowedTools", DENIED.join(","), "--disable-slash-commands", "--restricted", "--permission-mode", "dontAsk",
    ...o.dirs.flatMap(d => ["--add-dir", d])];
}

type Turn = { on: (d: Doing) => void; done: (t: Turned) => void; failed: (e: Error) => void; parts: string[]; part: string; size: number; stopped: boolean };

export class Claude {
  private p: Subprocess<"pipe", "pipe", "pipe">;
  private turn: Turn | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private errors = "";
  /** What the program said last that it cost so far. */
  private spent = 0;
  ended = false;

  constructor(readonly o: ClaudeOptions) {
    this.spent = o.spent ?? 0;
    mkdirSync(o.cwd, { recursive: true, mode: 0o700 });
    const p = this.p = Bun.spawn([o.bin ?? "claude", ...args(o)], { cwd: o.cwd, env: ownEnv(o.env ?? process.env), stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    void this.read().catch(() => p.kill());
    void (async () => { const d = new TextDecoder(); for await (const c of p.stderr) this.errors = (this.errors + d.decode(c, { stream: true })).slice(-2000); })().catch(() => {});
    void this.p.exited.then(async code => {
      this.ended = true;
      // What it wrote last may still be on its way.
      await Bun.sleep(20);
      this.fail(this.lastLine() || `Claude Code ended (${code})`);
    });
  }

  get busy() { return !!this.turn; }

  /** One message and everything it leads to, up to the end of the reply. One at a time. */
  say(text: string, on: (d: Doing) => void = () => {}): Promise<Turned> {
    if (this.turn) throw Error("a turn is under way");
    if (this.ended) throw Error(this.lastLine() || "the session's program has ended");
    return new Promise((done, failed) => {
      this.turn = { on, done, failed, parts: [], part: "", size: 0, stopped: false };
      this.send({ type: "user", message: { role: "user", content: text } });
      this.heard();
    });
  }

  /** Ends the turn under way. What it wrote so far is its reply. */
  stop() {
    if (!this.turn || this.turn.stopped) return;
    this.turn.stopped = true;
    this.send({ type: "control_request", request_id: crypto.randomUUID(), request: { subtype: "interrupt" } });
  }

  /** Lets it finish what it is writing down, then makes sure. The session can be picked up again. */
  async close(): Promise<void> {
    try { void Promise.resolve(this.p.stdin.end()).catch(() => {}); } catch {}
    const t = setTimeout(() => this.p.kill(), 2000), k = setTimeout(() => this.p.kill(9), 5000);
    await this.p.exited;
    clearTimeout(t);
    clearTimeout(k);
  }

  private lastLine() { return this.errors.trim().split("\n").at(-1); }

  private send(v: object) {
    // To a program that has just ended a write fails now or later. What it said at its end tells more, and comes with its end.
    const gone = () => { if (!this.ended) this.p.kill(); };
    try { for (const r of [this.p.stdin.write(JSON.stringify(v) + "\n"), this.p.stdin.flush()] as unknown[]) if (r instanceof Promise) r.catch(gone); }
    catch { gone(); }
  }
  private heard() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = this.turn && setTimeout(() => { this.p.kill(9); this.fail("nothing came back for three minutes"); }, this.o.silentMs ?? SILENT_MS);
  }
  private fail(why: string) {
    const t = this.turn;
    this.turn = null;
    this.heard();
    t?.failed(Error(why));
  }

  private async read() {
    const d = new TextDecoder();
    let rest = "";
    for await (const chunk of this.p.stdout) {
      rest += d.decode(chunk, { stream: true });
      for (let i = rest.indexOf("\n"); i >= 0; i = rest.indexOf("\n")) {
        const line = rest.slice(0, i);
        rest = rest.slice(i + 1);
        try { if (line.trim()) this.line(JSON.parse(line)); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
      }
    }
  }

  private line(v: any) {
    const t = this.turn;
    if (!t || v.parent_tool_use_id) return;
    this.heard();
    const e = v.type === "stream_event" ? v.event : null;
    if (e?.type === "message_start") {
      const u = e.message?.usage ?? {};
      t.size = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    } else if (e?.type === "content_block_start") {
      const b = e.content_block;
      if (b?.type === "text") t.part = "";
      else if (b?.type === "tool_use") t.on({ step: READ.includes(b.name) ? "reading" : "acting" });
      else t.on({ step: "thinking" });
    } else if (e?.type === "content_block_delta" && e.delta?.type === "text_delta") {
      t.part += e.delta.text;
      t.on({ words: [...t.parts, t.part].join("\n\n") });
    } else if (e?.type === "content_block_stop") {
      if (t.part.trim()) t.parts.push(t.part.trim());
      t.part = "";
    } else if (e?.type === "message_delta") {
      t.size += e.usage?.output_tokens ?? 0;
    } else if (v.type === "result") {
      if (t.part.trim()) t.parts.push(t.part.trim());
      const text = t.parts.join("\n\n") || (v.is_error || t.stopped ? "" : String(v.result ?? ""));
      if (v.is_error && !t.stopped) return this.fail(String(v.result || v.errors?.join("; ") || v.subtype || "it failed").slice(0, 400));
      const u = v.usage ?? {}, total = typeof v.total_cost_usd === "number" ? v.total_cost_usd : null;
      // A session that goes on in a new program counts on from what it had cost; a version that begins at nothing again says less than that.
      const cost = total === null ? null : total >= this.spent ? total - this.spent : total;
      this.spent = total ?? this.spent;
      this.turn = null;
      this.heard();
      t.done({ text, stopped: t.stopped, size: t.size, cost, spent: this.spent, ms: v.duration_ms ?? 0, cached: u.cache_read_input_tokens ?? 0, fresh: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) });
    }
  }
}
