//! What a session wrote down: the last words in it, and what it takes to pick it up again. A transcript can be 100 MB, so only its end is read, and its first lines.
import { existsSync, readdirSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { homeOf } from "../places";
import type { Env } from "./corgi";

/** `ended`: with these words it ended its turn by itself, as far as its program says so. Without it, it may have been cut off. */
export interface Said { text: string; at: number; ended?: boolean }
/** What a session ran on. */
export interface Ran { model: string; effort: string }
interface Kind { find(session: string, env: Env): string; said(v: any): Said | null; /** Something else the agent did, such as a call. */ did?(v: any): boolean; ran(v: any): Ran | null; /** What the turn read and wrote, in tokens: so much the next one reads again. */ tokens?(v: any): number | null; /** The files a line says were changed. */ wrote?(l: string): string[]; /** What stands in every line either of them can use. */ mark: RegExp }

const at = (v: unknown) => Date.parse(String(v)) || 0;
const texts = (content: unknown, type: string) => (Array.isArray(content) ? content.filter(b => b?.type === type && typeof b.text === "string").map(b => b.text).join("\n").trim() : "");
const text = (t: string, when: unknown, ended?: boolean): Said | null => (t ? { text: t, at: at(when), ...(ended && { ended }) } : null);

const KINDS: Record<string, Kind> = {
  claude: {
    find(session, env) {
      const all = join(env.CLAUDE_CONFIG_DIR || join(homeOf(env), ".claude"), "projects");
      return folders(all).map(f => join(all, f, `${session}.jsonl`)).find(existsSync) ?? "";
    },
    mark: /"type":"assistant"/,
    // What Claude Code itself puts in the agent's mouth, such as an API error, has a made-up model.
    did: v => v.type === "assistant" && !v.isSidechain && v.message?.model !== "<synthetic>",
    said: v => (v.type === "assistant" && !v.isSidechain && v.message?.model !== "<synthetic>" ? text(texts(v.message?.content, "text"), v.timestamp, v.message.stop_reason === "end_turn") : null),
    ran: v => (v.type === "assistant" && !v.isSidechain && v.message?.model && v.message.model !== "<synthetic>" ? { model: v.message.model, effort: v.effort ?? "" } : null),
    tokens: v => { const u = v.type === "assistant" && !v.isSidechain && v.message?.model !== "<synthetic>" && v.message?.usage; return u ? ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"].reduce((n, k) => n + (Number(u[k]) || 0), 0) || null : null; },
    wrote: l => (/"(?:file|notebook)_path"/.test(l) && l.includes('"type":"assistant"') ? (JSON.parse(l).message?.content ?? []).flatMap((b: any) => (b?.type === "tool_use" && /^(Edit|Write|NotebookEdit)$/.test(b.name) ? [b.input?.file_path ?? b.input?.notebook_path] : [])).filter((p: unknown) => typeof p === "string") : []),
  },
  codex: {
    find(session, env) {
      const home = env.CODEX_HOME || join(homeOf(env), ".codex");
      return existsSync(join(home, "sessions")) ? [...new Bun.Glob(`*/*/*/rollout-*-${session}.jsonl`).scanSync({ cwd: join(home, "sessions"), absolute: true })][0] ?? "" : "";
    },
    mark: /"output_text"|"turn_context"/,
    said: v => (v.type === "response_item" && v.payload?.type === "message" && v.payload.role === "assistant" ? text(texts(v.payload.content, "output_text"), v.timestamp) : null),
    ran: v => (v.type === "turn_context" && v.payload?.model ? { model: v.payload.model, effort: v.payload.effort ?? "" } : null),
    wrote: l => (l.includes("apply_patch") ? [...l.matchAll(/\*\*\* (?:Update|Add|Delete) File: ([^\\"]+)/g)].map(m => m[1]!.trim()) : []),
  },
  antigravity: {
    find: (session, env) => [join(homeOf(env), ".gemini/antigravity-cli/brain", session, ".system_generated/logs/transcript.jsonl")].find(existsSync) ?? "",
    mark: /"PLANNER_RESPONSE"/,
    said: v => (v.type === "PLANNER_RESPONSE" && v.source === "MODEL" && typeof v.content === "string" ? text(v.content.trim(), v.created_at) : null),
    ran: () => null,
  },
};

function folders(path: string): string[] { try { return readdirSync(path); } catch { return []; } }

const FIRST = 256 << 10, MOST = 64 << 20;
/** How far back "lately" goes, and how many files are named. */
const LATELY = 4 << 20, FILES = 20;

/** The last line `pick` can use, read backwards in growing pieces. */
export async function fromEnd<T>(path: string, size: number, mark: RegExp, pick: (v: any) => T | null): Promise<T | null> {
  const file = Bun.file(path), text = new TextDecoder();
  // The end of a line whose beginning has not been read yet.
  let rest: Uint8Array = new Uint8Array(0);
  for (let end = size; end > 0 && size - end < MOST;) {
    const start = Math.max(0, end - Math.max(FIRST, size - end));
    const bytes = Buffer.concat([await file.slice(start, end).bytes(), rest]);
    const cut = start ? bytes.indexOf(10) : -1;
    end = start;
    if (start && cut < 0) { rest = bytes; continue; }
    const lines = text.decode(bytes.subarray(cut + 1)).split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!mark.test(lines[i]!)) continue;
      let v: unknown;
      try { v = JSON.parse(lines[i]!); } catch { continue; } // it is being written
      const got = pick(v);
      if (got) return got;
    }
    rest = bytes.subarray(0, cut + 1);
  }
  return null;
}

export class Transcripts {
  private paths = new Map<string, string>();
  private last = new Map<string, { size: number; time: number; said: Said | null }>();
  constructor(private readonly env: Env) {}

  /** Where a session's transcript is, "" when there is none. */
  path(provider: string, session: string, known = ""): string {
    const id = `${provider}:${session}`, path = [known, this.paths.get(id)].find(p => p && existsSync(p)) || (/^[\w-]+$/.test(session) && KINDS[provider]?.find(session, this.env)) || "";
    if (path) this.paths.set(id, path);
    return path;
  }

  async said(provider: string, path: string): Promise<Said | null> {
    const kind = KINDS[provider], s = await stat(path).catch(() => null);
    if (!kind || !s) return null;
    const old = this.last.get(path);
    if (old?.size === s.size && old.time === s.mtimeMs) return old.said;
    // A turn after those words that said nothing was cut off.
    let after = false;
    const said = await fromEnd(path, s.size, kind.mark, v => { const x = kind.said(v); after ||= !x && !!kind.did?.(v); return x; }).catch(() => null);
    if (after) delete said?.ended;
    this.last.set(path, { size: s.size, time: s.mtimeMs, said });
    return said;
  }

  /** How much a session holds, 0 when its program doesn't say. */
  async tokens(provider: string, path: string): Promise<number> {
    const kind = KINDS[provider], size = (await stat(path).catch(() => null))?.size ?? 0;
    return (kind?.tokens && size && (await fromEnd(path, size, kind.mark, kind.tokens).catch(() => null))) || 0;
  }

  /** The files it changed lately, the last one first. What it did through a shell can't be told. */
  async changed(provider: string, path: string): Promise<string[]> {
    const wrote = KINDS[provider]?.wrote, size = (await stat(path).catch(() => null))?.size ?? 0;
    if (!wrote || !size) return [];
    const lines = (await Bun.file(path).slice(Math.max(0, size - LATELY), size).text().catch(() => "")).split("\n");
    return [...new Set(lines.flatMap(l => { try { return wrote(l); } catch { return []; } }).reverse())].slice(0, FILES);
  }

  /** The folder it began in, and what it ran on last. An agent moves about, but its session is found again only from where it began. */
  async origin(provider: string, path: string): Promise<{ folder: string } & Ran> {
    const kind = KINDS[provider], size = (await stat(path).catch(() => null))?.size ?? 0;
    let folder = "";
    for (const l of (await Bun.file(path).slice(0, 1 << 20).text().catch(() => "")).split("\n")) {
      try { const v = JSON.parse(l); folder = v.cwd || v.payload?.cwd || ""; } catch {}
      if (folder) break;
    }
    return { folder, ...((kind && (await fromEnd(path, size, kind.mark, kind.ran).catch(() => null))) || { model: "", effort: "" }) };
  }
}
