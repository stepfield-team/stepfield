import { apiKeyClient } from "@better-auth/api-key/client";
import { passkeyClient } from "@better-auth/passkey/client";
import type { BetterAuthClientPlugin } from "better-auth/client";
import {
  adminClient,
  organizationClient,
  twoFactorClient,
} from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { extractSignedOAuthQuery } from "./mcp";
import { ac, platformAc, platformRoles, roles } from "./permissions";

/**
 * Better Auth OAuth 2.1 / MCP client fetch hook: automatically forwards the
 * signed `oauth_query` parameters from `window.location.search` on POST/PUT
 * auth requests (`/oauth2/consent`, `/oauth2/continue`, `/sign-in/*`) so
 * authorization state survives browser redirects cleanly.
 */
function stepfieldOAuthClientPlugin() {
  return {
    id: "stepfield-oauth-client",
    fetchPlugins: [
      {
        id: "stepfield-oauth-query",
        name: "stepfield-oauth-query",
        description: "Forwards signed OAuth 2.1 query parameters on auth mutations",
        hooks: {
          async onRequest(ctx) {
            if (ctx.method === "GET" || ctx.method === "DELETE") return;
            if (typeof window === "undefined") return;
            const oauthQuery = extractSignedOAuthQuery(window.location?.search);
            if (!oauthQuery) return;

            const isParams = ctx.body instanceof URLSearchParams;
            if (ctx.body && typeof ctx.body !== "string" && !isParams) return;

            const mediaType = ctx.headers
              .get("content-type")
              ?.split(";")[0]
              ?.trim()
              .toLowerCase();

            if (isParams || mediaType === "application/x-www-form-urlencoded") {
              const params = new URLSearchParams(ctx.body as string | URLSearchParams);
              if (params.get("oauth_query")) return;
              params.set("oauth_query", oauthQuery);
              ctx.body = isParams ? params : params.toString();
              return;
            }

            if (mediaType && mediaType !== "application/json") return;
            const body = await new Response((ctx.body as string | undefined) ?? "{}")
              .json()
              .catch(() => null);
            if (typeof body !== "object" || body === null || Array.isArray(body)) return;
            if ("oauth_query" in body && body.oauth_query) return;
            if (!mediaType) ctx.headers.set("content-type", "application/json");
            ctx.body = JSON.stringify({ ...body, oauth_query: oauthQuery });
          },
        },
      },
    ],
  } satisfies BetterAuthClientPlugin;
}

export interface CreateStepfieldAuthClientOptions {
  /** Base URL of the auth issuer (`https://auth.stepfield.dev` in prod). */
  baseURL: string;
  /** Optional handler invoked when a sign-in requires a second factor. */
  onTwoFactorRedirect?: () => void;
}

/**
 * Typed browser auth client for `console.stepfield.dev` (`apps/app`).
 * Uses `credentials: "include"` so `SameSite=Lax` cookies flow cleanly between
 * `console.stepfield.dev` and `auth.stepfield.dev`.
 */
export function createStepfieldAuthClient(
  options: CreateStepfieldAuthClientOptions | string,
) {
  const opts: CreateStepfieldAuthClientOptions =
    typeof options === "string" ? { baseURL: options } : options;

  return createAuthClient({
    baseURL: opts.baseURL,
    fetchOptions: {
      credentials: "include",
    },
    plugins: [
      stepfieldOAuthClientPlugin(),
      organizationClient({
        ac,
        roles,
      }),
      apiKeyClient(),
      passkeyClient(),
      twoFactorClient({
        onTwoFactorRedirect: opts.onTwoFactorRedirect,
      }),
      adminClient({
        ac: platformAc,
        roles: platformRoles,
      }),
    ],
  });
}

export type StepfieldAuthClient = ReturnType<typeof createStepfieldAuthClient>;
