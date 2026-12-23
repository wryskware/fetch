//! Fetch's row in Corgi's sidebar, there only while something waits for the user.

/** Corgi rings when a row turns to `needs_input`, and takes a row that says nothing about it for one that does. So the row always says it, and turns there
 * only for something new that no page calls for. */
export class Row {
  private waits = -1;
  private attention: "none" | "needs_input" = "none";
  /** What to tell Corgi now that `n` things wait, null when nothing changed. `called`: a page that is open calls the user itself. */
  says(n: number, called: boolean): string[] | null {
    if (n === this.waits) return null;
    // What was waiting when Fetch opened calls for nothing: the user is looking at it.
    if (this.waits >= 0 && n > this.waits) this.attention = called ? "none" : "needs_input";
    if (!n) this.attention = "none";
    this.waits = n;
    return n ? ["--name", "Fetch", "--state", "blocked", "--attention", this.attention, "--text", n === 1 ? "1 needs you" : `${n} need you`] : ["--clear"];
  }
}
