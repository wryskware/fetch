// Notifications on a phone as its browser sees them: what is missing there and how that is said, the page's part (`web/phone.js` with `web/alarm.js`) in a made-up browser, and the
// program that the browser wakes (`web/sw.js`), run as it is with a made-up `self`. What is sent, and when, is in `push.test.ts`.
import { join } from "node:path";
import { expect, test } from "bun:test";
// @ts-expect-error the page's own script has no types
import { isPhone, lacks } from "../web/phone.js";
// @ts-expect-error the page's own script has no types
import { leaveSays, settings } from "../web/settings.js";
import { element, useDom, within, wordsIn } from "./testing/page-dom";
import { browser } from "./testing/tabs";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

// ---- what is missing ----

test("phones and tablets are told from computers, also an iPad that calls itself a Mac and a Windows laptop with a touch screen", () => {
  for (const [userAgent, maxTouchPoints, phone] of [[IPHONE, 5, true], [IPAD, 5, true], [MAC, 5, true], [ANDROID, 5, true], [MAC, 0, false], [LINUX, 0, false], [LINUX, 10, false], [WINDOWS, 10, false]] as const)
    expect([userAgent, maxTouchPoints, isPhone({ userAgent, maxTouchPoints })]).toEqual([userAgent, maxTouchPoints, phone]);
});
test("what is missing on a phone: a safe address before all, on Apple's the Home Screen and then a newer system, on Android nothing when the browser has it", () => {
  for (const userAgent of [IPHONE, IPAD, MAC]) {
    const is = (o: object) => lacks({ userAgent, secure: true, standalone: true, has: true, ...o });
    // Outside the Home Screen Safari has no push, however new it is, so that says nothing about its age.
    expect([is({}), is({ standalone: false, has: false }), is({ standalone: false }), is({ has: false }), is({ secure: false, has: false }), is({ secure: false, standalone: false, has: false })]).toEqual(["", "home", "home", "old", "https", "https"]);
  }
  const is = (o: object) => lacks({ userAgent: ANDROID, secure: true, standalone: false, has: true, ...o });
  expect([is({}), is({ standalone: true }), is({ secure: false, has: false })]).toEqual(["", "", "https"]);
  expect(is({ has: false })).not.toBe("");
});
test("each thing that is missing, and each answer of the browser, has a sentence of its own that says what to do", () => {
  const says = Object.fromEntries(["none", "home", "old", "https", "denied", "granted"].map(l => [l, leaveSays(l, false, true) as string]));
  expect(new Set(Object.values(says)).size).toBe(6);
  for (const [leave, word] of Object.entries({ home: "Home Screen", old: "iOS", https: "https", denied: "Allow" })) expect([leave, says[leave]!.includes(word)]).toEqual([leave, true]);
  // On a computer it is as it was.
  expect(leaveSays("granted")).not.toBe(says.granted);
  expect(leaveSays("denied")).not.toBe(says.denied);
  expect(leaveSays("default", true, true)).toMatch(/again/);
});

// ---- the page's part ----

const question = (id: string) => ({ id, topic: "lake", question: `Which ${id}?` });
const KEY = "BAECAw", state = (queue: object[] = []) => ({ topics: [{ id: "lake" }], queue, holds: [], reports: [], main: { floor: 1, entries: [] }, push: { key: KEY, used: false } });
/** A phone's browser. It gives a new address each time it is asked for one; Fetch calls those in `void_` lost. */
function onPhone({ userAgent = IPHONE, standalone = true, kept = {} as Record<string, string>, leave = "granted" as "granted" | "denied" | "default", answer = "granted" as "granted" | "denied" } = {}) {
  const asked: { path: string; body: any }[] = [], void_ = new Set<string>(), p = { asked, void_, sub: null as any, registered: [] as string[], made: 0, open: [] as { data: unknown; closed: boolean; close(): void }[], /** What the browser lists instead of `open`. */ list: null as null | (() => Promise<object[]>) };
  const pushManager = {
    getSubscription: async () => p.sub,
    async subscribe({ userVisibleOnly, applicationServerKey }: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) {
      if (!userVisibleOnly) throw Error("a browser wants every push to be seen");
      const endpoint = `https://web.push.apple.com/${++p.made}`;
      return p.sub = { endpoint, options: { applicationServerKey: new Uint8Array(applicationServerKey).buffer }, unsubscribe: async () => { p.sub = null; return true; } };
    },
  };
  const registration = { pushManager, getNotifications: async () => p.list?.() ?? p.open.filter(n => !n.closed) };
  const b = browser({ kept, leave, answer, more: {
    navigator: { userAgent, maxTouchPoints: 5, standalone, serviceWorker: { register: async (path: string) => { p.registered.push(path); return registration; }, ready: Promise.resolve(registration), getRegistration: async () => registration } },
    window: { PushManager: class {}, Notification: class {} }, globals: { isSecureContext: true, matchMedia: () => ({ matches: false }) },
    ask: async (path, body) => { asked.push({ path, body: { ...body, ...(body.sub && { sub: body.sub.endpoint }) } }); return body.had && void_.has(body.sub.endpoint) ? { ok: true, lost: true } : { ok: true }; },
  } });
  return { b, p };
}
const chosen = { alerts: JSON.stringify({ notify: true, sound: false, questions: true, work: false, briefs: false }) };

test("switched on, a phone's page gives Fetch its address and the choices, shows nothing itself and doesn't count as one that calls", async () => {
  const { b, p } = onPhone({ leave: "default" }), t = await b.open(state());
  expect(p.asked).toEqual([]);
  expect(await t.alarm.notifications(true)).toBe(true);
  expect(p.registered).toContain("/sw.js");
  expect(new Uint8Array(p.sub.options.applicationServerKey)).toEqual(new Uint8Array(Buffer.from(KEY, "base64url")));
  expect(p.asked).toMatchObject([{ path: "/push", body: { sub: p.sub.endpoint, choices: { questions: true, work: false, briefs: false }, clears: true } }]);
  t.alarm.set({ work: true });
  await b.flush();
  expect(p.asked.at(-1)).toMatchObject({ path: "/push", body: { sub: p.sub.endpoint, choices: { questions: true, work: true, briefs: false } } });
  await b.news(state([question("blue")]), t);
  expect([b.notes, t.claims.includes(true)]).toEqual([[], false]);
  expect(await t.alarm.tryNotification()).toBe(true);
  expect([p.asked.at(-1), b.notes]).toEqual([{ path: "/push", body: { try: true } }, []]);
  expect(await t.alarm.notifications(false)).toBe(true);
  expect([p.asked.at(-1), p.sub, t.alarm.choices.notify]).toEqual([{ path: "/push", body: { off: true } }, null, false]);
});
test("a phone whose user refuses, or whose page is not on the Home Screen, gives no address", async () => {
  const refused = onPhone({ leave: "default", answer: "denied" }), t = await refused.b.open(state());
  expect([await t.alarm.notifications(true), refused.p.asked, t.alarm.choices.notify]).toEqual([false, [], false]);
  const page = onPhone({ standalone: false });
  expect((await page.b.open(state())).alarm.leave()).toBe("home");
  expect(page.p.asked).toEqual([]);
});
test("a page that is opened again says its address again, and gets a new one when Fetch has lost it or has another key", async () => {
  const { b, p } = onPhone({ kept: chosen }), t = await b.open(state()), last = () => p.asked.at(-1)!.body;
  t.reconnects(state());
  await b.flush();
  const first = p.sub.endpoint;
  expect(last()).toMatchObject({ sub: first });
  t.reconnects(state());
  await b.flush();
  expect([p.sub.endpoint, last()]).toMatchObject([first, { sub: first, had: true }]);
  p.void_.add(first);
  t.reconnects(state());
  await b.flush();
  const second = p.sub.endpoint;
  expect(second).not.toBe(first);
  expect(last()).toMatchObject({ sub: second, clears: true });
  expect(last().had).not.toBe(true);
  t.reconnects({ ...state(), push: { key: "BAkJCQ", used: false } });
  t.reconnects({ ...state(), push: { key: "BAkJCQ", used: false } }); // By now the page has heard of the other key.
  await b.flush();
  expect(new Uint8Array(p.sub.options.applicationServerKey)).toEqual(new Uint8Array(Buffer.from("BAkJCQ", "base64url")));
  expect(last().sub).toBe(p.sub.endpoint);
});
test("a phone's page takes away a notification when all it asked is settled", async () => {
  const { b, p } = onPhone({ kept: chosen }), note = (id: string) => { const n = { data: { what: [{ id, kind: "question", chat: "lake" }] }, closed: false, close() { n.closed = true; } }; p.open.push(n); return n; };
  const t = await b.open(state([question("blue"), question("red")])), [blue, red] = [note("blue"), note("red")];
  t.hears(state([question("red")]));
  await b.flush();
  expect([blue!.closed, red!.closed]).toEqual([true, false]);
});
test("a phone's page tells Fetch which notifications are still there when that changed, also when none are left, and anew after it was away", async () => {
  const { b, p } = onPhone({ kept: chosen }), note = (id: string, n?: string) => { const x = { data: { what: [{ id, kind: "question", chat: "lake" }], n }, closed: false, close() { x.closed = true; } }; p.open.push(x); return x; };
  const told = () => p.asked.splice(0).flatMap(a => (a.body.left ? [a.body.left] : [])), both = state([question("blue"), question("red")]), one = state([question("red")]), t = await b.open(both);
  const hears = async (s: object) => { t.hears(s); await b.flush(); return told(); };
  note("blue", "n-blue");
  const red = note("red", "n-red");
  note("red"); // From an older Fetch, without a number.
  told();
  expect(await hears(both)).toEqual([["n-blue", "n-red"]]);
  expect(await hears(both)).toEqual([]);
  expect(await hears(one)).toEqual([["n-red"]]); // The page took the other one away itself.
  red.close();
  expect(await hears(one)).toEqual([[]]);
  expect(await hears(one)).toEqual([]);
  t.focus(); // It was away, and is seen again.
  await b.flush();
  expect(told()).toEqual([[]]);
  expect(await hears(one)).toEqual([]);
});
test("on a computer nothing of this happens: the page shows its notifications itself and says that it calls", async () => {
  const asked: string[] = [], b = browser({ kept: chosen, more: { navigator: { userAgent: LINUX, maxTouchPoints: 0 }, ask: async path => { asked.push(path); } } }), t = await b.open(state());
  await b.news(state([question("blue")]), t);
  expect([b.notes.length, t.says, asked]).toEqual([1, true, []]);
});

// ---- what the browser wakes ----

const program = await Bun.file(join(import.meta.dir, "../web/sw.js")).text();
interface Shown { title: string; body: string; silent: boolean; data: unknown; closed: boolean; at: number }
/** The program with nothing but what a browser gives it. `open` are Fetch's pages; `lag` is how long the browser's list stays behind what was shown, in milliseconds.
 * With a `clock` it is one of Apple's since iOS 26.5: it does nothing when a notification is closed in its first 30 seconds, and tells nobody. */
function woken(open: { focus(): Promise<unknown>; postMessage(m: unknown): void }[] = [], lag = 0, clock?: { now: number }) {
  const on = new Map<string, (e: object) => void>(), shown: Shown[] = [], listed = new Map<Shown, number>(), did: string[] = [], opened: string[] = [];
  const self = {
    addEventListener: (what: string, f: (e: object) => void) => { on.set(what, f); }, skipWaiting: async () => {},
    registration: {
      async showNotification(title: string, o: { body: string; silent?: boolean; data: unknown }) {
        await new Promise(r => setTimeout(r, 5));
        const n = { title, body: o.body, silent: !!o.silent, data: structuredClone(o.data), closed: false, at: clock?.now ?? 0 };
        shown.push(n);
        listed.set(n, performance.now() + lag);
        did.push(`shows ${title}`);
      },
      getNotifications: async () => shown.filter(n => !n.closed && listed.get(n)! <= performance.now()).map(n => ({ title: n.title, body: n.body, data: n.data, close() {
        if (clock && clock.now - n.at < 30_000) return void did.push(`is refused ${n.title}`);
        if (!n.closed) did.push(`closes ${n.title}`);
        n.closed = true;
      } })),
    },
    clients: { claim: async () => {}, matchAll: async (o?: { type?: string }) => ((o?.type ?? "window") === "window" ? open : []), openWindow: async (to: string) => { opened.push(to); return null; } },
  };
  new Function("self", program)(self);
  /** As a browser does: it waits for what it is told to wait for. */
  const fire = async (what: string, e: object) => { const waits: unknown[] = []; on.get(what)!({ ...e, waitUntil: (p: unknown) => waits.push(p) }); await Promise.all(waits); return waits.length; };
  return {
    shown, opened, did, list: self.registration.getNotifications,
    /** What stands there, by title. */
    standing: () => shown.filter(n => !n.closed).map(n => n.title),
    /** One that the program from before 29 December 2026 showed. */
    before: (title: string, data: object) => self.registration.showNotification(title, { body: "From before.", silent: true, data }),
    push: (data: string | null) => fire("push", { data: data === null ? null : { json: () => JSON.parse(data), text: () => data } }),
    tap: (n: Shown) => fire("notificationclick", { notification: { data: n.data, close() { n.closed = true; } } }),
  };
}
const SAYS = { title: "A question for you", body: "Lake: Which blue?", place: { chat: "20260102-lake", id: "20260102-blue" }, what: [{ id: "20260102-blue", kind: "question", chat: "20260102-lake" }] };

test("a push is always shown, also when nothing or something odd comes with it", async () => {
  const w = woken(), odd = [null, "", "{", "null", "7", '"words"', "[]", "{}", '{"title":"","place":null,"what":null}'];
  await w.push(JSON.stringify(SAYS));
  expect(w.shown).toMatchObject([{ title: SAYS.title, body: SAYS.body }]);
  for (const data of odd) {
    const n = w.shown.length;
    expect([data, await w.push(data)]).toEqual([data, 1]);
    expect([data, w.shown.length, !!w.shown.at(-1)!.title, !!w.shown.at(-1)!.body]).toEqual([data, n + 1, true, true]);
    await w.tap(w.shown.at(-1)!);
  }
  expect(w.opened).toHaveLength(odd.length);
});
test("a tap closes it and opens Fetch at the place, or brings the page that is open to the front and tells it where to go", async () => {
  const none = woken();
  await none.push(JSON.stringify(SAYS));
  await none.tap(none.shown[0]!);
  expect([none.shown[0]!.closed, none.opened]).toEqual([true, ["/#topic=20260102-lake&card=20260102-blue"]]);
  for (const refuses of [false, true]) {
    const did: unknown[] = [], page = { focus: async () => { did.push("focus"); if (refuses) throw Error("not now"); }, postMessage: (m: unknown) => { did.push(m); } }, some = woken([page]);
    await some.push(JSON.stringify(SAYS));
    await some.tap(some.shown[0]!);
    expect([some.shown[0]!.closed, some.opened, did]).toEqual([true, [], ["focus", { visit: SAYS.place }]]);
  }
});

/** A phone on which these notifications stand, each with its number as title. "old" is from a Fetch that gave none. */
async function standing(w: ReturnType<typeof woken>, ...numbers: string[]) {
  for (const n of numbers) await w.push(JSON.stringify({ ...SAYS, title: n, ...(n !== "old" && { n }) }));
  expect(w.shown.map(n => [n.title, n.closed])).toEqual(numbers.map(n => [n, false]));
  w.did.length = 0;
}
test("a call shows what it is about and only then closes those that are over, and no others", async () => {
  const w = woken();
  await standing(w, "one", "two", "old", "three");
  await w.push(JSON.stringify({ ...SAYS, title: "four", n: "four", over: ["one", "three", "gone long ago"] }));
  expect([w.did[0], w.did.slice(1).sort(), w.shown.at(-1)!.silent]).toEqual(["shows four", ["closes one", "closes three"], false]);
  // Older ones, and nothing at all, name none.
  for (const data of [JSON.stringify({ ...SAYS, title: "five" }), JSON.stringify({ ...SAYS, title: "six", n: "six", over: [] }), null]) await w.push(data);
  expect(w.shown.filter(n => n.closed).map(n => n.title)).toEqual(["one", "three"]);
  expect(w.shown).toHaveLength(8);
});
test("a call that only takes away shows a silent line first and closes that, too, also when the browser lists it a moment later", async () => {
  for (const lag of [0, 200]) {
    const w = woken([], lag);
    await standing(w, "one", "old", "two");
    await Bun.sleep(lag);
    await w.push(JSON.stringify({ ...SAYS, title: "line", n: "line", what: [], place: { chat: "", id: "" }, over: ["one"], clear: true }));
    expect([lag, w.shown.at(-1)!.silent, w.did[0], w.did.slice(1).sort()]).toEqual([lag, true, "shows line", ["closes line", "closes one"]]);
  }
});

// ---- an iPhone, which refuses to close what is younger than 30 seconds ----

const LINE = { title: "2 settled", body: "Nothing to do here.", place: { chat: "", id: "" }, what: [], clear: true, stays: true }, TRIAL = { title: "This is how Fetch calls you", body: "A tap on it.", place: { chat: "", id: "" }, what: [], n: "trial" };
const about = (title: string, id = title, n = title) => ({ ...SAYS, title, n, what: [{ id, kind: "question", chat: "lake" }] });

test("on an iPhone the line stays, and the next call of any sort shows itself first and then closes it, one from before too, and nothing else", async () => {
  const next: [string, string | null][] = [["another line", JSON.stringify({ ...LINE, title: "1 settled", n: "line 2", over: [] })], ["a question", JSON.stringify(about("Next"))], ["the trial", JSON.stringify(TRIAL)], ["nothing", null], ["no JSON", "{"], ["null", "null"], ["{}", "{}"]];
  for (const [what, data] of next) {
    const clock = { now: 0 }, w = woken([], 0, clock);
    // A topic may have this name, and its notification asks something.
    for (const say of [about("one"), about("Settled", "open"), about("two")]) await w.push(JSON.stringify(say));
    await w.before("Settled", { place: LINE.place, what: [], n: "old line" });
    clock.now += 31_000;
    w.did.length = 0;
    await w.push(JSON.stringify({ ...LINE, n: "line", over: ["one", "two"] }));
    expect([what, w.did[0], w.did.slice(1).sort(), w.standing(), w.shown.at(-1)!.silent]).toEqual([what, "shows 2 settled", ["closes Settled", "closes one", "closes two"], ["Settled", "2 settled"], true]);
    clock.now += 31_000;
    w.did.length = 0;
    await w.push(data);
    const own = w.shown.at(-1)!.title;
    // Also not tried in vain: the one just shown is left alone.
    expect([what, w.did]).toEqual([what, [`shows ${own}`, "closes 2 settled"]]);
    expect([what, w.standing()]).toEqual([what, ["Settled", own]]);
  }
});

/** An iPhone with Fetch's page and its program on one clock, on which `blue` is settled and `red` is not. */
async function iphone() {
  const { b, p } = onPhone({ kept: chosen }), w = woken([], 0, b), tried = (title: string) => w.did.filter(d => d.endsWith(` ${title}`) && !d.startsWith("shows")).length;
  p.list = w.list;
  return { b, p, w, tried, told: () => p.asked.flatMap(a => (a.body.left ? [a.body.left] : [])).at(-1), opens: async () => { const t = await b.open(state([question("red")])); await b.flush(); return t; } };
}
test("opening the page on a phone closes every line that only told of settled ones, from before or now, and neither what is open nor the trial", async () => {
  const { b, w, told, opens } = await iphone();
  // The program is what marks a line, and the page has to know it by that.
  await w.push(JSON.stringify({ ...LINE, n: "line" }));
  for (const [title, n] of [["Settled", "old 1"], ["Settled", "old 2"], ["3 settled", "shown by the old program after the update"]] as const) await w.before(title, { place: LINE.place, what: [], n });
  for (const say of [about("Blue", "blue"), about("Red", "red"), about("Settled", "red", "named so"), TRIAL]) await w.push(JSON.stringify(say));
  // All came at once, so the program was refused all along, and the page finds them all.
  expect(w.standing()).toHaveLength(8);
  await b.pass(31_000);
  await opens();
  expect(w.standing()).toEqual(["Red", "Settled", TRIAL.title]);
  expect(told()).toEqual(["Red", "named so", "trial"]);
});
test("what the phone refused to close for its youth the page closes half a minute later, without news", async () => {
  const { b, w, tried, opens } = await iphone();
  await w.push(JSON.stringify(about("Blue", "blue")));
  await b.pass(5000);
  const t = await opens();
  expect([w.standing(), tried("Blue")]).toEqual([["Blue"], 1]);
  await b.pass(15_000);
  await w.push(JSON.stringify({ ...LINE, n: "line" })); // Its own time begins later than the first one's.
  t.hears(state([question("red")]));
  await b.flush();
  expect(w.standing()).toEqual(["Blue", LINE.title]);
  await b.pass(33_000);
  expect(w.standing()).toEqual([]);
});
test("the page doesn't go on trying when a phone never closes one", async () => {
  const { b, w, p, tried, opens } = await iphone();
  await w.push(JSON.stringify(about("Blue", "blue")));
  w.shown[0]!.at = Infinity;
  await opens();
  await b.pass(33_000);
  expect(tried("Blue")).toBe(2);
  const asked = p.asked.length;
  await b.pass(3600_000);
  expect([tried("Blue"), p.asked.length]).toEqual([2, asked]);
});
test("the settings say on an iPhone that the silent notification stays, and on Android that it takes itself away", async () => {
  const noDom = useDom(), says = async (userAgent: string) => {
    const { b } = onPhone({ kept: chosen, userAgent }), t = await b.open(state()), box = Object.assign(element("dialog"), { open: false, showModal() {}, close() {} });
    settings(box, { calling: t.alarm, talk: { ways: () => [], now: () => "", choose() {} }, ask: () => Promise.reject(Error("not here")) })();
    await b.flush(); // It draws the rest once it was refused the file.
    return within(box).filter(e => e.localName === "fieldset").map(wordsIn).find(words => words.includes("Settled elsewhere"))!;
  };
  try {
    const [apple, android] = [await says(IPHONE), await says(ANDROID)];
    expect([apple, android].map(words => words.includes("leaves one silent notification"))).toEqual([true, false]);
  } finally { noDom(); }
});
