import { apiKey } from "@better-auth/api-key";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { mcp } from "@better-auth/mcp";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { admin, jwt, organization, twoFactor } from "better-auth/plugins";
import { getHighestPlan, getPlanEntitlements, isWithinLimit } from "@stepfield/contracts/billing";
import { and, count, eq } from "drizzle-orm";
import type { Redis } from "ioredis";
import type { StepfieldDb } from "@stepfield/db/client";
import * as authSchema from "@stepfield/db/schema/auth";
import * as schema from "@stepfield/db/schema";
import {
  ensureDefaultAgentPolicy,
  ensureOrganizationSubscription,
  recordAuditEvent,
  resolveInitialOrganizationId,
} from "./hooks";
import {
  buildMcpCustomClaims,
  MCP_DEFAULT_READ_SCOPES,
  MCP_SCOPES,
  STEPFIELD_AUTH_ISSUER,
  STEPFIELD_CONSOLE_ORIGIN,
  STEPFIELD_MCP_RESOURCE,
} from "./mcp";
import { ac, platformAc, platformRoles, roles } from "./permissions";
import {
  bumpMemberRevocationEpoch,
  bumpOrgRevocationEpoch,
  bumpUserRevocationEpoch,
  createRedisSecondaryStorage,
} from "./redis";

export interface StepfieldEmailSender {
  sendInvitationEmail(params: {
    email: string;
    inviterName: string;
    inviterEmail: string;
    organizationName: string;
    invitationId: string;
    acceptUrl: string;
  }): Promise<void>;
  sendVerificationEmail?(params: {
    email: string;
    name: string;
    url: string;
    token: string;
  }): Promise<void>;
  sendResetPasswordEmail?(params: {
    email: string;
    name: string;
    url: string;
    token: string;
  }): Promise<void>;
  sendTwoFactorOtpEmail?(params: {
    email: string;
    otp: string;
  }): Promise<void>;
  sendWelcomeEmail?(params: {
    email: string;
    name: string;
  }): Promise<void>;
}

export interface StepfieldAuthConfig {
  db: StepfieldDb;
  redis: Redis;
  secret: string;
  /** Permanent OAuth 2.1 issuer origin (`https://auth.stepfield.dev` in prod). */
  baseURL?: string;
  /** Product console origin (`https://console.stepfield.dev` in prod). */
  consoleURL?: string;
  /** Allowed browser origins for CSRF & redirect validation. */
  trustedOrigins: string[];
  /** Cross-subdomain cookie domain (e.g. `.stepfield.dev` in prod; omit on localhost). */
  cookieDomain?: string;
  /** WebAuthn relying party ID (e.g. `stepfield.dev` in prod; `localhost` in dev). */
  passkeyRpID?: string;
  /** Protected resource URI for Remote MCP tokens (`https://api.stepfield.dev/mcp`). */
  mcpResource?: string;
  /** Platform operator user IDs allowed into Better Auth `admin()` endpoints. */
  adminUserIds?: string[];
  /** Toggle only if legacy MCP clients require RFC 7591 DCR alongside CIMD. */
  enableDcrFallback?: boolean;
  isProduction?: boolean;
  appName?: string;
  socialProviders?: {
    github?: { clientId: string; clientSecret: string };
    google?: { clientId: string; clientSecret: string };
  };
  email?: StepfieldEmailSender;
}

/**
 * Factory returning Stepfield's configured Better Auth `1.7.31` instance.
 *
 * Security invariants enforced here:
 * - `disabledPaths: ["/token"]` + `jwt({ disableSettingJwtHeader: true })` prevent
 *   session JWTs from ever masquerading as OAuth 2.1 MCP access tokens.
 * - `SameSite=Lax; HttpOnly; Secure` across `*.stepfield.dev` (same-site eTLD+1)
 *   — never `SameSite=None`, never `disableCSRFCheck: true`.
 * - API keys use Redis `secondary-storage` with `fallbackToDatabase: true` so
 *   eviction under `allkeys-lru` falls back cleanly to PostgreSQL.
 * - `mcp()` IS the OAuth 2.1 provider (do NOT register a separate `oauthProvider()`).
 * - CIMD (`mcp-2026-07-28`) is the primary client onboarding mechanism; DCR is off
 *   by default unless explicitly opted in.
 */
export function createAuth(config: StepfieldAuthConfig) {
  const {
    db,
    redis,
    secret,
    baseURL = STEPFIELD_AUTH_ISSUER,
    consoleURL = STEPFIELD_CONSOLE_ORIGIN,
    trustedOrigins,
    cookieDomain,
    passkeyRpID,
    mcpResource = STEPFIELD_MCP_RESOURCE,
    adminUserIds = [],
    enableDcrFallback = false,
    isProduction = process.env.NODE_ENV === "production",
    appName = "Stepfield",
    socialProviders,
    email,
  } = config;

  const consoleOrigin = consoleURL.replace(/\/$/, "");
  const derivedRpID = passkeyRpID ?? new URL(consoleOrigin).hostname;

  return betterAuth({
    appName,
    baseURL,
    secret,
    trustedOrigins,
    // Mandatory per Better Auth 1.7 MCP / OAuth Provider docs:
    // prevents raw session JWT issuance via `/token`.
    disabledPaths: ["/token"],

    database: drizzleAdapter(db, {
      provider: "pg",
      schemaName: "auth",
      schema: {
        ...authSchema,
      },
    }),

    secondaryStorage: createRedisSecondaryStorage(redis),

    rateLimit: {
      enabled: true,
      storage: "secondary-storage",
      window: 60,
      max: 120,
    },

    emailAndPassword: {
      enabled: true,
      requireEmailVerification: Boolean(email?.sendVerificationEmail),
      minPasswordLength: 10,
      maxPasswordLength: 128,
      sendResetPassword: email?.sendResetPasswordEmail
        ? async ({ user, url, token }) => {
            await email.sendResetPasswordEmail?.({
              email: user.email,
              name: user.name,
              url,
              token,
            });
          }
        : undefined,
    },

    emailVerification: email?.sendVerificationEmail
      ? {
          sendOnSignUp: true,
          autoSignInAfterVerification: true,
          sendVerificationEmail: async ({ user, url, token }) => {
            await email.sendVerificationEmail?.({
              email: user.email,
              name: user.name,
              url,
              token,
            });
          },
          afterEmailVerification: email.sendWelcomeEmail
            ? async (user) => {
                try {
                  await email.sendWelcomeEmail?.({
                    email: user.email,
                    name: user.name,
                  });
                } catch (err) {
                  console.error("[stepfield/auth] Welcome email delivery failed:", err);
                }
              }
            : undefined,
        }
      : undefined,

    socialProviders: {
      ...(socialProviders?.github
        ? {
            github: {
              clientId: socialProviders.github.clientId,
              clientSecret: socialProviders.github.clientSecret,
              // Keep login OAuth minimal; Stepfield provider integrations use
              // separate GitHub App / vaulted tokens in `public.provider_connections`.
              scope: ["read:user", "user:email"],
            },
          }
        : {}),
      ...(socialProviders?.google
        ? {
            google: {
              clientId: socialProviders.google.clientId,
              clientSecret: socialProviders.google.clientSecret,
            },
          }
        : {}),
    },

    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // rotate daily
      storeSessionInDatabase: true, // required by OAuth Provider / MCP with secondaryStorage
      cookieCache: {
        enabled: true,
        maxAge: 60 * 5, // 5 min signed cookie cache
      },
    },

    advanced: {
      useSecureCookies: isProduction,
      disableCSRFCheck: false,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: isProduction,
        path: "/",
      },
      ...(cookieDomain
        ? {
            crossSubDomainCookies: {
              enabled: true,
              domain: cookieDomain,
            },
          }
        : {}),
      database: {
        joins: true,
      },
    },

    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await recordAuditEvent(db, {
              organizationId: null,
              actorUserId: user.id,
              actorType: "system",
              action: "user.signed_up",
              resourceType: "user",
              resourceId: user.id,
              metadata: { email: user.email },
            });
          },
        },
        update: {
          after: async (user) => {
            if ("banned" in user && user.banned === true) {
              await bumpUserRevocationEpoch(redis, user.id);
              await recordAuditEvent(db, {
                actorUserId: user.id,
                actorType: "system",
                action: "user.banned",
                resourceType: "user",
                resourceId: user.id,
              });
            }
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const [userRow] = await db
              .select({
                id: schema.user.id,
                name: schema.user.name,
                email: schema.user.email,
              })
              .from(schema.user)
              .where(eq(schema.user.id, session.userId))
              .limit(1);

            if (!userRow) {
              return { data: session };
            }

            const activeOrganizationId = await resolveInitialOrganizationId(db, userRow);
            return {
              data: {
                ...session,
                ...(activeOrganizationId ? { activeOrganizationId } : {}),
              },
            };
          },
        },
      },
    },

    plugins: [
      // 1. Required by @better-auth/mcp for JWKS & OAuth 2.1 access token signing.
      jwt({
        disableSettingJwtHeader: true,
      }),

      // 2. Multi-tenant organizations (unlimited orgs per user for solo + agencies).
      organization({
        ac,
        roles,
        creatorRole: "owner",
        allowUserToCreateOrganization: true,
        membershipLimit: 500,
        invitationExpiresIn: 60 * 60 * 24 * 7,
        cancelPendingInvitationsOnReInvite: true,
        sendInvitationEmail: email
          ? async (data) => {
              const acceptUrl = `${consoleOrigin}/invite/${data.id}`;
              await email.sendInvitationEmail({
                email: data.email,
                inviterName: data.inviter.user.name,
                inviterEmail: data.inviter.user.email,
                organizationName: data.organization.name,
                invitationId: data.id,
                acceptUrl,
              });
            }
          : undefined,
        organizationHooks: {
          beforeCreateOrganization: async ({ user }) => {
            const [ownedCountRow, planRows] = await Promise.all([
              db
                .select({ v: count() })
                .from(schema.member)
                .where(and(eq(schema.member.userId, user.id), eq(schema.member.role, "owner"))),
              db
                .select({
                  plan: schema.organizationSubscriptions.plan,
                  status: schema.organizationSubscriptions.status,
                })
                .from(schema.member)
                .leftJoin(
                  schema.organizationSubscriptions,
                  eq(schema.organizationSubscriptions.organizationId, schema.member.organizationId),
                )
                .where(and(eq(schema.member.userId, user.id), eq(schema.member.role, "owner"))),
            ]);

            const ownedCount = Number(ownedCountRow[0]?.v ?? 0);
            const activePlan = getHighestPlan(
              planRows.map((r) => (r.status === "canceled" ? "starter" : r.plan)),
            );
            const entitlements = getPlanEntitlements(activePlan);

            if (!isWithinLimit(ownedCount, entitlements.maxOrgsPerOwner)) {
              throw new APIError("FORBIDDEN", {
                code: "plan_limit_reached",
                message: `Your ${entitlements.name} plan includes up to ${entitlements.maxOrgsPerOwner} organization${entitlements.maxOrgsPerOwner === 1 ? "" : "s"}. Upgrade your plan to create another workspace.`,
              });
            }
          },
          beforeCreateInvitation: async ({ organization: org }) => {
            const [subRow, memberCountRow] = await Promise.all([
              db
                .select({
                  plan: schema.organizationSubscriptions.plan,
                  status: schema.organizationSubscriptions.status,
                })
                .from(schema.organizationSubscriptions)
                .where(eq(schema.organizationSubscriptions.organizationId, org.id))
                .limit(1),
              db
                .select({ v: count() })
                .from(schema.member)
                .where(eq(schema.member.organizationId, org.id)),
            ]);

            const entitlements = getPlanEntitlements(
              subRow[0]?.status === "canceled" ? "starter" : subRow[0]?.plan,
            );
            const memberCount = Number(memberCountRow[0]?.v ?? 0);

            if (!isWithinLimit(memberCount, entitlements.maxMembersPerOrg)) {
              throw new APIError("FORBIDDEN", {
                code: "plan_limit_reached",
                message: `Your ${entitlements.name} plan includes up to ${entitlements.maxMembersPerOrg} member${entitlements.maxMembersPerOrg === 1 ? "" : "s"} per workspace. Upgrade to invite more teammates.`,
              });
            }
          },
          afterCreateOrganization: async ({ organization: org, user }) => {
            await ensureDefaultAgentPolicy(db, org.id);
            await ensureOrganizationSubscription(db, org.id, user.id);
            await recordAuditEvent(db, {
              organizationId: org.id,
              actorUserId: user.id,
              actorType: "user",
              action: "organization.created",
              resourceType: "organization",
              resourceId: org.id,
              metadata: { name: org.name, slug: org.slug },
            });
          },
          afterDeleteOrganization: async ({ organization: org, user }) => {
            await bumpOrgRevocationEpoch(redis, org.id);
            await recordAuditEvent(db, {
              organizationId: org.id,
              actorUserId: user.id,
              actorType: "user",
              action: "organization.deleted",
              resourceType: "organization",
              resourceId: org.id,
              metadata: { name: org.name, slug: org.slug },
            });
          },
          afterRemoveMember: async ({ organization: org, member: removedMember, user }) => {
            await bumpMemberRevocationEpoch(redis, org.id, removedMember.userId);
            await recordAuditEvent(db, {
              organizationId: org.id,
              actorUserId: user.id,
              actorType: "user",
              action: "member.removed",
              resourceType: "member",
              resourceId: removedMember.id,
              metadata: { removedUserId: removedMember.userId },
            });
          },
          afterUpdateMemberRole: async ({ organization: org, member: updatedMember, user }) => {
            await bumpMemberRevocationEpoch(redis, org.id, updatedMember.userId);
            await recordAuditEvent(db, {
              organizationId: org.id,
              actorUserId: user.id,
              actorType: "user",
              action: "member.role_updated",
              resourceType: "member",
              resourceId: updatedMember.id,
              metadata: { targetUserId: updatedMember.userId, role: updatedMember.role },
            });
          },
        },
      }),

      // 3. Organization-owned API keys backed by Redis + Postgres fallback.
      apiKey({
        references: "organization",
        defaultPrefix: "sf_org_",
        enableMetadata: true,
        storage: "secondary-storage",
        fallbackToDatabase: true,
        rateLimit: {
          enabled: true,
          maxRequests: 600,
          timeWindow: 60 * 1000,
        },
      }),

      // 4. WebAuthn / FIDO2 passkeys.
      passkey({
        rpName: appName,
        rpID: derivedRpID,
        origin: consoleOrigin,
      }),

      // 5. Two-factor authentication (TOTP + optional email OTP + backup codes).
      twoFactor({
        issuer: appName,
        allowPasswordless: true,
        ...(email?.sendTwoFactorOtpEmail
          ? {
              otpOptions: {
                sendOTP: async ({ user, otp }) => {
                  await email.sendTwoFactorOtpEmail?.({
                    email: user.email,
                    otp,
                  });
                },
              },
            }
          : {}),
      }),

      // 6. Platform operator admin plugin (gate strictly behind Cloudflare Access + role).
      admin({
        ac: platformAc,
        roles: platformRoles,
        adminRoles: ["platform_admin"],
        defaultRole: "user",
        adminUserIds,
        impersonationSessionDuration: 60 * 15, // 15 min max impersonation window
      }),

      // 7. Remote MCP OAuth 2.1 Authorization Server (IS the OAuth provider).
      mcp({
        loginPage: `${consoleOrigin}/sign-in`,
        consentPage: `${consoleOrigin}/oauth/consent`,
        resource: mcpResource,
        scopes: [...MCP_SCOPES],
        refreshTokenReuseInterval: 0, // strict replay protection for public MCP clients
        postLogin: {
          page: `${consoleOrigin}/oauth/select-org`,
          shouldRedirect: ({ session }) =>
            typeof session.activeOrganizationId !== "string" ||
            session.activeOrganizationId.trim().length === 0,
          consentReferenceId: ({ session }) => {
            const activeOrgId =
              typeof session.activeOrganizationId === "string"
                ? session.activeOrganizationId.trim()
                : "";
            if (!activeOrgId) {
              throw new Error(
                "An active organization must be selected before granting MCP access.",
              );
            }
            return activeOrgId;
          },
        },
        customAccessTokenClaims: ({ referenceId }) =>
          buildMcpCustomClaims(referenceId),
        ...(enableDcrFallback
          ? {
              allowDynamicClientRegistration: true,
              allowUnauthenticatedClientRegistration: true,
              clientRegistrationDefaultApplicationType: "infer",
              clientRegistrationDefaultScopes: [...MCP_DEFAULT_READ_SCOPES],
            }
          : {}),
      }),

      // 8. Client ID Metadata Documents (MCP 2026-07-28 draft-00 profile, SSRF-guarded).
      cimd({
        fetchClientMetadataResource,
        metadataProfile: "mcp-2026-07-28",
      }),
    ],
  });
}

export type StepfieldAuth = ReturnType<typeof createAuth>;
