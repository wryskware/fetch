//! The assistant's sessions: one for the main chat and one for each topic's chat in use. Which session a chat has, what it was told and the names it
//! knows are kept in the store, so a restart, a crash or an update of Fetch picks up where it was. When a session can't go on, or isn't worth it, a new one
//! starts from a fresh picture; nothing is lost, because the store is what remembers.
import { createHash } from "node:crypto";
import type { Store } from "../store/store";
import type { Id } from "../store/types";
import { Claude, type ClaudeOptions, type Doing, type Turned } from "./claude";
import { Handles, opening, since, type Around, type Told } from "./picture";
import { place, SYSTEM } from "./says";
import { TOOLS } from "./tools";

/** A session longer than this is not carried on: what it says costs more to read again than a fresh picture. */
const LONG = 80_000;
/** The provider forgets a session it hasn't seen for an hour. Then a middling one is not worth carrying on either. */
const COLD_MS = 55 * 60_000, MIDDLING = 30_000;
/** A program with nothing to do for this long is ended; its session stays. */
const IDLE_MS = 10 * 60_000;
/** What makes two sessions differ whatever the picture says. */
const BUILD = createHash("sha256").update(SYSTEM + JSON.stringify(TOOLS)).digest("hex").slice(0, 12);

interface Kept { id: string; model: string; effort: string; build: string; names: Record<string, Id[]>; told: Told; size: number; used: number; /** What it has cost by now. */ spent?: number }
export interface Reply { text: string; about: Id[]; show: Id[]; stopped: boolean }
type Call = (name: string, input: Record<string, unknown>, h: Handles) => Promise<string>;

export interface ChatsOptions {
  store: Store;
  around(): Around;
  model(): { model: string; effort: string };
  /** The folders it may read. */
  dirs(): string[];
  /** A folder of Fetch's own it runs in. */
  cwd: string;
  /** Where its tools are served. */
  tools(): string;
  /** What each turn took, without a word of it. */
  log?(o: Record<string, unknown>): void;
  clock?: () => number;
  open?: (o: ClaudeOptions) => Pick<Claude, "say" | "stop" | "close" | "ended" | "busy">;
  env?: Record<string, string | undefined>;
}

interface Chat { claude: ReturnType<NonNullable<ChatsOptions["open"]>> | null; setup: string; key: string; h: Handles; call: Call | null; idle: ReturnType<typeof setTimeout> | null; halt: boolean }

/** The line for the program: the first line of a reply, whatever it says, and further on, where a new part begins, one with nothing but names in it. */
const HEAD = /(?:^\s*`{0,3}about:[^\n]*|(?<=\n)[ \t]*`{0,3}about:(?:[ \t,;:.&`-]|[KR]\d+|and\b|show\b|none\b)*)(?:\n|$)/gi;
/** Its beginning, as the last line of what is written so far. */
const BEGUN = /(?:^|(?<=\n))[ \t]*`{0,3}(?:a|ab|abo|abou|about|about:[^\n]*)$/i;
/** While a reply is being written, nothing of that line shows. `whole`: it is done. */
export function readReply(text: string, h: Handles, whole = false): Pick<Reply, "text" | "about" | "show"> {
  const heads = text.match(HEAD) ?? [], names = (letter: string) => [...new Set(heads.flatMap(l => l.match(new RegExp(`\\b${letter}\\d+\\b`, "g")) ?? []).flatMap(n => h.real(letter, n) ?? []))];
  const rest = text.replace(HEAD, "");
  return { text: (whole ? rest : rest.replace(BEGUN, "").replace(/^\s*`{1,3}$/, "")).trim(), about: names("K"), show: names("R") };
}

export class Chats {
  private chats = new Map<Id, Chat>();
  constructor(readonly o: ChatsOptions) {}
  private now() { return this.o.clock?.() ?? Date.now(); }

  /** Which session's call this is, and only while the user's turn, or a brief, is under way. */
  host = (key: string) => {
    const c = [...this.chats.values()].find(c => c.key === key);
    return c ? async (name: string, input: Record<string, unknown>) => (c.halt ? "Not done. The owner stopped this." : c.call ? c.call(name, input, c.h) : "Nothing can be done now: the turn is over.") : null;
  };

  busy(chat: Id) { return !!this.chats.get(chat)?.claude?.busy; }
  /** Counts also before the session has heard of the message. */
  stop(chat: Id) { const c = this.chats.get(chat); if (c?.call) { c.halt = true; c.claude?.stop(); } }

  /** One message and its reply. `prompt` is written once the session's names are known. The caller sees to it that a chat has one turn at a time. */
  async turn(chat: Id, prompt: (h: Handles) => string, call: Call, on: (d: Doing) => void = () => {}): Promise<Reply> {
    const c = this.chats.get(chat) ?? { claude: null, setup: "", key: crypto.randomUUID(), h: new Handles(), call: null, idle: null, halt: false };
    this.chats.set(chat, c);
    if (c.idle) clearTimeout(c.idle);
    let acted = false;
    c.halt = false;
    c.call = (name, input, h) => { acted ||= name !== "look_up"; return call(name, input, h); };
    try {
      for (let again = false; ; again = true) {
        try { return await this.once(chat, c, prompt, on, again); }
        catch (e) {
          // What this session was told can't be known now, so it isn't carried on. If its program ended before anything was done, a fresh one may do better.
          const died = c.claude?.ended ?? true;
          this.forget(chat, c);
          if (again || acted || !died) throw e;
        }
      }
    } finally {
      c.call = null;
      c.idle = setTimeout(() => { void c.claude?.close(); c.claude = null; }, IDLE_MS);
      (c.idle as { unref?: () => void }).unref?.();
    }
  }

  private forget(chat: Id, c: Chat) {
    this.o.store.keep(`session:${chat}`, null);
    void c.claude?.close();
    c.claude = null;
  }

  private async once(chat: Id, c: Chat, prompt: (h: Handles) => string, on: (d: Doing) => void, fresh: boolean): Promise<Reply> {
    const { store } = this.o, now = this.now(), m = this.o.model(), old = fresh ? null : store.kept<Kept | null>(`session:${chat}`, null);
    const quiet = now - (old?.used ?? 0) > COLD_MS;
    const goesOn = !!old && old.build === BUILD && old.model === m.model && old.effort === m.effort && old.size < (quiet ? MIDDLING : LONG);
    const id = goesOn ? old.id : crypto.randomUUID(), h = (c.h = new Handles(goesOn ? structuredClone(old.names) : {}));
    const { text: data, told } = goesOn ? since(store, this.o.around(), h, chat, now, old.told) : opening(store, this.o.around(), h, chat, now);
    const text = [goesOn ? "" : place(chat && h.add("K", chat)), data, prompt(h)].filter(Boolean).join("\n\n");

    const dirs = this.o.dirs(), setup = JSON.stringify([id, m, dirs]);
    if (!c.claude || c.claude.ended || c.setup !== setup) {
      await c.claude?.close();
      const o: ClaudeOptions = { session: id, resume: goesOn, spent: goesOn ? old.spent : 0, model: m.model, effort: m.effort, system: SYSTEM, cwd: this.o.cwd, dirs, tools: { names: TOOLS.map(t => t.name), url: this.o.tools(), key: c.key }, env: this.o.env };
      c.claude = this.o.open?.(o) ?? new Claude(o);
      c.setup = setup;
    }
    if (c.halt) return { text: "", about: [], show: [], stopped: true };
    const began = performance.now();
    let first = 0;
    const t: Turned = await c.claude.say(text, d => { if ("words" in d) { const words = readReply(d.words, h).text; if (!words) return; first ||= performance.now() - began; on({ words }); } else on(d); });
    this.o.log?.({ at: new Date(now).toISOString(), chat: chat ? "topic" : "main", ...m, new: !goesOn, prompt: text.length, ms: Math.round(performance.now() - began), firstWords: Math.round(first), size: t.size, cached: t.cached, fresh: t.fresh, cost: t.cost });
    store.keep(`session:${chat}`, { id, ...m, build: BUILD, names: h.toJSON(), told, size: t.size, used: this.now(), spent: t.spent } satisfies Kept);
    return { ...readReply(t.text, h, true), stopped: t.stopped };
  }

  async close(): Promise<void> {
    await Promise.all([...this.chats.values()].map(c => { if (c.idle) clearTimeout(c.idle); return c.claude?.close(); }));
    this.chats.clear();
  }
}
