//! A loopback relay holds on to each post until Fetch can safely acknowledge it.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Store } from "../store/store";
import type { Offer } from "../store/types";
import { web } from "./web";

const clock = () => 1_800_000_000_000;
const key = "test-secret";
const report = { id: "one", service: "chatgpt", chat: "North shore", tool: "report", text: "Survey ready." };
const ask = { ...report, id: "two", tool: "ask", kind: "direction", question: "Which shore?",
  options: ["A: North", "B: South"], pick: "b", why: "More ground." };
const handoff = { id: "three", service: "claude", tool: "handoff", title: "Make a map", brief: "Plot the lake.\nKeep the scale." };

let store: Store, stop: AbortController, root: string, briefs: string, server: Bun.Server<undefined>;
let logs: string[], requests: string[], acks: string[][], items: unknown[], token: string | null;
let pull: () => Response | Promise<Response>, ack: () => Response;

beforeEach(() => {
  store = new Store(":memory:", clock);
  stop = new AbortController();
  root = mkdtempSync(join(process.cwd(), ".web-test-"));
  briefs = join(root, "briefs");
  logs = []; requests = []; acks = []; items = [];
  token = key;
  pull = () => Response.json({ items });
  ack = () => Response.json({ acked: acks.at(-1)!.length });
  server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      requests.push(req.method + " " + path);
      if (req.headers.get("authorization") !== "Bearer " + key) return new Response(null, { status: 401 });
      if (path === "/pull") return pull();
      if (path === "/ack" && req.headers.get("content-type") === "application/json") {
        const { ids } = await req.json() as { ids: string[] };
        acks.push(ids);
        return ack();
      }
      return new Response(null, { status: 404 });
    },
  });
});
afterEach(async () => {
  stop.abort();
  await server?.stop(true);
  store.close();
  rmSync(root, { recursive: true, force: true });
});

function start(everyMs = 1000) {
  web({ url: server.url.href, token: () => token, briefs, everyMs }).start({
    store, signal: stop.signal, live: () => [], news() {}, over() {}, log: s => logs.push(s),
  });
}
async function until(done: () => boolean) {
  for (let i = 0; i < 150 && !done(); i++) await Bun.sleep(4);
  expect(done()).toBe(true);
}

test("one topic per chat, reports and questions in order, with no promise of a reply", async () => {
  const at = "2026-12-22T12:30:00Z";
  items = [{ ...report, at, priority: "high" }, { ...ask, priority: "high" },
    { ...report, id: "three", service: "claude" }, { ...ask, id: "four", kind: "approval", chat: "Other" },
    { ...ask, id: "five", kind: "chore", options: undefined, pick: undefined, why: undefined }];
  start();
  await until(() => acks.length > 0);
  expect(requests).toEqual(["GET /pull", "POST /ack"]);
  expect(acks).toEqual([["one", "two", "three", "four", "five"]]);
  const agent = store.agent("web:chatgpt:North shore")!;
  expect(agent).toMatchObject({ name: "North shore", tools: "", provider: "web" });
  expect(store.topic(agent.topic)?.title).toBe(agent.name);
  expect(store.topics()).toHaveLength(3);
  const messages = store.after(0);
  expect(messages.map(m => m.kind)).toEqual(["report", "asked", "report", "asked", "asked"]);
  expect(messages[0]).toMatchObject({ about: [agent.topic], agent: agent.id, text: report.text, at: Date.parse(at), data: { urgent: true } });
  expect(store.question(messages[1].id)).toMatchObject({ topic: agent.topic, agent: agent.id, urgent: false, kind: "direction",
    asked: { text: ask.question + "\nA web chat cannot read answers.", options: [{ label: "A", line: "North" }, { label: "B", line: "South" }],
      pick: { label: "B", why: ask.why } } });
  expect(store.question(messages[3].id)?.urgent).toBe(true);
  expect(store.question(messages[4].id)?.asked.pick).toBeNull();
  expect(logs).toEqual([]);
});

test("a handoff offers the full private brief and its destination without trusting paths", async () => {
  items = [{ ...handoff, folder: "/work/maps", to: "the survey" }, { ...handoff, id: "../outside" }];
  start();
  await until(() => acks.length > 0);
  expect(store.agent("web:claude:unnamed")?.name).toBe("claude");
  const [first, other] = store.after(0);
  expect(first.text).toContain(handoff.title);
  expect(first.text).toContain("/work/maps");
  expect(first.text).toContain("the survey");
  expect(first.data.offer).toEqual({ title: handoff.title, brief: handoff.brief, doc: join(briefs, "three.md") });
  for (const message of [first, other]) {
    const { doc } = message.data.offer as Offer;
    expect(dirname(doc)).toBe(briefs);
    expect(statSync(doc).mode & 0o777).toBe(0o600);
    expect(readFileSync(doc, "utf8")).toBe(handoff.brief);
  }
  expect(readdirSync(briefs)).toHaveLength(2);
  expect(acks).toEqual([["three", "../outside"]]);
});

test("a repeated item and a lost acknowledgement leave one message and the newest 500 ids", async () => {
  const old = Array.from({ length: 500 }, (_, i) => "old-" + i);
  store.keep("web:taken", old);
  items = [report, report, { ...report, id: old[499] }];
  ack = () => acks.length === 1 ? new Response(report.text + key, { status: 503 }) : new Response(null, { status: 204 });
  start(5);
  await until(() => acks.length >= 2);
  expect(acks.slice(0, 2)).toEqual([["one", old[499]], ["one", old[499]]]);
  expect(store.after(0)).toHaveLength(1);
  expect(store.kept("web:taken", [] as string[])).toEqual([...old.slice(1), "one"]);
  expect(logs).toHaveLength(1);
  expect(logs.join("")).not.toContain(key);
  expect(logs.join("")).not.toContain(report.text);
});

test("malformed posts with ids leave no traces except their ids in the log and acknowledgement", async () => {
  const long = "x".repeat(201);
  const bad = [
    { ...report, tool: "other" }, { ...report, text: " " }, { ...report, text: "x".repeat(4001) },
    { ...report, chat: 22 }, { ...report, service: {} }, { ...report, priority: "urgent" }, { ...report, options: [false] },
    { ...ask, kind: "report" }, { ...ask, question: "x".repeat(501) }, { ...ask, options: ["B", "b"] },
    { ...ask, options: ["B", " "] }, { ...ask, options: Array.from("ABCDEFGHIJ") }, { ...ask, why: "" }, { ...ask, pick: "C" },
    { ...ask, kind: "approval", priority: "normal" }, { ...ask, options: [], pick: "", why: "" },
    { ...handoff, title: "x".repeat(81) }, { ...handoff, brief: " " }, { ...handoff, brief: "x".repeat(50_001) },
    { ...handoff, folder: long }, { ...handoff, to: long }, { ...handoff, to: [] },
  ].map((r, i) => ({ ...r, id: "bad-" + i }));
  items = [null, {}, { ...report, id: 1 }, ...bad, report];
  start();
  await until(() => acks.length > 0);
  expect(acks[0]).toEqual([...bad.map(r => r.id), report.id]);
  expect(store.after(0)).toHaveLength(1);
  expect(store.topics()).toHaveLength(1);
  expect(readdirSync(root)).toEqual([]);
  expect(logs).toHaveLength(bad.length);
  for (const [i, r] of bad.entries()) expect(logs[i]).toContain(r.id);
  for (const words of [report.text, ask.question, handoff.title, key]) expect(logs.join("")).not.toContain(words);
});

test("a failed brief write leaves only that item unacknowledged", async () => {
  writeFileSync(briefs, "a file in the way");
  items = [handoff, report];
  start();
  await until(() => acks.length > 0);
  expect(acks).toEqual([[report.id]]);
  expect(store.kept("web:taken", [] as string[])).toEqual([report.id]);
  expect(store.after(0)).toHaveLength(1);
  expect(store.agent("web:claude:unnamed")).toBeNull();
});

test("a failed id write rolls back the words and agent, and the next pull can take them", async () => {
  store.db.file.exec("create trigger refuse before insert on mark begin select raise(abort, 'busy'); end");
  items = [ask];
  start(10);
  await until(() => logs.length > 0);
  expect(store.topics()).toEqual([]);
  expect(store.after(0)).toEqual([]);
  expect(store.open()).toEqual([]);
  expect(acks).toEqual([]);
  store.db.file.exec("drop trigger refuse");
  await until(() => acks.length > 0);
  expect(acks[0]).toEqual([ask.id]);
  expect(store.open()).toHaveLength(1);
});

test("a token can appear later and redirects never get a second request", async () => {
  token = null;
  pull = () => Response.redirect(new URL("/other", server.url).href);
  start(15);
  expect(requests).toEqual([]);
  token = key;
  await until(() => logs.length > 0);
  expect(requests).toEqual(["GET /pull"]);
  expect(store.after(0)).toEqual([]);
});

test("bad replies slow down pulls, then a good reply lets work through", async () => {
  const times: number[] = [];
  pull = () => {
    times.push(performance.now());
    if (times.length === 1) return new Response(key, { status: 401 });
    if (times.length === 2) return new Response(report.text);
    if (times.length === 3) return Response.json({ items: "wrong shape" });
    return Response.json({ items: [report] });
  };
  start(5);
  await until(() => acks.length > 0);
  for (let i = 1; i <= 3; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(5 * 2 ** i - 2);
  expect(logs).toHaveLength(1);
  expect(logs[0]).not.toContain(key);
  expect(logs[0]).not.toContain(report.text);
  expect(acks[0]).toEqual([report.id]);
});

test("even a small compressed reply is refused if it expands past the byte limit", async () => {
  const body = JSON.stringify({ items: [report], padding: "🍂".repeat(1_320_000) });
  const bytes = Bun.gzipSync(Buffer.from(body));
  pull = () => new Response(bytes, { headers: { "content-encoding": "gzip" } });
  start();
  await until(() => logs.length > 0);
  expect(acks).toEqual([]);
  expect(store.after(0)).toEqual([]);
});

test("a slow request cannot overlap the next one or deliver after shutdown", async () => {
  const wait = Promise.withResolvers<Response>();
  pull = () => wait.promise;
  start(2);
  await until(() => requests.length > 0);
  await Bun.sleep(12);
  stop.abort();
  wait.resolve(Response.json({ items: [report] }));
  await Bun.sleep(10);
  expect(requests).toEqual(["GET /pull"]);
  expect(store.after(0)).toEqual([]);
  expect(logs).toEqual([]);
});
