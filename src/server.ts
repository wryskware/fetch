//! The page's server. It listens on this computer only. For the user's other devices something here passes on what comes to the https address in the
//! settings, such as Tailscale's Serve. It pushes what changed as it changes, so the page never has to ask how things stand.
import { randomUUID } from "node:crypto";
import { constants, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { serveTools } from "./assistant/mcp";
import { Another, CHANGES } from "./belongs";
import type { Changes } from "./changes";
import { type Device, Devices } from "./devices";
import type { Fetch, Part } from "./fetch";
import { fileResponse } from "./files";
import { Page } from "./page";
import { dontWait, edit, go, hold, isPlan, setGoal } from "./plan";
import { Push, type PushOptions } from "./push";
import type { Done } from "./store/types";
import { keepPicture, picturesIn, pictureType } from "./pictures";
import { EFFORTS, MODELS, type ModelChoice, type Settings } from "./settings";
import type { Updates } from "./updates";
import type { Upstream } from "./upstream";

const WEB = join(import.meta.dir, "..", "web");
const POLICY = "default-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
/** Adobe's own addresses, for a page that has its fonts from there. The second counts the uses, which its terms ask for. */
const WITH_FONTS = `${POLICY}; style-src 'self' https://use.typekit.net https://p.typekit.net; font-src 'self' https://use.typekit.net`;
const headers = {
  "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": POLICY,
};
/** What a phone needs to put the page on its Home Screen. It fetches them without being signed in, and there is nothing in them but the name and the icon. */
const OPEN = new Set(["/manifest.webmanifest", "/icon-180.png", "/icon-192.png", "/icon-512.png"]);
const MB = 1024 * 1024, MAX_PICTURE = 40 * MB;
/** What a message may weigh, what a pasted picture may, and how many go with one message. */
const MAX_WORDS = 500_000, MAX_PASTE = 20 * MB, MAX_PASTES = 8;
/** What a browser on another device gets until it is signed in. It loads nothing, and `says` is one of Fetch's own sentences. */
const door = (says: string) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Fetch</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;gap:18px;padding:24px;box-sizing:border-box;background:#0e0c1c;color:#d6d2ee;font:16px/1.55 "Adwaita Sans",Inter,system-ui,sans-serif}main{max-width:25rem}h1{margin:0 0 10px;color:#ff4fd8;font-size:26px}p{margin:0 0 18px}form{display:flex;gap:10px}input{flex:1;min-width:0;padding:9px 13px;font:inherit;font-size:20px;letter-spacing:.09em;text-transform:uppercase;color:inherit;background:#17132c;border:1px solid #3fd8e8;border-radius:11px}button{padding:9px 18px;font:inherit;font-weight:650;color:#0e0c1c;background:#d6d2ee;border:0;border-radius:11px}</style>
<main><h1>Fetch</h1><p>${says}</p><form action="/enter"><input name="code" aria-label="Code" autocomplete="off" autocapitalize="characters" spellcheck="false" autofocus required><button>Sign in</button></form></main></html>`,
  { status: 403, headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" } });

const list = <T extends "string" | "number">(v: unknown, of: T) => (Array.isArray(v) ? v : []).filter(x => typeof x === of).slice(0, 2000) as (T extends "string" ? string : number)[];
/** What was refused goes to the page as a sentence. */
const took = (r: Done<object>) => { if (!r.ok) throw Error(`${r.why[0]!.toUpperCase()}${r.why.slice(1)}.`); };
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
  /** What the computer at an address in the user's own network is called, "" when nobody knows. */
  nameAt?(address: string): Promise<string>;
  /** What the assistant runs on, and how the user changes it. */
  assistant: { now(): ModelChoice; set(args: string): void };
  /** The settings file, for the page to show and change. */
  settings?: Pick<Settings, "state" | "change">;
  /** New versions, and the restart that takes one on. */
  updates?: Pick<Updates, "state" | "restart">;
  /** The other copy new versions come from. */
  upstream?: Pick<Upstream, "reached" | "away">;
  /** What else the user should know is not working, "" when all is well. */
  notice?: () => string;
  /** Calls the user on a phone, also while the page is closed there. */
  push?: Pick<PushOptions, "post" | "gather" | "patience" | "settle" | "again" | "log">;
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
  const paste = async (req: Request, may: () => boolean) => {
    const big = () => json({ error: "That picture is over 20 MB." }, 413);
    if (Number(req.headers.get("content-length")) > MAX_PASTE) return big();
    const bytes = new Uint8Array(await req.arrayBuffer()), type = pictureType(bytes);
    if (!may()) return json(null, 403);
    if (bytes.length > MAX_PASTE) return big();
    if (!type) return json({ error: "Fetch takes PNG, JPEG, GIF and WebP pictures." }, 415);
    try {
      const id = page.idOf(keepPicture(dir, bytes, type));
      pasted.add(id);
      return json({ id });
    } catch { return json({ error: "Fetch couldn't keep that picture. Its disk may be full." }, 500); }
  };

  // ---- what is pushed ----

  const own = () => ({ mode: o.mode, update: o.updates?.state(), assistant: o.assistant.now(), models: Object.values(MODELS), efforts: EFFORTS, notice: o.notice?.() ?? "", changes: o.changes?.fresh() ?? [], push: push ? { key: push.key, used: push.used } : null });
  const parts: Record<Part | "own", () => unknown> = { own, kept: () => page.kept(), live: () => page.live(), doing: () => fetch.underWay(), talk: () => fetch.talk.view() };
  /** The open pages that call the user for questions themselves, by their connection. A page that is gone has none. */
  const calling = new Set<string>();
  /** Every open page: which computer it is on, a way to tell it something, and how lately the user looked at it, 0 until it has said. */
  const streams = new Map<string, { place: string; tell(v: object): void; looked: number; /** The chat in front of the user, null for none. */ chat: string | null }>();
  /** What waits to hear that a page went where it was sent. */
  const sent = new Map<string, () => void>();
  /** When somebody last gave a sign in a chat that was in front, counted, whatever page it was and wherever that is now. */
  const signs = new Map<string, number>();
  let glances = 0, given = 0;
  /** Sends the page on one computer that was looked at last to a topic. Says whether it went: one that sleeps doesn't, and then the user needs another. */
  function sendTo(topic: string, place: string): Promise<boolean> {
    const page = [...streams.values()].filter(p => p.place === place && p.looked).sort((a, b) => b.looked - a.looked)[0], id = randomUUID();
    if (!page) return Promise.resolve(false);
    return new Promise(done => {
      const over = (went: boolean) => { sent.delete(id); clearTimeout(late); done(went); }, late = setTimeout(over, 1500, false);
      sent.set(id, () => over(true));
      page.tell({ show: topic, sent: id });
    });
  }
  /** Ends the pages that are no longer let in. */
  const looks = new Set<() => void>();
  /** Each page gets the parts that differ from what it has, for as long as it is let in. */
  function events(req: Request, place: string, may: () => boolean): Response {
    let off = () => {};
    const id = randomUUID(), enc = new TextEncoder(), had = new Map<string, string>(), due = new Set<Part | "own">(["own", "kept", "live", "doing", "talk"]);
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        let timer: ReturnType<typeof setTimeout> | null = null, told = false;
        const put = (s: string) => { try { c.enqueue(enc.encode(s)); } catch { off(); } };
        const look = () => { if (!may()) { off(); try { c.close(); } catch {} } };
        const send = () => {
          timer = null;
          if (!may()) return look();
          const some: string[] = [];
          for (const p of due) { const s = JSON.stringify(parts[p]()); if (had.get(p) !== s) { had.set(p, s); some.push(`"${p}":${s}`); } }
          due.clear();
          // A page of the first version, left open over the change to this one, looks for the version here and loads itself anew.
          if (!told) some.push(`"update":${JSON.stringify(o.updates?.state() ?? null)}`, `"stream":"${id}"`);
          told = true;
          if (some.length) put(`data: {${some.join(",")}}\n\n`);
        };
        // How a task stands depends on questions and on the agents, so both are looked at after a change of either.
        const un = fetch.on(p => { due.add(p); if (p === "kept") due.add("live").add("own"); timer ??= setTimeout(send, p === "doing" || p === "talk" ? 60 : 40); });
        // With nothing in it, it says that the line still holds: a page that has heard one and then no more takes the stream up anew.
        const beat = setInterval(() => { if (!may()) return look(); put("data: {}\n\n"); due.add("live"); timer ??= setTimeout(send, 40); }, 20_000);
        streams.set(id, { place, tell: v => put(`data: ${JSON.stringify(v)}\n\n`), looked: 0, chat: null });
        looks.add(look);
        off = () => { un(); looks.delete(look); streams.delete(id); fetch.talk.watch(id, ""); calling.delete(id); clearInterval(beat); if (timer) clearTimeout(timer); };
        req.signal.addEventListener("abort", () => { off(); try { c.close(); } catch {} });
        send();
        put("retry: 500\n\n"); // Asks again this soon after losing Fetch, so it is back at once after a restart.
      },
      cancel() { off(); },
    });
    return new Response(stream, { headers: { ...headers, "Content-Type": "text/event-stream" } });
  }

  // ---- who may come in ----

  /** Cookies are shared between ports, so each page has its own. */
  const cookie = () => `fetch_${server.port}`, here = () => `http://127.0.0.1:${server.port}`;
  const devices = new Devices(fetch.store);
  const push = o.push && new Push({
    ...o.push, store: fetch.store, dir, view: () => page.kept(), changed: () => fetch.changed(), signs: () => given,
    looks: () => { const fronts = new Set([...streams.values()].map(p => p.chat)); return [...new Set([...signs.keys(), ...[...fronts].filter(c => c !== null)])].map(chat => ({ chat, sign: signs.get(chat) ?? 0, front: fronts.has(chat) })); },
    may: (device, address) => device === "here" || (address === fetch.o.settings().address && devices.list().some(d => d.id === device)),
  }), unheard = push && fetch.on(p => { if (p === "kept") push.heard(); });
  push?.heard();
  /** The settings as the page gets them, with who is signed in. `mine` is the device that asks. */
  const settingsFor = (mine: Device | null) => ({ ...o.settings!.state(), copiesTrouble: page.copiesTrouble, upstream: o.upstream ? { reached: o.upstream.reached, away: o.upstream.away } : null, devices: devices.list().map(({ mark: _, ...d }) => ({ ...d, mine: d.id === mine?.id })), phone: push?.of(mine?.id ?? "here") ?? null });
  const server: Bun.Server<undefined> = Bun.serve({
    hostname: "127.0.0.1", port: o.port, idleTimeout: 0, maxRequestBodySize: 10 * MAX_PASTE, // Far over what is taken, so a refusal can say why.
    async fetch(req, server) {
      const url = new URL(req.url), host = req.headers.get("host"), { address } = fetch.o.settings();
      // A page elsewhere that points a name at this computer has another host; one that posts here has another origin.
      const near = host === `127.0.0.1:${server.port}`, far = !near && !!address && host === new URL(address).host;
      // Tailscale marks what comes from the open internet, where the page must never be. And what was passed on didn't come from this computer, whatever host it names.
      if (req.headers.has("tailscale-funnel-request") || (near && req.headers.has("x-forwarded-for"))) return json(null, 403);
      if (!near && !far) return new Response("Fetch doesn't answer at this address. The one for your other devices is set where Fetch runs, in its Settings.", { status: 403, headers });
      // The assistant's own session, which has a key of its own.
      if (near && url.pathname === "/assistant") return serveTools(req, fetch.chats.host);
      const token = (req.headers.get("cookie") ?? "").split(/;\s*/).find(c => c.startsWith(`${cookie()}=`))?.slice(cookie().length + 1) ?? "";
      const device = far ? devices.of(token) : null, known = near ? token === o.key : !!device;
      /** The computer it came from, "" for this one. A program there and the browser are two devices, so those don't tell. */
      const place = near ? "" : (req.headers.get("x-forwarded-for") ?? "?").split(",")[0]!.trim();
      /** Whether it still is let in. What comes slowly may outlast that. */
      const may = () => near || (fetch.o.settings().address === address && devices.list().some(d => d.id === device?.id));
      const enters = (value: string, how: string) => new Response(null, { status: 303, headers: { ...headers, Location: "/", ...(value && { "Set-Cookie": `${cookie()}=${value}; HttpOnly; ${how}; Path=/; Max-Age=31536000` }) } });
      if (req.method === "GET" && url.pathname === "/enter") {
        if (near) return url.searchParams.get("key") === o.key ? enters(o.key, "SameSite=Strict") : json(null, 403);
        if (known) return enters("", "");
        const given = devices.enter(url.searchParams.get("code") ?? "", req.headers.get("user-agent") ?? "");
        if (given) void o.nameAt?.(req.headers.get("x-forwarded-for") ?? "").then(name => devices.call(given, name)).catch(() => {});
        // It may be opened from a link somewhere, which a strict cookie would not go along with.
        return given ? enters(given, "SameSite=Lax; Secure") : door("That code isn't right, or it was used already or is too old. Make a new one in Fetch's Settings, under “Your other devices”.");
      }
      if (!known && !(req.method === "GET" && OPEN.has(url.pathname))) return near ? new Response("Open Fetch with the address it printed when it started.", { status: 403, headers })
        : req.method === "GET" && url.pathname === "/" ? door("This browser isn't signed in. Where you have Fetch open already, go to Settings, “Your other devices”, and make a code. Type it here, once.") : json(null, 403);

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
        if (url.pathname === "/settings" && o.settings) return json(settingsFor(device));
        if (url.pathname === "/events") return events(req, place, may);
        return json(null, 404);
      }
      if (req.method !== "POST" || req.headers.get("origin") !== (near ? here() : address)) return json(null, 403);
      const kind = req.headers.get("content-type") ?? "";
      if (url.pathname === "/paste") return /^image\/[\w.+-]+$/.test(kind) ? paste(req, may) : json(null, 403);
      if (kind !== "application/json") return json(null, 403);
      if (Number(req.headers.get("content-length")) > MAX_WORDS) return json({ error: "That is too long to send." }, 413);
      const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!may()) return json(null, 403);
      const s = (k: string) => (typeof b?.[k] === "string" ? (b[k] as string) : "");
      /** All that is on one card. A page from before several could be sends one. */
      const ids = (): string[] => (Array.isArray(b?.ids) ? b.ids : [b?.id]).filter((id: unknown) => typeof id === "string" && id);
      try {
        switch (url.pathname) {
          case "/say": {
            const text = s("text"), pics = attached(b?.pictures);
            if ((!text.trim() && !pics.length) || text.length > 100_000) return json({ error: "Nothing to send, or too long." }, 400);
            // As the page showed it: another one may have switched over a moment ago.
            if (b?.direct === true || isPlan(fetch.store.topic(s("topic")))) fetch.talk.say(s("topic"), text, pics); else void fetch.hear(text, s("table") || null, s("topic"), pics).catch(() => {});
            break;
          }
          case "/plan": {
            const on = { card: s("card"), said: s("said"), topic: s("topic"), project: s("project") }, topic = on.card || on.said || on.topic ? fetch.planning.on(on) : fetch.planning.open(on.project);
            // A report asks for nothing: once it is talked about, its card is done with.
            if (on.card && !fetch.store.question(on.card)) fetch.read(ids());
            return json({ ok: true, topic });
          }
          case "/idea": return json({ ok: true, topic: fetch.planning.idea(s("id"), s("do")) });
          case "/line": {
            const text = (k: string) => (typeof b?.[k] === "string" ? (b[k] as string) : undefined);
            took(s("goal") ? setGoal(fetch.store, s("topic"), s("goal")) : edit(fetch.store, s("id"), { text: text("text"), why: text("why"), done: text("done"), ...(typeof b?.gone === "boolean" && { gone: b.gone }) }));
            break;
          }
          case "/handoff":
            took(b?.how === "hold" ? hold(fetch.store, s("id")) : b?.how === "now" ? dontWait(fetch.store, s("id")) : go(fetch.store, s("topic"), ids()));
            if (b?.how !== "hold" && b?.how !== "now") fetch.planning.started(s("topic"));
            fetch.planning.look();
            break;
          case "/talk": fetch.talk.switch(s("topic"), b?.on === true); break;
          case "/pick": fetch.pick(s("id"), { label: s("label"), note: s("note"), pictures: attached(b?.pictures), chat: s("topic"), rev: typeof b?.rev === "number" ? b.rev : undefined }); break;
          case "/read": fetch.read(ids()); break;
          case "/reply": fetch.respond(s("id"), { words: s("text"), pictures: attached(b?.pictures), chat: s("topic") }); fetch.read(ids()); break;
          case "/close": fetch.dismiss(s("id"), s("topic")); break;
          case "/earlier": fetch.stacked.want((Array.isArray(b?.cards) ? b.cards : []).map((c: unknown) => list(c, "string"))); break;
          case "/later": fetch.snooze(ids(), typeof b?.until === "number" ? b.until : undefined); break;
          case "/back": fetch.unsnooze(b?.ids || b?.id ? ids() : undefined); break;
          case "/confirm": void fetch.confirm(s("id"), b?.yes === true).catch(() => {}); break;
          case "/stop": await fetch.stop(s("id")); break;
          case "/hush": fetch.hush(s("topic")); break;
          case "/go": await fetch.go(s("agent"), far); break;
          case "/code":
            if (!address) throw Error("Set the address for your other devices first.");
            return json({ ok: true, address, ...devices.code() });
          case "/signout":
            devices.signOut(s("id"));
            // The one that asks may be the one that goes, and still gets its answer.
            setTimeout(() => { for (const look of looks) look(); }, 50);
            return json({ ok: true, ...(o.settings && { now: settingsFor(device) }) });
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
          case "/archive": return json({ ok: true, stays: await fetch.tidy.archive(s("topic")) });
          case "/bring": { const r = s("line") ? fetch.tidy.bringBack(s("line")) : fetch.tidy.bring(list(b?.topics, "string")); if (!r.ok) throw Error(r.why); break; }
          case "/sit": void fetch.sitDown(); break;
          case "/model": o.assistant.set(s("args")); fetch.changed(); break;
          case "/show": {
            const topic = fetch.store.topic(s("topic"));
            if (!topic) throw Error("There is no such topic.");
            return json({ ok: true, shown: (await sendTo(topic.id, place)) ? 1 : 0 });
          }
          case "/looked": { const p = streams.get(s("stream")); if (p?.place === place) { p.looked = b?.seen === true ? ++glances : p.looked || .5; p.chat = b?.front === true ? s("chat") : null; if (p.chat !== null && b?.still !== true) { signs.set(p.chat, ++given); push?.looked(); } fetch.talk.watch(s("stream"), s("chat")); } break; }
          case "/went": sent.get(s("sent"))?.(); break;
          case "/alerts": if (b?.on === true && streams.has(s("stream"))) calling.add(s("stream")); else calling.delete(s("stream")); break;
          case "/push": {
            if (!push) throw Error("Only the Fetch that is really at work can send to a phone, not the demo.");
            const who = device?.id ?? "here", endpoint = (b?.sub as { endpoint?: unknown } | undefined)?.endpoint;
            if (b?.off === true) push.remove(who);
            else if (b?.try === true) await push.try(who);
            else if (Array.isArray(b?.left)) push.left(who, b.left.filter(n => typeof n === "string"));
            else if (b?.had === true && typeof endpoint === "string" && !push.has(who, endpoint)) return json({ ok: true, lost: true });
            else push.add(who, address, b?.sub, b?.choices, b?.clears === true);
            break;
          }
          case "/settings": {
            if (!o.settings) return json(null, 404);
            // What was refused comes with how the file is now, as it may have been changed elsewhere.
            try { o.settings.change(s("mark"), (b?.change ?? {}) as Record<string, unknown>); } catch (e) { return json({ error: (e as Error).message, now: settingsFor(device) }, 409); }
            setTimeout(() => { for (const look of looks) look(); }, 50);
            fetch.changed();
            return json({ ok: true, now: settingsFor(device) });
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
  return { server, /** Whether a page that is open calls the user for questions. */ calls: () => calling.size > 0, close() { unheard?.(); push?.close(); }, url: `${here()}/enter?key=${o.key}` };
}
