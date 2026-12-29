//! The few things of Bun and Node that Fetch uses, made of what a browser has, so that the program itself runs in the page. Files are kept in memory.
//! Every module here stands for one of theirs; `build.ts` puts them in their place.

// ---- files ----

interface Kept { bytes: Uint8Array<ArrayBuffer>; mtimeMs: number }
const files = new Map<string, Kept>(), enc = new TextEncoder(), dec = new TextDecoder();
const none = (path: string) => Object.assign(Error(`ENOENT: ${path}`), { code: "ENOENT" });
const at = (path: string) => { const f = files.get(path); if (!f) throw none(path); return f; };
const isDir = (path: string) => { const p = path.replace(/\/$/, "") + "/"; for (const f of files.keys()) if (f.startsWith(p)) return true; return false; };
export const constants = { O_RDONLY: 0, O_NONBLOCK: 0, COPYFILE_FICLONE: 0 };
export const existsSync = (path: string) => files.has(path) || isDir(path);
export const mkdirSync = () => undefined;
export const chmodSync = () => {};
export const accessSync = () => {};
export const symlinkSync = () => {};
export const readlinkSync = (path: string) => { throw none(path); };
export const rmdirSync = () => {};
export const realpathSync = (path: string) => path;
export function writeFileSync(path: string, what: string | Uint8Array) { files.set(path, { bytes: new Uint8Array(typeof what === "string" ? enc.encode(what) : what), mtimeMs: Date.now() }); }
export function readFileSync(path: string, how?: unknown): any { const { bytes } = at(path); return how ? dec.decode(bytes) : Buffer.from(bytes); }
export const renameSync = (from: string, to: string) => { files.set(to, at(from)); files.delete(from); };
export function statSync(path: string) {
  const f = files.get(path);
  if (!f && !isDir(path)) throw none(path);
  return { isFile: () => !!f, isDirectory: () => !f, isSymbolicLink: () => false, mode: 0, size: f?.bytes.length ?? 0, mtimeMs: f?.mtimeMs ?? 0, mtime: new Date(f?.mtimeMs ?? 0) };
}
export const lstatSync = statSync;
export const unlinkSync = (path: string) => { if (!files.delete(path)) throw none(path); };
export const rmSync = (path: string) => { files.delete(path); };
export const readdirSync = (path: string): string[] => { if (!isDir(path)) throw none(path); const p = path + "/"; return [...new Set([...files.keys()].filter(f => f.startsWith(p)).map(f => f.slice(p.length).split("/")[0]!))]; };
// Nothing here follows a file while it is written.
export const openSync = (path: string) => { throw none(path); };
export const readSync = () => 0;
export const closeSync = () => {};

export const mkdir = async () => undefined;
export const readdir = async (path: string) => { throw none(path); };
export const stat = async (path: string) => statSync(path);
export const rename = async (from: string, to: string) => renameSync(from, to);
export const chmod = async () => {};
export const unlink = async (path: string) => unlinkSync(path);
export const rm = async (path: string) => { files.delete(path); };
export const copyFile = async (from: string, to: string) => { files.set(to, { ...at(from) }); };
export const open = async (path: string) => { const { bytes } = at(path); return { chmod: async () => {}, stat: async () => statSync(path), readFile: async () => bytes, close: async () => {} }; };

export const homedir = () => "/home/you";

// ---- Buffer: only bytes, and what turns them into text ----

class Bytes extends Uint8Array<ArrayBuffer> {
  static override from(v: any): any { return new Bytes(typeof v === "string" ? enc.encode(v) : v); }
  override toString(how?: string) { return how === "latin1" ? [...this].map(b => String.fromCharCode(b)).join("") : dec.decode(this); }
}
const Buffer = Bytes;

// ---- sums ----

const K = new Uint32Array(64), H = new Uint32Array(8);
for (let n = 2, i = 0; i < 64; n++) {
  let prime = true;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
  if (!prime) continue;
  const part = (x: number) => ((x - Math.floor(x)) * 2 ** 32) >>> 0;
  if (i < 8) H[i] = part(Math.sqrt(n));
  K[i++] = part(Math.cbrt(n));
}
/** SHA-256. The browser's own can only be waited for, and Fetch doesn't wait for one. */
export function sha256(m: Uint8Array): string {
  const len = m.length, b = new Uint8Array(((len + 72) >> 6) << 6), v = new DataView(b.buffer), h = H.slice(), w = new Uint32Array(64), rot = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  b.set(m); b[len] = 0x80; v.setUint32(b.length - 8, Math.floor(len / 2 ** 29)); v.setUint32(b.length - 4, (len << 3) >>> 0);
  for (let o = 0; o < b.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) { const x = w[i - 15]!, y = w[i - 2]!; w[i] = w[i - 16]! + (rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)) + w[i - 7]! + (rot(y, 17) ^ rot(y, 19) ^ (y >>> 10)); }
    let [p, q, r, s, e, f, g, z] = h as unknown as number[] as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t = (z + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) | 0, u = ((rot(p, 2) ^ rot(p, 13) ^ rot(p, 22)) + ((p & q) ^ (p & r) ^ (q & r))) | 0;
      z = g; g = f; f = e; e = (s + t) | 0; s = r; r = q; q = p; p = (t + u) | 0;
    }
    [p, q, r, s, e, f, g, z].forEach((x, i) => { h[i] = h[i]! + x; });
  }
  return [...h].map(x => x.toString(16).padStart(8, "0")).join("");
}
export function createHash(_: string) {
  let all: Uint8Array[] = [];
  const sum = { update(v: string | Uint8Array) { all.push(typeof v === "string" ? enc.encode(v) : v); return sum; }, digest: (_: "hex") => { const whole = new Uint8Array(all.reduce((n, a) => n + a.length, 0)); let o = 0; for (const a of all) { whole.set(a, o); o += a.length; } return sha256(whole); } };
  return sum;
}
export const randomUUID = () => crypto.randomUUID();
export const randomBytes = (n: number) => Bytes.from(crypto.getRandomValues(new Uint8Array(n)));
export const randomInt = (from: number, to: number) => from + Math.floor(Math.random() * (to - from));
// Notifications to a phone are Fetch's on a computer. The page has nobody to send them to.
const unsent = (): never => { throw Error("Nothing is sent from here."); };
export const createECDH = unsent, createPrivateKey = unsent, createCipheriv = unsent, hkdfSync = unsent, sign = unsent;

// ---- Bun and process ----

type Handler = (req: Request) => Promise<Response>;
/** What `Bun.serve` was given: the page's requests go straight to it. */
export let handler: Handler = async () => new Response(null, { status: 503 });
const Bun = {
  serve(o: { fetch: (req: Request, server: unknown) => Promise<Response> }) { const server = { port: PORT, stop() {} }; handler = req => o.fetch(req, server); return server; },
  sleep: (ms: number) => new Promise(r => setTimeout(r, ms)),
  sleepSync() {},
  hash: (s: string) => BigInt("0x" + sha256(enc.encode(s)).slice(0, 16)),
  CryptoHasher: class { constructor(how: string) { return createHash(how) as never; } },
  file: (path: string, o?: { type?: string }) => new Blob(files.has(path) ? [at(path).bytes] : [], { type: o?.type ?? "" }),
  spawn() { throw Error("Nothing is started here."); },
};
export const PORT = 4700;
Object.assign(globalThis, { Bun, Buffer, process: { env: { HOME: homedir() }, platform: "browser", pid: 1, on() {} } });
