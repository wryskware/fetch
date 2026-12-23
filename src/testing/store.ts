// What the store's tests share: temporary files, a clock that stands still, a dump of the whole database that knows no table by
// name, and a real second program. Nothing here touches the live state.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Database } from "bun:sqlite";
import { Store } from "../store/store";

export const DAY = 86_400_000;
const undo: (() => void)[] = [];
/** For `afterEach`: closes and removes what the test made, the newest first. */
export function cleanUp() { while (undo.length) undo.pop()!(); }

/** A path in a new folder; there is no file there yet. */
export function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), "fetch-store-"));
  undo.push(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "fetch.db");
}
/** A store and the clock it reads, which moves only when a test moves it. */
export function open(path = ":memory:") {
  const clock = { now: Date.UTC(2030, 0, 1, 12) }, store = new Store(path, () => clock.now);
  undo.push(() => store.close());
  return { store, clock };
}

const raw = <T>(path: string, use: (db: Database) => T): T => { const db = new Database(path); try { return use(db); } finally { db.close(); } };
const tables = (db: Database) => (db.query("select name from sqlite_master where type = 'table' order by name").all() as { name: string }[]).map(t => t.name);
/** Every row of every table, read over a connection of its own. */
export const dump = (path: string) => raw(path, db => JSON.stringify(tables(db).map(t => [t, db.query(`select * from "${t}"`).all()])));
export const tablesOf = (path: string) => raw(path, tables);
/** From now on every write of this kind to this table fails. False when the table can't be made to. */
export const breakTable = (path: string, table: string, event: "insert" | "update") => raw(path, db => {
  try { db.exec(`create trigger broken before ${event} on "${table}" begin select raise(abort, 'broken by the test'); end`); return true; } catch { return false; }
});
export const mend = (path: string) => raw(path, db => db.exec("drop trigger if exists broken"));

const STORE = resolve(import.meta.dir, "../store/store.ts");
/** A real second program. `body` is run once `go` is called, and what it returns is what `go` gives. It is killed after ten seconds. */
export async function program(path: string, body: string) {
  const code = `import { Store } from ${JSON.stringify(STORE)};
    let t = Date.UTC(2031, 0, 1); const clock = () => (t += ${DAY}); // a day a step, so that ids made here cannot meet by chance
    const path = ${JSON.stringify(path)}; console.log("ready");
    for await (const _ of console) break;
    console.log(JSON.stringify(await (async () => { ${body} })() ?? null)); process.exit(0);`;
  const p = Bun.spawn([process.execPath, "-e", code], { stdin: "pipe", stdout: "pipe", stderr: "pipe", timeout: 10_000, killSignal: "SIGKILL", env: { PATH: process.env.PATH, HOME: resolve(path, "..") } });
  undo.push(() => p.kill("SIGKILL"));
  const out = p.stdout.getReader(), text = new TextDecoder();
  let got = "";
  while (!got.includes("ready\n")) { const r = await out.read(); if (r.done) throw Error(`the second program ended early: ${await new Response(p.stderr).text()}`); got += text.decode(r.value); }
  return { async go(): Promise<any> {
    p.stdin.write("go\n"); p.stdin.end();
    for (let r = await out.read(); !r.done; r = await out.read()) got += text.decode(r.value);
    if (await p.exited) throw Error(`the second program failed: ${await new Response(p.stderr).text()}`);
    return JSON.parse(got.split("ready\n")[1]!);
  } };
}

/** The same numbers for the same seed. */
export function random(seed: number) {
  const next = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const below = (n: number) => Math.floor(next() * n);
  return { below, chance: (p: number) => next() < p, one: <T>(from: readonly T[]): T => from[below(from.length)]! };
}
