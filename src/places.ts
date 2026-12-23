//! Folders: which ones there are, which of the open workspaces suits one, and whether Claude Code will ask about it first.
import { readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

type Env = Record<string, string | undefined>;
export const homeOf = (env: Env) => resolve(env.HOME || homedir());

/** The path as a program needs it, or null for one that is not absolute. */
export function fullPath(path: string, home: string): string | null {
  if (path === "~" || path.startsWith("~/")) return resolve(home, path.slice(2));
  return path.startsWith("/") ? resolve(path) : null;
}
/** The path as people write it. */
export const shortPath = (path: string, home = homeOf(process.env)) => (path === home ? "~" : path.startsWith(home + "/") ? "~" + path.slice(home.length) : path);

const inside = (path: string, folder: string) => path === folder || path.startsWith(folder === "/" ? "/" : folder + "/");
const parts = (path: string) => path.split("/").filter(Boolean);
/** How many steps two paths share from the root on. */
function shared(a: string, b: string) {
  const x = parts(a), y = parts(b);
  let n = 0;
  while (n < x.length && x[n] === y[n]) n++;
  return n;
}

/** A folder an agent can be started in, by the name the user has for it, and the open workspace it suits. */
export interface Place { path: string; name: string; workspace: number; /** The project whose new work starts here. */ project?: string }
export interface Workspace { id: number; cwd: string | null; /** The folders its agents work in. */ agents: string[] }

/** The open workspace a folder suits: the one whose own folder it lies in, the deepest first; else the one with work nearest to it, and
 * among those the one with most of it. Sharing no more than the home folder is not near. 0 when none is open. */
export function workspaceFor(path: string, workspaces: Workspace[], home: string): number {
  const at = (w: Workspace) => w.agents.filter(f => f === path).length;
  const around = workspaces.filter(w => w.cwd && inside(path, w.cwd)).sort((a, b) => parts(b.cwd!).length - parts(a.cwd!).length || at(b) - at(a) || b.agents.length - a.agents.length)[0];
  if (around) return around.id;
  const far = inside(path, home) ? parts(home).length : 0;
  let best = { id: workspaces[0]?.id ?? 0, near: far, many: 0 };
  for (const w of workspaces) {
    const steps = [...(w.cwd ? [w.cwd] : []), ...w.agents].map(f => shared(path, f));
    const near = Math.max(0, ...steps), many = steps.filter(n => n === near).length;
    if (near > best.near || (near === best.near && near > far && many > best.many)) best = { id: w.id, near, many };
  }
  return best.id;
}

/** Folders that hold a program's parts and never the owner's work. */
const PARTS = new Set(["node_modules", "target", "dist", "build", "venv", "__pycache__", "site-packages", "vendor"]);
const DEEP = 4, MOST = 20_000;

/** The folders under `home`, nearest first, without hidden ones and links. */
export async function foldersUnder(home: string): Promise<string[]> {
  const found: string[] = [];
  let level = [home];
  for (let depth = 0; depth < DEEP && level.length && found.length < MOST; depth++) {
    const next = await Promise.all(level.map(async dir => {
      const list = await readdir(dir, { withFileTypes: true }).catch(() => []);
      // Inside a project only its own top folders count.
      return { project: list.some(f => f.name === ".git"), dirs: list.filter(f => f.isDirectory() && !f.name.startsWith(".") && !PARTS.has(f.name)).map(f => join(dir, f.name)).sort() };
    }));
    for (const n of next) found.push(...n.dirs);
    level = next.flatMap(n => (n.project ? [] : n.dirs));
  }
  return found.slice(0, MOST);
}

const wordsOf = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/** Whether a path stands in the words as itself, not as the beginning or the end of a longer one. */
function writes(words: string, path: string): boolean {
  for (let i = words.indexOf(path); i >= 0; i = words.indexOf(path, i + 1))
    if (!/[\w~/.-]$/.test(words.slice(0, i)) && !/^(\/?[\w-]|\/?\.+\w)/.test(words.slice(i + path.length))) return true;
  return false;
}
/** Whether the owner's words name a folder: its path, or its own name as a word. */
export function names(words: string, path: string, home: string): boolean {
  const own = path === home ? "home" : parts(path).at(-1) ?? "/";
  return writes(words, path) || writes(words, shortPath(path, home)) || (!!wordsOf(own).trim() && wordsOf(words).includes(wordsOf(own)));
}

/** Of all folders, those the owner's words name. A name many folders have, like `docs`, says nothing. */
export function namedIn(words: string, all: string[], home: string): string[] {
  const hits = all.filter(f => names(words, f, home));
  const own = (f: string) => f.slice(f.lastIndexOf("/") + 1).toLowerCase();
  const many = Map.groupBy(hits, own);
  return hits.filter(f => many.get(own(f))!.length <= 3 || writes(words, f) || writes(words, shortPath(f, home)));
}

/** Whether Claude Code will first ask the owner if they trust the folder, which holds up an agent started there. A yes to a folder counts for
 * those in it. False when that can't be told. */
export function asksTrust(path: string, env: Env): boolean {
  try {
    const { projects } = JSON.parse(readFileSync(join(env.CLAUDE_CONFIG_DIR || homeOf(env), ".claude.json"), "utf8")) as { projects?: Record<string, { hasTrustDialogAccepted?: boolean }> };
    if (!projects) return false;
    for (let p = path; ; p = dirname(p)) {
      if (projects[p]?.hasTrustDialogAccepted) return false;
      if (p === dirname(p)) return true;
    }
  } catch { return false; }
}
