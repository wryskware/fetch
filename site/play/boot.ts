//! Fetch itself, running in a visitor's browser: the program and its demo, with the page's requests handed to it instead of sent. Nothing leaves the page.
import { handler, PORT, writeFileSync } from "./bun";
import { ready } from "./sqlite";
import { demo } from "../../src/demo";
import { Fetch } from "../../src/fetch";
import { serve } from "../../src/server";

const real = window.fetch.bind(window), bytes = async (name: string) => { const r = await real(name); if (!r.ok) throw Error(`${name}: ${r.status}`); return r.arrayBuffer(); };
const HOST = `http://127.0.0.1:${PORT}`, KEY = "here", DIR = "/state";

/** A request as the program would get it over the wire. A browser lets no script set these names on a real one. */
function ask(path: string, o: RequestInit = {}): Promise<Response> {
  const headers = new Headers(o.headers), url = path.startsWith(HOST) ? path : HOST + path, body = new Response(o.body ?? null);
  headers.set("host", `127.0.0.1:${PORT}`); headers.set("origin", HOST); headers.set("cookie", `fetch_${PORT}=${KEY}`);
  return handler({ url, method: o.method ?? "GET", headers, signal: o.signal ?? new AbortController().signal, json: () => body.json(), text: () => body.text(), arrayBuffer: () => body.arrayBuffer() } as unknown as Request);
}

/** What the program pushes, read from its answer as a browser would. */
class Pushes {
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  private over = new AbortController();
  constructor(path: string) { void this.read(path); }
  private async read(path: string) {
    const from = (await ask(path, { signal: this.over.signal })).body!.pipeThrough(new TextDecoderStream()).getReader();
    for (let held = "";;) {
      const { value, done } = await from.read();
      if (done) return;
      const parts = (held + value).split("\n\n");
      held = parts.pop()!;
      for (const p of parts) if (p.startsWith("data: ")) this.onmessage?.({ data: p.slice(6) });
    }
  }
  close() { this.over.abort(); }
}

const own = /^\/(picture|file)\//, made = new Map<string, Promise<string>>();
/** Pictures, films and files are asked for by their address, which no script sees. They get one that holds their bytes. */
function hold(of: { prototype: object }, name: "src" | "href") {
  const { get, set, ...rest } = Object.getOwnPropertyDescriptor(of.prototype, name)!;
  Object.defineProperty(of.prototype, name, { ...rest, get, set(this: Element, to: string) {
    if (!own.test(to)) return set!.call(this, to);
    if (!made.has(to)) made.set(to, ask(to).then(async r => URL.createObjectURL(await r.blob())));
    void made.get(to)!.then(url => set!.call(this, url));
  } });
}

const [wasm, ...shown] = await Promise.all(["sqlite3.wasm", ...FILES.map(f => `demo/${f}`)].map(bytes));
await ready(wasm!);
FILES.forEach((f, i) => writeFileSync(`/app/demo/${f}`, new Uint8Array(shown[i]!)));
writeFileSync("/app/web/index.html", "");

window.fetch = ((path: RequestInfo | URL, o?: RequestInit) => (typeof path === "string" && (path.startsWith("/") || path.startsWith(HOST)) ? ask(path, o) : real(path, o))) as typeof window.fetch;
window.EventSource = Pushes as unknown as typeof EventSource;
hold(HTMLImageElement, "src");
hold(HTMLMediaElement, "src");
hold(HTMLAnchorElement, "href");

const w = demo(DIR);
const fetch = new Fetch({ store: w.store, agents: w.agents, dir: DIR, settings: w.settings, sort: w.sort, readable: w.readable, chats: { tools: () => `${HOST}/assistant`, open: w.open as never } });
serve(fetch, { key: KEY, port: PORT, mode: "demo", assistant: w.assistant, settings: w.file, notice: w.notice });
fetch.start();
// The page's own script begins once there is somebody to answer it.
await import(new URL("app.js", location.href).href);
parent.postMessage("fetch is here", location.origin);

declare const FILES: string[];
