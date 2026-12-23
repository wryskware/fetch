//! The page's server, on this computer only. It pushes what changed as it changes, so the page never has to ask how things stand.
import { randomUUID } from "node:crypto";
import { constants, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { serveTools } from "./assistant/mcp";
import { Another, CHANGES } from "./belongs";
import type { Changes } from "./changes";
import type { Fetch, Part } from "./fetch";
import { fileResponse } from "./files";
import { Page } from "./page";
import { keepPicture, picturesIn, pictureType } from "./pictures";
import { EFFORTS, MODELS, type ModelChoice, type Settings } from "./settings";
import type { Updates } from "./updates";

const WEB = join(import.meta.dir, "..", "web");
const POLICY = "default-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
/** Adobe's own addresses, for a page that has its fonts from there. The second counts the uses, which its terms ask for. */
const WITH_FONTS = `${POLICY}; style-src 'self' https://use.typekit.net https://p.typekit.net; font-src 'self' https://use.typekit.net`;
const headers = {
  "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": POLICY,
};
const MB = 1024 * 1024, MAX_PICTURE = 40 * MB;
/** What a message may weigh, what a pasted picture may, and how many go with one message. */
const MAX_WORDS = 500_000, MAX_PASTE = 20 * MB, MAX_PASTES = 8;

const list = <T extends "string" | "number">(v: unknown, of: T) => (Array.isArray(v) ? v : []).filter(x => typeof x === of).slice(0, 2000) as (T extends "string" ? string : number)[];
const json = (v: unknown, status = 200) => Response.json(v, { status, headers });

/** The key in the page's address, kept so a bookmark goes on working. */
export function pageKey(dir: string): string {
  const path = join(dir, "page.key");
  if (existsSync(path)) return readFileSync(path, "utf8").trim();
  const key = crypto.randomUUID().replaceAll("-", "");
  writeFileSync(path, key + "\n", { mode: 0o600 });
  return key;
}

async function picture(path: string | undefined): Promise<Response> {
  if (!path) return json(null, 404);
  let f;
  try {
    f = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    const info = await f.stat();
    if (!info.isFile() || !info.size || info.size > MAX_PICTURE) return json(null, 404);
    const bytes = new Uint8Array(await f.readFile()), type = pictureType(bytes);
    return type ? new Response(bytes, { headers: { ...headers, "Content-Type": `image/${type === "jpg" ? "jpeg" : type}` } }) : json(null, 415);
  } catch { return json(null, 404); }
  finally { await f?.close(); }
}

export interface PageOptions {
  key: string;
  port: number;
  mode: "live" | "demo";
  /** What the assistant runs on, and how the user changes it. */
  assistant: { now(): ModelChoice; set(args: string): void };
  /** The settings file, for the page to show and change. */
  settings?: Pick<Settings, "state" | "change">;
  /** New versions, and the restart that takes one on. */
  updates?: Pick<Updates, "state" | "restart">;
  /** What else the user should know is not working, "" when all is well. */
  notice?: () => string;
  /** What is new in this version, for whoever has not seen it. */
  changes?: Pick<Changes, "all" | "fresh" | "saw">;
}

export function serve(fetch: Fetch, o: PageOptions) {
  // Read once, so an update of the folder never pairs a newer page with the program that is running.
  const files = new Map(readdirSync(WEB).filter(n => !n.startsWith(".")).map(n => [n === "index.html" ? "/" : `/${n}`, { body: readFileSync(join(WEB, n)), type: Bun.file(n).type }]));
  // A page left open over a restart can tell by this that it is an older one.
  const front = files.get("/")!, page = new Page(fetch), { dir } = fetch.o;
  front.body = Buffer.from(front.body.toString().replace('name="build" content=""', `name="build" content="${o.updates?.state().build ?? ""}"`));

  // ---- pasted pictures ----

  /** Those the page pasted, and only those, may go out with a message. Some from before a restart may still wait in a page's box. */
  const pasted = new Set(existsSync(picturesIn(dir)) ? readdirSync(picturesIn(dir)).map(n => page.idOf(join(picturesIn(dir), n))) : []);
  const attached = (v: unknown): string[] => {
    const ids = [...new Set(Array.isArray(v) ? v : [])];
    if (ids.length > MAX_PASTES) throw Error(`Only ${MAX_PASTES} pictures go with one message.`);
    if (ids.some(id => !pasted.has(id))) throw Error("Fetch no longer has that picture. Remove it and paste it again.");
    return ids.map(id => page.pictures.get(id)!);
  };
  const paste = async (req: Request) => {
    const big = () => json({ error: "That picture is over 20 MB." }, 413);
    if (Number(req.headers.get("content-length")) > MAX_PASTE) return big();
    const bytes = new Uint8Array(await req.arrayBuffer()), type = pictureType(bytes);
    if (bytes.length > MAX_PASTE) return big();
    if (!type) return json({ error: "Fetch takes PNG, JPEG, GIF and WebP pictures." }, 415);
    try {
      const id = page.idOf(keepPicture(dir, bytes, type));
      pasted.add(id);
      return json({ id });
    } catch { return json({ error: "Fetch couldn't keep that picture. Its disk may be full." }, 500); }
  };

  // ---- what is pushed ----

  const own = () => ({ mode: o.mode, update: o.updates?.state(), assistant: o.assistant.now(), models: Object.values(MODELS), efforts: EFFORTS, notice: o.notice?.() ?? "", changes: o.changes?.fresh() ?? [] });
  const parts: Record<Part | "own", () => unknown> = { own, kept: () => page.kept(), live: () => page.live(), doing: () => fetch.underWay() };
  /** The open pages that call the user for questions themselves, by their connection. A page that is gone has none. */
  const calling = new Set<string>(), streams = new Set<string>();
  /** Each page gets the parts that differ from what it has. */
  function events(req: Request): Response {
    let off = () => {};
    const id = randomUUID(), enc = new TextEncoder(), had = new Map<string, string>(), due = new Set<Part | "own">(["own", "kept", "live", "doing"]);
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        let timer: ReturnType<typeof setTimeout> | null = null, told = false;
        const put = (s: string) => { try { c.enqueue(enc.encode(s)); } catch { off(); } };
        const send = () => {
          timer = null;
          const some: string[] = [];
          for (const p of due) { const s = JSON.stringify(parts[p]()); if (had.get(p) !== s) { had.set(p, s); some.push(`"${p}":${s}`); } }
          due.clear();
          // A page of the first version, left open over the change to this one, looks for the version here and loads itself anew.
          if (!told) some.push(`"update":${JSON.stringify(o.updates?.state() ?? null)}`, `"stream":"${id}"`);
          told = true;
          if (some.length) put(`data: {${some.join(",")}}\n\n`);
        };
        // How a task stands depends on questions and on the agents, so both are looked at after a change of either.
        const un = fetch.on(p => { due.add(p); if (p === "kept") due.add("live").add("own"); timer ??= setTimeout(send, p === "doing" ? 60 : 40); });
        const beat = setInterval(() => { put(": \n\n"); due.add("live"); timer ??= setTimeout(send, 40); }, 20_000);
        streams.add(id);
        off = () => { un(); streams.delete(id); calling.delete(id); clearInterval(beat); if (timer) clearTimeout(timer); };
        req.signal.addEventListener("abort", () => { off(); try { c.close(); } catch {} });
        send();
        put("retry: 500\n\n"); // Asks again this soon after losing Fetch, so it is back at once after a restart.
      },
      cancel() { off(); },
    });
    return new Response(stream, { headers: { ...headers, "Content-Type": "text/event-stream" } });
  }

  /** Cookies are shared between ports, so each page has its own. */
  const cookie = () => `fetch_${server.port}`;
  const server: Bun.Server<undefined> = Bun.serve({
    hostname: "127.0.0.1", port: o.port, idleTimeout: 0, maxRequestBodySize: 10 * MAX_PASTE, // Far over what is taken, so a refusal can say why.
    async fetch(req, server) {
      const url = new URL(req.url);
      // A page elsewhere that points a name at this computer has another host; one that posts here has another origin.
      if (req.headers.get("host") !== `127.0.0.1:${server.port}`) return json(null, 403);
      // The assistant's own session, which has a key of its own.
      if (url.pathname === "/assistant") return serveTools(req, fetch.chats.host);
      if (req.method === "GET" && url.pathname === "/enter") {
        if (url.searchParams.get("key") !== o.key) return json(null, 403);
        return new Response(null, { status: 303, headers: { ...headers, Location: "/", "Set-Cookie": `${cookie()}=${o.key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` } });
      }
      if (!(req.headers.get("cookie") ?? "").split(/;\s*/).includes(`${cookie()}=${o.key}`)) return new Response("Open Fetch with the address it printed when it started.", { status: 403, headers });

      if (req.method === "GET") {
        const file = files.get(url.pathname), project = file === front ? fetch.o.settings().adobeFonts : "";
        if (project) return new Response(front.body.toString().replace('name="fonts" content=""', `name="fonts" content="${project}"`), { headers: { ...headers, "Content-Security-Policy": WITH_FONTS, "Content-Type": front.type } });
        if (file) return new Response(file.body, { headers: { ...headers, "Content-Type": file.type } });
        if (url.pathname.startsWith("/picture/")) return picture(page.pictures.get(url.pathname.split("/")[2]!));
        if (url.pathname.startsWith("/file/")) return fileResponse(req, page.fileAt(url.pathname.slice(6)), headers);
        if (url.pathname === "/chat") {
          const id = url.searchParams.get("id") ?? "", said = id && fetch.lastWords(id);
          return json({ id, ...page.lines(id, Number(url.searchParams.get("before")) || undefined), said: said ? { text: said.text, at: said.at, ...page.who(said.agent), ...page.named(said.text) } : null });
        }
        if (url.pathname === "/day") return json(page.day());
        if (url.pathname === "/tidy") return json(await fetch.tidy.look());
        if (url.pathname === "/folders") try { return json(fetch.belongs.look(url.searchParams.get("project") ?? "")); } catch (e) { return json({ error: (e as Error).message }, 404); }
        if (url.pathname === "/changes") return json(o.changes?.all ?? []);
        if (url.pathname === "/settings" && o.settings) return json(o.settings.state());
        if (url.pathname === "/events") return events(req);
        return json(null, 404);
      }
      if (req.method !== "POST" || req.headers.get("origin") !== `http://127.0.0.1:${server.port}`) return json(null, 403);
      const kind = req.headers.get("content-type") ?? "";
      if (url.pathname === "/paste") return /^image\/[\w.+-]+$/.test(kind) ? paste(req) : json(null, 403);
      if (kind !== "application/json") return json(null, 403);
      if (Number(req.headers.get("content-length")) > MAX_WORDS) return json({ error: "That is too long to send." }, 413);
      const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      const s = (k: string) => (typeof b?.[k] === "string" ? (b[k] as string) : "");
      try {
        switch (url.pathname) {
          case "/say": {
            const text = s("text"), pics = attached(b?.pictures);
            if ((!text.trim() && !pics.length) || text.length > 100_000) return json({ error: "Nothing to send, or too long." }, 400);
            void fetch.hear(text, s("table") || null, s("topic"), pics).catch(() => {});
            break;
          }
          case "/pick": fetch.pick(s("id"), { label: s("label"), note: s("note"), pictures: attached(b?.pictures), chat: s("topic"), rev: typeof b?.rev === "number" ? b.rev : undefined }); break;
          case "/close": fetch.dismiss(s("id"), s("topic")); break;
          case "/later": fetch.putOff(s("id")); break;
          case "/back": fetch.bringBack(); break;
          case "/confirm": void fetch.confirm(s("id"), b?.yes === true).catch(() => {}); break;
          case "/stop": await fetch.stop(s("id")); break;
          case "/hush": fetch.hush(s("topic")); break;
          case "/go": await fetch.go(s("agent")); break;
          case "/anew": {
            if (b?.how === "never") { fetch.restarts.forget(s("agent")); break; }
            if (b?.how !== "rest" && b?.how !== "now") return json({ error: "When it should restart is missing." }, 400);
            return json({ ok: true, waits: await fetch.restarts.ask(s("agent"), b?.how === "now") });
          }
          case "/arrange": fetch.tidy.arrange(b?.order); break;
          case "/folders": {
            const how = CHANGES.find(c => c === b?.do);
            if (!how || typeof b?.path !== "string") throw Error("Fetch doesn't know that change.");
            try { fetch.belongs.change(s("project"), how, s("path"), b?.move === true); } catch (e) { return json({ error: (e as Error).message, moves: e instanceof Another }, 409); }
            // The last folder of a project without topics takes it along.
            return json({ ok: true, now: fetch.store.projects().some(p => p.id === s("project")) ? fetch.belongs.look(s("project")) : null });
          }
          case "/rename": fetch.tidy.rename(s("id"), s("name")); break;
          case "/star": fetch.tidy.star(s("id"), b?.on === true); break;
          case "/clear": return json(await fetch.tidy.clear(list(b?.topics, "string"), list(b?.shells, "number"), typeof b?.at === "number" ? b.at : 0));
          case "/bring": { const r = fetch.tidy.bring(list(b?.topics, "string")); if (!r.ok) throw Error(r.why); break; }
          case "/sit": void fetch.sitDown(b?.asked === true); break;
          case "/model": o.assistant.set(s("args")); fetch.changed(); break;
          case "/alerts": if (b?.on === true && streams.has(s("stream"))) calling.add(s("stream")); else calling.delete(s("stream")); break;
          case "/settings": {
            if (!o.settings) return json(null, 404);
            // What was refused comes with how the file is now, as it may have been changed elsewhere.
            try { o.settings.change(s("mark"), (b?.change ?? {}) as Record<string, unknown>); } catch (e) { return json({ error: (e as Error).message, now: o.settings.state() }, 409); }
            fetch.changed();
            return json({ ok: true, now: o.settings.state() });
          }
          case "/changes": o.changes?.saw(list(b?.titles, "string")); fetch.changed(); break;
          case "/restart":
            if (!o.updates) return json({ error: "The demo doesn't restart. Close it and start it again." }, 409);
            void o.updates.restart().catch(() => {}); // The page is told how it goes with everything else.
            break;
          default: return json(null, 404);
        }
        return json({ ok: true });
      } catch (e) { return json({ error: (e as Error).message }, 409); }
    },
  });
  return { server, /** Whether a page that is open calls the user for questions. */ calls: () => calling.size > 0, url: `http://127.0.0.1:${server.port}/enter?key=${o.key}` };
}
