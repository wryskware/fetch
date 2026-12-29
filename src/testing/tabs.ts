// A browser with several tabs, as far as `web/alarm.js` uses one: Web Locks, BroadcastChannel, localStorage with its events, Notification, AudioContext,
// focus, and timers on a clock that only moves when a test moves it. Each tab runs its own copy of the page's script. Nothing sounds and nothing is shown.
import { join } from "node:path";

const built = await Bun.build({ entrypoints: [join(import.meta.dir, "../../web/alarm.js")], format: "cjs", target: "browser" });
const script = await built.outputs[0]!.text();

export interface Place { chat: string; id: string }
export interface Choices { notify: boolean; sound: boolean; questions: boolean; work: boolean; briefs: boolean }
interface Alarm {
  choices: Choices; leave(): string; set(some: Partial<Choices>): void; look(): void; watch(f: () => void): void; heard(before: unknown, now: unknown): void; connected(): void;
  notifications(on: boolean): Promise<boolean>; tryNotification(): Promise<boolean>; trySounds(): Promise<boolean>;
}
type Heard = (e: any) => void;
class Target {
  private on = new Map<string, Set<Heard>>();
  addEventListener = (what: string, f: Heard) => { this.on.set(what, (this.on.get(what) ?? new Set()).add(f)); };
  fire(what: string, e: object = {}) { for (const f of this.on.get(what) ?? []) f({ type: what, ...e }); }
}
interface Lock { name: string; shared: boolean; tab: Tab; run: () => unknown; done: (v: unknown) => void; fail: (e: unknown) => void }
interface Timer { at: number; tab: Tab; f: () => void }
export type Note = { title: string; body: string; silent: boolean; tab: Tab; open: boolean; click(): void };

/** `leave` is what the browser says of notifications; "none" is a browser without them, "by name only" one that has them and throws. */
export function browser(o: { leave?: "granted" | "denied" | "default" | "none" | "by name only"; audio?: boolean; kept?: Record<string, string>; /** What the user answers when the browser asks. */ answer?: "granted" | "denied"; /** What this browser has besides, such as a phone's, and how Fetch answers it. */ more?: { navigator?: object; window?: object; globals?: Record<string, unknown>; ask?(path: string, body: any): Promise<unknown> } } = {}) {
  const w = {
    now: 0, tabs: [] as Tab[], notes: [] as Note[], timers: new Set<Timer>(), held: [] as Lock[], queue: [] as Lock[], kept: new Map(Object.entries(o.kept ?? {})), leave: o.leave ?? "granted", answer: o.answer, audio: o.audio ?? true, more: o.more ?? {},
    /** Every moment at which a tab began to sound. */
    sounds: [] as { tab: Tab; at: number }[],
    open: async (first?: unknown, how: { lag?: number; chat?: string } = {}) => { const t = new Tab(w, how); await w.flush(); if (first) { t.hears(first); await w.flush(); } return t; },
    /** Lets all that is ready run. The clock stands. */
    flush: async () => { for (let i = 0; i < 3; i++) await new Promise(r => setImmediate(r)); },
    async pass(ms: number) {
      for (const end = w.now + ms; ;) {
        const next = [...w.timers].filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) { w.now = end; return w.flush(); }
        w.timers.delete(next);
        w.now = next.at;
        next.f();
        await w.flush();
      }
    },
    /** The same news for these tabs, in this order, and then time enough for any call. */
    async news(state: unknown, ...tabs: Tab[]) { for (const t of tabs) t.hears(state); await w.flush(); await w.pass(10_000); },
    /** Notifications that are there now. */
    standing: () => w.notes.filter(n => n.open),
    /** Gives each lock to whoever is first in line for it. */
    grant() {
      for (const l of [...w.queue]) {
        const ahead = w.queue.slice(0, w.queue.indexOf(l)).some(x => x.name === l.name);
        if (ahead || w.held.some(h => h.name === l.name && !(h.shared && l.shared))) continue;
        w.queue.splice(w.queue.indexOf(l), 1);
        w.held.push(l);
        queueMicrotask(async () => { try { l.done(await l.run()); } catch (e) { l.fail(e); } finally { w.held = w.held.filter(h => h !== l); w.grant(); } });
      }
    },
  };
  return w;
}
export type Browser = ReturnType<typeof browser>;

export class Tab {
  view: any = null;
  chat: string;
  alive = true;
  visible = false;
  focused = false;
  /** Whether it was clicked, so that it may sound. */
  clicked = false;
  /** What it said to Fetch about calling for questions, and where clicks on notifications led. */
  claims: boolean[] = [];
  visits: Place[] = [];
  readonly alarm: Alarm;
  private window = new Target();
  private document = new Target();
  private channels: { name: string; target: Target }[] = [];

  constructor(private readonly w: Browser, how: { lag?: number; chat?: string }) {
    const tab = this;
    this.chat = how.chat ?? "";
    w.tabs.push(this);
    class Channel extends Target {
      constructor(readonly name: string) { super(); tab.channels.push({ name, target: this }); }
      postMessage(data: unknown) { for (const t of w.tabs) for (const c of t.channels) if (c.target !== this && c.name === this.name) queueMicrotask(() => { if (t.alive) c.target.fire("message", { data: structuredClone(data) }); }); }
    }
    class Notification extends Target {
      static get permission() { return w.leave === "by name only" ? "granted" : w.leave; }
      static async requestPermission() { if (w.leave === "default" && w.answer) w.leave = w.answer; return Notification.permission; }
      private readonly note: Note;
      constructor(title: string, { body = "", silent = false }: { body?: string; silent?: boolean } = {}) {
        super();
        if (w.leave === "by name only") throw new TypeError("Illegal constructor");
        if (w.leave !== "granted") throw Error("a notification without leave");
        this.note = { title, body, silent, tab, open: true, click: () => this.fire("click") };
        w.notes.push(this.note);
      }
      close() { if (!this.note.open) return; this.note.open = false; queueMicrotask(() => this.fire("close")); }
    }
    class AudioContext extends Target {
      state = "suspended"; currentTime = 0; destination = {};
      private turn(to: string) { if (this.state === to) return; this.state = to; queueMicrotask(() => { if (tab.alive) this.fire("statechange"); }); }
      /** Without a click it waits for one, as Chrome does. */
      resume() { if (!tab.clicked) return new Promise<void>(() => {}); this.turn("running"); return Promise.resolve(); }
      suspend() { this.turn("suspended"); return Promise.resolve(); }
    }
    const level = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
    class AudioNode { gain = level(); frequency = level(); constructor(readonly context: AudioContext) {} connect(to: unknown) { return to; } }
    class OscillatorNode extends AudioNode {
      start() { if (this.context.state !== "running") throw Error("sounded while it was suspended"); if (!w.sounds.some(s => s.tab === tab && s.at === w.now)) w.sounds.push({ tab, at: w.now }); }
      stop() {}
    }
    const request = (name: string, a: any, b?: any) => new Promise((done, fail) => { w.queue.push({ name, shared: b !== undefined && a.mode === "shared", tab, run: b ?? a, done, fail }); w.grant(); });
    const info = (l: Lock) => ({ name: l.name, mode: l.shared ? "shared" : "exclusive" });
    const globals: Record<string, unknown> = {
      addEventListener: this.window.addEventListener, window: { focus: () => this.focus(), ...w.more.window },
      document: { addEventListener: this.document.addEventListener, get visibilityState() { return tab.visible ? "visible" : "hidden"; }, hasFocus: () => tab.focused },
      navigator: { locks: { request, query: async () => ({ held: w.held.map(info), pending: w.queue.map(info) }) }, ...w.more.navigator },
      localStorage: {
        getItem: (k: string) => w.kept.get(k) ?? null,
        setItem: (k: string, v: string) => { w.kept.set(k, v); for (const t of w.tabs) if (t !== tab) queueMicrotask(() => { if (t.alive) t.window.fire("storage", { key: k, newValue: v }); }); },
        removeItem: (k: string) => { w.kept.delete(k); for (const t of w.tabs) if (t !== tab) queueMicrotask(() => { if (t.alive) t.window.fire("storage", { key: k, newValue: null }); }); },
      },
      setTimeout: (f: () => void, ms = 0) => { const t: Timer = { at: w.now + ms + (how.lag ?? 0), tab, f }; w.timers.add(t); return t; }, clearTimeout: (t: Timer) => { w.timers.delete(t); },
      BroadcastChannel: Channel, Notification: w.leave === "none" ? undefined : Notification,
      ...(w.audio ? { AudioContext, OscillatorNode, GainNode: AudioNode, BiquadFilterNode: AudioNode } : { AudioContext: undefined }), ...w.more.globals,
    };
    const module = { exports: {} as { alarm(o: object): Alarm } };
    new Function("module", "exports", ...Object.keys(globals), script)(module, module.exports, ...Object.values(globals));
    this.alarm = module.exports.alarm({ view: () => this.view, chat: () => this.chat, titleOf: (id: string) => `the ${id}`, visit: (p: Place) => { this.visits.push(p); }, tell: (on: boolean) => { this.claims.push(on); }, ask: w.more.ask });
    this.alarm.connected();
  }
  /** Whether Fetch takes it that this page calls for questions. */
  get says() { return this.claims.at(-1) ?? false; }

  /** Fetch pushes how it is now. */
  hears(state: unknown) { const before = this.view; this.view = state; this.alarm.heard(before, state); }
  /** The connection is back after it was lost. What was said over the old one counts no more. */
  reconnects(state: unknown) { this.claims = []; this.alarm.connected(); this.hears(state); }
  click() { this.clicked = true; for (const e of ["pointerdown", "pointerup", "click"]) this.window.fire(e); }
  /** The user looks at this tab. */
  focus() {
    for (const t of this.w.tabs) if (t !== this && t.focused) t.blur();
    this.visible = this.focused = true;
    this.document.fire("visibilitychange");
    this.window.fire("focus");
  }
  /** Another window has the keyboard; this one may still be seen. */
  blur() { this.focused = false; this.window.fire("blur"); }
  shows(chat: string) { this.chat = chat; this.alarm.look(); }
  /** It is closed: its locks, timers and channels end with it. */
  close() {
    this.window.fire("pagehide");
    this.alive = this.focused = this.visible = false;
    this.channels = [];
    for (const t of [...this.w.timers]) if (t.tab === this) this.w.timers.delete(t);
    this.w.held = this.w.held.filter(l => l.tab !== this);
    this.w.queue = this.w.queue.filter(l => l.tab !== this);
    this.w.grant();
  }
}
