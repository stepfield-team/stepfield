import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { StepfieldDb } from "@stepfield/db/client";
import {
  agentPolicies,
  auditEvents,
  member,
  organization,
  organizationSubscriptions,
} from "@stepfield/db/schema";
import { MCP_DEFAULT_READ_SCOPES } from "./mcp";

export interface PersonalOrgUser {
  id: string;
  name: string;
  email: string;
}

export interface RecordAuditEventInput {
  organizationId?: string | null;
  actorUserId?: string | null;
  actorType: "user" | "agent" | "api_key" | "system";
  actorId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  requestId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Safe append-only audit log writer. Failures are logged rather than blocking
 * core auth completion, except where callers require strict transactional auditing.
 */
export async function recordAuditEvent(
  db: StepfieldDb,
  event: RecordAuditEventInput,
): Promise<void> {
  try {
    await db.insert(auditEvents).values({
      id: randomUUID(),
      organizationId: event.organizationId ?? null,
      actorUserId: event.actorUserId ?? null,
      actorType: event.actorType,
      actorId: event.actorId ?? event.actorUserId ?? null,
      action: event.action,
      resourceType: event.resourceType,
      resourceId: event.resourceId ?? null,
      requestId: event.requestId ?? null,
      ipAddress: event.ipAddress ?? null,
      userAgent: event.userAgent ?? null,
      metadata: event.metadata ?? {},
    });
  } catch (err) {
    console.error("[stepfield/auth] Failed to record audit event:", event.action, err);
  }
}

export function derivePersonalOrgSlug(userId: string): string {
  const compact = userId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
  return `ws-${compact || randomUUID().slice(0, 8)}`;
}

export function derivePersonalOrgName(user: PersonalOrgUser): string {
  const base = user.name.trim() || user.email.split("@")[0]?.trim() || "Personal";
  return `${base}'s Workspace`;
}

/**
 * Idempotently ensures an organization has a default read-first AI agent
 * governance policy. Reused for both personal signup workspaces and newly
 * created team / agency organizations.
 */
export async function ensureDefaultAgentPolicy(
  db: Pick<StepfieldDb, "select" | "insert">,
  organizationId: string,
): Promise<void> {
  const existingPolicy = await db
    .select({ id: agentPolicies.id })
    .from(agentPolicies)
    .where(
      and(
        eq(agentPolicies.organizationId, organizationId),
        eq(agentPolicies.isDefault, true),
      ),
    )
    .limit(1);

  if (!existingPolicy[0]) {
    await db.insert(agentPolicies).values({
      id: randomUUID(),
      organizationId,
      name: "Default Read-Only Policy",
      isDefault: true,
      allowReadTools: true,
      allowedScopes: [...MCP_DEFAULT_READ_SCOPES],
      rules: {
        autoCreated: true,
        readOnly: true,
      },
    });
  }
}

/**
 * Idempotently seeds the starter subscription row when an organization is created.
 * Existing orgs without a row are still treated as `starter` defensively.
 */
export async function ensureOrganizationSubscription(
  db: Pick<StepfieldDb, "insert">,
  organizationId: string,
  ownerUserId?: string | null,
): Promise<void> {
  await db
    .insert(organizationSubscriptions)
    .values({
      organizationId,
      ownerUserId: ownerUserId ?? null,
      plan: "starter",
      status: "active",
    })
    .onConflictDoNothing({ target: organizationSubscriptions.organizationId });
}

/**
 * Idempotently creates a personal organization + owner membership + default
 * read-first AI agent policy inside a single PostgreSQL transaction.
 *
 * Because every Stepfield domain table requires a non-null `organization_id`,
 * this guarantees every user lands in a valid workspace immediately on signup.
 */
export async function ensurePersonalOrganization(
  db: StepfieldDb,
  user: PersonalOrgUser,
): Promise<string> {
  const deterministicSlug = derivePersonalOrgSlug(user.id);

  return await db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.slug, deterministicSlug))
      .limit(1);

    if (existing[0]) {
      return existing[0].id;
    }

    const orgId = randomUUID();
    const metadata = JSON.stringify({
      isPersonal: true,
      personalOwnerUserId: user.id,
    });

    await tx
      .insert(organization)
      .values({
        id: orgId,
        name: derivePersonalOrgName(user),
        slug: deterministicSlug,
        createdAt: new Date(),
        metadata,
      })
      .onConflictDoNothing({ target: organization.slug });

    const [created] = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.slug, deterministicSlug))
      .limit(1);

    if (!created) {
      throw new Error(`Failed to resolve personal organization for user ${user.id}`);
    }

    // Ensure owner membership exists (idempotent via unique or existence check)
    const existingMember = await tx
      .select({ id: member.id })
      .from(member)
      .where(
        and(
          eq(member.organizationId, created.id),
          eq(member.userId, user.id),
        ),
      )
      .limit(1);

    if (!existingMember[0]) {
      await tx.insert(member).values({
        id: randomUUID(),
        organizationId: created.id,
        userId: user.id,
        role: "owner",
        createdAt: new Date(),
      });
    }

    // Ensure default read-first agent policy exists
    await ensureDefaultAgentPolicy(tx, created.id);

    return created.id;
  });
}

/**
 * Resolves the initial `activeOrganizationId` for a newly created session:
 * prefers the user's earliest personal workspace, otherwise their oldest org
 * membership, and returns `null` when the user has not created or joined any
 * workspace yet (so the console directs them through `/workspace-setup`).
 */
export async function resolveInitialOrganizationId(
  db: StepfieldDb,
  user: PersonalOrgUser,
): Promise<string | null> {
  const rows = await db
    .select({
      organizationId: member.organizationId,
      metadata: organization.metadata,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, user.id))
    .orderBy(
      sql`CASE WHEN ${organization.slug} = ${derivePersonalOrgSlug(user.id)} THEN 0 ELSE 1 END`,
      asc(member.createdAt),
    )
    .limit(1);

  return rows[0]?.organizationId ?? null;
}
