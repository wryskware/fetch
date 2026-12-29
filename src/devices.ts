//! The browsers on the user's other devices that were signed in. Each gets a token of its own, for a code that was made in a browser that is in already.
//! So one that is lost can be signed out alone, and the page's key never leaves this computer. Fetch keeps only what tells a token apart, not the token.
import { createHash, randomBytes, randomInt } from "node:crypto";
import type { Store } from "./store/store";

export interface Device {
  id: string;
  /** The token's hash. */
  mark: string;
  /** "Chrome on Linux", from what the browser says of itself, with the computer's own name before it when that is known. */
  name: string;
  since: number;
  /** When it was last here, to some minutes. */
  seen: number;
}

/** How long a code can be used, how many wrong ones are let through before all are void, and its signs, without those that look alike. */
const MINUTES = 15, TRIES = 10, SIGNS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const first = (agent: string, names: [RegExp, string][]) => names.find(([r]) => r.test(agent))?.[1];
export function nameOf(agent: string): string {
  const what = first(agent, [[/Edg\w*\//, "Edge"], [/OPR\//, "Opera"], [/Firefox\/|FxiOS/, "Firefox"], [/Chrom(e|ium)\/|CriOS/, "Chrome"], [/Safari\//, "Safari"]]) ?? "A program";
  const on = first(agent, [[/iPhone/, "an iPhone"], [/iPad/, "an iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS X|Macintosh/, "a Mac"], [/Linux|X11/, "Linux"]]);
  return on ? `${what} on ${on}` : what;
}

/** What Tailscale calls the device at one of its addresses, "" when it can't say. */
export async function tailscaleName(address: string): Promise<string> {
  if (!/^[\da-f.:]+$/i.test(address)) return "";
  try {
    const p = Bun.spawn(["tailscale", "whois", "--json", address], { stdout: "pipe", stderr: "ignore", timeout: 2000 }), name = JSON.parse(await new Response(p.stdout).text()).Node.ComputedName;
    return typeof name === "string" ? name.slice(0, 60) : "";
  } catch { return ""; }
}

export class Devices {
  #codes = new Map<string, number>();
  #missed = 0;
  constructor(private store: Store) {}

  list(): Device[] { return this.store.kept<Device[]>("devices", []); }
  code(): { code: string; minutes: number } {
    const now = this.store.clock(), code = Array.from({ length: 8 }, () => SIGNS[randomInt(SIGNS.length)]).join("");
    for (const [c, until] of this.#codes) if (until <= now) this.#codes.delete(c);
    this.#codes.set(code, now + MINUTES * 60_000);
    this.#missed = 0;
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, minutes: MINUTES };
  }
  /** The new browser's token for a code, which then is used up. */
  enter(typed: string, agent: string): string | null {
    const code = typed.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!code) return null;
    const until = this.#codes.get(code) ?? 0, now = this.store.clock();
    this.#codes.delete(code);
    if (until <= now) {
      if (++this.#missed >= TRIES) this.#codes.clear();
      return null;
    }
    const token = randomBytes(24).toString("base64url");
    this.store.keep("devices", [...this.list(), { id: this.store.db.id(now), mark: hash(token), name: nameOf(agent), since: now, seen: now }]);
    return token;
  }
  /** The computer's name comes a moment after the sign-in, which doesn't wait for it. */
  call(token: string, computer: string): void {
    const mark = hash(token);
    if (computer) this.store.keep("devices", this.list().map(d => (d.mark === mark ? { ...d, name: `${computer}, ${d.name}` } : d)));
  }
  /** Whose token it is. */
  of(token: string): Device | null {
    const mark = token && hash(token), all = this.list(), d = all.find(d => d.mark === mark), now = this.store.clock();
    if (!d) return null;
    if (now - d.seen > 10 * 60_000) this.store.keep("devices", all.map(x => (x === d ? { ...d, seen: now } : x)));
    return d;
  }
  /** With it go the codes that wait: the device may have made one to come back with. */
  signOut(id: string): void { this.#codes.clear(); this.store.keep("devices", this.list().filter(d => d.id !== id)); }
}
