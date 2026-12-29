//! `fetch launch FILE`: runs in a new tab, tells the store which topic the tab is for, and becomes the agent. The first message comes in a file, so no shell
//! ever reads it.
import { readFileSync, unlinkSync } from "node:fs";
import { corgiBin, type Env } from "./agents/corgi";
import { promptArgs, type Launch } from "./agents/open";
import { Store } from "./store/store";

export function launch(file: string, env: Env): never {
  const l = JSON.parse(readFileSync(file, "utf8")) as Launch;
  // Removing it is what claims it. When that fails, Fetch has already said that this tab did not come up.
  unlinkSync(file);
  const pane = Number(env.CORGI_PANE);
  try {
    const store = new Store(l.db);
    // The agent takes the place of this program, and so its number.
    if (pane) store.launched(pane, l.topic, l.part, { pid: process.pid, what: JSON.stringify({ ...l, folder: process.cwd() }) }); // The path without links is the one Claude Code asks about.
    store.close();
  } catch (e) { console.error(`Fetch could not note which topic this is for: ${(e as Error).message}`); } // the agent is worth more than the note
  const bin = Bun.which(corgiBin(env), { PATH: env.PATH ?? "" });
  if (!bin) throw Error("corgi is not on the PATH here, so the agent can't be started");
  return process.execve!(bin, [bin, "agent", l.provider, ...l.args, ...promptArgs(l.provider, l.prompt)], { ...env, FETCH_TOPIC: l.topic } as Record<string, string>);
}
