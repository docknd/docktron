// Docktron remote MCP client (Phase 3): Streamable HTTP JSON-RPC.
// Governed: per-server config, per-tool allowlist, read-only by default
// (tools whose name looks like a write need explicit allow + approval),
// output scrubbed and treated as untrusted data. No stdio on Android.
import { audit, decision, getMode, scrubSecrets } from "./docktron-safety";

export interface McpServer { id: string; name: string; url: string; allowedTools: string[] }
export interface McpTool { name: string; description: string }

const KEY = "docktron.mcpServers";
const WRITE_HINT = /(create|update|delete|remove|send|post|write|set|add|move|pay|buy|merge|close)/i;

export function listMcpServers(): McpServer[] {
  try { return JSON.parse(localStorage.getItem(KEY) || "[]") as McpServer[]; } catch { return []; }
}
function save(servers: McpServer[]): void { localStorage.setItem(KEY, JSON.stringify(servers)); }
export function addMcpServer(name: string, url: string): McpServer {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw new Error("MCP servers must be https (remote only).");
  const server: McpServer = { id: crypto.randomUUID(), name: name.trim() || parsed.hostname, url, allowedTools: [] };
  save([...listMcpServers(), server]);
  return server;
}
export function removeMcpServer(id: string): void { save(listMcpServers().filter((s) => s.id !== id)); }
export function setToolAllowed(serverId: string, tool: string, allowed: boolean): void {
  save(listMcpServers().map((s) => s.id === serverId
    ? { ...s, allowedTools: allowed ? [...new Set([...s.allowedTools, tool])] : s.allowedTools.filter((t) => t !== tool) }
    : s));
}
export function toolNeedsApproval(tool: string): boolean { return WRITE_HINT.test(tool); }

async function rpc(server: McpServer, method: string, params: Record<string, unknown>): Promise<unknown> {
  if (decision(getMode(), "browse") === "deny") throw new Error("Offline mode blocks MCP calls.");
  const r = await fetch(server.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: crypto.randomUUID(), method, params }),
  });
  if (!r.ok) throw new Error(`MCP server said ${r.status}. It may need OAuth — complete that in its own flow first.`);
  const text = await r.text();
  // Streamable HTTP may answer as SSE: take the last data: line.
  const jsonText = text.startsWith("event:") || text.includes("\ndata:")
    ? (text.split("\n").filter((l) => l.startsWith("data:")).pop() ?? "").slice(5).trim()
    : text;
  const data = JSON.parse(jsonText) as { result?: unknown; error?: { message?: string } };
  if (data.error) throw new Error(`MCP error: ${data.error.message ?? "unknown"}`);
  return data.result;
}

export async function mcpListTools(server: McpServer): Promise<McpTool[]> {
  audit("browse", `mcp tools/list ${server.name}`, true);
  await rpc(server, "initialize", {
    protocolVersion: "2025-03-26", capabilities: {},
    clientInfo: { name: "Docktron", version: "0.1.0" },
  }).catch(() => undefined); // some servers are stateless and skip initialize
  const result = (await rpc(server, "tools/list", {})) as { tools?: { name: string; description?: string }[] };
  return (result.tools ?? []).map((t) => ({ name: t.name, description: t.description ?? "" }));
}

export async function mcpCallTool(
  server: McpServer, tool: string, args: Record<string, unknown>, approved: boolean,
): Promise<string> {
  const fresh = listMcpServers().find((s) => s.id === server.id) ?? server;
  if (!fresh.allowedTools.includes(tool)) {
    audit("browse", `mcp ${tool} not allowlisted`, false);
    throw new Error(`Tool “${tool}” is not on your allowlist for ${server.name}. Allow it explicitly first.`);
  }
  if (toolNeedsApproval(tool) && !approved) {
    throw new Error(`Tool “${tool}” looks like a write — approve the exact arguments first.`);
  }
  audit("browse", `mcp call ${server.name}/${tool}`, true);
  const result = (await rpc(server, "tools/call", { name: tool, arguments: args })) as {
    content?: { type: string; text?: string }[];
  };
  const text = (result.content ?? []).map((c) => c.text ?? `[${c.type}]`).join("\n");
  return scrubSecrets(text).slice(0, 8000);
}
