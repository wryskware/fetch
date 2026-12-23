// The page's server over real HTTP on a free port: who it opens for, what it gives and takes, and what it pushes. The store is real; the agents and
// the assistant are scripts, and the assistant's calls go over the door it really uses.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { Row } from "./row";
import { pageKey } from "./server";
import { Settings } from "./settings";
import type { Store } from "./store/store";
import { cleanUp, deferred, HOUR, picture, rig, settle, tempHome, until, within, type Turn } from "./testing/page-rig";

afterEach(cleanUp);
type Rig = ReturnType<typeof rig>;
type Page = ReturnType<Rig["open"]>;
const ok = <T extends { ok: boolean }>(r: T) => { if (!r.ok) throw Error(JSON.stringify(r)); return r as Extract<T, { ok: true }>; };
/** Every row there is, whatever the tables are called. */
const everything = (s: Store) => JSON.stringify(s.db.all("select name from sqlite_master where type = 'table' and name not like 'words%' order by name").map(t => [t.name, s.db.all(`select * from "${t.name}"`)]));
const reason = async (r: Response) => ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "";
const held = (topic: string) => ({ who: "fetch" as const, kind: "act" as const, text: "Told Lake survey", about: [topic], data: { state: "asking", do: "tell", why: "Buy it?", detail: "buy it", words: "buy it", act: { do: "tell", topic, words: "", wants: false, doubt: { first: "money", ask: "Buy it?" } } } });

/** A world in which every one of the page's requests has something to do. */
async function busy() {
  const r = rig(), lake = r.topic("Lake survey"), site = r.topic("Site rebuild", {}, "working"), pier = r.topic("Pier"), { store } = r;
  const ask = (text: string) => ok(store.ask(lake.agent, { kind: "look", text, options: [{ label: "A", line: "dark" }], pictures: [shown] })).id, shown = join(r.dir, "moon.png");
  writeFileSync(shown, picture("moon"));
  const [q, shut, late] = [ask("Which blue?"), ask("Which red?"), ask("Which green?")], act = store.say(held(lake.id)).id;
  const started = store.say({ who: "fetch", kind: "act", text: "Started Site rebuild", about: [site.id], data: { state: "done", do: "start", made: site.id, undo: site.id } }).id;
  const p = r.open(), seen = (await (await p.events()).next()).kept.queue[0].pictures[0].id as string;
  await settle();
  const posts: Record<string, object> = { "/later": { id: late }, "/pick": { id: q, label: "A" }, "/close": { id: shut }, "/confirm": { id: act, yes: true }, "/stop": { id: started }, "/go": { agent: lake.agent }, "/anew": { agent: lake.agent, how: "now" }, "/model": { args: "claude-two" }, "/back": {}, "/sit": { asked: true }, "/star": { id: site.id, on: true }, "/rename": { id: site.id, name: "Site, rebuilt" }, "/arrange": { order: [""] }, "/clear": { topics: [pier.id], shells: [], at: r.clock.now + HOUR }, "/bring": { topics: [pier.id] }, "/say": { text: "how is it going?" } };
  return { r, p, lake: lake.id, posts, seen, state: async () => JSON.stringify([everything(store), r.agents.did, r.told, r.kept(), (await (await p.events()).next()).own]) };
}

// ---- 1: only this computer, only with the key ----

test("the key in the address opens the page and is kept in a cookie no script and no other site can use; another key opens nothing", async () => {
  const p = rig().open();
  for (const key of ["", "?key=", "?key=the-ke", "?key=THE-KEY"]) {
    const r = await p.get(`/enter${key}`, { Cookie: "" });
    expect([key, r.status, r.headers.get("set-cookie")]).toEqual([key, 403, null]);
  }
  const r = await fetch(p.url, { redirect: "manual" }), cookie = r.headers.get("set-cookie")!;
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=Strict");
  const page = await p.get(r.headers.get("location")!, { Cookie: cookie.split(";")[0]! }), policy = page.headers.get("content-security-policy");
  expect(page.status).toBe(200);
  // Its own scripts and styles and no others.
  expect(policy).toContain("default-src 'self'");
  expect(policy).not.toContain("unsafe");
});

test("the page's key stays the same over a restart, and only its owner can read it", () => {
  const dir = tempHome(), key = pageKey(dir);
  expect(key.length).toBeGreaterThanOrEqual(32);
  expect(pageKey(dir)).toBe(key);
  expect(pageKey(tempHome())).not.toBe(key);
  expect(statSync(join(dir, "page.key")).mode & 0o077).toBe(0);
});

test("what the page asks for is not given without its cookie, or to a page that reached this computer by another name", async () => {
  const { r, p, seen } = await busy(), port = p.server.port;
  for (const path of ["/", "/app.js", "/chat?id=", "/day", "/tidy", "/events", `/picture/${seen}`, `/file/${seen}`]) {
    for (const [what, headers] of Object.entries({ "no cookie": { Cookie: "" }, "a wrong key": { Cookie: `fetch_${port}=other` }, "another port's cookie": { Cookie: "fetch_1=the-key" }, "a longer key": { Cookie: `fetch_${port}=the-key2` },
      "another host": { Host: "evil.example" }, "another name with the port": { Host: `evil.example:${port}` } } as Record<string, Record<string, string>>)) {
      const got = await p.get(path, headers);
      expect([path, what, got.status]).toEqual([path, what, 403]);
      expect(await got.text()).not.toMatch(/Lake|PNG|import/);
    }
    const good = await p.get(path);
    expect([path, good.status]).toEqual([path, 200]);
    void good.body?.cancel();
  }
  expect(r.told).toEqual([]);
});

test("a request to change something is refused from another origin or host, without the cookie or in another form, and nothing changes; from the page it is done", async () => {
  const { p, posts, state } = await busy(), before = await state(), port = p.server.port;
  const wrong: Record<string, Record<string, string>> = {
    "no cookie": { Cookie: "" }, "a wrong key": { Cookie: `fetch_${port}=other` }, "no origin": { Origin: "" }, "another origin": { Origin: "http://evil.example" }, "a hidden origin": { Origin: "null" }, "another port": { Origin: "http://127.0.0.1:1" },
    "https": { Origin: `https://127.0.0.1:${port}` }, "another host": { Host: "evil.example" }, "both others": { Host: `evil.example:${port}`, Origin: `http://evil.example:${port}` },
  };
  // What a form on another site can send without asking first.
  const forms = Object.fromEntries(["text/plain", "application/x-www-form-urlencoded", "multipart/form-data", ""].map(t => [`as "${t}"`, { "Content-Type": t }]));
  for (const [path, body] of Object.entries(posts)) for (const [what, headers] of Object.entries({ ...wrong, ...forms })) expect([path, what, (await p.post(path, body, headers)).status]).toEqual([path, what, 403]);
  for (const [what, headers] of Object.entries({ ...wrong, ...forms, "as json": { "Content-Type": "application/json" } })) expect(["/paste", what, (await p.paste(picture(), headers)).status]).toEqual(["/paste", what, 403]);
  await settle();
  expect(await state()).toBe(before);
  // The same requests, in the same order, by the page.
  for (const [path, body] of Object.entries(posts)) expect([path, (await p.post(path, body)).status]).toEqual([path, 200]);
  expect(await state()).not.toBe(before);
});

test("nothing but this computer's own address is listened on", async () => {
  const { server } = rig().open();
  // On Linux all of 127.* is this computer; a server that listens everywhere would answer here too.
  const reached = await within("the connection", new Promise<boolean>(done => { const s = connect(server.port!, "127.0.0.2", () => { s.destroy(); done(true); }); s.on("error", () => done(false)); }));
  expect(reached).toBe(false);
});

test("only the page's own files are served, whatever the address says", async () => {
  const p = rig().open(), { server, Cookie } = p;
  for (const path of ["/../package.json", "/%2e%2e/package.json", "/..%2fpackage.json", "/src/server.ts", "/picture/..%2f..%2fetc%2fpasswd", "/picture//etc/passwd"]) {
    // As it stands: `fetch` would tidy the path first.
    const said = await within(path, new Promise<string>((done, no) => { let got = ""; const s = connect(server.port!, "127.0.0.1", () => s.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\nCookie: ${Cookie}\r\nConnection: close\r\n\r\n`)); s.on("data", d => { got += d; if (got.includes("\r\n\r\n")) { s.destroy(); done(got); } }).on("error", no).on("close", () => done(got)); }));
    expect([path, said.split(" ")[1]]).toEqual([path, "404"]);
  }
});

// ---- 2: the assistant's own door ----

const call = (url: string, key: string, name: string, input: object) => fetch(url, { method: "POST", headers: { ...(key && { Authorization: `Bearer ${key}` }), "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }), signal: AbortSignal.timeout(4000) });

test("the assistant's door opens only with its session's key, and does nothing once the turn is over", async () => {
  let key = "", url = "";
  const wrong: number[] = [], turn: Turn = async t => {
    ({ key, url } = t);
    for (const k of ["", "the-key", "undefined", t.key.slice(1)]) wrong.push((await call(t.url, k, "remember", { words: "broken in" })).status);
    await t.tool("remember", { words: "keep the lamps on" });
    return "Noted.";
  };
  const r = rig({ turns: [turn] }), p = r.open();
  expect((await call(`${p.at}/assistant`, "the-key", "remember", { words: "broken in" })).status).toBe(401); // before there is a session
  await p.post("/say", { text: "keep the lamps on" });
  await until("the reply is there", () => r.store.chat("").some(m => m.text === "Noted."));
  expect(wrong).toEqual([401, 401, 401, 401]);
  expect(r.store.wishes().map(w => w.text)).toEqual(["keep the lamps on"]);
  await call(url, key, "remember", { words: "after hours" });
  expect((await fetch(url, { method: "POST", headers: { Cookie: p.Cookie, Origin: p.at, "Content-Type": "application/json" }, body: "{}" })).status).toBe(401);
  expect(r.store.wishes()).toHaveLength(1);
});

// ---- 3: pictures ----

test("a picture is given by the id the page was given, and by nothing else; one that is none by its bytes is not given", async () => {
  const r = rig(), lake = r.topic("Lake survey"), at = (name: string) => join(r.dir, name), real = at("moon.txt"), notes = at("notes.png"), page = at("page.gif"), other = at("other.png");
  writeFileSync(real, picture("moon"));
  writeFileSync(notes, "my secret notes");
  writeFileSync(page, "<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>");
  writeFileSync(other, picture("nobody showed this"));
  ok(r.store.report(lake.agent, { text: "Look.", pictures: [real, notes, page, at("gone.png"), r.dir] }));
  const p = r.open(), [line] = (await p.json(`/chat?id=${lake.id}`)).entries, [shown, ...others] = line.pictures as { id: string }[];
  const good = await p.get(`/picture/${shown!.id}`);
  expect(good.headers.get("content-type")).toBe("image/png");
  expect(good.headers.get("x-content-type-options")).toBe("nosniff");
  expect(new Uint8Array(await good.arrayBuffer())).toEqual(picture("moon"));
  expect(others).toHaveLength(4);
  for (const { id } of [...others, { id: encodeURIComponent(other) }, { id: "made-up" }, { id: "" }]) {
    const no = await p.get(`/picture/${id}`), said = await no.text();
    expect(no.status).toBeGreaterThanOrEqual(400);
    expect(said).not.toMatch(/secret|svg|showed/);
    expect(said).not.toContain(r.dir);
  }
});

test("PNG, JPEG, GIF and WebP are taken by their bytes whatever they are called, kept for the user alone and given back; nothing else is", async () => {
  const r = rig(), p = r.open();
  for (const [head, type, called] of [["\x89PNG\r\n\x1a\n", "image/png", "image/jpeg"], ["\xff\xd8\xff\xe0", "image/jpeg", "image/png"], ["GIF89a", "image/gif", "image/webp"], ["RIFF\x40\0\0\0WEBPVP8 ", "image/webp", "image/gif"]] as const) {
    const sent = picture("", head), before = r.kept(), answer = await (await p.paste(sent, { "Content-Type": called })).text(), [file, ...more] = r.kept().filter(f => !before.includes(f));
    expect(more).toEqual([]);
    expect(answer).not.toContain(r.dir);
    expect(new Uint8Array(readFileSync(file!))).toEqual(sent);
    expect(statSync(file!).mode & 0o077).toBe(0);
    const back = await p.get(`/picture/${JSON.parse(answer).id}`);
    expect(back.headers.get("content-type")).toBe(type);
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(sent);
  }
  const before = r.kept();
  for (const head of ["just words", "<svg xmlns='http://www.w3.org/2000/svg'/>", "RIFF\x40\0\0\0WAVEfmt ", "%PDF-1.7"]) {
    const no = await p.paste(picture("", head));
    expect([head, no.status >= 400, !!(await reason(no))]).toEqual([head, true, true]);
  }
  const big = new Uint8Array(25 * 1024 * 1024);
  big.set(picture());
  expect(await reason(await p.paste(big))).toMatch(/\S/);
  expect(r.kept()).toEqual(before);
});

test("when a picture can't be kept the page is told so, and not where", async () => {
  const r = rig(), p = r.open();
  writeFileSync(join(r.state, "pictures"), "in the way");
  const why = await reason(await p.paste(picture()));
  expect(why).toMatch(/\S/);
  expect(why).not.toContain(r.dir);
});

test("only pictures pasted here go with a message or an answer: any other is refused with a reason, also beside a good one, and nothing is said", async () => {
  const { r, p, posts, seen } = await busy(), { id: mine } = (await (await p.paste(picture("mine"))).json()) as { id: string }, before = everything(r.store);
  expect((await p.get(`/picture/${seen}`)).status).toBe(200); // the page shows it
  for (const pictures of [[seen], [mine, seen], [join(r.dir, "moon.png")], ["made-up"], [null], [{ id: mine }]])
    for (const [path, body] of [["/say", { text: "like this" }], ["/pick", { ...posts["/pick"], note: "like this" }]] as const) {
      const no = await p.post(path, { ...body, pictures });
      expect([path, no.status >= 400, !!(await reason(no))]).toEqual([path, true, true]);
    }
  await settle();
  expect(everything(r.store)).toBe(before);
  expect([r.told, r.agents.did]).toEqual([[], []]);

  expect((await p.post("/pick", { ...posts["/pick"], label: "", pictures: [mine] })).status).toBe(200);
  expect(r.store.question((posts["/pick"] as { id: string }).id)!.settled).toMatchObject({ how: "answered", pictures: r.kept() });
  expect((await p.post("/say", { text: "", pictures: [mine] })).status).toBe(200);
  await until("the assistant has it", () => r.told.length);
  expect(r.told[0]).toContain(r.kept()[0]!);
});

// ---- 4: what is pushed ----

test("a new page gets everything; after that each page gets only the parts that changed, and never one that is as it was", async () => {
  const typing = deferred(), r = rig({ turns: [async t => { t.writes("Nine"); await typing.promise; return "Nine metres."; }] }), lake = r.topic("Lake survey", {}, "working");
  r.store.say({ who: "you", kind: "said", text: "good morning" });
  const p = r.open(), first = await p.events();
  expect(Object.keys(await first.next()).sort()).toEqual(["doing", "kept", "live", "own", "stream", "update"]);
  // Told of a change where there is none, it says nothing of it: what comes next has only what did change.
  const nothing = () => { for (const part of ["kept", "live", "doing"] as const) r.fetch.changed(part); };
  await settle(); // the first look at the agents
  nothing();
  r.agents.set(lake.agent, { line: "Sounding the north shore" });
  const live = await first.next();
  expect(Object.keys(live)).toEqual(["live"]);
  expect(live.live.agents).toMatchObject([{ id: lake.agent, line: "Sounding the north shore" }]);
  nothing();
  const report = ok(r.store.report(lake.agent, { text: "Mapped." })).id, kept = await first.next();
  expect(Object.keys(kept)).toEqual(["kept"]);
  expect(kept.kept.main.entries.at(-1)).toMatchObject({ id: report, who: "report" });
  nothing();
  await p.post("/model", { args: "claude-two" });
  const own = await first.next();
  expect(Object.keys(own)).toEqual(["own"]);
  expect(own.own.assistant.model).toBe("claude-two");

  // A page that opens later has all of it at once, and the first one hears nothing of that.
  const second = await p.events(), whole = await second.next();
  expect(Object.keys(whole).sort()).toEqual(["doing", "kept", "live", "own", "stream", "update"]);
  expect(whole).toMatchObject({ own: own.own, kept: kept.kept, live: live.live });
  await p.post("/say", { text: "how deep is it?" });
  for (const page of [first, second]) expect((await page.till(x => x.doing?.[""]?.words)).doing).toEqual({ "": { what: "writing", words: "Nine" } });
  typing.resolve();
  for (const page of [first, second]) {
    // The reply and the end of the writing come together or one after the other.
    const came = (so: (x: any) => unknown) => page.had.some(so);
    while (!came(x => x.kept?.main.entries.at(-1).text === "Nine metres.") || page.had.findLast(x => x.doing)!.doing[""]) await page.next();
    // No part twice in a row the same.
    for (const part of ["own", "kept", "live", "doing"] as const) {
      const all = page.had.filter(x => part in x).map(x => JSON.stringify(x[part]));
      expect([part, all.filter((x, i) => x === all[i - 1])]).toEqual([part, []]);
    }
  }
});

test("a page that closes is not sent to any more, and the others go on", async () => {
  const r = rig(), lake = r.topic("Lake survey");
  r.store.say({ who: "you", kind: "said", text: "good morning" });
  const p = r.open(), [gone, stays] = [await p.events(), await p.events()];
  await gone.next();
  await stays.next();
  gone.close();
  const { id } = ok(r.store.report(lake.agent, { text: "Mapped." }));
  expect((await stays.till(x => x.kept)).kept.main.entries.at(-1)).toMatchObject({ id });
});

/** What a push says of a line, wherever it stands in it. */
const saysOf = (push: any, id: string): any[] => (Array.isArray(push) ? push.flatMap(x => saysOf(x, id)) : push && typeof push === "object" ? [...(push.id === id ? [push] : []), ...Object.values(push).flatMap(x => saysOf(x, id))] : []);
/** An act that waits for a yes in the chat given, with this many newer lines over it, and the page that has all of it. */
async function waits(chat: "main" | "topic", over: number) {
  const r = rig(), lake = r.topic("Lake survey"), at = Date.now() - 1e6, id = r.store.say({ ...held(lake.id), chat: chat === "main" ? "" : lake.id, at }).id;
  for (let i = 1; i <= over; i++) r.store.say({ who: "you", kind: "said", chat: chat === "main" ? "" : lake.id, text: "words", at: at + i });
  const p = r.open(), page = await p.events(), first = await page.next();
  expect(first.kept.holds).toMatchObject([{ id }]);
  return { r, p, page, id, lake: lake.id };
}

test("a yes takes the act from where it was asked, and the page hears that it is gone and what came of it", async () => {
  const { p, r, page, id, lake } = await waits("topic", 2);
  expect((await p.post("/confirm", { id, yes: true })).status).toBe(200);
  await until("the words went out", () => r.agents.did.length);
  const last = (await page.till(x => x.kept?.recent.some((l: any) => l.state === "done"))).kept;
  expect(last.holds).toEqual([]);
  expect(last.recent.filter((l: any) => l.id === id)).toMatchObject([{ gone: true, topics: [lake] }]);
  expect(last.recent.at(-1)).toMatchObject({ who: "act", state: "done", late: true, in: lake });
  const { entries } = await p.json(`/chat?id=${lake}`);
  expect(entries.map((l: any) => l.state)).toEqual([undefined, undefined, "done"]);
});

for (const [chat, yes, how] of [["main", false, "declined"], ["topic", true, "gone"]] as const)
  test(`an act that has long been waiting in ${chat === "main" ? "the main chat" : "a topic's chat"}, with many lines since, is told as ${how} too`, async () => {
    // The user went back in the chat to it, so it is on the page.
    const { p, page, id } = await waits(chat, 100);
    await p.post("/confirm", { id, yes });
    const { kept } = await page.till(x => x.kept && !x.kept.holds.length);
    // The main chat and the chat of its topic each tell of it, and the same.
    const told = saysOf([kept.main, kept.recent], id);
    expect(told.length).toBeGreaterThan(0);
    for (const l of told) expect(l).toMatchObject(yes ? { gone: true } : { state: "declined" });
  });

// ---- 5: what the page asks for ----

test("a chat comes in parts over the address too, with its agent's last words; a `before` that is no number gives the newest", async () => {
  const r = rig(), lake = r.topic("Lake survey"), at = Date.now() - 1e6, all = Array.from({ length: 50 }, (_, i) => r.store.say({ who: "you", kind: "said", chat: lake.id, text: "words", at: at + i }).id);
  r.agents.lastWords = async () => ({ text: "The lake is mapped.", at });
  const p = r.open(), get = async (before: string) => { const c = await p.json(`/chat?id=${lake.id}${before}`); return { floor: c.floor, ids: c.entries.map((l: any) => l.id), said: c.said?.text }; };
  await until("the agent was read", () => r.fetch.lastWords(lake.id));
  const newest = { floor: at + 10, ids: all.slice(10), said: "The lake is mapped." };
  for (const before of ["", "&before=", "&before=abc", "&before=NaN", "&before=2026-12-22"]) expect([before, await get(before)]).toEqual([before, newest]);
  expect(await get(`&before=${newest.floor}`)).toMatchObject({ floor: 0, ids: all.slice(0, 10) });
});

test("an answer stands in the chat it was given in, names the form that was on the screen, and one that comes too late is refused with a reason", async () => {
  const r = rig(), lake = r.topic("Lake survey"), o = (line: string) => [{ label: "A", line }], q = ok(r.store.ask(lake.agent, { kind: "look", text: "Which blue?", options: o("dark") })).id;
  ok(r.store.revise(q, lake.agent, { options: o("light") }));
  const p = r.open(), pick = (more: object) => p.post("/pick", { id: q, label: "A", topic: lake.id, ...more });
  // The A on the screen was another one.
  expect(await reason(await pick({ rev: 1 }))).toMatch(/\S/);
  expect(r.store.question(q)!.settled).toBeNull();
  expect((await pick({ rev: 2 })).status).toBe(200);
  expect((await p.json(`/chat?id=${lake.id}`)).entries).toMatchObject([{ who: "settled", in: lake.id, question: "Which blue?" }]);
  expect((await p.json("/chat?id=")).entries).toEqual([]);
  expect(r.agents.did).toEqual(["words: A: light"]);
  const late = await pick({ rev: 2, note: "again" });
  expect([late.status >= 400, !!(await reason(late))]).toEqual([true, true]);
  expect((await p.json(`/chat?id=${lake.id}`)).entries).toHaveLength(1);
});

test("what makes no sense is refused with a reason, not dropped and not a crash", async () => {
  const r = rig(), p = r.open();
  for (const [path, body] of [["/say", {}], ["/say", { text: "  " }], ["/say", "no json"], ["/say", "null"], ["/say", { text: 5 }], ["/pick", { id: "none", label: "A" }], ["/close", {}], ["/stop", { id: "none" }]] as const) {
    const { status } = await p.post(path, body);
    expect([path, body, status >= 400 && status < 500]).toEqual([path, body, true]);
  }
  await settle();
  expect(r.told).toEqual([]);
  expect(r.store.after(0)).toEqual([]);
  expect((await p.get("/")).status).toBe(200);
});

test("a restart that waits shows at its agent on the page until it is taken back; one that can't be is refused with a reason", async () => {
  const r = rig(), { agent } = r.topic("Lake survey", {}, "working"), p = r.open(), page = await p.events(), shown = (x: any) => x.live?.agents.find((a: { id: string }) => a.id === agent)?.restarts;
  const anew = (how: string, id = agent) => p.post("/anew", { agent: id, how });
  expect(await (await anew("rest")).json()).toMatchObject({ ok: true, waits: expect.stringContaining("working") });
  await page.till(x => shown(x)?.includes("working"));
  expect((await anew("never")).status).toBe(200);
  await page.till(x => x.live && !shown(x));
  expect(r.agents.did).toEqual([]);
  expect(await (await anew("now")).json()).toMatchObject({ ok: true, waits: "" });
  expect(r.agents.did).toEqual([`restart ${agent}`]);
  r.agents.fails = "Corgi refused";
  for (const [id, why] of [[agent, "Corgi refused"], ["claude:nobody", "ended"], ["", "ended"]] as const) {
    const no = await anew("now", id);
    expect([id, no.status >= 400 && no.status < 500, await reason(no)]).toEqual([id, true, expect.stringContaining(why)]);
  }
});

// ---- 6: the user's own order, and clearing up ----

test("order and stars given by the page are on it after Fetch was closed and opened again; a star on nothing is refused", async () => {
  const dir = tempHome(), first = rig({ dir, file: true }), [h, k] = ["Harbour", "Keyboard"].map(n => first.store.project(n).id) as [string, string], sky = first.topic("Night sky", { project: h }).id, p = first.open();
  first.topic("Tilt", { project: k });
  expect((await p.post("/arrange", { order: [k, "gone", 3, "", h] })).status).toBe(200);
  for (const id of [h, sky]) expect((await p.post("/star", { id, on: true })).status).toBe(200);
  expect(await reason(await p.post("/star", { id: "gone", on: true }))).not.toBe("");
  await first.end();
  const kept = (await (await rig({ dir, file: true }).open().events()).next()).kept;
  expect([kept.order, kept.projects.filter((x: any) => x.star).map((x: any) => x.id), kept.topics.filter((x: any) => x.star).map((x: any) => x.id)]).toEqual([[k, "", h], [h], [sky]]);
});

test("a name given by the page is on it at once, for a topic and a project; one that can't be is refused with a sentence and changes nothing", async () => {
  const r = rig(), [h, k] = ["Harbour", "Keyboard"].map(n => r.store.project(n, `/w/${n}`).id) as [string, string], sky = r.topic("Night sky", { project: h }).id;
  r.topic("Tilt", { project: k });
  const p = r.open(), page = await p.events(), named = (x: any, id: string) => [...x.projects, ...x.topics].find((y: any) => y.id === id), rename = (id: unknown, name: unknown) => p.post("/rename", { id, name });
  await page.next();
  for (const [id, name] of [[sky, "Boat race"], [h, "The <b>port</b>"], [h, "THE <b>PORT</b>"]] as const) {
    expect((await rename(id, name)).status).toBe(200);
    await page.till(x => x.kept && [named(x.kept, id).title, named(x.kept, id).name].includes(name));
  }
  const before = everything(r.store);
  for (const [id, name] of [["gone", "X"], ["", "X"], [undefined, "X"], [h, ""], [h, " \n "], [h, undefined], [h, 7], [sky, ""], [h, "x".repeat(5000)], [sky, "x".repeat(5000)], [h, " keyBOARD "]]) {
    const no = await rename(id, name);
    expect([id, String(name).slice(0, 12), no.status >= 400 && no.status < 500, await reason(no)]).toEqual([id, String(name).slice(0, 12), true, expect.stringMatching(/^[A-Z].+\.$/)]);
  }
  expect(everything(r.store)).toBe(before);
});

test("the look for clearing up names a shell's folder without the way there, and a clearing closes what the page ticked and says what came of it", async () => {
  const r = rig(), lake = r.topic("Lake survey"), site = r.topic("Site rebuild", {}, "working"), p = r.open(), { tabs } = r.agents;
  r.agents.tabs = async () => ({ ...(await tabs.call(r.agents)), shells: [{ pane: 5, folder: "/w/private/harbour" }] }) as any;
  r.clock.now += HOUR;
  const text = await (await p.get("/tidy")).text(), seen = JSON.parse(text);
  expect(seen).toMatchObject({ topics: [{ id: lake.id, tabs: 1 }], shells: [{ pane: 5, place: "harbour" }], busy: 1 });
  expect(text).not.toContain("/w/");
  // What is no list of names or numbers asks for nothing.
  expect(await (await p.post("/clear", { topics: lake.id, shells: ["5"], at: seen.at })).json()).toEqual({ topics: [], tabs: 0, stay: [] });
  expect(await (await p.post("/clear", { topics: [lake.id, site.id], shells: [5] })).json()).toMatchObject({ topics: [] }); // not a word of when it looked
  r.agents.did = [];
  expect(await (await p.post("/clear", { topics: [lake.id, site.id], shells: [5], at: seen.at })).json()).toMatchObject({ topics: [lake.id], tabs: 2, stay: [{ title: "Site rebuild" }] });
  expect(r.agents.did).toEqual([`shut ${lake.agent}`, "shut 5"]);
});

// ---- the settings, and pages that call the user themselves ----

const FILE = { colour: "blue", assistant: { model: "claude-one", effort: "low" }, agents: [{ name: "One", agent: "claude", model: "claude-one", effort: "low", for: "" }, { name: "Two", agent: "claude", model: "claude-two", effort: "low", for: "" }], default: "One", folders: {}, relay: "https://relay.example/in" };
/** Who may not ask, by the headers they come with. */
const strangers = { "no cookie": { Cookie: "" }, "another origin": { Origin: "http://evil.example" }, "no origin": { Origin: "" }, "another host": { Host: "evil.example" }, "a form": { "Content-Type": "text/plain" } };

test("the page gets the settings without the relay's token and changes the version it names; after a change elsewhere it gets how it is now", async () => {
  const dir = tempHome(), path = join(dir, "own", "config.json"), read = () => readFileSync(path, "utf8"), write = (v: unknown) => writeFileSync(path, typeof v === "string" ? v : JSON.stringify(v));
  mkdirSync(join(dir, "own"));
  write(FILE);
  const p = rig({ dir, page: { settings: new Settings(path) } }).open(), drop = { do: "drop-agent", name: "Two" };
  expect((await p.json("/settings")).token).toBe(false);
  writeFileSync(join(dir, "own", "relay-token"), "s3cret-word\n");
  const first = await p.json("/settings");
  expect(first).toMatchObject({ broken: "", relay: FILE.relay, token: true, default: "One" });
  for (const [who, h] of Object.entries(strangers)) {
    expect([who, (await p.post("/settings", { mark: first.mark, change: drop }, h)).status]).toEqual([who, 403]);
    if ("Cookie" in h || "Host" in h) expect([who, (await p.get("/settings", h)).status]).toEqual([who, 403]);
  }
  expect(read()).toBe(JSON.stringify(FILE));
  // Somebody writes in the file meanwhile.
  write({ ...FILE, colour: "red", default: "Two" });
  const there = read(), late = await p.post("/settings", { mark: first.mark, change: { do: "assistant", model: "claude-two", effort: "high" } }), told = await late.text(), { error, now } = JSON.parse(told);
  expect([late.status, error, now.default, now.token]).toEqual([409, expect.stringMatching(/\w/), "Two", true]);
  expect(read()).toBe(there);
  const taken = await p.post("/settings", { mark: now.mark, change: { do: "drop-agent", name: "One" } }), all = await taken.text(), after = JSON.parse(all).now;
  expect([taken.status, after.agents.map((a: { name: string }) => a.name)]).toEqual([200, ["Two"]]);
  expect(JSON.parse(read())).toEqual({ ...FILE, colour: "red", default: "Two", agents: [FILE.agents[1]] });
  expect(after).toEqual(await p.json("/settings")); // so the next change can be made on it
  write("{ broken");
  const broken = await p.post("/settings", { mark: after.mark, change: drop }), words = await broken.text();
  expect([broken.status, JSON.parse(words).now.broken, read()]).toEqual([409, expect.stringMatching(/\w/), "{ broken"]);
  for (const text of [JSON.stringify(first), told, all, words]) expect(text).not.toContain("s3cret-word");
});

test("Fetch's row in Corgi rings for a question only while no open page calls for questions, and a page that comes or goes rings nothing", async () => {
  const r = rig(), lake = r.topic("Lake survey"), p = r.open(), row = new Row(), said: string[][] = [];
  // As `main.ts` does it.
  const tally = () => { const s = row.says(r.fetch.queue().length + r.fetch.holds().length, p.calls()); if (s) said.push(s); };
  r.fetch.on(k => { if (k === "kept") tally(); });
  tally();
  const attention = (s: string[] = []) => s[s.indexOf("--attention") + 1];
  /** Whether a new question makes the row ring. It is settled again after that. */
  const rings = async () => {
    said.length = 0;
    const { id } = ok(r.store.ask(lake.agent, { kind: "look", text: "Which blue?", options: [{ label: "A", line: "dark" }] }));
    await until("the row says so", () => said.length);
    const how = attention(said[0]);
    expect(["none", "needs_input"]).toContain(how!);
    await p.post("/close", { id });
    await until("the row is cleared", () => said.length > 1);
    expect(said.slice(1)).toEqual([["--clear"]]);
    return how === "needs_input";
  };
  const alerts = (body: object, h = {}) => p.post("/alerts", body, h).then(a => a.status), page = await p.events(), stream = ((await page.next()) as { stream?: string }).stream!;
  expect(await rings()).toBe(true); // it is open, and doesn't call
  for (const h of Object.values(strangers)) expect(await alerts({ stream, on: true }, h)).toBe(403);
  for (const body of [{ stream: "someone", on: true }, { stream: "", on: true }, { on: true }, { stream, on: "yes" }]) await alerts(body);
  expect(await rings()).toBe(true);
  expect(await alerts({ stream, on: true })).toBe(200);
  expect(await rings()).toBe(false);
  await alerts({ stream, on: false });
  expect(await rings()).toBe(true);
  await alerts({ stream, on: true });
  // Something waits while the page goes, comes back and goes: none of that is news to Corgi.
  said.length = 0;
  ok(r.store.ask(lake.agent, { kind: "look", text: "Which red?", options: [] }));
  await until("the row says so", () => said.length);
  expect(said.map(attention)).toEqual(["none"]);
  page.close();
  await until("the page is gone", () => !p.calls());
  await alerts({ stream, on: true }); // too late
  expect(p.calls()).toBe(false);
  const second = await p.events();
  await alerts({ stream: ((await second.next()) as { stream?: string }).stream, on: true });
  r.fetch.changed();
  second.close();
  await until("the second page is gone", () => !p.calls());
  r.fetch.changed();
  expect(said).toHaveLength(1);
  ok(r.store.ask(lake.agent, { kind: "look", text: "Which green?", options: [] }));
  await until("the row says so", () => said.length > 1);
  expect(said.map(attention)).toEqual(["none", "needs_input"]);
});
