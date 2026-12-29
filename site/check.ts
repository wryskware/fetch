//! Tries the finished site in a real browser, from a plain file server: Fetch answers cards, starts work and opens a topic, with no error and nothing missing.
//! `bun site/check.ts [folder for pictures]`. The page of `out/` has to be built before.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OUT = join(import.meta.dir, "out"), shots = process.argv[2] ?? "", at = "/fetch/", wrong: string[] = [];
export const files = (bad: string[] = []) => Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(r) {
  const p = new URL(r.url).pathname, f = Bun.file(join(OUT, p.slice(at.length) + (p.endsWith("/") ? "index.html" : "")));
  if (p.startsWith(at) && r.method === "GET" && (await f.exists())) return new Response(f);
  bad.push(`${r.method} ${p}`);
  return new Response(null, { status: 404 });
} });
/** A browser with one page. */
export async function browser(width = 1400, height = 1000, scale = 1) {
  const home = mkdtempSync(join(tmpdir(), "fetch-site-")), p = Bun.spawn([process.env.CHROME ?? "chromium", "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${home}`, "about:blank"], { stdout: "ignore", stderr: "ignore" });
  let port = "";
  for (let i = 0; i < 150 && !port; i++) { await Bun.sleep(100); port = (await Bun.file(join(home, "DevToolsActivePort")).text().catch(() => "")).split("\n")[0]!; }
  await Bun.sleep(200);
  const page = ((await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as any[]).find(p => p.type === "page"), ws = new WebSocket(page.webSocketDebuggerUrl), waits = new Map<number, (m: any) => void>(), errors: string[] = [];
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(String(e.data)); if (m.id) waits.get(m.id)?.(m); else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); else if (m.method === "Log.entryAdded" && m.params.entry.level === "error") errors.push(`${m.params.entry.text} ${m.params.entry.url ?? ""}`); else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a: any) => a.description ?? a.value).join(" ")); };
  let n = 0;
  const cdp = (method: string, params = {}) => new Promise<any>(r => { waits.set(++n, m => r(m.result ?? m)); ws.send(JSON.stringify({ id: n, method, params })); });
  for (const d of ["Runtime", "Page", "Log"]) await cdp(`${d}.enable`);
  await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
  const js = async (expression: string) => { const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description?.split("\n")[0]); return r.result.value; };
  return {
    cdp, js, errors,
    go: (url: string) => cdp("Page.navigate", { url }),
    /** Waits until something is so in the page. */
    async until(what: string, expression: string, ms = 15_000) { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(100)) if (await js(expression).catch(() => false)) return true; wrong.push(`${what}: not seen`); return false; },
    async key(key: string) { const text = key === "Enter" ? "\r" : key.length === 1 ? key : undefined; await cdp("Input.dispatchKeyEvent", { type: "keyDown", key, code: /\d/.test(key) ? `Digit${key}` : key, text, windowsVirtualKeyCode: key === "Enter" ? 13 : key.charCodeAt(0) }); await cdp("Input.dispatchKeyEvent", { type: "keyUp", key }); },
    type: (text: string) => cdp("Input.insertText", { text }),
    async shot(path: string, clip?: object) { const r = await cdp("Page.captureScreenshot", { format: "png", ...(clip && { clip, captureBeyondViewport: true }) }); await Bun.write(path, Buffer.from(r.data, "base64")); },
    async close() { p.kill(); await p.exited; rmSync(home, { recursive: true, force: true }); },
  };
}

if (import.meta.main) {
  const missing: string[] = [], server = files(missing), b = await browser(), say = (n: string) => (shots ? b.shot(join(shots, `${n}.png`)) : null), card = `document.getElementById("face").innerText`, talk = `document.getElementById("talk").innerText`;
  try {
    const t0 = Date.now();
    await b.go(server.url.origin + at + "play/");
    if (await b.until("the first card", `${card}.includes("Which night sky") && [...document.querySelectorAll("#face img")].every(i => i.naturalWidth)`)) console.log(`there after ${Date.now() - t0} ms`);
    await b.until("the brief", `${talk}.includes("Fish come back at dawn: ")`);
    await say("play-1");
    await b.js(`document.getElementById("input").focus()`);
    await Bun.sleep(500);
    await b.key("1"); await Bun.sleep(200); await b.key("Enter");
    await b.until("the next card", `!${card}.includes("Which night sky") && ${card}.includes("214 old save copies")`);
    await b.until("the agent's reply", `${talk}.includes("The moon is up in all seven levels")`);
    await Bun.sleep(500);
    await b.key("2"); await Bun.sleep(200); await b.key("Enter");
    await b.until("the question of a plan's piece, with the planner's word", `${card}.includes("What happens to a torn sail") && ${card}.includes("The planner")`);
    await Bun.sleep(500);
    await b.key("2"); await Bun.sleep(200); await b.key("Enter");
    await b.until("the caught question", `${card}.includes("How steep")`);
    await b.js(`document.getElementById("input").focus()`); await Bun.sleep(600); await b.type("make a lighthouse"); await Bun.sleep(200); await b.js(`document.getElementById("send").click()`);
    await b.until("a new topic with an agent", `document.getElementById("topics").innerText.includes("A lighthouse")`);
    await b.until("its first report", `${talk}.includes("The lighthouse stands at the end of the pier")`, 25_000);
    await say("play-2");
    if (await b.js(`${card}.includes("Which night sky") || ${card}.includes("214 old")`)) wrong.push("a settled card came back");
    await b.js(`[...document.querySelectorAll("#topics button")].find(e => e.textContent.includes("Boats steer")).click()`);
    await b.until("the film", `[...document.querySelectorAll("#face video, #talk video")].some(v => v.videoWidth)`);
    await say("play-3");
    await b.js(`[...document.querySelectorAll("#topics button")].find(e => e.textContent.includes("Storms at sea")).click()`);
    await b.until("the plan beside the talk", `document.body.innerText.includes("The plan") && document.body.innerText.includes("Boats never sink")`);
    await b.js(`document.getElementById("input").focus()`); await b.type("could a storm tear a flag too?"); await Bun.sleep(200); await b.js(`document.getElementById("send").click()`);
    await b.until("the planner's answer", `/Taken in/.test(${talk}.split("tear a flag too?")[1] ?? "")`);
    if (!(await b.js(`document.getElementById("head").innerText.includes("Storms at sea")`))) wrong.push("the thread lost its name");
    await say("play-4");
  } catch (e) { wrong.push((e as Error).message); }
  finally { await b.close(); server.stop(true); }
  for (const w of [...wrong, ...b.errors.map(e => `error: ${e}`), ...missing.map(m => `missing: ${m}`)]) console.log(w);
  if (wrong.length || b.errors.length || missing.length) process.exit(1);
  console.log("Fetch works in the page.");
}
