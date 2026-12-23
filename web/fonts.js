// Hobeaux for titles and Aglet Sans for text. They are Adobe's and may only come from Adobe, out of a project of the user's own; without one, or while it
// can't be reached, the page keeps the fonts it is drawn with.
import { el } from "./dom.js";

const FACES = ["700 1em hobeaux", "400 1em aglet-sans", "700 1em aglet-sans"];
/** Put in by a script, the sheet holds up nothing. The page changes over once all three are there, so that no text is ever missing or half in each. */
export function fonts(project, page = document) {
  if (!project) return;
  page.head.append(el("link", { rel: "stylesheet", href: `https://use.typekit.net/${project}.css`, onload: async () => {
    const got = await Promise.all(FACES.map(f => page.fonts.load(f))).catch(() => []);
    if (got.length === FACES.length && got.every(f => f.length)) page.documentElement.classList.add("adobe");
  } }));
}
