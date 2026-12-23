//! Which project a folder belongs to: the repository it is in. Read from `.git` alone, since this is asked for every topic and a git
//! process for each would be slow.
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

/** `plain`: a folder that is in no repository. */
export interface Place { name: string; folder: string; plain?: boolean }

/** A folder can become a repository, or go away, while the program runs. */
const KEEP_MS = 60_000;
const known = new Map<string, { at: number; place: Place | null }>();

/** The repository a folder is in, a worktree counting as its main one; a plain folder is its own project. The home folder and those above
 * it are none, and neither is a folder that is gone, unless it was inside a repository that is still there. */
export function projectOf(folder: string, anew = false): Place | null {
  if (!folder.startsWith("/")) return null;
  const path = resolve(folder), old = anew ? undefined : known.get(path);
  if (old && Date.now() - old.at < KEEP_MS) return old.place;
  const place = look(path);
  known.set(path, { at: Date.now(), place });
  return place;
}

function look(path: string): Place | null {
  const home = resolve(process.env.HOME || homedir());
  const outside = (p: string) => p === "/" || p === home || home.startsWith(p + "/");
  if (outside(path)) return null;
  for (let at = path; !outside(at); at = dirname(at)) {
    const git = join(at, ".git"), is = kind(git);
    if (is === "folder") return named(at);
    if (is === "file") return named(mainOf(at, git) ?? at);
  }
  return kind(path) === "folder" ? { ...named(path), plain: true } : null;
}

/** Which of these folders a path counts for, "" for none: its repository's, or for one in no repository the nearest above it. */
export function among(folders: string[], path: string): string {
  const p = projectOf(path);
  if (!p || folders.includes(p.folder) || !p.plain) return p && folders.includes(p.folder) ? p.folder : "";
  return folders.filter(f => p.folder.startsWith(f + "/")).sort((a, b) => b.length - a.length)[0] ?? "";
}

/** A worktree's `.git` is a file that names its folder in the main repository, where `commondir` leads to what they share. A submodule has
 * no such file and is a repository of its own. */
function mainOf(at: string, git: string): string | null {
  const own = /^gitdir:\s*(.+)$/m.exec(read(git))?.[1]?.trim();
  if (!own) return null;
  const dir = resolve(at, own), shared = read(join(dir, "commondir")).trim() || (/\/worktrees\/[^/]+$/.test(dir) ? "../.." : "");
  if (!shared) return null;
  const common = resolve(dir, shared);
  return basename(common) === ".git" ? dirname(common) : common;
}

/** What a folder's project is called at first. */
export const nameFor = (folder: string) => basename(folder).replace(/(.)\.git$/, "$1");
const named = (folder: string): Place => ({ name: nameFor(folder), folder });
function read(path: string) { try { return readFileSync(path, "utf8"); } catch { return ""; } }
function kind(path: string) { try { const s = statSync(path); return s.isDirectory() ? "folder" : s.isFile() ? "file" : ""; } catch { return ""; } }
