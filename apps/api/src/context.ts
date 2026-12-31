import type { AiProviderConfig } from "@stepfield/ai/models";
import type { StepfieldAuth } from "@stepfield/auth/server";
import type { ProviderOAuthEnv } from "@stepfield/connectors/oauth";
import type { KekRing } from "@stepfield/crypto";
import type { StepfieldDb } from "@stepfield/db/client";
import type { StepfieldTelemetryEngine } from "@stepfield/telemetry";
import type { Redis } from "ioredis";
import type { StepfieldMailer } from "./email";
import type { StepfieldEventBus } from "./events";
import type { DodoBillingService } from "./lib/dodo-payments";
import type { StepfieldPostHog } from "./lib/posthog";

export interface ApiServices {
  db: StepfieldDb;
  redis: Redis;
  telemetry: StepfieldTelemetryEngine;
  auth: StepfieldAuth;
  kekRing: KekRing | null;
  kekVersion: number;
  events: StepfieldEventBus;
  dodoBilling: DodoBillingService;
  posthog: StepfieldPostHog;
  emailSender?: StepfieldMailer;
  rateLimitMax: number;
  mcpResource: string;
  authOrigin: string;
  apiOrigin: string;
  consoleOrigin: string;
  backgroundPollingExternal?: boolean;
  backfillDays?: number;
  inngestEnabled: boolean;
  aiConfig?: AiProviderConfig;
  oauthEnv: ProviderOAuthEnv;
}

export interface ApiActor {
  organizationId: string;
  userId: string | null;
  actorType: "user" | "api_key";
  actorId: string;
  role: string;
  apiKeyPermissions?: Record<string, string[]>;
}

export type ApiEnvVariables = {
  requestId: string;
  actor: ApiActor;
};
