//! One question to a model, with an answer in a given shape and no tools at all.
import { mkdirSync } from "node:fs";
import { ownEnv } from "./claude";

export interface Once { model: string; effort: string; system: string; prompt: string; schema: object; /** An empty folder of Fetch's own. */ cwd: string; signal?: AbortSignal; timeoutMs?: number; bin?: string; env?: Record<string, string | undefined> }

export async function askOnce(o: Once): Promise<unknown> {
  mkdirSync(o.cwd, { recursive: true, mode: 0o700 });
  const p = Bun.spawn([o.bin ?? "claude", "--print", "--output-format", "json", "--model", o.model, "--effort", o.effort, "--system-prompt", o.system, "--json-schema", JSON.stringify(o.schema),
    "--safe-mode", "--setting-sources", "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--tools", "", "--disable-slash-commands", "--no-session-persistence"],
    { cwd: o.cwd, env: ownEnv(o.env ?? process.env), stdin: new Blob([o.prompt]), stdout: "pipe", stderr: "pipe", signal: o.signal, timeout: o.timeoutMs ?? 120_000 });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  let v: any;
  try { v = JSON.parse(out); } catch { throw Error(`it ended with ${code ?? p.signalCode}: ${(err || out).trim().slice(0, 200)}`); }
  if (v?.is_error || v?.structured_output == null) throw Error(String(v?.result ?? v?.subtype ?? "it gave no answer").slice(0, 200));
  return v.structured_output;
}
