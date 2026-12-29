//! Calls the user on a phone, also while the page is closed there: Web Push. The browser on the phone gives an address at its maker's service, and what is
//! sent to it is encrypted for that one browser (RFC 8291), so Apple or Google pass on something they can't read. What to call for, and in which words, are the
//! page's own rules (`web/alerts.js`).
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error the page is plain JavaScript, without types
import * as alerts from "../web/alerts.js";
import type { Store } from "./store/store";

interface Call { id: string; kind: string; topic: string; chat: string; text: string; at: number; told?: string }
export interface Choices { questions: boolean; work: boolean; briefs: boolean; /** Whether what was settled elsewhere is taken away at once. */ clear: boolean }
/** One browser that wants to be called. `device` is whom it was signed in as, at `address`; "here" is this computer. */
interface Phone { device: string; address: string; endpoint: string; p256dh: string; auth: string; choices: Choices; trouble: string; /** Its program can take notifications away. */ clears?: boolean }
/** A notification a phone was sent, by its number, with what it was for and the last sign that somebody was at a page by then. */
interface Shown { n: string; what: Pick<Call, "id" | "kind" | "chat">[]; sign: number; /** The run of Fetch it was sent in: each counts the signs anew. */ run: string; at: number; /** It only told of what was settled, and stays because Apple's browsers don't close it. */ clear?: boolean }
/** What the page shows, as far as calls go. */
interface View { topics: { id: string; title: string }[]; queue?: { id: string }[]; reports?: { id: string }[] }
const { callers, placeOf, pressing, seenIn, standing, wanted, wording } = alerts as {
  callers(v: View): Call[]; placeOf(l: Call[]): { chat: string; id: string }; pressing(x: Call): boolean; seenIn(x: Call, chat: string): boolean; standing(l: Call[], v: View): Call[];
  wanted(x: Call, c: Choices): boolean; wording(l: Call[], titleOf: (id: string) => string): { title: string; body: string };
};

const b64 = (b: Uint8Array | string) => Buffer.from(b).toString("base64url"), bytes = (s: string) => Buffer.from(s, "base64url");

// ---- the protocol ----

/** Whose service an address belongs to. A page can name any address, so only the four that browsers have are taken. */
export function serviceOf(endpoint: string): string {
  let u: URL;
  try { u = new URL(endpoint); } catch { return ""; }
  if (u.protocol !== "https:" || u.port || u.username || u.password) return "";
  return ([[/(^|\.)push\.apple\.com$/, "Apple"], [/^(fcm|android|jmt17)\.googleapis\.com$/, "Google"], [/(^|\.)push\.services\.mozilla\.com$/, "Mozilla"], [/\.notify\.windows\.com$/, "Microsoft"]] as const).find(([r]) => r.test(u.hostname))?.[1] ?? "";
}

/** Every message has this size, so that its length says nothing. The services take 4096 in all. */
const SIZE = 3000;
/** Encrypts for one browser: a new key and salt each time, and the browser's own secret in it. The last two are only for trying it against the RFC's example. */
export function encrypt(words: string, to: { p256dh: string; auth: string }, size = SIZE, own?: { key: Uint8Array; salt: Uint8Array }): Buffer {
  const plain = Buffer.from(words), ecdh = createECDH("prime256v1"), theirs = bytes(to.p256dh), salt = own?.salt ?? randomBytes(16);
  if (own) ecdh.setPrivateKey(own.key); else ecdh.generateKeys();
  const mine = ecdh.getPublicKey(), secret = ecdh.computeSecret(theirs), derive = (from: Uint8Array, s: Uint8Array, info: Uint8Array | string, n: number) => Buffer.from(hkdfSync("sha256", from, s, info, n));
  const input = derive(secret, bytes(to.auth), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, mine]), 32);
  const c = createCipheriv("aes-128-gcm", derive(input, salt, "Content-Encoding: aes128gcm\0", 16), derive(input, salt, "Content-Encoding: nonce\0", 12));
  const head = Buffer.alloc(21);
  Buffer.from(salt).copy(head);
  head.writeUInt32BE(4096, 16);
  head[20] = mine.length;
  return Buffer.concat([head, mine, c.update(Buffer.concat([plain, Buffer.from([2]), Buffer.alloc(Math.max(0, size - plain.length - 1))])), c.final(), c.getAuthTag()]);
}

/** Fetch's own key pair, by which a service knows that whoever sends is whom the browser gave its address to. */
export function ownKey(dir: string): { d: string; x: string; y: string; pub: string } {
  const path = join(dir, "push.key");
  let d = existsSync(path) ? readFileSync(path, "utf8").trim() : "";
  const ecdh = createECDH("prime256v1");
  if (d) ecdh.setPrivateKey(bytes(d));
  else {
    ecdh.generateKeys();
    d = b64(Buffer.concat([Buffer.alloc(32), ecdh.getPrivateKey()]).subarray(-32));
    writeFileSync(path, d + "\n", { mode: 0o600 });
  }
  const pub = ecdh.getPublicKey();
  return { d, x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)), pub: b64(pub) };
}
/** The signature the services ask for. They want a contact in it, and Apple refuses one on this computer; this one is nobody's, so it tells nothing of the user. */
export function signed(origin: string, key: ReturnType<typeof ownKey>, now: number): string {
  const text = [{ typ: "JWT", alg: "ES256" }, { aud: origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: "https://example.com" }].map(v => b64(JSON.stringify(v))).join(".");
  const k = createPrivateKey({ key: { kty: "EC", crv: "P-256", d: key.d, x: key.x, y: key.y }, format: "jwk" });
  return `vapid t=${text}.${b64(sign("sha256", Buffer.from(text), { key: k, dsaEncoding: "ieee-p1363" }))}, k=${key.pub}`;
}

// ---- who is called, and for what ----

export interface PushOptions {
  store: Store;
  dir: string;
  view(): View;
  /** Whether a browser is still let in. */
  may(device: string, address: string): boolean;
  /** The chats that are in front on some page, or were, each with the number of the last sign that somebody was there. */
  looks(): { chat: string; sign: number; front?: boolean }[];
  /** The number of the last sign so far, of any chat. */
  signs(): number;
  changed(): void;
  log?(line: string): void;
  post?: (url: string, init: RequestInit) => Promise<Response>;
  /** In milliseconds: what comes this close together is one call; how long a page that shows the thing may take to show that somebody is there; and when a service
   * that didn't answer is tried again. */
  gather?: number;
  patience?: number;
  /** How long after something was settled a phone is told to take it away. By then a page on the phone itself has done so. */
  settle?: number;
  /** How old a notification has to be before Apple's browsers are asked to close it. They refuse in the first 30 seconds after it arrived. */
  young?: number;
  again?: number[];
}
interface Waiting { x: Call; sign: number; held: boolean; due: number }
interface Heard { known: string[]; since: number }
const number = () => randomBytes(5).toString("base64url");
const keyOf = (x: Call) => x.told ?? x.id, MOST = 8, DAY = 86_400, KEPT = 40;

export class Push {
  readonly #key: ReturnType<typeof ownKey>;
  #waiting = new Map<string, Waiting>();
  #timers = new Set<ReturnType<typeof setTimeout>>();
  #tokens = new Map<string, { words: string; until: number }>();
  #due = false;
  /** The last sign before the last change, and when Fetch last looked at what there is. */
  #sign = 0;
  #looked = 0;
  #over = new AbortController();
  readonly #run = number();
  constructor(private readonly o: PushOptions) { this.#key = ownKey(o.dir); }

  /** What a browser needs to take part. */
  get key() { return this.#key.pub; }
  /** Without a phone that wants calls nothing here does anything. */
  get used() { return this.#phones().length > 0; }
  #all() { return this.o.store.kept<Phone[]>("phones", []); }
  #phones() { return this.#all().filter(p => this.o.may(p.device, p.address)); }
  #keep(all: Phone[]) { this.o.store.keep("phones", all.filter(p => this.o.may(p.device, p.address))); this.o.changed(); }

  /** What the page on that device shows of it. */
  of(device: string) { return this.#phones().filter(p => p.device === device).map(p => ({ through: serviceOf(p.endpoint), trouble: p.trouble }))[0] ?? null; }

  add(device: string, address: string, sub: unknown, choices: unknown, clears = false): void {
    const s = sub as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null, c = choices as Partial<Choices> | null, { endpoint, keys } = s ?? {};
    if (typeof endpoint !== "string" || endpoint.length > 2000 || !serviceOf(endpoint)) throw Error("Fetch doesn't know the service this browser gets its notifications from.");
    const p256dh = String(keys?.p256dh ?? ""), auth = String(keys?.auth ?? "");
    try { if (bytes(auth).length !== 16 || bytes(p256dh).length !== 65) throw 0; encrypt("", { p256dh, auth }); } catch { throw Error("The browser gave no usable key for its notifications."); }
    if (!this.used) {
      // Snoozed ones call for nothing now, but are there already.
      const v = this.o.view(), since = this.#looked = this.o.store.clock();
      this.#heard({ known: [...callers(v).map(keyOf), ...(v.queue ?? []).map(q => q.id), ...(v.reports ?? []).map(r => r.id)], since });
    }
    const was = this.#all().find(p => p.endpoint === endpoint);
    const now: Phone = { device, address, endpoint, p256dh, auth, choices: { questions: c?.questions !== false, work: c?.work === true, briefs: c?.briefs === true, clear: c?.clear !== false }, clears, trouble: was?.trouble ?? "" };
    // A browser has one address. An older one of the same device is from before it was given a new one.
    if (JSON.stringify(was) !== JSON.stringify(now)) this.#keep([...this.#all().filter(p => p.endpoint !== endpoint && p.device !== device).slice(-19), now]);
  }
  /** Whether this address still counts: a service may have said that it is void, and then the browser has to get another. */
  has(device: string, endpoint: string) { return this.#phones().some(p => p.device === device && p.endpoint === endpoint); }
  remove(device: string): void { this.#keep(this.#all().filter(p => p.device !== device)); }
  async try(device: string): Promise<void> {
    const p = this.#phones().find(p => p.device === device);
    if (!p) throw Error("Notifications are off on this device.");
    const why = await this.#send(p, { title: "This is how Fetch calls you", body: "A tap on it brings you to the place it is about.", place: { chat: "", id: "" }, what: [], n: number() }, true);
    if (why) throw Error(why);
  }

  // ---- what comes ----

  #known(): Heard { return this.o.store.kept<Heard>("phonesHeard", { known: [], since: 0 }); }
  #heard(h: Heard) { this.o.store.keep("phonesHeard", { ...h, known: h.known.slice(-1500) }); }
  /** The state of things may have changed. */
  heard(): void {
    // Of several changes any may have brought the news. The last one counts: a sign from before it could be from before the news, and then the phone has to be called.
    this.#sign = this.o.signs();
    if (this.#due || this.#over.signal.aborted) return;
    this.#due = true;
    this.#later(200, () => { this.#due = false; this.#look(); });
  }
  #look() {
    this.#forget();
    if (!this.used) { this.#waiting.clear(); return; }
    this.#settle();
    this.#looked = this.o.store.clock();
    const { known, since } = this.#known(), had = new Set(known), view = this.o.view(), gather = this.o.gather ?? 3000, open = [...this.#waiting.values()].find(w => !w.held);
    // One that slides into the window of what is shown is old, as the time of a report tells; a question has none, and is there only while it waits.
    const news = callers(view).filter(x => !had.has(keyOf(x)) && !this.#waiting.has(keyOf(x)) && (!x.at || x.at >= since));
    // What comes while others are gathered goes along with them.
    for (const x of news) this.#waiting.set(keyOf(x), { x, sign: this.#sign, held: false, due: open?.due ?? performance.now() + gather });
    if (news.length && !open) this.#later(gather, () => this.#call());
  }
  #call() {
    const view = this.o.view(), looks = this.o.looks(), done: Waiting[] = [], now: Call[] = [];
    for (const w of this.#waiting.values()) {
      if (w.due > performance.now() + 20) continue;
      const shown = looks.filter(l => seenIn(w.x, l.chat));
      if (!this.#stands(w.x, view) || shown.some(l => l.sign > w.sign)) done.push(w);
      // It is on a screen. Whether somebody sits there shows in the next minute; a page that was left open must not keep the phone quiet.
      else if (shown.some(l => l.front) && !w.held) { w.held = true; w.due = performance.now() + (this.o.patience ?? 60_000); this.#later(this.o.patience ?? 60_000, () => this.#call()); }
      else { done.push(w); now.push(w.x); }
    }
    if (!done.length) return;
    for (const w of done) this.#waiting.delete(keyOf(w.x));
    // Kept only now, so that what Fetch was closed over is told afterwards.
    const h = this.#known();
    this.#heard({ known: [...new Set([...h.known, ...done.map(w => keyOf(w.x))])], since: Math.min(this.#looked, ...[...this.#waiting.values()].map(w => w.x.at || Infinity)) });
    for (const p of this.#phones()) {
      const list = now.filter(x => wanted(x, p.choices));
      if (list.length) void this.#tell(p.endpoint, list);
    }
  }

  // ---- what was settled ----

  #shown(endpoint: string): Shown[] { return this.o.store.kept<Record<string, Shown[]>>("phonesShown", {})[endpoint] ?? []; }
  #show(endpoint: string, list: Shown[]) {
    if (this.#phones().some(p => p.endpoint === endpoint)) this.o.store.keep("phonesShown", { ...this.o.store.kept<Record<string, Shown[]>>("phonesShown", {}), [endpoint]: list.slice(-KEPT) });
  }
  /** Of a phone that is gone nothing is kept. */
  #forget() {
    const all = Object.entries(this.o.store.kept<Record<string, Shown[]>>("phonesShown", {})), phones = new Set(this.#phones().map(p => p.endpoint)), stay = all.filter(([e]) => phones.has(e));
    if (stay.length < all.length) this.o.store.keep("phonesShown", Object.fromEntries(stay));
  }
  /** The notifications on this phone that have done their work: all it asked is settled, or, when it asked nothing, all it told is read. A question that was only looked at stays, as the phone is there to remind of it. */
  #done(endpoint: string): string[] {
    const shown = this.#shown(endpoint);
    if (!shown.length) return [];
    const view = this.o.view(), looks = this.o.looks();
    // No card says that a brief was read, only that somebody was where it stands.
    const done = (x: Shown["what"][number], sign: number) => !this.#stands(x, view) || (x.kind === "brief" && looks.some(l => l.sign > sign && seenIn(x as Call, l.chat)));
    return shown.filter(({ what, run, sign: then }) => { const sign = run === this.#run ? then : 0; const asks = what.filter(x => ["question", "hold"].includes(x.kind)); return (asks.length ? asks : what).every(x => done(x, sign)); }).map(s => s.n);
  }
  /** A page on that device says which are still there. One sent a moment ago may not have arrived yet. */
  left(device: string, there: string[]): void {
    for (const p of this.#phones()) if (p.device === device) {
      const shown = this.#shown(p.endpoint), stay = shown.filter(s => there.includes(s.n) || s.at > Date.now() - 20_000);
      if (stay.length < shown.length) this.#show(p.endpoint, stay);
    }
  }
  /** Somebody was at a page, which is all it takes for a brief. */
  looked(): void { if (this.used) this.#settle(); }
  /** Those of them that the phone closes when it is told now. */
  #ripe(p: Phone, by = Date.now()): string[] {
    const shown = this.#shown(p.endpoint), done = this.#done(p.endpoint);
    return serviceOf(p.endpoint) !== "Apple" ? done : done.filter(n => shown.find(s => s.n === n)!.at <= by - this.#young);
  }
  get #young() { return this.o.young ?? 60_000; }
  /** When each phone is to be told, by its address. One that has to wait holds up no other, and a call that failed is not tried again by itself. */
  #settling = new Map<string, number>();
  /** Has the phones take away what was settled. Whatever is settled close together goes with one call.
   *
   * A call has to show something, or the browser takes the page's leave away. Elsewhere the program closes that line again; Apple's browsers refuse that, so there it
   * stays until the next call or until Fetch is opened. So it is sent only when it takes away more than it leaves, which are two, an earlier such line included. */
  #settle() {
    const stays = (p: Phone) => serviceOf(p.endpoint) === "Apple", real = (p: Phone, l: string[]) => this.#shown(p.endpoint).filter(s => l.includes(s.n) && !s.clear).length;
    const enough = (p: Phone, l: string[]) => real(p, l) > 0 && l.length >= (stays(p) ? 2 : 1);
    const which = () => this.#phones().filter(p => p.clears && p.choices.clear !== false && enough(p, this.#done(p.endpoint)));
    for (const p of which()) {
      // When there are enough, but some are too young, it is told once they aren't.
      const now = Date.now(), ages = this.#shown(p.endpoint).filter(s => this.#done(p.endpoint).includes(s.n)).map(s => s.at + this.#young - now).sort((a, b) => a - b);
      const wait = enough(p, this.#ripe(p)) || !stays(p) ? 0 : ages.find(ms => ms > 0 && enough(p, this.#ripe(p, now + ms))) ?? 0;
      const due = now + Math.max(this.o.settle ?? 8000, wait), was = this.#settling.get(p.endpoint);
      if (was && was <= due) continue;
      this.#settling.set(p.endpoint, due);
      this.#later(due - now, () => {
        if (this.#settling.get(p.endpoint) !== due) return;
        this.#settling.delete(p.endpoint);
        const at = which().find(x => x.endpoint === p.endpoint);
        if (!at) return;
        const ripe = this.#ripe(at);
        if (enough(at, ripe)) void this.#clear(at, real(at, ripe), stays(at)); else this.#settle();
      });
    }
  }
  async #clear(p: Phone, many: number, stays: boolean) {
    const n = number(), sign = this.o.signs();
    const why = await this.#send(p, { title: stays ? `${many} settled` : "Settled", body: stays ? "Nothing to do here. This goes with the next one, or when you open Fetch." : "Nothing to do here. This goes away by itself.", place: { chat: "", id: "" }, what: [], n, clear: true, ...(stays && { stays }) }, false);
    if (why === "" && stays) this.#show(p.endpoint, [...this.#shown(p.endpoint), { n, what: [], sign, run: this.#run, at: Date.now(), clear: true }]);
  }

  /** A question that was settled needs no call any more, nor does a report that was read. */
  #stands(x: Pick<Call, "id" | "kind">, view: View) { return standing([x as Call], view).length > 0 && (!["report", "urgent"].includes(x.kind) || !!view.reports?.some(r => r.id === x.id)); }
  /** Every try has the same number: one that seemed to fail may have arrived. */
  async #tell(endpoint: string, list: Call[], time = 0, n = number()): Promise<void> {
    const p = this.#phones().find(p => p.endpoint === endpoint), view = this.o.view(), left = list.filter(x => this.#stands(x, view)), again = this.o.again ?? [30_000, 120_000, 600_000];
    if (!p || !left.length) return;
    const sign = this.o.signs(), what = left.map(({ id, kind, chat }) => ({ id, kind, chat }));
    const why = await this.#send(p, { ...wording(left, id => view.topics.find(t => t.id === id)?.title ?? ""), place: placeOf(left), what: left.length > MOST ? [] : what, n }, left.some(pressing), time < again.length);
    if (why === "" && this.#phones().some(x => x.endpoint === endpoint)) this.#show(endpoint, [...this.#shown(endpoint), { n, what, sign, run: this.#run, at: Date.now() }]);
    if (why === null) this.#later(again[time]!, () => void this.#tell(endpoint, left, time + 1, n));
  }

  /** Gives why it didn't go, "" when it did, and null when it is worth another try. */
  async #send(p: Phone, say: { title: string; body: string; place: object; what: object[]; n: string; clear?: boolean; stays?: boolean }, presses: boolean, more = false): Promise<string | null> {
    const service = serviceOf(p.endpoint), { origin } = new URL(p.endpoint);
    const over = this.#ripe(p), whole = over.length ? { ...say, over } : say;
    let words = JSON.stringify(whole), why = "", gone = false;
    for (let n = say.body.length; Buffer.byteLength(words) > SIZE - 1; n = Math.floor(n * .8)) words = JSON.stringify({ ...whole, title: say.title.slice(0, 200), body: `${say.body.slice(0, n).toWellFormed()}…` });
    try {
      const r = await (this.o.post ?? fetch)(p.endpoint, {
        method: "POST", redirect: "manual", signal: AbortSignal.any([AbortSignal.timeout(15_000), this.#over.signal]), body: new Uint8Array(encrypt(words, p)),
        headers: { Authorization: this.#token(origin), TTL: String(DAY), Urgency: presses ? "high" : "normal", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream" },
      });
      if (!r.ok) {
        const says = (await r.text().catch(() => "")).match(/"reason"\s*:\s*"(\w{1,60})"/)?.[1] ?? "";
        gone = r.status === 404 || r.status === 410;
        // Google said this of an address it had given out a moment before, so once is not enough to forget a phone.
        if ((gone || r.status === 429 || r.status >= 500) && more) return null;
        why = gone ? `${service} no longer knows this device. Switch notifications off and on again.` : `${service} refused the last notification (${[r.status, says].filter(Boolean).join(", ")}).`;
      }
    } catch {
      if (this.#over.signal.aborted) return "";
      if (more) return null;
      why = `Fetch couldn't reach ${service} for the last notification.`;
    }
    if (this.#over.signal.aborted) return "";
    if (why) this.o.log?.(why);
    else if (over.length) this.#show(p.endpoint, this.#shown(p.endpoint).filter(s => !over.includes(s.n)));
    const all = this.#all(), at = all.find(x => x.endpoint === p.endpoint);
    if (at && gone) this.#keep(all.filter(x => x !== at));
    else if (at && at.trouble !== why) this.#keep(all.map(x => (x === at ? { ...x, trouble: why } : x)));
    return why;
  }
  /** Used for hours: Apple wants no new one more than once an hour. */
  #token(origin: string): string {
    const now = Date.now(), t = this.#tokens.get(origin);
    if (t && t.until > now) return t.words;
    const words = signed(origin, this.#key, now);
    this.#tokens.set(origin, { words, until: now + 10 * 3600_000 });
    return words;
  }

  #later(ms: number, does: () => void) {
    const t = setTimeout(() => { this.#timers.delete(t); if (!this.#over.signal.aborted) does(); }, ms);
    t.unref?.();
    this.#timers.add(t);
  }
  close(): void { this.#over.abort(); for (const t of this.#timers) clearTimeout(t); }
}
