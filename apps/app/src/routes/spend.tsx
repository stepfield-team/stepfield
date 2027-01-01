import { createFileRoute } from "@tanstack/react-router";
import { SpendPage } from "./-spend";

export const Route = createFileRoute("/spend")({
  component: SpendPage,
});
