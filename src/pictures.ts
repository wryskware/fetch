//! Pictures: which files are ones, and keeping one so that it stays what it was.
import { chmodSync, constants, existsSync, lstatSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { chmod, copyFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { shownFile } from "./files";

/** By its bytes, never its name: an agent chooses the name. */
export function pictureType(b: Uint8Array): "png" | "jpg" | "gif" | "webp" | null {
  const at = (from: number, to: number) => Buffer.from(b.subarray(from, to)).toString("latin1");
  return at(0, 8) === "\x89PNG\r\n\x1a\n" ? "png" : at(0, 3) === "\xff\xd8\xff" ? "jpg" : ["GIF87a", "GIF89a"].includes(at(0, 6)) ? "gif" : at(0, 4) === "RIFF" && at(8, 12) === "WEBP" ? "webp" : null;
}
/** Those the user pasted. */
export const picturesIn = (state: string) => join(state, "pictures");
/** What agents showed: each in a folder of its own, under the name it came with. */
export const shownIn = (state: string) => join(state, "shown");
/** The name for a place that `shown` was before, until `Copies` has cleared it. */
export const aside = (shown: string, id = `.${crypto.randomUUID()}`) => `${shown}.old${id}`;
/** When `shown` is a link to a disk that can't be reached now, it is put aside for when that is back, and Fetch's own folder takes over. Says whether it did. */
export function shownNow(state: string): boolean {
  const at = shownIn(state);
  if (existsSync(at) || !lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  renameSync(at, aside(at));
  mkdirSync(at, { mode: 0o700 });
  return true;
}

/** For Fetch's user alone. The last bit, "sticky", tells systemd's clean-up of temporary folders to leave a file, so copies may lie in one and Fetch alone says how long. */
export const KEPT = process.platform === "linux" ? 0o1600 : 0o600;
export async function hashOf(path: string): Promise<string> {
  const h = new Bun.CryptoHasher("sha256");
  for await (const part of Bun.file(path).stream()) h.update(part);
  return h.digest("hex");
}

const hashed = (b: Uint8Array | string) => new Bun.CryptoHasher("sha256").update(b).digest("hex").slice(0, 32);

/** Keeps its bytes in Fetch's folder and gives the path. The same picture is one file. One that has a name keeps it. */
export function keepPicture(state: string, bytes: Uint8Array, ext: string, name = ""): string {
  const path = name ? join(shownIn(state), hashed(bytes), basename(name)) : join(picturesIn(state), `${hashed(bytes)}.${ext}`);
  if (name) shownNow(state);
  if (existsSync(path)) return path;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${crypto.randomUUID()}`;
  writeFileSync(tmp, bytes, { mode: 0o600 });
  chmodSync(tmp, KEPT);
  renameSync(tmp, path);
  return path;
}

const MOST = 100 * 1024 * 1024;
/** Keeps what the page shows of a message (a picture, a film, a sound) as it is now, and gives the path of the copy. The path it came with, when it is
 * kept already, is gone, is too large, or is a document: that one may go on being written, and its reader wants what it says now. */
export async function keepShown(state: string, path: string): Promise<string> {
  const own = shownIn(state);
  if ([own, picturesIn(state)].some(dir => path.startsWith(dir + "/")) || !["picture", "video", "audio"].includes(shownFile(path, "").kind)) return path;
  const tmp = join(own, `${crypto.randomUUID()}.part`);
  try {
    const s = await stat(path);
    if (!s.isFile() || s.size > MOST) return path;
    shownNow(state);
    const kept = join(own, hashed(`${path}\n${s.size}\n${s.mtimeMs}`), basename(path));
    if (existsSync(kept)) return kept;
    await mkdir(dirname(kept), { recursive: true, mode: 0o700 });
    // On the same disk this shares the bytes, where the file system can.
    await copyFile(path, tmp, constants.COPYFILE_FICLONE);
    await chmod(tmp, KEPT);
    await rename(tmp, kept);
    return kept;
  } catch { await rm(tmp, { force: true }).catch(() => {}); return path; }
}
