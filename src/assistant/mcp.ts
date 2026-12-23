//! Serves the assistant's tools to its own session, over HTTP on this computer. The key in the request says which chat's session it is.
import { answerRpc } from "../rpc";
import { TOOLS } from "./tools";

/** Runs one call for the session with this key and gives back what the model reads. Null when no session has the key. */
export type Host = (key: string) => ((name: string, input: Record<string, unknown>) => Promise<string>) | null;

export async function serveTools(req: Request, host: Host): Promise<Response> {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const call = host(/^Bearer (\S+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? "");
  if (!call) return new Response(null, { status: 401 });
  let m: unknown;
  try { m = await req.json(); } catch { return new Response(null, { status: 400 }); }
  const said = await answerRpc(m, TOOLS, async (name, input) => ({ text: await call(name, input) }));
  return said ? Response.json(said) : new Response(null, { status: 202 });
}
