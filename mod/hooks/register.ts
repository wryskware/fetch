// fetch: how a Claude thread asks, tells and answers the user through Fetch.
//
// 1. `session.start` registers the tools in tools.ts. A call to one runs `fetch tool NAME` (FETCH_EXE, else the one beside this mod) with the session's
//    environment, which is how the program tells who calls.
// 2. The user's words come in as prompts that begin `[card ID]`. Fetch is told that they arrived, and those that want a reply are remembered.
// 3. `turn.complete` of the main conversation stamps the remembered ones with how the turn ended. Once the session is idle as well, Fetch is asked which of
//    them still wait for the thread's reply, and the thread is reminded of those once, in a prompt of this mod's. Then all are forgotten, so it never loops.
//    An interrupted or failed turn and a program that can't run say nothing.
// 4. The thread's own checklist and the labd jobs it sends off are passed on, so the user sees how far the work is. Nothing there ever holds up a call.
// 5. The agent of a planning thread has the tool `plan` as well, and is refused the tools that change files outside a temporary folder: it plans, and builds nothing.
// 6. While the user talks to the thread directly in Fetch, their words come in as their own and what it writes goes out as it is written: see line.ts.

import type { EngineInterface, Register, TurnCompleteInput } from "claude-code";
import { after, asSteps, isAboutTasks, type Checklist } from "./checklist";
import { finish, hold, reads, sameStill, typed, wrote } from "./line";
import { PLANNERS, TOOLS } from "./tools";

const PLUGIN = "fetch";
/** How the tools of Whistle's own mod are called. */
const OLD = "mcp__whistle__whistle_";

type Ran = { ok: true; out: string } | { ok: false; error: string };
async function run($: EngineInterface, args: string[], stdin?: string): Promise<Ran> {
  const exe = (await $.env.get("FETCH_EXE").catch(() => undefined)) || `${$.plugin.root}/../fetch`;
  // Without the session's variables the program still runs; who calls then comes from CORGI_PANE alone.
  const env: Record<string, string> = await $.process.hookEnv().catch(() => ({}));
  try {
    const ran = await $.process.run([exe, ...args], { env, timeoutMs: 20_000, ...(stdin !== undefined && { stdin }) });
    return ran.exitCode === 0 ? { ok: true, out: ran.stdout.trim() } : { ok: false, error: ran.stderr.trim() || ran.stdout.trim() || `${exe} exited ${ran.exitCode}` };
  } catch (e) {
    return { ok: false, error: `Could not run Fetch (\`${exe}\`: ${e instanceof Error ? e.message : String(e)}). Set FETCH_EXE to the full path of its \`fetch\` program in the environment Claude Code starts in, then try again. Until then, ask in your reply.` };
  }
}

/** The cards in a prompt, and whether the last line of each asks for a reply on it. */
export function cardsIn(prompt: string): { id: string; wants: boolean }[] {
  const marks = [...prompt.matchAll(/^\[(?:whistle )?card ([A-Za-z0-9][\w.-]*)\]/gm)], ids = marks.map(m => m[1]!);
  const names = (l: string, id: string) => new RegExp(`(?<![\\w.-])${id.replace(/\./g, "\\.")}(?![\\w-])`).test(l);
  const ends = [...prompt.matchAll(/^\((?:Reply on the card, not here|Settled, no reply needed|Resolved, no reply needed)\b.*/gm)];
  return marks.map((m, i) => {
    // The last line names its card. The user's words may quote another card's message, first line and all.
    const own = ends.filter(l => l.index > m.index && names(l[0], ids[i]!)), near = ends.filter(l => l.index > m.index && l.index < (marks[i + 1]?.index ?? Infinity) && !ids.some(id => names(l[0], id)));
    const last = (own.at(-1) ?? near.at(-1))?.[0];
    return { id: m[1]!, wants: !!last?.startsWith("(Reply") };
  });
}
export function reminder(ids: string[]): string {
  const one = ids.length === 1, list = one ? ids[0] : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`;
  return `${one ? `Card ${list} still has` : `Cards ${list} still have`} no reply from you. The user's last message on ${one ? "it" : "each"} asked for one, and the user reads the ${one ? "card" : "cards"}, not this thread: use reply_on_card on ${one ? "it" : "each"}. This reminder comes once.`;
}

/** The cards whose message asked for a reply, and how the turn that got it ended, "" while it runs. Kept here and not in `$.state`: every read of that
 * within one event sees one moment, so two events that come together would both act on a card. */
const waiting = new Map<string, TurnCompleteInput["reason"] | "">();
/** Whether the session rests, with no turn running and none queued. */
let resting = false;
/** Whether Fetch was told, after a turn, that this session has its tools. At the session's start it may not know the session yet. */
let here = false;

/** Tells the thread once about each card whose turn has ended with no reply on it. */
async function check($: EngineInterface) {
  if (!resting) return;
  const done = [...waiting].filter(([, ended]) => ended);
  // Forgotten first: whatever the look finds, a card is looked at once.
  for (const [id] of done) waiting.delete(id);
  const ids = done.flatMap(([id, ended]) => (ended === "answer" ? [id] : []));
  if (!ids.length) return;
  const ran = await run($, ["unanswered", ...ids]), left = ran.ok ? ran.out.split(/\s+/).filter(id => ids.includes(id)) : [];
  if (left.length) void $.prompt.submit({ text: reminder(left) }).catch(() => undefined);
}

/** For the agent of a planning thread: the folders it may write in. It plans and builds nothing, so everywhere else is refused. */
let free: string[] | null = null;
async function role($: EngineInterface) {
  const ran = await run($, ["role"]);
  if (ran.ok && ran.out) try { const f = (JSON.parse(ran.out) as { free?: unknown }).free; if (Array.isArray(f) && f.length && f.every(x => typeof x === "string")) free = f; } catch {}
}
const EDITS: Record<string, string> = { Edit: "file_path", Write: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path" }, PUTS_UP = ["AskUserQuestion", "EnterPlanMode"];
/** Why a planner may not make this call, "" when it may. */
export function refused(tool: string, input: Record<string, unknown>, free: string[]): string {
  if (PUTS_UP.includes(tool)) return "The user doesn't see this tab. Ask or say it in the text of your reply: they read that in the planning thread.";
  const path = tool in EDITS ? input[EDITS[tool]!] : undefined;
  if (typeof path !== "string" || (free.some(f => path.startsWith(f + "/")) && !path.split("/").includes(".."))) return "";
  return `A planner builds nothing, so it changes no files outside a temporary folder (${free[0]}). Put this work into a piece of the plan. Don't write the file through the shell either.`;
}

/** The checklist, null until it is needed: then what the session did before counts too, also when this mod was only now loaded. */
let list: Checklist | null = null, reading: Promise<Checklist> | null = null;
/** One at a time, and only the newest: each says all there is to say. A list that was all done is told of all the same, or the next would seem to go on from it. */
let sending: Promise<unknown> | null = null, queue: string[] = [], last = "";
const allDone = (text: string) => { const { steps } = JSON.parse(text) as ReturnType<typeof asSteps>; return steps.length > 0 && steps.every(s => s.done); };
function pass($: EngineInterface, now: string) {
  if (now === last) return;
  last = now;
  queue = [...queue.filter(allDone), now];
  sending ??= (async () => { for (let text; (text = queue.shift()) !== undefined; ) await run($, ["checklist"], text); })().catch(() => {}).finally(() => { sending = null; });
}

export const register: Register = on => {
  on("session.start", async ($, e, next) => {
    await Promise.all([role($), ...TOOLS.filter(t => !PLANNERS.includes(t.name)).map(tool => $.tool.register(tool))]);
    if (free) await Promise.all(TOOLS.filter(t => PLANNERS.includes(t.name)).map(tool => $.tool.register(tool)));
    void run($, ["here"]);
    // Nobody talks to a run without a terminal.
    if (e.isInteractive) void hold($).catch(() => undefined);
    return next(e);
  });

  // Whistle's mod stays on for the sessions that began with it: Claude Code goes on listing its tools to them, so they must answer. Any other session
  // has only these.
  on("tool.list", async ($, e, next) => {
    const listed = await next(e);
    if (!listed.value?.some(t => t.name.startsWith(OLD))) return listed;
    const began = (await $.session.messages()).some(m => m.toolUses.some(u => u.tool.startsWith(OLD) && !u.isError));
    return began ? listed : { value: listed.value.filter(t => !t.name.startsWith(OLD)) };
  });

  for (const { name } of TOOLS)
    on("tool.call", { tool: `mcp__${PLUGIN}__${name}` }, async ($, e) => {
      const { tool: _, tool_use_id: __, agentId: ___, ...input } = e as unknown as Record<string, unknown>, ran = await run($, ["tool", name], JSON.stringify(input));
      return ran.ok ? { result: ran.out } : { deny: ran.error };
    }).catch(() => ({ deny: "Fetch's mod failed on this call. Try again; if it fails again, ask in your reply." }));

  // Its subagents build nothing either.
  for (const tool of [...Object.keys(EDITS), ...PUTS_UP])
    on("tool.call", { tool }, async ($, e, next) => {
      const why = free ? refused(tool, e as unknown as Record<string, unknown>, free) : "";
      return why ? { deny: why } : next(e);
    }).catch(($, e, next) => next(e));

  on("tool.call", async ($, e, next) => {
    const { tool, ...input } = e as unknown as { tool: string } & Record<string, unknown>, done = await next(e);
    if (done.deny !== undefined || done.isError) return done;
    try {
      if (isAboutTasks(tool)) {
        // A subagent's list is its own.
        if (input.agentId !== undefined) return done;
        // Several of these calls can run at once: all wait for the one look back.
        const past = list ? null : await (reading ??= (async () => {
          let before: Checklist = new Map();
          for (const m of await $.session.messages()) for (const u of m.toolUses) if (isAboutTasks(u.tool) && !u.isError && u.result && u.tool_use_id !== input.tool_use_id) before = after(before, u);
          return before;
        })());
        list = after(list ?? past!, { tool, input, result: done.result });
        pass($, JSON.stringify(asSteps(list)));
      }
    } catch {}
    return done;
  }).catch(($, e, next) => next(e));

  on("prompt.submit", async ($, e, next) => {
    sameStill();
    if (e.origin.kind === "plugin" && e.origin.name === PLUGIN) return next(e);
    // With both mods on, a message that comes into the pane is remembered by both. One reminder is enough, in the tools every session has.
    if (e.origin.kind === "plugin" && e.origin.name === "whistle" && /^Cards? .* still ha(s|ve) no reply from you\./.test(e.text)) return { drop: "Fetch's mod reminds of this already." };
    if (reads() && !e.command && (e.origin.kind === "composer" || e.origin.kind === "bridge")) typed(e.text);
    const cards = cardsIn(e.text);
    for (const c of cards) if (c.wants) waiting.set(c.id, "");
    if (cards.length) void run($, ["arrived", ...cards.map(c => c.id)]);
    return next(e);
  }).catch(($, e, next) => next(e)); // Never holds a prompt back.

  // Passes every piece on as it came, and what was written also to Fetch while the user reads along. A subagent's words are not for them.
  on("turn.step", async function* ($, e, next) {
    const step = next(e);
    if (e.agentId !== undefined) return yield* step;
    // One text at a time: it is done when the next block begins, or the step ends.
    let at = -1, text = "";
    const tell = (done: boolean) => { if (reads() && text.trim()) wrote(`${e.turnId}.${e.index}.${at}`, text, done); if (done) text = ""; };
    try {
      for await (const c of step) {
        if ("index" in c && c.index !== at) { tell(true); at = c.index; }
        if (c.kind === "text") { text += c.text; tell(false); }
        yield c;
      }
      return await step.result;
    } finally { tell(true); }
  });

  on("turn.complete", async ($, e, next) => {
    const ended = await next(e);
    if (e.agentId !== undefined) return ended;
    finish();
    if (!here) { here = true; void run($, ["here"]); }
    for (const id of waiting.keys()) waiting.set(id, e.reason);
    // This event and the idle one come together, in either order: whichever is last does the check.
    await check($);
    return ended;
  });

  on("session.state", async ($, e, next) => {
    const state = await next(e);
    resting = e.status === "idle";
    // A turn that the user stopped has no end of its own.
    if (resting) finish();
    await check($);
    return state;
  });
};
