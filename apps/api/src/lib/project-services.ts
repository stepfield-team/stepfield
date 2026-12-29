import { randomUUID } from "node:crypto";
import {
  deployments,
  incidents,
  projectServices,
  serviceEdges,
  services,
  type ServiceRow,
} from "@stepfield/db/schema";
import { and, asc, eq, inArray, isNull, or } from "@stepfield/db/operators";
import type { ApiServices } from "../context";

/**
 * Lists all services mapped to a specific project via `project_services`,
 * overlaying per-project Infra Board coordinates (`positionX`, `positionY`).
 */
export async function listProjectServices(
  db: ApiServices["db"],
  organizationId: string,
  projectId: string,
): Promise<ServiceRow[]> {
  const rows = await db
    .select({
      service: services,
      positionX: projectServices.positionX,
      positionY: projectServices.positionY,
    })
    .from(projectServices)
    .innerJoin(services, eq(projectServices.serviceId, services.id))
    .where(
      and(
        eq(projectServices.organizationId, organizationId),
        eq(projectServices.projectId, projectId),
        eq(services.organizationId, organizationId),
      ),
    )
    .orderBy(asc(projectServices.createdAt), asc(services.createdAt));

  return rows.map((r) => ({
    ...r.service,
    projectId,
    positionX: r.positionX,
    positionY: r.positionY,
  }));
}

/**
 * Returns the set of service IDs mapped to a single project.
 */
export async function listProjectServiceIds(
  db: ApiServices["db"],
  organizationId: string,
  projectId: string,
): Promise<string[]> {
  const rows = await db
    .select({ serviceId: projectServices.serviceId })
    .from(projectServices)
    .where(
      and(
        eq(projectServices.organizationId, organizationId),
        eq(projectServices.projectId, projectId),
      ),
    );
  return rows.map((r) => r.serviceId);
}

/**
 * Links one or more services to a project via `project_services` WITHOUT removing them
 * from any other project they are already mapped on. Only fills legacy scalar `projectId`
 * columns on `services`, `deployments`, and `incidents` when currently `NULL`.
 */
export async function linkServicesToProject(
  db: ApiServices["db"],
  organizationId: string,
  projectId: string,
  serviceIds: string[],
): Promise<void> {
  if (serviceIds.length === 0) return;
  const now = new Date();

  await Promise.all([
    db
      .insert(projectServices)
      .values(
        serviceIds.map((serviceId) => ({
          id: randomUUID(),
          organizationId,
          projectId,
          serviceId,
          positionX: null,
          positionY: null,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoNothing({
        target: [projectServices.projectId, projectServices.serviceId],
      }),
    db
      .update(services)
      .set({ projectId, updatedAt: now })
      .where(
        and(
          eq(services.organizationId, organizationId),
          inArray(services.id, serviceIds),
          isNull(services.projectId),
        ),
      ),
    db
      .update(deployments)
      .set({ projectId })
      .where(
        and(
          eq(deployments.organizationId, organizationId),
          inArray(deployments.serviceId, serviceIds),
          isNull(deployments.projectId),
        ),
      ),
    db
      .update(incidents)
      .set({ projectId, updatedAt: now })
      .where(
        and(
          eq(incidents.organizationId, organizationId),
          inArray(incidents.serviceId, serviceIds),
          isNull(incidents.projectId),
        ),
      ),
  ]);
}

/**
 * Unlinks a single service from ONLY the specified project, leaving any other projects
 * sharing that service untouched. Updates legacy `services.projectId` to another remaining
 * linked project (or `null` if no projects remain).
 */
export async function unlinkServiceFromProject(
  db: ApiServices["db"],
  organizationId: string,
  projectId: string,
  serviceId: string,
): Promise<boolean> {
  const [deleted] = await db
    .delete(projectServices)
    .where(
      and(
        eq(projectServices.organizationId, organizationId),
        eq(projectServices.projectId, projectId),
        eq(projectServices.serviceId, serviceId),
      ),
    )
    .returning({ id: projectServices.id });

  if (!deleted) return false;

  await db
    .delete(serviceEdges)
    .where(
      and(
        eq(serviceEdges.organizationId, organizationId),
        eq(serviceEdges.projectId, projectId),
        or(
          eq(serviceEdges.sourceServiceId, serviceId),
          eq(serviceEdges.targetServiceId, serviceId),
        ),
      ),
    );

  const [remaining] = await db
    .select({ projectId: projectServices.projectId })
    .from(projectServices)
    .where(
      and(
        eq(projectServices.organizationId, organizationId),
        eq(projectServices.serviceId, serviceId),
      ),
    )
    .limit(1);

  await db
    .update(services)
    .set({
      projectId: remaining?.projectId ?? null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(services.id, serviceId),
        eq(services.organizationId, organizationId),
        eq(services.projectId, projectId),
      ),
    );

  return true;
}
