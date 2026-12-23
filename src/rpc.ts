//! The part of the Model Context Protocol that Fetch serves: a list of tools, and calls to them.
export interface Tool { name: string; description: string; inputSchema: object }
export type Call = (name: string, input: Record<string, unknown>, meta: unknown) => Promise<{ text: string; failed?: boolean }>;

const VERSIONS = ["2025-11-25", "2025-06-18", "2024-11-05"];

/** The reply to one message, or null when it wants none. */
export async function answerRpc(m: any, tools: readonly Tool[], call: Call): Promise<object | null> {
  if (m?.jsonrpc !== "2.0" || typeof m.method !== "string") return { jsonrpc: "2.0", id: m?.id ?? null, error: { code: -32600, message: "Invalid Request" } };
  if (m.id === undefined) return null;
  const ok = (result: object) => ({ jsonrpc: "2.0", id: m.id, result }), no = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id, error: { code, message } });
  if (m.method === "initialize") return ok({ protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: "fetch", version: "1" } });
  if (m.method === "ping") return ok({});
  if (m.method === "tools/list") return ok({ tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
  if (m.method !== "tools/call") return no(-32601, "Method not found");
  const name = m.params?.name, input = m.params?.arguments ?? {};
  if (!tools.some(t => t.name === name)) return no(-32602, `Unknown tool: ${name}`);
  if (typeof input !== "object" || Array.isArray(input)) return no(-32602, "Expected tool arguments to be an object");
  try { const r = await call(name, input, m.params?._meta); return ok({ content: [{ type: "text", text: r.text }], ...(r.failed && { isError: true }) }); }
  catch (e) { return ok({ content: [{ type: "text", text: `That failed: ${(e as Error).message}` }], isError: true }); }
}
