// What the tests of the agents' tools share: a desk over a real store in a temporary folder, small pictures, and the real `fetch` program in an
// environment of its own. Nothing here reaches the live state, and `corgi` is a script that prints a list the test wrote.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Desk, type Out } from "../desk/desk";
import { databaseIn } from "../home";
import { Store, type Answer } from "../store/store";
import type { Agent } from "../store/types";
import { dump } from "./store";

const undo: (() => void)[] = [];
/** For `afterEach`, the newest first. */
export function deskCleanUp() { while (undo.length) undo.pop()!(); }

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "fetch-desk-"));
  undo.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Pictures by their first bytes, which is all that makes them one here. `mark` makes two of them different. */
export const png = (mark = "") => Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from(mark)]);
export const jpg = (mark = "") => Buffer.concat([Buffer.from("ffd8ffe0", "hex"), Buffer.from(mark)]);

export const good = (o: Out): string => { if (!o.ok) throw Error(`refused: ${o.why}`); return o.text; };

/** Ada and Eve are on one topic, Bob is on another. The clock moves a second with each call, so that nothing happens at one moment by chance. */
export function world() {
  const dir = tempDir(), state = join(dir, "state");
  mkdirSync(state);
  const clock = { now: Date.UTC(2030, 0, 1, 12) }, path = databaseIn(state), store = new Store(path, () => clock.now), desk = new Desk(store, state);
  undo.push(() => store.close());
  const lake = store.makeTopic({ title: "The lake", goal: "The lake holds water" }).id, sky = store.makeTopic({ title: "The sky" }).id;
  const agent = (session: string, topic: string) => store.seen({ provider: "claude", session, topic, name: session, tools: "fetch" });
  const ada = agent("ada", lake), eve = agent("eve", lake), bob = agent("bob", sky);
  const call = (name: string, input: Record<string, unknown>, me: Agent = ada): Out => { clock.now += 1000; return desk.run(name, input, me); };
  /** The reason of a call that must be refused and must leave the store as it was. */
  const refused = (name: string, input: Record<string, unknown>, me: Agent = ada): string => {
    const before = dump(path), o = call(name, input, me);
    if (o.ok) throw Error(`${name} ${JSON.stringify(input).slice(0, 300)} was not refused: ${o.text}`);
    if (dump(path) !== before) throw Error(`${name} was refused (${o.why}) and changed the store`);
    return o.why;
  };
  /** Files a question and gives its id. */
  const ask = (input: Record<string, unknown> = {}, me: Agent = ada): string => {
    const had = new Set(store.open().map(q => q.id)), said = good(call("ask_user", { kind: "direction", question: "How deep?", options: ["A: two metres", "B: ten metres"], pick: "A", why: "it is a small lake", ...input }, me));
    const id = store.open().find(q => !had.has(q.id))!.id;
    if (!said.includes(id)) throw Error(`the agent was not given the card's id: ${said}`);
    return id;
  };
  const file = (name: string, content: string | Uint8Array = "text") => { const p = join(dir, name); writeFileSync(p, content); return p; };
  const tick = (ms = 1000) => { clock.now += ms; };
  /** The user answers, a moment after what came before. */
  const answer = (id: string, a: Answer) => { tick(); const r = store.answer(id, a); if (!r.ok) throw Error(r.why); };
  return { dir, state, path, store, desk, clock, tick, lake, sky, ada, eve, bob, call, refused, ask, answer, file };
}

const FETCH = resolve(import.meta.dir, "../../fetch");
type Pane = { id: number; provider: string; session: string; name?: string };

/** An environment that holds only what a test puts there, and what runs in it. */
export function place(panes: Pane[] = []) {
  const dir = tempDir(), state = join(dir, "fetch"), corgi = join(dir, "corgi-fake"), work = join(dir, "work");
  mkdirSync(work);
  writeFileSync(join(dir, "list.json"), JSON.stringify({ ok: true, viewers: [], result: { workspaces: [{ id: 1, name: "one", cwd: work }],
    panes: panes.map(p => ({ id: p.id, workspace: 1, cwd: work, dormant: false, exited: false, agent: { provider: p.provider, session: p.session, cwd: work, name: p.name ?? p.session, state: "idle", changed_at: 0, transcript: "" } })) } }));
  writeFileSync(corgi, `#!/bin/sh\n[ "$1" = list ] && exec cat '${join(dir, "list.json")}'\nexit 1\n`);
  chmodSync(corgi, 0o755);
  const env: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: dir, XDG_STATE_HOME: join(dir, "xdg-state"), XDG_CONFIG_HOME: join(dir, "xdg-config"), WHISTLE_STATE: join(dir, "whistle"), FETCH_STATE: state, FETCH_CONFIG: join(dir, "fetch-config"), CORGI_BIN: corgi };
  /** The real program, run once and to its end. It is killed after ten seconds. */
  const fetch = async (args: string[], who: Record<string, string>, stdin = "") => {
    const p = Bun.spawn([FETCH, ...args], { cwd: work, env: { ...env, ...who }, stdin: new Blob([stdin]), stdout: "pipe", stderr: "pipe", timeout: 10_000, killSignal: "SIGKILL" });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { code, out, err };
  };
  /** Looks into what was filed, with a store opened for the look alone. */
  const look = <T>(use: (s: Store) => T): T => { mkdirSync(state, { recursive: true }); const s = new Store(databaseIn(state)); try { return use(s); } finally { s.close(); } };
  return { dir, state, work, env, fetch, look, database: databaseIn(state) };
}
