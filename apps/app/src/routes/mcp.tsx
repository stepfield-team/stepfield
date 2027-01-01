import { createFileRoute } from "@tanstack/react-router";
import { McpPage } from "./-mcp";

export const Route = createFileRoute("/mcp")({
  component: McpPage,
});
