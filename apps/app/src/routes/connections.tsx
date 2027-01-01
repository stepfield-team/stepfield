import { createFileRoute } from "@tanstack/react-router";
import { ConnectionsPage } from "./-connections";

export const Route = createFileRoute("/connections")({
  component: ConnectionsPage,
});
