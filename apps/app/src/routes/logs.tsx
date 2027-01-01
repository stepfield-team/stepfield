import { createFileRoute } from "@tanstack/react-router";
import { LogsPage } from "./-logs";

export const Route = createFileRoute("/logs")({
  component: LogsPage,
});
