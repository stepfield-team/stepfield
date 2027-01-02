import { PROVIDER_CATALOG } from "@stepfield/connectors/catalog";
import type { Service } from "@stepfield/contracts";

export interface ProviderFilterOption {
  id: string;
  label: string;
}

const PROVIDER_LABELS = new Map<string, string>(
  PROVIDER_CATALOG.map((entry) => [entry.id, entry.name]),
);

export const DEPLOYMENT_CAPABLE_PROVIDERS = new Set<string>([
  "github",
  "vercel",
  "render",
  "railway",
  "fly",
  "netlify",
  "coolify",
]);

function formatProviderLabel(id: string): string {
  return PROVIDER_LABELS.get(id) ?? id.replaceAll("_", " ");
}

/**
 * Builds project-aware provider filter dropdown options from mapped project services
 * (and any providers observed in currently loaded rows), keeping any active selection
 * reachable until filters are reset.
 */
export function buildProviderFilterOptions(args: {
  services?: readonly Service[];
  extraProviders?: Iterable<string | null | undefined>;
  mode: "deployments" | "logs";
  selectedProvider?: string;
}): ProviderFilterOption[] {
  const { services = [], extraProviders, mode, selectedProvider } = args;
  const ids = new Set<string>();

  for (const svc of services) {
    if (
      mode === "deployments" &&
      !DEPLOYMENT_CAPABLE_PROVIDERS.has(svc.provider) &&
      svc.kind !== "repo"
    ) {
      continue;
    }
    ids.add(svc.provider);
  }

  if (extraProviders) {
    for (const raw of extraProviders) {
      if (raw && raw !== "all") ids.add(raw);
    }
  }

  if (selectedProvider && selectedProvider !== "all") {
    ids.add(selectedProvider);
  }

  const sorted = Array.from(ids)
    .map((id) => ({ id, label: formatProviderLabel(id) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return [{ id: "all", label: "All providers" }, ...sorted];
}
