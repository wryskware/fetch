//! Which agent is calling. It comes from the environment its command runs in, never from what it types.
import { corgiRunner, listing, seats, type Env } from "../agents/corgi";
import type { Store } from "../store/store";
import type { Agent } from "../store/types";

export interface Caller { provider: string; session: string; pane: number | null }

/** What the provider says in its commands' environment. One program can run inside another's session, so the one that is surely inside comes first. */
export function callerIn(env: Env): Caller {
  const pane = /^\d+$/.test(env.CORGI_PANE ?? "") ? Number(env.CORGI_PANE) : null, is = (provider: string, session = "") => ({ provider, session, pane });
  if (env.ANTIGRAVITY_AGENT || env.ANTIGRAVITY_CONVERSATION_ID) return is("antigravity", env.ANTIGRAVITY_CONVERSATION_ID);
  if (env.CODEX_THREAD_ID && env.CODEX_SANDBOX) return is("codex", env.CODEX_THREAD_ID);
  if (env.CLAUDECODE === "1" || env.CLAUDE_CODE_SESSION_ID) return is("claude", env.CLAUDE_CODE_SESSION_ID);
  // Codex's thread outlasts its session.
  if (env.CODEX_THREAD_ID || env.CODEX_SESSION_ID || env.CODEX_SANDBOX) return is("codex", env.CODEX_THREAD_ID || env.CODEX_SESSION_ID);
  if (env.GEMINI_CLI || env.GEMINI_SESSION_ID) return is("gemini", env.GEMINI_SESSION_ID);
  return is("");
}

/** A program that is no agent, such as a watcher that runs as a service. It says its name and its topic in the environment, and can only report. It comes before the
 * session it may have been started from: an agent that starts it is not the one that speaks. */
export function programIn(env: Env): { name: string; topic: string } | null {
  const name = (env.FETCH_PROGRAM ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  return name ? { name, topic: (env.FETCH_TOPIC ?? "").trim() } : null;
}

/** The agent as the store has it, entered there if this is the first it is heard of. Null when nothing says which one it is. */
export async function whoCalls(store: Store, env: Env, cwd: string, tools: Agent["tools"] = "fetch", corgi = corgiRunner(env, 5000)): Promise<Agent | null> {
  const c = callerIn(env), known = c.session && store.agent(`${c.provider}:${c.session}`);
  if (known) return store.seen({ provider: c.provider, session: c.session, tools });
  const r = c.pane === null ? null : await listing(corgi).catch(() => null);
  const seat = r?.ok ? [...seats(r.list, () => false).values()].find(s => s.pane === c.pane) : undefined;
  if (!c.session && !seat) return null;
  if (seat && (!c.session || seat.session === c.session)) return store.seen({ provider: seat.provider, session: seat.session, pane: c.pane, name: seat.name, folder: seat.folder || cwd, transcript: seat.transcript, tools });
  // Started by hand or by another agent. In that one's pane it works on the same topic.
  const topic = (env.FETCH_TOPIC && store.topic(env.FETCH_TOPIC)?.id) || (seat && store.agent(seat.id)?.topic) || undefined;
  // Corgi may have this program in its pane and not know its session yet. Then the pane is its own, and what it was opened for is its as well.
  const own = !!r?.ok && r.list.panes.some(p => p.id === c.pane && p.agent?.provider === c.provider && !p.agent.session);
  return store.seen({ provider: c.provider, session: c.session, ...(topic && { topic }), ...((!topic || own) && { pane: c.pane }), folder: cwd, tools });
}
