//! Which folders a project has, and where its new work starts, as the user sets them. A repository counts as one folder, with all its worktrees and what is
//! inside it. A folder is one project's alone, so giving it to another moves it there with the topics that work in it; that is also how two projects are joined.
import { realpathSync } from "node:fs";
import type { Fetch } from "./fetch";
import { fullPath, shortPath } from "./places";
import { among, projectOf } from "./projects";
import type { Id, Project, Topic } from "./store/types";

export interface Folders {
  id: Id;
  name: string;
  folders: { path: string; topics: number; home: boolean; gone: boolean }[];
  /** Other folders that are known, and whose they are now. */
  others: { path: string; of: string }[];
}
export const CHANGES = ["add", "drop", "home"] as const;
export type FolderChange = (typeof CHANGES)[number];

/** Not done because the folder is another project's. With `move` it is. */
export class Another extends Error {}

const some = (n: number) => (n === 1 ? "1 topic" : `${n} topics`);

export class Belongs {
  constructor(private readonly f: Fetch, private readonly home: string) {}
  private get s() { return this.f.store; }
  private project(id: Id): Project {
    const p = this.s.projects().find(p => p.id === id);
    if (!p) throw Error("That project is gone.");
    return p;
  }
  private short(path: string) { return shortPath(path, this.home); }
  /** The folder a topic counts for. One whose own folder is gone, such as a worktree, counts for the only one its project has. */
  private of(t: Topic, all: Project[]) {
    const at = t.folder && among(all.flatMap(p => p.folders), t.folder), own = all.find(p => p.id === t.project)?.folders ?? [];
    return at || (t.folder && projectOf(t.folder)?.folder) || (own.length === 1 ? own[0]! : t.folder);
  }

  look(id: Id): Folders {
    const p = this.project(id), all = this.s.projects(), topics = this.s.topics().filter(t => !t.closed).map(t => ({ project: t.project, at: this.of(t, all) }));
    const known = new Map(all.flatMap(o => (o.id === id ? [] : o.folders.map(f => [f, o.name] as const))));
    for (const x of this.f.places()) { const at = projectOf(x.path)?.folder; if (at && !known.has(at) && !p.folders.includes(at)) known.set(at, ""); }
    return {
      id, name: p.name,
      folders: p.folders.map(f => ({ path: this.short(f), topics: topics.filter(t => t.project === id && t.at === f).length, home: f === p.home, gone: !projectOf(f) })),
      others: [...known].map(([path, of]) => ({ path: this.short(path), of })).sort((a, b) => a.path.localeCompare(b.path)),
    };
  }

  /** `path` as people write it; for "home" also "", for no fixed place. Gives the folder it was about, or throws why not. */
  change(id: Id, how: FolderChange, path: string, move = false): string {
    const p = this.project(id), said = path.trim(), full = said && fullPath(said, this.home);
    if (how === "home" && !said) return this.done(this.s.setHome(id, ""), "");
    if (!full) throw Error("Give the whole path. It may begin with ~/");
    if (how !== "add") {
      const own = p.folders.includes(full) ? full : this.place(full, [p])?.folder ?? full;
      if (!p.folders.includes(own)) throw Error(`${p.name} doesn't have the folder ${this.short(full)}. ${p.folders.length ? `It has ${p.folders.map(f => this.short(f)).join(", ")}` : "It has none"}.`);
      return this.done(how === "home" ? this.s.setHome(id, own) : this.s.dropFolder(id, own), own);
    }
    const all = this.s.projects(), at = this.place(full, all)?.folder;
    if (!at) throw Error(full === this.home || this.home.startsWith(full === "/" ? "/" : `${full}/`) ? "Your home folder holds everything, so it can't belong to one project." : `There is no folder ${this.short(full)}.`);
    if (p.folders.includes(at)) throw Error(`${this.short(at)} is there already.`);
    const was = all.find(o => o.folders.includes(at)), every = this.s.topics(), topics = every.filter(t => (was ? t.project === was.id : !t.project) && this.of(t, all) === at);
    if (was && !move) {
      const n = topics.filter(t => !t.closed).length, rest = was.folders.length > 1 || every.some(t => t.project === was.id && !topics.includes(t));
      throw new Another(`${this.short(at)} belongs to “${was.name}” now.${n ? ` The ${some(n)} there would come along.` : ""}${rest ? "" : ` “${was.name}” would then be empty and go away.`}`);
    }
    return this.done(this.s.takeFolder(id, at, topics.map(t => t.id)), at);
  }
  /** As it is now. A folder can also be named by a link to it. */
  private place(full: string, all: Project[]) {
    const p = projectOf(full, true), known = (x: typeof p) => !!x && all.some(o => o.folders.includes(x.folder));
    if (!p || known(p)) return p;
    const real = projectOf(realpathSync(p.folder), true);
    return known(real) ? real : p;
  }
  private done(r: { ok: true } | { ok: false; why: string }, folder: string): string {
    if (!r.ok) throw Error(`${r.why[0]!.toUpperCase()}${r.why.slice(1)}.`);
    return folder && this.short(folder);
  }
}
