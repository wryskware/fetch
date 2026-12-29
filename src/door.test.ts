// Who may come in at the https address for the user's other devices, and how a browser there is signed in and out. What passes the requests on is left out:
// like Tailscale's Serve, the tests reach the server at 127.0.0.1, name the far host in the Host header and say for whom they come.
import { existsSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { afterEach, expect, spyOn, test } from "bun:test";
import { MODELS, Settings } from "./settings";
import { cleanUp, deferred, HOUR, MIN, openPage, rig, sentSince, tempHome, within, type Turn } from "./testing/page-rig";
import { dump } from "./testing/store";

afterEach(cleanUp);

const NAME = "computer.example.ts.net", FAR = `https://${NAME}`, SECRET = "Plans for the lake", KEY = "the-key";
const PASSED = { "X-Forwarded-For": "100.64.0.9" }, FUNNEL = { "Tailscale-Funnel-Request": "?1" };
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";
type Headers = Record<string, string>;
type Listed = { id: string; name: string; since: number; seen: number; mine: boolean };

/** Fetch with one agent on a topic and a settings file of its own. The same `dir` again is Fetch started anew. */
function start({ address = FAR, dir = tempHome(), turns = [] as Turn[] } = {}) {
  const path = join(dir, "config.json"), agent = { name: "One", agent: "claude", model: MODELS.opus, effort: "low", for: "" };
  if (!existsSync(path)) writeFileSync(path, JSON.stringify({ assistant: { model: MODELS.opus, effort: "low" }, agents: [agent], default: "One", folders: {}, address }));
  const file = new Settings(path), r = rig({ dir, file: true, turns, page: { settings: file }, get address() { return file.now().address; } }), topic = r.topic(SECRET), p = r.open();
  /** A browser on another device, by its cookie: "" is one that isn't signed in. */
  const browser = (Cookie: string) => {
    const from = { ...PASSED, Host: NAME, Cookie };
    return { Cookie, token: Cookie.slice(Cookie.indexOf("=") + 1), get: (path: string, h: Headers = {}) => p.get(path, { ...from, ...h }), post: (path: string, body: unknown = {}, h: Headers = {}) => p.post(path, body, { ...from, Origin: FAR, ...h }), events: () => p.events(from) };
  };
  const stranger = browser(""), enter = (code: string, h: Headers = {}) => stranger.get(`/enter?code=${encodeURIComponent(code)}`, h);
  const code = async (post = p.post) => { const r = await post("/code"); expect(r.status).toBe(200); return (await r.json()) as { address: string; code: string; minutes: number }; };
  return {
    r, p, dir, agent: topic.agent, browser, stranger, enter, code,
    signIn: async (agent = LINUX) => browser(letIn("a new browser", await enter((await code()).code, { "User-Agent": agent })).Cookie),
    devices: async (get = p.get): Promise<Listed[]> => (await (await get("/settings")).json() as { devices: Listed[] }).devices,
    move: (address: string, post = p.post) => post("/settings", { mark: file.state().mark, change: { do: "address", address } }),
  };
}
/** A refusal signs nobody in and has nothing of the user's in it. */
async function refused(what: string, r: Response) {
  const text = await r.text();
  expect([what, r.status, r.headers.get("set-cookie"), text.includes(SECRET), text.includes(KEY)]).toEqual([what, 403, null, false, false]);
  return text;
}
/** The cookie of a browser that was let in and sent on to the page. */
function letIn(what: string, r: Response, base = FAR) {
  const [Cookie = "", ...rules] = (r.headers.get("set-cookie") ?? "").split(/;\s*/);
  expect([what, r.status, r.headers.get("location") && new URL(r.headers.get("location")!, base).href, !!Cookie]).toEqual([what, 303, `${base}/`, true]);
  return { Cookie, rules: rules.map(x => x.toLowerCase()) };
}
/** Codes one sign away from a good one. */
const near = (code: string, n: number) => [..."ABCDEFGHJKMNP"].filter(c => c !== code.at(-1)).slice(0, n).map(c => code.slice(0, -1) + c);

// ---- which address answers ----

test("only 127.0.0.1 and the host of the address are answered, whatever cookie or key comes along, and nothing else is listened on", async () => {
  const { p, signIn } = start(), port = p.server.port!, far = await signIn();
  expect((await p.get("/")).status).toBe(200);
  expect((await far.get("/")).status).toBe(200);
  for (const Host of ["evil.example", `evil.example:${port}`, `localhost:${port}`, "127.0.0.1", `${NAME}:${port}`, `${NAME}.evil.example`, `evil.${NAME}`])
    for (const path of ["/", "/chat?id=", "/events", `/enter?key=${KEY}`, "/assistant"]) for (const Cookie of [p.Cookie, far.Cookie]) await refused(`${path} at ${Host}`, await p.get(path, { Host, Cookie }));
  // On Linux all of 127.* is this computer, so a server that listens everywhere would take this.
  expect(await within("the connection", new Promise<boolean>(done => { const s = connect(port, "127.0.0.2", () => { s.destroy(); done(true); }).on("error", () => done(false)); }))).toBe(false);
});

test("an address changed or removed on a device counts at once: nothing more comes at the old one, and the device is in again when it is back", async () => {
  const { r, p, signIn, devices, move, enter, code } = start({ address: "" });
  await refused("before it is set", await enter("ABCD-EFGH"));
  expect((await move(NAME)).status).toBe(200);
  const far = await signIn(), was = await devices(), here = await p.events();
  for (const other of ["other.example.ts.net", ""]) {
    const line = await far.events(), title = `After ${other || "it was removed"}`;
    await line.next();
    const moved = await move(other, far.post), { now } = (await moved.json()) as { now: { address: string; devices: Listed[] } };
    expect([moved.status, now.address, now.devices[0]!.id]).toEqual([200, other && `https://${other}`, was[0]!.id]);
    r.topic(title);
    await line.ended();
    expect(JSON.stringify(line.had)).not.toContain(title);
    for (const path of ["/", "/settings", "/events"]) await refused(path, await far.get(path));
    await refused("a post", await far.post("/code"));
    if (other) letIn("at the new one", await enter((await code()).code, { Host: other }), `https://${other}`);
    await here.till(x => JSON.stringify(x).includes(title));
    expect((await move(NAME)).status).toBe(200);
    expect((await far.get("/")).status).toBe(200);
    expect((await devices()).map(d => d.id)).toContain(was[0]!.id);
  }
});

test("a page at one of the two addresses can't post to the other, and an agent is shown where the page is", async () => {
  const { r, p, agent, signIn, stranger } = start(), far = await signIn();
  for (const [what, Origin] of Object.entries({ "from here to there": p.at, "without https": `http://${NAME}`, "with a port": `${FAR}:${p.server.port}`, "no origin": "" })) await refused(what, await far.post("/go", { agent }, { Origin }));
  await refused("from there to here", await p.post("/go", { agent }, { Origin: FAR }));
  await refused("not signed in", await stranger.post("/go", { agent }));
  expect(r.agents.did).toEqual([]);
  expect((await far.post("/go", { agent })).status).toBe(200);
  expect((await p.post("/go", { agent })).status).toBe(200);
  expect(r.agents.did).toEqual([`go ${agent} from afar`, `go ${agent}`]);
  r.agents.fails = "no Corgi there";
  const no = await far.post("/go", { agent });
  expect([no.ok, ((await no.json()) as { error: string }).error]).toEqual([false, "no Corgi there"]);
});

test("the assistant's tools answer only what comes from this computer to 127.0.0.1, also with the assistant's own key", async () => {
  const got = deferred<unknown[]>();
  const { p, signIn } = start({ turns: [async t => {
    const call = async (what: string, h: Headers) => {
      const a = await p.post("/assistant", { jsonrpc: "2.0", id: 1, method: "tools/list" }, { Authorization: `Bearer ${t.key}`, Cookie: "", Origin: "", ...h });
      return [what, a.ok, (await a.text()).includes('"tools"')];
    };
    try { got.resolve([await call("here", {}), await call("passed on", PASSED), await call("the open internet", FUNNEL), await call("there", { Host: NAME }), await call("there, signed in", { Host: NAME, Origin: FAR, Cookie: far.Cookie })]); }
    catch (e) { got.reject(e as Error); }
    return "Noted.";
  }] }), far = await signIn();
  expect((await p.post("/say", { text: "hello" })).status).toBe(200);
  expect(await within("the assistant's turn", got.promise)).toEqual([["here", true, true], ["passed on", false, false], ["the open internet", false, false], ["there", false, false], ["there, signed in", false, false]]);
});

test("what comes from the open internet is refused at both addresses, and what was passed on is when it names 127.0.0.1, whatever it brings", async () => {
  const { r, p, agent, signIn, enter, code } = start(), far = await signIn(), made = (await code()).code;
  for (const [what, by, h] of [["the internet, there", far, FUNNEL], ["the internet, here", p, FUNNEL], ["passed on to here", p, PASSED]] as const) {
    for (const path of ["/", "/chat?id=", "/events", "/settings", `/enter?key=${KEY}`, `/enter?code=${made}`]) await refused(`${what}: ${path}`, await by.get(path, h));
    for (const path of ["/go", "/code", "/signout"]) await refused(`${what}: ${path}`, await by.post(path, { agent }, h));
  }
  await refused("a new browser", await enter(made, FUNNEL));
  expect(r.agents.did).toEqual([]);
  letIn("none of it used the code up", await enter(made));
});

// ---- signing in ----

test("the key signs in here as before and does nothing there, and a device's token does nothing here", async () => {
  const { r, p, agent, browser, stranger, signIn } = start(), far = await signIn(), here = letIn("here", await p.get(`/enter?key=${KEY}`, { Cookie: "" }), p.at);
  expect(here.rules).toEqual(expect.arrayContaining(["httponly", "samesite=strict"]));
  expect(here.rules).not.toContain("secure");
  expect((await p.get("/", { Cookie: here.Cookie })).status).toBe(200);
  await refused("the key there", await stranger.get(`/enter?key=${KEY}`));
  const wrong = { "the key as a cookie there": browser(p.Cookie), "a wrong token there": browser(`${far.Cookie}x`), "a token here": { get: (path: string) => p.get(path, { Cookie: far.Cookie }), post: (path: string, body: unknown) => p.post(path, body, { Cookie: far.Cookie }) } };
  for (const [what, by] of Object.entries(wrong)) {
    for (const path of ["/", "/settings", "/events"]) await refused(`${what}: ${path}`, await by.get(path));
    for (const path of ["/go", "/code"]) await refused(`${what}: ${path}`, await by.post(path, { agent }));
  }
  expect(r.agents.did).toEqual([]);
});

test("a browser that isn't signed in gets a page that loads and runs nothing, whose field takes a code; anywhere else it gets a bare refusal", async () => {
  const { stranger, browser, code } = start(), page = await stranger.get("/"), policy = page.headers.get("content-security-policy") ?? "", html = await refused("the page", page);
  expect(page.headers.get("content-type")).toContain("text/html");
  expect(policy).toContain("default-src 'none'");
  expect(policy).not.toMatch(/script-src|https?:|\*/);
  const tags: string[] = [], outside: string[] = [];
  let action = "", field = "";
  await new HTMLRewriter().on("*", { element(e) {
    tags.push(e.tagName);
    for (const [k, v] of e.attributes) if (/^on|^(src|srcset|href|data|poster|background)$/i.test(k)) outside.push(`${k}=${v}`);
    if (e.tagName === "form") { action = e.getAttribute("action") ?? "/"; expect((e.getAttribute("method") ?? "get").toLowerCase()).toBe("get"); }
    if (e.tagName === "input") field = e.getAttribute("name") ?? "";
  } }).transform(new Response(html)).text();
  expect([tags.filter(t => ["script", "link", "iframe", "img", "object", "embed", "base"].includes(t)), outside, /@import|url\(/i.test(html)]).toEqual([[], [], false]);
  // The form as a browser sends it.
  const { Cookie } = letIn("the form", await stranger.get(`${action}?${new URLSearchParams({ [field]: (await code()).code })}`));
  expect((await browser(Cookie).get("/")).status).toBe(200);
  for (const path of ["/app.js", "/chat?id=", "/day", "/settings", "/events", "/code", "/enter", "/enter?code=", "/nowhere"]) await refused(path, await stranger.get(path));
  for (const path of ["/", "/enter", "/say", "/code", "/signout", "/settings"]) await refused(`a post to ${path}`, await stranger.post(path));
});

test("a code made at either address signs one browser in, once, in either case and with or without its dash, with a token of its own", async () => {
  const { p, browser, enter, code, signIn, devices } = start(), first = await signIn(), tokens = new Set([first.token]);
  const ways: [string, (c: string) => string][] = [["as shown", c => c], ["small", c => c.toLowerCase()], ["no dash", c => c.replaceAll("-", "")], ["small, no dash", c => c.replaceAll("-", "").toLowerCase()]];
  for (const [i, [what, typed]] of ways.entries()) {
    const made = await code(i % 2 ? first.post : p.post);
    expect([made.address, made.minutes, /^\w+-\w+$/.test(made.code)]).toEqual([FAR, 15, true]);
    const { Cookie, rules } = letIn(what, await enter(typed(made.code)));
    expect(rules).toEqual(expect.arrayContaining(["httponly", "secure", "samesite=lax"]));
    expect((await browser(Cookie).get("/")).status).toBe(200);
    tokens.add(browser(Cookie).token);
    for (const [again, f] of ways) await refused(`${what}, then ${again}`, await enter(f(made.code)));
  }
  expect([tokens.size, tokens.has(KEY), Math.min(...[...tokens].map(t => t.length)) >= 22, (await devices()).length]).toEqual([5, false, true, 5]); // 22 signs of base64 are 128 bits.
});

test("a signed-in browser that opens the way in again is sent to the page, uses up no code and becomes no second device", async () => {
  const { signIn, enter, code, devices } = start(), far = await signIn(), made = (await code()).code;
  for (const path of [`/enter?code=${made}`, "/enter?code=wrong", "/enter"]) {
    const r = await far.get(path);
    expect([path, r.status, new URL(r.headers.get("location")!, FAR).href, (await devices()).length]).toEqual([path, 303, `${FAR}/`, 1]);
  }
  expect((await far.get("/")).status).toBe(200);
  letIn("another browser, with that code", await enter(made));
});

test("a code works for 15 minutes from when it was made, also when another was made since", async () => {
  const { r, enter, code } = start(), [a, b] = [await code(), await code()];
  r.clock.now += 15 * MIN - 1000;
  const c = await code();
  letIn("just in time", await enter(a.code));
  r.clock.now += 2000;
  await refused("too late", await enter(b.code));
  letIn("the newer one", await enter(c.code));
});

test("ten wrong tries void every code, nine don't, and a new code starts the count again", async () => {
  const { enter, code } = start(), a = await code(), miss = async (n: number) => { for (const c of near(a.code, n)) await refused(c, await enter(c)); };
  await miss(9);
  const b = await code();
  await miss(9);
  letIn("after nine and nine", await enter(b.code));
  const c = await code();
  await miss(10);
  for (const old of [a, c]) await refused("a void one", await enter(old.code));
  letIn("one made after that", await enter((await code()).code));
});

test("at 127.0.0.1 a code does nothing, and tries there neither use it up nor count", async () => {
  const { p, enter, code } = start(), { code: good } = await code();
  for (const c of [good, ...near(good, 10)]) await refused(c, await p.get(`/enter?code=${c}`, { Cookie: "" }));
  letIn("there", await enter(good));
});

test("there is no code without an address, nor for whoever isn't signed in here or asks from elsewhere", async () => {
  const { p, move } = start({ address: "" }), none = await p.post("/code"), said = (await none.json()) as { code?: string; error?: string };
  expect([none.ok, said.code, said.error]).toEqual([false, undefined, expect.stringMatching(/\w+ \w+/)]);
  expect((await move(NAME)).status).toBe(200);
  await refused("a stranger here", await p.post("/code", {}, { Cookie: "" }));
  await refused("another site", await p.post("/code", {}, { Origin: "https://evil.example" }));
});

// ---- the devices that are in ----

test("the settings list each device by what its browser says it is, with when it was here and which one asks, and nothing it could be let in by", async () => {
  const { r, p, signIn, devices, move } = start(), since = r.clock.now, linux = await signIn(LINUX), phone = await signIn(IPHONE);
  const both = (seen: number, mine: string) => [["Chrome on Linux", since], ["Safari on an iPhone", seen]].map(([name, seen]) => ({ id: expect.any(String), name, since, seen, mine: name === mine }));
  expect(await devices()).toEqual(both(since, "") as any);
  expect(await devices(linux.get)).toEqual(both(since, "Chrome on Linux") as any);
  r.clock.now += HOUR;
  expect((await phone.get("/")).status).toBe(200);
  expect(await devices(phone.get)).toEqual(both(r.clock.now, "Safari on an iPhone") as any);
  // What a change gives back, and what a refused one does.
  for (const change of [move(NAME, phone.post), phone.post("/settings", { mark: "old", change: { do: "address", address: "" } })]) expect(((await (await change).json()) as any).now.devices).toEqual(both(r.clock.now, "Safari on an iPhone"));
  expect(new Set((await devices(p.get)).map(d => d.id)).size).toBe(2);
});

test("a device stays signed in over a restart of Fetch, which keeps no token", async () => {
  const one = start(), far = await one.signIn(), [listed] = await one.devices();
  // A look into the whole database finds what is kept of it, and not the token.
  const all = dump(join(one.r.state, "fetch.db"));
  expect([all.includes(listed!.id), all.includes(far.token)]).toEqual([true, false]);
  await one.r.end();
  // The cookie is named after the port, which here is another one.
  const two = start({ dir: one.dir }), again = two.browser(two.p.Cookie.replace(KEY, far.token));
  expect((await again.get("/")).status).toBe(200);
  expect(await two.devices(again.get)).toMatchObject([{ id: listed!.id, mine: true }]);
});

test("a device that is signed out, at either address or by itself, gets its answer and then nothing more, and the others go on", async () => {
  const { r, p, agent, signIn, devices } = start(), [a, b, c] = [await signIn(), await signIn(IPHONE), await signIn()], ids = (await devices()).map(d => d.id), here = await p.events();
  const lines = new Map([[a, await a.events()], [b, await b.events()], [c, await c.events()]]), all = [a, b, c];
  for (const line of lines.values()) await line.next();
  for (const [what, by, gone] of [["from here", p, b], ["from another device", a, c], ["by itself", a, a]] as const) {
    const answer = await by.post("/signout", { id: ids[all.indexOf(gone)] }), line = lines.get(gone)!;
    lines.delete(gone);
    const left = [...lines.keys()].map(d => ids[all.indexOf(d)]!);
    expect([what, answer.status, ((await answer.json()) as { now: { devices: Listed[] } }).now.devices.map(d => d.id)]).toEqual([what, 200, left]);
    r.topic(`After ${what}`);
    await line.ended();
    expect(JSON.stringify(line.had)).not.toContain(`After ${what}`);
    for (const path of ["/", "/settings", "/events"]) await refused(`${what}: ${path}`, await gone.get(path));
    for (const path of ["/go", "/code"]) await refused(`${what}: ${path}`, await gone.post(path, { agent }));
    for (const other of [here, ...lines.values()]) await other.till(x => JSON.stringify(x).includes(`After ${what}`));
    for (const other of lines.keys()) expect((await other.get("/")).status).toBe(200);
  }
  expect(r.agents.did).toEqual([]);
  expect((await p.get("/")).status).toBe(200);
});

test("a device that was signed out can't come back with a code it made before", async () => {
  const { p, signIn, enter, code, devices } = start(), a = await signIn(), hidden = (await code(a.post)).code;
  expect((await p.post("/signout", { id: (await devices())[0]!.id })).status).toBe(200);
  await refused("the code it made", await enter(hidden));
  expect(await devices()).toEqual([]);
  letIn("a new code", await enter((await code()).code));
});

test("what a device began to send before it was signed out does nothing when the rest comes after", async () => {
  for (const [path, type, body] of [["/go", "application/json", ""], ["/paste", "image/png", "not a picture at all"]] as const) {
    const { r, p, agent, signIn, devices } = start(), a = await signIn(), whole = body || JSON.stringify({ agent }), got = deferred<string>();
    let text = "";
    const s = connect(p.server.port!, "127.0.0.1", () => s.write([`POST ${path} HTTP/1.1`, `Host: ${NAME}`, `Origin: ${FAR}`, `Cookie: ${a.Cookie}`, "X-Forwarded-For: 100.64.0.9", `Content-Type: ${type}`, `Content-Length: ${whole.length}`, "", whole.slice(0, 5)].join("\r\n")))
      .on("data", d => { text += d; if (text.includes("\r\n\r\n")) got.resolve(text); }).on("error", got.reject);
    // Its beginning is there before the device goes.
    await a.get("/");
    await Bun.sleep(50);
    expect((await p.post("/signout", { id: (await devices())[0]!.id })).status).toBe(200);
    s.write(whole.slice(5));
    expect([path, (await within("the answer", got.promise)).split("\r\n")[0]]).toEqual([path, "HTTP/1.1 403 Forbidden"]);
    s.destroy();
    expect(r.agents.did).toEqual([]);
  }
});

test("neither the key nor a token nor what is kept of it is in any answer's body, signed in or not", async () => {
  const { r, p, stranger, enter, code, signIn } = start(), far = await signIn(), kept = r.store.kept<{ mark: string }[]>("devices", []), bodies: [string, string][] = [["a code", JSON.stringify(await code())]];
  expect(kept[0]!.mark.length).toBeGreaterThan(20);
  for (const path of ["/", "/app.js", "/settings.js", "/settings", "/day", "/chat?id=", "/tidy", "/changes", "/nowhere", `/enter?key=${KEY}`, "/enter?key=wrong"])
    for (const [who, get] of Object.entries({ here: p.get, there: far.get, stranger: stranger.get })) bodies.push([`${path}, ${who}`, await (await get(path)).text()]);
  bodies.push(["signed in with a code", await (await enter((await code()).code)).text()], ["signed out", await (await p.post("/signout", { id: "nobody" })).text()], ["what is pushed", JSON.stringify(await (await far.events()).next())]);
  expect(bodies.filter(([, text]) => [KEY, far.token, kept[0]!.mark].some(x => text.includes(x))).map(([what]) => what)).toEqual([]);
});

// ---- the beat ----

test("an open page is sent a beat with nothing in it, by which it can tell that the line holds", async () => {
  const { p } = start(), beats: (() => void)[] = [], real = globalThis.setInterval;
  // The beat is due every so many seconds; here it is due when the test says so.
  const spy = spyOn(globalThis, "setInterval").mockImplementation(((f: () => void, ms?: number) => { beats.push(f); return real(() => {}, ms); }) as typeof setInterval);
  try {
    const page = await p.events(), empty = (x: object) => !Object.keys(x).length;
    expect(empty(await page.next())).toBe(false);
    expect(beats.length).toBeGreaterThan(0);
    for (const f of beats) f();
    await page.till(empty);
  } finally { spy.mockRestore(); }
});

// ---- a program sends the open page to a topic ----

/** Fetch with three signed-in devices, and what each of them does on the computer it is said to be on; "" is this one. */
async function computers() {
  const { r, p, signIn } = start(), devices = [await signIn(), await signIn(), await signIn()], lake = r.topic("Lake survey").id;
  const on = (ip: string, n = 0) => {
    const h: Headers = ip ? { Host: NAME, Cookie: devices[n]!.Cookie, "X-Forwarded-For": ip } : {}, post = (path: string, body: unknown) => p.post(path, body, ip ? { ...h, Origin: FAR } : {});
    return { post, open: async (name: string, seen?: boolean) => openPage(name, await p.events(h), post, seen), show: async () => { const a = await post("/show", { topic: lake }); return [a.status, await a.json()]; } };
  };
  return { r, lake, on };
}
const DESK = "100.64.0.9", LAPTOP = "100.64.0.7", PHONE = "100.64.0.5", WENT = [200, { ok: true, shown: 1 }], NONE = [200, { ok: true, shown: 0 }];

test("a program sends only a page on its own computer, whichever device that is signed in as and whatever was looked at last elsewhere", async () => {
  const { r, lake, on } = await computers();
  const pages = { desk: await on(DESK, 0).open("desk", true), laptop: await on(LAPTOP, 1).open("laptop", true), here: await on("").open("here", true) }, all = Object.values(pages), nobody = { desk: [], laptop: [], here: [] };
  // The program on the desk's computer is a device of its own; the others come with a token that a page on another computer has.
  for (const [what, by, to] of [["the desk", on(DESK, 2), "desk"], ["the laptop", on(LAPTOP, 0), "laptop"], ["this computer", on(""), "here"]] as const) {
    const answer = by.show();
    expect([what, await pages[to].goes()]).toEqual([what, lake]);
    expect([what, await answer]).toEqual([what, WENT]);
    expect([what, await sentSince(r, all)]).toEqual([what, { ...nobody, [to]: [lake] }]);
  }
  expect(await on(PHONE, 0).show()).toEqual(NONE);
  expect(await sentSince(r, all)).toEqual(nobody);
});

test("one computer can't say for another's page that it was looked at", async () => {
  const { r, lake, on } = await computers();
  const early = await on(DESK).open("early", true), late = await on(DESK).open("late", true), phone = await on(PHONE).open("phone"), here = await on("").open("here"), all = [early, late, phone, here];
  for (const other of [on(LAPTOP), on("")]) for (const { stream } of [early, phone]) await other.post("/looked", { stream, seen: true });
  for (const seen of [true, false]) await on(LAPTOP).post("/looked", { stream: here.stream, seen });
  // Neither of these two has said so itself.
  expect(await on(PHONE).show()).toEqual(NONE);
  expect(await on("").show()).toEqual(NONE);
  const answer = on(DESK).show();
  expect(await late.goes()).toBe(lake);
  expect(await answer).toEqual(WENT);
  expect(await sentSince(r, all)).toEqual({ early: [], late: [lake], phone: [], here: [] });
});
