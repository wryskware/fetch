//! Opening tabs: a new agent with its first message, and a session that is picked up again.
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { homeOf, workspaceFor } from "../places";
import type { Agent, Id, Part } from "../store/types";
import { corgiBin, listing, seats, troubleOf, type Clock, type Corgi, type Env, type Listing, type Trouble } from "./corgi";
import type { Transcripts } from "./transcript";

/** What waits in a file for the new tab. `db` is the store it reports to: the tab gets its environment from Corgi, not from Fetch. */
export interface Launch { db: string; topic: Id; part?: Part; provider: string; args: string[]; prompt: string; /** Where it starts, and the line in the chat that tells of it. */ folder: string; line?: Id }
export interface Runner { agent: string; model: string; effort: string }
export type Opened = { ok: true } | ({ ok: false } & Trouble);

/** Linux takes no single argument of 128 KB or more. */
const LONGEST = 120_000;
/** How long a tab has to fetch its file. A shell with a slow profile takes seconds. */
const COMES_UP = 15_000;

/** The flags that put an agent on a model and an effort. */
export function modelArgs({ agent, model, effort }: Runner): string[] {
  if (!model) return [];
  if (agent === "codex") return ["--model", model, ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : [])];
  // Antigravity's effort is part of the model's name.
  return ["--model", model, ...(effort && agent === "claude" ? ["--effort", effort] : [])];
}
/** How each one takes a first message. One that begins with a dash would be read as a flag. */
export function promptArgs(provider: string, prompt: string): string[] {
  return provider === "antigravity" ? [`--prompt-interactive=${prompt}`] : prompt.startsWith("-") ? ["--", prompt] : [prompt];
}
const RESUME: Record<string, (session: string) => string[]> = {
  claude: s => ["--resume", s], codex: s => ["resume", s], antigravity: s => ["--conversation", s], opencode2: s => ["--session", s],
};

const lasting = (why: string) => ({ ok: false, kind: "lasting", why }) as const;
const isFolder = (path: string) => { try { return statSync(path).isDirectory(); } catch { return false; } };
/** A word for the shell a tab runs its command in, which may be any. Null for one that some shell would still read something into. */
const quoted = (w: string) => (/^[\w./@:+=,~"[\] -]+$/.test(w) ? `'${w}'` : null);

export interface OpenerOptions { corgi: Corgi; clock: Clock; env: Env; state: string; fetchBin: string; transcripts: Transcripts }

export class Opener {
  constructor(private readonly o: OpenerOptions) {}

  private async tab(list: Listing, folder: string, words: string[], workspace?: number): Promise<Opened> {
    const open = list.workspaces.filter(w => !w.archived), command = words.map(quoted);
    if (command.includes(null)) return lasting(`it can't be put in a command: ${words.join(" ")}`);
    const here = [...seats(list, () => false).values()];
    const id = open.find(w => w.id === workspace)?.id ?? workspaceFor(folder, open.map(w => ({ id: w.id, cwd: w.cwd || null, agents: here.filter(s => s.workspace === w.id).map(s => s.folder) })), homeOf(this.o.env));
    if (!id) return lasting("no workspace is open in Corgi");
    const bad = troubleOf(await this.o.corgi(["tab", "new", "--workspace", String(id), "--cwd", folder, "--command", command.join(" ")]));
    return bad ? { ok: false, ...bad } : { ok: true };
  }

  /** Starts a new agent in its own tab, and waits until the tab took it up. */
  async start(l: Launch, workspace?: number): Promise<Opened> {
    const { folder } = l;
    if (!isFolder(folder)) return lasting(`the folder ${folder} is not there`);
    if (Buffer.byteLength(l.prompt) > LONGEST) return lasting("its first message is too long to hand over; put the long part in a file and name the file");
    const read = await listing(this.o.corgi);
    if (!read.ok) return read;
    const dir = resolve(this.o.state, "launch"), file = join(dir, `${randomUUID()}.json`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    // An argument can't hold a zero byte.
    writeFileSync(file, JSON.stringify({ ...l, prompt: l.prompt.replaceAll("\0", "") }), { mode: 0o600, flag: "wx" });
    const r = await this.tab(read.list, folder, [this.o.fetchBin, "launch", file], workspace);
    if (r.ok || r.kind === "unknown") for (const until = this.o.clock.now() + COMES_UP; existsSync(file) && this.o.clock.now() < until;) await new Promise<void>(f => this.o.clock.after(100, f));
    // Whoever removes the file has it: a tab that comes up later than this finds nothing to start.
    try { unlinkSync(file); } catch { return { ok: true }; }
    return r.ok || r.kind === "unknown" ? lasting("its tab never came up, so nothing was started") : r;
  }

  /** Whether another agent can begin with all that this one knows. */
  copies(a: Agent): boolean { return a.provider === "claude" && !!this.o.transcripts.path(a.provider, a.session, a.transcript); }
  /** What starts such a copy, on the model the first one has, whose session goes on by itself. It is found only from where that one began. */
  async copy(a: Agent): Promise<{ folder: string; args: string[] }> {
    const was = await this.o.transcripts.origin(a.provider, this.o.transcripts.path(a.provider, a.session, a.transcript));
    return { folder: was.folder || a.folder, args: [...modelArgs({ agent: a.provider, ...was }), ...RESUME[a.provider]!(a.session), "--fork-session", "--session-id", randomUUID()] };
  }

  /** Opens a session again where it began, on the model it had. Its words are sent once it is there, like any others. */
  async resume(a: Agent, list: Listing): Promise<Opened> {
    const args = RESUME[a.provider]?.(a.session), path = this.o.transcripts.path(a.provider, a.session, a.transcript);
    if (!args) return lasting(`its session has ended, and Fetch doesn't know how to pick up one of ${a.provider}`);
    if (!path && (a.provider === "claude" || a.provider === "codex")) return lasting("its session has ended, and its transcript is no longer there to pick it up from");
    const was = path ? await this.o.transcripts.origin(a.provider, path) : { folder: "", model: "", effort: "" }, folder = was.folder || a.folder;
    if (!isFolder(folder)) return lasting(`its session has ended, and the folder it worked in is gone: ${folder || "unknown"}`);
    return this.tab(list, folder, [corgiBin(this.o.env), "agent", a.provider, ...modelArgs({ agent: a.provider, ...was }), ...args]);
  }
}
