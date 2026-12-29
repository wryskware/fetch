#!/usr/bin/env bun
import type { News } from "./wakes";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Changes } from "./changes";
import { agentCommand, isAgentCommand, shell } from "./desk/cli";
import { databaseIn, stateDir } from "./home";
import { launch } from "./launch";
import { Row } from "./row";

const args = Bun.argv.slice(2);
// What an agent files, and an agent being started: neither needs a running Fetch.
if (isAgentCommand(args[0])) process.exit(await agentCommand(args[0], args.slice(1), shell()));
if (args[0] === "launch" && args.length === 2) launch(args[1]!, process.env);

const flag = (n: string) => args.includes(n), i = args.indexOf("--port"), live = flag("--live");
const known = ["--demo", "--live", "--open", "--port", "--check", "--quiet"];
if (flag("--demo") === live || args.some((a, n) => !known.includes(a) && args[n - 1] !== "--port")) {
  console.error(`usage: fetch --demo | --live  [--open] [--port N]
  --demo   a made-up world; nothing real is read, sent or started
  --live   your own agents in Corgi: what you say here sends and starts for real
  --open   opens the page in your browser
  --quiet  with --live: looks at the agents, and sends, starts and stops nothing
  --check  with --live: only says whether it would start
       fetch ask | report | reply | cards | withdraw | topic | note | task   what an agent uses; each has --help`);
  process.exit(2);
}

const { Store } = await import("./store/store");
const { Fetch } = await import("./fetch");
const { pageKey, serve } = await import("./server");
const { tailscaleName } = await import("./devices");
const root = join(import.meta.dir, "..");
/** Started by the Fetch it takes the place of. */
const again = process.env.FETCH_AGAIN === "1";
delete process.env.FETCH_AGAIN;
const port = i >= 0 ? Number(args[i + 1]) : live ? 4747 : 0;
const dir = live ? stateDir() : mkdtempSync(join(tmpdir(), "fetch-demo-"));
const log = (line: string) => { try { appendFileSync(join(dir, "fetch.log"), `${new Date().toISOString()} ${line}\n`, { mode: 0o600 }); } catch {} };
const ownPane = /^\d+$/.test(process.env.CORGI_PANE ?? "") ? Number(process.env.CORGI_PANE) : null;

async function world() {
  if (!live) return (await import("./demo")).demo(dir);
  const { Settings } = await import("./settings");
  const settings = new Settings();
  if (flag("--check")) process.exit(0);
  const { CorgiAgents } = await import("./agents/agents");
  const { corgiRunner } = await import("./agents/corgi");
  const { askOnce } = await import("./assistant/once");
  const { readEarlier } = await import("./earlier");
  const { readFinished } = await import("./finished");
  const { sortWords } = await import("./reader");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const store = new Store(databaseIn(dir));
  await moveOver(store);
  const agents = new CorgiAgents({ store, settings: () => settings.now(), ownPane, state: dir, log }), quiet = flag("--quiet");
  if (quiet) {
    const no = async () => ({ ok: false as const, why: "this Fetch only looks" });
    Object.assign(agents, { listen: () => {}, deliver: async () => {}, start: no, stop: no, restart: no, shut: async () => ({ gone: 0, stay: [] }), go: no });
  }
  const corgi = corgiRunner(process.env, 5000);
  let row: Promise<unknown> = Promise.resolve();
  return {
    store, agents, file: settings, settings: () => settings.now(), assistant: { now: () => settings.now().assistant, set: (a: string) => void settings.setAssistant(a) }, notice: () => settings.error,
    sort: quiet ? undefined : (w: Parameters<typeof sortWords>[1], signal: AbortSignal) => { const m = settings.now().reader ?? settings.now().assistant; return sortWords(q => askOnce({ ...q, ...m, signal, cwd: join(dir, "reader") }), w); },
    earlier: quiet ? undefined : (r: Parameters<typeof readEarlier>[1], signal: AbortSignal) => { const m = settings.now().summary; return m && readEarlier(q => askOnce({ ...q, ...m, signal, cwd: join(dir, "reader") }), r); },
    finished: quiet ? undefined : (t: Parameters<typeof readFinished>[1], signal: AbortSignal) => { const m = settings.now().reader ?? settings.now().assistant; return readFinished(q => askOnce({ ...q, ...m, signal, cwd: join(dir, "reader") }), t); },
    readable: (paths: string[]) => paths.filter(readable),
    async sources(signal: AbortSignal) {
      const outside = { store, live: () => agents.now(), news: (n: News) => fetch.wakes.add(n), over: (key: string) => fetch.wakes.over(key), log, signal }, { labd } = await import("./sources/labd"), { web } = await import("./sources/web"), { whistle } = await import("./sources/whistle");
      labd().start(outside);
      const old = whistleDir();
      if (existsSync(old)) whistle(old).start(outside);
      if (settings.now().relay && !quiet) web({ url: settings.now().relay, token: () => settings.relayToken(), briefs: join(dir, "briefs") }).start(outside);
    },
    /** Fetch's row in Corgi's sidebar, there only while something waits. The last call wins. */
    tally(says: string[]) {
      if (ownPane === null || quiet) return;
      row = row.then(() => corgi(["pane", "status", String(ownPane), ...says, "--owner", String(process.pid)])).catch(() => {});
    },
  };
}
const whistleDir = () => process.env.WHISTLE_STATE || join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "whistle");
/** A folder of work, that is there. The home folder and what is above it hold everything else too. */
function readable(path: string) {
  const p = resolve(path), home = resolve(process.env.HOME || homedir());
  if (p === home || (home + "/").startsWith(p === "/" ? "/" : p + "/") || p.split("/").filter(Boolean).length < 2) return false;
  try { return statSync(p).isDirectory(); } catch { return false; }
}
/** The first start brings in what Whistle and the Fetch before this one kept. Their files are only read. */
async function moveOver(store: InstanceType<typeof Store>) {
  if (store.kept("moved", 0)) return;
  const { importAll } = await import("./import/import"), began = performance.now(), n = importAll(store, { whistle: whistleDir(), fetch: dir });
  store.keep("moved", Date.now());
  log(`import: ${JSON.stringify(n)} in ${Math.round(performance.now() - began)} ms`);
}

let w: Awaited<ReturnType<typeof world>>;
try { w = await world(); }
catch (e) { console.error(`Fetch can't start. ${(e as Error).message}`); process.exit(1); }

let page: ReturnType<typeof serve>;
const fetch = new Fetch({
  store: w.store, agents: w.agents, dir, settings: w.settings, sort: w.sort, earlier: w.earlier, finished: w.finished, readable: w.readable, briefEveryMs: "briefEveryMs" in w ? (w.briefEveryMs as number) : undefined,
  chats: { tools: () => `http://127.0.0.1:${page.server.port}/assistant`, ...("open" in w && { open: w.open as never }),
    log: v => { try { appendFileSync(join(dir, "turns.jsonl"), JSON.stringify(v) + "\n", { mode: 0o600 }); } catch {} } },
});
if (live && !flag("--quiet")) {
  const { Copies } = await import("./copies");
  fetch.copies = new Copies({ dir, settings: () => w.settings().copies, needed: () => fetch.showing(), now: () => Date.now(), log, changed: () => fetch.changed() });
}
const updates = live ? new (await import("./updates")).Updates({ root, check: tryNew, idle: () => fetch.idle(), replace, changed: () => fetch.changed() }) : undefined;
/** A Fetch that only looks changes nothing in its folder either. */
const upstream = live && !flag("--quiet") ? new (await import("./upstream")).Upstream({ root, from: () => w.settings().updatesFrom, now: () => Date.now(), log, changed: () => fetch.changed() }) : undefined;
const changes = live ? new Changes(w.store, join(root, "CHANGES.md")) : undefined;
// The port is also what keeps a second Fetch off the same conversation.
for (let tries = again ? 20 : 1; ; tries--) {
  try { page = serve(fetch, { key: pageKey(dir), port, mode: live ? "live" : "demo", assistant: w.assistant, settings: w.file, updates, upstream, changes, notice: () => w.notice() || upstream?.trouble || "", nameAt: live ? tailscaleName : undefined, push: live ? { log } : undefined }); break; }
  catch (e) {
    if (tries > 1) { await Bun.sleep(150); continue; }
    console.error(`Fetch can't use port ${port}: it may be running already. (${(e as Error).message})`);
    process.exit(1);
  }
}
if (live) chmodSync(dir, 0o700);
fetch.start();
const over = new AbortController(), stopUpdates = updates?.start(), stopUpstream = upstream?.start();
if ("sources" in w) await (w.sources as (s: AbortSignal) => Promise<void>)(over.signal);

const row = new Row(), tally = () => {
  const says = row.says(fetch.asking().length + fetch.holds().length, page.calls());
  if (says) (w as { tally?: (says: string[]) => void }).tally?.(says);
};
fetch.on(p => { if (p === "kept") tally(); });
tally();

let gone = false;
async function close() {
  gone = true;
  over.abort();
  stopUpdates?.();
  stopUpstream?.();
  page.close();
  page.server.stop(true);
  await fetch.close();
  w.agents.close();
  w.store.close();
}
/** Whether the version on the disk would start, by starting it as far as that. */
async function tryNew(): Promise<string> {
  const p = Bun.spawn([join(root, "fetch"), "--live", "--check"], { stdin: "ignore", stdout: "ignore", stderr: "pipe", timeout: 20_000 }), said = await new Response(p.stderr).text();
  if ((await p.exited) === 0) return "";
  return said.split("\n").map(l => l.trim()).find(l => /error|can't/i.test(l)) || said.trim().split("\n")[0] || "It didn't start in 20 seconds.";
}
/** The new version takes this one's place: the same pane, address and arguments. */
async function replace() {
  if (gone) return;
  await close();
  const exe = join(root, "fetch");
  try { process.execve!(exe, [exe, ...args.filter(a => a !== "--open")], { ...process.env, FETCH_AGAIN: "1" } as Record<string, string>); }
  catch (e) {
    console.error(`Fetch closed and couldn't start again. Start it by hand. (${(e as Error).message})`);
    process.exit(1);
  }
}
const quit = async () => {
  if (gone) return;
  await close();
  if (!live) rmSync(dir, { recursive: true, force: true });
  process.exit(0);
};
// What one step gets wrong must not take the rest down with it.
process.on("unhandledRejection", e => log(`unhandled: ${e instanceof Error ? e.stack : e}`));
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => void quit());
if (flag("--open")) Bun.spawn(["xdg-open", page.url], { stdout: "ignore", stderr: "ignore" });
console.log(`Fetch (${live ? "live" : "demo"})  ${page.url}\nCtrl+C stops it. Your agents keep running.`);
