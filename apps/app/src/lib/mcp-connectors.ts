import { CONSOLE_CONFIG } from "./config";

export type McpAgentId = "claude" | "codex" | "cursor";

export interface McpConnectorItem {
  id: McpAgentId;
  name: string;
  description: string;
  transport: string;
  authScheme: string;
  snippetLabel: string;
  snippet: string;
  hint: string;
  docsUrl: string;
  steps: readonly string[];
}

export const MCP_CONNECTORS: readonly McpConnectorItem[] = [
  {
    id: "claude",
    name: "Claude Code",
    description:
      "Read live redacted logs, correlate incidents with commits, and inspect unified analytics over read-only tools.",
    transport: "Streamable HTTP",
    authScheme: "OAuth 2.1 + CIMD",
    snippetLabel: "Terminal command",
    snippet: `claude mcp add --transport http stepfield ${CONSOLE_CONFIG.mcpUrl}`,
    hint: "Run in your terminal, then complete OAuth 2.1 consent to scope read-only access to this organization.",
    docsUrl: `${CONSOLE_CONFIG.webUrl}/mcp`,
    steps: [
      "Run the terminal command below in your project directory.",
      "Start Claude Code and complete the browser OAuth 2.1 sign-in prompt.",
      "Select this workspace and verify the read-only analytical scopes.",
    ],
  },
  {
    id: "codex",
    name: "OpenAI Codex",
    description:
      "Inspect live production topology, deployment history, and cloud spend without holding raw provider tokens.",
    transport: "Streamable HTTP",
    authScheme: "OAuth 2.1 + CIMD",
    snippetLabel: "MCP server config (~/.codex/config.toml)",
    snippet: `[mcp_servers.stepfield]\nurl = "${CONSOLE_CONFIG.mcpUrl}"`,
    hint: "Add this block to your Codex config and authorize Stepfield on first tool call.",
    docsUrl: `${CONSOLE_CONFIG.webUrl}/mcp`,
    steps: [
      "Add the TOML block below to your ~/.codex/config.toml file.",
      "Invoke a Stepfield read tool from Codex to trigger OAuth 2.1 authorization.",
      "Choose this workspace; every tool call is strictly read-only and audit-logged.",
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    description:
      "Stream production health, release traces, and analytics straight into the editor over read-only MCP tools.",
    transport: "Streamable HTTP",
    authScheme: "OAuth 2.1 + CIMD",
    snippetLabel: "Cursor MCP JSON (.cursor/mcp.json)",
    snippet: JSON.stringify(
      {
        mcpServers: {
          stepfield: {
            type: "http",
            url: CONSOLE_CONFIG.mcpUrl,
          },
        },
      },
      null,
      2,
    ),
    hint: "Paste into .cursor/mcp.json and sign in via OAuth 2.1 when prompted.",
    docsUrl: `${CONSOLE_CONFIG.webUrl}/mcp`,
    steps: [
      "Create or edit .cursor/mcp.json at the root of your repository.",
      "Paste the JSON configuration below and reload MCP servers in Cursor Settings.",
      "Complete OAuth 2.1 sign-in and pick this workspace to enable read-only tools.",
    ],
  },
];

export function getMcpConnector(id: string): McpConnectorItem | null {
  return MCP_CONNECTORS.find((item) => item.id === id) ?? null;
}
