import { createFileRoute } from "@tanstack/react-router";
import { DeploymentsPage } from "./-deployments";

export const Route = createFileRoute("/deployments")({
  component: DeploymentsPage,
});
