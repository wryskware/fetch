//! Claude Code's question whether the user trusts a folder, as it stands on the screen of a tab. It comes before the session does, so nothing but the screen tells of it.
import { dirname } from "node:path";

/** `path`: what a yes covers, the folder itself or the repository it is in. The lines of the two answers, and the line the mark stands on. */
export interface TrustPrompt { path: string; yes: number; no: number; at: number }

/** Whether these lines are that path. Where a line ends, a space of the path may have gone. */
function spells(lines: string[], path: string): boolean {
  for (const l of lines) {
    const part = l.trim();
    path = path.trimStart();
    if (!path.startsWith(part)) return false;
    path = path.slice(part.length);
  }
  return path === "";
}
const ANSWER = /^\s*([❯›>])?\s*(?:\d+[.)]\s*)?(yes|no)\b/i;

/** The prompt on this screen when it asks about `folder` or one that this is in, else null. A yes lets a folder run code, so anything that isn't clear is no prompt. */
export function trustPrompt(screen: string, folder: string): TrustPrompt | null {
  const lines = screen.split("\n"), top = lines.findLastIndex(l => /\btrust\b.*\?\s*$/i.test(l));
  if (top < 0) return null;
  const rows = lines.map((l, i) => ({ i, m: i > top ? ANSWER.exec(l) : null })).filter(r => r.m), yes = rows.filter(r => /yes/i.test(r.m![2]!)), no = rows.filter(r => /no/i.test(r.m![2]!)), at = rows.filter(r => r.m![1]);
  if (yes.length !== 1 || no.length !== 1 || at.length !== 1 || Math.abs(yes[0]!.i - no[0]!.i) !== 1) return null;
  // What stands under them is the keys. Anything more is something else that came after it.
  if (lines.slice(Math.max(yes[0]!.i, no[0]!.i) + 1).filter(l => l.trim()).length > 1) return null;
  // A long path takes several lines.
  const from = lines.findIndex((l, i) => i > top && l.trim().startsWith("/")), end = lines.findIndex((l, i) => i > from && !l.trim());
  if (from < 0 || end < 0 || from > Math.min(yes[0]!.i, no[0]!.i)) return null;
  for (let p = folder; ; p = dirname(p)) {
    if (spells(lines.slice(from, end), p)) return { path: p, yes: yes[0]!.i, no: no[0]!.i, at: at[0]!.i };
    if (p === dirname(p)) return null;
  }
}
/** What a tab shows, for somebody who isn't in front of it. */
export const shows = (screen: string, most = 12) => screen.split("\n").map(l => l.trimEnd()).filter(l => l.trim() && !/^[\s─━═—-]+$/.test(l)).slice(-most).join("\n");
