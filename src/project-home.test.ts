// Where a project's new work starts, once somebody said so, and that nothing else of it moves by that.
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Db } from "./store/db";
import { Store } from "./store/store";
import { cleanUp, rig } from "./testing/fetch";

afterEach(cleanUp);

test("work that grows from a topic starts where its project says, and in the topic's own folder when it says nothing or another is named", async () => {
  const r = rig(), old = r.folder("code/whistle"), own = r.folder("code/fetch"), other = r.folder("code/other");
  const project = r.store.project("Fetch", old).id, from = r.store.makeTopic({ title: "Lake survey", folder: old, project }).id;
  // Named once: later messages only bring what changed.
  let lake = "";
  const said: string[] = [];
  const start = async (title: string, folder?: string) => {
    r.model.next = [async p => { said.push(await p.call("start", { title, goal: "It is done", from: (lake ||= p.name("K", "Lake survey")), ...(folder && { folder }) })); return "about: none\nStarted."; }];
    await r.f.hear(`go on in ${folder ?? "it"}`, null);
    await r.f.idle();
    expect(said.at(-1)).toMatch(/^Done/);
    return r.store.topics().find(t => t.title === title)!;
  };
  expect((await start("Before")).folder).toBe(old);
  expect(r.store.setHome(project, own)).toEqual({ ok: true });
  expect(await start("After")).toMatchObject({ folder: own, project });
  expect((await start("Named", other)).folder).toBe(other);
  // What was there stays there, and the old folder is still one of its own.
  expect(r.store.topic(from)).toMatchObject({ folder: old, project });
  expect(r.store.findProject("anything", old)!.id).toBe(project);
  expect(r.f.places().filter(p => p.project).map(p => [p.path, p.project])).toEqual([[own, "Fetch"]]);
});

test("a folder of another project can't become a project's home", () => {
  const r = rig(), a = r.store.project("A", "/w/a").id, b = r.store.project("B", "/w/b").id;
  expect(r.store.setHome(a, "/w/b")).toMatchObject({ ok: false, why: expect.stringContaining("B") });
  expect(r.store.setHome("gone", "/w/c").ok).toBe(false);
  expect(r.store.projects().map(p => [p.id, p.home, p.folders])).toEqual([[a, "", ["/w/a"]], [b, "", ["/w/b"]]]);
});

test("a file from the version before keeps its projects, which have no home yet", () => {
  const path = join(mkdtempSync(join(tmpdir(), "fetch-v1-")), "fetch.db");
  new Db(path).file.close();
  const file = new Database(path);
  file.exec("drop index point_topic; drop table point; alter table topic drop column kind; alter table question drop column held; alter table question drop column note; alter table question drop column rests; alter table launch drop column pid; alter table launch drop column what; alter table launch drop column card; alter table launch drop column told; alter table launch drop column path; alter table agent drop column subject; alter table agent drop column began; alter table agent drop column over; alter table launch drop column subject; alter table launch drop column began; alter table delivery drop column sender; alter table delivery drop column auto; alter table project drop column home; pragma user_version = 1; insert into project(id, name, folders) values ('p', 'Lake', '[\"/w/lake\"]')");
  file.close();
  expect(new Store(path).projects()).toEqual([{ id: "p", name: "Lake", folders: ["/w/lake"], home: "" }]);
});
