//! Corgi's command line: how it is run, what its two readings hold, and what its errors mean. The only file that knows their shape.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { Id } from "../store/types";

export type Env = Record<string, string | undefined>;
/** What a command came to. `code` is null when it was cut off, so nobody knows how far it got. */
export interface Ran { code: number | null; out: string; err: string }
export type Corgi = (args: string[], stdin?: string) => Promise<Ran>;
/** Follows `corgi watch --json` line by line until it ends. Returns a function that stops it. */
export type Follow = (line: (text: string) => void, ended: (why: string) => void) => () => void;
export interface Clock { now(): number; /** Calls once after a while. Returns a function that calls it off. */ after(ms: number, f: () => void): () => void }

/** In a pane Corgi sets `CORGI_BIN` to its hook program, which is not this command. */
export const corgiBin = (env: Env) => env.FETCH_CORGI || (env.CORGI_BIN && basename(env.CORGI_BIN) !== "corgi-hook" ? env.CORGI_BIN : "corgi");
/** Without the pane Fetch was started from: Corgi would look that one up first, and refuse once it is closed. */
const outer = ({ CORGI_PANE: _, CORGI_VIEWER: __, ...env }: Env) => env;

export function corgiRunner(env: Env, timeoutMs = 60_000): Corgi {
  return async (args, stdin) => {
    try {
      const p = Bun.spawn([corgiBin(env), ...args], { stdin: stdin === undefined ? "ignore" : new Blob([stdin]), stdout: "pipe", stderr: "pipe", env: outer(env), timeout: timeoutMs });
      const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      return { code: p.signalCode ? null : p.exitCode, out, err };
    } catch (e) { return { code: 127, out: "", err: `corgi could not be run: ${(e as Error).message}` }; }
  };
}

export function corgiFollower(env: Env): Follow {
  return (line, ended) => {
    let stopped = false, p: Bun.Subprocess<"ignore", "pipe", "ignore">;
    try { p = Bun.spawn([corgiBin(env), "watch", "--json"], { stdin: "ignore", stdout: "pipe", stderr: "ignore", env: outer(env) }); }
    catch { queueMicrotask(() => { if (!stopped) ended("corgi could not be run"); }); return () => { stopped = true; }; }
    void (async () => {
      const text = new TextDecoder();
      let rest = "";
      try {
        for await (const chunk of p.stdout) {
          const lines = (rest + text.decode(chunk, { stream: true })).split("\n");
          rest = lines.pop()!;
          for (const l of lines) if (l && !stopped) line(l);
        }
      } catch {}
      p.kill();
      await p.exited;
      if (!stopped) ended("Corgi's feed ended");
    })();
    return () => { stopped = true; p.kill(); };
  };
}

// ---- what goes wrong ----

const WORDS: Record<string, string> = {
  AgentBlocked: "it waits at a prompt in its own tab, which has to be answered there first",
  AgentBusy: "a draft stands in its input, or it is still starting",
  AgentNotRunning: "its program is not running",
  NoAgent: "no agent runs in its tab",
  NoPane: "its tab is gone",
  AmbiguousAgent: "its session is open in more than one tab, so Corgi can't tell which is meant",
  PasteUnsupported: "its program can't take several lines at once",
};
/** passing: nothing happened, and it can work later. unknown: it may have happened. lasting: it won't work. */
export interface Trouble { kind: "passing" | "unknown" | "lasting"; why: string }

/** What a failed command means, null for one that went well. */
export function troubleOf(r: Ran): Trouble | null {
  if (r.code === 0) return null;
  if (r.code === null) return { kind: "unknown", why: "Corgi did not answer in time" };
  const text = (r.err || r.out).trim();
  let name = /^corgi: (.+)$/m.exec(text)?.[1]?.trim() ?? text.split("\n")[0]!;
  try { name = JSON.parse(text).err ?? name; } catch {}
  if (r.code === 127 || /connect (ENOENT|ECONNREFUSED)/.test(name)) return { kind: "passing", why: r.code === 127 ? name : "Corgi is not running" };
  if (/^(DeliveryUnknown|ConnectionClosed|ServerShutdown|ServerReloading)$|ECONNRESET|EPIPE/.test(name)) return { kind: "unknown", why: "Corgi lost touch with it on the way" };
  return { kind: /^(AgentBlocked|AgentBusy|AgentNotRunning|NoAgent|NoPane)$/.test(name) ? "passing" : "lasting", why: WORDS[name] ?? `Corgi refused: ${name || `exit ${r.code}`}` };
}

// ---- `corgi watch --json` ----

/** An agent as Corgi's sidebar shows it. It names no session. */
export interface Row { pane: number | null; provider: string | null; title: string; status: string; detail: string; glyph?: string }
export interface Summary { running: boolean; workspaces?: { id: number; name: string; agents: Row[] }[] }

// ---- `corgi list --json` ----

export interface ListedPane {
  id: number; tab?: number; workspace: number; cwd: string; dormant: boolean; exited: boolean;
  /** What runs in front, "" for a shell that waits. */
  command?: string; pid?: number; restoring?: string; forking?: boolean;
  agent: { provider: string | null; session: string; cwd: string; name: string; state: string; changed_at: number; transcript: string;
    conversation?: number; subagents?: { running: number; blocked: number }; tool_active?: boolean; compacting?: boolean; retry_at?: number } | null;
}
export interface Listing {
  panes: ListedPane[];
  workspaces: { id: number; name: string; cwd: string; archived?: boolean }[];
  /** `active` counts up at every use. `pid` is 0 for one on another machine. `pane` is the one it is in, null for none. */
  viewers: { id: number; pid: number; active: number; pane?: number | null }[];
  /** What sessions left running in the background. */
  background: Map<number, string>;
}
export function parseListing(text: string): Listing {
  const v = JSON.parse(text), r = v.result;
  if (!Array.isArray(r?.panes) || !Array.isArray(r.workspaces)) throw Error("Corgi's list has another form than expected");
  return { panes: r.panes, workspaces: r.workspaces, viewers: v.viewers ?? r.viewers ?? [],
    background: new Map((r.conversations ?? []).flatMap((c: any) => { const i = c.background_tasks?.items?.[0]; return i ? [[c.id, String(i.label ?? "")]] : []; })) };
}
export async function listing(corgi: Corgi): Promise<{ ok: true; list: Listing } | ({ ok: false } & Trouble)> {
  const r = await corgi(["list", "--json"]), bad = troubleOf(r);
  // Reading changes nothing, so it can always be tried again.
  if (bad) return { ok: false, kind: "passing", why: bad.why };
  try { return { ok: true, list: parseListing(r.out) }; } catch (e) { return { ok: false, kind: "passing", why: (e as Error).message }; }
}

/** Where a session is: its pane, and what the list says of it. */
export interface Seat { id: Id; pane: number; workspace: number; provider: string; session: string; asleep: boolean; state: string; name: string; folder: string; transcript: string; /** 0 when unknown. */ changed: number }

type Skip = (pane: number, folder: string) => boolean;
/** Every pane with a session in it. `skip` says which panes and folders are Fetch's own. */
export function allSeats(list: Listing, skip: Skip): Seat[] {
  return list.panes.flatMap(p => {
    const a = p.agent, folder = a?.cwd || p.cwd || "";
    // A pane that sleeps counts as exited too, but its session is kept.
    if (!a?.provider || !a.session || (p.exited && !p.dormant) || skip(p.id, folder)) return [];
    return [{ id: `${a.provider}:${a.session}`, pane: p.id, workspace: p.workspace, provider: a.provider, session: a.session, asleep: !!p.dormant, state: a.state, name: a.name, folder, transcript: a.transcript || "", changed: Math.floor((a.changed_at || 0) / 1000) }];
  });
}
/** The sessions that are in a pane, by id. One in two panes counts where it runs. */
export function seats(list: Listing, skip: Skip): Map<Id, Seat> {
  const found = new Map<Id, Seat>();
  for (const seat of allSeats(list, skip)) {
    const other = found.get(seat.id);
    if (!other || (other.asleep && !seat.asleep) || (other.asleep === seat.asleep && other.changed < seat.changed)) found.set(seat.id, seat);
  }
  return found;
}

/** How many programs a process started that still run. One it can't tell of counts as if there were some. */
const childrenOf = (pid: number) => { try { return readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").split(" ").filter(Boolean).length; } catch { return 1; } };
/** The panes on somebody's screen: a viewer names the one it is in, and shows its whole tab. Null when one doesn't say where it is. */
export function onScreen(list: Listing): Set<number> | null {
  if (list.viewers.some(v => v.pane === undefined)) return null;
  const at = new Set(list.viewers.map(v => v.pane)), tabs = new Set(list.panes.filter(p => at.has(p.id) && p.tab !== undefined).map(p => p.tab));
  return new Set(list.panes.filter(p => at.has(p.id) || tabs.has(p.tab)).map(p => p.id));
}
/** The panes of tabs in which only shells are left, with nothing running in any of them and nobody looking. */
export function idleShells(list: Listing, skip: Skip, children = childrenOf): { pane: number; folder: string }[] {
  const seen = onScreen(list);
  if (!seen) return [];
  const tabs = new Map<string, ListedPane[]>(), idle = (p: ListedPane) => !p.agent?.provider && !p.command && !p.restoring && !p.forking && !skip(p.id, p.cwd || "") && !seen.has(p.id) && (p.dormant || p.exited || (!!p.pid && !children(p.pid)));
  for (const p of list.panes) { const key = p.tab === undefined ? `pane ${p.id}` : String(p.tab); tabs.set(key, [...(tabs.get(key) ?? []), p]); }
  return [...tabs.values()].filter(all => all.every(idle)).flat().map(p => ({ pane: p.id, folder: p.cwd || "" }));
}
