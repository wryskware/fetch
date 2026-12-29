//! The database file: its tables, and the few helpers everything in this folder uses. The page's program and the agents' commands
//! open the same file, so every change is one transaction and nothing is held in memory.
import { Database, type SQLQueryBindings } from "bun:sqlite";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

/** Each entry brings a file from the version before it to its own. Once released, an entry is never changed. */
const VERSIONS = [`
create table project(id text primary key, name text not null, folders text not null default '[]');
create table topic(
  id text primary key, project text not null default '', title text not null, titled_by text not null default 'agent',
  goal text not null default '', status text not null default '', status_at integer not null default 0, next text not null default '',
  "from" text not null default '', folder text not null default '', created integer not null, closed integer not null default 0);
create table agent(
  id text primary key, provider text not null, session text not null, topic text not null references topic(id), name text not null default '',
  folder text not null default '', transcript text not null default '', tools text not null default '', joined integer not null, seen integer not null);
create index agent_topic on agent(topic);
create table launch(pane integer primary key, topic text not null references topic(id), at integer not null);

create table message(
  seq integer primary key, id text not null unique, at integer not null, who text not null, kind text not null, chat text not null default '',
  text text not null, agent text not null default '', card text not null default '', "to" text not null default '',
  pictures text not null default '[]', files text not null default '[]', data text not null default '{}');
create index message_at on message(at);
create index message_card on message(card) where card <> '';
create table about(n integer primary key, message text not null references message(id), topic text not null, unique(message, topic));
create index about_topic on about(topic);
create virtual table words using fts5(text, content='message', content_rowid='seq', tokenize='unicode61 remove_diacritics 2');
create trigger message_new after insert on message begin insert into words(rowid, text) values (new.seq, new.text); end;
create trigger message_changed after update of text on message begin
  insert into words(words, rowid, text) values ('delete', old.seq, old.text);
  insert into words(rowid, text) values (new.seq, new.text);
end;
create trigger message_gone after delete on message begin insert into words(words, rowid, text) values ('delete', old.seq, old.text); end;

create table question(
  id text primary key, topic text not null references topic(id), agent text not null default '', kind text not null, urgent integer not null default 0,
  blocks text not null default '', follows text not null default '', found text not null default '', ships integer not null default 0, created integer not null, rev integer not null default 1,
  how text check(how in ('answered', 'closed', 'withdrawn')), settled_at integer, settled_rev integer, option text, words text, answer_pictures text,
  check((how is null) = (settled_at is null)));
create index question_open on question(created) where how is null;
create index question_topic on question(topic);
create trigger question_stays_settled before update of how on question when old.how is not null and new.how is not old.how
  begin select raise(abort, 'a settled question stays settled'); end;
create table asked(
  question text not null references question(id), rev integer not null, at integer not null, text text not null, options text not null default '[]',
  pick text, pictures text not null default '[]', files text not null default '[]', primary key(question, rev)) without rowid;

create table delivery(
  id text primary key, topic text not null references topic(id), agent text not null default '', message text not null default '', card text not null default '',
  text text not null, wants integer not null default 0, aside text not null default '', pictures text not null default '[]', state text not null default 'waiting', tries integer not null default 0, why text not null default '',
  created integer not null, changed integer not null);
create index delivery_due on delivery(created) where state = 'waiting';

create table task(
  id text primary key, topic text not null default '', project text not null default '', agent text not null default '', title text not null,
  source text not null, ref text not null default '', steps text not null default '[]', now text not null default '', moved integer not null,
  count text, time text, waits text, created integer not null, ended integer not null default 0, how text not null default '');
create unique index task_ref on task(source, ref) where ref <> '';
create index task_topic on task(topic);

create table wish(id integer primary key, at integer not null, text text not null);
create table mark(key text primary key, value text not null);
`, `
alter table project add column home text not null default '';
`, `
alter table delivery add column auto integer not null default 0;
`, `
alter table agent add column subject text not null default '';
alter table agent add column began text not null default '';
alter table agent add column over integer not null default 0;
alter table launch add column subject text not null default '';
alter table launch add column began text not null default '';
alter table delivery add column sender text not null default '';
`, `
alter table launch add column pid integer not null default 0;
alter table launch add column what text not null default '';
alter table launch add column card text not null default '';
alter table launch add column told text not null default '';
alter table launch add column path text not null default '';
`, `
alter table topic add column kind text not null default '';
create table point(
  id text primary key, plan text not null references topic(id), list text not null check(list in ('decided', 'open', 'piece', 'parked')), n integer not null,
  text text not null, why text not null default '', was text not null default '', asking integer not null default 0, who text not null default 'planner',
  created integer not null, changed integer not null, gone integer not null default 0,
  done text not null default '', brief text not null default '', goes text not null default '', behind text not null default '', runner text not null default '',
  go integer not null default 0, topic text not null default '', line text not null default '', over integer not null default 0, unique(plan, list, n));
create index point_topic on point(topic) where topic <> '';
`, `
alter table question add column held integer not null default 0;
alter table question add column note text not null default '';
alter table question add column rests text not null default '';
alter table point add column checked integer not null default 0;
alter table point add column backs integer not null default 0;
update point set checked = over where over <> 0;
`, `
-- A chore used to take over the answers of the question it follows, and then had no "Done". Those are the same as the earlier ones; its own stay. The
-- open ones get a new form without them, so that a page still showing the old one can't have its "1" taken for "Done".
insert into asked(question, rev, at, text, options, pick, pictures, files)
  select q.id, q.rev + 1, a.at, a.text, '[]', null, a.pictures, a.files from question q join asked a on a.question = q.id and a.rev = q.rev
  join question b on b.id = q.follows join asked was on was.question = b.id and was.rev = b.rev
  where q.how is null and q.kind = 'chore' and a.options <> '[]' and a.options = was.options;
update question set rev = rev + 1 where how is null and exists (select 1 from asked where asked.question = question.id and asked.rev = question.rev + 1);
`];

export type Row = Record<string, any>;

export class Db {
  readonly file: Database;
  private depth = 0;
  constructor(readonly path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.file = new Database(path, { create: true, strict: true });
    // In this order: the wait has to hold for the switch to the log mode too.
    this.file.exec("pragma busy_timeout = 5000");
    this.logMode();
    this.file.exec("pragma synchronous = normal");
    this.file.exec("pragma foreign_keys = on");
    if (path !== ":memory:") chmodSync(path, 0o600);
    this.migrate();
  }

  /** The switch to the log mode, once per file, needs it alone, and SQLite then doesn't wait by itself: two programs may open a new file at once. */
  private logMode() {
    for (const until = Date.now() + 5000; ; Bun.sleepSync(5 + Math.random() * 20)) {
      try { if (this.one("pragma journal_mode")!.journal_mode === "wal" || this.file.exec("pragma journal_mode = wal")) return; }
      catch (e) { if ((e as { code?: string }).code !== "SQLITE_BUSY" || Date.now() > until) throw e; }
    }
  }

  private migrate() {
    const at = () => this.one("pragma user_version")!.user_version as number;
    if (at() > VERSIONS.length) throw Error("This database was made by a newer Fetch.");
    if (at() < VERSIONS.length) this.change(() => { for (let v = at(); v < VERSIONS.length; v++) { this.file.exec(VERSIONS[v]!); this.file.exec(`pragma user_version = ${v + 1}`); } });
  }

  one(sql: string, ...v: SQLQueryBindings[]): Row | null { return this.file.query(sql).get(...v) as Row | null; }
  all(sql: string, ...v: SQLQueryBindings[]): Row[] { return this.file.query(sql).all(...v) as Row[]; }
  /** How many rows it changed. */
  run(sql: string, ...v: SQLQueryBindings[]): number { return this.file.query(sql).run(...v).changes; }

  get changing() { return this.depth > 0; }
  /** All of it or nothing. Takes the write lock first, so what is read inside is still so when it is written. */
  change<T>(work: () => T): T {
    if (this.depth) return work();
    this.file.exec("begin immediate");
    this.depth++;
    const before = this.touched();
    try {
      const v = work();
      this.file.exec("commit");
      if (this.touched() !== before) this.tell();
      return v;
    } catch (e) {
      if (this.file.inTransaction) this.file.exec("rollback");
      throw e;
    } finally { this.depth--; }
  }

  /** Called soon after changes made through this connection. */
  readonly heard = new Set<() => void>();
  private due = new Set<() => void>();
  private tell() {
    if (!this.due.size) queueMicrotask(() => { const due = [...this.due]; this.due.clear(); for (const f of due) if (this.heard.has(f)) try { f(); } catch (e) { console.error(e); } });
    for (const f of this.heard) this.due.add(f);
  }
  private touched() { return this.one("select total_changes() n")!.n as number; }

  insert(table: string, row: Row) {
    const keys = Object.keys(row);
    this.run(`insert into ${table}(${keys.map(k => `"${k}"`).join(", ")}) values (${keys.map(() => "?").join(", ")})`, ...keys.map(k => plain(row[k])));
  }
  /** Changes the named fields that are given; one that is undefined stays as it is. */
  set(table: string, id: string, fields: Row): boolean {
    const keys = Object.keys(fields).filter(k => fields[k] !== undefined);
    return !!keys.length && this.run(`update ${table} set ${keys.map(k => `"${k}" = ?`).join(", ")} where id = ?`, ...keys.map(k => plain(fields[k])), id) > 0;
  }

  /** An id nothing has yet. */
  id(now: number): string {
    for (;;) {
      const id = newId(now);
      if (!["message", "topic", "delivery", "task", "project", "point"].some(t => this.one(`select 1 from ${t} where id = ?`, id))) return id;
    }
  }

  /** Differs from the last call's when another program changed something. */
  version(): number { return this.one("pragma data_version")!.data_version as number; }
  close() { this.file.close(); }
}

const plain = (v: unknown): SQLQueryBindings => (v === undefined || v === null ? null : typeof v === "boolean" ? +v : typeof v === "object" ? JSON.stringify(v) : (v as SQLQueryBindings));

/** `20260102-kq3mt`: the day, and five letters that can't be misread. */
export function newId(now: number): string {
  const d = new Date(now), day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `${day}-${[...crypto.getRandomValues(new Uint8Array(5))].map(b => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("")}`;
}
