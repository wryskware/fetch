// What Fetch sends to a phone, to whom and when: `src/push.ts` behind the real server, with the makers' services played by the test. Nothing leaves this computer. What is sent is read by a
// receiver written here from RFC 8291 and RFC 8188, which is tried against their example first. That nothing came is always seen by something later that did.
import { createDecipheriv, createECDH, createHmac, createPublicKey, verify } from "node:crypto";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { agentCommand } from "./desk/cli";
import { encrypt, Push, type PushOptions } from "./push";
import { MODELS, Settings } from "./settings";
import { atEnd, cleanUp, HOUR, openPage, rig, tempHome, until } from "./testing/page-rig";

afterEach(cleanUp);

const NAME = "computer.example.ts.net", FAR = `https://${NAME}`, DEAD = 24 * 3600;
const GOOGLE = "https://fcm.googleapis.com/fcm/send/", APPLE = "https://web.push.apple.com/", MOZILLA = "https://updates.push.services.mozilla.com/wpush/v2/", MICROSOFT = "https://wns2-par02p.notify.windows.com/w/?token=";
const ALL = { questions: true, work: true, briefs: true };
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url"), un64 = (s: string) => Buffer.from(s, "base64url");
const ok = <T extends { ok: boolean }>(r: T) => { if (!r.ok) throw Error(JSON.stringify(r)); return r as Extract<T, { ok: true }>; };

// ---- the browser's side ----

/** The keys a browser makes for one address. */
function keys(d?: string, auth: Uint8Array = crypto.getRandomValues(new Uint8Array(16))) {
  const pair = createECDH("prime256v1");
  if (d) pair.setPrivateKey(un64(d)); else pair.generateKeys();
  return { pair, auth, p256dh: b64(pair.getPublicKey()) };
}
type Keys = ReturnType<typeof keys>;
/** RFC 8291, section 3.4, with HKDF written out as its two steps, and RFC 8188, section 2, for one record. */
function decrypt(body: Uint8Array, { pair, auth }: Keys): Buffer {
  const b = Buffer.from(body), hmac = (key: Uint8Array, ...of: (Uint8Array | string)[]) => of.reduce((h, x) => h.update(x), createHmac("sha256", key)).digest();
  const salt = b.subarray(0, 16), record = b.readUInt32BE(16), sender = b.subarray(21, 21 + b[20]!), sealed = b.subarray(21 + b[20]!);
  if (sender.length !== 65 || sender[0] !== 4) throw Error("the sender's key is not an uncompressed point");
  if (sealed.length > record) throw Error("more than one record");
  const input = hmac(hmac(auth, pair.computeSecret(sender)), "WebPush: info\0", pair.getPublicKey(), sender, "\x01"), prk = hmac(salt, input);
  const d = createDecipheriv("aes-128-gcm", hmac(prk, "Content-Encoding: aes128gcm\0\x01").subarray(0, 16), hmac(prk, "Content-Encoding: nonce\0\x01").subarray(0, 12));
  d.setAuthTag(sealed.subarray(-16));
  const padded = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]), end = padded.findLastIndex(x => x !== 0);
  if (padded[end] !== 2) throw Error("the last record doesn't end with 2 and zeros");
  return padded.subarray(0, end);
}

interface Said { title: string; body: string; place: { chat: string; id: string }; n: string; over?: string[]; clear?: boolean }
/** The makers' services. `answer` says how the nth request is met: a status, or an error for none at all. */
function services() {
  const known = new Map<string, Keys>(), s = {
    got: [] as { endpoint: string; at: number; init: RequestInit; size: number; headers: Headers; words: string; say: Said }[],
    answer: (_n: number, _endpoint: string): number | Error => 201,
    /** A browser's subscription, as it gives it to the page. */
    sub(endpoint: string) { const k = keys(); known.set(endpoint, k); return { endpoint, keys: { p256dh: k.p256dh, auth: b64(k.auth) } }; },
    async post(endpoint: string, init: RequestInit) {
      const body = init.body as Uint8Array, words = decrypt(body, known.get(endpoint)!).toString();
      s.got.push({ endpoint, at: performance.now(), init, size: body.length, headers: new Headers(init.headers), words, say: JSON.parse(words) });
      const a = s.answer(s.got.length, endpoint);
      if (typeof a !== "number") throw a;
      return new Response(a === 201 ? null : JSON.stringify({ reason: "SomeReason" }), { status: a });
    },
    /** All that one address was told, in one text. */
    told: (endpoint: string) => s.got.filter(g => g.endpoint === endpoint).map(g => g.say.body).join("\n"),
  };
  return s;
}

// ---- Fetch's side ----

type Rig = ReturnType<typeof rig>;
/** Fetch with two topics and a settings file. The same `dir` again is Fetch started anew; `closed` is what happened before it was. */
function start({ dir = tempHome(), s = services(), closed = (_: Rig) => {}, push = {} as Partial<PushOptions> } = {}) {
  const path = join(dir, "config.json"), agent = { name: "One", agent: "claude", model: MODELS.opus, effort: "low", for: "" };
  if (!existsSync(path)) writeFileSync(path, JSON.stringify({ assistant: { model: MODELS.opus, effort: "low" }, agents: [agent], default: "One", folders: {}, address: FAR }));
  const file = new Settings(path), r = rig({ dir, file: true, page: { settings: file, push: { post: s.post, gather: 40, patience: 1200, again: [], ...push } }, get address() { return file.now().address; } });
  const topic = (title: string) => r.store.topics().find(t => t.title === title)?.id ?? r.topic(title).id, lake = topic("Lake survey"), pier = topic("Pier");
  closed(r);
  const p = r.open(), by = (on: string) => r.store.agentsOn(on)[0]!.id;
  /** Told to all who listen at once, so that the order of what waits for time is the order in which it was begun. */
  const came = (id: string) => { r.fetch.changed(); return id; };
  const h = {
    r, p, s, dir, lake, pier, file,
    ask: (text: string, on = lake) => came(ok(r.store.ask(by(on), { kind: "look", text, options: [{ label: "A", line: "dark" }] })).id),
    report: (text: string, urgent = false, on = lake) => came(ok(r.store.report(by(on), { text, urgent })).id),
    hold: (why: string, chat = "") => came(r.store.say(asking(lake, why, chat)).id),
    brief: (text: string) => came(r.store.say({ who: "fetch", kind: "brief", text }).id),
    /** Switches notifications on, on this computer or where `post` comes from. `more` is what else that page says. */
    async on(endpoint: string, choices: object = ALL, post: typeof p.post = p.post, more: object = {}) {
      const sub = s.sub(endpoint), a = await post("/push", { sub, choices, ...more });
      expect([endpoint, a.status]).toEqual([endpoint, 200]);
      return sub;
    },
    /** A phone that is signed in at the far address. */
    async device() {
      const { code } = (await (await p.post("/code")).json()) as { code: string }, from = { "X-Forwarded-For": "100.64.0.9", Host: NAME };
      const Cookie = (await p.get(`/enter?code=${code}`, { ...from, Cookie: "" })).headers.get("set-cookie")!.split(";")[0]!, had = r.store.kept<{ id: string }[]>("devices", []);
      return { id: had.at(-1)!.id, get: (path: string) => p.get(path, { ...from, Cookie }), post: ((path, body = {}, more = {}) => p.post(path, body, { ...from, Origin: FAR, Cookie, ...more })) as typeof p.post };
    },
    /** Another question in a notification of its own, and all that this address was told until it came there. */
    async rest(endpoint: string, on = pier) {
      await noticed();
      const mark = `Mark ${crypto.randomUUID().slice(0, 8)}?`;
      h.ask(mark, on);
      await until("what came last is told", () => s.told(endpoint).includes(mark));
      return s.told(endpoint).replace(/^Mark.*|^.*: Mark.*/gm, "").trim();
    },
    /** An open page, which says what is in front of the user when it is asked to. */
    async page() {
      const line = await p.events(), { stream } = await openPage("a page", line, p.post);
      return { close: line.close, looks: async (chat: string, front = true) => { expect((await p.post("/looked", { stream, seen: front, chat: front ? chat : "", front })).status).toBe(200); } };
    },
    phone: async (get: (path: string) => Promise<Response> = p.get) => ((await (await get("/settings")).json()) as { phone: { through: string; trouble: string } | null }).phone,
  };
  return h;
}
const asking = (topic: string, why: string, chat = "") => ({ who: "fetch" as const, kind: "act" as const, chat, text: "Told Lake survey", about: [topic], data: { state: "asking", do: "tell", why, detail: "", words: "", act: { do: "tell", topic, words: "" } } });
/** Fetch looks at what changed a moment after it did. This is longer than that moment, and shorter than the patience the tests give it. */
const noticed = () => Bun.sleep(300);
/** Which of these words are in a text. */
const among = (text: string, words: string[]) => words.filter(w => text.includes(w));

// ---- 1: the encryption ----

const RFC = {
  words: "When I grow up, I want to be a watermelon", auth: "BTBZMqHH6r4Tts7J_aSIgg", salt: "DGv6ra1nlYgDCS1FRnbzlw", sender: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  receiver: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94", public: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};
test("the example of RFC 8291 comes out byte for byte, and the receiver used here reads it", () => {
  const to = keys(RFC.receiver, un64(RFC.auth));
  expect(to.p256dh).toBe(RFC.public);
  expect(decrypt(un64(RFC.body), to).toString()).toBe(RFC.words);
  expect(b64(encrypt(RFC.words, { p256dh: RFC.public, auth: RFC.auth }, RFC.words.length + 1, { key: un64(RFC.sender), salt: un64(RFC.salt) }))).toBe(RFC.body);
});

test("a message has the same size whatever it says and is always whole JSON, with new keys each time", async () => {
  const { r, s, on, ask, lake } = start(), endpoint = `${GOOGLE}one`, sent = async (n: number) => { await until(`message ${n}`, () => s.got.length >= n); return s.got[n - 1]!; };
  await on(endpoint);
  const id = ask("Ok?"), first = await sent(1);
  expect([first.init.method, first.headers.get("content-encoding"), /^\d+$/.test(first.headers.get("ttl") ?? "")]).toEqual(["POST", "aes128gcm", true]);
  expect(first.say.body).toContain("Ok?");
  expect(first.say.place).toEqual({ chat: lake, id });
  // Three and four bytes a letter, halves of a letter where something is cut, and signs that JSON writes with six.
  let n = 1;
  for (const long of ["湖".repeat(6000), "🌊".repeat(4000), `x${"🌊".repeat(4000)}`, "\u0001\"\\".repeat(3000), `${"w".repeat(2990)}é`]) {
    ok(r.store.setTopic(lake, "you", { title: long }));
    for (let i = 0; i < 10; i++) ask(`${long} ${i}`);
    const { say, words, size } = await sent(++n);
    expect([size, size <= 4096, say.title.length > 0, say.body.length > 0, words.isWellFormed()]).toEqual([first.size, true, true, true, true]);
  }
  const salts = s.got.map(g => b64((g.init.body as Uint8Array).slice(0, 16))), senders = s.got.map(g => b64((g.init.body as Uint8Array).slice(21, 86)));
  expect([new Set(salts).size, new Set(senders).size]).toEqual([s.got.length, s.got.length]);
});

// ---- 2: who sends ----

test("each service gets a signature that the page's key verifies, for its own origin and at most a day, which names nothing of the user and is used again", async () => {
  const { r, p, s, dir, on, ask } = start(), own = async () => (await (await p.events()).next()).own.push as { key: string; used: boolean };
  const { key, used } = await own(), pub = un64(key);
  expect([pub.length, pub[0], used]).toEqual([65, 4, false]);
  await on(`${GOOGLE}one`);
  ask("First?");
  await until("the first is told", () => s.got.length === 1);
  ask("Second?");
  await until("the second is told", () => s.got.length === 2);
  await on(`${APPLE}one`); // The same browser, with another address.
  ask("Third?");
  await until("the third is told", () => s.got.length === 3);
  const [a, b, c] = s.got.map(g => g.headers.get("authorization")!);
  expect([a === b, a === c]).toEqual([true, false]);
  for (const [words, aud] of [[a!, "https://fcm.googleapis.com"], [c!, "https://web.push.apple.com"]] as const) {
    const [, head, claims, mark, k] = words.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), ?k=([\w-]+)$/)!, says = JSON.parse(un64(claims!).toString());
    const jwk = { kty: "EC", crv: "P-256", x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) };
    expect([JSON.parse(un64(head!).toString()).alg, k, verify("sha256", Buffer.from(`${head}.${claims}`), { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }, un64(mark!))]).toEqual(["ES256", key, true]);
    expect([says.aud, says.exp > Date.now() / 1000, says.exp <= Date.now() / 1000 + DEAD, Object.keys(says).sort()]).toEqual([aud, true, true, ["aud", "exp", "sub"]]);
    expect(says.sub).toMatch(/^(https:\/\/|mailto:)/);
    for (const mine of [NAME, "127.0.0.1", "localhost", "ts.net", "Lake", dir, process.env.USER || "nobody here"]) expect(JSON.stringify(says)).not.toContain(mine);
  }
  expect(statSync(join(r.state, "push.key")).mode & 0o777).toBe(0o600);
  await r.end();
  expect((await (await start({ dir }).p.events()).next()).own.push).toEqual({ key, used: true });
});

// ---- 3: to whom ----

test("only the services of the four makers are taken, under their real names and with keys that work", async () => {
  const { p, s, r, on, phone, rest } = start(), used = async () => (await (await p.events()).next()).own.push.used;
  const good = s.sub(`${GOOGLE}one`), bad: [what: string, sub: unknown][] = [
    "http://fcm.googleapis.com/fcm/send/x", "https://fcm.googleapis.com:8443/fcm/send/x", "https://user@fcm.googleapis.com/x", "https://user:pass@fcm.googleapis.com/x", "https://fcm.googleapis.com@evil.example/x", "https://fcm.googleapis.com.evil.example/x",
    "https://evil-fcm.googleapis.com/x", "https://storage.googleapis.com/x", "https://fcmXgoogleapis.com/x", "https://evilpush.apple.com/x", "https://push.apple.com.evil.example/x", "https://www.apple.com/x", "https://evilpush.services.mozilla.com/x", "https://mozilla.com/x",
    "https://evilnotify.windows.com/x", "https://notify.windows.com.evil.example/x", "https://evil.example/fcm.googleapis.com", "https://evil.example/#.push.apple.com", "https://127.0.0.1/x", "ftp://fcm.googleapis.com/x", "fcm.googleapis.com/x", "", " ",
  ].map(endpoint => [endpoint, { ...good, endpoint }]);
  const point = un64(good.keys.p256dh), off = Buffer.from(point), with_ = (k: object) => ({ endpoint: good.endpoint, keys: { ...good.keys, ...k } });
  off[64]! ^= 1;
  bad.push(["none", undefined], ["null", null], ["a word", "x"], ["no address", { keys: good.keys }], ["a number", { ...good, endpoint: 7 }], ["no keys", { endpoint: good.endpoint }], ["no point", with_({ p256dh: "" })], ["not on the curve", with_({ p256dh: b64(off) })],
    ["half a point", with_({ p256dh: b64(point.subarray(0, 33)) })], ["no secret", with_({ auth: undefined })], ["a short secret", with_({ auth: b64(new Uint8Array(15)) })], ["a long secret", with_({ auth: b64(new Uint8Array(17)) })]);
  for (const [what, sub] of bad) {
    const a = await p.post("/push", { sub, choices: ALL });
    expect([what, a.status >= 400 && a.status < 500, !!((await a.json()) as any)?.error]).toEqual([what, true, true]);
  }
  expect([await used(), r.store.kept("phones", [])]).toEqual([false, []]);
  for (const [service, endpoint] of [["Google", GOOGLE], ["Apple", APPLE], ["Mozilla", MOZILLA], ["Microsoft", MICROSOFT]] as const) {
    await on(`${endpoint}one`);
    expect(await phone()).toEqual({ through: service, trouble: "" });
    await rest(`${endpoint}one`);
  }
});

test("a point in its short form, with which a browser couldn't read what comes, is no usable key", async () => {
  const { p, s } = start(), k = keys(), sub = { ...s.sub(`${GOOGLE}one`), keys: { p256dh: b64(k.pair.getPublicKey(null, "compressed") as unknown as Uint8Array), auth: b64(k.auth) } };
  expect((await p.post("/push", { sub, choices: ALL })).status).toBe(409);
});

test("where a service sends the request on to, nothing goes", async () => {
  const hits: string[] = [], elsewhere = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) { const { pathname } = new URL(req.url); hits.push(pathname); return pathname === "/sent" ? new Response(null, { status: 307, headers: { Location: "/away" } }) : new Response(null, { status: 201 }); } });
  atEnd(() => elsewhere.stop(true));
  const { on, ask, phone } = start({ push: { post: (_, init) => fetch(`http://127.0.0.1:${elsewhere.port}/sent`, init) } });
  await on(`${GOOGLE}one`);
  ask("Which blue?");
  let now = await phone();
  for (const end = Date.now() + 4000; !now?.trouble && Date.now() < end; await Bun.sleep(20)) now = await phone();
  expect([hits, now?.trouble.includes("Google")]).toEqual([["/sent"], true]);
});

// ---- 4: for what ----

test("nothing goes before it is switched on, and then each device gets what it chose and nothing that was there before", async () => {
  const { s, on, device, ask, report, hold, brief } = start(), words = ["Blue?", "Buy it?", "It burns.", "Measured.", "All is well."];
  const come = (when: string) => { ask(`${when} Blue?`); hold(`${when} Buy it?`); report(`${when} It burns.`, true); report(`${when} Measured.`); brief(`${when} All is well.`); };
  come("Early");
  await noticed();
  const [asks, works, briefs] = [await device(), await device(), await device()], off = { questions: false, work: false, briefs: false };
  await on(`${APPLE}all`);
  await on(`${APPLE}asks`, { ...off, questions: true }, asks.post);
  await on(`${APPLE}works`, { ...off, work: true }, works.post);
  await on(`${APPLE}briefs`, { ...off, briefs: true }, briefs.post);
  come("Late");
  await until("all four are called", () => new Set(s.got.map(g => g.endpoint)).size === 4);
  expect(s.got.filter(g => g.words.includes("Early"))).toEqual([]);
  // What came together is one notification.
  expect(s.got).toHaveLength(4);
  const got = (who: string) => among(JSON.stringify(s.got.find(g => g.endpoint === APPLE + who)!.say), words);
  expect(s.got.find(g => g.endpoint === `${APPLE}all`)!.words).toContain("1 more"); // Four lines, and how many more there are.
  expect(got("asks").sort()).toEqual(["Blue?", "Buy it?", "It burns."]);
  // Whether an urgent report is finished work, too, is left open here.
  expect(got("works").filter(w => w !== "It burns.")).toEqual(["Measured."]);
  expect(got("briefs")).toEqual(["All is well."]);
});

test("what a program files with fetch report calls a phone as an agent's report does: an urgent one with the questions, another with the work", async () => {
  const { r, s, lake, on, device } = start(), [asks, works] = [await device(), await device()], off = { questions: false, work: false, briefs: false };
  await on(`${APPLE}asks`, { ...off, questions: true }, asks.post);
  await on(`${APPLE}works`, { ...off, work: true }, works.post);
  const files = async (...args: string[]) => {
    let err = "";
    const code = await agentCommand("report", args, { env: { FETCH_STATE: r.state, FETCH_PROGRAM: "Backup", FETCH_TOPIC: lake }, cwd: r.dir, stdin: async () => "", out() {}, err: x => { err += x; } });
    expect([code, err]).toEqual([0, ""]);
  };
  await files("The disk is full.", "--priority", "high");
  await files("Backed up.");
  r.fetch.changed();
  await until("both are called", () => s.told(`${APPLE}asks`) && s.told(`${APPLE}works`).includes("Backed up."));
  expect(among(s.told(`${APPLE}asks`), ["The disk is full.", "Backed up."])).toEqual(["The disk is full."]);
});

/** `Push` by itself over the real store and page, for what depends on the moment between two of its steps. */
function alone(more: Partial<PushOptions>) {
  const r = rig(), s = services(), lake = r.topic("Lake survey"), endpoint = `${GOOGLE}one`;
  const push = new Push({ store: r.store, dir: r.state, view: () => r.page.kept(), may: () => true, looks: () => [], signs: () => 0, changed() {}, post: s.post, gather: 30, patience: 30, again: [], ...more });
  atEnd(() => push.close());
  push.add("here", "", s.sub(endpoint), ALL);
  return { r, s, push, endpoint, report: (text: string) => { ok(r.store.report(lake.agent, { text })); push.heard(); }, ask: (text: string) => { ok(r.store.ask(lake.agent, { kind: "look", text, options: [{ label: "A", line: "dark" }] })); push.heard(); } };
}
test("what comes while Fetch still gathers goes along in the same notification", async () => {
  let views = 0;
  const { s, ask } = alone({ gather: 1500, looks: () => [], may: () => { views++; return true; } });
  views = 0;
  ask("Which blue?");
  await until("Fetch looked", () => views > 0);
  ask("Which red?");
  await until("something is told", () => s.got.length > 0);
  expect(among(s.got[0]!.say.body, ["Which blue?", "Which red?"])).toEqual(["Which blue?", "Which red?"]);
});
test("a report that comes in the moment before another is told is told, too", async () => {
  let between = () => {};
  const { r, s, endpoint, report, ask } = alone({ looks: () => { between(); return []; } });
  report("Measured.");
  between = () => { between = () => {}; r.clock.now += 1; report("Counted."); r.clock.now += 100; };
  await until("the first is told", () => s.told(endpoint).includes("Measured."));
  await noticed();
  ask("Anything else?");
  await until("what came last is told", () => s.told(endpoint).includes("Anything else?"));
  expect(s.told(endpoint)).toContain("Counted.");
});

/** Closes Fetch and starts it anew, for the same browsers. What the services got before is left out. */
async function anew(h: ReturnType<typeof start>, closed: (r: Rig, by: string) => void = () => {}, push: Partial<PushOptions> = {}) {
  await h.r.end();
  h.s.got.length = 0;
  return start({ dir: h.dir, s: h.s, push, closed: r => { r.clock.now = Math.max(r.clock.now, h.r.clock.now) + 1000; closed(r, r.store.agentsOn(h.lake)[0]!.id); } });
}
test("each thing is told once, also when Fetch is started anew, and what came while it was closed or was not told yet is told then", async () => {
  const endpoint = `${GOOGLE}one`, words = ["Which blue?", "Measured.", "Which red?", "Counted.", "Which green?"];
  let h = start();
  await h.on(endpoint);
  h.ask("Which blue?");
  h.report("Measured.");
  expect(among(await h.rest(endpoint), words)).toEqual(["Which blue?", "Measured."]);
  h = await anew(h, (r, by) => { ok(r.store.ask(by, { kind: "look", text: "Which red?", options: [{ label: "A", line: "dark" }] })); ok(r.store.report(by, { text: "Counted." })); });
  expect(among(await h.rest(endpoint), words)).toEqual(["Which red?", "Counted."]);
  h = await anew(h, () => {}, { gather: 60_000 });
  h.ask("Which green?");
  await noticed();
  expect(h.s.got).toEqual([]);
  h = await anew(h);
  expect(among(await h.rest(endpoint), words)).toEqual(["Which green?"]);
});

test("what is settled, snoozed or read before it is sent is not told", async () => {
  const { r, s, on, ask, report, hold } = start({ push: { gather: 800 } }), endpoint = `${GOOGLE}one`;
  await on(endpoint);
  const shut = ask("Which blue?"), late = ask("Which red?"), act = hold("Buy it?"), read = report("It burns.", true), put = report("Measured.");
  ask("Which green?");
  await noticed();
  ok(r.store.closeQuestion(shut));
  r.store.amend(act, { state: "dropped" });
  r.fetch.snooze([late, put]);
  r.fetch.read([read]);
  await until("something is told", () => s.got.length > 0);
  expect(among(s.told(endpoint), ["Which blue?", "Which red?", "Buy it?", "It burns.", "Measured.", "Which green?"])).toEqual(["Which green?"]);
});
test("a report that was read at once is not told", async () => {
  const { r, on, report, rest } = start(), endpoint = `${GOOGLE}one`;
  await on(endpoint);
  r.fetch.read([report("Measured.")]);
  expect(await rest(endpoint)).not.toContain("Measured.");
});
test("a report that was read while Fetch still waited whether somebody is there is not told after a new start", async () => {
  const h = start({ push: { gather: 60_000 } }), endpoint = `${GOOGLE}one`;
  await h.on(endpoint);
  const id = h.report("Measured.");
  await noticed();
  h.r.fetch.read([id]);
  expect(await (await anew(h)).rest(endpoint)).not.toContain("Measured.");
});

test("a snoozed card is told again when its time is up, and not when it was brought back by hand", async () => {
  const endpoint = `${GOOGLE}one`, words = ["Which blue?", "Measured.", "Which red?", "Counted."];
  let h = start();
  await h.on(endpoint);
  const timed = [h.ask("Which blue?"), h.report("Measured.")], hand = [h.ask("Which red?"), h.report("Counted.")];
  expect(among(await h.rest(endpoint), words)).toEqual(words);
  h.s.got.length = 0;
  h.r.fetch.snooze([...timed, ...hand], h.r.clock.now + HOUR);
  await noticed();
  h.r.fetch.unsnooze(hand);
  expect(among(await h.rest(endpoint), words)).toEqual([]);
  // A new start looks at once whose time is up, which else is done now and then.
  h.r.clock.now += 2 * HOUR;
  h = await anew(h);
  expect(among(await h.rest(endpoint), words)).toEqual(["Which blue?", "Measured."]);
});
test("a question that was snoozed when the first device was switched on is not told when it is brought back by hand", async () => {
  const { r, on, ask, rest } = start(), endpoint = `${GOOGLE}one`, id = ask("Which blue?");
  r.fetch.snooze(id);
  await on(endpoint);
  r.fetch.unsnooze(id);
  expect(await rest(endpoint)).not.toContain("Which blue?");
});

// ---- 5: quiet ----

test("quiet only for what a page in front shows, once somebody gave a sign there after it came", async () => {
  const endpoint = `${GOOGLE}one`;
  const told = async (chat: "" | "lake" | "pier", front: boolean, more: "brief" | "holds") => {
    const h = start(), at = chat && h[chat], page = await h.page();
    await h.on(endpoint);
    await page.looks(at, front);
    h.ask("Which blue?");
    h.ask("Which pier?", h.pier);
    if (more === "brief") h.brief("All is well."); else { h.hold("Buy it?"); h.hold("Sell it?", h.lake); }
    await noticed();
    await page.looks(at, front);
    // For this one nobody gives a sign, so it is told last.
    return among(await h.rest(endpoint, chat === "pier" ? h.pier : h.lake), ["Which blue?", "Which pier?", "All is well.", "Buy it?", "Sell it?"]);
  };
  const [main, mainBrief, lake, lakeBrief, pier, behind] = await Promise.all([told("", true, "holds"), told("", true, "brief"), told("lake", true, "holds"), told("lake", true, "brief"), told("pier", true, "holds"), told("lake", false, "holds")]);
  expect({ main, mainBrief, lake, lakeBrief, pier, behind }).toEqual({ main: ["Sell it?"], mainBrief: [], lake: ["Which pier?", "Buy it?"], lakeBrief: ["Which pier?", "All is well."], pier: ["Which blue?", "Buy it?", "Sell it?"], behind: ["Which blue?", "Which pier?", "Buy it?", "Sell it?"] });
});
test("a page left open in front only delays the call", async () => {
  const h = start(), endpoint = `${GOOGLE}one`, page = await h.page(), from = performance.now();
  await h.on(endpoint);
  await page.looks(h.lake);
  h.ask("Which blue?");
  await until("it is told all the same", () => h.s.told(endpoint).includes("Which blue?"));
  expect(h.s.got[0]!.at - from).toBeGreaterThanOrEqual(1200);
});
test("a sign that comes at once counts", async () => {
  const h = start(), endpoint = `${GOOGLE}one`, page = await h.page();
  await h.on(endpoint);
  await page.looks(h.lake);
  h.ask("Which blue?");
  await page.looks(h.lake);
  expect(await h.rest(endpoint, h.lake)).not.toContain("Which blue?");
});
test("who saw it and gave a sign isn't called when the page goes elsewhere, to the back, or away before the patience is over", async () => {
  const endpoint = `${GOOGLE}one`, then = async (does: (page: Awaited<ReturnType<ReturnType<typeof start>["page"]>>, pier: string) => unknown) => {
    const h = start(), page = await h.page();
    await h.on(endpoint);
    await page.looks(h.lake);
    h.ask("Which blue?");
    await noticed();
    await page.looks(h.lake);
    await does(page, h.pier);
    await Bun.sleep(1300);
    return among(await h.rest(endpoint), ["Which blue?"]);
  };
  const [elsewhere, back, away] = await Promise.all([then((p, pier) => p.looks(pier)), then(p => p.looks("", false)), then(p => p.close())]);
  expect({ elsewhere, back, away }).toEqual({ elsewhere: [], back: [], away: [] });
});

// ---- 6: devices that go, and services that refuse ----

test("a device that was signed out gets nothing more, not even what waits, and nor do all when the address changed", async () => {
  const { p, s, on, device, ask, rest, file, phone } = start({ push: { gather: 800 } }), [lost, other] = [await device(), await device()];
  await on(`${GOOGLE}here`);
  await on(`${GOOGLE}lost`, ALL, lost.post);
  await on(`${GOOGLE}other`, ALL, other.post);
  expect(await phone(other.get)).toEqual({ through: "Google", trouble: "" });
  ask("Which blue?");
  await noticed();
  expect((await p.post("/signout", { id: lost.id })).status).toBe(200);
  await rest(`${GOOGLE}here`);
  expect([s.told(`${GOOGLE}other`).includes("Which blue?"), s.told(`${GOOGLE}lost`)]).toEqual([true, ""]);
  const before = s.told(`${GOOGLE}other`);
  ask("Which red?");
  await noticed();
  expect((await p.post("/settings", { mark: file.state().mark, change: { do: "address", address: "https://another.example.ts.net" } })).status).toBe(200);
  expect(await rest(`${GOOGLE}here`)).toContain("Which red?");
  expect([s.told(`${GOOGLE}other`), s.told(`${GOOGLE}lost`)]).toEqual([before, ""]);
});
test("a try that waits doesn't go to a device that was signed out meanwhile", async () => {
  const { p, s, on, device, ask, rest } = start({ push: { again: [600] } }), lost = await device();
  await on(`${GOOGLE}here`);
  await on(`${GOOGLE}lost`, ALL, lost.post);
  s.answer = (_, endpoint) => (endpoint.endsWith("lost") ? 503 : 201);
  ask("Which blue?");
  await until("both are tried", () => s.got.length === 2);
  await p.post("/signout", { id: lost.id });
  await Bun.sleep(700);
  await rest(`${GOOGLE}here`);
  expect(s.got.filter(g => g.endpoint.endsWith("lost"))).toHaveLength(1);
});

test("an address that a service calls void is forgotten, and the page hears so when it asks with it", async () => {
  for (const status of [404, 410]) {
    const { p, s, on, device, ask, rest } = start(), other = await device(), endpoint = `${GOOGLE}one`, asks = async (sub: object) => (await other.post("/push", { sub, choices: ALL, had: true })).json();
    await on(`${GOOGLE}here`);
    const sub = await on(endpoint, ALL, other.post);
    expect(await asks(sub)).toEqual({ ok: true });
    s.answer = (_, to) => (to === endpoint ? status : 201);
    ask("Which blue?");
    await until("it is tried", () => s.told(endpoint).includes("Which blue?"));
    await rest(`${GOOGLE}here`);
    expect([status, s.got.filter(g => g.endpoint === endpoint).length]).toEqual([status, 1]);
    expect(await asks(sub)).toEqual({ ok: true, lost: true });
    const fresh = await on(`${GOOGLE}two`, ALL, other.post);
    expect(await asks(fresh)).toEqual({ ok: true });
    expect(await rest(`${GOOGLE}two`)).toBe(""); // What there was is in front of whoever switched it on again.
    expect((await p.post("/push", { off: true })).status).toBe(200);
  }
});

test("too many, a fault at the service and no answer are tried again a few times, and a success clears what the settings say", async () => {
  const { s, on, ask, phone } = start({ push: { again: [20, 20, 20] } }), endpoint = `${GOOGLE}one`, said = async (so: (trouble: string) => boolean) => { let now = ""; for (const end = Date.now() + 4000; Date.now() < end; await Bun.sleep(10)) if (so(now = (await phone())!.trouble)) return now; throw Error(`the settings say: ${now}`); };
  await on(endpoint);
  s.answer = n => [429, 500, Error("no answer")][n - 1] ?? 201;
  ask("Which blue?");
  await until("the fourth try", () => s.got.length === 4);
  expect(new Set(s.got.map(g => g.words)).size).toBe(1);
  s.answer = () => 503;
  s.got.length = 0;
  ask("Which red?");
  const why = await said(t => t !== "");
  expect([s.got.length, why.includes("Google"), why.includes("fcm"), why.includes("one")]).toEqual([4, true, false, false]);
  s.answer = () => 201;
  ask("Which green?");
  await said(t => t === "");
  expect(among(s.told(endpoint), ["Which green?"])).toEqual(["Which green?"]);
});
test("what was settled meanwhile is not tried again", async () => {
  const { r, s, on, ask, rest } = start({ push: { again: [100] } }), endpoint = `${GOOGLE}one`;
  await on(endpoint);
  const id = ask("Which blue?");
  s.answer = n => { if (n > 1) return 201; r.store.closeQuestion(id); return 500; };
  await until("it is tried", () => s.got.length === 1);
  await rest(endpoint);
  expect(s.got.filter(g => g.words.includes("Which blue?"))).toHaveLength(1);
});
test("any other refusal is not repeated, and the settings say which service it was", async () => {
  for (const status of [400, 401, 403, 413]) {
    const { s, on, ask, rest, phone } = start({ push: { again: [20, 20] } }), endpoint = `${APPLE}one`;
    await on(endpoint);
    s.answer = n => (n === 1 ? status : 201);
    ask("Which blue?");
    await until("it is tried", () => s.got.length === 1);
    let trouble = "";
    for (const end = Date.now() + 4000; !trouble && Date.now() < end; await Bun.sleep(10)) trouble = (await phone())!.trouble;
    expect([status, trouble.includes("Apple"), trouble.includes("web.push")]).toEqual([status, true, false]);
    await rest(endpoint);
    expect(s.got.filter(g => g.words.includes("Which blue?"))).toHaveLength(1);
  }
});
test("a trial goes at once to the device that asks and says why it didn't, and after switching off nothing goes", async () => {
  const { p, s, on, device, ask, rest, phone } = start(), other = await device(), error = async (a: Response) => [a.status, !!((await a.json()) as { error?: string }).error];
  expect(await error(await p.post("/push", { try: true }))).toEqual([409, true]);
  await on(`${GOOGLE}here`);
  await on(`${GOOGLE}other`, ALL, other.post);
  expect((await other.post("/push", { try: true })).status).toBe(200);
  expect(s.got.map(g => g.endpoint)).toEqual([`${GOOGLE}other`]);
  s.answer = () => 403;
  expect(await error(await other.post("/push", { try: true }))).toEqual([409, true]);
  s.answer = () => 201;
  expect((await other.post("/push", { off: true })).status).toBe(200);
  expect(await phone(other.get)).toBe(null);
  s.got.length = 0;
  ask("Which blue?");
  await rest(`${GOOGLE}here`);
  expect(s.told(`${GOOGLE}other`)).toBe("");
});

// ---- 7: who may ask, and what is given away ----

const OPEN = { "/manifest.webmanifest": "application/manifest+json", "/icon-180.png": "image/png", "/icon-192.png": "image/png", "/icon-512.png": "image/png" };
test("without being signed in only the page's icons and its manifest are given, only to be read and only at Fetch's own addresses", async () => {
  const { p } = start(), port = p.server.port, far = { Host: NAME, "X-Forwarded-For": "100.64.0.9" };
  for (const [where, from, Origin] of [["here", {}, p.at], ["far", far, FAR]] as const) {
    for (const [path, type] of Object.entries(OPEN)) {
      const a = await p.get(path, { ...from, Cookie: "" });
      expect([where, path, a.status, a.headers.get("content-type")?.split(";")[0]]).toEqual([where, path, 200, type]);
      expect([where, path, (await p.post(path, {}, { ...from, Origin, Cookie: "" })).status]).toEqual([where, path, 403]);
    }
    for (const path of ["/sw.js", "/phone.js", "/app.js", "/icon.svg", "/style.css", "/settings", "/events", "/manifest.webmanifest/", "/icon-180.png/../sw.js", "/nowhere"]) expect([where, path, (await p.get(path, { ...from, Cookie: "" })).status]).toEqual([where, path, 403]);
  }
  for (const path of Object.keys(OPEN)) for (const from of [{ Host: "evil.example" }, { Host: `localhost:${port}` }, { Host: `evil.${NAME}` }, { ...far, "Tailscale-Funnel-Request": "?1" }]) expect([path, from, (await p.get(path, { ...from, Cookie: "" })).status]).toEqual([path, from, 403]);
  expect((await p.get("/sw.js")).headers.get("content-type")).toContain("javascript");
});
test("only a page of Fetch's own that is signed in can switch notifications on", async () => {
  const { p, s, r, device } = start(), far = await device(), sub = s.sub(`${GOOGLE}one`), body = { sub, choices: ALL };
  for (const h of [{ Cookie: "" }, { Cookie: `fetch_${p.server.port}=wrong` }, { Origin: "" }, { Origin: "https://evil.example" }, { Origin: FAR }, { "Content-Type": "text/plain" }] as Record<string, string>[]) expect([h, (await p.post("/push", body, h)).status]).toEqual([h, 403]);
  for (const h of [{ Cookie: "" }, { Origin: p.at }, { Origin: "https://evil.example" }] as Record<string, string>[]) expect([h, (await far.post("/push", body, h)).status]).toEqual([h, 403]);
  expect(r.store.kept("phones", [])).toEqual([]);
});
test("neither the pushed state nor the settings nor an answer hold a phone's address or keys", async () => {
  const { p, s, r, on, ask, device, phone } = start(), other = await device(), line = await p.events(), secrets: string[] = [];
  const read = async (get: typeof p.get | typeof other.get) => (await get("/settings")).text();
  s.answer = n => (n === 1 ? Error(`no way to ${GOOGLE}secret-one`) : 403);
  for (const [name, post] of [["secret-one", p.post], ["secret-two", other.post]] as const) { const sub = await on(GOOGLE + name, ALL, post); secrets.push(name, sub.keys.p256dh, sub.keys.auth); }
  secrets.push("fcm.googleapis", (await Bun.file(join(r.state, "push.key")).text()).trim());
  ask("Which blue?");
  await until("both are tried", () => s.got.length === 2);
  for (const get of [p.get, other.get]) for (const end = Date.now() + 4000; !(await phone(get as typeof p.get))?.trouble && Date.now() < end;) await Bun.sleep(10);
  ask("Which red?");
  await line.till(x => JSON.stringify(x).includes("Which red?"));
  const all = [JSON.stringify(line.had), JSON.stringify(await (await p.events()).next()), await read(p.get), await read(other.get), await (await p.post("/push", { try: true })).text()].join("\n");
  expect(all).toContain('"trouble":"');
  expect(line.had.some(x => x.own?.push?.used)).toBe(true);
  expect(among(all, secrets)).toEqual([]);
});

test("once is not enough for a service to call an address void: it is tried again, and only then forgotten", async () => {
  let says = 410, asked = 0;
  const h = rig({ page: { push: { gather: 30, patience: 30, again: [30, 30], post: async () => { asked++; return new Response("", { status: says }); } } } }), lake = h.topic("Lake survey"), p = h.open();
  const sub = { endpoint: `${GOOGLE}new`, keys: { p256dh: RFC.public, auth: RFC.auth } }, phones = () => h.store.kept<unknown[]>("phones", []).length;
  const ask = (text: string) => h.store.ask(lake.agent, { kind: "look", text, options: [{ label: "A", line: "dark" }] });
  expect((await p.post("/push", { sub, choices: { questions: true } })).status).toBe(200);
  await noticed();
  ask("Which blue?");
  await until("it was tried", () => asked >= 1);
  says = 201;
  await until("it went the second time", () => asked >= 2);
  await noticed();
  expect([asked, phones()]).toEqual([2, 1]);
  says = 410;
  ask("Which red?");
  await until("it is forgotten", () => phones() === 0);
  expect(asked).toBe(5);
});

// ---- 8: what was settled leaves the phone ----

const CLEARS = { clears: true };
/** What one address was sent, the oldest first. */
const to = (h: ReturnType<typeof start>, endpoint: string) => h.s.got.filter(g => g.endpoint === endpoint).map(g => g.say);
/** The calls that came only to take something away. */
const clearing = (h: ReturnType<typeof start>, endpoint: string) => to(h, endpoint).filter(say => say.clear);
/** Sends what `make` makes as a notification of its own, and gives that. */
async function sent(h: ReturnType<typeof start>, endpoint: string, make: () => unknown): Promise<Said> {
  const had = to(h, endpoint).length;
  make();
  await until("it is sent", () => to(h, endpoint).length > had);
  await Bun.sleep(20); // By then Fetch has noted that it went.
  return to(h, endpoint)[had]!;
}
/** The numbers that the next notification to this address says are over. It asks something that stays open. */
const named = async (h: ReturnType<typeof start>, endpoint: string) => [...((await sent(h, endpoint, () => h.ask(`Mark ${crypto.randomUUID().slice(0, 8)}?`))).over ?? [])].sort();

test("every notification has a number of its own, and all tries of the same one have the same", async () => {
  const h = start({ push: { again: [20] } }), endpoint = `${GOOGLE}one`;
  await h.on(endpoint);
  h.s.answer = n => (n === 1 ? 500 : 201);
  h.ask("Which blue?");
  await until("it is tried twice", () => h.s.got.length === 2);
  await sent(h, endpoint, () => h.ask("Which red?"));
  expect((await h.p.post("/push", { try: true })).status).toBe(200);
  const [first, again, next, trial] = to(h, endpoint).map(say => say.n);
  expect([!!first, again, new Set([first, next, trial]).size, !!trial]).toEqual([true, first, 3, true]);
});

test("a notification is over when all it asked is settled or snoozed, or, when it asked nothing, all it told is read, snoozed or seen; a look at a question isn't enough", async () => {
  const h = start(), { r } = h, endpoint = `${GOOGLE}one`, page = await h.page(), n: Record<string, string> = {}, ids: Record<string, string> = {};
  // Somebody was at the main chat, but before any of this.
  await page.looks("");
  await page.looks("", false);
  await h.on(endpoint);
  const make: Record<string, () => string[]> = {
    answered: () => [h.ask("Answered?")], closed: () => [h.ask("Closed?")], withdrawn: () => [h.ask("Withdrawn?")], snoozed: () => [h.ask("Snoozed?")], refused: () => [h.hold("Buy it?")], both: () => [h.ask("Both, one?"), h.ask("Both, two?")],
    read: () => [h.report("Read.")], urgent: () => [h.report("It burned.", true)], put: () => [h.report("Put off.")], asked: () => [h.ask("With a report?"), h.report("Beside a question.")],
    open: () => [h.ask("Open?")], waits: () => [h.hold("Sell it?")], half: () => [h.ask("Half, one?"), h.ask("Half, two?")], unread: () => [h.report("Unread.")], some: () => [h.report("Some, one."), h.report("Some, two.")], told: () => [h.ask("Only its report is read?"), h.report("Read beside a question.")],
    brief: () => [h.brief("All is well.")], briefed: () => [h.brief("All went well."), h.report("Read beside a brief.")],
  };
  for (const [what, f] of Object.entries(make)) n[what] = (await sent(h, endpoint, () => f().forEach((id, i) => { ids[`${what}${i}`] = id; }))).n;
  const numbers = (...of: string[]) => of.map(x => n[x]!).sort(), id = (x: string) => ids[x]!;
  ok(r.store.answer(id("answered0"), { option: "A" }));
  for (const x of ["closed0", "both0", "both1", "asked0", "half0"]) ok(r.store.closeQuestion(id(x)));
  ok(r.store.withdraw(id("withdrawn0"), r.store.agentsOn(h.lake)[0]!.id));
  r.store.amend(id("refused0"), { state: "dropped" });
  r.fetch.snooze([id("snoozed0"), id("put0")]);
  r.fetch.read(["read0", "urgent0", "some0", "told1", "briefed1"].map(id));
  expect(await named(h, endpoint)).toEqual(numbers("answered", "closed", "withdrawn", "snoozed", "refused", "both", "read", "urgent", "put", "asked"));
  // The main chat shows all of it but what waits for a yes.
  await page.looks("");
  await page.looks("", false);
  expect(await named(h, endpoint)).toEqual(numbers("brief", "briefed"));
}, 20_000);

test("each phone hears of its own that are over, with any call and once, and again with the next after one that failed", async () => {
  const h = start(), { r, p, s } = h, [one, two] = [`${GOOGLE}one`, `${GOOGLE}two`], other = await h.device();
  await h.on(one, { questions: true });
  await h.on(two, { questions: false, work: true }, other.post);
  let blue = "", done = "";
  const asked = await sent(h, one, () => { blue = h.ask("Which blue?"); }), told = await sent(h, two, () => { done = h.report("Measured."); });
  expect([asked.over ?? [], told.over ?? []]).toEqual([[], []]);
  ok(r.store.closeQuestion(blue));
  r.fetch.read([done]);
  s.answer = () => 403;
  expect(await named(h, one)).toEqual([asked.n]);
  s.answer = () => 201;
  expect(await named(h, one)).toEqual([asked.n]);
  expect(await named(h, one)).toEqual([]);
  expect((await other.post("/push", { try: true })).status).toBe(200);
  expect(to(h, two).at(-1)!.over).toEqual([told.n]);
  expect((await sent(h, two, () => h.report("Counted."))).over ?? []).toEqual([]);
  expect((await p.post("/push", { try: true })).status).toBe(200);
  expect(to(h, one).at(-1)!.over ?? []).toEqual([]);
});

test("what is settled close together leaves a phone by one quiet call, unless its page is too old, its user doesn't want that, or it was sent nothing of it", async () => {
  const h = start({ push: { settle: 900 } }), { r } = h, ends = ["new", "old", "off", "else"].map(x => GOOGLE + x) as [string, string, string, string], [fresh, old, off, other] = ends, devices = [await h.device(), await h.device(), await h.device()];
  await h.on(fresh, ALL, h.p.post, CLEARS); // It doesn't say `clear`, as pages before didn't.
  await h.on(old, ALL, devices[0]!.post);
  await h.on(off, { ...ALL, clear: false }, devices[1]!.post, CLEARS);
  await h.on(other, { questions: false, work: false, briefs: true }, devices[2]!.post, CLEARS);
  const ids: string[] = [];
  for (const text of ["Which blue?", "Which red?"]) await sent(h, fresh, () => ids.push(h.ask(text)));
  const had = (endpoint: string) => to(h, endpoint).filter(say => !say.clear).map(say => say.n).sort(), before = Object.fromEntries(ends.map(e => [e, had(e)])), from = performance.now();
  ok(r.store.closeQuestion(ids[0]!));
  await Bun.sleep(400);
  ok(r.store.closeQuestion(ids[1]!));
  await until("they are taken away", () => clearing(h, fresh).length > 0);
  const call = h.s.got.find(g => g.say.clear)!;
  expect(call.at - from).toBeGreaterThanOrEqual(850);
  expect([[...call.say.over!].sort(), !!call.say.n, before[fresh]!.includes(call.say.n), !!call.say.title, !!call.say.body, call.headers.get("urgency") === "high"]).toEqual([before[fresh]!, true, false, true, true, false]);
  await Bun.sleep(1300);
  expect(ends.map(e => clearing(h, e).length)).toEqual([1, 0, 0, 0]);
  await sent(h, fresh, () => h.ask("Which green?"));
  await until("the others are told, too", () => to(h, old).length === 3 && to(h, off).length === 3);
  expect([to(h, fresh), to(h, old), to(h, off)].map(all => [...(all.at(-1)!.over ?? [])].sort())).toEqual([[], before[old]!, before[off]!]);
});

test("what another call took along in the meantime needs none of its own", async () => {
  const h = start({ push: { settle: 900 } }), endpoint = `${GOOGLE}one`;
  await h.on(endpoint, ALL, h.p.post, CLEARS);
  let id = "";
  const { n } = await sent(h, endpoint, () => { id = h.ask("Which blue?"); });
  ok(h.r.store.closeQuestion(id));
  expect(await named(h, endpoint)).toEqual([n]);
  await Bun.sleep(1300);
  expect(clearing(h, endpoint)).toEqual([]);
});

test("a brief that somebody saw on a page leaves the phone by itself", async () => {
  const h = start({ push: { settle: 100 } }), endpoint = `${GOOGLE}one`, page = await h.page();
  await h.on(endpoint, ALL, h.p.post, CLEARS);
  const { n } = await sent(h, endpoint, () => h.brief("All is well."));
  await Bun.sleep(1000); // All that its coming set going is done, so nothing but the look can bring this about.
  await page.looks("");
  await until("it is taken away", () => clearing(h, endpoint).length > 0);
  expect(clearing(h, endpoint)[0]!.over).toEqual([n]);
}, 8000);

/** Makes all that is noted of what was sent this much older. Fetch takes that time from the computer's own clock. */
const age = (r: Rig, ms: number) => r.store.keep("phonesShown", Object.fromEntries(Object.entries(r.store.kept<Record<string, { at: number }[]>>("phonesShown", {})).map(([e, list]) => [e, list.map(x => ({ ...x, at: x.at - ms }))])));

test("what a phone no longer shows is forgotten for that phone only, but not what was sent a moment ago", async () => {
  const h = start({ push: { settle: 300 } }), [here, far] = [`${GOOGLE}here`, `${GOOGLE}far`], other = await h.device(), ids: string[] = [];
  await h.on(here, ALL, h.p.post, CLEARS);
  await h.on(far, ALL, other.post, CLEARS);
  const next = (text: string) => sent(h, here, () => ids.push(h.ask(text)));
  const still = await next("Still there?");
  await next("Swiped away?");
  age(h.r, 15_000);
  const late = await next("On its way?");
  age(h.r, 10_000); // Now the first two are 25 seconds old, and the last one 10.
  expect((await h.p.post("/push", { left: [still.n, 7, "nothing Fetch knows"] })).status).toBe(200);
  await until("the other one has them all", () => to(h, far).length === 3);
  const all = to(h, far).map(say => say.n).sort();
  for (const id of ids) ok(h.r.store.closeQuestion(id));
  await until("both are called", () => clearing(h, here).length > 0 && clearing(h, far).length > 0);
  expect([[...clearing(h, here)[0]!.over!].sort(), [...clearing(h, far)[0]!.over!].sort()]).toEqual([[still.n, late.n].sort(), all]);
});
test("when all were swiped away nothing is called for", async () => {
  const h = start({ push: { settle: 50 } }), endpoint = `${GOOGLE}one`;
  await h.on(endpoint, ALL, h.p.post, CLEARS);
  let id = "";
  await sent(h, endpoint, () => { id = h.ask("Which blue?"); });
  age(h.r, 30_000);
  expect((await h.p.post("/push", { left: [] })).status).toBe(200);
  ok(h.r.store.closeQuestion(id));
  await Bun.sleep(600);
  expect(await named(h, endpoint)).toEqual([]);
  expect(clearing(h, endpoint)).toEqual([]);
});

test("what was settled while Fetch was closed is taken away afterwards, and what still stands is not", async () => {
  let h = start({ push: { settle: 100 } });
  const endpoint = `${GOOGLE}one`;
  await h.on(endpoint, ALL, h.p.post, CLEARS);
  let id = "";
  const { n } = await sent(h, endpoint, () => { id = h.ask("Which blue?"); });
  await sent(h, endpoint, () => h.ask("Which red?"));
  h = await anew(h, r => { ok(r.store.closeQuestion(id)); }, { settle: 100 });
  await until("it is taken away", () => clearing(h, endpoint).length > 0);
  expect(clearing(h, endpoint)[0]!.over).toEqual([n]);
});
test("a brief that was sent before Fetch was started anew is over once somebody sees it after that, and not before", async () => {
  let h = start(), page = await h.page();
  const endpoint = `${GOOGLE}one`;
  await h.on(endpoint);
  // Somebody was there a few times before it came.
  for (let i = 0; i < 3; i++) await page.looks("");
  await page.looks("", false);
  const { n } = await sent(h, endpoint, () => h.brief("All is well."));
  h = await anew(h);
  expect(await named(h, endpoint)).toEqual([]);
  page = await h.page();
  await page.looks("");
  await page.looks("", false);
  expect(await named(h, endpoint)).toEqual([n]);
});

test("a phone that was switched off or signed out in the meantime is not called to take anything away", async () => {
  const h = start({ push: { settle: 900 } }), ends = ["here", "off", "lost"].map(x => GOOGLE + x), [off, lost] = [await h.device(), await h.device()];
  for (const [i, post] of [h.p.post, off.post, lost.post].entries()) await h.on(ends[i]!, ALL, post, CLEARS);
  let id = "";
  await sent(h, ends[0]!, () => { id = h.ask("Which blue?"); });
  await until("all have it", () => ends.every(e => to(h, e).length === 1));
  ok(h.r.store.closeQuestion(id));
  await noticed();
  expect((await off.post("/push", { off: true })).status).toBe(200);
  expect((await h.p.post("/signout", { id: lost.id })).status).toBe(200);
  await until("the one that is left is called", () => clearing(h, ends[0]!).length > 0);
  await noticed();
  expect(ends.map(e => clearing(h, e).length)).toEqual([1, 0, 0]);
});
for (const how of ["switched off", "signed out"]) test(`of what was sent to a phone nothing is kept once it is ${how}`, async () => {
  const h = start(), endpoint = `${GOOGLE}gone`, other = await h.device(), kept = () => JSON.stringify(h.r.store.kept("phonesShown", {}));
  await h.on(endpoint, ALL, other.post, CLEARS);
  await sent(h, endpoint, () => h.ask("Which blue?"));
  expect(kept()).toContain(endpoint);
  expect((await (how === "switched off" ? other.post("/push", { off: true }) : h.p.post("/signout", { id: other.id }))).status).toBe(200);
  await noticed();
  expect(kept()).not.toContain(endpoint);
});

// ---- 9: Apple's browsers, which close nothing in its first 30 seconds, so that a line which only tells of settled ones stays ----

/** Asks this in a notification of its own, and gives its number and how to settle it. */
async function asked(h: ReturnType<typeof start>, endpoint: string, text: string) {
  let id = "";
  const { n } = await sent(h, endpoint, () => { id = h.ask(text); });
  return { n, settle: () => { ok(h.r.store.closeQuestion(id)); } };
}
const numbers = (...of: { n: string }[]) => of.map(x => x.n).sort(), over = (say: Said) => [...(say.over ?? [])].sort();
/** How many a clearing line says were settled. */
const many = (say: Said) => Number(say.title.match(/\d+/)?.[0]);
/** The longest that Fetch takes from a change to a call with a `settle` of 100, with some to spare. */
const soon = () => Bun.sleep(900);

test("Apple gets a call that only takes away once two can go, an earlier such line counted; one alone waits for the next notification", async () => {
  const h = start({ push: { settle: 100, young: 20_000 } }), endpoint = "https://api.push.apple.com/one";
  await h.on(endpoint, ALL, h.p.post, CLEARS);
  const [one, two, three, four, five] = [await asked(h, endpoint, "One?"), await asked(h, endpoint, "Two?"), await asked(h, endpoint, "Three?"), await asked(h, endpoint, "Four?"), await asked(h, endpoint, "Five?")];
  age(h.r, 30_000);
  one.settle();
  await soon();
  expect(clearing(h, endpoint)).toEqual([]);
  expect(await named(h, endpoint)).toEqual([one.n]);
  two.settle(); three.settle();
  await until("two are taken away", () => clearing(h, endpoint).length === 1);
  const first = clearing(h, endpoint)[0]!;
  expect([over(first), many(first), !!first.n]).toEqual([numbers(two, three), 2, true]);
  await Bun.sleep(20);
  age(h.r, 30_000);
  four.settle();
  await until("the line and one more are taken away", () => clearing(h, endpoint).length === 2);
  const second = clearing(h, endpoint)[1]!;
  expect([over(second), many(second)]).toEqual([numbers(first, four), 1]);
  // That line alone brings no call, however old it is and whatever changes; it goes with the next notification.
  await Bun.sleep(20);
  age(h.r, 30_000);
  h.r.fetch.changed();
  await soon();
  expect(clearing(h, endpoint)).toHaveLength(2);
  expect(await named(h, endpoint)).toEqual([second.n]);
  // Once it is gone it counts no more.
  five.settle();
  await soon();
  expect(clearing(h, endpoint)).toHaveLength(2);
}, 20_000);

test("what is too young for Apple goes unnamed in every call and is named in a later one", async () => {
  const h = start({ push: { settle: 100, young: 20_000 } }), endpoint = `${APPLE}one`, trial = async () => { expect((await h.p.post("/push", { try: true })).status).toBe(200); return over(to(h, endpoint).at(-1)!); };
  await h.on(endpoint, ALL, h.p.post, CLEARS);
  const old = [await asked(h, endpoint, "One?"), await asked(h, endpoint, "Two?"), await asked(h, endpoint, "Three?")];
  age(h.r, 30_000);
  const young = [await asked(h, endpoint, "Four?"), await asked(h, endpoint, "Five?")];
  old[0]!.settle(); young[0]!.settle(); young[1]!.settle();
  await soon();
  expect(clearing(h, endpoint)).toEqual([]); // Three are settled, but only one can go.
  expect(await named(h, endpoint)).toEqual([old[0]!.n]);
  expect(await trial()).toEqual([]);
  age(h.r, 30_000);
  expect(await trial()).toEqual(numbers(...young));
  expect(await trial()).toEqual([]);
});

test("what was too young for Apple is taken away by itself once it is old enough, and once", async () => {
  const young = 1500, h = start({ push: { settle: 100, young } }), endpoint = `${APPLE}one`;
  await h.on(endpoint, ALL, h.p.post, CLEARS);
  const old = [await asked(h, endpoint, "One?"), await asked(h, endpoint, "Two?")];
  age(h.r, 30_000);
  const late = [await asked(h, endpoint, "Three?"), await asked(h, endpoint, "Four?")], came = h.s.got.at(-1)!.at;
  for (const x of [...old, ...late]) x.settle();
  await until("the old ones are taken away", () => clearing(h, endpoint).length === 1);
  expect(over(clearing(h, endpoint)[0]!)).toEqual(numbers(...old));
  await until("the others are, too", () => clearing(h, endpoint).length === 2);
  const call = h.s.got.at(-1)!;
  expect(over(call.say)).toEqual(expect.arrayContaining(numbers(...late)));
  expect(many(call.say)).toBe(2);
  expect(call.at - came).toBeGreaterThan(young - 50);
  await Bun.sleep(young + 900);
  expect(clearing(h, endpoint)).toHaveLength(2);
}, 10_000);

test("while something is too young for one iPhone, neither what is old enough there nor another phone has to wait for it", async () => {
  const h = start({ push: { settle: 100, young: 20_000 } }), [apple, google] = [`${APPLE}one`, `${GOOGLE}one`], other = await h.device();
  await h.on(apple, { questions: true, work: false }, h.p.post, CLEARS);
  await h.on(google, { questions: false, work: true }, other.post, CLEARS);
  const old = [await asked(h, apple, "One?"), await asked(h, apple, "Two?")];
  age(h.r, 30_000);
  const young = [await asked(h, apple, "Three?"), await asked(h, apple, "Four?")];
  let report = "";
  const measured = await sent(h, google, () => { report = h.report("Measured."); });
  for (const x of young) x.settle();
  await soon();
  expect([apple, google].map(e => clearing(h, e).length)).toEqual([0, 0]);
  h.r.fetch.read([report]);
  for (const x of old) x.settle();
  await soon();
  expect({ google: clearing(h, google).map(over), apple: clearing(h, apple).map(over) }).toEqual({ google: [[measured.n]], apple: [numbers(...old)] });
  // Elsewhere the program closes the line itself, so nothing may tell it that it stays.
  expect(JSON.stringify(clearing(h, google)[0])).not.toContain("stays");
}, 10_000);

test("a clearing call that Apple refused isn't tried in a loop, and what it named goes with the next notification", async () => {
  const h = start({ push: { settle: 50, young: 0 } }), endpoint = `${APPLE}one`;
  await h.on(endpoint, ALL, h.p.post, CLEARS);
  const both = [await asked(h, endpoint, "One?"), await asked(h, endpoint, "Two?")];
  h.s.answer = () => (h.s.got.at(-1)!.say.clear ? 403 : 201);
  for (const x of both) x.settle();
  await until("it is tried", () => clearing(h, endpoint).length > 0);
  await Bun.sleep(1500);
  // That it failed is news for the page, and may bring a second try.
  expect(clearing(h, endpoint).length).toBeLessThanOrEqual(2);
  expect(await named(h, endpoint)).toEqual(numbers(...both));
});
test("nor is it while another phone waits for something to be old enough", async () => {
  const h = start({ push: { settle: 50, young: 20_000 } }), [apple, google] = [`${APPLE}one`, `${GOOGLE}one`], other = await h.device();
  await h.on(apple, ALL, h.p.post, CLEARS);
  await h.on(google, ALL, other.post, CLEARS);
  const both = [await asked(h, apple, "One?"), await asked(h, apple, "Two?")];
  await until("both phones have them", () => to(h, google).length === 2);
  await Bun.sleep(20);
  h.s.answer = (_, endpoint) => (endpoint === google ? 403 : 201);
  for (const x of both) x.settle();
  await until("it is tried", () => clearing(h, google).length > 0);
  await Bun.sleep(1500);
  expect(clearing(h, google).length).toBeLessThanOrEqual(2);
});

test("an iPhone whose user doesn't want that, or whose page is too old, gets no clearing call", async () => {
  const h = start({ push: { settle: 50, young: 0 } }), ends = ["wants", "off", "old"].map(x => APPLE + x), devices = [await h.device(), await h.device()];
  await h.on(ends[0]!, ALL, h.p.post, CLEARS);
  await h.on(ends[1]!, { ...ALL, clear: false }, devices[0]!.post, CLEARS);
  await h.on(ends[2]!, ALL, devices[1]!.post);
  const both = [await asked(h, ends[0]!, "One?"), await asked(h, ends[0]!, "Two?")];
  await until("all have them", () => ends.every(e => to(h, e).length === 2));
  const had = ends.map(e => numbers(...to(h, e)));
  for (const x of both) x.settle();
  await until("the first is called", () => clearing(h, ends[0]!).length === 1);
  await soon();
  expect(ends.map(e => clearing(h, e).length)).toEqual([1, 0, 0]);
  h.ask("Three?");
  await until("all are told", () => ends.every(e => to(h, e).some(say => say.body.includes("Three?"))));
  expect(ends.slice(1).map(e => over(to(h, e).at(-1)!))).toEqual(had.slice(1));
});

const program = await Bun.file(join(import.meta.dir, "../web/sw.js")).text();
/** An iPhone with Fetch's own program: each call it is given arrives 31 seconds after the one before, and closing one that is younger than 30 does nothing. */
function iphone() {
  let now = 0, push = (_: object) => {};
  const all: { title: string; data: { n?: string; clear?: boolean }; at: number; open: boolean; close(): void }[] = [], standing = () => all.filter(n => n.open);
  const registration = {
    showNotification: async (title: string, { data }: { data: object }) => { const n = { title, data: structuredClone(data), at: now, open: true, close() { if (now - n.at >= 30_000) n.open = false; } }; all.push(n); },
    getNotifications: async () => standing(),
  };
  new Function("self", program)({ registration, clients: {}, skipWaiting() {}, addEventListener: (what: string, f: typeof push) => { if (what === "push") push = f; } });
  return { all, standing, async gets(words: string) { now += 31_000; let done: unknown; push({ data: { json: () => JSON.parse(words) }, waitUntil: (p: unknown) => { done = p; } }); await done; } };
}
test("whatever is asked and settled, in any order, an iPhone that is on shows all that is open, at most one line, and never two that could go", async () => {
  // a: a question comes. s: the oldest open one is settled, S: the newest. t: the trial, which stays until it is tapped.
  await Promise.all(["aasaSSas", "aaaassassS", "aaSsataass"].map(async steps => {
    // On the phone's clock all that Fetch sends is old by the time the next one comes, so on Fetch's own nothing has to be.
    const h = start({ push: { settle: 50, young: 0 } }), endpoint = `${APPLE}one`, phone = iphone(), open: Awaited<ReturnType<typeof asked>>[] = [];
    let given = 0, trials = 0;
    await h.on(endpoint, ALL, h.p.post, CLEARS);
    const lines = () => phone.standing().filter(n => n.data.clear), arrive = async () => {
      for (const g of h.s.got.slice(given)) {
        const had = phone.all.length;
        await phone.gets(g.words);
        given++;
        expect([steps, given, phone.all.length - had, phone.standing().at(-1) === phone.all.at(-1), lines().length]).toEqual([steps, given, 1, true, g.say.clear ? 1 : 0]);
      }
    };
    for (const step of steps) {
      if (step === "a") open.push(await asked(h, endpoint, `Q${open.length}?`));
      else if (step === "t") { trials++; expect((await h.p.post("/push", { try: true })).status).toBe(200); }
      else (step === "s" ? open.shift() : open.pop())!.settle();
      await Bun.sleep(450); // Fetch has looked, and called if it wanted to.
      await arrive();
      const still = phone.standing().map(n => n.data.n), trial = phone.standing().filter(n => n.title === "This is how Fetch calls you").length;
      expect([steps, given, open.every(x => still.includes(x.n)), trial, still.length - open.length - trial <= 1]).toEqual([steps, given, true, trials, true]);
    }
    expect(clearing(h, endpoint).length).toBeGreaterThan(0);
    await h.r.end();
  }));
}, 40_000);
