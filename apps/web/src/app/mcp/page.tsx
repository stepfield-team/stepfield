import type { Metadata } from "next";
import { McpView } from "@/components/mcp-view";

export const metadata: Metadata = {
  title: "Remote MCP",
  description:
    "Strictly read-only production intelligence—topology, analytics, deployments, redacted logs, release traces, and spend—over OAuth 2.1 Remote MCP for Claude Code, Codex, and Cursor.",
};

export default function McpPage() {
  return <McpView />;
}
