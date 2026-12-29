//! Has Corgi draw the made-up studio: its own renderer draws the window, the sidebar and the tabs, and this fills the panes, as Corgi's own site does.
//! It needs Corgi's source with its packages, and the native library an installed Corgi unpacks:
//!
//!     CORGI_NATIVE_ROOT=/tmp/corgi-native-UID/HASH bun corgi.ts ~/src/corgi
//!
//! The result is kept in `index.html`, so building the site needs none of it.
import { join } from "node:path";

const at = process.argv[2];
if (!at) { console.error("bun corgi.ts <Corgi's source>"); process.exit(2); }
const from = (f: string) => import(join(at, f));
const [{ frame, ui }, { Model, Selection, View }, agentRows, sidebar, viewerRef, { grid, unknown }, palette, badge, corgiBadge] = await Promise.all(
  ["src/render.ts", "src/layout.ts", "src/agent_rows.ts", "src/sidebar.ts", "src/viewer_ref.ts", "site/terminal.ts", "src/palette.ts", "src/assets/corgi_badge.ts", "src/corgi_badge.ts"].map(from));

const COLS = 108, ROWS = 36, SIDE = 34;

// ---- the studio, as in `src/demo.ts` ----

const agent = (id: number, topic: string, name: string, activity = "") => ({ topic, e: sidebar.entry({ target: { pane: id }, conversation: id, name, provider: "claude", state: activity ? "working" : "idle", attention: "none", activity }) });
const agents = [
  agent(2, "Saves", "Saves survive a crash"),
  agent(1, "Night sky", "Three night skies"),
  agent(7, "Storms at sea", "Storms at sea"),
  agent(8, "Sky and gulls", "Sky and gulls", "Watching the gulls"),
  agent(9, "Torn sails", "Torn sails", "Tearing the first sail"),
  agent(3, "Bigger sea", "Bake the bigger sea"),
  agent(4, "Boats", "Heavier hulls", "Tuning the big hull"),
  agent(5, "Boats", "Drift tests", "Trying the small hull"),
  agent(6, "Fish", "Fish return at dawn"),
];
const space = (id: number, name: string, active: boolean, working: number, agents: number, gb: number, cpu: number) => sidebar.workspaceEntry({ id: viewerRef.workspace(1, id), name, cwd: `/demo/${name}`, active, working, agents, resources: sidebar.work({ id, known: true, cpu, memory: BigInt(Math.round(gb * 1024)) * 1048576n }) });
const spaces = [space(1, "harbour", true, 4, 9, 3.2, 51), space(2, "keyboard", false, 0, 1, 0.3, 1)];

const model = new Model(), chosen = new Selection(), first = model.newTab("Heavier hulls");
const second = model.split(first, "horizontal");
model.newTab("Three night skies");
model.newTab("Bake the bigger sea");
chosen.reconcile(model);
chosen.tabs[0].focus = first;
const view = new View(model, chosen);
const u = ui({ message: "", copy_mode: false, corgi_badge: "image", supports_kitty_graphics: true, scope_label: "harbour", agents: agents.map(a => agentRows.qualify(a.e, 1)), workspaces: spaces, conversations: [] });
u.prefs.sidebar_width = SIDE;
type Cell = [string, string | null, string | null, boolean, number, string | null];
const cells: Cell[][] = grid(frame(view, [], COLS, ROWS, u), COLS, ROWS);
if (unknown.size) console.log("skipped:", [...unknown].join(", "));

// ---- what stands in the panes ----

type Bit = string | [string, string, true?];
const s = (t: string): Bit => [t, "strong", true], m = (t: string): Bit => [t, "muted"], f = (t: string): Bit => [t, "faint"], g = (t: string): Bit => [t, "accent"], w = (t: string): Bit => [t, "warm"];
const LEFT: Bit[][] = [
  [s("❯ the boats feel like shopping")], [s("  trolleys. can they be heavier?")], [m("  (From the user, through Fetch.)")], [],
  [g("● "), "Both hulls turn slower now."], ["  Should the small one, too?"], [],
  [s("❯ go for the heavier hull, and")], [s("  keep the small one quick")], [m("  (From the user, through Fetch.)")], [],
  [g("● "), s("Update"), "(src/hulls.ts)"], [f("  └ 9 added, 4 removed")],
  [g("● "), s("Bash"), "(./play --level swell)"], [f("  └ Running…")], [],
  [w("✻ Tuning the big hull… "), f("(12m)")],
];
const RIGHT: Bit[][] = [
  [s("❯ Write tests for how far")], [s("  each hull drifts.")], [],
  [g("● "), s("Write"), "(drift.test.ts)"], [f("  └ 48 lines")],
  [g("● "), s("Bash"), "(bun test drift)"], [f("  └ 7 pass, 1 fail")], [],
  [g("● "), "The small hull drifts"], ["  too far against the"], ["  tide. Trying again."], [],
  [w("✻ Trying… "), f("(3m)")],
];
const line = cells[3]!.map(c => c[0]).join(""), inner = [...line].map((c, i) => (c === "│" && i >= SIDE ? i : -1)).filter(i => i >= 0);
if (inner.length < 2) throw Error("Corgi draws its panes another way now: " + line);
function fill(x: number, bottom: number, lines: Bit[][], width: number) {
  lines.forEach((bits, i) => {
    const row = cells[bottom - lines.length + 1 + i]!;
    let c = x;
    for (const b of bits) { const [t, ink, bold] = typeof b === "string" ? [b, "text", false] : b; for (const ch of t) { if (c - x >= width) throw Error("Too long for its pane: " + t); row[c++] = [ch, ink, null, !!bold, 0, null]; } }
  });
}
const mid = inner.find(i => i > SIDE + 5 && i < COLS - 3)!;
fill(SIDE + 2, ROWS - 5, LEFT, mid - SIDE - 3);
fill(mid + 2, ROWS - 5, RIGHT, COLS - mid - 3);
for (const [x, to] of [[SIDE + 2, mid - 2], [mid + 2, COLS - 3]] as const) { for (let c = x; c <= to; c++) cells[ROWS - 4]![c] = ["─", "line", null, false, 0, null]; cells[ROWS - 3]![x] = ["❯", "text", null, false, 0, null]; }

// ---- drawn as one picture ----

const W = 10, H = 22, AIR = 8, ink = (c: string | null, or: string) => (!c ? or : c.startsWith("#") ? c : `rgb(${palette.colors[c].join()})`), esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const BOX: Record<string, string> = { "─": "lr", "━": "lr", "│": "ud", "┃": "ud", "┌": "rd", "┐": "ld", "└": "ur", "┘": "ul", "├": "udr", "┤": "udl", "┥": "udl", "┬": "lrd", "┴": "lru", "┼": "udlr" };
let under = "", over = "";
cells.forEach((row, r) => {
  const y = r * H;
  for (let c = 0; c < row.length; ) {
    let e = c; while (e < row.length && row[e]![2] === row[c]![2]) e++;
    if (row[c]![2] && row[c]![2] !== "bg") under += `<path fill="${ink(row[c]![2], "")}" d="M${c * W} ${y}h${(e - c) * W}v${H}h-${(e - c) * W}z"/>`;
    c = e;
  }
  for (let c = 0; c < row.length; c++) {
    const [ch, fg, , bold, ul] = row[c]!, x = c * W, color = ink(fg, "rgb(209,214,219)");
    if (ul) under += `<path stroke="${ink(row[c]![5], color)}" d="M${x} ${y + H - 1.5}h${W}"/>`;
    if (!ch.trim()) continue;
    const arms = BOX[ch];
    if (arms) { over += `<path stroke="${color}" d="${[...arms].map(a => `M${x + 5} ${y + 11}${{ l: "h-5", r: "h5", u: "v-11", d: "v11" }[a]}`).join("")}"/>`; continue; }
    if (ch === "▌" || ch === "▐") { over += `<path fill="${color}" d="M${ch === "▌" ? x : x + 5} ${y}h5v${H}h-5z"/>`; continue; }
    if (/[⠀-⣿]/.test(ch)) { const bits = ch.codePointAt(0)! - 0x2800; [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [0, 3], [1, 3]].forEach(([a, b], i) => { if (bits & (1 << i)) over += `<circle fill="${color}" cx="${x + 3 + a! * 4}" cy="${y + 5 + b! * 4}" r="1.200"/>`; }); continue; }
    if (ch === "▶") { over += `<path class="busy" fill="${color}" d="M${x + 1} ${y + 6}l8 5l-8 5z"/>`; continue; }
    if (ch === "●" || ch === "○") { over += `<circle ${ch === "●" ? `fill="${color}"` : `fill="none" stroke="${color}"`} cx="${x + 5}" cy="${y + 11}" r="3.300"/>`; continue; }
    // Letters of one look go together, and each stands on its own column.
    let t = ch, e = c + 1;
    while (e < row.length && row[e]![1] === fg && row[e]![3] === bold && !row[e]![4] === !ul && /^[\x20-\x7e…]$/.test(row[e]![0]) && /^[\x20-\x7e…]$/.test(ch) && !(row[e]![0] === " " && row[e + 1]?.[0] === " ")) t += row[e++]![0];
    if (ul) for (let i = c + 1; i < e; i++) under += `<path stroke="${ink(row[i]![5], color)}" d="M${i * W} ${y + H - 1.5}h${W}"/>`;
    over += `<text x="${x}" y="${y + 16}" fill="${color}"${bold ? ' font-weight="700"' : ""}${t.length > 1 ? ` textLength="${t.length * W}"` : ""}>${esc(t)}</text>`;
    c = e - 1;
  }
});
const badgeAt = Array.from({ length: SIDE }, (_, x) => x).findIndex(x => corgiBadge.hit("image", SIDE, x, 0));
const rowOf = (name: string) => { const r = cells.findIndex((row, i) => i > 8 && row.slice(0, SIDE).map(c => c[0]).join("").includes(name)); if (r < 0) throw Error(`Corgi's sidebar has no "${name}"`); return r; };
const rows = agents.map(a => [a.topic, (((rowOf(a.e.name) + 0.5) * H + AIR) / (ROWS * H + AIR * 2)).toFixed(4)]);
const svg = `<svg id="corgi" viewBox="0 ${-AIR} ${COLS * W} ${ROWS * H + AIR * 2}" data-rows='${JSON.stringify(rows)}' role="img" aria-label="Corgi's window: nine agents in its sidebar, two of them at work in panes side by side, one with words that came through Fetch">${under}${over}<image href="pictures/corgi.png" x="${badgeAt * W}" y="1" width="22" height="22"/></svg>`;
await Bun.write(join(import.meta.dir, "pictures/corgi.png"), Buffer.from(badge.png_base64, "base64"));
await Bun.write(join(import.meta.dir, "corgi.LICENSE.txt"), Bun.file(join(at, "LICENSE")));
const page = Bun.file(join(import.meta.dir, "index.html")), html = await page.text(), marks = /<!-- corgi -->[\s\S]*?<!-- \/corgi -->/;
if (!marks.test(html)) { await Bun.write("/dev/stdout", cells.map(r => r.map(c => c[0]).join("")).join("\n") + "\n"); throw Error("index.html has no place for Corgi's window"); }
await Bun.write(page, html.replace(marks, () => `<!-- corgi -->${svg}<!-- /corgi -->`));
console.log(cells.map(r => r.map(c => c[0]).join("")).join("\n")); console.log(rows, `${(svg.length / 1000).toFixed(0)} kB`);
