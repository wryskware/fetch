//! Bun's way of speaking to SQLite, over SQLite's own build for the browser. A database lives as long as the page, also when it is closed and opened again.
import start from "@sqlite.org/sqlite-wasm";

type Value = string | number | bigint | null | Uint8Array;
type Statement = { bind(v: Value[]): Statement; step(): boolean; get(o: object): Record<string, Value>; reset(): Statement; clearBindings(): Statement; columnCount: number };
type File = { exec(sql: string): unknown; prepare(sql: string): Statement; changes(): number; pointer: number };
let lib: { oo1: { DB: new (name: string) => File }; capi: { sqlite3_get_autocommit(db: File): number } };
export const ready = async (wasmBinary: ArrayBuffer) => { lib = (await (start as unknown as (o: object) => Promise<unknown>)({ wasmBinary })) as typeof lib; };

const open = new Map<string, { file: File; known: Map<string, Statement> }>();
export type SQLQueryBindings = Value;
export class Database {
  private readonly db;
  constructor(path: string, _?: object) {
    if (!open.has(path)) open.set(path, { file: new lib.oo1.DB(":memory:"), known: new Map() });
    this.db = open.get(path)!;
  }
  exec(sql: string) { this.db.file.exec(sql); return {}; }
  get inTransaction() { return !lib.capi.sqlite3_get_autocommit(this.db.file); }
  query(sql: string) {
    const { file, known } = this.db;
    if (!known.has(sql)) known.set(sql, file.prepare(sql));
    const s = known.get(sql)!, rows = (v: Value[], most: number) => {
      const out: Record<string, Value>[] = [];
      try { if (v.length) s.bind(v); while (out.length < most && s.step()) out.push(s.get({})); } finally { s.reset(); if (v.length) s.clearBindings(); }
      return out;
    };
    return { all: (...v: Value[]) => rows(v, Infinity), get: (...v: Value[]) => rows(v, 1)[0] ?? null, run: (...v: Value[]) => { rows(v, Infinity); return { changes: file.changes() }; } };
  }
  close() {}
}
