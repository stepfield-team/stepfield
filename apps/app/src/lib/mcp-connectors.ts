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
      "Read live logs, correlate releases, and draft rollbacks behind human approval gates.",
    transport: "Streamable HTTP",
    authScheme: "OAuth 2.1 + CIMD",
    snippetLabel: "Terminal command",
    snippet: `claude mcp add --transport http stepfield ${CONSOLE_CONFIG.mcpUrl}`,
    hint: "Run in your terminal, then complete OAuth 2.1 consent to scope access to this organization.",
    docsUrl: `${CONSOLE_CONFIG.webUrl}/mcp`,
    steps: [
      "Run the terminal command below in your project directory.",
      "Start Claude Code and complete the browser OAuth 2.1 sign-in prompt.",
      "Select this workspace and verify the requested Monitor or Deploy scopes.",
    ],
  },
  {
    id: "codex",
    name: "OpenAI Codex",
    description:
      "Inspect live topology and validate dry-run fixes without holding raw provider tokens.",
    transport: "Streamable HTTP",
    authScheme: "OAuth 2.1 + CIMD",
    snippetLabel: "MCP server config (~/.codex/config.toml)",
    snippet: `[mcp_servers.stepfield]\nurl = "${CONSOLE_CONFIG.mcpUrl}"`,
    hint: "Add this block to your Codex config and authorize Stepfield on first tool call.",
    docsUrl: `${CONSOLE_CONFIG.webUrl}/mcp`,
    steps: [
      "Add the TOML block below to your ~/.codex/config.toml file.",
      "Invoke a Stepfield tool from Codex to trigger OAuth 2.1 authorization.",
      "Choose this workspace; mutating calls will queue in your Approval Queue.",
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    description:
      "Stream production status and deployment context straight into the editor over policy-scoped tools.",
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
      "Complete OAuth 2.1 sign-in and pick this workspace to enable tools.",
    ],
  },
];

export function getMcpConnector(id: string): McpConnectorItem | null {
  return MCP_CONNECTORS.find((item) => item.id === id) ?? null;
}
