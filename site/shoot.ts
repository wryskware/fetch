//! Shoots every picture of the site from Fetch as it runs in `out/play/`, all from the made-up studio. `bun run pictures` in `site/`: the picture for
//! links shows the finished page, so it comes last.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { browser, files } from "./check";

const PICS = join(import.meta.dir, "pictures"), server = files(), url = server.url.origin + "/fetch/play/";
mkdirSync(PICS, { recursive: true });
type B = Awaited<ReturnType<typeof browser>>;
const card = `document.getElementById("face").innerText`, talk = `document.getElementById("talk").innerText`;
async function save(b: B, name: string, clip?: object) {
  await b.js(`document.activeElement?.blur()`);
  const r = await b.cdp("Page.captureScreenshot", { format: "webp", quality: 88, ...(clip && { clip }) });
  const bytes = Buffer.from(r.data, "base64");
  await Bun.write(join(PICS, `${name}.webp`), bytes);
  const s = await b.js(`(async () => { const i = new Image(); i.src = "data:image/webp;base64,${r.data}"; await i.decode(); return [i.naturalWidth, i.naturalHeight]; })()`);
  sizes.set(name, s);
}
const sizes = new Map<string, [number, number]>();
let edge = "", rows = "";
/** The card with so much of the talk above it, down to its own edge. */
const table = (b: B, up: number, side = 50) => b.js(`(() => { const r = document.getElementById("table").getBoundingClientRect(), x = Math.max(0, r.x - ${side}); return { x, y: r.y - ${up}, width: Math.min(innerWidth - x, r.width + ${side} * 2), height: r.height + ${up} + 9, scale: 1 }; })()`);
/** Where the first project begins at the side, with a little air above it. */
const first = (b: B) => b.js(`Math.floor([...document.querySelectorAll("#topics *")].find(e => !e.children.length && e.textContent === "Harbour").getBoundingClientRect().top - 11)`) as Promise<number>;
const say = async (b: B, words: string) => { await b.js(`document.getElementById("input").focus()`); await b.type(words); await Bun.sleep(200); await b.js(`document.getElementById("send").click()`); };
const view = (b: B, name: string) => b.js(`document.dispatchEvent(new KeyboardEvent("keydown", { code: "Digit${["Strings", "Rope", "Map", "Plain"].indexOf(name) + 1}", altKey: true, bubbles: true }))`);
const open = async (b: B, title: string) => { await b.js(`[...document.querySelectorAll("#topics button")].find(e => e.textContent.includes("${title}")).click()`); await Bun.sleep(900); };
/** The topics in the picture beside Corgi's window: how each begins at the side, and so what it is called there and in `corgi.ts`. */
const TOPICS = ["Saves", "Night sky", "Storms at sea", "Sky and gulls", "Torn sails", "Bigger sea", "Boats", "Fish"];
const found = `(() => { const names = ${JSON.stringify(TOPICS)}, seen = new Map(); for (const e of document.querySelectorAll("#topics [data-topic] button")) { const n = names.find(t => (e.textContent + " ").startsWith(t + " ")); if (n && !seen.has(n)) seen.set(n, e); } return seen; })()`;
const turn = (b: B, n: number) => b.js(`(async () => { for (let i = 0; i < ${n}; i++) { document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", code: "ArrowRight", altKey: true, bubbles: true })); await new Promise(r => setTimeout(r, 450)); } })()`);

const scenes: [string, [number, number], (b: B) => Promise<void>][] = [
  ["stage", [1400, 900], async b => {
    await save(b, "stage");
    edge = await b.js(`(() => { const r = document.getElementById("table").getBoundingClientRect(); return [r.right / innerWidth, (r.top + 26) / innerHeight].map(n => n.toFixed(4)).join(); })()`);
  }],
  ["narrow", [420, 800], async b => { await turn(b, 1); await save(b, "narrow"); }],
  ["asked-narrow", [430, 900], async b => { await turn(b, 3); await b.until("the caught question", `${card}.includes("How steep")`); await save(b, "asked-narrow", await table(b, 26, 6)); }],
  ["held-narrow", [430, 900], async b => { await say(b, "publish the trailer"); await b.until("the held act", `${card}.includes("Shall I go ahead")`); await Bun.sleep(800); await save(b, "held-narrow", await table(b, 190, 6)); }],
  ["asked", [1400, 1000], async b => { await turn(b, 3); await b.until("the caught question", `${card}.includes("How steep")`); await save(b, "asked", await table(b, 42)); }],
  ["side", [1400, 1300], async b => { await b.js(`[...document.querySelectorAll("#topics button")].find(e => e.textContent.includes("2 of 5")).click()`); await Bun.sleep(500);
    // From the plan down to the topics with an open list and a run, whichever comes last.
    const [y, end] = await b.js(`(() => { const at = t => [...document.querySelectorAll("#topics [data-topic]")].find(e => e.innerText.startsWith(t)).getBoundingClientRect(); return [Math.floor(at("Storms at sea").top - 3), Math.ceil(Math.max(at("Boats").bottom, at("Bigger sea").bottom) + 9)]; })()`);
    await save(b, "side", { x: 0, y, width: 333, height: end - y, scale: 1 }); }],
  ["topics", [1400, 1000], async b => {
    // Topics that moved at the same moment come in any order. Here they stand as Corgi's window has them, so that no strings cross.
    const theirs = [...new Set((JSON.parse((await Bun.file(join(import.meta.dir, "index.html")).text()).match(/id="corgi"[^>]*data-rows='([^']*)'/)![1]!) as [string][]).map(r => r[0]))].join();
    const inOrder = `[...${found}.keys()].join() === "${theirs}"`;
    for (let i = 0; !(await b.js(inOrder)); i++) { if (i > 25) throw Error("the topics never stood in Corgi's order"); await b.go(url); await b.until("the topics", `document.querySelectorAll("#topics button").length > 6`); await Bun.sleep(500); }
    const at = JSON.parse(await b.js(`JSON.stringify([...${found}].map(([n, e]) => { const r = e.getBoundingClientRect(); return [n, r.top + r.height / 2, getComputedStyle(e).getPropertyValue("--t")]; }))`)) as [string, number, string][];
    const y = await first(b), height = Math.ceil(at.at(-1)![1] + 34 - y);
    rows = JSON.stringify(at.map(([t, m, c]) => [t, ((m - y) / height).toFixed(4), c]));
    await save(b, "topics", { x: 0, y, width: 333, height, scale: 1 });
  }],
  ["held", [1400, 1000], async b => { await say(b, "publish the trailer"); await b.until("the held act", `${card}.includes("Shall I go ahead")`); await Bun.sleep(800); await save(b, "held", await table(b, 214)); }],
  ["plan", [1400, 1000], async b => { await open(b, "Storms at sea"); await save(b, "plan", { x: 340, y: 0, width: 1060, height: 1000, scale: 1 }); }],
  ["plan-narrow", [430, 900], async b => { await open(b, "Storms at sea"); await save(b, "plan-narrow"); }],
  ["phone", [390, 800], async b => { await Bun.sleep(400); await save(b, "phone"); }],
  ["strings", [1280, 900], async b => { await turn(b, 1); await Bun.sleep(700); await save(b, "strings", { x: 230, y: 60, width: 720, height: 600, scale: .8333 }); }],
  ["rope", [1280, 900], async b => { await turn(b, 1); await view(b, "Rope"); await Bun.sleep(900); await save(b, "rope", { x: 340, y: 0, width: 720, height: 600, scale: .8333 }); }],
  ["map", [1280, 900], async b => { await turn(b, 1); await view(b, "Map"); await Bun.sleep(900); await save(b, "map", { x: 340, y: 0, width: 720, height: 600, scale: .8333 }); }],
];
/** What a link to the site shows elsewhere: the top of the page itself. */
async function linked() {
  const b = await browser(1200, 630, 1);
  try { await b.go(url.replace("play/", "")); await Bun.sleep(2500); await b.js(`document.querySelector("header").style.display = "none"`); await Bun.sleep(300); await b.shot(join(PICS, "card.png")); console.log("shot card"); } finally { await b.close(); }
}
const only = process.argv.slice(2), left = only[0] === "card" ? [] : scenes.filter(([n]) => !only.length || only.includes(n));
if (only[0] === "card") await linked();
let bad = 0;
await Promise.all([1, 2, 3, 4].map(async () => {
  for (let s; (s = left.shift()); ) {
    const [name, [w, h], run] = s, b = await browser(w, h, 2);
    try {
      await b.go(url);
      if (!(await b.until("the brief", `${talk}.includes("still baking") && !document.getElementById("busy").innerText && [...document.querySelectorAll("#face img")].every(i => i.naturalWidth) && document.documentElement.classList.contains("adobe")`))) throw Error("Fetch didn't come up");
      await Bun.sleep(700);
      await run(b);
      console.log("shot", name);
    } catch (e) { bad++; console.log("FAIL", name, (e as Error).message); } finally { await b.close(); }
  }
}));
// The page names the size of each picture, so that nothing jumps while they load, and where the card's edge stands in the first.
const page = Bun.file(join(import.meta.dir, "index.html"));
let html = await page.text();
for (const [name, [w, h]] of sizes) html = html.replace(new RegExp(`(src="pictures/${name}\\.webp") width="\\d+" height="\\d+"`), `$1 width="${w}" height="${h}"`);
if (edge) html = html.replace(/ data-card="[^"]*"/, "").replace('<img src="pictures/stage.webp"', `<img data-card="${edge}" src="pictures/stage.webp"`);
if (rows) html = html.replace(/<img (data-rows='[^']*' )?src="pictures\/topics\.webp"/, `<img data-rows='${rows}' src="pictures/topics.webp"`);
await Bun.write(page, html);
server.stop(true);
process.exit(bad ? 1 : 0);
