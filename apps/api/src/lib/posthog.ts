import { PostHog } from "posthog-node";

export const DEFAULT_POSTHOG_EU_HOST = "https://eu.i.posthog.com";

export interface PostHogCaptureInput {
  distinctId: string;
  event: string;
  organizationId?: string | null;
  properties?: Record<string, unknown>;
}

export interface StepfieldPostHog {
  isEnabled(): boolean;
  capture(input: PostHogCaptureInput): void;
  identifyUser(distinctId: string, properties: Record<string, unknown>): void;
  groupIdentifyOrganization(organizationId: string, properties: Record<string, unknown>): void;
  shutdown(): Promise<void>;
}

export function buildPostHogCapturePayload(input: PostHogCaptureInput): {
  distinctId: string;
  event: string;
  properties: Record<string, unknown>;
  groups?: Record<string, string>;
} {
  const properties: Record<string, unknown> = {
    source: "api",
    ...input.properties,
  };
  const orgId = input.organizationId?.trim();
  return {
    distinctId: input.distinctId,
    event: input.event,
    properties,
    ...(orgId ? { groups: { organization: orgId } } : {}),
  };
}

export function createStepfieldPostHog(config: {
  apiKey?: string | null;
  host?: string | null;
}): StepfieldPostHog {
  const apiKey = config.apiKey?.trim() ?? "";
  const host = config.host?.trim().replace(/\/$/, "") || DEFAULT_POSTHOG_EU_HOST;

  if (!apiKey) {
    return {
      isEnabled: () => false,
      capture: () => undefined,
      identifyUser: () => undefined,
      groupIdentifyOrganization: () => undefined,
      shutdown: async () => undefined,
    };
  }

  const client = new PostHog(apiKey, {
    host,
    flushAt: 20,
    flushInterval: 10_000,
  });

  return {
    isEnabled: () => true,
    capture(input) {
      if (!input.distinctId || !input.event) return;
      try {
        const payload = buildPostHogCapturePayload(input);
        client.capture(payload);
      } catch {
        // Never allow analytics emission to disrupt API requests.
      }
    },
    identifyUser(distinctId, properties) {
      if (!distinctId) return;
      try {
        client.identify({ distinctId, properties });
      } catch {
        // Non-fatal analytics hook.
      }
    },
    groupIdentifyOrganization(organizationId, properties) {
      if (!organizationId) return;
      try {
        client.groupIdentify({
          groupType: "organization",
          groupKey: organizationId,
          properties,
        });
      } catch {
        // Non-fatal analytics hook.
      }
    },
    async shutdown() {
      try {
        await client.shutdown();
      } catch {
        // Ignore flush failures during process termination.
      }
    },
  };
}
