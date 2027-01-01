import { createFileRoute } from "@tanstack/react-router";
import { IncidentsPage } from "./-incidents";

export const Route = createFileRoute("/incidents")({
  component: IncidentsPage,
});
