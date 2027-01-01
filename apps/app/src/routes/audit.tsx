import { createFileRoute } from "@tanstack/react-router";
import { AuditPage } from "./-audit";

export const Route = createFileRoute("/audit")({
  component: AuditPage,
});
