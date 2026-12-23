//! Puts the site together in `out/`: the page, and `out/play/` with Fetch itself. `bun site/build.ts`.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const here = import.meta.dir, root = join(here, ".."), out = join(here, "out"), play = join(out, "play");
rmSync(out, { recursive: true, force: true });
mkdirSync(play, { recursive: true });

// ---- Fetch, for the browser ----

const theirs: Record<string, string> = { "bun:sqlite": "sqlite", "node:fs": "bun", "node:fs/promises": "bun", "node:os": "bun", "node:crypto": "bun" };
const demo = readdirSync(join(root, "demo"));
const made = await Bun.build({
  entrypoints: [join(here, "play/boot.ts")], outdir: play, target: "browser", minify: true,
  define: { FILES: JSON.stringify(demo), "import.meta.dir": '"/app/src"' },
  plugins: [{ name: "stand-ins", setup(b) { b.onResolve({ filter: /^(bun|node):/ }, a => (theirs[a.path] ? { path: join(here, "play", `${theirs[a.path]}.ts`) } : undefined)); } }],
});
if (!made.success) { console.error(made.logs.join("\n")); process.exit(1); }
cpSync(join(root, "web"), play, { recursive: true });
cpSync(join(root, "demo"), join(play, "demo"), { recursive: true });
cpSync(join(here, "node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm"), join(play, "sqlite3.wasm"));
const front = await Bun.file(join(play, "index.html")).text(), tag = '<script type="module" src="app.js"></script>';
if (!front.includes(tag)) throw Error("web/index.html loads its script another way now; build.ts has to follow.");
// The same Adobe fonts as the page round it, by the project that page names. A frame doesn't take them over.
const project = /use\.typekit\.net\/(\w+)\.css/.exec(await Bun.file(join(here, "index.html")).text())?.[1], fonts = '<meta name="fonts" content="">';
if (!project || !front.includes(fonts)) throw Error("The fonts are named another way now; build.ts has to follow.");
await Bun.write(join(play, "index.html"), front.replace(tag, '<script type="module" src="boot.js"></script>').replace(fonts, `<meta name="fonts" content="${project}">`));

// ---- the page round it ----

for (const f of ["index.html", "style.css", "page.js", "corgi.LICENSE.txt", "pictures"]) if (existsSync(join(here, f))) cpSync(join(here, f), join(out, f), { recursive: true });
cpSync(join(root, "web/icon.svg"), join(out, "icon.svg"));
cpSync(join(here, "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"), join(out, "inter.woff2"));
cpSync(join(here, "node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2"), join(out, "mono.woff2"));
// Their licences go with them.
cpSync(join(here, "node_modules/@fontsource-variable/inter/LICENSE"), join(out, "inter.LICENSE.txt"));
cpSync(join(here, "node_modules/@fontsource-variable/jetbrains-mono/LICENSE"), join(out, "mono.LICENSE.txt"));
cpSync(join(here, "node_modules/@sqlite.org/sqlite-wasm/LICENSE.md"), join(play, "sqlite3.LICENSE.txt"));
const size = (dir: string): number => readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).reduce((n, f) => n + Bun.file(join(f.parentPath, f.name)).size, 0);
console.log(`out/ is ${(size(out) / 1e6).toFixed(1)} MB, ${(size(play) / 1e6).toFixed(1)} of it Fetch itself`);
