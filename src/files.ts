//! The files agents attach, or name in what they write, as the page gets them: what a browser can play or show it does, the rest is handed over as a file.
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname } from "node:path";

/** Played or shown where it stands: video, audio, picture. Opened in a tab of its own: page. Only handed over: other. */
export type Kind = "video" | "audio" | "picture" | "page" | "other";
export interface Shown { id: string; name: string; kind: Kind; size: number; gone?: true; /** Why, for one that Fetch had a copy of. */ why?: "expired" | "away" }

const TYPES: Record<string, [Kind, string]> = {
  // A film from a phone or a Mac is mostly the same inside as an mp4, and is refused only for its name.
  ".mp4": ["video", "video/mp4"], ".m4v": ["video", "video/mp4"], ".mov": ["video", "video/mp4"], ".webm": ["video", "video/webm"], ".mkv": ["video", "video/x-matroska"], ".ogv": ["video", "video/ogg"],
  ".mp3": ["audio", "audio/mpeg"], ".wav": ["audio", "audio/wav"], ".ogg": ["audio", "audio/ogg"], ".oga": ["audio", "audio/ogg"], ".opus": ["audio", "audio/ogg"], ".flac": ["audio", "audio/flac"],
  ".m4a": ["audio", "audio/mp4"], ".aac": ["audio", "audio/aac"], ".weba": ["audio", "audio/webm"],
  ".png": ["picture", "image/png"], ".jpg": ["picture", "image/jpeg"], ".jpeg": ["picture", "image/jpeg"], ".gif": ["picture", "image/gif"], ".webp": ["picture", "image/webp"], ".avif": ["picture", "image/avif"],
  ".svg": ["picture", "image/svg+xml"], ".bmp": ["picture", "image/bmp"],
  ".html": ["page", "text/html; charset=utf-8"], ".htm": ["page", "text/html; charset=utf-8"], ".pdf": ["page", "application/pdf"],
};
const TEXT = "txt md log csv tsv json jsonl toml yaml yml xml ini conf diff patch py js mjs ts tsx jsx css sh fish zsh rs go c h cpp hpp cc cs java kt swift lua rb php sql wgsl glsl hlsl vert frag gd scad".split(" ");
for (const t of TEXT) TYPES[`.${t}`] = ["page", "text/plain; charset=utf-8"];
const typeOf = (path: string): [Kind, string] => TYPES[extname(path).toLowerCase()] ?? ["other", "application/octet-stream"];

export function shownFile(path: string, id: string): Shown {
  const file = { id, name: basename(path), kind: typeOf(path)[0], size: 0 };
  try { const s = statSync(path); if (s.isFile()) return { ...file, size: s.size }; } catch {}
  return { ...file, gone: true };
}

/** The files a text names as `code`, by the words it names them with. Only what is there, and only by its whole path: anything else would be a guess. */
export function namedFiles(text: string, most = 40): Map<string, string> {
  const found = new Map<string, string>(), isFile = (path: string) => { try { return existsSync(path) && statSync(path).isFile(); } catch { return false; } };
  // Every piece of code is taken in its turn, so that the end of one is never read as the beginning of the next.
  for (const [, , words] of text.slice(0, 100_000).matchAll(/(?<!`)(`+)(?!`)([^]{0,1000}?)(?<!`)\1(?!`)/g)) {
    if (found.size >= most) break;
    if (!/^~?\/[^\n]{1,400}$/.test(words!) || found.has(words!)) continue;
    const whole = words!.replace(/^~(?=\/)/, homedir()), path = [whole, whole.replace(/:\d+(?:[:-]\d+)*$/, "")].find(isFile);
    if (path) found.set(words!, path);
  }
  return found;
}

/** The pictures, films and sounds a text shows, by naming them as `code` or as a markdown picture, each once. An agent that is talked to has no other way to show one. */
export function shownBy(text: string): string[] {
  // A picture written inside code is an example of how to write one.
  const drawn = [...text.slice(0, 100_000).replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n(?:(?![ \t]*\1)[^\n]*(?:\n|$))*/gm, "\n").replace(/(?<!`)(`+)(?!`)[^]{0,1000}?(?<!`)\1(?!`)/g, " ").matchAll(/!\[[^\]\n]*\]\(\s*(?:<(~?\/[^>\n]+)>|(~?\/[^\s)]+))[^)\n]*\)/g)].map(m => (m[1] ?? m[2])!);
  const all = [...namedFiles(text).values(), ...namedFiles(drawn.map(p => `\`${p}\``).join(" ")).values()];
  return [...new Set(all)].filter(p => ["picture", "video", "audio"].includes(typeOf(p)[0]));
}

/** An agent's page may run its scripts, but in a world of its own: it can't act as Fetch's page, and reaches nothing outside itself. */
const ALONE = "sandbox allow-scripts allow-modals allow-downloads; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data:; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; media-src data: blob:; connect-src data: blob:; worker-src blob: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** The browser's own player loads the file a second time, from inside its page. Nothing in a film or a sound can run, and the types are sent as they are. */
const PLAYER = "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'";

/** The file, or the part of it that was asked for: a player asks for parts, and can't jump without them. */
export function fileResponse(req: Request, path: string | undefined, headers: Record<string, string>): Response {
  const none = (status: number, more = {}) => new Response(null, { status, headers: { ...headers, ...more } });
  if (!path) return none(404);
  let size;
  // Anything that is not a plain file, such as a pipe, would hold up whoever reads it.
  try { const s = statSync(path); if (!s.isFile()) return none(404); size = s.size; } catch { return none(404); }
  const [kind, type] = typeOf(path), name = basename(path);
  const all = { ...headers, "Content-Type": type, "Accept-Ranges": "bytes",
    // The browser's own reader for PDF doesn't work under any policy, and lets nothing out of the file.
    "Content-Security-Policy": type === "application/pdf" ? "frame-ancestors 'none'" : kind === "video" || kind === "audio" ? PLAYER : ALONE,
    "Content-Disposition": `${kind === "other" ? "attachment" : "inline"}; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`)}` };
  const file = Bun.file(path, { type }), part = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (!part || (!part[1] && !part[2])) return new Response(file, { headers: { ...all, "Content-Length": String(size) } });
  // "-500" is the last 500.
  const from = part[1] ? Number(part[1]) : Math.max(0, size - Number(part[2])), to = part[1] && part[2] ? Math.min(Number(part[2]), size - 1) : size - 1;
  if (from > to || from >= size) return none(416, { "Content-Range": `bytes */${size}` });
  return new Response(file.slice(from, to + 1), { status: 206, headers: { ...all, "Content-Range": `bytes ${from}-${to}/${size}`, "Content-Length": String(to - from + 1) } });
}
