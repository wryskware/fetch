// Reading "Trust this folder?" off a tab's screen. A yes lets a folder run code, so what matters most is what is not taken for that question. Expectations
// come from docs/design.md and from a screen of Claude Code 2.1.358.
import { expect, test } from "bun:test";
import { trustPrompt } from "./prompt";

const LAKE = "/home/u/work/lake", RULE = "─".repeat(80);
/** As `corgi pane read` gave it. */
const REAL = `
${RULE}
 Trust this folder?

 /home/u/work/lake

 Files here can run code without asking. Learn more

 ❯ No, exit
   Yes, I trust this folder

 enter to confirm · esc to cancel
`;
const NO = " ❯ No, exit", YES = "   Yes, I trust this folder";
/** The real screen with some of it put another way. */
const but = (...changes: [string, string][]) => changes.reduce((s, [from, to]) => { if (!s.includes(from)) throw Error(`the screen has no ${from}`); return s.replace(from, to); }, REAL);
const LONG = `/home/u/${"a-long-name/".repeat(9)}lake`;

for (const [how, screen, folder, path, marked] of [
  ["the folder itself, with the no marked", REAL, LAKE, LAKE, "No, exit"],
  ["with the yes marked", but([NO, "   No, exit"], [YES, " ❯ Yes, I trust this folder"]), LAKE, LAKE, "Yes, I trust"],
  ["with the yes first", but([NO, " ❯ Yes, I trust this folder"], [YES, "   No, exit"]), LAKE, LAKE, "Yes, I trust"],
  ["with numbered answers", but([NO, " ❯ 1. Yes, proceed"], [YES, "   2. No, exit"]), LAKE, LAKE, "Yes, proceed"],
  ["with numbered answers, the second marked", but([NO, "   1. Yes, proceed"], [YES, " ❯ 2. No, exit"]), LAKE, LAKE, "No, exit"],
  ["the repository the folder is in", but(["Trust this folder?", "Trust this repository?"], [YES, "   Yes, I trust this repository"]), `${LAKE}/shore/north`, LAKE, "No, exit"],
  ["a path broken over lines", but([LAKE, `${LONG.slice(0, 78)}\n ${LONG.slice(78)}`]), LONG, LONG, "No, exit"],
  ["a path with a space, broken there", but([LAKE, "/home/u/work/my\n lake"]), "/home/u/work/my lake", "/home/u/work/my lake", "No, exit"],
  ["below an older one about another folder", but([LAKE, "/home/u/work/pier"]) + REAL, LAKE, LAKE, "No, exit"],
] as const) test(`the question is found, with the path a yes covers and where the mark stands: ${how}`, () => {
  const p = trustPrompt(screen, folder), lines = screen.split("\n");
  expect(p?.path).toBe(path);
  expect([lines[p!.yes], lines[p!.no], lines[p!.at]]).toEqual([expect.stringMatching(/Yes, /), expect.stringMatching(/No, /), expect.stringContaining(marked)]);
  expect(lines[p!.at]).toContain("❯");
});

for (const [what, screen, folder = LAKE] of [
  ["another folder", REAL, "/home/u/work/pier"],
  ["a folder that only begins the same", but([LAKE, "/home/u/work/la"])],
  ["a folder whose name only goes on", REAL, "/home/u/work/lake-two"],
  ["a folder below", but([LAKE, `${LAKE}/shore`])],
  ["the same name elsewhere", but([LAKE, "/srv/home/u/work/lake"])],
  ["no mark", but([NO, "   No, exit"])],
  ["two marks", but([YES, " ❯ Yes, I trust this folder"])],
  ["no yes", but([YES + "\n", ""])],
  ["no no", but([NO, ""], [YES, " ❯ Yes, I trust this folder"])],
  ["no path", but([LAKE, ""])],
  ["an old one above a session that runs", `${REAL}\n✻ Welcome back!\n\n${RULE}\n❯ \n${RULE}\n  ? for shortcuts\n`],
  ["an old one, and a shell again", `${REAL}~/work/lake $ `],
  ["an old one, and the next question of another kind", `${REAL}${RULE}\n Use the MCP server found here?\n\n ❯ Yes\n   No\n\n enter to confirm\n`],
  ["a session that talks about trust", ` ● Do you trust this folder?\n\n   ${LAKE}\n\n   Say yes and I go on.\n\n${RULE}\n❯ \n${RULE}\n`],
  ["another question about this folder", but(["Trust this folder?", "Delete this folder?"])],
  ["an empty screen", ""], ["blank lines", "\n\n  \n"],
] as [string, string, string?][]) test(`no question is taken from a screen with ${what}`, () => expect(trustPrompt(screen, folder)).toBeNull());

for (const [asked, folder] of [["/home/u/work/my lake", "/home/u/work/mylake"], ["/home/u/work/mylake", "/home/u/work/my lake"]] as const)
  test(`folders that differ only in a space are two folders: ${asked} is not ${folder}`, () => expect(trustPrompt(but([LAKE, asked]), folder)).toBeNull());
