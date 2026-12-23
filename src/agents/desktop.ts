//! The window a program shows in, and bringing it to the front. Hyprland only so far: elsewhere the user switches themselves.
import { readFileSync } from "node:fs";
import type { Env } from "./corgi";

export type Hyprctl = (args: string[]) => Promise<string>;
interface Window { address: string; pid: number; focusHistoryID: number }

export const hyprctl: Hyprctl = async args => {
  try {
    const p = Bun.spawn(["hyprctl", ...args], { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 3000 });
    return await new Response(p.stdout).text();
  } catch { return ""; }
};
/** The process that started this one, 0 when unknown. */
export function parentOf(pid: number): number {
  // The name in it can hold spaces and brackets, so the numbers are read from behind it.
  try { return Number(readFileSync(`/proc/${pid}/stat`, "utf8").replace(/^.*\)\s+\S+\s+/s, "").split(" ")[0]) || 0; } catch { return 0; }
}

export class Desktop {
  constructor(private readonly run: Hyprctl, private readonly env: Env, private readonly parent = parentOf) {}

  /** All windows, null where they can't be known. */
  async windows(): Promise<Window[] | null> {
    if (!this.env.HYPRLAND_INSTANCE_SIGNATURE) return null;
    try { const all = JSON.parse(await this.run(["clients", "-j"])); return Array.isArray(all) ? all : null; } catch { return null; }
  }
  /** The window a process shows in: its own, or that of the terminal it was started from. */
  windowOf(pid: number, all: Window[]): string | null {
    for (let p = pid, n = 0; p > 1 && n < 40; p = this.parent(p), n++) {
      // A terminal can have several windows in one process: the one looked at last.
      const here = all.filter(w => w.pid === p).sort((a, b) => a.focusHistoryID - b.focusHistoryID)[0];
      if (here) return /^0x[0-9a-f]+$/i.test(here.address) ? here.address : null;
    }
    return null;
  }
  async raise(window: string): Promise<boolean> {
    // Newer versions take Lua here and older ones the dispatcher's name. The wrong one is refused in words, with an exit code of 0.
    for (const words of [[`hl.dsp.focus({ window = "address:${window}" })`], ["focuswindow", `address:${window}`]])
      if ((await this.run(["dispatch", ...words])).trim() === "ok") return true;
    return false;
  }
}
