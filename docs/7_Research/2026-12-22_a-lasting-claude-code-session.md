---
design_status: exploration
last_reviewed: 2026-12-22
---

# A Claude Code session that goes on

Can one Claude Code process serve as the assistant, message after message, with Fetch's own tools and nothing else? Tried with Claude Code 2.1.356 against a stand-in for the model's server, so
nothing here says how good, fast or dear a real model is.

## What was found

- Fed over standard input (`--input-format stream-json`), a session keeps every byte it sent before as it was: over tool calls, a message sent while a reply is being written, a kill and a resume. That is what
  the provider's cache needs.
- The tools of an MCP server are not offered with `--safe-mode`. With `--setting-sources ""` and `--strict-mcp-config` in its place, nothing of the user's or a project's instructions, hooks, skills or servers came in.
- A resumed session goes on as if nothing had happened. A session it no longer has gives an error at once, and a new one can be started from a fresh picture.
- Starting the process takes about half a second. A message to one that runs reaches the model within some 20 ms.

## What it saves

Measured on one user's real store. Before, every message sent the whole picture again: about 95,000 characters. Now a session begins with about 72,000 and a message brings only what changed,
often under a thousand. What that does to time and cost with a real model is still to be measured: `turns.jsonl` in Fetch's folder has the figures of every reply, `cached` and `fresh` among them.

## Asking less by guessing the answer

A trial on 74 past questions had a stand-in guess what the user would say. About one in eight of the answers it was sure of was wrong. So questions are not answered for the user; what saves their attention is
fewer reports to read and no repeated go-aheads.
