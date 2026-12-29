// The line between this session and Fetch, for when the user talks to it directly in Fetch. It takes their words in as their own, and what the agent writes
// out while it is written. The model has no part in it and calls nothing for it.
//
// Fetch listens on a socket in its own folder, which only its owner can open (src/agents/line.ts). The session asks once and Fetch's side stays open: a line of
// JSON for each thing. `on`: whether the user talks to this session now, and only then does what it writes go out. `id`, `text`, `note`: their words, and
// what Fetch has to say beside them. Without Fetch, or with one that knows no line, nothing happens but a try now and then.

import type { EngineInterface } from "claude-code";

const HOST = "http://fetch", LONGEST = 600_000, SLOWEST = 30_000;
/** How long the prompt may take to say that it was refused. In the middle of a turn it says nothing until that turn's next step, and that is no refusal. */
const REFUSED = 1200;
/** And a note to be written down before the words go in. */
const NOTED = 400;
/** Between two pieces of the same text. */
const PIECE = 120;

const OWN = /\n\((From the user, (word for word, )?through Fetch|Automatic, from Fetch|Settled, no reply needed|Reply on the card, not here|From [^\n]*, through Fetch; not the user's words)[^]*\)\s*$/;

interface Word { id: string; text: string; note?: string }
interface Text { text: string; done: boolean; at: number; end?: number; typed?: true }

/** Tells `carry` that there is something to do. What a hook starts by itself stands still once its turn is cut off, so none of them sends anything. */
let wake = () => {}, carrying = false, asked = false;
let path = "", session = "", on = false, held: AbortController | null = null;
/** The words that came in already, with how that went: Fetch sends them again when it didn't hear. */
const had = new Map<string, Promise<string>>();
/** What is still to go out, by its place in the conversation: each says all of its text so far, so only the newest counts. */
const out = new Map<string, Text>();

/** As src/home.ts and src/agents/line.ts have it. */
async function socket($: EngineInterface) {
  const none = () => undefined, own = await $.env.get("FETCH_STATE").catch(none);
  if (own) return `${own}/line.sock`;
  return `${(await $.env.get("XDG_STATE_HOME").catch(none)) || `${await $.env.get("HOME").catch(none)}/.local/state`}/fetch/line.sock`;
}
async function post($: EngineInterface, to: string, body: object): Promise<boolean> {
  try { return (await $.http.fetch(HOST + to, { method: "POST", socketPath: path, timeoutMs: 5000, headers: { "content-type": "application/json" }, body: JSON.stringify({ session, ...body }) })).ok; } catch { return false; }
}

/** Keeps the line for as long as the session runs. A second call takes the place of the first. */
export async function hold($: EngineInterface) {
  held?.abort();
  const mine = held = new AbortController();
  path = await socket($);
  if (!carrying) { carrying = true; void carry($); }
  for (let missed = 0; !mine.signal.aborted; missed++) {
    session = await $.session.id();
    try {
      let rest = "";
      for await (const piece of $.http.stream(`${HOST}/line?session=${encodeURIComponent(session)}`, { socketPath: path, timeoutMs: LONGEST }, { signal: mine.signal })) {
        const lines = (rest + (piece as { text: string }).text).split("\n");
        rest = lines.pop()!;
        for (const l of lines) if (l) {
          missed = 0;
          const v = JSON.parse(l) as Partial<Word> & { on?: boolean };
          if (typeof v.on === "boolean") {
            on = v.on;
            // What was begun or waits is for nobody now.
            if (!on) { out.clear(); begun.clear(); }
            wake();
          }
          if (v.id && v.text) void take($, v as Word);
        }
      }
    } catch {}
    if (mine.signal.aborted) return;
    await $.clock.sleep(Math.min(SLOWEST, 250 * 2 ** missed)).catch(() => {});
  }
}
/** After /clear and the like the session is another one, and its line says so. */
export function sameStill() { asked = true; wake(); }

async function take($: EngineInterface, w: Word) {
  let how = had.get(w.id);
  if (!how) {
    how = (async () => {
      // A row of its own, which the model reads with the words. A hook of this mod could not put it beside them: the engine leaves those out for what the mod itself brings.
      if (w.note) await Promise.race([$.session.append({ message: { type: "user", content: [{ type: "text", text: w.note }] } }).catch(() => undefined), $.clock.sleep(NOTED)]);
      // In the middle of a turn they are read at its next step, as words typed in the terminal are.
      const r = await $.prompt.submit({ text: w.text, asUser: true, wait: false });
      return r.drop === undefined ? "" : r.drop || "it was refused";
    })().catch(e => (e instanceof Error ? e.message : String(e)) || "it was refused");
    had.set(w.id, how);
  }
  const why = await Promise.race([how, $.clock.sleep(REFUSED).then(() => "")]);
  await post($, "/took", { id: w.id, ...(why && { why }) });
}
/** Whether the user reads along. */
export const reads = () => on;
/** The agent wrote this much of one text so far. */
export function wrote(id: string, text: string, done: boolean) {
  const at = begun.get(id)?.at ?? Date.now();
  out.set(id, { text, done, at, ...(done && { end: Date.now() }) });
  if (done) begun.delete(id); else begun.set(id, { text, at });
  wake();
}
/** The turn is over. A text that was cut off in the middle ends where it is: nobody else says so. */
export function finish() { for (const [id, { text }] of [...begun]) wrote(id, text, true); }
/** The user wrote to the agent in its own tab. In Fetch its answer would stand there without this. What Fetch itself sent can look as if it was typed there,
 *  where Corgi puts a message into the tab. It is known by its last lines (src/words.ts), and Fetch has it already. */
export function typed(text: string) {
  if (OWN.test(text)) return;
  out.set(crypto.randomUUID(), { text, done: true, at: Date.now(), typed: true });
  wake();
}
/** The texts that aren't done: when each was begun, and how far it is. */
const begun = new Map<string, { text: string; at: number }>();

/** Sends what stands in `out`, one at a time, for as long as the session runs. What can't be sent waits for the line to be back; of what isn't done yet, there
 *  will be more anyway. */
async function carry($: EngineInterface) {
  for (let stuck = false; ; ) {
    if (stuck || (!out.size && !asked)) await new Promise<void>(r => { wake = r; });
    stuck = false;
    if (asked) { asked = false; if (session && (await $.session.id().catch(() => session)) !== session) void hold($); }
    const next = out.entries().next().value;
    if (!next) continue;
    const [id, w] = next;
    out.delete(id);
    if (await post($, "/wrote", { id, ...w })) { if (!w.done) await $.clock.sleep(PIECE).catch(() => {}); continue; }
    const rest = [...out].filter(([k, x]) => k !== id && x.done).slice(-50), newer = out.get(id);
    out.clear();
    if (newer?.done || w.done) out.set(id, newer?.done ? newer : w);
    for (const [k, x] of rest) out.set(k, x);
    stuck = true;
  }
}
