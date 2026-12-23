---
design_status: decided
last_reviewed: 2026-12-22
decision_refs:
  - D-0001
---

# What binds here, and what doesn't

These papers are tentative by default. Something becomes canon only through an entry in [[DECISIONS]] that the owner has accepted.

## What counts for more

1. What the owner says now.
2. Accepted entries in [[DECISIONS]] that are still active.
3. The papers those entries name as their sources.
4. Papers marked `decided`, within what they say they cover.
5. Papers marked `leaning` or `exploration`, and those with no mark: context, not a rule.
6. `deprecated` papers and anything under `99_Scratch`: history.

What is under `7_Research` is evidence. It shows what was found, and decides nothing.

## The marks (`design_status`)

- `exploration`: thinking out loud. Contradictions are welcome.
- `leaning`: where it is going, with doubts still open.
- `decided`: sums up accepted decisions, and names at least one that is active.
- `deprecated`: kept so that nobody walks the same way twice.

## Who may do what

- Only the owner accepts an entry, marks a paper `decided` or replaces canon. An agent may do it for one choice the owner names.
- The ledger only grows. A new entry that says `Supersedes` replaces an old one; nothing in it is rewritten.
- Agents may add entries as `Proposed`, and leave them so.
- Written well, written at length or already built does not mean decided.
- The papers are public. They quote nobody's conversations and name nobody's other projects, machines or folders.

## For Lore

`.lore.toml` in the root switches the `lore-v1` reading on, with `behavior = "annotate"`: results say what is decided, and their order stays as it is. `rank` would also put decided papers first; that is worth it
once the ledger has more accepted entries.
