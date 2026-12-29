// The page's server over real HTTP on a free port: who it opens for, what it gives and takes, and what it pushes. The store is real; the agents and
// the assistant are scripts, and the assistant's calls go over the door it really uses.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import type { Earlier } from "./earlier";
import { Row } from "./row";
import { pageKey } from "./server";
import { Settings } from "./settings";
import type { Store } from "./store/store";
import { cleanUp, deferred, HOUR, openPage, picture, rig, sentSince, settle, tempHome, until, within, type Turn } from "./testing/page-rig";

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
  const [read, answered] = ["Mapped.", "Counted."].map(text => ok(store.report(site.agent, { text })).id);
  const [q, shut, late] = [ask("Which blue?"), ask("Which red?"), ask("Which green?")], act = store.say(held(lake.id)).id;
  const started = store.say({ who: "fetch", kind: "act", text: "Started Site rebuild", about: [site.id], data: { state: "done", do: "start", made: site.id, undo: site.id } }).id;
  const p = r.open(), seen = (await (await p.events()).next()).kept.queue[0].pictures[0].id as string;
  await settle();
  // Fetch copies what is shown in its own time and then notes where the copy is, so until then the state still changes by itself.
  await until("the pictures are copied", () => store.withFiles().every(w => !w.pictures.includes(shown)));
  const posts: Record<string, object> = { "/later": { id: late }, "/pick": { id: q, label: "A" }, "/close": { id: shut }, "/read": { ids: [read] }, "/reply": { id: answered, text: "good" }, "/confirm": { id: act, yes: true }, "/stop": { id: started }, "/go": { agent: lake.agent }, "/anew": { agent: lake.agent, how: "now" }, "/model": { args: "claude-two" }, "/back": {}, "/sit": { asked: true }, "/star": { id: site.id, on: true }, "/rename": { id: site.id, name: "Site, rebuilt" }, "/arrange": { order: [""] }, "/clear": { topics: [pier.id], shells: [], at: r.clock.now + HOUR }, "/bring": { topics: [pier.id] }, "/archive": { topic: pier.id }, "/say": { text: "how is it going?" }, "/talk": { topic: lake.id, on: true } };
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
  expect(Object.keys(await first.next()).sort()).toEqual(["doing", "kept", "live", "own", "stream", "talk", "update"]);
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
  expect(Object.keys(whole).sort()).toEqual(["doing", "kept", "live", "own", "stream", "talk", "update"]);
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

test("a card for the user's hands without choices has Done on the page: that word goes to the agent, with a note behind it, and no option is recorded", async () => {
  const r = rig(), lake = r.topic("Lake survey"), p = r.open(), page = await p.events();
  for (const [note, words] of [["", "Done"], ["  it leaks ", "Done — it leaks"]] as const) {
    const id = ok(r.store.ask(lake.agent, { kind: "chore", text: "Plug in the pump." })).id, shown = (await page.till(x => x.kept?.queue.some((q: any) => q.id === id))).kept.queue[0];
    expect(shown).toMatchObject({ id, options: [{ label: "1", line: "Done" }], done: true });
    expect(r.store.question(id)!.asked.options).toEqual([]);
    expect((await p.post("/pick", { id, label: "1", note, rev: shown.rev, topic: lake.id })).status).toBe(200);
    expect(r.store.question(id)).toMatchObject({ asked: { options: [] }, settled: { how: "answered", option: "", words } });
    expect(r.agents.did.splice(0)).toEqual([`words: ${words}`]);
    // It was said once.
    expect((await p.post("/pick", { id, label: "1" })).ok).toBe(false);
  }
});

const NUMBERED = [{ label: "1", line: "the left plug" }, { label: "2", line: "the right plug" }];
test("a card for the user's hands that goes on from one with choices has Done and nothing of them, and Done is all its agent hears", async () => {
  const r = rig(), lake = r.topic("Lake survey"), p = r.open(), page = await p.events();
  for (const kind of ["direction", "chore"] as const) {
    const first = ok(r.store.ask(lake.agent, { kind, text: "Which plug?", options: NUMBERED, pick: { label: "1", why: "it is nearer" } })).id;
    ok(r.store.closeQuestion(first));
    const id = ok(r.store.ask(lake.agent, { kind: "chore", text: "Pull it.", follows: first })).id, shown = (await page.till(x => x.kept?.queue.some((q: any) => q.id === id))).kept.queue[0];
    expect(shown).toMatchObject({ id, options: [{ label: "1", line: "Done" }], done: true, pick: null });
    expect((await p.post("/pick", { id, label: "2", rev: shown.rev })).ok).toBe(false);
    expect((await p.post("/pick", { id, label: "1", rev: shown.rev })).status).toBe(200);
    expect(r.store.question(id)!.settled).toMatchObject({ how: "answered", option: "", words: "Done" });
    expect(r.agents.did.splice(0)).toEqual(["words: Done"]);
  }
});

test("a chore from before that had taken over choices shows Done after the update, and what is pressed on a page that still shows them is refused, never read as Done", async () => {
  const dir = tempHome(), old = rig({ dir, file: true }), lake = old.topic("Lake survey");
  const ids = [NUMBERED, [{ label: "A", line: "the left plug" }, { label: "B", line: "the right plug" }]].map(options => {
    const first = ok(old.store.ask(lake.agent, { kind: "direction", text: "Which plug?", options })).id;
    ok(old.store.answer(first, { words: "you choose" }));
    old.store.mark(old.store.waiting()[0]!.id, "arrived");
    return ok(old.store.ask(lake.agent, { kind: "chore", text: "Pull it.", options, pick: { label: options[0]!.label, why: "it is nearer" }, follows: first })).id;
  });
  const before = old.page.kept().queue;
  expect(before.map(q => [q.id, q.options.length, "done" in q])).toEqual(ids.map(id => [id, 2, false]));
  await old.end();
  const file = new Database(join(old.state, "fetch.db"));
  file.exec("pragma user_version = 7");
  file.close();
  const r = rig({ dir, file: true }), p = r.open();
  for (const was of before) {
    const now = r.page.kept().queue.find(q => q.id === was.id)!;
    expect(now).toMatchObject({ options: [{ label: "1", line: "Done" }], done: true, pick: null, question: "Pull it." });
    for (const { label } of was.options) for (const note of ["", "it was stuck"]) expect([label, (await p.post("/pick", { id: was.id, label, note, rev: was.rev })).ok, r.store.question(was.id)!.settled]).toEqual([label, false, null]);
    expect(r.agents.did).toEqual([]);
    expect((await p.post("/pick", { id: was.id, label: "1", rev: now.rev })).status).toBe(200);
    expect(r.agents.did.splice(0)).toEqual(["words: Done"]);
  }
});

test("a card for the user's hands with choices, and any other card, shows and takes its own choices only", async () => {
  const r = rig(), lake = r.topic("Lake survey"), p = r.open(), AB = [{ label: "A", line: "the left plug" }, { label: "B", line: "the right plug" }];
  for (const [kind, options] of [["chore", AB], ["look", []], ["direction", []], ["approval", AB]] as const) {
    const id = ok(r.store.ask(lake.agent, { kind, text: "Which plug?", options: [...options] })).id, shown = r.page.kept().queue[0]!;
    expect([kind, shown.options, "done" in shown]).toEqual([kind, [...options], false]);
    expect([kind, (await p.post("/pick", { id, label: "1", note: "so" })).ok, r.store.question(id)!.settled]).toEqual([kind, false, null]);
    expect((await p.post("/pick", { id, ...(options.length ? { label: "B" } : { note: "the right plug" }) })).status).toBe(200);
  }
  // Labels may be numbers, too. Then 1 is that choice.
  const id = ok(r.store.ask(lake.agent, { kind: "chore", text: "Which plug?", options: AB.map((o, i) => ({ ...o, label: String(i + 1) })) })).id;
  expect((await p.post("/pick", { id, label: "1" })).status).toBe(200);
  expect(r.store.question(id)!.settled).toMatchObject({ option: "1", words: "" });
  expect(r.agents.did).toEqual(["words: B: the right plug", "words: the right plug", "words: the right plug", "words: B: the right plug", "words: 1: the left plug"]);
});

test("a reply on a card with several reports goes to the agent once and reads all that were on it, and not one that came since; one that is refused reads none", async () => {
  const r = rig(), lake = r.topic("Lake survey"), p = r.open(), [a, b, since] = ["a", "b", "since"].map(text => ok(r.store.report(lake.agent, { text })).id) as [string, string, string], left = () => r.fetch.reports().map((m: { id: string }) => m.id);
  expect((await p.post("/reply", { id: b, ids: [b, a], text: " ", topic: "" })).status).toBeGreaterThanOrEqual(400);
  expect(left()).toEqual([a, b, since]);
  expect((await p.post("/reply", { id: b, ids: [b, a], text: "Go on south.", topic: "" })).status).toBe(200);
  expect(left()).toEqual([since]);
  await until("the agent has it", () => r.agents.did.length);
  expect(r.agents.did).toEqual(["words: Go on south."]);
});

test("the page puts reports away together, or one with a reply that goes to its agent, and they leave it; a reply that can't be is refused with a reason and changes nothing", async () => {
  const r = rig(), lake = r.topic("Lake survey"), p = r.open(), ids = ["a", "b", "c", "d"].map(text => ok(r.store.report(lake.agent, { text })).id), [a, b, c, d] = ids as [string, string, string, string];
  const page = await p.events(), left = async (n: number) => { const s = await page.till(x => x.kept?.reports.length === n); return s.kept.reports.map((m: any) => m.id); };
  expect(await left(4)).toEqual(ids);
  expect((await p.post("/read", { ids: [a, c] })).status).toBe(200);
  expect(await left(2)).toEqual([b, d]);
  const before = everything(r.store);
  for (const body of [{ id: b, text: " " }, { id: b }, { id: "nobody", text: "good" }, { text: "good" }]) {
    const answer = await p.post("/reply", body);
    expect([body, answer.status >= 400 && answer.status < 500, await reason(answer)]).toEqual([body, true, expect.stringMatching(/\w/)]);
  }
  expect(everything(r.store)).toBe(before);
  expect((await p.post("/reply", { id: b, text: "Go on south.", topic: lake.id })).status).toBe(200);
  expect(await left(1)).toEqual([d]);
  await until("the agent has it", () => r.agents.did.length);
  expect(r.agents.did).toEqual(["words: Go on south."]);
  expect((await p.json(`/chat?id=${lake.id}`)).entries.at(-1)).toMatchObject({ how: "replied", in: lake.id, answer: "Go on south." });
  expect((await p.json("/chat?id=")).entries.filter((e: any) => e.how === "replied")).toEqual([]);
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

test("the page snoozes a question until a time, or without one as an older page does, brings back one or all, and hears of it each time; a snooze that can't be is refused with a reason and changes nothing", async () => {
  const r = rig(), lake = r.topic("Lake survey"), ids = ["a", "b", "c", "d"].map(text => ok(r.store.ask(lake.agent, { kind: "look", text })).id), [a, b, c, d] = ids as [string, string, string, string], { now } = r.clock, until = now + 5 * HOUR;
  const p = r.open(), page = await p.events();
  /** Until when each is snoozed, as the page is told next; one that asks has 0. */
  const told = async (so: (later: number[]) => boolean) => {
    const at = (x: any) => ids.map(id => x.kept?.queue.find((q: any) => q.id === id)?.later);
    return at(await page.till(x => x.kept && so(at(x))));
  };
  const post = async (path: string, body: object) => (await p.post(path, body)).status;
  expect(await told(() => true)).toEqual([0, 0, 0, 0]);
  expect(await post("/later", { id: a, until })).toBe(200);
  expect(await told(l => l[0]! > 0)).toEqual([until, 0, 0, 0]);
  expect(await post("/later", { id: b })).toBe(200);
  const [, chosen] = await told(l => l[1]! > 0);
  expect(chosen).toBeGreaterThan(now);
  expect(await post("/later", { id: c, until })).toBe(200);
  await told(l => l[2]! > 0);

  await p.post("/close", { id: d });
  for (const body of [{ id: a, until: now - 1 }, { id: a, until: now + 400 * 24 * HOUR }, { id: d, until }, { id: d }, { id: "nobody" }, {}]) {
    const answer = await p.post("/later", body);
    expect([body, answer.status >= 400 && answer.status < 500, await reason(answer)]).toEqual([body, true, expect.stringMatching(/\w/)]);
  }
  expect(r.page.kept().queue.map(q => [q.id, q.later]).sort()).toEqual([[a, until], [b, chosen], [c, until]].sort());

  expect(await post("/back", { id: a })).toBe(200);
  expect(await told(l => l[0] === 0)).toEqual([0, chosen, until, undefined]);
  expect(await post("/back", {})).toBe(200);
  expect(await told(l => l[1] === 0)).toEqual([0, 0, 0, undefined]);
});

test("the reports on one card are snoozed together and brought back together; one that was read meanwhile doesn't keep the others, and with none open it is refused with a reason", async () => {
  const r = rig(), lake = r.topic("Lake survey"), p = r.open(), [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map(text => ok(r.store.report(lake.agent, { text })).id) as [string, string, string, string, string], until = r.clock.now + 5 * HOUR;
  const post = async (path: string, body: object) => (await p.post(path, body)).status, later = () => Object.fromEntries(r.page.kept().reports.map(m => [m.id, m.later]));
  expect(await post("/later", { ids: [a, b], until })).toBe(200);
  expect(later()).toEqual({ [a]: until, [b]: until, [c]: 0, [d]: 0, [e]: 0 });
  expect(await post("/read", { ids: [d, e] })).toBe(200);
  expect(await post("/later", { ids: [c, d, "nobody"], until: until + HOUR })).toBe(200);
  expect(later()).toEqual({ [a]: until, [b]: until, [c]: until + HOUR });
  const before = everything(r.store);
  for (const body of [{ ids: [d, e], until }, { ids: [], until }, { ids: [a, b], until: r.clock.now - 1 }]) {
    const answer = await p.post("/later", body);
    expect([body, answer.status >= 400 && answer.status < 500, await reason(answer)]).toEqual([body, true, expect.stringMatching(/\w/)]);
  }
  expect(everything(r.store)).toBe(before);
  expect(await post("/back", { ids: [a, b] })).toBe(200);
  expect(later()).toEqual({ [a]: 0, [b]: 0, [c]: until + HOUR });
  // As a page from before several could be on a card says it: one, and all.
  expect(await post("/later", { id: a, until })).toBe(200);
  expect(await post("/back", { id: c })).toBe(200);
  expect(later()).toEqual({ [a]: until, [b]: 0, [c]: 0 });
  await post("/later", { ids: [b, c], until });
  expect(await post("/back", {})).toBe(200);
  expect(later()).toEqual({ [a]: 0, [b]: 0, [c]: 0 });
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

test("the page archives one topic or hears why it stays, and brings one back by its name or by the line that tells of it, once", async () => {
  const r = rig({ turns: [async t => { const k = /\b(K\d+): [^\n]*Lake survey/.exec(t.text)![1]!; return `about: none\n${await t.tool("archive", { topic: k })}`; }] }), lake = r.topic("Lake survey"), site = r.topic("Site rebuild"), p = r.open(), open = (t: { id: string }) => !r.store.topic(t.id)!.closed;
  const q = ok(r.store.ask(site.agent, { kind: "look", text: "Which blue?", options: [{ label: "A", line: "dark" }] })).id;
  expect(await (await p.post("/archive", { topic: site.id })).json()).toEqual({ ok: true, stays: expect.stringMatching(/\w/) });
  expect([open(site), r.agents.did]).toEqual([true, []]);
  r.fetch.dismiss(q);
  expect(await (await p.post("/archive", { topic: site.id })).json()).toEqual({ ok: true, stays: "" });
  expect([open(site), r.agents.did]).toEqual([false, [`shut ${site.agent}`]]);
  expect((await p.post("/bring", { topics: [site.id] })).status).toBe(200);
  expect(open(site)).toBe(true);
  await p.post("/say", { text: "the lake is finished" });
  await until("the lake is archived", () => !open(lake));
  await r.fetch.idle();
  const line = async () => (await p.json("/chat?id=")).entries.find((l: any) => l.who === "act" && l.do === "archive");
  const { id, bring } = await line();
  expect([bring, (await p.post("/bring", { line: id })).status, open(lake), (await line()).bring]).toEqual([true, 200, true, false]);
  expect(await reason(await p.post("/bring", { line: id }))).not.toBe("");
});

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
  const tally = () => { const s = row.says(r.fetch.asking().length + r.fetch.holds().length, p.calls()); if (s) said.push(s); };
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
  const green = ok(r.store.ask(lake.agent, { kind: "look", text: "Which green?", options: [] })).id;
  await until("the row says so", () => said.length > 1);
  expect(said.map(attention)).toEqual(["none", "needs_input"]);
  // What is snoozed doesn't count in it.
  said.length = 0;
  for (const q of r.fetch.asking()) r.fetch.snooze(q.id, r.clock.now + HOUR);
  await until("the row is cleared", () => said.length);
  expect(said.at(-1)).toEqual(["--clear"]);
  r.fetch.unsnooze(green);
  await until("the row counts it again", () => said.at(-1)![0] !== "--clear");
});

// ---- a program sends the open page to a topic ----

const shown = async (r: Promise<Response>) => { const a = await r; return [a.status, await a.json()]; };
const WENT = [200, { ok: true, shown: 1 }], NONE = [200, { ok: true, shown: 0 }];

test("a page counts as shown only when it says so with the token of that call; a page that sleeps gives none after a while, and can be sent again", async () => {
  const r = rig(), lake = r.topic("Lake survey").id, site = r.topic("Site rebuild").id, p = r.open(), page = await openPage("the page", await p.events(), p.post, true);
  const began = performance.now(), toLake = shown(p.post("/show", { topic: lake })), toSite = shown(p.post("/show", { topic: site }));
  const pushes = [await page.told(), await page.told()], sent = (topic: string) => pushes.find(x => x.show === topic)!.sent;
  expect(pushes.map(x => x.show).sort()).toEqual([lake, site].sort());
  expect(sent(lake)).not.toBe(sent(site));
  for (const body of [{}, { sent: "" }, { sent: "someone" }, { sent: lake }]) await p.post("/went", body);
  await page.went(sent(site));
  expect(await toSite).toEqual(WENT);
  expect(await toLake).toEqual(NONE);
  // It had about a second and a half: not much less, and the program isn't left waiting. The bounds are wide, for a slow computer.
  const took = performance.now() - began;
  expect(took).toBeGreaterThan(1000);
  expect(took).toBeLessThan(3500);
  const again = shown(p.post("/show", { topic: lake }));
  expect(await page.goes()).toBe(lake);
  expect(await again).toEqual(WENT);
});

test("of several pages the one looked at last is sent, then the one before it once that is closed, a page in the background only after those, and one that never said so not at all", async () => {
  const r = rig(), lake = r.topic("Lake survey").id, p = r.open(), open = async (name: string, seen?: boolean) => openPage(name, await p.events(), p.post, seen);
  const first = await open("first", true), second = await open("second", true), behind = await open("behind", false), older = await open("older");
  const pages = [first, second, behind, older];
  /** The page named goes, and no other hears of it. */
  const goes = async (when: string, name: string) => {
    const answer = shown(p.post("/show", { topic: lake })), page = pages.find(x => x.name === name);
    if (page) await page.goes();
    expect([when, await answer]).toEqual([when, page ? WENT : NONE]);
    expect([when, await sentSince(r, pages)]).toEqual([when, Object.fromEntries(pages.map(x => [x.name, x === page ? [lake] : []]))]);
  };
  const close = async (page: typeof first) => {
    // That the server has noticed shows in the pages that call for questions.
    await p.post("/alerts", { stream: page.stream, on: true });
    expect(p.calls()).toBe(true);
    page.line.close();
    await until(`${page.name} is gone`, () => !p.calls());
    pages.splice(pages.indexOf(page), 1);
  };
  await goes("the second was looked at last", "second");
  await first.looked(true);
  await goes("the first was looked at again", "first");
  // To say that it is there takes nothing from a page and gives it nothing.
  await first.looked(false);
  await goes("the first only said that it is there", "first");
  await second.looked(false);
  await goes("the second only said that it is there", "first");
  await close(first);
  await goes("the first is closed", "second");
  await close(second);
  await goes("only one in the background is left", "behind");
  await close(behind);
  await goes("none is left that said so", "");
});

test("a topic that isn't there is refused with a sentence, and a request that isn't the user's own is refused; neither sends a page anywhere", async () => {
  const r = rig(), lake = r.topic("Lake survey").id, p = r.open(), page = await openPage("the page", await p.events(), p.post, true);
  for (const body of [{ topic: "none" }, { topic: "" }, {}, { topic: 5 }]) {
    const no = await p.post("/show", body);
    expect([body, no.status >= 400 && no.status < 500, await reason(no)]).toEqual([body, true, expect.stringMatching(/\w+ \w+.*\.$/)]);
  }
  for (const h of Object.values(strangers)) expect([h, (await p.post("/show", { topic: lake }, h)).status]).toEqual([h, 403]);
  expect(await sentSince(r, [page])).toEqual({ "the page": [] });
});

// ---- talking to an agent directly ----

test("every page is told of a talk, of what the agent writes as it writes it, and of its end", async () => {
  const r = rig(), lake = r.topic("Lake survey"), p = r.open(), pages = [await p.events(), await p.events()], writes = (text: string, done: boolean) => r.agents.writes(lake.agent, { id: "w1", text, done, at: r.clock.now });
  for (const page of pages) expect((await page.next()).talk).toEqual({});
  /** What each page has of the talk after the next change of it. */
  const next = (so: (t: any) => unknown) => Promise.all(pages.map(async page => (await page.till(x => x.talk && so(x.talk))).talk[lake.id]));
  expect((await p.post("/talk", { topic: lake.id, on: true })).status).toBe(200);
  for (const t of await next(t => t[lake.id])) expect(t).toMatchObject({ agent: lake.agent, live: false });
  writes("The north", false);
  for (const t of await next(t => t[lake.id].writes)) expect(t.writes.text).toBe("The north");
  writes("The north is mapped.", true);
  for (const t of await next(t => !t[lake.id].writes)) expect(t.agent).toBe(lake.agent);
  expect((await p.json(`/chat?id=${lake.id}`)).entries).toMatchObject([{ who: "agent", text: "The north is mapped.", direct: true }]);
  await p.post("/talk", { topic: lake.id, on: false });
  expect(await next(t => !t[lake.id])).toEqual([undefined, undefined]);
});

test("what is said directly goes to the agent as typed and not to the assistant; the same without that mark goes to the assistant, also during a talk", async () => {
  const r = rig(), lake = r.topic("Lake survey"), p = r.open(), typed = "  make it  blue,\n\nand say \"why\" ";
  await p.post("/talk", { topic: lake.id, on: true });
  expect((await p.post("/say", { text: typed, topic: lake.id, direct: true })).status).toBe(200);
  await settle();
  expect([r.agents.did, r.told]).toEqual([[`words: ${typed}`], []]);
  await p.post("/say", { text: "how far is it?", topic: lake.id });
  await until("the assistant has it", () => r.told.length);
  expect(r.agents.did).toHaveLength(1);
});

test("a talk with nobody, or on no topic, and empty words are refused with a reason, and nothing is kept of them", async () => {
  const r = rig(), empty = r.topic("New", {}, null), lake = r.topic("Lake survey"), p = r.open();
  r.store.db.run("delete from agent where topic = ?", empty.id);
  await settle();
  const before = everything(r.store);
  for (const [path, body] of [["/talk", { topic: empty.id, on: true }], ["/talk", { topic: "nobody", on: true }], ["/talk", { on: true }], ["/say", { topic: empty.id, text: "hello", direct: true }], ["/say", { text: "hello", direct: true }], ["/say", { topic: lake.id, text: " ", direct: true }]] as const) {
    const got = await p.post(path, body);
    expect([path, body, got.status >= 400 && got.status < 500, (await reason(got)).length > 0]).toEqual([path, body, true, true]);
  }
  await settle();
  expect([everything(r.store), r.agents.did, r.told]).toEqual([before, [], []]);
});

test("the user reads along only while a page says that it has that chat before them, and no longer once it shows another, or is closed", async () => {
  const r = rig(), lake = r.topic("Lake survey"), site = r.topic("Site rebuild"), p = r.open();
  await p.post("/talk", { topic: lake.id, on: true });
  let n = 0;
  /** Whether the user has read what the agent writes now. */
  const reads = () => { const text = `Mapped, part ${++n}.`; r.clock.now += 60_000; r.agents.writes(lake.agent, { id: `w${n}`, text, done: true, at: r.clock.now }); return r.fetch.talk.read(lake.id, text, r.clock.now); };
  const one = await p.events(), two = await p.events(), [s1, s2] = [(await one.next() as any).stream, (await two.next() as any).stream], looks = (stream: string, chat: string) => p.post("/looked", { stream, seen: !!chat, chat });
  expect(reads()).toBe(false);
  await looks("no such page", lake.id);
  await looks(s1, site.id);
  expect(reads()).toBe(false);
  await looks(s2, lake.id);
  expect(reads()).toBe(true);
  await looks(s1, "");
  expect(reads()).toBe(true); // The other page has it still.
  await looks(s2, site.id);
  expect(reads()).toBe(false);
  await looks(s2, lake.id);
  expect(reads()).toBe(true);
  two.close();
  await until("the page is gone", () => !reads());
});

// ---- the earlier reports on a card ----

test("a page that asks for the earlier reports on a card hears that they are read and then what matters in them; another site, and a request that makes no sense, starts nothing", async () => {
  const reading = deferred<Earlier>(), read: string[][] = [], r = rig({ earlier: got => { read.push(got.reports.map(x => x.id)); return reading.promise; } }), lake = r.topic("Lake survey"), p = r.open(), page = await p.events();
  const [first, last] = ["The boat leaks.", "Mapped."].map(text => { r.clock.now += 1000; return ok(r.store.report(lake.agent, { text })).id; }) as [string, string], cards = [[last, first]];
  r.clock.now += HOUR;
  expect((await p.post("/earlier", { cards }, { Origin: "http://evil.example" })).status).toBe(403);
  for (const body of [{}, { cards: null }, { cards: "all" }, { cards: [null, 3, "x", {}, [], [null, 3]] }, "[", "null"]) expect([body, (await p.post("/earlier", body)).status]).toEqual([body, 200]);
  await settle();
  expect(read).toEqual([]);
  expect((await p.post("/earlier", { cards: [null, ...cards] })).status).toBe(200);
  const sum = async (so: (sum: any) => unknown) => (await page.till(x => so(x.kept?.reports.find((m: any) => m.id === last)?.sum))).kept.reports.map((m: any) => [m.id, m.sum]);
  expect(await sum(s => s?.reading)).toEqual([[first, undefined], [last, { on: [first, last], reading: true }]]);
  const points: Earlier["points"] = [{ kind: "open", text: "The boat leaks.", from: first }];
  reading.resolve({ points, unread: 0 });
  expect(await sum(s => s?.points)).toEqual([[first, undefined], [last, { on: [first, last], points }]]);
  expect(read).toEqual([[first, last]]);
});
